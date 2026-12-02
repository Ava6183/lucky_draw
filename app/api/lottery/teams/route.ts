import { randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import { and, asc, eq, inArray } from 'drizzle-orm'
import { db } from '@/lib/db'
import { lotteryPeople, lotteryTeams, lotteryTeamMembers, lotteryTeamRounds } from '@/lib/db/schema'
import { getLotteryTaskId } from '@/lib/lottery-task'

type JsonObject = Record<string, unknown>

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const MIN_TEAMS = 1
const MAX_TEAMS = 20
const MAX_ROUNDS_RETURNED = 30
const teamNamePool = ['红队', '橙队', '黄队', '绿队', '青队', '蓝队', '紫队', '粉队']
const fallbackTeamName = (index: number) => `第 ${index + 1} 队`

function teamNameFor(index: number) {
  return teamNamePool[index] ?? fallbackTeamName(index)
}

function shuffle<T>(items: T[]): T[] {
  const pool = [...items]
  for (let index = pool.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(Math.random() * (index + 1))
    ;[pool[index], pool[swap]] = [pool[swap], pool[index]]
  }
  return pool
}

function isValidTeamCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= MIN_TEAMS && value <= MAX_TEAMS
}

async function loadRoundTeams(userId: string, roundId: string) {
  const [round] = await db.select({ id: lotteryTeamRounds.id, label: lotteryTeamRounds.label, teamCount: lotteryTeamRounds.teamCount })
    .from(lotteryTeamRounds)
    .where(and(eq(lotteryTeamRounds.id, roundId), eq(lotteryTeamRounds.userId, userId)))
    .limit(1)
  if (!round) return null
  const teams = await db.select({ id: lotteryTeams.id, name: lotteryTeams.name, sortOrder: lotteryTeams.sortOrder })
    .from(lotteryTeams)
    .where(and(eq(lotteryTeams.roundId, roundId), eq(lotteryTeams.userId, userId)))
    .orderBy(asc(lotteryTeams.sortOrder))
  return { round, teams }
}

// 把人员按队伍数量尽量均分：前 extra 个队多 1 人
function dealEvenly<T>(items: T[], teamCount: number): T[][] {
  const buckets: T[][] = Array.from({ length: teamCount }, () => [])
  const base = Math.floor(items.length / teamCount)
  const extra = items.length % teamCount
  let cursor = 0
  for (let index = 0; index < teamCount; index += 1) {
    const size = base + (index < extra ? 1 : 0)
    buckets[index] = items.slice(cursor, cursor + size)
    cursor += size
  }
  return buckets
}

async function createRound(options: {
  userId: string
  teamNames: string[]
  membersPerTeam: { id: string; name: string }[][]
  assignLeaders: boolean
  lockedPersonIds?: Set<string>
  lockedLeaderPersonIds?: Set<string>
}) {
  const { userId, teamNames, membersPerTeam, assignLeaders, lockedPersonIds, lockedLeaderPersonIds } = options
  const existingRounds = await db.select({ id: lotteryTeamRounds.id })
    .from(lotteryTeamRounds)
    .where(eq(lotteryTeamRounds.userId, userId))
  const label = `第 ${existingRounds.length + 1} 轮`

  const [round] = await db.insert(lotteryTeamRounds)
    .values({ id: randomUUID(), userId, label, teamCount: teamNames.length })
    .returning({ id: lotteryTeamRounds.id, label: lotteryTeamRounds.label, teamCount: lotteryTeamRounds.teamCount })

  const teamRows = await db.insert(lotteryTeams)
    .values(teamNames.map((name, index) => ({ id: randomUUID(), userId, roundId: round.id, name, sortOrder: index })))
    .returning({ id: lotteryTeams.id, name: lotteryTeams.name, sortOrder: lotteryTeams.sortOrder })

  const memberValues = membersPerTeam.flatMap((members, teamIndex) => members.map((person) => ({
    id: randomUUID(),
    userId,
    roundId: round.id,
    teamId: teamRows[teamIndex].id,
    personId: person.id,
    personName: person.name,
    isLeader: lockedLeaderPersonIds?.has(person.id) ?? false,
    locked: lockedPersonIds?.has(person.id) ?? false,
  })))
  if (memberValues.length) await db.insert(lotteryTeamMembers).values(memberValues)

  if (assignLeaders) {
    for (const [teamIndex, team] of teamRows.entries()) {
      // 这队已经有锁定队长就不随机再抽一位，避免双队长
      if (membersPerTeam[teamIndex].some((person) => lockedLeaderPersonIds?.has(person.id))) continue
      const candidates = memberValues.filter((member) => member.teamId === team.id)
      if (!candidates.length) continue
      const [leader] = shuffle(candidates)
      await db.update(lotteryTeamMembers)
        .set({ isLeader: true })
        .where(and(eq(lotteryTeamMembers.id, leader.id), eq(lotteryTeamMembers.userId, userId)))
    }
  }

  return round
}

