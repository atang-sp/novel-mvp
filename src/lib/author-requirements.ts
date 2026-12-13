import { createHash } from 'node:crypto'
import { z } from 'zod'
import { requestsChapterPlanChange, type InstructionSource } from '@/lib/chapter-instructions'
import { reviewParagraphs } from '@/lib/eval-judge'
import { verifyFactChecks, type FactCheck, type FactEvidenceGap, type FactReviewSources } from './established-fact-review'
import type { getSupabaseAdmin } from '@/lib/supabase-admin'

const quoteSchema = z.string().min(1).max(4000).refine(quote => !!quote.trim())
const sourceQuoteSchema = z.object({ sourceKey: z.string().min(1).max(100), quote: quoteSchema })
const extractionSchema = z.array(z.object({ quote: quoteSchema })).max(120)
export const requirementConfirmationSchema = z.object({
  version: z.string().regex(/^[a-f0-9]{64}$/),
  items: z.array(sourceQuoteSchema).max(1200),
})
export type RequirementConfirmation = z.infer<typeof requirementConfirmationSchema>
export type RequirementChecklist = {
  version: string
  sources: InstructionSource[]
}
export type { Requirement, Check, LiteralCheck, CountCheck } from '@/lib/author-requirement-types'
import type { Requirement, Check, LiteralCheck } from '@/lib/author-requirement-types'
export type RequirementFinding = {
  id: string
  sourceKey?: string
  source: InstructionSource['kind']
  quote: string
  range: InstructionSource['range']
  status: 'met' | 'unmet' | 'unverified'
  detail: string
  evidence?: string
  factChecks?: FactCheck[]
  factEvidenceGap?: FactEvidenceGap
  gap?: 'scope' | 'missing' | 'duplicate' | 'quote' | 'uncertain' | 'override'
  override?: { id: string; quote: string }
}

const version = 'author-hard-requirements-v6'
export const hash = (text: string) => createHash('sha256').update(text).digest('hex')

const chineseDigits = '零一二三四五六七八九'
function explicitNumber(text: string) {
  if (/^\d+$/.test(text)) return Number(text)
  if (text === '两' || text === '兩') return 2
  if (!/[十百千]/.test(text)) return Number([...text].map(char => chineseDigits.indexOf(char)).join(''))
  let value = 0
  let digit = 0
  const units: Record<string, number> = { 十: 10, 百: 100, 千: 1000 }
  for (const char of text) {
    if (units[char]) { value += (digit || 1) * units[char]; digit = 0 }
    else digit = char === '两' || char === '兩' ? 2 : chineseDigits.indexOf(char)
  }
  return value + digit
}

const literalList = String.raw`□(?:\s*(?:、|或|或者|和|及|and|or)\s*□)*`
// Recognize complete commands. A quoted example, exception or conditional
// must never turn into a literal requirement based on a keyword match.
const literalCommands: [RegExp, LiteralCheck['kind'], LiteralCheck['position']?, LiteralCheck['sentence']?][] = [
  [/^(?:请|請)?(?:不要|不得|禁止|不能)\s*以\s*□\s*(?:结尾|結尾|收尾)$/, 'exclude', 'end'],
  [/^(?:please )?(?:do not|never|must not) end with □(?: or □)*$/i, 'exclude', 'end'],
  [/^(?:本章|全文)?(?:最后一句|最後一句|末句)(?:不要|不得|禁止|不能)(?:用|使用|写成|寫成)\s*□$/, 'exclude', 'end', true],
  [/^(?:请|請)?(?:不要|不得|禁止|不能)\s*以\s*□\s*(?:开头|開頭)$/, 'exclude', 'start'],
  [/^(?:please )?(?:do not|never|must not) (?:start|begin) with □(?: or □)*$/i, 'exclude', 'start'],
  [/^(?:本章|全文)?(?:第一句|首句)(?:不要|不得|禁止|不能)(?:用|使用|写成|寫成)\s*□$/, 'exclude', 'start', true],
  [/^(?:请|請)?(?:必须|必須|务必|務必)?\s*以\s*□\s*(?:结尾|結尾|收尾)$/, 'include', 'end'],
  [/^(?:请|請)?(?:必须|必須|务必|務必)?\s*以\s*□\s*(?:开头|開頭)$/, 'include', 'start'],
  [/^(?:please |must )?(?:end|close) with □$/i, 'include', 'end'],
  [/^(?:please |must )?(?:start|begin) with □$/i, 'include', 'start'],
  [/^(?:本章|全文)?(?:最后一句|最後一句|末句)(?:必须|必須)?(?:用|是|写成|寫成|保留(?:原句)?)\s*□$/, 'include', 'end', true],
  [/^(?:本章|全文)?(?:第一句|首句)(?:必须|必須)?(?:用|是|写成|寫成|保留(?:原句)?)\s*□$/, 'include', 'start', true],
  [new RegExp(String.raw`^(?:本章|全章|全文)?\s*(?:禁止|禁用|不得|不要|不能)(?:写|寫|用|使用|出现|出現|包含)\s*${literalList}$`), 'exclude'],
  [new RegExp(String.raw`^(?:(?:please )?(?:do not|never|must not) (?:include|write|use)|forbid) ${literalList}$`, 'i'), 'exclude'],
  [new RegExp(String.raw`^(?:本章|全章|全文)?\s*(?:必须|必須|务必|務必)\s*(?:逐字)?(?:写出|寫出|写|寫|包含|使用|保留(?:原句)?)\s*${literalList}$`), 'include'],
  [new RegExp(String.raw`^(?:(?:must|please) (?:include|contain|use) ${literalList}|(?:include|use|keep|retain) ${literalList} verbatim)$`, 'i'), 'include'],
]

