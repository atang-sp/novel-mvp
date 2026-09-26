import { loadEnvConfig } from '@next/env'
loadEnvConfig(process.cwd())

import { generateText } from 'ai'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { aiBaseURL, aiModel } from '../src/lib/ai-config'
import { EVAL_JUDGE_PROMPT, checkNeedsRevision, validateEvalEvidence } from '../src/lib/eval-judge'
import { applySerialDelta, auditSerialBook, canonicalizeSerialDelta, inspectChapter, mergeSerialState, parseJsonObject, planContext, serialExtractionPrompt, SerialDeltaSchema, SerialStateSchema, type SerialState } from '../src/lib/serial-continuity'

type Correction = { field: 'facts' | 'timeline' | 'unresolved'; key: string; oldValue: string; newValue: string; oldQuote: string; newQuote: string }
type Patch = { chapter: number; old: string; replacement: string; reason: string; expectedStateDigest: string; corrections: Correction[] }
const root = process.cwd()
const patchIndex = process.argv.indexOf('--patch-file')
if (patchIndex < 0 || !process.argv[patchIndex + 1]) throw new Error('Pass --patch-file')
const reextractExisting = process.argv.includes('--reextract-existing')
const useRecordedExtraction = process.argv.includes('--use-recorded-extraction')
if (useRecordedExtraction && !reextractExisting) throw new Error('--use-recorded-extraction requires --reextract-existing')
const patch = JSON.parse(fs.readFileSync(path.resolve(process.argv[patchIndex + 1]), 'utf8')) as Patch
const outputPath = path.join(root, 'serial_quality_output.md')
const statePath = path.join(root, 'serial_quality_state.json')
const snapshotsPath = path.join(root, 'serial_quality_snapshots.json')
const manifestPath = path.join(root, 'serial_quality_manifest.json')
const output = fs.readFileSync(outputPath, 'utf8')
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
const snapshots = (JSON.parse(fs.readFileSync(snapshotsPath, 'utf8')) as unknown[]).map(item => SerialStateSchema.parse(item))
const headings = [...output.matchAll(/^## 第 (\d+) 章[^\n]*$/gm)]
const chapters = headings.map((item, index) => output.slice(item.index! + item[0].length, headings[index + 1]?.index || output.length).trim())
const retryingSamePatch = manifest.status === 'blocked' && manifest.pendingRevision?.chapter === patch.chapter && manifest.pendingRevision?.reason === patch.reason
if ((manifest.status !== 'complete' && !retryingSamePatch) || chapters.length !== 5 || snapshots.length !== 6 || !Number.isInteger(patch.chapter) || patch.chapter < 1 || patch.chapter > 5 || !patch.reason?.trim()) throw new Error('A complete five-chapter trial and reason are required')
if (!patch.old || !patch.replacement ||
  (reextractExisting ? chapters[patch.chapter - 1].split(patch.replacement).length !== 2 || chapters[patch.chapter - 1].includes(patch.old)
    : chapters[patch.chapter - 1].split(patch.old).length !== 2)) throw new Error('Patch must match one exact fragment in the target chapter')
const stateDigest = createHash('sha256').update(JSON.stringify(snapshots[patch.chapter - 1])).digest('hex')
if (patch.expectedStateDigest !== stateDigest) throw new Error('Patch does not match preceding book state')
if (!reextractExisting) chapters[patch.chapter - 1] = chapters[patch.chapter - 1].replace(patch.old, patch.replacement)
for (const correction of patch.corrections || []) {
  if (!['facts', 'timeline', 'unresolved'].includes(correction.field) || !chapters[patch.chapter - 1].includes(correction.newQuote)) throw new Error('Invalid corrected fact evidence')
  for (let index = patch.chapter; index < snapshots.length; index++) {
    const item = snapshots[index][correction.field].find(entry => entry.key === correction.key)
    if (!item || item.evidence.chapter !== patch.chapter) throw new Error(`Snapshot ${index} no longer matches ${correction.key}`)
    if (reextractExisting) {
      if (item.value !== correction.newValue || item.evidence.quote !== correction.newQuote) throw new Error(`Snapshot ${index} lacks the corrected ${correction.key}`)
    } else {
      if (item.value !== correction.oldValue || item.evidence.quote !== correction.oldQuote) throw new Error(`Snapshot ${index} no longer matches ${correction.key}`)
      item.value = correction.newValue
      item.evidence.quote = correction.newQuote
    }
  }
}
for (let index = 0; index < snapshots.length; index++) {
  const issues = auditSerialBook(snapshots[index], chapters.slice(0, index))
  if (issues.some(issue => issue.blocking)) throw new Error(`Snapshot ${index} audit failed: ${JSON.stringify(issues)}`)
}
for (let index = 0; index < chapters.length; index++) {
  const issues = inspectChapter(chapters[index], snapshots[index], index + 1, chapters.slice(0, index))
  if (issues.some(issue => issue.blocking)) throw new Error(`Chapter ${index + 1} inspection failed: ${JSON.stringify(issues)}`)
}

function getModel() {
  if ((process.env.ACTIVE_AI_PROVIDER || 'opencode') === 'google') {
    const apiKey = process.env.GOOGLE_AI_API_KEY?.trim()
    if (!apiKey) throw new Error('GOOGLE_AI_API_KEY is not configured')
    return createGoogleGenerativeAI({ apiKey })('gemini-3.1-pro')
  }
  const apiKey = process.env.OPENCODE_GO_API_KEY?.trim()
  if (!apiKey) throw new Error('OPENCODE_GO_API_KEY is not configured')
  const client = createOpenAICompatible({ name: 'opencode', apiKey, baseURL: aiBaseURL,
    headers: { 'User-Agent': 'novel-mvp-serial/1.0', 'x-opencode-session': 'serial-quality-revision' }, includeUsage: true,
    transformRequestBody: body => typeof body.model === 'string' && body.model.startsWith('deepseek-') ? { ...body, thinking: { type: 'disabled' } } : body })
  return client(aiModel)
}

async function main() {
  manifest.status = 'blocked'
  manifest.pendingRevision = { chapter: patch.chapter, reason: patch.reason }
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2))
  const content = chapters[patch.chapter - 1]
  const previous: SerialState = snapshots[patch.chapter - 1]
  const contentDigest = createHash('sha256').update(content).digest('hex')
  let reviewText: string
  if (reextractExisting) {
    const recorded = JSON.parse(fs.readFileSync(path.join(root, 'serial_quality_last_patch_review.json'), 'utf8')) as { chapter: number; stateDigest: string; contentDigest: string; raw: string }
    if (recorded.chapter !== patch.chapter || recorded.stateDigest !== stateDigest || recorded.contentDigest !== contentDigest) throw new Error('No matching saved review for this patch')
    reviewText = recorded.raw
  } else {
    manifest.modelCalls++
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2))
    const response = await generateText({ model: getModel() as never, system: EVAL_JUDGE_PROMPT,
      prompt: `[全书状态与本章目标]\n${planContext(previous, patch.chapter)}\n\n[本章正文]\n${content}\n\n必须填写 literaryScores 和 plotEvidence；剧情推进、到期承诺及局部目标兑现均须引用正文连续原句。`,
      temperature: 0.1, maxOutputTokens: 3000, maxRetries: 0, abortSignal: AbortSignal.timeout(600000) })
    manifest.inputTokens = (manifest.inputTokens || 0) + (response.usage?.inputTokens || 0)
    manifest.outputTokens = (manifest.outputTokens || 0) + (response.usage?.outputTokens || 0)
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2))
    fs.writeFileSync(path.join(root, 'serial_quality_last_patch_review.json'), JSON.stringify({ chapter: patch.chapter, stateDigest, contentDigest, raw: response.text }, null, 2))
    reviewText = response.text
  }
  const review = validateEvalEvidence(parseJsonObject(reviewText), content)
  const due = previous.promises.filter(item => !item.resolvedBy && item.dueChapter <= patch.chapter)
  const unpaid = due.filter(item => !review.plotEvidence?.resolvedPromises.some(paid => paid.id === item.id && content.includes(paid.quote)))
  if (checkNeedsRevision(review) || unpaid.length) throw new Error(`Revised chapter failed review: ${JSON.stringify({ score: review.final_score, unpaid: unpaid.map(item => item.id) })}`)

  let extractionText: string
  if (useRecordedExtraction) {
    const recorded = JSON.parse(fs.readFileSync(path.join(root, 'serial_quality_last_patch_extraction.json'), 'utf8')) as { chapter: number; stateDigest: string; contentDigest: string; raw: string }
    if (recorded.chapter !== patch.chapter || recorded.stateDigest !== stateDigest || recorded.contentDigest !== contentDigest) throw new Error('Recorded extraction does not match the current chapter and preceding state')
    extractionText = recorded.raw
  } else {
    manifest.modelCalls++
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2))
    const extraction = await generateText({ model: getModel() as never,
      system: '你是小说事实编辑。只返回严格 JSON 的本次片段修改所改变的事实增量，其余数组留空；证据必须逐字出现在修改后正文。',
      prompt: `${serialExtractionPrompt(previous, patch.chapter, content)}\n[本次唯一改动]\n原文：${patch.old}\n新文：${patch.replacement}\n[必须重新核对的稳定键]\n${JSON.stringify((patch.corrections || []).map(item => ({ field: item.field, key: item.key, value: item.newValue, quote: item.newQuote })))}\n只抽取新文造成的变化；不要重提本章其他事实。必须包含上述稳定键，字段严格遵守事实增量格式。`,
      temperature: 0.1, maxOutputTokens: 2200, maxRetries: 0, abortSignal: AbortSignal.timeout(600000) })
    manifest.inputTokens = (manifest.inputTokens || 0) + (extraction.usage?.inputTokens || 0)
    manifest.outputTokens = (manifest.outputTokens || 0) + (extraction.usage?.outputTokens || 0)
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2))
    fs.writeFileSync(path.join(root, 'serial_quality_last_patch_extraction.json'), JSON.stringify({ chapter: patch.chapter, stateDigest, contentDigest, raw: extraction.text }, null, 2))
    extractionText = extraction.text
  }
  const delta = canonicalizeSerialDelta(SerialDeltaSchema.parse(parseJsonObject(extractionText)), patch.chapter, content)
  const stored = snapshots[patch.chapter]
  const paidInStored = stored.promises.filter(item => item.resolvedBy?.chapter === patch.chapter && previous.promises.some(old => old.id === item.id) && !delta.promises.some(fresh => fresh.id === item.id))
  const verificationDelta = { ...delta, promises: [...delta.promises, ...paidInStored], localArcResolvedBy: delta.localArcResolvedBy || (stored.localArc.resolvedBy?.chapter === patch.chapter ? stored.localArc.resolvedBy : undefined) }
  const merged = mergeSerialState(previous, applySerialDelta(previous, verificationDelta), patch.chapter, content)
  if (merged.issues.some(issue => issue.blocking)) throw new Error(`Revised chapter fact extraction failed: ${JSON.stringify(merged.issues)}`)
  for (const correction of patch.corrections || []) {
    const extracted = delta[correction.field].find(item => item.key === correction.key)
    if (!extracted || extracted.value !== correction.newValue || extracted.evidence.quote !== correction.newQuote) throw new Error(`Re-extraction did not confirm ${correction.key}`)
  }
  for (const field of ['facts', 'timeline', 'unresolved'] as const) for (const item of delta[field]) {
    if (!stored[field].some(existing => existing.key === item.key && existing.value === item.value)) throw new Error(`Re-extraction found unrecorded ${field}:${item.key}`)
  }
  for (const item of delta.characters) if (!stored.characters.some(existing => existing.id === item.id && existing.role === item.role && item.aliases.every(alias => existing.aliases.includes(alias)))) throw new Error(`Re-extraction found unrecorded character:${item.id}`)
  for (const item of delta.promises) if (!stored.promises.some(existing => existing.id === item.id && existing.description === item.description && existing.dueChapter === item.dueChapter && (!item.resolvedBy || JSON.stringify(existing.resolvedBy) === JSON.stringify(item.resolvedBy)))) throw new Error(`Re-extraction found unrecorded promise:${item.id}`)
  for (const item of delta.resolvedThreads) if (!stored.resolvedThreads.some(existing => existing.key === item.key && JSON.stringify(existing.resolvedBy) === JSON.stringify(item.resolvedBy))) throw new Error(`Re-extraction found unrecorded resolution:${item.key}`)
  if (delta.localArcResolvedBy && JSON.stringify(stored.localArc.resolvedBy) !== JSON.stringify(delta.localArcResolvedBy)) throw new Error('Re-extraction found unrecorded local arc result')
  for (const item of delta.futurePlans) if (!stored.chapterPlans.some(existing => JSON.stringify(existing) === JSON.stringify(item))) throw new Error(`Re-extraction found unrecorded plan:${item.chapter}`)

  if (!reextractExisting) {
    const title = output.slice(0, headings[0].index)
    const revisedOutput = title + chapters.map((chapter, index) => `## 第 ${index + 1} 章\n\n${chapter}\n\n`).join('')
    fs.writeFileSync(outputPath, revisedOutput)
    fs.writeFileSync(snapshotsPath, JSON.stringify(snapshots, null, 2))
    fs.writeFileSync(statePath, JSON.stringify(snapshots[5], null, 2))
  }
  manifest.status = 'complete'
  manifest.chapters = manifest.chapters.map((entry: { chapter: number; characters: number }, index: number) => ({ ...entry, characters: chapters[index].length }))
  delete manifest.pendingRevision
  manifest.editorialCorrections ||= []
  if (reextractExisting) {
    const recorded = manifest.editorialCorrections.find((item: { chapter: number; source: string }) => item.chapter === patch.chapter && item.source === path.basename(process.argv[patchIndex + 1]))
    if (!recorded) throw new Error('Existing correction was not recorded in manifest')
    recorded.reextractionVerified = true
  } else manifest.editorialCorrections.push({ chapter: patch.chapter, reason: patch.reason, source: path.basename(process.argv[patchIndex + 1]), reviewScore: review.final_score, reextractionVerified: true })
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2))
  console.log(JSON.stringify({ chapter: patch.chapter, score: review.final_score, bookAudit: 'passed', modelCalls: manifest.modelCalls }))
}
main().catch(error => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1 })
