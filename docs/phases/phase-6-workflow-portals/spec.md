# Phase 6 — build specification

Types and naming follow `../CONVENTIONS.md` §3–§4. PRD comments are kept inside the code blocks; everything marked `PLAN:` is an addition, with its reason. Line numbers cite `docs/PRD.md` at commit `2894954`.

## 1. Domain model

### 1.1 Approval chains, instances and sheet evidence (built; PD-650…PD-660)

> **تاريخ القرار:** the original per-record position and parallel client gate are superseded by PD-650…PD-658. The routing, return, carry-through and change invariants were re-pinned in `api/test/workflow/approval-routing/` (notably `r-routing.spec.ts`, `j-reject-path.spec.ts`, `s-carry-through.spec.ts`, `e-edit-authority.spec.ts`, `x-changes.spec.ts`, `c-chain-config.spec.ts`, and `o-projection-batch.spec.ts`).

Attendance uses one ordered, dated chain per client, shared by all departments of that client. Resolution is client-only. Every client needs a chain, including an internal-only chain. Stations carry `required`; every attendance station, including `client_rep`, holds the daily sheet. `allowedNext` is derived from the station order and required flags. A dated chain version is pinned to each instance, so a configuration fork affects new sheets while in-flight sheets retain their version.

```
approval_chain(id, legal_entity_id, scope_kind='client', scope_ref=client_id,
               name_ar, valid_from, valid_to NULL, created_by, created_at)
approval_station(id, chain_id, sequence, role_id, station_kind, is_external,
                 required, allows_dual, rotating, turnaround_sla_hours,
                 escalates_to_role_id)
    -- Preparer is a station; client_rep is a holding station. Every station carries
    -- the sheet. A required station cannot be skipped; dual/rotating are exclusive.
approval_instance(id, legal_entity_id, daily_sheet_id, chain_id, cycle, state,
                  current_station_id, current_station_since, escalated_at,
                  submitted_fingerprint, approved_fingerprint, started_by,
                  started_at, completed_at)
    state ∈ {at_station, returned, completed, superseded}
    -- One pinned chain and current instance per daily sheet; a new cycle follows
    -- invalidation of a completed approval.
approval_instance_step(legal_entity_id, instance_id, ordinal, station_id,
                       group_id, entered_at, entered_by_action_id,
                       popped_at NULL, popped_by_action_id NULL)
    -- Actual path, append-only except that each active visit may be popped once.
approval_action(id, legal_entity_id, subject_kind, subject_ref, instance_id NULL,
                station_id NULL, group_id NULL, actor_id, acting_for_user_id NULL,
                delegation_id NULL, decision, reason_code_id NULL, note, at,
                batch_id NULL, carried bool)
    -- Attendance actions use subject_kind='daily_sheet'; rejection requires a live
    -- reason. One approval can carry through consecutive eligible stations.
approval_sheet_snapshot(instance_id, action_id, legal_entity_id, fingerprint,
                         rows, captured_at)
    -- Immutable row snapshot and canonical content fingerprint at hand-over and
    -- completion; the approved fingerprint is the payroll/billing gate baseline.
approval_instance_event(id, legal_entity_id, instance_id, cycle, event_type,
                        actor_id NULL, source, reason_code_id NULL, details,
                        created_at)
    event_type ∈ {changed_after_submit, returned_holder_edit,
                  change_reconciled, approval_invalidated}
    -- Immutable diff, reconciliation and invalidation evidence.
```

`approval_action` remains a shared ledger for non-attendance workflows, but attendance approval actions refer to `daily_sheet` and the matching `approval_instance`/path group. There is no parallel attendance `client_approval` item and no per-record approval position. The sheet snapshot includes the fields used to derive the rendered/payable content; its fingerprint is checked by payroll and billing predicates. `approval_reconciliation_checkpoint` supports the durable reconciliation sweep for changes that escaped writer hooks.

