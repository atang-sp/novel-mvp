export type ContextSection = {
  label: string
  content: string
  priority: number
}

export type MeasuredSection = ContextSection & { chars: number }

export type ContextMeasurement = {
  sections: MeasuredSection[]
  totalChars: number
}

export function measureContextSections(sections: ContextSection[]): ContextMeasurement {
  const measured = sections.map(s => ({ ...s, chars: s.content.length }))
  return { sections: measured, totalChars: measured.reduce((n, s) => n + s.chars, 0) }
}

/** Trim lower-priority sections until totalChars fits within charBudget.
 *  Higher priority numbers are trimmed first. Within the same priority,
 *  the longest section is trimmed first. Sections with priority 1 are
 *  never trimmed. */
export function enforceContextBudget(
  sections: ContextSection[],
  charBudget: number,
): { sections: ContextSection[]; dropped: string[]; totalChars: number } {
  const measured = sections.map(s => ({ ...s, chars: s.content.length }))
  let total = measured.reduce((n, s) => n + s.chars, 0)
  const dropped: string[] = []

  if (total <= charBudget) return { sections, dropped, totalChars: total }

  const trimmable = measured
    .filter(s => s.priority > 1)
    .sort((a, b) => b.priority - a.priority || b.chars - a.chars)

  for (const target of trimmable) {
    if (total <= charBudget) break
    const excess = total - charBudget
    if (target.chars <= excess) {
      total -= target.chars
      target.content = ''
      target.chars = 0
      dropped.push(target.label)
    } else {
      target.content = target.content.slice(0, target.chars - excess)
      total -= excess
      target.chars = target.content.length
    }
  }

  return {
    sections: measured.map(({ label, content, priority }) => ({ label, content, priority })),
    dropped,
    totalChars: total,
  }
}
