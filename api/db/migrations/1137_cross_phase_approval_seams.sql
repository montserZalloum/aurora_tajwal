-- 1137 · cross-phase approval seams
--
-- Billing lines retain the instance id and fingerprint as historical basis. The P6
-- development/QA seed reset deliberately deletes approval_instance, so this evidence
-- must not hold a live FK to workflow state (PD-657, mirroring 1128).
ALTER TABLE billing_line
  DROP CONSTRAINT IF EXISTS billing_line_approval_instance_id_fkey;

-- Client participation is configured by a client_rep station on the dated approval
-- chain, never by a commercial-contract switch (PD-650).
ALTER TABLE commercial_contract
  DROP COLUMN IF EXISTS client_approval_enabled;
