-- Only service_role may access device-bound, short-lived authorization transactions.
create table public.mobile_forum_flows (
  id uuid primary key default gen_random_uuid(),
  challenge text not null check (challenge ~ '^[a-f0-9]{64}$'),
  nonce_hash text unique,
  code_hash text unique,
  user_id uuid references auth.users(id) on delete cascade,
  binding_email text,
  external_id text,
  username text,
  expires_at timestamptz not null default now() + interval '10 minutes',
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.mobile_forum_flows enable row level security;
revoke all on public.mobile_forum_flows from public, anon, authenticated;
grant all on public.mobile_forum_flows to service_role;

-- Binding and consumption must commit together; a racing request cannot rebind.
create function public.consume_mobile_forum_binding(p_id uuid, p_challenge text, p_code_hash text, p_user_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare f public.mobile_forum_flows;
begin
  select * into f from public.mobile_forum_flows where id = p_id and challenge = p_challenge
    and code_hash = p_code_hash and consumed_at is null and expires_at > now() for update;
  if not found or f.binding_email is null or not exists (
    select 1 from auth.users where id = p_user_id and lower(email) = f.binding_email and email_confirmed_at is not null
  ) then return false; end if;
  insert into public.external_identities(provider, external_id, user_id, username)
    values ('discourse', f.external_id, p_user_id, f.username);
  update public.mobile_forum_flows set consumed_at = now() where id = f.id;
  return true;
end $$;
revoke all on function public.consume_mobile_forum_binding(uuid,text,text,uuid) from public, anon, authenticated;
grant execute on function public.consume_mobile_forum_binding(uuid,text,text,uuid) to service_role;

-- Extend the existing daily cleanup; do not create another scheduled job.
create or replace function public.cleanup_expired_sso()
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from public.sso_nonces where (consumed_at is not null and expires_at < now()) or expires_at < now() - interval '24 hours';
  delete from public.identity_binding_intents where expires_at < now() - interval '24 hours';
  delete from public.mobile_forum_flows where expires_at < now() - interval '24 hours';
end $$;
revoke execute on function public.cleanup_expired_sso() from public, anon, authenticated;
grant execute on function public.cleanup_expired_sso() to service_role;
