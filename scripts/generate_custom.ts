import { loadEnvConfig } from '@next/env'
loadEnvConfig(process.cwd())

import { generateText } from 'ai'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { aiBaseURL, aiModel } from '../src/lib/ai-config'
import { getPromptProvider } from '../src/lib/prompts'
import { getStoryStarters, composeStoryPremise } from '../src/lib/story-starters'
import { EVAL_JUDGE_PROMPT, checkNeedsRevision, validateEvalEvidence, type EvalResult } from '../src/lib/eval-judge'
import { applySerialDelta, auditSerialBook, canonicalizeSerialDelta, initialSerialState, inspectChapter, mergeSerialState, parseJsonObject, planContext, serialExtractionPrompt, SerialDeltaSchema, SerialStateSchema, type SerialState } from '../src/lib/serial-continuity'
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
if (!Number.isInteger(requested) || requested < 1 || requested > 5) throw new Error('--chapters must be 1..5')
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
const premise = composeStoryPremise('现代家族背景，F/M向（大女主/男下属）。女主（秦红叶）是秦家家主兼集团总裁，手腕铁血，绝对权威。男主（秦铮）是秦家收养的义弟兼女主的私人保镖，对女主绝对忠诚。重点描写F/M之间绝对压制的管教关系。由于秦铮在一次安保任务中擅作主张、以命相搏，虽完成了任务但也违背了女主“首保自身安全”的死命令，出院当晚被叫进书房接受极其严苛且羞耻的家法惩处。', '', '夜深人静，秦家大宅的书房门紧闭。秦铮刚拆了左臂的石膏，就直直地跪在红木书桌前，连大气都不敢喘。桌上，那根泛着幽光的紫竹藤条已经摆好。秦红叶端坐在宽大的皮椅里，眼神冰冷地看着他：“我给你的死命令是什么？”', 'zh')

function initialState(): SerialState {
  return initialSerialState('first', '秦铮', '认错受罚，并向家主重新宣誓绝对的服从与安全原则', [
    { chapter: 1, objective: '接受家法第一轮惩戒并交代错误细节', beats: ['秦红叶严厉质问任务中的违规行为', '秦铮按规矩褪去下半身衣物，承受极其羞耻且严酷的肉体惩罚', '惩罚过程中详细交代自作主张的经过'], requiredPayoffs: [] },
    { chapter: 2, objective: '承受更深层的训诫并明白家主的苦心', beats: ['惩罚升级，深刻训话', '秦铮彻底认错，保证不再拿自己的命冒险', '秦红叶上药教导'], requiredPayoffs: ['认错受罚，并向家主重新宣誓绝对的服从与安全原则'] },
    { chapter: 3, objective: '次日带伤复职，应对外人的挑衅', beats: ['秦铮隐忍伤痛继续执行保镖任务', '外人试图试探秦家的底线', '秦铮用行动证明秦家的威严，但伤势加重'], requiredPayoffs: [] },
    { chapter: 4, objective: '因伤势恶化再次面临家主的问责', beats: ['秦红叶发现秦铮隐瞒伤情', '针对隐瞒伤情进行新一轮的严厉管教', '重新确立沟通底线'], requiredPayoffs: [] },
    { chapter: 5, objective: '彻底解开心结，确立绝对的主从默契', beats: ['秦红叶向秦铮吐露家族重担与对他的期许', '秦铮发誓不仅要效忠，更要爱惜自己以长久效忠', '最终的救赎与和解'], requiredPayoffs: [] },
  ])
}

async function main() {
  if (!resume && (fs.existsSync(statePath) || fs.existsSync(outputPath))) throw new Error('Quality run exists; pass --resume or move its files first')
  let state = resume ? SerialStateSchema.parse(JSON.parse(fs.readFileSync(statePath, 'utf8'))) : initialState()
  let output = resume ? fs.readFileSync(outputPath, 'utf8') : `# 铁血与忠诚（F/M）\n\n`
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
        rawReview = await callText({ model: model as never, system: EVAL_JUDGE_PROMPT, prompt: `[全书状态与本章目标]\n${context}\n\n[本章正文]\n${content}\n\n必须填写 literaryScores 和 plotEvidence。plotEvidence.quote 直接复制正文中唯一的剧情推进原句；resolvedPromises 对每个已兑现的到期承诺填写原 ID 和兑现原句。不得用概述代替引文。`, temperature: 0.1 })
        review = validateEvalEvidence(parseJsonObject(rawReview), content)
      } catch (error) {
        review = null
        fs.writeFileSync(path.join(root, 'serial_quality_last_review.json'), JSON.stringify({ chapter, error: error instanceof Error ? error.message : 'unknown', raw: rawReview.slice(0, 50000) }, null, 2))
        console.error(`第${chapter}章未完成评审:`, error instanceof Error ? error.message : 'unknown')
      }
      const issues = [...deterministic]
      for (const item of state.promises.filter(p => !p.resolvedBy && p.dueChapter <= chapter)) {
        if (!review?.plotEvidence?.resolvedPromises?.some(p => p.id === item.id && content.includes(p.quote))) issues.push({ code: 'OVERDUE_PROMISE', detail: item.description, blocking: true })
      }
      if (chapter >= state.localArc.dueChapter && !state.localArc.resolvedBy && !review?.plotEvidence?.localArcPayoffQuote) issues.push({ code: 'LOCAL_ARC_OPEN', detail: state.localArc.goal, blocking: true })
      approved = !!review && !checkNeedsRevision(review) && !issues.some(issue => issue.blocking)
      if (approved) break
      if (!review || attempts === 2) { manifest.status = 'blocked'; manifest.failure = { chapter, issues, reviewStatus: review ? 'failed' : 'incomplete' }; fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2)); throw new Error(`第${chapter}章未通过定稿门禁`) }
      if (issues.some(issue => issue.code === 'POV_SWITCH')) {
        content = await callText({ model: model as never, system: '你是连载小说编辑。仅重写当前有问题的这一章，保留事件、人物身份、时间和承诺。严格遵守指定叙述人称。只输出修订后的章节正文。', prompt: `[全书状态]\n${context}\n[人称冲突]\n${JSON.stringify(issues)}\n[本章正文]\n${content}`, temperature: 0.4 })
        attempts++
        fs.writeFileSync(draftPath, JSON.stringify({ chapter, content, revisions: attempts, approved: false, stateDigest }))
        continue
      }
      const evidence = issues[0]?.evidence || review?.evaluations?.find(item => item.violated)?.detail || ''
      const rawFix = await callText({ model: model as never, system: '你是小说连续性编辑。只返回 JSON 对象 {"old":"原文中要修改的一小段","replacement":"替换文字"}。仅修改有问题的片段，保持其他正文逐字不变。', prompt: `[全书状态]\n${context}\n[问题]\n${JSON.stringify(issues)}\n${review?.feedback || '评审失败'}\n[定位线索]\n${evidence}\n[正文]\n${content}`, temperature: 0.4 })
      const fix = parseJsonObject(rawFix) as { old?: string; replacement?: string }
      if (!fix.old || !fix.replacement || !content.includes(fix.old) || content.split(fix.old).length !== 2) throw new Error(`第${chapter}章局部修改无法精确定位`)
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
  if (state.lastReviewedChapter >= 5) {
    const bookIssues = auditSerialBook(state, prior)
    if (bookIssues.some(item => item.blocking)) { manifest.status = 'blocked'; manifest.failure = { bookIssues }; fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2)); throw new Error('五章全书复核未通过') }
  }
  manifest.status = state.lastReviewedChapter >= 5 && !!state.localArc.resolvedBy ? 'complete' : 'partial'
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
