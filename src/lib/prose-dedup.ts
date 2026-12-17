import { DISCIPLINE_EXEMPLARS } from './prompts/discipline-exemplars'
import { normalizeProseNewlines, proseParagraphSpans } from './prose-paragraphs'

export interface RecentChapterProse {
  chapter: number
  content: string
}

export interface CrossChapterSentenceOverlap {
  quote: string
  priorChapter: number
  priorQuote: string
  similarity: number
  paragraph: number
}

export interface CrossChapterParagraphOverlap {
  quote: string
  priorChapter: number
  overlapRatio: number
  sharedNgrams: number
  paragraph: number
}

export interface CrossChapterOverlapReport {
  maxChapterOverlap: number
  overlappingSentences: CrossChapterSentenceOverlap[]
  overlappingParagraphs: CrossChapterParagraphOverlap[]
  exceeded: boolean
}

export interface DisciplineClicheMatch {
  id: string
  quote: string
  label: string
  suggestion: string
  tier: 'hard' | 'soft'
  paragraph: number
}

export interface DisciplineClicheReport {
  matches: DisciplineClicheMatch[]
  hardCount: number
  softCount: number
  exceeded: boolean
}

export interface DisciplineClicheRule {
  id: string
  tier: 'hard' | 'soft'
  pattern: RegExp
  label: string
  suggestion: string
  locales: readonly ('zh' | 'zh-TW')[]
}

const DEFAULT_WINDOW_SIZE = 5
const DEFAULT_SENTENCE_MIN_CHARS = 14
const DEFAULT_NEAR_SENTENCE_MIN_CHARS = 18
const DEFAULT_SENTENCE_JACCARD_THRESHOLD = 0.65
const DEFAULT_SENTENCE_NGRAM_THRESHOLD = 0.55
const DEFAULT_PARAGRAPH_MIN_CHARS = 30
const DEFAULT_PARAGRAPH_OVERLAP_THRESHOLD = 0.28
const DEFAULT_PARAGRAPH_MIN_SHARED_NGRAMS = 10
const DEFAULT_MAX_CHAPTER_OVERLAP_THRESHOLD = 0.22
const DEFAULT_MAX_FINDINGS = 4

export function normalizeProseForNgram(text: string): string {
  return normalizeProseNewlines(text).replace(/[\s\p{P}\p{S}]/gu, '')
}

export function extractCharNgrams(normalized: string, n = 5): Set<string> {
  const chars = [...normalized]
  const set = new Set<string>()
  if (chars.length < n || n < 1) return set
  for (let i = 0; i <= chars.length - n; i++) {
    set.add(chars.slice(i, i + n).join(''))
  }
  return set
}

function charBigrams(normalized: string): Set<string> {
  return extractCharNgrams(normalized, 2)
}

export function charBigramJaccard(a: string, b: string): number {
  const sa = charBigrams(a)
  const sb = charBigrams(b)
  if (sa.size === 0 || sb.size === 0) return 0
  let intersection = 0
  for (const item of sa) {
    if (sb.has(item)) intersection++
  }
  return intersection / (sa.size + sb.size - intersection)
}

export function ngramContainment(needle: Set<string>, haystack: Set<string>): { ratio: number; shared: number } {
  if (needle.size === 0 || haystack.size === 0) return { ratio: 0, shared: 0 }
  let shared = 0
  for (const item of needle) {
    if (haystack.has(item)) shared++
  }
  return { ratio: shared / needle.size, shared }
}

interface ParsedSentence {
  raw: string
  norm: string
  charLen: number
  fiveGrams: Set<string>
}

function extractSentences(text: string, minChars: number): ParsedSentence[] {
  const sentences: ParsedSentence[] = []
  for (const match of normalizeProseNewlines(text).matchAll(/[^。！？!?\n]+[。！？!?]?/gu)) {
    const raw = match[0].trim()
    const norm = normalizeProseForNgram(raw)
    const charLen = [...norm].length
    if (charLen >= minChars) {
      sentences.push({
        raw,
        norm,
        charLen,
        fiveGrams: extractCharNgrams(norm, 5),
      })
    }
  }
  return sentences
}

