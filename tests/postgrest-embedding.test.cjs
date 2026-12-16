const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createLocalSerialDb } = require('../scripts/local-serial-db.cjs')
const loadTS = require('./load-ts.cjs')

const root = path.resolve(__dirname, '..')

/**
 * Inspect pg_constraint and pg_index to model PostgREST's relationship graph
 * between public tables (direct FKs plus many-to-many junction pairs).
 */
async function readPostgrestRelationships(db) {
  const { rows } = await db.query(`
    select
      c.conname,
      c.conrelid::regclass::text as from_table,
      c.confrelid::regclass::text as to_table,
      array(
        select i.indexrelid from pg_index i
        where i.indrelid = c.conrelid
          and (i.indisprimary or i.indisunique)
          and c.conkey::int2[] <@ i.indkey::int2[]
      ) as key_index_oids,
      array(
        select a.attname from unnest(c.conkey) with ordinality as k(attnum, ord)
        join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum
        order by k.ord
      ) as from_cols,
      array(
        select a.attname from unnest(c.confkey) with ordinality as k(attnum, ord)
        join pg_attribute a on a.attrelid = c.confrelid and a.attnum = k.attnum
        order by k.ord
      ) as to_cols
    from pg_constraint c
    join pg_namespace ns_from on ns_from.oid = (select relnamespace from pg_class where oid = c.conrelid)
    join pg_namespace ns_to on ns_to.oid = (select relnamespace from pg_class where oid = c.confrelid)
    where c.contype = 'f' and ns_from.nspname = 'public' and ns_to.nspname = 'public'
  `)

  const rels = new Map()
  const addRel = (source, target, rel) => {
    const key = `${source}->${target}`
    if (!rels.has(key)) rels.set(key, [])
    rels.get(key).push(rel)
  }

  for (const fk of rows) {
    addRel(fk.from_table, fk.to_table, {
      name: fk.conname,
      kind: 'm2o',
      localCols: fk.from_cols,
      foreignCols: fk.to_cols,
    })
    addRel(fk.to_table, fk.from_table, {
      name: fk.conname,
      kind: 'o2m',
      localCols: fk.to_cols,
      foreignCols: fk.from_cols,
    })
  }

  const byJunction = new Map()
  for (const fk of rows) {
    if (!byJunction.has(fk.from_table)) byJunction.set(fk.from_table, [])
    byJunction.get(fk.from_table).push(fk)
  }
  for (const [junction, fks] of byJunction.entries()) {
    for (let i = 0; i < fks.length; i++) {
      for (let j = i + 1; j < fks.length; j++) {
        const a = fks[i]
        const b = fks[j]
        if (a.to_table === b.to_table) continue
        const sharedIndex = a.key_index_oids.some(oid => b.key_index_oids.includes(oid))
        if (!sharedIndex) continue
        addRel(a.to_table, b.to_table, { name: junction, kind: 'm2m', via: junction })
        addRel(b.to_table, a.to_table, { name: junction, kind: 'm2m', via: junction })
      }
    }
  }
  return rels
}

function splitTopLevelCommas(selectClause) {
  const parts = []
  let depth = 0
  let start = 0
  for (let i = 0; i < selectClause.length; i++) {
    const ch = selectClause[i]
    if (ch === '(') depth++
    else if (ch === ')') depth--
    else if (ch === ',' && depth === 0) {
      parts.push(selectClause.slice(start, i).trim())
      start = i + 1
    }
  }
  const tail = selectClause.slice(start).trim()
  if (tail) parts.push(tail)
  return parts
}

function parseEmbeddedFields(selectClause) {
  const embeds = []
  for (const part of splitTopLevelCommas(selectClause)) {
    const match = /^([a-z_][a-z0-9_]*)(?:!([a-z0-9_]+))?(?:!(inner|left))?\((.+)\)$/is.exec(part)
    if (!match) continue
    const [, target, mod1, mod2, cols] = match
    let hint = null
    let inner = false
    for (const mod of [mod1, mod2]) {
      if (!mod) continue
      if (mod === 'inner' || mod === 'left') inner = mod === 'inner'
      else hint = mod
    }
    embeds.push({
      target,
      hint,
      inner,
      columns: cols.split(',').map(c => c.trim()).filter(Boolean),
    })
  }
  return embeds
}

