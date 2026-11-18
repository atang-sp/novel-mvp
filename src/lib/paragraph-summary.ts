import { createHash } from 'node:crypto'
import type { getSupabaseAdmin } from '@/lib/supabase-admin'
import { normalizeProseNewlines } from './prose-paragraphs'

export function paragraphHashes(content: string): string[] {
  return [...new Set(normalizeProseNewlines(content).split(/\n[ \t]*\n/)
    .map(item => item.replace(/^[ \t\n]+|[ \t\n]+$/g, ''))
    .filter(item => [...item].length >= 45)
    .map(item => createHash('sha256').update(item).digest('hex')))]
}

export async function hasEarlierParagraph(admin: ReturnType<typeof getSupabaseAdmin>, storyId: string, sequence: number, content: string): Promise<boolean> {
  const hashes = paragraphHashes(content)
  for (let index = 0; index < hashes.length; index += 100) {
    const { data, error } = await admin.from('story_paragraph_summaries').select('paragraph_hash')
      .eq('story_id', storyId).lt('sequence', sequence).in('paragraph_hash', hashes.slice(index, index + 100)).limit(1)
    if (error) throw new Error('Paragraph summaries unavailable')
    if (data?.length) return true
  }
  return false
}
