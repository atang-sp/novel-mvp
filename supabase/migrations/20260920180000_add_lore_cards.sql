-- 1. 创建故事词典 (Lorebook) 表，用于记录人物属性、物品、地点等状态
CREATE TABLE IF NOT EXISTS public.lore_cards (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    story_id UUID REFERENCES public.stories(id) ON DELETE CASCADE,
    name TEXT NOT NULL,           -- 主词条名，如：林学姐
    aliases TEXT[] DEFAULT '{}',  -- 别名，如：["学姐", "林会长"]
    category TEXT NOT NULL,       -- 分类，如：character, location, item
    content TEXT NOT NULL,        -- 当前状态描述，如：右腿因上章受罚依然红肿发颤，对主角的态度从严厉转为心疼...
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 2. 为小说主体增加长线记忆大纲字段
ALTER TABLE public.stories
ADD COLUMN IF NOT EXISTS long_term_outline TEXT DEFAULT '';

-- 3. 配置 RLS (Row Level Security)
ALTER TABLE public.lore_cards ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can access lore cards of their own stories"
ON public.lore_cards FOR ALL TO authenticated
USING (
    EXISTS (
        SELECT 1 FROM public.stories
        WHERE stories.id = lore_cards.story_id
        AND stories.user_id = auth.uid()
    )
);
