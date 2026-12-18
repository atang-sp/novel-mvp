const { PGlite } = require('@electric-sql/pglite')
const { pgcrypto } = require('@electric-sql/pglite/contrib/pgcrypto')
const { pgtap } = require('@electric-sql/pglite-pgtap')
const fs = require('node:fs')
const path = require('node:path')

const migrations = [
  '20260920000000_security_baseline.sql',
  '20260921010000_require_invite_for_admin_created_users.sql',
  '20260921020000_add_single_use_sso_nonces.sql',
  '20260921030000_atomic_memory_commit.sql',
  '20260925093426_pin_lore_cards.sql',
  '20260925094500_serial_state_memory_commit.sql',
  '20260925094600_review_receipts.sql',
  '20260925094800_serial_state_rebuild.sql',
  '20260925094900_queue_legacy_serial_rebuild.sql',
  '20260925095000_import_private_serial_trial.sql',
  '20260925095100_hide_share_on_segment_write.sql',
  '20260925095200_guard_serial_writes.sql',
  '20260926100000_ai_controls_and_chapter_plans.sql',
  '20260926110000_atomic_generation_refund.sql',
  '20260926111000_memory_claim_timeout.sql',
  '20260926112000_replace_conflicted_draft.sql',
  '20260926113000_restore_prior_lore.sql',
  '20260926114000_plot_suggestion_leases.sql',
  '20260926115000_draft_compare_delete.sql',
  '20260926116000_paragraph_summaries_and_memory_cards.sql',
  '20260926117000_backfill_paragraph_summaries.sql',
  '20260926118000_harden_story_generation_and_paragraphs.sql',
  '20260927100000_preserve_full_outline.sql',
  '20260927101000_cleanup_rate_limits.sql',
  '20260927102000_delete_story_and_cascade_cleanup.sql',
  '20261007152000_allow_client_story_ids.sql',
  '20261115000000_reduce_memory_retry_latency.sql',
  '20261116000000_force_skip_memory_job.sql',
  '20261116001000_guard_memory_claim_commit.sql',
  '20261116002000_bind_reviews_to_context.sql',
  '20261116003000_lore_archive_merge.sql',
  '20261117000000_relax_force_skip_and_cascade.sql',
  '20261118000000_chapter_revision_versions.sql',
  '20261119000000_generation_prompt_snapshots.sql',
  '20261120000000_allow_edits_during_memory_rebuild.sql',
  '20261120001000_story_review_preferences.sql',
  '20261121000000_advanced_story_continuity.sql',
  '20261128000000_adopt_selection_rewrite.sql',
]
const reviewMigration = '20261129000000_bind_chapter_instruction_reviews.sql'
const splitMigration = '20261130000000_split_chapter_draft.sql'
const refreshPlanMigration = '20261201000000_refresh_chapter_plan_and_settings.sql'
const authorOutlineMigration = '20261202000000_author_outline_and_optional_default_arc.sql'
const writingContextMigration = '20261203000000_generation_writing_context.sql'
const finalMigrations = [reviewMigration, splitMigration, refreshPlanMigration, authorOutlineMigration]
const diagnosticsMigration = '20261203010000_generation_diagnostics.sql'
const cancellationMigration = '20261203020000_generation_cancellation.sql'
const withdrawalMigration = '20261204000000_withdraw_story_chapters.sql'
const appErrorLogsMigration = '20261204100000_app_error_logs.sql'
const refillMigration = '20261206000000_refill_withdrawn_chapters.sql'
const draftConflictMigration = '20261205000000_draft_conflict_recovery.sql'
const generationOutputMigration = '20261210000000_recover_chapter_generation_output.sql'
const writingDiagnosticsMigrations = [
  '20261206300000_operation_diagnostics.sql',
  '20261206400000_latency_metrics.sql',
  '20261206500000_fix_latency_metrics_privileges.sql',
]
const plotFailureMigration = '20261211000000_plot_suggestion_failure_details.sql'
const tokenUsageMigration = '20261213000000_generation_token_usage.sql'
const aiModelPurposeMigration = '20261213010000_ai_model_purpose_config.sql'
const generationCheckpointMigration = '20261212000000_checkpoint_generation_output.sql'
const root = path.resolve(__dirname, '..')

