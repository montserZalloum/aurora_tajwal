# Attendance approval routing — gap analysis and implementation plan

**Status:** design only; nothing is implemented. **Ready to build: no business decision remains open.**
**Revision 4 (30 Sep 2026):** records the final decisions F-1…F-12 (§2.2).
- Revision 3 added F-1…F-9, replacing revision 2's decisions and its payroll/billing questions.
- Revision 4 adds F-10 (a change while the sheet is in the chain), F-11 (a change after completion invalidates the approval) and F-12 (retire the billing override, keep carry-through). These close Q-B1.
**Baseline:** `main` at `ea13f720`. The files cited are unchanged from `main`.
**Scope:** attendance approval chains against the phase-6 workflow engine (`api/src/surfaces/workflow/`), the payroll and billing gates that depend on it, and every UI surface involved.
**Method:** code read directly, two read-only reader passes with pointers re-checked by hand, and read-only `tajwal_dev` counts.

---

## 1. Executive summary

**Target model:**
- One **daily sheet** (department × day) is the approval subject.
- Every client has **one mandatory, ordered, dated chain**. Some middle stations are **skippable**; required stations are not.
- At each hop the sender picks **one** allowed forward station. The allowed set is derived from the order and the required flags, so there is no route graph.
- The sheet's **actual path** is stored. A rejection pops **one step of that path**.
- An internal station that receives a returned sheet gets **temporary, additive** edit rights. Client or external stations never edit.
- If the same person is eligible at consecutive stations, their approval **counts once** across them.
- **Payroll payment and billing both wait for the full chain**; calculations and previews stay open.
- A missing or invalid chain **blocks** signing and shows up as a configuration blocker. It is never treated as approval.

**The current engine** is a correct build of a different phase-6 model:
- it routes each worker-day along a fixed `sequence`;
- it stores no path;
- the client station is a parallel, non-holding gate that can never be final;
- payroll eligibility ignores the client by construction (FR-WFL-4);
- chains resolve most-specific-first and are department-scoped in practice;
- a missing chain is skipped silently;
- editing is not tied to workflow state;
- there is no internal approver UI.

**What is kept:**
- chain and station tables, dated chains and forking;
- station authorisation (role + data scope), dual and rotating stations, delegation, SLA and escalation;
- the append-only `approval_action` ledger with its mandatory rejection reason;
- the "sign triggers submission" hook;
- the close and freeze blocker plumbing (PD-624);
- the billing-run and invoice approval hooks (with a new predicate);
- the C-1/C-2 mechanics (moved to per-sheet actions).

**Engine decision:** evolve the generic engine in place. Attendance is its only station-routed user:
- payroll close writes station-less actions;
- billing only reads approval results through hooks;
- leave and advances have their own routes.

The work is mostly re-pinning phase-6 invariants on purpose. No legacy behaviour needs preserving (F-3).

**Changes to a sheet (F-10, F-11):**
- **While the sheet is in the chain,** a change leaves it where it is. The current approver sees a clear «تغيّر بعد إرساله إليك» with a per-worker diff.
- **After completion,** a change that alters the sheet's approved content invalidates the approval. The sheet restarts at the preparer, and payroll and billing for that day are blocked again.
- **Detection** is by a per-sheet **content fingerprint** taken at each hand-over and at completion (§7.8). Not every writer fires a change hook: the payable recompute that roster changes flow through does not. So the payroll and billing gate also re-checks the fingerprint, and a missed change can never be paid.

**Still open:** nothing on the business side. The remaining items are technical and are decided during implementation (§17).

---

## 2. Business rules

### 2.1 Customer requirement (30 Sep 2026)

| ID | Rule |
|---|---|
| CR-1 | A chain is configured per client. All of the client's departments follow it. Chains differ between clients. |
| CR-2 | The chain is ordered. Intermediate stations may be skippable; the origin and the final station are mandatory. Station roles are data, not code. |
| CR-3 | At each hop the sender picks one valid next station; nothing is ever sent to several stations at once. The receiving station must approve or reject. |
| CR-4 | Approval moves forward. Approval by the last required station completes the chain. |
| CR-5 | A rejection moves exactly one step back along the actual path. |
| CR-6 | A station that receives a rejection may edit and resubmit, or reject further back. Repeated rejections unwind the path down to the preparer. |
| CR-7 | The right to edit while a sheet is returned comes from workflow state. |
| CR-8 | Every rejection needs a reason. |

### 2.2 Owner decisions

The F-series is final (revision 3, 30 Sep 2026). It includes and supersedes revision 2's D-1…D-5.

| ID | Decision |
|---|---|
| F-1 | **Payroll gating.** Calculations and previews may run before approval completes. **Payment-run progression** waits for the full chain of every sheet in scope. **Settlement** proceeds only from an approval-complete, frozen payment run. **Close** stays blocked until the chain completes. There is no intermediate milestone: full chain completion is the gate. |
| F-2 | **Subject.** The subject is one department/day daily sheet. Multi-day or bulk approval is out of scope for now. |
| F-3 | **No legacy migration.** The system is not in production, so design for the target model only. |
| F-4 | **Routing.** One ordered chain with optional forward skips; no branching graph. Allowed next stations are derived from the current station, the order and the required/skippable flags. Required stations cannot be skipped. |
| F-5 | **Actual path.** The actual path is authoritative, and a rejection goes one step back along it. For example, `P → Sup → Final` (Site Engineer skipped), Final rejects → **Sup**. |
| F-6 | **Client / external stations** may approve, and may reject with a reason. They **never edit** the sheet. Returned **internal** stations get temporary edit authority. |
| F-7 | **Same person at consecutive stations.** One physical user eligible at consecutive stations approves **once**. They are neither required nor allowed to approve twice in a row on the same sheet. |
| F-8 | **Billing waits for the full chain.** An incomplete chain means the sheet is not billable and invoice progression is blocked. A completed chain may proceed, subject to the other billing prerequisites. There is no client-station-only gate. |
| F-9 | **Every client needs a valid chain**, which may be internal-only. Without one: T-2 signing is refused, configuration names the missing chain, and payroll and billing never treat the sheet as approved. |
| F-10 | **A change while the sheet is in the chain** leaves it at its current station. The current approver must clearly see that the sheet changed after it was submitted to them, with enough detail to understand what changed. |
| F-11 | **A change after the chain has completed** invalidates the completed approval. The sheet restarts from the Sheet Preparer, and payroll and billing for that day are blocked again until the full chain completes. This covers every **meaningful** change to the approved sheet: attendance corrections, relevant late imports, and roster-derived changes that alter the sheet's approved content or results (defined in §7.8). |
| F-12 | **Confirmed:** (a) `billing.invoice.issue_without_client_approval` is **retired**, and nothing overrides full-chain approval for billing. (b) **Same-user carry-through is kept**: one approval by a physical user eligible at consecutive stations satisfies all of them. The path and history record each configured station satisfied, and a later rejection returns to that user only once. |
| D-4 (kept) | Temporary edit authority is **additive**: it never removes or replaces normal operational edit rights. |
| D-5 (kept) | Internal approvals get a dedicated inbox. Configuration (A-14), data-quality exceptions (T-7) and approvals stay separate. |

**Earlier rules these decisions supersede:**

