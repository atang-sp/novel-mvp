'use client'

import { useMemo } from 'react'
import { diffChars, type ChangeObject } from 'diff'

export type DiffTheme = 'paper' | 'eye' | 'night'

const THEME_STYLES = {
  paper: { removed: 'bg-red-100 text-red-800 line-through decoration-red-400/60', added: 'bg-emerald-100 text-emerald-900' },
  eye:   { removed: 'bg-red-100 text-red-800 line-through decoration-red-400/60', added: 'bg-emerald-100 text-emerald-900' },
  night: { removed: 'bg-red-950/50 text-red-300 line-through decoration-red-500/50', added: 'bg-emerald-950/50 text-emerald-200' },
} as const

const CONTEXT_LIMIT = 120
const MAX_CHARACTER_EDITS = 1000
const DIFF_TIMEOUT_MS = 50

type DiffPart = Pick<ChangeObject<string>, 'value' | 'added' | 'removed'> | { collapsed: true; value: string }

function collapseUnchanged(changes: ChangeObject<string>[]): DiffPart[] {
  return changes.map(change => {
    if (change.added || change.removed || change.value.length <= CONTEXT_LIMIT * 2 + 20) return change
    return { collapsed: true as const, value: change.value.slice(0, CONTEXT_LIMIT) + '\n…\n' + change.value.slice(-CONTEXT_LIMIT) }
  })
}

export default function InlineDiff({ before, after, theme = 'paper', className }: {
  before: string
  after: string
  theme?: DiffTheme
  className?: string
}) {
  const parts = useMemo<DiffPart[]>(() => {
    const changes = diffChars(before, after, { maxEditLength: MAX_CHARACTER_EDITS, timeout: DIFF_TIMEOUT_MS })
    if (changes) return collapseUnchanged(changes)
    return [
      { value: before, added: false, removed: true },
      { value: '\n\n', added: false, removed: false },
      { value: after, added: true, removed: false },
    ]
  }, [before, after])

  const styles = THEME_STYLES[theme]

  if (before === after) {
    return <p className={`whitespace-pre-wrap break-words text-sm leading-relaxed ${className ?? ''}`}>{before}</p>
  }

  return (
    <div className={`whitespace-pre-wrap break-words text-sm leading-relaxed ${className ?? ''}`}>
      {parts.map((part, i) => {
        if ('collapsed' in part) {
          return <span key={i} className="text-stone-400">{part.value}</span>
        }
        if (part.removed) {
          return <del key={i} className={styles.removed}>{part.value}</del>
        }
        if (part.added) {
          return <ins key={i} className={`${styles.added} no-underline`}>{part.value}</ins>
        }
        return <span key={i}>{part.value}</span>
      })}
    </div>
  )
}
