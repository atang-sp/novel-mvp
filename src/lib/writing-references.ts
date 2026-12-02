import { createHash } from 'node:crypto'
import type { WritingReference } from './generation-writing-context'
import type { Evidence, SerialState } from './serial-continuity'
import type { ActivatableLoreCard } from './lore-activation'
import type { getSupabaseAdmin } from './supabase-admin'

type Client = ReturnType<typeof getSupabaseAdmin>
type ReferenceCard = ActivatableLoreCard & { id?: string; content: string; entity_state: unknown }
export type ReferenceCandidate = WritingReference & { names: string[] }

const version = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const normalize = (text: string) => text.normalize('NFKC').toLowerCase()
const words = new Intl.Segmenter(undefined, { granularity: 'word' })
const lexical = (text: string) => [...words.segment(normalize(text))].filter(item => item.isWordLike).map(item => item.segment)

export function writingReferenceCatalog(state: SerialState, sequence: number, cards: ReferenceCard[]): ReferenceCandidate[] {
  const create = (kind: ReferenceCandidate['kind'], key: string, value: string, evidence?: Evidence, names: string[] = [key]): ReferenceCandidate => ({
    id: kind + ':' + version(key).slice(0, 32), kind, label: key.slice(0, 300),
    value: value.slice(0, 600), chapter: evidence?.chapter, quote: evidence?.quote, names,
  })
  const before = (evidence: Evidence) => evidence.chapter < sequence
  return [
    ...state.facts.filter(item => before(item.evidence)).map(item => create('fact', item.key, item.value, item.evidence)),
    ...state.characters.filter(item => before(item.stateEvidence ?? item.evidence)).map(item => ({
      ...create('character', item.name, [item.role, item.physicalState, item.mentalState].filter(Boolean).join('；') || item.name,
        item.stateEvidence ?? item.evidence, [item.name, ...item.aliases]),
      id: 'character:' + version(item.id).slice(0, 32),
    })),
    ...state.promises.filter(item => !item.resolvedBy && item.dueChapter <= sequence && before(item.evidence)).map(item => ({
      ...create('promise', item.description, item.description, item.evidence),
      id: 'promise:' + version(item.id).slice(0, 32),
    })),
    ...cards.filter(card => !card.archived && card.name !== '全书连续性档案' && card.content.trim() &&
      (card.entity_state as { source?: string } | null)?.source !== 'memory-worker').map(card => ({
      ...create('lore', card.name, card.content, undefined, [card.name, ...card.aliases ?? []]),
      id: 'lore:' + version(card.id ?? card.name).slice(0, 32),
    })),
  ]
}

function mentions(text: string, name: string) {
  const key = normalize(name).trim()
  return key.length >= 2 && (/^\w+$/u.test(key)
    ? lexical(text).includes(key) : normalize(text).includes(key))
}

function recallTerms(text: string) {
  const tokens = lexical(text).filter(token => token !== '的')
  const hanPhrases = new Set<string>()
  for (let index = 0; index < tokens.length; index++) {
    for (let size = 2; size <= 5 && index + size <= tokens.length; size++) {
      const phrase = tokens.slice(index, index + size).join('')
      if (/^[\p{Script=Han}]{4,}$/u.test(phrase)) hanPhrases.add(phrase)
    }
  }
  const english = tokens.filter(term => /^[a-z]{4,}$/u.test(term) &&
    !/^(?:previously|already|original|before|using|write|with|that|from|chapter|known|identify)$/.test(term))
  const chapter = /第\s*(\d+)\s*章|\bchapter\s+(\d+)\b/i.exec(text)
  return { hanPhrases, english: [...new Set(english)], chapter: chapter ? Number(chapter[1] ?? chapter[2]) : undefined }
}

function relevance(text: string, item: ReferenceCandidate, aliases: { mention: string; names: string[] }[], query: ReturnType<typeof recallTerms>) {
  if (query.chapter && item.chapter && item.chapter !== query.chapter) return { rank: 0, anchor: '' }
  const content = normalize(item.label + ' ' + item.value)
  const compact = content.replace(/的/g, '')
  const matchingAliases = aliases.filter(group => group.names.some(name => mentions(content, name)))
  const mentionedNames = [...item.names.filter(name => mentions(text, name)), ...matchingAliases.map(group => group.mention)]
  const exact = Math.max(0, ...mentionedNames.map(name => 10 + name.length))
  // A compound like 黄铜钥匙 can identify a record within a longer label.
  // An isolated shared noun cannot pick among similar objects.
  const anchor = [...query.hanPhrases].filter(phrase => compact.includes(phrase))
    .sort((a, b) => b.length - a.length)[0] ?? normalize(matchingAliases[0]?.mention ?? '')
  const contentWords = query.english.length ? new Set(lexical(content)) : undefined
  const overlap = query.english.filter(word => contentWords?.has(word)).length
  return { rank: Math.max(exact, anchor.length, overlap > 1 ? overlap : 0), anchor }
}