### 1.2 Delegation and external identity (PRD §3.2.9, lines 903–919 — tables created in phase 1, behaviour here)

```
delegation(id, from_user_id, to_user_id, scope_ref, station_id NULL,
           from_date, to_date, reason, created_by,
           EXCLUDE USING gist (from_user_id WITH =, coalesce(station_id, 0) WITH =,
                               daterange(from_date, to_date, '[]') WITH &&))     -- PLAN
    -- v1.1 — "rotating and dual approvers" is a stated requirement (FR-WFL-2) and v1.0 gave it no
    --   mechanism. A delegation is dated, scoped, logged, and appears on the approval action so the
    --   record shows who acted FOR whom.
    -- PLAN: both users must be in the SAME realm (a check constraint through a trigger reading
    --       user_account.realm); a delegation never crosses realms. Ending early sets to_date.

external_user_link(user_account_id, client_id, contact_email, verified_at, reverify_due_at,
                   sponsor_contact, sponsor_user_id NULL, offboarded_at, offboarded_reason,
                   offboarded_by NULL, offboarded_side NULL)          -- PLAN: sponsor_user_id, *_by, *_side
    offboarded_side ∈ {tajwal, client}
    -- v1.1 — CLIENT-REP LIFECYCLE. A client rep is an employee of the CLIENT, not of Tajwal, so
    --   nothing in Tajwal's HR events ever deactivates them ... every external account carries a
    --   re-verification date (default 90 days, configurable per contract), lapses to `suspended`
    --   if not re-verified, and can be offboarded by the client's own delegated admin as well as
    --   by Tajwal. Commercial-contract expiry cascades to suspension of its external accounts.

invitation_token(id, user_account_id, token_hash, expires_at, accepted_at NULL, invited_by, invited_at)
    -- PLAN: acceptance sets the password and moves status invited → active; single use; 7-day expiry.
```

`commercial_contract` (phase 1) gains `reverification_days int NOT NULL DEFAULT 90` by a migration in this phase.

Roles added to phase 0's catalogue (PLAN, both required by PRD §5.8 prose): `external_client_admin` (realm `external` — "the client's own delegated admin": invite, re-verify and offboard reps of their own client, nothing else) and `employee_self_service` (realm `staff` — the employee-portal role, scope = `person_id = me`). Neither is one of the eight base roles; both are `is_system`.

### 1.3 Close policy (FR-WFL-5; PRD §5.5.9 line 1834)

```
close_policy(id, legal_entity_id, department_id NULL, proposer_role_id, approver_role_id,
             target_day_of_month int, alert_days_before int DEFAULT 2, valid_from, valid_to NULL)
    -- PLAN: "Owner and timing are configured in the system (closes س25): the payroll accountant
    --       proposes the close, finance/HR approves it — with a target day-of-month that raises an
    --       ALERT, NOT A LOCK." department_id NULL = the legal entity's default; a department row
    --       overrides it. Segregation: accounting_period.proposed_by ≠ approved_by (trigger, phase 5
    --       columns) and the two permissions payroll.period.propose_close / approve_close are never
    --       granted to the same base role by the seed (the matrix asserts it).
```

### 1.4 Notifications (PRD §6.7 N-1, line 2212; requirements §4.11 — no table in the PRD)

```
notification(id, legal_entity_id, recipient_user_id, kind, severity, title_ar, body_ar,
             entity_type, entity_id, link, created_at, read_at NULL, dedupe_key UNIQUE,
             source_ref jsonb)
    kind     ∈ {assignment, escalation, rejection, close_state_change, device_silent, sla_breach,
                reverification_due, reverification_lapsed, delegation_started, delegation_ended,
                approval_arrived, approval_changed, batch_completed, close_target_alert, invitation}
    severity ∈ {info, warning, critical}
    -- PLAN: in-system notifications are the ONLY channel (§4.11 rules out email dependency),
    --       so they need a table, a router and a surface. dedupe_key prevents the escalation job
    --       from re-notifying the same breach every 15 minutes: key = kind + entity + recipient + day.
    --       Partitioned monthly on created_at (it grows like audit); read_at is the only mutable column.
```

