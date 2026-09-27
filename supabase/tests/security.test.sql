begin;
select plan(23);

select ok(not has_table_privilege('anon', 'public.invitation_codes', 'SELECT'), 'anon cannot read invitation codes');
select ok(not has_table_privilege('anon', 'public.system_configs', 'SELECT'), 'anon cannot read system config');
select ok(not has_table_privilege('anon', 'public.stories', 'SELECT'), 'anon cannot read stories directly');
select ok(not has_table_privilege('anon', 'public.story_segments', 'SELECT'), 'anon cannot read segments directly');
select ok(not has_table_privilege('anon', 'public.lore_cards', 'SELECT'), 'anon cannot read lore directly');
select ok(not has_table_privilege('authenticated', 'public.user_balances', 'UPDATE'), 'users cannot update balances');
select ok(not has_table_privilege('authenticated', 'public.credit_transactions', 'INSERT'), 'users cannot write ledger entries');
select ok(not has_function_privilege('authenticated', 'public.settle_generation(uuid,boolean,text)', 'EXECUTE'), 'users cannot settle/refund requests');
select ok(has_function_privilege('service_role', 'public.settle_generation(uuid,boolean,text)', 'EXECUTE'), 'service role can settle requests');
select ok(has_function_privilege('authenticated', 'public.reserve_generation(uuid,uuid,text)', 'EXECUTE'), 'authenticated users can reserve through trusted RPC');
select is((select count(*)::integer from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prosecdef and not ('search_path=""'=any(coalesce(p.proconfig,'{}')))), 0, 'all security-definer functions have an empty search_path');
select col_is_unique('public', 'story_segments', array['story_id','sequence'], 'chapter sequence is unique per story');
select col_is_unique('public', 'invite_redemptions', 'user_id', 'one invite redemption per user');
select col_is_unique('public', 'memory_jobs', 'segment_id', 'one memory job per segment');
select ok(exists(select 1 from pg_extension where extname = 'pg_cron'), 'pg_cron is installed');
select ok(exists(select 1 from pg_extension where extname = 'pg_net'), 'pg_net is installed');
select is((select count(*)::integer from cron.job where jobname = 'memory-worker-every-5-minutes' and schedule = '*/5 * * * *' and active), 1, 'one active five-minute memory worker exists');
select ok(not has_function_privilege('authenticated', 'public.invoke_memory_worker()', 'EXECUTE'), 'users cannot invoke the internal worker');
select is((select count(*)::integer from cron.job where jobname = 'cleanup-expired-rate-limits-daily' and schedule = '15 3 * * *' and active), 1, 'one active daily rate-limit cleanup exists');
select ok(has_function_privilege('service_role', 'public.cleanup_expired_rate_limits()', 'EXECUTE'), 'service role can clean old rate windows');
select ok(not has_function_privilege('authenticated', 'public.cleanup_expired_rate_limits()', 'EXECUTE'), 'users cannot clean rate windows');
select ok(
  not has_table_privilege('authenticated', 'public.sso_nonces', 'SELECT')
  and not has_table_privilege('authenticated', 'public.sso_nonces', 'INSERT')
  and not has_table_privilege('authenticated', 'public.sso_nonces', 'UPDATE')
  and not has_table_privilege('authenticated', 'public.sso_nonces', 'DELETE'),
  'authenticated users cannot access SSO nonces'
);
select ok(
  not has_table_privilege('anon', 'public.sso_nonces', 'SELECT')
  and not has_table_privilege('anon', 'public.sso_nonces', 'INSERT')
  and not has_table_privilege('anon', 'public.sso_nonces', 'UPDATE')
  and not has_table_privilege('anon', 'public.sso_nonces', 'DELETE'),
  'anonymous users cannot access SSO nonces'
);

select * from finish();
rollback;
