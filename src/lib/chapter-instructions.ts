import { diffChars } from 'diff'
import { z } from 'zod'

const offset = z.number().int().min(0).max(50000)
const rangeSchema = z.object({ start: offset, end: offset }).refine(range => range.start < range.end)
export type InstructionRange = z.infer<typeof rangeSchema>
export const instructionStateSchema = z.object({
  stage: z.object({ number: z.union([z.literal(1), z.literal(2), z.literal(3)]), offset }).optional(),
  splitFromChapterId: z.string().uuid().optional(),
  ranges: z.record(z.string().uuid(), rangeSchema.nullable()).optional(),
  revisions: z.array(z.object({
    id: z.string().uuid(), text: z.string().trim().min(1).max(4000), range: z.union([rangeSchema, z.literal('chapter'), z.null()]),
  })).max(100).optional(),
})

export type InstructionState = z.infer<typeof instructionStateSchema>
export type InstructionSource = {
  key: string
  kind: 'premise' | 'opening' | 'chapter' | 'continuation' | 'revision' | 'preferences'
  text: string
  range: InstructionRange | 'chapter' | null
}
export const stageMarker = /^MULTI_STAGE:([123]):(\d+)$/

export function stageProgress(prompt: string, state?: InstructionState | null): InstructionState['stage'] {
  const marker = prompt.match(stageMarker)
  return state?.stage ?? (marker ? { number: Number(marker[1]) as 1 | 2 | 3, offset: Number(marker[2]) } : undefined)
}

export function sameInstructionState(a?: InstructionState | null, b?: InstructionState | null) {
  const canonical = (state?: InstructionState | null) => {
    const parsed = instructionStateSchema.parse(state ?? {})
    if (parsed.ranges) parsed.ranges = Object.fromEntries(Object.entries(parsed.ranges).sort(([a], [b]) => a.localeCompare(b)))
    return JSON.stringify(parsed)
  }
  return canonical(a) === canonical(b)
}

type Edit = InstructionRange & { replacementLength: number }

function relocate(range: InstructionRange, edits: Edit[]): InstructionRange | null {
  let { start, end } = range
  for (const edit of edits) {
    const delta = edit.replacementLength - (edit.end - edit.start)
    if (edit.start === edit.end && (edit.start === range.start || edit.start === range.end)) return null
    if (edit.end <= range.start) { start += delta; end += delta }
    else if (edit.start >= range.end) continue
    else if (edit.start >= range.start && edit.end <= range.end) end += delta
    else return null
  }
  return start < end ? { start, end } : null
}

export function relocateInstructionState(state: InstructionState | null | undefined, before: string, after: string, edit?: Edit): InstructionState | undefined {
  if (!state || before === after) return state ?? undefined
  let edits: Edit[] | undefined = edit ? [edit] : undefined
  if (!edits) {
    const changes = diffChars(before, after, { timeout: 60 })
    if (changes) {
      edits = []
      let position = 0
      let pending: Edit | undefined
      for (const change of changes) {
        if (change.added || change.removed) {
          if (!pending) pending = { start: position, end: position, replacementLength: 0 }
          if (change.removed) { position += change.value.length; pending.end = position }
          else pending.replacementLength += change.value.length
        } else {
          if (pending) edits.push(pending)
          pending = undefined
          position += change.value.length
        }
      }
      if (pending) edits.push(pending)
    }
  }
  const move = (range: InstructionRange | null) => {
    if (!range || !edits) return null
    if (!edit) {
      const start = before.slice(range.start, Math.min(range.start + 24, range.end))
      const end = before.slice(Math.max(range.end - 24, range.start), range.end)
      for (const anchor of [start, end]) {
        if (anchor && before.indexOf(anchor) !== before.lastIndexOf(anchor) &&
          before.split(anchor).length !== after.split(anchor).length) return null
      }
    }
    return relocate(range, edits)
  }
  return {
    ...(state.stage && { stage: state.stage }),
    ...(state.splitFromChapterId && { splitFromChapterId: state.splitFromChapterId }),
    ...(state.ranges && { ranges: Object.fromEntries(Object.entries(state.ranges).map(([id, range]) => [id, move(range)])) }),
    ...(state.revisions && { revisions: state.revisions.map(revision => ({
      ...revision, range: revision.range === 'chapter' ? 'chapter' : move(revision.range),
    })) }),
  }
}

export function instructionsForPrompt(sources: InstructionSource[]) {
  return sources.map(({ key, kind, text, range }) => ({ key, kind, text, range }))
}

