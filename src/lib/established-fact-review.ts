import { z } from 'zod'
import type { Requirement } from './author-requirement-types'

const reuse = /沿用|照旧|照舊|保留原|延续原|延續原|\breuse\b/i
const style = /语气|語氣|语调|語調|口吻|风格|風格|节奏|節奏|格式|叙述人称|敘述人稱|tone|rhythm|style/i
const contextReference = /既定|已(?:经|經)?(?:确立|確立)|(?:原先|原有|原本|原来|原來|早先|此前|先前|先ほど|以前の|既存の)|(?:化名|代号|代號)所指|(?:谁|誰)持有|取回|交还|交還|\b(?:established|already known|previously|originally|original (?:state|owner|color|colour|number|contents)|prior (?:state|owner|facts?)|get (?:it |\w+ )?back)\b/i

const aliasReference = /化名|别名|別名|假名|代号|代號|别称|別稱|\b(?:alias|pseudonym|codename|nickname)\b/i

export function requiredFactChecks({ check, quote }: Requirement) {
  const refersToFact = (text: string) => contextReference.test(text) || reuse.test(text) && !style.test(text)
  if (check || !refersToFact(quote)) return 0
  return quote.split(/(?:[，,]\s*)?(?:并且?|以及|同时|\band\b)/i)
    .filter(clause => refersToFact(clause) || /谁的|誰的|\bwhose\b/i.test(clause)).length
}

export const FACT_COMPARISON_INSTRUCTIONS = `逐项核查带 factCount 的要求并覆盖指定的属性数量；其他依赖既定事实的要求也照此核查。先找前文设定，再找适用范围内回答它的句子，逐个对象和属性比对。仅填了人物、颜色或编号，不能判为 met。前文的值不能代替范围内的回答。
每条 factChecks 只比对一个属性。before.quote 和 after.quote 复制一处连续原文。使用“里面”“他的”等回指时，把紧邻的对象名称连同状态一起摘录，保证同一摘录包含两个短字段。subjectQuote 和 stateQuote 是各自 quote 中逐字摘出的短词（人名、物件名、颜色、编号、位置或短动作），不是概括。不要在这四个短字段里加入分析。纯数字字段须复制完整的连续数字，不能只取数字的一部分。相同的主体和值在前后用同一个最短逐字词，不要交换字段方向或加修饰词。“冬雾是沈洄登记的假名”与“沈洄就是冬雾”的主体都用“冬雾”，值都用“沈洄”。“柜子编号为三”与“三号柜”两边都用主体“柜”、值“三”。“用蓝蜡封信”与“蓝色的封蜡”两边都用主体“蜡”、值“蓝”。
格式示例（仅说明格式，实际内容从当前作品取）：
{"before":{"source":"earlierText","quote":"通行证在叶榕手里","subjectQuote":"通行证","stateQuote":"叶榕"},"after":{"quote":"通行证一直由程竹保管","subjectQuote":"通行证","stateQuote":"程竹"},"relation":"contradicted"}
before.source 可用 earlierText（本章适用范围之前的段落）、priorChapter（上一章结尾）、serialFacts（故事档案）、premise（原始设定）、lore（设定卡）。
relation 可用 preserved（同一对象同一值）、contradicted（同一对象互斥状态或动作）、changed（正文交代了变化）、different-entity（原文明确区分两个对象）、compatible（操作方式与原状态相容）。changed、compatible 或通过别称间接定位同一对象时，再用 explanationQuote 逐字复制适用正文中解释变更、操作或指代的语句。compatible 的原状态须仍成立。若正文写的是操作人所在的位置，不能用它代替部件的位置；仅说“直接打开”不能作为从另外一侧触及原部件的依据。不能假设正文没写的操作。人物说法被正文说明有误时，核查实际状态。另一对象可以共存；要求识别或操作原对象时，提到新对象并未落实要求。存在冲突用 unmet。原文不足以判断用 unverified。一条检查的 after.quote 可直接作为该要求的 evidence。`

export const ESTABLISHED_FACT_REVIEW_PROMPT = `在对应的 requirementFindings 条目内返回 factChecks。\n${FACT_COMPARISON_INSTRUCTIONS}`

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
export type FactEvidenceGap = 'missingComparison' | 'historicalQuote' | 'currentQuote' | 'comparison' | 'target' | 'referenceUnavailable'
export type FactReviewSources = Partial<Record<Exclude<z.infer<typeof source>, 'earlierText'>, readonly string[]>> & { selected?: boolean; unavailable?: boolean; aliases?: string[][] }

const normalize = (text: string) => text.normalize('NFKC').trim().toLowerCase()
const letters = (text: string) => text.match(/[\p{L}\p{N}]/gu)?.length ?? 0
const equal = (a: string, b: string) => normalize(a) === normalize(b)

function containsQuotedTerm(text: string, term: string) {
  if (/^\p{Nd}+$/u.test(term)) return text.match(/\p{Nd}+/gu)?.includes(term) ?? false
  return text.includes(term)
}

function grounded(excerpt: FactCheck['after']) {
  return containsQuotedTerm(excerpt.quote, excerpt.subjectQuote) && containsQuotedTerm(excerpt.quote, excerpt.stateQuote) &&
    letters(excerpt.subjectQuote) > 0 && letters(excerpt.stateQuote) > 0 &&
    !equal(excerpt.subjectQuote, excerpt.stateQuote) && letters(excerpt.quote) >= 3
}

const marksRequested = /纹路|紋路|刻纹|刻紋|刻痕|斜纹|斜紋|markings?/i

