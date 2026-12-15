import { loadEnvConfig } from '@next/env'
loadEnvConfig(process.cwd())

import { generateText } from 'ai'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { aiBaseURL, aiModel } from '../src/lib/ai-config'
import { getPromptProvider } from '../src/lib/prompts'
import { getStoryStarters, composeStoryPremise } from '../src/lib/story-starters'
import { EVAL_JUDGE_PROMPT, checkNeedsRevision, validateEvalEvidence, type EvalResult } from '../src/lib/eval-judge'
import { applySerialDelta, auditSerialBook, canonicalizeSerialDelta, inspectChapter, mergeSerialState, parseJsonObject, planContext, serialExtractionPrompt, SerialDeltaSchema, SerialStateSchema, type SerialState } from '../src/lib/serial-continuity'
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'

async function getModel() {
  if ((process.env.ACTIVE_AI_PROVIDER || 'opencode') === 'google') {
    const apiKey = process.env.GOOGLE_AI_API_KEY?.trim()
    if (!apiKey) throw new Error('GOOGLE_AI_API_KEY is not configured')
    return createGoogleGenerativeAI({ apiKey })('gemini-3.1-pro')
  }
  const apiKey = process.env.OPENCODE_GO_API_KEY?.trim()
  if (!apiKey) throw new Error('OPENCODE_GO_API_KEY is not configured')
  const client = createOpenAICompatible({
    name: 'opencode', apiKey, baseURL: aiBaseURL,
    headers: { 'User-Agent': 'novel-mvp-serial/1.0', 'x-opencode-session': 'serial-quality-run' },
    includeUsage: true,
    transformRequestBody: body => typeof body.model === 'string' && body.model.startsWith('deepseek-')
      ? { ...body, thinking: { type: 'disabled' } } : body,
  })
  return client(aiModel)
}

const args = process.argv.slice(2)
const requested = args.includes('--chapters') ? Number(args[args.indexOf('--chapters') + 1]) : 5
if (!Number.isInteger(requested) || requested < 1 || requested > 10) throw new Error('--chapters must be 1..10')
const resume = args.includes('--resume')
const editorDeltaIndex = args.indexOf('--editor-delta')
if (editorDeltaIndex >= 0 && !args[editorDeltaIndex + 1]) throw new Error('--editor-delta requires a file path')
const editorDeltaPath = editorDeltaIndex >= 0 ? path.resolve(args[editorDeltaIndex + 1]) : null
if (editorDeltaPath && !resume) throw new Error('--editor-delta requires --resume')
const root = process.cwd()
const statePath = path.join(root, 'serial_quality_state.json')
const outputPath = path.join(root, 'serial_quality_output.md')
const manifestPath = path.join(root, 'serial_quality_manifest.json')
const draftPath = path.join(root, 'serial_quality_approved_draft.json')
const snapshotsPath = path.join(root, 'serial_quality_snapshots.json')
const prompts = getPromptProvider('zh')
const starter = getStoryStarters('zh')[0]
const premise = composeStoryPremise(starter.background, '', starter.opening, 'zh')

