import { createHash } from 'node:crypto'
import type { InstructionRange, InstructionSource, InstructionState } from './chapter-instructions'
import type { GenerationWritingContext, RetiredPlanDirection } from './generation-writing-context'
import type { SerialState } from './serial-continuity'
import type { PlanEvidence } from './eval-judge'

type Plan = SerialState['chapterPlans'][number]
type Context = GenerationWritingContext & { requestId: string }

export function chapterPlanVersion(plan?: Plan) {
  return createHash('sha256').update(JSON.stringify(plan
    ? [plan.chapter, plan.objective, plan.beats, plan.requiredPayoffs] : null)).digest('hex')
}

function scopedPlans(contexts: Context[], state: InstructionState | null | undefined, length: number) {
  return contexts.flatMap(context => {
    const range = state?.ranges?.[context.requestId]
    if (!context.continuationPlan || !range || range.start >= length || range.end > length) return []
    const throughEnd = state?.continuationThroughEnd?.includes(context.requestId)
    return [{ ...context, plan: context.continuationPlan, range, throughEnd }]
  })
}

export function planAtBreakpoint(contexts: Context[], state: InstructionState | null | undefined,
  length: number, base?: Plan) {
  const version = chapterPlanVersion(base)
  return scopedPlans(contexts, state, length).findLast(item =>
    item.planChanges?.baseVersion === version && (item.throughEnd || state?.unfinishedContinuation === item.requestId))
}

export function planForSaveReview(contexts: Context[], state: InstructionState | null | undefined,
  length: number, base?: Plan) {
  const history = scopedPlans(contexts, state, length)
  const version = chapterPlanVersion(base)
  const active = history.findLast(item => item.planChanges?.baseVersion === version && (item.throughEnd || item.range.end === length))
  const plan = active?.plan ?? base
  if (!plan) return undefined
  const hasScopedPlan = history.length > 0
  const scopes = new Map<string, InstructionRange>()
  const objectiveKey = 'objective'
  const beatKey = (value: string) => 'beat:' + value
  const payoffKey = (value: string) => 'payoff:' + value
  const beats = [...plan.beats]
  const requiredPayoffs = [...plan.requiredPayoffs]
  if (active) scopes.set(objectiveKey, { start: active.range.start, end: active.throughEnd ? length : active.range.end })
  for (const item of history) {
    const range = { start: item.range.start, end: item.throughEnd ? length : item.range.end }
    if (!item.throughEnd && item !== active) {
      // A complete one-round plan still accounts for its own passage after
      // the author resumes the chapter's usual plan.
      if (!beats.includes(item.plan.objective) && item.plan.objective !== plan.objective) beats.push(item.plan.objective)
      scopes.set(beatKey(item.plan.objective), range)
      beats.push(...item.planChanges?.newBeats ?? [])
      requiredPayoffs.push(...item.planChanges?.newPayoffs ?? [])
    }
    for (const beat of item.planChanges?.newBeats ?? []) if (beats.includes(beat)) scopes.set(beatKey(beat), range)
    for (const payoff of item.planChanges?.newPayoffs ?? []) if (requiredPayoffs.includes(payoff)) scopes.set(payoffKey(payoff), range)
  }
  return {
    plan: { ...plan, beats: [...new Set(beats)], requiredPayoffs: [...new Set(requiredPayoffs)] },
    promptScopes: Object.fromEntries(scopes),
    hasScopedPlan,
    retiredDirections: active?.planChanges?.retiredDirections,
    scopeEvidence(evidence: PlanEvidence, content: string) {
      const verify = (key: string, quote: string) => {
        const range = scopes.get(key)
        return !range || content.slice(range.start, range.end).includes(quote) ? quote : ''
      }
      return {
        objectiveQuote: verify(objectiveKey, evidence.objectiveQuote),
        beats: evidence.beats.map(item => ({ ...item, quote: verify(beatKey(item.beat), item.quote) })),
        requiredPayoffs: evidence.requiredPayoffs.map(item => ({ ...item, quote: verify(payoffKey(item.payoff), item.quote) })),
      }
    },
  }
}

export function applyRetiredPlanDirections(sources: InstructionSource[], retired: RetiredPlanDirection[] = []) {
  return sources.flatMap(source => {
    let text = source.text
    for (const item of retired) {
      if (item.key !== source.key) continue
      const at = text.indexOf(item.quote)
      if (at < 0 || at !== text.lastIndexOf(item.quote)) continue
      const previous = text.slice(0, at).trimEnd()
      const following = text.slice(at + item.quote.length).trimStart()
      // Apply only complete clauses from the original instructions.
      const boundary = /^[、，。！？；,.!?;：:]|^(?:并且?|以及|同时|但|而|和|and\b|but\b)/i
      if (previous && !/[、，。！？；,.!?;：:]$|(?:并且?|以及|同时|但|而|和|\band|\bbut)$/i.test(previous)) continue
      if (following && !boundary.test(following)) continue
      text = (previous + ' ' + following.replace(boundary, '')).trim().replace(/^[、，。！？；,.!?;：:\s]+/, '').trim()
    }
    return text ? [{ ...source, text }] : []
  })
}
