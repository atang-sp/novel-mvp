import { z } from 'zod'
import { disciplineBeat, disciplineSpecSchema } from './serial-continuity-schema'

export const continuationPlanSchema = z.object({
  chapter: z.number().int().positive(),
  objective: z.string().min(1).max(300),
  beats: z.array(z.string().min(1).max(200)).min(1).max(50),
  requiredPayoffs: z.array(z.string().min(1).max(200)).max(50),
  disciplineBeat: disciplineBeat.optional(),
  disciplineSpec: disciplineSpecSchema.optional(),
})

export const writingReferenceSchema = z.object({
  id: z.string().min(1).max(80),
  kind: z.enum(['fact', 'character', 'promise', 'lore']),
  label: z.string().min(1).max(300),
  value: z.string().min(1).max(600),
  chapter: z.number().int().positive().optional(),
  quote: z.string().min(1).max(300).optional(),
  version: z.string().optional(),
  verified: z.boolean().optional(),
})

export const factSelectionSchema = z.array(writingReferenceSchema.shape.id).max(8).refine(ids => new Set(ids).size === ids.length)
export const retiredPlanDirectionsSchema = z.array(z.object({
  key: z.string().min(1).max(100), quote: z.string().trim().min(3).max(400),
})).max(30)
export type RetiredPlanDirection = z.infer<typeof retiredPlanDirectionsSchema>[number]

export const generationWritingContextSchema = z.object({
  continuationPlan: continuationPlanSchema.optional(),
  planChanges: z.object({
    baseVersion: z.string(),
    newBeats: z.array(z.string()).max(5),
    newPayoffs: z.array(z.string()).max(6),
    retiredDirections: retiredPlanDirectionsSchema.default([]),
  }).optional(),
  references: z.array(writingReferenceSchema).max(24).optional(),
  manualReferenceIds: factSelectionSchema.optional(),
  referenceBindings: z.record(z.string(), z.array(writingReferenceSchema.shape.id).max(24)).optional(),
})
export type WritingReference = z.infer<typeof writingReferenceSchema>
export type GenerationWritingContext = z.infer<typeof generationWritingContextSchema>
