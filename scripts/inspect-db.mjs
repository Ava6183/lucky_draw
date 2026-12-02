import { neon } from '@neondatabase/serverless'

const sql = neon(process.env.DATABASE_URL_UNPOOLED)

const tasks = await sql.query('SELECT id, name FROM lottery_tasks ORDER BY created_at')
console.log('任务列表:', tasks)

const stats = await sql.query(`
  SELECT "userId", COUNT(*) AS people, COUNT(avatar_url) AS with_photo
  FROM lottery_people GROUP BY "userId"
`)
console.log('各任务成员统计:', stats)

const draws = await sql.query('SELECT "userId", COUNT(*) AS draws FROM lottery_draws GROUP BY "userId"')
console.log('各任务中奖记录:', draws)