## 2. Behaviour

### 2.1 Chain resolution

For an attendance sheet, resolve the single `approval_chain` whose client scope equals the sheet client's id and whose half-open validity range contains the sheet date. Department, work-package, site and legal-entity fallback chains do not apply. Overlapping client chain dates are rejected by the database exclusion constraint. A missing chain is a configuration blocker and signing is refused with `ApprovalChainMissing`.

A chain has an origin `preparer` and a final required station. Each station is marked `required`; `allowedNext` walks forward from the sender's station, offers the next station and any following skippable stations, and stops after the first required station. The sender selects exactly one offered destination. A required station cannot be skipped. The instance pins the chain version at sign time; later dated forks serve new sheets only.

### 2.2 Daily-sheet state machine

The approval position is on `approval_instance`, not `attendance_record.status` or a parallel client item:

```
at_station  --approve + one allowed destination--> at_station
at_station  --approve final station-------------> completed
at_station  --reject with mandatory reason------> returned
returned    --edit if internal holder is eligible; submit/route--> at_station
completed   --meaningful fingerprint change-----> superseded + new cycle at preparer
```

The path is the ordered active visits in `approval_instance_step`. A hand-over appends a visit and captures an immutable snapshot/fingerprint. Approval at the final station stores `approved_fingerprint` and completes the instance. A rejection cannot be made by the preparer: it pops the current path group and returns to the immediately preceding group on the actual path, even when a skippable station was bypassed. Repeated rejections unwind one group at a time. The sheet, not an individual worker row, moves through the workflow.

A dual station completes after its distinct required approvers act; a rotating station completes on the first eligible approver. One physical user eligible at consecutive stations approves once and carries through those stations: each configured station is represented in the same group and history, while a later rejection returns to that group once. SLA timing is per station entry and restarts on a fresh return visit.

### 2.3 Path, actions and snapshots

`approval_instance_step` is the authoritative route history; `approval_action` is the immutable decision ledger. A common-route batch is allowed only when the selected destination is valid for every included sheet (and any carry-through is consistent). The transaction writes a batch receipt plus individual sheet actions and path changes. A failed member rolls the batch back. This is a batch of sheets, never a set of per-worker approval positions.

`approval_sheet_snapshot` stores rows and a stable content fingerprint for each hand-over and completion. `approval_instance_event` stores `changed_after_submit`, `returned_holder_edit`, `change_reconciled` and `approval_invalidated`, with source/actor and before/after fingerprint and row diff in details. Writer hooks recheck touched sheets transactionally. A durable reconciliation sweep compares live fingerprints with the latest submitted or approved baseline and repairs missed hook events. While a sheet is in flight, a changed fingerprint leaves its current station unchanged and surfaces the per-worker diff to that approver. A meaningful change after completion supersedes the completed instance and starts a fresh cycle at the preparer; gates treat a stale fingerprint as unapproved even before the sweep runs.

### 2.4 Client station and payroll/billing gates

The client station is an ordinary holding station in the same ordered chain. C-1/C-2 expose the daily sheet only when its path reaches the linked client's station; a client representative can approve or reject with a reason and inspect history, but cannot edit. An internal-only chain completes without portal action. Monthly portal views group the underlying daily-sheet actions; they do not create a second approval state.

Calculations, audit/post-audit payroll runs and previews remain available before approval completes. Full-chain completion with an unchanged approved fingerprint gates department close, payment-run start and freeze. Settlement uses only a frozen payment-version run. Billing-run lines, invoice preview and issue also require that same full-chain predicate; `billing.invoice.issue_without_client_approval` is retired, with no override. A missing chain or changed/superseded sheet is never treated as approved. The existing two-step accounting-period close is separate from daily-sheet routing.

