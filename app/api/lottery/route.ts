import { randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import { and, desc, eq, inArray } from 'drizzle-orm'
import { db } from '@/lib/db'
import { lotteryDraws, lotteryGroups, lotteryPeople } from '@/lib/db/schema'
import { DEFAULT_LOTTERY_TASK_ID, getLotteryTaskId } from '@/lib/lottery-task'
const starterPeople = [
  { id: 'p1', name: '林小满', group: '产品部' },
  { id: 'p2', name: '陈一舟', group: '设计部' },
  { id: 'p3', name: '周可可', group: '产品部' },
  { id: 'p4', name: '许知远', group: '研发部' },
  { id: 'p5', name: '沈星野', group: '市场部' },
  { id: 'p6', name: '苏念', group: '设计部' },
  { id: 'p7', name: '陆予安', group: '研发部' },
  { id: 'p8', name: '唐果', group: '产品部' },
]

export async function GET(request: Request) {
  try {
    const workspaceId = await getLotteryTaskId(request)
    if (!workspaceId) return NextResponse.json({ error: '抽奖任务不存在，请刷新后重试。' }, { status: 404 })
    const people = await db.select().from(lotteryPeople).where(eq(lotteryPeople.userId, workspaceId))
    const existingGroups = await db.select({ id: lotteryGroups.id }).from(lotteryGroups).where(eq(lotteryGroups.userId, workspaceId)).limit(1)
    if (people.length === 0 && existingGroups.length === 0 && workspaceId === DEFAULT_LOTTERY_TASK_ID) {
      await db.insert(lotteryPeople).values(starterPeople.map((person) => ({ ...person, userId: workspaceId }))).onConflictDoNothing()
    }

    const [savedPeople, draws] = await Promise.all([
      db.select().from(lotteryPeople).where(eq(lotteryPeople.userId, workspaceId)).orderBy(lotteryPeople.createdAt),
      db.select().from(lotteryDraws).where(eq(lotteryDraws.userId, workspaceId)).orderBy(desc(lotteryDraws.drawnAt)),
    ])

    const groupNames = Array.from(new Set([...savedPeople.map((person) => person.group), '未分组']))
    await db.insert(lotteryGroups).values(groupNames.map((name) => ({ id: randomUUID(), userId: workspaceId, name }))).onConflictDoNothing()
    const groups = await db.select({ id: lotteryGroups.id, name: lotteryGroups.name }).from(lotteryGroups).where(eq(lotteryGroups.userId, workspaceId)).orderBy(lotteryGroups.createdAt)

    return NextResponse.json({
      groups,
      people: savedPeople.map(({ id, name, displayName, group, description, avatarUrl, excluded }) => ({ id, name, displayName, group, description, avatar: avatarUrl ?? undefined, excluded })),
      drawnIds: draws.map((draw) => draw.personId),
      recent: draws.map((draw) => {
        const person = savedPeople.find((savedPerson) => savedPerson.id === draw.personId)
        return { id: draw.personId, name: draw.personName, group: draw.group, avatar: person?.avatarUrl ?? undefined }
      }),
    })
  } catch (error) {
    console.error('[lottery GET] 读取抽奖数据失败:', error)
    return NextResponse.json({ error: '无法读取抽奖数据，请检查数据库连接。' }, { status: 503 })
  }
}

export async function PATCH(request: Request) {
  try {
    const workspaceId = await getLotteryTaskId(request)
    if (!workspaceId) return NextResponse.json({ error: '抽奖任务不存在，请刷新后重试。' }, { status: 404 })
    const body: unknown = await request.json()
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: '请求内容无效。' }, { status: 400 })
    }

    // 排除开关：{ personId, excluded } 单人切换，排除者不参与抽奖（分队与名单不受影响）
    if ('personId' in body && 'excluded' in body) {
      const { personId, excluded } = body as { personId: unknown; excluded: unknown }
      if (typeof personId !== 'string' || !personId || personId.length > 120 || typeof excluded !== 'boolean') {
        return NextResponse.json({ error: '排除数据无效。' }, { status: 400 })
      }
      const updated = await db.update(lotteryPeople).set({ excluded }).where(and(
        eq(lotteryPeople.id, personId),
        eq(lotteryPeople.userId, workspaceId),
      )).returning({ id: lotteryPeople.id })
      if (!updated.length) return NextResponse.json({ error: '成员不存在，请刷新后重试。' }, { status: 404 })
      return NextResponse.json({ updated: true, excluded })
    }

    if (!('people' in body) || !Array.isArray(body.people)) {
      return NextResponse.json({ error: '人员说明数据格式不正确。' }, { status: 400 })
    }

    if (body.people.length > 200) {
      return NextResponse.json({ error: '一次最多更新 200 位成员。' }, { status: 400 })
    }

    const descriptions = body.people.map((person: unknown) => {
      if (!person || typeof person !== 'object' || !('id' in person) || !('description' in person)) return null
      const { id, description } = person
      if (typeof id !== 'string' || typeof description !== 'string' || !id || id.length > 120 || description.length > 240) return null
      let displayName: string | null = null
      if ('displayName' in person && person.displayName != null) {
        if (typeof person.displayName !== 'string' || person.displayName.length > 40) return null
        displayName = person.displayName.trim() || null
      }
      return { id, description: description.trim(), displayName }
    })
    const validDescriptions = descriptions.filter((person): person is Exclude<typeof person, null> => person !== null)
    if (validDescriptions.length === 0) return NextResponse.json({ updated: 0 })
    if (validDescriptions.length !== descriptions.length || new Set(validDescriptions.map(({ id }) => id)).size !== validDescriptions.length) {
      return NextResponse.json({ error: '人员说明内容无效。' }, { status: 400 })
    }

    const existingPeople = await db.select({ id: lotteryPeople.id }).from(lotteryPeople).where(and(
      eq(lotteryPeople.userId, workspaceId),
      inArray(lotteryPeople.id, validDescriptions.map(({ id }) => id)),
    ))
    if (existingPeople.length !== validDescriptions.length) {
      return NextResponse.json({ error: '名单已变化，请刷新后重试。' }, { status: 409 })
    }

    for (const person of validDescriptions) {
      await db.update(lotteryPeople).set({ description: person.description || null, displayName: person.displayName }).where(and(
        eq(lotteryPeople.id, person.id),
        eq(lotteryPeople.userId, workspaceId),
      ))
    }
    return NextResponse.json({ updated: validDescriptions.length })
  } catch (error) {
    console.error('[lottery PATCH] 说明保存失败:', error)
    return NextResponse.json({ error: '人员说明保存失败，请稍后重试。' }, { status: 500 })
  }
}