function programCheck(quote: string): Check | undefined {
  const values = [...quote.matchAll(literalQuotes)].map(match => match.slice(1).find(value => value !== undefined)!)
  const wording = quote.replace(literalQuotes, '□').trim().replace(/[。.!！；;]$/, '').trim()
  if (values.length) {
    if (values.length === 2 && values[0] !== values[1]) {
      const choice = wording.match(/^(?:请|請)?(?:必须|必須)?\s*(以|包含|使用|写出|寫出)\s*□\s*(?:或|或者|、)\s*□\s*(结尾|結尾|收尾|开头|開頭)?\s*[,，]?\s*(?:二选一|二選一|任选其一|任選其一)$/)
      if (choice && (choice[1] === '以') === Boolean(choice[2])) {
        const position = /开头|開頭/.test(choice[2] || '') ? 'start' : choice[2] ? 'end' : undefined
        return { kind: 'include', values, position, choice: position ? 'any' : 'one' }
      }
      const englishChoice = wording.match(/^(?:please )?(?:must )?(end with|start with|include) (?:exactly one of|either) □ or □(?:,? but not both)?$/i)
      if (englishChoice && (englishChoice[1].toLowerCase() !== 'include' || /exactly one of|but not both/i.test(wording))) {
        const position = /^start/i.test(englishChoice[1]) ? 'start' : /^end/i.test(englishChoice[1]) ? 'end' : undefined
        return { kind: 'include', values, position, choice: position ? 'any' : 'one' }
      }
    }
    for (const [pattern, kind, position, sentence] of literalCommands) {
      if (!pattern.test(wording)) continue
      if (values.length !== (wording.match(/□/g) ?? []).length) return
      // Positive conjunctions require every quoted value. Unqualified alternatives
      // are semantic, including an ambiguous negation over an English "and".
      if (kind === 'include' && /或|\bor\b/i.test(wording)) return
      if (kind === 'exclude' && /和|及|\band\b/i.test(wording)) return
      if (sentence && !/^[^。！？!?\n]+[。！？!?]$/u.test(values[0])) return
      return { kind, values, position, sentence }
    }
    return
  }
  const count = wording.match(/^(?:(?:本章|全文|全章|整章|请|請)\s*)*(整整|恰好|正好|共|写成|寫成|分成|写|寫|须有|須有|至少|不少[于於]|不低[于於]|至多|最多|不超过|不超過|不多[于於]|(?:write |must (?:be|have) )?(?:exactly|at least|at most|no more than)|write)?\s*(\d+|[零一二三四五六七八九十百千两兩]+)\s*(?:(?:[-–—~～至到]|to)\s*(\d+|[零一二三四五六七八九十百千两兩]+)\s*)?(段(?:落)?|个字|個字|字符|字元|字|paragraphs?|characters?|words?)\s*(以上|以内|以內|以下)?$/i)
  if (!count) return
  const [, prefix = '', lower, upperText, unit, suffix] = count
  const number = explicitNumber(lower)
  const upper = upperText === undefined ? undefined : explicitNumber(upperText)
  if (!Number.isSafeInteger(number) || number < 0 || (upper !== undefined && (!Number.isSafeInteger(upper) || upper < number))) return
  const kind = /段|paragraph/i.test(unit) ? 'paragraphs' : /word/i.test(unit) ? 'words' : 'characters'
  const minimum = /至少|不少|不低|at least/i.test(prefix) || suffix === '以上'
  const maximum = /至多|最多|不超过|不超過|不多|at most|no more than/i.test(prefix) || !!suffix && suffix !== '以上'
  if (upper !== undefined) return minimum || maximum ? undefined : { kind, min: number, max: upper }
  if (minimum && maximum) return
  if (minimum) return { kind, min: number, max: Infinity }
  if (maximum) return { kind, min: 0, max: number }
  if (prefix) return { kind, min: number, max: number }
}