**Current-code gap against this decision:** the P5 close/freeze blocker still reads the generated `attendance_record.payroll_eligible` status projection (`api/src/money/payroll/close/support.ts`); it does not gate payment-run start or re-check the sheet fingerprint at the gate. The P7 billing hook still checks the legacy per-record `client_approval` row (`api/src/surfaces/workflow/subscriptions/invoice-client-approval.ts`), so an internal-only or unresolved chain is not held for full-chain completion. These paths are superseded by PD-656/PD-657 and must be replaced for the target gate above; the full-chain predicate is not present in this build.

### 2.5 Batch routing and exceptions

A station actor may select multiple daily sheets for one common forward destination. The server checks the route for every selected sheet and refuses the whole transaction if any destination or carry-through differs or is invalid. Each sheet receives its own action, path steps and snapshot; the batch id groups the operation. Per-worker exception flags do not split a sheet into separate workflow subjects. Rejections remain sheet-level and require a reason.

### 2.6 SLAs and escalation (PRD §5.6 "Station SLAs and escalation"; third meeting §1.3)

- **Station SLA**: a pg-boss job every 15 minutes selects subjects with `now() − current_station_since > station.turnaround_sla_hours` and `escalated_at IS NULL`, writes a `sla_breach` notification to every active user holding `escalates_to_role_id` with a scope covering the subject (deduped per subject/day), sets `escalated_at`, and increments the department's breach counter that P-1 shows as *why this department is late*.
- **Queue-kind SLA**: `review_queue_item.due_at` (set by phase 3 from the `queue_sla` rule) — the same job escalates overdue items to the rule's `escalates_to` role and sets `escalated_at`. Kinds with `blocks_close = true` (`unauthorised_overtime`, `negative_rest_gap` by default) are returned by `workflow.closeBlockers(period)` and block `propose-close` until resolved or explicitly overridden with a reason (an `override` with `subject_ref = accounting_period`, permission `payroll.period.override_close`, sensitive).
- **Station aging**: a daily-sheet instance past the current station's `turnaround_sla_hours` gets `escalated_at` and a deduped `sla_breach` notification to the configured escalation role within scope. This includes a client_rep station: it holds the same sheet and delays both payroll and billing gates. The inbox surfaces the station, age and escalation state.
- SLA hours are calendar hours (the PRD gives hours, not working days); a `working_hours_only` switch is reserved on `close_policy` but ships `false`.

### 2.7 Two-step close (`FR-WFL-5`, PRD line 1834) — on phase 5's `accounting_period`

- `propose-close` requires `close_policy.proposer_role_id` (default payroll accountant) and an empty `closeBlockers(period)` or an override; `approve-close` requires `approver_role_id` (default HR/finance) **and `approved_by ≠ proposed_by`** (trigger); both write `approval_action(subject_kind = accounting_period)` and a `close_state_change` notification to the department's stations.
- **Target day alerts, never locks**: on `target_day_of_month − alert_days_before` and on the target day itself, a `close_target_alert` notification goes to the proposer role for each department not yet proposed; a target-day alert itself does not lock the close; an incomplete approval chain remains a separate close blocker under PD-656.
- **Reopen** after approval: permission `payroll.period.reopen` (top, sensitive), mandatory reason, `reopened_count + 1`, audit; phase 5 owns what reopening does to versions.
- The same role family opens and closes a **free-date cycle** (`FR-PAY-16`, phase 5) and the requesting project manager is notified (`close_state_change` with the cycle as entity).

### 2.8 Delegation

