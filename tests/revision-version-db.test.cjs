const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { PGlite } = require('@electric-sql/pglite')

test('version archive is atomic and owner-readable only', async () => {
  const db = await PGlite.create()
  try {
    await db.exec(`create role anon; create role authenticated; create schema auth;
      create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
      grant usage on schema auth to authenticated; grant execute on function auth.uid() to authenticated;
      create table public.stories(id uuid primary key, user_id uuid not null);
      create table public.story_segments(id uuid primary key, story_id uuid references stories(id) on delete cascade, sequence int, content text);
      grant select on public.stories to authenticated;`)
    await db.exec(fs.readFileSync('supabase/migrations/20261118000000_chapter_revision_versions.sql','utf8'))
    const owner='11111111-1111-4111-8111-111111111111', other='22222222-2222-4222-8222-222222222222', story='33333333-3333-4333-8333-333333333333', segment='44444444-4444-4444-8444-444444444444'
    await db.query('insert into stories values ($1,$2)',[story,owner])
    await db.query('insert into story_segments values ($1,$2,1,$3)',[segment,story,'original'])
    await db.exec('begin; update story_segments set content = \'temporary\'; rollback;')
    assert.equal((await db.query('select * from story_segment_versions')).rows.length,0)
    await db.exec("update story_segments set content = 'revised'")
    await db.exec(`set role authenticated; select set_config('test.uid','${owner}',false)`)
    assert.equal((await db.query('select content from story_segment_versions')).rows[0].content,'original')
    await db.exec(`select set_config('test.uid','${other}',false)`)
    assert.equal((await db.query('select * from story_segment_versions')).rows.length,0)
    await assert.rejects(db.exec("insert into story_segment_versions(story_id,segment_id,sequence,content) values (gen_random_uuid(),gen_random_uuid(),1,'bad')"))
  } finally { await db.close() }
})
