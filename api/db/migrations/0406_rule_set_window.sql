-- 0406 · PD-351 — a system rule set governs its window whether it is `active` or
-- `superseded`; two system sets can never govern one date
--
-- The window, not the status, is the law (PD-351, PRD AD-2 «everything is effective-dated
-- and versioned; nothing is edited in place»; phase-0 spec §1.2's comment on `rule_set`:
-- `effective_from, effective_to` are the window, `status` is the lifecycle). Every as-of
-- resolver — the kernel `loadCandidates` (`kernel/rules/resolver.ts`), `PgRuleSetService
-- .activeFor`, the classification runner's `resolveActiveRuleSet`, the classification
-- `live-resolver`'s `loadLiveCandidates` and the flip's `activeSystemRuleSetId` — reads
-- `status IN ('active', 'superseded')` next to the half-open window it already applied.
-- Before this migration, reading `status = 'active'` made the lifecycle flag stand in for
-- the date: the moment v2 went live, every record dated before its `effective_from`
-- resolved NO set (reproduced live on 16 Sep 2026, `docs/handoffs/2026-09-16-p4-t14-gate
-- -rerun.md`, «Q-P4-2 reproduced live»). A `superseded` set is the immutable evidence of
-- what governed its window — INV-15 freezes it for exactly that reason.
--
-- Two rows are one concern here because they are one invariant: the backfill makes every
-- superseded set's window TRUE (closed at its successor's `effective_from`), and the
-- EXCLUDE makes two windows overlapping impossible going forward. The backfill runs first,
-- because the constraint validates existing rows.

-- ---------------------------------------------------------------- backfill
--
-- Close every superseded system set at the `effective_from` of the successor it names.
-- Idempotent: a second run finds `effective_to` non-NULL and skips. A superseded set whose
-- `superseded_by` is NULL, or whose successor was never dated (`effective_from IS NULL` —
-- a draft that never activated), is left OPEN and reported here rather than guessed: an
-- invented `effective_to` would be a date nobody chose, in a table whose whole point is
-- that its dates are chosen. Such a row is a data defect to correct by hand, not one this
-- migration can silently repair.
UPDATE rule_set s
   SET effective_to = n.effective_from
  FROM rule_set n
 WHERE n.id = s.superseded_by
   AND s.kind = 'system'
   AND s.status = 'superseded'
   AND s.effective_to IS NULL
   AND n.effective_from IS NOT NULL;

-- ------------------------------------------------------------------- rail
--
-- `btree_gist` is installed by 0001_extensions.sql (confirmed: `CREATE EXTENSION IF NOT
-- EXISTS btree_gist` there), so the equality half of a non-geometric key is already
-- available and this migration does not repeat it.
--
-- Two system sets in one legal entity may not govern the same date. `rule_set_one_active_system`
-- (0006:77-78) keeps ONE CURRENT set — the lifecycle answer. This EXCLUDE keeps ONE
-- GOVERNING set per date — the validity-time answer, and the one resolution reads. They are
-- not redundant: the unique index says nothing about a closed superseded window, and the
-- EXCLUDE says nothing about which of two disjoint windows is current. `effective_from` is
-- NOT NULL for `{active, superseded}` by `rule_set_active_is_dated` (0006:66-67), so the
-- predicate needs no extra null guard; `effective_to` NULL is the open upper bound.
ALTER TABLE rule_set
  ADD CONSTRAINT rule_set_system_windows_disjoint
    EXCLUDE USING gist (
      legal_entity_id WITH =,
      daterange(effective_from, effective_to, '[)') WITH &&
    ) WHERE (kind = 'system' AND status IN ('active', 'superseded'));

COMMENT ON CONSTRAINT rule_set_system_windows_disjoint ON rule_set IS
  'PD-351. No two system rule sets in one legal entity may govern the same date: their '
  'half-open windows `[effective_from, effective_to)` may not overlap, whether either is '
  '`active` or `superseded` (PRD AD-2; phase-0 spec §1.2 — the window is the law, the '
  'status is the lifecycle). `rule_set_one_active_system` stays, because it answers a '
  'DIFFERENT question: one CURRENT set (`status = ''active''`) is what «which version is '
  'live» reads, while one GOVERNING set per date is what every as-of resolver reads — and a '
  '`superseded` set still governs the window it closed at. Without this rail, `activate()` '
  'closing the predecessor at its successor''s `effective_from` would be a convention a '
  'hand-written UPDATE could break, and two sets would silently govern one date again.';
