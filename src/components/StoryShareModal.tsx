'use client'

import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Share2, Globe, Lock, Copy, Check, X, ExternalLink, Loader2, MessageCircle } from 'lucide-react'
import { getStoryShareStatus, toggleStoryPublic } from '@/app/[locale]/stories/[id]/actions'
import { useLocale, useTranslations } from 'next-intl'

const FORUM_URL = 'https://atang-sp.run.place'

export default function StoryShareModal({
  isOpen,
  onClose,
  storyId,
  isPublic,
  onStatusChange,
  storyTitle,
}: {
  isOpen: boolean
  onClose: () => void
  storyId: string
  isPublic: boolean
  onStatusChange?: (isPublic: boolean) => void
  storyTitle?: string
}) {
  const locale = useLocale()
  const t = useTranslations('StoryShareModal')
  const [isUpdating, setIsUpdating] = useState(false)
  const [checking, setChecking] = useState(false)
  const [verified, setVerified] = useState(false)
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [trialCopied, setTrialCopied] = useState(false)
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
    const refresh = () => getStoryShareStatus(storyId, locale).then(status => {
      if (!active) return
      setReason(status.reason)
      onStatusChange?.(status.isPublic)
      setVerified(true)
      setError('')
    }).catch(cause => {
      if (!active) return
      setVerified(false)
      setError(cause instanceof Error ? cause.message : t('readError'))
    }).finally(() => { if (active) setChecking(false) })
    void refresh()
    const timer = window.setInterval(() => { void refresh() }, 5000)
    return () => { active = false; window.clearInterval(timer) }
  }, [isOpen, isUpdating, storyId, onStatusChange, t, locale])

  if (!isOpen) return null
  const publicNow = verified && isPublic

  const origin = typeof window !== 'undefined' ? window.location.origin : ''
  const shareUrl = `${origin}/share/${storyId}`

  const handleToggle = async () => {
    setIsUpdating(true)
    setError('')
    const targetState = !publicNow
    try {
      await toggleStoryPublic(storyId, targetState ? { isPublic: true, publicSummary: summary, adultsConfirmed, consentConfirmed } : { isPublic: false }, locale)
      onStatusChange?.(targetState)
      setReason('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('updateError'))
    } finally {
      setIsUpdating(false)
    }
  }

  const copyTrial = async () => {
    try {
      const status = await getStoryShareStatus(storyId, locale)
      if (!status.isPublic || status.reason) {
        setError(status.reason || t('privateHelp'))
        onStatusChange?.(status.isPublic)
        return
      }
      await navigator.clipboard.writeText(`${origin}/${locale}/read/${storyId}`)
      setTrialCopied(true)
      setTimeout(() => setTrialCopied(false), 2000)
    } catch {
      setError(t('copyError'))
    }
  }

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setError(t('copyError'))
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs">
      <div className="max-h-[90dvh] overflow-y-auto w-full max-w-md rounded-2xl border border-stone-200 bg-white p-6 shadow-2xl space-y-5 animate-in fade-in zoom-in-95">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Share2 className="h-5 w-5 text-stone-700" />
            <h3 className="text-lg font-semibold text-stone-900">{t('title')}</h3>
          </div>
          <button
            onClick={onClose}
            aria-label={t('close')}
            className="rounded-lg p-1 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {!verified && <p role="status" className="text-sm text-stone-600">{t('checking')}</p>}
        {verified && !publicNow && reason && <p role="status" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{reason}</p>}
        {/* 公开状态切换卡片 */}
        {verified && !publicNow && <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-4"><label className="block text-xs font-semibold">{t('summaryLabel')}</label><textarea value={summary} maxLength={1000} onChange={event => setSummary(event.target.value)} className="h-24 w-full rounded-lg border bg-white p-2 text-sm"/><label className="flex gap-2 text-xs"><input type="checkbox" checked={adultsConfirmed} onChange={event => setAdultsConfirmed(event.target.checked)}/>{t('adultConfirm')}</label><label className="flex gap-2 text-xs"><input type="checkbox" checked={consentConfirmed} onChange={event => setConsentConfirmed(event.target.checked)}/>{t('consentConfirm')}</label></div>}
        <div className="flex items-center justify-between rounded-xl border border-stone-200 bg-stone-50/70 p-4">
          <div className="flex items-center gap-3">
            <div className={`flex h-10 w-10 items-center justify-center rounded-lg ${publicNow ? 'bg-emerald-100 text-emerald-700' : 'bg-stone-200 text-stone-600'}`}>
              {publicNow ? <Globe className="h-5 w-5" /> : <Lock className="h-5 w-5" />}
            </div>
            <div>
              <p className="text-sm font-semibold text-stone-900">
                {verified ? publicNow ? t('public') : t('private') : t('checkingShort')}
              </p>
              <p className="text-xs text-stone-500">
                {verified ? publicNow ? t('publicHelp') : t('privateHelp') : t('pleaseWait')}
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
            {publicNow ? t('makePrivate') : t('enableShare')}
          </Button>
        </div>

        {publicNow ? (
          <div className="space-y-3 pt-1">
            {!reason && <>
              <Button className="w-full" disabled={checking || isUpdating} onClick={copyTrial}>
                {trialCopied ? <Check /> : <Copy />} {trialCopied ? t('copied') : t('trial')}
              </Button>
              <p className="text-xs leading-relaxed text-stone-600">{t('trialHelp')}</p>
            </>}
            <label className="block text-xs font-medium text-stone-600">{t('shareLink')}</label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={shareUrl}
                className="w-full rounded-lg border border-stone-200 bg-stone-50 px-3 py-2 text-xs text-stone-700 select-all outline-none"
              />
              <Button size="sm" onClick={handleCopy} className="shrink-0 gap-1.5">
                {copied ? <Check className="h-4 w-4 text-emerald-300" /> : <Copy className="h-4 w-4" />}
                {copied ? t('copied') : t('copy')}
              </Button>
            </div>

            <div className="flex items-center justify-between pt-2 text-xs text-stone-500">
              <span>{t('readerAccess')}</span>
              <a
                href={`/share/${storyId}`}
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-1 text-amber-700 hover:underline"
              >
                {t('preview')} <ExternalLink className="h-3 w-3" />
              </a>
            </div>

            <div className="flex items-center gap-2 border-t border-stone-100 pt-3">
              <span className="text-xs text-stone-500">{t('shareTo')}</span>
              <button
                onClick={() => {
                  const text = storyTitle ? t('twitterText', { title: storyTitle }) : shareUrl
                  window.open(`https://twitter.com/intent/tweet?url=${encodeURIComponent(shareUrl)}&text=${encodeURIComponent(text)}`, '_blank', 'width=600,height=400')
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 px-3 py-1.5 text-xs text-stone-700 hover:bg-stone-50 transition-colors"
              >
                <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 fill-current"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></svg> {t('shareTwitter')}
              </button>
              <button
                onClick={() => {
                  const title = storyTitle ? t('shareTitlePrefix', { title: storyTitle }) : t('forumPostTitle')
                  const body = `${storyTitle ? `${storyTitle}\n\n` : ''}${shareUrl}`
                  window.open(`${FORUM_URL}/new-topic?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`, '_blank')
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 px-3 py-1.5 text-xs text-stone-700 hover:bg-stone-50 transition-colors"
              >
                <MessageCircle className="h-3.5 w-3.5" /> {t('shareForum')}
              </button>
            </div>
          </div>
        ) : (
          <p className="text-xs leading-relaxed text-stone-500">
            {t('tip')}
          </p>
        )}
      </div>
    </div>
  )
}
