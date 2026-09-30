# Phase 6 — build specification

Types and naming follow `../CONVENTIONS.md` §3–§4. PRD comments are kept inside the code blocks; everything marked `PLAN:` is an addition, with its reason. Line numbers cite `docs/PRD.md` at commit `2894954`.

## 1. Domain model

### 1.1 Approval chains and stations (PRD §3.2.8, lines 853–868)

> **Superseded (30 Sep 2026) by PD-651** — attendance uses one dated chain per client, with client-only resolution. Full rewrite follows the approval-routing build.

```
approval_chain(id, legal_entity_id, scope_kind, scope_ref, name_ar,
               client_approval_enabled bool,
               valid_from date, valid_to date NULL, created_by, created_at)
    -- PRD: approval_chain(id, scope_ref, station_sequence jsonb, client_approval_enabled bool)
    -- PLAN: station_sequence is normalised into approval_station rows (the PRD lists both the
    --       jsonb and the station table; one source of truth). scope_kind ∈ {legal_entity, client,
    --       site, department, work_package}. Resolution picks the MOST SPECIFIC chain valid on the
    --       subject's entry_date (§2.1). Dated, so reshaping a chain never rewrites the history of
    --       subjects already in flight — they finish on the chain they started on.
    -- FR-WFL-1: "extendable and shapeable per client and department; the department engineer is
    --           NOT necessarily the site manager."

approval_station(id, chain_id, sequence int, role_id, is_external bool, allows_dual bool, rotating bool,
                 turnaround_sla_hours int, escalates_to_role_id,                 -- v1.1
                 station_kind, holds_subject bool, gates TEXT[],
                 UNIQUE (chain_id, sequence))
    station_kind ∈ {supervisor, client_rep, hr, payroll_intake, custom}
    -- PLAN: station_kind tells the engine which station is "the client" for FR-WFL-4 and which is
    --       terminal (payroll_intake). holds_subject = false ONLY for client_rep stations: the
    --       subject passes through them into a parallel client_approval item (§2.4). gates ⊆
    --       {payroll, invoice}: what downstream reads the station's approval for — client_rep
    --       stations gate the invoice only; internal stations gate payroll (and the invoice).
    -- allows_dual: BOTH configured approvers must act for the station to complete.
    -- rotating: any ONE member of the station's pool may act; the pool = users holding role_id
    --           with a data_scope covering the subject.
    -- turnaround_sla_hours: calendar hours from the moment the subject entered the station;
    --           breach → escalation to escalates_to_role_id (§2.6). Third meeting §1.3.

approval_action(id, legal_entity_id, subject_kind, subject_ref, station_id, actor_id,
                acting_for_user_id NULL, delegation_id NULL,                   -- "who acted FOR whom"
                decision, reason_code_id NULL, note, at timestamptz, batch_id NULL,
                from_station_id NULL, to_station_id NULL, subject_hours_snapshot int NULL,
                CHECK (decision <> 'reject' OR reason_code_id IS NOT NULL))
    subject_kind ∈ {attendance_record, accounting_period, leave_request, advance}
    decision     ∈ {approve, reject, reopen, propose, withdraw}
    -- FR-WFL-3: rejection is ONE worker, ONE day, reasoned, non-blocking for the sheet, and steps
    --           the record back WITHOUT modifying the number.
    -- PLAN: subject_hours_snapshot stores payable_seconds at the moment of the action so the
    --       "number untouched" property is provable after the fact (M1 asserts it, and RP-3 can
    --       show a rejection that was followed by an edit as two rows, not one).
    -- Append-only grants (an action is evidence, AD-3). Rows are never updated.

approval_batch(id, legal_entity_id, station_id, actor_id, acting_for_user_id NULL, at, scope_ref jsonb,
               subject_count int, excluded_flagged_count int, filter jsonb, reason,
               view_receipt_id NULL, duration_ms int)
    -- v1.1 — BULK APPROVAL. One approval_batch row + one approval_action per subject: the audit
    --   stays per-person-day (it is evidence, AD-3) while the UI and the storage cost are one
    --   decision, not 14,136 clicks. The batch id is what keeps the UI and the ledger both honest.
    -- PLAN: view_receipt_id NOT NULL (by service rule, §2.5) when subject_count exceeds the
    --       configured batch_view_threshold — "a batch above a configurable size requires the
    --       actor to have viewed the exceptions list."

station_view_receipt(id, station_id, actor_id, scope_ref jsonb, viewed_at, subject_count, flagged_count)
    -- PLAN: written when a station's queue is rendered with its exceptions surfaced. Two uses:
    --       the bulk rule above, and the "edited since last view" flag (§2.5 flag predicate).

client_approval(id, legal_entity_id, attendance_record_id UNIQUE, station_id, commercial_contract_id,
                state, required_approvals int, opened_at, first_action_at NULL, completed_at NULL,
                reopened_count int DEFAULT 0, last_reason_code_id NULL, escalated_at NULL)
    state ∈ {pending, approved, rejected, reopened, not_required}
    -- PLAN: the parallel client-track item (§2.4). required_approvals = 2 when the client station
    --       allows_dual, else 1. Billing (phase 7) reads state; payroll never does (FR-WFL-4).
    --       Escalation per §2.6 "client-side aging".
```

