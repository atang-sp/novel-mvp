import { generateText } from 'ai'
import { z } from 'zod'
import { createHash } from 'node:crypto'
import { extractJsonObject, resolveJudgeModel } from './discipline-judge'

const choice = z.enum(['甲', '乙', '平'])
const judgment = z.object({
  overall: choice, readability: choice, voice: choice, naturalness: choice, plot: choice,
  adherence: choice, facts: choice, reason: z.string().min(1), quoteA: z.string().trim().min(1), quoteB: z.string().trim().min(1),
})
export async function review(context: string, a: string, b: string, swapped: boolean) {
  const judge = resolveJudgeModel({provider: 'opencode', model: 'glm-5.4', disableThinking: true})
  if (!judge.isIndependent) throw Error('Independent judge required')
  const [x, y] = swapped ? [b, a] : [a, b]
  const prompt = [
    context, '甲稿\n' + x, '乙稿\n' + y,
    '只比较两稿差异，原有共同问题不要计入胜负。按作者要求、前文与人物行为核查，勿按篇幅投票。无实质差别判平。',
    '只输出 JSON。overall综合阅读吸引力、readability可读性、voice人物辨识度、naturalness文风自然度、plot推进、adherence作者指令、facts事实一致性，各键值为甲/乙/平。reason写出差异依据，quoteA与quoteB分别逐字摘录甲乙差异处的连续短句，不加引号或省略号。',
  ].join('\n\n')
  const start = Date.now()
  const meta = { swapped, disableThinking: true, model: judge.modelName, promptHash: createHash('sha256').update(prompt).digest('hex') }
  let usage
  let finishReason
  try {
    const res = await generateText({
      model: judge.model, prompt, maxRetries: 0, temperature: 0,
      abortSignal: AbortSignal.timeout(180000),
    })
    usage = res.usage
    finishReason = res.finishReason
    const vote = judgment.parse(extractJsonObject(res.text))
    const error = res.finishReason !== 'stop' ? 'incomplete'
      : !x.includes(vote.quoteA) || !y.includes(vote.quoteB) ? 'quoteMismatch'
      : y.includes(vote.quoteA) && x.includes(vote.quoteB) ? 'noDistinctEvidence'
      : undefined
    return { ...meta, finishReason, ms: Date.now() - start, usage, vote, valid: !error, error }
  } catch (err) {
    return { ...meta, finishReason, ms: Date.now() - start, usage, status: (err as {statusCode?: number} | null)?.statusCode, vote: undefined, valid: false, error: err instanceof Error ? err.name : 'error' }
  }
}


export function reconcileReviews(reviews: Awaited<ReturnType<typeof review>>[]) {
  const verdicts: Record<string, string> = {}
  if (!reviews.length) return verdicts
  const [first, second] = reviews
  const valid = reviews.length === 2 && !first.swapped && second.swapped && first.valid && second.valid
  for (const key of ['overall', 'readability', 'voice', 'naturalness', 'plot', 'adherence', 'facts'] as const) {
    const left = first.vote?.[key]
    const right = second?.vote?.[key]
    verdicts[key] = !valid ? 'invalid'
      : left === '平' && right === '平' ? 'tie'
      : left === '平' || right === '平' ? 'inconclusive'
      : left === right ? 'positionConflict' : left === '甲' ? 'before' : 'after'
  }
  return verdicts
}
