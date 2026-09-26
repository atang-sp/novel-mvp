'use client'

import { Button } from '@/components/ui/button'
import type { CloudDraft } from './actions'
import { useLocale, useTranslations } from 'next-intl'

interface LocalDraftInfo {
  content: string
  sequence: number
  deviceId: string
  updatedAt?: string
}

interface DraftConflictDialogProps {
  local: LocalDraftInfo
  server: CloudDraft
  onKeepLocal: () => void
  onUseCloud: () => void
  isSaving?: boolean
}

function preview(text: string, maxLen = 120) {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length > maxLen ? clean.slice(0, maxLen) + '…' : clean
}

function formatDate(iso: string | undefined, locale: string, unknown: string) {
  if (!iso) return unknown
  try {
    return new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(iso))
  } catch { return iso }
}

export default function DraftConflictDialog({ local, server, onKeepLocal, onUseCloud, isSaving }: DraftConflictDialogProps) {
  const locale = useLocale()
  const t = useTranslations('DraftConflictDialog')
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/50 backdrop-blur-sm p-4">
      <div className="bg-white rounded-2xl p-6 w-full max-w-lg shadow-2xl space-y-5 animate-in fade-in zoom-in-95 duration-200">
        <div>
          <h2 className="text-lg font-bold text-stone-800">{t('title')}</h2>
          <p className="text-sm text-stone-500 mt-1">{t('description')}</p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {/* Current browser draft */}
          <div className="border border-amber-200 bg-amber-50 rounded-xl p-4 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-amber-700 uppercase tracking-wide">{t('current')}</span>
              <span className="text-xs text-amber-600">{t('chapter', { sequence: local.sequence.toLocaleString(locale) })}</span>
            </div>
            {local.updatedAt && <p className="text-xs text-stone-400">{formatDate(local.updatedAt, locale, t('unknownTime'))}</p>}
            <p className="text-sm text-stone-700 leading-relaxed border-t border-amber-100 pt-2">
              {preview(local.content) || <span className="text-stone-400 italic">{t('empty')}</span>}
            </p>
          </div>

          {/* Other draft version */}
          <div className="border border-sky-200 bg-sky-50 rounded-xl p-4 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-sky-700 uppercase tracking-wide">{t('other')}</span>
              <span className="text-xs text-sky-600">{t('chapter', { sequence: server.sequence.toLocaleString(locale) })}</span>
            </div>
            {server.updated_at && <p className="text-xs text-stone-400">{formatDate(server.updated_at, locale, t('unknownTime'))}</p>}
            <p className="text-sm text-stone-700 leading-relaxed border-t border-sky-100 pt-2">
              {preview(server.content) || <span className="text-stone-400 italic">{t('empty')}</span>}
            </p>
          </div>
        </div>

        <div className="flex gap-3 pt-1">
          <Button
            variant="outline"
            className="flex-1 border-amber-300 text-amber-800 hover:bg-amber-50"
            onClick={onKeepLocal}
            disabled={isSaving}
          >
            {isSaving ? t('saving') : t('keep')}
          </Button>
          <Button
            className="flex-1 bg-sky-700 hover:bg-sky-800 text-white"
            onClick={onUseCloud}
            disabled={isSaving}
          >
            {t('useOther')}
          </Button>
        </div>
        <p className="text-[11px] text-center text-stone-400">{t('footnote')}</p>
      </div>
    </div>
  )
}
