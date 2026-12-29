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
  const [teams, members] = await Promise.all([
    db.select({ id: lotteryTeams.id, name: lotteryTeams.name, sortOrder: lotteryTeams.sortOrder })
      .from(lotteryTeams).where(and(eq(lotteryTeams.userId, userId), eq(lotteryTeams.roundId, roundId))).orderBy(asc(lotteryTeams.sortOrder)),
    db.select({ teamId: lotteryTeamMembers.teamId, personId: lotteryTeamMembers.personId, personName: lotteryTeamMembers.personName, isLeader: lotteryTeamMembers.isLeader })
      .from(lotteryTeamMembers).where(and(eq(lotteryTeamMembers.userId, userId), eq(lotteryTeamMembers.roundId, roundId))),
  ])
  if (teams.length === 0) return []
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

async function loadSessionById(sessionId: string) {
  const [session] = await db.select().from(brainstormSessions)
    .where(eq(brainstormSessions.id, sessionId)).limit(1)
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
    let session: Awaited<ReturnType<typeof loadSessionById>> | null = null
    let taskId: string
    if (sessionId) {
      session = await loadSessionById(sessionId)
      if (!session) return NextResponse.json({ error: '头脑风暴活动不存在，请刷新后重试。' }, { status: 404 })
      taskId = session.userId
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

    const [teams, ideas, votes, displayByPerson] = await Promise.all([
      loadTeams(userId, session.roundId),
      loadIdeas(userId, session.id),
      loadVotes(userId, session.id),
      loadDisplayNames(userId),
    ])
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

    // 全场投票阶段对所有队员公开各队入围想法（入围内容已在队内投票中选出，需要让所有人能投别队的入围）
    const finalPublic = session.stage === 'final_vote' || session.stage === 'ended'
    const teamViews = teams.map((team) => {
      const teamIdeas = ideas.filter((idea) => idea.teamId === team.id)
      const activeMemberCount = new Set(teamIdeas.map((idea) => idea.authorPersonId)).size
      const visible = seeAll || finalPublic || (viewerTeam && viewerTeam.id === team.id)
      return {
        id: team.id,
        name: team.name,
        members: team.members.map((member) => ({ ...member, displayName: displayByPerson.get(member.personId) || member.personName })),
        ideaCount: teamIdeas.length,
        activeMemberCount,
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

    // 开局：新开一场活动。同一轮次上已有的活动会被替换（新活动覆盖旧活动）
    if (action === 'create') {
      const linkedUserId = await getLotteryTaskId(request)
      if (!linkedUserId) return NextResponse.json({ error: '抽奖任务不存在，请刷新后重试。' }, { status: 404 })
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
      const [oldSessions, oldIdeas] = await Promise.all([
        db.select({ id: brainstormSessions.id }).from(brainstormSessions)
          .where(and(eq(brainstormSessions.userId, linkedUserId), eq(brainstormSessions.roundId, roundId))),
        db.select({ id: brainstormIdeas.id }).from(brainstormIdeas)
          .where(and(eq(brainstormIdeas.userId, linkedUserId), eq(brainstormIdeas.roundId, roundId))),
      ])
      if (oldIdeas.length) await db.delete(brainstormVotes).where(inArray(brainstormVotes.ideaId, oldIdeas.map((idea) => idea.id)))
      await Promise.all([
        db.delete(brainstormIdeas).where(and(eq(brainstormIdeas.userId, linkedUserId), eq(brainstormIdeas.roundId, roundId))),
        oldSessions.length ? db.delete(brainstormSessions).where(inArray(brainstormSessions.id, oldSessions.map((s) => s.id))) : Promise.resolve(),
      ])

      const [created] = await db.insert(brainstormSessions).values({
        id: randomUUID(), userId: linkedUserId, roundId, framework, visibility, sections: sectionList,
        stage: 'collecting', durationSeconds: duration, voteEnabled, startedAt: new Date(),
      }).returning({ id: brainstormSessions.id })
      return NextResponse.json({ session: { id: created.id, roundId, framework } }, { status: 201 })
    }

    // 贴想法 / 投票 / 改阶段：直接按 sessionId 主键定位活动（1 次 SQL）
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
    const session = sessionId ? await loadSessionById(sessionId) : null
    if (!session) return NextResponse.json({ error: '头脑风暴活动不存在，请刷新后重试。' }, { status: 404 })
    const userId = session.userId

    // 阶段切换 / 修改可见范围 / 重新计时 / 加时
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
      if (typeof body.extendSeconds === 'number' && body.extendSeconds >= 30 && body.extendSeconds <= 1800) {
        if (session.stage !== 'collecting') return NextResponse.json({ error: '只有收集阶段可以加时。' }, { status: 409 })
        const extra = Math.round(body.extendSeconds)
        const now = Date.now()
        const end = session.startedAt ? session.startedAt.getTime() + session.durationSeconds * 1000 : 0
        if (!session.startedAt || end <= now) {
          patch.startedAt = new Date(now)
          patch.durationSeconds = extra
        } else {
          patch.durationSeconds = Math.min(7200, session.durationSeconds + extra)
        }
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
      if (!content || content.length > MAX_CONTENT) return NextResponse.json({ error: `想法需为 1-${MAX_CONTENT} 个字符。` }, { status: 400 })
      if (!collectingOpen(session)) return NextResponse.json({ error: '收集阶段已结束。' }, { status: 409 })
      const sections = session.sections as SectionDef[]
      if (sections.length && !sections.some((s) => s.key === sectionKey)) return NextResponse.json({ error: '栏目不存在。' }, { status: 400 })
      const teams = await loadTeams(userId, session.roundId)
      const team = teams.find((t) => t.id === teamId)
      if (!team) return NextResponse.json({ error: '所在队伍不存在。' }, { status: 404 })
      if (!personInTeam(team, personId)) return NextResponse.json({ error: '你不在这一队，请从名单中选择自己。' }, { status: 403 })
      const [idea] = await db.insert(brainstormIdeas).values({
        id: randomUUID(), userId, roundId: session.roundId, sessionId: session.id, teamId,
        sectionKey: sections.length ? sectionKey : '', authorPersonId: personId, content,
      }).returning({ id: brainstormIdeas.id })
      return NextResponse.json({ idea }, { status: 201 })
    }

    // 编辑想法：仅收集阶段且未超时，作者本人可修改自己的想法
    if (action === 'editIdea') {
      const ideaId = typeof body.ideaId === 'string' ? body.ideaId : ''
      const personId = typeof body.personId === 'string' ? body.personId : ''
      const content = typeof body.content === 'string' ? body.content.trim() : ''
      if (!content || content.length > MAX_CONTENT) return NextResponse.json({ error: `想法需为 1-${MAX_CONTENT} 个字符。` }, { status: 400 })
      if (!collectingOpen(session)) return NextResponse.json({ error: '收集阶段已结束，不能再修改。' }, { status: 409 })
      const [teams, [idea]] = await Promise.all([
        loadTeams(userId, session.roundId),
        db.select({ id: brainstormIdeas.id, teamId: brainstormIdeas.teamId, authorPersonId: brainstormIdeas.authorPersonId })
          .from(brainstormIdeas)
          .where(and(eq(brainstormIdeas.id, ideaId), eq(brainstormIdeas.sessionId, session.id), eq(brainstormIdeas.userId, userId)))
          .limit(1),
      ])
      if (!idea) return NextResponse.json({ error: '想法不存在。' }, { status: 404 })
      if (idea.authorPersonId !== personId) return NextResponse.json({ error: '只能修改自己写的想法。' }, { status: 403 })
      const team = teams.find((t) => t.id === idea.teamId)
      if (!personInTeam(team, personId)) return NextResponse.json({ error: '你不在这一队，请从名单中选择自己。' }, { status: 403 })
      await db.update(brainstormIdeas).set({ content })
        .where(and(eq(brainstormIdeas.id, idea.id), eq(brainstormIdeas.userId, userId)))
      return NextResponse.json({ updated: true })
    }

    // 删除想法：队员收集阶段可删自己的；主持人（host: true）任意阶段可删任意想法，并清理关联票
    if (action === 'deleteIdea') {
      const ideaId = typeof body.ideaId === 'string' ? body.ideaId : ''
      const personId = typeof body.personId === 'string' ? body.personId : ''
      const isHost = body.host === true
      const ideaQuery = db.select({ id: brainstormIdeas.id, teamId: brainstormIdeas.teamId, authorPersonId: brainstormIdeas.authorPersonId })
        .from(brainstormIdeas)
        .where(and(eq(brainstormIdeas.id, ideaId), eq(brainstormIdeas.sessionId, session.id), eq(brainstormIdeas.userId, userId)))
        .limit(1)
      const [teams, [idea]] = isHost
        ? [[] as TeamRow[], await ideaQuery]
        : await Promise.all([loadTeams(userId, session.roundId), ideaQuery])
      if (!idea) return NextResponse.json({ error: '想法不存在。' }, { status: 404 })
      if (!isHost) {
        if (!collectingOpen(session)) return NextResponse.json({ error: '收集阶段已结束，不能再撤回。' }, { status: 409 })
        if (idea.authorPersonId !== personId) return NextResponse.json({ error: '只能撤回自己写的想法。' }, { status: 403 })
        const team = teams.find((t) => t.id === idea.teamId)
        if (!personInTeam(team, personId)) return NextResponse.json({ error: '你不在这一队，请从名单中选择自己。' }, { status: 403 })
      }
      await Promise.all([
        db.delete(brainstormVotes).where(and(eq(brainstormVotes.ideaId, idea.id), eq(brainstormVotes.userId, userId))),
        db.delete(brainstormIdeas).where(and(eq(brainstormIdeas.id, idea.id), eq(brainstormIdeas.userId, userId))),
      ])
      return NextResponse.json({ deleted: true })
    }

    // 投票：team 阶段只能投本队想法；final 阶段只能投各队 Top（队内票选出的入围想法）
    if (action === 'vote') {
      if (!session.voteEnabled) return NextResponse.json({ error: '本轮不投票。' }, { status: 409 })
      const ideaId = typeof body.ideaId === 'string' ? body.ideaId : ''
      const voterPersonId = typeof body.voterPersonId === 'string' ? body.voterPersonId : ''
      const scope = body.scope
      if (scope !== 'team' && scope !== 'final') return NextResponse.json({ error: '投票范围不正确。' }, { status: 400 })
      const [teams, [idea], myVotes] = await Promise.all([
        loadTeams(userId, session.roundId),
        db.select({ id: brainstormIdeas.id, teamId: brainstormIdeas.teamId }).from(brainstormIdeas)
          .where(and(eq(brainstormIdeas.id, ideaId), eq(brainstormIdeas.sessionId, session.id), eq(brainstormIdeas.userId, userId))).limit(1),
        db.select({ id: brainstormVotes.id, ideaId: brainstormVotes.ideaId }).from(brainstormVotes)
          .where(and(eq(brainstormVotes.sessionId, session.id), eq(brainstormVotes.voterPersonId, voterPersonId), eq(brainstormVotes.scope, scope))),
      ])
      if (!idea) return NextResponse.json({ error: '想法不存在。' }, { status: 404 })
      const voterTeam = teams.find((t) => personInTeam(t, voterPersonId))
      if (!voterTeam) return NextResponse.json({ error: '你不在本轮名单里，请从名单中选择自己。' }, { status: 403 })

      if (scope === 'team') {
        if (session.stage !== 'team_vote') return NextResponse.json({ error: '当前不在队内投票阶段。' }, { status: 409 })
        if (idea.teamId !== voterTeam.id) return NextResponse.json({ error: '只能给本队的想法投票。' }, { status: 403 })
      } else {
        if (session.stage !== 'final_vote') return NextResponse.json({ error: '当前不在全场投票阶段。' }, { status: 409 })
        const [ideas, votes] = await Promise.all([loadIdeas(userId, session.id), loadVotes(userId, session.id)])
        const top = topByScope(ideas, votes, 'team', MAX_VOTES_TEAM)
        if (!top.has(idea.id)) return NextResponse.json({ error: '只能给入围想法投票。' }, { status: 403 })
      }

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
