'use client'

import type { RefillTarget } from '@/lib/refill-target'
import { useEffect, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import { listDraftConflicts, readDraftConflict, type CloudDraft, type DraftConflictArchive } from './actions'

export default function DraftConflictHistory({ storyId, refill, canRestore, onRestore, onClose }: {
  storyId: string
  refill?: RefillTarget
  canRestore: (sequence: number) => boolean
  onRestore: (version: CloudDraft) => Promise<boolean>
  onClose: () => void
}) {
  const t = useTranslations('DraftConflictDialog')
  const locale = useLocale()
  const formatter = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'medium' })
  const [entries, setEntries] = useState<Pick<DraftConflictArchive, 'id' | 'created_at'>[]>([])
  const [selected, setSelected] = useState<DraftConflictArchive | null>(null)
  const [busy, setBusy] = useState(false)
  const [restoring, setRestoring] = useState(false)
  const [nextOffset, setNextOffset] = useState<number | null>(null)
  const [error, setError] = useState<'load' | 'restore' | null>(null)
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    let active = true
    listDraftConflicts(storyId, 0, refill).then(result => {
      if (!active) return
      setEntries(result)
      setNextOffset(result.length === 20 ? 20 : null)
    }).catch(() => { if (active) setError('load') }).finally(() => { if (active) setLoaded(true) })
    return () => { active = false }
  }, [storyId, refill])

  const loadMore = async () => {
    if (nextOffset === null) return
    setBusy(true)
    setError(null)
    try {
      const result = await listDraftConflicts(storyId, nextOffset, refill)
      setEntries(previous => [...previous, ...result.filter(entry => !previous.some(prior => prior.id === entry.id))])
      setNextOffset(result.length === 20 ? nextOffset + result.length : null)
    } catch { setError('load') }
    finally { setBusy(false) }
  }

  const open = async (id: string) => {
    setBusy(true)
    setError(null)
    try { setSelected(await readDraftConflict(storyId, id)) }
    catch { setError('load') }
    finally { setBusy(false) }
  }

  const restore = async (version: CloudDraft) => {
    setRestoring(true)
    setError(null)
    try { if (!await onRestore(version)) setError('restore') }
    catch { setError('restore') }
    finally { setRestoring(false) }
  }

  return <Dialog open onOpenChange={visible => { if (!visible && !restoring) onClose() }}>
    <DialogContent showCloseButton={false} className="max-h-[85dvh] overflow-y-auto sm:max-w-2xl">
      <DialogTitle>{t('historyTitle')}</DialogTitle>
      <DialogDescription>{t('historyDescription')}</DialogDescription>
      {!loaded && <p role="status">{t('historyLoading')}</p>}
      {error && <p role="alert" className="text-rose-700">{t(error === 'load' ? 'historyLoadError' : 'historyRestoreError')}</p>}
      {selected ? <>
        <Button variant="ghost" size="sm" className="justify-self-start" disabled={restoring} onClick={() => { setSelected(null); setError(null) }}>{t('historyBack')}</Button>
        <div className="grid gap-3 sm:grid-cols-2">
          {(['local_draft', 'cloud_draft'] as const).map(side => {
            const version = selected[side]
            const label = t(side === 'local_draft' ? 'archivedLocal' : 'archivedCloud')
            return <section key={side} className="min-w-0 space-y-2">
              <h3 className="font-medium">{label} · {t('chapter', { sequence: version.sequence })}</h3>
              <Textarea aria-label={label} className="max-h-[36dvh] min-h-32 resize-y text-base" readOnly value={version.content} />
              {canRestore(version.sequence) && <Button size="sm" variant="outline" disabled={restoring} onClick={() => void restore(version)}>
                {t('restoreNamedVersion', { version: label })}
              </Button>}
            </section>
          })}
        </div>
      </> : <>
        {loaded && !error && entries.length === 0 && <p>{t('historyEmpty')}</p>}
        <ul className="space-y-1">
          {entries.map(entry => <li key={entry.id}>
            <Button variant="outline" size="sm" className="w-full justify-start" disabled={busy} onClick={() => void open(entry.id)}>
              {formatter.format(new Date(entry.created_at))}
            </Button>
          </li>)}
        </ul>
        {nextOffset !== null && <Button variant="outline" disabled={busy} onClick={() => void loadMore()}>{t('historyMore')}</Button>}
      </>}
      <Button variant="ghost" className="justify-self-end" disabled={restoring} onClick={onClose}>{t('historyClose')}</Button>
    </DialogContent>
  </Dialog>
}
