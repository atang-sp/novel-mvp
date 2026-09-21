-- Persist hashed SSO nonces so a client cannot replay a valid signed callback
-- by retaining the original cookie after the server asks it to be cleared.
create table public.sso_nonces (
  nonce_hash text primary key check (nonce_hash ~ '^[a-f0-9]{64}$'),
  provider text not null check (provider = 'discourse'),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.sso_nonces enable row level security;
revoke all privileges on table public.sso_nonces from public, anon, authenticated;
