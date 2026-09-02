# Phase 6 — Workflow, portals and access

## 1. Objective

At the end of this phase a person-day travels through a real approval chain instead of sitting in a status column: supervisors, client reps and HR act on it one station at a time or 14,136 at a time, every action is a per-subject audit row, rejections step back exactly one station without touching the number, and payroll never waits for the client. Client reps log into their own realm and see only their own sites; employees see their own data on a phone-width screen of the same app; every escalation, rejection and close-state change arrives as an in-system notification, because there is no other channel. The month's close becomes a two-person act with a target day that alerts rather than locks.

## 2. PRD mapping

PRD phase **P6** (`docs/PRD.md` §9, line 2503 at commit `2894954`). Modules (§2.3): surfaces `workflow` and `portals` in full; `iam` completion (delegation behaviour, the external-user lifecycle whose tables phase 1 created); a `notification` service under `workflow`. Runs after phase 4 and **in parallel with phase 5**; the two-step close and the employee slip are the pieces that need phase 5 and are sequenced last (`tasks.md` wave 2–3).

## 3. Prerequisites

- **Phase 4 gate green** (this phase's `blocked by`). Phase 3's `attendance_record.status` / `current_station_id` and `review_queue_item.due_at` / escalation columns exist; phase 0's IAM kernel (realms, `ScopeContext`, `project()`, the matrix generator) and audit spine exist; phase 1's `delegation` and `external_user_link` tables exist with no behaviour.
- **Phase 5 for two tasks only**: `accounting_period` with `propose-close` / `approve-close` (wave 2 task P6-T08) and the assembled slip endpoint for S-1 (wave 3 task P6-T14). If phase 5 is not done when this session starts, do everything else first and record the two tasks as `blocked on phase 5` in `STATUS.md`; do not stub payroll.
- **Decisions consumed** (`DECISIONS.md`): DD-11 portal language — shipped default Arabic UI with Latin numerals and codes, i18n keys present, no second locale; PD-3 realms — signed-cookie sessions, `external` realm enforced at authorisation before any role check; PD-16 model policy.
- **Third meeting**: §1.3 (SLAs and escalation are closed scope), §2.3 (employee portal = responsive screens of the same SPA, touch class; back-office = density class; no third class), §5.2 (override actions are permissioned to named roles — the approve/apply split of phase 0's `override` is what the close override uses).
- No customer deliverable gates this phase. Group M has **no corpus behind it** (PRD §8.3): its tests are authored, and `gate.md` says so on every file.

## 4. Scope

**In**

- Approval chains resolved per client/department, dated; stations with role, external flag, dual/rotating, `turnaround_sla_hours`, `escalates_to_role_id`; the default five-station chain seeded for every department (client station present only where `client_approval_enabled`).
- The subject state machine on `attendance_record` (phase 3 columns), single approve/reject, **rejection = one worker, one day, reasoned, non-blocking, exactly one station back, number untouched** (`FR-WFL-3`).
- **Approve-all-except-flagged** as the primary action: one `approval_batch` + one `approval_action` per subject; the flag predicate computed server-side; the count stated on the action must match; exclusions returned; bulk permission separate; "viewed the exceptions" required above a threshold.
- **Payroll decoupled from client approval** (`FR-WFL-4`): the client station is a parallel gate for the invoice, never a holding station for payroll (spec §2.4 — the one design decision this phase makes on its own; §8 records it).
- Station SLAs and queue-kind SLAs with an escalation job, in-system notifications, the P-1 "why is this department late" counts, `blocks_close` honoured by the close proposal, client-side aging and the days-of-revenue-pending figure for phase 7.
- **Two-step close** on phase 5's mechanics: `close_policy` (owner roles and target day per department), propose ≠ approve, target day alerts rather than locks, blocking items listed by kind with owners, reopen with top permission and reason (`FR-WFL-5`).
- **Delegation behaviour**: dated, scoped, optionally per station; the delegate acts with the delegator's rights inside that scope and the action records `acting_for`; dual approval cannot be satisfied by one person through delegation.
- **External-user lifecycle**: invitation into the `external` realm, acceptance, re-verification (90 days default per contract), automatic lapse to `suspended`, offboarding by either side, commercial-contract expiry cascade; the client's own delegated admin.
- **Client portal** (C-1, C-2, touch): scoped by a mandatory predicate, every sheet view audited, approve/reject with reason, history, dual and rotating approvers.
- **Employee portal** (S-1, touch, responsive, same SPA): own data, attendance, assembled slip with both SS shares, advance balance, leave and advance requests.
- **Notification centre** (N-1) and the notification service: kinds, routing, read state, SSE push; the only channel.
- Screens A-14, A-19, A-18 (delegations half), C-1, C-2, S-1, N-1 wired; the authorisation matrix extended to portal scope and regenerated.

**Out** (owned elsewhere)

- The close snapshot, versions, payment file, `accounting_period` itself → phase 5. This phase adds policy, segregation and blocking on top.
- Queue-kind SLA *defaults* and `review_queue_item` creation → phase 3. This phase adds the UI (A-19), the escalation job and the close effect.
- The invoice's use of the client approval state, days-of-revenue-pending on B-4 → phase 7 reads what this phase exposes.
- Report-side views of approvals and audit (RP-3, RP-4) → phase 8.
- Email, SMS, push to devices — none; `FR-WFL-4` and requirements §4.11 rule them out.
- A separate mobile app — none (third meeting §2.3).

## 5. Deliverables (checklist)

From PRD §9's P6 row — *approval chains with SLA and escalation, bulk approve-except-flagged, client portal, employee portal, delegation and external-user lifecycle, notification centre, two-step close* — expanded:

- [ ] `approval_chain`, `approval_station`, `approval_action`, `approval_batch` (PRD §3.2.8) + `notification`, `close_policy`, `station_view_receipt`, `invitation_token` (PLAN)
- [ ] Chain resolution (most specific dated chain for a subject) and the subject state machine; single act; reject one station back with the number asserted unchanged
- [ ] Bulk approve-except-flagged: flag view, batch endpoint with stated count and exclusions, separate permission, view receipt above threshold; 14,136 person-days in one reasoned batch
- [ ] Client station as a parallel gate; `client_approval` state readable by billing; payroll intake eligibility independent of it
- [ ] Escalation job (stations + queue kinds), SLA breach notifications, `blocks_close` enforcement, client aging + days-of-revenue-pending
- [ ] `close_policy`, propose/approve segregation, target-day alert, blocking list, reopen with reason (on phase 5's endpoints)
- [ ] Delegation in the permission guard; `acting_for` on actions; dual-approver distinctness across delegation
- [ ] External lifecycle: invite, accept, re-verify, lapse, offboard, contract-expiry cascade; `external_client_admin` role
- [ ] Portal API: client sheets (scoped, audited), employee `me/*`, leave and advance requests
- [ ] Notification service: routing rules, dedupe, SSE, read state; subscriptions to phase 3's device-silent event and phase 5's close-state changes
- [ ] Authorisation matrix rows at portal scope; regenerated suite green
- [ ] Screens A-14, A-19, A-18 (delegations), C-1, C-2, S-1, N-1 on real data; P-1 and P-11 gain the SLA/blocking pieces this phase owns
- [ ] Seeds: default chains per department, client reps as external accounts, delegations, notifications; the 456 × 31 batch fixture
- [ ] Pen-test scope document for the portal and the payment-file path (PRD §8.5, before P9)

## 6. Screens

| Screen | Device | Needs from the API | Prototype file |
|---|---|---|---|
| A-14 Approval chains | Desktop | chains per client/site/department with stations; client approval on/off; station role, dual/rotating, SLA, escalation role; in-flight counts per station | `app/src/pages/admin/A14ApprovalChains.tsx` |
| A-19 Queue SLAs & escalation | Desktop | per queue kind: `queue_sla` rule (due-after, escalates-to, blocks-close) through the rules path; per station: turnaround, escalation role; oldest overdue items across queues | `app/src/pages/admin/A19QueueSlas.tsx` |
| A-18 External users & delegations (delegations half; invitations half is phase 1) | Desktop | delegations list with status; create/end; scope and station pickers; the invitation tab from phase 1 gains re-verify/offboard actions if phase 1 left them read-only | `app/src/pages/admin/A18ExternalUsers.tsx` |
| C-1 Client portal — daily sheet | **Touch** | scoped daily sheet for one department/date; flags; approve one; **approve-all-except-flagged** with the count on the button; reject with reason; history; dual-approver state | `app/src/pages/portal/C01ClientDaily.tsx` |
| C-2 Client portal — monthly sheet | **Touch** | same, per month; per-employee row flags; monthly batch | `app/src/pages/portal/C02ClientMonthly.tsx` |
| S-1 Employee portal | **Touch**, responsive | `me`, attendance month, assembled slip (phase 5), advance balance, leave balances; submit leave / advance request | `app/src/pages/portal/S01EmployeePortal.tsx` |
| N-1 Notification centre | Desktop | list by kind/read state with `total_row_count`; mark read; live arrival over SSE; deep link to the entity | `app/src/pages/portal/N01Notifications.tsx` |
| P-1 (phase 5 screen) | Dual | the SLA-breach and blocking-queue counts per department this phase computes | `app/src/pages/payroll/P01CycleDashboard.tsx` |
| P-11 (phase 5 screen) | Desktop | propose/approve as two roles; blocking items by kind with owners; reopen with reason | `app/src/pages/payroll/P11Close.tsx` |

## 7. Exit gate (PRD §9, verbatim)

> **Case group M green** *(v1.1 — this phase had no case bank at all)*; rejection steps **exactly one station**; payroll proceeds with client approval outstanding; 14,136 person-days approved in one reasoned batch with per-day audit; the authorisation matrix green at portal scope

Full checklist and commands: [`gate.md`](gate.md).

## 8. Handoff

- **Phase 5** (if it runs after this one): payroll intake reads `attendance_record.payroll_eligible` (spec §2.4); the close proposal calls `workflow.closeBlockers(period)`; P-11 and P-1 consume the endpoints in spec §4.
- **Phase 7**: `client_approval.state` per attendance record and `GET /approvals/client/pending` (aging, `days_of_revenue_pending`) for the invoice and B-4.
- **Phase 8**: `approval_action`, `approval_batch`, `notification` and the audited portal reads are the sources for RP-3/RP-4; the matrix at portal scope is the authorisation evidence for the acceptance report.
- **P9 (pen test)**: `docs/ops/pentest-scope.md` written here.

## 9. Risks

- **The serial chain contradicts `FR-WFL-4` if the client station holds the record.** Spec §2.4 makes the client station a parallel gate; the deviation is recorded in spec §8 and the M2 test pins the behaviour so it cannot be "fixed" back into a blocking station.
- **Bulk approval as a UX shortcut instead of an audited decision.** One `approval_action` per subject is non-negotiable (AD-3); the count on the button must equal what the server approves; the M3 test asserts all three and the 14,136-row timing.
- **An external identity gaining staff scope through a configuration path** (a role row, a delegation, a data scope). Realm is checked first, delegations cannot cross realms, and M5 asserts every combination — including a client rep of one client deep-linking to another client's sheet.
- **Group M is authored evidence.** Weaker than a reproduced corpus cell; the acceptance report says so (PRD §8.3), and every M test file carries the word *authored* in its describe block.
