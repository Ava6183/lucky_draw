'use client'

import { useEffect, useMemo, useState } from 'react'
import useSWR from 'swr'
import {
  Check, ChevronDown, ChevronLeft, Clock3, Copy, ExternalLink, Play, QrCode, Square, ThumbsUp, Trash2, Users, Vote,
} from 'lucide-react'
import { FRAMEWORK_LIST, type FrameworkDef, type FrameworkKey, type SectionDef, type Stage, type Visibility } from '@/lib/brainstorm-frameworks'
import type { TeamRound } from './team-splitter'
import BrainstormQrModal from './brainstorm-qr-modal'

type Idea = { id: string; teamId: string; sectionKey: string; authorPersonId: string; content: string; teamVotes: number; finalVotes: number; teamTop: boolean }
type TeamView = { id: string; name: string; members: { personId: string; personName: string; displayName: string; isLeader: boolean }[]; ideaCount: number; activeMemberCount: number; ideas: Idea[] | null }
type Session = {
  id: string
  roundId: string
  framework: FrameworkKey
  visibility: Visibility
  sections: SectionDef[]
  stage: Stage
  durationSeconds: number
  voteEnabled: boolean
  startedAt: string | null
  endedAt: string | null
  collectingOpen: boolean
}
type State = { session: Session | null; teams: TeamView[]; viewer: null; myVotes: { team: string[]; final: string[] } }

const fetcher = async (url: string): Promise<State> => {
  const response = await fetch(url)
  if (!response.ok) throw new Error('读取失败')
  return response.json()
}

const VISIBILITY_OPTIONS: { value: Visibility; label: string; hint: string }[] = [
  { value: 'team_only', label: '仅本队可见', hint: '队员只能看到自己队的想法' },
  { value: 'presenter_all', label: '仅投屏全场', hint: '队员看本队，画面投屏时展示全场汇总' },
  { value: 'all', label: '全场相互可见', hint: '所有队员都能看到全场想法' },
]

const STAGES: { value: Stage; label: string }[] = [
  { value: 'collecting', label: '收集想法' },
  { value: 'team_vote', label: '队内投票' },
  { value: 'final_vote', label: '全场投票' },
  { value: 'ended', label: '结束' },
]

function mmss(seconds: number) {
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
}

