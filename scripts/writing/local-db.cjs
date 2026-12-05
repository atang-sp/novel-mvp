const assert = require('node:assert/strict')
const { createLocalSerialDb } = require('../local-serial-db.cjs')
const { applicationRoot } = require('./artifacts.cjs')
const { storyId, owner } = require('./sandbox.cjs')

const safeIdent = name => {
  assert.match(name, /^[a-z_][a-z0-9_]*$/)
  return name
}

const rowFunctions = new Set(['claim_memory_job', 'commit_reviewed_story_segment', 'replace_story_segment',
  'reserve_generation', 'save_story_draft', 'persist_story_chapter_plan', 'replace_story_chapter_plan',
  'list_withdrawn_chapters', 'set_chapter_withdrawn', 'get_story_refill_target'])
const noHttpWorker = new Set(['invoke_memory_worker', 'wake_memory_worker_if_runnable'])
const json = (key, value) => {
  if (value instanceof Date) return value.toISOString()
  if (value !== null && typeof value === 'object' &&
    (!Array.isArray(value) || key === 'requirements' || key === 'p_lore_cards')) return JSON.stringify(value)
  return value
}

// Execute Supabase operations against the isolated PostgreSQL database, with the
// same role and owner for writes. Only the hosted worker wake-up is substituted.
function clientFor(db, role) {
  async function execute(sql, values, format) {
    try {
      const { rows } = await db.transaction(async tx => {
        await tx.exec(`set local role ${role}`)
        await tx.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role })])
        if (role === 'authenticated') await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [owner])
        return tx.query(sql, values)
      })
      return { data: format(rows), error: null }
    } catch (error) {
      return { data: null, error: { code: error.code, message: error.message } }
    }
  }
  const readMany = rows => rows
  const readOne = rows => rows[0] ?? null
  const result = run => ({
    single: () => run(readOne),
    maybeSingle: () => run(readOne),
    abortSignal: () => run(readMany),
    then: (resolve, reject) => run(readMany).then(resolve, reject),
  })
  return {
    auth: { getUser: async () => ({ data: { user: { id: owner } } }) },
    from(name) {
      const table = 'public.' + safeIdent(name)
      const values = []
      const filters = []
      const ordering = []
      let columns = '*'
      let selected = false
      let countOnly = false
      let limit = ''
      let offset = ''
      let write
      const param = (value, key) => '$' + values.push(json(key, value))
      const query = {
        ...result(async format => {
          const response = await execute(
          (write ? write : `select ${countOnly ? 'count(*)::integer as count' : columns} from ${table}`) +
          (filters.length ? ' where ' + filters.join(' and ') : '') +
          (ordering.length ? ' order by ' + ordering.join(', ') : '') + limit + offset +
          (write && selected ? ' returning ' + columns : ''), values, countOnly ? readOne : format)
          return countOnly ? { ...response, data: null, count: response.data?.count ?? null } : response
        }),
        select(fields, options) {
          selected = true
          countOnly = options?.head && options.count === 'exact'
          columns = fields.split(',').map(field => safeIdent(field.trim())).join(', ')
          return this
        },
        eq(key, value) { filters.push(`${safeIdent(key)} = ${param(value)}`); return this },
        neq(key, value) { filters.push(`${safeIdent(key)} <> ${param(value)}`); return this },
        gt(key, value) { filters.push(`${safeIdent(key)} > ${param(value)}`); return this },
        gte(key, value) { filters.push(`${safeIdent(key)} >= ${param(value)}`); return this },
        is(key, value) { assert.equal(value, null); filters.push(`${safeIdent(key)} is null`); return this },
        lte(key, value) { filters.push(`${safeIdent(key)} <= ${param(value)}`); return this },
        lt(key, value) { filters.push(`${safeIdent(key)} < ${param(value)}`); return this },
        in(key, items) { filters.push(items.length ? `${safeIdent(key)} in (${items.map(param).join(',')})` : 'false'); return this },
        or(expression) {
          assert.equal(expression, 'entity_state->>source.is.null,entity_state->>source.neq.memory-worker')
          filters.push("(entity_state->>'source' is null or entity_state->>'source' <> 'memory-worker')")
          return this
        },
        order(key, { ascending = true, nullsFirst = false } = {}) {
          ordering.push(`${safeIdent(key)} ${ascending ? 'asc' : 'desc'} nulls ${nullsFirst ? 'first' : 'last'}`)
          return this
        },
        limit(count) { assert(Number.isSafeInteger(count) && count >= 0); limit = ` limit ${count}`; return this },
        range(from, to) {
          assert(Number.isSafeInteger(from) && from >= 0)
          offset = ` offset ${from}`
          return this.limit(to - from + 1)
        },
        update(fields) {
          write = `update ${table} set ` + Object.entries(fields).map(([key, value]) => `${safeIdent(key)} = ${param(value, key)}`).join(', ')
          return this
        },
        upsert(rows, { onConflict, ignoreDuplicates }) {
          assert(ignoreDuplicates)
          const keys = Object.keys(rows[0])
          write = `insert into ${table} (${keys.map(safeIdent)}) values ` +
            rows.map(row => `(${keys.map(key => param(row[key], key)).join(',')})`).join(',') +
            ` on conflict (${safeIdent(onConflict)}) do nothing`
          return this
        },
      }
      return query
    },
    rpc(name, args = {}) {
      if (noHttpWorker.has(name)) return result(async () => ({ data: 0, error: null }))
      const entries = Object.entries(args).filter(([, value]) => value !== undefined)
      const call = `public.${safeIdent(name)}(${entries.map(([key], index) => `${safeIdent(key)} => $${index + 1}`).join(', ')})`
      return result(format => execute(rowFunctions.has(name) ? `select * from ${call}` : `select ${call} as value`,
        entries.map(([key, value]) => json(key, value)), rowFunctions.has(name) ? format : rows => rows[0]?.value))
    },
  }
}