- Created by the delegator (`iam.delegation.create_own`) or an admin (`iam.delegation.create`), same realm, dated, scoped to a `scope_ref` the delegator actually holds (validated against their `data_scope`), optionally to one station. Overlaps for the same delegator and station are rejected (`EXCLUDE`).
- **Authorisation**: `PermissionGuard` resolves the actor's own grants, then the active delegations *to* the actor; a delegated permission is valid **only inside the delegation's scope and station**. The action records `actor_id` (who clicked), `acting_for_user_id`, `delegation_id`; the audit event and the C-1/A-14 history show «نيابةً عن».
- **Dual approval cannot collapse**: the second approval at a dual station must come from a distinct *person*, counting delegations by `coalesce(acting_for, actor)`; the service returns 409 `SameApproverTwice`.
- **Segregation of duties survives delegation** (INV-14 re-asserted at portal scope): a delegate acting for the user who applied a hold cannot release it; a delegate acting for the proposer cannot approve the close; the checks use `coalesce(acting_for_user_id, actor_id)`.
- Start and end raise `delegation_started` / `delegation_ended` notifications to both users.

### 2.9 External-user lifecycle (PRD §5.8; §3.2.9)

```
invite    POST /api/users/invite {realm: external, client_id, display_name, contact_email, sponsor_user_id, scopes: [{kind, ref}]}
          by the commercial owner (staff) or an external_client_admin of the SAME client
          -> user_account(status invited, realm external) + external_user_link(reverify_due_at = now + contract.reverification_days)
             + data_scope rows (only client/site/department of that client — any other ref -> 422)
             + invitation_token + `invitation` notification to the sponsor
accept    POST /api/users/accept-invitation {token, password}   -> active, verified_at = now
reverify  POST /api/users/{id}/reverify {reason}  by sponsor / commercial owner / external_client_admin of that client
          -> verified_at = now, reverify_due_at = now + reverification_days, status active if it was suspended by lapse
lapse     daily job: reverify_due_at − 7 d -> `reverification_due` to sponsor; reverify_due_at < today and status = active -> status suspended,
          sessions revoked, `reverification_lapsed` to sponsor and commercial owner.  "Silence deactivates; it does not extend."
offboard  POST /api/users/{id}/deactivate {reason, side}   by either side -> deactivated, sessions revoked, delegations ended, scopes closed (valid_to = today)
cascade   daily job: commercial_contract.valid_to < today -> every external account whose scopes are inside that contract's client
          and that has no other live contract -> suspended + notification to the commercial owner
```

Realm isolation, restated as code: the external `ScopeContext` always carries `client_id = external_user_link.client_id` as a hard predicate on top of `data_scope`; role grants for external accounts are limited to realm-`external` roles by a trigger; `PermissionGuard` checks realm before roles (phase 0) — so even a directly inserted staff role row does nothing (M5).

### 2.10 Portals

- **Client portal** (C-1, C-2; `FR-WFL-2`, §5.10): daily/monthly views are scoped to the linked client. The monthly view groups daily sheets; approval is still per sheet. The linked client_rep station is an ordinary holding station in the same route. Representatives can act only when that station is current, with approve or reasoned reject through the shared `/api/approvals/{station}/act|batch` and `/api/approvals/{subjectKind}/{subjectRef}/reject` routes with `subjectKind=daily_sheet`; no client approval item or attendance edit path exists. History reads the sheet's `approval_action` rows and actual path.
- **Employee portal** (S-1; `FR-EMP-12`, §5.10; third meeting §2.3): role `employee_self_service`, scope `person_id = session.user.person_id`, endpoints under `/api/portal/me/*` (spec §4). Read-only except **leave requests** and **advance requests**, which create phase 5's `leave_request` / `advance` rows in their pending state and notify the approver role. The slip is phase 5's assembled `GET /persons/{id}/payslip?period=` with both SS shares (`ss_employee`, `ss_employer_display`) and remaining advances. It is a **responsive touch-class screen set of the same SPA** — no separate app, no third device class.
- **Portal language** (DD-11): Arabic UI; numbers, codes and dates LTR mono as everywhere; i18n keys exist for every portal string; no second locale ships.

### 2.11 Notifications — the only channel

