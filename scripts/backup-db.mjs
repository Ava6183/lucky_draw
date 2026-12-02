import { neon } from '@neondatabase/serverless'
import { writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

const rawUrl = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL || ''
const url = rawUrl.replace('channel_binding=require&', '').replace('&channel_binding=require', '')
if (!url) { console.error('NO DATABASE URL'); process.exit(1) }
const sql = neon(url)

const tables = [
  'lottery_tasks', 'lottery_people', 'lottery_groups', 'lottery_draws',
  'lottery_team_rounds', 'lottery_teams', 'lottery_team_members',
]

const out = {}
for (const t of tables) {
  out[t] = await sql.query(`SELECT * FROM ${t}`)
  console.log(`${t.padEnd(24)} ${out[t].length} rows`)
}

const backupDir = join(process.cwd(), '.workbuddy', 'backups')
mkdirSync(backupDir, { recursive: true })
const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const file = join(backupDir, `db-backup-${stamp}.json`)
writeFileSync(file, JSON.stringify(out, null, 2), 'utf8')
console.log(`\n[OK] backup saved: ${file}`)
