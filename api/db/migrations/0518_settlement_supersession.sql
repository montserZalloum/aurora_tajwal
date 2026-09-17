-- 0518 · a superseded settlement no longer blocks a fresh one for the same key
--
-- P5-FIX-02(a), spec §2.17, runbook 5 §4. 0510 wrote the key as a
-- NON-partial `settlement_cycle_person_period UNIQUE NULLS NOT DISTINCT` over
-- (pay_cycle_id, person_id, period_ref). Reopen supersedes the month's settlements IN
-- PLACE (INV-10, `periods.service.ts`), so the old row kept occupying the key and the
-- next assemble for the same person-period inserted a second row with the same key —
-- a 23505 on a path spec §2.17 calls legitimate («the settlement is superseded, a new
-- run sequence starts»). The runbook recorded the contradiction as a known gap.
--
-- The live-row rule is the invariant, not the physical row. A PARTIAL unique index
-- over `WHERE status <> 'superseded'` makes exactly that a schema fact:
--
--   · a LIVE (assembled/settled) settlement still collides with another live one for
--     the same (cycle, person, period) — the rail 0510 described;
--   · a superseded row leaves the index, so the reopen path can be re-assembled; and
--   · NULLS NOT DISTINCT is kept: a cycle-less month (`pay_cycle_id IS NULL`) still
--     collides with itself, because two NULL cycles are the same monthly key.
--
-- The name is REUSED so a reader grepping either migration finds the one key. The old
-- comment on 0510 is now documented by this file, not edited there (CONVENTIONS §3:
-- an applied migration is never rewritten).
--
-- `superseded_by_settlement_id` (0510:64) is the pointer the reopen/re-assemble path
-- now fills: assemble() writes the new row's id into the superseded predecessor it
-- replaced. The column existed since 0510 and was never written before P5-FIX-02(a).

ALTER TABLE settlement DROP CONSTRAINT settlement_cycle_person_period;

CREATE UNIQUE INDEX settlement_cycle_person_period
  ON settlement (pay_cycle_id, person_id, period_ref)
  NULLS NOT DISTINCT
  WHERE status <> 'superseded';

COMMENT ON INDEX settlement_cycle_person_period IS
  'P5-FIX-02(a), spec §2.17. The live-settlement key: one non-superseded settlement per '
  '(pay_cycle_id, person_id, period_ref). Partial so a superseded row (the reopen path) '
  'does not block a fresh assemble; NULLS NOT DISTINCT so a cycle-less month collides '
  'with itself. The predecessor names its successor in '
  'settlement.superseded_by_settlement_id.';
