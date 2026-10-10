-- 1192 · the `delete` audit verb (PD-720 §3)
--
-- Removing an attendance chain that no approval has used deletes its row and its stations.
-- None of the existing verbs says that: `archive` keeps the row, `void` is a document
-- cancellation. 0720's rule holds: a new verb is a migration, so somebody says what happened.
--
--   delete  a row was removed outright, with its children (approval_chain and approval_station).

ALTER TABLE audit_event DROP CONSTRAINT audit_event_action_check;

ALTER TABLE audit_event ADD CONSTRAINT audit_event_action_check
  CHECK (action IN (
    'create', 'update', 'archive', 'read', 'login', 'logout', 'login_failed',
    'activate', 'fork', 'approve', 'reject', 'apply', 'void', 'export', 'import',
    'merge', 'suspend', 'deactivate', 'flip', 'confirm', 'unconfirm',
    'run', 'acknowledge', 'retire', 'rebase', 'delete'));
