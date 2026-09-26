-- A newly saved or edited chapter must not appear on a public share link
-- before its continuity memory has been committed and the owner republishes.
create or replace function public.hide_story_share_on_segment_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.stories
    set is_public = false, updated_at = now()
    where id = new.story_id and is_public = true;
  return new;
end
$$;

create trigger hide_share_after_segment_write
  after insert or update of content on public.story_segments
  for each row execute function public.hide_story_share_on_segment_write();

revoke execute on function public.hide_story_share_on_segment_write() from public, anon, authenticated;
