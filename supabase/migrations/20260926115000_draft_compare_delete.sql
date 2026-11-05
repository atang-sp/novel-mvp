drop function if exists public.delete_story_draft(uuid);

create function public.delete_story_draft(p_story_id uuid, p_id uuid, p_revision bigint)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_deleted uuid;
begin
  if auth.uid() is null or not exists (
    select 1 from public.stories where id = p_story_id and user_id = auth.uid()
  ) then raise exception 'story not found' using errcode = '42501'; end if;
  if p_id is null or p_revision is null or p_revision < 1 then raise exception 'invalid draft version' using errcode = '22023'; end if;
  delete from public.story_drafts where story_id = p_story_id and id = p_id and revision = p_revision
    returning id into v_deleted;
  return v_deleted is not null;
end $$;
revoke all on function public.delete_story_draft(uuid,uuid,bigint) from public, anon;
grant execute on function public.delete_story_draft(uuid,uuid,bigint) to authenticated;
notify pgrst, 'reload schema';
