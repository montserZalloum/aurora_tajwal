-- 0403 · P4-FIX-01 — correct day_classification.roster_seconds metadata
--
-- 0400's COMMENT ON COLUMN (and its inline note) claimed «NULL = no work-day covers
-- the date (rest, PH, unassigned)». That is wrong for two of the three, and the error
-- is load-bearing: phase 2's pattern_day constraint `pattern_day_rest_is_empty`
-- (0200; the same pair in transition_day_override_rest_is_empty) proves the real split.
-- A WORK cover and a PUBLIC_HOLIDAY cover carry POSITIVE scheduled seconds — a PH day
-- is a work day converted to PH and KEEPS that day's hours (PD-66, PRD-INV-22). A REST
-- cover is a real cover carrying ZERO seconds. Only a date no pattern day covers
-- (unassigned) is NULL.
--
-- PD-349 (resolving P4-Q1) makes the PH carry load-bearing: the reverse midnight
-- orientation classifies the post-midnight non-PH segment against the entry PH day's
-- carried R, so a PH day modelled as NULL roster would be classified wrongly.
--
-- 0400 is immutable after merge — the runner re-verifies every applied file's checksum
-- (migrate.ts) and an edit is a hard failure. This is therefore a metadata-only
-- correction: one COMMENT, no table, constraint or data rewrite.
COMMENT ON COLUMN day_classification.roster_seconds IS
  'The one day''s pattern hours — never a projection sum (INV-2, INV-22). POSITIVE for '
  'a work or public_holiday cover; ZERO for a rest cover; NULL only when no pattern day '
  'covers the date (unassigned). A public_holiday day is converted from a work day and '
  'CARRIES that day''s seconds (PD-66, PRD-INV-22, PD-349) — it is never NULL and never '
  'the rest zero.';
