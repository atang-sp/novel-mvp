import type { SerialState, SerialDelta, WorldRule, Evidence } from './serial-continuity-schema'

export function exactSourceQuote(source: string, quote: string): string | null {
  if (source.includes(quote)) return quote
  const letters = /[\p{L}\p{N}]/u
  const compact = (value: string) => [...value].filter(char => letters.test(char)).join('')
  const chars = [...source]
  const kept: string[] = []
  const positions: number[] = []
  for (let index = 0; index < chars.length; index++) if (letters.test(chars[index])) { kept.push(chars[index]); positions.push(index) }
  const haystack = kept.join('')
  const locate = (candidate: string) => {
    const sought = compact(candidate)
    if (sought.length < 8) return null
    const start = haystack.indexOf(sought)
    if (start < 0 || haystack.indexOf(sought, start + 1) >= 0) return null
    return chars.slice(positions[start], positions[start + sought.length - 1] + 1).join('')
  }
  const whole = locate(quote)
  if (whole) return whole
  const clauses = quote.split(/[。！？!?；;]/)
  for (let index = 0; index < quote.length; index++) {
    if (/[，,：""]/.test(quote[index])) clauses.push(quote.slice(index + 1))
  }
  clauses.sort((left, right) => compact(right).length - compact(left).length)
  for (const clause of clauses) if (compact(clause).length >= 12) {
    const match = locate(clause)
    if (match) return match
  }
  return null
}

export function canonicalizeSerialDelta(delta: SerialDelta, chapter: number, content: string): SerialDelta {
  const result = structuredClone(delta)
  const canonicalize = (item?: Evidence) => {
    if (item?.chapter === chapter) item.quote = exactSourceQuote(content, item.quote) || item.quote
  }
  for (const item of [...result.characters, ...result.facts, ...result.timeline, ...result.promises, ...result.unresolved]) {
    canonicalize(item.evidence)
    if ('resolvedBy' in item) canonicalize(item.resolvedBy)
  }
  canonicalize(result.localArcResolvedBy || undefined)
  for (const item of result.resolvedThreads || []) canonicalize(item.resolvedBy)
  for (const item of result.worldRules || []) canonicalize(item.evidence)
  return result
}

export function discardUnsupportedDelta(delta: SerialDelta, previous: SerialState, chapter: number, content: string): SerialDelta {
  const supported = (source?: Evidence) => !!source && source.chapter === chapter && content.includes(source.quote)
  const oldPromises = new Set(previous.promises.map(item => item.id))
  const oldRuleIds = new Set(previous.worldRules.map(r => r.id))
  return {
    ...delta,
    characters: delta.characters.filter(item => supported(item.evidence)),
    facts: delta.facts.filter(item => supported(item.evidence)),
    timeline: delta.timeline.filter(item => supported(item.evidence)),
    unresolved: delta.unresolved.filter(item => supported(item.evidence)),
    promises: delta.promises.filter(item =>
      (oldPromises.has(item.id) || supported(item.evidence)) && (!item.resolvedBy || supported(item.resolvedBy))),
    resolvedThreads: delta.resolvedThreads.filter(item => supported(item.resolvedBy)),
    localArcResolvedBy: delta.localArcResolvedBy && !supported(delta.localArcResolvedBy) ? null : delta.localArcResolvedBy,
    worldRules: (delta.worldRules ?? []).filter(r => oldRuleIds.has(r.id) || r.source === 'premise' || supported(r.evidence)),
  }
}

export function mergeWorldRules(existing: WorldRule[], incoming: WorldRule[]): WorldRule[] {
  const map = new Map(existing.map(r => [r.id, r]))
  for (const r of incoming) {
    const old = map.get(r.id)
    if (old && old.source === 'premise') continue
    map.set(r.id, r)
  }
  return [...map.values()].slice(0, 20)
}

