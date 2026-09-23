-- 0711 — a supersede is requested by one user and executed by a second (phase 7, R-23, PD-498)
--
-- Spec §2.6: «Supersede an issued invoice = issue a full credit note for it and open a replacement
-- draft linked both ways, in one transaction». 0704's `credit_note_second_approver` CHECK says an
-- issued credit note names an approver who is not its preparer. The owner ruled (23 Sep 2026) that
-- the four-eyes rule wins: one user REQUESTS the supersede, a second user APPROVES it, and the
-- approval runs the one transaction — the credit note is issued with prepared_by = the requester
-- and approved_by = the approver. No CHECK is relaxed.
--
-- The pending request needs a home. It is the credit note itself, created at request time in
-- `pending_second_approval` with no lines, and marked `purpose = 'supersede'` so the correction
-- detector (P7-T10, R-16: «create or append to a draft credit note per invoice») never appends a
-- correction to it and B-6 can tell the two apart. One open supersede per invoice.
--
-- The approval transaction must move the original to `superseded` naming a replacement that does
-- not exist yet, while `invoice_one_live_per_scope` (0704) forbids inserting the replacement DRAFT
-- beside the still-`issued` original. The FK `invoice.superseded_by_invoice_id` is therefore made
-- DEFERRABLE INITIALLY DEFERRED: the service updates the original first (naming the id it is about
-- to insert), then inserts the replacement, and the FK is checked at COMMIT. A dangling id still
-- cannot be committed.
--
-- 0711 was reserved for `billing_run` by R-15; that table moves to 0712 (P7-T09).

ALTER TABLE credit_note
  ADD COLUMN purpose TEXT NOT NULL DEFAULT 'correction'
    CHECK (purpose IN ('correction', 'supersede'));

COMMENT ON COLUMN credit_note.purpose IS
  'R-23 / PD-498. `correction` — a credit note P7-T10''s detector or B-6 prepares (R-16). '
  '`supersede` — the FULL credit note of an invoice supersede: created as the pending request '
  '(`pending_second_approval`, no lines) by the requester, issued with its lines by a second user '
  'in the same transaction that opens the replacement draft (spec §2.6). The detector never '
  'appends to a supersede credit note.';

-- One open supersede per invoice: a second request while one is pending is refused.
CREATE UNIQUE INDEX credit_note_one_open_supersede
  ON credit_note (invoice_id)
  WHERE purpose = 'supersede' AND status <> 'void';

DO $$
DECLARE
  fk_name TEXT;
BEGIN
  SELECT c.conname INTO fk_name
    FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
   WHERE c.conrelid = 'invoice'::regclass
     AND c.contype = 'f'
     AND a.attname = 'superseded_by_invoice_id';
  IF fk_name IS NULL THEN
    RAISE EXCEPTION '0711: no FK found on invoice.superseded_by_invoice_id';
  END IF;
  EXECUTE format(
    'ALTER TABLE invoice ALTER CONSTRAINT %I DEFERRABLE INITIALLY DEFERRED', fk_name);
END
$$;
