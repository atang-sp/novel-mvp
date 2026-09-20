-- ============================================================
-- 表5：设定卡片 (Lorebook)
-- ============================================================
CREATE TABLE IF NOT EXISTS public.lore_cards (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    story_id UUID REFERENCES public.stories(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    aliases TEXT[] DEFAULT '{}',
    category TEXT NOT NULL, -- 'character', 'location', 'item', 'rule'
    content TEXT NOT NULL,
    entity_state JSONB DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.lore_cards ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can only access lore cards of their own stories" ON public.lore_cards;
CREATE POLICY "Users can only access lore cards of their own stories"
ON public.lore_cards FOR ALL TO authenticated
USING (
    EXISTS (
        SELECT 1 FROM public.stories
        WHERE stories.id = public.lore_cards.story_id
        AND stories.user_id = auth.uid()
    )
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.lore_cards TO authenticated;

-- Allow public viewing if story is public
DROP POLICY IF EXISTS "Public lore cards are viewable by everyone" ON public.lore_cards;
CREATE POLICY "Public lore cards are viewable by everyone"
ON public.lore_cards FOR SELECT TO public
USING (
    EXISTS (
        SELECT 1 FROM public.stories
        WHERE stories.id = public.lore_cards.story_id
        AND stories.is_public = true
    )
);
GRANT SELECT ON public.lore_cards TO anon;

NOTIFY pgrst, 'reload schema';
