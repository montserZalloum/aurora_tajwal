-- PD-683: an offline sheet-sign refusal keeps the authoritative blockers on its durable
-- receipt, including when the tablet replays the idempotency key later.
ALTER TABLE sync_outbox_receipt
  ADD COLUMN rejection_details JSONB,
  ADD CONSTRAINT sync_outbox_receipt_rejection_details_shape CHECK (
    rejection_details IS NULL
    OR (result = 'rejected' AND jsonb_typeof(rejection_details) = 'object')
  );

COMMENT ON COLUMN sync_outbox_receipt.rejection_details IS
  'Structured deterministic refusal details. DailySheetNotReady stores its department/day and attendance blockers so an offline tablet receives the same explanation on replay.';