export function authorWritingDirections(sources: InstructionSource[]) {
  if (!sources.length) return ''
  return `[作者写法要求 / Author's writing directions]
Apply each direction within its range. Later, more specific author directions take precedence over conflicting writing directions in that range. Preserve established facts and independently track promises already due.
${JSON.stringify(instructionsForPrompt(sources))}`
}

const directionLabels: Record<InstructionSource['kind'], string> = {
  premise: '故事背景',
  opening: '开场要求',
  chapter: '本章创作要求',
  continuation: '续写指令',
  revision: '修订要求',
  preferences: '作品偏好',
}

/**
 * Format active author directions for prose generation/planning without raw JSON
 * or UTF-16 character offsets.
 */
export function formatWritingDirections(
  sources: InstructionSource[],
  options?: {
    mode?: 'chapter' | 'continuation' | 'refine' | 'passage'
    includePremise?: boolean
    excludeKinds?: InstructionSource['kind'][]
  },
): string {
  const excluded = new Set(options?.excludeKinds ?? [])
  const filtered = sources.filter(source => {
    if (!source.text.trim()) return false
    if (source.kind === 'premise' && !options?.includePremise) return false
    if (excluded.has(source.kind)) return false
    return true
  })
  if (!filtered.length) return ''
  const header = options?.mode === 'continuation'
    ? '[作者有效创作指令（若与最新续写指令冲突，以最新续写指令为准）]'
    : '[作者有效创作指令]'
  const lines = filtered.map(source => {
    const label = source.kind === 'chapter' && options?.mode === 'continuation'
      ? '本章原定目标'
      : directionLabels[source.kind]
    return `- 【${label}】${source.text.trim()}`
  })
  return `${header}\n${lines.join('\n')}`
}

/**
 * Select only active writing directions that still apply at or after the
 * current continuation breakpoint, omitting already-rendered premise/goal blocks
 * and already-completed historical continuation snippets.
 */
export function activeBreakpointDirections(
  sources: InstructionSource[],
  options: {
    hasProse: boolean
    existingLength: number
    currentRequestId: string
    originalChapterGoal?: string
    omitOpening?: boolean
    keepOpening?: boolean
  },
): InstructionSource[] {
  return sources.filter(source => {
    if (!source.text.trim()) return false
    if (source.key === options.currentRequestId) return false
    if (source.kind === 'premise' || source.kind === 'preferences' || source.kind === 'chapter') return false
    if (source.kind === 'opening') {
      if (options.omitOpening) return false
      if (options.hasProse && !options.keepOpening) return false
      return source.text.trim() !== (options.originalChapterGoal || '').trim()
    }
    if (!options.hasProse) return source.kind === 'revision'
    if (source.range === 'chapter') return true
    if (!source.range) return false
    return source.range.end > options.existingLength
  })
}

/**
 * Merge active chapter-level and continuation/revision instructions into a concise
 * numbered Chinese list for whole-chapter refinement prompts.
 */
export function mergeChapterInstructionsText(
  sources: InstructionSource[],
  options?: { includeKinds?: InstructionSource['kind'][] },
): string {
  const allowed = new Set<InstructionSource['kind']>(
    options?.includeKinds ?? ['opening', 'chapter', 'continuation', 'revision'],
  )
  const seen = new Set<string>()
  const entries: { kind: InstructionSource['kind']; text: string }[] = []
  for (const source of sources) {
    if (!allowed.has(source.kind)) continue
    const trimmed = source.text.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    entries.push({ kind: source.kind, text: trimmed })
  }
  if (!entries.length) return ''
  return entries
    .map((entry, index) => `${index + 1}. 【${directionLabels[entry.kind]}】${entry.text}`)
    .join('\n')
}

export function storyInstructionSources(premise: string, settings: Record<string, unknown>, sequence: number): InstructionSource[] {
  const openingHeader = /(?:^|\n)\[(?:开场要求|開場要求|Opening Instruction)\][ \t]*(?:\n|$)/
  const header = openingHeader.exec(premise)
  const background = header ? premise.slice(0, header.index) : premise
  const recoveredOpening = header ? premise.slice(header.index + header[0].length) : ''
  const opening = sequence === 1
    ? typeof settings.opening === 'string' && settings.opening.trim() ? settings.opening : recoveredOpening
    : ''
  return [
    chapterDirection('premise', 'premise', background),
    chapterDirection('opening', 'opening', opening),
  ].flatMap(source => source ? [source] : [])
}

export function chapterDirection(key: string, kind: InstructionSource['kind'], text: string | undefined, range: InstructionSource['range'] = 'chapter'): InstructionSource | undefined {
  if (text?.trim()) return { key, kind, text, range }
}
