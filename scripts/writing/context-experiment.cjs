/**
 * Context Engineering experiment runner.
 *
 * Uses the serial-context harness to run controlled A/B groups that
 * vary context budget parameters.  Each group captures the full model
 * request so results can be compared offline.
 *
 * Groups (from the Context Engineering plan):
 *   A — current production logic (Phase 1 baseline)
 *   B — lower outline compression threshold (50K → 20K) + recentCount 15
 *   C — duePromises cap 4 instead of 8
 *   D — structured instruction conflict block in continuation prompt
 *   E — full context-budget enforce at 30K chars
 *
 * Usage:
 *   node scripts/writing/context-experiment.cjs --group A      # fixture
 *   node scripts/writing/context-experiment.cjs --group A --live  # real model
 *   node scripts/writing/context-experiment.cjs --all --live      # all groups
 */

const path = require('node:path')
const { parseArgs } = require('node:util')
const { artifactDir, writeJson, applicationCommit, sourceHash } = require('./artifacts.cjs')
const { hash } = require('./calibration.cjs')
const { capture, makeInput } = require('./serial-context.cjs')
const { samples } = require('../../tests/fixtures/serial-context-cases.cjs')

const GROUPS = {
  A: { label: 'baseline (Phase 1 caps applied)', overrides: {} },
  B: { label: 'outline compression at 20K + recentCount 15',
    overrides: { CONTEXT_OUTLINE_THRESHOLD: '20000', CONTEXT_OUTLINE_RECENT: '15' } },
  C: { label: 'duePromises cap = 4',
    overrides: { CONTEXT_MAX_DUE_PROMISES: '4' } },
  D: { label: 'structured instruction conflict block',
    overrides: { CONTEXT_INSTRUCTION_CONFLICT_BLOCK: '1' } },
  E: { label: 'enforce 30K char budget',
    overrides: { CONTEXT_ENFORCE_BUDGET: '30000' } },
}

async function runGroup(groupId, live) {
  const group = GROUPS[groupId]
  if (!group) throw new Error(`Unknown group: ${groupId}`)

  for (const [key, value] of Object.entries(group.overrides)) {
    process.env[key] = value
  }

  const folder = `context-experiment-${groupId}-${live ? 'live' : 'fixture'}`
  const output = artifactDir(folder)
  const results = []
  const experiment = {
    group: groupId,
    label: group.label,
    overrides: group.overrides,
    applicationCommit: applicationCommit(),
    sourceHash: sourceHash(),
    casesHash: hash(JSON.stringify(samples)),
    live,
  }

  for (const sample of samples) {
    const result = await capture(sample, 'final', live)
    const call = result.calls.findLast(item => item.step === result.step)
    console.log(`[${groupId}]`, sample.id, result.status, call?.inputTokens ?? '-', Math.round(call?.totalMs ?? 0))
    results.push(result)

    if (call?.http === 401 || call?.http === 403 || call?.http === 402) {
      console.error('Auth or credit failure — stopping group', groupId)
      process.exitCode = 1
      break
    }
  }

  writeJson(path.join(output, 'results.json'), { experiment, results })

  for (const [key] of Object.entries(group.overrides)) {
    delete process.env[key]
  }

  return results
}

async function main() {
  const { values } = parseArgs({
    options: {
      group: { type: 'string' },
      all: { type: 'boolean' },
      live: { type: 'boolean' },
    },
  })

  if (!values.live) process.env.OPENCODE_GO_API_KEY ||= 'context-experiment-fixture'

  const groups = values.all
    ? Object.keys(GROUPS)
    : values.group
      ? [values.group.toUpperCase()]
      : ['A']

  for (const groupId of groups) {
    if (!GROUPS[groupId]) {
      console.error(`Unknown group: ${groupId}. Available: ${Object.keys(GROUPS).join(', ')}`)
      process.exitCode = 1
      return
    }
  }

  for (const groupId of groups) {
    console.log(`\n=== Group ${groupId}: ${GROUPS[groupId].label} ===\n`)
    await runGroup(groupId, Boolean(values.live))
  }
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1 })
module.exports = { GROUPS, runGroup }
