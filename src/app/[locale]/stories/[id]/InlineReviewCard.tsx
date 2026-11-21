'use client'

import { useState, useEffect } from 'react'
import { useTranslations } from 'next-intl'
import { MessageSquareQuote, Lightbulb, Target, ChevronDown, ChevronRight, ShieldAlert, AlertTriangle, Info, Sparkles, Loader2 } from 'lucide-react'
import type { ParagraphComment } from '@/lib/eval-judge'

interface InlineReviewCardProps {
  isCollapsedAll?: boolean;
  comment: ParagraphComment
  commentIndex?: number
  theme?: 'paper' | 'eye' | 'night'
  onLocateQuote?: (paragraph: number, quote: string) => void
  onApplySuggestion?: (comment: ParagraphComment) => Promise<void>
  onEditParagraph?: (comment: ParagraphComment) => void
  onPreviewReplacement?: (comment: ParagraphComment) => void
  disabled?: boolean
}

export default function InlineReviewCard({
  comment,
  commentIndex = 0,
  theme = 'paper',
  isCollapsedAll,
  onLocateQuote,
  onApplySuggestion,
  onEditParagraph,
  onPreviewReplacement,
  disabled = false,
}: InlineReviewCardProps) {
  const t = useTranslations('CriticPanel')
  const severity = comment.severity || 'minor'
  const isNight = theme === 'night'
  const [isApplying, setIsApplying] = useState(false)
  const [applyError, setApplyError] = useState('')
  const [isCollapsed, setIsCollapsed] = useState(isCollapsedAll ?? false)

  useEffect(() => {
    if (isCollapsedAll !== undefined) {
      setIsCollapsed(isCollapsedAll)
    }
  }, [isCollapsedAll])


  // Severity styling
  const severityConfig = {
    blocking: {
      badgeClass: 'bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-950/80 dark:text-rose-200 dark:border-rose-800',
      borderClass: 'border-l-rose-500 border-rose-200 dark:border-rose-900/40 bg-rose-50/50 dark:bg-rose-950/20',
      icon: ShieldAlert,
      iconClass: 'text-rose-600 dark:text-rose-400',
      suggestionBox: 'bg-rose-50/80 border-rose-200/80 dark:bg-rose-950/40 dark:border-rose-900/60',
      labelKey: 'severityBlocking' as const,
    },
    major: {
      badgeClass: 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950/80 dark:text-amber-200 dark:border-amber-800',
      borderClass: 'border-l-amber-500 border-amber-200 dark:border-amber-900/40 bg-amber-50/50 dark:bg-amber-950/20',
      icon: AlertTriangle,
      iconClass: 'text-amber-600 dark:text-amber-400',
      suggestionBox: 'bg-amber-50/80 border-amber-200/80 dark:bg-amber-950/40 dark:border-amber-900/60',
      labelKey: 'severityMajor' as const,
    },
    minor: {
      badgeClass: 'bg-sky-100 text-sky-800 border-sky-300 dark:bg-sky-950/80 dark:text-sky-200 dark:border-sky-800',
      borderClass: 'border-l-sky-500 border-sky-200 dark:border-sky-900/40 bg-sky-50/50 dark:bg-sky-950/20',
      icon: Info,
      iconClass: 'text-sky-600 dark:text-sky-400',
      suggestionBox: 'bg-sky-50/80 border-sky-200/80 dark:bg-sky-950/40 dark:border-sky-900/60',
      labelKey: 'severityMinor' as const,
    },
  }[severity]

  const SeverityIcon = severityConfig.icon

  return (
    <div
      id={`inline-cr-p${comment.paragraph}-${commentIndex}`}
      data-cr-paragraph={comment.paragraph}
      className={`rounded-xl border border-l-4 shadow-sm my-3 overflow-hidden text-xs sm:text-sm transition-all duration-300 ${severityConfig.borderClass}`}
    >
      {/* GitHub CR style header */}
      <div 
        onClick={() => setIsCollapsed(!isCollapsed)}
        className={`flex items-center justify-between px-3.5 py-2 ${!isCollapsed ? 'border-b' : ''} cursor-pointer hover:bg-stone-100/50 dark:hover:bg-stone-800/50 transition-colors ${
          isNight
            ? 'border-stone-800/80 bg-stone-900/70'
            : 'border-stone-200/70 bg-stone-50/90'
        }`}>
        <div className="flex items-center gap-2 flex-wrap">
          <span className="flex items-center gap-1.5 font-semibold text-stone-900 dark:text-stone-100">
            {isCollapsed ? <ChevronRight className="w-4 h-4 text-stone-400" /> : <ChevronDown className="w-4 h-4 text-stone-400" />}
            <MessageSquareQuote className="w-3.5 h-3.5 text-stone-600 dark:text-stone-300" />
            <span>{t('inlineReviewTitle')}</span>
          </span>
          <span className="text-stone-400 dark:text-stone-500">·</span>
          <span className="text-stone-600 dark:text-stone-300 font-medium">
            {t('paragraphLabel', { number: comment.paragraph })}
          </span>
          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium border ${severityConfig.badgeClass}`}>
            <SeverityIcon className="w-3 h-3" />
            {t(severityConfig.labelKey)}
          </span>
        </div>

        {onLocateQuote && (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onLocateQuote(comment.paragraph, comment.quote) }}
            className="inline-flex items-center gap-1 text-[11px] text-stone-500 hover:text-stone-900 dark:hover:text-stone-200 hover:underline transition-colors shrink-0"
            title={t('jumpToText')}
          >
            <Target className="w-3 h-3" />
            <span>{t('jumpToText')}</span>
          </button>
        )}
      </div>

      {/* GitHub CR comment body */}
      {!isCollapsed && (
      <div className="p-3.5 space-y-2.5">
        {/* Quoted excerpt in diff hunk style */}
        {comment.quote && (
          <div className="rounded-lg bg-stone-100/90 dark:bg-stone-900/90 border border-stone-200/80 dark:border-stone-800 p-2 font-mono text-xs text-stone-700 dark:text-stone-300">
            <div className="text-[10px] uppercase tracking-wider text-stone-400 dark:text-stone-500 mb-1 select-none flex items-center gap-1">
              <span>{t('citedQuote')}</span>
            </div>
            <div className="italic break-words border-l-2 border-stone-400/80 dark:border-stone-600 pl-2">
              “{comment.quote}”
            </div>
          </div>
        )}

        {/* Issue description */}
        <div className="text-stone-800 dark:text-stone-100 text-xs sm:text-sm leading-relaxed">
          {comment.issue}
        </div>
        {comment.basis && <blockquote className="break-words border-l-2 border-stone-400 pl-2 text-xs text-stone-600 dark:text-stone-300">“{comment.basis.quote}”</blockquote>}

        {/* GitHub "Suggested change" style suggestion block */}
        {comment.suggestion && (
          <div className={`rounded-lg border p-2.5 text-xs sm:text-sm ${severityConfig.suggestionBox}`}>
            <div className="flex items-center justify-between mb-1">
              <div className="flex items-center gap-1.5 font-semibold text-stone-900 dark:text-stone-100">
                <Lightbulb className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                <span>{t('suggestedRevision')}</span>
              </div>
              <div className="flex flex-wrap justify-end gap-2">
                {onEditParagraph && <button type="button" disabled={disabled || isApplying}
                  onClick={() => onEditParagraph(comment)} className="rounded border border-current px-2 py-0.5 text-[11px] font-medium disabled:opacity-50">
                  {t('paragraphEdit')}
                </button>}
                {onPreviewReplacement && <button type="button"
                  disabled={disabled || isApplying}
                  onClick={() => onPreviewReplacement(comment)}
                  className="rounded border border-current px-2 py-0.5 text-[11px] font-medium disabled:opacity-50">
                  {t('previewReplacement')}
                </button>}
                {onApplySuggestion && (
                  <button
                    type="button"
                    onClick={async () => {
                      setIsApplying(true)
                      setApplyError('')
                      try {
                        await onApplySuggestion(comment)
                      } catch (error) {
                        setApplyError(error instanceof Error ? error.message : t('applyFailed'))
                      } finally {
                        setIsApplying(false)
                      }
                    }}
                    disabled={disabled || isApplying}
                    aria-busy={isApplying}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium bg-stone-900 text-stone-50 hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-900 dark:hover:bg-stone-200 transition-colors disabled:opacity-50"
                    title={t('applySuggestion')}
                  >
                    {isApplying ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
                    <span>{t(isApplying ? 'applyingSuggestion' : 'applySuggestion')}</span>
                  </button>
                )}
              </div>
            </div>
            <div className="text-stone-700 dark:text-stone-300 leading-relaxed pl-5">
              {comment.suggestion}
            </div>
            {applyError && <p role="alert" className="mt-2 text-rose-700 dark:text-rose-300">{applyError}</p>}
          </div>
        )}
      </div>
      )}
    </div>
  )
}
