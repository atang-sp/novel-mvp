import { z } from 'zod'
import { refillSchema } from '@/lib/refill-target'
import { promptRequestIdsSchema } from '@/lib/generation-prompt'
import { instructionStateSchema } from '@/lib/chapter-instructions'
import { requirementConfirmationSchema } from '@/lib/author-requirements'

export const REVIEW_BUDGET_MS = Number(process.env.REVIEW_BUDGET_MS) || 220_000
export const PARAGRAPH_REVIEW_BUDGET_MS = Number(process.env.PARAGRAPH_REVIEW_BUDGET_MS) || 120_000
export const MIN_GENERATION_MS = Number(process.env.MIN_GENERATION_MS) || 45_000
export const STREAM_IDLE_MS = Number(process.env.REVIEW_STREAM_IDLE_MS) || 45_000
export const MAX_QUEUE_WAIT_MS = 15_000
export const PLAN_EVIDENCE_GUIDANCE = '按叙事作用核查计划目标和节拍。若正文以不同方式实现了同等叙事效果，引用实际实现的原句。角色改变方向可以推动剧情，但若目标是建立明确的短期目标，须有可追踪的行动方向。必需回收点须有同一承诺实际兑现的引文。'

export const revisionGoalSchema = z.object({
  status: z.enum(['met', 'unmet', 'unverified']),
  detail: z.string().trim().min(1).max(2000),
  evidence: z.string().trim().min(3).max(4000).optional(),
})

export const evaluateRequestSchema = z.object({
  purpose: z.enum(['save', 'critique', 'paragraph']).optional(),
  storyId: z.string().uuid().optional(),
  sequence: z.number().int().positive().optional(),
  draftId: z.string().uuid().optional(),
  refill: refillSchema.optional(),
  promptRequestIds: promptRequestIdsSchema.optional(),
  instructionState: instructionStateSchema.optional(),
  revisionId: z.string().uuid().optional(),
  requirementConfirmation: requirementConfirmationSchema.optional(),
  restoreVersionId: z.string().uuid().optional(),
  replacementSegmentId: z.string().uuid().optional(),
  locale: z.enum(['zh', 'zh-TW', 'en', 'ja']).optional(),
  content: z.string().max(50000).optional(),
  text: z.string().max(50000).optional(),
  chapterInstruction: z.string().max(4000).optional(),
  instruction: z.string().max(4000).optional(),
  revisionScope: z.enum(['selection', 'chapter']).optional(),
  revisionSelection: z.string().max(2000).optional(),
  revisionOriginal: z.string().min(1).max(50000).optional(),
  revisionSuggestion: z.object({
    paragraph: z.number().int().positive(),
    quote: z.string().min(1).max(3000),
    issue: z.string().min(1).max(2000),
    suggestion: z.string().min(1).max(2000),
    revisionInstruction: z.string().trim().max(4000).optional(),
  }).optional(),
  paragraph: z.object({
    number: z.number().int().positive(),
    replacement: z.string().min(1).max(50000).optional(),
    revisionInstruction: z.string().trim().max(4000).optional(),
  }).optional(),
}).refine(data => !data.refill || (!!data.storyId && !!data.draftId && !data.replacementSegmentId))
.refine(data => !!(data.content?.trim() || data.text?.trim()), {
  message: 'content or text must be provided'
}).refine(data => !!data.storyId === !!data.sequence && (!data.replacementSegmentId || !!data.storyId), {
  message: 'storyId and sequence must be supplied together; replacement requires story context'
}).refine(data => data.purpose !== 'save' || (!!data.storyId && !data.replacementSegmentId), {
  message: 'save preflight requires a new chapter in story context'
}).refine(data => !data.restoreVersionId || (!!data.replacementSegmentId && data.revisionScope === 'chapter' && !data.revisionId))
.refine(data => !data.revisionSuggestion || (!!data.replacementSegmentId && !data.revisionScope), {
  message: 'suggestion review requires a saved chapter'
}).refine(data => data.revisionOriginal === undefined || (!!data.revisionScope && !!data.storyId &&
  !data.replacementSegmentId && data.purpose !== 'save'), {
  message: 'a supplied revision original is only accepted for draft comparisons'
}).refine(data => data.purpose === 'paragraph' ? !!data.storyId && !!data.paragraph && !data.revisionSuggestion && !data.revisionScope && !data.revisionSelection : !data.paragraph, {
  message: 'paragraph review requires story context and a paragraph target'
})

export type Locale = 'zh' | 'zh-TW' | 'en' | 'ja'

