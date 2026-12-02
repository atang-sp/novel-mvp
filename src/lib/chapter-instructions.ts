import { diffChars } from 'diff'
import { z } from 'zod'
import { proseParagraphSpans } from './prose-paragraphs'

const offset = z.number().int().min(0).max(50000)
const rangeSchema = z.object({ start: offset, end: offset }).refine(range => range.start < range.end)
export type InstructionRange = z.infer<typeof rangeSchema>
export const instructionStateSchema = z.object({
  stage: z.object({ number: z.union([z.literal(1), z.literal(2), z.literal(3)]), offset }).optional(),
  splitFromChapterId: z.string().uuid().optional(),
  chapterGoalCleared: z.literal(true).optional(),
  planRefreshPending: z.literal(true).optional(),
  ranges: z.record(z.union([z.string().uuid(), z.string().regex(/^legacy:\d+$/)]), rangeSchema.nullable()).optional(),
  continuationThroughEnd: z.array(z.string().uuid()).optional(),
  unfinishedContinuation: z.string().uuid().optional(),
  revisions: z.array(z.object({
    id: z.string().uuid(), text: z.string().trim().min(1).max(4000), range: z.union([rangeSchema, z.literal('chapter'), z.null()]),
  })).max(100).optional(),
})

export type InstructionState = z.infer<typeof instructionStateSchema>
export function requestsChapterRemainder(text: string): boolean {
  return /(?:直到|直至|持续到|持續到|一直到)(?:本|这|這)?章(?:结束|結束|末|尾)|(?:本|这|這)章(?:余下|餘下|剩余|剩餘)|(?:through|until|to) (?:the )?end of (?:this|the) chapter|(?:rest|remainder) of (?:this|the) chapter|(?:この章の終わり|章末)まで/i.test(text)
}

