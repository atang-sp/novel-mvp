import { chapterParts } from './chapter-parts'

type RevisionInput = {
  trace?: string
  storyId: string
  sequence?: number
  draftId?: string
  replacementSegmentId?: string
  originalText: string
  revisionInstruction: string
  feedback: string
  [key: string]: unknown
}

export async function requestRevision(input: RevisionInput, signal: AbortSignal,
  progress: (step: number, total: number, saved: boolean) => void) {
  const { trace, ...body } = input
  const { originalText } = body
  const key = 'novel-revision-parts:' + input.storyId + ':' + (input.replacementSegmentId ?? input.draftId ?? input.sequence)
  const parts = originalText.length > 5000 ? chapterParts(originalText) : []
  const post = async (part?: { index: number; tail: string }) => fetch('/api/refine', {
    method: 'POST', headers: { ...(trace && { 'X-Revision-Trace': trace }), 'Content-Type': 'application/json', 'X-Refine-Keepalive': '1' },
    signal: AbortSignal.any([signal, AbortSignal.timeout(180000)]),
    body: JSON.stringify({ ...body, scope: 'chapter', part }),
  })
  if (!parts.length) return post()
  const identity = JSON.stringify(body)
  let done: string[] = []
  let saved = true
  try {
    const resume = JSON.parse(localStorage.getItem(key) || 'null')
    if (resume?.identity === identity && Array.isArray(resume.done) && resume.done.length <= parts.length &&
        resume.done.every((item: unknown) => typeof item === 'string' && item.trim())) done = resume.done
  } catch { saved = false }
  let cursor = 0
  let content = ''
  for (const [index, span] of parts.entries()) {
    signal.throwIfAborted()
    content += originalText.slice(cursor, span.start)
    if (index === done.length) {
      progress(index + 1, parts.length, saved)
      const response = await post({ index, tail: content.slice(-900) })
      if (!response.ok) return response
      const result = await response.json()
      signal.throwIfAborted()
      if (result.error) return Response.json(result, { status: 502, headers: response.headers })
      if (result.index !== index || typeof result.content !== 'string' || !result.content.trim()) {
        return Response.json({ error: 'REFINE_INCOMPLETE' }, { status: 502 })
      }
      done.push(result.content)
      try { localStorage.setItem(key, JSON.stringify({ identity, done })) }
      catch { saved = false; progress(index + 1, parts.length, false) }
    }
    content += done[index]
    cursor = span.end
  }
  content += originalText.slice(cursor)
  if (content.length > 50000) return Response.json({ error: 'PATCH_TOO_LARGE' }, { status: 422 })
  try {
    if (JSON.parse(localStorage.getItem(key) || 'null')?.identity === identity) localStorage.removeItem(key)
  } catch { /* The candidate remains available in memory. */ }
  return Response.json({ content })
}