export function detectCrossChapterProseOverlap(
  draftText: string,
  recentChapters: readonly RecentChapterProse[],
  options?: {
    windowSize?: number
    sentenceMinChars?: number
    sentenceJaccardThreshold?: number
    paragraphMinChars?: number
    paragraphOverlapThreshold?: number
    maxFindings?: number
  },
): CrossChapterOverlapReport {
  const windowSize = options?.windowSize ?? DEFAULT_WINDOW_SIZE
  const sentenceMinChars = options?.sentenceMinChars ?? DEFAULT_SENTENCE_MIN_CHARS
  const sentenceJaccardThreshold = options?.sentenceJaccardThreshold ?? DEFAULT_SENTENCE_JACCARD_THRESHOLD
  const paragraphMinChars = options?.paragraphMinChars ?? DEFAULT_PARAGRAPH_MIN_CHARS
  const paragraphOverlapThreshold = options?.paragraphOverlapThreshold ?? DEFAULT_PARAGRAPH_OVERLAP_THRESHOLD
  const maxFindings = options?.maxFindings ?? DEFAULT_MAX_FINDINGS

  const windowChapters = [...recentChapters]
    .filter(item => item.content.trim().length > 0)
    .sort((a, b) => a.chapter - b.chapter)
    .slice(-windowSize)

  if (!draftText.trim() || windowChapters.length === 0) {
    return {
      maxChapterOverlap: 0,
      overlappingSentences: [],
      overlappingParagraphs: [],
      exceeded: false,
    }
  }

  const priorIndex = windowChapters.map(ch => {
    const norm = normalizeProseForNgram(ch.content)
    return {
      chapter: ch.chapter,
      fiveGrams: extractCharNgrams(norm, 5),
      sentences: extractSentences(ch.content, sentenceMinChars),
    }
  })

  const draftNorm = normalizeProseForNgram(draftText)
  const draftFiveGrams = extractCharNgrams(draftNorm, 5)
  let maxChapterOverlap = 0
  if (draftFiveGrams.size >= 20) {
    for (const prior of priorIndex) {
      const { ratio } = ngramContainment(draftFiveGrams, prior.fiveGrams)
      if (ratio > maxChapterOverlap) maxChapterOverlap = ratio
    }
  }

  const spans = proseParagraphSpans(draftText)
  const sentenceMatches: CrossChapterSentenceOverlap[] = []
  const paragraphMatches: CrossChapterParagraphOverlap[] = []

  for (let i = 0; i < spans.length; i++) {
    const paragraphNum = i + 1
    const paraRaw = normalizeProseNewlines(draftText.slice(spans[i].start, spans[i].end)).trim()
    if (!paraRaw) continue

    const sentences = extractSentences(paraRaw, sentenceMinChars)
    for (const sentence of sentences) {
      let bestMatch: CrossChapterSentenceOverlap | null = null
      for (const prior of priorIndex) {
        for (const priorSentence of prior.sentences) {
          let similarity = 0
          if (sentence.norm === priorSentence.norm) {
            similarity = 1
          } else if (
            sentence.charLen >= DEFAULT_NEAR_SENTENCE_MIN_CHARS &&
            priorSentence.charLen >= DEFAULT_NEAR_SENTENCE_MIN_CHARS
          ) {
            const jaccard = charBigramJaccard(sentence.norm, priorSentence.norm)
            const containment = ngramContainment(sentence.fiveGrams, priorSentence.fiveGrams).ratio
            if (jaccard >= sentenceJaccardThreshold || containment >= DEFAULT_SENTENCE_NGRAM_THRESHOLD) {
              similarity = Math.max(jaccard, containment)
            }
          }
          if (similarity > 0 && (!bestMatch || similarity > bestMatch.similarity)) {
            bestMatch = {
              quote: sentence.raw.slice(0, 200),
              priorChapter: prior.chapter,
              priorQuote: priorSentence.raw.slice(0, 200),
              similarity,
              paragraph: paragraphNum,
            }
          }
        }
      }
      if (bestMatch) {
        sentenceMatches.push(bestMatch)
      }
    }

    const paraNorm = normalizeProseForNgram(paraRaw)
    if ([...paraNorm].length >= paragraphMinChars) {
      const paraFiveGrams = extractCharNgrams(paraNorm, 5)
      let bestPara: CrossChapterParagraphOverlap | null = null
      for (const prior of priorIndex) {
        const { ratio, shared } = ngramContainment(paraFiveGrams, prior.fiveGrams)
        if (ratio >= paragraphOverlapThreshold && shared >= DEFAULT_PARAGRAPH_MIN_SHARED_NGRAMS) {
          if (!bestPara || ratio > bestPara.overlapRatio) {
            const firstSentence = paraRaw.match(/[^。！？!?\n]+[。！？!?]?/u)?.[0] ?? paraRaw
            bestPara = {
              quote: firstSentence.trim().slice(0, 120),
              priorChapter: prior.chapter,
              overlapRatio: ratio,
              sharedNgrams: shared,
              paragraph: paragraphNum,
            }
          }
        }
      }
      if (bestPara) {
        paragraphMatches.push(bestPara)
      }
    }
  }

  sentenceMatches.sort((a, b) => b.similarity - a.similarity)
  paragraphMatches.sort((a, b) => b.overlapRatio - a.overlapRatio)

  const overlappingSentences = sentenceMatches.slice(0, maxFindings)
  const overlappingParagraphs = paragraphMatches.slice(0, maxFindings)
  const exceeded =
    overlappingSentences.length > 0 ||
    overlappingParagraphs.length > 0 ||
    maxChapterOverlap >= DEFAULT_MAX_CHAPTER_OVERLAP_THRESHOLD

  return {
    maxChapterOverlap,
    overlappingSentences,
    overlappingParagraphs,
    exceeded,
  }
}