Router (`workflow/notifications/router.ts`): each producer calls `notify(kind, entity, recipients | roleWithinScope, payload)`; the router expands roles to active users within scope, applies `dedupe_key`, inserts rows, and pushes `{id, kind, title}` over SSE (`/api/events`) to connected recipients. Producers in this phase: rejection (creator + supervisor), assignment (a subject entering a station → the station's pool, batched per hour), escalation and SLA breach (§2.6), close-state changes and target-day alerts (§2.7), delegation start/end, invitation and re-verification (§2.9), batch completed (actor), **device-silent** (subscribes to phase 3's device-health event; §7.7). There is **no mail transport dependency in `api/package.json`** and M10 greps for one.

## 3. Rules engine touch points

- **`queue_sla`** (kind registered in phase 0; defaults seeded in phase 3): A-19 edits it as rules — one rule per queue kind at system scope, overridable per site/department through the normal fork → dry run → activate path (the dry run reports "no money difference" for this kind; the completeness check keeps asserting *every queue_item kind has a queue_sla*). Parameters: `due_after_hours`, `escalates_to_role`, `blocks_close`.
- Station SLAs are **columns on `approval_station`**, not rules (PRD §3.2.8 v1.1) — A-19's second table edits them directly, audited.
- Close override reasons use `reason_code(domain = close)`.

## 4. API

Envelope, idempotency, `total_row_count`, trace ids as `CONVENTIONS.md` §4. All under `/api`.

| Method & path | Body → response | Notes |
|---|---|---|
| `GET /approval-chains?scope_kind=client&scope_ref=` · `POST /approval-chains` · `PUT /approval-chains/{id}` (forks a dated successor) · `GET /approval-chains/coverage?date=` | dated client chain + stations and clients without coverage | client-only attendance resolution; missing chain blocks sign |
| `PUT /approval-chains/{id}/stations/{sid}` | `{role_id, allows_dual, rotating, turnaround_sla_hours, escalates_to_role_id}` | audited; A-14 and A-19 |
| `GET /approvals/{station}/queue?department_id=&date_from=&date_to=` · `GET /approvals/inbox` | daily sheets at the station, actual path, state, diffs, SLA and totals | returned sheets first; each row is one sheet |
| `POST /approvals/{station}/act` | `{subject_kind: daily_sheet, subject_ref, decision: approve, route: [station_id]}` → sheet, path, next station/state | sender chooses one allowed destination; same-user carry-through is recorded |
| `POST /approvals/{station}/batch` | selected daily sheets + common route → per-sheet outcomes | separate batch permission; transaction refuses if route/carry-through differs or is invalid for any sheet |
| `POST /approvals/{subjectKind}/{subjectRef}/reject` | `{station_id, reason_code_id, note}` with `subjectKind=daily_sheet` → returned sheet and previous active path group | mandatory reason; preparer cannot reject |
| `GET /approvals/{subjectKind}/{subjectRef}/history` with `subjectKind=daily_sheet` · `GET /daily-sheets/{id}/approval` | sheet actions, actual path, snapshots and change events | scoped internal/client history and detail |
| `GET /daily-sheets/{id}/approval` · `GET /approvals/day-path?department_id=&date=` | sheet detail and server-derived allowed destinations | chain version and path are instance-pinned |
| `GET /users?realm=external&client_id=` · `POST /users/invite` · `POST /users/accept-invitation` · `POST /users/{id}/reverify` · `POST /users/{id}/deactivate` | §2.9 | invitation link is shown to the sponsor, never mailed |
| `GET /delegations?scope=&active=` · `POST /delegations` · `POST /delegations/{id}/end` | §2.8 | |
| `GET /notifications?unread=&kind=` · `POST /notifications/{id}/read` · `POST /notifications/read-all` | list with `total_row_count`, `unread_count` | SSE `notification` event on `/events` |
| `GET /close-policies?department_id=` · `PUT /close-policies/{id}` | §1.3 | sensitive |
| `POST /payroll/periods/{id}/propose-close` · `.../approve-close` · `.../reopen` · `GET .../close-blockers` | phase 5 endpoints; this phase adds the policy/segregation/blocker checks and the notifications | 409 `CloseBlocked {items by kind, owners}`, `ProposerIsApprover` |
| `GET /portal/client/sheets/daily?department_id=&date=` · `GET /portal/client/sheets/monthly?department_id=&period=` | rows with flags and client item state | scoped, audited reads |
| `GET /portal/me` · `GET /portal/me/attendance?period=` · `GET /portal/me/payslip?period=` · `GET /portal/me/advances` · `GET /portal/me/leave-balances` · `POST /portal/me/leave-requests` · `POST /portal/me/advance-requests` | own data only | payslip/advances need phase 5 |
| `GET /queue-slas` | the `queue_sla` rules of the active set + station SLAs | A-19 |

