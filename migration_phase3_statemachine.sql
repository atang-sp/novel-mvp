ALTER TABLE public.lore_cards ADD COLUMN IF NOT EXISTS entity_state JSONB DEFAULT '{}'::jsonb;
