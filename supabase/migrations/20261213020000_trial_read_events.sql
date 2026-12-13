create table public.trial_read_events (
  session_id uuid not null,
  story_id uuid not null references public.stories(id) on delete cascade,
  event_type text not null check (event_type in (
    'trial_open','age_confirmed','read_start','first_segment_complete',
    'continue_click','third_segment_reached','write_click','read_end'
  )),
  chapter integer not null check (chapter >= 0),
  segment integer not null check (segment >= 0),
  created_at timestamptz not null default now(),
  primary key (story_id, session_id, event_type, chapter, segment)
);
alter table public.trial_read_events enable row level security;
revoke all on public.trial_read_events from public, anon, authenticated;
grant select, insert on public.trial_read_events to service_role;
