'use client'

import { useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import type { InstructionRange } from '@/lib/chapter-instructions'

export default function InstructionScopeDialog({ content, quote, onFinish }: {
  content: string
  quote: string
  onFinish: (range?: InstructionRange) => void
}) {
  const t = useTranslations('RequirementChecklist')
  const reader = useTranslations('Reader')
  const dialog = useRef<HTMLDialogElement>(null)
  const [range, setRange] = useState<InstructionRange | undefined>()
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])

  return <dialog ref={dialog} aria-labelledby="instruction-scope-title" aria-describedby="instruction-scope-description"
    className="m-auto max-h-[90dvh] w-[calc(100%_-_1rem)] max-w-xl space-y-3 overflow-auto rounded-xl border bg-popover p-4 text-popover-foreground backdrop:bg-black/40"
    onCancel={event => { event.preventDefault(); onFinish() }}>
    <h2 id="instruction-scope-title" className="font-medium">{t('locateScope')}</h2>
    <p id="instruction-scope-description" className="text-sm">{t('scopeDescription')}</p>
    <blockquote className="whitespace-pre-wrap break-words border-l-2 pl-2 text-sm">{quote}</blockquote>
    <label htmlFor="instruction-scope-prose" className="text-sm">{t('scopeProse')}</label>
    <Textarea id="instruction-scope-prose" readOnly value={content} rows={10} onSelect={event => {
      const { selectionStart, selectionEnd } = event.currentTarget
      // A textarea reports LF-normalized offsets. Reviews and snapshots use the original bytes.
      const rawOffset = (offset: number) => {
        let raw = offset
        for (const match of content.matchAll(/\r\n/g)) {
          if (match.index >= raw) break
          raw++
        }
        return raw
      }
      const start = rawOffset(selectionStart)
      const end = rawOffset(selectionEnd)
      setRange(content.slice(start, end).trim() ? { start, end } : undefined)
    }} />
    <div className="flex justify-end gap-2">
      <Button type="button" variant="outline" onClick={() => onFinish()}>{reader('cancel')}</Button>
      <Button type="button" disabled={!range} onClick={() => onFinish(range)}>{t('confirmScope')}</Button>
    </div>
  </dialog>
}
