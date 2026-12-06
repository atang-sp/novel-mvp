'use client'

import { useEffect, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import type { RevisionImpactReport } from '@/lib/revision-impact'

type ImpactState = { status: 'pending' | 'sourceChanged' } | { status: 'unavailable'; attempted?: { count: number; through: number } } |
  { status: 'complete'; report: RevisionImpactReport }

export default function RevisionImpact({ storyId, segmentId, expectedContent, text, withdrawal, onChecked }: {
  storyId: string
  segmentId: string
  expectedContent: string
  text?: string
  withdrawal?: true
  onChecked?: (sourceChanged: boolean) => void
}) {
  const t = useTranslations('Reader')
  const locale = useLocale()
  const [state, setState] = useState<ImpactState>({ status: 'pending' })

  useEffect(() => {
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(110_000)])
    setState({ status: 'pending' })
    async function check() {
      try {
        const response = await fetch('/api/revision-impact', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ storyId, segmentId, expectedContent, text, withdrawal, locale }),
          signal,
        })
        if (response.ok) {
          const report = await response.json() as RevisionImpactReport
          if (!controller.signal.aborted) {
            setState({ status: 'complete', report })
            onChecked?.(false)
          }
        } else if (!controller.signal.aborted) {
          const sourceChanged = response.status === 409 || response.status === 404
          const failure = withdrawal && !sourceChanged
            ? await response.json().catch(() => null) as { attempted?: { count: number; through: number } } | null : null
          if (controller.signal.aborted) return
          setState(sourceChanged ? { status: 'sourceChanged' } : { status: 'unavailable', attempted: failure?.attempted })
          onChecked?.(sourceChanged)
        }
      } catch {
        if (!controller.signal.aborted) {
          setState({ status: 'unavailable' })
          onChecked?.(false)
        }
      }
    }
    void check()
    return () => controller.abort()
  }, [storyId, segmentId, expectedContent, text, withdrawal, locale, onChecked])

  if (state.status === 'unavailable' && state.attempted) {
    return <p role="status" className="text-sm">{t('withdrawalImpactAttempted', { count: state.attempted.count, chapter: state.attempted.through })}</p>
  }
  if (state.status !== 'complete') {
    return <p role="status" className="text-sm">{t(state.status === 'pending' ? 'revisionImpactPending'
      : state.status === 'sourceChanged' ? 'sourceChanged' : withdrawal ? 'withdrawalImpactUnavailable' : 'revisionImpactUnavailable')}</p>
  }
  const { report } = state
  if (!withdrawal && !report.findings.length && !report.partial) return null
  return <div className="space-y-2 text-sm">
    {report.findings.length > 0 && <h4 className="font-semibold">{t('revisionImpactTitle')}</h4>}
    {withdrawal && !report.partial && <p role="status">{report.checked ? t('withdrawalImpactCount', { count: report.checked, chapter: report.through ?? 0 }) : t('withdrawalImpactNoLater')}</p>}
    {report.partial && <p role="status">{t('revisionImpactPartial', { count: report.checked, last: report.through ?? 0 })}</p>}
    {report.findings.map(finding => <div key={JSON.stringify([finding.chapter, finding.laterQuote])} className="space-y-1 rounded border border-amber-200 p-3">
      <a href={`?chapter=${finding.chapter}${withdrawal ? '&view=chapter' : ''}`} target="_blank" rel="noopener" className="font-medium underline underline-offset-2">
        {t('revisionImpactOpenChapter', { sequence: finding.chapter })}
      </a>
      <p>{finding.detail}</p>
      {finding.originalQuote && <p className="whitespace-pre-wrap">{t('revisionImpactOriginal', { quote: finding.originalQuote })}</p>}
      {finding.revisedQuote && <p className="whitespace-pre-wrap">{t('revisionImpactRevised', { quote: finding.revisedQuote })}</p>}
      <blockquote className="whitespace-pre-wrap border-s-2 border-amber-300 ps-2">{finding.laterQuote}</blockquote>
    </div>)}
  </div>
}
