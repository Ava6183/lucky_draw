'use client'

import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import useSWR from 'swr'
import { Check, ChevronLeft, Clock3, Pencil, Plus, QrCode, Send, Sparkles, Trash2, UsersRound, Vote, X } from 'lucide-react'
import type { SectionDef } from '@/lib/brainstorm-frameworks'
import BrainstormQrModal from '../../brainstorm-qr-modal'

type Person = { personId: string; personName: string; displayName: string; isLeader: boolean }
type Idea = {
  id: string
  sectionKey: string
  authorPersonId: string
  content: string
  createdAt: string
  teamVotes: number
  finalVotes: number
  teamTop: boolean
}
type TeamView = { id: string; name: string; members: Person[]; ideaCount: number; activeMemberCount?: number; ideas: Idea[] | null }
type Session = {
  id: string
  roundId: string
  framework: string
  visibility: 'team_only' | 'presenter_all' | 'all'
  sections: SectionDef[]
  stage: 'collecting' | 'team_vote' | 'final_vote' | 'ended'
  durationSeconds: number
  voteEnabled: boolean
  startedAt: string | null
  collectingOpen: boolean
}
type State = {
  session: Session | null
  teams: TeamView[]
  viewer: { teamId: string; personId: string } | null
  myVotes: { team: string[]; final: string[] }
}

const fetcher = async (url: string): Promise<State> => {
  const response = await fetch(url)
  if (!response.ok) throw new Error('头脑风暴数据暂时无法读取')
  return response.json()
}

const STAGE_LABEL: Record<Session['stage'], string> = {
  collecting: '头脑风暴中',
  team_vote: '队内投票',
  final_vote: '全场投票',
  ended: '已结束',
}

function getPrevStage(stage: Session['stage'], voteEnabled: boolean): Session['stage'] | null {
  const chain: Session['stage'][] = voteEnabled ? ['collecting', 'team_vote', 'final_vote', 'ended'] : ['collecting', 'ended']
  const idx = chain.indexOf(stage)
  return idx > 0 ? chain[idx - 1] : null
}

