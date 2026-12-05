import type { RefillTarget } from './refill-target'
import { hash } from '@/lib/author-requirements'
import type { InstructionSource } from '@/lib/chapter-instructions'
import type { ChapterInstructionInput } from '@/lib/resolve-chapter-instructions'
import type { getSupabaseAdmin } from '@/lib/supabase-admin'

export function receiptInstructionInput(input: ChapterInstructionInput) {
  return {
    prompt: input.prompt,
    requestIds: input.prompt_request_ids ?? [],
    state: input.instruction_state ?? {},
  }
}

export async function issueChapterReceipt(admin: ReturnType<typeof getSupabaseAdmin>, data: {
  storyId: string; userId: string; chapterId: string; sequence: number; content: string
  memorySequence: number; contextVersion: number; input: ChapterInstructionInput
  refill?: RefillTarget & { planVersion: string | null }
  sources?: InstructionSource[]; decision: 'passed' | 'skipped' | 'adopted'
}) {
  const input = { ...receiptInstructionInput(data.input), ...(data.refill && { refill: data.refill }) }
  return admin.rpc('issue_story_review_receipt', {
    p_story_id: data.storyId, p_user_id: data.userId, p_sequence: data.sequence,
    p_content_hash: hash(data.content), p_reviewed_memory_sequence: data.memorySequence,
    p_context_version: data.contextVersion, p_chapter_id: data.chapterId,
    p_instruction_input: input,
    p_instruction_version: hash(JSON.stringify({ input, sources: data.sources ?? [] })),
    p_decision: data.decision,
  })
}
