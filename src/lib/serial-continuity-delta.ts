import { normalizeVernacularDisciplineText } from './prose-rules'
import type {
  DisciplineLogEntry,
  DisciplineSpec,
  Evidence,
  HouseRuleEntry,
  HouseRuleViolation,
  InjuryEntry,
  PendingPunishmentEntry,
  RelationshipEntry,
  SerialDelta,
  SerialState,
  WorldRule,
} from './serial-continuity-schema'

/** Replace formal buttocks/undress euphemisms across all disciplineSpec fields (6 required + optional scene-card extras). */
export function sanitizeDisciplineSpec(spec: DisciplineSpec): DisciplineSpec {
  return {
    trigger: normalizeVernacularDisciplineText(spec.trigger),
    implement: normalizeVernacularDisciplineText(spec.implement),
    exposureAndPosition: normalizeVernacularDisciplineText(spec.exposureAndPosition),
    intensityArc: normalizeVernacularDisciplineText(spec.intensityArc),
    lectureAngle: normalizeVernacularDisciplineText(spec.lectureAngle),
    aftermathState: normalizeVernacularDisciplineText(spec.aftermathState),
    ...(spec.location ? { location: normalizeVernacularDisciplineText(spec.location) } : {}),
    ...(spec.tone ? { tone: normalizeVernacularDisciplineText(spec.tone) } : {}),
    ...(spec.turningPoint ? { turningPoint: normalizeVernacularDisciplineText(spec.turningPoint) } : {}),
  }
}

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
  for (const item of result.disciplineLog || []) canonicalize(item.evidence)
  for (const item of result.injuries || []) {
    canonicalize(item.evidence)
    canonicalize(item.healedBy)
  }
  for (const item of result.houseRules || []) {
    canonicalize(item.evidence)
    for (const v of item.violations || []) canonicalize(v.evidence)
  }
  for (const item of result.pendingPunishments || []) {
    canonicalize(item.evidence)
    canonicalize(item.resolvedBy)
  }
  for (const item of result.relationships || []) canonicalize(item.lastShift)
  return result
}

