-- Record the exact prior text in the same transaction as every content update.
create table public.story_segment_versions (
  id uuid primary key default gen_random_uuid(),
  story_id uuid not null references public.stories(id) on delete cascade,
  segment_id uuid not null references public.story_segments(id) on delete cascade,
  sequence integer not null,
  content text not null,
  created_at timestamptz not null default now()
);
create index story_segment_versions_lookup on public.story_segment_versions(segment_id, created_at desc);
alter table public.story_segment_versions enable row level security;
create policy "owners read chapter versions" on public.story_segment_versions for select to authenticated
  using (exists (select 1 from public.stories s where s.id = story_id and s.user_id = auth.uid()));
grant select on public.story_segment_versions to authenticated;
create function public.archive_story_segment_version() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.content is distinct from new.content then
    insert into public.story_segment_versions(story_id, segment_id, sequence, content)
      values (old.story_id, old.id, old.sequence, old.content);
  end if;
  return new;
end $$;
revoke all on function public.archive_story_segment_version() from public, anon, authenticated;
create trigger archive_story_segment_before_update before update of content on public.story_segments
for each row execute function public.archive_story_segment_version();
