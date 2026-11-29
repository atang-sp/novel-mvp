import { z } from 'zod'
import type { Requirement } from './author-requirements'

const contextReference = /既定|已(?:经|經)?(?:确立|確立)|(?:原先|原有|原本|原来|原來|早先|此前|先前|先ほど|以前の|既存の)|(?:化名|代号|代號)所指|(?:谁|誰)持有|取回|交还|交還|\b(?:established|already known|previously|originally|original (?:state|owner|color|colour|number|contents)|prior (?:state|owner|facts?)|get (?:it |\w+ )?back)\b/i

const targetAction = /交代|(?:明确|明確)|(?:辨认|辨認|认出|認出)|取回|交还|交還|(?:打开|打開)|\b(?:identify|retrieve|return|open|recognize)\b/i

export function requiresFactEvidence(requirement: Requirement) {
  return !requirement.check && contextReference.test(requirement.quote)
}

export const ESTABLISHED_FACT_REVIEW_PROMPT = `普通保存逐项核查 factContext:true 的要求；其他依赖既定事实的要求也照此核查。先找前文设定，再找适用范围内回答它的句子，逐个对象和属性比对。仅填了人物、颜色或编号，不能判为 met。前文的值不能代替范围内的回答。
在该条 requirementFindings 内返回 factChecks。每条 factChecks 只比对一个属性。before.quote 和 after.quote 复制一处连续原文。subjectQuote 和 stateQuote 是各自 quote 中逐字摘出的短词（人名、物件名、颜色、编号、位置或短动作），不是概括。不要在这四个短字段里加入分析。
格式示例（仅说明格式，实际内容从当前作品取）：
{"before":{"source":"earlierText","quote":"通行证在叶榕手里","subjectQuote":"通行证","stateQuote":"叶榕"},"after":{"quote":"通行证一直由程竹保管","subjectQuote":"通行证","stateQuote":"程竹"},"relation":"contradicted"}
before.source 可用 earlierText（本章适用范围之前的段落）、priorChapter（上一章结尾）、serialFacts（故事档案）、premise（原始设定）、lore（设定卡）。
relation 可用 preserved（同一对象同一值）、contradicted（同一对象互斥状态或动作）、changed（正文交代了变化）、different-entity（原文明确区分两个对象）、compatible（操作方式与原状态相容）。changed、compatible 或通过别称间接定位同一对象时，再用 explanationQuote 逐字复制适用正文中解释变更、操作或指代的语句。不能假设正文没写的操作。人物说法被正文说明有误时，核查实际状态。另一对象可以共存；要求识别或操作原对象时，提到新对象并未落实要求。存在冲突用 unmet。原文不足以判断用 unverified。一条检查的 after.quote 可直接作为该要求的 evidence。`

const quote = z.string().min(1).max(600).refine(value => value.trim() === value && !!value)
const excerpt = z.object({ quote, subjectQuote: quote, stateQuote: quote })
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
  return excerpt.quote.includes(excerpt.subjectQuote) && excerpt.quote.includes(excerpt.stateQuote) &&
    !!normalize(excerpt.subjectQuote) && !!normalize(excerpt.stateQuote) && normalize(excerpt.subjectQuote) !== normalize(excerpt.stateQuote) &&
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
      normalize(explanationQuote) !== normalize(after.stateQuote) &&
      checkedText.some(text => text.includes(explanationQuote))
    const sameSubject = matches(before.subjectQuote, after.subjectQuote)
    if (relation === 'different-entity') return !sameSubject
    if (!sameSubject && !explained) return false
    if (relation === 'preserved') return matches(before.stateQuote, after.stateQuote)
    if (relation === 'contradicted') return normalize(before.stateQuote) !== normalize(after.stateQuote)
    return explained
  })
  const includesTarget = checks.some(check => check.relation !== 'different-entity')
  return { checks, complete: checks.length === parsed.data.length, missingTarget: targetAction.test(requirement.quote) && !includesTarget }
}
