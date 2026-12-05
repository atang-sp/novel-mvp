'use client'

import { useMemo } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import InlineDiff from '@/components/InlineDiff'
import { describeDraftConflict, differingExcerpt, type ConflictDraftInfo } from '@/lib/draft-conflict'
import type { CloudDraft } from './actions'

interface DraftConflictDialogProps {
  local: ConflictDraftInfo
  server: CloudDraft
  onKeepLocal: () => void
  onUseCloud: () => void
  onLater: () => void
  saveError?: boolean
  fromArchive?: boolean
  isSaving?: boolean
}

function formatDate(iso: string | undefined, locale: string, unknown: string) {
  if (!iso) return unknown
  try {
    return new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(iso))
  } catch { return iso }
}

export default function DraftConflictDialog({ local, server, onKeepLocal, onUseCloud, onLater, isSaving, saveError, fromArchive }: DraftConflictDialogProps) {
  const locale = useLocale()
  const t = useTranslations('DraftConflictDialog')
  const tReader = useTranslations('Reader')

  const diff = useMemo(() => describeDraftConflict(local, {
    id: server.id,
    sequence: server.sequence,
    prompt: server.prompt,
    content: server.content,
    prompt_request_ids: server.prompt_request_ids,
    instruction_state: server.instruction_state,
    deviceId: server.device_id,
    updatedAt: server.updated_at,
  }), [local, server])

  const renderBoolean = (value: boolean, trueKey: string, falseKey: string) => (value ? t(trueKey) : t(falseKey))

  return (
    <Dialog open onOpenChange={open => { if (!open && !isSaving) onLater() }}>
      <DialogContent showCloseButton={false} className="max-h-[90dvh] grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden sm:max-w-2xl">
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <DialogTitle className="text-lg">{t('title')}</DialogTitle>
            <Button type="button" variant="ghost" size="sm" onClick={onLater} disabled={isSaving}>{t('later')}</Button>
          </div>
          <DialogDescription>{t(fromArchive ? 'descriptionRestore' : 'description')}</DialogDescription>
        </div>

        <div className="min-h-0 space-y-3 overflow-y-auto">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="min-w-0 space-y-1.5 rounded-xl border border-amber-200 bg-amber-50 p-3.5 sm:p-4">
              <div className="flex flex-wrap items-center justify-between gap-1">
                <span className="text-xs font-semibold uppercase tracking-wide text-amber-700">{t(fromArchive ? 'recoveryVersion' : 'current')}</span>
                <span className="text-xs text-amber-700">
                  {t('chapter', { sequence: local.sequence.toLocaleString(locale) })} · {t('charCount', { count: local.content.length.toLocaleString(locale) })}
                </span>
              </div>
              <p className="text-xs text-stone-500">{formatDate(local.updatedAt, locale, t('unknownTime'))}</p>
              {diff.localGoal && (
                <p className="break-words border-t border-amber-100 pt-1.5 text-xs text-amber-900">
                  <span className="font-medium">{t('goalLabel')}：</span>{diff.localGoal}
                </p>
              )}
            </div>

            <div className="min-w-0 space-y-1.5 rounded-xl border border-sky-200 bg-sky-50 p-3.5 sm:p-4">
              <div className="flex flex-wrap items-center justify-between gap-1">
                <span className="text-xs font-semibold uppercase tracking-wide text-sky-700">{t('other')}</span>
                <span className="text-xs text-sky-700">
                  {t('chapter', { sequence: server.sequence.toLocaleString(locale) })} · {t('charCount', { count: server.content.length.toLocaleString(locale) })}
                </span>
              </div>
              <p className="text-xs text-stone-500">{formatDate(server.updated_at, locale, t('unknownTime'))}</p>
              {diff.serverGoal && (
                <p className="break-words border-t border-sky-100 pt-1.5 text-xs text-sky-900">
                  <span className="font-medium">{t('goalLabel')}：</span>{diff.serverGoal}
                </p>
              )}
            </div>
          </div>

          <section aria-label={t('differencesTitle')} className="space-y-3 rounded-xl border border-stone-200 bg-stone-50/70 p-3.5 sm:p-4">
            <h3 className="text-sm font-semibold text-stone-800">{t('differencesTitle')}</h3>

            {diff.differences.length > 0 && (
              <ul className="space-y-2 text-xs text-stone-700">
                {diff.differences.map((item, index) => {
                  if (item.kind === 'sequence') {
                    return (
                      <li key={index} className="rounded-lg border border-stone-200 bg-white p-2.5">
                        <strong className="block text-stone-800">{t('diffSequence')}</strong>
                        <p className="mt-1 break-words">
                          {t(fromArchive ? 'recoveryVersion' : 'current')}：{t('chapter', { sequence: item.local.toLocaleString(locale) })} / {t('other')}：{t('chapter', { sequence: item.server.toLocaleString(locale) })}
                        </p>
                      </li>
                    )
                  }
                  if (item.kind === 'goal') {
                    return (
                      <li key={index} className="rounded-lg border border-stone-200 bg-white p-2.5">
                        <strong className="block text-stone-800">{t('diffGoal')}</strong>
                        <div className="mt-1.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                          <p className="break-words rounded bg-amber-50/70 p-2">
                            <span className="font-medium text-amber-800">{t(fromArchive ? 'recoveryVersion' : 'current')}：</span>
                            {item.local || t('none')}
                          </p>
                          <p className="break-words rounded bg-sky-50/70 p-2">
                            <span className="font-medium text-sky-800">{t('other')}：</span>
                            {item.server || t('none')}
                          </p>
                        </div>
                      </li>
                    )
                  }
                  if (item.kind === 'goalCleared') {
                    return (
                      <li key={index} className="rounded-lg border border-stone-200 bg-white p-2.5">
                        <strong className="block text-stone-800">{t('diffGoalCleared')}</strong>
                        <p className="mt-1 break-words">
                          {t(fromArchive ? 'recoveryVersion' : 'current')}：{renderBoolean(item.local, 'goalClearedYes', 'goalClearedNo')} / {t('other')}：{renderBoolean(item.server, 'goalClearedYes', 'goalClearedNo')}
                        </p>
                      </li>
                    )
                  }
                  if (item.kind === 'stage') {
                    return (
                      <li key={index} className="rounded-lg border border-stone-200 bg-white p-2.5">
                        <strong className="block text-stone-800">{t('diffStage')}</strong>
                        <p className="mt-1 break-words">
                          {t(fromArchive ? 'recoveryVersion' : 'current')}：{item.local ? t('stageNumber', { stage: item.local }) : t('none')} / {t('other')}：{item.server ? t('stageNumber', { stage: item.server }) : t('none')}
                        </p>
                      </li>
                    )
                  }
                  if (item.kind === 'continuations') {
                    return (
                      <li key={index} className="rounded-lg border border-stone-200 bg-white p-2.5">
                        <strong className="block text-stone-800">{t('diffContinuations')}</strong>
                        <p className="mt-1 break-words">
                          {t(fromArchive ? 'recoveryVersion' : 'current')}：{t('continuationCount', { count: item.localCount, throughEnd: item.localThroughEnd })} / {t('other')}：{t('continuationCount', { count: item.serverCount, throughEnd: item.serverThroughEnd })}
                        </p>
                      </li>
                    )
                  }
                  if (item.kind === 'revisions') {
                    return (
                      <li key={index} className="rounded-lg border border-stone-200 bg-white p-2.5">
                        <strong className="block text-stone-800">{t('diffRevisions')}</strong>
                        <div className="mt-1.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                          <p className="break-words rounded bg-amber-50/70 p-2">
                            <span className="font-medium text-amber-800">{t(fromArchive ? 'recoveryVersion' : 'current')}：</span>
                            {item.local.length ? item.local.join('；') : t('none')}
                          </p>
                          <p className="break-words rounded bg-sky-50/70 p-2">
                            <span className="font-medium text-sky-800">{t('other')}：</span>
                            {item.server.length ? item.server.join('；') : t('none')}
                          </p>
                        </div>
                      </li>
                    )
                  }
                  if (item.kind === 'ranges') {
                    return (
                      <li key={index} className="rounded-lg border border-stone-200 bg-white p-2.5">
                        <strong className="block text-stone-800">{t('diffRanges')}</strong>
                        <p className="mt-1 break-words">
                          {t(fromArchive ? 'recoveryVersion' : 'current')}：{t('rangeCount', { count: item.localCount })} / {t('other')}：{t('rangeCount', { count: item.serverCount })}
                        </p>
                      </li>
                    )
                  }
                  if (item.kind === 'planRefresh') {
                    return (
                      <li key={index} className="rounded-lg border border-stone-200 bg-white p-2.5">
                        <strong className="block text-stone-800">{t('diffPlanRefresh')}</strong>
                        <p className="mt-1 break-words">
                          {t(fromArchive ? 'recoveryVersion' : 'current')}：{renderBoolean(item.local, 'pendingYes', 'pendingNo')} / {t('other')}：{renderBoolean(item.server, 'pendingYes', 'pendingNo')}
                        </p>
                      </li>
                    )
                  }
                  if (item.kind === 'splitOrigin') {
                    return (
                      <li key={index} className="rounded-lg border border-stone-200 bg-white p-2.5">
                        <strong className="block text-stone-800">{t('diffSplitOrigin')}</strong>
                        <p className="mt-1 break-words">
                          {t(fromArchive ? 'recoveryVersion' : 'current')}：{renderBoolean(item.local, 'splitYes', 'splitNo')} / {t('other')}：{renderBoolean(item.server, 'splitYes', 'splitNo')}
                        </p>
                      </li>
                    )
                  }
                  return (
                    <li key={index} className="rounded-lg border border-stone-200 bg-white p-2.5">
                      <strong className="block text-stone-800">{t('diffDraftIdentity')}</strong>
                    </li>
                  )
                })}
              </ul>
            )}

            {!diff.proseChanged ? (
              <div className="space-y-1.5 rounded-lg border border-stone-200 bg-white p-3 text-xs text-stone-700">
                <strong className="block text-stone-800">{t('proseIdentical')}</strong>
                <p className="whitespace-pre-wrap break-words text-stone-600">
                  {diff.localExcerpt || <span className="italic text-stone-400">{t('empty')}</span>}
                </p>
              </div>
            ) : diff.proseFormattingChanged ? (
              <p className="rounded-lg border border-stone-200 bg-white p-3 text-xs text-stone-700">
                {tReader('revisionFormattingChange')}
              </p>
            ) : (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-stone-600">
                  <strong className="text-stone-800">{t('proseDiffTitle')}</strong>
                  <span>{tReader('revisionChangeCount', { count: diff.proseBlocks.length })}</span>
                </div>
                <ol className="space-y-2.5 pr-1">
                  {diff.proseBlocks.map((block, index) => {
                    const serverText = block.before.join('\n\n')
                    const localText = block.after.join('\n\n')
                    const longSingle = block.before.length === 1 && block.after.length === 1 &&
                      Math.max(serverText.length, localText.length) > 360
                    const paragraphNumber = block.after.length ? block.afterStart : block.beforeStart
                    return (
                      <li key={index} className="space-y-2 rounded-lg border border-stone-200 bg-white p-3 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-1 font-medium text-stone-700">
                          <span>{tReader(block.after.length ? 'revisionChangedParagraph' : 'revisionDeletedParagraph', { number: paragraphNumber })}</span>
                        </div>
                        {longSingle ? (
                          <InlineDiff before={serverText} after={localText} />
                        ) : (
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            <div className="min-w-0 rounded border border-amber-200/80 bg-amber-50/50 p-2">
                              <strong className="mb-1 block text-amber-800">{t(fromArchive ? 'recoveryVersion' : 'current')}</strong>
                              <p className="whitespace-pre-wrap break-words text-stone-800">
                                {localText ? differingExcerpt(localText, serverText, 360) : <span className="italic text-stone-400">{t('empty')}</span>}
                              </p>
                            </div>
                            <div className="min-w-0 rounded border border-sky-200/80 bg-sky-50/50 p-2">
                              <strong className="mb-1 block text-sky-800">{t('other')}</strong>
                              <p className="whitespace-pre-wrap break-words text-stone-800">
                                {serverText ? differingExcerpt(serverText, localText, 360) : <span className="italic text-stone-400">{t('empty')}</span>}
                              </p>
                            </div>
                          </div>
                        )}
                        {(block.previous || block.next) && (
                          <details className="text-stone-600">
                            <summary className="cursor-pointer">{tReader('revisionShowContext')}</summary>
                            {block.previous && <p className="mt-1.5 whitespace-pre-wrap break-words">{block.previous}</p>}
                            {block.next && <p className="mt-1.5 whitespace-pre-wrap break-words">{block.next}</p>}
                          </details>
                        )}
                      </li>
                    )
                  })}
                </ol>
              </div>
            )}
          </section>
        </div>

        <div className="space-y-2">
          <div className="flex flex-col gap-2 pt-1 sm:flex-row sm:gap-3">
            <Button
              variant="outline"
              className="w-full flex-1 border-amber-300 text-amber-800 hover:bg-amber-50"
              onClick={onKeepLocal}
              disabled={isSaving}
            >
              {isSaving ? t('saving') : fromArchive ? t('restoreVersion') : t('keep')}
            </Button>
            <Button
              className="w-full flex-1 bg-sky-700 text-white hover:bg-sky-800"
              onClick={onUseCloud}
              disabled={isSaving}
            >
              {t('useOther')}
            </Button>
          </div>
          {saveError && <p role="alert" className="text-sm text-rose-700">{t('archiveFailed')}</p>}
          <p className="text-xs text-stone-600">{t('footnote')}</p>
        </div>
      </DialogContent>
    </Dialog>
  )
}
