-- 0107 · three audit actions phase 1 performs, and the invitation's real home
--
-- Two corrections to phase-0 shapes that phase 1 is the first to actually exercise.
-- Both are here rather than as edits to 0004 and 0105 because a merged migration is
-- never edited (CONVENTIONS §3); a fix is a new migration in the same phase range.
--
-- ONE — the audit vocabulary is missing three of the things phase 1 does.
--
-- `audit_event.action` is a closed CHECK, which is right: an open vocabulary is one
-- where `suspended`, `suspend` and `suspension` all appear and no report can count
-- them. But it was written against phase 0's own verbs, and phase 1 performs three it
-- has no word for:
--
--   merge       gate.md requires `audit_event(action = merge)` to carry the reason.
--               Recording the most irreversible act in the identity module as an
--               `update` would leave the one event nobody may lose indistinguishable
--               from a corrected spelling.
--   suspend     spec §2.5: the re-verification lapse job writes
--               `audit_event(action = suspend, reason = 'reverification lapsed')`.
--               This is the event that proves silence deactivated an account rather
--               than a person deciding to — the whole point of the clock.
--   deactivate  §5.8's deactivate/offboard. Distinct from `archive`, which is what
--               happens to a business row: an account is not archived, its holder is
--               refused entry, and `user_account.deactivated_at` is already its own
--               column.
--
-- TWO — an invitation belongs to an ACCOUNT, not to a client link.
--
-- 0105 put `invitation_token_hash` and `invitation_expires_at` on
-- `external_user_link`, because §5.8 discusses invitations under the client-rep
-- lifecycle. But spec §4 exposes `POST /users/{id}/accept-invitation` for both realms
-- and `inviteUserSchema` accepts `realm: 'staff'`, so as it stood a staff invitation
-- had nowhere to put its token and the endpoint was unimplementable for half the
-- accounts it serves. The columns move to `user_account`, where `status = 'invited'`
-- and `password_hash NULL` already live — one mechanism, both realms, no second copy.
-- (Phase 6 creates an `invitation_token` table and supersedes this; until then the
-- columns are what makes the declared endpoint real.)

-- ------------------------------------------------- the three missing actions
ALTER TABLE audit_event DROP CONSTRAINT audit_event_action_check;

ALTER TABLE audit_event ADD CONSTRAINT audit_event_action_check
  CHECK (action IN (
    'create', 'update', 'archive', 'read', 'login', 'logout', 'login_failed',
    'activate', 'fork', 'approve', 'reject', 'apply', 'void', 'export', 'import',
    'merge', 'suspend', 'deactivate'));

COMMENT ON COLUMN audit_event.action IS
  'A CLOSED vocabulary, deliberately. An open one is a vocabulary in which `suspend`, '
  '`suspended` and `suspension` all appear and no report can count them. Adding a verb '
  'is a migration, which is the point: it makes somebody say what happened, once, for '
  'everybody.';

-- --------------------------------------------- the invitation, on the account
ALTER TABLE user_account
  ADD COLUMN invitation_token_hash TEXT,
  ADD COLUMN invitation_expires_at TIMESTAMPTZ;

COMMENT ON COLUMN user_account.invitation_token_hash IS
  'The HASH of a one-time invitation token (72 h). The token itself is sent to the '
  'person and never stored — a table holding live tokens is a table whose backup grants '
  'access. Serves both realms: a staff account and a client rep get their first password '
  'the same way.';

ALTER TABLE external_user_link
  DROP COLUMN invitation_token_hash,
  DROP COLUMN invitation_expires_at;
