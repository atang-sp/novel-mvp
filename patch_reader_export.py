import re

with open('src/app/[locale]/stories/[id]/ReaderClient.tsx', 'r', encoding='utf-8') as f:
    content = f.read()

# Add handleExportCritic logic
export_logic = """
  const handleExportCritic = () => {
    if (!currentEvalResult) return
    let text = `# 质检报告 (分数: ${currentEvalResult.final_score})\\n\\n`
    if (currentEvalResult.feedback) text += `## 主编评语\\n${currentEvalResult.feedback}\\n\\n`
    if (currentEvalResult.evaluations) {
      const violations = currentEvalResult.evaluations.filter(e => e.violated)
      if (violations.length) {
        text += `## 扣分红线\\n`
        violations.forEach(v => text += `- [${v.rule}] -${v.deduction}分: ${v.detail}\\n`)
        text += '\\n'
      }
    }
    if (currentEvalResult.paragraphComments && currentEvalResult.paragraphComments.length > 0) {
      text += `## 逐段修复建议\\n`
      ;[...currentEvalResult.paragraphComments].sort((a, b) => a.paragraph - b.paragraph).forEach(c => {
        text += `### 第 ${c.paragraph} 段 (${c.severity})\\n`
        if (c.quote) text += `> 原文: “${c.quote}”\\n`
        text += `**问题**: ${c.issue}\\n`
        text += `**修改建议**: ${c.suggestion}\\n\\n`
      })
    }
    navigator.clipboard.writeText(text)
    alert('修复意见已复制到剪贴板，方便使用其他工具迭代！')
  }
"""
# Insert before "const handleApplyParagraphSuggestion"
content = content.replace("  const handleApplyParagraphSuggestion", export_logic + "\n  const handleApplyParagraphSuggestion")

# Add the button next to the Export (Story) button
toolbar_buttons = r"""          <Button
            variant="outline"
            size="sm"
            onClick={() => setIsExportOpen(true)}
            className="h-8 gap-1.5 text-xs text-stone-700 hover:text-stone-900"
          >
            <Download className="h-3.5 w-3.5" /> {t('export')}
          </Button>"""

new_toolbar_buttons = """          {currentEvalResult && (
            <Button
              variant="outline"
              size="sm"
              onClick={handleExportCritic}
              className="h-8 gap-1.5 text-xs text-emerald-700 hover:text-emerald-900 border-emerald-200 bg-emerald-50 dark:bg-emerald-950/30 dark:border-emerald-900 dark:text-emerald-300 dark:hover:text-emerald-200"
              title="一键导出当前所有的质检意见"
            >
              <Copy className="h-3.5 w-3.5" /> 导出意见
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={() => setIsExportOpen(true)}
            className="h-8 gap-1.5 text-xs text-stone-700 hover:text-stone-900"
          >
            <Download className="h-3.5 w-3.5" /> {t('export')}
          </Button>"""

content = content.replace(toolbar_buttons, new_toolbar_buttons)

with open('src/app/[locale]/stories/[id]/ReaderClient.tsx', 'w', encoding='utf-8') as f:
    f.write(content)
