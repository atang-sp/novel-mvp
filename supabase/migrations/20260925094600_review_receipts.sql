create table public.story_review_receipts (
  story_id uuid not null references public.stories(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  sequence integer not null check (sequence > 0),
  content_hash text not null check (char_length(content_hash) = 64),
  reviewed_memory_sequence integer not null check (reviewed_memory_sequence >= 0),
  created_at timestamptz not null default now(),
  primary key (story_id, sequence, content_hash)
);

alter table public.story_review_receipts enable row level security;
revoke all on public.story_review_receipts from public, anon, authenticated;
grant select, insert, update, delete on public.story_review_receipts to service_role;
