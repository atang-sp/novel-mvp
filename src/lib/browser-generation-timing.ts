// Short lived per-tab clocks. Only offsets may travel with the existing terminal report.
type Marks = { headers?: number; prose?: number; render?: number; end?: number }
const active = new Map<string, { start: number; marks: Marks }>()

export function startBrowserGeneration(id: string, start: number) {
  if (active.size >= 16) active.delete(active.keys().next().value!)
  active.set(id, { start, marks: {} })
}

export function markBrowserGeneration(id: string | undefined, name: keyof Marks) {
  if (!id) return
  const entry = active.get(id)
  if (!entry || (name === 'render' && entry.marks.prose === undefined)) return
  entry.marks[name] ??= Math.round(performance.now() - entry.start)
  if (name === 'end') {
    active.delete(id)
    return entry.marks
  }
}
