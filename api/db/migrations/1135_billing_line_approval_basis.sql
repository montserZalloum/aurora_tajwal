-- 1135 · pin attendance-backed billing lines to the approval cycle priced (PD-657 / delta 1).
-- A later completed cycle must not make a line from an earlier cycle issuable.

ALTER TABLE billing_line
  ADD COLUMN approval_instance_id TEXT REFERENCES approval_instance(id),
  ADD COLUMN approved_fingerprint TEXT,
  ADD CONSTRAINT billing_line_approval_basis_pair
    CHECK ((approval_instance_id IS NULL) = (approved_fingerprint IS NULL));

COMMENT ON COLUMN billing_line.approval_instance_id IS
  'The completed approval cycle whose sheet was priced for this attendance-backed line.';
COMMENT ON COLUMN billing_line.approved_fingerprint IS
  'The approved sheet fingerprint captured when the attendance-backed billing line was priced.';
