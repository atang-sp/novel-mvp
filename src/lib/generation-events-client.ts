import { markBrowserGeneration } from './browser-generation-timing'
import type { BrowserGenerationEvent } from './generation-status'

type Report = { storyId: string; requestId: string; event: BrowserGenerationEvent; observedAt: string }
const prefix = 'novel-generation-event:'
const unsaved = new Map<string, Report>()
const sending = new Set<string>()
let retry: number | undefined

async function send(key: string, report: Report) {
  if (sending.has(key)) return
  sending.add(key)
  let again = false
  try {
    const { storyId, ...body } = report
    const response = await fetch(`/api/stories/${storyId}/generation-events`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), keepalive: true,
    })
    const waitingForReceipt = response.status === 409 && Date.now() - Date.parse(report.observedAt) < 120_000
    if (response.ok || (!waitingForReceipt && [400, 403, 404, 409, 410].includes(response.status))) {
      unsaved.delete(key)
      try { localStorage.removeItem(key) } catch { /* The in-memory queue was cleared. */ }
    } else again = response.status !== 401
  } catch { again = true }
  finally {
    sending.delete(key)
    if (again && navigator.onLine && retry === undefined) {
      retry = window.setTimeout(() => {
        retry = undefined
        flushGenerationEvents()
      }, 10_000)
    }
  }
}

export function flushGenerationEvents() {
  if (!navigator.onLine) return
  const queued = new Map(unsaved)
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (!key?.startsWith(prefix)) continue
      try {
        const report = JSON.parse(localStorage.getItem(key) || 'null') as Report | null
        if (report) queued.set(key, report)
      } catch { /* Skip a damaged entry. */ }
    }
  } catch { /* Local storage can be disabled. */ }
  for (const [key, report] of queued) void send(key, report)
}

export function reportGenerationEvent(storyId: string, requestId: string, event: BrowserGenerationEvent) {
  const key = `${prefix}${storyId}:${requestId}:${event}`
  const report = { storyId, requestId, event, timing: markBrowserGeneration(requestId, 'end'), observedAt: new Date().toISOString() }
  unsaved.set(key, report)
  try {
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(report))
  } catch { /* Fall back to the in-memory queue. */ }
  flushGenerationEvents()
}
