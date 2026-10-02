-- 1130 · Approval routing station handovers need an in-system arrival notice (P5a).
ALTER TABLE notification DROP CONSTRAINT notification_kind_check;
ALTER TABLE notification ADD CONSTRAINT notification_kind_check CHECK (kind IN (
  'assignment','escalation','rejection','close_state_change','device_silent','sla_breach',
  'reverification_due','reverification_lapsed','delegation_started','delegation_ended',
  'client_approval_pending','batch_completed','close_target_alert','invitation',
  'contract_expired','classification_missing','report_ready','approval_changed','approval_arrived'
));
COMMENT ON CONSTRAINT notification_kind_check ON notification IS
  'Closed notification kinds include approval_changed (PD-658) and approval_arrived for a daily sheet reaching an approval station (P5a).';
