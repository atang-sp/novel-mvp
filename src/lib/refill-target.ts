import { z } from 'zod'

export const refillSchema = z.object({
  segmentId: z.string().uuid(),
  visibilityVersion: z.number().int().positive(),
})
export type RefillTarget = z.infer<typeof refillSchema>

export function refillQuery(target: RefillTarget) {
  return new URLSearchParams({ refill: target.segmentId, visibilityVersion: String(target.visibilityVersion) })
}

export function parseRefillQuery(query: URLSearchParams) {
  if (!query.has('refill') && !query.has('visibilityVersion')) return { success: true as const, data: undefined }
  return refillSchema.safeParse({ segmentId: query.get('refill'), visibilityVersion: Number(query.get('visibilityVersion')) })
}

export function refillParams(storyId: string, target: RefillTarget) {
  return { p_story_id: storyId, p_segment_id: target.segmentId, p_visibility_version: target.visibilityVersion }
}
