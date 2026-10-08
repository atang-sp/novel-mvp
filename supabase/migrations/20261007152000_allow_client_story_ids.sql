-- Mobile persists a story UUID before sending creation so a lost response can
-- be reconciled without creating a second story. Keep the existing ownership
-- RLS and column restrictions; only permit choosing the immutable insert ID.
grant insert (id) on public.stories to authenticated;
