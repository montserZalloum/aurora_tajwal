-- 0720 · four verbs for the rules-engine audit trail RE-006 found missing
--
-- Rules-engine QA run 01 (26 Sep 2026), RE-006: forking a rule set and running a
-- completeness check wrote no `audit_event` row at all — `fork` was already in the
-- CHECK constraint (0107) but `RuleSetService.fork()` never called the writer, and
-- nothing recorded a completeness-check run, a warning acknowledgement, or (RE-013's
-- new capability) a rebase. `retire` (RE-005's soft-delete of a draft) is a distinct
-- act from an individual rule's `archive` — retiring the whole SET is not the same
-- fact as archiving one RULE inside it, and the existing vocabulary has no word for
-- either "I ran a check" or "I signed off on a warning".
--
-- 0107's own comment is why each of these is a new word rather than a reuse of
-- `update`/`read`/`confirm`: "an open [vocabulary] is one in which `suspend`,
-- `suspended` and `suspension` all appear and no report can count them... adding a
-- verb is a migration, which is the point: it makes somebody say what happened,
-- once, for everybody."
--
--   run          a completeness check (or a dry run) was executed against a set.
--   acknowledge  a human accepted one or more completeness warnings by code.
--   retire       a draft or dry_run_ready rule set was withdrawn, never activated.
--   rebase       a stale draft's own edits were replayed onto the current active set.

ALTER TABLE audit_event DROP CONSTRAINT audit_event_action_check;

ALTER TABLE audit_event ADD CONSTRAINT audit_event_action_check
  CHECK (action IN (
    'create', 'update', 'archive', 'read', 'login', 'logout', 'login_failed',
    'activate', 'fork', 'approve', 'reject', 'apply', 'void', 'export', 'import',
    'merge', 'suspend', 'deactivate', 'flip', 'confirm', 'unconfirm',
    'run', 'acknowledge', 'retire', 'rebase'));
