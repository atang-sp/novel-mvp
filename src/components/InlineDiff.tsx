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

function collapseUnchanged(changes: ChangeObject<string>[]): (ChangeObject<string> | { collapsed: true; value: string })[] {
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
  const parts = useMemo(() => {
    const raw = diffChars(before, after)
    return collapseUnchanged(raw)
  }, [before, after])

  const styles = THEME_STYLES[theme]

  if (before === after) {
    return <p className={`whitespace-pre-wrap text-sm leading-relaxed ${className ?? ''}`}>{before}</p>
  }

  return (
    <div className={`whitespace-pre-wrap text-sm leading-relaxed ${className ?? ''}`}>
      {parts.map((part, i) => {
        if ('collapsed' in part) {
          return <span key={i} className="text-stone-400">{part.value}</span>
        }
        if (part.removed) {
          return <span key={i} className={styles.removed}>{part.value}</span>
        }
        if (part.added) {
          return <span key={i} className={styles.added}>{part.value}</span>
        }
        return <span key={i}>{part.value}</span>
      })}
    </div>
  )
}