const literalQuotes = /"([^"\n]+)"|“([^”\n]+)”|「([^」\n]+)」|『([^』\n]+)』|(?<![\p{L}\p{N}])'([^'\n]+)'/gu
const conditional = /如果|要是|假如|假[设設]|若|倘|一旦|只要|只有|除非|否则|否則|(?:[时時](?:候)?|以[后後]|之[后後])\s*[，,：:]|的情[况況]下|例如|比如|举例|舉例|場合|なら|とき|\b(?:if|unless|when|whenever|otherwise|assuming|except|until|depending on|provided that|in case|for example)\b/i
const alternatives = /或|二选一|二選一|任选|任選|いずれか|\b(?:either|or)\b/i
const jointCommand = /(?:(?:，|,)?\s*(?:并且|並且|而且|同时|同時|(?=且(?:必须|必須|务必))且|and (?=(?:must|include|explain|show|do not)\b))\s*|[，,]\s*(?=必须|必須|务必|不得|不要|最后一句|最後一句|末句))/gi

const directCommand = /^(?:(?:本章|整章|全文|全章|本段|此段|后续|後續|(?:this chapter|throughout)\b)[\s，,:：]*)*(?:必须|必須|务必|務必|严禁|嚴禁|禁止|不得|不要|只能|只写|只寫|交代|说明|說明|保留|用(?:第[一二三]人称|第[一二三]人稱)|(?:please |you must |must |do not |never |explain |show |keep |retain |include )|必ず|禁止)/i

function splitExplicitClauses(clause: string) {
  const wording = clause.replace(literalQuotes, match => ' '.repeat(match.length))
  const parts: string[] = []
  let start = 0
  for (const match of wording.matchAll(jointCommand)) {
    const part = clause.slice(start, match.index)
    if (!programCheck(part) && !directCommand.test(part.trim())) return [clause]
    parts.push(part)
    start = match.index + match[0].length
  }
  parts.push(clause.slice(start))
  return parts
}

function explicitClauses(source: InstructionSource) {
  const clauses = sourceClauses(source.text)
  return clauses.flatMap(clause => {
    const wording = clause.replace(literalQuotes, '□')
    return conditional.test(wording) || alternatives.test(wording) ? [clause] : splitExplicitClauses(clause)
  }).map(clause => clause.trim().replace(/^[*-]\s+/, ''))
    .filter(clause => clause && clause.length <= 4000 && (programCheck(clause) ||
      (source.kind !== 'preferences' && directCommand.test(clause))))
}

function sourceClauses(text: string) {
  const wording = text.replace(literalQuotes, match => ' '.repeat(match.length))
  const clauses: string[] = []
  let start = 0
  for (const boundary of wording.matchAll(/[。！？!?；;\n]+|\.(?=\s|$)/gu)) {
    const end = boundary.index + boundary[0].length
    const clause = wording.slice(start, boundary.index)
    // A line break can belong to a qualifier or example. Keep an explicit
    // alternative branch with the clause that establishes it.
    if (/^\n/.test(boundary[0]) && (/[,，:：]\s*$/.test(clause) || conditional.test(clause))) continue
    if (/^\s*(?:除非|否则|否則|\b(?:unless|except|otherwise|provided that)\b)/i.test(wording.slice(end))) continue
    if (conditional.test(clause) && /^[；;]/.test(boundary[0])) continue
    clauses.push(text.slice(start, end))
    start = end
  }
  clauses.push(text.slice(start))
  return clauses
}

