-- Run after 20260926117000_backfill_paragraph_summaries.sql and before the
-- updated memory worker is deployed. Both counts must be zero.
with expected as (
  select segment.story_id, segment.sequence,
    hash.paragraph_hash
  from public.story_segments segment
  join public.stories story on story.id = segment.story_id and segment.sequence <= story.last_memory_sequence
  cross join lateral public.story_paragraph_hashes(segment.content) hash
), missing as (
  select count(*) as total from (select distinct * from expected except select * from public.story_paragraph_summaries) items
), unexpected as (
  select count(*) as total from (select * from public.story_paragraph_summaries except select distinct * from expected) items
)
select missing.total as missing_summaries, unexpected.total as unexpected_summaries from missing cross join unexpected;
