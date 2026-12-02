'use client'

import { useEffect, useMemo, useRef } from 'react'
import { useTranslations } from 'next-intl'
import InlineDiff from '@/components/InlineDiff'
import { Button } from '@/components/ui/button'
import { chapterRevisionChanges } from '@/lib/chapter-revision-diff'

export default function ChapterRevisionDiff({ before, after }: { before: string; after: string }) {
  const t = useTranslations('Reader')
  const blocks = useMemo(() => chapterRevisionChanges(before, after), [before, after])
  const section = useRef<HTMLDivElement>(null)
  const current = useRef(-1)
  useEffect(() => { current.current = -1 }, [blocks])

  function move(delta: number) {
    const first = delta > 0 ? 0 : blocks.length - 1
    const index = current.current < 0 ? first : (current.current + delta + blocks.length) % blocks.length
    section.current?.querySelector<HTMLElement>(`[data-revision-change="${index}"]`)?.focus()
  }

  return (
    <div ref={section} className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <strong>{t('revisionChangeCount', { count: blocks.length })}</strong>
        {blocks.length > 1 && <>
          <Button type="button" variant="outline" size="sm" onClick={() => move(-1)}>{t('revisionPreviousChange')}</Button>
          <Button type="button" variant="outline" size="sm" onClick={() => move(1)}>{t('revisionNextChange')}</Button>
        </>}
      </div>
      {!blocks.length && before !== after && <p className="text-sm">{t('revisionFormattingChange')}</p>}
      <ol className="max-h-[55vh] space-y-2 overflow-y-auto">
        {blocks.map((block, index) => {
          const beforeText = block.before.join('\n\n')
          const afterText = block.after.join('\n\n')
          const inline = block.before.length === 1 && block.after.length === 1 &&
            Math.max(beforeText.length, afterText.length) <= 480
          const start = block.after.length ? block.afterStart : block.beforeStart
          return <li key={index} data-revision-change={index} tabIndex={-1} onFocus={() => { current.current = index }}
            className="space-y-2 rounded-lg border bg-white p-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-700">
            <h4 className="text-sm font-medium">{t(block.after.length ? 'revisionChangedParagraph' : 'revisionDeletedParagraph', { number: start })}</h4>
            {inline ? <InlineDiff before={beforeText} after={afterText} /> :
              <div className="grid gap-2 text-sm md:grid-cols-2">
                {([[t('revisionBefore'), block.before], [t('revisionAfter'), block.after]] as const).map(([label, paragraphs], side) => (
                  <div key={side} className="space-y-2 rounded border p-2">
                    <strong>{label}</strong>
                    {paragraphs.map((paragraph, paragraphIndex) =>
                      <p key={paragraphIndex} className="whitespace-pre-wrap break-words">{paragraph}</p>)}
                  </div>
                ))}
              </div>}
            {(block.previous || block.next) && <details className="text-sm">
              <summary className="cursor-pointer">{t('revisionShowContext')}</summary>
              {block.previous && <p className="mt-2 whitespace-pre-wrap break-words">{block.previous}</p>}
              {block.next && <p className="mt-2 whitespace-pre-wrap break-words">{block.next}</p>}
            </details>}
          </li>
        })}
      </ol>
    </div>
  )
}
