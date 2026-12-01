import { createHash } from 'node:crypto'
import type { WritingReference } from './generation-writing-context'
import type { Evidence, SerialState } from './serial-continuity'
import type { ActivatableLoreCard } from './lore-activation'
import type { getSupabaseAdmin } from './supabase-admin'

type Client = ReturnType<typeof getSupabaseAdmin>
type ReferenceCard = ActivatableLoreCard & { id?: string; content: string; entity_state: unknown }
type Candidate = WritingReference & { names: string[] }

const version = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const normalize = (text: string) => text.normalize('NFKC').toLowerCase()
const words = new Intl.Segmenter(undefined, { granularity: 'word' })
const lexical = (text: string) => [...words.segment(normalize(text))].filter(item => item.isWordLike).map(item => item.segment)

export function writingReferenceCatalog(state: SerialState, sequence: number, cards: ReferenceCard[]): Candidate[] {
  const create = (kind: Candidate['kind'], key: string, value: string, evidence?: Evidence, names: string[] = [key]): Candidate => ({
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
  const tokens = lexical(text)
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

function relevance(text: string, item: Candidate, aliasNames: string[], query: ReturnType<typeof recallTerms>) {
  if (query.chapter && item.chapter && item.chapter !== query.chapter) return 0
  const content = normalize(item.label + ' ' + item.value)
  const names = [...item.names, ...aliasNames.filter(name => mentions(content, name))]
  const exact = Math.max(0, ...names.filter(name => mentions(text, name) || aliasNames.includes(name)).map(name => 10 + name.length))
  // A compound like 黄铜钥匙 can identify a record within a longer label.
  // An isolated shared noun cannot pick among similar objects.
  const compound = Math.max(0, ...[...query.hanPhrases].filter(phrase => content.includes(phrase)).map(phrase => phrase.length))
  const contentWords = query.english.length ? new Set(lexical(content)) : undefined
  const overlap = query.english.filter(word => contentWords?.has(word)).length
  return Math.max(exact, compound, overlap > 1 ? overlap : 0)
}

export function selectWritingReferences(catalog: Candidate[], directions: string, selected: readonly string[] = []) {
  if (!directions.trim() && !selected.length) return []
  const aliasNames = catalog.filter(item => item.kind === 'lore' &&
    item.names.some(name => mentions(directions, name))).flatMap(item => item.names)
  const query = recallTerms(directions)
  const matches = catalog.filter(item => item.kind !== 'promise').map(item => ({ item, rank: relevance(directions, item, aliasNames, query) }))
    .filter(({ rank }) => rank > 0)
    .sort((a, b) => b.rank - a.rank || (b.item.chapter ?? 0) - (a.item.chapter ?? 0))
  return [...new Map([...selected.flatMap(id => catalog.find(item => item.id === id) ?? []),
    ...matches.filter(({ item, rank }) => !matches.some(other => other.item.kind === item.kind && other.rank >= rank + 2 &&
      item.kind === 'fact' && (item.label.includes(other.item.label) || other.item.label.includes(item.label)))).slice(0, 8).map(({ item }) => item)].map(item => [item.id, item])).values()]
}

export async function writingReferencesForRequest(client: Client, storyId: string, catalog: Candidate[],
  directions: { key: string; text: string }[], selected: readonly string[] = [], requestId: string) {
  const manual = selected.map(id => catalog.find(item => item.id === id))
  if (manual.some(item => !item)) throw new Error('Reference selection is stale')
  const matching = directions.map(direction => {
    const automatic = selectWritingReferences(catalog, direction.text)
    const chosen = direction.key === requestId ? manual.filter(item => item !== undefined) : []
    return { key: direction.key, entries: [...new Map([...chosen, ...automatic].map(item => [item.id, item])).values()] }
  })
  const unique = new Map([...manual.filter(item => item !== undefined), ...matching.flatMap(item => item.entries),
    ...catalog.filter(item => item.kind === 'promise').slice(0, 8)].map(item => [item.id, item]))
  const references = await verifyWritingReferences(client, storyId, [...unique.values()].slice(0, 24))
  const referenceBindings = Object.fromEntries(matching.filter(item => item.entries.length)
    .map(item => [item.key, item.entries.map(entry => entry.id)]))
  return { references, referenceBindings }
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
    id, kind, label, chapter, ...(verified ? { value, ...(review && { quote }) } : { status: 'unverified' }),
  })))}`
}
