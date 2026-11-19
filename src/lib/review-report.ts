import type { EvalResult } from './eval-judge'

// Both export entry points must include the gates that actually prevent saving.
export function reviewReportText(report: EvalResult, locale = 'zh'): string {
  const labels = locale === 'en'
    ? ['Review report', 'Review status', 'Feedback', 'Deductions', 'Paragraph suggestions', 'Requirements', 'Continuity', 'Chapter plan', 'Issue', 'Suggestion']
    : locale === 'zh-TW'
      ? ['質檢報告', '評審狀態', '主編評語', '扣分明細', '逐段修復建議', '設定與指令', '連續性問題', '章節計畫', '問題', '修改建議']
      : ['质检报告', '评审状态', '主编评语', '扣分明细', '逐段修复建议', '设定与指令', '连续性问题', '章节计划', '问题', '修改建议']
  const lines = [`# ${labels[0]} (${report.reviewStatus === 'complete' && !report.rubricIncomplete ? report.final_score : '—'}/100)`, '',
    `${labels[1]}: ${report.reviewStatus || 'incomplete'}`, '', `## ${labels[2]}`, report.feedback, '']
  if (report.requestAdherence) lines.push(`## ${labels[5]}`, `${report.requestAdherence.followed ? '✓' : '✗'} ${report.requestAdherence.detail}`, '')
  if (report.continuityIssues?.length) {
    lines.push(`## ${labels[6]}`)
    for (const issue of report.continuityIssues) lines.push(`- [${issue.code}${issue.blocking ? ' / blocking' : ''}] ${issue.detail}${issue.evidence ? `\n  > ${issue.evidence}` : ''}`)
    lines.push('')
  }
  const violations = report.evaluations.filter(item => item.violated)
  if (violations.length) {
    lines.push(`## ${labels[3]}`)
    for (const item of violations) lines.push(`- [${item.rule}] -${Math.abs(item.deduction)}: ${item.detail}`)
    lines.push('')
  }
  if (report.paragraphComments?.length) {
    lines.push(`## ${labels[4]}`)
    for (const item of [...report.paragraphComments].sort((a, b) => a.paragraph - b.paragraph))
      lines.push(`### P${item.paragraph} (${item.severity})`, `> ${item.quote}`, `${labels[8]}: ${item.issue}`, `${labels[9]}: ${item.suggestion}`, '')
  }
  if (report.planEvidence) {
    lines.push(`## ${labels[7]}`, `> ${report.planEvidence.objectiveQuote}`)
    for (const item of report.planEvidence.beats) lines.push(`- ${item.beat}\n  > ${item.quote}`)
    for (const item of report.planEvidence.requiredPayoffs) lines.push(`- ${item.payoff}\n  > ${item.quote}`)
  }
  return lines.join('\n').trimEnd() + '\n'
}
