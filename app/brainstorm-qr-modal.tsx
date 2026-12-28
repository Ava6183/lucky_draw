'use client'

import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import { Check, Copy, QrCode, X } from 'lucide-react'

/**
 * 扫码加入弹窗：本地离线生成二维码，供主持人面板和投屏结果页复用。
 * 检测到 localhost/127.0.0.1 时提醒用户手机无法访问，并支持临时替换为局域网地址。
 */
export default function BrainstormQrModal({ open, onClose, path }: {
  open: boolean
  onClose: () => void
  path: string
}) {
  const [origin, setOrigin] = useState('')
  const [qrDataUrl, setQrDataUrl] = useState('')
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!open) return
    setOrigin(window.location.origin)
  }, [open])

  const joinUrl = origin ? `${origin.replace(/\/+$/, '')}${path}` : ''
  const isLocalhost = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin.trim())

  useEffect(() => {
    if (!open || !joinUrl) {
      setQrDataUrl('')
      return
    }
    let cancelled = false
    void QRCode.toDataURL(joinUrl, {
      width: 280,
      margin: 2,
      color: { dark: '#0a111a', light: '#ffffff' },
    }).then((url) => {
      if (!cancelled) setQrDataUrl(url)
    }).catch(() => {
      if (!cancelled) setQrDataUrl('')
    })
    return () => { cancelled = true }
  }, [open, joinUrl])

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  function copyJoinUrl() {
    if (!joinUrl) return
    void navigator.clipboard.writeText(joinUrl).then(() => {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    })
  }

  return (
    <div className="brainstorm-qr-backdrop" role="dialog" aria-modal="true" aria-label="扫码加入头脑风暴" onClick={onClose}>
      <div className="brainstorm-qr-modal" onClick={(event) => event.stopPropagation()}>
        <div className="brainstorm-qr-head">
          <span><QrCode size={16} /> 扫码加入头脑风暴</span>
          <button type="button" className="brainstorm-qr-close" aria-label="关闭二维码" onClick={onClose}><X size={16} /></button>
        </div>

        <div className="brainstorm-qr-box">
          {qrDataUrl ? <img src={qrDataUrl} alt="头脑风暴加入二维码" width={240} height={240} /> : <span className="brainstorm-empty">正在生成二维码…</span>}
        </div>

        <p className="brainstorm-qr-tip">手机微信或浏览器扫码后，从分组名单里点选自己的名字即可参与。</p>

        {isLocalhost && (
          <div className="brainstorm-qr-warn" role="status">
            <strong>当前为本机地址（{origin}）</strong>
            <span>手机扫码无法访问 localhost，请改用局域网 IP 打开本页，或在下方替换为局域网地址：</span>
          </div>
        )}

        <div className="brainstorm-qr-origin">
          <label htmlFor="qr-origin-input">访问地址</label>
          <input
            id="qr-origin-input"
            type="text"
            value={origin}
            onChange={(event) => setOrigin(event.target.value)}
            placeholder="例如 http://192.168.1.10:3100"
          />
        </div>

        <div className="brainstorm-qr-url">
          <code title={joinUrl}>{joinUrl}</code>
          <button type="button" className="outline-button" onClick={copyJoinUrl}>
            {copied ? <><Check size={14} /> 已复制</> : <><Copy size={14} /> 复制链接</>}
          </button>
        </div>
      </div>
    </div>
  )
}
