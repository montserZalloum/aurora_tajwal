# Authorization & Approval Architecture — Investigation and Gap Analysis

**Date:** 2026-09-28 · **Baseline:** main `9f382e76` (+ uncommitted working tree) · **Scope:** investigation only — no code, data, or migrations changed.

**Method:** code, migrations, seeds, tests and docs were read, plus read-only SELECTs on `tajwal_dev`. Five parallel read-only investigations (IAM core, role-code checks, approval engine + hierarchy, feature approval flows, frontend coupling). The security findings F1 and F2, and the advance write-off and advance approve findings, were re-verified directly against the code.

**Client need being assessed:** responsibility moves between people and roles per project or site. There is an organisational chain (Employee → Supervisor → Department Head → Project Manager) with different scopes, actions and approvals at each level. Two separate concerns:
- **(A) Dynamic authorization:** who may do what, within which scope.
- **(B) Approval workflow:** who reviews, in what order, with separation of duties, and what happens on rejection or escalation.

**Headline:** the system is permission-based with dated role grants, but the role catalogue is closed. There is a real approval-chain engine, but it only governs attendance days. Every other approval flow is hand-written for its own feature. Nothing models an organisational hierarchy.

---

## 1. Current authorization model

**Tables** (`api/db/migrations/0005_iam.sql`):

| Table | What it holds |
|---|---|
| `user_account` | Each account belongs to one realm: `staff` or `external` |
| `role` | code, realm, `is_system` |
| `permission` | code in the form `module.entity.action`, plus `is_sensitive` |
| `role_permission` | role → permission mapping |
| `user_role` | Dated role grants. A user can hold several roles. Withdrawn by stamping `withdrawn_at` (0110) |
| `data_scope` | Dated scope grants, attached to the **user**. Kinds: `legal_entity`, `client`, `site`, `department`, `work_package` |
| `field_visibility` | Per role, per field: `visible` / `masked` / `hidden` |

**How a request is checked:**
- `SessionGuard` loads the session, then `PermissionGuard` checks the permission (`api/src/platform/http/permission.guard.ts`).
- It fails closed: a route with no `@RequirePermission`, `@SelfService` or `@Public` gets a 403.
- `@RequirePermission(a, b)` accepts any one of the listed codes.
- The permission set is the union of `role_permission` across the user's live, same-realm grants. It is rebuilt on every request (`api/src/kernel/iam/index.ts:316-385`).
- Field visibility is combined across roles; the most restrictive setting wins (`index.ts:290-309`). It is applied on the server: masked values come back as `'•••'`, hidden keys are removed (`index.ts:164-201`).
- `can()` checks the realm first (only `portals.*` codes are external), then does an exact code match (`index.ts:545-553`).
- **super_admin has no bypass.** It simply holds 205 of the 248 codes.

**Scope:**
- Scope belongs to the user and applies equally to all of that user's permissions. It is not attached to the role or to the individual grant.
- `scoped()` adds scope predicates to queries (`index.ts:129-162`); with no scope context it throws. Each call site chooses which scope columns it applies:
  - **Persons** are filtered by contract client, site, department or work package, combined with OR (`api/src/kernel/identity/person.repository.ts:82-178`).
  - **Most operations and money queries** filter by `legal_entity_id` only. Examples: `operations/attendance/queues/queue-support.ts:35`, `operations/rostering/pattern-support.ts:81`, `money/payroll/cycles/service.ts:506`.
  - So in practice `legal_entity` scope means "everything", and a user with only a site scope sees empty lists on those screens. U-121 and `sara` in dev are in exactly this state.
- **Approval stations** check scope differently: the actor must hold the station's role and any scope row covering the record's department, site, client or entity (`surfaces/workflow/approval.service.ts:284-313`).
- Department scope never widens to its site. A site grant covers that site's departments in the person filter and in approvals.
- There is no person-level scope kind for staff. The employee portal uses a hard `user_account.person_id` filter instead (`surfaces/portals/portal-scope.ts:89-102`).
- External users are filtered hard by `external_user_link.client_id` (`portal-scope.ts:41-81`); `data_scope` only narrows further.

