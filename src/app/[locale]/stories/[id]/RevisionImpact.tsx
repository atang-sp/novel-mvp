'use client'

import { useEffect, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import type { RevisionImpactReport } from '@/lib/revision-impact'

type ImpactState = { status: 'pending' | 'unavailable' | 'sourceChanged' } | { status: 'complete'; report: RevisionImpactReport }

export default function RevisionImpact({ storyId, segmentId, expectedContent, text }: {
  storyId: string
  segmentId: string
  expectedContent: string
  text: string
}) {
  const t = useTranslations('Reader')
  const locale = useLocale()
  const [state, setState] = useState<ImpactState>({ status: 'pending' })

  useEffect(() => {
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(60_000)])
    setState({ status: 'pending' })
    async function check() {
      try {
        const response = await fetch('/api/revision-impact', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ storyId, segmentId, expectedContent, text, locale }),
          signal,
        })
        if (response.ok) {
          const report = await response.json() as RevisionImpactReport
          if (!controller.signal.aborted) setState({ status: 'complete', report })
        } else if (!controller.signal.aborted) {
          setState({ status: response.status === 409 ? 'sourceChanged' : 'unavailable' })
        }
      } catch {
        if (!controller.signal.aborted) setState({ status: 'unavailable' })
      }
    }
    void check()
    return () => controller.abort()
  }, [storyId, segmentId, expectedContent, text, locale])

  if (state.status !== 'complete') {
    return <p role="status" className="text-sm">{t(state.status === 'pending' ? 'revisionImpactPending'
      : state.status === 'sourceChanged' ? 'sourceChanged' : 'revisionImpactUnavailable')}</p>
  }
  const { report } = state
  if (!report.findings.length && !report.partial) return null
  return <div className="space-y-2 text-sm">
    {report.findings.length > 0 && <h4 className="font-semibold">{t('revisionImpactTitle')}</h4>}
    {report.partial && <p role="status">{t('revisionImpactPartial', { count: report.checked, last: report.through ?? 0 })}</p>}
    {report.findings.map(finding => <div key={JSON.stringify([finding.chapter, finding.laterQuote])} className="space-y-1 rounded border border-amber-200 p-3">
      <a href={`?chapter=${finding.chapter}`} target="_blank" rel="noopener" className="font-medium underline underline-offset-2">
        {t('revisionImpactOpenChapter', { sequence: finding.chapter })}
      </a>
      <p>{finding.detail}</p>
      {finding.originalQuote && <p className="whitespace-pre-wrap">{t('revisionImpactOriginal', { quote: finding.originalQuote })}</p>}
      {finding.revisedQuote && <p className="whitespace-pre-wrap">{t('revisionImpactRevised', { quote: finding.revisedQuote })}</p>}
      <blockquote className="whitespace-pre-wrap border-s-2 border-amber-300 ps-2">{finding.laterQuote}</blockquote>
    </div>)}
  </div>
}
