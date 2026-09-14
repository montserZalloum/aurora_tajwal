-- 0404 · P4-FIX-05 — classification_run.locked_skipped, the locked contract-days a
-- run declined to reclassify
--
-- phase-4 spec §2.9 (Period lock) and §4 (the run summary the API reports) both
-- require a completed run to report how many contract-days it SKIPPED because the
-- period was locked. `PeriodLock.isLocked(contract, entry_date)` is an interface with
-- the `NeverLocked` default in this phase; phase 5 implements it over
-- `accounting_period`. A locked contract-day is not reclassified: the run reports
-- `locked_skipped`, writes no `day_classification`, and phase 5 routes the change
-- through فروقات (adjustments).
--
-- 0402 is immutable after merge — the runner re-verifies every applied file's checksum
-- (migrate.ts) and an edit is a hard failure. The column is therefore added forward,
-- here, rather than by editing 0402. It joins the run's existing counters
-- (`record_count`, `changed_count`, `unchanged_count`, `halted_count`,
-- `queue_items_opened`, `queue_items_closed`) with the same NOT NULL DEFAULT 0 shape;
-- the named CHECK keeps it non-negative, exactly as those inline CHECKs do.

ALTER TABLE classification_run
  ADD COLUMN locked_skipped INTEGER NOT NULL DEFAULT 0;

ALTER TABLE classification_run
  ADD CONSTRAINT classification_run_locked_skipped_nonnegative
    CHECK (locked_skipped >= 0);

COMMENT ON COLUMN classification_run.locked_skipped IS
  'Spec §2.9 (Period lock), §4. Contract-days this run declined to reclassify because '
  '`PeriodLock.isLocked(contract, entry_date)` returned true — the `NeverLocked` default '
  'in this phase skips none, so a run that never meets a lock stays 0. Phase 5 implements '
  'the lock over `accounting_period` and routes every skipped change through فروقات '
  '(adjustments). NOT NULL DEFAULT 0; `classification_run_locked_skipped_nonnegative` '
  'refuses a negative count.';