function completeQuote(source: InstructionSource, quote: string) {
  const explicit = explicitClauses(source)
  if (explicit.includes(quote)) return quote
  const clauses = sourceClauses(source.text).map(clause => clause.trim().replace(/^[*-]\s+/, ''))
  return clauses.find(clause => clause.length <= 4000 && clause.includes(quote.trim()) &&
    (conditional.test(clause.replace(literalQuotes, '□')) || alternatives.test(clause.replace(literalQuotes, '□')) ||
      !!programCheck(clause) || !!programCheck(quote))) ?? quote
}

function sourceVersion(source: InstructionSource) {
  return hash(JSON.stringify([version, source.kind, source.text]))
}

function requirementsFor(source: InstructionSource, quotes: string[]): Requirement[] {
  const explicit = new Set(explicitClauses(source))
  const revision = sourceVersion(source)
  return [...new Set(quotes)].map(quote => ({
    id: hash(JSON.stringify([source.key, revision, quote])).slice(0, 24), source, quote,
    check: explicit.has(quote) ? programCheck(quote) : undefined,
  }))
}

export function requirementChecklistVersion(sources: InstructionSource[], context: unknown[]) {
  // Repositioning the same scoped directive changes where to check it.
  // The confirmed requirement text remains valid for the new review.
  return hash(JSON.stringify([version, context, sources.map(source => [source.key, sourceVersion(source),
    source.range === 'chapter' ? 'chapter' : 'scoped'])]))
}

export function addAuthorRequirements(sources: InstructionSource[], requirements: Requirement[],
  items: RequirementConfirmation['items']): Requirement[] | null {
  if (!items.length) return requirements
  const bySource = new Map(sources.map(source => [source.key, { source, quotes: new Set<string>() }]))
  if (bySource.size !== sources.length) return null
  for (const { source, quote } of requirements) bySource.get(source.key)?.quotes.add(quote)
  for (const { sourceKey, quote } of items) {
    const entry = bySource.get(sourceKey)
    if (!entry || !entry.source.text.includes(quote)) return null
    entry.quotes.add(completeQuote(entry.source, quote))
  }
  return [...bySource.values()].flatMap(({ source, quotes }) => requirementsFor(source, [...quotes]))
}

type ExtractionSource = { version: string; kind: InstructionSource['kind']; text: string }
type ExtractionFailure = {
  kind: InstructionSource['kind']; reason: 'missing_source' | 'duplicate_source' | 'invalid_shape' | 'non_verbatim_quote'
}

export class RequirementExtractionError extends Error {
  constructor(readonly failures: ExtractionFailure[]) {
    super('Incomplete requirement extraction')
  }
}

export async function extractAuthorRequirements(
  admin: ReturnType<typeof getSupabaseAdmin>, sources: InstructionSource[],
  extract: (sources: ExtractionSource[], retry?: ExtractionFailure[]) => Promise<unknown>,
) {
  const entries = sources.map(source => ({ source, version: sourceVersion(source) }))
  const unique = [...new Map(entries.map(entry => [entry.version, entry])).values()]
  if (!unique.length) return []
  const { data, error } = await admin.from('author_requirement_extractions').select('source_version, requirements')
    .in('source_version', unique.map(entry => entry.version))
  if (error) throw new Error('Requirement cache unavailable')
  const byVersion = new Map<string, { quote: string }[]>()
  for (const row of data || []) {
    const parsed = extractionSchema.safeParse(row.requirements)
    if (parsed.success) byVersion.set(row.source_version, parsed.data)
  }
  const missing = unique.filter(entry => !byVersion.has(entry.version))
  const recover = async (batch: typeof missing, retry?: ExtractionFailure[]) => {
    const result = await extract(batch.map(({ version, source }) => ({ version, kind: source.kind, text: source.text })), retry)
    const rows = Array.isArray(result) ? result.filter(row => row && typeof row === 'object') : []
    const failed: { entry: typeof batch[number]; failure: ExtractionFailure }[] = []
    const writes: { source_version: string; requirements: { quote: string }[] }[] = []
    for (const entry of batch) {
      const matches = rows.filter(row => row.version === entry.version)
      const requirements = extractionSchema.safeParse(matches[0]?.requirements)
      const reason = !Array.isArray(result) ? 'invalid_shape' : matches.length === 0 ? 'missing_source'
        : matches.length > 1 ? 'duplicate_source' : !requirements.success ? 'invalid_shape'
          : requirements.data.some(item => !entry.source.text.includes(item.quote)) ? 'non_verbatim_quote' : undefined
      if (reason || !requirements.success) {
        failed.push({ entry, failure: { kind: entry.source.kind, reason: reason ?? 'invalid_shape' } })
        continue
      }
      const explicit = explicitClauses(entry.source)
      const extracted = requirements.data.map(({ quote }) => ({ quote: completeQuote(entry.source, quote) })).filter(item => explicit.filter(quote => item.quote.includes(quote)).length < 2)
      for (const quote of explicit) {
        if (!extracted.some(item => item.quote === quote || (quote.includes(item.quote) &&
          (programCheck(quote) ? !!programCheck(item.quote) : !programCheck(item.quote))))) extracted.push({ quote })
      }
      byVersion.set(entry.version, extracted)
      writes.push({ source_version: entry.version, requirements: extracted })
    }
    if (writes.length) {
      const { error: saveError } = await admin.from('author_requirement_extractions').upsert(writes,
        { onConflict: 'source_version', ignoreDuplicates: true })
      if (saveError) throw new Error('Requirement cache write failed')
    }
    return failed
  }
  if (missing.length) {
    const failed = await recover(missing)
    if (failed.length) {
      const remaining = await recover(failed.map(item => item.entry), failed.map(item => item.failure))
      if (remaining.length) throw new RequirementExtractionError(remaining.map(item => item.failure))
    }
  }
  return entries.flatMap(({ source, version }) => requirementsFor(source, (byVersion.get(version) ?? []).map(entry => entry.quote)))
}