| Superseded rule | Replaced by |
|---|---|
| FR-WFL-4, PRD §3.2.8 «Payroll is fully decoupled from client approval», phase-6 spec §2.4, PD-453, PD-624's «the client is not a payroll station» | *Completion of the configured chain gates payroll payment, close and billing.* |
| FR-WFL-3 «one worker, one day … does not block the sheet» and PD-452's per-record chain position | F-2: the sheet is the subject. |
| PD-629's «the unapproved-days check stays on freeze only, not start or settlement» | F-1. |
| The FR-WFL-4 override `billing.invoice.issue_without_client_approval` | F-8 (§11). |
| Resolution by specificity (department > … > legal entity), spec §2.1 | F-9: a client-only chain for attendance. |

---

## 3. Current architecture (as built)

### 3.1 Tables

| Table | Key facts |
|---|---|
| `approval_chain` (0601) | `scope_kind ∈ {legal_entity, client, site, department, work_package}` + `scope_ref`; `client_approval_enabled`; dated `[valid_from, valid_to)`; overlap `EXCLUDE`. |
| `approval_station` (0601) | `UNIQUE (chain_id, sequence)`; `role_id` (the approver is a role); `station_kind ∈ {supervisor, client_rep, hr, payroll_intake, custom}`; **`holds_subject` false iff `client_rep`** (CHECK); dual XOR rotating; SLA and escalation role; `gates ⊆ {payroll, invoice}`. There is no required, skippable or next column. |
| `approval_action` (0601) | Append-only by privilege. `subject_kind ∈ {attendance_record, accounting_period, leave_request, advance}`; `decision ∈ {approve, reject, reopen, propose, withdraw}`; `station_id` **required iff attendance_record**; from/to station; actor + `acting_for_user_id` + `delegation_id`; **`reason_code_id` required on reject** (CHECK); `batch_id`; `subject_hours_snapshot`. |
| `client_approval` (0601) | The parallel client item, one per attendance record. It is what the billing gates read. |
| `attendance_record` (0602) | `status ∈ {captured, in_chain, approved, reopened}`; `current_station_id` (non-null iff in_chain); SLA columns; **`payroll_eligible GENERATED AS (status = 'approved')`**. |
| `daily_sheet` (0305) | `UNIQUE (department_id, sheet_date)`; `status ∈ {open, supervisor_signed, client_signed, locked}`. Created only by `GET /daily-sheets?department=&date=` or an offline sign (PD-323). The sign is the submission (PD-326, P6-FIX-03). |
| `delegation` (0105/0603) | from → to user, `scope_ref`, optional `station_id`, dated, no overlap, same realm. |

### 3.2 Runtime flow

```
T-2 sign ─► daily_sheet = supervisor_signed ─► same tx: ApprovalService.submit(each record of the dept-day)
   resolve chain most-specific-first; none → record SKIPPED silently (stays captured)
   else record in_chain @ stations[0]
act at S ─► next HOLDING station by sequence (no choice, no skip) or approved
   next is client_rep → open parallel client_approval; record moves on without the client
client act/reject ─► client_approval only; record never moves; client can never be final
reject at S ─► previous HOLDING station by configured sequence (not the actual path)
   first station rejects → captured; sheet stays signed; resubmit route has no UI → stranded
edit: permission + closed month only; approved record edited → reopened → back to first station
payroll: close + payment freeze blocked while any person-day has payroll_eligible = false (client excluded)
         payment-run start and settlement unchecked (PD-629); settlement reads completed|halted|frozen runs
billing: billing run excludes records whose client station has not approved; invoice preview/issue
         blocked on the same, overridable by billing.invoice.issue_without_client_approval
```

### 3.3 Code map

| Concern | Code |
|---|---|
| Chains | `chain.service.ts` (`resolve` :305); routes `/approval-chains…` |
| Submit / act / reject / queue / history / reopen | `approval.service.ts` (`submit` :963, `actAtHoldingStation` :539, `actAtClientStation` :637, `rejectAtHoldingStation` :769, `rejectAtClientStation` :848, `queue` :1100, `reopen` :1270); `state-machine.ts`; `approval.controller.ts` |
| Station authority | `assertStationAuthorization` `approval.service.ts:353` (own role + `data_scope` first; then a matching delegation, PD-466) |
| Sign hook | `surfaces/sync/sign-hooks.ts`, `surfaces/workflow/subscriptions/sign.ts` |
| Reopen hooks | `surfaces/workflow/subscriptions/edits.ts` |
| Payroll gate | `money/payroll/close/support.ts` `readUnapprovedDays` :198, `unapprovedDaysBlocker` :241 → `collectBlockers` :459 (close), `run/service.ts` `freeze()` :876 |
| Payroll run versions | `audit → post_audit → payment` (`run/service.ts:58-62`); starting a version freezes the preceding one (:601-609) |
| Settlement | `money/disbursement/settlement.service.ts:359, 388` (payment version preferred, `completed/halted/frozen` accepted) |
| Billing gate | `subscriptions/invoice-client-approval.ts` on `invoiceClientApprovalHooks` / `billingRunClientApprovalHooks` (`money/billing/invoices/client-approval-hooks.ts`); billing run excludes `outstandingAttendanceRecordIds` (`billing/run/service.ts:2100-2225`); invoice preview blocker `client_approval_outstanding` (`invoices/service.ts:1532`); issue refusal unless `billing.invoice.issue_without_client_approval` (`:1960-1967`) |

### 3.4 UI today

| Screen | Today |
|---|---|
| **A-14** | Station cards. Edits role, mode, SLA and escalation; forks on the client toggle. **No create, no scope picker, no add/remove/reorder.** |
| **T-2** | Sign, then «مقفل». No chain status. The copy promises a non-existent «طلب استرجاع رسمي». |
| **C-1/C-2** | Client station only, per worker-day: approve, reject (reason), batch. History on C-1 only. |
| **Internal approval** | **No UI.** No page calls the queue, the submit route, or internal act/reject. |
| **T-7** | Data-quality review queue, unrelated to approvals. |
| **P-11** | `unapproved_days` blocker, per person-day. |

---

## 4. Current vs target gap table

| # | Topic | Current | Target | Gap |
|---|---|---|---|---|
| 1 | Chain scope | Most-specific wins; 30/30 dev chains are department-scoped; legal-entity fallback | **One chain per client** (dated); no other scope for attendance | **Partial.** `client` scope exists but is overridable. |
| 2 | Mandatory chain | Missing chain → records skipped silently | Sign refused; configuration blocker in A-14, P-11 and billing | **Unsupported** |
| 3 | Subject | `attendance_record` (worker-day) | `daily_sheet` (department × day) | **Unsupported** |
| 4 | Station order | `sequence`, linear | Same order + `required` flag | **Partial.** The order exists; the flag does not. |
| 5 | Allowed next | Engine takes the next holding station | **Derived** forward set; the sender picks one | **Unsupported** |
| 6 | Skip | Only the structural jump over `client_rep` | Any number of consecutive skippable stations | **Unsupported** |
| 7 | Required station | Implicit, all | Explicit; cannot be skipped; origin and final are always required | **Unsupported** |
| 8 | Actual path | `current_station_id` only | Path stack of visited steps | **Unsupported** |
| 9 | Reject target | Previous station by configured sequence | Previous step of the actual path | **Unsupported** |
| 10 | Repeated reject | Walks back by sequence; strands at the first station | Walks the path back to the origin; the origin corrects and resends | **Partial** |
| 11 | Returned internal station edits | No workflow-derived authority | Temporary, additive authority while returned | **Unsupported** |
| 12 | External station edits | n/a (the client never holds) | Never, even when returned | **New rule** |
| 13 | Same user at consecutive stations | Allowed to approve twice (only dual stations check distinctness) | One approval counts across the run | **Unsupported** |
| 14 | Final approval | Last holding station; the client can never be final | Last station (required), internal or external | **Contradicted** |
| 15 | Payroll | Close + freeze gated per person-day, client excluded; start and settlement ungated | Payment start, freeze and close gated by full chain; settlement only from a frozen payment run | **Partial / contradicted** |
| 16 | Billing | Gated on the client station only; override permission | Gated on full chain completion; no override | **Contradicted** |
| 17 | Rejection reason | Mandatory (CHECK + service + UI) | Same | **Supported** |
| 18 | Internal inbox | Backend routes only | Dedicated screen (T-16) | **Backend only** |
| 19 | Delegation | Own right first, then delegation | Unchanged; also counts for eligibility (§7.6) | **Supported** |
| 20 | Config change mid-flight | Dated forks; the record keeps its station | Instance pinned to its chain version | **Supported (made explicit)** |

