import { z } from 'zod'

const evidence = z.object({ chapter: z.number().int().positive(), quote: z.string().min(1).max(300) })
const fact = z.object({ key: z.string().min(1), value: z.string().min(1), evidence })
const character = z.object({ id: z.string().min(1), name: z.string().min(1), aliases: z.array(z.string()).default([]), aliasEvidence: z.record(z.string(), evidence).optional(), role: z.string().min(1), physicalState: z.string().optional(), mentalState: z.string().optional(), evidence, stateEvidence: evidence.optional() })
const promise = z.object({ id: z.string().min(1), dueChapter: z.number().int().positive(), description: z.string().min(1), evidence, resolvedBy: evidence.optional() })
const resolvedThread = z.object({ key: z.string().min(1), value: z.string().min(1), openedBy: evidence, resolvedBy: evidence })
const disciplineBeat = z.enum(['none', 'tension', 'scene', 'aftermath'])
export type DisciplineBeat = z.infer<typeof disciplineBeat>

const disciplineSpecSchema = z.object({
  trigger: z.string().trim().min(2).max(160),
  implement: z.string().trim().min(1).max(80),
  exposureAndPosition: z.string().trim().min(2).max(160),
  intensityArc: z.string().trim().min(2).max(200),
  lectureAngle: z.string().trim().min(2).max(160),
  aftermathState: z.string().trim().min(2).max(160),
  // Scene-card extras (all optional so legacy specs keep parsing): where the scene happens,
  // the punisher's emotional register, and the one unexpected turn that makes this scene unlike the last.
  location: z.string().trim().min(1).max(80).optional(),
  tone: z.string().trim().min(1).max(80).optional(),
  turningPoint: z.string().trim().min(2).max(160).optional(),
})
export type DisciplineSpec = z.infer<typeof disciplineSpecSchema>

const plan = z.object({
  chapter: z.number().int().positive(),
  objective: z.string().min(1).max(300),
  beats: z.array(z.string().min(1).max(200)).min(1).max(5),
  requiredPayoffs: z.array(z.string().min(1).max(200)).max(6).default([]),
  disciplineBeat: disciplineBeat.optional(),
  disciplineSpec: disciplineSpecSchema.optional(),
})

export const ChapterPlanSchema = plan
export const GeneratedChapterPlanSchema = plan.extend({
  objective: z.string().trim().min(5).max(300),
  beats: z.array(z.string().trim().min(3).max(200)).min(2).max(5),
  requiredPayoffs: z.array(z.string().trim().min(2).max(200)).max(6).default([]),
})

const bookArcSchema = z.object({
  endState: z.string().min(1).max(400),
  coreConflict: z.string().min(1).max(400),
})
export type BookArc = z.infer<typeof bookArcSchema>

const volumePlanSchema = z.object({
  index: z.number().int().positive(),
  title: z.string().min(1).max(160),
  chapterRange: z.tuple([z.number().int().positive(), z.number().int().positive()]),
  goal: z.string().min(1).max(400),
  relationshipStage: z.string().min(1).max(200),
  climax: z.string().min(1).max(300),
  punishmentIntensity: z.enum(['low', 'medium', 'high']),
})
export type VolumePlan = z.infer<typeof volumePlanSchema>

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

const disciplineSeverity = z.enum(['light', 'medium', 'heavy', 'severe'])

const disciplineLogEntry = z.object({
  id: z.string().min(1).max(120),
  chapter: z.number().int().positive(),
  reason: z.string().min(1).max(300),
  by: z.string().min(1).max(100),
  to: z.string().min(1).max(100),
  implement: z.string().min(1).max(100).optional(),
  position: z.string().min(1).max(100).optional(),
  location: z.string().min(1).max(100).optional(),
  severity: disciplineSeverity,
  witnesses: z.array(z.string().min(1).max(100)).default([]),
  lectureAngle: z.string().min(1).max(200).optional(),
  structure: z.string().min(1).max(80).optional(),
  interrupted: z.boolean().optional(),
  aftercare: z.string().min(1).max(200).optional(),
  evidence,
})
export type DisciplineLogEntry = z.infer<typeof disciplineLogEntry>

const injuryEntry = z.object({
  id: z.string().min(1).max(120),
  who: z.string().min(1).max(100),
  area: z.string().min(1).max(120),
  severity: z.string().min(1).max(120),
  sinceChapter: z.number().int().positive(),
  expectedHealChapter: z.number().int().positive().optional(),
  healedBy: evidence.optional(),
  evidence,
})
export type InjuryEntry = z.infer<typeof injuryEntry>

const houseRuleViolation = z.object({
  chapter: z.number().int().positive(),
  evidence,
})
export type HouseRuleViolation = z.infer<typeof houseRuleViolation>

const houseRuleEntry = z.object({
  id: z.string().min(1).max(120),
  rule: z.string().min(1).max(300),
  setBy: z.string().min(1).max(100).optional(),
  violations: z.array(houseRuleViolation).default([]),
  escalation: z.string().min(1).max(200).optional(),
  evidence,
})
export type HouseRuleEntry = z.infer<typeof houseRuleEntry>

const pendingPunishmentEntry = z.object({
  id: z.string().min(1).max(120),
  who: z.string().min(1).max(100),
  owedTo: z.string().min(1).max(100).optional(),
  description: z.string().min(1).max(300),
  amount: z.string().min(1).max(120).optional(),
  dueTrigger: z.string().min(1).max(200).optional(),
  evidence,
  resolvedBy: evidence.optional(),
})
export type PendingPunishmentEntry = z.infer<typeof pendingPunishmentEntry>

const relationshipEntry = z.object({
  id: z.string().min(1).max(120),
  pair: z.tuple([z.string().min(1).max(100), z.string().min(1).max(100)]),
  stage: z.string().min(1).max(160),
  trust: z.number().min(0).max(10).optional(),
  lastShift: evidence,
})
export type RelationshipEntry = z.infer<typeof relationshipEntry>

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
  disciplineLog: z.array(disciplineLogEntry).max(200).default([]),
  injuries: z.array(injuryEntry).default([]),
  houseRules: z.array(houseRuleEntry).default([]),
  pendingPunishments: z.array(pendingPunishmentEntry).default([]),
  relationships: z.array(relationshipEntry).default([]),
  bookArc: bookArcSchema.optional(),
  volumes: z.array(volumePlanSchema).optional(),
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
  disciplineLog: z.array(disciplineLogEntry).default([]),
  injuries: z.array(injuryEntry).default([]),
  houseRules: z.array(houseRuleEntry).default([]),
  pendingPunishments: z.array(pendingPunishmentEntry).default([]),
  relationships: z.array(relationshipEntry).default([]),
})
export type SerialDelta = z.infer<typeof SerialDeltaSchema>

export {
  evidence,
  fact,
  character,
  promise,
  resolvedThread,
  plan,
  themeDirective,
  worldRule,
  disciplineSeverity,
  disciplineLogEntry,
  injuryEntry,
  houseRuleViolation,
  houseRuleEntry,
  pendingPunishmentEntry,
  relationshipEntry,
  disciplineBeat,
  disciplineSpecSchema,
  bookArcSchema,
  volumePlanSchema,
}
