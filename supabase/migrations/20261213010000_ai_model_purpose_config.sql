-- Purpose-specific model keys are optional. Absent values fall back to the
-- provider's existing global model, so defaults do not change.
alter table public.system_configs drop constraint system_configs_key_check;
alter table public.system_configs drop constraint system_configs_value_check;
alter table public.system_configs add constraint system_configs_key_check check (
  key in ('ACTIVE_AI_PROVIDER', 'AI_MODEL_GENERATE', 'AI_MODEL_JUDGE', 'AI_MODEL_SUMMARIZE')
);
alter table public.system_configs add constraint system_configs_value_check check (
  (key = 'ACTIVE_AI_PROVIDER' and value in ('opencode', 'google'))
  or (key in ('AI_MODEL_GENERATE', 'AI_MODEL_JUDGE', 'AI_MODEL_SUMMARIZE') and value ~ '^[A-Za-z0-9._:-]{1,64}$')
);

notify pgrst, 'reload schema';
