-- Performance indexes for common query patterns

-- credits-client.ts polls generation_requests by batch_id
CREATE INDEX IF NOT EXISTS idx_generation_requests_batch_id
  ON public.generation_requests (batch_id);

-- stories list page orders by updated_at per user
CREATE INDEX IF NOT EXISTS idx_stories_user_updated
  ON public.stories (user_id, updated_at DESC);

-- admin audit/export queries filter credit_transactions by date and user
CREATE INDEX IF NOT EXISTS idx_credit_transactions_created
  ON public.credit_transactions (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_credit_transactions_user_created
  ON public.credit_transactions (user_id, created_at DESC);
