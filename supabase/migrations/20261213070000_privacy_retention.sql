-- Prompt snapshots contain the author's prose context. They are author-readable
-- only and are removed on a fixed retention window so a stale copy cannot turn
-- into a long-lived private archive.
create function public.cleanup_generation_prompt_snapshots()
returns void language sql security definer set search_path = '' as $$
  delete from public.generation_prompt_snapshots where created_at < now() - interval '90 days';
$$;
revoke all on function public.cleanup_generation_prompt_snapshots() from public, anon, authenticated;
select cron.schedule(
  'cleanup-generation-prompt-snapshots-weekly',
  '25 4 * * 0',
  'select public.cleanup_generation_prompt_snapshots();'
);

comment on table public.generation_prompt_snapshots is
  'Author-only prompt history. Never expose generation_prompt or system_prompt in administrator UI. Retained 90 days.';
comment on table public.app_error_logs is
  'Operational errors only. Prose and prompt-like fields must be redacted before insert.';

notify pgrst, 'reload schema';
