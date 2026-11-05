# Chapter scale rollout

1. Apply database migrations `20260926115000`, `20260926116000`, `20260926117000`, and `20260926118000` in order. The last migration enforces story creation limits, serializes generation reservations, and rebuilds paragraph hashes using the shared normalization rule.
2. Run [`scripts/check_paragraph_backfill.sql`](../scripts/check_paragraph_backfill.sql) against the target database. Both counts must be zero before deploying the updated application and memory worker. Keep `DISCOURSE_SSO_ENABLED=false` until SSO is accepted in that environment.
3. Deploy the application. The reader initially loads at most 200 directory entries, loads older or newer entries and direct chapter jumps on demand, and fetches every chapter in 200 chapter batches for export. The memory worker checks paragraph hashes from the whole book before committing each chapter.
4. If an old chapter changes, its paragraph summaries and all later summaries are removed automatically. The queued memory jobs rebuild them in chapter order. Run the backfill check again after the rebuild completes.

The legacy draft deletion RPC is removed by the first migration. An older application instance will receive a delete error during the short interval before the new application is deployed; it cannot delete a newer cloud draft.
