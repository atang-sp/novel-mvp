const { performance } = require('node:perf_hooks')
const { randomUUID } = require('node:crypto')
const { createHarness, createSandbox, draftId, storyId } = require('./sandbox.cjs')
const { modelResponse } = require('./browser-fixture.cjs')
const { evaluateAndCommit } = require('./save-review-run.cjs')
const { oldPlan, replacement, due, redirect, brassFact, recall, fact, noise } = require('../../tests/fixtures/creation-engine-p0.cjs')

const promptOf = ({ body }) => body.messages.find(message => message.role === 'user').content

async function seedCase(database, sample, { advanced = sample.id === recall.id, sequence = 4,
  facts = sample.id === recall.id ? [fact, ...noise] : [],
  first = `门房说，${brassFact}。林岚收好钥匙。`, plan = oldPlan, cards = [] } = {}) {
  const fixture = createSandbox({ premise: '渡口的档案与钥匙交接。', plan: { ...plan, chapter: sequence },
    facts, promises: sample.id === redirect.id && sequence > 3 ? [due] : [],
    settings: { storyLength: 'short', creationMode: advanced ? 'advanced' : 'tag', authorOutline: '' } })
  fixture.story.settings.serialState.lastReviewedChapter = sequence - 1
  await database.seed(fixture.story)
  for (const [index, content] of [first, '柳原在值班桌上留下了两壶茶。', due.evidence.quote].slice(0, sequence - 1).entries()) {
    await database.db.query(
      "insert into public.story_segments(id,story_id,sequence,content,prompt_used,model) values ($1,$2,$3,$4,$5,'fixture')",
      [randomUUID(), storyId, index + 1, content, ''])
  }
  await database.db.query('update public.stories set last_memory_sequence=$2 where id=$1', [storyId, sequence - 1])
  for (const card of cards) {
    await database.db.query('insert into public.lore_cards(story_id,name,category,content,aliases) values ($1,$2,$3,$4,$5)',
      [storyId, card.name, 'item', card.content, card.aliases ?? []])
  }
}

function fixtureRun(sample, options = {}) {
  return createHarness(async (_url, _init, call) => {
    const { body, step } = call
    const prompt = promptOf(call)
    let result
    if (step === 'write' || step === 'stage') result = options.prose ?? sample.good
    else if (step === 'plan') result = { ...replacement, replacedBeats: [oldPlan.beats[1]], replacedPayoffs: [], ...options.plan }
    else if (step === 'extract') result = { sources: JSON.parse(prompt).map(({ version, text }) => ({
      version, requirements: [sample.instruction].filter(quote => text.includes(quote)).map(quote => ({ quote })),
    })) }
    else if (step === 'review') {
      const chapter = prompt.split('[本章正文（段落编号仅供定位，不属于正文）]\n')[1].split('\n[生效指令原文及适用范围]')[0]
      const checklist = JSON.parse(prompt.split('[逐条核查清单]\n')[1].split('\n')[0])
      const wasBad = chapter.includes(sample.bad)
      const evidence = wasBad ? sample.bad : sample.good
      const plan = JSON.parse(prompt.split(sample.id === recall.id && !prompt.includes('[全书约束及本章计划]')
        ? '[已确立的故事事实]\n' : '[全书约束及本章计划]\n')[1].split('\n')[0])?.chapterPlan
      result = {
        literaryScores: { prose: 84, continuity: 84, plotProgress: 84 },
        feedback: '完成核对。', paragraphComments: [], paragraphScores: [], unlistedRequirements: [],
        plotEvidence: { quote: evidence, resolvedPromises: chapter.includes('柳原把签字笔还给周芹。') ? [{ id: due.id, quote: '柳原把签字笔还给周芹。' }] : [] },
        requirementFindings: checklist.map(({ id }) => ({
          id, status: wasBad && sample.id === redirect.id ? 'unmet' : 'met', detail: '核对作者指令。', evidence,
          ...(sample.id === recall.id && !options.omitEvidence ? { factChecks: [{
            before: { source: options.factSource ?? 'serialFacts', quote: options.factQuote ?? brassFact, subjectQuote: '黄铜钥匙', stateQuote: options.factState ?? '三道斜纹' },
            after: { quote: evidence, subjectQuote: options.subjectQuote ?? '黄铜钥匙', stateQuote: options.afterFactState ?? (wasBad ? '两道竖纹' : options.factState ?? '三道斜纹') },
            relation: options.relation ?? (wasBad ? 'contradicted' : 'preserved'),
          }] } : {}),
        })),
        ...(plan ? { planEvidence: {
          objectiveQuote: plan.objective === oldPlan.objective || wasBad ? '' : sample.good,
          beats: plan.beats.map(beat => ({ beat, quote: beat === oldPlan.beats[0] ? sample.prefix.trim()
            : plan.objective === oldPlan.objective || wasBad ? '' : sample.good })),
          requiredPayoffs: plan.requiredPayoffs.map(payoff => ({ payoff, quote: wasBad ? '' : sample.good })),
        } } : {}),
      }
    } else if (step === 'fact-supplement') result = { findings: [] }
    else throw new Error(`Unexpected model step ${step}`)
    return modelResponse(body, typeof result === 'string' ? result : JSON.stringify(result))
  })
}

async function generate(run, database, sample, overrides = {}, { route = 'generate', arm = 'off' } = {}) {
  const input = { storyId, draftId, sequence: 4, requestId: randomUUID(), length: 'short',
    continuation: sample.prefix, legacyInstruction: '', instruction: sample.instruction,
    supplementalInstruction: sample.instruction, refreshPlan: false, ...overrides }
  const calls = []
  const started = performance.now()
  const response = await run(route, database, input, { target: route === 'stage' ? 'stage' : 'write', arm, captures: calls })
  let output = ''
  let firstMs
  if (response.body) {
    const decoder = new TextDecoder()
    for await (const chunk of response.body) {
      output += decoder.decode(chunk, { stream: true })
      if (firstMs === undefined && output.includes('"type":"text-delta"')) firstMs = performance.now() - started
    }
    output += decoder.decode()
  }
  return { input, calls, http: response.status, output, firstMs, totalMs: performance.now() - started }
}

async function reviewGenerated(run, database, sample, writing, candidate, overrides = {}) {
  const request = writing.input
  const prefix = request.continuation ?? request.context + request.partial
  const text = prefix + candidate
  const promptRequestIds = [...(request.promptRequestIds ?? []), request.requestId]
  const instructionState = { ...request.instructionState,
    ranges: { ...request.instructionState?.ranges, [request.requestId]: { start: prefix.length, end: text.length } },
    ...(sample.id === redirect.id ? { continuationThroughEnd: [request.requestId] } : {}),
    ...overrides.instructionState,
  }
  const input = { storyId, draftId, sequence: request.sequence, text, promptRequestIds, ...overrides, instructionState }
  const cloudRevision = await database.writeDraft(input)
  return evaluateAndCommit(run, database, { ...input, cloudRevision })
}

module.exports = { seedCase, generate, reviewGenerated, fixtureRun, promptOf }
