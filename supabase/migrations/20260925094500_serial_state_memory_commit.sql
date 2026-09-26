-- The memory worker commits the special continuity card in commit_memory_job.
-- Keep the story-level generation context in the same database transaction.
create or replace function public.sync_serial_state_from_lore_card()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.name = '全书连续性档案' and new.category = 'rule' then
    if new.entity_state->>'version' <> '1' then
      raise exception 'invalid serial state version' using errcode = 'P0001';
    end if;
    update public.stories
      set settings = jsonb_set(settings, '{serialState}', new.entity_state, true),
          updated_at = now()
      where id = new.story_id;
  end if;
  return new;
end
$$;

create trigger sync_serial_state_after_lore_card
after insert or update of entity_state on public.lore_cards
for each row execute function public.sync_serial_state_from_lore_card();

revoke execute on function public.sync_serial_state_from_lore_card() from public, anon, authenticated;