---

## 5. Data-model assessment (why the model must change)

- **Order is linear and unflagged.** `UNIQUE (chain_id, sequence)` gives the order F-4 wants, but nothing says which stations are required. Adding one boolean is enough. **No edge table is needed.** The architecture gives no reason for a route graph (F-4).
- **There is no path.** `current_station_id` cannot answer "who sent this to me". The `approval_action` ledger has holes, so replaying it is fragile:
  - submit writes no action;
  - reopen writes `from = NULL`;
  - a client act writes `to = NULL`;
  - a reject records the client station as `to` while the record lands elsewhere;
  - nothing marks cycle boundaries.

  The ledger is good **evidence**, not **state**. A path store is required (F-5).
- **The subject is per record.** Every workflow fact is keyed per worker-day: position, SLA, `payroll_eligible`, `client_approval`, subject flags, dual counting, batch actions and C-1/C-2 rows. F-2 makes each of them sheet-level, or derived for records through their sheet.
- **The client is structurally non-final.** The CHECK `(station_kind = 'client_rep') = (holds_subject = false)` and the parallel `client_approval` track must go for attendance chains (F-1, F-8, F-9).
- **Delegation is not routing.** Delegation decides *who* may act *at* a station; routing decides *which* station comes next. Delegation stays as it is, and feeds eligibility in the same-user rule (§7.6).

---

## 6. Target: chain definition and configuration

### 6.1 One ordered chain per client

- `approval_chain` keeps its shape, but for attendance **`scope_kind = 'client'` is the only allowed scope**. Other scope kinds are refused at save.
- The chain stays **dated** (`valid_from`/`valid_to`, no overlap). Editing it creates a new version (fork), as today.
- Each client has **at most one live chain per date** (the existing EXCLUDE) and **at least one** for any date on which it has attendance (F-9, §6.4).
- `client_approval_enabled` is retired. The client takes part only by having an external station in the chain.

### 6.2 Stations

| Field | Rule |
|---|---|
| `sequence` | Order; unique per chain (existing). |
| `role_id` | The approver role. Its realm must match the station's internal/external kind (existing realm check). |
| **`required`** (new) | `true` = cannot be skipped. Default `true`. |
| `station_kind` | Gains **`preparer`**, the origin. `client_rep` stays as the kind for an external station but **holds the sheet like every other station**. `payroll_intake` and `hr` stay as labels only; nothing is terminal by kind any more. |
| `is_external` | Derived from the role's realm (existing). It drives "may never edit" (F-6). |
| `allows_dual` / `rotating`, SLA, escalation | Unchanged. |
| `holds_subject`, `gates` | Retired for attendance: every station holds, and completion gates both payroll and billing. |

### 6.3 Validity rules

Checked at save (A-14, `ChainService.create`/`fork`) and again at sign:
1. The scope is `client` and names an existing client.
2. At least two stations.
3. Station 1 is `preparer`, internal and required.
4. The **last station is required** (the final approver). It may be internal or external.
5. Every role exists and has the right realm.
6. The preparer role can sign sheets (`attendance.attendance_record.manage`).
7. No overlap with another version of the same client's chain.

### 6.4 Missing or invalid chain = configuration blocker (F-9)

| Place | Behaviour |
|---|---|
| **T-2 sign** | Refused with 409 `ApprovalChainMissing`: «لا توجد سلسلة اعتماد سارية لعميل «X» بتاريخ هذا الكشف — تُضبط من «سلاسل الاعتماد» (A-14)». The sheet stays `open`. |
| **A-14** | A **«عملاء بلا سلسلة سارية»** panel: clients with active sites or departments and no valid chain today, and clients whose chain ends within N days. Each row links to "create chain". |
| **Payroll** (freeze, payment start, close) | Sheets whose client has no valid chain are listed as their own blocker reason «بلا سلسلة اعتماد». The owner is the chain administrator (`workflow.approval_chain.update`). |
| **Billing** (run, preview, issue) | The records are not billable, with the reason «بلا سلسلة اعتماد». |
| **Existing running instances** | Unaffected by a chain ending. They are pinned (§7.4). |

---

## 7. Target: runtime routing

### 7.1 Deriving the allowed forward destinations (F-4)

From the current station *c* in the ordered chain:

> **allowedNext(c)** = every station *j* with *j.sequence > c.sequence* such that **no required station lies strictly between *c* and *j***.

Equivalently: walk forward from *c*, include each station, and stop after including the first **required** one.

| Chain (R = required, o = skippable) | From | allowedNext |
|---|---|---|
| `P(R) → Sup(R) → SE(o) → CE(R)` | Sup | {SE, CE} |
| `P(R) → Sup(o) → SE(o) → CE(R)` | P | {Sup, SE, CE} (multiple skips) |
| same | SE | {CE} |
| `P(R) → Sup(R) → PM(R)` | P | {Sup} (no choice) |
| any | the final station | ∅ (approval completes the chain) |

A required station can never be skipped, because it always ends the forward walk. A chain with every station required behaves like today's linear chain. No graph is stored.

### 7.2 Sender selection (F-4, CR-3)

- Every forward move (the sign at the origin, an approval at a station, a resubmission after a return) carries **`next_station_id`**. It must be in `allowedNext(current)`. Otherwise the server answers **422 `InvalidNextStation`** and writes nothing.
- When `allowedNext` has exactly one member, the UI preselects it; the server still validates it.
- The final station's approval carries no destination and **completes** the instance.
- On a dual station, only the **completing** approval carries the destination. The first approval records «١ من ٢» and the sheet stays.

### 7.3 Actual path storage (F-5)

**`approval_instance`** (new) — one per daily sheet per cycle:

| Column | Meaning |
|---|---|
| `id`, `legal_entity_id` | |
| `daily_sheet_id` | The subject (F-2) |
| `chain_id` | **Pinned** chain version |
| `cycle` | Starts at 1; increments when a completed approval is invalidated (F-11, §7.8) |
| `submitted_fingerprint` | The sheet's content fingerprint when the sheet was handed to the current head group (§7.8) |
| `approved_fingerprint` | The fingerprint at completion |
| `state` | `at_station` · `returned` · `completed` · `superseded` |
| `current_station_id`, `current_station_since`, `escalated_at` | Moved here from the record |
| `started_by`, `started_at`, `completed_at` | |

There is one non-superseded instance per sheet.

**`approval_instance_step`** (new) — the path, append-only:

| Column | Meaning |
|---|---|
| `instance_id`, `ordinal` | |
| `station_id` | The station entered |
| `group_id` | Shared by consecutive stations passed by **one** approval of one physical user (§7.6). Otherwise its own id. |
| `entered_at`, `entered_by_action_id` | |
| `popped_at`, `popped_by_action_id` | Set when a rejection unwinds it |

