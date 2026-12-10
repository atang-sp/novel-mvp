create table public.generation_outputs (
  request_id uuid primary key references public.generation_requests(id) on delete cascade,
  story_id uuid not null references public.stories(id) on delete cascade,
  content text not null check (char_length(content) between 1 and 50000),
  complete boolean not null default false,
  updated_at timestamptz not null default now()
);
create index generation_outputs_expiry on public.generation_outputs(updated_at);
create index generation_outputs_story on public.generation_outputs(story_id);
alter table public.generation_outputs enable row level security;
revoke all on public.generation_outputs from public, anon, authenticated, service_role;

-- Commit the first recoverable text in the same transaction as the billing marker.
create function public.confirm_generation_prose(p_request_id uuid, p_output text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare confirmation jsonb; output_story_id uuid;
begin
  select s.id into output_story_id
  from public.generation_requests r join public.stories s on s.id = r.story_id and s.user_id = r.user_id
  where r.id = p_request_id for key share of s;
  if not found then return jsonb_build_object('confirmed', false); end if;
  confirmation := public.confirm_generation_prose(p_request_id);
  if (confirmation ->> 'confirmed')::boolean then
    insert into public.generation_outputs(request_id, story_id, content)
      values (p_request_id, output_story_id, p_output)
      on conflict (request_id) do nothing;
  end if;
  return confirmation;
end $$;

-- The ledger and the longest accepted output become visible together.
create function public.settle_cancellable_generation(p_request_id uuid, p_error_code text, p_output text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare settlement jsonb;
begin
  settlement := public.settle_cancellable_generation(p_request_id, p_error_code);
  if settlement ->> 'ledgerStatus' = 'succeeded' then
    update public.generation_outputs o
      set content = p_output,
        complete = coalesce(p_error_code = 'finish:stop' and settlement ->> 'cancelRequestedAt' is null, false),
        updated_at = now()
      where o.request_id = p_request_id and not o.complete and char_length(p_output) >= char_length(o.content);
  end if;
  return settlement;
end $$;

create function public.read_story_generation_output(p_story_id uuid, p_request_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('content', o.content, 'complete', o.complete)
  from public.generation_outputs o
  join public.generation_requests r on r.id = o.request_id and r.story_id = o.story_id
  join public.stories s on s.id = o.story_id and s.user_id = r.user_id
  where s.id = p_story_id and s.user_id = auth.uid() and r.id = p_request_id
    and r.kind = 'chapter' and r.status = 'succeeded' and o.updated_at > now() - interval '7 days';
$$;

create function public.cleanup_generation_outputs()
returns void language sql set search_path = '' as $$
  delete from public.generation_outputs where updated_at <= now() - interval '7 days';
$$;

revoke all on function public.confirm_generation_prose(uuid, text), public.settle_cancellable_generation(uuid, text, text),
  public.read_story_generation_output(uuid, uuid), public.cleanup_generation_outputs() from public, anon, authenticated, service_role;
grant execute on function public.confirm_generation_prose(uuid, text), public.settle_cancellable_generation(uuid, text, text) to service_role;
grant execute on function public.read_story_generation_output(uuid, uuid) to authenticated;
select cron.schedule('cleanup-generation-outputs-daily', '40 3 * * *', 'select public.cleanup_generation_outputs();');
notify pgrst, 'reload schema';
