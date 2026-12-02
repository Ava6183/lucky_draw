import { put } from '@vercel/blob'
import { and, eq } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { lotteryPeople } from '@/lib/db/schema'
import { getLotteryTaskId } from '@/lib/lottery-task'

const imageTypes = new Set(['image/jpeg', 'image/png', 'image/webp'])
const maxFileSize = 4 * 1024 * 1024

export async function POST(request: Request) {
  try {
    const workspaceId = await getLotteryTaskId(request)
    if (!workspaceId) return NextResponse.json({ error: '抽奖任务不存在，请刷新后重试。' }, { status: 404 })
    const formData = await request.formData()
    const personId = formData.get('personId')
    const file = formData.get('file')

    if (typeof personId !== 'string' || !personId || personId.length > 120 || !(file instanceof File)) {
      return NextResponse.json({ error: '照片或成员信息无效。' }, { status: 400 })
    }
    if (!imageTypes.has(file.type)) {
      return NextResponse.json({ error: '请上传 JPG、PNG 或 WebP 图片。' }, { status: 415 })
    }
    if (file.size === 0 || file.size > maxFileSize) {
      return NextResponse.json({ error: '照片大小需在 1 字节至 5 MB 之间。' }, { status: 413 })
    }

    const [person] = await db.select({ id: lotteryPeople.id }).from(lotteryPeople).where(and(
      eq(lotteryPeople.id, personId),
      eq(lotteryPeople.userId, workspaceId),
    )).limit(1)
    if (!person) return NextResponse.json({ error: '找不到这位成员，请刷新后重试。' }, { status: 404 })

    const extension = file.type === 'image/jpeg' ? 'jpg' : file.type === 'image/png' ? 'png' : 'webp'
    const blob = await put(`lottery/people/${encodeURIComponent(personId)}/${crypto.randomUUID()}.${extension}`, file, {
      access: 'public',
      addRandomSuffix: false,
      contentType: file.type,
    })

    await db.update(lotteryPeople).set({ avatarUrl: blob.url }).where(and(
      eq(lotteryPeople.id, personId),
      eq(lotteryPeople.userId, workspaceId),
    ))

    return NextResponse.json({ avatar: blob.url }, { status: 201 })
  } catch (error) {
    console.error('[photo] 上传失败:', error)
    return NextResponse.json({ error: '照片上传失败，请检查存储配置后重试。' }, { status: 500 })
  }
}
