-- 0726 (RE-014, PD-567) · pg_dump/pg_restore fails on cycle_definition's CHECK constraints
--
-- `pg_restore` (like every restore since the CVE-2018-1058 hardening) runs the data-load
-- COPY with `search_path = ''`. `COPY FROM` still invokes every CHECK constraint on the
-- destination table (same as INSERT), so a CHECK's function runs under that empty path too.
-- `cycle_boundaries_aligned(sequence, boundary_day)` (0200:79-90) calls
-- `cycle_sequence_days(sequence)` UNQUALIFIED, so the inner call cannot be resolved and
-- `COPY cycle_definition` fails with `function cycle_sequence_days(jsonb) does not exist` —
-- reproduced in RE-014 restoring a QA database.
--
-- This migration pins EVERY function the catalog attaches directly to a CHECK constraint or to
-- a DEFAULT/GENERATED-column expression, not only the two that currently reference something
-- unqualified. `cycle_sequence_days` and `shift_offset_seconds` reference nothing but built-ins
-- (`jsonb_array_elements`, `EXTRACT`), which live in `pg_catalog` and are always searched
-- regardless of `search_path` — pinning them changes nothing today. It is done anyway because
-- the actual regression risk is not "this body is unsafe right now", it is "someone edits this
-- body next month to add a second helper call and never thinks about restore" — the exact way
-- `cycle_boundaries_aligned` broke. A blanket rule ("every function reachable from one of these
-- positions is pinned") is one `api/test/invariants/pg-restore-search-path.spec.ts` assertion
-- to keep true forever; "pinned only where a human found a reference today" is a rule that
-- needs re-auditing by hand every time one of these functions is edited, which is the failure
-- mode this migration exists to close.
--
-- `default_legal_entity_id()` (0003:33-35) is `SELECT id FROM legal_entity WHERE is_default` —
-- `legal_entity` unqualified — and it is the DEFAULT on the `legal_entity_id` column of ~190
-- tables. A plain `pg_dump`/`pg_restore` round trip never calls a column's DEFAULT (pg_dump's
-- COPY lists every column with an explicit value), so this one is not the RE-014 reproduction;
-- it is pinned because it is reachable from the same restore-evaluated position the audit
-- checked (a future `GENERATED ... STORED` column IS re-evaluated during COPY, unlike a plain
-- DEFAULT) and because it is exactly the shape RE-014 warns about.
--
-- FIX CHOICE: `SET search_path = public`, not schema-qualifying the inner call. Postgres never
-- inlines a SQL-language function that carries a function-level `SET` (planner rule), so both
-- routes cost the same thing here — the difference is only which one loses inlining, not
-- whether. All four functions below run on tiny, indexed lookups (`cycle_definition` is a
-- handful of rows per tenant; `legal_entity`'s partial unique index on `((true)) WHERE
-- is_default` guarantees exactly one row), never in a per-row hot loop, so `SET search_path` is
-- taken uniformly: it is the one-line fix, and it is what Postgres's own CVE-2018-1058 advisory
-- recommends.

ALTER FUNCTION cycle_boundaries_aligned(JSONB, INTEGER) SET search_path = public;
ALTER FUNCTION cycle_sequence_days(JSONB) SET search_path = public;
ALTER FUNCTION shift_offset_seconds(TIME, TIME) SET search_path = public;
ALTER FUNCTION default_legal_entity_id() SET search_path = public;