export const DISCIPLINE_CLICHE_PATTERNS: readonly DisciplineClicheRule[] = [
  {
    id: 'template-know-wrong',
    tier: 'hard',
    pattern: /(?:知不知道|知道)自己[错錯]哪(?:里|裡|儿|兒)?了(?:吗|嗎)?/gu,
    label: '模板化问错套话',
    suggestion: '改为针对本章具体过失事实与隐瞒动机的直接追问，不要泛泛问“知不知道错了”。',
    locales: ['zh', 'zh-TW'],
  },
  {
    id: 'template-recite-rule',
    tier: 'hard',
    pattern: /(?:家[规規法]|规矩|規矩)是什[么麼][，,]?自己(?:背|说|說)(?:一遍|出来|出來)/gu,
    label: '模板化背规矩流程',
    suggestion: '去掉“背规矩”程序化台词，让惩罚直接围绕此刻的矛盾和后果展开。',
    locales: ['zh', 'zh-TW'],
  },
  {
    id: 'template-confess-error',
    tier: 'hard',
    pattern: /自己(?:说说|說說|交代)犯了什[么麼][错錯]/gu,
    label: '流水线审讯开头',
    suggestion: '由施罚者直接点破具体症结或出示证据，避免让受罚者复述标准答案。',
    locales: ['zh', 'zh-TW'],
  },
  {
    id: 'cliche-tide-pain',
    tier: 'soft',
    pattern: /(?:疼痛|羞[耻恥]感?|屈辱感?|痛感)(?:像|如)潮水(?:一般|般)?[涌湧][来來]/gu,
    label: '高频痛感/羞耻陈词',
    suggestion: '改写为具体的肌肉抽搐、皮肤发烫、呼吸发紧或羞耻的生理细节。',
    locales: ['zh', 'zh-TW'],
  },
  {
    id: 'cliche-red-hot-iron',
    tier: 'soft',
    pattern: /(?:像|如同|仿佛|彷彿)[烧燒][红紅]的烙[铁鐵]/gu,
    label: '高频比喻陈词',
    suggestion: '删去“烙铁”套话，描写刑具落肉瞬间不同的破空声、震颤与钝痛/锐痛差异。',
    locales: ['zh', 'zh-TW'],
  },
  {
    id: 'cliche-dignity-shattered',
    tier: 'soft',
    pattern: /尊[严嚴]碎了一地/gu,
    label: '高频情绪陈词',
    suggestion: '通过躲闪视线、攥紧衣角或声音走调等具体反应来体现难堪，而非概括“尊严碎了一地”。',
    locales: ['zh', 'zh-TW'],
  },
  {
    id: 'cliche-reason-collapsed',
    tier: 'soft',
    pattern: /理智[彻徹]底崩[塌潰]/gu,
    label: '高频崩溃陈词',
    suggestion: '描写具体的失控细节（如求饶改口、手脚乱缩、语无伦次），取代抽象总结。',
    locales: ['zh', 'zh-TW'],
  },
  {
    id: 'cliche-tears-blurred',
    tier: 'soft',
    pattern: /[泪淚]水模糊了[视視][线線]/gu,
    label: '高频哭泣陈词',
    suggestion: '用眼眶酸胀、泪珠砸在手背或视线晃动等动作替代固定套话。',
    locales: ['zh', 'zh-TW'],
  },
  {
    id: 'cliche-dead-silence',
    tier: 'soft',
    pattern: /(?:死一般的寂[静靜]|屋[里裡][静靜]得可怕|[时時][间間](?:仿佛|彷彿|似乎)[静靜]止)/gu,
    label: '高频气氛陈词',
    suggestion: '用具体环境声响（钟表走动、纸页翻动、呼吸声）烘托静默压迫感。',
    locales: ['zh', 'zh-TW'],
  },
  {
    id: 'cliche-air-pressure',
    tier: 'soft',
    pattern: /(?:低[气氣][压壓]得[吓嚇]人|[气氣][压壓]低得[吓嚇]人)/gu,
    label: '高频气压陈词',
    suggestion: '通过施罚者的目光停顿、动作放慢或语气变化传递压迫，不用“低气压”概括。',
    locales: ['zh', 'zh-TW'],
  },
  {
    id: 'cliche-knees-soft',
    tier: 'soft',
    pattern: /[双雙]腿一[软軟][，,]?(?:差点|差點)?跪(?:了)?下去/gu,
    label: '高频腿软陈词',
    suggestion: '写出脚踝打颤、扶住桌沿或膝弯绷不住的独特动作，避免套用固定句式。',
    locales: ['zh', 'zh-TW'],
  },
]

