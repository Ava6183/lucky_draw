'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import useSWR from 'swr'
import { Card, CardPack, clearEffects, customTheme, EFFECT_SETS, GLYPHS, playSteps, rarityColor } from '@react-cards-opening/ui'
import type { EffectStep } from '@react-cards-opening/ui'
import type { CardPackLabels, GlyphCard } from '@react-cards-opening/ui'
import gsap from 'gsap'
import {
  ArrowDownToLine,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Crown,
  Eye,
  EyeOff,
  Filter,
  ImagePlus,
  Pencil,
  Plus,
  RotateCcw,
  Settings2,
  Shuffle,
  Trash2,
  Sparkles,
  Trophy,
  Users,
  UsersRound,
  X,
} from 'lucide-react'
import TeamSplitter from './team-splitter'
import FancySelect from './fancy-select'

type Person = {
  id: string
  name: string
  displayName?: string | null
  group: string
  description?: string | null
  avatar?: string
  excluded?: boolean
}

type LotteryGroup = {
  id: string
  name: string
}

type LotteryState = {
  groups: LotteryGroup[]
  people: Person[]
  drawnIds: string[]
  recent: Person[]
}

type LotteryTask = { id: string; name: string }

const fetcher = async <T,>(url: string): Promise<T> => {
  const response = await fetch(url)
  if (!response.ok) throw new Error('数据暂时无法读取')
  return response.json()
}

const defaultTaskId = 'default-event'
const avatarColors = ['avatar-coral', 'avatar-blue', 'avatar-lilac', 'avatar-green']

type WinnerCard = GlyphCard & { person: Person; place: number }

// 卡包里每位幸运儿轮换一个稀有度，桌面颜色更热闹；单人抽取直接用 legendary 开出完整特效
const WINNER_TIER_CYCLE = ['rare', 'uncommon', 'epic', 'legendary', 'mythic'] as const

const cardTheme = customTheme('#2fe0ca', 'dark')

const winnerPackLabels: Partial<CardPackLabels> = {
  tear: '拆开好运卡包',
  turnCard: '翻开这张卡',
  turnCardHint: '按一下翻开这张卡',
  closeCard: '合上这张卡',
  closeCardHint: '按一下合上这张卡',
  flip: '翻开这张卡',
  openCard: (name) => `查看 ${name} 的好运卡`,
  hint: (state) => (
    state.stage === 'sealed' ? '按一下卡包，拆开本轮好运'
      : state.left > 0 ? `还有 ${state.left} 张好运卡没翻开`
      : '本轮幸运儿已全部揭晓'
  ),
  done: '收起好运卡',
  replay: '再看一遍',
}

function WinnerFace({ card }: { card: WinnerCard }) {
  const shownName = card.person.displayName?.trim() || card.person.name
  return (
    <div className="lottery-winner-face">
      <div className="lottery-winner-photo rco-line">
        {card.person.avatar
          ? <img src={card.person.avatar} alt={`${shownName} 的照片`} />
          : <span className="lottery-winner-initial">{shownName.slice(0, 1)}</span>}
      </div>
      <strong className="lottery-winner-name rco-line">{shownName}</strong>
      <span className="lottery-winner-team rco-line">{card.person.group}</span>
      <span className="lottery-winner-note rco-line">第 {card.place} 位幸运儿</span>
    </div>
  )
}

// 单人抽取特效主题：街机 Jackpot / 冰湖，每次抽取随机选一个（走库的特效播放管线）
const SOLO_EFFECT_PLANS = [EFFECT_SETS.arcade, EFFECT_SETS.frost] as const

function FlippingWinnerCard({ card }: { card: WinnerCard }) {
  const [faceDown, setFaceDown] = useState(true)
  const stageRef = useRef<HTMLDivElement>(null)
  const [effectPlan] = useState(() => SOLO_EFFECT_PLANS[Math.floor(Math.random() * SOLO_EFFECT_PLANS.length)])

  // 翻牌改为点击触发：卡片落定后点一下才翻开，特效在翻开瞬间爆发
  function handleFlip() {
    if (!faceDown) return
    setFaceDown(false)
  }

  // 翻开瞬间播放特效：特效层铺满整个抽奖框（锚定 .reveal-area），效果贴着整体背景渲染；
  // shake/quake 类特效摇整个抽奖框
  useEffect(() => {
    if (faceDown) return
    const stage = stageRef.current
    if (!stage) return
    const layer = stage.querySelector<HTMLElement>('.rco-fx-layer')
    const cardEl = stage.querySelector<HTMLElement>('.rco-card')
    const area = stage.closest<HTMLElement>('.reveal-area')
    if (!layer || !cardEl) return
    const plan: Partial<Record<string, readonly EffectStep[]>> = effectPlan
    const steps = plan[card.rarity] ?? []
    if (!steps.length) return
    const timeline = playSteps(layer, steps, {
      moment: 'turn',
      delay: 0.18,
      at: cardEl,
      tone: rarityColor(cardTheme, card.rarity),
      subject: area ?? cardEl,
    })
    return () => {
      timeline?.kill()
      clearEffects(layer)
    }
  }, [faceDown, card.rarity, effectPlan])

  return (
    <>
      <div className="solo-card-stage" ref={stageRef}>
        <div className="rco-fx-layer" aria-hidden="true" />
        <div
          className={`solo-card-flip ${faceDown ? 'is-face-down' : ''}`}
          onClick={handleFlip}
          role={faceDown ? 'button' : undefined}
          tabIndex={faceDown ? 0 : undefined}
          aria-label={faceDown ? '点击翻开好运卡' : undefined}
          onKeyDown={(event) => {
            if (faceDown && (event.key === 'Enter' || event.key === ' ')) {
              event.preventDefault()
              handleFlip()
            }
          }}
        >
          <Card card={card} faceDown={faceDown} width={188} theme={cardTheme}>
            <WinnerFace card={card} />
          </Card>
        </div>
      </div>
      <span className="winner-caption"><Trophy size={14} /> {faceDown ? '点击卡片，翻开好运' : '本轮幸运得主'}</span>
    </>
  )
}

