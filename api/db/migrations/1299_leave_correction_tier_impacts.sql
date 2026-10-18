-- 1299 · Preserve the previewed PD-698 tier-position warning in correction history.

ALTER TABLE leave_correction
  ADD COLUMN later_tier_impacts JSONB NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(later_tier_impacts) = 'array');

COMMENT ON COLUMN leave_correction.later_tier_impacts IS
  'PD-698 extension: warning snapshot of later approved requests whose calculated tier day counters would shift; their approved snapshots are never rewritten.';
