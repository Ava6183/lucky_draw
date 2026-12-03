// PreToolUse 钩子：git commit 前拦截不应入库的文件（本地日志/备份/密钥/构建产物/大文件）。
// 由 .claude/settings.json 的 PreToolUse(Bash) 调用；从 stdin 读 Claude Code 的 JSON 输入。
// 约定：只能用退出码 2 阻止提交（阻塞时 stderr 回传给模型）。
// 注意：钩子把任何非 0 或 2 的退出码都视为“钩子出错”，工具调用会被拦死，
// 所以这里所有“放行”路径都必须用 process.exitCode = 0 正常结束，不能直接 exit(0)。
const { execSync } = require('node:child_process')

const RULES = [
  { re: /(^|\/)\.workbuddy\//, why: '本地工作日志/数据库备份（应留在本地）' },
  { re: /(^|\/)\.env(\.|$)/, why: '环境变量/密钥（.env.local 等）' },
  { re: /(^|\/)(backups?|db-backup)(\/|$)/i, why: '备份目录' },
  { re: /\.(sql|dump|bak)(\.gz)?$/i, why: '数据库导出/备份文件' },
  { re: /(^|\/)(node_modules|\.next|dist|\.vercel|out|build)\//, why: '依赖/构建产物' },
  { re: /(^|\/)(\.playwright-cli|cookies\.txt|auth\.json|state\.json)$/, why: '浏览器/会话状态' },
  { re: /\.(pem|key|p12|pfx)$/i, why: '证书/私钥' },
]

const MAX_SIZE_BYTES = 1024 * 1024 // 1 MB：超过通常是二进制/数据文件

function run(cmd) {
  return execSync(cmd, { cwd: process.cwd(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
}

// 只拦“这次提交会新增/修改”的文件；删除的条目（如取消跟踪）放行
function stagedLines() {
  return run('git diff --cached --name-status -z').split('\0')
}

let raw = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => { raw += chunk })
process.stdin.on('end', () => {
  try {
    const input = JSON.parse(raw || '{}')
    const command = (input && input.tool_input && input.tool_input.command) || ''
    if (input.tool_name !== 'Bash' || !/\bgit\b[^\n]*\bcommit\b/.test(command)) return

    const staged = stagedLines()
    // name-status -z 的输出：状态\0路径\0状态\0路径…（R/C 会多一个原路径）
    const files = []
    for (let i = 0; i < staged.length - 1; i += 2) {
      const status = staged[i]
      if (!status) continue
      files.push({ status, path: staged[i + 1] })
      if (status[0] === 'R' || status[0] === 'C') i += 1
    }
    if (!files.length) return

    const problems = []
    for (const { status, path: file } of files) {
      if (status[0] === 'D') continue
      const rule = RULES.find((r) => r.re.test(file))
      if (rule) {
        problems.push(`  ${file}  —— ${rule.why}`)
        continue
      }
      let size = 0
      try {
        size = Number(run(`git cat-file -s :"${file.replace(/"/g, '\\"')}"`).trim())
      } catch {
        /* 已删除的文件没有 blob，跳过大小检查 */
      }
      if (size > MAX_SIZE_BYTES) problems.push(`  ${file}  —— 文件过大（${(size / 1024 / 1024).toFixed(1)} MB）`)
    }

    if (problems.length) {
      const shown = problems.slice(0, 30)
      const more = problems.length > 30 ? `\n  …另有 ${problems.length - 30} 个，同样需要取消暂存` : ''
      console.error(
        `提交被拦截：暂存区里有 ${problems.length} 个不应入库的文件。\n${shown.join('\n')}${more}\n\n` +
          '请先用 `git restore --staged <文件>` 取消暂存，并把对应路径加入 .gitignore；确认无误后再提交。',
      )
      process.exitCode = 2
    }
  } catch {
    // 钩子自身出错不应拦死提交
    process.exitCode = 0
  }
})
