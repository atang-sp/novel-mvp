-- Preserve ownership, retention, RPC grants and bounded metadata.
alter table public.generation_diagnostics drop constraint generation_diagnostics_event_check;
alter table public.generation_diagnostics add constraint generation_diagnostics_event_check check (event in (
  'server_received', 'preflight_rejected', 'first_prose', 'model_end', 'settlement',
  'browser_finished', 'browser_error', 'browser_disconnected', 'browser_stopped', 'browser_left',
  'cancel_received', 'cancel_observed',
  'eval_review_quality', 'eval_progress', 'refine_progress',
  'eval_started', 'eval_context_loaded', 'eval_requirements_extracted',
  'eval_model_started', 'eval_model_completed', 'eval_validated', 'eval_completed',
  'refine_started', 'refine_context_loaded', 'refine_requirements_extracted',
  'refine_model_started', 'refine_model_completed', 'refine_validated', 'refine_completed'
));

notify pgrst, 'reload schema';
