-- Add cloud draft table
CREATE TABLE IF NOT EXISTS public.story_drafts (
    id UUID PRIMARY KEY,
    story_id UUID REFERENCES public.stories(id) ON DELETE CASCADE UNIQUE NOT NULL,
    sequence INT NOT NULL,
    prompt TEXT,
    content TEXT NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.story_drafts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can access drafts of their own stories" ON public.story_drafts;
CREATE POLICY "Users can access drafts of their own stories"
ON public.story_drafts FOR ALL TO authenticated
USING (
    EXISTS (
        SELECT 1 FROM public.stories
        WHERE stories.id = story_drafts.story_id
        AND stories.user_id = auth.uid()
    )
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.story_drafts TO authenticated;

NOTIFY pgrst, 'reload schema';