export default function BrainstormHost({ taskId, taskApiUrl, round, people }: {
  taskId: string
  taskApiUrl: (path: string) => string
  round: TeamRound
  people: { id: string; name: string; displayName?: string | null }[]
}) {
  const apiUrl = taskApiUrl('/api/lottery/brainstorm')
  const { data, mutate, error } = useSWR<State>(`${apiUrl}&roundId=${encodeURIComponent(round.id)}&view=host`, fetcher, { refreshInterval: 2500 })
  const session = data?.session ?? null
  const teams = useMemo(() => data?.teams ?? [], [data])
  // 队员链接是 /brainstorm/<sessionId>，主持人本机直接打开时不带 sessionId，会落到分队页，
  // 所以用接口返回的活动 id 把地址栏补全，刷新后也能直接回到有活动的这一轮。
  useEffect(() => {
    if (!session) return
    const url = new URL(window.location.href)
    const parts = url.pathname.split('/').filter(Boolean)
    if (parts[0] !== 'brainstorm' || (parts[1] && parts[1] !== session.id)) return
    if (url.searchParams.get('taskId') === taskId && parts[1] === session.id) return
    url.pathname = `/brainstorm/${session.id}`
    url.searchParams.set('taskId', taskId)
    window.history.replaceState(null, '', url.toString())
  }, [session?.id, taskId])

  const [setupOpen, setSetupOpen] = useState(false)
  const [framework, setFramework] = useState<FrameworkKey>('action')
  const [sections, setSections] = useState<SectionDef[]>(FRAMEWORK_LIST[0].sections)
  const [durationMinutes, setDurationMinutes] = useState(8)
  const [visibility, setVisibility] = useState<Visibility>('team_only')
  const [voteEnabled, setVoteEnabled] = useState(true)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [copied, setCopied] = useState(false)
  const [qrOpen, setQrOpen] = useState(false)
  const [remaining, setRemaining] = useState(0)

  const frameworkDef: FrameworkDef = FRAMEWORK_LIST.find((item) => item.key === framework) ?? FRAMEWORK_LIST[0]

  useEffect(() => {
    if (!session) {
      setSetupOpen(true)
      return
    }
    setSetupOpen(false)
    setFramework(session.framework)
    setSections(session.sections)
    setDurationMinutes(Math.round(session.durationSeconds / 60))
    setVisibility(session.visibility)
    setVoteEnabled(session.voteEnabled)
  }, [session?.id])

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

  function chooseFramework(key: FrameworkKey) {
    setFramework(key)
    setSections(FRAMEWORK_LIST.find((item) => item.key === key)?.sections ?? [])
  }

  async function call(body: Record<string, unknown>, backgroundRevalidate = false) {
    if (busy) return null
    setBusy(true)
    setNotice('')
    try {
      const response = await fetch(apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body, roundId: round.id, sessionId: session?.id }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error ?? '操作失败，请稍后重试。')
      if (backgroundRevalidate) void mutate()
      else await mutate()
      return result
    } catch (callError) {
      setNotice(callError instanceof Error ? callError.message : '操作失败，请稍后重试。')
      void mutate()
      return null
    } finally {
      setBusy(false)
    }
  }

  async function start() {
    const result = await call({
      action: 'create', framework, sections,
      durationSeconds: durationMinutes * 60, visibility, voteEnabled,
    })
    if (result) setSetupOpen(false)
  }

  // 结束后再点「收集想法」：重新打开收集并重启计时
  function changeStage(stage: Stage) {
    if (stage === 'ended' && !window.confirm('确定结束本场活动吗？结束后队员将不能再写想法或投票。')) return
    const restartFromEnded = stage === 'collecting' && session?.stage === 'ended'
    if (data?.session) {
      void mutate({
        ...data,
        session: {
          ...data.session,
          stage,
          ...(restartFromEnded ? { startedAt: new Date().toISOString(), endedAt: null, collectingOpen: true } : {}),
        },
      }, { revalidate: false })
    }
    if (restartFromEnded) {
      void call({ action: 'update', stage, restart: true }, true)
      return
    }
    void call({ action: 'update', stage }, true)
  }
  function changeVisibility(next: Visibility) {
    setVisibility(next)
    if (data?.session) {
      void mutate({ ...data, session: { ...data.session, visibility: next } }, { revalidate: false })
    }
    void call({ action: 'update', visibility: next }, true)
  }

  function copyLink() {
    if (!session) return
    // 队员链接始终带着活动所属任务的 taskId，避免队员端按默认任务去查
    const url = `${window.location.origin}/brainstorm/${session.id}?taskId=${encodeURIComponent(taskId)}`
    void navigator.clipboard.writeText(url).then(() => {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    })
  }

  // 打开投屏结果页：全屏只读汇总，队员/主持人都不能在那里操作
  function openHostLink() {
    if (!session) return
    const url = `/brainstorm/${session.id}?taskId=${encodeURIComponent(taskId)}&view=result`
    // 新标签页打开投屏结果，主持人面板留在原标签继续操作；浏览器拦截弹窗时退回当前页
    const popup = window.open(url, '_blank', 'noopener')
    if (!popup) window.location.href = url
  }

  const stageIndex = session ? STAGES.findIndex((item) => item.value === session.stage) : -1
  const prevStage: Stage | null = useMemo(() => {
    if (!session) return null
    const chain: Stage[] = session.voteEnabled ? ['collecting', 'team_vote', 'final_vote', 'ended'] : ['collecting', 'ended']
    const idx = chain.indexOf(session.stage)
    return idx > 0 ? chain[idx - 1] : null
  }, [session?.stage, session?.voteEnabled])
  const totalIdeas = teams.reduce((sum, team) => sum + team.ideaCount, 0)
  // 重新开始时沿用当前设置；同一轮次只保留一场活动，创建会覆盖旧活动
  async function restartWithCurrentSettings() {
    if (!window.confirm('重新开始会用当前设置覆盖本轮现有活动、想法和投票，确定吗？')) return
    const result = await call({ action: 'create', framework, sections, durationSeconds: durationMinutes * 60, visibility, voteEnabled })
    if (result) setSetupOpen(false)
  }

  return (
    <div className="brainstorm-host">
      <div className="brainstorm-host-head">
        <div>
          <span className="stage-kicker">BRAINSTORM</span>
          <h3>头脑风暴 · {round.label}</h3>
          <span className="brainstorm-host-sub">
            {session
              ? `${FRAMEWORK_LIST.find((item) => item.key === session.framework)?.name ?? session.framework} · ${teams.length} 队 · ${totalIdeas} 条想法`
              : '还没有开始，先选一个模板'}
          </span>
        </div>
        {session && (
          <div className="brainstorm-host-actions">
            {session.stage !== 'ended' && session.startedAt && (
              <span className={`brainstorm-timer ${remaining === 0 ? 'is-over' : ''}`}><Clock3 size={14} /> {mmss(remaining)}</span>
            )}
            <button type="button" className="outline-button" onClick={() => setQrOpen(true)}><QrCode size={14} /> 扫码加入</button>
            <button type="button" className="outline-button" onClick={copyLink}>{copied ? <><Check size={14} /> 已复制</> : <><Copy size={14} /> 队员链接</>}</button>
            <button type="button" className="outline-button" onClick={openHostLink}><ExternalLink size={14} /> 打开投屏结果页</button>
            <button type="button" className="outline-button" onClick={() => setSetupOpen((open) => !open)} disabled={busy}><ChevronDown size={14} /> {session ? '活动设置' : '开始活动'}</button>
          </div>
        )}
        {!session && <button type="button" className="draw-button team-create" onClick={() => setSetupOpen(true)}><Play size={15} /> 开始头脑风暴</button>}
      </div>

      {(error || notice) && <p className="people-settings-error" role="alert">{notice || '头脑风暴数据读取失败。'}</p>}

      {(setupOpen || !session) && (
        <div className="brainstorm-setup">
          <div className="brainstorm-setup-row">
            <span className="brainstorm-setup-label">模板</span>
            <div className="brainstorm-framework-grid">
              {FRAMEWORK_LIST.map((item) => (
                <button key={item.key} type="button" className={`brainstorm-framework ${framework === item.key ? 'is-active' : ''}`}
                  onClick={() => chooseFramework(item.key)} disabled={!!session && busy}>
                  <strong>{item.name}</strong>
                  <small>{item.tagline}</small>
                </button>
              ))}
            </div>
          </div>

          {sections.length > 0 && (
            <div className="brainstorm-setup-row">
              <span className="brainstorm-setup-label">问句（可改）</span>
              <div className="brainstorm-section-edit">
                {sections.map((section, index) => (
                  <div className="brainstorm-section-edit-row" key={section.key}>
                    <input value={section.label} maxLength={60} disabled={!!session && busy} aria-label={`栏目 ${index + 1} 名称`}
                      onChange={(event) => setSections((current) => current.map((item) => item.key === section.key ? { ...item, label: event.target.value } : item))} />
                    <input value={section.prompt} maxLength={200} placeholder="问句提示" disabled={!!session && busy}
                      onChange={(event) => setSections((current) => current.map((item) => item.key === section.key ? { ...item, prompt: event.target.value } : item))} />
                  </div>
                ))}
              </div>
            </div>
          )}
          {frameworkDef.allowsGrouping && (
            <p className="brainstorm-setup-hint">亲和图：不预设栏目，队员在单栏里自由发散，投票时按想法选出 Top（第一期不做手机拖拽归组）。</p>
          )}

          <div className="brainstorm-setup-row brainstorm-setup-inline">
            <label className="brainstorm-setup-label" htmlFor="brainstorm-duration">时长</label>
            <input id="brainstorm-duration" type="number" min={1} max={60} value={durationMinutes} disabled={busy}
              onChange={(event) => setDurationMinutes(Math.min(60, Math.max(1, Number(event.target.value) || 8)))} />
            <span>分钟</span>
            <label className="brainstorm-inline-check"><input type="checkbox" checked={voteEnabled} onChange={(event) => setVoteEnabled(event.target.checked)} /> 开启两阶段投票</label>
          </div>

          <div className="brainstorm-setup-row">
            <span className="brainstorm-setup-label">谁能看到</span>
            <div className="brainstorm-visibility">
              {VISIBILITY_OPTIONS.map((option) => (
                <button key={option.value} type="button" className={`brainstorm-visibility-item ${visibility === option.value ? 'is-active' : ''}`}
                  onClick={() => (session ? changeVisibility(option.value) : setVisibility(option.value))} disabled={busy}>
                  <strong>{option.label}</strong><small>{option.hint}</small>
                </button>
              ))}
            </div>
          </div>

          <div className="brainstorm-setup-actions">
            <button type="button" className="draw-button" onClick={start} disabled={busy}>
              {session ? '修改这些设置' : '开始'} <span>↗</span>
            </button>
            {session && (
              <button type="button" className="outline-button" onClick={restartWithCurrentSettings} disabled={busy}>
                重新开始（清空本轮想法）
              </button>
            )}
          </div>
        </div>
      )}

      {session && (
        <>
          <div className="brainstorm-stage-switch" role="tablist" aria-label="活动环节">
            {prevStage && (
              <button type="button" className="outline-button" onClick={() => changeStage(prevStage)} disabled={busy}>
                <ChevronLeft size={13} /> 上一环节
              </button>
            )}
            {STAGES.map((item, index) => (
              <button key={item.value} type="button" role="tab" aria-selected={item.value === session.stage}
                className={`round-chip ${item.value === session.stage ? 'is-active' : ''} ${index < stageIndex ? 'is-done' : ''}`}
                onClick={() => changeStage(item.value)} disabled={busy}>
                {item.label}
              </button>
            ))}
            {session.stage === 'collecting' && (
              <>
                <button type="button" className="outline-button" onClick={() => call({ action: 'update', extendSeconds: 60 })} disabled={busy}>+1 分钟</button>
                <button type="button" className="outline-button" onClick={() => call({ action: 'update', extendSeconds: 180 })} disabled={busy}>+3 分钟</button>
                <button type="button" className="outline-button" onClick={() => call({ action: 'update', restart: true })} disabled={busy}><Play size={13} /> 重新计时</button>
              </>
            )}
          </div>

          <div className="brainstorm-host-links">
            <span><Users size={14} /> 把链接或二维码发给队员，扫码后从名单选自己</span>
            <div className="brainstorm-host-link-btns">
              <button type="button" className="outline-button" onClick={() => setQrOpen(true)}><QrCode size={14} /> 扫码加入</button>
              <button type="button" className="outline-button" onClick={copyLink}>{copied ? <><Check size={14} /> 已复制</> : <><ExternalLink size={14} /> 复制队员链接</>}</button>
            </div>
          </div>

          <div className="brainstorm-teams">
            {teams.map((team, index) => (
              <div className={`brainstorm-host-team team-color-${index % 8}`} key={team.id}>
                <header><strong>{team.name}</strong><span>{team.activeMemberCount ?? 0}/{team.members.length} 人已提交 · {team.ideaCount} 条</span></header>
                {team.ideas ? (
                  <ul>
                    {[...team.ideas]
                      .sort((a, b) => b.teamVotes - a.teamVotes || b.finalVotes - a.finalVotes)
                      .slice(0, session.stage === 'collecting' ? 6 : 4)
                      .map((idea) => {
                        const author = team.members.find((member) => member.personId === idea.authorPersonId)?.displayName
                        return (
                          <li key={idea.id}>
                            <p>{idea.content}</p>
                            <div className="brainstorm-host-idea-meta">
                              <small>{author} · 队内 {idea.teamVotes} · 全场 {idea.finalVotes}{idea.teamTop ? ' · 入围' : ''}</small>
                              <button
                                type="button"
                                className="brainstorm-host-idea-del"
                                aria-label="删除这条想法"
                                title="删除这条想法"
                                disabled={busy}
                                onClick={() => {
                                  if (window.confirm('确定删除这条想法吗？关联投票也会一并清除。')) {
                                    if (data) {
                                      void mutate({
                                        ...data,
                                        teams: data.teams.map((item) => item.id === team.id && item.ideas
                                          ? { ...item, ideaCount: Math.max(0, item.ideaCount - 1), ideas: item.ideas.filter((x) => x.id !== idea.id) }
                                          : item),
                                      }, { revalidate: false })
                                    }
                                    void call({ action: 'deleteIdea', ideaId: idea.id, host: true }, true)
                                  }
                                }}
                              >
                                <Trash2 size={12} />
                              </button>
                            </div>
                          </li>
                        )
                      })}
                  </ul>
                ) : (
                  <p className="brainstorm-empty">读取这一队想法失败，或该队暂时没有想法。</p>
                )}
              </div>
            ))}
          </div>

          <BrainstormQrModal
            open={qrOpen}
            onClose={() => setQrOpen(false)}
            path={`/brainstorm/${session.id}?taskId=${encodeURIComponent(taskId)}`}
          />

          <div className="brainstorm-host-footer">
            <span><Vote size={13} /> 投票：每队队内最多 3 票 · 全场每人最多 3 票（{session.voteEnabled ? '已开启' : '已关闭'}）</span>
            <span><ThumbsUp size={13} /> 全场合计 {teams.reduce((sum, team) => sum + (team.ideas ?? []).reduce((s, idea) => s + idea.finalVotes, 0), 0)} 票</span>
            {session.stage !== 'ended' && <button type="button" className="outline-button danger" onClick={() => changeStage('ended')} disabled={busy}><Square size={13} /> 结束活动</button>}
          </div>
        </>
      )}
    </div>
  )
}
