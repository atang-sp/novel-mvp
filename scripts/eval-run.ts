import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { generateText } from 'ai'
import { execFileSync } from 'node:child_process'

// Keep legacy reports intact. Small representative runs are the default; an
// expanded run is explicit and retains every selected sample, including failures.
export function evaluationRun(kind: 'ordinary' | 'strict', total: number) {
  const args = process.argv.slice(2)
  const option = (name: string) => {
    const index = args.indexOf(name)
    if (index < 0) return undefined
    if (!args[index + 1] || args[index + 1].startsWith('--')) throw new Error(`Missing ${name}`)
    return args[index + 1]
  }
  for (let i = 0; i < args.length; i += 2) if (!['--samples', '--indices', '--output', '--input'].includes(args[i])) throw new Error(`Unknown option: ${args[i]}`)
  const count = Number(option('--samples') || 2)
  const indices = option('--indices')?.split(',').map(Number) || Array.from({ length: Math.min(count, total) }, (_, i) => i)
  if (!Number.isSafeInteger(count) || count < 1 || !indices.length || new Set(indices).size !== indices.length || indices.some(i => !Number.isSafeInteger(i) || i < 0 || i >= total)) throw new Error('Invalid sample selection')
  const output = path.resolve(option('--output') || `.test-artifacts/eval-${kind}-${Date.now()}.json`)
  const manifestPath = output + '.usage.json'
  if (fs.existsSync(output) || fs.existsSync(manifestPath)) throw new Error('Refusing to overwrite an existing evaluation')
  fs.mkdirSync(path.dirname(output), { recursive: true })
  const hash = (value: string) => createHash('sha256').update(value).digest('hex')
  const calls: { sample: number; purpose: string; status: string; inputSha256: string; outputSha256?: string; usage?: unknown; finishReason?: string; model?: string; provider?: string }[] = []
  let sourceCommit: string | null = null
  try { sourceCommit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() } catch { /* An exported source tree has no Git metadata. */ }
  let status = 'running'
  const checkpoint = () => fs.writeFileSync(manifestPath, JSON.stringify({ kind, status, sourceCommit, indices, attemptedCalls: calls.length, completedCalls: calls.filter(call => call.status === 'completed').length, calls }, null, 2))
  checkpoint()
  return {
    indices, input: option('--input') || 'eval_report.json', hash,
    async generate(sample: number, purpose: string, options: Parameters<typeof generateText>[0]) {
      const call: typeof calls[number] = { sample, purpose, status: 'attempted', inputSha256: hash(JSON.stringify({ system: options.system, prompt: options.prompt })) }
      if (typeof options.model === 'object') Object.assign(call, { model: options.model.modelId, provider: options.model.provider })
      calls.push(call); checkpoint()
      try {
        const result = await generateText({ ...options, maxRetries: 0, abortSignal: AbortSignal.timeout(110000) })
        Object.assign(call, { status: 'completed', usage: result.usage, outputSha256: hash(result.text), finishReason: result.finishReason }); checkpoint()
        if (result.finishReason !== 'stop' || !result.text.trim()) throw new Error('Incomplete model output')
        return result
      } catch (error) {
        if (call.status === 'attempted') call.status = 'failed'
        checkpoint(); throw error
      }
    },
    write(results: unknown[]) { fs.writeFileSync(output, JSON.stringify(results, null, 2)) },
    finish(success: boolean) { status = success ? 'complete' : 'failed'; checkpoint(); console.log(JSON.stringify({ output, manifestPath, status, attemptedCalls: calls.length, completedCalls: calls.filter(call => call.status === 'completed').length })) },
  }
}
