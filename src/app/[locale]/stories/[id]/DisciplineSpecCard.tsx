'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { ShieldAlert } from 'lucide-react'
import type { DisciplineSpec } from '@/lib/serial-continuity-schema'
import type { ChapterPlanSummary } from './reader-types'

type SpecFieldKey =
  | 'trigger'
  | 'implement'
  | 'exposureAndPosition'
  | 'intensityArc'
  | 'lectureAngle'
  | 'aftermathState'
  | 'location'
  | 'tone'
  | 'turningPoint'

const FIELD_DEFS: {
  key: SpecFieldKey
  maxLength: number
  minLength: number
  multiline?: boolean
  optional?: boolean
}[] = [
  { key: 'implement', maxLength: 80, minLength: 1 },
  { key: 'trigger', maxLength: 160, minLength: 2 },
  { key: 'exposureAndPosition', maxLength: 160, minLength: 2 },
  { key: 'intensityArc', maxLength: 200, minLength: 2, multiline: true },
  { key: 'lectureAngle', maxLength: 160, minLength: 2 },
  { key: 'aftermathState', maxLength: 160, minLength: 2 },
  { key: 'location', maxLength: 80, minLength: 1, optional: true },
  { key: 'tone', maxLength: 80, minLength: 1, optional: true },
  { key: 'turningPoint', maxLength: 160, minLength: 2, optional: true },
]

export default function DisciplineSpecCard({
  plan,
  editable,
  busy,
  theme,
  onSaveSpec,
}: {
  plan: ChapterPlanSummary
  editable: boolean
  busy: boolean
  theme: 'paper' | 'eye' | 'night'
  onSaveSpec: (nextSpec: DisciplineSpec | null) => Promise<boolean>
}) {
  const t = useTranslations('Reader')
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [validationError, setValidationError] = useState<string | null>(null)
  const [draftSpec, setDraftSpec] = useState<DisciplineSpec | null>(null)

  const beat = plan.disciplineBeat
  const spec = plan.disciplineSpec
  if (!beat && !spec) return null

  const isNight = theme === 'night'
  const disabled = busy || saving

  const startEdit = () => {
    if (!spec) return
    setDraftSpec({ ...spec })
    setValidationError(null)
    setEditing(true)
  }

  const handleSave = async () => {
    if (!draftSpec) return
    const trimmed: DisciplineSpec = {
      trigger: draftSpec.trigger.trim(),
      implement: draftSpec.implement.trim(),
      exposureAndPosition: draftSpec.exposureAndPosition.trim(),
      intensityArc: draftSpec.intensityArc.trim(),
      lectureAngle: draftSpec.lectureAngle.trim(),
      aftermathState: draftSpec.aftermathState.trim(),
    }
    const location = (draftSpec.location ?? '').trim()
    const tone = (draftSpec.tone ?? '').trim()
    const turningPoint = (draftSpec.turningPoint ?? '').trim()
    if (location) trimmed.location = location
    if (tone) trimmed.tone = tone
    if (turningPoint) trimmed.turningPoint = turningPoint

    const invalid = FIELD_DEFS.some(def => {
      const value = trimmed[def.key]
      if (def.optional && (value === undefined || value === '')) return false
      const str = value ?? ''
      return str.length < def.minLength || str.length > def.maxLength
    })
    if (invalid) {
      setValidationError(t('disciplineSpecValidationError'))
      return
    }
    setValidationError(null)
    setSaving(true)
    try {
      const ok = await onSaveSpec(trimmed)
      if (ok) {
        setEditing(false)
        setDraftSpec(null)
      }
    } finally {
      setSaving(false)
    }
  }

  const handleClear = async () => {
    setSaving(true)
    try {
      const ok = await onSaveSpec(null)
      if (ok) {
        setEditing(false)
        setDraftSpec(null)
      }
    } finally {
      setSaving(false)
    }
  }

  return (
    <div
      className={`mt-2 rounded-lg border p-2.5 text-[11px] space-y-2 ${
        isNight
          ? 'border-amber-800/60 bg-amber-950/20 text-stone-200'
          : 'border-amber-200/90 bg-amber-50/60 text-stone-800'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 font-semibold">
          <ShieldAlert className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
          <span>{t('disciplineSpecTitle')}</span>
          {beat && (
            <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:text-amber-300">
              {t(`disciplineBeatLabel.${beat}`)}
            </span>
          )}
        </span>
        {spec && editable && !editing && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={disabled}
              onClick={startEdit}
              className="text-amber-700 hover:underline disabled:opacity-50 dark:text-amber-400"
            >
              {t('editDisciplineSpec')}
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() => void handleClear()}
              className="text-rose-700 hover:underline disabled:opacity-50 dark:text-rose-400"
            >
              {saving ? t('savingDisciplineSpec') : t('clearDisciplineSpec')}
            </button>
          </div>
        )}
      </div>

      {spec && !editing && (
        <dl className="grid grid-cols-1 gap-1 opacity-90">
          {FIELD_DEFS.filter(def => !def.optional || Boolean(spec[def.key]?.trim())).map(def => (
            <div key={def.key} className="leading-relaxed">
              <dt className="inline font-medium">{t(`disciplineSpecFields.${def.key}`)}：</dt>
              <dd className="inline break-words">{spec[def.key]}</dd>
            </div>
          ))}
        </dl>
      )}

      {spec && editing && draftSpec && (
        <div className="space-y-2 pt-1">
          {FIELD_DEFS.map(def => (
            <label key={def.key} className="block space-y-1">
              <span className="font-medium block">
                {t(`disciplineSpecFields.${def.key}`)}
                {def.optional && (
                  <span className="ml-1.5 text-[10px] font-normal opacity-70">
                    ({t('disciplineSpecOptionalHint')})
                  </span>
                )}
              </span>
              {def.multiline ? (
                <textarea
                  rows={2}
                  maxLength={def.maxLength}
                  value={draftSpec[def.key] ?? ''}
                  disabled={disabled}
                  onChange={e => setDraftSpec(prev => prev ? { ...prev, [def.key]: e.target.value } : prev)}
                  className={`w-full rounded border px-2 py-1 text-xs ${
                    isNight ? 'border-stone-700 bg-stone-900 text-stone-100' : 'border-stone-300 bg-white text-stone-900'
                  }`}
                />
              ) : (
                <input
                  type="text"
                  maxLength={def.maxLength}
                  value={draftSpec[def.key] ?? ''}
                  disabled={disabled}
                  onChange={e => setDraftSpec(prev => prev ? { ...prev, [def.key]: e.target.value } : prev)}
                  className={`w-full rounded border px-2 py-1 text-xs ${
                    isNight ? 'border-stone-700 bg-stone-900 text-stone-100' : 'border-stone-300 bg-white text-stone-900'
                  }`}
                />
              )}
            </label>
          ))}
          {validationError && <p role="alert" className="text-rose-600 dark:text-rose-400">{validationError}</p>}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              disabled={disabled}
              onClick={() => void handleSave()}
              className="rounded bg-amber-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-amber-500 disabled:opacity-50"
            >
              {saving ? t('savingDisciplineSpec') : t('saveDisciplineSpec')}
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() => {
                setEditing(false)
                setValidationError(null)
              }}
              className="rounded border border-stone-300 px-2.5 py-1 text-xs hover:bg-stone-100 disabled:opacity-50 dark:border-stone-700 dark:hover:bg-stone-800"
            >
              {t('cancel')}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
