'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Share2, Globe, Lock, Copy, Check, X, ExternalLink, Loader2 } from 'lucide-react'
import { toggleStoryPublic } from '@/app/[locale]/stories/[id]/actions'

export default function StoryShareModal({
  isOpen,
  onClose,
  storyId,
  initialIsPublic,
  onStatusChange,
}: {
  isOpen: boolean
  onClose: () => void
  storyId: string
  initialIsPublic: boolean
  onStatusChange?: (isPublic: boolean) => void
}) {
  const [isPublic, setIsPublic] = useState(initialIsPublic)
  const [isUpdating, setIsUpdating] = useState(false)
  const [copied, setCopied] = useState(false)
  const [summary, setSummary] = useState('')
  const [adultsConfirmed, setAdultsConfirmed] = useState(false)
  const [consentConfirmed, setConsentConfirmed] = useState(false)

  if (!isOpen) return null

  const origin = typeof window !== 'undefined' ? window.location.origin : ''
  const shareUrl = `${origin}/share/${storyId}`

  const handleToggle = async () => {
    setIsUpdating(true)
    const targetState = !isPublic
    try {
      await toggleStoryPublic(storyId, targetState ? { isPublic: true, publicSummary: summary, adultsConfirmed, consentConfirmed } : { isPublic: false })
      setIsPublic(targetState)
      onStatusChange?.(targetState)
    } catch {
      alert('更新分享状态失败，请重试')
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
      alert('复制失败，请手动复制链接')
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
            className="rounded-lg p-1 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* 公开状态切换卡片 */}
        {!isPublic && <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-4"><label className="block text-xs font-semibold">公开简介（不会公开原始设定或提示词）</label><textarea value={summary} maxLength={1000} onChange={event => setSummary(event.target.value)} className="h-24 w-full rounded-lg border bg-white p-2 text-sm"/><label className="flex gap-2 text-xs"><input type="checkbox" checked={adultsConfirmed} onChange={event => setAdultsConfirmed(event.target.checked)}/>我确认作品中的所有人物均明确年满 18 周岁。</label><label className="flex gap-2 text-xs"><input type="checkbox" checked={consentConfirmed} onChange={event => setConsentConfirmed(event.target.checked)}/>我确认作品为虚构并遵守明确同意边界。</label></div>}
        <div className="flex items-center justify-between rounded-xl border border-stone-200 bg-stone-50/70 p-4">
          <div className="flex items-center gap-3">
            <div className={`flex h-10 w-10 items-center justify-center rounded-lg ${isPublic ? 'bg-emerald-100 text-emerald-700' : 'bg-stone-200 text-stone-600'}`}>
              {isPublic ? <Globe className="h-5 w-5" /> : <Lock className="h-5 w-5" />}
            </div>
            <div>
              <p className="text-sm font-semibold text-stone-900">
                {isPublic ? '已开启公开访问' : '当前处于私密状态'}
              </p>
              <p className="text-xs text-stone-500">
                {isPublic ? '持有链接的任何人均可沉浸阅读' : '仅你本人登录后可查看'}
              </p>
            </div>
          </div>

          <Button
            variant={isPublic ? 'outline' : 'default'}
            size="sm"
            onClick={handleToggle}
            disabled={isUpdating || (!isPublic && (!summary.trim() || !adultsConfirmed || !consentConfirmed))}
            aria-disabled={!isPublic && (!summary.trim() || !adultsConfirmed || !consentConfirmed)}
            className="shrink-0"
          >
            {isUpdating && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
            {isPublic ? '转为私密' : '开启分享'}
          </Button>
        </div>

        {isPublic ? (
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
