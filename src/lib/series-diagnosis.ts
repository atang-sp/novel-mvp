export type DiagnosisChapter = { sequence: number; content: string }
export type SeriesFinding = { kind: 'repetition' | 'overdue'; chapters: number[]; evidence: string; detail: string }

// Exact repeated paragraphs are verifiable; unresolved promises are only candidates for review.
export function diagnoseSeries(chapters: DiagnosisChapter[], promises: { description: string; dueChapter: number; resolvedBy?: unknown; evidence: { chapter: number; quote: string } }[]): SeriesFinding[] {
  const findings: SeriesFinding[] = []
  const seen = new Map<string, number>()
  for (const chapter of chapters) {
    for (const paragraph of chapter.content.split(/\n\s*\n/).map(p => p.trim()).filter(p => p.length >= 45)) {
      const earlier = seen.get(paragraph)
      if (earlier !== undefined && earlier !== chapter.sequence) findings.push({ kind: 'repetition', chapters: [earlier, chapter.sequence], evidence: paragraph.slice(0, 120), detail: '' })
      else if (earlier === undefined) seen.set(paragraph, chapter.sequence)
    }
  }
  const latest = chapters.at(-1)?.sequence || 0
  for (const promise of promises) {
    if (!promise.resolvedBy && promise.dueChapter <= latest && chapters.some(c => c.sequence === promise.evidence.chapter && c.content.includes(promise.evidence.quote))) {
      findings.push({ kind: 'overdue', chapters: [promise.evidence.chapter, promise.dueChapter], evidence: promise.evidence.quote, detail: promise.description })
    }
  }
  return findings.slice(0, 100)
}