export default function LotteryWorkspace() {
  const { data: tasks, error: tasksError, mutate: mutateTasks } = useSWR<LotteryTask[]>('/api/lottery/tasks', fetcher)
  const [selectedTaskId, setSelectedTaskId] = useState(defaultTaskId)
  const [taskNameDraft, setTaskNameDraft] = useState('')
  const [taskError, setTaskError] = useState('')
  const [creatingTask, setCreatingTask] = useState(false)
  const [deletingTask, setDeletingTask] = useState(false)
  const [taskDialogOpen, setTaskDialogOpen] = useState(false)
  const taskId = selectedTaskId || tasks?.[0]?.id || defaultTaskId
  const activeTask = tasks?.find((task) => task.id === taskId) ?? tasks?.[0]
  const { data, error, mutate } = useSWR<LotteryState>(`/api/lottery?taskId=${encodeURIComponent(taskId)}`, fetcher)
  const taskApiUrl = (path: string) => `${path}?taskId=${encodeURIComponent(taskId)}`
  const people = data?.people ?? []
  const recent = data?.recent ?? []
  const drawnIds = useMemo(() => new Set(data?.drawnIds ?? []), [data?.drawnIds])
  const [drawMode, setDrawMode] = useState<'all' | 'group'>('all')
  // 链接里带 ?view=teams（如从头脑风暴面板复制的链接）时直接落到现场分队页
  const [view, setView] = useState<'draw' | 'teams'>('draw')
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('view') === 'teams') setView('teams')
  }, [])
  const [group, setGroup] = useState('产品部')
  const [drawCount, setDrawCount] = useState(1)
  const [togglingExcludedId, setTogglingExcludedId] = useState<string | null>(null)
  const [winners, setWinners] = useState<Person[]>([])
  const [packOpened, setPackOpened] = useState<string[]>([])
  const [spinning, setSpinning] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [descriptionDrafts, setDescriptionDrafts] = useState<Record<string, string>>({})
  const [displayNameDrafts, setDisplayNameDrafts] = useState<Record<string, string>>({})
  const [savingDescriptions, setSavingDescriptions] = useState(false)
  const [uploadingPersonId, setUploadingPersonId] = useState<string | null>(null)
  const [deletingPersonId, setDeletingPersonId] = useState<string | null>(null)
  const [descriptionError, setDescriptionError] = useState('')
  const [groupSettingsOpen, setGroupSettingsOpen] = useState(false)
  const [newGroupName, setNewGroupName] = useState('')
  const [groupNameDrafts, setGroupNameDrafts] = useState<Record<string, string>>({})
  const [groupAssignmentDrafts, setGroupAssignmentDrafts] = useState<Record<string, string>>({})
  const [savingGroups, setSavingGroups] = useState(false)
  const [groupError, setGroupError] = useState('')
  const [importing, setImporting] = useState(false)
  const [importNotice, setImportNotice] = useState('')
  const [resettingDraw, setResettingDraw] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const resultRef = useRef<HTMLDivElement>(null)

  const winnerCards = useMemo<WinnerCard[]>(() => winners.map((person, index) => ({
    id: person.id,
    name: person.name,
    line: person.group,
    rarity: winners.length === 1 ? 'legendary' : WINNER_TIER_CYCLE[index % WINNER_TIER_CYCLE.length],
    person,
    place: index + 1,
  })), [winners])

  useEffect(() => {
    if (!tasks?.length) return
    const requestedTaskId = new URLSearchParams(window.location.search).get('taskId')
    setSelectedTaskId(tasks.some((task) => task.id === requestedTaskId) ? requestedTaskId! : tasks[0].id)
  }, [tasks])

  function selectTask(nextTaskId: string) {
    setSelectedTaskId(nextTaskId)
    setWinners([])
    const url = new URL(window.location.href)
    url.searchParams.set('taskId', nextTaskId)
    window.history.replaceState(null, '', url)
  }

  async function deleteTask() {
    if (!activeTask || activeTask.id === defaultTaskId || deletingTask) return
    if (!window.confirm(`确定删除“${activeTask.name}”吗？该任务的成员名单、分组和全部中奖记录都会永久删除，无法恢复。`)) return

    setDeletingTask(true)
    setTaskError('')
    try {
      const response = await fetch('/api/lottery/tasks', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: activeTask.id }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error ?? '删除任务失败。')
      await mutateTasks()
      setWinners([])
      selectTask(defaultTaskId)
    } catch (error) {
      setTaskError(error instanceof Error ? error.message : '删除任务失败，请稍后重试。')
    } finally {
      setDeletingTask(false)
    }
  }

  async function createTask() {
    const name = taskNameDraft.trim()
    if (!name || creatingTask) {
      if (!name) setTaskError('请输入任务名称。')
      return
    }

    setCreatingTask(true)
    setTaskError('')
    try {
      const response = await fetch('/api/lottery/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error ?? '新建任务失败。')
      await mutateTasks()
      selectTask(result.id)
      setTaskNameDraft('')
      setTaskDialogOpen(false)
    } catch (error) {
      setTaskError(error instanceof Error ? error.message : '新建任务失败，请稍后重试。')
    } finally {
      setCreatingTask(false)
    }
  }

  const groupRecords = data?.groups ?? []
  const groups = useMemo(() => Array.from(new Set([...groupRecords.map((item) => item.name), ...people.map((person) => person.group)])), [groupRecords, people])
  const activeGroup = groups.includes(group) ? group : groups[0] ?? ''
  const eligible = useMemo(
    () => drawMode === 'all' ? people : people.filter((person) => person.group === activeGroup),
    [people, drawMode, activeGroup],
  )
  const cards = useMemo<GlyphCard[]>(() => eligible.map((person) => ({
    id: person.id,
    name: person.name,
    rarity: 'common',
    line: person.group,
  })), [eligible])
  // 抽取池：所在组内、未被排除的成员；排除者不参与抽奖（名单展示与分队不受影响）
  const drawPool = useMemo(() => eligible.filter((person) => !person.excluded), [eligible])
  const available = drawPool.filter((person) => !drawnIds.has(person.id))
  const selectedDrawnCount = drawPool.length - available.length
  const selectedProgress = drawPool.length ? Math.round((selectedDrawnCount / drawPool.length) * 100) : 0
  const excludedCount = people.filter((person) => person.excluded).length

  // 名单展示顺序：被排除的排前面（灰显 + 划线），方便随时点回来
  const visiblePeople = useMemo(() => {
    const excluded = eligible.filter((person) => person.excluded)
    const rest = eligible.filter((person) => !person.excluded)
    return [...excluded, ...rest]
  }, [eligible])

  // 名单卡片只展示前 6 人；其余成员在「全部名单」弹窗里查看和操作，保证每个人都能排除/恢复
  const PEOPLE_PREVIEW = 6
  const [peopleListOpen, setPeopleListOpen] = useState(false)
  const renderPersonRow = (person: Person, index: number) => (
    <div className={`person-row ${person.excluded ? 'person-row-excluded' : ''} ${drawnIds.has(person.id) ? 'person-drawn' : ''}`} key={person.id}>
      <div className="person-avatar">{person.avatar ? <img src={person.avatar} alt="" /> : <span className={avatarColors[index % avatarColors.length]}>{person.name.slice(0, 1)}</span>}</div>
      <div className="person-info"><strong>{person.name}</strong><span>{person.group}</span>{person.description && <span className="person-description">{person.description}</span>}</div>
      <span className={`person-status ${drawnIds.has(person.id) && !person.excluded ? 'status-won' : ''}`}>{person.excluded ? '已排除' : drawnIds.has(person.id) ? '已中奖' : '待抽取'}</span>
      <button type="button" className={`person-exclude-toggle ${person.excluded ? 'is-excluded' : ''}`} aria-label={person.excluded ? `恢复 ${person.name} 参与抽奖` : `排除 ${person.name}，不参与抽奖`} title={person.excluded ? '恢复参与抽奖' : '排除，不参与抽奖'} onClick={() => void toggleExcluded(person)} disabled={togglingExcludedId !== null}>{person.excluded ? <EyeOff size={14} /> : <Eye size={14} />}</button>
    </div>
  )

  async function toggleExcluded(person: Person) {
    if (togglingExcludedId || spinning) return
    const nextExcluded = !person.excluded
    setTogglingExcludedId(person.id)
    try {
      const response = await fetch(taskApiUrl('/api/lottery'), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ personId: person.id, excluded: nextExcluded }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error ?? '操作失败，请稍后重试。')
      await mutate()
    } catch (error) {
      window.alert(error instanceof Error ? error.message : '操作失败，请稍后重试。')
    } finally {
      setTogglingExcludedId(null)
    }
  }

  function openPeopleSettings() {
    setDescriptionDrafts(Object.fromEntries(people.map((person) => [person.id, person.description ?? ''])))
    setDisplayNameDrafts(Object.fromEntries(people.map((person) => [person.id, person.displayName ?? ''])))
    setDescriptionError('')
    setSettingsOpen(true)
  }

  function openGroupSettings() {
    const groupIdsByName = new Map(groupRecords.map((item) => [item.name, item.id]))
    const fallbackId = groupRecords.find((item) => item.name === '未分组')?.id ?? ''
    setNewGroupName('')
    setGroupError('')
    setGroupNameDrafts(Object.fromEntries(groupRecords.map((item) => [item.id, item.name])))
    setGroupAssignmentDrafts(Object.fromEntries(people.map((person) => [person.id, groupIdsByName.get(person.group) ?? fallbackId])))
    setGroupSettingsOpen(true)
  }

  async function uploadPersonPhoto(personId: string, file?: File) {
    if (!file) return
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setDescriptionError('请上传 JPG、PNG 或 WebP 图片。')
      return
    }
    if (file.size > 4 * 1024 * 1024) {
      setDescriptionError('照片不能超过 4 MB。')
      return
    }

    setUploadingPersonId(personId)
    setDescriptionError('')
    const formData = new FormData()
    formData.set('personId', personId)
    formData.set('file', file)
    try {
      const response = await fetch(taskApiUrl('/api/lottery/photo'), { method: 'POST', body: formData })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error ?? '照片上传失败，请稍后重试。')
      await mutate()
    } catch (uploadError) {
      setDescriptionError(uploadError instanceof Error ? uploadError.message : '照片上传失败，请稍后重试。')
    } finally {
      setUploadingPersonId(null)
    }
  }

  async function deletePerson(person: Person) {
    if (deletingPersonId || savingDescriptions || uploadingPersonId) return
    if (!window.confirm(`确定从当前名单中删除“${person.name}”吗？与此成员相关的中奖记录也会一并删除。`)) return

    setDeletingPersonId(person.id)
    setDescriptionError('')
    try {
      const response = await fetch(taskApiUrl('/api/lottery'), {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ personId: person.id }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error ?? '成员删除失败，请稍后重试。')
      setDescriptionDrafts((drafts) => {
        const next = { ...drafts }
        delete next[person.id]
        return next
      })
      setWinners((current) => current.filter((winner) => winner.id !== person.id))
      await mutate()
    } catch (deleteError) {
      setDescriptionError(deleteError instanceof Error ? deleteError.message : '成员删除失败，请稍后重试。')
    } finally {
      setDeletingPersonId(null)
    }
  }

  async function savePeopleDescriptions() {
    setSavingDescriptions(true)
    setDescriptionError('')
    try {
      const response = await fetch(taskApiUrl('/api/lottery'), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ people: people.map((person) => ({ id: person.id, description: descriptionDrafts[person.id] ?? '', displayName: displayNameDrafts[person.id] ?? '' })) }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error ?? '保存人员说明失败')
      await mutate()
      setSettingsOpen(false)
    } catch (saveError) {
      setDescriptionError(saveError instanceof Error ? saveError.message : '保存失败，请稍后重试。')
    } finally {
      setSavingDescriptions(false)
    }
  }

  async function createGroup() {
    const name = newGroupName.trim()
    if (!name || savingGroups) {
      if (!name) setGroupError('请输入分组名称。')
      return
    }

    setSavingGroups(true)
    setGroupError('')
    try {
      const response = await fetch(taskApiUrl('/api/lottery/groups'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error ?? '分组创建失败。')
      setNewGroupName('')
      await mutate()
    } catch (error) {
      setGroupError(error instanceof Error ? error.message : '分组创建失败，请稍后重试。')
    } finally {
      setSavingGroups(false)
    }
  }

  async function renameGroup(groupItem: LotteryGroup) {
    const name = (groupNameDrafts[groupItem.id] ?? groupItem.name).trim()
    if (!name || savingGroups) {
      if (!name) setGroupError('分组名称不能为空。')
      return
    }

    setSavingGroups(true)
    setGroupError('')
    try {
      const response = await fetch(taskApiUrl('/api/lottery/groups'), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: groupItem.id, name }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error ?? '分组保存失败。')
      setGroupNameDrafts((drafts) => ({ ...drafts, [groupItem.id]: name }))
      if (group === groupItem.name) setGroup(name)
      await mutate()
    } catch (error) {
      setGroupError(error instanceof Error ? error.message : '分组保存失败，请稍后重试。')
    } finally {
      setSavingGroups(false)
    }
  }

  async function deleteGroup(groupItem: LotteryGroup) {
    if (savingGroups || groupItem.name === '未分组') return
    if (!window.confirm(`确定删除“${groupItem.name}”吗？组内成员会移动到“未分组”，历史记录会保留。`)) return

    setSavingGroups(true)
    setGroupError('')
    try {
      const response = await fetch(taskApiUrl('/api/lottery/groups'), {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: groupItem.id }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error ?? '分组删除失败。')
      const fallbackId = groupRecords.find((item) => item.name === '未分组')?.id ?? ''
      setGroupAssignmentDrafts((drafts) => Object.fromEntries(Object.entries(drafts).map(([personId, groupId]) => [personId, groupId === groupItem.id ? fallbackId : groupId])))
      if (group === groupItem.name) setGroup('未分组')
      await mutate()
    } catch (error) {
      setGroupError(error instanceof Error ? error.message : '分组删除失败，请稍后重试。')
    } finally {
      setSavingGroups(false)
    }
  }

  async function saveGroupAssignments() {
    if (savingGroups) return
    setSavingGroups(true)
    setGroupError('')
    try {
      const fallbackId = groupRecords.find((item) => item.name === '未分组')?.id ?? ''
      const response = await fetch(taskApiUrl('/api/lottery/groups'), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assignments: people.map((person) => ({ personId: person.id, groupId: groupAssignmentDrafts[person.id] || fallbackId })) }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error ?? '成员分组保存失败。')
      const refreshed = await mutate()
      if (refreshed) {
        const groupIdsByName = new Map(refreshed.groups.map((item) => [item.name, item.id]))
        const defaultId = groupIdsByName.get('未分组') ?? ''
        setGroupAssignmentDrafts(Object.fromEntries(refreshed.people.map((person) => [person.id, groupIdsByName.get(person.group) ?? defaultId])))
      }
    } catch (error) {
      setGroupError(error instanceof Error ? error.message : '成员分组保存失败，请稍后重试。')
    } finally {
      setSavingGroups(false)
    }
  }

  async function handleFiles(files: FileList | null) {
    if (!files?.length || importing) return
    const selectedFiles = Array.from(files)
    const acceptedTypes = new Set(['image/jpeg', 'image/png', 'image/webp'])
    const validFiles = selectedFiles.filter((file) => acceptedTypes.has(file.type) && file.size > 0 && file.size <= 4 * 1024 * 1024)
    if (validFiles.length === 0) {
      setImportNotice('请选择 JPG、PNG 或 WebP 照片，每张不超过 4 MB。')
      return
    }
    if (validFiles.length > 200) {
      setImportNotice('一次最多导入 200 位成员，请分批选择照片。')
      return
    }

    setImporting(true)
    setImportNotice('')
    const additions = validFiles.map((file) => ({
      id: crypto.randomUUID(),
      name: file.name.replace(/\.[^.]+$/, '').slice(0, 18) || '新成员',
      group: '未分组',
    }))

    try {
      const response = await fetch(taskApiUrl('/api/lottery'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ people: additions }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error ?? '成员名单导入失败，请稍后重试。')

      const uploads = await Promise.allSettled(validFiles.map(async (file, index) => {
        const formData = new FormData()
        formData.set('personId', additions[index].id)
        formData.set('file', file)
        const uploadResponse = await fetch(taskApiUrl('/api/lottery/photo'), { method: 'POST', body: formData })
        const uploadResult = await uploadResponse.json()
        if (!uploadResponse.ok) throw new Error(uploadResult.error ?? '照片上传失败')
      }))
      const failedUploads = uploads.filter((upload) => upload.status === 'rejected').length
      setGroup('未分组')
      await mutate()
      setImportNotice(failedUploads ? `已导入 ${additions.length} 位成员；${failedUploads} 张照片上传失败，可在人员设置中补传。` : `已成功导入 ${additions.length} 位成员及照片。`)
    } catch (importError) {
      setImportNotice(importError instanceof Error ? importError.message : '成员导入失败，请稍后重试。')
    } finally {
      setImporting(false)
    }
  }

  async function resetDraw() {
    if (resettingDraw || spinning || !drawnIds.size) return
    if (!window.confirm('确定重置本活动抽奖吗？这会清空全部中奖记录并让所有成员重新参与，名单不会删除。')) return

    setResettingDraw(true)
    try {
      const response = await fetch(taskApiUrl('/api/lottery'), { method: 'DELETE' })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error ?? '重置失败，请稍后重试。')
      setWinners([])
      await mutate()
    } catch (resetError) {
      window.alert(resetError instanceof Error ? resetError.message : '重置失败，请稍后重试。')
    } finally {
      setResettingDraw(false)
    }
  }

  function draw() {
    if (!available.length || spinning) return
    setSpinning(true)
    const pool = [...available]
    const selected: Person[] = []
    for (let index = 0; index < Math.min(drawCount, pool.length); index += 1) {
      const [person] = pool.splice(Math.floor(Math.random() * pool.length), 1)
      selected.push(person)
    }
    window.setTimeout(async () => {
      try {
        const response = await fetch(taskApiUrl('/api/lottery/draw'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids: selected.map((person) => person.id) }),
        })
        const result = await response.json()
        if (!response.ok) throw new Error(result.error ?? '抽奖结果保存失败')
        setPackOpened([])
        setWinners(result.winners)
        // 先撤掉加载纱罩再后台刷新名单：翻牌动作和特效要完整露出来，不能被纱罩挡住
        setSpinning(false)
        void mutate()
        if (resultRef.current) {
          gsap.fromTo(resultRef.current, { scale: 0.9, opacity: 0.35, y: 12 }, { scale: 1, opacity: 1, y: 0, duration: 0.55, ease: 'back.out(1.8)' })
        }
      } catch (drawError) {
        window.alert(drawError instanceof Error ? drawError.message : '抽奖结果保存失败，请稍后重试。')
      } finally {
        setSpinning(false)
      }
    }, 950)
  }

  return (
    <main className="lottery-shell">
      <aside className="sidebar">
        <a className="brand" href="#home" aria-label="好运签首页">
          <span className="brand-mark"><Sparkles size={18} /></span>
          <span>好运签 <small>LUCKY DRAW</small></span>
        </a>
        <div className="workspace-switch"><span className="workspace-avatar">D</span><span className="workspace-label">DV Team</span><ChevronDown size={15} /></div>
        <nav className="side-nav" aria-label="主导航">
          <p className="nav-caption">工作区</p>
          <a className="nav-item active" href="#draw"><Sparkles size={17} /> 抽奖主场</a>
          <a className="nav-item" href="#people"><Users size={17} /> 人员名单 <span className="nav-count">{people.length}</span></a>
          <a className="nav-item" href="#history"><Trophy size={17} /> 中奖记录</a>
          <p className="nav-caption nav-caption-lower">管理</p>
          <a className="nav-item" href="#settings"><Settings2 size={17} /> 抽奖设置</a>
        </nav>
        <div className="sidebar-bottom">
          <div className="help-card"><CircleHelp size={17} /><div><strong>第一次使用？</strong><span>看看快速上手指南</span></div><span>↗</span></div>
          <div className="profile-row"><span className="profile-avatar">张</span><span className="profile-name">张主理人<small>活动管理员</small></span><ChevronDown size={15} /></div>
        </div>
      </aside>

      <section className="main-panel" id="home">
        <header className="topbar">
          <div className="breadcrumbs">我的活动 <span>/</span> <strong>{activeTask?.name ?? '年会幸运抽奖'}</strong></div>
          <div className="task-switcher"><label className="sr-only" htmlFor="active-lottery-task">切换抽奖任务</label><select id="active-lottery-task" value={taskId} onChange={(event) => selectTask(event.target.value)} disabled={!tasks?.length || deletingTask}>{tasks?.map((task) => <option key={task.id} value={task.id}>{task.name}</option>)}</select><button type="button" aria-label="新建抽奖任务" title="新建抽奖任务" onClick={() => { setTaskError(''); setTaskDialogOpen(true) }}><Plus size={16} /></button><button type="button" aria-label={`删除任务 ${activeTask?.name ?? ''}`} title={taskId === defaultTaskId ? '默认任务不能删除' : '删除当前任务'} onClick={() => void deleteTask()} disabled={taskId === defaultTaskId || deletingTask} className="danger"><Trash2 size={15} /></button></div>
          <div className="top-actions"><span className="live-indicator"><i /> 任务进行中</span><button className="icon-button" aria-label="帮助"><CircleHelp size={18} /></button><button className="avatar-small" aria-label="个人资料">张</button></div>
        </header>

        <div className="content-wrap">
          {(error || tasksError) && <p role="alert">数据库连接失败，暂时无法加载抽奖数据。请检查 Neon 集成配置后刷新页面。</p>}
          {taskError && !taskDialogOpen && <p className="people-settings-error" role="alert">{taskError}</p>}
          <div className="page-heading">
            <div><div className="eyebrow"><span>抽奖现场</span></div><h1>让好运，<em>刚好</em>落在你身上。</h1><p>名单已就位，准备好揭晓今晚的幸运儿了吗？</p></div>
            <button type="button" className="outline-button" onClick={() => fileInput.current?.click()} disabled={importing}><ImagePlus size={17} /> {importing ? '正在导入…' : '导入照片名单'}</button>
            <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp" multiple className="sr-only" onChange={(event) => { void handleFiles(event.currentTarget.files); event.currentTarget.value = '' }} aria-label="选择参与抽奖的照片" />
          </div>
          {importNotice && <p className="import-notice" role="status">{importNotice}</p>}

          <div className="view-tabs" role="tablist" aria-label="工作区视图">
            <button type="button" role="tab" aria-selected={view === 'draw'} className={view === 'draw' ? 'is-active' : ''} onClick={() => setView('draw')}><Sparkles size={15} /> 抽奖主场</button>
            <button type="button" role="tab" aria-selected={view === 'teams'} className={view === 'teams' ? 'is-active' : ''} onClick={() => setView('teams')}><UsersRound size={15} /> 现场分队</button>
          </div>

          {view === 'teams' ? (
            <TeamSplitter taskId={taskId} people={people} taskApiUrl={taskApiUrl} />
          ) : (
          <>

          <div className="stats-row">
            <div className="stat-item"><span className="stat-icon peach"><Users size={17} /></span><span className="stat-copy"><small>参与人数</small><strong>{people.length}<b> 人</b></strong></span></div>
            <div className="stat-divider" />
            <div className="stat-item"><span className="stat-icon mint"><Trophy size={17} /></span><span className="stat-copy"><small>已抽出幸运儿</small><strong>{drawnIds.size}<b> 人</b></strong></span></div>
            <div className="stat-divider" />
            <div className="stat-item"><span className="stat-icon butter"><Crown size={17} /></span><span className="stat-copy"><small>本轮可抽人数</small><strong>{available.length}<b> 人</b></strong></span></div>
            <div className="event-progress"><div className="progress-label"><span>{drawMode === 'group' ? `${activeGroup}进度` : '全场抽奖进度'}</span><strong>{selectedProgress}%</strong></div><div className="progress-track"><span style={{ width: `${selectedProgress}%` }} /></div><div className="progress-detail">全场 {drawnIds.size}/{people.length} 位{drawMode === 'group' ? ` · ${activeGroup} ${selectedDrawnCount}/${drawPool.length} 位` : ''}{excludedCount > 0 ? ` · 已排除 ${excludedCount} 人` : ''}</div></div>
          </div>

          <div className="workspace-grid">
            <section className="draw-stage" id="draw" aria-label="抽奖区域">
              <div className="stage-header"><div><span className="stage-kicker">THE MOMENT OF LUCK</span><h2>幸运抽取</h2></div><button type="button" className="outline-button reset-button" onClick={resetDraw} disabled={!drawnIds.size || resettingDraw || spinning}><RotateCcw size={15} />{resettingDraw ? '重置中…' : '重置抽奖'}</button></div>
              <div className="stage-controls">
                <div className="mode-switch" role="group" aria-label="抽奖模式">
                  <button type="button" aria-pressed={drawMode === 'all'} onClick={() => setDrawMode('all')}><Users size={14} /> 全场随机</button>
                  <button type="button" aria-pressed={drawMode === 'group'} onClick={() => setDrawMode('group')}><Filter size={14} /> 按组抽取</button>
                </div>
                {drawMode === 'group' && <FancySelect ariaLabel="选择抽奖分组" leading={<Filter size={15} className="select-lead" />} menuAlign="left" value={activeGroup} options={groups.map((item) => ({ value: item, label: item }))} onChange={(value) => setGroup(value)} />}
                <FancySelect ariaLabel="抽取人数" leading={<span className="select-label">抽取</span>} value={String(drawCount)} options={[1, 2, 3, 5].map((count) => ({ value: String(count), label: `${count} 人` }))} onChange={(value) => setDrawCount(Number(value))} allowCustom={{ min: 1, max: 20, suffix: ' 人', placeholder: '如 7' }} />
              </div>
              <div className={`reveal-area ${spinning ? 'is-spinning' : ''} ${winners.length > 1 ? 'has-pack' : ''}`} ref={resultRef} aria-live="polite">
                {winners.length === 1 ? (
                  <FlippingWinnerCard key={winnerCards[0].id} card={winnerCards[0]} />
                ) : winners.length > 1 ? (
                  <CardPack
                    key={winnerCards.map((card) => card.id).join('-')}
                    cards={winnerCards}
                    opened={packOpened}
                    onOpen={(id) => setPackOpened((current) => current.includes(id) ? current : [...current, id])}
                    theme={cardTheme}
                    emblem={GLYPHS.trophy}
                    labels={winnerPackLabels}
                    renderFace={(card) => <WinnerFace card={card} />}
                  />
                ) : (
                  <div className="card-prompt"><div className="floating-card card-back"><Sparkles size={26} /><span>LUCKY<br />DRAW</span></div><div className="library-card"><Card card={{ id: 'lucky-card', name: '好运将至', line: '点击开启好运', rarity: 'common' }} faceDown width={112} /></div><div className="prompt-copy"><strong>{spinning ? '正在寻找幸运儿…' : '下一位幸运儿，会是谁？'}</strong><span>{spinning ? '请稍候，惊喜马上揭晓' : '点击下方按钮，开启好运时刻'}</span></div></div>
                )}
                {spinning && <div className="draw-scrim"><div className="loading-orbit"><Sparkles size={27} /></div><span>好运正在降临</span></div>}
              </div>
              <div className="stage-footer"><div className="participant-stack" aria-label={`当前有 ${drawPool.length} 位参与抽奖`}>{drawPool.slice(0, 3).map((person, index) => <span className="stack-avatar" key={person.id}>{person.avatar ? <img src={person.avatar} alt="" /> : <span className={avatarColors[index % avatarColors.length]}>{person.displayName?.trim() || person.name.slice(0, 1)}</span>}</span>)}{drawPool.length > 3 && <span className="stack-more">+{drawPool.length - 3}</span>}{drawPool.length > 0 ? <span className="stage-footnote">{drawPool.length} 位成员已准备就绪</span> : excludedCount > 0 ? <span className="stage-footnote">成员都被排除了，点名单上的眼睛图标恢复参与</span> : <span className="stage-footnote">名单还是空的，先导入成员吧</span>}</div><button className="draw-button" onClick={draw} disabled={!available.length || spinning}><Shuffle size={17} />{spinning ? '抽取中…' : available.length ? '开始抽奖' : '本组已抽完'}<span>↗</span></button></div>
              <div className="fairness-note"><span className="fairness-check">✓</span> 每位成员仅可中奖一次 <span>·</span> 抽取结果随机生成</div>
            </section>

            <aside className="right-rail">
              <section className="people-card" id="people"><div className="rail-heading"><div><h3>参与名单</h3><span>{eligible.length} 位成员</span></div><button className="more-button" aria-label="编辑人员说明" onClick={openPeopleSettings}><Settings2 size={17} /></button></div><div className="people-filter"><span><Filter size={14} /> {drawMode === 'group' ? activeGroup : '全部成员'}</span><button type="button" onClick={openGroupSettings}><Settings2 size={13} /> 管理分组</button></div><div className="people-list">{visiblePeople.slice(0, PEOPLE_PREVIEW).map(renderPersonRow)}{visiblePeople.length > PEOPLE_PREVIEW && <button type="button" className="people-show-all" onClick={() => setPeopleListOpen(true)}>查看全部 {visiblePeople.length} 位成员 · 排除/恢复 <ChevronRight size={13} /></button>}</div><button type="button" className="add-people" disabled={importing} onClick={() => fileInput.current?.click()}><Plus size={16} /> {importing ? '正在导入…' : '导入更多成员'}</button></section>

              <section className="recent-card" id="history"><div className="rail-heading"><div><h3>最近的幸运儿</h3><span>每一份好运都值得记录</span></div><button className="history-link" onClick={() => setWinners([])}>全部 <ArrowDownToLine size={14} /></button></div>{recent.length ? <div className="recent-list">{recent.slice(0, 3).map((person, index) => <div className="recent-row" key={`${person.id}-${index}`}><span className="recent-rank">{String(index + 1).padStart(2, '0')}</span><div className="person-avatar recent-avatar">{person.avatar ? <img src={person.avatar} alt="" /> : <span className={avatarColors[people.indexOf(person) % avatarColors.length]}>{person.name.slice(0, 1)}</span>}</div><div className="person-info"><strong>{person.name}</strong><span>{person.group}</span></div><span className="recent-star">✦</span></div>)}</div> : <div className="history-empty"><span className="empty-trophy"><Trophy size={17} /></span><span>第一位幸运儿即将诞生</span></div>}</section>
              <div className="tip-card"><span className="tip-spark"><Sparkles size={15} /></span><div><strong>让现场更有仪式感</strong><p>导入照片名单，抽中的那一刻更令人期待。</p><button onClick={() => fileInput.current?.click()}>立即导入照片 <span>→</span></button></div><button className="tip-close" aria-label="关闭提示"><X size={14} /></button></div>
            </aside>
          </div>
          </>
          )}
          <footer className="page-footer"><span>好运签 · 让每一次相聚都有惊喜</span><span>公平 · 随机 · 值得期待</span></footer>
          {peopleListOpen && <div className="people-settings-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setPeopleListOpen(false) }}>
            <section className="people-settings people-list-modal" role="dialog" aria-modal="true" aria-labelledby="people-list-title" onKeyDown={(event) => { if (event.key === 'Escape') setPeopleListOpen(false) }}>
              <header className="people-settings-header"><div><h2 id="people-list-title">全部参与成员</h2><p>{drawMode === 'group' ? `当前分组：${activeGroup}` : '全部成员'} · 共 {visiblePeople.length} 人，已排除 {visiblePeople.filter((person) => person.excluded).length} 人。点右侧眼睛图标即可排除或恢复。</p></div><button type="button" className="people-settings-close" aria-label="关闭全部名单" onClick={() => setPeopleListOpen(false)}><X size={17} /></button></header>
              <div className="people-list people-list-full">{visiblePeople.map(renderPersonRow)}</div>
            </section>
          </div>}
          {settingsOpen && <div className="people-settings-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setSettingsOpen(false) }}>
            <section className="people-settings" role="dialog" aria-modal="true" aria-labelledby="people-settings-title" onKeyDown={(event) => { if (event.key === 'Escape') setSettingsOpen(false) }}>
              <header className="people-settings-header"><div><h2 id="people-settings-title">人员名单设置</h2><p>上传成员照片并补充说明；照片上传后会立即保存。</p></div><button type="button" className="people-settings-close" aria-label="关闭设置" onClick={() => setSettingsOpen(false)}><X size={17} /></button></header>
              <div className="people-settings-list">{people.map((person) => <div className="people-settings-person" key={person.id}><div className="people-settings-person-heading"><label htmlFor={`person-description-${person.id}`}>{person.name}<span>{person.group}</span></label><button type="button" className="people-settings-delete" aria-label={`删除成员 ${person.name}`} title="删除成员" onClick={() => void deletePerson(person)} disabled={deletingPersonId !== null || savingDescriptions || uploadingPersonId !== null}><Trash2 size={15} />{deletingPersonId === person.id ? '删除中…' : '删除成员'}</button></div><div className="person-photo-control"><div className="person-photo-preview">{person.avatar ? <img src={person.avatar} alt={`${person.name} 的照片`} /> : <span>{person.name.slice(0, 1)}</span>}</div><label className="person-photo-upload" htmlFor={`person-photo-${person.id}`}><ImagePlus size={14} />{uploadingPersonId === person.id ? '上传中…' : person.avatar ? '更换照片' : '上传照片'}</label><input className="sr-only" id={`person-photo-${person.id}`} type="file" accept="image/jpeg,image/png,image/webp" disabled={uploadingPersonId !== null || deletingPersonId !== null} onChange={(event) => { void uploadPersonPhoto(person.id, event.target.files?.[0]); event.currentTarget.value = '' }} /></div><input className="people-settings-display-name" id={`person-display-name-${person.id}`} type="text" maxLength={40} value={displayNameDrafts[person.id] ?? ''} onChange={(event) => setDisplayNameDrafts((drafts) => ({ ...drafts, [person.id]: event.target.value }))} placeholder={`显示名字（默认：${person.name}）`} aria-label={`${person.name} 的显示名字，用于卡片展示`} disabled={deletingPersonId !== null} /><textarea id={`person-description-${person.id}`} maxLength={240} value={descriptionDrafts[person.id] ?? ''} onChange={(event) => setDescriptionDrafts((drafts) => ({ ...drafts, [person.id]: event.target.value }))} placeholder="添加人员说明（选填）" disabled={deletingPersonId !== null} /></div>)}</div>
              {descriptionError && <p className="people-settings-error" role="alert">{descriptionError}</p>}
              <footer className="people-settings-footer"><span>{people.length} 位成员 · 显示名字最多 40 字，说明最多 240 字</span><button type="button" disabled={savingDescriptions || uploadingPersonId !== null || deletingPersonId !== null} onClick={savePeopleDescriptions}>{savingDescriptions ? '保存中…' : '保存说明'}</button></footer>
            </section>
          </div>}
          {groupSettingsOpen && <div className="people-settings-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setGroupSettingsOpen(false) }}>
            <section className="people-settings group-settings" role="dialog" aria-modal="true" aria-labelledby="group-settings-title" aria-busy={savingGroups} onKeyDown={(event) => { if (event.key === 'Escape') setGroupSettingsOpen(false) }}>
              <header className="people-settings-header"><div><h2 id="group-settings-title">管理抽奖分组</h2><p>创建、重命名或删除分组，也可以调整成员归属。</p></div><button type="button" className="people-settings-close" aria-label="关闭分组管理" onClick={() => setGroupSettingsOpen(false)}><X size={17} /></button></header>
              <div className="group-management-content">
                <section className="group-management-section" aria-labelledby="group-list-title">
                  <div className="group-section-heading"><h3 id="group-list-title">分组列表</h3><span>{groupRecords.length} 个分组</span></div>
                  <div className="group-create-row"><label className="sr-only" htmlFor="new-lottery-group">新分组名称</label><input id="new-lottery-group" maxLength={80} value={newGroupName} onChange={(event) => setNewGroupName(event.target.value)} placeholder="输入新分组名称" disabled={savingGroups} /><button type="button" onClick={createGroup} disabled={savingGroups || !newGroupName.trim()}><Plus size={14} /> 新增</button></div>
                  <div className="group-manager-list">{groupRecords.map((groupItem) => {
                    const protectedGroup = groupItem.name === '未分组'
                    const memberCount = people.filter((person) => person.group === groupItem.name).length
                    return <div className="group-manager-row" key={groupItem.id}>
                      <div className="group-manager-summary"><strong>{groupItem.name}</strong><span>{memberCount} 位成员{protectedGroup ? ' · 默认分组' : ''}</span></div>
                      <div className="group-manager-controls"><label className="sr-only" htmlFor={`group-name-${groupItem.id}`}>分组名称</label><input id={`group-name-${groupItem.id}`} maxLength={80} value={groupNameDrafts[groupItem.id] ?? groupItem.name} disabled={savingGroups || protectedGroup} onChange={(event) => setGroupNameDrafts((drafts) => ({ ...drafts, [groupItem.id]: event.target.value }))} /><button type="button" className="group-icon-button" aria-label={`保存分组 ${groupItem.name}`} title="保存名称" onClick={() => renameGroup(groupItem)} disabled={savingGroups || protectedGroup || !(groupNameDrafts[groupItem.id] ?? groupItem.name).trim() || (groupNameDrafts[groupItem.id] ?? groupItem.name) === groupItem.name}><Pencil size={14} /></button><button type="button" className="group-icon-button danger" aria-label={`删除分组 ${groupItem.name}`} title={protectedGroup ? '默认分组不能删除' : '删除分组'} onClick={() => deleteGroup(groupItem)} disabled={savingGroups || protectedGroup}><Trash2 size={14} /></button>
                      </div>
                    </div>
                  })}</div>
                </section>
                <section className="group-management-section" aria-labelledby="group-members-title">
                  <div className="group-section-heading"><h3 id="group-members-title">成员归属</h3><span>调整后统一保存</span></div>
                  {people.length ? <div className="group-assignment-list">{people.map((person) => <div className="group-assignment-row" key={person.id}><span>{person.name}</span><label className="sr-only" htmlFor={`person-group-${person.id}`}>为 {person.name} 选择分组</label><select id={`person-group-${person.id}`} value={groupAssignmentDrafts[person.id] ?? groupRecords.find((item) => item.name === person.group)?.id ?? ''} disabled={savingGroups || groupRecords.length === 0} onChange={(event) => setGroupAssignmentDrafts((drafts) => ({ ...drafts, [person.id]: event.target.value }))}>{groupRecords.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></div>)}</div> : <p className="group-assignment-empty">导入成员后，可在这里分配分组。</p>}
                </section>
              </div>
              {groupError && <p className="people-settings-error" role="alert">{groupError}</p>}
              <footer className="people-settings-footer group-settings-footer"><span>删除分组不会删除成员，成员会转入“未分组”。</span><div><button type="button" className="group-done-button" onClick={() => setGroupSettingsOpen(false)}>完成</button><button type="button" onClick={saveGroupAssignments} disabled={savingGroups || people.length === 0}>{savingGroups ? '保存中…' : '保存成员归属'}</button></div></footer>
            </section>
          </div>}
          {taskDialogOpen && <div className="people-settings-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setTaskDialogOpen(false) }}>
            <section className="people-settings task-dialog" role="dialog" aria-modal="true" aria-labelledby="task-dialog-title" aria-busy={creatingTask} onKeyDown={(event) => { if (event.key === 'Escape') setTaskDialogOpen(false) }}>
              <header className="people-settings-header"><div><h2 id="task-dialog-title">新建抽奖任务</h2><p>为另一场抽奖建立独立名单、分组和中奖记录。</p></div><button type="button" className="people-settings-close" aria-label="关闭新建任务" onClick={() => setTaskDialogOpen(false)}><X size={17} /></button></header>
              <form className="task-create-form" onSubmit={(event) => { event.preventDefault(); void createTask() }}>
                <label htmlFor="new-lottery-task">任务名称</label>
                <input id="new-lottery-task" className="task-name-input" maxLength={80} autoFocus value={taskNameDraft} onChange={(event) => setTaskNameDraft(event.target.value)} placeholder="例如：春季团建抽奖" disabled={creatingTask} />
                {taskError && <p className="people-settings-error" role="alert">{taskError}</p>}
                <footer className="people-settings-footer"><span>最多 80 个字符</span><button type="submit" disabled={creatingTask || !taskNameDraft.trim()}>{creatingTask ? '创建中…' : '创建任务'}</button></footer>
              </form>
            </section>
          </div>}
        </div>
      </section>
    </main>
  )
}