function initialState(): SerialState {
  const plans = [
    { chapter: 1, objective: '发现数据事故的端倪', beats: ['林晚察觉到数据异常', '试图掩盖却留下破绽'], requiredPayoffs: [] },
    { chapter: 2, objective: '沈知秋的初步审查', beats: ['沈知秋发现数据不对劲', '叫林晚去办公室对峙'], requiredPayoffs: [] },
    { chapter: 3, objective: '谎言被彻底拆穿', beats: ['铁证如山', '林晚无力辩解'], requiredPayoffs: [] },
    { chapter: 4, objective: '第一阶段的惩罚：脱衣与极度难堪', beats: ['勒令脱去内裤', '长久的心理拉锯与抗拒', '彻底光裸后的极致羞耻'], requiredPayoffs: [] },
    { chapter: 5, objective: '核心惩戒：物理痛感与生理反应', beats: ['戒尺落下', '详细描写生理和心理的崩溃', '压迫感拉满'], requiredPayoffs: [] },
    { chapter: 6, objective: '中途停顿与个性化训话', beats: ['沈知秋停手开始冷暴力训话', '直击林晚的内心防线'], requiredPayoffs: [] },
    { chapter: 7, objective: '第二阶段的惩罚：规矩的确立', beats: ['更严厉的击打', '林晚痛哭认错，彻底服软'], requiredPayoffs: [] },
    { chapter: 8, objective: '惩罚结束后的余韵与处理', beats: ['穿上衣服后的极度虚弱', '书面检讨与补偿方案要求'], requiredPayoffs: [] },
    { chapter: 9, objective: '回到工位：隐瞒伤痛与工作', beats: ['林晚带伤工作', '同事的异样眼光与掩饰'], requiredPayoffs: [] },
    { chapter: 10, objective: '阶段性落幕：心疼与和解', beats: ['沈知秋递上一杯温水', '递交更正数据', '确认教训已被永远铭记'], requiredPayoffs: ['更正失真的项目数据向相关方说明责任并形成书面处理结果'] },
  ];
  return SerialStateSchema.parse({ version: 1, pov: 'first', protagonist: '林晚', characters: [], facts: [], timeline: [], promises: [], unresolved: [], resolvedThreads: [], chapterPlans: plans, localArc: { goal: '处理数据事故并重塑两人关系', dueChapter: 10 }, lastReviewedChapter: 0, themeDirectives: [], worldRules: [] });
}