**Roles in the matrix:** 12 roles and 248 permissions (36 sensitive), defined in `api/test/authz/matrix.ts`:
- Staff: `super_admin`, `project_manager`, `site_manager`, `site_supervisor`, `department_head`, `hr`, `payroll_accountant`, `internal_auditor`, `data_entry`, `employee_self_service`
- External: `external_client_rep`, `external_client_admin`
- The comment on the `role` table in 0005 still says 8 roles, "not created at runtime".

**Dev database:**
- It matches the matrix exactly (904 `role_permission` rows).
- Permissions per role: super_admin 205, project_manager 161, hr 123, payroll_accountant 109, site_manager 86, internal_auditor 76, department_head 55, site_supervisor 53, data_entry 23, employee_self_service 4, external_client_admin 5, external_client_rep 4.
- Only one user holds two roles (U-112: `department_head` + `site_supervisor`).
- Scope kinds in use: client 8, legal_entity 8, site 7, department 3, work_package 0.

**Delegation** (`0105`, `0603`, `kernel/iam/delegation.service.ts`):
- It delegates authority at an approval station only, not roles or permissions.
- `PermissionGuard` ignores delegations, so the delegate still needs `workflow.approval.act` in their own right.
- `/auth/me` does not include delegations.
- Rules: no delegation to self, no overlapping delegations, and no delegation across realms.

## 2. What is already dynamic (no deploy needed)

- **User accounts:** invite, deactivate, reactivate (A-13).
- **Role grants per user:** dated, multiple roles allowed, full history kept via `withdrawn_at`. You cannot edit your own grants (`SelfGrant`, `users.admin.service.ts:415,500`).
- **Scopes per user:** dated (A-13 GrantsEditor).
- **Field visibility per role:** editable in A-13 (`PUT /roles/:id/field-visibility`).
- **Delegations:** delegate station authority, with a date range and a scope (A-18 Delegations tab).
- **Approval stations on an existing chain:** change the role, dual/rotating, SLA and escalation role (A-14 and A-19). You can also switch client approval on or off, which creates a new dated chain.
- **Close policy:** which role proposes and which role approves, per department.
- **Queue SLA escalation roles:** a rule parameter, stored as a role code.
- **Screens and buttons:** the frontend decides purely by permission code.
  - All 85 screens are gated this way (`app/src/nav/screens.ts`), through `Sidebar.filterTree` and `ScreenGate`. None is gated by role name.
  - Buttons use inline `me.permissions.includes(...)`. There is no shared `can()` helper.
  - So a new role with the right codes would get the right screens and buttons.

## 3. What is hard-coded

### 3.1 Missing capabilities (the biggest block)

- No API or screen to create a role, edit `role_permission`, or clone a role.
  - Nothing in `api/src` inserts into `role` or `role_permission`.
  - A-13's matrix tab is read-only and says so (`app/src/pages/admin/A13Users.tsx:571-588`).
- No direct user → permission grant. There is no `user_permission` table in any of the 117 migrations.
- The role catalogue is seeded from a **test file**: `api/db/seed/access-control.ts` imports `api/test/authz/matrix.ts`.
  - The seed only inserts, with `ON CONFLICT DO NOTHING` for role, permission, role_permission and field_visibility. So it won't overwrite runtime edits.
  - It also can't remove anything: the app database role has no DELETE on any table (0002).
  - Permissions newly added to the matrix return 403 in an existing database until `db:seed` is re-run.
- `iam.session.revoke` is in the matrix but has no route.

### 3.2 Places that use a role code instead of a permission

