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
    where status='running' and locked_at < now()-interval '10 minutes';
  select j.id into picked from public.memory_jobs j
    where j.status in ('queued','retry') and j.next_attempt_at<=now() and j.attempts<5
      and j.sequence = (select s.last_memory_sequence + 1 from public.stories s where s.id=j.story_id)
      and not exists(select 1 from public.memory_jobs earlier where earlier.story_id=j.story_id and earlier.sequence<j.sequence and earlier.status<>'succeeded')
    order by j.created_at for update skip locked limit 1;
  if picked is null then return; end if;
  return query update public.memory_jobs set status='running',attempts=attempts+1,locked_at=now(),updated_at=now() where id=picked returning *;
end $$;
