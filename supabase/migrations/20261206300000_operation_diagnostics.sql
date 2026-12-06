-- Extend generation_diagnostics to support evaluate and refine event timelines.
-- The table already has request_id + event as PK. We just need to allow
-- new event types and relax the story_id FK for operations that may not
-- have story context (though evaluate/refine almost always do).

alter table public.generation_diagnostics drop constraint generation_diagnostics_event_check;
alter table public.generation_diagnostics add constraint generation_diagnostics_event_check check (event in (
  -- Existing generation events
  'server_received', 'preflight_rejected', 'first_prose', 'model_end', 'settlement',
  'browser_finished', 'browser_error', 'browser_disconnected', 'browser_stopped', 'browser_left',
  'cancel_received', 'cancel_observed',
  -- Evaluate events
  'eval_started', 'eval_context_loaded', 'eval_requirements_extracted',
  'eval_model_started', 'eval_model_completed', 'eval_validated', 'eval_completed',
  -- Refine events
  'refine_started', 'refine_context_loaded', 'refine_model_started',
  'refine_model_completed', 'refine_validated', 'refine_completed'
));

-- The existing record function works unchanged — it just validates story ownership
-- and inserts events. The new event names are now allowed by the check constraint.

notify pgrst, 'reload schema';