function resolveRelationship(rels, baseTable, embed) {
  const candidates = rels.get(`${baseTable}->${embed.target}`) || []
  if (embed.hint) {
    const match = candidates.find(rel => rel.name === embed.hint)
    if (!match) {
      return {
        error: {
          code: 'PGRST200',
          message: `Could not find relationship '${embed.target}' with hint '${embed.hint}' on '${baseTable}'`,
        },
      }
    }
    return { rel: match }
  }
  if (candidates.length > 1) {
    return {
      error: {
        code: 'PGRST201',
        message: `Could not embed because more than one relationship was found for '${baseTable}' and '${embed.target}'`,
      },
    }
  }
  if (candidates.length === 0) {
    return {
      error: {
        code: 'PGRST200',
        message: `Could not find a relationship between '${baseTable}' and '${embed.target}'`,
      },
    }
  }
  return { rel: candidates[0] }
}

function createPostgrestCheckingClient(db, rels, userId) {
  async function runAsAuthenticated(fn) {
    return db.transaction(async tx => {
      await tx.exec('set local role authenticated')
      await tx.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: 'authenticated', sub: userId })])
      await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [userId])
      return fn(tx)
    })
  }

  return {
    auth: {
      getUser: async () => ({ data: { user: { id: userId } }, error: null }),
    },
    from(table) {
      const filters = []
      const values = []
      const orderings = []
      let selectClause = '*'
      let limitValue = null
      const param = value => '$' + values.push(value)

      const execute = async mode => {
        const parts = splitTopLevelCommas(selectClause)
        const scalarCols = []
        const embeds = []
        for (const part of parts) {
          const parsed = parseEmbeddedFields(part)
          if (parsed.length) embeds.push(parsed[0])
          else scalarCols.push(part)
        }
        const resolvedEmbeds = []
        for (const embed of embeds) {
          const res = resolveRelationship(rels, table, embed)
          if (res.error) return { data: null, error: res.error }
          assert.notEqual(res.rel.kind, 'm2m', `Unexpected m2m embed used for ${table}->${embed.target}`)
          resolvedEmbeds.push({ ...embed, rel: res.rel })
        }

        const baseRows = await runAsAuthenticated(async tx => {
          const sql = `select ${scalarCols.join(', ')} from public.${table}` +
            (filters.length ? ` where ${filters.join(' and ')}` : '') +
            (orderings.length ? ` order by ${orderings.join(', ')}` : '') +
            (limitValue != null ? ` limit ${limitValue}` : '')
          const { rows } = await tx.query(sql, values)
          for (const row of rows) {
            for (const embed of resolvedEmbeds) {
              const fkVal = row[embed.rel.localCols[0]]
              const isCountOnly = embed.columns.length === 1 && embed.columns[0] === 'count'
              const childSql = isCountOnly
                ? `select count(*)::int as count from public.${embed.target} where ${embed.rel.foreignCols[0]} = $1`
                : `select ${embed.columns.join(', ')} from public.${embed.target} where ${embed.rel.foreignCols[0]} = $1`
              const childRes = await tx.query(childSql, [fkVal])
              if (embed.rel.kind === 'o2m') {
                row[embed.target] = childRes.rows
              } else {
                row[embed.target] = childRes.rows[0] ?? null
              }
            }
          }
          return rows.filter(row => resolvedEmbeds.every(embed => !embed.inner || row[embed.target] !== null))
        })

        if (mode === 'single') {
          if (baseRows.length !== 1) {
            return { data: null, error: { code: 'PGRST116', message: 'Cannot coerce result to a single JSON object' } }
          }
          return { data: baseRows[0], error: null }
        }
        if (mode === 'maybeSingle') {
          if (baseRows.length > 1) {
            return { data: null, error: { code: 'PGRST116', message: 'Cannot coerce result to a single JSON object' } }
          }
          return { data: baseRows[0] ?? null, error: null }
        }
        return { data: baseRows, error: null }
      }

      const builder = {
        select(fields) { selectClause = fields; return this },
        eq(col, value) { filters.push(`${col} = ${param(value)}`); return this },
        order(col, { ascending = true } = {}) { orderings.push(`${col} ${ascending ? 'asc' : 'desc'}`); return this },
        limit(n) { limitValue = n; return this },
        single: () => execute('single'),
        maybeSingle: () => execute('maybeSingle'),
        then: (resolve, reject) => execute('many').then(resolve, reject),
      }
      return builder
    },
  }
}