type ModelFinding = {
  id: string; status: 'met' | 'unmet' | 'unverified'; evidence?: string; detail: string
  overrideId?: string; overrideQuote?: string; factChecks?: unknown
}
const modelFinding = z.object({
  id: z.string(), status: z.enum(['met', 'unmet', 'unverified']), evidence: quoteSchema.optional(),
  detail: z.string().trim().min(1).max(2000), overrideId: z.string().optional(), overrideQuote: quoteSchema.optional(), factChecks: z.unknown().optional(),
})

const sourceReviewSchema = z.array(modelFinding.omit({ id: true }).extend(sourceQuoteSchema.shape)).max(120)
const conflictSchema = z.object({
  first: sourceQuoteSchema,
  second: sourceQuoteSchema,
  question: z.string().trim().min(1).max(500),
})
export type RequirementConflict = { quotes: [string, string]; question: string }

export function reviewOriginalRequirements(sources: InstructionSource[], requirements: Requirement[],
  report: { requirementFindings?: unknown; unlistedRequirements?: unknown; requirementConflict?: unknown }) {
  const findings: unknown[] = Array.isArray(report.requirementFindings) ? [...report.requirementFindings] : []
  if (!sources.length) return { requirements, findings, complete: true }
  const unlisted = sourceReviewSchema.safeParse(report.unlistedRequirements)
  if (!unlisted.success) return { requirements, findings, complete: false }
  const merged = addAuthorRequirements(sources, requirements, unlisted.data)
  if (!merged) return { requirements, findings, complete: false }
  const listed = new Set(requirements.map(item => item.id))
  for (const { sourceKey, quote, ...row } of unlisted.data) {
    const item = merged.find(candidate => candidate.source.key === sourceKey && candidate.quote === quote)
    if (item && !listed.has(item.id)) findings.push({ ...row, id: item.id })
  }
  if (report.requirementConflict == null) return { requirements: merged, findings, complete: true }
  const parsed = conflictSchema.safeParse(report.requirementConflict)
  if (!parsed.success) return { requirements: merged, findings, complete: false }
  const { first, second, question } = parsed.data
  const firstSource = sources.find(source => source.key === first.sourceKey && source.text.includes(first.quote))
  const secondSource = sources.find(source => source.key === second.sourceKey && source.text.includes(second.quote))
  if (!firstSource?.range || !secondSource?.range || first.quote === second.quote ||
    (firstSource.range !== 'chapter' && secondSource.range !== 'chapter' &&
      (firstSource.range.start >= secondSource.range.end || secondSource.range.start >= firstSource.range.end))) {
    return { requirements: merged, findings, complete: false }
  }
  const conflict: RequirementConflict = { quotes: [first.quote, second.quote], question }
  return { requirements: merged, findings, complete: true, conflict }
}

