-- Unified AI access guard: a user can call AI routes only after the account is
-- activated (wallet exists) and the adult terms are accepted. These helpers are
-- read-only and intentionally restricted to the service role used by routes.
create function public.ai_account_activated(p_user_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.user_balances b where b.user_id = p_user_id);
$$;
revoke all on function public.ai_account_activated(uuid) from public, anon, authenticated;
grant execute on function public.ai_account_activated(uuid) to service_role;

create function public.ai_terms_accepted(p_user_id uuid, p_terms_version text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.adult_terms_acceptances a
    where a.user_id = p_user_id and a.terms_version = p_terms_version
  );
$$;
revoke all on function public.ai_terms_accepted(uuid, text) from public, anon, authenticated;
grant execute on function public.ai_terms_accepted(uuid, text) to service_role;

-- Token budget is a coarse global spend fuse for generation traffic. Judge and
-- summary calls are not yet token-accounted, so the request cap below remains
-- the primary protection for those routes.
create function public.ai_token_usage_since(p_hours integer)
returns bigint language sql stable security definer set search_path = '' as $$
  select coalesce(sum(coalesce(d.prompt_tokens, 0) + coalesce(d.completion_tokens, 0)), 0)::bigint
  from public.generation_diagnostics d
  where d.event = 'model_end'
    and d.model is not null
    and d.recorded_at >= now() - make_interval(hours => greatest(1, least(p_hours, 168)));
$$;
revoke all on function public.ai_token_usage_since(integer) from public, anon, authenticated;
grant execute on function public.ai_token_usage_since(integer) to service_role;

notify pgrst, 'reload schema';