export function discardUnsupportedDelta(delta: SerialDelta, previous: SerialState, chapter: number, content: string): SerialDelta {
  const supported = (source?: Evidence) => !!source && source.chapter === chapter && content.includes(source.quote)
  const oldPromises = new Set(previous.promises.map(item => item.id))
  const oldRuleIds = new Set(previous.worldRules.map(r => r.id))
  const oldInjuryIds = new Set((previous.injuries ?? []).map(item => item.id))
  const oldHouseRuleIds = new Set((previous.houseRules ?? []).map(item => item.id))
  const oldHouseRuleViolations = new Set(
    (previous.houseRules ?? []).flatMap(r => r.violations.map(v => `${r.id}::${v.chapter}::${v.evidence.quote}`)),
  )
  const oldPendingIds = new Set((previous.pendingPunishments ?? []).map(item => item.id))

  const houseRules = (delta.houseRules ?? []).flatMap(item => {
    const isOld = oldHouseRuleIds.has(item.id)
    if (!isOld && !supported(item.evidence)) return []
    const violations = (item.violations ?? []).filter(v =>
      oldHouseRuleViolations.has(`${item.id}::${v.chapter}::${v.evidence.quote}`) || supported(v.evidence),
    )
    if (isOld && !supported(item.evidence) && violations.length === 0) return []
    return [{ ...item, violations }]
  })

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
    disciplineLog: (delta.disciplineLog ?? []).filter(item => supported(item.evidence)),
    injuries: (delta.injuries ?? []).filter(item =>
      (oldInjuryIds.has(item.id) || supported(item.evidence)) && (!item.healedBy || supported(item.healedBy))),
    houseRules,
    pendingPunishments: (delta.pendingPunishments ?? []).filter(item =>
      (oldPendingIds.has(item.id) || supported(item.evidence)) && (!item.resolvedBy || supported(item.resolvedBy))),
    relationships: (delta.relationships ?? []).filter(item => supported(item.lastShift)),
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

export function mergeDisciplineLog(existing: DisciplineLogEntry[], incoming: DisciplineLogEntry[]): DisciplineLogEntry[] {
  const map = new Map(existing.map(item => [item.id, item]))
  for (const item of incoming) {
    map.set(item.id, item)
  }
  const merged = [...map.values()]
  return merged.length > 200 ? merged.slice(-200) : merged
}

export function mergeInjuries(existing: InjuryEntry[], incoming: InjuryEntry[]): InjuryEntry[] {
  const map = new Map(existing.map(item => [item.id, item]))
  for (const item of incoming) {
    const old = map.get(item.id)
    if (!old) {
      map.set(item.id, item)
      continue
    }
    // Once healedBy is set, the injury stays closed and cannot be reopened.
    if (old.healedBy) continue
    map.set(item.id, {
      ...old,
      ...item,
      sinceChapter: old.sinceChapter,
      evidence: old.evidence,
      healedBy: item.healedBy ?? old.healedBy,
    })
  }
  return [...map.values()]
}

function dedupeViolations(existing: HouseRuleViolation[], incoming: HouseRuleViolation[]): HouseRuleViolation[] {
  const seen = new Set<string>()
  const result: HouseRuleViolation[] = []
  for (const v of [...existing, ...incoming]) {
    const key = `${v.chapter}::${v.evidence.quote}`
    if (seen.has(key)) continue
    seen.add(key)
    result.push(v)
  }
  return result
}

export function mergeHouseRules(existing: HouseRuleEntry[], incoming: HouseRuleEntry[]): HouseRuleEntry[] {
  const map = new Map(existing.map(item => [item.id, item]))
  for (const item of incoming) {
    const old = map.get(item.id)
    if (!old) {
      map.set(item.id, { ...item, violations: dedupeViolations([], item.violations ?? []) })
      continue
    }
    map.set(item.id, {
      ...old,
      setBy: item.setBy ?? old.setBy,
      escalation: item.escalation ?? old.escalation,
      violations: dedupeViolations(old.violations ?? [], item.violations ?? []),
    })
  }
  return [...map.values()]
}

export function mergePendingPunishments(existing: PendingPunishmentEntry[], incoming: PendingPunishmentEntry[]): PendingPunishmentEntry[] {
  const map = new Map(existing.map(item => [item.id, item]))
  for (const item of incoming) {
    const old = map.get(item.id)
    if (!old) {
      map.set(item.id, item)
      continue
    }
    // Once resolvedBy is set, the pending debt stays closed.
    if (old.resolvedBy) continue
    map.set(item.id, {
      ...old,
      ...item,
      evidence: old.evidence,
      resolvedBy: item.resolvedBy ?? old.resolvedBy,
    })
  }
  return [...map.values()]
}

export function mergeRelationships(existing: RelationshipEntry[], incoming: RelationshipEntry[]): RelationshipEntry[] {
  const map = new Map(existing.map(item => [item.id, item]))
  for (const item of incoming) {
    map.set(item.id, item)
  }
  return [...map.values()]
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
    disciplineLog: mergeDisciplineLog(previous.disciplineLog ?? [], delta.disciplineLog ?? []),
    injuries: mergeInjuries(previous.injuries ?? [], delta.injuries ?? []),
    houseRules: mergeHouseRules(previous.houseRules ?? [], delta.houseRules ?? []),
    pendingPunishments: mergePendingPunishments(previous.pendingPunishments ?? [], delta.pendingPunishments ?? []),
    relationships: mergeRelationships(previous.relationships ?? [], delta.relationships ?? []),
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

function coercePositiveInt(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isInteger(value) && value > 0) return value
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (/^\d+$/.test(trimmed)) {
      const parsed = Number(trimmed)
      if (Number.isInteger(parsed) && parsed > 0) return parsed
    }
  }
  return fallback
}

function optionalPositiveInt(value: unknown): number | undefined {
  if (value == null || value === '') return undefined
  if (typeof value === 'number' && Number.isInteger(value) && value > 0) return value
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (/^\d+$/.test(trimmed)) {
      const parsed = Number(trimmed)
      if (Number.isInteger(parsed) && parsed > 0) return parsed
    }
  }
  return undefined
}

function coerceOptionalBoolean(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value
  if (typeof value === 'string') {
    const lower = value.trim().toLowerCase()
    if (lower === 'true') return true
    if (lower === 'false') return false
  }
  return undefined
}