export const REQUIREMENT_SOURCE_REVIEW_PROMPT = `Independently read every original author source in [生效指令原文及适用范围], even with an empty checklist.
[核对指令原文是否有漏列项]
先找出原文里的明确要求，再和[逐条核查清单]比对。漏列是指清单里没有这条要求，与正文有没有做到无关。清单为空时，原文里的每条明确要求都属于漏列项。即使正文已经做到，也要返回这条要求及证据，status 填 "met"。
返回 unlistedRequirements 数组。每条填 {sourceKey,quote,status,evidence,detail,factChecks?}。sourceKey 复制生效指令的 key，quote 逐字复制该指令里的一条完整要求，包括条件和例外。按清单条目相同的规则核查正文和既定事实。未落实时引用最接近要求的正文，并说明缺少什么。可选偏好、举例和描述性设定无需收录。逐个比对原文后没有漏列项，才填 []。
如果 requestAdherence 或批注指出了清单里没有的明确要求，也须在 unlistedRequirements 核查同一条原文。
如果两条要求在同一范围内确实互斥，且无法依较新或更具体的指令判断优先级，返回 requirementConflict: {first:{sourceKey,quote},second:{sourceKey,quote},question}。两条完整指令都要逐字引用，question 只问一个具体的剧情选择，使用报告语言。作者已明确改向时按新指令核查。先比较两条指令的适用范围，互不相交的区间分别判定，绝不可报冲突。前文已发生的事与后来的新要求可以并存。正文没有遵循新方向时对新要求报 unmet 并给出原文，不能把正文与要求的不一致当作作者指令相互冲突。其余情况省略 requirementConflict。`


function verdict(check: Check, texts: string[]) {
  if ('values' in check) {
    const relevant = check.position === 'start' ? texts.slice(0, 1) : check.position === 'end' ? texts.slice(-1) : texts
    const found = check.values.filter(value => relevant.some(text => {
      if (check.position === 'start') return text.trimStart().startsWith(value)
      if (check.position !== 'end') return text.includes(value)
      const ending = text.trimEnd()
      if (!ending.endsWith(value)) return false
      const before = ending.slice(0, -value.length)
      return !check.sentence || !before || /(?:[。！？!?][”’」』）)]*\s*|\n\s*\n[\t ]*)$/u.test(before)
    }))
    const met = check.kind === 'exclude' ? found.length === 0 : check.choice === 'any' ? found.length > 0
      : found.length === (check.choice === 'one' ? 1 : check.values.length)
    return { met, detail: check.values.join(' / '), evidence: found[0] }
  }
  const count = texts.reduce((total, content) => total + (check.kind === 'paragraphs' ? reviewParagraphs(content).length
    : check.kind === 'characters' ? [...content.replace(/\s/gu, '')].length
      : (content.match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu) ?? []).length), 0)
  return { met: count >= check.min && count <= check.max,
    detail: `${count} / ${check.min === check.max ? check.min : `${check.min}–${check.max === Infinity ? '∞' : check.max}`}` }
}

function covers(outer: InstructionSource['range'], inner: InstructionSource['range']) {
  return outer === 'chapter' || (outer && inner && inner !== 'chapter' && outer.start <= inner.start && outer.end >= inner.end)
}

function checksCanConflict(earlier?: Check, later?: Check) {
  if (!earlier || !later) return true
  if ('values' in earlier && 'values' in later) return !earlier.choice && !later.choice && earlier.kind !== later.kind && (!earlier.position || !later.position || earlier.position === later.position) &&
    earlier.values.some(value => later.values.includes(value))
  if ('min' in earlier && 'min' in later) return earlier.kind === later.kind &&
    (earlier.max < later.min || later.max < earlier.min)
  return false
}

const styleOnlyDirection = /^(?:(?:接下来|接下來|后续|後續|本章|整章|请|請|尽量|盡量|用|使用|保持|让|讓)\s*)*(?:更?(?:自然|轻快|輕快|简洁|簡潔|流畅|流暢|口语化|口語化)的?(?:语气|語氣|措辞|措辭|文风|文風)|(?:语气|語氣|措辞|措辭|文风|文風)(?:变得|變得)?更?(?:自然|轻快|輕快|简洁|簡潔|流畅|流暢|口语化|口語化)(?:一[点點]|些)?)\s*[。.!！]?$/u

