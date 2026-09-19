-- 1. 为 stories 增加 is_public 字段（默认私密 false）
ALTER TABLE public.stories ADD COLUMN IF NOT EXISTS is_public BOOLEAN DEFAULT false;

-- 2. 增加公开故事与章节的访问策略（任何访客无需登录均可阅读被作者设为公开的故事）
DROP POLICY IF EXISTS "Public stories are viewable by everyone" ON public.stories;
CREATE POLICY "Public stories are viewable by everyone"
ON public.stories FOR SELECT TO public
USING (is_public = true);

DROP POLICY IF EXISTS "Public story segments are viewable by everyone" ON public.story_segments;
CREATE POLICY "Public story segments are viewable by everyone"
ON public.story_segments FOR SELECT TO public
USING (
    EXISTS (
        SELECT 1 FROM public.stories
        WHERE stories.id = story_segments.story_id
        AND stories.is_public = true
    )
);

-- 3. 授予匿名访客读取公开故事及章节的权限
GRANT SELECT ON public.stories, public.story_segments TO anon;

-- 4. 新增积分回滚/退款函数（采用纯 SQL 函数，规避 PL/pgSQL 事务块解析问题）
CREATE OR REPLACE FUNCTION public.refund_credit(p_user_id UUID)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
AS $$
    UPDATE public.user_balances
    SET credits = credits + 1,
        total_consumed = GREATEST(0, total_consumed - 1),
        updated_at = NOW()
    WHERE user_id = p_user_id;
$$;

-- 5. 权限补齐：允许 anon 与 authenticated 执行邀请码激活及退款函数
GRANT EXECUTE ON FUNCTION public.activate_invite(UUID, TEXT, INT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refund_credit(UUID) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
