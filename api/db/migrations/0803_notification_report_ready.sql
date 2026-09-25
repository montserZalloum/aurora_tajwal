-- 0803 · Report-run completion is an in-system notification (Phase 8 spec §2.3; R-3, A-13).
ALTER TABLE notification DROP CONSTRAINT notification_kind_check;
ALTER TABLE notification ADD CONSTRAINT notification_kind_check CHECK (kind IN (
  'assignment','escalation','rejection','close_state_change','device_silent','sla_breach',
  'reverification_due','reverification_lapsed','delegation_started','delegation_ended',
  'client_approval_pending','batch_completed','close_target_alert','invitation',
  'contract_expired','classification_missing','report_ready'
));
COMMENT ON CONSTRAINT notification_kind_check ON notification IS 'Closed notification kinds include report_ready for report completion (Phase 8 spec §2.3; R-3, A-13).';
