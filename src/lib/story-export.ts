/**
 * 故事多格式导出纯函数与下载辅助
 */

export type ExportSegment = {
  sequence: number
  content: string
  title?: string
}

export function formatAsPlainText(
  title: string,
  premise: string | null | undefined,
  segments: ExportSegment[]
): string {
  const parts: string[] = []

  parts.push(`《${title}》\n`)

  if (premise && premise.trim()) {
    parts.push(`【故事梗概】\n${premise.trim()}\n`)
  }

  const sorted = [...segments].sort((a, b) => a.sequence - b.sequence)
  for (const seg of sorted) {
    parts.push(`==============================\n第 ${seg.sequence} 章 ${seg.title ? `- ${seg.title}` : ''}\n==============================\n`)
    parts.push(`${seg.content.trim()}\n\n`)
  }

  return parts.join('\n')
}

export function formatAsMarkdown(
  title: string,
  premise: string | null | undefined,
  segments: ExportSegment[]
): string {
  const parts: string[] = []

  parts.push(`# 《${title}》\n`)

  if (premise && premise.trim()) {
    parts.push(`> **故事梗概**：${premise.trim()}\n`)
  }

  const sorted = [...segments].sort((a, b) => a.sequence - b.sequence)
  for (const seg of sorted) {
    parts.push(`---\n\n## 第 ${seg.sequence} 章 ${seg.title ? `- ${seg.title}` : ''}\n\n${seg.content.trim()}\n`)
  }

  return parts.join('\n')
}

export function downloadTextFile(filename: string, content: string, mimeType = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mimeType })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(url)
}
