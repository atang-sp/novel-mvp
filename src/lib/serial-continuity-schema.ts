import { z } from 'zod'

const evidence = z.object({ chapter: z.number().int().positive(), quote: z.string().min(1).max(300) })
const fact = z.object({ key: z.string().min(1), value: z.string().min(1), evidence })
const character = z.object({ id: z.string().min(1), name: z.string().min(1), aliases: z.array(z.string()).default([]), aliasEvidence: z.record(z.string(), evidence).optional(), role: z.string().min(1), physicalState: z.string().optional(), mentalState: z.string().optional(), evidence, stateEvidence: evidence.optional() })
const promise = z.object({ id: z.string().min(1), dueChapter: z.number().int().positive(), description: z.string().min(1), evidence, resolvedBy: evidence.optional() })
const resolvedThread = z.object({ key: z.string().min(1), value: z.string().min(1), openedBy: evidence, resolvedBy: evidence })
const plan = z.object({ chapter: z.number().int().positive(), objective: z.string().min(1).max(300), beats: z.array(z.string().min(1).max(200)).min(1).max(5), requiredPayoffs: z.array(z.string().min(1).max(200)).max(6).default([]) })

export const ChapterPlanSchema = plan
export const GeneratedChapterPlanSchema = plan.extend({
  objective: z.string().trim().min(5).max(300),
  beats: z.array(z.string().trim().min(3).max(200)).min(2).max(5),
  requiredPayoffs: z.array(z.string().trim().min(2).max(200)).max(6).default([]),
})

const themeDirective = z.object({
  id: z.string().min(1).max(80),
  description: z.string().min(1).max(300),
  frequency: z.enum(['every', 'most', 'arc']).default('most'),
})
export type ThemeDirective = z.infer<typeof themeDirective>

const worldRule = z.object({
  id: z.string().min(1).max(80),
  rule: z.string().min(1).max(500),
  source: z.enum(['premise', 'author', 'chapter']),
  evidence: evidence.optional(),
})
export type WorldRule = z.infer<typeof worldRule>

export const SerialStateSchema = z.object({
  version: z.literal(1),
  pov: z.enum(['first', 'third']),
  protagonist: z.string().min(1),
  characters: z.array(character),
  facts: z.array(fact),
  timeline: z.array(fact),
  promises: z.array(promise),
  unresolved: z.array(fact),
  resolvedThreads: z.array(resolvedThread).default([]),
  chapterPlans: z.array(ChapterPlanSchema),
  localArc: z.object({ goal: z.string().min(1), dueChapter: z.number().int().positive(), resolvedBy: evidence.optional() }),
  lastReviewedChapter: z.number().int().nonnegative(),
  memorySkippedChapters: z.array(z.number().int().positive()).optional(),
  themeDirectives: z.array(themeDirective).max(8).default([]),
  worldRules: z.array(worldRule).max(20).default([]),
  povConfirmed: z.boolean().optional(),
})
export type SerialState = z.infer<typeof SerialStateSchema>
export type Evidence = z.infer<typeof evidence>
export type ContinuityIssue = { code: string; detail: string; evidence?: string; downstream?: { sequence: number; quote: string }; blocking: boolean }

export const SerialDeltaSchema = z.object({
  characters: z.array(character).default([]),
  facts: z.array(fact).default([]),
  timeline: z.array(fact).default([]),
  promises: z.array(promise).default([]),
  unresolved: z.array(fact).default([]),
  resolvedThreads: z.array(z.object({ key: z.string().min(1), resolvedBy: evidence })).default([]),
  localArcResolvedBy: evidence.nullable().optional(),
  futurePlans: z.array(ChapterPlanSchema).default([]),
  worldRules: z.array(worldRule).max(20).default([]),
})
export type SerialDelta = z.infer<typeof SerialDeltaSchema>

export { evidence, fact, character, promise, resolvedThread, plan, themeDirective, worldRule }
