const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { PGlite } = require('@electric-sql/pglite')

test('admin metrics include all users and transactions and use UTC days and net credits', async () => {
  const db = await PGlite.create()
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth;
      create table auth.users(created_at timestamptz, last_sign_in_at timestamptz);
      create table public.credit_transactions(created_at timestamptz, source text, amount integer);
      begin;
      set local time zone 'Asia/Shanghai';
      insert into auth.users select now(), now() from generate_series(1, 1001);
      insert into auth.users values (now() - interval '29 days', now() - interval '29 days'),
                                   (now() - interval '30 days', now() - interval '30 days');
      insert into public.credit_transactions select now(), 'generation_reserve', -1 from generate_series(1, 1001);
      insert into public.credit_transactions values (now(), 'generation_refund', 3),
        (now(), 'admin_grant', 50), (now() - interval '30 days', 'generation_reserve', -2);
    `)
    await db.exec(fs.readFileSync(path.resolve(__dirname, '../supabase/migrations/20261212100000_admin_usage_metrics.sql'), 'utf8'))
    for (const role of ['authenticated', 'anon']) {
      const { rows } = await db.query("select has_function_privilege($1, 'public.admin_usage_metrics()', 'execute') as allowed", [role])
      assert.equal(rows[0].allowed, false)
    }
    await db.exec('set local role service_role')
    const { rows } = await db.query('select public.admin_usage_metrics() as metrics')
    const metrics = rows[0].metrics
    assert.equal(metrics.totalUsers, 1003)
    assert.equal(metrics.signedInToday, 1001)
    assert.equal(metrics.signedIn30d, 1002)
    assert.equal(metrics.netCredits30d, 998)
    assert.equal(metrics.lifetimeNetCredits, 1000)
    assert.equal(metrics.registrationTrend.length, 30)
    assert.equal(metrics.registrationTrend[0].count, 1)
    assert.equal(metrics.registrationTrend.at(-1).count, 1001)
    assert.equal(metrics.consumptionTrend.length, 30)
    assert.equal(metrics.consumptionTrend.at(-1).count, 998)
  } finally { await db.close() }
})