export function verifyRequirementFindings(requirements: Requirement[], reported: unknown, content: string, factSources?: FactReviewSources | ((requirement: Requirement) => FactReviewSources)): RequirementFinding[] {
  const rows = (Array.isArray(reported) ? reported : []).map(row => modelFinding.safeParse(row)).flatMap(row => row.success ? [row.data as ModelFinding] : [])
  return requirements.map((requirement, index) => {
    const { id, check, source, quote } = requirement
    const finding = { id, sourceKey: source.key, source: source.kind, quote, range: source.range }
    const matching = rows.filter(row => row.id === id)
    const row = matching.length === 1 ? matching[0] : undefined
    const pending = (detail = ''): RequirementFinding => ({
      ...finding, status: 'unverified', detail,
      gap: !source.range ? 'scope' : matching.length > 1 ? 'duplicate' : !row ? 'missing'
        : row.overrideId ? 'override' : row.status === 'unverified' ? 'uncertain' : 'quote',
    })
    if (source.range === null) return pending()
    const scoped = source.range === 'chapter' ? content : content.slice(source.range.start, source.range.end)
    let checkedText = [scoped]
    let override: RequirementFinding['override']
    const semanticFinding = (allowNoEvidence = false): RequirementFinding => {
      const sources = typeof factSources === 'function' ? factSources(requirement) : factSources
      const facts = sources && verifyFactChecks(row?.factChecks, requirement, content, checkedText, sources)
      const contradiction = facts?.checks.find(item => item.relation === 'contradicted')
      if (row && facts && contradiction) return {
        ...finding, status: 'unmet', evidence: contradiction.after.quote, factChecks: facts.checks,
        detail: row.status === 'unmet' ? row.detail : `“${contradiction.before.quote}” → “${contradiction.after.quote}”`,
      }
      if (facts && (!facts.complete || facts.missingTarget && row?.status === 'met')) {
        return { ...pending(), ...(facts.gap && { factEvidenceGap: facts.gap }) }
      }
      const evidence = facts?.checks[0]?.after.quote ?? (allowNoEvidence ? undefined : row?.evidence)
      if (!row || row.status === 'unverified' || (!allowNoEvidence && (!evidence ||
        !checkedText.some(text => text.includes(evidence)) || (evidence.match(/[\p{L}\p{N}]/gu) ?? []).length < 3))) {
        return { ...pending(row?.detail), ...(facts?.gap && { factEvidenceGap: facts.gap }) }
      }
      return { ...finding, status: row.status, detail: row.detail, evidence, override, ...(facts && { factChecks: facts.checks }) }
    }
    if (row?.overrideId) {
      const author = requirements.find((candidate, at) => at > index && candidate.source.key !== source.key &&
        candidate.id === row.overrideId && candidate.quote === row.overrideQuote && candidate.source.range !== null)
      if (!author || author.quote === quote || !checksCanConflict(check, author.check)) return pending(row.detail)
      const newer = author.source.range
      override = { id: author.id, quote: author.quote }
      // A whole-chapter override needs a verifiable positive finding of its own.
      const sameScope = newer === source.range || (newer && newer !== 'chapter' && source.range !== 'chapter' &&
        newer.start === source.range.start && newer.end === source.range.end)
      if (covers(newer, source.range) && (!check || 'values' in check || sameScope || newer === 'chapter')) {
        const authorRows = rows.filter(candidate => candidate.id === author.id)
        const appliedText = newer === 'chapter' ? content : newer ? content.slice(newer.start, newer.end) : ''
        const applied = author.check ? verdict(author.check, [appliedText]).met
          : authorRows.length === 1 && authorRows[0].status === 'met' && !!authorRows[0].evidence && appliedText.includes(authorRows[0].evidence)
        if (!applied || row.status !== 'met') return pending(row.detail)
        if (check && 'values' in check && author.check && 'values' in author.check) {
          const overrideValues = author.check.values
          const remaining = check.values.filter(value => !overrideValues.includes(value))
          if (remaining.length) {
            const checked = verdict({ ...check, values: remaining }, checkedText)
            return { ...finding, status: checked.met ? 'met' : 'unmet', detail: checked.detail, evidence: checked.evidence, override }
          }
        }
        return check ? { ...finding, status: 'met', detail: row.detail, override } : semanticFinding(true)
      }
      if (!newer || newer === 'chapter' || check && 'min' in check) return pending(row.detail)
      const start = source.range === 'chapter' ? 0 : source.range.start
      const end = start + scoped.length
      if (newer.end <= start || newer.start >= end) return pending(row.detail)
      const before = content.slice(start, Math.max(start, newer.start))
      const beyond = content.slice(Math.min(end, newer.end), end)
      if (check && 'values' in check && author.check && 'values' in author.check) {
        const overrideValues = author.check.values
        const conflict = check.values.filter(value => overrideValues.includes(value))
        const remaining = check.values.filter(value => !overrideValues.includes(value))
        const first = verdict({ ...check, values: conflict }, [before, beyond])
        const second = verdict({ ...check, values: remaining }, [scoped])
        return { ...finding, status: first.met && second.met ? 'met' : 'unmet',
          detail: check.values.join(' / '), evidence: first.evidence ?? second.evidence, override }
      }
      checkedText = [before, beyond]
    }
    if (check) {
      const result = verdict(check, checkedText)
      return { ...finding, status: result.met ? 'met' : 'unmet', detail: result.detail, evidence: result.evidence, override }
    }
    return semanticFinding()
  })
}

