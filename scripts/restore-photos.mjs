import { readFileSync } from 'node:fs'
import { list } from '@vercel/blob'
import { neon } from '@neondatabase/serverless'

function loadEnvValue(key) {
  if (process.env[key]) return process.env[key]
  const env = readFileSync(new URL('../.env.local', import.meta.url), 'utf8')
  const match = env.match(new RegExp(`^${key}="(.+)"$`, 'm'))
  if (!match) throw new Error(`.env.local 中找不到 ${key}`)
  return match[1]
}

const sql = neon(loadEnvValue('DATABASE_URL_UNPOOLED'))
const token = loadEnvValue('BLOB_READ_WRITE_TOKEN')

// 1. 列出 Blob 存储里所有抽奖照片
let cursor
const blobs = []
do {
  const result = await list({ prefix: 'lottery/people/', cursor, token, limit: 1000 })
  blobs.push(...result.blobs)
  cursor = result.cursor
} while (cursor)

console.log(`Blob 存储里共找到 ${blobs.length} 个照片文件`)

if (blobs.length === 0) {
  console.log('照片文件没有上传成功过，需要在人员设置里重新上传。')
  process.exit(0)
}

// 2. 按成员 ID 分组，同一成员取最新上传的那张
const latestByPerson = new Map()
for (const blob of blobs) {
  const match = blob.pathname.match(/lottery\/people\/([^/]+)\//)
  if (!match) continue
  const personId = decodeURIComponent(match[1])
  const existing = latestByPerson.get(personId)
  if (!existing || blob.uploadedAt > existing.uploadedAt) {
    latestByPerson.set(personId, blob)
  }
}
console.log(`涉及 ${latestByPerson.size} 位成员的照片`)

// 3. 匹配数据库中的成员并写回照片链接
let restored = 0
const unmatched = []
for (const [personId, blob] of latestByPerson) {
  const [person] = await sql.query('SELECT id, name FROM lottery_people WHERE id = $1', [personId])
  if (!person) {
    unmatched.push(personId)
    continue
  }
  await sql.query('UPDATE lottery_people SET avatar_url = $1 WHERE id = $2', [blob.url, personId])
  console.log(`已恢复「${person.name}」的照片`)
  restored += 1
}

console.log(`\n完成：恢复 ${restored} 张照片`)
if (unmatched.length) {
  console.log(`有 ${unmatched.length} 个照片文件找不到对应成员（可能是删除过的成员）：`, unmatched.join(', '))
}
