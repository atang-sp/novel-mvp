-- Daily and minute windows cannot be used after two days.
create index rate_limits_window_start_idx on public.rate_limits(window_start);

create function public.cleanup_expired_rate_limits()
returns bigint language plpgsql security definer set search_path = '' as $$
declare removed bigint;
begin
  delete from public.rate_limits where window_start < now() - interval '2 days';
  get diagnostics removed = row_count;
  return removed;
end $$;

revoke all on function public.cleanup_expired_rate_limits() from public, anon, authenticated;
grant execute on function public.cleanup_expired_rate_limits() to service_role;

do $$
declare existing_job_id bigint;
begin
  select jobid into existing_job_id from cron.job
    where jobname = 'cleanup-expired-rate-limits-daily' limit 1;
  if existing_job_id is not null then perform cron.unschedule(existing_job_id); end if;
  perform cron.schedule(
    'cleanup-expired-rate-limits-daily',
    '15 3 * * *',
    'select public.cleanup_expired_rate_limits();'
  );
end $$;
