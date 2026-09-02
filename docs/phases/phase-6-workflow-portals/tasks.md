# Phase 6 — tasks

Owner `orchestrator` = Opus 5, the orchestrator, directly. Owner `implementer` = Kimi K3 at max effort (Sonnet 5 fallback per `ORCHESTRATION.md` §3), from a brief written with the §7 template, against tests that already exist and fail. Sizes are implementer hours (≤ 2 h each). This phase runs in parallel with phase 5: the two tasks marked **needs phase 5** are last and are skipped-with-a-note if phase 5 is not done (`STATUS.md` → *Open blockers*).

## Wave 0 — orchestrator only

| Id | Title | Owner | Depends | Files | Done when |
|---|---|---|---|---|---|
| P6-T01 | Migrations shape + contracts | orchestrator | phase 4 gate | `api/db/migrations/06xx_approval_chains.sql` (chain, station, action, batch, view receipt, client_approval — DDL, grants, `EXCLUDE`s, append-only on action/batch), `06xx_attendance_workflow_columns.sql` (`current_station_since`, `escalated_at`, `payroll_eligible`, index), `06xx_delegation_behaviour.sql` (`EXCLUDE`, same-realm trigger), `06xx_external_lifecycle.sql` (`invitation_token`, `external_user_link` columns, `commercial_contract.reverification_days`), `06xx_close_policy.sql`, `06xx_notifications.sql` (partitioned), roles `external_client_admin` / `employee_self_service` + permissions `workflow.*`, `portal.*`, `iam.delegation.*`, `payroll.period.propose_close|approve_close|reopen|override_close`; `packages/contracts/src/workflow/*.ts` (chain, station, action, batch request/response, flags, client approval, notification, close policy, portal DTOs) | migrations apply on a fresh DB after phases 0–4; `pnpm typecheck` green; nothing behaves yet |
| P6-T02 | Authored Group M tests + matrix rows + fixtures | orchestrator | T01 | `api/test/cases/m/m1…m12-*.spec.ts` (red), `api/test/invariants/inv-14-portal.spec.ts`, `api/test/authz/matrix.ts` rows at portal scope (every external role × every staff permission = deny; client rep × other client's scope = deny; `person.national_id` masked/hidden per role; delegate vs segregation), `api/test/fixtures/p6/{chains,external-users,delegations,shutdown-batch,notifications}.ts`, `api/test/perf/portal-sheet.perf.ts`, `batch-14136.perf.ts` | every M test red for the right reason; the 14,136 fixture builds in < 5 s; matrix suite red only on the new rows |

## Wave 1 — fan out (≤ 3 Kimi lanes + Sonnet for the rest)

| Id | Title | Owner | Depends | Files | Tests to make green | Notes for the brief |
|---|---|---|---|---|---|---|
| P6-T03 | Chain resolution + subject state machine + single act/reject | implementer | T02 | `api/src/surfaces/workflow/chain.service.ts`, `state-machine.ts`, `approval.service.ts` (act, reject), `approval.controller.ts` (`/approval-chains`, `/approvals/{station}/act`, `/{subject}/reject`, `/history`, `/queue` without flags) | `m1-rejection-one-station.spec.ts`, `chain-resolution.spec.ts` (the orchestrator adds under `gates/p6`), `dual-rotating.spec.ts` | specificity order; dated chains; `to_station_id = sequence − 1`; `subject_hours_snapshot`; dual = two distinct persons; never touch `payable_seconds` |
| P6-T04 | Parallel client gate + `payroll_eligible` + client-approval item | implementer | T03 | `client-approval.service.ts`, the transition hook that opens the item and advances the subject, `/approvals/client/pending` | `m2-payroll-proceeds-client-outstanding.spec.ts`, `client-reopen-on-hr-reject.spec.ts` | spec §2.4 exactly; the item is opened and the subject advanced in ONE transaction; HR reject re-opens an approved item with the reason |
| P6-T05 | Flags view + approve-all-except-flagged + view receipts | implementer | T03 | `approval_subject_flag` view migration (the orchestrator pre-writes the DDL in T01 if it touches phase-4 tables; otherwise here), `batch.service.ts`, `/approvals/{station}/batch`, `/queue?with_receipt` | `m3-bulk-approve-except-flagged.spec.ts`, `batch-count-mismatch.spec.ts`, `batch-exceptions-not-viewed.spec.ts`, `perf/batch-14136.perf.ts` | server-side full set; `expected_count` must match; one action per subject in one transaction; exclusions with reasons; permission `workflow.approval.batch` |
| P6-T06 | Delegation in the guard + `acting_for` + segregation across delegation | implementer | T02 | `api/src/kernel/iam/delegation.service.ts`, `permission.guard.ts` (extend), `/delegations` | `m4-delegation-and-dual-approval.spec.ts`, `inv-14-portal.spec.ts` | scope ⊆ delegator's scopes; same realm; `coalesce(acting_for, actor)` for distinctness and for hold/release, propose/approve |
| P6-T07 | External-user lifecycle | implementer | T02 | `api/src/kernel/iam/external.service.ts` (invite, accept, reverify, deactivate), `lifecycle.jobs.ts` (lapse, cascade), `/users/invite|accept-invitation|{id}/reverify|{id}/deactivate` | `m6-external-reverification-lapse.spec.ts`, `m7-contract-expiry-cascade.spec.ts`, `external-admin-own-client-only.spec.ts` | realm external only; scopes limited to the client; jobs idempotent; "silence deactivates" |
| P6-T08 | Notification service + router + SSE + N-1 API | implementer | T02 | `api/src/surfaces/workflow/notifications/{router,service,controller}.ts`, SSE event on `/events`, subscription to phase 3's device-silent event | `m10-notifications-only-channel.spec.ts`, `notification-dedupe.spec.ts`, `notification-sse.spec.ts` | dedupe key; role-within-scope expansion; no mail dependency; partition |

## Wave 2 — escalation, close, portals (after wave 1)

| Id | Title | Owner | Depends | Files | Tests | Notes |
|---|---|---|---|---|---|---|
| P6-T09 | Escalation job (stations + queue kinds + client aging) + close blockers | implementer | T03, T04, T08 | `escalation.job.ts`, `close-blockers.ts`, `/approvals/stats`, `/queue-slas` | `m9-sla-escalation.spec.ts`, `close-blockers.spec.ts`, `escalation-idempotent.spec.ts` | 15-min cadence; `escalated_at`; `blocks_close` kinds from the `queue_sla` rule; `days_of_revenue_pending` counts only |
| P6-T10 | Portal API (client sheets, employee `me/*`) + audited reads + external scope predicate | implementer | T03, T06 | `api/src/surfaces/portals/{client,employee}.controller.ts`, `portal-scope.ts` (hard `client_id` predicate; `person_id = me`), sheet read audit | `m5-authorisation-matrix-portal-scope.spec.ts` (with T02's rows), `m12-employee-portal-own-data-only.spec.ts`, `portal-read-audited.spec.ts`, `perf/portal-sheet.perf.ts` | 403 + audit for out-of-scope; one audit event per sheet view; leave/advance request creation targets phase 5 tables — if absent, the endpoints return 503 `PhasePending` and the test is skipped with a note |
| P6-T11 | Two-step close policy + segregation + target-day alert + reopen — **needs phase 5** | implementer | T08, T09, phase 5 `accounting_period` | `close-policy.service.ts`, hooks on phase 5's `propose-close` / `approve-close` / `reopen`, `close-target.job.ts` | `m8-two-step-close-segregation.spec.ts`, `close-target-alert-not-lock.spec.ts` | `proposed_by ≠ approved_by` trigger; blockers → 409 with owners; alerts never block |

## Wave 3 — screens (after wave 2; T14 needs phase 5 for the slip tab)

| Id | Title | Owner | Depends | Files | Tests | Notes |
|---|---|---|---|---|---|---|
| P6-T12 | Wire A-14 + A-19 | implementer | T03, T09 | `app/src/api/workflow.ts` (chains, stats, queue-slas), `A14ApprovalChains.tsx`, `A19QueueSlas.tsx` | `app/test/pages/a14.spec.tsx`, `a19.spec.tsx` | toggling client approval forks a dated chain (explain in UI); `queue_sla` edits go through a draft set, DS-59 on active |
| P6-T13 | Wire A-18 delegations + C-1 + C-2 | implementer | T06, T05, T10 | `A18ExternalUsers.tsx` (delegations tab), `app/src/api/portal.ts`, `C01ClientDaily.tsx`, `C02ClientMonthly.tsx` | `app/test/pages/a18-delegations.spec.tsx`, `c01.spec.tsx`, `c02.spec.tsx` | touch class (DS-54); the batch button's numbers come from the server; «نيابةً عن» in history; no out-of-scope UI |
| P6-T14 | Wire S-1 + N-1 + status-bar bell — slip tab **needs phase 5** | implementer | T08, T10 | `S01EmployeePortal.tsx`, `N01Notifications.tsx`, `app/src/shell/StatusBar.tsx` (bell only — the one permitted shell edit), SSE hook | `app/test/pages/s01.spec.tsx`, `n01.spec.tsx`, `app/test/sse-bell.spec.tsx` | responsive one-column at phone width; both SS shares on the slip; leave/advance forms with RHF + Zod; the bell invalidates on SSE |
| P6-T15 | P-1 / P-11 additions + pen-test scope doc | implementer | T09, T11 | `P01CycleDashboard.tsx` (breach + blocker counts), `P11Close.tsx` (propose/approve by role, blockers by kind with owners, reopen with reason), `docs/ops/pentest-scope.md` | `app/test/pages/p11-two-step.spec.tsx` | only the pieces this phase owns in phase-5 screens; the doc names the portal and the payment-file path |

## Gate

| Id | Title | Owner | Depends | Done when |
|---|---|---|---|---|
| P6-T16 | Run `gate.md`, record, hand off | orchestrator | all | every M file green (or explicitly `blocked on phase 5` for M8 and the S-1 slip check), the matrix suite green at portal scope, the 14,136 batch timing recorded, the portal first-paint timing recorded, `STATUS.md` handoff written |

## Notes on sequencing

- T06, T07 and T08 need only T02; start them the moment the fixtures exist, in parallel with T03.
- T04 and T05 both change the transition code T03 owns; serialize T03 → T04 → T05 if the lanes would otherwise touch `state-machine.ts` concurrently.
- If phase 5 is running in another session at the same time, both sessions must not edit `accounting_period` migrations: this phase only *reads* phase 5's columns and adds `close_policy`; the trigger `proposed_by ≠ approved_by` is created here only if phase 5 has not already created it (check before writing the migration).
- `StatusBar.tsx` is a `src/shell` file the prototype contract protects; the bell is the single permitted change and the brief must say so.
