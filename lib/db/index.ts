import { drizzle } from 'drizzle-orm/neon-http'
import { neon } from '@neondatabase/serverless'
import * as schema from './schema'

// 该网络环境对 5432 直连和 WebSocket 升级都有干扰（ECONNRESET / 频繁 503），
// 统一走 Neon 的 HTTPS 443 通道（与 scripts/ 下所有脚本一致，已验证稳定）。
// 注意：HTTP 模式不支持事务，各接口已改为原子语句/补偿逻辑。
function getConnectionUrl() {
  const url = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL ?? ''
  return url.replace('channel_binding=require&', '').replace('&channel_binding=require', '')
}

export const db = drizzle(neon(getConnectionUrl()), { schema })