function normalizeDisciplineSeverity(value: unknown): 'light' | 'medium' | 'heavy' | 'severe' {
  if (typeof value === 'string') {
    const raw = value.trim().toLowerCase()
    if (raw === 'light' || raw === 'medium' || raw === 'heavy' || raw === 'severe') return raw
    if (/^(?:轻|轻度|轻微)$/u.test(raw)) return 'light'
    if (/^(?:中|中度|中等)$/u.test(raw)) return 'medium'
    if (/^(?:重|重度)$/u.test(raw)) return 'heavy'
    if (/^(?:严厉|极重|加重|特重)$/u.test(raw)) return 'severe'
  }
  return 'medium'
}

function stripEmptyOptionalStrings(rec: Record<string, unknown>, fields: readonly string[]): Record<string, unknown> {
  const next = { ...rec }
  for (const field of fields) {
    if (typeof next[field] !== 'string' || next[field].trim() === '') {
      delete next[field]
    }
  }
  return next
}

function normalizeTrustScore(value: unknown): number | undefined {
  if (value == null || value === '') return undefined
  const num = typeof value === 'number' ? value : typeof value === 'string' ? Number(value.trim()) : Number.NaN
  if (!Number.isFinite(num)) return undefined
  return Math.min(10, Math.max(0, num))
}