## 5. Frontend wiring

- `app/src/api/workflow.ts`: `useStationQueue(station, scope)`, `useAct()`, `useBatchApprove()` (posts `expected_count` from the rendered footer's server-supplied count, never from the client's row array), `useReject()`, `useHistory(subject)`, `useChains()`, `useCloseBlockers(period)`, `useDelegations()`, `useNotifications()` + an SSE subscription that invalidates the query and bumps the status-bar badge.
- `app/src/api/portal.ts`: `useClientSheet(kind, department, dateOrPeriod)`, `useMe()`, `useMyAttendance(period)`, `useMyPayslip(period)`, `useMyAdvances()`, `useMyLeaveBalances()`, `useSubmitLeaveRequest()`, `useSubmitAdvanceRequest()`.
- **A-14**: edit one dated chain per client; configure station order, required/skippable, role/pool, dual/rotating and SLA; the coverage panel lists «عملاء بلا سلسلة سارية»; saving a change forks a dated version and leaves active instances pinned.
- **A-19**: queue-kind table bound to the `queue_sla` rules (edits go through a draft set — the screen links to A-9/A-10 for activation rather than mutating an active set, DS-59 on active rows); station SLA table posts to `PUT .../stations/{sid}`; oldest overdue across queues from phase 3's queue endpoint with `overdue=true`.
- **A-18** (delegations tab): list/filter, create modal validating scope against the delegator's scopes (server errors shown per field), end early; the reps tab (phase 1) gains *re-verify* and *offboard* buttons if phase 1 shipped them disabled.
- **C-1 / C-2** (touch): client-scoped daily sheets, current station/path and history; actions appear only when the path reaches the client_rep station; approve or return with mandatory reason; no attendance editing. Monthly is a grouping of underlying daily sheets, not a separate monthly approval. Same-user carry-through appears in history as «اعتماد ممتد».
- **S-1** (touch, responsive): tabs identity / attendance / slip / advances / requests from `useMe*`; the slip shows every line with «لماذا هذا الرقم؟» from phase 5's trace; leave and advance request forms (RHF + the contracts' Zod schemas) with the pending state after submit; collapses to one column at phone width; no horizontal grids (third meeting §2.3).
- **N-1**: list with kind and read filters bound to `useNotifications`; mark read / read all; drawer deep-links to the entity; the status bar's bell shows `unread_count` and animates on SSE arrival.
- **P-1 / P-11** (phase 5 screens): the blocking-queue counts and SLA breaches per department; propose/approve buttons enabled by the session's role per `close_policy`; the blockers list by kind with owners; reopen with reason (top permission, DS-59 otherwise).
- `app/src/nav/screens.ts`: C-1, C-2 require `portals.client.view` (external realm); S-1 requires `workflow.employee.view` (PD-463 — `employee_self_service` is a staff-realm role and `portals.*` is the external realm's module by PD-34); N-1 requires `workflow.notification.read`; the sidebar for an external session shows only the two portal screens and N-1.

## 6. Seeds and fixtures

- `approval_chain` + ordered stations for every client and coverage date, including internal-only chains; station order, required flags, roles and SLA/escalation are chain data. No per-department client approval toggle.
- External accounts: seed-data `USERS` row `U-171` (م. زياد حدادين, ممثل العميل, JPMC) as an `external` account with scopes = JPMC's three mining/maintenance departments (the prototype's `SCOPED_DEPTS`), `reverify_due_at` 60 days out; one `external_client_admin` for Cementra; one lapsed rep fixture for M6.
- Delegations and reps as the A-18 prototype's `INITIAL_DELEGATIONS` / `INITIAL_REPS`; `close_policy` default (target day 3, proposer payroll accountant, approver HR).
- Approval-routing fixtures use one daily sheet per department/date and exercise a common-route batch across sheets; every member keeps its own action, path and snapshot. Per-worker flagged rows are not separate approval subjects.
- Notification fixtures from the N-1 prototype's kinds; `employee_self_service` account bound to the S-1 prototype's `ME` person.

