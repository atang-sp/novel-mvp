'use client'

import { useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import type { RequirementChecklist, RequirementConfirmation } from '@/lib/author-requirements'

type Selection = RequirementConfirmation['items'][number] & { checked: boolean; required: boolean }

export default function RequirementChecklistDialog({ checklist, previous, onFinish }: {
  checklist: RequirementChecklist
  previous?: RequirementConfirmation
  onFinish: (confirmation?: RequirementConfirmation) => void
}) {
  const t = useTranslations('RequirementChecklist')
  const reader = useTranslations('Reader')
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])
  const [selections, setSelections] = useState<Selection[]>(() => checklist.sources.flatMap(source => {
    const selected = new Set(previous?.items.filter(item => item.sourceKey === source.key).map(item => item.quote))
    const suggestions = source.suggestions.map(item => ({
      ...item, sourceKey: source.key, checked: item.required || !previous || selected.has(item.quote),
    }))
    return [...suggestions, ...[...selected].filter(quote => !suggestions.some(item => item.quote === quote))
      .map(quote => ({ sourceKey: source.key, quote, checked: true, required: false }))]
  }))
  const [unaddedQuotes, setUnaddedQuotes] = useState<Record<string, string>>({})
  const items = selections.filter(item => item.checked).map(({ sourceKey, quote }) => ({ sourceKey, quote }))

  return <dialog ref={dialog} aria-labelledby="requirement-checklist-title" aria-describedby="requirement-checklist-description"
    className="m-auto max-h-[90dvh] w-[calc(100%_-_1rem)] max-w-xl grid-rows-[auto_auto_minmax(0,1fr)_auto] gap-3 overflow-hidden rounded-xl border bg-popover p-4 text-popover-foreground backdrop:bg-black/40 open:grid"
    onCancel={event => { event.preventDefault(); onFinish() }}>
      <h2 id="requirement-checklist-title" className="font-medium">{t('title')}</h2>
      <p id="requirement-checklist-description" className="text-sm text-muted-foreground">{t('description')}</p>
      <div className="min-h-0 space-y-4 overflow-y-auto pr-1">
        {checklist.sources.map((source, index) => <section key={source.key} className="space-y-2 rounded-md border p-3">
          <details open>
            <summary className="cursor-pointer text-sm font-medium">{t(source.kind)}</summary>
            <p className="mt-2 max-h-40 overflow-y-auto whitespace-pre-wrap break-words text-sm text-muted-foreground">{source.text}</p>
          </details>
          {selections.filter(item => item.sourceKey === source.key).map(item => <label key={item.quote} className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={item.checked} disabled={item.required} onChange={event => {
              const checked = event.target.checked
              setSelections(current => current.map(selection => selection.sourceKey === source.key && selection.quote === item.quote
                ? { ...selection, checked } : selection))
            }} />
            <span className="min-w-0 whitespace-pre-wrap break-words">{item.quote}</span>
          </label>)}
          <form className="space-y-1" onSubmit={event => {
            event.preventDefault()
            const input = event.currentTarget.elements.namedItem('quote') as HTMLTextAreaElement
            const quote = input.value.trim()
            if (!quote || !source.text.includes(quote)) {
              input.setCustomValidity(t('useExactQuote'))
              input.reportValidity()
              return
            }
            setSelections(current => current.some(item => item.sourceKey === source.key && item.quote === quote)
              ? current.map(item => item.sourceKey === source.key && item.quote === quote ? { ...item, checked: true } : item)
              : [...current, { sourceKey: source.key, quote, checked: true, required: false }])
            setUnaddedQuotes(current => ({ ...current, [source.key]: '' }))
          }}>
            <label htmlFor={`requirement-quote-${index}`} className="text-xs font-medium">{t('missingQuote')}</label>
            <Textarea id={`requirement-quote-${index}`} name="quote" rows={2} maxLength={4000}
              value={unaddedQuotes[source.key] ?? ''} onChange={event => {
                event.target.setCustomValidity('')
                const value = event.target.value
                setUnaddedQuotes(current => ({ ...current, [source.key]: value }))
              }} />
            <Button type="submit" variant="outline" size="sm">{t('add')}</Button>
          </form>
        </section>)}
      </div>
      <div className="flex flex-wrap justify-end gap-2 border-t pt-3">
        <Button type="button" variant="outline" onClick={() => onFinish()}>{reader('cancel')}</Button>
        <Button type="button" disabled={Object.values(unaddedQuotes).some(quote => quote.trim())}
          onClick={() => onFinish({ version: checklist.version, items })}>
          {items.length ? t('confirm') : t('confirmEmpty')}
        </Button>
      </div>
  </dialog>
}
