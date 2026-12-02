import { readFileSync } from 'node:fs'
import { put, list } from '@vercel/blob'

function loadEnvValue(key) {
  if (process.env[key]) return process.env[key]
  const env = readFileSync(new URL('../.env.local', import.meta.url), 'utf8')
  const match = env.match(new RegExp(`^${key}="(.+)"$`, 'm'))
  if (!match) throw new Error(`.env.local 中找不到 ${key}`)
  return match[1]
}

const token = loadEnvValue('BLOB_READ_WRITE_TOKEN')
console.log('Token 前 20 个字符:', token.slice(0, 20))

// 1x1 像素 PNG
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
)

try {
  console.log('尝试上传测试图片...')
  const blob = await put('lottery/test/diagnostic.png', png, {
    access: 'public',
    addRandomSuffix: false,
    contentType: 'image/png',
    token,
  })
  console.log('上传成功:', blob.url)

  const result = await list({ prefix: 'lottery/test/', token, limit: 10 })
  console.log('列出的文件:', result.blobs.map((b) => b.pathname))
} catch (error) {
  console.log('上传失败')
  console.log('错误名称:', error.name)
  console.log('错误信息:', error.message)
  if (error.cause) console.log('原因:', error.cause)
  if (typeof error === 'object' && error !== null) console.log('完整错误:', JSON.stringify(error, Object.getOwnPropertyNames(error), 2).slice(0, 2000))
}
