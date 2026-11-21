alter table public.stories
  add column review_preferences text not null default ''
    check (char_length(review_preferences) <= 4000),
  add column review_preferences_version bigint not null default 0;

grant update (review_preferences) on public.stories to authenticated;

create or replace function public.invalidate_story_reviews()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.review_preferences is distinct from old.review_preferences then
    new.review_preferences_version := old.review_preferences_version + 1;
  end if;
  if new.premise is distinct from old.premise or new.settings is distinct from old.settings
     or new.last_memory_sequence is distinct from old.last_memory_sequence
     or new.review_preferences is distinct from old.review_preferences then
    new.review_context_version := old.review_context_version + 1;
    delete from public.story_review_receipts where story_id = new.id;
  end if;
  return new;
end $$;

drop trigger invalidate_story_reviews_before_update on public.stories;
create trigger invalidate_story_reviews_before_update
  before update of premise, settings, last_memory_sequence, review_preferences on public.stories
  for each row execute function public.invalidate_story_reviews();

notify pgrst, 'reload schema';