- **Active path** = steps with `popped_at IS NULL`, in `ordinal` order.
- **Head** = the last active step.
- **Previous actual step** = the last active step of the previous **group**.

**`approval_action`** stays the evidence ledger:
- `subject_kind` gains `'daily_sheet'`, with the station CHECK extended to it;
- new columns `instance_id` and `group_id`;
- a new decision `submit`;
- `to_station_id` always records where the sheet actually went;
- `subject_hours_snapshot` = the sheet's total payable seconds.

**`approval_sheet_snapshot`** (new, append-only) keeps the per-worker content of the sheet at every hand-over (sign, send, resubmit) and at completion, keyed by `(instance_id, action_id)`. It is the source of the fingerprint, of the «what changed» diff (§7.8), and of «the number untouched» proof per worker (FR-WFL-3).

### 7.4 Pinned chain version (configuration change mid-flight)

- An instance keeps `chain_id` from start to completion. A new chain version affects only sheets **signed** after it takes effect (by sheet date).
- A **reopened** sheet (new cycle) resolves the chain valid on its **sheet date** again, which is normally the same version.
- Editing a live station in place (role, SLA, escalation, mode) keeps today's in-place semantics. A role change applies to whoever acts next on a running instance. `required` and `sequence` are **fork-only** (they change routing) and never alter a running instance.

### 7.5 Backward rejection (F-5, CR-5, CR-6)

- A reject at the head, with a mandatory reason (a live reason code, plus a note when the code requires one; the existing CHECK and `assertReasonCodeResolves`), **pops the head group**. The new head is the previous group's last station, and the state becomes `returned`.
- The receiving station's pool is notified with the reason. Today no internal rejection notifies anyone.
- The **origin cannot reject**. It corrects and sends again.
- A returned station may **send** forward to any `allowedNext(itself)` (not necessarily back to the station that rejected), or **reject** further back.
- Hours are never changed by a rejection; the snapshot proves it.
- On a dual station, a reject by either approver rejects, and the partial approvals of that visit lapse.

### 7.6 Same person at consecutive stations (F-7)

**Definitions:**
- **Physical user** = `approval_action.actor_id` (who clicked).
- A user is **eligible at station X** for a sheet when `assertStationAuthorization` would pass: their own role and data scope, or a live delegation covering X and the sheet. This is exactly today's check, so role, scope and delegation rules are unchanged.

**Rule: carry-through.** When user U completes an approval at station S (or signs at the origin) and chooses destination T:
- If U is **eligible at T**, U's single approval **also satisfies T**. The engine pushes T into the **same step group**, records an `approve` action at T with the same `group_id` (marked `carried`, and `acting_for` when U's eligibility at T comes from a delegation), and U must then choose the next destination from `allowedNext(T)`.
- This repeats while U is eligible at each chosen destination. It stops at the first chosen station where U is **not** eligible; the sheet then waits there for someone else.
- If the chain reaches the **final** station inside the group, the instance completes.

**The UI does this in one dialog.** The destination list marks the stations where U is eligible («أنت مخوّل هنا — يُحتسب اعتمادك لها»). Choosing one reveals the next choice. The server receives the whole chosen **route** `[T, U2, …]` and validates each hop: allowed-next, U eligible at every station except the last, and the last one either a station where U is not eligible or the final station.

**Why this shape:**
- **Routing stays dynamic.** Carry-through follows only the destinations U actually chooses. U may still skip a skippable station they hold; they are never forced through it.
- **Authorisation is unchanged.** Every covered station still records its own action, checked with the existing station check, including delegation and `acting_for`. The audit shows «اعتماد واحد لمحطتَي: المشرف + مهندس الموقع — فلان».
- **It is not optional.** U cannot send the sheet to a station they are eligible at and leave it waiting "for a colleague". F-7 says U is not *allowed* to approve twice, and the station's requirement («an authorised approver of T approved») has already been met by U.
- **Dual stations.** A carried approval counts as **one of the two** distinct approvers. The group stops at that station and waits for a second, different person, judged by the existing effective-identity rule (`SameApproverTwice`).
- **Rejection.** A group is one step of the path. A rejection from the next station returns the sheet to the group, landing at its **last** station. Anyone eligible at any station of the group may act on the return. Rejecting back from a group pops the **whole group**, so the same person never faces their own approval twice.
- **Guard (technical, §17).** A-14 warns when one user would be eligible at **every** required station of a client's chain in some scope, because that user alone could complete the chain. This is a warning, not a refusal, since the owner rule allows it.

### 7.7 Sheet coverage and the approval predicate

- A sheet is `(department_id, sheet_date)`. Its records are the `attendance_record`s with that `department_id` and `entry_date`, the same population `sign()` already hands to the hook (`daily-sheet.service.ts:715-724`).
- **The approval predicate** used by payroll and billing:

  > A worker-day is **approved** iff its sheet `(record.department_id, record.entry_date)` has a non-superseded instance in state **`completed`** **and** the sheet's current content fingerprint equals the instance's `approved_fingerprint` (§7.8).

  The second clause is the safety net. A meaningful change that reached the database through a path that fired no hook still unapproves the day at the gate. The day is never paid or billed on stale approval.

  "Unsigned", "no sheet row", "in flight", "returned" and "no chain" are all **not approved**.
- The predicate always goes through the **record's own** sheet, never the contract's department. The two agree in dev today (0 mismatches), but nothing guarantees it.
- **Implementation (technical, §17):** a workflow-owned read-only SQL view, e.g. `attendance_day_approval (attendance_record_id, daily_sheet_id, instance_state, current_station_id, reason)`. It follows the existing `approval_subject_flag` view precedent. Payroll and billing read the view; they never read the workflow tables directly.
- **Retired** once readers move:
  - `attendance_record.payroll_eligible` (generated column);
  - `attendance_record.current_station_id` / `current_station_since` / `escalated_at`, and the `in_chain ⇔ station` CHECK;
  - the `client_approval` writes for attendance.

  `attendance_record.status` may survive as a projection for display (C-1, S-1) or be replaced by the view.
- **Operational consequence** (F-1 + F-2): every department-day that carries attendance must have a signed daily sheet whose chain completes before that day can be paid or billed. That includes device imports and timesheet imports that nobody opened in T-2 (939 department-days vs 20 sheets in `tajwal_dev`). Bulk or multi-day approval is out of scope (F-2), so P-11, the inbox and a T-2 "unsigned days" list must make unsigned days impossible to miss (§12).

### 7.8 Changes to a sheet after submission (F-10, F-11)

**What counts as a meaningful change.** A sheet's **content** is, per worker-day row of the sheet:
- the row's existence (a worker added or removed);
- `employment_contract_id`;
- `payable_seconds`;
- `manual_in_at` / `manual_out_at` (or the effective first-in / last-out);
- `times_unknown`;
- `out_of_roster` and its acceptance;
- the day kind and classification result the sheet shows (work / rest / public holiday / absence, overtime split);
- the source flag.

These are exactly the facts the sheet shows its approvers and that payroll and billing consume. The **fingerprint** is a stable hash of the rows sorted by `(employment_contract_id, record id)`. A change is **meaningful** iff the recomputed fingerprint differs from the relevant stored one.

Not meaningful: a pure re-save with no content change, an `updated_at` touch, an SLA or escalation timestamp, or a note that is not shown as content. Using the fingerprint means the rule never depends on *which* screen or job made the change. Any writer counts, including attendance corrections (T-1/T-2/T-4/T-8), late device, timesheet and offline imports, and roster-derived recomputes (flip, coverage exception, assignment change → payable / classification recompute).

