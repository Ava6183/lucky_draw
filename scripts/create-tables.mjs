import { readFileSync } from 'node:fs'

const DDL_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS lottery_tasks (
    id text PRIMARY KEY,
    name text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS lottery_tasks_name_unique ON lottery_tasks (name)`,
  `CREATE TABLE IF NOT EXISTS lottery_people (
    id text PRIMARY KEY,
    "userId" text NOT NULL DEFAULT 'default-event',
    name text NOT NULL,
    group_name text NOT NULL,
    description text,
    avatar_url text,
    created_at timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS lottery_groups (
    id text PRIMARY KEY,
    "userId" text NOT NULL DEFAULT 'default-event',
    name text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS lottery_groups_user_name_unique ON lottery_groups ("userId", name)`,
  `CREATE TABLE IF NOT EXISTS lottery_draws (
    id text PRIMARY KEY,
    "userId" text NOT NULL DEFAULT 'default-event',
    person_id text NOT NULL,
    person_name text NOT NULL,
    group_name text NOT NULL,
    drawn_at timestamptz NOT NULL DEFAULT now()
  )`,
  `ALTER TABLE lottery_people ADD COLUMN IF NOT EXISTS display_name text`,
  `ALTER TABLE lottery_people ADD COLUMN IF NOT EXISTS excluded boolean NOT NULL DEFAULT false`,
  // 同一成员在同一任务下只能有一条中奖记录（抽奖防重复的兜底）
  `DELETE FROM lottery_draws a USING lottery_draws b
    WHERE a.ctid > b.ctid AND a."userId" = b."userId" AND a.person_id = b.person_id`,
  `CREATE UNIQUE INDEX IF NOT EXISTS lottery_draws_user_person_unique ON lottery_draws ("userId", person_id)`,
  // 现场分队三张表（与抽奖分组独立）
  `CREATE TABLE IF NOT EXISTS lottery_team_rounds (
    id text PRIMARY KEY,
    "userId" text NOT NULL DEFAULT 'default-event',
    label text NOT NULL,
    team_count integer NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS lottery_teams (
    id text PRIMARY KEY,
    "userId" text NOT NULL DEFAULT 'default-event',
    round_id text NOT NULL,
    name text NOT NULL,
    sort_order integer NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS lottery_teams_round_sort_unique ON lottery_teams (round_id, sort_order)`,
  `CREATE TABLE IF NOT EXISTS lottery_team_members (
    id text PRIMARY KEY,
    "userId" text NOT NULL DEFAULT 'default-event',
    round_id text NOT NULL,
    team_id text NOT NULL,
    person_id text NOT NULL,
    person_name text NOT NULL,
    is_leader boolean NOT NULL DEFAULT false,
    locked boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS lottery_team_members_round_person_unique ON lottery_team_members (round_id, person_id)`,
  // 头脑风暴三张表（挂在现场分队轮次下）
  `CREATE TABLE IF NOT EXISTS brainstorm_sessions (
    id text PRIMARY KEY,
    "userId" text NOT NULL DEFAULT 'default-event',
    round_id text NOT NULL,
    framework text NOT NULL,
    visibility text NOT NULL DEFAULT 'team_only',
    sections jsonb NOT NULL DEFAULT '[]'::jsonb,
    stage text NOT NULL DEFAULT 'collecting',
    duration_seconds integer NOT NULL DEFAULT 480,
    vote_enabled boolean NOT NULL DEFAULT true,
    started_at timestamptz,
    ended_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS brainstorm_sessions_user_round ON brainstorm_sessions ("userId", round_id)`,
  `CREATE TABLE IF NOT EXISTS brainstorm_ideas (
    id text PRIMARY KEY,
    "userId" text NOT NULL DEFAULT 'default-event',
    round_id text NOT NULL,
    session_id text NOT NULL,
    team_id text NOT NULL,
    section_key text NOT NULL DEFAULT '',
    author_person_id text NOT NULL,
    content text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS brainstorm_ideas_session_team ON brainstorm_ideas (session_id, team_id)`,
  `CREATE TABLE IF NOT EXISTS brainstorm_votes (
    id text PRIMARY KEY,
    "userId" text NOT NULL DEFAULT 'default-event',
    session_id text NOT NULL,
    idea_id text NOT NULL,
    voter_person_id text NOT NULL,
    scope text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS brainstorm_votes_idea_voter_unique ON brainstorm_votes (idea_id, voter_person_id)`,
]

function loadEnvValue(key) {
  if (process.env[key]) return process.env[key]
  const env = readFileSync(new URL('../.env.local', import.meta.url), 'utf8')
  const match = env.match(new RegExp(`^${key}="(.+)"$`, 'm'))
  if (!match) throw new Error(`.env.local 中找不到 ${key}`)
  return match[1]
}

function cleanUrl(url) {
  return url.replace('channel_binding=require&', '').replace('&channel_binding=require', '')
}

async function listTables(query) {
  const result = await query(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name"
  )
  const rows = Array.isArray(result) ? result : result.rows
  return rows.map((r) => r.table_name)
}

async function createViaDirectPort() {
  const { Pool } = await import('pg')
  const url = new URL(cleanUrl(loadEnvValue('DATABASE_URL')))
  const host = url.hostname
  url.hostname = '23.23.139.245' // 绕过不稳定的内网 DNS
  const pool = new Pool({
    connectionString: url.toString(),
    ssl: { rejectUnauthorized: false, servername: host, minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2' },
  })
  try {
    for (const stmt of DDL_STATEMENTS) await pool.query(stmt)
    return await listTables((text) => pool.query(text))
  } finally {
    await pool.end()
  }
}

async function createViaHttps() {
  const { neon } = await import('@neondatabase/serverless')
  // HTTP 模式需用非 pooled 主机
  const sql = neon(cleanUrl(loadEnvValue('DATABASE_URL_UNPOOLED')))
  for (const stmt of DDL_STATEMENTS) await sql.query(stmt)
  const rows = await listTables((text) => sql.query(text))
  return rows
}

async function withRetry(fn, times = 3) {
  let lastError
  for (let i = 0; i < times; i++) {
    try {
      return await fn()
    } catch (error) {
      lastError = error
      console.log(`  第 ${i + 1} 次尝试失败（${error.code ?? error.message}）`)
      await new Promise((resolve) => setTimeout(resolve, 1000))
    }
  }
  throw lastError
}

console.log('策略 1：走 HTTPS 443 端口（Neon serverless 驱动）...')
try {
  const tables = await withRetry(createViaHttps)
  console.log('成功！已创建的表:', tables.join(', '))
} catch (error) {
  console.log('策略 1 失败：', error.code ?? error.message)
  console.log('策略 2：直连 5432 端口（TLS 1.2）...')
  const tables = await withRetry(createViaDirectPort)
  console.log('成功！已创建的表:', tables.join(', '))
}
