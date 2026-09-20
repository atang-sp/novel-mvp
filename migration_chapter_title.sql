-- Adds title column to story_segments for auto chapter titles
ALTER TABLE public.story_segments ADD COLUMN IF NOT EXISTS title TEXT;
NOTIFY pgrst, 'reload schema';