**Detection.** There are three layers; the first two keep reactions immediate, the third is authoritative:
1. **Write hooks (immediate).** The existing `attendanceRecordWriteHooks` are already fired by manual entry, adjust, accept-out-of-roster, punch ingestion and offline capture. `rosterDaysChangedHooks` and `flipHooks` are fired by roster changes. The workflow subscribes (`subscriptions/edits.ts`, rewritten): for each touched sheet it recomputes the fingerprint and applies the rule below.
2. **Recompute gap.** `payable.service.ts:358` updates `payable_seconds` without firing any hook, and roster-derived changes flow through it. The recompute gains a hook (or calls the same sheet re-check) in the same transaction. Every other `attendance_record` writer (`record-upsert.ts`, `out-of-roster-drain.ts`, timesheet import) is listed and wired the same way during implementation.
3. **Gate re-check (authoritative).** The approval predicate (§7.7) compares the fingerprints, and a periodic reconciliation (with the escalation job) turns any mismatch it finds into the proper reaction below. A missed hook can delay the notification; it can never let a changed day be paid or billed.

**Reaction:**

| Sheet state when the change lands | Reaction (F-10 / F-11) |
|---|---|
| **In the chain** (`at_station` or `returned`) | The sheet **stays at its current station**; the path is unchanged; approvals already given stand. The instance records a `changed_after_submit` event: which rows changed, before → after values from `approval_sheet_snapshot` vs current, who changed it (actor or job), when, and the change's reason code if it came through an adjustment. The **current approver sees «تغيّر بعد إرساله إليك»** on the sheet in T-16 / C-1 / T-2, with a per-worker diff («أحمد: 8.0 ← 10.0 ساعة؛ أُضيف: سالم»). The marker clears only when the sheet is next sent on, when a new snapshot is taken. The current station's pool is notified once per change batch (deduped). |
| **Completed** | The completed approval is **invalidated**: the instance becomes `superseded` (never deleted), and a **new cycle** starts **at the Sheet Preparer** (path `[P]`, state `returned` to the origin, with the change as the reason «تغيّر بعد اكتمال الاعتماد»). Payroll and billing for that day are **blocked again** immediately, by the predicate and the superseded state. The preparer is notified, and T-2 shows the diff against the approved snapshot. The new cycle routes normally, possibly on a different path. |
| **Not yet signed** (open sheet) | Nothing; the sheet is still being prepared. |
| **Month already closed** | Nothing new: the existing closed-month refusal (`PeriodClosed`, RE-012/PD-565) stops the write before it happens. |

**Interaction with the returned-holder's own edits.** Edits made by the returned station under its temporary authority (§9.2) are the normal correction flow. They change the content, and the next approver sees «عُدِّل بعد الإرجاع» with the same diff mechanism. They are not "changes after submission" against that station itself.

**Interaction with payroll and billing already in progress.**
- A day invalidated **before** the payment run's freeze blocks the freeze (P5).
- A day invalidated **after** the freeze or **after** an invoice was issued: the frozen run and the issued invoice are untouched (they are immutable). The existing post-freeze correction and credit-note flows take over, and the new cycle must complete before any *correction* can be paid or billed, because those flows go through the same gates.

---

## 8. Lifecycle — worked examples

Chain: `P(R) → Sup(o) → SE(o) → CE(R, external)`

| Event | Active path (groups) | State |
|---|---|---|
| P signs, sends to SE (Sup skipped) | [P] [SE] | at SE |
| SE approves, sends to CE | [P] [SE] [CE] | at CE |
| CE rejects «ساعات غير صحيحة» | [P] [SE] | returned @ SE (SE notified) |
| SE edits (temporary authority) and resends to CE | [P] [SE] [CE] | at CE |
| CE rejects again | [P] [SE] | returned @ SE |
| SE rejects back «عامل غير صحيح» | [P] | returned @ P |
| P corrects, sends to Sup | [P] [Sup] | at Sup |
| Sup approves, sends to CE (SE skipped) | [P] [Sup] [CE] | at CE |
| CE rejects | [P] [Sup] | returned @ **Sup**, never SE |
| Sup resends to CE; CE approves | … [CE] | **completed**: payable and billable |

Same-user example. Chain `P(R) → Sup(R) → PM(R)`; user U holds both Sup and PM for this department:

| Event | Path | Note |
|---|---|---|
| P signs → Sup | [P] [Sup] | |
| U approves at Sup, chooses PM; U is eligible at PM | [P] [Sup + PM] | one group, two actions; final reached |
| — | | **completed** by one approval |

Client-returned example. Chain `P → SE → CE(external, final) → …`: an external station sitting mid-chain that receives a returned sheet may **send it on or reject it further back**. It never edits (F-6).

---

## 9. Permissions and edit authority

### 9.1 Acting at a station

This is unchanged. The route permission (`workflow.approval.act` / `.reject` / `.batch`, or `portals.client.act` / `.batch` for external users) opens the door, and `assertStationAuthorization` decides: the station role plus data scope, then a delegation. The same check defines "eligible" for carry-through (§7.6).

### 9.2 Temporary edit authority (D-4, F-6)

**Effective edit right** = (**existing** permission rules, unchanged) **OR** (**returned-holder authority**).

| Condition | Returned-holder authority |
|---|---|
| Instance `returned` at internal station S, and the actor is eligible at S (own right or delegation) | **Granted** for that sheet's records, through the normal manual-entry and adjustment services, with a reason (BR-16). |
| Instance `returned` at an **external** station | **Never.** Approve or reject only. |
| Instance `at_station`, `completed`, or no instance | Not granted by the workflow. The existing rules apply unchanged. |
| The actor sends or rejects the sheet | Authority ends immediately. |

- **Additive.** No user who can edit today loses that right, in any state. A server guard `mayEditViaWorkflow(sheet, actor)` is OR-ed into the existing permission checks of `manual-entry.service.ts` (manual entry, adjust, accept-out-of-roster). It is not a role grant and not a new permission code.
- External realm users hold no attendance edit permission today. The authority itself refuses external stations, so the table's second row holds by construction.
- Every edit under returned-holder authority is audited with `instance_id` and `cycle`, and flagged to the next station as «عُدِّل بعد الإرجاع».
- **The T-2 grid** unlocks a returned sheet for its holder. It must not *newly* lock anyone who can edit through T-8 today. An edit by a normal-rights user follows §7.8: the sheet stays at its current station with a visible diff if it is in the chain, and is invalidated and restarted at the preparer if it is completed.

### 9.3 Configuration permissions

`workflow.approval_chain.update` (super_admin, project_manager; sensitive) now also creates chains and sets `required`. The "clients without a chain" panel is readable with `workflow.approval_chain.read`.

### 9.4 Retired / changed codes

- `billing.invoice.issue_without_client_approval` is **retired by PD-657** (F-12, confirmed): no billing override around full-chain approval exists. It is removed from the matrix, seed and invoice service (§11 B5).
- `portals.client.act` / `.batch` keep their meaning, applied to sheets.

---

## 10. Payroll integration (F-1)

