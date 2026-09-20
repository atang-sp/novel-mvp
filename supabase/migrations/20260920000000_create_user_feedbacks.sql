CREATE TABLE IF NOT EXISTS public.user_feedbacks (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    user_id uuid REFERENCES auth.users NOT NULL,
    story_id uuid REFERENCES public.stories ON DELETE CASCADE,
    feedback_type text NOT NULL, -- 'thumbs_up', 'thumbs_down', 'text'
    content text,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);

ALTER TABLE public.user_feedbacks ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can insert their own feedbacks" ON public.user_feedbacks
    FOR INSERT WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can view their own feedbacks" ON public.user_feedbacks
    FOR SELECT USING (auth.uid() = user_id);
