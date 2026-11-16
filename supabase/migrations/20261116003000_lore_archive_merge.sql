alter table public.lore_cards add column archived boolean not null default false;

create function public.merge_lore_cards(p_source uuid, p_target uuid) returns void
language plpgsql security invoker set search_path = '' as $$
declare s public.lore_cards; t public.lore_cards;
begin
  if p_source = p_target then raise exception 'Choose different cards'; end if;
  select * into s from public.lore_cards where id = p_source for update;
  select * into t from public.lore_cards where id = p_target for update;
  if s.id is null or t.id is null or s.story_id <> t.story_id or s.name = '全书连续性档案' or t.name = '全书连续性档案' then
    raise exception 'Cards unavailable';
  end if;
  update public.lore_cards set
    aliases = array(select distinct x from unnest(t.aliases || s.aliases || array[s.name]) x where x <> t.name and x <> ''),
    content = case when t.content = s.content then t.content else t.content || E'\n\n' || s.content end,
    pinned = t.pinned or s.pinned, entity_state = jsonb_build_object('source', 'user-edited'), updated_at = now()
    where id = t.id;
  update public.lore_cards set archived = true, entity_state = jsonb_build_object('source', 'user-edited'), updated_at = now() where id = s.id;
end $$;
revoke all on function public.merge_lore_cards(uuid, uuid) from public, anon;
grant execute on function public.merge_lore_cards(uuid, uuid) to authenticated;
