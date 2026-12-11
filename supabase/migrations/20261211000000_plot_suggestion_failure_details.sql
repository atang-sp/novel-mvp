alter table public.plot_suggestions add column failure jsonb;

create function public.claim_plot_suggestion_with_failure(p_segment_id uuid, p_user_id uuid, p_retry_failed boolean)
returns table(state text, token uuid, suggestions jsonb, failure jsonb)
language plpgsql security definer set search_path = '' as $$
declare claimed record;
begin
  select * into claimed from public.claim_plot_suggestion(p_segment_id, p_user_id, p_retry_failed);
  -- Re-read after the claim has locked the row, including when it waited for a concurrent settlement.
  return query select claimed.state, claimed.token, claimed.suggestions,
    case when claimed.state = 'failed' then (
      select stored.failure from public.plot_suggestions stored where stored.segment_id = p_segment_id and stored.user_id = p_user_id
    ) end;
end;
$$;

create function public.finish_plot_suggestion(
  p_segment_id uuid, p_user_id uuid, p_token uuid, p_suggestions jsonb, p_success boolean, p_failure jsonb
)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if p_success and (p_suggestions is null or jsonb_typeof(p_suggestions) <> 'array'
      or jsonb_array_length(p_suggestions) not between 1 and 3) then
    raise exception 'invalid suggestions' using errcode = '22023';
  end if;
  update public.plot_suggestions
    set status = case when p_success then 'complete' else 'failed' end,
        suggestions = case when p_success then p_suggestions else '[]'::jsonb end,
        failure = case when p_success then null else p_failure end,
        claimed_at = null, claim_token = null
    where segment_id = p_segment_id and user_id = p_user_id and status = 'generating' and claim_token = p_token;
  return found;
end $$;

-- Requests completing on the previous application build still clear any earlier failure metadata.
create or replace function public.finish_plot_suggestion(
  p_segment_id uuid, p_user_id uuid, p_token uuid, p_suggestions jsonb, p_success boolean
)
returns boolean language sql security definer set search_path = '' as $$
  select public.finish_plot_suggestion(p_segment_id, p_user_id, p_token, p_suggestions, p_success, null);
$$;

revoke all on function public.claim_plot_suggestion_with_failure(uuid, uuid, boolean),
  public.finish_plot_suggestion(uuid, uuid, uuid, jsonb, boolean, jsonb) from public, anon, authenticated;
grant execute on function public.claim_plot_suggestion_with_failure(uuid, uuid, boolean),
  public.finish_plot_suggestion(uuid, uuid, uuid, jsonb, boolean, jsonb) to service_role;

notify pgrst, 'reload schema';