`attendance_record` (phase 3) gains, by a migration in this phase: `current_station_since timestamptz`, `escalated_at timestamptz NULL`, `payroll_eligible bool GENERATED` (§2.4), and the index `(current_station_id, department_id, entry_date)`.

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
                client_approval_pending, batch_completed, close_target_alert, invitation}
    severity ∈ {info, warning, critical}
    -- PLAN: in-system notifications are the ONLY channel (§4.11 rules out email dependency),
    --       so they need a table, a router and a surface. dedupe_key prevents the escalation job
    --       from re-notifying the same breach every 15 minutes: key = kind + entity + recipient + day.
    --       Partitioned monthly on created_at (it grows like audit); read_at is the only mutable column.
```

## 2. Behaviour

### 2.1 Chain resolution

> **Superseded (30 Sep 2026) by PD-651** — attendance chain resolution is client-only, not by specificity across department, work package, site and legal entity. Full rewrite follows the approval-routing build.

For a subject with `(legal_entity, client, site, department, work_package, entry_date)`:

```
resolveChain(subject):
    candidates := approval_chain WHERE valid_from <= entry_date < coalesce(valid_to, 'infinity')
                  AND (scope_kind, scope_ref) ∈ { (department, d), (work_package, wp), (site, s), (client, c), (legal_entity, le) }
    pick by specificity: department > work_package > site > client > legal_entity
    two chains at the same specificity valid on the same date -> configuration error at save time (EXCLUDE on (scope_kind, scope_ref, daterange))
    return chain + stations ORDER BY sequence
```

The seeded default per department is the PRD §5.6 minimum: `captured → supervisor → [client_rep] → hr → payroll_intake`. `captured` is not a station; it is the subject's state before the first station. The client station is created only when `client_approval_enabled`; toggling it on a live chain forks a new dated chain (subjects in flight keep theirs).

### 2.2 Subject state machine (`attendance_record.status`, `current_station_id`)

```
status ∈ {captured, in_chain, approved, reopened}

