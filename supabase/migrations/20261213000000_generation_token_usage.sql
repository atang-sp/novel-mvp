-- Token usage is attributed on the model_end event row; token counts may stay null
-- when the provider returns no usage. Other events keep null usage columns.
alter table public.generation_diagnostics
  add column model text,
  add column prompt_tokens integer,
  add column completion_tokens integer,
  add column cached_tokens integer;

alter table public.generation_diagnostics
  add constraint generation_diagnostics_model_check
    check (model is null or model ~ '^[A-Za-z0-9._:-]{1,64}$'),
  add constraint generation_diagnostics_prompt_tokens_check
    check (prompt_tokens is null or prompt_tokens >= 0),
  add constraint generation_diagnostics_completion_tokens_check
    check (completion_tokens is null or completion_tokens >= 0),
  add constraint generation_diagnostics_cached_tokens_check
    check (cached_tokens is null or cached_tokens >= 0);

create index generation_diagnostics_story_usage
  on public.generation_diagnostics(story_id)
  where model is not null;

-- New RPC rather than replacing record_generation_diagnostic, which would create
-- an overload and make service_role RPC resolution ambiguous.
create function public.record_generation_usage(
  p_request_id uuid,
  p_model text,
  p_prompt_tokens integer,
  p_completion_tokens integer,
  p_cached_tokens integer
) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if p_model is null or p_model !~ '^[A-Za-z0-9._:-]{1,64}$'
    or coalesce(p_prompt_tokens, 0) < 0
    or coalesce(p_completion_tokens, 0) < 0
    or coalesce(p_cached_tokens, 0) < 0 then
    return false;
  end if;
  update public.generation_diagnostics
    set model = p_model,
        prompt_tokens = p_prompt_tokens,
        completion_tokens = p_completion_tokens,
        cached_tokens = p_cached_tokens
    where request_id = p_request_id and event = 'model_end';
  return found;
end $$;
revoke all on function public.record_generation_usage(uuid, text, integer, integer, integer)
  from public, anon, authenticated;
grant execute on function public.record_generation_usage(uuid, text, integer, integer, integer)
  to service_role;

create view public.story_token_usage
with (security_invoker = true) as
select
  usage.story_id,
  sum(usage.prompt_tokens)::bigint as prompt_tokens,
  sum(usage.completion_tokens)::bigint as completion_tokens,
  sum(usage.cached_tokens)::bigint as cached_tokens,
  sum(usage.requests)::bigint as requests,
  jsonb_object_agg(usage.model, jsonb_build_object(
    'requests', usage.requests,
    'prompt_tokens', usage.prompt_tokens,
    'completion_tokens', usage.completion_tokens,
    'cached_tokens', usage.cached_tokens
  )) as models
from (
  select story_id, model,
    count(*)::bigint as requests,
    coalesce(sum(prompt_tokens), 0)::bigint as prompt_tokens,
    coalesce(sum(completion_tokens), 0)::bigint as completion_tokens,
    coalesce(sum(cached_tokens), 0)::bigint as cached_tokens
  from public.generation_diagnostics
  where model is not null
  group by story_id, model
) usage
group by usage.story_id;

revoke all on public.story_token_usage from public, anon, authenticated;
grant select on public.story_token_usage to service_role;

notify pgrst, 'reload schema';
