# R04-H-006 — A-17 authorization could not be created because the QA clone has no overtime reason codes

- Class: **harness/setup**.
- Severity: blocks completion of the invoice gate for one source-authorized overtime item; it did not alter the B-1 price-resolution defect R04-E-005.
- Owner role: U-140/project_manager has the A-17 authorization permission. The only configured `audit.reason_code.create` role is U-152/super_admin, which was not used.
- Expected: the QA fixture includes a selectable `overtime_authorization` reason so the source-authorized QA-E03 item can be recorded through A-17.
- Actual: the A-17 reason picker had no matching option and the database contained zero `reason_code` rows for `overtime_authorization`; no authorization was saved.

As U-112/department_head, the owning T-7 queue was reviewed. Forty-one of the 42 July packaged items were confirmed as unauthorized and resolved through the owning screen. The retained source packet authorizes QA-E03 on 2026-07-25 for up to 6.25 hours, so that item was kept open pending A-17; the UI could not create its authorization. The post-resolution B-2 preview reports one open queue item. No super-admin or direct SQL/API write was used to bypass the missing reason-code fixture.

Evidence: `data/r04d-t7-july-ot-resolutions.json` (41 resolved, one source-supported item preserved); `data/r04d-a17-setup-failure.json` (U-140 role, picker timeout, zero lookup rows, no saved authorization); `data/r04d-t7-post-resolution-queue.json`; `data/r04d-invoice-issue.json`; source attachment `private-r03/attachments/QA-E03-OT-auth-2026-07-25.pdf` (synthetic QA source).

## Delta 6 resolution — reason-code setup completed; A-17 remains blocked by R04-E-007

U-152 created the labelled QA `overtime_authorization` reason code through the dedicated OT reason-code screen, and the reason is visible in A-17. The A-21 smoke passed 1/1. The R04-H-006 fixture gap is therefore resolved. The merged implementation documents that A-6 owns the `ss` and `advance` reason lists while OT authorization reasons stay on A-21 (`app/src/pages/admin/A06Lookups.tsx:52-59`; `app/src/pages/admin/A21ReasonCodes.tsx:21-27`); accordingly the existing `a21` action was used instead of extending `a6.createLookup` to write an unrelated lookup domain. No direct API/SQL write was used.

The subsequent A-17 attempt still could not save the source-backed authorization: the QA person was absent from the successful person-list response, and U-112's requester-list requests returned HTTP 403 for `iam.user_account.read`. See `data/r04e-a21-overtime-reason-code.json`, `data/action-smoke-a21-r04e.log`, `data/r04e-a17-picker-diagnostic.json`, and issue R04-E-007. T-7 resolved 41 other July items as unauthorised and preserved the one QA-E03 source item; `data/r04e-t7-july-ot-resolutions.json` and `data/r04e-t7-owner-queue-postread.json`.
