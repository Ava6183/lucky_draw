import { randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import { and, eq, inArray, ne } from 'drizzle-orm'
import { db } from '@/lib/db'
import { lotteryGroups, lotteryPeople } from '@/lib/db/schema'
import { getLotteryTaskId } from '@/lib/lottery-task'

const unassignedGroupName = '未分组'

type JsonObject = Record<string, unknown>

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isValidGroupName(name: unknown): name is string {
  return typeof name === 'string' && name.trim().length > 0 && name.trim().length <= 80
}

function isDuplicateKey(error: unknown) {
  return isObject(error) && error.code === '23505'
}

export async function POST(request: Request) {
  try {
    const workspaceId = await getLotteryTaskId(request)
    if (!workspaceId) return NextResponse.json({ error: '抽奖任务不存在，请刷新后重试。' }, { status: 404 })
    const body: unknown = await request.json()
    if (!isObject(body) || !isValidGroupName(body.name)) {
      return NextResponse.json({ error: '分组名称需为 1 到 80 个字符。' }, { status: 400 })
    }

    const name = body.name.trim()
    const [existing] = await db.select({ id: lotteryGroups.id }).from(lotteryGroups).where(and(
      eq(lotteryGroups.userId, workspaceId),
      eq(lotteryGroups.name, name),
    )).limit(1)
    if (existing) return NextResponse.json({ error: '这个分组名称已存在。' }, { status: 409 })

    const [group] = await db.insert(lotteryGroups).values({ id: randomUUID(), userId: workspaceId, name }).returning({ id: lotteryGroups.id, name: lotteryGroups.name })
    return NextResponse.json({ group }, { status: 201 })
  } catch (error) {
    if (isDuplicateKey(error)) return NextResponse.json({ error: '这个分组名称已存在。' }, { status: 409 })
    return NextResponse.json({ error: '分组创建失败，请稍后重试。' }, { status: 500 })
  }
}

export async function PATCH(request: Request) {
  try {
    const workspaceId = await getLotteryTaskId(request)
    if (!workspaceId) return NextResponse.json({ error: '抽奖任务不存在，请刷新后重试。' }, { status: 404 })
    const body: unknown = await request.json()
    if (!isObject(body)) return NextResponse.json({ error: '分组数据格式不正确。' }, { status: 400 })

    if ('assignments' in body) {
      if (!Array.isArray(body.assignments) || body.assignments.length > 200) {
        return NextResponse.json({ error: '一次最多调整 200 位成员。' }, { status: 400 })
      }

      const assignments = body.assignments.map((assignment: unknown) => {
        if (!isObject(assignment) || typeof assignment.personId !== 'string' || typeof assignment.groupId !== 'string') return null
        if (!assignment.personId || assignment.personId.length > 120 || !assignment.groupId || assignment.groupId.length > 120) return null
        return { personId: assignment.personId, groupId: assignment.groupId }
      })
      const validAssignments = assignments.filter((assignment): assignment is Exclude<typeof assignment, null> => assignment !== null)
      if (validAssignments.length !== assignments.length || new Set(validAssignments.map(({ personId }) => personId)).size !== validAssignments.length) {
        return NextResponse.json({ error: '成员分组数据无效。' }, { status: 400 })
      }
      if (validAssignments.length === 0) return NextResponse.json({ updated: 0 })

      const groupIds = Array.from(new Set(validAssignments.map(({ groupId }) => groupId)))
      const [groups, people] = await Promise.all([
        db.select({ id: lotteryGroups.id, name: lotteryGroups.name }).from(lotteryGroups).where(and(
          eq(lotteryGroups.userId, workspaceId),
          inArray(lotteryGroups.id, groupIds),
        )),
        db.select({ id: lotteryPeople.id }).from(lotteryPeople).where(and(
          eq(lotteryPeople.userId, workspaceId),
          inArray(lotteryPeople.id, validAssignments.map(({ personId }) => personId)),
        )),
      ])
      if (groups.length !== groupIds.length || people.length !== validAssignments.length) {
        return NextResponse.json({ error: '名单或分组已变化，请刷新后重试。' }, { status: 409 })
      }

      const groupNames = new Map(groups.map(({ id, name }) => [id, name]))
      for (const assignment of validAssignments) {
        await db.update(lotteryPeople).set({ group: groupNames.get(assignment.groupId)! }).where(and(
          eq(lotteryPeople.id, assignment.personId),
          eq(lotteryPeople.userId, workspaceId),
        ))
      }
      return NextResponse.json({ updated: validAssignments.length })
    }

    if (typeof body.id !== 'string' || !body.id || body.id.length > 120 || !isValidGroupName(body.name)) {
      return NextResponse.json({ error: '分组数据格式不正确。' }, { status: 400 })
    }

    const name = body.name.trim()
    const [current] = await db.select({ id: lotteryGroups.id, name: lotteryGroups.name }).from(lotteryGroups).where(and(
      eq(lotteryGroups.id, body.id),
      eq(lotteryGroups.userId, workspaceId),
    )).limit(1)
    if (!current) return NextResponse.json({ error: '分组不存在，请刷新后重试。' }, { status: 404 })
    if (current.name === unassignedGroupName && name !== unassignedGroupName) {
      return NextResponse.json({ error: '“未分组”是成员默认归属，不能重命名。' }, { status: 400 })
    }

    const [duplicate] = await db.select({ id: lotteryGroups.id }).from(lotteryGroups).where(and(
      eq(lotteryGroups.userId, workspaceId),
      eq(lotteryGroups.name, name),
      ne(lotteryGroups.id, current.id),
    )).limit(1)
    if (duplicate) return NextResponse.json({ error: '这个分组名称已存在。' }, { status: 409 })
    if (current.name === name) return NextResponse.json({ group: current, updated: 0 })

    // 先改成员再改分组行：即使中途失败，GET 接口会按成员数据自愈补齐分组行
    await db.update(lotteryPeople).set({ group: name }).where(and(
      eq(lotteryPeople.userId, workspaceId),
      eq(lotteryPeople.group, current.name),
    ))
    await db.update(lotteryGroups).set({ name }).where(and(
      eq(lotteryGroups.id, current.id),
      eq(lotteryGroups.userId, workspaceId),
    ))
    return NextResponse.json({ group: { id: current.id, name }, updated: 1 })
  } catch (error) {
    if (isDuplicateKey(error)) return NextResponse.json({ error: '这个分组名称已存在。' }, { status: 409 })
    console.error('[groups] 分组保存失败:', error)
    return NextResponse.json({ error: '分组保存失败，请稍后重试。' }, { status: 500 })
  }
}

export async function DELETE(request: Request) {
  try {
    const workspaceId = await getLotteryTaskId(request)
    if (!workspaceId) return NextResponse.json({ error: '抽奖任务不存在，请刷新后重试。' }, { status: 404 })
    const body: unknown = await request.json()
    if (!isObject(body) || typeof body.id !== 'string' || !body.id || body.id.length > 120) {
      return NextResponse.json({ error: '分组数据格式不正确。' }, { status: 400 })
    }

    const [group] = await db.select({ id: lotteryGroups.id, name: lotteryGroups.name }).from(lotteryGroups).where(and(
      eq(lotteryGroups.id, body.id),
      eq(lotteryGroups.userId, workspaceId),
    )).limit(1)
    if (!group) return NextResponse.json({ error: '分组不存在，请刷新后重试。' }, { status: 404 })
    if (group.name === unassignedGroupName) {
      return NextResponse.json({ error: '“未分组”是成员默认归属，不能删除。' }, { status: 400 })
    }

    const [unassignedGroup] = await db.select({ id: lotteryGroups.id }).from(lotteryGroups).where(and(
      eq(lotteryGroups.userId, workspaceId),
      eq(lotteryGroups.name, unassignedGroupName),
    )).limit(1)
    if (!unassignedGroup) return NextResponse.json({ error: '默认分组不可用，请刷新后重试。' }, { status: 409 })

    await db.update(lotteryPeople).set({ group: unassignedGroupName }).where(and(
      eq(lotteryPeople.userId, workspaceId),
      eq(lotteryPeople.group, group.name),
    ))
    await db.delete(lotteryGroups).where(and(
      eq(lotteryGroups.id, group.id),
      eq(lotteryGroups.userId, workspaceId),
    ))
    return NextResponse.json({ deleted: true })
  } catch {
    return NextResponse.json({ error: '分组删除失败，请稍后重试。' }, { status: 500 })
  }
}
