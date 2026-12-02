import { randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import { and, eq, inArray } from 'drizzle-orm'
import { db } from '@/lib/db'
import { lotteryDraws, lotteryPeople } from '@/lib/db/schema'
import { getLotteryTaskId } from '@/lib/lottery-task'

export async function POST(request: Request) {
  try {
    const workspaceId = await getLotteryTaskId(request)
    if (!workspaceId) return NextResponse.json({ error: '抽奖任务不存在，请刷新后重试。' }, { status: 404 })
    const body: unknown = await request.json()
    if (!body || typeof body !== 'object' || !('ids' in body) || !Array.isArray(body.ids)) {
      return NextResponse.json({ error: '抽奖数据格式不正确。' }, { status: 400 })
    }

    const ids = body.ids
    if (ids.length < 1 || ids.length > 20 || ids.some((id) => typeof id !== 'string') || new Set(ids).size !== ids.length) {
      return NextResponse.json({ error: '抽取人数无效。' }, { status: 400 })
    }

    const people = await db.select().from(lotteryPeople).where(and(
      eq(lotteryPeople.userId, workspaceId),
      inArray(lotteryPeople.id, ids),
    ))
    if (people.length !== ids.length) throw new Error('MEMBER_NOT_FOUND')

    const previousDraws = await db.select({ personId: lotteryDraws.personId }).from(lotteryDraws).where(eq(lotteryDraws.userId, workspaceId))
    const alreadyWon = new Set(previousDraws.map((draw) => draw.personId))
    if (people.some((person) => alreadyWon.has(person.id))) throw new Error('ALREADY_DRAWN')
    if (people.some((person) => person.excluded)) return NextResponse.json({ error: '候选名单里有成员已被排除参与抽奖，请刷新页面后重试。' }, { status: 409 })

    // HTTP 驱动不支持事务：靠 (userId, personId) 唯一索引 + ON CONFLICT 保证不重复中奖，
    // 并发冲突时回删本次已插入的记录，保持“要么全部中奖、要么全部不算”。
    const inserted = await db.insert(lotteryDraws).values(people.map((person) => ({
      id: randomUUID(),
      userId: workspaceId,
      personId: person.id,
      personName: person.displayName ?? person.name,
      group: person.group,
    }))).onConflictDoNothing().returning({ personId: lotteryDraws.personId })

    if (inserted.length !== people.length) {
      if (inserted.length > 0) {
        await db.delete(lotteryDraws).where(and(
          eq(lotteryDraws.userId, workspaceId),
          inArray(lotteryDraws.personId, inserted.map((row) => row.personId)),
        ))
      }
      throw new Error('ALREADY_DRAWN')
    }

    return NextResponse.json({
      winners: people.map(({ id, name, displayName, group, avatarUrl }) => ({ id, name: displayName ?? name, group, avatar: avatarUrl ?? undefined })),
    })
  } catch (error) {
    if (error instanceof Error && error.message === 'MEMBER_NOT_FOUND') {
      return NextResponse.json({ error: '名单已更新，请刷新后重试。' }, { status: 409 })
    }
    if (error instanceof Error && error.message === 'ALREADY_DRAWN') {
      return NextResponse.json({ error: '这位成员已经中过奖，请刷新后重试。' }, { status: 409 })
    }
    console.error('[draw] 抽奖失败:', error)
    return NextResponse.json({ error: '中奖结果保存失败，请稍后重试。' }, { status: 500 })
  }
}
