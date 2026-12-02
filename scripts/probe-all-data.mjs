import { neon } from '@neondatabase/serverless'

const rawUrl = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL || ''
const url = rawUrl.replace('channel_binding=require&', '').replace('&channel_binding=require', '')
if (!url) { console.error('NO DATABASE URL'); process.exit(1) }
const sql = neon(url)

const tables = [
  'lottery_tasks',
  'lottery_people',
  'lottery_groups',
  'lottery_draws',
  'lottery_team_rounds',
  'lottery_teams',
  'lottery_team_members',
]

console.log('===== 全表行数 =====')
for (const t of tables) {
  const r = await sql.query(`SELECT COUNT(*)::int AS n FROM ${t}`)
  console.log(`${t.padEnd(24)} ${r[0].n}`)
}

console.log('\n===== lottery_tasks（任务清单）=====')
console.log(await sql.query('SELECT id, name, created_at FROM lottery_tasks ORDER BY created_at'))

console.log('\n===== 各 userId 下的数据分布 =====')
for (const t of ['lottery_people', 'lottery_groups', 'lottery_draws', 'lottery_team_rounds']) {
  try {
    const r = await sql.query(`SELECT "userId", COUNT(*)::int AS n FROM ${t} GROUP BY "userId" ORDER BY n DESC`)
    console.log(`${t}:`, r)
  } catch (e) { console.log(`${t}: ERR ${e.message}`) }
}

console.log('\n===== lottery_people 名单（前 60 条，看名字/分组/排除标记）=====')
console.log(await sql.query('SELECT id, "userId", name, group_name, excluded, created_at FROM lottery_people ORDER BY created_at LIMIT 60'))

console.log('\n===== 中奖记录 lottery_draws（全部）=====')
console.log(await sql.query('SELECT id, "userId", person_name, group_name, drawn_at FROM lottery_draws ORDER BY drawn_at'))

console.log('\n===== 分队轮次 lottery_team_rounds（全部）=====')
console.log(await sql.query('SELECT id, "userId", label, team_count, created_at FROM lottery_team_rounds ORDER BY created_at'))
