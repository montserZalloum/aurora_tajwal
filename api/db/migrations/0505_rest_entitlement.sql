-- 0505 · rest_entitlement — the 248 cap is structurally unbreakable
--
-- Phase-5 spec §1.3, BR-6a / BR-7 / BR-23, PRD §5.5.2. Hours are INTEGER SECONDS with
-- the `_seconds` suffix (CONVENTIONS §3, INV-5) — 0400's convention. The allowance is
-- DERIVED from the gap (entitled = gap × ratio) rather than added to a roster, which
-- is why the 248 cap cannot be broken by configuration (BR-7).
--
-- THE THREE v1.1 CORRECTIONS ARE IN THE SCHEMA:
--   (1) employment-period scoping: `employed_days` is the days the CONTRACT was live,
--       not the month's `calendar_days`; `calendar_days` is retained for display only.
--   (2) negative gap: `gap_seconds >= 0` is a CHECK, and the UNCLAMPED value —
--       Golden's 8 × 31 − 256 = −8 — is kept in `unclamped_gap_seconds`, which is what
--       the `negative_rest_gap` queue item reports, rather than being silently clamped
--       (spec §1.3 v1.1 correction 2, §2.5).
--   (3) roster_seconds is PH-INCLUSIVE and is NOT المطلوب (INV-22, §5.5.2).
--
-- `payslip_id` IS the primary key: one rest entitlement per slip, and the row cannot
-- exist without the slip it explains.
--
-- Grants: inherited from 0002 — SELECT, INSERT, UPDATE, never DELETE (INV-10).

CREATE TABLE rest_entitlement (
  payslip_id         TEXT PRIMARY KEY REFERENCES payslip(id),
  legal_entity_id    TEXT NOT NULL DEFAULT default_legal_entity_id()
                       REFERENCES legal_entity(id),
  -- v1.1 correction 1: calendar days the CONTRACT was live in the month.
  employed_days      INTEGER NOT NULL CHECK (employed_days BETWEEN 0 AND 31),
  -- The month's days, retained for display.
  calendar_days      INTEGER NOT NULL CHECK (calendar_days BETWEEN 28 AND 31),
  -- PH-inclusive pattern hours over employed_days (INV-22).
  roster_seconds     INTEGER NOT NULL CHECK (roster_seconds >= 0),
  -- §5.5.1: the explicit parameter, default 8 h. 28800 is the DEFAULT, not a rule.
  nominal_day_seconds INTEGER NOT NULL DEFAULT 28800 CHECK (nominal_day_seconds > 0),
  -- v1.1 correction 2: MAX(0, ·) as a schema fact.
  gap_seconds        INTEGER NOT NULL CHECK (gap_seconds >= 0),
  proration_kind     TEXT NOT NULL CHECK (proration_kind IN ('weekly', 'monthly', 'none')),
  -- NUMERIC(20,12), not a money type: a ratio, and the one non-integer quantity in
  -- this table (§1.3 PLAN).
  completion_ratio   NUMERIC(20, 12) NOT NULL CHECK (completion_ratio BETWEEN 0 AND 1),
  -- v1.1: entitled is derived from the gap and can never exceed it.
  entitled_seconds   INTEGER NOT NULL
                       CHECK (entitled_seconds >= 0 AND entitled_seconds <= gap_seconds),
  min_qualifying_days INTEGER NOT NULL DEFAULT 0,
  -- [{worked, available}] per week, for the trace (§1.3 PLAN).
  weeks              JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- MAY be negative: it is exactly what `negative_rest_gap` reports instead of a
  -- silent clamp.
  unclamped_gap_seconds INTEGER NOT NULL
);

COMMENT ON TABLE rest_entitlement IS
  'Spec §1.3, BR-6a/BR-7/BR-23. gap_seconds = MAX(0, nominal_day_seconds × employed_days '
  '− roster_seconds); entitled_seconds = gap_seconds × completion_ratio. The CHECKs '
  'carry the two v1.1 corrections: a negative gap is impossible to store (and its '
  'unclamped value is kept in unclamped_gap_seconds for the queue item), and entitled '
  'never exceeds the gap, which is why the 248 cap cannot be broken (BR-7). Durations '
  'are integer seconds (INV-5).';
COMMENT ON COLUMN rest_entitlement.unclamped_gap_seconds IS
  'The signed gap BEFORE the MAX(0, ·). Golden''s 16 h guard over a 31-day month is '
  '8 × 31 − 256 = −8; a negative value here is what raises `negative_rest_gap` so the '
  'configuration is looked at rather than silently clamped (v1.1 correction 2).';
COMMENT ON COLUMN rest_entitlement.roster_seconds IS
  'PH-INCLUSIVE pattern hours over employed_days — roster_seconds, NEVER المطلوب '
  '(INV-22). The two differ by the public-holiday hours and by the PH-adjacent '
  'absence reduction; confusing them is the §5.5.2 defect.';