| Category | Where | Why it exists / verdict |
|---|---|---|
| Backend security | `super_admin` is exempt from person-read audit: `kernel/identity/person.service.ts:53`, `contract.service.ts:278`, `search.ts:251`, `merge/merge.service.ts:182` | Phase-1 spec §2.7 (avoids flooding the log). Should become a permission, e.g. `audit.read_exempt` |
| Notification routing | onboarding submitted → `'hr'` (`surfaces/workflow/notifications/subscriptions.ts:155`); leave → `'hr'`, advance → `'payroll_accountant'` (`surfaces/portals/employee-portal.service.ts:131,148`); classification gap → `payroll_accountant` and `project_manager` (`subscriptions.ts:63,76`). All go through `resolveActiveRoleHoldersInScope(roleCode)` (`notifications/router.ts:164-204`) | Comments admit these are convenience choices. Should notify holders of the relevant permission in scope |
| "Commercial owner" | `commercialOwnersOf`: `r.code='project_manager'` with client scope (`kernel/iam/external.service.ts:337-363`). Used by client aging (`escalation.job.ts:336-395`) and external re-verification lapse (`platform/jobs/external-lifecycle.ts:106`) | Effectively "project manager of client X". Should be a permission or an explicit assignment |
| Approval rules (by role_id, data-driven) | station `role_id` plus scope (`approval.service.ts:353-392`); close policy role check `requireClosePolicyRole` (`subscriptions/close.ts:64-135`); delegation needs the station role (`delegation.service.ts:243-260`) | Intentional design (spec §2.2, PD-455/471), but it binds approval to role identity, not permission |
| Code defaults | close policy defaults `payroll_accountant` / `hr` (`close-policy.service.ts:89-123`); escalation default `department_head` (`packages/contracts/src/rules/templates/queue_sla.ts:121`, `money/payroll/close/matrix.query.ts:187`); `CLASSIFICATION_MISSING_DEFAULTS` (`operations/classification/coverage-reconcile.ts:29-31`); fork inserts `external_client_rep` (`chain.service.ts:522`) | Bootstrap defaults written as literals |
| Seed stations | `api/db/seed/p6/chains.ts:41-122`: site_supervisor → [external_client_rep] → hr → payroll_accountant; `seed/p6/close-policies.ts:28` | Bootstrap data, bound to role IDs |
| UI | P-11 compares `me.roles` against the close policy (`app/src/pages/payroll/P11Close.tsx:220-243`); A-18 always invites as `external_client_rep` (`A18ExternalUsers.tsx:103,167`) | P-11 needs `iam.users.read` to load `/roles`; without it the check fails open |
| Audit attribution | `actorRole: principal.roles[0]`, about 50 sites, e.g. `permission.guard.ts:147` | Records whichever role sorts first alphabetically, not the one that authorised the action |

There is no "last admin" or "first admin" protection anywhere.

### 3.3 Test case: a custom role `onboarding_officer` with the same permissions as `hr`

It gets the correct screens and passes every permission check. It still falls short in these ways:
1. It can't be created through the product at all (§3.1).
2. It receives no onboarding or leave notifications (both are hard-coded to `'hr'`).
3. It can't act at the seeded HR stations, which are tied to `ROLE_ID('hr')`. It won't be in the station pool, can't be a delegate, and gets no rejection or close notices.
4. It gets a 403 on close approval wherever a configured close policy names `hr`, and P-11 disables the button.
5. It never receives escalations: `queue_sla` rules store role codes such as `department_head`.
6. A custom role standing in for project_manager is never treated as a commercial owner.
7. About 18 spec files pin role names, e.g. `audited-reads.spec.ts:261`, `onboarding-submit-notifies.spec.ts:104`, `close-policy-resolution.spec.ts:70-71`.

## 4. Current approval model

**The answer is C: a hybrid.** There is one generic engine, used only for attendance, plus about 30 hand-written flows.

### 4.1 The engine (0601/0602, `api/src/surfaces/workflow/`)

**Data model:**
- `approval_chain`: scoped and dated. The most specific of department > work_package > site > client > legal_entity wins (`chain.service.ts:314-334`). Overlaps are refused by an EXCLUDE constraint.
- `approval_station`: sequence, role_id, allows_dual, rotating, SLA hours, escalation role, station kind (`supervisor`, `client_rep`, `hr`, `payroll_intake`, `custom`), holds_subject, gates.
- Append-only (by privilege): `approval_action` and `approval_batch`. Also `client_approval`, `workflow_setting` and `station_view_receipt`.

**What it does well:**
- Multi-step flow, with the next holding station taking over after each approval.
- A parallel client gate.
- Dual approval by 2 distinct people, counted as `coalesce(acting_for, actor)`; a second approval by the same person gets 409 `SameApproverTwice`.
- Reject requires a reason code and returns the record to the previous holding station.
- Reopen when an approved record is later edited or changed by a roster flip.
- Delegation, recording who acted for whom (`acting_for_user_id` + `delegation_id`).
- Batch approval that excludes flagged records, checks the expected count, and requires a recent view of the exceptions above a size threshold.

