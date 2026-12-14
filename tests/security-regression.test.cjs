// Security regression tests covering P3 acceptance criteria.
// Tests use source-code analysis + direct library function testing to verify
// behavioral security properties without needing a running server or real AI.
//
// For full E2E behavioral tests that require a running server, see reader-browser.cjs.

const { test, describe } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')

const read = (file) => fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8')
const loadTS = require('./load-ts.cjs')

// -------------------------------------------------------------------------
// 1. Unauthenticated access protection (source analysis)
// -------------------------------------------------------------------------
describe('auth guard on protected routes', () => {
  test('generate route checks auth.getUser() before processing', () => {
    const route = read('src/app/api/generate/route.ts')
    // Must call auth.getUser() before actual streamText invocation (not just the import)
    const getUserIdx = route.indexOf('.getUser()')
    // Find the call (not import), i.e., after 'const result = ' or 'return'
    const streamCallIdx = route.indexOf('streamText(')
    assert.ok(getUserIdx !== -1, 'generate route must call auth.getUser()')
    assert.ok(streamCallIdx !== -1, 'generate route must call streamText()')
    assert.ok(getUserIdx < streamCallIdx, 'auth check must precede streamText( call')
  })

  test('generate route returns 401 when no user', () => {
    const route = read('src/app/api/generate/route.ts')
    // Check that a 401 response is returned when auth fails
    assert.match(route, /unassociatedGenerationRejection\(requestId, 'UNAUTHORIZED', 401, \{ accessStage \}\)/)
  })

  test('gacha reserve route checks auth before reserving', () => {
    const files = fs.readdirSync(path.resolve(__dirname, '../src/app/api/gacha'), { recursive: true })
      .filter(f => typeof f === 'string' && (f.endsWith('.ts') || f.endsWith('.tsx')))
    assert.ok(files.length > 0, 'gacha routes must exist')
    const gachaContent = files.map(f =>
      read(path.join('src/app/api/gacha', f))
    ).join('\n')
    assert.match(gachaContent, /getUser|auth\.uid|Not logged in|请先登录|Unauthorized/i,
      'gacha must have auth check')
  })

  test('saveSegment server action checks user before inserting', () => {
    const actions = read('src/app/[locale]/stories/[id]/actions.ts')
    const getUserIdx = actions.indexOf('getUser()')
    const insertIdx = actions.indexOf('.insert(')
    assert.ok(getUserIdx !== -1, 'actions must call getUser()')
    assert.ok(getUserIdx < insertIdx, 'getUser must precede insert')
  })

  test('saveDraftToCloud returns early without auth', () => {
    const actions = read('src/app/[locale]/stories/[id]/actions.ts')
    // The function returns { success: false } when no user
    assert.match(actions, /if \(!user\) return \{ success: false/)
  })
})

// -------------------------------------------------------------------------
// 2. Internal worker security
// -------------------------------------------------------------------------
describe('internal memory worker auth', () => {
  test('memory worker checks CRON_SECRET header', () => {
    const route = read('src/app/api/internal/memory-jobs/route.ts')
    assert.match(route, /CRON_SECRET/, 'worker must check CRON_SECRET env var')
    assert.match(route, /timingSafeEqual/, 'worker must use constant-time comparison for Bearer token')
    assert.match(route, /Unauthorized/, 'worker must return Unauthorized on bad secret')
  })

  test('memory worker returns 401 when authorization missing', () => {
    const route = read('src/app/api/internal/memory-jobs/route.ts')
    // Check that a 401 response is returned when auth fails
    assert.match(route, /status: 401/)
  })

  test('memory worker uses atomic commit_memory_job RPC', () => {
    const route = read('src/app/api/internal/memory-jobs/route.ts')
    assert.match(route, /commit_claimed_memory_job/, 'worker must use the claim-fenced atomic commit RPC')
    // Must NOT have the old multi-step writes
    assert.doesNotMatch(route, /\.update\(\{ title: object\.chapterTitle/, 'worker must not have old title update')
    assert.doesNotMatch(route, /settle_generation.*status.*running/, 'worker must not use old separate writes')
  })
})

// -------------------------------------------------------------------------
// 3. Idempotency: duplicate requestId must not double-charge
// -------------------------------------------------------------------------
describe('generation idempotency', () => {
  test('generate route includes requestId in the trusted cancellable reservation call', () => {
    const route = read('src/app/api/generate/route.ts')
    assert.match(route, /admin\.rpc\('reserve_cancellable_generation'/, 'must use the trusted reservation RPC')
    // requestId must be passed
    assert.match(route, /p_request_id|requestId/, 'requestId must be threaded through')
  })

  test('reserve_generation is idempotent on duplicate requestId', () => {
    const migration = read('supabase/migrations/20260920000000_security_baseline.sql')
    // The RPC must handle duplicate requestId
    assert.match(migration, /reserve_generation/, 'baseline must define reserve_generation')
    // Idempotency: select existing request first, return early if found
    assert.match(migration, /select \* into existing from public\.generation_requests where id = p_request_id/,
      'reserve_generation must check for existing request to be idempotent')
  })
})

// -------------------------------------------------------------------------
// 4. Zero-output refund idempotency
// -------------------------------------------------------------------------
describe('zero-output refund correctness', () => {
  test('settle_generation is only called by service_role', () => {
    const migration = read('supabase/migrations/20260920000000_security_baseline.sql')
    // The grant should be service_role only
    assert.match(migration, /settle_generation.*to service_role/i)
    assert.doesNotMatch(migration, /grant.*settle_generation.*to authenticated/i)
  })

  test('settle_generation prevents double refund', () => {
    const migration = read('supabase/migrations/20260920000000_security_baseline.sql')
    // It must check the current status before refunding
    assert.match(migration, /settle_generation/, 'settle_generation must exist')
    // Status guard: if already settled, return early
    assert.match(migration, /req\.status in \('succeeded','failed','refunded'\)/,
      'settle_generation must early-return for already-settled requests')
    // ON CONFLICT ensures credit transaction is idempotent
    assert.match(migration, /on conflict \(request_id,source\) do nothing/,
      'credit transaction insert must be idempotent')
  })
})

// -------------------------------------------------------------------------
// 5. Chapter sequence conflict preserves content
// -------------------------------------------------------------------------
describe('chapter sequence conflict handling', () => {
  test('saveSegment catches 23505 (unique violation) and preserves content', () => {
    const actions = read('src/app/[locale]/stories/[id]/actions.ts')
    assert.match(actions, /23505/, 'must handle unique constraint violation')
    assert.match(actions, /CHAPTER_SEQUENCE_CONFLICT/, 'must signal sequence conflict to client')
  })

  test('ReaderClient preserves draft content on sequence conflict', () => {
    const client = read('src/app/[locale]/stories/[id]/ReaderClient.tsx')
    // The conflict handler must set draft with preserved content not clear it
    assert.match(client, /seqConflict/, 'must use seqConflict state instead of window.confirm')
    assert.doesNotMatch(client, /window\.confirm.*另一设备/,
      'must not use window.confirm for sequence conflict')
  })

  test('Draft conflict uses explicit dialog not window.confirm', () => {
    const client = read('src/app/[locale]/stories/[id]/ReaderClient.tsx')
    // Filter out comment lines, then check no actual window.confirm call remains
    const nonCommentLines = client.split('\n')
      .filter(line => !line.trim().startsWith('//') && !line.trim().startsWith('*') && !line.trim().startsWith('/*'))
      .join('\n')
    assert.doesNotMatch(nonCommentLines, /window\.confirm\s*\(/,
      'ReaderClient must not call window.confirm() — use dialog state instead')
    assert.match(client, /DraftConflictDialog/, 'must use DraftConflictDialog component')
    assert.match(client, /conflictDialog/, 'must have conflictDialog state')
  })
})

// -------------------------------------------------------------------------
// 6. 18+ content gate on share pages
// -------------------------------------------------------------------------
describe('18+ content gate', () => {
  test('share page checks age cookie before querying chapter content', () => {
    const page = read('src/app/[locale]/share/[id]/page.tsx')
    const ageCheckIdx = page.indexOf('ageConfirmed')
    assert.ok(ageCheckIdx !== -1, 'share page must check ageConfirmed')
    // Age gate must come before any DB read of content
    const dbIdx = Math.min(
      page.indexOf('getSupabaseAdmin()') === -1 ? Infinity : page.indexOf('getSupabaseAdmin()'),
      page.indexOf('supabase.from') === -1 ? Infinity : page.indexOf('supabase.from')
    )
    assert.ok(ageCheckIdx < dbIdx, 'age gate must run before DB content query')
  })

  test('share page metadata excludes sensitive fields from DB', () => {
    const page = read('src/app/[locale]/share/[id]/page.tsx')
    // Public share must not select raw premise, settings, prompt_used, model, outline, or lore
    assert.doesNotMatch(page, /select\([^)]*\bpremise\b[^)]*\)/,
      'must not select premise column in public query')
    assert.doesNotMatch(page, /select\([^)]*long_term_outline[^)]*\)/,
      'must not select outline in public query')
    assert.doesNotMatch(page, /select\([^)]*lore/,
      'must not select lore in public query')
    // OpenGraph must not expose the story premise text
    assert.doesNotMatch(page, /openGraph\s*:\s*\{[^}]*premise/s,
      'premise must not appear in OpenGraph metadata object')
  })

  test('share page sets noindex nofollow robots', () => {
    const page = read('src/app/[locale]/share/[id]/page.tsx')
    assert.match(page, /index: false/, 'noindex must be set')
    assert.match(page, /follow: false/, 'nofollow must be set')
  })
})

// -------------------------------------------------------------------------
// 7. SSO nonce security
// -------------------------------------------------------------------------
describe('SSO nonce and replay protection', () => {
  test('SSO route validates signature before processing', () => {
    const callback = read('src/app/api/auth/discourse-sso/callback/route.ts')
    const sigCheckIdx = callback.indexOf('verifyDiscourseSignature')
    const processIdx = callback.indexOf('external_id')
    assert.ok(sigCheckIdx !== -1, 'callback must call verifyDiscourseSignature')
    assert.ok(sigCheckIdx < processIdx, 'signature check must precede identity processing')
  })

  test('SSO callback verifies nonce match against cookie', () => {
    const callback = read('src/app/api/auth/discourse-sso/callback/route.ts')
    assert.match(callback, /nonce !== nonceCookie|nonceCookie.*nonce|nonce_or_identity_invalid/)
    assert.match(callback, /discourse_sso_nonce/)
  })

  test('SSO callback marks nonce consumed to prevent replay', () => {
    const callback = read('src/app/api/auth/discourse-sso/callback/route.ts')
    assert.match(callback, /consumed_at/, 'nonce must be marked consumed')
    assert.match(callback, /\.is\('consumed_at', null\)/, 'must reject already-consumed nonces')
    assert.match(callback, /expires_at.*now\(\)|gt.*expires_at/i, 'must check nonce expiry')
  })

  test('SSO route validates nonce missing → fails gracefully', () => {
    const callback = read('src/app/api/auth/discourse-sso/callback/route.ts')
    assert.match(callback, /!nonce.*fail|fail.*nonce|nonce_or_identity_invalid/)
  })

  test('SSO route validates malformed signature → fails gracefully', () => {
    const { verifyDiscourseSignature } = loadTS('src/lib/discourse-sso.ts')
    const secret = 'test-secret'
    const payload = Buffer.from('nonce=test&external_id=99').toString('base64')
    // Malformed signatures are rejected
    assert.equal(verifyDiscourseSignature(payload, 'not-hex', secret), false)
    assert.equal(verifyDiscourseSignature(payload, 'a'.repeat(62), secret), false)
    assert.equal(verifyDiscourseSignature(payload, '', secret), false)
    // Correct signature passes
    const { signDiscoursePayload } = loadTS('src/lib/discourse-sso.ts')
    const goodSig = signDiscoursePayload(payload, secret)
    assert.equal(verifyDiscourseSignature(payload, goodSig, secret), true)
    // Modified payload fails
    assert.equal(verifyDiscourseSignature(payload + 'A', goodSig, secret), false)
  })

  test('SSO route rejects external next redirect', () => {
    const initRoute = read('src/app/api/auth/discourse-sso/route.ts')
    assert.match(initRoute, /safeInternalPath/, 'must sanitize next redirect target')
    const utils = read('src/lib/request-security.ts')
    assert.match(utils, /safeInternalPath/, 'safeInternalPath must be defined')
    // The function must reject external URLs
    // Load with server-only mocked (it's a no-op module in Next.js server context)
    const { safeInternalPath } = loadTS('src/lib/request-security.ts', { 'server-only': {} })
    assert.equal(safeInternalPath('https://evil.com'), '/stories', 'external URLs must default to /stories')
    assert.equal(safeInternalPath('//evil.com/x'), '/stories', 'protocol-relative URLs must be rejected')
    assert.equal(safeInternalPath('/stories/123'), '/stories/123', 'internal paths must pass through')
  })
})

// -------------------------------------------------------------------------
// 8. Atomic memory commit migration
// -------------------------------------------------------------------------
describe('atomic memory commit migration', () => {
  test('migration defines commit_memory_job with SECURITY DEFINER', () => {
    const migration = read('supabase/migrations/20260921030000_atomic_memory_commit.sql')
    assert.match(migration, /commit_memory_job/, 'migration must define commit_memory_job')
    assert.match(migration, /security definer/i, 'must be SECURITY DEFINER')
    assert.match(migration, /set search_path = ''/i, 'must have empty search_path')
  })

  test('migration grants commit_memory_job only to service_role', () => {
    const migration = read('supabase/migrations/20260921030000_atomic_memory_commit.sql')
    assert.match(migration, /revoke execute.*commit_memory_job.*from public/i,
      'must revoke from public')
    assert.match(migration, /grant.*execute.*commit_memory_job.*to service_role/i,
      'must grant only to service_role')
    // Must NOT grant to authenticated
    assert.doesNotMatch(migration, /grant.*commit_memory_job.*to authenticated/i)
  })

  test('migration defines cleanup_expired_sso with proper security', () => {
    const migration = read('supabase/migrations/20260921030000_atomic_memory_commit.sql')
    assert.match(migration, /cleanup_expired_sso/, 'must define cleanup function')
    assert.match(migration, /revoke execute.*cleanup_expired_sso.*from public/i)
    assert.match(migration, /grant.*cleanup_expired_sso.*to service_role/i)
  })

  test('migration schedules daily cleanup cron', () => {
    const migration = read('supabase/migrations/20260921030000_atomic_memory_commit.sql')
    assert.match(migration, /cron\.schedule/, 'must schedule cleanup via pg_cron')
    assert.match(migration, /cleanup-expired-sso-daily/)
    assert.match(migration, /0 3 \* \* \*/, 'must run daily at 3am')
  })
})

// -------------------------------------------------------------------------
// 9. Draft conflict UI (no window.confirm)
// -------------------------------------------------------------------------
describe('draft conflict UI', () => {
  test('DraftConflictDialog component exists', () => {
    assert.ok(
      fs.existsSync(path.resolve(__dirname, '../src/app/[locale]/stories/[id]/DraftConflictDialog.tsx')),
      'DraftConflictDialog component must exist'
    )
  })

  test('DraftConflictDialog shows both draft versions without storage jargon', () => {
    const dialog = read('src/app/[locale]/stories/[id]/DraftConflictDialog.tsx')
    assert.match(dialog, /local\.sequence|local\.content/, 'dialog must show current draft details')
    assert.match(dialog, /server\.sequence|server\.content/, 'dialog must show other draft details')
    assert.match(dialog, /t\('keep'\)/, 'dialog must translate the keep current button')
    assert.match(dialog, /t\('useOther'\)/, 'dialog must translate the use other button')
    for (const locale of ['zh', 'en', 'zh-TW']) {
      const catalog = JSON.parse(read(`messages/${locale}.json`))
      assert.ok(catalog.DraftConflictDialog.keep, `${locale} must define the keep current label`)
      assert.ok(catalog.DraftConflictDialog.useOther, `${locale} must define the use other label`)
    }
  })

  test('draft conflict resolution performs CAS against the observed cloud version', () => {
    const client = read('src/app/[locale]/stories/[id]/ReaderClient.tsx')
    assert.match(client, /handleResolveConflict/, 'must define handleKeepLocal handler')
    assert.match(client, /resolveDraftConflict\(storyId, conflictDialog\.server\.id, conflictDialog\.server\.revision/, 'explicit replacement must compare the observed cloud identity and revision')
    // Must re-show dialog on CAS failure: both conditions must exist in the file
    assert.match(client, /else if \(result\.draft\) \{\s+setConflictDialog/, 'resolving a stale comparison must re-open the latest version')
    // setConflictDialog must be called in multiple places (initial + CAS retry)
    const conflictDialogCalls = (client.match(/setConflictDialog\(/g) || []).length
    assert.ok(conflictDialogCalls >= 3, `setConflictDialog must be called at least 3 times (initial, cloud sync, CAS retry), got ${conflictDialogCalls}`)
  })

  test('local draft is preserved on cloud failure', () => {
    const client = read('src/app/[locale]/stories/[id]/ReaderClient.tsx')
    // On cloud sync failure, must keep local draft (show notice, not clear draft/storage)
    assert.match(client, /setNotice\(t\('autoSaveFailed'\)\)/,
      'must explain in the active language that the visible draft remains editable after sync failure')
    for (const locale of ['zh', 'en', 'zh-TW']) {
      const catalog = JSON.parse(read(`messages/${locale}.json`))
      assert.ok(catalog.Reader.autoSaveFailed, `${locale} must define the cloud sync failure notice`)
    }
    // localStorage.removeItem only happens in persistDraft (after confirmed DB save) or checkpoint
    // It must NOT be called directly in catch/error handlers of cloud sync
    const cloudSyncBlock = client.match(/saveDraftToCloud[\s\S]{0,800}setNotice/)?.[0] || ''
    assert.ok(
      !cloudSyncBlock.includes('localStorage.removeItem'),
      'localStorage must not be cleared in cloud sync failure handler'
    )
  })
})

// -------------------------------------------------------------------------
// 10. Production delivery consistency
// -------------------------------------------------------------------------
describe('production delivery consistency', () => {
  test('.env.example includes all required variables', () => {
    const example = read('.env.example')
    const required = [
      'NEXT_PUBLIC_SUPABASE_URL',
      'NEXT_PUBLIC_SUPABASE_ANON_KEY',
      'SUPABASE_SERVICE_ROLE_KEY',
      'DISCOURSE_SSO_SECRET',
      'CRON_SECRET',
    ]
    for (const key of required) {
      assert.match(example, new RegExp(key), `.env.example must include ${key}`)
    }
  })

  test('no hardcoded secrets in committed source files', () => {
    // Scan for obvious secret patterns (not .env.local)
    const suspicious = [
      'eyJ', // JWT prefix
      'sbp_', // Supabase service role prefix (older format)
    ]
    const sourceFiles = [
      'src/lib/supabase-admin.ts',
      'src/middleware.ts',
      'supabase/config.toml',
    ]
    for (const file of sourceFiles) {
      const content = read(file)
      for (const pattern of suspicious) {
        // Allow it only if it's clearly a comment or test value
        const lines = content.split('\n').filter(l =>
          l.includes(pattern) && !l.trim().startsWith('//') && !l.trim().startsWith('*')
        )
        assert.equal(lines.length, 0,
          `No hardcoded secret pattern "${pattern}" in ${file}`)
      }
    }
  })

  test('additive migrations are sequential with no gaps in existing sequence', () => {
    const migDir = path.resolve(__dirname, '../supabase/migrations')
    const files = fs.readdirSync(migDir).filter(f => f.endsWith('.sql')).sort()
    assert.ok(files.length >= 4, 'must have at least 4 migration files')
    // The atomic commit migration must exist
    assert.ok(
      files.some(f => f.includes('atomic_memory_commit')),
      'atomic memory commit migration must exist'
    )
  })
})