export function requestsChapterPlanChange(text: string): boolean {
  return /(?:改向|改为|改為|改成|转入|轉入|转向|轉向|切换到|切換到|改走|instead|switch to|shift to|turn the plot|方向転換|に切り替|に変更)/i.test(text) ||
    /(?:留在|待在|待在原地|維持在|停留在|stay (?:at|in|with)|remain (?:at|in)).{0,36}(?:只写|只寫|只做|专写|專寫|only (?:write|cover|focus))|(?:别|別|不要|不必|不再|不得|禁止)(?:再|继续|繼續)?(?:去|前往|转往|轉往|转到|轉到|调查|調查|离开|離開)|\b(?:do not|don't|never) (?:go|leave|investigate|move)\b/i.test(text)
}

export type InstructionSource = {
  key: string
  kind: 'premise' | 'opening' | 'chapter' | 'continuation' | 'revision' | 'preferences'
  text: string
  range: InstructionRange | 'chapter' | null
  activeAtBreakpoint?: boolean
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
  let stage = state.stage
  if (stage) {
    const boundary = stage.offset
    if (edits && !edits.some(edit => edit.start < boundary && boundary < edit.end)) {
      const shift = edits.filter(edit => edit.end <= boundary)
        .reduce((sum, edit) => sum + edit.replacementLength - (edit.end - edit.start), 0)
      stage = { ...stage, offset: boundary + shift }
    } else stage = undefined
  }
  return {
    ...state,
    ...(state.stage && { stage }),
    ...(state.ranges && { ranges: Object.fromEntries(Object.entries(state.ranges).map(([id, range]) => [
      id, move(range && state.continuationThroughEnd?.includes(id) ? { ...range, end: before.length } : range),
    ])) }),
    ...(state.revisions && { revisions: state.revisions.map(revision => ({
      ...revision, range: revision.range === 'chapter' ? 'chapter' : move(revision.range),
    })) }),
  }
}

export function recordContinuationOutput(
  state: InstructionState | null | undefined,
  range: InstructionRange,
  direction?: { id: string; throughEnd: boolean },
): InstructionState | undefined {
  const writtenState = state?.planRefreshPending ? { ...state, planRefreshPending: undefined } : state
  const id = direction?.id ?? state?.unfinishedContinuation
  if (!id) return writtenState ?? undefined
  const previous = state?.ranges?.[id]
  const nextRange = direction ? range : previous && { start: previous.start, end: range.end }
  return {
    ...writtenState,
    ranges: { ...state?.ranges, [id]: nextRange ?? null },
    unfinishedContinuation: id,
    ...(direction?.throughEnd && { continuationThroughEnd: [...state?.continuationThroughEnd ?? [], id] }),
  }
}

export function finishContinuation(state?: InstructionState): InstructionState | undefined {
  if (!state?.unfinishedContinuation) return state
  return { ...state, unfinishedContinuation: undefined }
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
    ? '[作者有效创作指令（同一范围内有冲突时，以更新的续写指令为准）]'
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
    if (source.activeAtBreakpoint) return true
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
  options?: { includeKinds?: InstructionSource['kind'][]; prose?: string },
): string {
  const allowed = new Set<InstructionSource['kind']>(
    options?.includeKinds ?? ['opening', 'chapter', 'continuation', 'revision'],
  )
  const seen = new Set<string>()
  const entries: { kind: InstructionSource['kind']; text: string; scope: string }[] = []
  const spans = options?.prose === undefined ? [] : proseParagraphSpans(options.prose)
  const prose = options?.prose
  for (const source of sources) {
    if (!allowed.has(source.kind)) continue
    const trimmed = source.text.trim()
    const range = source.range
    let scope = ''
    if (prose !== undefined && range !== 'chapter') {
      const first = range && spans.findIndex(span => span.start < range.end && range.start < span.end)
      const last = range && spans.findLastIndex(span => span.start < range.end && range.start < span.end)
      if (range && first !== null && first >= 0 && last !== null && last >= 0) {
        scope = first === last ? `原文 [P${first + 1}]` : `原文 [P${first + 1}] 至 [P${last + 1}]`
        if (range.start > spans[first].start) scope += `，从「${prose.slice(range.start, Math.min(range.end, range.start + 24)).trim()}」起`
        if (range.end < spans[last].end) scope += `，到「${prose.slice(Math.max(range.start, range.end - 24), range.end).trim()}」止`
        scope = `（仅适用于${scope}）`
      } else scope = '（适用范围待确认，仅作历史参考）'
    }
    const key = trimmed + '\n' + scope
    if (!trimmed || seen.has(key)) continue
    seen.add(key)
    entries.push({ kind: source.kind, text: trimmed, scope })
  }
  if (!entries.length) return ''
  return entries
    .map((entry, index) => `${index + 1}. 【${directionLabels[entry.kind]}】${entry.text}${entry.scope}`)
    .join('\n')
}

const legacyOpeningLine = /^(?:请基于以下标签组合，为小说创作第一章：|請基於以下標籤組合，為小說創作第一章：|Based on the following tag combination, write the first chapter of the novel:|以下のタグの組み合わせに基づき、小説の第一章を執筆してください：|请直接根据上述设定与元素，生成开场情节与对话，不需拘泥于特定的开场场景，让剧情自然展开。|請直接根據上述設定與元素，生成開場情節與對話，不需拘泥於特定的開場場景，讓劇情自然展開。|Please generate the opening plot and dialogue directly based on the above settings and elements\. Do not stick to a fixed opening scene; let the story unfold naturally\.|上記の設定と要素に基づいて、直接オープニングのプロットと会話を生成してください。特定のオープニングシーンにこだわる必要はなく、自然に展開させてください。)$/

export function storyInstructionSources(premise: string, settings: Record<string, unknown>, sequence: number): InstructionSource[] {
  const openingHeader = /(?:^|\n)\[(?:开场要求|開場要求|Opening Instruction)\][ \t]*(?:\n|$)/
  const header = openingHeader.exec(premise)
  const afterOpeningHeader = header ? premise.slice(header.index + header[0].length) : ''
  const stageHeader = /(?:^|\n)\[(?:当前阶段主线补充|目前階段主線補充|Current Stage-Arc Update|現在フェーズの本筋補足)\][ \t]*(?:\n|$)/
  const stage = stageHeader.exec(afterOpeningHeader)
  const recoveredOpening = stage ? afterOpeningHeader.slice(0, stage.index) : afterOpeningHeader
  const background = [
    header ? premise.slice(0, header.index) : premise,
    stage ? afterOpeningHeader.slice(stage.index).trim() : '',
  ].filter(Boolean).join('\n\n')
  const opening = sequence === 1
    ? header ? recoveredOpening : typeof settings.opening === 'string' ? settings.opening : ''
    : ''
  return [
    chapterDirection('premise', 'premise', sequence === 1 ? background
      : background.split('\n').filter(line => !legacyOpeningLine.test(line.trim())).join('\n')),
    chapterDirection('opening', 'opening', opening),
  ].flatMap(source => source ? [source] : [])
}

export function chapterDirection(key: string, kind: InstructionSource['kind'], text: string | undefined, range: InstructionSource['range'] = 'chapter'): InstructionSource | undefined {
  if (text?.trim()) return { key, kind, text, range }
}
