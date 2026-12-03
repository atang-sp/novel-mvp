-- Keep the blocking predicates in sync with reserve_generation and reserve_generation_batch.
-- A single statement reads both ledgers at the same snapshot.
create function public.story_generation_status(p_story_id uuid, p_request_id uuid default null)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'active', (
      select to_jsonb(blocker) from (
        select r.id, 'chapter' as kind, r.status, r.reserved_at as "startedAt"
        from public.generation_requests r
        where r.story_id = s.id and r.user_id = s.user_id and r.kind = 'chapter'
          and r.status in ('reserved', 'running', 'refund_pending')
          and r.reserved_at > now() - interval '10 minutes'
        union all
        select b.id, 'batch', b.status, b.created_at
        from public.generation_batches b
        where b.story_id = s.id and b.user_id = s.user_id
          and b.status in ('reserved', 'running') and b.created_at > now() - interval '10 minutes'
      ) blocker order by blocker."startedAt" desc, blocker.id limit 1
    ),
    'attempt', (
      select jsonb_build_object('id', r.id, 'status', r.status)
      from public.generation_requests r
      where r.id = p_request_id and r.story_id = s.id and r.user_id = s.user_id
    )
  )
  from public.stories s where s.id = p_story_id and s.user_id = (select auth.uid());
$$;
revoke all on function public.story_generation_status(uuid, uuid) from public, anon, authenticated;
grant execute on function public.story_generation_status(uuid, uuid) to authenticated;

create table public.generation_diagnostics (
  request_id uuid not null,
  story_id uuid not null references public.stories(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  event text not null check (event in (
    'server_received', 'preflight_rejected', 'first_prose', 'model_end', 'settlement',
    'browser_finished', 'browser_error', 'browser_disconnected', 'browser_stopped', 'browser_left'
  )),
  observed_at timestamptz not null,
  recorded_at timestamptz not null default now(),
  http_status integer check (http_status between 100 and 599),
  code text check (code ~ '^[A-Za-z0-9_:-]{1,64}$'),
  outcome text check (outcome ~ '^[A-Za-z0-9_:-]{1,64}$'),
  elapsed_ms integer check (elapsed_ms >= 0),
  primary key (request_id, event)
);
create index generation_diagnostics_retention on public.generation_diagnostics(recorded_at);
alter table public.generation_diagnostics enable row level security;
revoke all on public.generation_diagnostics from public, anon, authenticated;
grant select on public.generation_diagnostics to service_role;

create function public.record_generation_diagnostic(
  p_request_id uuid, p_story_id uuid, p_user_id uuid, p_event text,
  p_observed_at timestamptz, p_http_status integer, p_code text, p_outcome text, p_elapsed_ms integer
) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.stories s where s.id = p_story_id and s.user_id = p_user_id) then
    return false;
  end if;
  -- Serialize the first association and all its events by request UUID.
  perform pg_advisory_xact_lock(hashtextextended(p_request_id::text, 0));
  if exists (select 1 from public.generation_requests r where r.id = p_request_id
      and (r.story_id is distinct from p_story_id or r.user_id is distinct from p_user_id))
    or exists (select 1 from public.generation_diagnostics d where d.request_id = p_request_id
      and (d.story_id <> p_story_id or d.user_id <> p_user_id)) then
    return false;
  end if;
  if left(p_event, 8) = 'browser_' then
    -- A preflight reject can leave a receipt without any ledger entry.
    if not exists (select 1 from public.generation_diagnostics d where d.request_id = p_request_id
      and d.story_id = p_story_id and d.user_id = p_user_id and d.event in ('server_received', 'preflight_rejected'))
      and not exists (select 1 from public.generation_requests r where r.id = p_request_id
        and r.story_id = p_story_id and r.user_id = p_user_id) then
      return false;
    end if;
  end if;
  insert into public.generation_diagnostics (request_id, story_id, user_id, event, observed_at, http_status, code, outcome, elapsed_ms)
    values (p_request_id, p_story_id, p_user_id, p_event, p_observed_at, p_http_status, p_code, p_outcome, p_elapsed_ms)
    on conflict do nothing;
  return true;
end $$;
revoke all on function public.record_generation_diagnostic(uuid, uuid, uuid, text, timestamptz, integer, text, text, integer)
  from public, anon, authenticated;
grant execute on function public.record_generation_diagnostic(uuid, uuid, uuid, text, timestamptz, integer, text, text, integer)
  to service_role;

create function public.cleanup_generation_diagnostics()
returns void language sql set search_path = '' as $$
  delete from public.generation_diagnostics where recorded_at < now() - interval '14 days';
$$;
revoke all on function public.cleanup_generation_diagnostics() from public, anon, authenticated;

select cron.schedule('cleanup-generation-diagnostics-daily', '35 3 * * *', 'select public.cleanup_generation_diagnostics();');

notify pgrst, 'reload schema';
