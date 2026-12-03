import { randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import { and, asc, eq, inArray } from 'drizzle-orm'
import { db } from '@/lib/db'
import { brainstormIdeas, brainstormSessions, brainstormVotes, lotteryPeople, lotteryTeams, lotteryTeamMembers, lotteryTeamRounds } from '@/lib/db/schema'
import { FRAMEWORKS, isFrameworkKey, isStage, isVisibility, normalizeSections, type SectionDef } from '@/lib/brainstorm-frameworks'
import { getLotteryTaskId } from '@/lib/lottery-task'

type JsonObject = Record<string, unknown>
function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const MAX_CONTENT = 280
const MAX_VOTES_TEAM = 3
const MAX_VOTES_FINAL = 3

type TeamRow = { id: string; name: string; sortOrder: number; members: { personId: string; personName: string; isLeader: boolean }[] }

async function loadTeams(userId: string, roundId: string): Promise<TeamRow[]> {
  const teams = await db.select({ id: lotteryTeams.id, name: lotteryTeams.name, sortOrder: lotteryTeams.sortOrder })
    .from(lotteryTeams).where(and(eq(lotteryTeams.userId, userId), eq(lotteryTeams.roundId, roundId))).orderBy(asc(lotteryTeams.sortOrder))
  if (teams.length === 0) return []
  const members = await db.select({ teamId: lotteryTeamMembers.teamId, personId: lotteryTeamMembers.personId, personName: lotteryTeamMembers.personName, isLeader: lotteryTeamMembers.isLeader })
    .from(lotteryTeamMembers).where(and(eq(lotteryTeamMembers.userId, userId), eq(lotteryTeamMembers.roundId, roundId)))
  const byTeam = new Map<string, TeamRow['members']>()
  for (const m of members) {
    const arr = byTeam.get(m.teamId) ?? []
    arr.push({ personId: m.personId, personName: m.personName, isLeader: m.isLeader })
    byTeam.set(m.teamId, arr)
  }
  return teams.map((team) => ({ id: team.id, name: team.name, sortOrder: team.sortOrder, members: byTeam.get(team.id) ?? [] }))
}

function collectingOpen(session: { stage: string; startedAt: Date | null; durationSeconds: number }) {
  if (session.stage !== 'collecting' || !session.startedAt) return false
  return Date.now() < session.startedAt.getTime() + session.durationSeconds * 1000
}

function personInTeam(team: TeamRow | undefined, personId: string) {
  return !!team && team.members.some((m) => m.personId === personId)
}

async function loadSession(userId: string, sessionId: string) {
  const [session] = await db.select().from(brainstormSessions)
    .where(and(eq(brainstormSessions.id, sessionId), eq(brainstormSessions.userId, userId))).limit(1)
  return session ?? null
}

// 名单里的 name 可能是邮箱（可被截断），显示名以 lottery_people.display_name 为准
async function loadDisplayNames(userId: string) {
  const rows = await db.select({ id: lotteryPeople.id, displayName: lotteryPeople.displayName })
    .from(lotteryPeople).where(eq(lotteryPeople.userId, userId))
  const map = new Map<string, string | null>()
  for (const row of rows) map.set(row.id, row.displayName)
  return map
}

// 队员链接按 sessionId 找活动：先按链接里的 taskId 查，查不到再按 sessionId 反查活动所属任务，
// 避免队员端因为 taskId 缺失或不一致而误报“活动不存在”。
async function resolveActivity(request: Request, sessionId: string) {
  const linkedUserId = await getLotteryTaskId(request)
  if (!linkedUserId) return { session: null }
  const direct = await loadSession(linkedUserId, sessionId)
  if (direct) return { session: direct }
  // 按 sessionId 反查活动所属任务：队员链接里可能没带 taskId（默认任务时省略），
  // 也可能带的是页面当前任务而与活动不一致。活动只能按 sessionId 唯一定位。
  const [owner] = await db.select({ userId: brainstormSessions.userId }).from(brainstormSessions)
    .where(eq(brainstormSessions.id, sessionId)).limit(1)
  return { session: owner ? await loadSession(owner.userId, sessionId) : null }
}

async function loadIdeas(userId: string, sessionId: string) {
  return db.select({
    id: brainstormIdeas.id, teamId: brainstormIdeas.teamId, sectionKey: brainstormIdeas.sectionKey,
    authorPersonId: brainstormIdeas.authorPersonId, content: brainstormIdeas.content, createdAt: brainstormIdeas.createdAt,
  }).from(brainstormIdeas).where(and(eq(brainstormIdeas.userId, userId), eq(brainstormIdeas.sessionId, sessionId)))
    .orderBy(asc(brainstormIdeas.createdAt))
}

async function loadVotes(userId: string, sessionId: string) {
  return db.select({ ideaId: brainstormVotes.ideaId, voterPersonId: brainstormVotes.voterPersonId, scope: brainstormVotes.scope })
    .from(brainstormVotes).where(and(eq(brainstormVotes.userId, userId), eq(brainstormVotes.sessionId, sessionId)))
}

// 队内 Top N：按团队分别计票，取票数最高（同票按创建先后）。没有想法的队不产生入围
function topByScope(ideas: { id: string; teamId: string; createdAt: Date }[], votes: { ideaId: string; scope: string }[], scope: string, perTeam: number) {
  const counts = new Map<string, number>()
  for (const vote of votes) if (vote.scope === scope) counts.set(vote.ideaId, (counts.get(vote.ideaId) ?? 0) + 1)
  const byTeam = new Map<string, { id: string; count: number; createdAt: Date }[]>()
  for (const idea of ideas) {
    const arr = byTeam.get(idea.teamId) ?? []
    arr.push({ id: idea.id, count: counts.get(idea.id) ?? 0, createdAt: idea.createdAt })
    byTeam.set(idea.teamId, arr)
  }
  const top = new Set<string>()
  for (const arr of byTeam.values()) {
    arr.sort((a, b) => b.count - a.count || a.createdAt.getTime() - b.createdAt.getTime())
    arr.slice(0, perTeam).forEach((item) => top.add(item.id))
  }
  return top
}

export async function GET(request: Request) {
  try {
    const url = new URL(request.url)
    const roundId = url.searchParams.get('roundId')
    const sessionId = url.searchParams.get('sessionId')

    // 队员扫码入口一般只有 sessionId（host 链接里不带 taskId 时用默认任务），
    // 因此允许用 sessionId 反查轮次与活动。
    let session: Awaited<ReturnType<typeof loadSession>> | null = null
    let taskId: string
    if (sessionId) {
      const resolved = await resolveActivity(request, sessionId)
      session = resolved.session
      const ownerId = session?.userId ?? (await getLotteryTaskId(request))
      if (!ownerId) return NextResponse.json({ error: '抽奖任务不存在，请刷新后重试。' }, { status: 404 })
      if (!session) return NextResponse.json({ error: '头脑风暴活动不存在，请刷新后重试。' }, { status: 404 })
      taskId = ownerId
    } else {
      const linked = await getLotteryTaskId(request)
      if (!linked) return NextResponse.json({ error: '抽奖任务不存在，请刷新后重试。' }, { status: 404 })
      taskId = linked
      if (!roundId) return NextResponse.json({ error: '缺少分队轮次。' }, { status: 400 })
      const [found] = await db.select().from(brainstormSessions)
        .where(and(eq(brainstormSessions.userId, taskId), eq(brainstormSessions.roundId, roundId))).limit(1)
      session = found ?? null
    }
    const userId = taskId
    const effectiveRoundId = session?.roundId ?? roundId!
    if (!session) return NextResponse.json({ session: null, teams: await loadTeams(userId, effectiveRoundId) })

    const teams = await loadTeams(userId, session.roundId)
    const ideas = await loadIdeas(userId, session.id)
    const votes = await loadVotes(userId, session.id)
    const viewerPersonId = url.searchParams.get('personId') || null
    const viewerTeam = viewerPersonId ? teams.find((team) => personInTeam(team, viewerPersonId)) ?? null : null

    // learner 视角：“看”的范围由 visibility 决定；“写”始终只限本队。看不到的队只给成员清单和票数统计，不给想法内容
    const isHost = url.searchParams.get('view') === 'host'
    const canSeeAll = session.visibility === 'all'
    // 主持人墙 always 汇总全部想法（链接只给主持人），无论队员端可见范围如何
    const seeAll = canSeeAll || isHost
    const teamVoteTop = topByScope(ideas, votes, 'team', MAX_VOTES_TEAM)
    const teamVotesById = new Map<string, number>()
    const finalVotesById = new Map<string, number>()
    for (const vote of votes) {
      const map = vote.scope === 'final' ? finalVotesById : teamVotesById
      map.set(vote.ideaId, (map.get(vote.ideaId) ?? 0) + 1)
    }

    const displayByPerson = await loadDisplayNames(userId)
    // 全场投票阶段对所有队员公开各队入围想法（入围内容已在队内投票中选出，需要让所有人能投别队的入围）
    const finalPublic = session.stage === 'final_vote' || session.stage === 'ended'
    const teamViews = teams.map((team) => {
      const teamIdeas = ideas.filter((idea) => idea.teamId === team.id)
      const visible = seeAll || finalPublic || (viewerTeam && viewerTeam.id === team.id)
      return {
        id: team.id,
        name: team.name,
        members: team.members.map((member) => ({ ...member, displayName: displayByPerson.get(member.personId) || member.personName })),
        ideaCount: teamIdeas.length,
        ideas: visible
          ? teamIdeas.map((idea) => ({
              id: idea.id, sectionKey: idea.sectionKey, authorPersonId: idea.authorPersonId,
              content: idea.content, createdAt: idea.createdAt,
              teamVotes: teamVotesById.get(idea.id) ?? 0,
              finalVotes: finalVotesById.get(idea.id) ?? 0,
              teamTop: teamVoteTop.has(idea.id),
            }))
          : null,
      }
    })

    return NextResponse.json({
      session: {
        id: session.id,
        roundId: session.roundId,
        framework: session.framework,
        visibility: session.visibility,
        sections: session.sections as SectionDef[],
        stage: session.stage,
        durationSeconds: session.durationSeconds,
        voteEnabled: session.voteEnabled,
        startedAt: session.startedAt,
        endedAt: session.endedAt,
        collectingOpen: collectingOpen(session),
      },
      teams: teamViews,
      viewer: viewerTeam ? { teamId: viewerTeam.id, personId: viewerPersonId } : null,
      myVotes: voter(votes, viewerPersonId),
    })
  } catch (error) {
    console.error('[brainstorm GET] 读取失败:', error)
    return NextResponse.json({ error: '头脑风暴数据读取失败，请稍后重试。' }, { status: 500 })
  }
}

function voter(votes: { ideaId: string; voterPersonId: string; scope: string }[], personId: string | null) {
  if (!personId) return { team: [] as string[], final: [] as string[] }
  return {
    team: votes.filter((v) => v.scope === 'team' && v.voterPersonId === personId).map((v) => v.ideaId),
    final: votes.filter((v) => v.scope === 'final' && v.voterPersonId === personId).map((v) => v.ideaId),
  }
}

export async function POST(request: Request) {
  try {
    const body: unknown = await request.json()
    if (!isObject(body)) return NextResponse.json({ error: '请求内容无效。' }, { status: 400 })
    const action = body.action

    // 开局必须带分队轮次所在的 taskId；队员操作（贴想法/投票）按 sessionId 定位活动所属任务，
    // 队员链接里不一定带 taskId，因此不能用请求里的 taskId 去限制。
    const linkedUserId = await getLotteryTaskId(request)
    if (!linkedUserId) return NextResponse.json({ error: '抽奖任务不存在，请刷新后重试。' }, { status: 404 })

    // 开局：新开一场活动。同一轮次上已有的活动会被替换（新活动覆盖旧活动）
    if (action === 'create') {
      const roundId = typeof body.roundId === 'string' ? body.roundId : ''
      if (!roundId) return NextResponse.json({ error: '缺少分队轮次。' }, { status: 400 })
      if (!isFrameworkKey(body.framework)) return NextResponse.json({ error: '未知的头脑风暴模板。' }, { status: 400 })
      const framework = body.framework
      const sectionList = normalizeSections(body.sections, framework, true)
      const duration = typeof body.durationSeconds === 'number' && body.durationSeconds >= 60 && body.durationSeconds <= 3600
        ? Math.round(body.durationSeconds) : FRAMEWORKS[framework].defaultDurationSeconds
      const visibility = isVisibility(body.visibility) ? body.visibility : 'team_only'
      const voteEnabled = body.voteEnabled !== false

      const [round] = await db.select({ id: lotteryTeamRounds.id }).from(lotteryTeamRounds)
        .where(and(eq(lotteryTeamRounds.id, roundId), eq(lotteryTeamRounds.userId, linkedUserId))).limit(1)
      if (!round) return NextResponse.json({ error: '分队轮次不存在，请刷新后重试。' }, { status: 404 })

      // 同一轮次只保留一场：清掉本轮旧场次、旧想法，以及这些旧想法的票（不影响其他轮次）
      const oldSessions = await db.select({ id: brainstormSessions.id }).from(brainstormSessions)
        .where(and(eq(brainstormSessions.userId, linkedUserId), eq(brainstormSessions.roundId, roundId)))
      const oldIdeas = await db.select({ id: brainstormIdeas.id }).from(brainstormIdeas)
        .where(and(eq(brainstormIdeas.userId, linkedUserId), eq(brainstormIdeas.roundId, roundId)))
      if (oldIdeas.length) await db.delete(brainstormVotes).where(inArray(brainstormVotes.ideaId, oldIdeas.map((idea) => idea.id)))
      await db.delete(brainstormIdeas).where(and(eq(brainstormIdeas.userId, linkedUserId), eq(brainstormIdeas.roundId, roundId)))
      if (oldSessions.length) await db.delete(brainstormSessions).where(inArray(brainstormSessions.id, oldSessions.map((s) => s.id)))

      const [created] = await db.insert(brainstormSessions).values({
        id: randomUUID(), userId: linkedUserId, roundId, framework, visibility, sections: sectionList,
        stage: 'collecting', durationSeconds: duration, voteEnabled, startedAt: new Date(),
      }).returning({ id: brainstormSessions.id })
      return NextResponse.json({ session: { id: created.id, roundId, framework } }, { status: 201 })
    }

    // 贴想法 / 投票 / 改阶段：活动可能属于与链接不同的任务，先按 sessionId 定位活动
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
    const activity = sessionId ? await resolveActivity(request, sessionId) : { session: null }
    const session = activity.session
    if (!session) return NextResponse.json({ error: '头脑风暴活动不存在，请刷新后重试。' }, { status: 404 })
    const userId = session.userId
    const teams = await loadTeams(userId, session.roundId)

    // 阶段切换 / 修改可见范围 / 重新计时
    if (action === 'update') {
      const patch: Record<string, unknown> = {}
      if (body.stage !== undefined) {
        if (!isStage(body.stage)) return NextResponse.json({ error: '阶段不正确。' }, { status: 400 })
        patch.stage = body.stage
        if (body.stage === 'ended') patch.endedAt = new Date()
      }
      if (isVisibility(body.visibility)) patch.visibility = body.visibility
      if (typeof body.durationSeconds === 'number' && body.durationSeconds >= 60 && body.durationSeconds <= 3600) {
        patch.durationSeconds = Math.round(body.durationSeconds)
      }
      if (body.restart === true) {
        patch.startedAt = new Date()
        patch.endedAt = null
        if (session.stage === 'ended') patch.stage = 'collecting'
      }
      if (!Object.keys(patch).length) return NextResponse.json({ error: '没有可更新的内容。' }, { status: 400 })
      const [updated] = await db.update(brainstormSessions).set(patch)
        .where(and(eq(brainstormSessions.id, session.id), eq(brainstormSessions.userId, userId))).returning({ id: brainstormSessions.id })
      return NextResponse.json({ session: { id: updated.id, stage: patch.stage ?? session.stage, visibility: patch.visibility ?? session.visibility } })
    }

    // 加想法：只在收集阶段且未超时可为；必须属于本队，且作者必须在该队
    if (action === 'addIdea') {
      const teamId = typeof body.teamId === 'string' ? body.teamId : ''
      const personId = typeof body.personId === 'string' ? body.personId : ''
      const content = typeof body.content === 'string' ? body.content.trim() : ''
      const sectionKey = typeof body.sectionKey === 'string' ? body.sectionKey.slice(0, 40) : ''
      const team = teams.find((t) => t.id === teamId)
      if (!team) return NextResponse.json({ error: '所在队伍不存在。' }, { status: 404 })
      if (!personInTeam(team, personId)) return NextResponse.json({ error: '你不在这一队，请从名单中选择自己。' }, { status: 403 })
      if (!content || content.length > MAX_CONTENT) return NextResponse.json({ error: `想法需为 1-${MAX_CONTENT} 个字符。` }, { status: 400 })
      if (!collectingOpen(session)) return NextResponse.json({ error: '收集阶段已结束。' }, { status: 409 })
      const sections = session.sections as SectionDef[]
      if (sections.length && !sections.some((s) => s.key === sectionKey)) return NextResponse.json({ error: '栏目不存在。' }, { status: 400 })
      const [idea] = await db.insert(brainstormIdeas).values({
        id: randomUUID(), userId, roundId: session.roundId, sessionId: session.id, teamId,
        sectionKey: sections.length ? sectionKey : '', authorPersonId: personId, content,
      }).returning({ id: brainstormSessions.id })
      return NextResponse.json({ idea }, { status: 201 })
    }

    // 投票：team 阶段只能投本队想法；final 阶段只能投各队 Top（队内票选出的入围想法）
    if (action === 'vote') {
      if (!session.voteEnabled) return NextResponse.json({ error: '本轮不投票。' }, { status: 409 })
      const ideaId = typeof body.ideaId === 'string' ? body.ideaId : ''
      const voterPersonId = typeof body.voterPersonId === 'string' ? body.voterPersonId : ''
      const scope = body.scope
      if (scope !== 'team' && scope !== 'final') return NextResponse.json({ error: '投票范围不正确。' }, { status: 400 })
      const [idea] = await db.select({ id: brainstormIdeas.id, teamId: brainstormIdeas.teamId }).from(brainstormIdeas)
        .where(and(eq(brainstormIdeas.id, ideaId), eq(brainstormIdeas.sessionId, session.id), eq(brainstormIdeas.userId, userId))).limit(1)
      if (!idea) return NextResponse.json({ error: '想法不存在。' }, { status: 404 })
      const voterTeam = teams.find((t) => personInTeam(t, voterPersonId))
      if (!voterTeam) return NextResponse.json({ error: '你不在本轮名单里，请从名单中选择自己。' }, { status: 403 })

      if (scope === 'team') {
        if (session.stage !== 'team_vote') return NextResponse.json({ error: '当前不在队内投票阶段。' }, { status: 409 })
        if (idea.teamId !== voterTeam.id) return NextResponse.json({ error: '只能给本队的想法投票。' }, { status: 403 })
      } else {
        if (session.stage !== 'final_vote') return NextResponse.json({ error: '当前不在全场投票阶段。' }, { status: 409 })
        const ideas = await loadIdeas(userId, session.id)
        const votes = await loadVotes(userId, session.id)
        const top = topByScope(ideas, votes, 'team', MAX_VOTES_TEAM)
        if (!top.has(idea.id)) return NextResponse.json({ error: '只能给入围想法投票。' }, { status: 403 })
      }

      // 限票数：同 scope 下同一人最多 N 票
      const myVotes = await db.select({ id: brainstormVotes.id, ideaId: brainstormVotes.ideaId }).from(brainstormVotes)
        .where(and(eq(brainstormVotes.sessionId, session.id), eq(brainstormVotes.voterPersonId, voterPersonId), eq(brainstormVotes.scope, scope)))
      if (myVotes.some((v) => v.ideaId === idea.id)) {
        // 再次点击 = 取消投票
        await db.delete(brainstormVotes).where(and(eq(brainstormVotes.ideaId, idea.id), eq(brainstormVotes.voterPersonId, voterPersonId), eq(brainstormVotes.userId, userId)))
        return NextResponse.json({ voted: false })
      }
      const limit = scope === 'team' ? MAX_VOTES_TEAM : MAX_VOTES_FINAL
      if (myVotes.length >= limit) return NextResponse.json({ error: `最多投 ${limit} 票，先取消一票再投。` }, { status: 409 })
      await db.insert(brainstormVotes).values({
        id: randomUUID(), userId, sessionId: session.id, ideaId: idea.id, voterPersonId, scope,
      }).onConflictDoNothing()
      return NextResponse.json({ voted: true })
    }

    return NextResponse.json({ error: '未知操作。' }, { status: 400 })
  } catch (error) {
    console.error('[brainstorm POST] 操作失败:', error)
    return NextResponse.json({ error: '头脑风暴操作失败，请稍后重试。' }, { status: 500 })
  }
}
