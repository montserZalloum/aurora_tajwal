-- 0714 · link billing corrections to their adjustment lines
--
-- R-27 (P7-T10), spec §2.7 and §5.7.1a. A correction's trace_id and its
-- adjusts_billing_line_id are not stable ledger handles: one correction owns
-- several class adjustments, and a supersede owns adjustment pairs of its own.
-- The explicit link makes collect / release / apply / void unambiguous.

ALTER TABLE billing_line
  ADD COLUMN billing_correction_id TEXT REFERENCES billing_correction(id),
  ADD COLUMN carried_correction_id TEXT REFERENCES billing_correction(id);

ALTER TABLE billing_line
  ADD CONSTRAINT billing_line_correction_only_adjustment
  CHECK (billing_correction_id IS NULL OR source_kind = 'adjustment');

ALTER TABLE billing_line
  ADD CONSTRAINT billing_line_carried_correction_only_adjustment
  CHECK (carried_correction_id IS NULL OR source_kind = 'adjustment');

CREATE INDEX billing_line_correction
  ON billing_line (billing_correction_id)
  WHERE billing_correction_id IS NOT NULL;

CREATE INDEX billing_line_carried_correction
  ON billing_line (carried_correction_id)
  WHERE carried_correction_id IS NOT NULL;

COMMENT ON COLUMN billing_line.billing_correction_id IS
  'R-27, spec §2.7: the correction ledger row that owns this adjustment. Every line '
  'posted by a correction carries this link; supersede adjustment pairs leave it NULL. '
  'Lifecycle queries use this column, never trace_id or adjusts_billing_line_id alone.';
COMMENT ON CONSTRAINT billing_line_correction_only_adjustment ON billing_line IS
  'R-27: billing_correction_id is reserved for source_kind = adjustment; a correction '
  'never mutates or relabels an original billing line.';
COMMENT ON COLUMN billing_line.carried_correction_id IS
  'R-27 delta 2: the root correction whose supersede copy this adjustment carries. Both '
  'the negative credit copy and positive re-bill copy retain it; it is distinct from '
  'billing_correction_id, which means that the row itself is a correction.';
COMMENT ON CONSTRAINT billing_line_carried_correction_only_adjustment ON billing_line IS
  'R-27 delta 2: carried_correction_id is reserved for supersede adjustment rows.';

-- CORRECTION_DETECTED is the reason on the detector's override and correction credit
-- note. The reason-code vocabulary is global by (domain, code), so one catalog row is
-- sufficient for every legal entity.
INSERT INTO reason_code
  (id, legal_entity_id, domain, code, name_ar, name_en, requires_note, requires_approval)
SELECT md5('tajwal-seed:reason_code:billing:CORRECTION_DETECTED'),
       le.id,
       'billing',
       'CORRECTION_DETECTED',
       'اكتشاف تصحيح بعد الإصدار',
       'correction detected after issuance',
       false,
       false
  FROM legal_entity le
 WHERE le.is_default
ON CONFLICT (domain, code) DO NOTHING;

-- R-13 / INV-10: the new column follows billing_line's existing app-role grant;
-- no DELETE or TRUNCATE path is introduced by this link.
DO $$
DECLARE app text := current_setting('tajwal.app_role');
BEGIN
  EXECUTE format('REVOKE DELETE, TRUNCATE ON billing_line FROM %I', app);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE ON billing_line TO %I', app);
END
$$;
