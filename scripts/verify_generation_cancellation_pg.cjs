// Run against an isolated Supabase PostgreSQL container with all migrations applied.
// Usage: node scripts/verify_generation_cancellation_pg.cjs <container-name>
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { execFileSync, spawn } = require('node:child_process')
const { setTimeout: delay } = require('node:timers/promises')

const container = process.argv[2]
assert.match(container ?? '', /^supabase_db_.*(preview|local|test)/, 'Pass an isolated Supabase test database container')
const psql = ['exec', '-i', container, 'psql', '-XqAt', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1']
const sql = input => execFileSync('docker', psql, { input, encoding: 'utf8' }).trim()
const owner = randomUUID()
const other = randomUUID()
const story = randomUUID()
const anotherStory = randomUUID()
const invite = () => randomUUID().replaceAll('-', '').toUpperCase()
const ownerInvite = invite()
const otherInvite = invite()
const reserve = id => `select public.reserve_cancellable_generation('${id}','${story}','${owner}',120);`
const cancel = (id, storyId = story, userId = owner) => `select public.request_generation_cancellation('${id}','${storyId}','${userId}');`
const confirm = id => `select (public.confirm_generation_prose('${id}')->>'confirmed')::boolean;`
const settle = (id, output = false) => `select public.settle_generation('${id}',${output},'fixture');`
const result = (id, expected, ledgerStatus) => assert.deepEqual(JSON.parse(sql(cancel(id))), { result: expected, ledgerStatus })
const transactions = id => JSON.parse(sql(`select coalesce(jsonb_agg(amount order by amount),'[]') from public.credit_transactions
  where request_id = '${id}' and source in ('generation_reserve','generation_refund');`))

function session() {
  const child = spawn('docker', psql, { stdio: ['pipe', 'pipe', 'pipe'] })
  let output = ''
  let error = ''
  child.stdout.on('data', chunk => { output += chunk })
  child.stderr.on('data', chunk => { error += chunk })
  const finished = new Promise(resolve => child.on('exit', code => resolve({ code, output: output.trim(), error })))
  return { child, finished, output: () => output }
}

async function until(predicate, context) {
  for (let i = 0; i < 100; i++) {
    if (predicate()) return
    await delay(40)
  }
  assert.fail(context)
}

async function race(first, second) {
  const held = session()
  const waiting = session()
  const tag = `generation-race-${randomUUID()}`
  try {
    held.child.stdin.write(`set statement_timeout = '10s'; begin;\n${first}\n\\echo ready\n`)
    await until(() => held.output().includes('ready'), 'first transaction did not reach its gate')
    waiting.child.stdin.end(`set application_name = '${tag}'; set statement_timeout = '10s';\n${second}\n`)
    await until(() => sql(`select exists(select 1 from pg_stat_activity where application_name = '${tag}' and wait_event_type = 'Lock');`) === 't',
      'concurrent transaction did not wait on a row or advisory lock')
    held.child.stdin.end('commit;\n')
    const [a, b] = await Promise.all([held.finished, waiting.finished])
    assert.equal(a.code, 0, a.error)
    assert.equal(b.code, 0, b.error)
    return [a.output.split('\n')[0], b.output]
  } finally {
    held.child.stdin.destroy()
    waiting.child.stdin.destroy()
  }
}

async function main() {
  sql(`insert into public.invitation_codes(code,initial_credits) values ('${ownerInvite}',50),('${otherInvite}',10);
    insert into auth.users(id,raw_user_meta_data) values
      ('${owner}','{"invite_code":"${ownerInvite}"}'),('${other}','{"invite_code":"${otherInvite}"}');
    insert into public.adult_terms_acceptances(user_id,terms_version) values ('${owner}','2026-09-21');
    insert into public.stories(id,user_id,title,premise) values ('${story}','${owner}','race','fixture'),
      ('${anotherStory}','${owner}','isolation','fixture');`)

  const beforeReserve = randomUUID()
  assert.equal((await race(cancel(beforeReserve), reserve(beforeReserve)))[1], 'cancelled')
  assert.deepEqual(transactions(beforeReserve), [])
  result(beforeReserve, 'cancelled', null)

  const afterReserve = randomUUID()
  const [claimed, cancellation] = await race(reserve(afterReserve), cancel(afterReserve))
  assert.equal(claimed, 'claimed')
  assert.deepEqual(JSON.parse(cancellation), { result: 'requested', ledgerStatus: 'running' })
  assert.equal(sql(settle(afterReserve, true)), 'refunded', 'the caller cannot override the first-prose marker')
  result(afterReserve, 'cancelled', 'refunded')
  assert.deepEqual(transactions(afterReserve), [-1, 1])

  const beforeProse = randomUUID()
  assert.equal(sql(reserve(beforeProse)), 'claimed')
  assert.equal((await race(cancel(beforeProse), confirm(beforeProse)))[1], 'f')
  assert.deepEqual(await race(settle(beforeProse), settle(beforeProse)), ['refunded', 'refunded'])
  assert.deepEqual(transactions(beforeProse), [-1, 1])

  const afterProse = randomUUID()
  assert.equal(sql(reserve(afterProse)), 'claimed')
  const [marked, requested] = await race(confirm(afterProse), cancel(afterProse))
  assert.equal(marked, 't')
  assert.equal(JSON.parse(requested).result, 'requested')
  assert.equal(sql(settle(afterProse)), 'succeeded')
  result(afterProse, 'cancelled', 'succeeded')
  assert.deepEqual(transactions(afterProse), [-1])

  const settled = randomUUID()
  assert.equal(sql(reserve(settled)), 'claimed')
  assert.equal(sql(confirm(settled)), 't')
  const [, missed] = await race(settle(settled), cancel(settled))
  assert.deepEqual(JSON.parse(missed), { result: 'already_settled', ledgerStatus: 'succeeded' })
  assert.deepEqual(transactions(settled), [-1])

  const pending = randomUUID()
  assert.equal(sql(reserve(pending)), 'claimed')
  assert.equal(JSON.parse(sql(cancel(pending, anotherStory))).error, 'CANCELLATION_NOT_ALLOWED')
  assert.equal(JSON.parse(sql(cancel(pending, story, other))).error, 'STORY_NOT_FOUND')
  const [first, second] = await race(cancel(pending), cancel(pending))
  assert.equal(JSON.parse(first).result, 'requested')
  assert.deepEqual(JSON.parse(first), JSON.parse(second))
  assert.equal(sql(`select count(*) from public.generation_diagnostics where request_id = '${pending}' and event = 'cancel_received';`), '1')
  assert.equal(sql(`select count(*) from public.due_generation_cancellations() where id = '${pending}';`), '0')
  // Force the refund to fail after the wallet update, then verify that the
  // update rolled back and that both replay and eventual compensation are safe.
  const constraint = 'fixture_reject_refund_' + pending.replaceAll('-', '')
  try {
    sql(`alter table public.credit_transactions add constraint ${constraint}
      check (request_id <> '${pending}' or source <> 'generation_refund') not valid;`)
    assert.equal(sql(settle(pending)), 'refund_pending')
    result(pending, 'requested', 'refund_pending')
    assert.deepEqual(transactions(pending), [-1])
    sql(`update public.generation_requests set reserved_at = now() - interval '11 minutes' where id = '${pending}';`)
    assert.equal(sql(`select count(*) from public.due_generation_cancellations() where id = '${pending}';`), '1')
    assert.equal(sql(`set request.jwt.claim.sub = '${owner}'; select public.story_generation_status('${story}')->'active'->>'id';`), pending)
  } finally {
    sql(`alter table public.credit_transactions drop constraint if exists ${constraint};`)
  }
  assert.equal(sql(settle(pending)), 'refunded')
  result(pending, 'cancelled', 'refunded')
  assert.deepEqual(transactions(pending), [-1, 1])

  const expired = randomUUID()
  assert.equal(sql(reserve(expired)), 'claimed')
  assert.equal(sql(confirm(expired)), 't')
  result(expired, 'requested', 'running')
  sql(`update public.generation_requests set reserved_at = now() - interval '125.1 seconds' where id = '${expired}';`)
  assert.equal(sql(`select count(*) from public.due_generation_cancellations() where id = '${expired}';`), '1')
  assert.equal(sql(settle(expired)), 'succeeded')
  assert.deepEqual(transactions(expired), [-1])

  const legacy = randomUUID()
  assert.equal(sql(`set request.jwt.claim.sub = '${owner}'; select request_status from public.reserve_generation('${legacy}','${story}');`), 'reserved')
  assert.equal(JSON.parse(sql(cancel(legacy))).error, 'CANCELLATION_NOT_SUPPORTED')
  assert.equal(sql(settle(legacy, true)), 'succeeded')
  result(legacy, 'already_settled', 'succeeded')
  assert.deepEqual(transactions(legacy), [-1])

  const unrelated = randomUUID()
  const [wrongStory, validReservation] = await race(cancel(unrelated, anotherStory), reserve(unrelated))
  assert.deepEqual(JSON.parse(wrongStory), { result: 'cancelled', ledgerStatus: null })
  assert.equal(validReservation, 'claimed')
  assert.equal(sql(confirm(unrelated)), 't')
  assert.equal(sql(settle(unrelated)), 'succeeded')
  assert.deepEqual(transactions(unrelated), [-1])

  for (let i = 0; i < 18; i++) result(randomUUID(), 'cancelled', null)
  assert.equal(JSON.parse(sql(cancel(randomUUID(), anotherStory))).error, 'CANCELLATION_RATE_LIMITED')
  result(beforeReserve, 'cancelled', null)
  sql(`update public.generation_pre_reservation_cancellations set requested_at = now() - interval '15 days'
    where user_id = '${owner}'; select public.cleanup_generation_diagnostics();`)
  assert.equal(sql(`select count(*) from public.generation_pre_reservation_cancellations where user_id = '${owner}';`), '0')
  assert.equal(sql(`select credits from public.user_balances where user_id = '${owner}';`), '45')
  console.log('PostgreSQL cancellation races, scope, replay, refund recovery, retention and wallet passed')
}

main().catch(error => { console.error(error); process.exitCode = 1 })
