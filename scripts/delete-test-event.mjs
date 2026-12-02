import { neon } from '@neondatabase/serverless'

const rawUrl = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL || ''
const url = rawUrl.replace('channel_binding=require&', '').replace('&channel_binding=require', '')
if (!url) { console.error('NO DATABASE URL'); process.exit(1) }
const sql = neon(url)

const TARGET = 'default-event'          // 年会幸运抽奖（测试数据）
const KEEP = 'bd5e27af-1df3-442e-a0f6-20979d8ce039' // DV 年终TB抽奖（真实名单，绝不能碰）

// ---- 删除前快照：DV 那批必须原封不动 ----
const beforeKeep = {}
for (const t of ['lottery_people', 'lottery_groups', 'lottery_draws', 'lottery_team_rounds', 'lottery_teams', 'lottery_team_members']) {
  const r = await sql.query(`SELECT COUNT(*)::int AS n FROM ${t} WHERE "userId" = $1`, [KEEP])
  beforeKeep[t] = r[0].n
}
console.log('删除前 DV(需保留) 各表行数:', beforeKeep)

// ---- 只删 default-event，逐表原子删除（HTTP 模式无事务）----
const steps = [
  ['lottery_team_members', `DELETE FROM lottery_team_members WHERE "userId" = $1`],
  ['lottery_teams',        `DELETE FROM lottery_teams WHERE "userId" = $1`],
  ['lottery_team_rounds',  `DELETE FROM lottery_team_rounds WHERE "userId" = $1`],
  ['lottery_draws',        `DELETE FROM lottery_draws WHERE "userId" = $1`],
  ['lottery_people',       `DELETE FROM lottery_people WHERE "userId" = $1`],
  ['lottery_groups',       `DELETE FROM lottery_groups WHERE "userId" = $1`],
  ['lottery_tasks',        `DELETE FROM lottery_tasks WHERE id = $1`],
]
for (const [name, stmt] of steps) {
  const r = await sql.query(stmt, [TARGET])
  console.log(`${name.padEnd(24)} deleted ${r.rowCount ?? '?'} rows`)
}

// ---- 删除后校验：DV 必须还是原样，default-event 必须清零 ----
console.log('\n===== 校验 =====')
let ok = true
for (const t of ['lottery_people', 'lottery_groups', 'lottery_draws', 'lottery_team_rounds', 'lottery_teams', 'lottery_team_members']) {
  const r = await sql.query(`SELECT COUNT(*)::int AS n FROM ${t} WHERE "userId" = $1`, [KEEP])
  const same = r[0].n === beforeKeep[t]
  console.log(`${t.padEnd(24)} DV now=${r[0].n} before=${beforeKeep[t]} ${same ? 'OK' : '!!! MISMATCH'}`)
  if (!same) ok = false
}
const taskLeft = await sql.query(`SELECT COUNT(*)::int AS n FROM lottery_tasks WHERE id = $1`, [TARGET])
const peopleLeft = await sql.query(`SELECT COUNT(*)::int AS n FROM lottery_people WHERE "userId" = $1`, [TARGET])
console.log(`default-event 剩余: task=${taskLeft[0].n}, people=${peopleLeft[0].n}`)
if (taskLeft[0].n !== 0 || peopleLeft[0].n !== 0) ok = false
console.log(ok ? '\n[OK] 删除完成，DV 真实名单完好无损' : '\n[FATAL] 校验失败，请检查！从 backup 恢复。')
if (!ok) process.exit(1)
