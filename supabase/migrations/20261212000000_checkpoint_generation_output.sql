create function public.checkpoint_generation_output(p_request_id uuid, p_output text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  -- Lock the request first, in the same order as settlement. A late write cannot change a settled result.
  perform 1 from public.generation_requests r
  where r.id = p_request_id and r.kind = 'chapter' and r.status = 'running'
  for update;
  if not found then return false; end if;

  update public.generation_outputs o
  set content = p_output, updated_at = now()
  where o.request_id = p_request_id and not o.complete
    and char_length(p_output) > char_length(o.content) and starts_with(p_output, o.content);
  return found;
end $$;

create or replace function public.read_story_generation_output(p_story_id uuid, p_request_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('content', o.content, 'complete', o.complete)
  from public.generation_outputs o
  join public.generation_requests r on r.id = o.request_id and r.story_id = o.story_id
  join public.stories s on s.id = o.story_id and s.user_id = r.user_id
  where s.id = p_story_id and s.user_id = auth.uid() and r.id = p_request_id
    and r.kind = 'chapter' and r.status in ('running', 'succeeded') and o.updated_at > now() - interval '7 days';
$$;

revoke all on function public.checkpoint_generation_output(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.checkpoint_generation_output(uuid, text) to service_role;
notify pgrst, 'reload schema';
