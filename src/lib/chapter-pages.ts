export const CHAPTER_BATCH_SIZE = 200

export type ChapterListing = { id: string; sequence: number; title: string | null }
export type ChapterBody = ChapterListing & { content: string; visibility_version?: number; review_status?: 'passed' | 'skipped' | 'unverified' }

type QueryClient = {
  from: (table: string) => any // eslint-disable-line @typescript-eslint/no-explicit-any
}

export async function listChapterDirectory(client: QueryClient, storyId: string, options: { after?: number; before?: number; latest?: boolean; shared?: boolean } = {}): Promise<ChapterListing[]> {
  let query = client.from(options.shared ? 'shared_story_segments' : 'story_segments').select('id, sequence, title').eq('story_id', storyId)
  if (options.before !== undefined) query = query.lt('sequence', options.before)
  else if (!options.latest) query = query.gt('sequence', options.after || 0)
  const descending = options.before !== undefined || Boolean(options.latest)
  const { data, error } = await query.order('sequence', { ascending: !descending }).limit(CHAPTER_BATCH_SIZE)
  if (error) throw new Error('CHAPTER_DIRECTORY_UNAVAILABLE')
  const batch = (data || []) as ChapterListing[]
  return descending ? batch.reverse() : batch
}
