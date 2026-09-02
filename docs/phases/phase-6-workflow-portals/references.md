# Phase 6 — references

Line numbers are for `docs/PRD.md` and `docs/requirements.md` at commit `2894954` (PRD v1.1). If a range does not match, grep the heading.

## PRD (`docs/PRD.md`)

| Lines | Section | Why this phase needs it |
|---|---|---|
| 86–101 | §1.6 success metrics | the ≤ 3-working-day close with a status visible to all stations — the reason SLAs and escalation exist |
| 175–231 | §2.3 module map | `workflow` and `portals` are surfaces; `WFL → ATT`, `WFL → PAY` arrows; kernel `iam` |
| 853–868 | §3.2.8 approval tables | `approval_chain`, `approval_station` (v1.1 SLA columns), `approval_action`, `approval_batch` with their comments |
| 870–919 | §3.2.9 IAM (delegation 903, external_user_link 909) | `user_account` realms and statuses, `role`, `data_scope`, `field_visibility`, **`delegation`**, **`external_user_link`** |
| 920–955 | §3.3 invariants | INV-14 (held ≠ released) — re-asserted across delegation and at portal scope |
| 426–510 | §3.2.4 attendance | `attendance_record(status, current_station_id)` — the position columns this phase drives; `review_queue_item(due_at, escalates_to_role_id, escalated_at)` |
| 1848–1887 | **§5.6 approval workflow** | the chain, `FR-WFL-1…5`, rejection semantics (v1.1 one station back), **approval at scale** (approve-all-except-flagged, per-person-day audit, partial approval, bulk permission, view-the-exceptions rule), **station SLAs and escalation**, client-side aging and days-of-revenue-pending |
| 1825–1847 | §5.5.9 versions, close, payment | two-step close (proposed by the payroll accountant, approved by finance/HR), target day alerts not locks, post-close edits by top permission |
| 1963–1994 | §5.8 users, permissions, audit | the eight roles, sensitive operations, **external identity is a lifecycle** (provisioning, re-verification, offboarding, contract expiry, dated delegation, audited reads), the override doctrine |
| 2012–2020 | §5.10 portals | employee self-service content (`FR-EMP-12`), client portal (`FR-WFL-2`), portal language (DD-11) |
| 2055–2073 | §6.0 device classes | C-1, C-2, S-1 are Touch; P-1 Dual; N-1 Desktop; DS-54 vs DS-56 |
| 2073–2098 | §6.1 admin screens | rows A-14, A-18, A-19 |
| 2201–2218 | §6.7 portals & reporting | rows C-1, C-2, S-1, **N-1** (why it exists) |
| 2220–2254 | §7.1 scale and performance | client-portal daily sheet < 1.5 s at 456 rows; concurrency figures |
| 2282–2293 | §7.3 security | realms, field visibility, scopes as mandatory predicates, segregation of duties, audited reads, the authorisation matrix suite "grows with P6" |
| 2293–2313 | §7.4 audit and retention | append-only actions; partitioning for tables that grow |
| 2342–2350 | §7.7 observability | device-silent alerts (the `device_silent` notification kind), close cycle time per department |
| 2406–2428 | §8.3 case bank | **Group M** row (line 2424): authored, not corpus-derived, and why |
| 2436–2452 | §8.5 | the authorisation matrix generated from the matrix; penetration test scoped to the client portal and the payment-file path |
| 2452–2528 | §9 delivery plan | the **P6 row** (line 2503) and its gate; parallel with P5 |
| 2569–2592 | §11.2 decisions | DD-11 portal language |
| 2613–2686 | §12.1 API sketch | `/users/invite`, `/users/{id}/deactivate|reverify`, `/delegations`, `/approvals/{station}/act|batch`, `/approvals/{subject}/reject`, `propose-close`/`approve-close`; the "no bulk change without returning what it will do" law |

## Requirements (`docs/requirements.md`)

| Lines | Section | Why |
|---|---|---|
| 239–249 | §4.7 approval workflow | `FR-WFL-1` … `FR-WFL-5` verbatim, incl. the close owner/timing decision (س25) |
| 263–267 | §4.9 users, permissions, audit | roles, scopes, field visibility, delegated user administration |
| 279–289 | §4.11 | in-system notifications, no email dependency; touch mode ≥ 44 px |
| 336–354 | §6 workflows and state transitions | the attendance record lifecycle, monthly close, advance and payment status flows the portals and the close touch |
| 289–336 | §5 business rules | BR-16 (override doctrine) for the close override; BR-19 (close per calendar month) |

## Screens and design

| File | What |
|---|---|
| `docs/screens.md` lines 54, 58, 59, 157–160, 165–191 | A-14, A-18, A-19, C-1, C-2, S-1, N-1 rows; device classes; build order (A-18 "one screen, two deliveries") |
| `design-guidelines.md` §7 (line 90) | Tajwal-specific adaptations incl. touch mode |
| `app/AGENTS.md` (rewritten in phase 0) | DS-54 (touch), DS-59 (locked), the shell edit rule (the status-bar bell is this phase's one shell change) |

## Third meeting (`docs/third-meeting/تحليل الاجتماع الثالث — 1 أيلول 2026.md`)

| Lines | Section | Where it lands |
|---|---|---|
| 34–37 | §1.3 escalation and SLAs closed | station and queue SLAs, escalation job |
| 92–102 | §2.3 employee portal = responsive screens of the same app; touch vs density | S-1 as touch-class screens of the SPA; no third device class |
| 195–211 | §5.2 override permissions to named roles | `payroll.period.override_close` and the override entity's approve/apply split |
| 23–33 | §1.2 unauthorised OT blocks close | the `blocks_close` kinds `closeBlockers` returns |

## Prototype code to wire

| Path | Use |
|---|---|
| `app/src/pages/admin/A14ApprovalChains.tsx` | chains per client/site/department, stations, modes (فرد/مزدوج/دوّار), in-flight KPIs |
| `app/src/pages/admin/A19QueueSlas.tsx` | queue-kind SLA table (from seed-data `QUEUE_KINDS`), station SLA table, oldest overdue |
| `app/src/pages/admin/A18ExternalUsers.tsx` | reps tab (phase 1) and delegations tab (this phase): statuses, offboard reasons, delegation form |
| `app/src/pages/portal/C01ClientDaily.tsx`, `C02ClientMonthly.tsx` | scoped departments, approve/reject with reason, flagged rows excluded from bulk, history |
| `app/src/pages/portal/S01EmployeePortal.tsx` | identity / attendance / slip / advances / requests tabs, `TOUCH_FLD`, `WhyThisNumber` |
| `app/src/pages/portal/N01Notifications.tsx` | kinds, read filters, drawer with deep link |
| `app/src/pages/payroll/P01CycleDashboard.tsx`, `P11Close.tsx` | the SLA/blocker counts and the propose/approve/reopen pieces this phase adds |
| `app/src/shell/StatusBar.tsx` | the notification bell (single permitted shell edit) |
| `packages/seed-data` (`core.ts` `USERS`, `ROLES`, `CLIENTS[].clientApproval`; `attendance.ts` `QUEUE_KINDS`, `buildQueueItems`) | seeds for chains, external accounts, queue SLAs |

## Analysis (evidence)

| Path | Use |
|---|---|
| `analysis/docs-analysis.md` | the customer answer ledger behind `FR-WFL-1…5` and the س25 close decision |
| `docs/second-meeting/وثيقة المتطلبات — نسخة العميل v3.md` §7 | the customer's own wording of the chain, the portal and rejection ("one worker, one day") |
