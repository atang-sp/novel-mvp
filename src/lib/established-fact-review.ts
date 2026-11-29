import { z } from 'zod'
import type { Requirement } from './author-requirements'

const contextReference = /既定|已(?:经|經)?(?:确立|確立)|(?:原先|原有|原本|原来|原來|早先|此前|先前|先ほど|以前の|既存の)|(?:化名|代号|代號)所指|(?:谁|誰)持有|取回|交还|交還|\b(?:established|already known|previously|originally|original (?:state|owner|color|colour|number|contents)|prior (?:state|owner|facts?)|get (?:it |\w+ )?back)\b/i

const targetAction = /交代|(?:明确|明確)|(?:辨认|辨認|认出|認出)|取回|交还|交還|(?:打开|打開)|\b(?:identify|retrieve|return|open|recognize)\b/i

export function requiresFactEvidence(requirement: Requirement) {
  return !requirement.check && contextReference.test(requirement.quote)
}

export const ESTABLISHED_FACT_REVIEW_PROMPT = `Check established facts before deciding each semantic requirement marked factContext:true, and for other hard requirements whose meaning depends on a fact supplied in context.
Find the earlier state first, identify the intended entity, then compare the scoped prose. A paraphrase of the instruction or merely mentioning the requested field does not show that its value is right. For every relevant fact return one factChecks entry in its requirementFindings item:
{"before":{"source":"earlierText|priorChapter|serialFacts|premise|lore","quote":"exact earlier excerpt","subject":"exact entity anchor in that excerpt","state":"exact established value in that excerpt"},"after":{"quote":"exact excerpt from this requirement's scoped prose","subject":"exact entity anchor in that excerpt","state":"exact observed value or action in that excerpt"},"relation":"preserved|contradicted|changed|different-entity|compatible","explanationQuote":"exact scoped prose for a change, indirect identity link or compatible action"}
Use earlierText for unnumbered chapter prose before the scoped passage. Quote the stable name, alias, identifier or concrete noun tying the two excerpts to the intended fact. Never copy paragraph labels or invent connections between separately mentioned entities. Use preserved for the same value, contradicted for a mutually exclusive value or action on the intended referent, changed for a change explicitly shown in prose, different-entity where the text actually distinguishes two entities, and compatible where an evidenced action works with the original state. A different entity does not fulfill an instruction to find, identify or operate on the established entity. A character's claim may be wrong. Judge whether the prose establishes the actual state or shows the claim as mistaken. An action performed from elsewhere does not move a named part by itself. For a changed or compatible check, cite the mechanism or transition actually shown in prose, without assuming an unstated action. If the applicability, identity, or state cannot be supported by both excerpts, report unverified. One verified contradiction means unmet. For fact checks, the first scoped excerpt can serve as the main evidence. For self-contained instructions use the usual requirement finding without factChecks. Complete these checks in this response.`

const quote = z.string().min(1).max(600).refine(value => value.trim() === value && !!value)
const excerpt = z.object({ quote, subject: quote, state: quote })
const source = z.enum(['earlierText', 'priorChapter', 'serialFacts', 'premise', 'lore'])
const comparison = z.object({
  before: excerpt.extend({ source }),
  after: excerpt,
  relation: z.enum(['preserved', 'contradicted', 'changed', 'different-entity', 'compatible']),
  explanationQuote: z.preprocess(value => value === '' ? undefined : value, quote.optional()),
})
export type FactCheck = z.infer<typeof comparison>
export type FactReviewSources = Partial<Record<Exclude<z.infer<typeof source>, 'earlierText'>, readonly string[]>>

const normalize = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
function matches(a: string, b: string) {
  const left = normalize(a)
  const right = normalize(b)
  return !!left && !!right && (left.includes(right) || right.includes(left))
}

function grounded(excerpt: FactCheck['after']) {
  return excerpt.quote.includes(excerpt.subject) && excerpt.quote.includes(excerpt.state) &&
    !!normalize(excerpt.subject) && !!normalize(excerpt.state) && normalize(excerpt.subject) !== normalize(excerpt.state) &&
    normalize(excerpt.quote).length >= 3
}

export function verifyFactChecks(
  reported: unknown, requirement: Requirement, content: string, checkedText: string[], sources: FactReviewSources,
) {
  if (reported === undefined || Array.isArray(reported) && reported.length === 0) {
    return requiresFactEvidence(requirement) ? { checks: [], complete: false } : undefined
  }
  const parsed = z.array(comparison).max(16).safeParse(reported)
  if (!parsed.success) return { checks: [], complete: false }
  const checks = parsed.data.filter(({ before, after, relation, explanationQuote }) => {
    const range = requirement.source.range
    const earlierEnd = range === 'chapter' ? content.lastIndexOf(after.quote) : range?.start ?? 0
    const sourceText = before.source === 'earlierText'
      ? [content.slice(0, Math.max(earlierEnd, 0))]
      : sources[before.source] ?? []
    if (before.quote === after.quote || !grounded(before) || !grounded(after) ||
      !sourceText.some(text => text.includes(before.quote)) || !checkedText.some(text => text.includes(after.quote))) return false
    const explained = !!explanationQuote && normalize(explanationQuote).length >= 4 &&
      normalize(explanationQuote) !== normalize(after.state) &&
      checkedText.some(text => text.includes(explanationQuote))
    const sameSubject = matches(before.subject, after.subject)
    if (relation === 'different-entity') return !sameSubject
    if (!sameSubject && !explained) return false
    if (relation === 'preserved') return matches(before.state, after.state)
    if (relation === 'contradicted') return normalize(before.state) !== normalize(after.state)
    return explained
  })
  const includesTarget = checks.some(check => check.relation !== 'different-entity')
  return { checks, complete: checks.length === parsed.data.length, missingTarget: targetAction.test(requirement.quote) && !includesTarget }
}
