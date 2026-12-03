'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import useSWR from 'swr'
import gsap from 'gsap'
import {
  Check,
  ChevronLeft,
  Copy,
  Crown,
  Eraser,
  Lightbulb,
  Lock,
  LockOpen,
  Pencil,
  Plus,
  RotateCcw,
  Shuffle,
  Trash2,
  UsersRound,
  X,
} from 'lucide-react'
import TeamDealDemo from './team-deal-demo'
import BrainstormHost from './brainstorm-host'
import FancySelect from './fancy-select'

type Person = {
  id: string
  name: string
  displayName?: string | null
  avatar?: string
}

type TeamMember = {
  id: string
  personId: string
  personName: string
  isLeader: boolean
  locked: boolean
}

type Team = {
  id: string
  name: string
  sortOrder: number
  members: TeamMember[]
}

type TeamRound = {
  id: string
  label: string
  teamCount: number
  createdAt: string
  teams: Team[]
}

export type { TeamRound }

const TEAM_COLORS = 8

type JsonObject = Record<string, unknown>

const fetcher = async <T,>(url: string): Promise<T> => {
  const response = await fetch(url)
  if (!response.ok) throw new Error('分队数据暂时无法读取')
  return response.json()
}

export default function TeamSplitter({ taskId, people, taskApiUrl }: {
  taskId: string
  people: Person[]
  taskApiUrl: (path: string) => string
}) {
  const teamsUrl = taskApiUrl('/api/lottery/teams')
  const { data, mutate, error } = useSWR<{ rounds: TeamRound[] }>(teamsUrl, fetcher)
  const rounds = useMemo(() => data?.rounds ?? [], [data])
  const [viewedRoundId, setViewedRoundId] = useState<string | null>(null)
  const [teamCount, setTeamCount] = useState(4)
  const [assignLeaders, setAssignLeaders] = useState(true)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [errorText, setErrorText] = useState('')
  const [selectedPersonId, setSelectedPersonId] = useState<string | null>(null)
  const [moveTargetTeamId, setMoveTargetTeamId] = useState('')
  const [renamingTeamId, setRenamingTeamId] = useState<string | null>(null)
  const [teamNameDraft, setTeamNameDraft] = useState('')
  const [leaderPickOpen, setLeaderPickOpen] = useState(false)
  const [selectedLeaderIds, setSelectedLeaderIds] = useState<string[]>([])
  const [copied, setCopied] = useState(false)
  const [brainstormOpen, setBrainstormOpen] = useState(false)
  const lastLeaderChip = useRef<HTMLSpanElement>(null)

  // 默认查看最新一轮；切换任务时重置
  useEffect(() => {
    setViewedRoundId(null)
    setSelectedPersonId(null)
    setNotice('')
    setBrainstormOpen(false)
  }, [taskId])

  useEffect(() => {
    if (!viewedRoundId && rounds.length) setViewedRoundId(rounds[0].id)
  }, [rounds, viewedRoundId])

  useEffect(() => {
    if (viewedRoundId && rounds.length && !rounds.some((round) => round.id === viewedRoundId)) {
      setViewedRoundId(rounds[0]?.id ?? null)
    }
  }, [rounds, viewedRoundId])

  const viewedRound = rounds.find((round) => round.id === viewedRoundId) ?? rounds[0] ?? null
  const memberIds = useMemo(
    () => new Set((viewedRound?.teams ?? []).flatMap((team) => team.members.map((member) => member.personId))),
    [viewedRound],
  )
  const pool = useMemo(() => people.filter((person) => !memberIds.has(person.id)), [people, memberIds])
  const personById = useMemo(() => new Map(people.map((person) => [person.id, person])), [people])

  const selectedMember = useMemo(() => {
    if (!selectedPersonId || !viewedRound) return null
    for (const team of viewedRound.teams) {
      const member = team.members.find((item) => item.personId === selectedPersonId)
      if (member) return { member, team }
    }
    return null
  }, [selectedPersonId, viewedRound])

  const selectedPoolPerson = selectedPersonId ? pool.find((person) => person.id === selectedPersonId) ?? null : null

  function showMemberFlair(personId: string | null) {
    if (!personId) return
    window.requestAnimationFrame(() => {
      const chip = document.querySelector<HTMLSpanElement>(`[data-team-chip="${personId}"]`)
      if (!chip) return
      gsap.fromTo(chip, { scale: 0.86, backgroundColor: 'rgba(47, 224, 202, 0.35)' }, {
        scale: 1,
        clearProps: 'backgroundColor',
        duration: 0.6,
        ease: 'back.out(2)',
      })
    })
  }

  async function run(action: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setErrorText('')
    try {
      await action()
    } catch (actionError) {
      setErrorText(actionError instanceof Error ? actionError.message : '分队操作失败，请稍后重试。')
    } finally {
      setBusy(false)
    }
  }

  async function teamsFetch(path: string, init: RequestInit) {
    const response = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...init })
    const result = await response.json()
    if (!response.ok) throw new Error(result.error ?? '分队操作失败，请稍后重试。')
    return result
  }

  function createSplit(mode: 'random' | 'manual' | 'leaderFirst') {
    void run(async () => {
      const result = await teamsFetch(teamsUrl, {
        method: 'POST',
        body: JSON.stringify(mode === 'leaderFirst'
          ? { mode, teamCount, leaderPersonIds: selectedLeaderIds, assignLeaders }
          : { mode, teamCount, assignLeaders: mode === 'random' ? assignLeaders : false }),
      })
      await mutate()
      setViewedRoundId(result.round.id)
      setSelectedPersonId(null)
      if (mode === 'leaderFirst') {
        setSelectedLeaderIds([])
        setLeaderPickOpen(false)
        setNotice(`已按 ${selectedLeaderIds.length} 位指定队长分队：队长已锁定，其余成员随机均分。`)
      } else {
        setNotice(mode === 'random' ? `已随机分成 ${teamCount} 个队${assignLeaders ? '，每队随机抽出一位队长' : ''}。` : `已创建 ${teamCount} 个空队，点下方“待分配”成员把它们加入队伍。`)
      }
    })
  }

  function toggleLeaderPick(personId: string) {
    setSelectedLeaderIds((current) => {
      if (current.includes(personId)) return current.filter((id) => id !== personId)
      if (current.length >= teamCount) {
        setNotice(`最多只能指定 ${teamCount} 位队长，先取消一位再选。`)
        return current
      }
      return [...current, personId]
    })
  }

  // 队伍数变小时，截掉多选的队长
  useEffect(() => {
    setSelectedLeaderIds((current) => current.slice(0, teamCount))
  }, [teamCount])

  function reshuffle() {
    if (!viewedRound) return
    void run(async () => {
      const lockedCount = viewedRound.teams.flatMap((team) => team.members).filter((member) => member.locked).length
      const result = await teamsFetch(teamsUrl, {
        method: 'POST',
        body: JSON.stringify({ reshuffle: viewedRound.id, assignLeaders }),
      })
      await mutate()
      setViewedRoundId(result.round.id)
      setSelectedPersonId(null)
      setNotice(lockedCount ? `已重新洗牌：${lockedCount} 位锁定成员留在原队${assignLeaders ? '，锁定队长保留' : ''}。` : '已重新洗牌。')
    })
  }

  function patch(body: JsonObject, flairPersonId?: string) {
    return run(async () => {
      await teamsFetch(teamsUrl, { method: 'PATCH', body: JSON.stringify(body) })
      await mutate()
      if (flairPersonId) showMemberFlair(flairPersonId)
    })
  }

  function removeRound() {
    if (!viewedRound) return
    if (!window.confirm(`确定删除“${viewedRound.label}”吗？这一轮的小队和成员分配会一并删除。`)) return
    void run(async () => {
      await teamsFetch(teamsUrl, { method: 'DELETE', body: JSON.stringify({ id: viewedRound.id }) })
      await mutate()
      setViewedRoundId(null)
      setSelectedPersonId(null)
      setNotice('已删除该轮分队。')
    })
  }

  function confirmMove() {
    if (!viewedRound || !moveTargetTeamId) return
    const personId = selectedPoolPerson?.id ?? selectedPersonId
    if (!personId) return
    void patch({ action: 'assignPerson', roundId: viewedRound.id, personId, teamId: moveTargetTeamId }).then(() => {
      setSelectedPersonId(null)
      setMoveTargetTeamId('')
      setNotice('')
    })
  }

  function setLeader(personId: string, isLeader: boolean) {
    if (!viewedRound) return
    void patch({ action: 'setLeader', roundId: viewedRound.id, personId, isLeader }, isLeader ? personId : undefined)
  }

  function randomLeader(teamId: string) {
    void patch({ action: 'randomLeader', teamId }).then(() => {
      if (viewedRound) {
        const team = viewedRound.teams.find((item) => item.id === teamId)
        const leaderId = team?.members.find((member) => member.isLeader)?.personId
        if (leaderId) showMemberFlair(leaderId)
      }
    })
  }

  function toggleLock(personId: string, locked: boolean) {
    if (!viewedRound) return
    void patch({ action: 'toggleLock', roundId: viewedRound.id, personId, locked })
  }

  function renameTeam(teamId: string) {
    const name = teamNameDraft.trim()
    if (!name) {
      setRenamingTeamId(null)
      return
    }
    void patch({ action: 'renameTeam', teamId, name }).then(() => setRenamingTeamId(null))
  }

  function copyResult() {
    if (!viewedRound) return
    const lines = [`${viewedRound.label}（共 ${viewedRound.teams.length} 队）`]
    for (const team of viewedRound.teams) {
      const leader = team.members.find((member) => member.isLeader)
      const rest = team.members.filter((member) => !member.isLeader).map((member) => member.personName)
      lines.push(`【${team.name}】${leader ? `队长：${leader.personName}` : '队长：待定'}${rest.length ? ` 成员：${rest.join('、')}` : ''}`)
    }
    void navigator.clipboard.writeText(lines.join('\n')).then(() => {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    })
  }

  const dateLabel = viewedRound ? new Date(viewedRound.createdAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''

  return (
    <section className="team-splitter" id="teams" aria-label="现场分队">
      <div className="stage-header"><div><span className="stage-kicker">TEAM UP</span><h2>现场分队</h2></div>
        <div className="team-top-actions">
          <FancySelect ariaLabel="队伍数量" leading={<span className="select-label">队伍数</span>} value={String(teamCount)} options={Array.from({ length: 12 }, (_, index) => index + 2).map((count) => ({ value: String(count), label: `${count} 队` }))} onChange={(value) => setTeamCount(Number(value))} />
          <button type="button" className={`team-toggle ${assignLeaders ? 'is-on' : ''}`} aria-pressed={assignLeaders} onClick={() => setAssignLeaders((current) => !current)} disabled={busy}><Crown size={14} /> 自动选队长</button>
          <button type="button" className="draw-button team-create" onClick={() => createSplit('random')} disabled={busy || !people.length}><Shuffle size={16} /> 随机分队<span>↗</span></button>
          <button type="button" className={`outline-button ${leaderPickOpen ? 'is-active' : ''}`} onClick={() => setLeaderPickOpen((open) => !open)} disabled={busy || !people.length}><Crown size={15} /> 先选队长</button>
          <button type="button" className="outline-button" onClick={() => createSplit('manual')} disabled={busy || !people.length}><Plus size={15} /> 手动分队</button>
        </div>
      </div>

      {leaderPickOpen && (
        <div className="leader-pick">
          <div className="leader-pick-heading">
            <strong>指定队长，再分队</strong>
            <span>点选最多 {teamCount} 位内定队长，队长锚定各队并锁定，其余成员随机均分；“重新洗牌”时队长不动</span>
            <em className="leader-count">{selectedLeaderIds.length}/{teamCount}</em>
          </div>
          <div className="leader-pick-list">
            {people.map((person) => {
              const picked = selectedLeaderIds.includes(person.id)
              return (
                <button key={person.id} type="button" className={`leader-pick-chip ${picked ? 'is-picked' : ''}`} aria-pressed={picked} onClick={() => toggleLeaderPick(person.id)}>
                  {person.avatar ? <img src={person.avatar} alt="" /> : <i>{person.name.slice(0, 1)}</i>}
                  <b>{person.displayName?.trim() || person.name}</b>
                  <Crown size={12} />
                </button>
              )
            })}
          </div>
          <div className="leader-pick-actions">
            <button type="button" className="draw-button" onClick={() => createSplit('leaderFirst')} disabled={busy || selectedLeaderIds.length === 0}><Shuffle size={15} /> 按队长分队</button>
            <button type="button" className="outline-button" onClick={() => { setLeaderPickOpen(false); setSelectedLeaderIds([]) }} disabled={busy}>取消</button>
          </div>
        </div>
      )}

      {rounds.length > 0 && (
        <div className="round-history" role="tablist" aria-label="分队历史">
          {rounds.map((round) => (
            <button key={round.id} type="button" role="tab" aria-selected={round.id === viewedRound?.id} className={`round-chip ${round.id === viewedRound?.id ? 'is-active' : ''}`} onClick={() => { setViewedRoundId(round.id); setSelectedPersonId(null) }}>
              {round.label}<small>{round.teams.length} 队</small>
            </button>
          ))}
        </div>
      )}

      {(error || errorText) && <p className="people-settings-error" role="alert">{error?.message ?? errorText}</p>}
      {notice && <p className="team-notice" role="status">{notice}</p>}

      {!viewedRound ? (
        <div className="team-empty">
          <TeamDealDemo />
          <strong>还没有分队记录</strong>
          <span>选好队伍数，点「随机分队」一键打散全场；「先选队长」内定队长再分队；也可以「手动分队」建空队逐个指派。</span>
        </div>
      ) : (
        <>
          <div className="round-toolbar">
            <span className="round-title">{viewedRound.label}<small>{dateLabel} · {viewedRound.teams.length} 队 · {viewedRound.teams.reduce((sum, team) => sum + team.members.length, 0)} 人</small></span>
            <div className="round-toolbar-actions">
              <button type="button" className={`outline-button ${brainstormOpen ? 'is-active' : ''}`} onClick={() => setBrainstormOpen((open) => !open)} aria-expanded={brainstormOpen}><Lightbulb size={14} /> 头脑风暴</button>
              {brainstormOpen && (
                <button type="button" className="outline-button danger" onClick={() => setBrainstormOpen(false)}><ChevronLeft size={14} /> 收起面板</button>
              )}
              <button type="button" className="outline-button" onClick={reshuffle} disabled={busy}><RotateCcw size={14} /> 重新洗牌</button>
              <button type="button" className="outline-button" onClick={copyResult} disabled={busy}>{copied ? <><Check size={14} /> 已复制</> : <><Copy size={14} /> 复制结果</>}</button>
              <button type="button" className="outline-button danger" onClick={removeRound} disabled={busy}><Trash2 size={14} /> 删除本轮</button>
            </div>
          </div>

          {brainstormOpen && (
            <BrainstormHost taskId={taskId} taskApiUrl={taskApiUrl} round={viewedRound} people={people} />
          )}

          <div className="teams-grid">
            {viewedRound.teams.map((team, index) => (
              <div className={`team-card team-color-${index % TEAM_COLORS}`} key={team.id}>
                <header className="team-card-header">
                  {renamingTeamId === team.id ? (
                    <span className="team-rename">
                      <input autoFocus maxLength={40} value={teamNameDraft} onChange={(event) => setTeamNameDraft(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') renameTeam(team.id); if (event.key === 'Escape') setRenamingTeamId(null) }} aria-label="队伍名称" />
                      <button type="button" aria-label="保存队名" onClick={() => renameTeam(team.id)}><Check size={13} /></button>
                      <button type="button" aria-label="取消改队名" onClick={() => setRenamingTeamId(null)}><X size={13} /></button>
                    </span>
                  ) : (
                    <span className="team-name">{team.name}<small>{team.members.length} 人</small>
                      <button type="button" className="team-icon-button" aria-label={`修改 ${team.name} 名称`} onClick={() => { setRenamingTeamId(team.id); setTeamNameDraft(team.name) }}><Pencil size={12} /></button>
                    </span>
                  )}
                  <button type="button" className="team-leader-roll" onClick={() => randomLeader(team.id)} disabled={busy || !team.members.length}><Crown size={13} /> 随机选队长</button>
                </header>
                <div className="team-members">
                  {team.members.map((member) => {
                    const person = personById.get(member.personId)
                    const isSelected = selectedPersonId === member.personId
                    return (
                      <span
                        key={member.personId}
                        data-team-chip={member.personId}
                        className={`team-chip ${member.isLeader ? 'is-leader' : ''} ${member.locked ? 'is-locked' : ''} ${isSelected ? 'is-selected' : ''}`}
                      >
                        <button type="button" className="team-chip-main" onClick={() => { setSelectedPersonId(isSelected ? null : member.personId); setMoveTargetTeamId('') }} title="点击选中，可在下方移动到别的队">
                          {person?.avatar ? <img src={person.avatar} alt="" /> : <i>{member.personName.slice(0, 1)}</i>}
                          <b>{person?.displayName?.trim() || member.personName}</b>
                          {member.isLeader && <em className="chip-crown"><Crown size={11} /> 队长</em>}
                          {member.locked && <em className="chip-lock"><Lock size={10} /></em>}
                        </button>
                        <button type="button" className="chip-act" aria-label={member.isLeader ? `摘掉 ${member.personName} 的队长` : `让 ${member.personName} 当队长`} onClick={() => setLeader(member.personId, !member.isLeader)} disabled={busy}><Crown size={11} /></button>
                        <button type="button" className="chip-act" aria-label={member.locked ? `解锁 ${member.personName}` : `锁定 ${member.personName}`} onClick={() => toggleLock(member.personId, !member.locked)} disabled={busy}>{member.locked ? <Lock size={11} /> : <LockOpen size={11} />}</button>
                      </span>
                    )
                  })}
                  {!team.members.length && <span className="team-empty-hint">还没有成员，从下方「待分配」里加人</span>}
                </div>
              </div>
            ))}
          </div>

          {pool.length > 0 && (
            <div className="team-pool">
              <div className="team-pool-heading"><strong>待分配</strong><span>{pool.length} 位成员还没有队伍</span></div>
              <div className="team-pool-list">
                {pool.map((person) => (
                  <button key={person.id} type="button" className={`team-pool-chip ${selectedPersonId === person.id ? 'is-selected' : ''}`} onClick={() => { setSelectedPersonId(selectedPersonId === person.id ? null : person.id); setMoveTargetTeamId(viewedRound.teams[0]?.id ?? '') }}>
                    {person.avatar ? <img src={person.avatar} alt="" /> : <i>{person.name.slice(0, 1)}</i>}
                    <b>{person.displayName?.trim() || person.name}</b>
                    <Plus size={12} />
                  </button>
                ))}
              </div>
            </div>
          )}

          {selectedMember && (
            <div className="move-bar" role="status">
              <UsersRound size={15} />
              <span>移动 <b>{selectedMember.member.personName}</b>（当前：{selectedMember.team.name}）到</span>
              <select value={moveTargetTeamId || selectedMember.team.id} onChange={(event) => setMoveTargetTeamId(event.target.value)} aria-label="目标队伍">
                {viewedRound.teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
              </select>
              <button type="button" onClick={confirmMove} disabled={busy || (!moveTargetTeamId || moveTargetTeamId === selectedMember.team.id)}><Check size={13} /> 确定</button>
              <button type="button" className="quiet" onClick={() => { setSelectedPersonId(null); setMoveTargetTeamId('') }}><Eraser size={13} /> 取消</button>
            </div>
          )}
          {selectedPoolPerson && (
            <div className="move-bar" role="status">
              <UsersRound size={15} />
              <span>把 <b>{selectedPoolPerson.displayName?.trim() || selectedPoolPerson.name}</b> 加入</span>
              <select value={moveTargetTeamId} onChange={(event) => setMoveTargetTeamId(event.target.value)} aria-label="目标队伍">
                {viewedRound.teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
              </select>
              <button type="button" onClick={confirmMove} disabled={busy || !moveTargetTeamId}><Check size={13} /> 确定</button>
              <button type="button" className="quiet" onClick={() => { setSelectedPersonId(null); setMoveTargetTeamId('') }}><Eraser size={13} /> 取消</button>
            </div>
          )}

          <div className="fairness-note"><span className="fairness-check">✓</span> 🔒 锁定的成员在「重新洗牌」时留在原队 <span>·</span> 每轮历史都会保留</div>
        </>
      )}
    </section>
  )
}
