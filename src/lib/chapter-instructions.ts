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
const HARD_CONSTRAINT_REASONING_PATTERN =
  /不要|不得|禁止|排除|只写|转向|改写|改道|改成|暂不|跳过|取消|免去|不写|改为|换个|不要再|except|never|must not|skip|cancel|instead of/i

export function needsCarefulReasoning(options: {
  refreshPlan?: boolean
  planRefreshPending?: boolean
  activeDirection?: string
}): boolean {
  if (options.refreshPlan || options.planRefreshPending) return true
  const text = options.activeDirection?.trim()
  return Boolean(text && HARD_CONSTRAINT_REASONING_PATTERN.test(text))
}

export function requestsChapterRemainder(text: string): boolean {
  return /(?:直到|直至|持续到|持續到|一直到)(?:本|这|這|首)?章(?:结束|結束|末|尾)|(?:本|这|這|首)章(?:余下|餘下|剩余|剩餘|后续|後續|接下来|接下來)|(?:剩余|剩餘|后续|後續)(?:几个|幾個)?(?:阶段|階段)(?:都|一律|全部)?|(?:through|until|to|for) (?:the )?(?:rest|remainder|end) of (?:this|the) (?:chapter|stages?)|(?:remaining|rest of the) (?:chapter|stages?)|(?:この章の(?:終わり|残り|最後まで)|章末まで|残りのステージ)/i.test(text)
}

export function requestsChapterPlanChange(text: string): boolean {
  if (!text.trim()) return false
  return /(?:改向|改为|改為|改成|改写|改寫|换为|換為|换成|換成|转入|轉入|转向|轉向|转而|轉而|转折|轉折|切换到|切換到|改走|颠覆|顛覆|推翻|重新安排|重新规划|重新規劃|instead|switch to|shift to|pivot to|change (?:the )?(?:plan|plot|direction)|override|方向転換|に切り替|に変更|路線変更)/i.test(text) ||
    /(?:意外|临时|臨時|半路|中途|插曲|打断|打斷|闯入|闖入|敲门|敲門|来访|來訪|突如其来|突如其來|突发|突發|出事|出了变故|出了變故|interrupt(?:s|ed|ing)?|burst(?:s|ed|ing)? in|unexpected(?:ly)?|割り込|中断|乱入)/i.test(text) ||
    /(?:跳过|跳過|略过|略過|省去|取消|免去|免除|作罢|作罷|叫停|打住|停手|拦住|攔住|阻止|推迟|推遲|延后|延後|暂缓|暫緩|暂不|暫不|先不|不打了|不罚了|不罰了|不用打了|不用罚了|别打了|別打了|别去|別去|不要再|不必再|不再去|提前(?:结束|結束|收束|收尾|完结|完結)|直接(?:结束|結束|收束|转入|轉入|进入|進入)|(?:余下|餘下|后续|後續|接下来|接下來)(?:几个|幾個)?(?:阶段|階段|部分)?(?:都|全部|一律)(?:只写|只寫|改|换|換|按|走|写|寫)|skip(?:ping)?|cancel(?:ing|led)?|defer(?:ring)?|postpone|call off|wrap up early|end (?:the chapter |things )?early|中止|スキップ|取りやめ|先送り|切り上げ)/i.test(text) ||
    /(?:留在|待在|待在原地|維持在|停留在|换到|換到|转移到|轉移到|转到|轉到|去往|前往|离开|離開|不去|不回|别回|別回|不要回|不写|不寫|别写|別寫|只写|只寫|专写|專寫|不再|不得|禁止).{0,24}(?:书房|書房|房间|房間|客厅|客廳|门外|門外|现场|現場|惩罚|懲罰|训诫|訓誡|体罚|體罰|剧情|情節|角色|人物|主角|出场|出場|屋|室|楼|樓|厅|廳|店|街|码头|碼頭|站|院|山|港|船|车|車|家|这里|這裏|原地)|stay (?:at|in|with)|remain (?:at|in)|switch location|\b(?:do not|don't|never) (?:go|return|leave|investigate|move|punish|spank|write|include)\b|(?:別の場所|移動|登場させない|書かない)/i.test(text)
}

/**
 * Determine if a resume supplement during Stage 2/3 represents a chapter-scope
 * change rather than a single-turn micro tweak like "本段...".
 */
export function isChapterScopeStageRedirect(text: string): boolean {
  if (!text.trim()) return false
  if (requestsChapterRemainder(text)) return true
  if (!requestsChapterPlanChange(text)) return false
  return !/(?:\b(?:this (?:segment|turn|stage)|for now)\b|本[段轮輪阶段階段]|这[一]?[段轮輪阶段階段]|這[一]?[段輪階段]|当前阶段|當前階段)/i.test(text)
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

const localizedDirectionMeta: Record<'zh' | 'zh-TW' | 'en' | 'ja', {
  headerDefault: string
  headerCont: string
  chapterContLabel: string
  labels: Record<InstructionSource['kind'], string>
}> = {
  zh: {
    headerDefault: '[作者有效创作指令]',
    headerCont: '[作者有效创作指令（同一范围内有冲突时，以更新的续写指令为准）]',
    chapterContLabel: '本章原定目标',
    labels: directionLabels,
  },
  'zh-TW': {
    headerDefault: '[作者有效創作指令]',
    headerCont: '[作者有效創作指令（同一範圍內有衝突時，以更新的續寫指令為準）]',
    chapterContLabel: '本章原定目標',
    labels: {
      premise: '故事背景',
      opening: '開場要求',
      chapter: '本章創作要求',
      continuation: '續寫指令',
      revision: '修訂要求',
      preferences: '作品偏好',
    },
  },
  en: {
    headerDefault: '[Active Author Writing Directions]',
    headerCont: '[Active Author Writing Directions (newer continuation instructions override conflicting ones in the same scope)]',
    chapterContLabel: 'Original Chapter Goal',
    labels: {
      premise: 'Story Premise',
      opening: 'Opening Requirement',
      chapter: 'Chapter Direction',
      continuation: 'Continuation Direction',
      revision: 'Revision Direction',
      preferences: 'Story Preferences',
    },
  },
  ja: {
    headerDefault: '【有効な執筆指示】',
    headerCont: '【有効な執筆指示（同一範囲で競合する場合は最新の書き継ぎ指示を優先）】',
    chapterContLabel: '本章の元の目標',
    labels: {
      premise: '物語の前提',
      opening: '導入の要件',
      chapter: '本章の執筆要件',
      continuation: '書き継ぎ指示',
      revision: '改稿要件',
      preferences: '作品の方針',
    },
  },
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
    locale?: string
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
  const loc = options?.locale === 'zh-TW' || options?.locale === 'en' || options?.locale === 'ja' ? options.locale : 'zh'
  const meta = localizedDirectionMeta[loc]
  const header = options?.mode === 'continuation' ? meta.headerCont : meta.headerDefault
  const lines = filtered.map(source => {
    const label = source.kind === 'chapter' && options?.mode === 'continuation'
      ? meta.chapterContLabel
      : meta.labels[source.kind]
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