export const preflightMessages = {
  PREVIOUS_MEMORY_PENDING: ["等待上一章的记忆处理完成。如果处理失败，请从阅读页重试记忆更新。", "請等待上一章的記憶處理完成。若處理失敗，請從閱讀頁重試記憶更新。", "Wait for the previous chapter\u2019s memory update. If it failed, retry the update from the reader.", "前章の記憶更新が終わるまでお待ちください。失敗した場合は閲覧ページから再試行してください。"],
  CHAPTER_PLAN_MISSING: ["请先生成或补齐本章计划，再重新质检。", "請先產生或補齊本章計畫，再重新檢查。", "Generate or complete this chapter\u2019s plan before reviewing it again.", "この章の計画を作成してから、もう一度チェックしてください。"],
  DETERMINISTIC_BLOCKED: ['请处理下列正文问题，再重新质检。', '請處理以下正文問題，再重新檢查。', 'Address the issues below before reviewing again.', '以下の本文の問題を修正してから、もう一度チェックしてください。'],
  CONTINUITY_CONTEXT_PENDING: ['暂时无法读取连续性资料，请稍后手动重试。', '暫時無法讀取連續性資料，請稍後手動重試。', 'Continuity data is temporarily unavailable. Try again later.', '連続性データを一時的に読み込めません。時間をおいて再試行してください。'],
} as const

export const errorMessages: Record<string, [string, string, string, string]> = {
  REVIEW_TIMEOUT: ['评审超时，请稍后重试。', '複核逾時，請稍後重試。', 'The review timed out. Please try again.', 'チェックがタイムアウトしました。時間をおいて再試行してください。'],
  REVIEW_THROTTLED: ['质检排队超时，请稍后重试。', '質檢排隊逾時，請稍後重試。', 'The review queue is busy. Please try again.', 'チェック待機が混雑しています。時間をおいて再試行してください。'],
  REVIEW_OUTPUT_TRUNCATED: ['评审输出过长被截断，请重试。', '複核輸出過長被截斷，請重試。', 'The review output was truncated. Please try again.', 'チェック出力が長すぎて途切れました。もう一度お試しください。'],
  REVIEW_EMPTY_OUTPUT: ['模型未返回评审内容，请稍后重试。', '模型未傳回複核內容，請稍後重試。', 'The model returned no review. Please try again.', 'モデルからチェック結果が返りませんでした。再試行してください。'],
  REVIEW_INVALID_JSON: ['评审返回的格式有误，请重试。', '複核傳回的格式有誤，請重試。', 'The review returned invalid JSON. Please try again.', 'チェック結果の形式が不正です。もう一度お試しください。'],
  REVIEW_INVALID_EVIDENCE: ['评审返回的规则或原文证据未通过校验，请重试。', '複核傳回的規則或原文證據未通過驗證，請重試。', 'The review rules or source evidence could not be verified. Please try again.', 'ルールまたは本文根拠の検証に失敗しました。もう一度お試しください。'],
  REVIEW_RECEIPT_FAILED: ['评审凭证保存失败，请稍后重试。', '複核憑證儲存失敗，請稍後重試。', 'The review receipt could not be saved. Please try again.', 'チェック証明書の保存に失敗しました。再試行してください。'],
  REVIEW_CONTEXT_UNAVAILABLE: ['暂时无法确认最新的质检偏好，请重试。', '暫時無法確認最新的質檢偏好，請重試。', 'The latest review preferences could not be verified. Please try again.', '最新のチェック設定を確認できません。再試行してください。'],
  REVIEW_PREFERENCES_CHANGED: ['质检偏好已更新，请重新评审。', '質檢偏好已更新，請重新審查。', 'Review preferences changed. Please review again.', 'チェック設定が更新されました。もう一度チェックしてください。'],
  REVIEW_PROVIDER_ERROR: ['AI 质检服务调用失败，请稍后重试。', 'AI 質檢服務呼叫失敗，請稍後重試。', 'The AI review service failed. Please try again.', 'AI チェックサービスの呼び出しに失敗しました。再試行してください。'],
}

export function localizedErrorMessage(code: string, locale: Locale): string {
  const index = locale === 'en' ? 2 : locale === 'zh-TW' ? 1 : locale === 'ja' ? 3 : 0
  return errorMessages[code]?.[index] ?? errorMessages.REVIEW_PROVIDER_ERROR[index]
}

export function localizedPreflightMessage(code: keyof typeof preflightMessages, locale: Locale): string {
  const index = locale === 'en' ? 2 : locale === 'zh-TW' ? 1 : locale === 'ja' ? 3 : 0
  return preflightMessages[code][index]
}
