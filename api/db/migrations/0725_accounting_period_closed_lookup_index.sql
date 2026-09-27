-- 0725 · RE-012/PD-566 follow-up — a partial index behind 0724's two closed-period
-- guard triggers, so the per-row lookup they run on EVERY attendance_record/
-- day_classification INSERT/UPDATE is an index probe against the SMALL set of closed
-- department-months, not the full (department_id, year_month) index that also carries
-- every open one.
--
-- MEASURED (27 Sep 2026, integration branch, api/test/cases/m/m3-bulk-approve-except-
-- flagged.spec.ts's 14,136-row shutdown fixture, none of whose department-months are
-- closed — the ordinary "ordinary write into an open month" case, which is also the
-- common case in production): the bulk INSERT of all 14,136 attendance_record rows
-- measured ~822 ms with 0724's trigger against ~758 ms without it, and the batch's
-- placement UPDATE (touching the watched `status` column on the same 14,136 rows)
-- measured ~701 ms against ~643 ms — roughly 60-65 ms added per 14,136-row statement,
-- ~4-5 microseconds/row, entirely inside `attendance_record_closed_period_guard()`'s
-- own SELECT against `accounting_period`.
--
-- `accounting_period_department_month` (0502's own UNIQUE constraint index) already
-- makes the lookup an index range scan on (department_id, year_month) with at most one
-- matching row — there is no better WHERE-clause plan over the FULL index. What is
-- avoidable is scanning an index entry for every OPEN month too: in the overwhelmingly
-- common case (a write into a month nobody has closed), the trigger's own SELECT
-- returns zero rows every time, and it pays that answer against an index sized by the
-- WHOLE table's history. A partial index over `status = 'closed'` ONLY holds the rows
-- that could ever produce a hit — smaller, more likely to stay resident in shared
-- buffers as the closed set grows slowly over the life of the product, and Postgres's
-- planner matches the trigger's own `AND ap.status = 'closed'` predicate to it verbatim,
-- with no query change required in 0724's functions.
--
-- DOES NOT TOUCH TRIGGER TIMING OR ORDERING (unlike a statement-level rewrite over a
-- transition table, considered and set aside for `attendance_record`): the guard stays
-- BEFORE ROW, so it still fires and raises ahead of `attendance_record_payable_guard`
-- (0301) on the SAME event, alphabetically, exactly as `re-012-db-trigger-guard.spec.ts`
-- pins ("this closed-month write never reaches PD-110's own guard at all") — a
-- statement-level AFTER trigger would let that BEFORE ROW payable guard fire FIRST on a
-- write that violates both, changing which message the operator sees for no gain this
-- lane can attribute to the closed-period guard's OWN cost (a competing lane's guard is
-- not this migration's to reorder). PD-566's guarantee — every write into a closed
-- department-month refused, from any writer — is unchanged; only the index behind the
-- lookup is new.

CREATE INDEX accounting_period_closed_department_month
  ON accounting_period (department_id, year_month)
  WHERE status = 'closed';

COMMENT ON INDEX accounting_period_closed_department_month IS
  'RE-012/PD-566 perf follow-up. Backs attendance_record_closed_period_guard() and '
  'day_classification_closed_period_guard() (migration 0724): both filter status = ''closed'' '
  'in the same WHERE clause, so the planner matches this partial index instead of walking '
  'accounting_period_department_month''s full (department_id, year_month), which also '
  'carries every open month.';
