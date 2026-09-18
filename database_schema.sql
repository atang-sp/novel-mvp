-- 复制以下内容到 Supabase SQL Editor 中执行
-- 请确认这是 .env.local 中 NEXT_PUBLIC_SUPABASE_URL 对应的项目。
-- 可重复执行；不删除已有表或数据。已有表必须包含下列所需字段。
BEGIN;

-- 表1：小说主体
CREATE TABLE IF NOT EXISTS public.stories (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES auth.users(id) NOT NULL,
    title TEXT NOT NULL,
    premise TEXT,
    settings JSONB,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 表2：小说片段
CREATE TABLE IF NOT EXISTS public.story_segments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    story_id UUID REFERENCES public.stories(id) ON DELETE CASCADE,
    sequence INT NOT NULL,
    prompt_used TEXT,
    content TEXT NOT NULL,
    model TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 开启 RLS 保护
ALTER TABLE public.stories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.story_segments ENABLE ROW LEVEL SECURITY;

-- 创建权限策略，确保用户只能看到自己的数据
DROP POLICY IF EXISTS "Users can only access their own stories" ON public.stories;
CREATE POLICY "Users can only access their own stories"
ON public.stories FOR ALL TO authenticated
USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can access segments of their own stories" ON public.story_segments;
CREATE POLICY "Users can access segments of their own stories"
ON public.story_segments FOR ALL TO authenticated
USING (
    EXISTS (
        SELECT 1 FROM public.stories
        WHERE stories.id = story_segments.story_id
        AND stories.user_id = auth.uid()
    )
);

GRANT USAGE ON SCHEMA public TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.stories, public.story_segments TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
