create function public.commit_story_chapter_split(
  p_story_id uuid, p_id uuid, p_sequence integer, p_content text, p_prompt text,
  p_request_ids uuid[], p_instruction_state jsonb, p_review_status text, p_model text, p_cloud_revision bigint,
  p_next_id uuid, p_next_content text, p_next_state jsonb, p_device_id text
)
returns table(id uuid, sequence integer, content text, review_status text)
language plpgsql security definer set search_path = '' as $$
begin
  if p_next_id is null or p_next_id = p_id or p_sequence >= 1000000
    or p_next_content is null or p_next_content !~ '[^[:space:]]' or char_length(p_next_content) > 50000
    or p_device_id is null or char_length(p_device_id) not between 1 and 200 then
    raise exception 'invalid split draft' using errcode = '22023';
  end if;

  return query select * from public.commit_reviewed_story_segment(
    p_story_id, p_id, p_sequence, p_content, p_prompt, p_request_ids,
    p_instruction_state, p_review_status, p_model, p_cloud_revision
  );
  -- The commit RPC holds the story and draft locks for this transaction.
  delete from public.story_drafts as draft where draft.story_id = p_story_id and draft.id = p_id;
  insert into public.story_drafts (id, story_id, sequence, prompt, content, device_id, instruction_state)
    values (p_next_id, p_story_id, p_sequence + 1, '', p_next_content, p_device_id, coalesce(p_next_state, '{}'::jsonb));
end $$;

revoke all on function public.commit_story_chapter_split(uuid,uuid,integer,text,text,uuid[],jsonb,text,text,bigint,uuid,text,jsonb,text) from public, anon;
grant execute on function public.commit_story_chapter_split(uuid,uuid,integer,text,text,uuid[],jsonb,text,text,bigint,uuid,text,jsonb,text) to authenticated;

notify pgrst, 'reload schema';
