// PreToolUse 钩子：git commit 前拦截不应入库的文件（本地日志/备份/密钥/构建产物/大文件）。
// 由 .claude/settings.json 的 PreToolUse(Bash) 调用；从 stdin 读 Claude Code 的 JSON 输入。
// 退出码 2 = 阻止此次提交，stdout 内容作为原因回传给模型。
import { execSync } from 'node:child_process'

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

async function readStdin() {
  const chunks = []
  for await (const chunk of process.stdin) chunks.push(chunk)
  return Buffer.concat(chunks).toString('utf8')
}

function run(cmd) {
  return execSync(cmd, { cwd: process.cwd(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
}

try {
  const input = JSON.parse((await readStdin()) || '{}')
  const command = input?.tool_input?.command ?? ''
  // 只在真正的 git commit 上检查（排除 git commit --dry-run 之类仍按提交处理）
  if (input?.tool_name !== 'Bash' || !/\bgit\b[^\n]*\bcommit\b/.test(command)) process.exit(0)

  const staged = run('git diff --cached --name-only -z').split('\0').filter(Boolean)
  if (!staged.length) process.exit(0)

  const problems = []
  for (const file of staged) {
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
    console.log(
      `提交被拦截：暂存区里有 ${problems.length} 个不应入库的文件。\n${problems.join('\n')}\n\n` +
        '请先用 `git restore --staged <文件>` 取消暂存，并把对应路径加入 .gitignore；确认无误后再提交。',
    )
    process.exit(2)
  }
  process.exit(0)
} catch {
  // 钩子自身出错不应拦死提交
  process.exit(0)
}
