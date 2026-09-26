begin;
select plan(12);

select ok(not has_column_privilege('authenticated', 'public.stories', 'settings', 'UPDATE'), 'owner cannot forge serial state');
select ok(not has_column_privilege('authenticated', 'public.stories', 'last_memory_sequence', 'UPDATE'), 'owner cannot forge memory progress');
select ok(has_column_privilege('authenticated', 'public.stories', 'is_public', 'UPDATE'), 'owner retains share control');
select ok(not has_table_privilege('authenticated', 'public.story_segments', 'UPDATE'), 'owner cannot bypass reviewed replacement');
select ok(not has_table_privilege('authenticated', 'public.story_segments', 'DELETE'), 'owner cannot remove reviewed chapters directly');

select ok(exists(select 1 from pg_trigger where tgrelid = 'public.story_segments'::regclass and tgname = 'guard_reviewed_segment_before_insert' and not tgisinternal), 'chapter insert review trigger exists');
select ok(exists(select 1 from pg_trigger where tgrelid = 'public.story_segments'::regclass and tgname = 'hide_share_after_segment_write' and not tgisinternal), 'chapter write hides public sharing');
select ok(exists(select 1 from pg_trigger where tgrelid = 'public.stories'::regclass and tgname = 'guard_serial_story_publication_before_update' and not tgisinternal), 'publishing rechecks memory');
select ok(exists(select 1 from pg_trigger where tgrelid = 'public.lore_cards'::regclass and tgname = 'guard_continuity_lore_card_before_write' and not tgisinternal), 'continuity card is protected');

select ok(has_function_privilege('service_role', 'public.import_private_serial_trial(uuid,text,text,jsonb,jsonb,jsonb)', 'EXECUTE'), 'service role may import approved private trial');
select ok(not has_function_privilege('authenticated', 'public.import_private_serial_trial(uuid,text,text,jsonb,jsonb,jsonb)', 'EXECUTE'), 'owner cannot call import RPC directly');
select ok(has_function_privilege('authenticated', 'public.queue_legacy_serial_rebuild(uuid,jsonb)', 'EXECUTE'), 'owner may queue legacy rebuild');

select * from finish();
rollback;
