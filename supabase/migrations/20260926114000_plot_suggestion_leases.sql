alter table public.plot_suggestions add column status text not null default 'complete'
  check (status in ('generating','complete','failed'));
alter table public.plot_suggestions add column claimed_at timestamptz;
alter table public.plot_suggestions add column claim_token uuid;
update public.plot_suggestions set status='generating', claimed_at=created_at - interval '2 minutes', claim_token=gen_random_uuid()
  where jsonb_array_length(suggestions)=0;

create or replace function public.claim_plot_suggestion(p_segment_id uuid,p_user_id uuid,p_retry_failed boolean default false)
returns table(state text, token uuid, suggestions jsonb)
language plpgsql security definer set search_path = '' as $$
declare current public.plot_suggestions%rowtype; v_token uuid;
begin
  if not exists(select 1 from public.story_segments segment join public.stories story on story.id=segment.story_id
      where segment.id=p_segment_id and story.user_id=p_user_id) then
    raise exception 'segment not owned' using errcode='42501';
  end if;
  v_token := gen_random_uuid();
  insert into public.plot_suggestions(segment_id,user_id,suggestions,status,claimed_at,claim_token)
    values(p_segment_id,p_user_id,'[]'::jsonb,'generating',now(),v_token)
    on conflict (segment_id) do nothing;
  if found then return query select 'claimed'::text,v_token,'[]'::jsonb; return; end if;
  select * into current from public.plot_suggestions where segment_id=p_segment_id for update;
  if current.user_id<>p_user_id then raise exception 'suggestion owner mismatch' using errcode='42501'; end if;
  if current.status='complete' then return query select 'complete'::text,null::uuid,current.suggestions; return; end if;
  if current.status='failed' and not p_retry_failed then return query select 'failed'::text,null::uuid,'[]'::jsonb; return; end if;
  if current.status='failed' or current.claimed_at is null or current.claimed_at < now()-interval '75 seconds' then
    update public.plot_suggestions set status='generating',suggestions='[]'::jsonb,claimed_at=now(),claim_token=v_token
      where segment_id=p_segment_id;
    return query select 'claimed'::text,v_token,'[]'::jsonb; return;
  end if;
  return query select 'generating'::text,null::uuid,'[]'::jsonb;
end $$;

create or replace function public.finish_plot_suggestion(p_segment_id uuid,p_user_id uuid,p_token uuid,p_suggestions jsonb,p_success boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if p_success and (p_suggestions is null or jsonb_typeof(p_suggestions)<>'array' or jsonb_array_length(p_suggestions)<>3) then
    raise exception 'invalid suggestions' using errcode='22023';
  end if;
  update public.plot_suggestions set status=case when p_success then 'complete' else 'failed' end,
    suggestions=case when p_success then p_suggestions else '[]'::jsonb end,
    claimed_at=null,claim_token=null
    where segment_id=p_segment_id and user_id=p_user_id and status='generating' and claim_token=p_token;
  return found;
end $$;
revoke all on function public.claim_plot_suggestion(uuid,uuid,boolean), public.finish_plot_suggestion(uuid,uuid,uuid,jsonb,boolean) from public, anon, authenticated;
grant execute on function public.claim_plot_suggestion(uuid,uuid,boolean), public.finish_plot_suggestion(uuid,uuid,uuid,jsonb,boolean) to service_role;
notify pgrst, 'reload schema';
