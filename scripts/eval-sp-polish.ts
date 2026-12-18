// Replay the unpolished V2 control. Never feed a treatment back into the next chapter.
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { chapterEnding } from '../src/lib/chapter-handoff'
import { analyzeDisciplineContext } from '../src/lib/prompts/shared'
import { initialSerialState } from '../src/lib/serial-continuity'
import { shouldEvaluateSpChapterPolish, polishSpChapterDraft } from '../src/lib/sp-chapter-polish'
import { BENCHMARK_SCENARIOS } from './benchmark/discipline-scenarios'
import { evaluateChapterL1, extractObservedDisciplineLog } from './benchmark/discipline-metrics'
import { resolveEvalModel, type DisciplineBenchmarkReportV2 } from './eval-discipline-live'
import { review, reconcileReviews } from './benchmark/sp-polish-review'

const live = process.argv.includes('--live-approved')
const root = '.test-artifacts/discipline-bench'
const source = root + '/baseline-v2-live'
const report: DisciplineBenchmarkReportV2 = JSON.parse(fs.readFileSync(source + '/report.json', 'utf8'))
const hash = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex')

async function main() {
  if (!report.baseline || report.mode !== 'live' || report.chapters.length !== 15 || report.runs !== 1)
    throw Error('Expected the original V2 live baseline')
  const output = root + (live ? '/sp-live.json' : '/sp-replay.json')
  const reference: { frozen: string }[] = live ? JSON.parse(fs.readFileSync(root + '/sp-replay.json', 'utf8')) : []
  if (live && createHash('sha256').update(reference.map(r => r.frozen).join('')).digest('hex') !==
    '76aeb0cce07ce4bef4e73487c23a66698990dc1243a909d8401721d24810ca68')
    throw Error('Run offline and verify the frozen V2 fixture before spending budget')
  const model = live ? await resolveEvalModel() : undefined
  if (model && model.modelName !== report.model) throw Error('Wrong generator')
  // Only resume from an explicitly verified chapter boundary. Never repeat a paid request.
  const checkpointHash = live ? process.argv.find(v => v.startsWith('--resume-sha='))?.split('=')[1] : undefined
  const checkpoint = checkpointHash ? fs.readFileSync(output, 'utf8') : ''
  if (checkpointHash && createHash('sha256').update(checkpoint).digest('hex') !== checkpointHash)
    throw Error('Unexpected checkpoint')
  const saved: { frozen: string; id: string; result: Awaited<ReturnType<typeof polishSpChapterDraft>> | null; reviews: unknown[] }[] = checkpoint ? JSON.parse(checkpoint) : []
  if (live && !checkpoint) fs.writeFileSync(output, '[]', { flag: 'wx' })
  let polishCalls = 0
  let reviewCalls = 0
  const rows: unknown[] = []
  for (const original of BENCHMARK_SCENARIOS) {
    // The archived instructions predate the family scenario rewrite in #151.
    const scenario = structuredClone(original)
    if (scenario.id === 'family-elder') {
      scenario.premise = '周叙白代父母管教妹妹周念。其余设定沿用本线正文。'
    }
    for (const ch of scenario.chapters) {
      const path = source + '/chapters/' + scenario.id + '-r1-ch' + ch.chapter + '.md'
      const md = fs.readFileSync(path, 'utf8')
      const instruction = md.match(/^> \*\*Instruction\*\*: (.+)$/m)?.[1]
      if (!instruction) throw Error(path)
      if (instruction !== ch.instruction) {
        if (scenario.id !== 'family-elder' || ![1,4].includes(ch.chapter)) throw Error(path)
        ch.instruction = instruction
        ch.spec = undefined // No archived spec for the superseded plan.
      }
    }
    const plans = scenario.chapters.map(ch => ({
      chapter: ch.chapter, objective: ch.title,
      beats: ch.spec ? [ch.spec.trigger, ch.spec.intensityArc, ch.spec.turningPoint ?? ch.spec.aftermathState]
        : [ch.title, ch.instruction.slice(0, 140)],
      requiredPayoffs: [], disciplineBeat: ch.beat, disciplineSpec: ch.spec,
    }))
    const state = initialSerialState(scenario.pov, scenario.protagonist, scenario.goal, plans, { dueChapter: plans.length })
    const priorChapters: {chapter: number; content: string}[] = []
    for (const ch of scenario.chapters) {
      const entry = report.chapters.find(c => c.scenarioId === scenario.id && c.chapter === ch.chapter)!
      const draftText = entry.prose
      if (!draftText.trim() || entry.l1.polishChanged || fs.readFileSync(source + '/' + entry.proseFile, 'utf8').split('\n---\n')[1]?.trim() !== draftText)
        throw Error(entry.proseFile)
      const sequence = ch.chapter
      const discipline = analyzeDisciplineContext({
        background: scenario.premise, chapterGoal: ch.instruction, activeDirections: '',
        tagIds: [], elementIds: [], sequence,
      })
      const { suppressDisciplineGuidance, negatesPunishment, hasExplicitPunishmentIntent } = discipline
      const nonExecution = /只训不打|只訓不打|不落刑|打断|打斷|闯入|闖入|中断|中斷|暂缓执行|暫緩執行|先记账|先記帳|interrupt|lecture only/i.test(ch.instruction)
      const requireExecution = !suppressDisciplineGuidance && !negatesPunishment && !nonExecution &&
        (hasExplicitPunishmentIntent || ch.beat === 'scene' || Boolean(ch.spec))
      const gate = {
        mode: 'hybrid' as const, sequence, isAdvanced: false, hasContinuation: false, locale: 'zh' as const,
        suppressDisciplineGuidance, negatesPunishment, requireExecution, planBeat: ch.beat,
        disciplineLog: structuredClone(state.disciplineLog),
      }
      const eligible = shouldEvaluateSpChapterPolish(gate)
      const options = {
        draftText, mode: gate.mode, locale: gate.locale, sequence, state: structuredClone(state),
        priorEnding: chapterEnding(priorChapters.at(-1)?.content), recentChapters: priorChapters.slice(-5),
        expectExecution: requireExecution, disciplineSpec: negatesPunishment ? undefined : ch.spec,
        directions: ['', '', ch.instruction], remainingBudgetMs: 225000,
      }
      const input = { premise: scenario.premise, instruction: ch.instruction, options, gate }
      const frozen = hash(input)
      if (live && frozen !== reference[rows.length]?.frozen) throw Error('Replay input drift')
      const previous: (typeof saved)[number] | undefined = saved[rows.length]
      if (previous) {
        if (previous.frozen !== frozen || previous.id !== entry.proseFile) throw Error('Checkpoint drift')
        polishCalls += Number(Boolean(previous.result?.llmCalled))
        reviewCalls += previous.reviews.length
      }
      const result: Awaited<ReturnType<typeof polishSpChapterDraft>> | null = previous ? previous.result : eligible ? await polishSpChapterDraft({
        ...options, getPolishModel: model ? async () => {
          if (++polishCalls > 7) throw Error('Polish budget exceeded')
          return model
        } : undefined,
      }) : null
      const metric = (prose: string, treatment = false) => evaluateChapterL1({
        scenarioId: scenario.id, run: 1, chapterSpec: ch, prose, priorChapters, state,
        polishInfo: treatment && result ? result : { triggered: false, changed: false, polishMs: 0 },
      })
      const after: string = result?.text ?? draftText
      if (hash(input) !== frozen) throw Error('Frozen input mutated')
      const reviews: Awaited<ReturnType<typeof review>>[] = []
      if (live && !previous && after !== draftText) {
        reviewCalls += 2
        if (reviewCalls > 22) throw Error('Review budget exceeded')
        const context = [scenario.premise, ...priorChapters.map(p => p.content), ch.title, ch.instruction].join('\n\n')
        for (const swap of [false, true]) reviews.push(await review(context, draftText, after, swap))
      }
      const verdicts = reconcileReviews(reviews)
      rows.push(previous ?? { generator: model?.modelName, verdicts, id: entry.proseFile, frozen, input, gate, eligible, draftText, result, reviews,
        before: metric(draftText), after: metric(after, true) })
      if (live && !previous) fs.writeFileSync(output, JSON.stringify(rows, null, 2))
      console.log(entry.proseFile, eligible, negatesPunishment, requireExecution, result?.triggered, result?.changed,
        result?.defectsAfter.semanticDefects.length, result?.fallbackReason, after.length - draftText.length)
      priorChapters.push({ chapter: sequence, content: draftText })
      const observed = extractObservedDisciplineLog(ch, draftText, scenario)
      if (observed.logEntry) state.disciplineLog.push(observed.logEntry)
      if (observed.injuryEntry) state.injuries.push(observed.injuryEntry)
    }
  }
  fs.writeFileSync(output, JSON.stringify(rows, null, 2))
}
void main()
