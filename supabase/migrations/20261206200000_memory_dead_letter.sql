-- Add permanently_failed status to memory_jobs for dead letter isolation.
-- Jobs in this state are excluded from claim and require admin intervention.

alter table public.memory_jobs drop constraint memory_jobs_status_check;
alter table public.memory_jobs add constraint memory_jobs_status_check
  check (status in ('queued', 'running', 'retry', 'succeeded', 'failed', 'permanently_failed'));

-- Update claim to skip permanently_failed (and still skip failed).
-- The existing function already only selects queued/retry with attempts<5.
-- The stale-running reclaim must also not promote permanently_failed.
create or replace function public.claim_memory_job()
returns setof public.memory_jobs language plpgsql security definer set search_path = '' as $$
declare picked uuid;
begin
  update public.memory_jobs
    set status=case when attempts>=5 then 'failed' else 'retry' end,
        locked_at=null,
        next_attempt_at=case when attempts>=5 then next_attempt_at else now() end,
        last_error=case when attempts>=5 then 'Memory update timed out after five attempts' else 'Memory update timed out' end,
        updated_at=now()
    where status='running' and locked_at < now()-interval '150 seconds';
  select j.id into picked from public.memory_jobs j
    where j.status in ('queued','retry') and j.next_attempt_at<=now() and j.attempts<5
      and j.sequence = (select s.last_memory_sequence + 1 from public.stories s where s.id=j.story_id)
      and not exists(select 1 from public.memory_jobs earlier where earlier.story_id=j.story_id and earlier.sequence<j.sequence and earlier.status not in ('succeeded','permanently_failed'))
    order by j.created_at for update skip locked limit 1;
  if picked is null then return; end if;
  return query update public.memory_jobs set status='running',attempts=attempts+1,locked_at=now(),updated_at=now() where id=picked returning *;
end $$;

-- Admin function to retry a permanently_failed or failed job by resetting it.
create or replace function public.retry_failed_memory_job(p_job_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.memory_jobs
    set status = 'retry',
        attempts = greatest(attempts - 1, 0),
        locked_at = null,
        next_attempt_at = now(),
        last_error = 'admin_retry: ' || coalesce(last_error, ''),
        updated_at = now()
    where id = p_job_id
      and status in ('failed', 'permanently_failed');
  if not found then
    raise exception 'Job % is not in a failed state', p_job_id using errcode = 'P0001';
  end if;
end $$;

revoke all on function public.retry_failed_memory_job(uuid) from public, anon, authenticated;
grant execute on function public.retry_failed_memory_job(uuid) to service_role;

notify pgrst, 'reload schema';