**Rule:** a worker-day may be **paid** and its month **closed** only when its sheet is **approved** (§7.7). **Calculation stays open:** `audit` and `post_audit` runs and previews compute every classified day (PD-624's "the run computes everything" survives).

| # | Location | Today | Target |
|---|---|---|---|
| P1 | `readUnapprovedDays` (`close/support.ts:198-233`) | person-days with `NOT payroll_eligible` (client excluded) | **Sheets** of the department-month (by the record's own department and date) not `completed`, per the §7.7 view. It lists sheet date, state (unsigned / at «station» since / returned to «station» / «بلا سلسلة»), worker count and current station. |
| P2 | `unapprovedDaysBlocker` (`:241-270`) | «N يوم عمل بانتظار الاعتماد»; owner payroll_accountant | «N كشف يومي لم يكتمل اعتماده» with per-reason counts; «بلا سلسلة» is owned by the chain administrator. **Never overridable** (unchanged). |
| P3 | **Close**: `collectBlockers` (`:459`) | calls P2 | Unchanged call; the new predicate flows through. |
| P4 | **Payment-run start**: `run/service.ts` create path (the `version_kind = 'payment'` branch) | no approval check (PD-629) | **Refuse** to start the `payment` version while P2 returns a blocker (409 `BlockingItems`). `audit` / `post_audit` stay free. |
| P5 | **Payment-run freeze**: `freeze()` (`:876-892`) | calls P2 | Unchanged call; the new predicate. It also covers sheets invalidated between start and freeze (F-11). |
| P6 | **Settlement**: `settlement.service.ts:359, 388` | accepts `completed / halted / frozen` runs and falls back to non-payment versions | Accept **only a `frozen` run of `version_kind = 'payment'`**. Freezing is already gated by P5, so settlement inherits the full-chain gate. The same rule applies to any disbursement / payment-file path that reads runs (to be listed during implementation; see `money/disbursement/`). |
| P7 | Close-state notifications (`subscriptions/close.ts:171-192`) | department chain roles | The client chain's roles; the close-policy fallback is unchanged. |
| P8 | `0602` `payroll_eligible` | generated from record status | Dropped after P1 moves. |
| P9 | **P-11** (`P11Close.tsx:147-152`) | per person-day statuses | Per sheet, with the new states and links to T-16, T-2 and A-14. |
| P10 | Docs | FR-WFL-4, PRD §3.2.8, spec §2.4, PD-453, PD-624, PD-629 | Superseded by a new PD recording F-1. |

"Payment-run progression" in F-1 is read as **start → freeze → settlement**. A sheet invalidated after the payment run started blocks its freeze (P5). A sheet invalidated after freeze leaves the frozen run untouched; the resulting correction goes through the existing post-freeze correction flow and must pass the same gate (§7.8).

---

## 11. Billing integration (F-8)

**Rule:** a worker-day is **billable** only when its sheet is **approved** (§7.7), whether or not the chain contains a client station. It is the same predicate as payroll.

| # | Location | Today | Target |
|---|---|---|---|
| B1 | `subscriptions/invoice-client-approval.ts` (both subscribers) | resolves the chain, finds the `client_rep` + `invoice` station, counts records whose `client_approval.state ≠ approved`; a record with no chain is **skipped (treated as fine)** | Count every record whose day is **not approved** per the §7.7 view, including «بلا سلسلة» and unsigned days. |
| B2 | Hooks (`billing/invoices/client-approval-hooks.ts`) | named for client approval | Same registry shape. Renamed to e.g. `attendanceApprovalHooks`, with `outstanding` carrying reasons. |
| B3 | **Billing run** (`billing/run/service.ts:2100-2225`) | excludes blocked record ids from lines; counts `client_station_blocked` | Excludes non-approved days from lines. The count becomes `approval_incomplete`, with reasons, and appears on the run's trace and summary. |
| B4 | **Invoice preview** (`invoices/service.ts:1532`) | blocker `client_approval_outstanding` «موافقة العميل لم تكتمل…» | Blocker `approval_chain_incomplete` «اعتماد الكشوف اليومية لم يكتمل لكل السجلات المصدرية» with the count. |
| B5 | **Invoice issue** (`:1960-1967`) | refused unless `billing.invoice.issue_without_client_approval` | **Always refused** while any source day is not approved. The override is retired (§9.4). |
| B6 | C-1/C-2 portal reads (`client-portal.service.ts`) | `client_approval` rows | Instance and path at the client's station (when the client is in the chain). |

The existing billing prerequisites (classification, open queue items, contract, template, …) stay as they are. The chain gate is added beside them, never in place of them.

---

## 12. UI changes

### 12.1 A-14 — chain configuration

- Pick a **client**, see its chain versions over time, and **create** a version from `valid_from`.
- Stations: add, remove and reorder (saved as a new version). Per station: role, **required / skippable**, single / dual / rotating, SLA, escalation.
- A **live route preview** per station («من المشرف: مهندس الموقع · مهندس العميل»).
- Save refuses invalid chains (§6.3) with field errors. A warning when one user could complete the whole chain (§7.6).
- The **«عملاء بلا سلسلة سارية»** panel (§6.4).
- No operational approval work happens here (D-5).

### 12.2 T-2 — prepare and sign

- Sign dialog: **«أرسِل إلى»** with the allowed destinations; stations the signer is eligible at are marked and carried through (§7.6).
- A missing chain refuses the sign with the A-14 pointer.
- After signing: a **path strip** («المُعِدّ ← مهندس الموقع ← **مهندس العميل** (بانتظار منذ …)»).
- **Returned to the preparer:** the grid unlocks, the latest reason is pinned, and a **«إعادة الإرسال»** button appears.
- An **«أيام بلا كشف موقَّع»** indicator for the department's recent days (every such day blocks payment and billing, §7.7).
- The non-existent «طلب استرجاع رسمي» copy is replaced.

### 12.3 T-16 «صندوق الاعتماد» — dedicated approval inbox (D-5)

**Purpose:** the work surface of every internal approver: the sheets waiting for me, at my stations.
**Access:** `workflow.approval.read`, plus eligibility at one or more stations (own right or delegation).
**Excluded:** configuration (A-14), data-quality exceptions (T-7) and payroll close (P-11); it links to them.

| Area | Content |
|---|---|
| **List** | Two sections: **«أُعيدت إليك»** (returned, first) and **«بانتظار اعتمادك»**. Columns: client · site · department · sheet date · workers / total hours · **submitted by** · **current station** · waiting since (SLA badge) · flags («عُدِّل بعد الإرجاع», exceptions) · «نيابةً عن X» when visible through a delegation. Filters: client, site, department, date range, station. |
| **Sheet view** | Header context (client / site / department / date / submitted by / cycle). The **actual path so far** (`ApprovalPath` strip; skipped stations greyed «تُخطّيت»; carried groups shown as one approval). The current station. Worker rows with hours and change markers. The **pinned latest rejection reason**. |
| **Approve** | Choose the destination from `allowedNext` (preselected when there is only one; «اعتماد نهائي» at the final station). Carry-through choice where the user is eligible. Dual «١ من ٢». |
| **Reject** | A reason code is mandatory, plus a note when required, with optional per-worker notes. Shows **«سيعود إلى: …»**. Not offered at the origin. |
| **Edit on return** | Only when returned to this station and the station is internal. Rows become editable through the existing adjustment dialogs, with a reason. |
| **Resubmit** | After correcting: «إعادة الإرسال» with a destination choice. |
| **History** | The full timeline across cycles: actor, «نيابةً عن», decision, reason, note, time, carried marks. |
| **Batch** | Approve several sheets to one common destination. Refused if the destination is not valid for every selected sheet, or if carry-through would differ between them. Flagged sheets are excluded, and the existing view-receipt rule applies. **No batch reject.** |
| **Notifications** | N-1 items (arrived, returned, escalated) open the inbox at that sheet. |

### 12.4 C-1 / C-2 — client station

- Used when the client's chain contains an external station.
- **Per sheet:** approve (final → completes; otherwise choose the destination), reject with a reason («سيعود إلى: …»), batch approve of sheets.
- **No edit, ever** (F-6).
- Worker rows are read-only content of the sheet. History shows the path; C-2 gains history.

### 12.5 Shared and other surfaces

- The **`ApprovalPath` component** (strip + timeline) is used in T-2, T-16, C-1/C-2 and read-only in the T-4 day drawer.
- **P-11:** the blocker per sheet (§10 P9).
- **Billing screens:** the new blocker wording (§11 B3–B5).

---

## 13. Compatibility with other approval workflows

| Workflow | Impact |
|---|---|
| Payroll close (`accounting_period` actions without stations) | The routing is untouched. The gate predicate changes (§10). |
| Leave, advances | None; they have their own routes. |
| Roster flip, coverage exception, adjustment reopen (`subscriptions/edits.ts`) | Replaced by §7.8: fingerprint re-check per touched sheet. In the chain → stays with a visible diff; completed → invalidated and restarted at the preparer. |
| SLA escalation job, `/approvals/stats` | Read the instance columns. |
| Delegation | Unchanged, and additionally used for eligibility (§7.6). |

**Engine decision: evolve in place.**
- Station routing has one user (attendance), and F-2 changes that user's subject anyway. A second, attendance-only router on top of an engine nobody else routes through would leave two sources of "where is this sheet".
- The linear chain is the all-required special case, so one code path serves every configuration.
- **Cost:** re-pinning the phase-6 M-series invariants and superseding PD-452, PD-453, PD-624 (part), PD-629 (part), FR-WFL-3 and FR-WFL-4 in `DECISIONS.md` and the PRD.

---

## 14. Migration (development data only — F-3)

There is no production data and no legacy behaviour to preserve.

| Step | Action |
|---|---|
| Schema | New columns and tables (§6.2, §7.3). The attendance `client_rep` CHECK is relaxed. `approval_action` gains the `daily_sheet` kind, `instance_id`, `group_id` and `submit`. Retired columns (`payroll_eligible`, the record station columns, `client_approval` writes) are dropped once no reader remains. |
| Dev / QA data | **Reset** attendance approval state: records back to unsubmitted, `client_approval` rows and attendance `approval_action` rows cleared in the dev and QA databases by migration or reseed. The 30 department-scoped chains are replaced. Nothing is back-filled. |
| Seed (`api/db/seed/p6/chains.ts`) | Rewrite to **one client chain per seeded client**, with a preparer origin and a mix of internal-only and client-final chains, so both shapes exist in dev and QA. |
| Reason codes | Seed `reason_code` (domain `workflow`) with the customer's rejection reasons («عمال غير صحيحين», «ساعات غير صحيحة», …). |
| Invariant suite | Re-pin every phase-6 spec touching `payroll_eligible`, `client_rep` non-holding, sequence rejection and per-record submit, each with its superseding PD. Never delete a failing invariant silently. |
| Dev DB | Remember the standing traps: lane migrations must pass `DATABASE_URL`; new permission or seed changes need a dev reseed; restart the dev API after a contracts rebuild. |

---

## 15. Test matrix

These are targeted api specs on template-cloned lane DBs. **UI** rows also get a Playwright lane through `@tajwal/e2e/actions`, adding missing actions to the library.

| # | Scenario | Expected |
|---|---|---|
| **Routing** | | |
| R1 | Normal next-station routing: `P → Sup(R) → PM(R)` | Sign → Sup → PM → completed. Each hop has exactly one allowed destination. |
| R2 | Skip one optional station: `P → Sup(R) → SE(o) → CE(R)`, Sup sends to CE | Path [P][Sup][CE]. |
| R3 | Skip multiple optional stations: `P → Sup(o) → SE(o) → CE(R)`, P sends to CE | Path [P][CE]. |
| R4 | Attempt to skip a required station | 422 `InvalidNextStation`, nothing written. |
| R5 | Other invalid destinations (backward, same station, another chain's station, a destination at the final station) | 422. |
| R6 | `allowedNext` derivation (unit) | The table in §7.1, plus all-required = linear. |
| **Rejection and path** | | |
| J1 | Reject after a skip: path [P][Sup][CE], CE rejects | Returned @ **Sup** (not SE); reason stored; Sup notified. |
| J2 | Repeated backward rejection: Sup rejects back | Returned @ P. The origin has no reject; P corrects and resends. |
| J3 | Returned station sends to a different allowed station than the one that rejected | Allowed; a new step is pushed; the popped steps stay in history. |
| J4 | Reject reason missing / retired / note-required without a note | 422. The DB CHECK is the backstop. |
| J5 | Dual station reject by one approver | Rejects; the partial approval lapses. |
| **Edit authority** | | |
| E1 | Internal returned station edits and resubmits: actor holds **no** static edit permission | Edit allowed only while returned there; resubmit ends the authority; a later edit is refused (with no static right). |
| E2 | Client station rejects but cannot edit: sheet at external CE | Reject allowed; any edit → 403. If returned to an external mid-chain station, edit → 403 and send / reject allowed. |
| E3 | Additive: a user with the static edit permission edits a sheet in flight | Allowed, exactly as today. The sheet stays at its station and the approver sees the diff (F-10). |
| E4 | A delegate of the returned station | Gets the same temporary authority; it is recorded with `acting_for`. |
| **Same user** | | |
| S1 | Same user eligible for two consecutive stations (Sup and PM) | One approval → one group of two actions; the sheet moves past both; there is no second approval request. |
| S2 | Same user, the chosen destination is one they are not eligible at | Normal hop, no carry. |
| S3 | Same user holds a skippable station and skips it | Allowed; no carry through the skipped station. |
| S4 | Carry through to the final station | Completes. |
| S5 | Carry into a dual station | Counts as one of two; waits for a distinct second approver. |
| S6 | Eligibility via delegation | Carried action recorded `acting_for`. |
| S7 | Rejection returns to a group, then a reject back | Lands at the group's last station; rejecting back pops the whole group. |
| S9 | History of a carried approval | The timeline shows each configured station satisfied (one action per station, same `group_id`, «اعتماد واحد لمحطتَي …»); a later rejection from the next station returns to the user once. |
| S8 | Route payload claims carry at a station the user is not eligible at | 422; nothing written. |
| **Configuration** | | |
| C1 | Missing chain blocks submission | Sign 409 `ApprovalChainMissing`; sheet stays open; A-14 lists the client; payroll and billing list «بلا سلسلة». |
| C2 | Invalid chain save (no preparer, final optional, external origin, non-client scope, overlap) | Refused at save with field errors. |
| C3 | Two clients with different chains | Each sheet routes on its own client's chain; no department chain can override. |
| C4 | Internal-only chain `P → Sup → PM` | Completes with no external action; payroll and billing unblocked. |
| C5 | Chain with an external/client final approver | Payroll and billing stay blocked until the client approves. |
| C6 | Configuration change while a sheet is in flight (new version with different stations and `required`) | The running instance continues on its pinned version, including rejections; new sheets use the new version. |
| C7 | Chain ends; later sheets unsigned | Those sheets are «بلا سلسلة» blockers; running instances are unaffected. |
| **Payroll** | | |
| P1 | Payroll blocked until full chain completion | Close blocked; payment-run start refused; freeze refused while any sheet of the department-month is unsigned, in flight, returned or «بلا سلسلة». All unblocked when every sheet is completed. |
| P2 | Audit / post-audit runs and previews with incomplete chains | Allowed; compute every classified day. |
| P3 | Settlement | Refused unless the run is a frozen `payment` version; never from a completed-unfrozen or non-payment run. |
| P4 | Record whose department ≠ its contract's department | The predicate uses the record's own sheet. |
| **Billing** | | |
| B1 | Billing blocked until full chain completion | Billing run excludes non-approved days (count with reasons); invoice preview shows `approval_chain_incomplete`; issue refused. |
| B2 | Internal-only chain completed, no client station | Billable. |
| B3 | Former override holder | Issue still refused while incomplete (override retired). |
| **Other** | | |
| O1 | Batch approve of several sheets to one destination | All move; refused when the destination is invalid for any selected sheet or carry-through differs. |
| O2 | Concurrency: two actors on the same head | One wins; the other gets 409 `NotAtStation`. |
| O3 | Escalation | The SLA starts on step entry; a return restarts the receiving station's clock. |
| **UI** | | |
| U1 | T-2 sign («أرسِل إلى» skipping an optional station) → T-16 approve → C-1 reject → T-16 «أُعيدت إليك» → edit → resend → C-1 approve | P-11 shows no blocker for that day, and the invoice preview shows no approval blocker. The path is identical on every surface. |
| U2 | Internal-only client end-to-end through T-2 and T-16 | C-1 is never involved. |
| U3 | Same-user carry-through dialog in T-16 | One confirmation covers two stations. |
| U4 | Missing chain | T-2 refusal message, and the A-14 panel lists the client. |
| U5 | Change in the chain: T-8 correction while the sheet waits at T-16 | The inbox shows «تغيّر بعد إرساله إليك» with the per-worker diff; the sheet did not move. |
| U6 | Change after completion | T-2 shows the sheet back at the preparer with the diff against the approved snapshot; P-11 and the invoice preview show the day blocked again. |
| **Changes after submission** | | |
| X1 | Correction (T-8 adjust) while in the chain | Sheet stays at its station; path unchanged; `changed_after_submit` recorded with before → after rows, actor and reason; current pool notified once. |
| X2 | Late device/punch import adds a worker to an in-chain sheet | Same as X1; the diff shows «أُضيف: …». |
| X3 | Roster-derived recompute changes `payable_seconds` of an in-chain sheet (flip / coverage exception → payable recompute) | Same as X1, **via the new recompute hook**. |
| X4 | Correction after completion | Instance `superseded`; new cycle at the preparer; payroll predicate false for that day; billing excludes it; preparer notified with the diff. |
| X5 | Late import / roster recompute after completion | Same as X4. |
| X6 | Non-meaningful write after completion (touch, re-save with identical content) | Fingerprint unchanged → nothing happens; still approved. |
| X7 | A writer that fires no hook changes content after completion (simulated) | The payroll and billing gates treat the day as **not approved** (fingerprint mismatch); the reconciliation sweep then supersedes the instance and restarts it at the preparer. |
| X8 | Change lands in a closed month | Refused by the existing `PeriodClosed`; no workflow effect. |
| X9 | Returned holder edits under temporary authority, then sends | The next approver sees «عُدِّل بعد الإرجاع» with the diff; this is not flagged against the returned holder itself. |
| X10 | Change after the payment run is frozen / an invoice is issued | Frozen run and issued invoice untouched; the new cycle must complete before any correction run or credit note passes its gate. |

---

## 16. Implementation phases (final order)

| # | Phase | Contents | Specs | Depends on |
|---|---|---|---|---|
| 0 | **Records** | New PDs recording F-1…F-12, D-4 and D-5, superseding PD-452, PD-453, part of PD-624, part of PD-629, FR-WFL-3/4 and spec §2.1/§2.4. Retirement of `billing.invoice.issue_without_client_approval` in the permission matrix plan. Customer rejection reason codes. | — | — |
| 1 | **Engine core** | Migrations: `station.required`, `preparer` kind, attendance `client_rep` holds, `approval_instance`, `approval_instance_step` (with `group_id`), `approval_sheet_snapshot`, `approval_action` (`daily_sheet` kind, `instance_id`, `group_id`, `submit`). Client-only resolver and chain validity rules. Start on sign (409 when no chain). `allowedNext`. Send with route and carry-through. Reject to the previous group; returned state. Snapshot and fingerprint at every hand-over and at completion. Dual, delegation, SLA and escalation on the instance. Seed rewrite (one chain per client, internal-only and client-final) and dev/QA approval reset. | R1–R6, J1–J5, S1–S8, C1–C3, C6–C7, O1–O3 | 0 |
| 2 | **Approval predicate + payroll gate** | `attendance_day_approval` view (completed **and** fingerprint unchanged). §10 P1–P7: close, payment-run start, freeze, settlement only from a frozen payment run, notifications. | P1–P4, C4–C5 (payroll) | 1 |
| 3 | **Billing gate** | §11 B1–B6: billing run exclusion, invoice preview and issue blockers, hook rewrite, **override retired**. | B1–B3, C4–C5 (billing) | 2 (shares the view) |
| 4 | **Change handling + edit authority** | §7.8: wire every `attendance_record` writer (existing write hooks, roster hooks, **payable recompute hook**, `record-upsert`, out-of-roster drain, timesheet import) to the sheet re-check. In-chain `changed_after_submit` diff and notification. Completed → supersede, new cycle at the preparer. Reconciliation sweep. §9.2: additive returned-holder guard; external refusal. | E1–E4, X1–X10 | 1 (2 for X6–X7) |
| 5 | **UI** | A-14 client-chain editor and «عملاء بلا سلسلة» panel. T-2 «أرسِل إلى», path strip, returned editing, change diff, unsigned-days indicator, copy fix. **T-16 inbox.** C-1/C-2 per sheet (no edit). `ApprovalPath`. P-11 per sheet. Billing blocker wording. | page specs; Playwright U1–U6 | 1 contracts; 2–4 for live data |
| 6 | **QA programme** | QP-8 expanded: the full matrix through `@tajwal/e2e/actions`, adding missing actions to the library. | U1–U6 + targeted API re-runs | 1–5 |
| 7 | **Docs** | requirements FR-WFL-1…4, PRD §3.2.8, phase-6 spec state machine, screens.md, operations guide, training lessons. | — | 5 |

**Parallelism.**
- Phases 2 and 4 can run side by side after phase 1.
- Phase 3 follows phase 2 because it reuses the view.
- Phase 5 can start on phase 1's contracts with stubbed data.
- The critical path is 0 → 1 → 2 → 3 → 6.

---

## 17. Remaining questions

### 17.1 Business

**None open.** F-1…F-12 settle every business point. The old Q-B1 is resolved by F-10 and F-11.

### 17.2 Technical — decided during implementation

- The shape of the shared approval predicate: a workflow-owned SQL view (recommended, following `approval_subject_flag`) versus a hook, and whether `attendance_record.status` survives as a display projection.
- The exact list of disbursement and payment-file paths that must require a frozen payment run (P6).
- Batch-approval rules when selected sheets have different chains or carry-through would differ (refuse vs split).
- Route payload shape for carry-through (`route: station_id[]`) and its error details.
- Notification wording and dedupe keys for arrived, returned and escalated sheets.
- The exact fingerprint field list (§7.8) against the sheet's print/view payload, and the hash's canonical form.
- The complete inventory of `attendance_record` writers to wire in phase 4, and the reconciliation sweep's cadence.
- The diff presentation limits (how many rows inline before «عرض كل التغييرات»).
- The A-14 single-person-chain warning: which scopes to evaluate.
- Hook and blocker renames (`attendanceApprovalHooks`, `approval_chain_incomplete`) and their contract codes.
- The T-16 screen id and nav placement, confirmed against `screens.ts` at build time.