**Limitations:**
1. **Attendance only.**
   - `approval_action` requires `station_id` exactly when `subject_kind = 'attendance_record'` (`0601:205-209`).
   - `client_approval.attendance_record_id` is a NOT NULL foreign key.
   - The current-station position lives on `attendance_record` (0602).
   - `subject_hours_snapshot` is attendance payable time.
   - The `leave_request` and `advance` kinds are declared but never written.
   - `accounting_period` rows are log entries only, with no station.
2. There is no action key: a chain is resolved by scope and date, never by the action being approved (e.g. employee.create versus overtime.request).
3. No conditional steps (amount, hours, flags), no N-of-M (`required_approvals` can only be 1 or 2), and no approver steps relative to the requester.
4. `rotating` is only a label; the code treats it like a normal station (`approval.service.ts:573-574`).
5. Escalation only sends a notification. It never reassigns, never auto-approves, and never gives the escalation role authority to act (`escalation.job.ts:90-168`).
6. **Chains can't be restructured at runtime.**
   - There is no route to add, remove or reorder stations.
   - Forking only toggles client approval.
   - A-14 has no create-chain UI; `useCreateChain` (`app/src/api/workflow.ts:165`) is never called.
7. Station edits change the live row in place, so records already in flight are affected (`chain.service.ts:570-584`).
8. **Bug:** work_package-scoped chains are never picked (`approval.service.ts:1006` and `approval.controller.ts:154` pass `null`).
9. Chain create and fork write no audit event (only the station edit does), and `created_by` is never filled in.
10. **No approver ≠ creator check.**
    - A site supervisor signs the daily sheet, which submits the records (`subscriptions/sign.ts`), and can then approve the same records at station 1, individually or in a batch.
    - The stricter delegation-aware check (`effectiveIdentities`) is not used in attendance approval.
11. Dev coverage: 30 department-scoped chains cover 29 of 41 departments. Records in the other 12 departments are skipped as `no_chain` at submit.

### 4.2 The feature-specific flows

Each keeps its own `*_by` columns, its own states and its own self-approval check. The same rule shows up as 4 different error codes (`SameActor`, `SecondApproverRequired`, `SegregationOfDuties`, `AuthorActivatorSame`). Only 2 of these checks take delegation into account.

"SoD" below means segregation of duties: the requester must not also approve.

| Flow | Steps | SoD (requester ≠ approver) |
|---|---|---|
| Month close | propose → approve | ✅ Checks delegations too (`money/payroll/close/periods.service.ts:182-193`), plus a DB CHECK (0502) and disjoint roles (PD-462) |
| Payment hold/release | 2 | ✅ Checks delegations too (`money/disbursement/instruction.service.ts:329`), plus a DB CHECK (0510) |
| Payroll override (P-4) | propose → approve → apply | ⚠ Plain `===` check (`overrides/service.ts:1258`). Approve fills in a default reason. super_admin holds both propose and approve. No reject route |
| OT authorisation | recorded after the fact | ✅ Controller check (`overtime-authorization.controller.ts:94-104`) plus DB CHECK (0303) |
| Invoice supersede / credit note | 2 | ✅ Plain equality plus DB CHECK (0704). The requester can reject (void) their own request |
| Rule-set activation | author → activator | ⚠ Skipped when only one staff account exists (`activation.service.ts:447-463`) |
| Advance write-off | 1 action, 2 names | ❌ The "second approver" is just an id in the request body and never logs in. The code records their approval for them (`money/payroll/advances/recovery.service.ts:209`) |
| Close-blocker override | 1 | ❌ Proposer and approver are the same person by design (PD-460, `periods.service.ts:459-510`) |
| Advance request | review → approve | ❌ Not checked (`money/payroll/advances/service.ts:189-223`). Approve also accepts `requested`, skipping review. No audit_event found |
| Leave | 1 | ❌ HR can both request and decide (`leave/requests.service.ts`) |
| Employee onboarding (E-7) | submit → approve (hr only) | ❌ HR can both submit and approve (`kernel/identity/onboarding/onboarding.service.ts:315`) |
| Quotation, roster flip, holiday confirmation, payment file, merge, mobilization | 1–2 | None |

**Shared pieces today:**
- The kernel `override` state machine and `OverrideService` (`kernel/audit/index.ts:492-575`). It has no self-approval check of its own.
- The audit writer's reason gate for sensitive actions.
- `effectiveIdentities` (`kernel/iam/delegation-resolution.ts`).

