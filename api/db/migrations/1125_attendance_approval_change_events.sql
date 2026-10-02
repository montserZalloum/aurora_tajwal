-- 1125 · attendance approval change reconciliation (PD-658)

ALTER TABLE approval_instance_event
  DROP CONSTRAINT approval_instance_event_event_type_check,
  ADD CONSTRAINT approval_instance_event_event_type_check
    CHECK (event_type IN (
      'changed_after_submit', 'returned_holder_edit', 'change_reconciled', 'approval_invalidated'
    ));

ALTER TABLE notification DROP CONSTRAINT notification_kind_check;
ALTER TABLE notification ADD CONSTRAINT notification_kind_check CHECK (kind IN (
  'assignment','escalation','rejection','close_state_change','device_silent','sla_breach',
  'reverification_due','reverification_lapsed','delegation_started','delegation_ended',
  'client_approval_pending','batch_completed','close_target_alert','invitation',
  'contract_expired','classification_missing','report_ready','approval_changed'
));

COMMENT ON CONSTRAINT approval_instance_event_event_type_check ON approval_instance_event IS
  'PD-658: post-submit drift, returned-holder correction, completed approval invalidation, or reconciliation evidence.';
COMMENT ON CONSTRAINT notification_kind_check ON notification IS
  'Closed notification kinds include approval_changed for attendance sheet fingerprint reconciliation.';