export function normalizeSerialDeltaShape(raw: unknown, chapter: number): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw
  const result = { ...raw } as Record<string, unknown>
  for (const key of [
    'characters', 'facts', 'timeline', 'promises', 'unresolved', 'resolvedThreads', 'futurePlans', 'worldRules',
    'disciplineLog', 'injuries', 'houseRules', 'pendingPunishments', 'relationships',
  ]) {
    const value = result[key]
    if (value == null || (typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0)) result[key] = []
    else if (!Array.isArray(value)) result[key] = [value]
  }
  const hasEvidenceField = (field: string) => (item: unknown): boolean => {
    if (!item || typeof item !== 'object') return false
    const ev = (item as Record<string, unknown>)[field]
    return !!ev && typeof ev === 'object' && 'chapter' in ev && 'quote' in ev
  }
  const hasEvidence = hasEvidenceField('evidence')
  const hasLastShift = hasEvidenceField('lastShift')
  for (const key of ['characters', 'facts', 'timeline', 'unresolved']) {
    const arr = result[key]
    if (Array.isArray(arr)) result[key] = arr.filter(hasEvidence)
  }
  const resolutionEvidence = (value: unknown) => {
    if (value === null || value === undefined) return undefined
    if (typeof value === 'string') {
      const quote = value.trim()
      return quote.length > 0 && quote.length <= 300 ? { chapter, quote } : undefined
    }
    if (typeof value === 'object' && !Array.isArray(value)) {
      const ev = value as Record<string, unknown>
      if (typeof ev.quote === 'string' && ev.quote.trim().length > 0) {
        return {
          chapter: coercePositiveInt(ev.chapter, chapter),
          quote: ev.quote.trim().slice(0, 300),
        }
      }
    }
    return undefined
  }
  const normalizeResolution = (item: unknown) => {
    if (!item || typeof item !== 'object' || !('resolvedBy' in item)) return item
    const { resolvedBy, ...rest } = item as Record<string, unknown>
    return { ...rest, resolvedBy: resolutionEvidence(resolvedBy) }
  }
  if (Array.isArray(result.promises)) {
    result.promises = result.promises.filter(hasEvidence).map(item =>
      normalizeResolution((item as Record<string, unknown>).resolvedBy === null ? { ...(item as Record<string, unknown>), resolvedBy: undefined } : item))
  }
  if (Array.isArray(result.resolvedThreads)) {
    result.resolvedThreads = result.resolvedThreads.flatMap(item => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return []
      const rec = item as Record<string, unknown>
      const rawKey = typeof rec.key === 'string' && rec.key.trim()
        ? rec.key.trim()
        : typeof rec.id === 'string' && rec.id.trim()
          ? rec.id.trim()
          : typeof rec.thread === 'string' && rec.thread.trim()
            ? rec.thread.trim()
            : ''
      const resolvedBy = resolutionEvidence(rec.resolvedBy !== undefined ? rec.resolvedBy : rec.evidence)
      if (!rawKey || !resolvedBy) return []
      return [{ key: rawKey, resolvedBy }]
    })
  }
  if (Array.isArray(result.disciplineLog)) {
    result.disciplineLog = result.disciplineLog.filter(hasEvidence).map(item => {
      const rec = stripEmptyOptionalStrings(item as Record<string, unknown>, [
        'implement', 'position', 'location', 'lectureAngle', 'structure', 'aftercare',
      ])
      const interrupted = coerceOptionalBoolean(rec.interrupted)
      if (interrupted === undefined) delete rec.interrupted
      else rec.interrupted = interrupted
      return {
        ...rec,
        chapter: coercePositiveInt(rec.chapter, chapter),
        severity: normalizeDisciplineSeverity(rec.severity),
        ...(typeof rec.position === 'string' ? { position: normalizeVernacularDisciplineText(rec.position) } : {}),
        witnesses: Array.isArray(rec.witnesses) ? rec.witnesses.filter((w): w is string => typeof w === 'string' && w.trim().length > 0) : [],
      }
    })
  }
  if (Array.isArray(result.injuries)) {
    result.injuries = result.injuries.filter(hasEvidence).map(item => {
      const rec = { ...(item as Record<string, unknown>) }
      const expectedHealChapter = optionalPositiveInt(rec.expectedHealChapter)
      if (expectedHealChapter === undefined) delete rec.expectedHealChapter
      else rec.expectedHealChapter = expectedHealChapter
      const healedBy = resolutionEvidence(rec.healedBy)
      if (healedBy === undefined) delete rec.healedBy
      else rec.healedBy = healedBy
      return {
        ...rec,
        sinceChapter: coercePositiveInt(rec.sinceChapter, chapter),
        ...(typeof rec.area === 'string' ? { area: normalizeVernacularDisciplineText(rec.area) } : {}),
      }
    })
  }
  if (Array.isArray(result.houseRules)) {
    result.houseRules = result.houseRules.filter(hasEvidence).map(item => {
      const rec = stripEmptyOptionalStrings(item as Record<string, unknown>, ['setBy', 'escalation'])
      const rawViolations = Array.isArray(rec.violations) ? rec.violations : []
      const normalizedViolations = rawViolations.flatMap(entry => {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return []
        const v = entry as Record<string, unknown>
        if (hasEvidence(v)) {
          const ev = v.evidence as Record<string, unknown>
          const vChapter = coercePositiveInt(v.chapter, coercePositiveInt(ev.chapter, chapter))
          return [{ ...v, chapter: vChapter }]
        }
        if (typeof v.quote === 'string' && v.quote.trim().length > 0) {
          const vChapter = coercePositiveInt(v.chapter, chapter)
          return [{ chapter: vChapter, evidence: { chapter: vChapter, quote: v.quote.trim().slice(0, 300) } }]
        }
        return []
      })
      return {
        ...rec,
        violations: normalizedViolations,
      }
    })
  }
  if (Array.isArray(result.pendingPunishments)) {
    result.pendingPunishments = result.pendingPunishments.filter(hasEvidence).map(item => {
      const rec = stripEmptyOptionalStrings(item as Record<string, unknown>, ['owedTo', 'amount', 'dueTrigger'])
      return normalizeResolution(rec.resolvedBy === null ? { ...rec, resolvedBy: undefined } : rec)
    })
  }
  if (Array.isArray(result.relationships)) {
    result.relationships = result.relationships
      .filter(item => {
        if (!hasLastShift(item)) return false
        const pair = (item as Record<string, unknown>).pair
        return Array.isArray(pair) && pair.length === 2 && pair.every(p => typeof p === 'string' && p.trim().length > 0)
      })
      .map(item => {
        const rec = { ...(item as Record<string, unknown>) }
        const trust = normalizeTrustScore(rec.trust)
        if (trust === undefined) delete rec.trust
        else rec.trust = trust
        return rec
      })
  }
  result.localArcResolvedBy = resolutionEvidence(result.localArcResolvedBy) ?? null
  return result
}
