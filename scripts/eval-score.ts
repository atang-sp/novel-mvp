// Preserve each rubric while deriving scores from deductions rather than trusting
// model arithmetic. Malformed or incomplete reviews cannot become passes.
const ordinaryRules = [
  '缺乏铺垫与设定', '逻辑与人体工学硬伤', '回避光裸', '脱裤太痛快/缺乏极致羞耻',
  '心理描写单薄/行为降智', '流水账报数与注水', '文风油腻与霸总感', '低俗与媚俗', '自我重复与复制粘贴',
]
const strictRules = ['逻辑硬伤', '回避光裸', '脱裤太痛快/缺乏极致羞耻', '心理套路化', '文风油腻与注水']
export function checkedEvaluationScore(value: unknown, kind: 'ordinary' | 'strict'): Record<string, any> {
  if (!value || typeof value !== 'object') throw new Error('Review must be an object')
  const review = value as Record<string, any>
  const items = kind === 'ordinary' ? review.evaluations : review.violations
  const allowed = kind === 'ordinary' ? ordinaryRules : strictRules
  if (review.base_score !== 100 || typeof review.feedback !== 'string' || !review.feedback.trim() ||
    !Array.isArray(items) || (kind === 'ordinary' && items.length !== allowed.length)) throw new Error('Incomplete review')
  const seen = new Set<string>()
  let deductions = 0
  for (const item of items) {
    const rule = item?.rule === '脱裤太痛快' ? '脱裤太痛快/缺乏极致羞耻' : item?.rule
    if (!allowed.includes(rule) || seen.has(rule) || typeof item.detail !== 'string' || !item.detail.trim() ||
      !Number.isFinite(item.deduction) || item.deduction < 0 || item.deduction > 100 ||
      (kind === 'ordinary' ? typeof item.violated !== 'boolean' || (item.violated ? item.deduction === 0 : item.deduction !== 0) : item.deduction === 0)) throw new Error('Invalid review item')
    seen.add(rule); deductions += item.deduction
  }
  return { ...review, judgeReportedScore: review.final_score, final_score: 100 - deductions }
}
