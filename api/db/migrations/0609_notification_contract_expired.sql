-- 0609 · notification.kind gains `contract_expired` (PD-464)
--
-- Spec §2.9's cascade: «commercial_contract.valid_to < today → every external account
-- scoped inside that client with no other live contract → suspended + notification to
-- the commercial owner». Spec §1.4's fourteen kinds had no name for that notification;
-- P6-T07 shipped it as `escalation`, which N-1 would label تصعيد. A fifteenth kind says
-- what happened. The CHECK is swapped; nothing is backfilled (no row carries it yet).

ALTER TABLE notification DROP CONSTRAINT notification_kind_check;
ALTER TABLE notification ADD CONSTRAINT notification_kind_check CHECK (kind IN (
  'assignment', 'escalation', 'rejection', 'close_state_change',
  'device_silent', 'sla_breach', 'reverification_due',
  'reverification_lapsed', 'delegation_started', 'delegation_ended',
  'client_approval_pending', 'batch_completed', 'close_target_alert',
  'invitation', 'contract_expired'));