## 7. Non-functional

| Target | Dataset | Budget | Source |
|---|---|---|---|
| Client-portal daily sheet, first paint | 456 rows | < 1.5 s | PRD §7.1 (line 2248) |
| Common-route sheet batch | 16 daily sheets in one transaction | atomic outcome; one `approval_action` and path update per sheet | `api/test/workflow/approval-routing/o-projection-batch.spec.ts` |
| Escalation job pass | seeded three-year dataset | < 30 s per run, idempotent | PLAN |
| Notification SSE delivery | one recipient | < 2 s from insert | PLAN |

Security (PRD §7.3, §8.5): realm isolation as §2.9; every portal read audited; login and portal endpoints rate-limited per session and per IP; the external realm gets shorter session lifetimes (8 h) than staff (24 h); `docs/ops/pentest-scope.md` names the portal and the payment-file path as the scope of the external penetration test before P9, with the M5 matrix as the pre-test evidence.

## 8. Deviations from the PRD text

| Where | PRD says | This spec | Why |
|---|---|---|---|
| §5.6 and old M-series | per-record approvals, specificity resolution, a non-holding client item, and payroll independence from client approval | superseded by PD-650…PD-658: sheet subject, client-only dated chain, holding client station, actual-path return, full-chain payroll/billing gates and fingerprint recheck | engine invariants re-pinned by `api/test/workflow/approval-routing/r-routing.spec.ts`, `j-reject-path.spec.ts`, `s-carry-through.spec.ts`, `e-edit-authority.spec.ts`, `x-changes.spec.ts`, `c-chain-config.spec.ts`, `o-projection-batch.spec.ts`; the current projection-based close/freeze blocker is covered separately by `api/test/gates/p5/close-blocked-by-unapproved-days.spec.ts` |
| §5.6 v1.1 rejection | "HR → ClientRep: reject, one station back (client approval ON)" | the daily sheet returns to the preceding active group on its actual path, with the rejected group popped and reason recorded | superseded and re-pinned by PD-653; `api/test/workflow/approval-routing/j-reject-path.spec.ts` and `s-carry-through.spec.ts` |
| §3.2.8 `approval_chain.station_sequence jsonb` | jsonb sequence and a station table | station rows only | one source of truth |
| §3.2.8 | no notification, close-policy, view-receipt or invitation entity | `notification`, `close_policy`, `station_view_receipt`, `invitation_token` | N-1 needs a table; `FR-WFL-5` says owner/timing are configured; phase-6 batch protections need a view receipt; invitations need a token |
| §5.8 eight base roles | eight | + `external_client_admin`, `employee_self_service` | both behaviours are in §5.8/§5.10 prose with no role to carry them |
| §7.4 audited reads | every access to person-identifying data audited | one audit event per **sheet view** listing record ids (portal), per record elsewhere | volume: a monthly sheet is 456 × 31 cells; the event still names every record read |
| SLA units | hours | calendar hours; `working_hours_only` reserved, ships `false` | the PRD does not define working hours; the customer's ≤3-working-day close is measured by phase 5's close timestamps, not by this switch |
