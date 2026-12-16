import type { EvalResult, SpEvalDimension } from './eval-judge'

const SP_REPORT_HEADER: Record<string, string> = {
  zh: '训诫专项质检',
  'zh-TW': '訓誡專項質檢',
  en: 'Discipline / SP Specialty Check',
  ja: '規律・SP 専門チェック',
}

const SP_DIMENSION_LABELS: Record<string, Record<SpEvalDimension, string>> = {
  zh: {
    shameAndPressure: '羞耻与压迫感',
    perfunctoryProcess: '过程敷衍/委婉词',
    lectureFit: '训话贴合与反报数',
    crossChapterRepetition: '跨章与章内重复',
    ledgerConsistency: '账本与伤势连续性',
  },
  'zh-TW': {
    shameAndPressure: '羞恥與壓迫感',
    perfunctoryProcess: '過程敷衍／委婉詞',
    lectureFit: '訓話貼合與反報數',
    crossChapterRepetition: '跨章與章內重複',
    ledgerConsistency: '帳本與傷勢連續性',
  },
  en: {
    shameAndPressure: 'Shame & Pressure',
    perfunctoryProcess: 'Perfunctory Process / Euphemism',
    lectureFit: 'Situational Lecture & Anti-Counting',
    crossChapterRepetition: 'Cross/Intra-Chapter Repetition',
    ledgerConsistency: 'Ledger & Injury Continuity',
  },
  ja: {
    shameAndPressure: '羞恥と圧迫感',
    perfunctoryProcess: '描写の手抜き・婉曲表現',
    lectureFit: '説諭の適合性と反カウント',
    crossChapterRepetition: '章間・章内反復',
    ledgerConsistency: '台帳・負傷の一貫性',
  },
}

const highScoreWithoutEvidence: Record<string, string> = {
  zh: '高分引文未能在本章核实。',
  'zh-TW': '高分引文未能在本章核實。',
  en: 'The supporting quote for a higher score could not be verified.',
  ja: '高得点の根拠となる引用を本文で確認できませんでした。',
}

// Both export entry points must include the gates that actually prevent saving.
export function reviewReportText(report: EvalResult, locale = 'zh'): string {
  const labels = locale === 'en'
    ? ['Review report', 'Review status', 'Feedback', 'Deductions', 'Paragraph suggestions', 'Requirements', 'Continuity', 'Chapter plan', 'Issue', 'Suggestion', 'Setting and continuity', 'Narrative purpose', 'Prose and pacing', 'Unscored']
    : locale === 'zh-TW'
      ? ['質檢報告', '評審狀態', '主編評語', '扣分明細', '逐段修復建議', '設定與指令', '連續性問題', '章節計畫', '問題', '修改建議', '設定與連續性', '敘事作用', '表達與節奏', '待評分']
      : locale === 'ja'
        ? ['チェック結果', '審査状況', '編集者コメント', '減点内訳', '段落ごとの提案', '設定と指示', '整合性の問題', '章の計画', '問題', '修正案', '設定と整合性', '物語上の役割', '表現とテンポ', '未採点']
        : ['质检报告', '评审状态', '主编评语', '扣分明细', '逐段修复建议', '设定与指令', '连续性问题', '章节计划', '问题', '修改建议', '设定与连续性', '叙事作用', '表达与节奏', '待评分']
  const lines = [`# ${labels[0]} (${report.literaryScores && !report.scorePending && !report.rubricIncomplete ? `${report.final_score}/100` : labels[13]})`, '',
    `${labels[1]}: ${report.reviewStatus || 'incomplete'}`, '']
  if (report.literaryScores) {
    for (const [dimension, label] of [['continuity', labels[10]], ['plotProgress', labels[11]], ['prose', labels[12]]] as const) {
      lines.push(`- ${label} ${report.pendingLiteraryDimensions?.includes(dimension) ? labels[13] : `${report.literaryScores[dimension]}/100`}`)
      const evidence = report.literaryEvidence?.[dimension]
      if (evidence) lines.push('', `  > ${evidence.quote.replace(/\n/g, '\n  > ')}`, '', `  ${evidence.detail.replace(/\n/g, '\n  ')}`, '')
      if (report.unverifiedHighScores?.includes(dimension)) lines.push('', `  ${highScoreWithoutEvidence[locale] || highScoreWithoutEvidence.zh}`, '')
    }
    lines.push('')
  }
  lines.push(`## ${labels[2]}`, report.feedback, '')
  if (report.requestAdherence) {
    lines.push(`## ${labels[5]}`, `${report.requestAdherence.followed ? '✓' : '✗'} ${report.requestAdherence.detail}`)
    if (report.requestAdherence.basis) lines.push('', `> ${report.requestAdherence.basis.quote}`)
    lines.push('')
  }
  if (report.requirementFindings?.length) {
    lines.push(`## ${labels[5]}`)
    for (const item of report.requirementFindings) {
      lines.push(`- [${item.status}] ${item.quote}`, `  ${item.detail}`)
      if (item.evidence) lines.push(`  > ${item.evidence}`)
      if (item.override) lines.push(`  > ${item.override.quote}`)
    }
    lines.push('')
  }
  if (report.continuityIssues?.length) {
    lines.push(`## ${labels[6]}`)
    for (const issue of report.continuityIssues) lines.push(`- [${issue.code}${issue.blocking ? ' / blocking' : ''}] ${issue.detail}${issue.evidence ? `\n  > ${issue.evidence}` : ''}${issue.downstream ? `\n  > [${issue.downstream.sequence}] ${issue.downstream.quote}` : ''}`)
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
    const scores = new Map(report.paragraphScores?.map(item => [item.paragraph, item.score]))
    for (const item of [...report.paragraphComments].sort((a, b) => a.paragraph - b.paragraph)) {
      const score = scores.get(item.paragraph)
      const label = report.rubricVersion ? ` · ${score === undefined ? labels[13] : `${score}/100`}` : ''
      lines.push(`### P${item.paragraph} (${item.severity}${label})`, `> ${item.quote}`)
      if (item.basis) lines.push('', `> ${item.basis.quote}`)
      lines.push('', `${labels[8]}: ${item.issue}`, `${labels[9]}: ${item.suggestion}`, '')
    }
  }
  if (report.planEvidence) {
    lines.push(`## ${labels[7]}`, `> ${report.planEvidence.objectiveQuote}`)
    for (const item of report.planEvidence.beats) lines.push(`- ${item.beat}\n  > ${item.quote}`)
    for (const item of report.planOverrides ?? []) lines.push(`- ${item.item} — ${item.detail}\n  > ${item.quote}`)
    for (const item of report.planEvidence.requiredPayoffs) lines.push(`- ${item.payoff}\n  > ${item.quote}`)
  }
  if (report.spEvaluation?.enabled && report.spEvaluation.findings.length > 0) {
    const dimMap = SP_DIMENSION_LABELS[locale] || SP_DIMENSION_LABELS.zh
    const header = SP_REPORT_HEADER[locale] || SP_REPORT_HEADER.zh
    lines.push('', `## ${header}`)
    for (const finding of report.spEvaluation.findings) {
      const dimLabel = dimMap[finding.dimension] || finding.dimension
      lines.push(`- [${dimLabel} / ${finding.severity}] ${finding.issue}`, `  > ${finding.quote}`, `  ${labels[9]}: ${finding.suggestion}`)
    }
  }
  return lines.join('\n').trimEnd() + '\n'
}
