'use client'

import { useEffect, useMemo, useState } from 'react'
import useSWR from 'swr'
import { Check, Clock3, Plus, Send, Sparkles, UsersRound, Vote } from 'lucide-react'
import type { SectionDef } from '@/lib/brainstorm-frameworks'

type Person = { personId: string; personName: string; isLeader: boolean }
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
type TeamView = { id: string; name: string; members: Person[]; ideaCount: number; ideas: Idea[] | null }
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

export default function BrainstormPage({ params }: { params: Promise<{ sessionId: string }> }) {
  const [sessionId, setSessionId] = useState('')
  useEffect(() => {
    void params.then((value) => setSessionId(value.sessionId))
  }, [params])

  const [personId, setPersonId] = useState('')
  useEffect(() => {
    if (!sessionId) return
    setPersonId(window.localStorage.getItem(`brainstorm:${sessionId}:person`) ?? '')
  }, [sessionId])

  // 先用 sessionId 拉到活动（含 roundId），拿到后再带上 personId 拉一次（带视角与我的投票）
  const bootstrap = useSWR<State>(sessionId ? `/api/lottery/brainstorm?roundId=&sessionId=${sessionId}` : null, fetcher)
  const roundId = bootstrap.data?.session?.roundId ?? ''
  const query = sessionId && roundId
    ? `/api/lottery/brainstorm?roundId=${encodeURIComponent(roundId)}&sessionId=${sessionId}${personId ? `&personId=${encodeURIComponent(personId)}` : ''}`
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
    window.localStorage.setItem(`brainstorm:${sessionId}:person`, nextPersonId)
    void mutate()
  }

  async function post(body: Record<string, unknown>) {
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
      await mutate()
      return result
    } catch (postError) {
      setNotice(postError instanceof Error ? postError.message : '操作失败，请稍后重试。')
      return null
    } finally {
      setBusy(false)
    }
  }

  async function addIdea(sectionKey: string) {
    if (!viewerTeam || !me || busy) return
    const content = (draft[sectionKey] ?? '').trim()
    if (!content) return
    const result = await post({ action: 'addIdea', teamId: viewerTeam.id, personId: me.personId, sectionKey, content })
    if (result) setDraft((current) => ({ ...current, [sectionKey]: '' }))
  }

  async function vote(idea: Idea, scope: 'team' | 'final') {
    if (!me || busy) return
    await post({ action: 'vote', ideaId: idea.id, voterPersonId: me.personId, scope })
  }

  if (isLoading && !data) return <main className="brainstorm-shell"><p className="brainstorm-hint">正在载入头脑风暴…</p></main>
  if (error) return <main className="brainstorm-shell"><p className="brainstorm-hint" role="alert">头脑风暴数据读取失败，请检查活动链接后刷新。</p></main>
  if (!session) return <main className="brainstorm-shell"><p className="brainstorm-hint">这个分队轮次还没有头脑风暴活动，请让主持人先开始。</p></main>

  const teamColorIndex = viewerTeam ? teams.findIndex((team) => team.id === viewerTeam.id) : 0
  const myTeamVotes = data?.myVotes.team ?? []
  const myFinalVotes = data?.myVotes.final ?? []
  const teamIdeas = viewerTeam?.ideas ?? []
  const timedOut = !session.collectingOpen
  const canCollect = session.stage === 'collecting' && !timedOut && !!me
  const mmss = `${String(Math.floor(remaining / 60)).padStart(2, '0')}:${String(remaining % 60).padStart(2, '0')}`

  return (
    <main className="brainstorm-shell">
      <header className="brainstorm-head">
        <div className="brainstorm-brand"><Sparkles size={16} /> 头脑风暴</div>
        <span className={`brainstorm-stage stage-${session.stage}`}>{STAGE_LABEL[session.stage]}</span>
        {session.startedAt && session.stage !== 'ended' && (
          <span className={`brainstorm-timer ${remaining === 0 ? 'is-over' : ''}`}><Clock3 size={14} /> {mmss}</span>
        )}
      </header>

      {!me ? (
        <section className="brainstorm-pick">
          <h1>先选一下你是谁</h1>
          <p>从本轮分组名单里找到自己的名字，之后写想法、投票都会记在你名下。</p>
          {teams.map((team, index) => (
            <div className={`brainstorm-pick-group team-color-${index % 8}`} key={team.id}>
              <strong>{team.name}<small>{team.members.length} 人</small></strong>
              <div className="brainstorm-pick-list">
                {team.members.map((member) => (
                  <button key={member.personId} type="button" className="brainstorm-pick-chip" onClick={() => pickPerson(member.personId)}>
                    <i>{member.personName.slice(0, 1)}</i>
                    <b>{member.personName}</b>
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
            <span className="brainstorm-me-avatar">{me.personName.slice(0, 1)}</span>
            <div><strong>{me.personName}</strong><span>{viewerTeam?.name}{me.isLeader ? ' · 队长' : ''}</span></div>
            <button type="button" className="brainstorm-me-switch" onClick={() => setPersonId('')}>换人</button>
          </section>

          {notice && <p className="team-notice" role="status">{notice}</p>}

          {session.stage === 'collecting' && (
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
                    canCollect={canCollect} busy={busy} value={draft[section.key] ?? ''} me={me.personId}
                    onChange={(value) => setDraft((current) => ({ ...current, [section.key]: value }))}
                    onSubmit={() => addIdea(section.key)} timedOut={timedOut} />
                ))
              ) : (
                <IdeaSection section={{ key: '', label: '想法墙', prompt: '把你的想法写下来，越具体越好。' }}
                  ideas={teamIdeas} canCollect={canCollect} busy={busy} value={draft[''] ?? ''} me={me.personId}
                  onChange={(value) => setDraft((current) => ({ ...current, '': value }))}
                  onSubmit={() => addIdea('')} timedOut={timedOut} />
              )}
            </section>
          )}

          {session.stage === 'team_vote' && session.voteEnabled && (
            <section className="brainstorm-board">
              <div className="brainstorm-vote-head"><Vote size={16} /><strong>队内投票</strong><span>从本队想法里选最喜欢的，最多 3 票（{myTeamVotes.length}/3）</span></div>
              <IdeaList ideas={teamIdeas} mode="team" myVotes={myTeamVotes} busy={busy} me={me.personId} onVote={vote} />
            </section>
          )}

          {session.stage === 'final_vote' && session.voteEnabled && (
            <section className="brainstorm-board">
              <div className="brainstorm-vote-head"><Vote size={16} /><strong>全场投票</strong><span>各队选出的入围想法在这里比拼，最多 3 票（{myFinalVotes.length}/3）</span></div>
              {teams.map((team, index) => {
                // 全场阶段：能看全场就直接展示各队入围；只能看本队时只展示本队入围
                const shown = (team.ideas ?? []).filter((idea) => idea.teamTop)
                if (!team.ideas) return (
                  <div className={`brainstorm-final-group team-color-${index % 8}`} key={team.id}>
                    <strong>{team.name}</strong>
                    <p className="brainstorm-empty">该队想法仅本队可见。</p>
                  </div>
                )
                return (
                  <div className={`brainstorm-final-group team-color-${index % 8}`} key={team.id}>
                    <strong>{team.name}</strong>
                    <IdeaList ideas={shown} mode="final" myVotes={myFinalVotes} busy={busy} me={me.personId} onVote={vote} />
                  </div>
                )
              })}
            </section>
          )}

          {session.stage === 'ended' && (
            <section className="brainstorm-board">
              <div className="brainstorm-vote-head"><Check size={16} /><strong>本场头脑风暴已结束</strong><span>感谢参与！</span></div>
              <IdeaList ideas={teamIdeas} mode="view" myVotes={[]} busy={busy} me={me.personId} onVote={vote} />
            </section>
          )}

          {session.stage === 'team_vote' && !session.voteEnabled && (
            <section className="brainstorm-board"><p className="brainstorm-hint">本场不投票，等待主持人公布结果…</p></section>
          )}
        </>
      )}

      <footer className="brainstorm-foot"><UsersRound size={13} /> 实时同步中{me ? ' · 仅显示本队想法' : ''}</footer>
    </main>
  )
}

function IdeaSection({ section, ideas, canCollect, busy, value, me, onChange, onSubmit, timedOut }: {
  section: SectionDef
  ideas: Idea[]
  canCollect: boolean
  busy: boolean
  value: string
  me: string
  onChange: (value: string) => void
  onSubmit: () => void
  timedOut: boolean
}) {
  return (
    <div className="brainstorm-section">
      <div className="brainstorm-section-head"><strong>{section.label}</strong><span>{section.prompt}</span></div>
      <div className="brainstorm-ideas">
        {ideas.length === 0 && <p className="brainstorm-empty">还没人在这里写想法，你可以先来一条。</p>}
        {ideas.map((idea) => (
          <article key={idea.id} className={`brainstorm-idea ${idea.authorPersonId === me ? 'is-mine' : ''}`}>
            <p>{idea.content}</p>
            <div className="brainstorm-idea-meta">
              {idea.authorPersonId === me && <span className="brainstorm-idea-mine">我</span>}
              <span>{new Date(idea.createdAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</span>
            </div>
          </article>
        ))}
      </div>
      <div className="brainstorm-compose">
        <textarea value={value} maxLength={280} placeholder={timedOut ? '收集阶段已结束' : section.prompt}
          disabled={!canCollect || busy} onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => { if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') onSubmit() }} />
        <button type="button" className="draw-button" onClick={onSubmit} disabled={!canCollect || busy || !value.trim()}>
          <Send size={15} /> {busy ? '提交中…' : '贴上去'}
        </button>
      </div>
    </div>
  )
}

function IdeaList({ ideas, mode, myVotes, busy, me, onVote }: {
  ideas: Idea[]
  mode: 'team' | 'final' | 'view'
  myVotes: string[]
  busy: boolean
  me: string
  onVote: (idea: Idea, scope: 'team' | 'final') => void
}) {
  const scope = mode === 'view' ? 'team' : mode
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

