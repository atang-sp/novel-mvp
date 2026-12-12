const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { createHarness, storyId, owner } = require('../../scripts/writing/sandbox.cjs')
const { createWritingDb } = require('../../scripts/writing/local-db.cjs')
const { modelResponse } = require('../../scripts/writing/browser-fixture.cjs')
const { defaultSerialState } = require('../load-ts.cjs')('src/lib/serial-continuity.ts')

const premise = 'Adult archivist Nora tries to complete an inventory in a harbor museum.'
const outline = 'The archivist shares the inventory with the staff at the end.'
const priorFact = 'The key for the east cabinet is made of brass.'
const oldFact = 'The old locker label reads Crimson Pelican.'
const futureFact = 'The lighthouse alarm went off at four.'
const transition = 'Nora handed the signed inventory to the clerk.'
const draftOpening = 'Nora unlocked the east cabinet and entered its number in the ledger.'
const draftEnding = 'She signed the inventory, read it one last time, and walked to the clerk’s window.'
const revisedEnding = 'She signed the inventory and walked to the clerk’s window with the ledger under her arm.'
const contents = Array.from({ length: 10 }, (_, index) =>
  `Nora walked through Room ${index + 1} and noted the condition of each set of shelves.`)
contents[4] = priorFact + ' Nora went back to the desk with the key.'
contents[5] = oldFact + ' The watchman asked Nora to return before dark.'
contents[6] = transition + ' ' + 'The clerk examined each row. '.repeat(70) + 'BEYOND_HANDOFF_LIMIT'
contents[8] = futureFact + ' The watchman wrote the time in his notebook.'
const planned = { objective: 'Complete and sign the inventory', beats: ['Open the east cabinet', 'Sign the inventory'], requiredPayoffs: [] }
const fact = (key, value, chapter) => ({ key, value, evidence: { chapter, quote: value } })

