// All offsets are local to one server request. Parallel spans must not be added.
export function generationTiming() {
  const start = performance.now()
  const now = () => Math.round(performance.now() - start)
  const marks: Record<string, number> = {}
  const mark = (name: string) => (marks[name] ??= now())
  const http: { phase: string; start: number; ms: number; status: number }[] = []
  const rounds: { reasoning: string; start: number; ms?: number; outcome?: string; firstDelta?: number }[] = []
  let reported = false
  return {
    mark,
    async measure<T>(key: string, task: PromiseLike<T>) {
      const at = now()
      try {
        return await task
      } finally {
        marks[key] = now() - at
      }
    },
    http: (phase: string) => (ms: number, status: number) => {
      http.push({ phase, start: now() - ms, ms, status })
    },
    round(reasoning: string) {
      const round: (typeof rounds)[number] = { reasoning, start: now() }
      rounds.push(round)
      return {
        delta() {
          round.firstDelta ??= now() - round.start
        },
        end(outcome: string) {
          round.ms ??= now() - round.start
          round.outcome ??= outcome
        },
      }
    },
    report(requestId: string, mode: string, outcome: string) {
      if (reported) return
      reported = true
      console.info('[generation.timing]', { requestId, mode, outcome, marks, http, rounds, total: now() })
    },
  }
}
export type GenerationTiming = ReturnType<typeof generationTiming>