export async function GET(request: Request) {
  try {
    const workspaceId = await getLotteryTaskId(request)
    if (!workspaceId) return NextResponse.json({ error: '抽奖任务不存在，请刷新后重试。' }, { status: 404 })

    const rounds = await db.select({ id: lotteryTeamRounds.id, label: lotteryTeamRounds.label, teamCount: lotteryTeamRounds.teamCount, createdAt: lotteryTeamRounds.createdAt })
      .from(lotteryTeamRounds)
      .where(eq(lotteryTeamRounds.userId, workspaceId))
      .orderBy(asc(lotteryTeamRounds.createdAt))
      .limit(MAX_ROUNDS_RETURNED)
    if (!rounds.length) return NextResponse.json({ rounds: [] })

    const roundIds = rounds.map((round) => round.id)
    const [teams, members] = await Promise.all([
      db.select({ id: lotteryTeams.id, roundId: lotteryTeams.roundId, name: lotteryTeams.name, sortOrder: lotteryTeams.sortOrder })
        .from(lotteryTeams)
        .where(and(eq(lotteryTeams.userId, workspaceId), inArray(lotteryTeams.roundId, roundIds)))
        .orderBy(asc(lotteryTeams.sortOrder)),
      db.select({ id: lotteryTeamMembers.id, roundId: lotteryTeamMembers.roundId, teamId: lotteryTeamMembers.teamId, personId: lotteryTeamMembers.personId, personName: lotteryTeamMembers.personName, isLeader: lotteryTeamMembers.isLeader, locked: lotteryTeamMembers.locked })
        .from(lotteryTeamMembers)
        .where(and(eq(lotteryTeamMembers.userId, workspaceId), inArray(lotteryTeamMembers.roundId, roundIds))),
    ])

    return NextResponse.json({
      rounds: rounds.map((round) => ({
        id: round.id,
        label: round.label,
        teamCount: round.teamCount,
        createdAt: round.createdAt,
        teams: teams.filter((team) => team.roundId === round.id).map((team) => ({
          id: team.id,
          name: team.name,
          sortOrder: team.sortOrder,
          members: members
            .filter((member) => member.teamId === team.id)
            .sort((a, b) => (a.isLeader === b.isLeader ? a.personName.localeCompare(b.personName, 'zh') : a.isLeader ? -1 : 1))
            .map((member) => ({ id: member.id, personId: member.personId, personName: member.personName, isLeader: member.isLeader, locked: member.locked })),
        })),
      })).reverse(),
    })
  } catch (error) {
    console.error('[teams] 分队数据读取失败:', error)
    return NextResponse.json({ error: '分队数据读取失败，请稍后重试。' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    const workspaceId = await getLotteryTaskId(request)
    if (!workspaceId) return NextResponse.json({ error: '抽奖任务不存在，请刷新后重试。' }, { status: 404 })
    const body: unknown = await request.json()
    if (!isObject(body)) return NextResponse.json({ error: '分队数据格式不正确。' }, { status: 400 })

    // 重新洗牌：以某一轮为基准，锁定成员和锁定队长留在原队，其余成员重新随机均分
    if ('reshuffle' in body) {
      if (typeof body.reshuffle !== 'string' || !body.reshuffle || body.reshuffle.length > 120) {
        return NextResponse.json({ error: '分队数据格式不正确。' }, { status: 400 })
      }
      const source = await loadRoundTeams(workspaceId, body.reshuffle)
      if (!source) return NextResponse.json({ error: '要重洗的分队轮次不存在，请刷新后重试。' }, { status: 404 })

      const people = await db.select({ id: lotteryPeople.id, name: lotteryPeople.name })
        .from(lotteryPeople)
        .where(eq(lotteryPeople.userId, workspaceId))
      const peopleById = new Map(people.map((person) => [person.id, person]))
      const sourceMembers = await db.select({ teamId: lotteryTeamMembers.teamId, personId: lotteryTeamMembers.personId, personName: lotteryTeamMembers.personName, isLeader: lotteryTeamMembers.isLeader, locked: lotteryTeamMembers.locked })
        .from(lotteryTeamMembers)
        .where(and(eq(lotteryTeamMembers.roundId, source.round.id), eq(lotteryTeamMembers.userId, workspaceId)))

      const lockedLeaderIds = new Set<string>()
      const placedByTeamIndex = source.teams.map(() => [] as { id: string; name: string }[])
      for (const member of sourceMembers) {
        if (!member.locked) continue
        const person = peopleById.get(member.personId)
        const teamIndex = source.teams.findIndex((team) => team.id === member.teamId)
        if (!person || teamIndex === -1) continue
        placedByTeamIndex[teamIndex].push(person)
        if (member.isLeader) lockedLeaderIds.add(member.personId)
      }

      const placedIds = new Set(placedByTeamIndex.flat().map((person) => person.id))
      const rest = shuffle(people.filter((person) => !placedIds.has(person.id)))
      // 剩余成员轮流塞进当前人数最少的队，保证尽量均衡
      const cursors = placedByTeamIndex.map((members) => members.length)
      for (const person of rest) {
        let target = 0
        for (let index = 1; index < cursors.length; index += 1) {
          if (cursors[index] < cursors[target]) target = index
        }
        placedByTeamIndex[target].push(person)
        cursors[target] += 1
      }

      const lockedCarriedIds = new Set(placedByTeamIndex.flat().filter((person) => {
        const sourceMember = sourceMembers.find((member) => member.personId === person.id)
        return sourceMember?.locked ?? false
      }).map((person) => person.id))
      const round = await createRound({
        userId: workspaceId,
        teamNames: source.teams.map((team) => team.name),
        membersPerTeam: placedByTeamIndex,
        assignLeaders: body.assignLeaders === true,
        lockedPersonIds: lockedCarriedIds,
        lockedLeaderPersonIds: lockedLeaderIds,
      })
      // 锁定队长的队长身份按队伍序号搬进新一轮（锁定标记已由 createRound 处理）
      if (lockedLeaderIds.size) {
        const sourceLeaderByTeamIndex = new Map<number, string>()
        for (const member of sourceMembers) {
          if (!member.locked || !member.isLeader) continue
          const teamIndex = source.teams.findIndex((team) => team.id === member.teamId)
          if (teamIndex !== -1) sourceLeaderByTeamIndex.set(teamIndex, member.personId)
        }
        const newMembers = await db.select({ id: lotteryTeamMembers.id, personId: lotteryTeamMembers.personId, teamId: lotteryTeamMembers.teamId })
          .from(lotteryTeamMembers)
          .where(and(eq(lotteryTeamMembers.roundId, round.id), eq(lotteryTeamMembers.userId, workspaceId)))
        const newTeams = await db.select({ id: lotteryTeams.id, sortOrder: lotteryTeams.sortOrder })
          .from(lotteryTeams)
          .where(and(eq(lotteryTeams.roundId, round.id), eq(lotteryTeams.userId, workspaceId)))
          .orderBy(asc(lotteryTeams.sortOrder))
        const newTeamIndexByTeamId = new Map(newTeams.map((team, index) => [team.id, index] as const))
        for (const member of newMembers) {
          const teamIndex = newTeamIndexByTeamId.get(member.teamId)
          if (teamIndex === undefined) continue
          if (sourceLeaderByTeamIndex.get(teamIndex) === member.personId) {
            await db.update(lotteryTeamMembers).set({ isLeader: true, locked: true })
              .where(and(eq(lotteryTeamMembers.id, member.id), eq(lotteryTeamMembers.userId, workspaceId)))
          }
        }
      }
      return NextResponse.json({ round }, { status: 201 })
    }

    const teamCount = body.teamCount
    if (!isValidTeamCount(teamCount)) {
      return NextResponse.json({ error: `队伍数量需在 ${MIN_TEAMS} 到 ${MAX_TEAMS} 之间。` }, { status: 400 })
    }

    // 手动分队：只建空队伍，成员由前端逐个指派
    if (body.mode === 'manual') {
      const round = await createRound({
        userId: workspaceId,
        teamNames: Array.from({ length: teamCount }, (_, index) => teamNameFor(index)),
        membersPerTeam: Array.from({ length: teamCount }, () => []),
        assignLeaders: false,
      })
      return NextResponse.json({ round }, { status: 201 })
    }

    // 先选队长分队：指定的队长锚定各队（并锁定），其余成员随机均分
    if (body.mode === 'leaderFirst') {
      if (!Array.isArray(body.leaderPersonIds) || body.leaderPersonIds.length > teamCount || body.leaderPersonIds.length === 0) {
        return NextResponse.json({ error: `需要指定 1 到 ${teamCount} 位队长。` }, { status: 400 })
      }
      const leaderIds = Array.from(new Set(body.leaderPersonIds.filter((id: unknown): id is string => typeof id === 'string' && id.length > 0 && id.length <= 120)))
      if (leaderIds.length !== body.leaderPersonIds.length) {
        return NextResponse.json({ error: '队长数据无效。' }, { status: 400 })
      }

      const people = await db.select({ id: lotteryPeople.id, name: lotteryPeople.name })
        .from(lotteryPeople)
        .where(eq(lotteryPeople.userId, workspaceId))
      if (people.length < teamCount) {
        return NextResponse.json({ error: `当前名单只有 ${people.length} 位成员，分不出 ${teamCount} 个队。` }, { status: 400 })
      }
      const peopleById = new Map(people.map((person) => [person.id, person]))
      const missingLeaders = leaderIds.filter((id) => !peopleById.has(id))
      if (missingLeaders.length) {
        return NextResponse.json({ error: '部分指定的队长不在名单里，请刷新后重试。' }, { status: 400 })
      }

      const leaderSet = new Set(leaderIds)
      const leaderPeople = leaderIds.map((id) => peopleById.get(id)!)
      // 剩余成员轮流塞进当前人数最少的队（队长占位计入股子），保证各队总人数尽量均衡
      const buckets: { id: string; name: string }[][] = Array.from({ length: teamCount }, (_, index) => leaderPeople[index] ? [leaderPeople[index]] : [])
      const cursors = buckets.map((bucket) => bucket.length)
      for (const person of shuffle(people.filter((item) => !leaderSet.has(item.id)))) {
        let target = 0
        for (let index = 1; index < cursors.length; index += 1) {
          if (cursors[index] < cursors[target]) target = index
        }
        buckets[target].push(person)
        cursors[target] += 1
      }
      const round = await createRound({
        userId: workspaceId,
        teamNames: Array.from({ length: teamCount }, (_, index) => teamNameFor(index)),
        membersPerTeam: buckets,
        assignLeaders: body.assignLeaders === true,
        lockedPersonIds: leaderSet,
        lockedLeaderPersonIds: leaderSet,
      })
      return NextResponse.json({ round }, { status: 201 })
    }

    // 随机分队：全场成员打乱后均分，可顺手每组随机抽一位队长
    const people = await db.select({ id: lotteryPeople.id, name: lotteryPeople.name })
      .from(lotteryPeople)
      .where(eq(lotteryPeople.userId, workspaceId))
    if (body.mode === 'random') {
      if (people.length < teamCount) {
        return NextResponse.json({ error: `当前名单只有 ${people.length} 位成员，分不出 ${teamCount} 个队。` }, { status: 400 })
      }
      const shuffled = shuffle(people)
      const buckets = dealEvenly(shuffled, teamCount)
      const round = await createRound({
        userId: workspaceId,
        teamNames: Array.from({ length: teamCount }, (_, index) => teamNameFor(index)),
        membersPerTeam: buckets,
        assignLeaders: body.assignLeaders === true,
      })
      return NextResponse.json({ round }, { status: 201 })
    }

    return NextResponse.json({ error: '分队方式不正确，请刷新后重试。' }, { status: 400 })
  } catch (error) {
    console.error('[teams] 分队失败:', error)
    return NextResponse.json({ error: '分队失败，请稍后重试。' }, { status: 500 })
  }
}

export async function PATCH(request: Request) {
  try {
    const workspaceId = await getLotteryTaskId(request)
    if (!workspaceId) return NextResponse.json({ error: '抽奖任务不存在，请刷新后重试。' }, { status: 404 })
    const body: unknown = await request.json()
    if (!isObject(body) || typeof body.action !== 'string') {
      return NextResponse.json({ error: '分队数据格式不正确。' }, { status: 400 })
    }

    const roundIdOf = (value: unknown) => typeof value === 'string' && value && value.length <= 120 ? value : null

    // 设/摘 队长：同队只保留一位队长
    if (body.action === 'setLeader') {
      const roundId = roundIdOf(body.roundId)
      const personId = roundIdOf(body.personId)
      if (!roundId || !personId || typeof body.isLeader !== 'boolean') {
        return NextResponse.json({ error: '队长数据格式不正确。' }, { status: 400 })
      }
      const [member] = await db.select({ id: lotteryTeamMembers.id, teamId: lotteryTeamMembers.teamId })
        .from(lotteryTeamMembers)
        .where(and(eq(lotteryTeamMembers.roundId, roundId), eq(lotteryTeamMembers.personId, personId), eq(lotteryTeamMembers.userId, workspaceId)))
        .limit(1)
      if (!member) return NextResponse.json({ error: '成员不在这轮分队里，请刷新后重试。' }, { status: 404 })

      if (body.isLeader) {
        await db.update(lotteryTeamMembers).set({ isLeader: false })
          .where(and(eq(lotteryTeamMembers.teamId, member.teamId), eq(lotteryTeamMembers.userId, workspaceId)))
      }
      await db.update(lotteryTeamMembers).set({ isLeader: body.isLeader })
        .where(and(eq(lotteryTeamMembers.id, member.id), eq(lotteryTeamMembers.userId, workspaceId)))
      return NextResponse.json({ updated: 1 })
    }

    // 组内随机抽队长
    if (body.action === 'randomLeader') {
      const teamId = roundIdOf(body.teamId)
      if (!teamId) return NextResponse.json({ error: '队长数据格式不正确。' }, { status: 400 })
      const [team] = await db.select({ id: lotteryTeams.id })
        .from(lotteryTeams)
        .where(and(eq(lotteryTeams.id, teamId), eq(lotteryTeams.userId, workspaceId)))
        .limit(1)
      if (!team) return NextResponse.json({ error: '小队不存在，请刷新后重试。' }, { status: 404 })
      const members = await db.select({ id: lotteryTeamMembers.id })
        .from(lotteryTeamMembers)
        .where(and(eq(lotteryTeamMembers.teamId, teamId), eq(lotteryTeamMembers.userId, workspaceId)))
      if (!members.length) return NextResponse.json({ error: '这支队伍还没有成员，先指派队员再选队长。' }, { status: 400 })
      const [leader] = shuffle(members)
      await db.update(lotteryTeamMembers).set({ isLeader: false })
        .where(and(eq(lotteryTeamMembers.teamId, teamId), eq(lotteryTeamMembers.userId, workspaceId)))
      await db.update(lotteryTeamMembers).set({ isLeader: true })
        .where(and(eq(lotteryTeamMembers.id, leader.id), eq(lotteryTeamMembers.userId, workspaceId)))
      return NextResponse.json({ updated: 1 })
    }

    // 指派/移动成员：把某人放进某队（同一轮内每人只能在一队），移动后队长身份清空
    if (body.action === 'assignPerson') {
      const roundId = roundIdOf(body.roundId)
      const personId = roundIdOf(body.personId)
      const teamId = roundIdOf(body.teamId)
      if (!roundId || !personId || !teamId) return NextResponse.json({ error: '成员指派数据格式不正确。' }, { status: 400 })
      const [team] = await db.select({ id: lotteryTeams.id })
        .from(lotteryTeams)
        .where(and(eq(lotteryTeams.id, teamId), eq(lotteryTeams.roundId, roundId), eq(lotteryTeams.userId, workspaceId)))
        .limit(1)
      if (!team) return NextResponse.json({ error: '目标小队不存在，请刷新后重试。' }, { status: 404 })
      const [person] = await db.select({ id: lotteryPeople.id, name: lotteryPeople.name })
        .from(lotteryPeople)
        .where(and(eq(lotteryPeople.id, personId), eq(lotteryPeople.userId, workspaceId)))
        .limit(1)
      if (!person) return NextResponse.json({ error: '成员不在名单里，请刷新后重试。' }, { status: 404 })

      await db.insert(lotteryTeamMembers)
        .values({ id: randomUUID(), userId: workspaceId, roundId, teamId, personId: person.id, personName: person.name, isLeader: false, locked: false })
        .onConflictDoUpdate({
          target: [lotteryTeamMembers.roundId, lotteryTeamMembers.personId],
          set: { teamId, isLeader: false },
        })
      return NextResponse.json({ updated: 1 })
    }

    // 锁定成员：重洗牌时留在原队
    if (body.action === 'toggleLock') {
      const roundId = roundIdOf(body.roundId)
      const personId = roundIdOf(body.personId)
      if (!roundId || !personId || typeof body.locked !== 'boolean') {
        return NextResponse.json({ error: '锁定数据格式不正确。' }, { status: 400 })
      }
      const result = await db.update(lotteryTeamMembers)
        .set({ locked: body.locked })
        .where(and(eq(lotteryTeamMembers.roundId, roundId), eq(lotteryTeamMembers.personId, personId), eq(lotteryTeamMembers.userId, workspaceId)))
        .returning({ id: lotteryTeamMembers.id })
      if (!result.length) return NextResponse.json({ error: '成员不在这轮分队里，请刷新后重试。' }, { status: 404 })
      return NextResponse.json({ updated: result.length })
    }

    // 队伍改名
    if (body.action === 'renameTeam') {
      const teamId = roundIdOf(body.teamId)
      const name = typeof body.name === 'string' ? body.name.trim() : ''
      if (!teamId || !name || name.length > 40) return NextResponse.json({ error: '队伍名称需为 1 到 40 个字符。' }, { status: 400 })
      const result = await db.update(lotteryTeams)
        .set({ name })
        .where(and(eq(lotteryTeams.id, teamId), eq(lotteryTeams.userId, workspaceId)))
        .returning({ id: lotteryTeams.id })
      if (!result.length) return NextResponse.json({ error: '小队不存在，请刷新后重试。' }, { status: 404 })
      return NextResponse.json({ updated: 1 })
    }

    return NextResponse.json({ error: '分队操作类型不正确。' }, { status: 400 })
  } catch (error) {
    console.error('[teams] 分队调整失败:', error)
    return NextResponse.json({ error: '分队调整失败，请稍后重试。' }, { status: 500 })
  }
}

export async function DELETE(request: Request) {
  try {
    const workspaceId = await getLotteryTaskId(request)
    if (!workspaceId) return NextResponse.json({ error: '抽奖任务不存在，请刷新后重试。' }, { status: 404 })
    const body: unknown = await request.json()
    if (!isObject(body) || typeof body.id !== 'string' || !body.id || body.id.length > 120) {
      return NextResponse.json({ error: '分队数据格式不正确。' }, { status: 400 })
    }

    const [round] = await db.select({ id: lotteryTeamRounds.id })
      .from(lotteryTeamRounds)
      .where(and(eq(lotteryTeamRounds.id, body.id), eq(lotteryTeamRounds.userId, workspaceId)))
      .limit(1)
    if (!round) return NextResponse.json({ error: '分队轮次不存在，请刷新后重试。' }, { status: 404 })

    await db.delete(lotteryTeamMembers).where(and(eq(lotteryTeamMembers.roundId, round.id), eq(lotteryTeamMembers.userId, workspaceId)))
    await db.delete(lotteryTeams).where(and(eq(lotteryTeams.roundId, round.id), eq(lotteryTeams.userId, workspaceId)))
    await db.delete(lotteryTeamRounds).where(and(eq(lotteryTeamRounds.id, round.id), eq(lotteryTeamRounds.userId, workspaceId)))
    return NextResponse.json({ deleted: true })
  } catch (error) {
    console.error('[teams] 分队删除失败:', error)
    return NextResponse.json({ error: '分队删除失败，请稍后重试。' }, { status: 500 })
  }
}
