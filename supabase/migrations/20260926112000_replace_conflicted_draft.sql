create or replace function public.replace_conflicted_story_draft(
  p_story_id uuid,p_expected_cloud_id uuid,p_expected_revision bigint,
  p_id uuid,p_sequence integer,p_prompt text,p_content text,p_device_id text
)
returns table(saved boolean, conflict boolean, id uuid, sequence integer, prompt text, content text, revision bigint, device_id text, updated_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare uid uuid:=auth.uid(); current public.story_drafts%rowtype;
begin
  if uid is null or not exists(select 1 from public.stories where public.stories.id=p_story_id and user_id=uid) then raise exception 'story not found' using errcode='42501'; end if;
  if p_expected_cloud_id is null or p_expected_revision<1 or p_id is null or p_sequence<1 or
     p_prompt is null or char_length(p_prompt)>4000 or p_content is null or char_length(p_content)>50000 or
     p_device_id is null or char_length(p_device_id) not between 1 and 200 then
    raise exception 'invalid draft' using errcode='22023';
  end if;
  select * into current from public.story_drafts d where d.story_id=p_story_id for update;
  if not found then
    return query select false,true,null::uuid,null::integer,null::text,null::text,null::bigint,null::text,null::timestamptz; return;
  end if;
  if current.id <> p_expected_cloud_id or current.revision <> p_expected_revision then
    return query select false,true,current.id,current.sequence,current.prompt,current.content,current.revision,current.device_id,current.updated_at; return;
  end if;
  update public.story_drafts d set id=p_id,sequence=p_sequence,prompt=p_prompt,content=p_content,
      device_id=p_device_id,revision=d.revision+1,updated_at=now()
    where d.story_id=p_story_id returning * into current;
  return query select true,false,current.id,current.sequence,current.prompt,current.content,current.revision,current.device_id,current.updated_at;
end $$;
revoke all on function public.replace_conflicted_story_draft(uuid,uuid,bigint,uuid,integer,text,text,text) from public, anon;
grant execute on function public.replace_conflicted_story_draft(uuid,uuid,bigint,uuid,integer,text,text,text) to authenticated;
notify pgrst, 'reload schema';
