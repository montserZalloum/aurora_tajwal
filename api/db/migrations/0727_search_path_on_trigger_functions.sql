-- 0727 (RE-014, PD-567) · the same restore hazard, closed for every trigger function
--
-- `COPY FROM` (what `pg_restore` issues for data) fires row-level BEFORE/AFTER triggers the
-- same as an INSERT — not only CHECK constraints, which 0726 covered. Any trigger function
-- whose body names a table or another function without a schema prefix has the identical
-- failure mode as `cycle_boundaries_aligned`: it resolves under the caller's search_path at
-- the time it runs, and a restore runs with `search_path = ''`.
--
-- This migration pins EVERY non-internal trigger function this schema defines (queried live
-- from `pg_trigger` joined to `pg_proc`, excluding the internal FK-check triggers, which run
-- built-in `RI_FKey…` routines that are pinned system objects and cannot be alter'd). Several of
-- them — `attendance_record_touch`, `daily_sheet_touch`, `review_queue_item_touch`,
-- `rule_set_is_frozen`, `settlement_net_payable_guard`, `rostering_projection_only_by_refresh`,
-- `attendance_payable_only_by_layer`, `payslip_line_override_guard`,
-- `transition_day_override_only_by_flip`, `attendance_import_template_version_immutable`,
-- `credit_note_immutable_when_issued`, `invoice_immutable_when_issued` — touch only `NEW`/`OLD`
-- and built-ins (`now()`, `current_setting()`, `to_jsonb()`, `ROW(...)`) today, so pinning them
-- is a no-op. They are pinned anyway, same reasoning as 0726: the invariant this migration
-- establishes is "every trigger function in this schema carries a pinned search_path", full
-- stop, so `api/test/invariants/pg-restore-search-path.spec.ts` can assert that flatly instead
-- of maintaining a hand-audited exception list that the next edit to any of these bodies would
-- silently invalidate.
--
-- FIX CHOICE: `SET search_path = public`, uniformly. Every function below is `LANGUAGE
-- plpgsql`, and plpgsql functions are never inlined by the planner regardless of a `SET` clause
-- (inlining is a `LANGUAGE sql`-only optimisation) — there is no performance trade-off to weigh
-- here at all; `SET search_path` is strictly free.

-- ---------------------------------------------------------------- rostering (0200/0201/0309/0311)
ALTER FUNCTION attendance_set_out_of_roster() SET search_path = public;
ALTER FUNCTION pattern_assignment_matches_contract() SET search_path = public;
ALTER FUNCTION rostering_enqueue_from_assignment() SET search_path = public;
ALTER FUNCTION rostering_enqueue_from_assignment_old() SET search_path = public;
ALTER FUNCTION rostering_enqueue_from_override() SET search_path = public;
ALTER FUNCTION rostering_enqueue_from_pattern_day() SET search_path = public;
ALTER FUNCTION rostering_enqueue_from_special_period() SET search_path = public;
ALTER FUNCTION special_period_at_most_one_per_day() SET search_path = public;
ALTER FUNCTION rostering_projection_only_by_refresh() SET search_path = public;

-- --------------------------------------------------------------------------- rules (0006)
ALTER FUNCTION rule_is_frozen() SET search_path = public;
ALTER FUNCTION rule_set_is_frozen() SET search_path = public;

-- --------------------------------------------------------------------- identity / kernel (0106, 0603)
ALTER FUNCTION employment_contract_rejects_draft_person() SET search_path = public;
ALTER FUNCTION delegation_check_same_realm() SET search_path = public;

-- ------------------------------------------------------------------------- overrides (0009)
ALTER FUNCTION override_to_ledger() SET search_path = public;

-- --------------------------------------------------------------------------- attendance (0301, 0302, 0305, 0320)
ALTER FUNCTION attendance_record_touch() SET search_path = public;
ALTER FUNCTION attendance_payable_only_by_layer() SET search_path = public;
ALTER FUNCTION review_queue_item_touch() SET search_path = public;
ALTER FUNCTION daily_sheet_touch() SET search_path = public;
ALTER FUNCTION attendance_import_template_version_immutable() SET search_path = public;

-- --------------------------------------------------------------------------- payroll (0504, 0510, 0514)
ALTER FUNCTION payslip_line_override_guard() SET search_path = public;
ALTER FUNCTION settlement_net_payable_guard() SET search_path = public;
ALTER FUNCTION payment_instruction_amount_is_net_payable() SET search_path = public;
ALTER FUNCTION payroll_frozen_run_guard() SET search_path = public;

-- ---------------------------------------------------------------------------- billing (0704)
ALTER FUNCTION billing_line_immutable_when_issued() SET search_path = public;
ALTER FUNCTION invoice_immutable_when_issued() SET search_path = public;
ALTER FUNCTION invoice_line_immutable_when_issued() SET search_path = public;
ALTER FUNCTION credit_note_immutable_when_issued() SET search_path = public;
ALTER FUNCTION credit_note_line_immutable_when_issued() SET search_path = public;

-- ------------------------------------------------------------------------ transition days (0200)
ALTER FUNCTION transition_day_override_only_by_flip() SET search_path = public;
