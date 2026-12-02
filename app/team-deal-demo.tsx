'use client'

import { useEffect, useRef } from 'react'
import gsap from 'gsap'
import { Crown } from 'lucide-react'

// 空状态演示：轮发式发牌动画（成员卡从卡堆轮流飞进各队，最后队长戴冠），无限循环
const DEMO_TEAMS = [
  { name: '红队', color: '#ff6b6b' },
  { name: '橙队', color: '#ffa94d' },
  { name: '黄队', color: '#ffd43b' },
]
const DEMO_PEOPLE = ['阿柚', '小满', '七喜', 'CC', '大鹏', '木木', '布丁', '老K', '圆圆', 'Nine']
const CHIP_W = 116
const CHIP_H = 30
const SLOTS_PER_TEAM = 4

export default function TeamDealDemo() {
  const containerRef = useRef<HTMLDivElement>(null)
  const teamRefs = useRef<(HTMLDivElement | null)[]>([])
  const slotRefs = useRef<(HTMLDivElement | null)[]>([])
  const chipRefs = useRef<(HTMLDivElement | null)[]>([])
  const crownRefs = useRef<(HTMLElement | null)[]>([])
  const captionRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    const chipEls = chipRefs.current.filter((el): el is HTMLDivElement => Boolean(el))
    const slotEls = slotRefs.current.filter((el): el is HTMLDivElement => Boolean(el))
    const teamEls = teamRefs.current.filter((el): el is HTMLDivElement => Boolean(el))
    const crownEls = crownRefs.current.filter((el): el is HTMLElement => Boolean(el))
    if (!chipEls.length || !slotEls.length || !teamEls.length) return

    const chipCount = chipEls.length
    // 槽位 DOM 按队伍分列连续排列（红队 4 个 → 橙队 4 个 → 黄队 4 个）：
    // 队列 = chip 序号 % 队数，行号 = floor(序号 / 队数)
    const slotFor = (chipIndex: number) => {
      const teamIndex = chipIndex % DEMO_TEAMS.length
      const rowIndex = Math.floor(chipIndex / DEMO_TEAMS.length)
      return slotEls[teamIndex * SLOTS_PER_TEAM + rowIndex] ?? slotEls[chipIndex]
    }
    const leaderChipIndexes = DEMO_TEAMS.map((_, teamIndex) => teamIndex)

    function measureSlots() {
      const cRect = container!.getBoundingClientRect()
      return slotEls.map((el) => {
        const rect = el.getBoundingClientRect()
        return { x: rect.left - cRect.left + rect.width / 2 - CHIP_W / 2, y: rect.top - cRect.top + rect.height / 2 - CHIP_H / 2 }
      })
    }

    function setReceiving(teamIndex: number) {
      teamEls.forEach((el, index) => el.classList.toggle('is-receiving', index === teamIndex))
      slotEls.forEach((el) => el.classList.remove('is-filled'))
      if (teamIndex >= 0) {
        for (let chipIndex = teamIndex; chipIndex < chipCount; chipIndex += DEMO_TEAMS.length) {
          slotFor(chipIndex)?.classList.add('is-filled')
        }
      }
    }

    function setCaption(text: string) {
      if (captionRef.current) captionRef.current.textContent = text
    }

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches

    function buildStatic() {
      const positions = measureSlots()
      chipEls.forEach((chip, index) => {
        const target = positions[slotEls.indexOf(slotFor(index))]
        gsap.set(chip, { x: target.x, y: target.y, opacity: 1, scale: 1 })
      })
      crownEls.forEach((crown) => gsap.set(crown, { scale: 1 }))
      setCaption('轮发均分 · 自动选队长 · 一键重洗')
    }

    function buildTimeline() {
      const cRect = container!.getBoundingClientRect()
      const positions = measureSlots()
      const deckX = cRect.width / 2 - CHIP_W / 2
      const deckY = 6

      const timeline = gsap.timeline({ repeat: -1, repeatDelay: 0.6 })
      // 起手：全员回到卡堆
      timeline.set(chipEls, { x: deckX, y: deckY, opacity: 0, scale: 0.9, rotation: 0 })
      timeline.set(crownEls, { scale: 0 })
      timeline.call(() => { setReceiving(-1); setCaption('洗牌中…') })
      timeline.to(chipEls, {
        opacity: 1,
        y: (index) => deckY + index * 2.5,
        x: (index) => deckX + (index % 2 ? 2 : -2),
        rotation: (index) => (index % 2 ? 2.5 : -2.5),
        stagger: 0.05,
        duration: 0.35,
        ease: 'power2.out',
      })
      timeline.to({}, { duration: 0.5 })

      // 轮发：红→橙→黄轮流接牌
      let cursor = 1.4
      chipEls.forEach((chip, index) => {
        const teamIndex = index % DEMO_TEAMS.length
        const target = positions[slotEls.indexOf(slotFor(index))]
        timeline.call(() => { setReceiving(teamIndex); setCaption(`正在给「${DEMO_TEAMS[teamIndex].name}」发牌…`) }, undefined, cursor)
        timeline.to(chip, {
          x: target.x,
          y: target.y,
          rotation: 0,
          scale: 1,
          duration: 0.55,
          ease: 'power2.inOut',
        }, cursor + 0.06)
        cursor += 0.26
      })

      // 队长戴冠
      timeline.call(() => { setReceiving(-1); setCaption('洗牌完成，队长就位！') }, undefined, cursor + 0.35)
      leaderChipIndexes.forEach((chipIndex, order) => {
        timeline.to(crownEls[chipIndex], { scale: 1, duration: 0.35, ease: 'back.out(2.2)' }, cursor + 0.5 + order * 0.14)
      })
      timeline.to({}, { duration: 1.5 })

      // 收尾：卡片飞回卡堆
      timeline.to(crownEls, { scale: 0, duration: 0.25 }, '+=0.1')
      timeline.to(chipEls, {
        opacity: 0,
        x: deckX,
        y: deckY,
        scale: 0.9,
        rotation: 0,
        duration: 0.4,
        stagger: 0.025,
        ease: 'power2.in',
      }, '<0.05')
      return timeline
    }

    if (reducedMotion) {
      buildStatic()
      return
    }

    let timeline = buildTimeline()
    // 容器尺寸变化时重建时间线（字体加载 / 窗口拖动等）
    const observer = new ResizeObserver(() => {
      timeline.kill()
      timeline = buildTimeline()
    })
    observer.observe(container)

    return () => {
      observer.disconnect()
      timeline.kill()
      gsap.set(chipEls, { clearProps: 'all' })
      gsap.set(crownEls, { clearProps: 'all' })
      setReceiving(-1)
    }
  }, [])

  const slotCursor = { index: 0 }

  return (
    <div className="deal-demo" ref={containerRef} aria-hidden="true">
      <div className="deal-teams">
        {DEMO_TEAMS.map((team, teamIndex) => (
          <div className="deal-team" key={team.name} ref={(el) => { teamRefs.current[teamIndex] = el }}>
            <header>
              <span className="deal-dot" style={{ background: team.color }} />
              {team.name}
              <Crown size={11} />
            </header>
            <div className="deal-slots">
              {Array.from({ length: SLOTS_PER_TEAM }).map((_, slotIndex) => {
                const refIndex = slotCursor.index++
                return <div className="deal-slot" key={slotIndex} ref={(el) => { slotRefs.current[refIndex] = el }} />
              })}
            </div>
          </div>
        ))}
      </div>
      {DEMO_PEOPLE.map((name, index) => (
        <div className="deal-chip" key={name} ref={(el) => { chipRefs.current[index] = el }}>
          <i>{name.slice(0, 1)}</i>
          <b>{name}</b>
          <em className="deal-crown" ref={(el) => { crownRefs.current[index] = el }}>
            <Crown size={9} />
          </em>
        </div>
      ))}
      <div className="deal-caption" ref={captionRef}>洗牌中…</div>
    </div>
  )
}
