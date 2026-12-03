import { randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import { desc, eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { brainstormIdeas, brainstormSessions, brainstormVotes, lotteryDraws, lotteryGroups, lotteryPeople, lotteryTasks, lotteryTeams, lotteryTeamMembers, lotteryTeamRounds } from '@/lib/db/schema'
import { DEFAULT_LOTTERY_TASK_ID } from '@/lib/lottery-task'

const defaultTask = { id: DEFAULT_LOTTERY_TASK_ID, name: '年会幸运抽奖' }

export async function DELETE(request: Request) {
  try {
    const body: unknown = await request.json()
    if (!body || typeof body !== 'object' || !('id' in body) || typeof body.id !== 'string' || !body.id) {
      return NextResponse.json({ error: '请选择要删除的任务。' }, { status: 400 })
    }
    if (body.id === DEFAULT_LOTTERY_TASK_ID) {
      return NextResponse.json({ error: '默认抽奖任务不能删除。' }, { status: 400 })
    }

    const [task] = await db.select({ id: lotteryTasks.id }).from(lotteryTasks).where(eq(lotteryTasks.id, body.id)).limit(1)
    if (!task) return NextResponse.json({ error: '抽奖任务不存在或已删除。' }, { status: 404 })

    await db.delete(brainstormVotes).where(eq(brainstormVotes.userId, task.id))
    await db.delete(brainstormIdeas).where(eq(brainstormIdeas.userId, task.id))
    await db.delete(brainstormSessions).where(eq(brainstormSessions.userId, task.id))
    await db.delete(lotteryTeamMembers).where(eq(lotteryTeamMembers.userId, task.id))
    await db.delete(lotteryTeams).where(eq(lotteryTeams.userId, task.id))
    await db.delete(lotteryTeamRounds).where(eq(lotteryTeamRounds.userId, task.id))
    await db.delete(lotteryDraws).where(eq(lotteryDraws.userId, task.id))
    await db.delete(lotteryPeople).where(eq(lotteryPeople.userId, task.id))
    await db.delete(lotteryGroups).where(eq(lotteryGroups.userId, task.id))
    await db.delete(lotteryTasks).where(eq(lotteryTasks.id, task.id))
    return NextResponse.json({ deleted: true })
  } catch {
    return NextResponse.json({ error: '删除抽奖任务失败，请稍后重试。' }, { status: 500 })
  }
}

export async function GET() {
  try {
    await db.insert(lotteryTasks).values(defaultTask).onConflictDoNothing()
    const tasks = await db.select({ id: lotteryTasks.id, name: lotteryTasks.name }).from(lotteryTasks).orderBy(desc(lotteryTasks.createdAt))
    return NextResponse.json(tasks)
  } catch (error) {
    console.error('[tasks GET] 读取任务失败:', error)
    return NextResponse.json({ error: '抽奖任务暂时无法读取。' }, { status: 503 })
  }
}

export async function POST(request: Request) {
  try {
    const body: unknown = await request.json()
    if (!body || typeof body !== 'object' || !('name' in body) || typeof body.name !== 'string') {
      return NextResponse.json({ error: '请填写任务名称。' }, { status: 400 })
    }

    const name = body.name.trim()
    if (!name || name.length > 80) return NextResponse.json({ error: '任务名称需为 1 到 80 个字符。' }, { status: 400 })

    const [existing] = await db.select({ id: lotteryTasks.id }).from(lotteryTasks).where(eq(lotteryTasks.name, name)).limit(1)
    if (existing) return NextResponse.json({ error: '这个任务名称已存在。' }, { status: 409 })

    const [task] = await db.insert(lotteryTasks).values({ id: randomUUID(), name }).returning({ id: lotteryTasks.id, name: lotteryTasks.name })
    return NextResponse.json(task, { status: 201 })
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === '23505') {
      return NextResponse.json({ error: '这个任务名称已存在。' }, { status: 409 })
    }
    return NextResponse.json({ error: '新建抽奖任务失败，请稍后重试。' }, { status: 500 })
  }
}