captured  --submit (creator, or automatic for آلي/مقترح)-->  in_chain @ first station
in_chain  --approve @ station s (holds_subject)-->            in_chain @ next holding station, or approved when s is payroll_intake
in_chain  --reject @ station s (reason required)-->           in_chain @ previous station in `sequence`; if none, captured
approved  --reopen (roster flip FR-ROS-6, or a phase-3 adjustment after approval)--> reopened  →  submit → in_chain @ first station
```

- Entering a station sets `current_station_since = now()`; the subject appears in that station's queue for users holding the station's role within scope (or with a covering delegation).
- **Rejection** (`FR-WFL-3`): one subject per call; `reason_code_id` mandatory (`CHECK`); the sheet is not blocked (other subjects proceed); `to_station_id` = the station whose `sequence = s.sequence − 1`, **exactly one back** — with client approval ON that is the client station (§2.4 says what "back at the client station" means), with it OFF it is the supervisor; the record's `payable_seconds` and `device_seconds` are not touched and `subject_hours_snapshot` proves it. Editing after a rejection is the creator's right at `captured` (source يدوي/مقترح), or a reasoned phase-3 `attendance_adjustment` by a holder of `attendance.adjustment.create` (the department head's right, not HR's — matrix.ts:1580, PD-480) with reason and audit — never through the workflow endpoint.
- **Dual stations** (`allows_dual`): the station completes when two `approve` actions by two **distinct persons** exist for the subject at that station (`actor_id` distinct and, for delegated actions, `coalesce(acting_for_user_id, actor_id)` distinct). **Rotating**: the first `approve` completes it. A `reject` by either approver rejects.
- **Roster edits re-open only the touched approved days** (`FR-ROS-6`): phase 2's flip service calls `workflow.reopen(records, reason = flip)`; the client item, if any, is re-opened too (`reopened_count + 1`).

### 2.3 Where the approval position lives

No new position table: `attendance_record.status/current_station_id/current_station_since` (phase 3 columns plus this phase's) are the position; `approval_action` is the history; `client_approval` is the client track. A payroll object (`accounting_period`) uses its own `status` with `proposed_by/approved_by` (phase 5) and writes `approval_action` rows with `subject_kind = accounting_period` so RP-4 shows one timeline.

### 2.4 The client station is a parallel gate — `FR-WFL-4`

> **Superseded (30 Sep 2026) by PD-656** — full-chain completion gates payment-run progression; settlement uses a frozen payment-version run. Full rewrite follows the approval-routing build.

PRD §5.6 draws a serial chain and, two paragraphs later, requires that *payroll is fully decoupled from client approval: it pays on schedule; a delay hits the invoice only*, and §9's gate requires *payroll proceeds with client approval outstanding*. A holding client station cannot satisfy that: HR would have to act on records it does not hold. Therefore:

- A `client_rep` station has `holds_subject = false` and `gates = {invoice}`. When the preceding station approves, the engine (a) opens a `client_approval` item (`pending`, `required_approvals` per `allows_dual`) and (b) **in the same transaction** moves the subject on to the next holding station (HR). The client rep sees the item in C-1/C-2; HR sees the subject in its queue; neither waits for the other.
- **`payroll_eligible`** (generated) is true when the subject's status is `approved`, i.e. every *holding* station up to `payroll_intake` approved — the client item's state is not in that expression, by construction. Phase 5's intake reads `payroll_eligible`; phase 7's invoice reads `client_approval.state = approved`.
- **Rejection "one station back" from HR with client approval ON** lands on the client station in `sequence` terms. Since that station does not hold, the engine does two things, both visible: the subject goes to the previous *holding* station (supervisor) with `to_station_id = client station` recorded on the action, and the client item — if it was `approved` — becomes `reopened` with the HR reason attached and a `client_approval_pending` notification to the client's approvers. **Nothing is silently discarded** (the v1.1 correction's actual concern): the client's earlier approval stays in `approval_action` and the item's `reopened_count` says it was re-presented.
- A client rejection (`reject` on the item) sets `state = rejected`, records the action, and — because the sheet is not blocked — leaves the subject where it is in the internal chain while raising a `rejection` notification to the record's creator and supervisor. The supervisor resolves it by editing (creator's right) or by a reasoned adjustment; either re-opens the item. This is the *only* place where a rejection does not move `current_station_id`, and M1 asserts the pair of behaviours explicitly.

### 2.5 Bulk approval — approve-all-except-flagged (PRD §5.6 "Approval at scale")

```
POST /api/approvals/{station}/batch  { scope: {department_id, date_from, date_to}, filter: {exclude_flagged: true, kinds?: [...]},
                                       expected_count, reason, view_receipt_id? }