export function detectDisciplineCliches(
  draftText: string,
  locale: 'zh' | 'zh-TW' = 'zh',
): DisciplineClicheReport {
  if (!draftText.trim()) {
    return { matches: [], hardCount: 0, softCount: 0, exceeded: false }
  }
  const activeRules = DISCIPLINE_CLICHE_PATTERNS.filter(rule => rule.locales.includes(locale))
  const spans = proseParagraphSpans(draftText)
  const matches: DisciplineClicheMatch[] = []
  const seen = new Set<string>()
  let hardCount = 0
  let softCount = 0

  for (let i = 0; i < spans.length; i++) {
    const paragraphNum = i + 1
    const paraText = draftText.slice(spans[i].start, spans[i].end)
    for (const rule of activeRules) {
      rule.pattern.lastIndex = 0
      for (const match of paraText.matchAll(rule.pattern)) {
        const quote = match[0]
        const key = `${rule.id}::${paragraphNum}::${quote}`
        if (seen.has(key)) continue
        seen.add(key)
        if (rule.tier === 'hard') hardCount++
        else softCount++
        matches.push({
          id: rule.id,
          quote,
          label: rule.label,
          suggestion: rule.suggestion,
          tier: rule.tier,
          paragraph: paragraphNum,
        })
      }
      rule.pattern.lastIndex = 0
    }
  }

  return {
    matches,
    hardCount,
    softCount,
    exceeded: hardCount >= 1 || matches.length >= 2,
  }
}

export interface ExemplarCopyMatch {
  exemplarId: string
  quote: string
  copiedSpan: string
  lcsChars: number
  overlapRatio: number
  paragraph: number
}

export interface ExemplarCopyReport {
  matches: ExemplarCopyMatch[]
  maxLcsChars: number
  maxOverlapRatio: number
  exceeded: boolean
}

const DEFAULT_EXEMPLAR_LCS_THRESHOLD = 12
const DEFAULT_EXEMPLAR_OVERLAP_THRESHOLD = 0.15