function collectEmbeddedSelects() {
  const dirs = ['src', 'mobile'].map(d => path.join(root, d)).filter(d => fs.existsSync(d))
  const found = []
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.next') continue
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (/\.(ts|tsx|js|cjs|mjs)$/.test(entry.name)) {
        const text = fs.readFileSync(full, 'utf8')
        const fromSelectRe = /\.from\(\s*['"]([a-z_][a-z0-9_]*)['"]\s*\)[^;]{0,400}?\.select\(\s*['"]([^'"]+)['"]/g
        let match
        while ((match = fromSelectRe.exec(text)) !== null) {
          const [, baseTable, fields] = match
          for (const embed of parseEmbeddedFields(fields)) {
            found.push({ file: path.relative(root, full), baseTable, embed })
          }
        }
      }
    }
  }
  dirs.forEach(walk)
  return found
}

test('embedded PostgREST queries avoid PGRST201 ambiguity across StoriesPage, suggest-plot, and codebase', async t => {
  const db = await createLocalSerialDb()
  try {
    const rels = await readPostgrestRelationships(db)
    const userId = '11111111-1111-4111-8111-111111111111'
    const storyId = '22222222-2222-4222-8222-222222222222'
    const retainedId = '33333333-3333-4333-8333-333333333333'
    const withdrawnId = '44444444-4444-4444-8444-444444444444'

    await db.exec("insert into public.invitation_codes(code, initial_credits) values ('POSTGRESTEMBEDDING000001', 12)")
    await db.query("insert into auth.users(id, raw_user_meta_data) values ($1, '{\"invite_code\":\"POSTGRESTEMBEDDING000001\"}')", [userId])
    await db.query("insert into public.stories(id, user_id, title, premise) values ($1, $2, 'Ambiguity Test', 'Premise')", [storyId, userId])
    await db.query("insert into public.story_segments(id, story_id, sequence, content, model) values ($1, $2, 1, 'Retained chapter prose.', 'test')", [retainedId, storyId])
    await db.query("insert into public.story_segments(id, story_id, sequence, content, model) values ($1, $2, 2, 'Withdrawn chapter prose.', 'test')", [withdrawnId, storyId])
    await db.query("update public.story_segments set withdrawn_at = now(), visibility_version = 1 where id = $1", [withdrawnId])

    const client = createPostgrestCheckingClient(db, rels, userId)

    await t.test('StoriesPage loads stories and retained chapter counts without PGRST201', async () => {
      const capturedCards = []
      const renderedKeys = []
      const StoriesPage = loadTS('src/app/[locale]/stories/page.tsx', {
        '@/utils/supabase/server': { createClient: async () => client },
        '@/i18n/routing': { Link: 'a' },
        'lucide-react': { ArrowRight: 'svg', BookOpen: 'svg', Dices: 'svg', Feather: 'svg', Plus: 'svg', Sparkles: 'svg' },
        './StoryCard': () => null,
        'next/navigation': { redirect: url => { throw new Error(`UNEXPECTED_REDIRECT:${url}`) } },
        'next-intl/server': {
          getLocale: async () => 'zh',
          getTranslations: async () => (key, vars) => {
            renderedKeys.push({ key, vars })
            return vars ? `${key}:${JSON.stringify(vars)}` : key
          },
        },
      }).default

      const tree = await StoriesPage()
      assert(!renderedKeys.some(entry => entry.key === 'loadErrorTitle'),
        `StoriesPage rendered error state: ${JSON.stringify(renderedKeys)}`)
      assert(renderedKeys.some(entry => entry.key === 'continueReading'),
        'StoriesPage should render the continue-reading section')
      const findCards = node => {
        if (!node || typeof node !== 'object') return
        if (Array.isArray(node)) { node.forEach(findCards); return }
        if (node.props?.story) capturedCards.push(node.props.story)
        if (node.props?.children) findCards(node.props.children)
      }
      findCards(tree)
      const findLinks = (node, found = []) => {
        if (!node || typeof node !== 'object') return found
        if (Array.isArray(node)) { node.forEach(n => findLinks(n, found)); return found }
        if (node.props?.href && typeof node.props.href === 'string' && node.props.href.includes(storyId)) found.push(node)
        if (node.props?.children) findLinks(node.props.children, found)
        return found
      }
      const storyLinks = findLinks(tree)
      assert.ok(storyLinks.length >= 1, 'StoriesPage renders at least one link to the story')
    })

    await t.test('/api/suggest-plot resolves story context without PGRST201', async () => {
      let shouldFail = true
      const adminClient = {
        rpc(name, args) {
          const run = async () => {
            if (name === 'claim_plot_suggestion_with_failure') {
              const { rows } = await db.query(
                'select * from public.claim_plot_suggestion_with_failure($1,$2,$3)',
                [args.p_segment_id, args.p_user_id, args.p_retry_failed]
              )
              return { data: rows[0] ?? null, error: null }
            }
            if (name === 'ai_account_activated' || name === 'ai_terms_accepted') {
              return { data: true, error: null }
            }
            if (name === 'check_rate_limit') {
              const { rows } = await db.query(
                'select public.check_rate_limit($1,$2,$3,$4) as ok',
                [args.p_scope, args.p_subject_hash, args.p_window_seconds, args.p_limit]
              )
              return { data: rows[0]?.ok ?? false, error: null }
            }
            if (name === 'finish_plot_suggestion') {
              const { rows } = await db.query(
                'select public.finish_plot_suggestion($1,$2,$3,$4::jsonb,$5,$6::jsonb) as saved',
                [args.p_segment_id, args.p_user_id, args.p_token, JSON.stringify(args.p_suggestions), args.p_success, JSON.stringify(args.p_failure)]
              )
              return { data: rows[0]?.saved ?? false, error: null }
            }
            throw new Error(`Unexpected admin rpc: ${name}`)
          }
          const promise = run()
          return {
            single: () => promise,
            then: (resolve, reject) => promise.then(resolve, reject),
          }
        },
      }
      const suggestPlot = loadTS('src/app/api/suggest-plot/route.ts', {
        '@/utils/supabase/server': { createClient: async () => client },
        '@/lib/prompts': loadTS('src/lib/prompts/index.ts'),
        '@/lib/supabase-admin': { getSupabaseAdmin: () => adminClient },
        '@/lib/ai-provider': { getAiModel: async () => ({ provider: 'mock', model: {} }) },
        '@/lib/ai-throttle': {
          throttledGenerateObject: async () => {
            if (shouldFail) throw new Error('suggestion fixture failure')
            return { object: { suggestions: ['继续追查'] } }
          },
          AiThrottleTimeoutError: class extends Error {},
        },
        '@/lib/app-error-log': {
          classifyAiProviderError: () => ({ code: 'PROVIDER_BAD_RESPONSE' }),
          logAppError: async payload => {
            assert.equal(payload.errorCode, 'PROVIDER_BAD_RESPONSE')
            assert.equal(payload.error?.message, 'suggestion fixture failure')
          },
        },
      })

      const request = (retryFailed = false) => suggestPlot.POST(new Request('http://localhost/api/suggest-plot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ storyId, segmentId: retainedId, retryFailed }),
      }))
      const first = await request()
      assert.equal(first.status, 503)
      const failure = await first.json()
      assert.equal(failure.error, 'PROVIDER_BAD_RESPONSE')
      assert.deepEqual(await (await request()).json(), failure)
      shouldFail = false
      const plotResponse = await request(true)
      assert.equal(plotResponse.status, 200)
      assert.deepEqual(await plotResponse.json(), {
        status: 'complete',
        suggestions: ['继续追查'],
      })
    })

    await t.test('every embedded select in src/ and mobile/ resolves unambiguously', () => {
      const embedded = collectEmbeddedSelects()
      assert.equal(embedded.length, 2, `Unexpected embedded select count: ${JSON.stringify(embedded)}`)
      for (const item of embedded) {
        const resolved = resolveRelationship(rels, item.baseTable, item.embed)
        assert.equal(resolved.error, undefined, `${item.file}: ${resolved.error?.code} ${resolved.error?.message}`)
      }
    })
  } finally {
    await db.close()
  }
})