async function createWritingDb() {
  const db = await createLocalSerialDb(applicationRoot)
  try {
    // Supabase grants its service role access to these application tables.
    await db.exec(`alter role service_role bypassrls;
      grant select on public.stories, public.story_segments, public.lore_cards, public.generation_requests,
        public.memory_jobs, public.credit_transactions, public.generation_batches to service_role;
      grant update on public.memory_jobs to service_role;`)
    await db.query("insert into public.invitation_codes(code, initial_credits) values ('LOCALWRITINGFIXTURE00001', 200)")
    await db.query("insert into auth.users(id, raw_user_meta_data) values ($1, '{\"invite_code\":\"LOCALWRITINGFIXTURE00001\"}')", [owner])
    await db.query("insert into public.adult_terms_acceptances(user_id,terms_version) values($1,'2026-09-21')", [owner])
    return {
      db, client: clientFor(db, 'authenticated'), admin: clientFor(db, 'service_role'),
      async seed(story, snapshots = []) {
        await db.query('delete from public.generation_requests where story_id = $1', [storyId])
        await db.query('delete from public.stories where id = $1', [storyId])
        await db.query("insert into public.stories(id, user_id, title, premise, settings) values($1,$2,'隔离创作验收',$3,$4)", [
          storyId, owner, story.premise, JSON.stringify(story.settings),
        ])
        await db.query('insert into public.serial_state_snapshots(story_id, chapter, state) values($1, 0, $2) on conflict do nothing',
          [storyId, JSON.stringify(story.settings.serialState)])
        for (const row of snapshots) {
          await db.query("insert into public.generation_requests(id,user_id,story_id,kind,status) values ($1,$2,$3,'chapter','succeeded')",
            [row.request_id, owner, storyId])
          await db.query(`insert into public.generation_prompt_snapshots(request_id,story_id,draft_id,sequence,mode,model,
            author_instruction,is_default,supplemental_instruction,history_incomplete,system_prompt,system_version,
            generation_prompt,chapter_instruction,scope_start,scope_end)
            values ($1,$2,$3,$4,$5,'deepseek-v4.1-flash',$6,$7,$8,$9,'',repeat('0',64),'',$10,$11,$12)`,
          [row.request_id, storyId, row.draft_id, row.sequence, row.mode, row.author_instruction, row.is_default,
            row.supplemental_instruction, row.history_incomplete, row.chapter_instruction, row.scope_start, row.scope_end ?? null])
        }
      },
      async writeDraft(input) {
        const { data, error } = await this.client.rpc('save_story_draft', {
          p_story_id: storyId, p_id: input.draftId, p_sequence: input.sequence, p_prompt: input.prompt ?? '',
          p_content: input.text, p_device_id: 'local-writing-fixture', p_expected_revision: input.cloudRevision ?? 0,
          p_prompt_request_ids: input.promptRequestIds ?? [], p_instruction_state: input.instructionState ?? {},
        }).single()
        assert.equal(error, null, error?.message)
        assert.equal(data.saved, true)
        return Number(data.revision)
      },
    }
  } catch (error) {
    await db.close()
    throw error
  }
}

module.exports = { createWritingDb }