export async function DELETE(request: Request) {
  try {
    const workspaceId = await getLotteryTaskId(request)
    if (!workspaceId) return NextResponse.json({ error: '抽奖任务不存在，请刷新后重试。' }, { status: 404 })
    const body: unknown = await request.json().catch(() => null)
    if (body && typeof body === 'object' && 'personId' in body) {
      if (typeof body.personId !== 'string' || !body.personId || body.personId.length > 120) {
        return NextResponse.json({ error: '成员信息无效。' }, { status: 400 })
      }
      const [person] = await db.select({ id: lotteryPeople.id }).from(lotteryPeople).where(and(
        eq(lotteryPeople.id, body.personId),
        eq(lotteryPeople.userId, workspaceId),
      )).limit(1)
      if (!person) return NextResponse.json({ error: '成员不存在或已删除，请刷新后重试。' }, { status: 404 })

      await db.delete(lotteryDraws).where(and(
        eq(lotteryDraws.userId, workspaceId),
        eq(lotteryDraws.personId, person.id),
      ))
      await db.delete(lotteryPeople).where(and(
        eq(lotteryPeople.id, person.id),
        eq(lotteryPeople.userId, workspaceId),
      ))
      return NextResponse.json({ deleted: true })
    }

    await db.delete(lotteryDraws).where(eq(lotteryDraws.userId, workspaceId))
    return NextResponse.json({ reset: true })
  } catch (error) {
    console.error('[lottery DELETE] 删除或重置失败:', error)
    return NextResponse.json({ error: '成员删除或抽奖记录重置失败，请稍后重试。' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    const workspaceId = await getLotteryTaskId(request)
    if (!workspaceId) return NextResponse.json({ error: '抽奖任务不存在，请刷新后重试。' }, { status: 404 })
    const body: unknown = await request.json()
    if (!body || typeof body !== 'object' || !('people' in body) || !Array.isArray(body.people)) {
      return NextResponse.json({ error: '名单数据格式不正确。' }, { status: 400 })
    }

    if (body.people.length < 1 || body.people.length > 200) {
      return NextResponse.json({ error: '每次导入人数需在 1 到 200 人之间。' }, { status: 400 })
    }

    const additions = body.people.map((person: unknown) => {
      if (!person || typeof person !== 'object' || !('id' in person) || !('name' in person) || !('group' in person)) return null
      const { id, name, group } = person
      if (typeof id !== 'string' || typeof name !== 'string' || typeof group !== 'string') return null
      const trimmedName = name.trim()
      const trimmedGroup = group.trim()
      if (!id || !trimmedName || !trimmedGroup || id.length > 120 || trimmedName.length > 80 || trimmedGroup.length > 80) return null
      return { id, name: trimmedName, group: trimmedGroup, userId: workspaceId }
    })

    const validAdditions = additions.filter((person): person is Exclude<typeof person, null> => person !== null)
    if (validAdditions.length !== additions.length) {
      return NextResponse.json({ error: '成员姓名或分组无效。' }, { status: 400 })
    }

    await db.insert(lotteryPeople).values(validAdditions).onConflictDoNothing()
    return NextResponse.json({ added: validAdditions.length }, { status: 201 })
  } catch (error) {
    console.error('[lottery POST] 名单保存失败:', error)
    return NextResponse.json({ error: '名单保存失败，请稍后重试。' }, { status: 500 })
  }
}
