'use client'

import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Share2, Globe, Lock, Copy, Check, X, ExternalLink, Loader2 } from 'lucide-react'
import { getStoryShareStatus, toggleStoryPublic } from '@/app/[locale]/stories/[id]/actions'

export default function StoryShareModal({
  isOpen,
  onClose,
  storyId,
  isPublic,
  onStatusChange,
}: {
  isOpen: boolean
  onClose: () => void
  storyId: string
  isPublic: boolean
  onStatusChange?: (isPublic: boolean) => void
}) {
  const [isUpdating, setIsUpdating] = useState(false)
  const [checking, setChecking] = useState(false)
  const [verified, setVerified] = useState(false)
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const [summary, setSummary] = useState('')
  const [adultsConfirmed, setAdultsConfirmed] = useState(false)
  const [consentConfirmed, setConsentConfirmed] = useState(false)

  useEffect(() => {
    if (!isOpen || isUpdating) return
    let active = true
    setChecking(true)
    setVerified(false)
    setError('')
    const refresh = () => getStoryShareStatus(storyId).then(status => {
      if (!active) return
      setReason(status.reason)
      onStatusChange?.(status.isPublic)
      setVerified(true)
      setError('')
    }).catch(cause => {
      if (!active) return
      setVerified(false)
      setError(cause instanceof Error ? cause.message : '无法读取当前分享状态。')
    }).finally(() => { if (active) setChecking(false) })
    void refresh()
    const timer = window.setInterval(() => { void refresh() }, 5000)
    return () => { active = false; window.clearInterval(timer) }
  }, [isOpen, isUpdating, storyId, onStatusChange])

  if (!isOpen) return null
  const publicNow = verified && isPublic

  const origin = typeof window !== 'undefined' ? window.location.origin : ''
  const shareUrl = `${origin}/share/${storyId}`

  const handleToggle = async () => {
    setIsUpdating(true)
    setError('')
    const targetState = !publicNow
    try {
      await toggleStoryPublic(storyId, targetState ? { isPublic: true, publicSummary: summary, adultsConfirmed, consentConfirmed } : { isPublic: false })
      onStatusChange?.(targetState)
      setReason('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '更新分享状态失败，请重试。')
    } finally {
      setIsUpdating(false)
    }
  }

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setError('复制失败，请选中链接手动复制。')
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs">
      <div className="w-full max-w-md rounded-2xl border border-stone-200 bg-white p-6 shadow-2xl space-y-5 animate-in fade-in zoom-in-95">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Share2 className="h-5 w-5 text-stone-700" />
            <h3 className="text-lg font-semibold text-stone-900">分享故事</h3>
          </div>
          <button
            onClick={onClose}
            aria-label="关闭分享"
            className="rounded-lg p-1 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {!verified && <p role="status" className="text-sm text-stone-600">正在核对当前分享状态…</p>}
        {verified && !publicNow && reason && <p role="status" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{reason}</p>}
        {/* 公开状态切换卡片 */}
        {verified && !publicNow && <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-4"><label className="block text-xs font-semibold">公开简介（不会公开原始设定或提示词）</label><textarea value={summary} maxLength={1000} onChange={event => setSummary(event.target.value)} className="h-24 w-full rounded-lg border bg-white p-2 text-sm"/><label className="flex gap-2 text-xs"><input type="checkbox" checked={adultsConfirmed} onChange={event => setAdultsConfirmed(event.target.checked)}/>我确认作品中的所有人物均明确年满 18 周岁。</label><label className="flex gap-2 text-xs"><input type="checkbox" checked={consentConfirmed} onChange={event => setConsentConfirmed(event.target.checked)}/>我确认作品为虚构并遵守明确同意边界。</label></div>}
        <div className="flex items-center justify-between rounded-xl border border-stone-200 bg-stone-50/70 p-4">
          <div className="flex items-center gap-3">
            <div className={`flex h-10 w-10 items-center justify-center rounded-lg ${publicNow ? 'bg-emerald-100 text-emerald-700' : 'bg-stone-200 text-stone-600'}`}>
              {publicNow ? <Globe className="h-5 w-5" /> : <Lock className="h-5 w-5" />}
            </div>
            <div>
              <p className="text-sm font-semibold text-stone-900">
                {verified ? publicNow ? '已开启公开访问' : '当前处于私密状态' : '正在核对状态'}
              </p>
              <p className="text-xs text-stone-500">
                {verified ? publicNow ? '持有链接的任何人均可沉浸阅读' : '仅你本人登录后可查看' : '请稍候'}
              </p>
            </div>
          </div>

          <Button
            variant={publicNow ? 'outline' : 'default'}
            size="sm"
            onClick={handleToggle}
            disabled={isUpdating || checking || !verified || (!publicNow && (!!reason || !summary.trim() || !adultsConfirmed || !consentConfirmed))}
            aria-disabled={!publicNow && (!!reason || !summary.trim() || !adultsConfirmed || !consentConfirmed)}
            className="shrink-0"
          >
            {isUpdating && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
            {publicNow ? '转为私密' : '开启分享'}
          </Button>
        </div>

        {publicNow ? (
          <div className="space-y-3 pt-1">
            <label className="block text-xs font-medium text-stone-600">专属分享链接</label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={shareUrl}
                className="w-full rounded-lg border border-stone-200 bg-stone-50 px-3 py-2 text-xs text-stone-700 select-all outline-none"
              />
              <Button size="sm" onClick={handleCopy} className="shrink-0 gap-1.5">
                {copied ? <Check className="h-4 w-4 text-emerald-300" /> : <Copy className="h-4 w-4" />}
                {copied ? '已复制' : '复制'}
              </Button>
            </div>

            <div className="flex items-center justify-between pt-2 text-xs text-stone-500">
              <span>读者无需登录账号即可阅读全书</span>
              <a
                href={`/share/${storyId}`}
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-1 text-amber-700 hover:underline"
              >
                预览读者页面 <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </div>
        ) : (
          <p className="text-xs leading-relaxed text-stone-500">
            💡 提示：开启公开访问后，系统将为你生成专属读者链接。读者只能阅读，无法修改或追加你的小说内容。
          </p>
        )}
      </div>
    </div>
  )
}