export function applySerialDelta(previous: SerialState, delta: SerialDelta): SerialState {
  const resolvedThreads = delta.resolvedThreads.map(item => {
    const old = previous.unresolved.find(point => point.key === item.key)
    if (!old) throw new Error(`Cannot resolve unknown thread: ${item.key}`)
    return { key: item.key, value: old.value, openedBy: old.evidence, resolvedBy: item.resolvedBy }
  })
  return {
    ...previous,
    characters: delta.characters,
    facts: delta.facts,
    timeline: delta.timeline,
    promises: delta.promises,
    unresolved: delta.unresolved,
    resolvedThreads: [...previous.resolvedThreads, ...resolvedThreads],
    chapterPlans: [...previous.chapterPlans, ...delta.futurePlans.filter(plan =>
      !previous.chapterPlans.some(existing => existing.chapter === plan.chapter))],
    localArc: { ...previous.localArc, ...(delta.localArcResolvedBy ? { resolvedBy: delta.localArcResolvedBy } : {}) },
    worldRules: mergeWorldRules(previous.worldRules, delta.worldRules ?? []),
  }
}

export function parseJsonObject(raw: string): unknown {
  const text = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  try {
    return JSON.parse(text)
  } catch (error) {
    const match = raw.match(/\{[\s\S]*\}|\[[\s\S]*\]/)
    if (match) {
      try {
        return JSON.parse(match[0])
      } catch {
        throw error
      }
    }
    throw error
  }
}

export function tryRepairJson(raw: string): unknown | null {
  let text = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  const match = text.match(/\{[\s\S]*\}/)
  if (match) text = match[0]
  else return null

  text = text.replace(/,(\s*[}\]])/g, '$1')
  try { return JSON.parse(text) } catch { /* continue */ }

  for (let i = text.length - 1; i > text.length - 200 && i > 0; i--) {
    const candidate = text.slice(0, i)
    const open = (candidate.match(/\{/g) || []).length
    const close = (candidate.match(/\}/g) || []).length
    if (open > close) {
      const patched = candidate + '}'.repeat(open - close)
      try { return JSON.parse(patched) } catch { /* continue */ }
    }
  }

  return null
}

export function normalizeSerialDeltaShape(raw: unknown, chapter: number): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw
  const result = { ...raw } as Record<string, unknown>
  for (const key of ['characters', 'facts', 'timeline', 'promises', 'unresolved', 'resolvedThreads', 'futurePlans', 'worldRules']) {
    const value = result[key]
    if (value == null || (typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0)) result[key] = []
    else if (!Array.isArray(value)) result[key] = [value]
  }
  const hasEvidence = (item: unknown): boolean =>
    !!item && typeof item === 'object' && 'evidence' in item &&
    !!item.evidence && typeof item.evidence === 'object' &&
    'chapter' in item.evidence && 'quote' in item.evidence
  for (const key of ['characters', 'facts', 'timeline', 'unresolved']) {
    const arr = result[key]
    if (Array.isArray(arr)) result[key] = arr.filter(hasEvidence)
  }
  const resolutionEvidence = (value: unknown) => {
    if (typeof value !== 'string') return value
    const quote = value.trim()
    return quote.length > 0 && quote.length <= 300 ? { chapter, quote } : value
  }
  const normalizeResolution = (item: unknown) => {
    if (!item || typeof item !== 'object' || !('resolvedBy' in item)) return item
    const { resolvedBy, ...rest } = item
    return { ...rest, resolvedBy: resolutionEvidence(resolvedBy) }
  }
  if (Array.isArray(result.promises)) result.promises = result.promises.filter(hasEvidence).map(item =>
    normalizeResolution(item.resolvedBy === null ? { ...item, resolvedBy: undefined } : item))
  if (Array.isArray(result.resolvedThreads)) result.resolvedThreads = result.resolvedThreads.map(normalizeResolution)
  result.localArcResolvedBy = resolutionEvidence(result.localArcResolvedBy)
  return result
}
