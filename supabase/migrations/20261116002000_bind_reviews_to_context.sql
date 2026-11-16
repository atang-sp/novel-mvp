-- A matching chapter hash alone is insufficient when its premise/lore changes.
create function public.invalidate_story_reviews()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.premise is distinct from old.premise or new.settings is distinct from old.settings
     or new.last_memory_sequence is distinct from old.last_memory_sequence then
    new.review_context_version := old.review_context_version + 1;
    delete from public.story_review_receipts where story_id = new.id;
  end if;
  return new;
end $$;
create trigger invalidate_story_reviews_before_update
  before update of premise, settings, last_memory_sequence on public.stories
  for each row execute function public.invalidate_story_reviews();

create function public.invalidate_lore_reviews()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_story_id uuid := case when tg_op = 'DELETE' then old.story_id else new.story_id end;
begin
  update public.stories set review_context_version = review_context_version + 1 where id = v_story_id;
  delete from public.story_review_receipts where story_id = v_story_id;
  return null;
end $$;
create trigger invalidate_lore_reviews_after_write
  after insert or update or delete on public.lore_cards
  for each row execute function public.invalidate_lore_reviews();

-- Context may change while the model is reviewing. Check and issue atomically.
create function public.issue_story_review_receipt(
  p_story_id uuid, p_user_id uuid, p_sequence integer, p_content_hash text,
  p_reviewed_memory_sequence integer, p_context_version bigint
)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.stories where id = p_story_id and user_id = p_user_id
    and review_context_version = p_context_version for update;
  if not found then return false; end if;
  insert into public.story_review_receipts(story_id, user_id, sequence, content_hash, reviewed_memory_sequence)
    values(p_story_id, p_user_id, p_sequence, p_content_hash, p_reviewed_memory_sequence)
    on conflict(story_id, sequence, content_hash) do update
      set reviewed_memory_sequence = excluded.reviewed_memory_sequence, created_at = now();
  return true;
end $$;

revoke all on function public.invalidate_story_reviews(), public.invalidate_lore_reviews() from public, anon, authenticated;
revoke all on function public.issue_story_review_receipt(uuid,uuid,integer,text,integer,bigint) from public, anon, authenticated;
grant execute on function public.issue_story_review_receipt(uuid,uuid,integer,text,integer,bigint) to service_role;
-- Old receipts do not establish which context was reviewed.
delete from public.story_review_receipts;
notify pgrst, 'reload schema';
