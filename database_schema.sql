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
    title TEXT,
    prompt_used TEXT,
    content TEXT NOT NULL,
    model TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 表2.5：小说云端草稿
CREATE TABLE IF NOT EXISTS public.story_drafts (
    id UUID PRIMARY KEY,
    story_id UUID REFERENCES public.stories(id) ON DELETE CASCADE UNIQUE NOT NULL,
    sequence INT NOT NULL,
    prompt TEXT,
    content TEXT NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 开启 RLS 保护
ALTER TABLE public.stories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.story_segments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.story_drafts ENABLE ROW LEVEL SECURITY;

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

GRANT USAGE ON SCHEMA public TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.stories, public.story_segments, public.story_drafts TO authenticated;

-- ============================================================
-- 表3：邀请码系统
-- ============================================================
CREATE TABLE IF NOT EXISTS public.invitation_codes (
    code TEXT PRIMARY KEY,
    max_uses INT DEFAULT 1,               -- 允许使用总次数
    used_count INT DEFAULT 0,             -- 已使用次数
    initial_credits INT DEFAULT 20,       -- 使用后赠送的生成次数额度
    created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.invitation_codes ENABLE ROW LEVEL SECURITY;

-- 任何人（包括未登录用户）都可以查询邀请码（注册时验证需要）
DROP POLICY IF EXISTS "Anyone can select invitation codes" ON public.invitation_codes;
CREATE POLICY "Anyone can select invitation codes"
ON public.invitation_codes FOR SELECT TO public
USING (true);

-- 初始邀请码（可重复执行，冲突时跳过）
-- BETA：每个码可用 10 次，送 20 次生成额度（约够写 1-2 万字）
-- VIP ：每个码可用 100 次，送 100 次生成额度（约够写 10 万字）
INSERT INTO public.invitation_codes (code, max_uses, initial_credits)
VALUES
    ('NOVEL-2026-BETA', 10, 20),
    ('NOVEL-2026-VIP', 100, 100)
ON CONFLICT (code) DO NOTHING;

-- ============================================================
-- 表4：用户余额 / 积分钱包
-- ============================================================
CREATE TABLE IF NOT EXISTS public.user_balances (
    user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    credits INT DEFAULT 0 NOT NULL,       -- 当前剩余生成次数
    total_consumed INT DEFAULT 0 NOT NULL,-- 历史累计消耗次数
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.user_balances ENABLE ROW LEVEL SECURITY;

-- 用户只能查看自己的余额
DROP POLICY IF EXISTS "Users can view their own balance" ON public.user_balances;
CREATE POLICY "Users can view their own balance"
ON public.user_balances FOR SELECT TO authenticated
USING (auth.uid() = user_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.invitation_codes, public.user_balances TO authenticated;
GRANT SELECT ON public.invitation_codes TO anon;

-- ============================================================
-- 函数1：activate_invite
-- 注册时调用：原子性地消耗邀请码 + 创建用户钱包
-- ============================================================
CREATE OR REPLACE FUNCTION public.activate_invite(
    p_user_id UUID,
    p_code TEXT,
    p_credits INT
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER  -- 以函数拥有者（超级用户）权限运行，绕过 RLS 的写入限制
AS $$
BEGIN
    -- 消耗邀请码（used_count + 1）
    UPDATE public.invitation_codes
    SET used_count = used_count + 1
    WHERE code = p_code
      AND used_count < max_uses;

    IF NOT FOUND THEN
        RAISE EXCEPTION '邀请码无效或已达到使用上限: %', p_code;
    END IF;

    -- 创建用户钱包（若已存在则追加额度，幂等安全）
    INSERT INTO public.user_balances (user_id, credits)
    VALUES (p_user_id, p_credits)
    ON CONFLICT (user_id) DO UPDATE
    SET credits = user_balances.credits + p_credits,
        updated_at = NOW();
END;
$$;

-- ============================================================
-- 函数2：deduct_credit
-- 每次 AI 生成时调用：原子性扣除 1 次额度
-- ============================================================
CREATE OR REPLACE FUNCTION public.deduct_credit(
    p_user_id UUID
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
    UPDATE public.user_balances
    SET credits = credits - 1,
        total_consumed = total_consumed + 1,
        updated_at = NOW()
    WHERE user_id = p_user_id
      AND credits > 0;

    IF NOT FOUND THEN
        RAISE EXCEPTION '余额不足，无法扣除额度: user_id=%', p_user_id;
    END IF;
END;
$$;

-- ============================================================
-- 函数3：refund_credit
-- 当 AI 生成失败、超时或产生零字符时调用：原子性补还 1 次额度
-- ============================================================
CREATE OR REPLACE FUNCTION public.refund_credit(
    p_user_id UUID
)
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

-- 允许用户及注册流程调用函数
GRANT EXECUTE ON FUNCTION public.activate_invite(UUID, TEXT, INT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.deduct_credit(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.refund_credit(UUID) TO anon, authenticated;

-- ============================================================
-- 故事公开分享字段与 RLS 策略
-- ============================================================
ALTER TABLE public.stories ADD COLUMN IF NOT EXISTS is_public BOOLEAN DEFAULT false;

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
GRANT SELECT ON public.stories, public.story_segments TO anon;

NOTIFY pgrst, 'reload schema';
COMMIT;