function directionalMarks(text: string) {
  const match = text.match(/([一二两兩三四五六七八九十\d]+)道([斜横橫竖豎直])(?:纹|紋|线|線|痕)/u)
  if (!match) return undefined
  const count = ({ 一: '1', 二: '2', 两: '2', 兩: '2', 三: '3', 四: '4', 五: '5', 六: '6', 七: '7', 八: '8', 九: '9', 十: '10' } as Record<string, string>)[match[1]] ?? match[1]
  const direction = match[2].replace('橫', '横').replace('豎', '竖')
  return { text: match[0], value: count + direction }
}

export function verifyFactChecks(
  reported: unknown, requirement: Requirement, content: string, checkedText: string[], sources: FactReviewSources,
) {
  const requiredCount = requiredFactChecks(requirement)
  const incomplete = (gap: FactEvidenceGap) => ({ checks: [] as FactCheck[], complete: false, missingTarget: false, gap })
  if (sources.unavailable) return incomplete('referenceUnavailable')
  if (reported === undefined || Array.isArray(reported) && reported.length === 0) {
    return requiredCount ? incomplete('missingComparison') : undefined
  }
  const parsed = z.array(comparison).max(16).safeParse(reported)
  if (!parsed.success) return incomplete('missingComparison')
  let gap: FactEvidenceGap | undefined
  const reject = (reason: FactEvidenceGap) => {
    gap ??= reason
    return []
  }
  const allowedSources: readonly FactCheck['before']['source'][] = sources.selected ? ['serialFacts', 'lore'] : source.options
  const checks = parsed.data.flatMap(reported => {
    const { before: citedBefore, after, relation, explanationQuote } = reported
    if (!grounded(citedBefore)) return reject('historicalQuote')
    if (!grounded(after) || !checkedText.some(text => text.includes(after.quote))) return reject('currentQuote')

    // A scoped continuation cannot establish the historical value it is being checked against.
    const range = requirement.source.range
    const earlierEnd = range === 'chapter' ? content.lastIndexOf(after.quote) : range?.start ?? 0
    const sourceTexts = (name: FactCheck['before']['source']) => name === 'earlierText'
      ? [content.slice(0, Math.max(earlierEnd, 0))]
      : sources[name] ?? []
    const matchingSources = allowedSources.filter(name => sourceTexts(name).some(text => text.includes(citedBefore.quote)))
    // Correct a mistaken source label only if the exact excerpt identifies a unique eligible source.
    const beforeSource = matchingSources.includes(citedBefore.source) ? citedBefore.source
      : matchingSources.length === 1 ? matchingSources[0] : undefined
    if (!beforeSource) return reject('historicalQuote')
    const before = { ...citedBefore, source: beforeSource }
    const check = { ...reported, before }
    const sourceText = sourceTexts(beforeSource)
    const explained = !!explanationQuote && letters(explanationQuote) >= 4 && !equal(explanationQuote, after.stateQuote) &&
      (explanationQuote.includes(after.subjectQuote) || explanationQuote.includes(before.stateQuote)) &&
      checkedText.some(text => text.includes(explanationQuote))
    const sameSubject = equal(before.subjectQuote, after.subjectQuote)
    if (relation === 'different-entity') return !sameSubject ? [check] : []
    if (relation === 'preserved' && aliasReference.test(requirement.quote) && aliasReference.test(before.quote) &&
      equal(before.subjectQuote, after.stateQuote) && equal(before.stateQuote, after.subjectQuote)) return [check]
    const knownAlias = sources.aliases?.some(names => names.some(name => equal(name, before.subjectQuote)) &&
      names.some(name => equal(name, after.subjectQuote)))
    const linked = sameSubject || knownAlias || (explained && explanationQuote.includes(before.subjectQuote) && explanationQuote.includes(after.subjectQuote))
    if (!linked) return []
    if (sources.selected && marksRequested.test(requirement.quote) && relation !== 'changed' &&
      sourceText.some(text => text.includes(before.quote) && directionalMarks(text))) {
      const prior = directionalMarks(before.quote)
      const next = directionalMarks(after.quote)
      if (!prior || !next) return []
      return [{ ...check, relation: prior.value === next.value ? 'preserved' as const : 'contradicted' as const,
        before: { ...before, stateQuote: prior.text }, after: { ...after, stateQuote: next.text } }]
    }
    switch (relation) {
      case 'preserved': return equal(before.stateQuote, after.stateQuote) ? [check] : []
      case 'contradicted': return !equal(before.stateQuote, after.stateQuote) ? [check] : []
      // The access method alone cannot establish a different state for the same object.
      case 'compatible': return explained && (equal(before.stateQuote, after.stateQuote) ||
        explanationQuote.includes(before.stateQuote)) ? [check] : []
      case 'changed': return explained && !equal(before.stateQuote, after.stateQuote) &&
        (explanationQuote.includes(before.stateQuote) || explanationQuote.includes(after.stateQuote)) ? [check] : []
    }
  })
  const targetChecks = checks.filter(check => check.relation !== 'different-entity')
  const distinctFacts = new Set(targetChecks.map(({ before }) => JSON.stringify([normalize(before.subjectQuote), normalize(before.stateQuote)].sort())))
  const complete = checks.length === parsed.data.length
  const missingTarget = distinctFacts.size < requiredCount
  return { checks, complete, missingTarget, gap: !complete ? gap ?? 'comparison' : missingTarget ? 'target' : undefined }
}
