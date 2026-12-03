// 头脑风暴模板库：模板只决定“用什么思路去想、往哪贴”，投票、计时、身份等阶段逻辑与模板无关。
// sections 为内置默认问句，主持人可在开局时改写；实际使用的问句存进 session.sections。

export type FrameworkKey = 'action' | 'scamper' | '4ls' | 'kj' | 'free'

export type SectionDef = {
  key: string
  label: string
  prompt: string
}

export type FrameworkDef = {
  key: FrameworkKey
  name: string
  tagline: string
  defaultDurationSeconds: number
  // 栏目：队员在各自队墙里按这些分区贴想法。空数组表示不分区（单栏）
  sections: SectionDef[]
  // KJ 亲和图：不预设分组，想法可带可编辑的分组标签
  allowsGrouping: boolean
}

export const FRAMEWORKS: Record<FrameworkKey, FrameworkDef> = {
  action: {
    key: 'action',
    name: '行动计划 What/How/Who',
    tagline: '定下一步：做什么、怎么做、谁来做',
    defaultDurationSeconds: 480,
    sections: [
      { key: 'what', label: 'What', prompt: '下一步我们要达成什么？' },
      { key: 'how', label: 'How', prompt: '我们打算怎么做？' },
      { key: 'who', label: 'Who', prompt: '由谁来负责 / 参与？' },
    ],
    allowsGrouping: false,
  },
  scamper: {
    key: 'scamper',
    name: 'SCAMPER',
    tagline: '从七个角度改造现有方案',
    defaultDurationSeconds: 600,
    sections: [
      { key: 'substitute', label: '替代', prompt: '可以替换掉哪个部分？' },
      { key: 'combine', label: '合并', prompt: '哪些东西可以结合起来？' },
      { key: 'adapt', label: '调整', prompt: '可以借鉴 / 改编什么？' },
      { key: 'modify', label: '放大', prompt: '放大或夸张哪一点会更好？' },
      { key: 'minify', label: '缩小', prompt: '删减或简化什么？' },
      { key: 'other-use', label: '他用', prompt: '还能用在别的什么场景？' },
      { key: 'eliminate', label: '消除', prompt: '去掉什么就更好？' },
    ],
    allowsGrouping: false,
  },
  '4ls': {
    key: '4ls',
    name: '回顾复盘 4Ls',
    tagline: '喜欢 / 学到 / 缺少 / 期待',
    defaultDurationSeconds: 480,
    sections: [
      { key: 'liked', label: 'Liked 喜欢', prompt: '这次有哪些做得好的？' },
      { key: 'learned', label: 'Learned 学到', prompt: '我们学到了什么？' },
      { key: 'lacked', label: 'Lacked 缺少', prompt: '这次缺了什么？' },
      { key: 'longed', label: 'Longed for 期待', prompt: '下次你期待什么？' },
    ],
    allowsGrouping: false,
  },
  kj: {
    key: 'kj',
    name: '亲和图 KJ',
    tagline: '先自由发散，再自行归组',
    defaultDurationSeconds: 600,
    // 不预设栏目；想法自带分组标签
    sections: [],
    allowsGrouping: true,
  },
  free: {
    key: 'free',
    name: '自由墙',
    tagline: '单栏随便贴',
    defaultDurationSeconds: 480,
    sections: [],
    allowsGrouping: false,
  },
}

export const FRAMEWORK_LIST: FrameworkDef[] = Object.values(FRAMEWORKS)

export function isFrameworkKey(value: unknown): value is FrameworkKey {
  return typeof value === 'string' && value in FRAMEWORKS
}

export type Visibility = 'team_only' | 'presenter_all' | 'all'
export const VISIBILITIES: Visibility[] = ['team_only', 'presenter_all', 'all']
export function isVisibility(value: unknown): value is Visibility {
  return typeof value === 'string' && (VISIBILITIES as string[]).includes(value)
}

export type Stage = 'collecting' | 'team_vote' | 'final_vote' | 'ended'
export const STAGES: Stage[] = ['collecting', 'team_vote', 'final_vote', 'ended']
export function isStage(value: unknown): value is Stage {
  return typeof value === 'string' && (STAGES as string[]).includes(value)
}

export function normalizeSections(raw: unknown, framework: FrameworkKey, allowEmpty = false): SectionDef[] {
  // allowEmpty：主持人明确清空了栏目（传了空数组），按“单栏”处理，不退回默认问句
  if (allowEmpty && Array.isArray(raw) && raw.length === 0) return []
  const base = FRAMEWORKS[framework]
  if (!base.allowsGrouping && base.sections.length === 0) return []
  const fallback = base.sections
  if (!Array.isArray(raw)) return fallback
  const cleaned: SectionDef[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const obj = item as Record<string, unknown>
    const key = typeof obj.key === 'string' ? obj.key.slice(0, 40) : ''
    const label = typeof obj.label === 'string' ? obj.label.trim().slice(0, 60) : ''
    const prompt = typeof obj.prompt === 'string' ? obj.prompt.trim().slice(0, 200) : ''
    if (!key || !label) continue
    if (cleaned.some((s) => s.key === key)) continue
    cleaned.push({ key, label, prompt })
  }
  return cleaned.length ? cleaned : fallback
}