**Repeated patterns:**
- Six separate proposer ≠ approver CHECK constraints (0303, 0502, 0507, 0510, 0605, 0704).
- Preview → confirm with a stale-hash guard, reimplemented 6 times.
- One-off hook registries: close, invoice client approval, onboarding submitted, flip/edit.

## 5. Organisational hierarchy support

**None exists.**
- No `manager_id`, `head_id`, `supervisor_id` or `reports_to` column anywhere. `site`, `department` and `employment_contract` carry no reporting line (`0101_org.sql`, `0103_identity.sql`).
- `user_account.person_id` exists but approval never uses it.
- "Supervisor of X" in practice means any user who holds the station's role and has a scope covering X's department, site, client or entity.
- "Project manager of client X" appears only in `commercialOwnersOf`, which is used for notifications.
- A chain **can** express "site_supervisor role → department_head role → project_manager role", each within data scope.
- A chain **cannot** express "this employee's own supervisor". Any holder of the role in scope qualifies, and anyone with entity-wide scope passes every station.

## 6. Gaps versus the client's need

**Dynamic permissions**
- No custom roles, no editing of role permissions, no cloning, no direct user grants.
- The catalogue is sourced from a test file, and `role.is_system` is not used to block anything.
- Roughly 12 routing and exemption decisions are keyed to role codes, not permissions (§3.2).

**Dynamic scope**
- Scope is per user, not per grant, so you can't say "HR for site A, but only viewer at site B".
- Most operations and money queries ignore site and department scope entirely.
- No person or employee scope for staff.
- work_package scope is unused, and broken in chain resolution.

**Approval chains**
- Only attendance days have a configurable chain.
- No per-action chains (employee.create, overtime.request, and so on).
- A live chain's stations can't be added, removed or reordered.
- No conditions, no N-of-M, no requester-relative steps.
- Escalation only notifies.
- The engine has no approver ≠ creator check.
- Onboarding, leave and advances have no separation of duties.

**Hierarchy**
- No reporting-line model at all.
- No way to say "the requester's supervisor / department head".

**Governance and audit**
- **F1 (confirmed):** `POST /users/invite` accepts any `roles` and `scopes`.
  - It checks neither `iam.users.grant_role` nor a reason (`kernel/iam/users.admin.service.ts:186-226`, `external.service.ts:973-1010`).
  - The audit row doesn't record which roles were granted.
  - HR holds `iam.users.invite` but not `grant_role`, so today **HR can create a super_admin account with entity-wide scope**.
  - An `external_client_admin` can include scopes for another client in an invite; only `client_id` is checked.
- **F2 (confirmed):** a delegation for someone other than the caller skips every check, and the service never verifies the caller holds `iam.delegation.create` (`delegation.service.ts:330-333`; the controller accepts `create` OR `create_own`). Anyone holding `create_own` (supervisors, department heads and others) can create a delegation from any user to any user.
- **F3:** `setRoles` doesn't check that the role's realm matches the user's. A staff role granted to an external user is silently ignored at runtime but still shows in A-13 and the audit trail.
- Role grants and scope changes are both logged as a generic `update`. The before/after lists are kept, but not a distinct action.
- No audit for chain create or fork. No audit for role_permission changes, since no such API exists.
- No audit_event found for advances (`advances/service.ts`) or credit-note approval (`credit-note.service.ts`). This needs confirmation.
- No last-admin protection.
- **Screen/endpoint mismatch:** A-13 opens with `iam.user_account.read`, but its roles list needs `iam.users.read`. About 60 screens also show write buttons to anyone who can open them, relying on the API's 403 alone.

## 7. Architecture recommendation

1. **Fix F1 and F2 before any dynamic work.** Once roles become editable, both become worse.
2. **Extend the current model; don't replace it.** The permission guard, dated grants, realm rule and server-side field projection are sound.
3. **Add custom roles.** Create, clone, and edit a role's permission set, all with an audit trail. Keep seeded roles as templates.
   - Change the seed so it only *creates* system roles and never touches edited ones. It already behaves this way; make that the documented contract.
   - Move the catalogue source out of `api/test/`.
   - Lock a small set of permissions as "guarded" (§8).