function longestCommonSubstring(a: string, b: string): { length: number; substring: string } {
  if (!a || !b) return { length: 0, substring: '' }
  const ca = [...a]
  const cb = [...b]
  if (ca.length === 0 || cb.length === 0) return { length: 0, substring: '' }
  let prev = new Uint16Array(cb.length + 1)
  let curr = new Uint16Array(cb.length + 1)
  let bestLen = 0
  let bestEndA = 0
  for (let i = 1; i <= ca.length; i++) {
    curr.fill(0)
    for (let j = 1; j <= cb.length; j++) {
      if (ca[i - 1] === cb[j - 1]) {
        const val = prev[j - 1] + 1
        curr[j] = val
        if (val > bestLen) {
          bestLen = val
          bestEndA = i
        }
      }
    }
    const tmp = prev
    prev = curr
    curr = tmp
  }
  return {
    length: bestLen,
    substring: bestLen > 0 ? ca.slice(bestEndA - bestLen, bestEndA).join('') : '',
  }
}

export function detectExemplarCopy(
  draftText: string,
  locale: 'zh' | 'zh-TW' = 'zh',
  options?: { lcsThreshold?: number; overlapThreshold?: number },
): ExemplarCopyReport {
  const pool = DISCIPLINE_EXEMPLARS[locale]
  if (!draftText.trim() || !pool || pool.length === 0) {
    return { matches: [], maxLcsChars: 0, maxOverlapRatio: 0, exceeded: false }
  }

  const lcsThreshold = options?.lcsThreshold ?? DEFAULT_EXEMPLAR_LCS_THRESHOLD
  const overlapThreshold = options?.overlapThreshold ?? DEFAULT_EXEMPLAR_OVERLAP_THRESHOLD

  const draftNorm = normalizeProseForNgram(draftText)
  const draftFiveGrams = extractCharNgrams(draftNorm, 5)
  const spans = proseParagraphSpans(draftText)

  const parsedSentences: { paragraph: number; raw: string; norm: string; fiveGrams: Set<string> }[] = []
  for (let i = 0; i < spans.length; i++) {
    const paraRaw = normalizeProseNewlines(draftText.slice(spans[i].start, spans[i].end)).trim()
    if (!paraRaw) continue
    for (const s of extractSentences(paraRaw, 6)) {
      parsedSentences.push({
        paragraph: i + 1,
        raw: s.raw,
        norm: s.norm,
        fiveGrams: s.fiveGrams,
      })
    }
  }

  let maxLcsChars = 0
  let maxOverlapRatio = 0
  const matches: ExemplarCopyMatch[] = []

  for (const ex of pool) {
    const exNorm = normalizeProseForNgram(ex.text)
    const exFiveGrams = extractCharNgrams(exNorm, 5)
    const lcs = longestCommonSubstring(draftNorm, exNorm)
    const { ratio: overlapRatio } = ngramContainment(exFiveGrams, draftFiveGrams)

    if (lcs.length > maxLcsChars) maxLcsChars = lcs.length
    if (overlapRatio > maxOverlapRatio) maxOverlapRatio = overlapRatio

    if (lcs.length >= lcsThreshold || overlapRatio >= overlapThreshold) {
      let located = lcs.substring
        ? parsedSentences.find(s => s.norm.includes(lcs.substring))
        : undefined
      if (!located && parsedSentences.length > 0) {
        let bestScore = -1
        for (const s of parsedSentences) {
          const { shared } = ngramContainment(s.fiveGrams, exFiveGrams)
          if (shared > bestScore) {
            bestScore = shared
            located = s
          }
        }
      }
      const fallbackRaw = normalizeProseNewlines(draftText).trim().slice(0, 120)
      matches.push({
        exemplarId: ex.id,
        quote: (located?.raw ?? fallbackRaw).slice(0, 200),
        copiedSpan: lcs.substring,
        lcsChars: lcs.length,
        overlapRatio,
        paragraph: located?.paragraph ?? 1,
      })
    }
  }

  return {
    matches,
    maxLcsChars,
    maxOverlapRatio,
    exceeded: matches.length > 0,
  }
}