async function createLocalSerialDb(applicationRoot = root, { beforeReviewMigration } = {}) {
  const pg = await PGlite.create({ extensions: { pgcrypto, pgtap } })
  try {
    await pg.exec('create extension pgcrypto; create extension pgtap;')
    await pg.exec(`create role anon; create role authenticated; create role service_role;
      create schema auth; create table auth.users(id uuid primary key, created_at timestamptz default now(), last_sign_in_at timestamptz, raw_user_meta_data jsonb not null default '{}'::jsonb);
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb) $$;
      grant usage on schema auth to authenticated, service_role;
      grant execute on function auth.uid(), auth.jwt() to authenticated, service_role;
      create schema cron;
      create table cron.job(jobid bigint generated always as identity primary key, jobname text unique, schedule text, command text);
      create function cron.unschedule(bigint) returns boolean language plpgsql as $$ begin delete from cron.job where jobid=$1; return found; end $$;
      create function cron.schedule(text, text, text) returns bigint language plpgsql as $$ declare scheduled_id bigint; begin
        insert into cron.job(jobname,schedule,command) values($1,$2,$3)
        on conflict(jobname) do update set schedule=excluded.schedule,command=excluded.command
        returning jobid into scheduled_id; return scheduled_id; end $$;
      insert into cron.job(jobname,schedule,command) values('memory-worker-every-5-minutes','*/5 * * * *','select public.invoke_memory_worker();');`)
    // The local cron shim only lets the real migrations create their functions.
    // Scheduling behavior requires the hosted Supabase database.
    const apply = name => pg.exec(fs.readFileSync(path.join(applicationRoot, 'supabase/migrations', name), 'utf8'))
    for (const name of migrations) await apply(name)
    await beforeReviewMigration?.(pg, apply)
    for (const name of finalMigrations) await apply(name)
    // The same acceptance runner can load a checkout predating this feature.
    if (applicationRoot === root || fs.existsSync(path.join(applicationRoot, 'supabase/migrations', writingContextMigration))) {
      await apply(writingContextMigration)
    }
    if (fs.existsSync(path.join(applicationRoot, 'supabase/migrations', diagnosticsMigration))) await apply(diagnosticsMigration)
    if (fs.existsSync(path.join(applicationRoot, 'supabase/migrations', cancellationMigration))) await apply(cancellationMigration)
    if (fs.existsSync(path.join(applicationRoot, 'supabase/migrations', withdrawalMigration))) await apply(withdrawalMigration)
    if (fs.existsSync(path.join(applicationRoot, 'supabase/migrations', appErrorLogsMigration))) await apply(appErrorLogsMigration)
    if (fs.existsSync(path.join(applicationRoot, 'supabase/migrations', draftConflictMigration))) await apply(draftConflictMigration)
    if (fs.existsSync(path.join(applicationRoot, 'supabase/migrations', refillMigration))) await apply(refillMigration)
    for (const name of writingDiagnosticsMigrations) {
      if (fs.existsSync(path.join(applicationRoot, 'supabase/migrations', name))) await apply(name)
    }
    if (fs.existsSync(path.join(applicationRoot, 'supabase/migrations', generationOutputMigration))) await apply(generationOutputMigration)
    if (fs.existsSync(path.join(applicationRoot, 'supabase/migrations', plotFailureMigration))) await apply(plotFailureMigration)
    if (fs.existsSync(path.join(applicationRoot, 'supabase/migrations', generationCheckpointMigration))) await apply(generationCheckpointMigration)
    const usageMetricsMigration = '20261212100000_admin_usage_metrics.sql'
    if (fs.existsSync(path.join(applicationRoot, 'supabase/migrations', usageMetricsMigration))) await apply(usageMetricsMigration)
    const writingFlowMigration = '20261212200000_writing_diagnostics.sql'
    if (fs.existsSync(path.join(applicationRoot, 'supabase/migrations', writingFlowMigration))) await apply(writingFlowMigration)
    if (fs.existsSync(path.join(applicationRoot, 'supabase/migrations', tokenUsageMigration))) await apply(tokenUsageMigration)
    if (fs.existsSync(path.join(applicationRoot, 'supabase/migrations', aiModelPurposeMigration))) await apply(aiModelPurposeMigration)
    const trialReadEventsMigration = '20261213020000_trial_read_events.sql'
    if (fs.existsSync(path.join(applicationRoot, 'supabase/migrations', trialReadEventsMigration))) await apply(trialReadEventsMigration)
    const onDemandGachaMigration = '20261213030000_on_demand_gacha.sql'
    if (fs.existsSync(path.join(applicationRoot, 'supabase/migrations', onDemandGachaMigration))) await apply(onDemandGachaMigration)
    const adminWritingMetricsMigration = '20261213040000_admin_writing_metrics.sql'
    if (fs.existsSync(path.join(applicationRoot, 'supabase/migrations', adminWritingMetricsMigration))) await apply(adminWritingMetricsMigration)
    const aiAccessMigration = '20261213050000_ai_access_guard.sql'
    if (fs.existsSync(path.join(applicationRoot, 'supabase/migrations', aiAccessMigration))) await apply(aiAccessMigration)
    const activationMigration = '20261213060000_decoupled_activation.sql'
    if (fs.existsSync(path.join(applicationRoot, 'supabase/migrations', activationMigration))) await apply(activationMigration)
    const privacyRetentionMigration = '20261213070000_privacy_retention.sql'
    if (fs.existsSync(path.join(applicationRoot, 'supabase/migrations', privacyRetentionMigration))) await apply(privacyRetentionMigration)
    const accountDeletionMigration = '20261213080000_account_deletion_ledger.sql'
    if (fs.existsSync(path.join(applicationRoot, 'supabase/migrations', accountDeletionMigration))) await apply(accountDeletionMigration)
    const forumCreditsMigration = '20261213090000_forum_point_conversion.sql'
    if (fs.existsSync(path.join(applicationRoot, 'supabase/migrations', forumCreditsMigration))) await apply(forumCreditsMigration)
    const forumMetricsMigration = '20261214000000_admin_forum_credit_metrics.sql'
    if (fs.existsSync(path.join(applicationRoot, 'supabase/migrations', forumMetricsMigration))) await apply(forumMetricsMigration)
    const writingLatencyMigration = '20261214010000_writing_latency.sql'
    if (fs.existsSync(path.join(applicationRoot, 'supabase/migrations', writingLatencyMigration))) await apply(writingLatencyMigration)
    const guardMemoryTitleMigration = '20261215000000_guard_memory_commit_title_length.sql'
    if (fs.existsSync(path.join(applicationRoot, 'supabase/migrations', guardMemoryTitleMigration))) await apply(guardMemoryTitleMigration)
    const detailedAnalyticsMigration = '20261215120000_admin_detailed_analytics.sql'
    if (fs.existsSync(path.join(applicationRoot, 'supabase/migrations', detailedAnalyticsMigration))) await apply(detailedAnalyticsMigration)
    const voiceCategoryMigration = '20261215160000_lore_cards_voice_category.sql'
    if (fs.existsSync(path.join(applicationRoot, 'supabase/migrations', voiceCategoryMigration))) await apply(voiceCategoryMigration)
    const chapterPlanDisciplineSpecMigration = '20261216140000_chapter_plan_discipline_spec.sql'
    if (fs.existsSync(path.join(applicationRoot, 'supabase/migrations', chapterPlanDisciplineSpecMigration))) await apply(chapterPlanDisciplineSpecMigration)
    const historyMigration = '20261218000000_generation_history.sql'
    if (fs.existsSync(path.join(applicationRoot, 'supabase/migrations', historyMigration))) await apply(historyMigration)
    return pg
  } catch (error) {
    await pg.close()
    throw error
  }
}

module.exports = { createLocalSerialDb, migrationCount: migrations.length + finalMigrations.length + writingDiagnosticsMigrations.length + 29, reviewMigration }