4. **Add scoped grants.** A new table of (user, role, scope) grants, alongside the current `user_role` + `data_scope`.
   - Read the old pair as a grant covering all of the user's scopes, so nothing breaks.
   - Then fix the legal-entity-only query sites module by module. This is the largest hidden cost.
5. **Replace role-code routing with permission + scope routing.** Notifications, commercial owner, escalation targets, and the super_admin audit exemption. Keep role references only in approval configuration, where an admin sets them explicitly.
6. **Generalise the approval engine; don't write a new one.** Reuse the chain/station/action shape, append-only evidence and delegation.
   - Add an action key (e.g. `employee.create`, `overtime.request`) to the chain.
   - Replace the attendance-only columns with a generic record of where each item currently sits in its chain.
   - Let a station name its approver by role, by permission, or by a relationship to the requester.
   - Add station add/remove/reorder through dated forks, never in-place edits.
   - Put one approver ≠ requester check in the engine, checking delegations in both directions.
   - Audit every change to a chain.
7. **Add an explicit hierarchy model.** For example "supervisor of department/site X", dated. The engine then resolves "the requester's supervisor" from it. Don't derive it from role names.
8. **Keep money and close flows feature-specific.** Month close, payment hold/release, invoice supersede, credit notes and override apply carry DB-level CHECKs and money-path triggers that a generic engine shouldn't own. At most, they could share the standard self-approval check.
   - Candidates to move onto the generic engine: onboarding, leave, advances, OT authorisation, roster changes and pricing.

## 8. Security invariants to keep as guardrails

These should not be freely configurable:
- **Permission management:** granting roles, setting scope, editing role permissions, and assigning super_admin or its equivalent. Keep the no-self-grant rule and add last-admin protection.
- **Proposer ≠ approver rules:**
  - month close (delegation-aware, with a CHECK), and the close-policy CHECK that proposer role ≠ approver role
  - payment hold/release
  - payroll override
  - OT authorisation
  - credit note and supersede
  - rule author ≠ activator
  - no double approval by the same person at one station
  - the role pairs the matrix spec asserts are held by different roles (`api/test/authz/matrix.spec.ts:211-245`)
- **No self-action on accounts:** no self role or scope grant, no self re-verification, no self-delegation, no cross-realm delegation.
- **Append-only evidence:** `audit_event`, `approval_action`, `approval_batch`, `exception_ledger_entry`, `punch_event`, `attendance_adjustment`, `payroll_input_snapshot`, and the other REVOKE UPDATE/DELETE tables. The app role has no DELETE anywhere (0002).
- **Money-path triggers:** P5001–P5004, P7001, the closed-period guards (0724), the frozen active rule sets, and the paid-payroll holiday lock.
- **Reasons and data protection:**
  - reason required on sensitive actions (`kernel/audit/index.ts:265-325`) and on pay-affecting person fields
  - masked fields can't be written (403)
  - the permission guard fails closed
- **Realm separation:** staff and external identities never satisfy each other's permissions.
- **Existing gaps to close rather than make configurable:** the close-blocker self-approval, the unauthenticated write-off second approver, and the rule-activation check being skipped on single-staff installs.

## 9. Migration risk

- **Roles and permissions:** 12 system roles, 904 grants in dev.
  - Custom roles are purely additive.
  - The risk is in routing: every hard-coded role code listed in §3.2 changes behaviour if roles are renamed or split.
  - About 18 specs pin role names.
- **Scope:** moving to scoped grants changes what users see.
  - Anyone with entity scope keeps everything.
  - Site-only users would **gain** correct data in operations and money screens, which is a behaviour change to walk through with the owner.
  - The external rep U-171 holds an entity scope, which needs review.
- **Approvals:** 30 dev chains, all department-scoped, with stations bound to role_ids.
  - Generalising means migrating the position columns from `attendance_record` (26 records currently in chain) and the `approval_action` CHECK constraints.
  - The in-flight rule (items finish on the chain they started on) must be preserved.
  - Close policy, `commercialOwnersOf` and escalation defaults need a data migration from role codes to the new resolution.
- **Users:** only one multi-role user in dev. Production data should be checked the same way before any cut-over.

I found no code for the client's example hierarchy (Employee → Supervisor → Department Head → Project Manager). It would need to be built as new functionality.