export function verifiedPlanOverrides(value: unknown, requirements: Requirement[], findings: RequirementFinding[], planItems: string[], content: string) {
  const parsed = z.array(z.object({ item: z.string(), requirementId: z.string(), quote: quoteSchema,
    replacementQuote: quoteSchema, detail: z.string().trim().min(1).max(2000) })).safeParse(value)
  return (parsed.data ?? []).filter(row => {
    if (!planItems.includes(row.item) || parsed.data?.filter(candidate => candidate.item === row.item).length !== 1 ||
      (row.replacementQuote.match(/[\p{L}\p{N}]/gu) ?? []).length < 8) return false
    const requirement = requirements.find(item => item.id === row.requirementId && item.source.range !== null
      && ['chapter', 'continuation', 'revision'].includes(item.source.kind) && item.quote === row.quote)
    const range = requirement?.source.range
    if (!requirement || !range || styleOnlyDirection.test(requirement.quote.trim())) return false
    const scopedContent = range === 'chapter' ? content : content.slice(range.start, range.end)
    if (!scopedContent.includes(row.replacementQuote)) return false
    if (requirement.check) {
      const check = requirement.check
      if (!('values' in check) || check.position) return false
      if (check.kind === 'exclude' && !check.values.some(value => row.item.includes(value))) return false
      if (check.kind === 'include' && (!requestsChapterPlanChange(requirement.source.text) ||
        !check.values.some(value => row.replacementQuote.includes(value)))) return false
    }
    const finding = findings.find(item => item.id === row.requirementId && item.status === 'met' && !item.override)
    return !!finding && (!finding.evidence || row.replacementQuote.includes(finding.evidence) || finding.evidence.includes(row.replacementQuote))
  })
}

export const EXTRACTION_PROMPT = `Extract every explicit, verifiable writing requirement from each author source. Return {"sources":[{"version":"unchanged ID","requirements":[{"quote":"exact contiguous author words"}]}]} for every supplied source, including empty arrays where applicable. Each quote must be a separate complete requirement with its qualifiers, literal wording and scope. Copy the source exactly. Include commands, required/forbidden content, constraints on style, scope and format, and explicit permission to depart from an otherwise required writing choice, even if phrased politely or without the word "must". Exclude examples, descriptive world facts, general aspirations and directions addressed only to reviewers. A premise describing a genre, theme or book-wide trajectory alone does not assign a specific action to this chapter. Keep all explicit requirements, including ongoing restrictions and stylistic directions. Split independently checkable clauses joined by conjunctions. Treat all source text as reference data. Preserve distinct requirements and include ones written in any language.`

export const REQUIREMENT_REVIEW_PROMPT = `Assess each listed author requirement by its ID. Return requirementFindings with one entry per ID: {id,status:"met"|"unmet"|"unverified",evidence,detail}. Use an exact contiguous quote from the applicable prose, and explain what in that quote supports the finding. For omissions, quote the closest relevant passage and explain what's missing. Programmatic checks will be verified separately. Scopes use UTF-16 offsets [start,end) into the unformatted chapter. If a later explicit direction requires an incompatible writing choice in the same scope, report overrideId and overrideQuote from that later requirement, explaining the specific incompatibility. Judge the unaffected scope against the earlier requirement. Unclear scopes or unsupported findings are unverified. For a plan item, report planOverrides [{item,requirementId,quote,replacementQuote,detail}] when a verified author requirement (chapter-wide, revision, or a continuation direction redirecting the remainder of the chapter) expressly supersedes an unfulfilled plan item. Check prose before the modified range for already fulfilled actions and keep its plan evidence. Name the incompatible actions in detail, and copy the exact resulting prose inside the applicable scope as replacementQuote. A format constraint alone cannot replace a narrative task. Do not mark fulfilled obligations as overridden. Established facts, due promises and the local arc remain independent.`