function rankedReferences(catalog: ReferenceCandidate[], directions: string) {
  if (!directions.trim()) return []
  const aliases = catalog.filter(item => item.kind === 'lore' || item.kind === 'character').flatMap(item => {
    const mention = item.names.find(name => mentions(directions, name))
    return mention ? [{ mention, names: item.names }] : []
  })
  const query = recallTerms(directions)
  const matches = catalog.filter(item => item.kind !== 'promise').map(item => ({
    item, ...relevance(directions, item, aliases, query),
  })).filter(({ rank }) => rank > 0)
  return matches.filter(({ item, anchor }) => !anchor || !matches.some(other => other.item.kind === item.kind &&
    other.anchor.length > anchor.length && other.anchor.includes(anchor)))
    .sort((a, b) => b.rank - a.rank || (b.item.chapter ?? 0) - (a.item.chapter ?? 0))
}

export function selectWritingReferences(catalog: ReferenceCandidate[], directions: string, selected: readonly string[] = []) {
  const matches = rankedReferences(catalog, directions)
  const chosen = new Set(selected)
  const selectedAnchors = new Set(matches.filter(match => chosen.has(match.item.id) && match.anchor)
    .map(match => match.item.kind + ':' + match.anchor))
  const automatic = matches.filter(match => chosen.has(match.item.id) || !selectedAnchors.has(match.item.kind + ':' + match.anchor))
  return [...new Map([...selected.flatMap(id => catalog.find(item => item.id === id) ?? []),
    ...automatic.slice(0, 8).map(({ item }) => item)].map(item => [item.id, item])).values()]
}

export function ambiguousReferenceTarget(target: ReferenceCandidate[], directions: string) {
  const anchors = new Set<string>()
  for (const { item, anchor } of rankedReferences(target, directions)) {
    if (item.kind !== 'fact' || !anchor) continue
    if (anchors.has(anchor)) return true
    anchors.add(anchor)
  }
  return false
}

export function referenceAliases(catalog: ReferenceCandidate[], facts: WritingReference[]) {
  return catalog.filter(item => ['lore', 'character'].includes(item.kind) && item.names.length > 1 &&
    facts.some(fact => fact.id === item.id || item.names.some(name => mentions(fact.label + ' ' + fact.value, name))))
    .map(item => item.names)
}

export async function writingReferencesForRequest(client: Client, storyId: string, catalog: ReferenceCandidate[],
  directions: { key: string; text: string }[], selected: readonly string[] = [], selectionSource: string) {
  const manual = selected.map(id => catalog.find(item => item.id === id))
  if (manual.some(item => !item)) throw new Error('Reference selection is stale')
  const matching = directions.map(direction => {
    const entries = selectWritingReferences(catalog, direction.text, direction.key === selectionSource ? selected : [])
    return { key: direction.key, entries }
  })
  const unique = new Map([...manual.filter(item => item !== undefined), ...matching.flatMap(item => item.entries),
    ...catalog.filter(item => item.kind === 'promise').slice(0, 8)].map(item => [item.id, item]))
  const references = await verifyWritingReferences(client, storyId, [...unique.values()].slice(0, 24))
  const referenceBindings = Object.fromEntries(matching.filter(item => item.entries.length)
    .map(item => [item.key, item.entries.map(entry => entry.id)]))
  return { references, referenceBindings, manualReferenceIds: selected.length ? [...selected] : undefined }
}

export async function verifyWritingReferences(client: Client, storyId: string, entries: WritingReference[]): Promise<WritingReference[]> {
  const chapters = [...new Set(entries.flatMap(entry => entry.chapter ?? []))]
  const texts = new Map<number, string>()
  if (chapters.length) {
    const { data, error } = await client.from('story_segments').select('sequence, content')
      .eq('story_id', storyId).in('sequence', chapters)
    if (error) throw new Error('Cannot read referenced chapters')
    for (const row of data ?? []) texts.set(row.sequence, row.content)
  }
  const versions = new Map([...texts].map(([chapter, content]) => [chapter, version(content)]))
  return entries.map(entry => {
    const chapterText = entry.chapter ? texts.get(entry.chapter) : undefined
    return {
      id: entry.id, kind: entry.kind, label: entry.label, value: entry.value, chapter: entry.chapter, quote: entry.quote,
      verified: entry.kind === 'lore' || Boolean(entry.quote && chapterText?.includes(entry.quote)),
      version: version([entry.value, entry.quote, entry.chapter, entry.chapter && versions.get(entry.chapter)]),
    }
  })
}

export function formatWritingReferences(references: WritingReference[], review = false) {
  if (!references.length) return ''
  return `[本轮引用的关键设定 / Referenced story facts]\n${JSON.stringify(references.map(({ id, kind, label, chapter, value, quote, verified }) => ({
    id, kind, label, chapter, ...(verified ? { value, ...(review && { quote, source: kind === 'lore' ? 'lore' : 'serialFacts' }) } : { status: 'unverified' }),
  })))}`
}

export function withoutReferencedFacts(state: SerialState, references: WritingReference[]): SerialState {
  const facts = new Set(references.filter(item => item.kind === 'fact').map(item => item.id))
  if (!facts.size) return state
  return { ...state, facts: state.facts.filter(item => !facts.has('fact:' + version(item.key).slice(0, 32))) }
}

export function writingContextForSnapshot<T extends { references: WritingReference[] }>(context: T) {
  return {
    ...context,
    // A writing snapshot needs identity and provenance. The review reloads
    // the verifiable excerpt directly from the current source chapter.
    references: context.references.map(item => ({ ...item, quote: undefined })),
  }
}