async function createRefillStory({ live = false } = {}) {
  const previousKey = process.env.OPENCODE_GO_API_KEY
  const previousCron = process.env.CRON_SECRET
  if (!live) process.env.OPENCODE_GO_API_KEY = 'refill-transport-fixture'
  process.env.CRON_SECRET = 'refill-fixture'
  const sandbox = await createWritingDb()
  const { db } = sandbox
  const initial = defaultSerialState('', premise)
  await sandbox.seed({ premise, settings: { language: 'en', authorOutline: outline, serialState: initial } })
  const ids = contents.map(() => randomUUID())
  const originalPromptId = randomUUID()
  const oldDirection = 'Use the watchman as narrator.'
  await db.query("insert into public.generation_requests(id,user_id,story_id,kind,status) values ($1,$2,$3,'chapter','succeeded')", [originalPromptId, owner, storyId])
  await db.query(`insert into public.generation_prompt_snapshots(request_id,story_id,draft_id,sequence,mode,model,
    author_instruction,is_default,supplemental_instruction,history_incomplete,system_prompt,system_version,generation_prompt)
    values ($1,$2,$3,6,'chapter','fixture',$4,false,'',false,'',repeat('0',64),'Original model prompt for chapter six')`,
  [originalPromptId, storyId, ids[5], oldDirection])
  for (const [index, content] of contents.entries()) {
    await db.query(`insert into public.story_segments(id,story_id,sequence,title,content,model,prompt_used,prompt_request_ids)
      values ($1,$2,$3,$4,$5,'fixture',$6,$7)`, [ids[index], storyId, index + 1, 'Room ' + (index + 1), content,
      index === 5 ? oldDirection : null, index === 5 ? [originalPromptId] : []])
  }
  for (let chapter = 1; chapter <= 10; chapter++) {
    const facts = [chapter >= 5 && fact('east-key', priorFact, 5), chapter >= 6 && fact('withdrawn-locker', oldFact, 6),
      chapter >= 9 && fact('alarm', futureFact, 9)].filter(Boolean)
    await db.query("update public.stories set settings=jsonb_set(settings,'{serialState}',$2), last_memory_sequence=$3 where id=$1",
      [storyId, JSON.stringify({ ...initial, facts, lastReviewedChapter: chapter }), chapter])
  }
  await db.query("update public.memory_jobs set status='succeeded' where story_id=$1", [storyId])
  await db.query("update public.stories set is_public=true, adults_confirmed=true, consent_confirmed=true, public_summary='Museum inventory' where id=$1", [storyId])
  const tailId = randomUUID()
  const tailText = 'Nora made a fresh stack of labels for another shelf and brought them to the archive.'
  await sandbox.writeDraft({ draftId: tailId, sequence: 11, text: tailText, prompt: 'Write the epilogue.' })

  const captures = []
  let forceConflict = false
  let badEvidence = false
  const run = createHarness(async (url, init, { body, step }) => {
    if (live && ['plan', 'write', 'review'].includes(step)) return fetch(url, init)
    const prompt = body.messages.find(message => message.role === 'user').content
    const chapter = Number(/\[第(\d+)章正文\]/.exec(prompt)?.[1])
    const reviewQuote = prompt.match(/\[P1\] ([^\n]+)/)?.[1] ?? draftOpening
    switch (step) {
      case 'impact': return modelResponse(body, JSON.stringify({ checks: [] }))
      case 'memory': return modelResponse(body, JSON.stringify({ facts:
        chapter === 5 ? [fact('east-key', priorFact, 5)] :
        chapter === 9 ? [fact('alarm', futureFact, 9)] : [] }))
      case 'plan': return modelResponse(body, JSON.stringify(planned))
      case 'write': return modelResponse(body, prompt.includes(draftOpening) ? draftEnding : draftOpening)
      case 'refine': return modelResponse(body, draftOpening + '\n\n' + revisedEnding)
      case 'extract': return modelResponse(body, JSON.stringify({
        sources: JSON.parse(prompt).map(source => ({ version: source.version, requirements: [] })),
      }))
      case 'review': return modelResponse(body, JSON.stringify({
        literaryScores: { prose: 86, continuity: 88, plotProgress: 85 },
        paragraphComments: [], requestAdherence: { followed: true, detail: 'The draft follows the directions.' },
        feedback: 'The inventory moves the story forward.',
        plotEvidence: { quote: reviewQuote, resolvedPromises: [] },
        planEvidence: { objectiveQuote: reviewQuote, beats: planned.beats.map(beat => ({ beat, quote: reviewQuote })), requiredPayoffs: [] },
        requirementFindings: [], unlistedRequirements: [],
        refillHandoffIssues: forceConflict ? [{ detail: 'The clerk needs the signed inventory at the beginning of the next chapter.',
          draftQuote: reviewQuote, nextQuote: badEvidence ? 'This quote does not exist.' : transition }] : [],
      }))
      default: throw new Error(`Unexpected model step: ${step}`)
    }
  })
  const call = (route, input, options) => run(route, sandbox, input, { captures, ...options })
  const action = (name, ...args) => run.action(name, sandbox, args, { captures })
  const withdraw = (sequence, withdrawn = true, expectedVersion = withdrawn ? 0 : 1, expectedContent = contents[sequence - 1]) =>
    call('withdraw', { segmentId: ids[sequence - 1], expectedVersion, expectedContent, withdrawn })
  const memory = async () => {
    const response = await call('memory', {}, { headers: { authorization: 'Bearer refill-fixture' } })
    assert.equal(response.status, 200)
    return response.json()
  }
  const target = (sequence, visibilityVersion = 1) => ({ segmentId: ids[sequence - 1], visibilityVersion })
  const close = async () => {
    if (previousKey === undefined) delete process.env.OPENCODE_GO_API_KEY
    else process.env.OPENCODE_GO_API_KEY = previousKey
    if (previousCron === undefined) delete process.env.CRON_SECRET
    else process.env.CRON_SECRET = previousCron
    // Let the generation stream's queued diagnostic writes finish before closing PGlite.
    await db.query('select 1')
    await db.close()
  }
  return { sandbox, db, close, ids, target, action, withdraw, memory, call, captures, tailId, tailText, originalPromptId, oldDirection,
    conflict(value, invalid = false) { forceConflict = value; badEvidence = invalid } }
}

module.exports = { createRefillStory, contents, premise, outline, priorFact, oldFact, futureFact, transition, draftOpening, draftEnding, revisedEnding }
