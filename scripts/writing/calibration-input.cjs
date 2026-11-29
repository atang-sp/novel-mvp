const path = require('node:path')
const { applicationRoot } = require('./artifacts.cjs')
const { createSandbox, draftId, storyId, owner } = require('./sandbox.cjs')
const load = require(path.join(applicationRoot, 'tests/load-ts.cjs'))
const { resolveChapterInstructions } = load('src/lib/resolve-chapter-instructions.ts')
const { requirementChecklistVersion } = load('src/lib/author-requirements.ts')

const ids = Array.from({ length: 8 }, (_, i) => `00000000-0000-4000-8000-${String(100 + i).padStart(12, '0')}`)

function frozenContext(sample, editedText) {
  const snapshot = (requestId, text, start) => ({ request_id: requestId, story_id: storyId, draft_id: draftId, sequence: 1,
    mode: 'continuation', author_instruction: '', chapter_instruction: '', supplemental_instruction: text,
    is_default: false, history_incomplete: false, scope_start: start })
  const snapshotList = []
  const through = []
  const ranges = {}
  const paragraphs = sample.prefix.trimEnd().split('\n\n')
  for (const [i, entry] of (sample.history ?? []).entries()) {
    const start = entry.paragraph === 1 ? 0 : paragraphs[0].length + 2
    const end = entry.through ? editedText?.length ?? sample.prefix.trimEnd().length : start + paragraphs[entry.paragraph - 1].length
    if (entry.through) through.push(ids[i])
    ranges[ids[i]] = { start, end }
    snapshotList.push(snapshot(ids[i], entry.text, start))
  }
  if (editedText) {
    ranges[ids[3]] = { start: sample.prefix.length, end: editedText.length }
    snapshotList.push(snapshot(ids[3], sample.instruction, sample.prefix.length))
  }
  const instructionState = { ranges, continuationThroughEnd: through }
  const common = { storyId, draftId, sequence: 1, promptRequestIds: snapshotList.map(row => row.request_id), instructionState }
  const sandbox = createSandbox({ premise: sample.premise, snapshots: snapshotList,
    facts: sample.fact && sample.group === 'through' ? [{ key: 'established', value: sample.fact, evidence: { chapter: 1, quote: sample.fact } }] : [],
    // Advanced creation freezes the authored outline and uses no generated plan.
    settings: { creationMode: 'advanced', storyLength: 'short' } })
  return { common, sandbox }
}

async function frozenConfirmation(sample, common, sandbox, text) {
  const { sources } = await resolveChapterInstructions(sandbox.client, {
    prompt: '', prompt_request_ids: common.promptRequestIds, instruction_state: common.instructionState,
    storyId, chapterId: draftId, sequence: common.sequence, premise: sample.premise,
    settings: sandbox.story.settings, content: text,
  })
  const version = requirementChecklistVersion(sources, [owner, storyId, draftId, common.sequence, 0, 0])
  const items = sources.filter(source => source.kind === 'continuation').flatMap(source =>
    (source.text.match(/不要写“[^”]+”。|最后一句必须用“[^”]+”。|必须[^。]+。/g) ?? [])
      .map(quote => ({ sourceKey: source.key, quote })))
  return { version, items }
}

module.exports = { frozenConfirmation, frozenContext, ids }
