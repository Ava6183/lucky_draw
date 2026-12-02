import { readFileSync } from 'node:fs'
import { neon } from '@neondatabase/serverless'
import { list, del } from '@vercel/blob'

function loadEnvValue(key) {
  if (process.env[key]) return process.env[key]
  const env = readFileSync(new URL('../.env.local', import.meta.url), 'utf8')
  const match = env.match(new RegExp(`^${key}="(.+)"$`, 'm'))
  if (!match) throw new Error(`.env.local 中找不到 ${key}`)
  return match[1]
}

const sql = neon(loadEnvValue('DATABASE_URL_UNPOOLED'))
const token = loadEnvValue('BLOB_READ_WRITE_TOKEN')

const tasks = await sql.query('SELECT id, name FROM lottery_tasks')
const taskNames = new Map(tasks.map((t) => [t.id, t.name]))

const people = await sql.query(
  'SELECT id, "userId", name, display_name, group_name, avatar_url, created_at FROM lottery_people ORDER BY created_at ASC',
)
console.log(`当前共 ${people.length} 位成员`)
for (const task of tasks) {
  const rows = people.filter((p) => p.userId === task.id)
  console.log(`  任务「${task.name}」：${rows.length} 位，${rows.filter((p) => p.avatar_url).length} 位有照片`)
}

// 按 任务 + 姓名 分组找重复
const byName = new Map()
for (const person of people) {
  const key = `${person.userId}::${person.name}`
  if (!byName.has(key)) byName.set(key, [])
  byName.get(key).push(person)
}

const toDelete = []
const plan = []
for (const [, rows] of byName) {
  if (rows.length <= 1) continue
  const keep = [...rows].sort((a, b) => {
    const aHasPhoto = a.avatar_url ? 1 : 0
    const bHasPhoto = b.avatar_url ? 1 : 0
    if (aHasPhoto !== bHasPhoto) return bHasPhoto - aHasPhoto
    return new Date(b.created_at) - new Date(a.created_at)
  })[0]
  const deleted = rows.filter((row) => row.id !== keep.id)
  toDelete.push(...deleted)
  plan.push({ keep, deleted })
}

if (toDelete.length === 0) {
  console.log('\n没有发现重复成员，无需去重。')
  process.exit(0)
}

console.log(`\n发现 ${plan.length} 组重复姓名，共需删除 ${toDelete.length} 条重复记录：`)
for (const { keep, deleted } of plan) {
  console.log(`  保留「${keep.name}」（${taskNames.get(keep.userId) ?? keep.userId}，${keep.avatar_url ? '有照片' : '无照片'}），删除 ${deleted.length} 条重复`)
}

// 1. 删除重复成员的中奖记录和成员本体
for (const person of toDelete) {
  await sql.query('DELETE FROM lottery_draws WHERE "userId" = $1 AND person_id = $2', [person.userId, person.id])
  await sql.query('DELETE FROM lottery_people WHERE id = $1', [person.id])
}

// 2. 清理这些成员在 Blob 存储里的照片文件
let cursor
const blobs = []
do {
  const result = await list({ prefix: 'lottery/people/', cursor, token, limit: 1000 })
  blobs.push(...result.blobs)
  cursor = result.cursor
} while (cursor)

const deletedIds = new Set(toDelete.map((p) => p.id))
const orphanBlobs = blobs.filter((blob) => {
  const match = blob.pathname.match(/lottery\/people\/([^/]+)\//)
  return match && deletedIds.has(decodeURIComponent(match[1]))
})
if (orphanBlobs.length > 0) {
  await del(orphanBlobs.map((blob) => blob.url), { token })
  console.log(`\n已清理 ${orphanBlobs.length} 张重复照片文件`)
}

// 3. 打印结果
const after = await sql.query('SELECT "userId", COUNT(*) AS n, COUNT(avatar_url) AS with_photo FROM lottery_people GROUP BY "userId"')
console.log('\n===== 去重后 =====')
for (const row of after) {
  console.log(`  任务「${taskNames.get(row.userId) ?? row.userId}」：${row.n} 位成员，${row.with_photo} 位有照片`)
}