export default function BrainstormPage({ params }: { params: Promise<{ sessionId: string }> }) {
  const router = useRouter()
  const [sessionId, setSessionId] = useState('')
  const [personId, setPersonId] = useState('')
  // 投屏/主持人结果页：?view=result 时按主持人视角汇总全场（链接只给主持人）
  const [view, setResultView] = useState(false)
  const [taskIdParam, setTaskIdParam] = useState('')
  const [ready, setReady] = useState(false)

  useEffect(() => {
    let active = true
    void params.then((value) => {
      if (!active) return
      const search = new URLSearchParams(window.location.search)
      setSessionId(value.sessionId)
      setPersonId(window.localStorage.getItem(`brainstorm:${value.sessionId}:person`) ?? '')
      setResultView(search.get('view') === 'result')
      setTaskIdParam(search.get('taskId') ?? '')
      setReady(true)
    })
    return () => { active = false }
  }, [params])

  const query = ready && sessionId
    ? `/api/lottery/brainstorm?sessionId=${encodeURIComponent(sessionId)}${taskIdParam ? `&taskId=${encodeURIComponent(taskIdParam)}` : ''}${personId ? `&personId=${encodeURIComponent(personId)}` : ''}${view ? '&view=host' : ''}`
    : null
  const { data, error, mutate, isLoading } = useSWR<State>(query, fetcher, { refreshInterval: 2500 })

  const session = data?.session ?? null
  const teams = useMemo(() => data?.teams ?? [], [data])
  const viewerTeam = teams.find((team) => team.id === data?.viewer?.teamId) ?? null
  const me = viewerTeam?.members.find((member) => member.personId === personId) ?? null
  const [remaining, setRemaining] = useState(0)
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [activeSection, setActiveSection] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [qrOpen, setQrOpen] = useState(false)
  const [pendingPick, setPendingPick] = useState<{ personId: string; displayName: string; teamName: string } | null>(null)
  const [previewStage, setPreviewStage] = useState<Session['stage'] | null>(null)

  useEffect(() => {
    setPreviewStage(null)
  }, [session?.stage])

  // 倒计时以服务端 startedAt 为准，前端只负责渲染
  useEffect(() => {
    if (!session?.startedAt) {
      setRemaining(0)
      return
    }
    const end = new Date(session.startedAt).getTime() + session.durationSeconds * 1000
    const tick = () => setRemaining(Math.max(0, Math.round((end - Date.now()) / 1000)))
    tick()
    const timer = window.setInterval(tick, 1000)
    return () => window.clearInterval(timer)
  }, [session?.startedAt, session?.durationSeconds])

  useEffect(() => {
    if (session?.sections.length && !session.sections.some((section) => section.key === activeSection)) {
      setActiveSection(session.sections[0].key)
    }
  }, [session?.sections, activeSection])

  function pickPerson(nextPersonId: string) {
    setPersonId(nextPersonId)
    setPendingPick(null)
    window.localStorage.setItem(`brainstorm:${sessionId}:person`, nextPersonId)
    void mutate()
  }

  async function post(body: Record<string, unknown>, backgroundRevalidate = false) {
    if (!session) return null
    setBusy(true)
    setNotice('')
    try {
      const response = await fetch('/api/lottery/brainstorm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body, sessionId: session.id }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error ?? '操作失败，请稍后重试。')
      if (backgroundRevalidate) void mutate()
      else await mutate()
      return result
    } catch (postError) {
      setNotice(postError instanceof Error ? postError.message : '操作失败，请稍后重试。')
      void mutate()
      return null
    } finally {
      setBusy(false)
    }
  }

  async function addIdea(sectionKey: string) {
    if (!viewerTeam || !me || busy) return
    const content = (draft[sectionKey] ?? '').trim()
    if (!content) return
    const result = await post({ action: 'addIdea', teamId: viewerTeam.id, personId: me.personId, sectionKey, content }, true)
    if (result) setDraft((current) => ({ ...current, [sectionKey]: '' }))
  }

  async function editIdea(ideaId: string, content: string) {
    if (!me || busy || !data) return false
    const trimmed = content.trim()
    if (!trimmed) return false
    void mutate({
      ...data,
      teams: data.teams.map((team) => team.id === viewerTeam?.id && team.ideas
        ? { ...team, ideas: team.ideas.map((item) => item.id === ideaId ? { ...item, content: trimmed } : item) }
        : team),
    }, { revalidate: false })
    void post({ action: 'editIdea', ideaId, personId: me.personId, content: trimmed }, true)
    return true
  }

  async function deleteIdea(ideaId: string) {
    if (!me || busy || !data) return
    void mutate({
      ...data,
      teams: data.teams.map((team) => team.id === viewerTeam?.id && team.ideas
        ? { ...team, ideaCount: Math.max(0, team.ideaCount - 1), ideas: team.ideas.filter((item) => item.id !== ideaId) }
        : team),
    }, { revalidate: false })
    await post({ action: 'deleteIdea', ideaId, personId: me.personId }, true)
  }

  async function vote(idea: Idea, scope: 'team' | 'final') {
    if (!me || busy || !data) return
    const currentList = data.myVotes[scope]
    const alreadyVoted = currentList.includes(idea.id)
    if (!alreadyVoted && currentList.length >= 3) {
      setNotice('最多投 3 票，先取消一票再投。')
      return
    }
    const delta = alreadyVoted ? -1 : 1
    const nextMyVotes = alreadyVoted ? currentList.filter((id) => id !== idea.id) : [...currentList, idea.id]
    void mutate({
      ...data,
      myVotes: { ...data.myVotes, [scope]: nextMyVotes },
      teams: data.teams.map((team) => team.ideas
        ? {
            ...team,
            ideas: team.ideas.map((item) => item.id === idea.id
              ? {
                  ...item,
                  teamVotes: scope === 'team' ? Math.max(0, item.teamVotes + delta) : item.teamVotes,
                  finalVotes: scope === 'final' ? Math.max(0, item.finalVotes + delta) : item.finalVotes,
                }
              : item),
          }
        : team),
    }, { revalidate: false })
    await post({ action: 'vote', ideaId: idea.id, voterPersonId: me.personId, scope }, true)
  }

  if ((!ready || isLoading) && !data) return <main className="brainstorm-shell"><p className="brainstorm-hint">正在载入头脑风暴…</p></main>
  if (error) return <main className="brainstorm-shell"><p className="brainstorm-hint" role="alert">头脑风暴数据读取失败，请检查活动链接后刷新。</p></main>
  if (!session) return <main className="brainstorm-shell"><p className="brainstorm-hint">这个分队轮次还没有头脑风暴活动，请让主持人先开始。</p></main>

  const teamColorIndex = viewerTeam ? teams.findIndex((team) => team.id === viewerTeam.id) : 0
  const myTeamVotes = data?.myVotes.team ?? []
  const myFinalVotes = data?.myVotes.final ?? []
  const teamIdeas = viewerTeam?.ideas ?? []
  const timedOut = !session.collectingOpen
  const canCollect = session.stage === 'collecting' && !timedOut && !!me
  const mmss = `${String(Math.floor(remaining / 60)).padStart(2, '0')}:${String(remaining % 60).padStart(2, '0')}`
  const homeHref = taskIdParam ? `/?taskId=${encodeURIComponent(taskIdParam)}` : '/'

  if (view) {
    const joinPath = `/brainstorm/${session.id}${taskIdParam ? `?taskId=${encodeURIComponent(taskIdParam)}` : ''}`
    const prevStage = getPrevStage(session.stage, session.voteEnabled)
    async function stepBackStage() {
      if (!prevStage || busy) return
      if (!window.confirm(`确定将全场活动退回到「${STAGE_LABEL[prevStage]}」吗？`)) return
      const payload: Record<string, unknown> = { action: 'update', stage: prevStage }
      if (session?.stage === 'ended' && prevStage === 'collecting') payload.restart = true
      await post(payload)
    }
    return (
      <div className="brainstorm-result">
        <header className="brainstorm-head">
          <button type="button" className="outline-button brainstorm-back" onClick={() => router.push(homeHref)}><ChevronLeft size={14} /> 返回主页</button>
          <div className="brainstorm-brand"><Sparkles size={18} /> 头脑风暴 · 全场结果</div>
          <span className={`brainstorm-stage stage-${session.stage}`}>{STAGE_LABEL[session.stage]}</span>
          {session.startedAt && session.stage !== 'ended' && (
            <span className={`brainstorm-timer ${remaining === 0 ? 'is-over' : ''}`}><Clock3 size={14} /> {mmss}</span>
          )}
          <div className="brainstorm-result-actions">
            {prevStage && (
              <button type="button" className="outline-button" onClick={() => void stepBackStage()} disabled={busy}>
                <ChevronLeft size={14} /> 退回上一环节
              </button>
            )}
            <button type="button" className="outline-button" onClick={() => setQrOpen(true)}>
              <QrCode size={15} /> 扫码加入
            </button>
          </div>
        </header>
        <ResultBoard teams={teams} stage={session.stage} />
        {!teams.length && (
          <p className="brainstorm-empty">这一轮的分队阵容已被重新洗牌（原轮次已不存在）。请让主持人在当前轮次重新开始头脑风暴。</p>
        )}
        {session.stage === 'ended' && rankedChampions(teams).length > 0 && (
          <section className="result-champions">
            <span>🏆</span>
            <div>
              <strong>{rankedChampions(teams).length === 1 ? '本场冠军' : '本场并列入围'}</strong>
              <p>{rankedChampions(teams).map((idea) => idea.content).join(' / ')}</p>
            </div>
          </section>
        )}

        <footer className="brainstorm-foot"><UsersRound size={13} /> 全场实时同步 · 投屏展示</footer>
        <BrainstormQrModal open={qrOpen} onClose={() => setQrOpen(false)} path={joinPath} />
      </div>
    )
  }

  const displayStage = previewStage ?? session.stage
  const isPreview = previewStage !== null
  const prevForDisplay = getPrevStage(displayStage, session.voteEnabled)

  return (
    <main className="brainstorm-shell">
      <header className="brainstorm-head">
        <div className="brainstorm-brand"><Sparkles size={16} /> 头脑风暴</div>
        <button type="button" className="brainstorm-back" onClick={() => router.push(homeHref)}><ChevronLeft size={13} /> 返回主页</button>
        {me && prevForDisplay && (
          <button type="button" className="brainstorm-stage-back" onClick={() => setPreviewStage(prevForDisplay)}>
            <ChevronLeft size={13} /> 回看上一环节
          </button>
        )}
        <span className={`brainstorm-stage stage-${session.stage}`}>{STAGE_LABEL[session.stage]}</span>
        {session.startedAt && session.stage !== 'ended' && (
          <span className={`brainstorm-timer ${remaining === 0 ? 'is-over' : ''}`}><Clock3 size={14} /> {mmss}</span>
        )}
      </header>

      {!me ? (
        <section className="brainstorm-pick">
          <h1>先选一下你是谁</h1>
          <p>从本轮分组名单里找到自己的名字，之后写想法、投票都会记在你名下。</p>
          {pendingPick && (
            <div className="brainstorm-pick-confirm" role="status">
              <span>确认以 <b>{pendingPick.displayName}</b>（{pendingPick.teamName}）身份加入吗？</span>
              <div className="brainstorm-pick-confirm-actions">
                <button type="button" className="draw-button" onClick={() => pickPerson(pendingPick.personId)}>
                  <Check size={14} /> 确认加入
                </button>
                <button type="button" className="outline-button" onClick={() => setPendingPick(null)}>重选</button>
              </div>
            </div>
          )}
          {teams.map((team, index) => (
            <div className={`brainstorm-pick-group team-color-${index % 8}`} key={team.id}>
              <strong>{team.name}<small>{team.members.length} 人</small></strong>
              <div className="brainstorm-pick-list">
                {team.members.map((member) => (
                  <button
                    key={member.personId}
                    type="button"
                    className={`brainstorm-pick-chip ${pendingPick?.personId === member.personId ? 'is-selected' : ''}`}
                    onClick={() => setPendingPick({ personId: member.personId, displayName: member.displayName, teamName: team.name })}
                  >
                    <i>{member.displayName.slice(0, 1)}</i>
                    <b>{member.displayName}</b>
                    <small>{team.name}</small>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </section>
      ) : (
        <>
          <section className={`brainstorm-me team-color-${teamColorIndex % 8}`}>
            <span className="brainstorm-me-avatar">{me.displayName.slice(0, 1)}</span>
            <div><strong>{me.displayName}</strong><span>{viewerTeam?.name}{me.isLeader ? ' · 队长' : ''}</span></div>
            <button type="button" className="brainstorm-me-switch" onClick={() => setPersonId('')}>换人</button>
          </section>

          {notice && <p className="team-notice" role="status">{notice}</p>}

          {isPreview && (
            <div className="brainstorm-preview-bar" role="status">
              <span>当前为只读回看：{STAGE_LABEL[displayStage]}</span>
              <button type="button" className="outline-button" onClick={() => setPreviewStage(null)}>
                回到当前环节（{STAGE_LABEL[session.stage]}）
              </button>
            </div>
          )}

          {displayStage === 'collecting' && (
            <section className="brainstorm-board">
              {session.sections.length > 0 && (
                <div className="brainstorm-tabs" role="tablist">
                  {session.sections.map((section) => (
                    <button key={section.key} type="button" role="tab" aria-selected={activeSection === section.key}
                      className={activeSection === section.key ? 'is-active' : ''} onClick={() => setActiveSection(section.key)}>
                      {section.label}
                      <small>{teamIdeas.filter((idea) => idea.sectionKey === section.key).length}</small>
                    </button>
                  ))}
                </div>
              )}

              {session.sections.length > 0 ? (
                session.sections.filter((section) => section.key === activeSection).map((section) => (
                  <IdeaSection key={section.key} section={section} ideas={teamIdeas.filter((idea) => idea.sectionKey === section.key)}
                    canCollect={!isPreview && canCollect} readOnly={isPreview} busy={busy} value={draft[section.key] ?? ''} me={me.personId}
                    onChange={(value) => setDraft((current) => ({ ...current, [section.key]: value }))}
                    onSubmit={() => addIdea(section.key)} onEdit={editIdea} onDelete={deleteIdea} timedOut={timedOut} />
                ))
              ) : (
                <IdeaSection section={{ key: '', label: '想法墙', prompt: '把你的想法写下来，越具体越好。' }}
                  ideas={teamIdeas} canCollect={!isPreview && canCollect} readOnly={isPreview} busy={busy} value={draft[''] ?? ''} me={me.personId}
                  onChange={(value) => setDraft((current) => ({ ...current, '': value }))}
                  onSubmit={() => addIdea('')} onEdit={editIdea} onDelete={deleteIdea} timedOut={timedOut} />
              )}
            </section>
          )}

          {displayStage === 'team_vote' && session.voteEnabled && (
            <section className="brainstorm-board">
              <div className="brainstorm-vote-head">
                <Vote size={16} />
                <strong>队内投票{isPreview ? '（只读回看）' : ''}</strong>
                <span>{isPreview ? '展示本队想法与队内票数' : `从本队想法里选最喜欢的，最多 3 票（${myTeamVotes.length}/3）`}</span>
              </div>
              <IdeaList ideas={teamIdeas} mode={isPreview ? 'view' : 'team'} voteScope="team" myVotes={myTeamVotes} busy={busy} me={me.personId} onVote={vote} />
            </section>
          )}

          {displayStage === 'final_vote' && session.voteEnabled && (
            <section className="brainstorm-board">
              <div className="brainstorm-vote-head">
                <Vote size={16} />
                <strong>全场投票{isPreview ? '（只读回看）' : ''}</strong>
                <span>{isPreview ? '展示各队入围想法与全场票数' : `各队选出的入围想法在这里比拼，最多 3 票（${myFinalVotes.length}/3）`}</span>
              </div>
              {teams.map((team, index) => {
                // 全场阶段对所有队员展示全部入围想法（入围内容已在队内投票中公开），手机上也需要能投别队的想法
                const shown = (team.ideas ?? []).filter((idea) => idea.teamTop)
                return (
                  <div className={`brainstorm-final-group team-color-${index % 8}`} key={team.id}>
                    <strong>{team.name}</strong>
                    <IdeaList ideas={shown} mode={isPreview ? 'view' : 'final'} voteScope="final" myVotes={myFinalVotes} busy={busy} me={me.personId} onVote={vote} />
                  </div>
                )
              })}
            </section>
          )}

          {displayStage === 'ended' && (
            <section className="brainstorm-board">
              <div className="brainstorm-vote-head"><Check size={16} /><strong>本场头脑风暴已结束</strong><span>感谢参与！</span></div>
              <IdeaList ideas={teamIdeas} mode="view" myVotes={[]} busy={busy} me={me.personId} onVote={vote} />
            </section>
          )}

          {displayStage === 'team_vote' && !session.voteEnabled && (
            <section className="brainstorm-board"><p className="brainstorm-hint">本场不投票，等待主持人公布结果…</p></section>
          )}
        </>
      )}

      <footer className="brainstorm-foot"><UsersRound size={13} /> 实时同步中{me ? ' · 仅显示本队想法' : ''}</footer>
    </main>
  )
}

// 投屏结果页：不写作不投票，按阶段把结果铺满全屏（收集看全量、队内投票看队内票数、全场投票/结束看总榜）
// ended 时取全场票数最高（含并列即为冠军们）
function rankedChampions(teams: TeamView[]) {
  const all = teams.flatMap((team) => (team.ideas ?? []).filter((idea) => idea.teamTop))
  if (!all.length) return []
  const max = Math.max(...all.map((idea) => idea.finalVotes))
  return all.filter((idea) => idea.finalVotes === max).sort((a, b) => b.finalVotes - a.finalVotes)
}

function ResultBoard({ teams, stage }: { teams: TeamView[]; stage: Session['stage'] }) {
  if (stage === 'collecting') {
    return (
      <div className="result-grid">
        {teams.map((team, index) => (
          <div className={`result-team team-color-${index % 8}`} key={team.id}>
            <header><strong>{team.name}</strong><span>{team.activeMemberCount ?? 0}/{team.members.length} 人已提交 · {team.ideaCount} 条</span></header>
            <ul>
              {(team.ideas ?? []).map((idea) => <li key={idea.id}>{idea.content}</li>)}
            </ul>
            {!team.ideaCount && <p className="brainstorm-empty">本队还没有想法</p>}
          </div>
        ))}
      </div>
    )
  }

  // 队内投票：每队按队内票数排序
  if (stage === 'team_vote') {
    return (
      <div className="result-grid">
        {teams.map((team, index) => (
          <div className={`result-team team-color-${index % 8}`} key={team.id}>
            <header><strong>{team.name}</strong><span>队内票数</span></header>
            <ol className="result-ranked">
              {[...(team.ideas ?? [])].sort((a, b) => b.teamVotes - a.teamVotes).map((idea) => (
                <li key={idea.id} className={idea.teamTop ? 'is-top' : ''}>
                  <span className="result-idea">{idea.content}</span>
                  <span className="result-votes">{idea.teamVotes} 票</span>
                </li>
              ))}
            </ol>
          </div>
        ))}
      </div>
    )
  }

  // 全场投票 / 结束：所有队的入围想法按全场票数排一张总榜
  const all = teams.flatMap((team, index) => (team.ideas ?? []).filter((idea) => idea.teamTop).map((idea) => ({ ...idea, teamName: team.name, color: index % 8 })))
  const ranked = [...all].sort((a, b) => b.finalVotes - a.finalVotes || b.teamVotes - a.teamVotes)
  const medal = ['🥇', '🥈', '🥉']
  // 按票数排名次，同票同名次（1、1、3…）
  let lastVotes = Number.NaN
  let lastRank = 0
  return (
    <ol className="result-rank-all">
      {ranked.map((idea, index) => {
        if (idea.finalVotes !== lastVotes) { lastVotes = idea.finalVotes; lastRank = index + 1 }
        const rank = lastRank
        return (
          <li key={idea.id} className={`result-rank-row team-color-${idea.color} ${rank === 1 && stage === 'ended' ? 'is-champion' : ''}`}>
            <span className="result-rank-no">{medal[rank - 1] ?? rank}</span>
            <span className="result-idea">{idea.content}</span>
            <span className="result-idea-meta">{idea.teamName}</span>
            <span className="result-votes">{idea.finalVotes} 票</span>
          </li>
        )
      })}
      {!ranked.length && <p className="brainstorm-empty">还没有入围想法。</p>}
    </ol>
  )
}

function IdeaSection({ section, ideas, canCollect, readOnly = false, busy, value, me, onChange, onSubmit, onEdit, onDelete, timedOut }: {
  section: SectionDef
  ideas: Idea[]
  canCollect: boolean
  readOnly?: boolean
  busy: boolean
  value: string
  me: string
  onChange: (value: string) => void
  onSubmit: () => void
  onEdit: (ideaId: string, content: string) => Promise<boolean>
  onDelete: (ideaId: string) => Promise<void>
  timedOut: boolean
}) {
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editDraft, setEditDraft] = useState('')

  async function saveEdit(ideaId: string) {
    const ok = await onEdit(ideaId, editDraft)
    if (ok) {
      setEditingId(null)
      setEditDraft('')
    }
  }

  return (
    <div className="brainstorm-section">
      <div className="brainstorm-section-head"><strong>{section.label}</strong><span>{section.prompt}</span></div>
      <div className="brainstorm-ideas">
        {ideas.length === 0 && <p className="brainstorm-empty">还没人在这里写想法，你可以先来一条。</p>}
        {ideas.map((idea) => {
          const isMine = idea.authorPersonId === me
          const isEditing = editingId === idea.id
          return (
            <article key={idea.id} className={`brainstorm-idea ${isMine ? 'is-mine' : ''}`}>
              {isEditing ? (
                <div className="brainstorm-idea-edit">
                  <textarea
                    value={editDraft}
                    maxLength={280}
                    disabled={busy}
                    onChange={(event) => setEditDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') void saveEdit(idea.id)
                      if (event.key === 'Escape') setEditingId(null)
                    }}
                  />
                  <div className="brainstorm-idea-edit-actions">
                    <button type="button" className="outline-button" onClick={() => setEditingId(null)} disabled={busy}><X size={12} /> 取消</button>
                    <button type="button" className="draw-button" onClick={() => void saveEdit(idea.id)} disabled={busy || !editDraft.trim()}><Check size={12} /> 保存</button>
                  </div>
                </div>
              ) : (
                <p>{idea.content}</p>
              )}
              <div className="brainstorm-idea-meta">
                {isMine && <span className="brainstorm-idea-mine">我</span>}
                <span>{new Date(idea.createdAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</span>
                {isMine && canCollect && !isEditing && (
                  <div className="brainstorm-idea-actions">
                    <button type="button" aria-label="编辑这条想法" onClick={() => { setEditingId(idea.id); setEditDraft(idea.content) }} disabled={busy}>
                      <Pencil size={12} />
                    </button>
                    <button
                      type="button"
                      aria-label="撤回这条想法"
                      disabled={busy}
                      onClick={() => {
                        if (window.confirm('确定撤回这条想法吗？')) void onDelete(idea.id)
                      }}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                )}
              </div>
            </article>
          )
        })}
      </div>
      {!readOnly && (
        <div className="brainstorm-compose">
          <textarea value={value} maxLength={280} placeholder={timedOut ? '收集阶段已结束' : section.prompt}
            disabled={!canCollect || busy} onChange={(event) => onChange(event.target.value)}
            onKeyDown={(event) => { if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') onSubmit() }} />
          <button type="button" className="draw-button" onClick={onSubmit} disabled={!canCollect || busy || !value.trim()}>
            <Send size={15} /> {busy ? '提交中…' : '贴上去'}
          </button>
        </div>
      )}
    </div>
  )
}

function IdeaList({ ideas, mode, voteScope, myVotes, busy, me, onVote }: {
  ideas: Idea[]
  mode: 'team' | 'final' | 'view'
  voteScope?: 'team' | 'final'
  myVotes: string[]
  busy: boolean
  me: string
  onVote: (idea: Idea, scope: 'team' | 'final') => void
}) {
  const scope = voteScope ?? (mode === 'view' ? 'team' : mode)
  const ranked = [...ideas].sort((a, b) => (scope === 'final' ? b.finalVotes - a.finalVotes : b.teamVotes - a.teamVotes))
  if (!ranked.length) return <p className="brainstorm-empty">暂时没有可投票的想法。</p>
  return (
    <div className="brainstorm-ideas">
      {ranked.map((idea) => {
        const voted = myVotes.includes(idea.id)
        const count = scope === 'final' ? idea.finalVotes : idea.teamVotes
        return (
          <article key={idea.id} className={`brainstorm-idea ${voted ? 'is-voted' : ''} ${idea.authorPersonId === me ? 'is-mine' : ''}`}>
            <p>{idea.content}</p>
            <div className="brainstorm-idea-meta">
              <span className="brainstorm-vote-count">{count} 票</span>
              {mode !== 'view' && (
                <button type="button" className={`brainstorm-vote-btn ${voted ? 'is-on' : ''}`} disabled={busy}
                  onClick={() => onVote(idea, scope as 'team' | 'final')} aria-pressed={voted}>
                  {voted ? <><Check size={12} /> 已投</> : <><Plus size={12} /> 投票</>}
                </button>
              )}
            </div>
          </article>
        )
      })}
    </div>
  )
}

