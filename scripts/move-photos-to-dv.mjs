import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { neon } from '@neondatabase/serverless'

function loadEnvValue(key) {
  if (process.env[key]) return process.env[key]
  const env = readFileSync(new URL('../.env.local', import.meta.url), 'utf8')
  const match = env.match(new RegExp(`^${key}="(.+)"$`, 'm'))
  if (!match) throw new Error(`.env.local 中找不到 ${key}`)
  return match[1]
}

const sql = neon(loadEnvValue('DATABASE_URL_UNPOOLED'))
const DEFAULT_ID = 'default-event'
const TARGET_NAME = 'DV 年终TB抽奖'

async function printStats(label) {
  const tasks = await sql.query('SELECT id, name FROM lottery_tasks ORDER BY created_at')
  const stats = await sql.query(`
    SELECT "userId", COUNT(*) AS people, COUNT(avatar_url) AS with_photo
    FROM lottery_people GROUP BY "userId"
  `)
  const nameById = new Map(tasks.map((t) => [t.id, t.name]))
  console.log(`\n===== ${label} =====`)
  for (const task of tasks) {
    const row = stats.find((s) => s.userId === task.id)
    console.log(`任务「${task.name}」（${task.id}）：${row?.people ?? 0} 位成员，其中 ${row?.with_photo ?? 0} 位有照片`)
  }
  const defaultRow = stats.find((s) => s.userId === DEFAULT_ID)
  if (!defaultRow) {
    const orphan = stats.find((s) => !nameById.has(s.userId))
    if (orphan) console.log(`（另有 ${orphan.people} 位成员挂在不存在任务下，id=${orphan.userId}）`)
  }
}

await printStats('迁移前')

// 1. 找到目标任务，不存在则创建
let [target] = await sql.query('SELECT id FROM lottery_tasks WHERE name = $1', [TARGET_NAME])
if (!target) {
  const id = randomUUID()
  await sql.query('INSERT INTO lottery_tasks (id, name) VALUES ($1, $2)', [id, TARGET_NAME])
  target = { id }
  console.log(`\n已创建任务「${TARGET_NAME}」（${id}）`)
}

// 2. 默认任务下有照片的成员
const photoPeople = await sql.query('SELECT id, group_name FROM lottery_people WHERE "userId" = $1 AND avatar_url IS NOT NULL', [DEFAULT_ID])
if (photoPeople.length === 0) {
  console.log('\n默认任务下没有带照片的成员，无需迁移。')
  process.exit(0)
}
const ids = photoPeople.map((p) => p.id)

// 3. 迁移成员（照片 URL 随行）
await sql.query('UPDATE lottery_people SET "userId" = $1 WHERE id = ANY($2)', [target.id, ids])

// 4. 补齐目标任务缺少的分组
const groupNames = [...new Set(photoPeople.map((p) => p.group_name))]
for (const name of groupNames) {
  await sql.query('INSERT INTO lottery_groups (id, "userId", name) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [randomUUID(), target.id, name])
}

// 5. 这些成员的中奖记录跟着迁移
await sql.query('UPDATE lottery_draws SET "userId" = $1 WHERE "userId" = $2 AND person_id = ANY($3)', [target.id, DEFAULT_ID, ids])

console.log(`\n已迁移 ${ids.length} 位带照片的成员到「${TARGET_NAME}」。`)
await printStats('迁移后')
