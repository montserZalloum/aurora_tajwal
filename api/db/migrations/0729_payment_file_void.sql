-- 0729 · E2E-R02-011 — a payment file can be VOIDED before it is transmitted
--
-- Owner ruling (28 Sep 2026): an instruction inside a `generated` file may not be edited
-- until its file is voided, and voiding FREES its instructions (`payment_file_id` cleared)
-- for edit and regeneration. `payment_file.status` had no value for "cancelled before
-- transmission": `recalled` names a file that WAS sent (runbook 4) and `transmitted` a live
-- one, so a void would have had to masquerade as one of the two.
--
-- This adds `voided` and the three attribution columns recall already carries, plus the
-- completeness CHECK the house style uses (a status that names a human decision carries
-- who/why/when). A voided file stays as history — the row is never deleted (INV-10) and its
-- bytes stay in the object store — and its instructions are FREED in the same transaction.

ALTER TABLE payment_file DROP CONSTRAINT payment_file_status_check;
ALTER TABLE payment_file
  ADD COLUMN voided_at           TIMESTAMPTZ,
  ADD COLUMN voided_by           TEXT REFERENCES user_account(id),
  ADD COLUMN void_reason_code_id TEXT REFERENCES reason_code(id);
ALTER TABLE payment_file
  ADD CONSTRAINT payment_file_status_check
    CHECK (status IN ('generated', 'transmitted', 'recalled', 'voided'));
ALTER TABLE payment_file
  ADD CONSTRAINT payment_file_voided_is_complete CHECK (
    status <> 'voided'
    OR (voided_at IS NOT NULL AND voided_by IS NOT NULL AND void_reason_code_id IS NOT NULL));

COMMENT ON COLUMN payment_file.voided_at IS
  'E2E-R02-011. When a generated (untransmitted) file was voided; NULL otherwise. The '
  'instructions it held were freed (payment_file_id = NULL) in the same transaction, so a '
  'corrected instruction can be regenerated; the row and its bytes remain as history.';