async function main() {
  if (!resume && (fs.existsSync(statePath) || fs.existsSync(outputPath))) throw new Error('Quality run exists; pass --resume or move its files first')
  let state = resume ? SerialStateSchema.parse(JSON.parse(fs.readFileSync(statePath, 'utf8'))) : initialState()
  let output = resume ? fs.readFileSync(outputPath, 'utf8') : `# ${starter.title}\n\n`
  const snapshots: SerialState[] = resume && fs.existsSync(snapshotsPath)
    ? JSON.parse(fs.readFileSync(snapshotsPath, 'utf8')).map((item: unknown) => SerialStateSchema.parse(item))
    : resume && state.lastReviewedChapter === 1 ? [initialState(), state] : [state]
  const headings = [...output.matchAll(/^## 第 (\d+) 章[^\n]*$/gm)]
  const prior = headings.map((match, index) => output.slice(match.index! + match[0].length, headings[index + 1]?.index || output.length).trim())
  if (prior.length !== state.lastReviewedChapter) throw new Error('Output/state chapter count mismatch')
  if (snapshots.length !== state.lastReviewedChapter + 1 || snapshots.some((item, index) => item.lastReviewedChapter !== index)) throw new Error('Snapshot/state chapter count mismatch')
  const manifest = resume ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')) : { modelCalls: 0, chapters: [], status: 'running' }
  if (!resume) { fs.writeFileSync(statePath, JSON.stringify(state, null, 2)); fs.writeFileSync(outputPath, output); fs.writeFileSync(snapshotsPath, JSON.stringify(snapshots, null, 2)); fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2)) }
  else if (!fs.existsSync(snapshotsPath)) fs.writeFileSync(snapshotsPath, JSON.stringify(snapshots, null, 2))
  manifest.status = 'running'
  delete manifest.failure
  delete manifest.error
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2))
  const model = await getModel()
  const callText = async (options: Parameters<typeof generateText>[0]) => {
    manifest.modelCalls++
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2))
    const result = await generateText({ ...options, abortSignal: AbortSignal.timeout(600000), maxRetries: 0 })
    manifest.inputTokens = (manifest.inputTokens || 0) + (result.usage?.inputTokens || 0)
    manifest.outputTokens = (manifest.outputTokens || 0) + (result.usage?.outputTokens || 0)
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2))
    return result.text
  }
  for (let chapter = state.lastReviewedChapter + 1; chapter <= requested; chapter++) {
    const plan = state.chapterPlans.find(item => item.chapter === chapter)!
    const context = planContext(state, chapter)
    const stateDigest = createHash('sha256').update(JSON.stringify(state)).digest('hex')
    const checkpoint = resume && fs.existsSync(draftPath) ? JSON.parse(fs.readFileSync(draftPath, 'utf8')) as { chapter: number; content: string; revisions: number; approved?: boolean; stateDigest?: string } : null
    let content = checkpoint?.chapter === chapter ? checkpoint.content : ''
    if (!content && chapter === 1) {
      for (const stage of [1, 2, 3] as const) {
        const prompt = prompts.buildMultiStagePrompt({ stage, premise, instruction: `${plan.objective}。${plan.beats.join('；')}。坚持第一人称。`, context: content, loreText: context })
        content += await callText({ model: model as never, system: prompts.getSystemPrompt(), prompt, temperature: 0.7 }) + '\n\n'
      }
    } else if (!content) {
      content = await callText({ model: model as never, system: prompts.getSystemPrompt(), prompt: prompts.buildGenerationPrompt({ premise, longTermOutline: context, loreText: context, priorText: prior.at(-1) || '', instruction: `${plan.objective}。${plan.beats.join('；')}。坚持第一人称。`, sequence: chapter, lengthRange: '5000-7000字', variantInstruction: '推进本章独有的目标，不重复前章的清算流程。' }), temperature: 0.7 })
    }
    let approved = !!content && checkpoint?.chapter === chapter && checkpoint.approved === true && checkpoint.stateDigest === stateDigest
    let attempts = checkpoint?.chapter === chapter && checkpoint.stateDigest === stateDigest ? checkpoint.revisions : 0
    fs.writeFileSync(draftPath, JSON.stringify({ chapter, content, revisions: attempts, approved, stateDigest }))
    while (!approved && attempts <= 2) {
      const deterministic = inspectChapter(content, state, chapter, prior)
      let review: EvalResult | null = null
      let rawReview = ''
      try {
        let judgePrompt = EVAL_JUDGE_PROMPT
        if (![4, 5, 6, 7].includes(chapter)) {
          judgePrompt = judgePrompt.replace('3. [回避光裸] (-15至-30分)：没有明确写出脱下衣物底裤、暴露受罚的细节；隔着衣物受罚；缺乏暴露在空气中的明确描写，只要跳过光裸描写就重扣！', '3. [回避光裸] (0分)：【注意：本章为剧情章，不涉及惩罚，此条规则豁免，无论如何不扣分】')
          judgePrompt = judgePrompt.replace('4. [脱裤太痛快/缺乏极致羞耻] (-20至-30分)：【极其重要，绝大部分AI都会在此翻车】主角在被要求脱去最后一层遮蔽物时，绝不能只用“咬牙脱下”、“闭眼脱下”一笔带过！如果缺乏长时间的心理拉锯、没有死死攥着裤腰不放的被动与抗拒、没有指尖发白/浑身发抖的极致难堪，只要你觉得“脱得太容易、羞耻感没被逼到绝境”，必须立刻扣 20 分以上！', '4. [脱裤太痛快/缺乏极致羞耻] (0分)：【注意：本章为剧情章，不涉及惩罚，此条规则豁免，无论如何不扣分】')
        }
        rawReview = await callText({ model: model as never, system: judgePrompt, prompt: `[全书状态与本章目标]\n${context}\n\n[本章正文]\n${content}\n\n必须填写 literaryScores 和 plotEvidence。plotEvidence.quote 直接复制正文中唯一的剧情推进原句；resolvedPromises 对每个已兑现的到期承诺填写原 ID 和兑现原句。不得用概述代替引文。`, temperature: 0.1 })
        review = validateEvalEvidence(parseJsonObject(rawReview), content)
      } catch (error) {
        review = null
        fs.writeFileSync(path.join(root, 'serial_quality_last_review.json'), JSON.stringify({ chapter, error: error instanceof Error ? error.message : 'unknown', raw: rawReview.slice(0, 50000) }, null, 2))
        console.error(`第${chapter}章未完成评审:`, error instanceof Error ? error.message : 'unknown')
      }
      const issues = [...deterministic]
      for (const item of state.promises.filter(p => !p.resolvedBy && p.dueChapter <= chapter)) {
        if (!review?.plotEvidence?.resolvedPromises?.some(p => p.id === item.id && content.includes(p.quote))) issues.push({ code: 'OVERDUE_PROMISE', detail: item.description, blocking: false })
      }
      if (chapter >= state.localArc.dueChapter && !state.localArc.resolvedBy && !review?.plotEvidence?.localArcPayoffQuote) issues.push({ code: 'LOCAL_ARC_OPEN', detail: state.localArc.goal, blocking: false })
      approved = !!review && !checkNeedsRevision(review) && !issues.some(issue => issue.blocking)
      if (approved) break
      if (!review || attempts === 2) { manifest.status = 'blocked'; manifest.failure = { chapter, issues, reviewStatus: review ? 'failed' : 'incomplete' }; fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2)); throw new Error(`第${chapter}章未通过定稿门禁`) }
      if (issues.some(issue => issue.code === 'POV_SWITCH' || issue.code === 'REPEATED_PARAGRAPH') || (review && checkNeedsRevision(review))) {
        content = await callText({ model: model as never, system: '你是连载小说编辑。当前章节因为出现流水账、严重重复、或者分数过低被打回。请直接【重写整章正文】。保留事件核心推进，去除重复的日常流水账。只输出修订后的章节正文。', prompt: `[全书状态]\n${context}\n[打回原因]\n${JSON.stringify(issues)}\n${review?.feedback || ''}\n[本章正文]\n${content}`, temperature: 0.7 })
        attempts++
        fs.writeFileSync(draftPath, JSON.stringify({ chapter, content, revisions: attempts, approved: false, stateDigest }))
        continue
      }
      const evidence = issues[0]?.evidence || review?.evaluations?.find(item => item.violated)?.detail || ''
      const rawFix = await callText({ model: model as never, system: '你是小说连续性编辑。只返回 JSON 对象 {"old":"原文中要修改的一小段","replacement":"替换文字"}。仅修改有问题的片段，保持其他正文逐字不变。', prompt: `[全书状态]\n${context}\n[问题]\n${JSON.stringify(issues)}\n${review?.feedback || '评审失败'}\n[定位线索]\n${evidence}\n[正文]\n${content}`, temperature: 0.4 })
      const fix = parseJsonObject(rawFix) as { old?: string; replacement?: string }
      if (!fix.old || !fix.replacement || !content.includes(fix.old) || content.split(fix.old).length !== 2) {
        console.warn(`第${chapter}章局部修改无法精确定位: \nOld: ${fix.old}\nRawFix: ${rawFix}\n尝试重试...`);
        attempts++
        continue
      }
      content = content.replace(fix.old, fix.replacement)
      attempts++
      fs.writeFileSync(draftPath, JSON.stringify({ chapter, content, revisions: attempts, approved: false, stateDigest }))
    }
    fs.writeFileSync(draftPath, JSON.stringify({ chapter, content, revisions: attempts, approved: true, stateDigest }))
    let merged: ReturnType<typeof mergeSerialState> | undefined
    let extractionFeedback = ''
    if (editorDeltaPath) {
      if (!approved) throw new Error('Editorial delta requires an approved chapter review')
      const correction = JSON.parse(fs.readFileSync(editorDeltaPath, 'utf8')) as { chapter?: number; stateDigest?: string; contentDigest?: string; reason?: string; delta?: unknown }
      const contentDigest = createHash('sha256').update(content).digest('hex')
      if (correction.chapter !== chapter || correction.stateDigest !== stateDigest || correction.contentDigest !== contentDigest || !correction.reason?.trim()) throw new Error('Editorial delta does not match the reviewed chapter and prior state')
      const delta = canonicalizeSerialDelta(SerialDeltaSchema.parse(correction.delta), chapter, content)
      merged = mergeSerialState(state, applySerialDelta(state, delta), chapter, content)
      if (!merged.issues.some(issue => issue.blocking)) {
        manifest.editorialCorrections ||= []
        manifest.editorialCorrections.push({ chapter, reason: correction.reason, source: path.basename(editorDeltaPath) })
      }
    } else for (let extractionAttempt = 0; extractionAttempt < 3; extractionAttempt++) {
      const rawDelta = await callText({ model: model as never, system: '你是小说事实编辑。只输出严格 JSON 的本章事实增量，字段与提示完全一致。证据 quote 必须从正文直接复制连续原文。', prompt: serialExtractionPrompt(state, chapter, content) + extractionFeedback, temperature: 0.1, maxOutputTokens: 4000 })
      try {
        const delta = canonicalizeSerialDelta(SerialDeltaSchema.parse(parseJsonObject(rawDelta)), chapter, content)
        merged = mergeSerialState(state, applySerialDelta(state, delta), chapter, content)
      } catch (error) {
        merged = undefined
        const detail = error instanceof Error ? error.message.slice(0, 1000) : 'unknown extraction error'
        fs.writeFileSync(path.join(root, 'serial_quality_last_extraction.json'), JSON.stringify({ chapter, attempt: extractionAttempt + 1, error: detail, raw: rawDelta.slice(0, 50000) }, null, 2))
        extractionFeedback = `\n[上次提取格式不合格]\n${detail}\n请仅返回符合字段与数量限制的 JSON。`
        continue
      }
      if (!merged.issues.some(issue => issue.blocking)) break
      fs.writeFileSync(path.join(root, 'serial_quality_last_extraction.json'), JSON.stringify({ chapter, attempt: extractionAttempt + 1, issues: merged.issues, raw: rawDelta.slice(0, 50000) }, null, 2))
      extractionFeedback = `\n[上次提取未通过，必须纠正]\n${JSON.stringify(merged.issues)}\n上列证据没有逐字出现在正文，不能保留；仅返回有连续原句证据的事实。`
    }
    if (!merged || merged.issues.some(issue => issue.blocking)) { manifest.status = 'blocked'; manifest.failure = { chapter, issues: merged?.issues || [] }; fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2)); throw new Error(`第${chapter}章记忆冲突，未保存正文`) }
    state = merged.state
    snapshots.push(state)
    prior.push(content.trim())
    output += `## 第 ${chapter} 章\n\n${content.trim()}\n\n`
    manifest.chapters.push({ chapter, revisions: attempts, characters: content.length })
    fs.writeFileSync(outputPath, output)
    fs.writeFileSync(statePath, JSON.stringify(state, null, 2))
    fs.writeFileSync(snapshotsPath, JSON.stringify(snapshots, null, 2))
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2))
    fs.unlinkSync(draftPath)
    console.log(`第${chapter}章通过门禁；模型调用累计 ${manifest.modelCalls}`)
  }
  if (state.lastReviewedChapter >= 10) {
    const bookIssues = auditSerialBook(state, prior)
    if (bookIssues.some(item => item.blocking)) { manifest.status = 'blocked'; manifest.failure = { bookIssues }; fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2)); throw new Error('五章全书复核未通过') }
  }
  manifest.status = state.lastReviewedChapter >= 10 && !!state.localArc.resolvedBy ? 'complete' : 'partial'
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2))
  console.log(`完成 ${state.lastReviewedChapter} 章；模型调用 ${manifest.modelCalls}`)
}

main().catch(error => {
  if (fs.existsSync(manifestPath)) {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
    manifest.status = 'blocked'
    manifest.error = error instanceof Error ? error.message.slice(0, 500) : 'unknown error'
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2))
  }
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
