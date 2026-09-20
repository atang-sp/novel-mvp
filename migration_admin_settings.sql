CREATE TABLE IF NOT EXISTS public.system_configs (
  key text PRIMARY KEY,
  value text,
  updated_at timestamp with time zone DEFAULT timezone('utc'::text, now())
);
