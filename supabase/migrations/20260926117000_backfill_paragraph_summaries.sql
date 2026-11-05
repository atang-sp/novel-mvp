-- Backfill every chapter whose memory commit has already succeeded. Run after the
-- schema migration and verify the counts before deploying the paged worker.
insert into public.story_paragraph_summaries(story_id, sequence, paragraph_hash)
select segment.story_id, segment.sequence,
  pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(trim(paragraph), 'UTF8')), 'hex')
from public.story_segments segment
join public.stories story on story.id = segment.story_id and segment.sequence <= story.last_memory_sequence
cross join lateral regexp_split_to_table(segment.content, chr(10) || '[[:space:]]*' || chr(10)) paragraph
where char_length(trim(paragraph)) >= 45
on conflict do nothing;
