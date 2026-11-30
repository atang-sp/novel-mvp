import type { ExportSegment } from '@/lib/story-export'
import { CHAPTER_BATCH_SIZE } from '@/lib/chapter-pages'
import type { ChapterBody, ChapterListing } from '@/lib/chapter-pages'

export async function fetchChapterDirectory(endpoint: string, options: { after?: number; before?: number; limit?: number; signal?: AbortSignal } = {}): Promise<ChapterListing[]> {
  const params = new URLSearchParams({ directory: '1', limit: String(options.limit || CHAPTER_BATCH_SIZE) })
  if (options.before !== undefined) params.set('before', String(options.before))
  else params.set('after', String(options.after || 0))
  const response = await fetch(`${endpoint}?${params}`, { cache: 'no-store', signal: options.signal })
  if (!response.ok) throw new Error('CHAPTER_DIRECTORY_UNAVAILABLE')
  const body = await response.json()
  if (!Array.isArray(body.chapters)) throw new Error('CHAPTER_DIRECTORY_UNAVAILABLE')
  return body.chapters as ChapterListing[]
}

export async function fetchChapterBatch(endpoint: string, after: number, limit: number): Promise<ChapterBody[]> {
  const response = await fetch(`${endpoint}?after=${after}&limit=${limit}`, { cache: 'no-store' })
  if (!response.ok) throw new Error('CHAPTERS_UNAVAILABLE')
  const body = await response.json()
  if (!Array.isArray(body.chapters)) throw new Error('CHAPTERS_UNAVAILABLE')
  return body.chapters as ChapterBody[]
}

export async function fetchWholeStory(endpoint: string, expectedCount: number): Promise<ExportSegment[]> {
  const chapters: ExportSegment[] = []
  let after = 0
  for (;;) {
    const batch = await fetchChapterBatch(endpoint, after, CHAPTER_BATCH_SIZE)
    if (batch.some(chapter => !Number.isSafeInteger(chapter.sequence) || chapter.sequence <= after || !chapter.content)) throw new Error('CHAPTERS_UNAVAILABLE')
    chapters.push(...batch.map(chapter => ({ ...chapter, title: chapter.title || undefined })))
    if (batch.length < CHAPTER_BATCH_SIZE) break
    after = batch.at(-1)!.sequence
  }
  if (chapters.length !== expectedCount) throw new Error('CHAPTERS_CHANGED')
  return chapters
}
