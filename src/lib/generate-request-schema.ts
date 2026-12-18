import { z } from 'zod'
import { MAX_CHAPTER_LENGTH } from '@/lib/chapter-limits'
import { instructionStateSchema } from '@/lib/chapter-instructions'
import { generationPromptReference, promptRequestIdsSchema } from '@/lib/generation-prompt'
import { factSelectionSchema } from '@/lib/generation-writing-context'
import { refillSchema } from '@/lib/refill-target'

export const requestSchema = z.object({
  requestId: z.string().uuid(), storyId: z.string().uuid(),
  ...generationPromptReference,
  recovery: z.object({
    revision: z.number().int().nonnegative(), throughEnd: z.boolean().optional(),
    next: z.union([z.literal(2), z.literal(3)]).optional(), baseState: instructionStateSchema.nullish(),
  }).optional(),
  refill: refillSchema.optional(),
  instruction: z.string().trim().max(4000),
  isDefaultInstruction: z.boolean().default(false),
  supplementalInstruction: z.string().trim().max(4000).optional(),
  promptRequestIds: promptRequestIdsSchema.optional(),
  referenceIds: factSelectionSchema.optional(),
  instructionState: instructionStateSchema.optional(),
  legacyInstruction: z.string().max(4000).optional(),
  length: z.enum(['initial', 'serial', 'standard', 'short']).default('initial'),
  sequence: z.number().int().min(1).max(1000000),
  continuation: z.string().max(MAX_CHAPTER_LENGTH).optional(),
  reservationId: z.string().uuid().optional(),
  temperature: z.number().min(0).max(1.5).optional(),
  variant: z.enum(['psychology', 'action', 'plot']).optional(),
  refreshPlan: z.boolean().optional(),
  clearChapterGoal: z.boolean().optional(),
}).superRefine((value, context) => {
  if (value.refill && (!value.draftId || value.reservationId || value.variant)) context.addIssue({ code: 'custom', message: 'Refill requires a chapter draft' })
  if (Boolean(value.reservationId) !== Boolean(value.variant)) context.addIssue({ code: 'custom', message: 'reservationId and variant must be supplied together' })
})