1. permission workflow.approval.batch (separate from workflow.approval.act); realm and scope checks as always
2. subjects := records at this station within scope (server-side, full set — never the client's page)
3. flagged  := subjects ∩ approval_subject_flag view (below)
4. if |subjects − flagged| ≠ expected_count -> 409 CountMismatch { current_count, flagged_count }  -- the button's number must be true
5. if |subjects| > batch_view_threshold (default 200) and no station_view_receipt by this actor for this scope in the last 30 min -> 409 ExceptionsNotViewed
6. one transaction: insert approval_batch; for each unflagged subject: insert approval_action(approve, batch_id) and advance the state machine (§2.2), opening client items where the next station is client_rep
7. response { batch_id, approved_count, excluded: [{attendance_record_id, person_id, entry_date, flags: [...]}], duration_ms }
```

The flag predicate (`approval_subject_flag`, a SQL view, `PLAN`): `out_of_roster` · `unauthorised_overtime_hours > 0` (phase 4) · person-day total > 16 h (phase 4 `person_day_classification`) · an open `review_queue_item` referencing the record · `edited_since_last_view` (an `audit_event` on the record after the actor's latest `station_view_receipt` for the scope) · a previous `reject` action on the record. Each flag carries its reason string so the response can say why a day stayed behind. **Partial approval is normal**: flagged days stay at the station with their own aging.

Budget (PLAN, §7): 14,136 subjects in one batch < 10 s end to end, synchronous inside one transaction; the P-1 dashboard and the batch response state the count.

### 2.6 SLAs and escalation (PRD §5.6 "Station SLAs and escalation"; third meeting §1.3)

- **Station SLA**: a pg-boss job every 15 minutes selects subjects with `now() − current_station_since > station.turnaround_sla_hours` and `escalated_at IS NULL`, writes a `sla_breach` notification to every active user holding `escalates_to_role_id` with a scope covering the subject (deduped per subject/day), sets `escalated_at`, and increments the department's breach counter that P-1 shows as *why this department is late*.
- **Queue-kind SLA**: `review_queue_item.due_at` (set by phase 3 from the `queue_sla` rule) — the same job escalates overdue items to the rule's `escalates_to` role and sets `escalated_at`. Kinds with `blocks_close = true` (`unauthorised_overtime`, `negative_rest_gap` by default) are returned by `workflow.closeBlockers(period)` and block `propose-close` until resolved or explicitly overridden with a reason (an `override` with `subject_ref = accounting_period`, permission `payroll.period.override_close`, sensitive).
- **Client-side aging**: `client_approval.pending` older than the client station's `turnaround_sla_hours` → `escalated_at` + `client_approval_pending` notification to the **commercial owner** role for that client; `GET /api/approvals/client/pending?client=&period=` returns the aged items and `days_of_revenue_pending` (sum of pending person-days' billing hours × sale rate is phase 7's; this phase returns the person-day count and the oldest age; phase 7 prices it).
- SLA hours are calendar hours (the PRD gives hours, not working days); a `working_hours_only` switch is reserved on `close_policy` but ships `false`.

### 2.7 Two-step close (`FR-WFL-5`, PRD line 1834) — on phase 5's `accounting_period`

- `propose-close` requires `close_policy.proposer_role_id` (default payroll accountant) and an empty `closeBlockers(period)` or an override; `approve-close` requires `approver_role_id` (default HR/finance) **and `approved_by ≠ proposed_by`** (trigger); both write `approval_action(subject_kind = accounting_period)` and a `close_state_change` notification to the department's stations.
- **Target day alerts, never locks**: on `target_day_of_month − alert_days_before` and on the target day itself, a `close_target_alert` notification goes to the proposer role for each department not yet proposed; nothing is blocked, because client approval is routinely late and `FR-WFL-4` already decouples payroll.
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

- **Client portal** (C-1, C-2; `FR-WFL-2`, §5.10): `GET /api/portal/client/sheets/daily?department_id=&date=` and `.../monthly?department_id=&period=` return only departments inside the session's scope (a department outside it is `403`, audited); each sheet view writes **one** `audit_event(action = read, entity_type = attendance_sheet)` carrying the record ids (PLAN: one event per sheet, not per cell, to keep the volume sane while still auditing the read). Rows carry the flags and the client item state; actions go through `/api/approvals/{station}/act|batch|reject` with the client station id. History = `approval_action` for the sheet's records.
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
| `GET /approval-chains?scope_kind=&scope_ref=` · `POST /approval-chains` · `PUT /approval-chains/{id}` (forks a dated successor) · `GET /approval-chains/resolve?department_id=&date=` | chain + stations | toggling `client_approval_enabled` forks |
| `PUT /approval-chains/{id}/stations/{sid}` | `{role_id, allows_dual, rotating, turnaround_sla_hours, escalates_to_role_id}` | audited; A-14 and A-19 |
| `GET /approvals/{station}/queue?department_id=&date_from=&date_to=&flagged=` | subjects with `flags[]`, `client_approval`, `total_row_count`, `flagged_count` | writes a `station_view_receipt` when `?with_receipt=true` |
| `POST /approvals/{station}/act` | `{subject_kind, subject_ref, decision: approve, note?}` → `{subject, moved_to_station, client_approval?}` | one subject; dual/rotating resolved server-side |
| `POST /approvals/{station}/batch` | §2.5 → `{batch_id, approved_count, excluded[], duration_ms}` | separate permission; 409 `CountMismatch` / `ExceptionsNotViewed` |
| `POST /approvals/{subject_kind}/{subject_ref}/reject` | `{station_id, reason_code_id, note}` → `{moved_to_station, client_approval_state}` | one worker, one day, ONE station back |
| `GET /approvals/{subject_kind}/{subject_ref}/history` | actions with `acting_for` | C-1 history, RP-4 |
| `GET /approvals/client/pending?client_id=&period=` | aged items, `oldest_age_hours`, `pending_person_days` | phase 7 prices it |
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
- **A-14**: chains list from `useChains` filtered by client/site/department; edit mode posts station changes; the client-approval toggle explains that it forks a dated chain; in-flight KPIs from a `GET /approvals/stats` aggregate (counts per station, stuck = past SLA).
- **A-19**: queue-kind table bound to the `queue_sla` rules (edits go through a draft set — the screen links to A-9/A-10 for activation rather than mutating an active set, DS-59 on active rows); station SLA table posts to `PUT .../stations/{sid}`; oldest overdue across queues from phase 3's queue endpoint with `overdue=true`.
- **A-18** (delegations tab): list/filter, create modal validating scope against the delegator's scopes (server errors shown per field), end early; the reps tab (phase 1) gains *re-verify* and *offboard* buttons if phase 1 shipped them disabled.
- **C-1 / C-2** (touch, DS-54: ≥44 px targets, `text-sm`, one primary action per view): department picker limited to the scope; the primary button reads «اعتماد N يوم-شخص؛ M مؤشَّرة تبقى للمراجعة» with both numbers from the server; reject modal with reason code + note; row status from `approval_action`/`client_approval`; dual-approver progress («1 من 2»); history drawer; out-of-scope departments never rendered (the prototype's *out-of-scope* section becomes a 403 test, not UI).
- **S-1** (touch, responsive): tabs identity / attendance / slip / advances / requests from `useMe*`; the slip shows every line with «لماذا هذا الرقم؟» from phase 5's trace; leave and advance request forms (RHF + the contracts' Zod schemas) with the pending state after submit; collapses to one column at phone width; no horizontal grids (third meeting §2.3).
- **N-1**: list with kind and read filters bound to `useNotifications`; mark read / read all; drawer deep-links to the entity; the status bar's bell shows `unread_count` and animates on SSE arrival.
- **P-1 / P-11** (phase 5 screens): the blocking-queue counts and SLA breaches per department; propose/approve buttons enabled by the session's role per `close_policy`; the blockers list by kind with owners; reopen with reason (top permission, DS-59 otherwise).
- `app/src/nav/screens.ts`: C-1, C-2 require `portals.client.view` (external realm); S-1 requires `workflow.employee.view` (PD-463 — `employee_self_service` is a staff-realm role and `portals.*` is the external realm's module by PD-34); N-1 requires `workflow.notification.read`; the sidebar for an external session shows only the two portal screens and N-1.

## 6. Seeds and fixtures

- `approval_chain` + stations for every seeded department: `client_approval_enabled` from `packages/seed-data` `CLIENTS[].clientApproval` (Cementra, JPMC, Tadamon, AMCO, Attarat on; Golden, GAS off); station roles as the prototype's five (site supervisor → client rep → payroll accountant/HR → finance), `turnaround_sla_hours` 24/48/24/24, `escalates_to_role_id` department head / commercial owner / HR.
- External accounts: seed-data `USERS` row `U-171` (م. زياد حدادين, ممثل العميل, JPMC) as an `external` account with scopes = JPMC's three mining/maintenance departments (the prototype's `SCOPED_DEPTS`), `reverify_due_at` 60 days out; one `external_client_admin` for Cementra; one lapsed rep fixture for M6.
- Delegations and reps as the A-18 prototype's `INITIAL_DELEGATIONS` / `INITIAL_REPS`; `close_policy` default (target day 3, proposer payroll accountant, approver HR).
- **The 456 × 31 batch fixture** (`api/test/fixtures/p6/shutdown-batch.ts`): the shutdown department (`SHD`) population from seed-data, 31 entry days of 2026-05, all at the supervisor station, with 25 rows flagged (unauthorised OT, >16 h, an open queue item, an edited-since-view, a prior rejection) so the batch approves **14,111** and excludes **25** — the numbers the button must state.
- Notification fixtures from the N-1 prototype's kinds; `employee_self_service` account bound to the S-1 prototype's `ME` person.

## 7. Non-functional

| Target | Dataset | Budget | Source |
|---|---|---|---|
| Client-portal daily sheet, first paint | 456 rows | < 1.5 s | PRD §7.1 (line 2248) |
| Approve-all-except-flagged | 14,136 subjects, one transaction | < 10 s end to end, one `approval_action` per subject | PLAN (the PRD gives the count, not a time) |
| Escalation job pass | seeded three-year dataset | < 30 s per run, idempotent | PLAN |
| Notification SSE delivery | one recipient | < 2 s from insert | PLAN |

Security (PRD §7.3, §8.5): realm isolation as §2.9; every portal read audited; login and portal endpoints rate-limited per session and per IP; the external realm gets shorter session lifetimes (8 h) than staff (24 h); `docs/ops/pentest-scope.md` names the portal and the payment-file path as the scope of the external penetration test before P9, with the M5 matrix as the pre-test evidence.

## 8. Deviations from the PRD text

| Where | PRD says | This spec | Why |
|---|---|---|---|
| §5.6 state diagram | a serial chain in which the client station holds the record | the client station is a **parallel gate** (`holds_subject = false`, `gates = {invoice}`); the subject moves on to HR while the client item is pending | §5.6's own `FR-WFL-4` and §9's gate ("payroll proceeds with client approval outstanding") are unsatisfiable with a holding client station; M2 pins the behaviour |
| §5.6 v1.1 rejection | "HR → ClientRep: reject, one station back (client approval ON)" | the action records `to_station_id = client station`; the subject goes to the previous holding station and the client item is re-opened with the reason, never discarded | consequence of the row above; the v1.1 concern (silent discard of the client's approval) is met explicitly |
| §3.2.8 `approval_chain.station_sequence jsonb` | jsonb sequence and a station table | station rows only | one source of truth |
| §3.2.8 | no notification, close-policy, view-receipt, invitation or client-approval entity | `notification`, `close_policy`, `station_view_receipt`, `invitation_token`, `client_approval` | N-1 needs a table; `FR-WFL-5` says owner/timing are configured; the bulk rule needs "viewed"; invitations need a token; the parallel gate needs an item |
| §5.8 eight base roles | eight | + `external_client_admin`, `employee_self_service` | both behaviours are in §5.8/§5.10 prose with no role to carry them |
| §7.4 audited reads | every access to person-identifying data audited | one audit event per **sheet view** listing record ids (portal), per record elsewhere | volume: a monthly sheet is 456 × 31 cells; the event still names every record read |
| SLA units | hours | calendar hours; `working_hours_only` reserved, ships `false` | the PRD does not define working hours; the customer's ≤3-working-day close is measured by phase 5's close timestamps, not by this switch |
