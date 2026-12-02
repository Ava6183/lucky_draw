'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Check, ChevronDown } from 'lucide-react'

type Option = { value: string; label: string }

// 主题化自定义下拉：替代原生 select（系统下拉框样式无法定制）；可选支持底部自定义数字输入
export default function FancySelect({ value, options, onChange, ariaLabel, leading, menuAlign = 'right', allowCustom }: {
  value: string
  options: Option[]
  onChange: (value: string) => void
  ariaLabel: string
  leading?: ReactNode
  menuAlign?: 'left' | 'right'
  allowCustom?: { min: number; max: number; suffix?: string; placeholder?: string }
}) {
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(-1)
  const [customDraft, setCustomDraft] = useState('')
  const [customError, setCustomError] = useState('')
  const rootRef = useRef<HTMLDivElement>(null)

  const selected = options.find((option) => option.value === value)
  // 当前值不在预设选项里（比如自定义的数字）时，用后缀拼出显示文案
  const displayLabel = selected?.label ?? (allowCustom ? `${value}${allowCustom.suffix ?? ''}` : value)

  useEffect(() => {
    if (!open) return
    function onDocMouseDown(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDocMouseDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onDocMouseDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  useEffect(() => {
    if (open) setActiveIndex(Math.max(0, options.findIndex((option) => option.value === value)))
  }, [open, options, value])

  function commit(option: Option) {
    onChange(option.value)
    setOpen(false)
  }

  function commitCustom() {
    if (!allowCustom) return
    const parsed = Number(customDraft.trim())
    if (!Number.isInteger(parsed) || parsed < allowCustom.min || parsed > allowCustom.max) {
      setCustomError(`${allowCustom.min} 到 ${allowCustom.max} 之间的整数`)
      return
    }
    setCustomError('')
    setCustomDraft('')
    onChange(String(parsed))
    setOpen(false)
  }

  function onTriggerKeyDown(event: React.KeyboardEvent) {
    if (!open) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveIndex((index) => Math.min(options.length - 1, index + 1))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex((index) => Math.max(0, index - 1))
    } else if (event.key === 'Enter' && activeIndex >= 0 && activeIndex < options.length) {
      event.preventDefault()
      commit(options[activeIndex])
    }
  }

  return (
    <div className={`fancy-select ${open ? 'is-open' : ''}`} ref={rootRef}>
      <button
        type="button"
        className="fancy-select-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => setOpen((current) => !current)}
        onKeyDown={onTriggerKeyDown}
      >
        {leading}
        <span className="fancy-select-value">{displayLabel}</span>
        <ChevronDown size={14} className="fancy-select-caret" aria-hidden="true" />
      </button>
      {open && (
        <div className={`fancy-select-menu align-${menuAlign}`} role="listbox" aria-label={ariaLabel}>
          {options.map((option, index) => (
            <button
              key={option.value}
              type="button"
              role="option"
              aria-selected={option.value === value}
              className={`fancy-select-option ${option.value === value ? 'is-selected' : ''} ${index === activeIndex ? 'is-active' : ''}`}
              onMouseEnter={() => setActiveIndex(index)}
              onClick={() => commit(option)}
            >
              <span>{option.label}</span>
              {option.value === value && <Check size={13} aria-hidden="true" />}
            </button>
          ))}
          {allowCustom && (
            <div className="fancy-select-custom">
              <div className="fancy-select-custom-row">
                <input
                  type="number"
                  inputMode="numeric"
                  min={allowCustom.min}
                  max={allowCustom.max}
                  placeholder={allowCustom.placeholder ?? '自定义'}
                  value={customDraft}
                  onChange={(event) => { setCustomDraft(event.target.value); setCustomError('') }}
                  onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); commitCustom() } }}
                  aria-label={`${ariaLabel}自定义输入`}
                />
                {allowCustom.suffix && <span className="fancy-select-custom-suffix">{allowCustom.suffix}</span>}
                <button type="button" onClick={commitCustom} disabled={!customDraft.trim()}>确定</button>
              </div>
              {customError && <p className="fancy-select-custom-error" role="alert">{customError}</p>}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
