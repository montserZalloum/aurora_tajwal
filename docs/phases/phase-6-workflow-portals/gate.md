# Phase 6 — exit gate

## 1. PRD §9 gate, verbatim

> **Case group M green** *(v1.1 — this phase had no case bank at all)*; rejection steps **exactly one station**; payroll proceeds with client approval outstanding; 14,136 person-days approved in one reasoned batch with per-day audit; the authorisation matrix green at portal scope

PRD §8.3 on Group M: *"authored, not corpus-derived … an authored case is weaker evidence than a reproduced cell, and the acceptance report says so."* Every file below carries `describe('M<n> (authored) …')` and `STATUS.md` records the group as **authored evidence**.

## 2. Automated — `pnpm gate:phase 6` (plus `pnpm gate` green)

### Group M — authored cases (`api/test/cases/m/`)

| Test file | Proves |
|---|---|
| `m1-rejection-one-station.spec.ts` | On a chain with client approval **ON** (supervisor → client → HR → payroll intake) and one with it **OFF**: a reject at HR moves the record to `sequence − 1` (client station recorded as `to_station_id`; the subject lands on the supervisor as the previous *holding* station with the client item re-opened — spec §2.4) and, with it OFF, to the supervisor; a reject at the supervisor returns the record to `captured`; `reason_code_id` is mandatory (422 without); `payable_seconds` and `device_seconds` are byte-identical before and after and `subject_hours_snapshot` equals them; the other 30 records of the same sheet keep moving (non-blocking); a client rejection of a *pending* item records the action, notifies creator and supervisor, and does not move `current_station_id` |
| `m2-payroll-proceeds-client-outstanding.spec.ts` | Supervisor approves 40 records on a client-ON chain → 40 `client_approval` items `pending` **and** the 40 records are at HR in the same transaction; HR and payroll intake approve → `payroll_eligible = true` for all 40 while the items are still `pending`; the eligibility expression does not reference `client_approval` (assert on the generated column's definition); a later client approval changes only the item; `GET /approvals/client/pending` ages the 40 and names the oldest |
| `m3-bulk-approve-except-flagged.spec.ts` | The 456 × 31 shutdown fixture at the supervisor station: `POST /batch` with `expected_count = 14111` approves 14,111, excludes the 25 flagged with their reasons, writes **one `approval_batch` and 14,111 `approval_action` rows with that `batch_id`**, one per person-day; `expected_count = 14136` → 409 `CountMismatch {current_count: 14111, flagged_count: 25}`; without a `station_view_receipt` → 409 `ExceptionsNotViewed`; an actor with `workflow.approval.act` but not `.batch` → 403; the 25 stay at the station with their own `current_station_since`; the response's `excluded[]` lists all 25 |
| `m4-delegation-and-dual-approval.spec.ts` | A dated, scoped delegation lets the delegate act at the station inside the scope only (outside scope → 403; outside dates → 403; other realm → 422 at creation); the action carries `actor_id`, `acting_for_user_id`, `delegation_id` and the history renders «نيابةً عن»; at a **dual** station the delegator's own approval plus the delegate's approval *for the same delegator* → 409 `SameApproverTwice`; two distinct persons complete it; a **rotating** station completes on the first approval |
| `m5-authorisation-matrix-portal-scope.spec.ts` | Generated from `api/test/authz/matrix.ts`: every `(role, permission)` and `(role, entity, field)` row at portal scope asserted; an `external` session with a directly inserted staff role row still gets 403 on every staff permission (realm first); JPMC's rep requesting a Cementra department sheet → 403 and an `audit_event` of the attempt; JPMC's rep reading their own sheet never receives `person.national_id`, `pay_rate`, `ss_registered_wage` or bank fields (`hidden`), and the response is audited as one sheet read naming the record ids; an `external_client_admin` can invite/re-verify/offboard reps of their own client only |
| `m6-external-reverification-lapse.spec.ts` | Invite → `invited`, token single-use, 7-day expiry; accept → `active`, `reverify_due_at = now + contract.reverification_days` (90 default, per-contract override respected); the daily job at `due − 7 d` writes `reverification_due` to the sponsor; at `due + 1 d` the account is `suspended`, sessions revoked, `reverification_lapsed` sent to sponsor and commercial owner; re-verify restores `active` and advances the due date; the job is idempotent across two runs |
| `m7-contract-expiry-cascade.spec.ts` | `commercial_contract.valid_to < today` → every external account scoped inside that client with no other live contract → `suspended` + notification to the commercial owner; an account whose client has a second live contract is untouched; offboarding by the client side (`side = client`) and by Tajwal both deactivate, revoke sessions, end delegations and close scopes |
| `m8-two-step-close-segregation.spec.ts` — **needs phase 5** | `propose-close` by a payroll accountant, `approve-close` by the same user → 409 `ProposerIsApprover`; by HR → closed, `approval_action(subject_kind = accounting_period)` × 2, `close_state_change` notifications to the department's stations; with an open `unauthorised_overtime` item → 409 `CloseBlocked` listing items by kind with owners; after an `override` with reason by `payroll.period.override_close` → allowed; the target-day job writes `close_target_alert` and **blocks nothing**; `reopen` without `payroll.period.reopen` → 403, with it but without a reason → 422 |
| `m9-sla-escalation.spec.ts` | A record past the station's `turnaround_sla_hours` → one `sla_breach` notification per user holding `escalates_to_role_id` within scope, `escalated_at` set, no duplicate on the next run (dedupe key); a queue item past `due_at` → escalation to the `queue_sla` rule's role; `blocks_close` kinds appear in `closeBlockers`; a `client_approval` past the client station's SLA → `client_approval_pending` to the commercial owner and `escalated_at` on the item; P-1's `/approvals/stats` shows the department's breach count |
| `m10-notifications-only-channel.spec.ts` | `api/package.json` has no mail/SMS transport dependency (grep list: `nodemailer`, `sendgrid`, `ses`, `twilio`, `mailgun`, `postmark`); every producer in spec §2.11 writes a `notification` row (rejection, assignment, escalation, close change, delegation start/end, invitation, re-verification, batch completed, device-silent from a simulated phase-3 event); the SSE stream delivers `{id, kind}` to the connected recipient within 2 s; `read` and `read-all` mutate only `read_at`; `notification` is partitioned monthly |
| `m11-chain-shape-and-dating.spec.ts` | Chain resolution picks department > work package > site > client > legal entity; two chains at the same specificity overlapping in time → constraint error; toggling `client_approval_enabled` forks a dated successor and a subject already in flight finishes on its original chain; stations must have `role_id` in the chain's realm expectations (`is_external` ⇔ external-realm role) |
| `m12-employee-portal-own-data-only.spec.ts` | An `employee_self_service` session sees `/portal/me/*` for its own `person_id` only; another person's id → 403 and audited; the payslip payload carries `ss_employee` and `ss_employer_display` lines and remaining advances (skipped with a note if phase 5 is absent); a leave request creates a pending `leave_request` and notifies the approver role; the screens are reachable with `portal.employee.view` and nothing else |

### Invariants

| Test file | Proves |
|---|---|
| `api/test/invariants/inv-14-portal.spec.ts` | `held_by ≠ released_by` cannot be defeated through delegation: a delegate acting for the holder → 409 on release; likewise `proposed_by ≠ approved_by` for the close and the dual-station distinctness — all evaluated on `coalesce(acting_for_user_id, actor_id)`; an external-realm session can neither hold nor release anything (403, realm first) |

### Platform checks under `api/test/gates/p6/`

| Test file | Proves |
|---|---|
| `append-only-actions.spec.ts` | `UPDATE`/`DELETE` on `approval_action` and `approval_batch` as the application role raise; `notification.read_at` is the only updatable column |
| `client-item-reopen-on-edit.spec.ts` | A phase-3 adjustment or a phase-2 flip on a record with an `approved` client item sets it to `reopened`, `reopened_count + 1`, and notifies the client's approvers; the earlier approval action remains |
| `batch-transactionality.spec.ts` | A failure injected at subject 9,000 of 14,136 rolls back the batch, all actions and all state moves; a retry with the same `Idempotency-Key` returns the stored 409, a fresh key succeeds |
| `portal-read-audited.spec.ts` | One `audit_event(action = read, entity_type = attendance_sheet)` per sheet view with every record id; none per cell |

### Frontend (`app/test/pages/`)

`a14.spec.tsx`, `a19.spec.tsx`, `a18-delegations.spec.tsx`, `c01.spec.tsx`, `c02.spec.tsx`, `s01.spec.tsx`, `n01.spec.tsx`, `p11-two-step.spec.tsx`, `app/test/sse-bell.spec.tsx` — msw against the OpenAPI examples; C-1/C-2/S-1 assert ≥ 44 px targets and `text-sm` base (DS-54) and that the batch button's two numbers are the server's, not the rendered rows' length.

## 3. Manual — in the running app (`pnpm db:up && pnpm db:migrate && pnpm db:seed && pnpm dev`)

1. Log in as the seeded JPMC client rep (external realm): the sidebar shows C-1, C-2 and N-1 only; the status bar names the realm; a deep link to `/admin/users` renders the locked view and the attempt appears in the audit endpoint.
2. C-1 for JPMC / التعدين — شفت A / a seeded date: the primary button reads «اعتماد N يوم-شخص؛ M مؤشَّرة تبقى للمراجعة» with the server's numbers; press it; the history drawer lists one action per person-day with the batch id; the M flagged rows remain with their reasons.
3. Reject one worker-day with a reason; log in as that department's supervisor; the record is at the supervisor station with the **same hours**, the reason visible; approve it again → it reaches HR while the client item shows «معاد فتحه».
4. Try to open a Cementra department in C-1 by editing the URL → 403 page; the audit endpoint shows the attempt with the rep's id.
5. A-18 → delegations: create a delegation from the JPMC supervisor to a colleague for next week, scope = that department, station = supervisor; log in as the colleague (date-shifted fixture); approve a record; the history shows «نيابةً عن»; at the dual client station try to satisfy both approvals with one person through delegation → the error names `SameApproverTwice`.
6. A-14: toggle client approval off for a Golden department → the UI explains a dated chain fork; a record created after the toggle skips the client item; one created before still has its item.
7. A-19: change a queue kind's `blocks_close` in a draft set → activate through A-9 → P-11 (phase 5 present) lists that kind under blockers with the owner; propose the close as the payroll accountant, approve as HR; attempt both with one user → the error names the segregation.
8. Simulate the clock past a rep's `reverify_due_at` (fixture) → the rep's next login is refused with the lapse message; re-verify from A-18 as the sponsor → login works.
9. S-1 on a phone-width viewport (375 px): one column, ≥ 44 px targets, the slip shows both SS shares and «لماذا هذا الرقم؟» opens the trace (phase 5 present); submit a leave request; N-1 for the approver shows it live without a reload.
10. N-1: filter by kind and read state; mark all read; the status-bar badge drops to zero; a new escalation (trigger the job manually) makes it rise without a reload.

## 4. Performance (PRD §7.1 and PLAN)

| Target | Dataset | Budget | How |
|---|---|---|---|
| Client-portal daily sheet, first paint | 456 rows | < 1.5 s | `api/test/perf/portal-sheet.perf.ts` (`@perf`) + a browser timing on C-1 |
| Approve-all-except-flagged | 14,136 subjects | < 10 s, one transaction, one action per subject | `api/test/perf/batch-14136.perf.ts` |
| Escalation job | seeded three-year dataset | < 30 s, idempotent | `api/test/perf/escalation.perf.ts` |

## 5. Evidence to record in `STATUS.md`

Per-file pass counts for Group M (labelled **authored**), the matrix suite's row count at portal scope, the batch timing and row counts (14,111 approved / 25 excluded), the portal first-paint timing, which tests were skipped as `blocked on phase 5` (M8, the S-1 slip half of M12), the commit hash of the gate run, and the path of `docs/ops/pentest-scope.md`.
