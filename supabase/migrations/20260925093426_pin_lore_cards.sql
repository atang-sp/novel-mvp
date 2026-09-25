alter table public.lore_cards
  add column pinned boolean not null default false;

comment on column public.lore_cards.pinned is
  'Inject this card into chapter generation regardless of keyword matches.';

create or replace function public.replace_story_segment(
  p_story_id uuid, p_segment_id uuid, p_expected_content text, p_new_content text
)
returns table(segment_id uuid, updated_content text, segment_sequence integer)
language plpgsql security definer set search_path = '' as $$
declare v_content text;
begin
  if auth.uid() is null or not exists (
    select 1 from public.stories where id = p_story_id and user_id = auth.uid()
  ) then
    raise exception 'story not found' using errcode = '42501';
  end if;
  if p_new_content is null or char_length(p_new_content) < 1 or char_length(p_new_content) > 50000
     or p_expected_content is null or char_length(p_expected_content) > 50000 then
    raise exception 'invalid chapter content' using errcode = '22023';
  end if;
  select s.content into v_content from public.story_segments s
    where s.id = p_segment_id and s.story_id = p_story_id for update;
  if not found then raise exception 'chapter not found' using errcode = 'P0002'; end if;
  if v_content <> p_expected_content then raise exception 'chapter changed' using errcode = 'P0001'; end if;
  return query update public.story_segments s set content = p_new_content
    where s.id = p_segment_id and s.story_id = p_story_id
    returning s.id, s.content, s.sequence;
  delete from public.plot_suggestions where segment_id = p_segment_id;
  update public.stories set updated_at = now() where id = p_story_id;
end $$;

revoke all on function public.replace_story_segment(uuid,uuid,text,text) from public, anon;
grant execute on function public.replace_story_segment(uuid,uuid,text,text) to authenticated;
