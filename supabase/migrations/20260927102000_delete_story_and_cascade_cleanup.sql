-- Allow generation records to outlive a deleted story so immutable credit ledgers stay consistent.
alter table public.generation_requests alter column story_id drop not null;
alter table public.generation_requests drop constraint generation_requests_story_id_fkey;
alter table public.generation_requests add constraint generation_requests_story_id_fkey foreign key (story_id) references public.stories(id) on delete set null;

alter table public.generation_batches alter column story_id drop not null;
alter table public.generation_batches drop constraint generation_batches_story_id_fkey;
alter table public.generation_batches add constraint generation_batches_story_id_fkey foreign key (story_id) references public.stories(id) on delete set null;

-- Atomic story deletion with ownership check, disassociating generation ledger references and bypassing lore guard trigger.
create or replace function public.delete_story(p_story_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'login required' using errcode = '42501';
  end if;
  if not exists(select 1 from public.stories where id = p_story_id and user_id = v_uid) then
    raise exception 'story not found or not owned' using errcode = '42501';
  end if;

  perform pg_catalog.set_config('app.serial_maintenance', 'on', true);

  update public.generation_requests set story_id = null where story_id = p_story_id;
  update public.generation_batches set story_id = null where story_id = p_story_id;

  delete from public.stories where id = p_story_id and user_id = v_uid;
  return true;
end;
$$;

revoke execute on function public.delete_story(uuid) from public, anon;
grant execute on function public.delete_story(uuid) to authenticated;
