# PERSONAS — the seeded roles and how they behave

Commit `cc909cb0`, 28 Sep 2026. Built from **L1 §9** (the role ↔ permission inventory and the screen-opening matrix), enriched with the write-permission lists recorded by L2/L3/L4, and with `VERIFIER-NOTES.md` applied. The 12 seeded roles are never created at runtime (`matrix.ts:63-76`; `access-control.ts:44-54`). Arabic role names are from `api/db/seed/access-control.ts:26-42`.

**Method (L1 §9.1).** The authz matrix `api/test/authz/matrix.ts` is an exhaustive role × permission allow/deny grid, and the runtime seed imports it directly (`access-control.ts:1-19,71-83`), so the extracted allow-set **is** the seeded `role_permission` set. Screens a role can open = the role's allow-set intersected with each registry row's `permission`/`alsoPermission`. Write codes = allowed codes whose action segment is not `read`/`view`. Counts are for the 85 registry screens (E-2 is `hideFromNav` but openable; S-1/N-1 included). The permission matrix is the security boundary; the sidebar gate is only a promise (`ScreenGate.tsx:10-18`).

---

## 1. Role summary

| Role code | Arabic name | Realm | Allowed / write | Screens openable | Behaviour-derived persona |
|---|---|---|---|---|---|
| `super_admin` | مدير النظام | staff | 206 / 132 | 77 | Platform Governor |
| `project_manager` | مدير المشروع | staff | 163 / 92 | 73 | Commercial Owner / Revenue Owner |
| `site_manager` | مدير الموقع | staff | 87 / 36 | 54 | Site Operations Manager |
| `site_supervisor` | مشرف الموقع | staff | 54 / 16 | 40 | Field / Shift Supervisor |
| `department_head` | رئيس القسم | staff | 56 / 18 | 42 | Department Approver |
| `hr` | الموارد البشرية | staff | 125 / 69 | 49 | HR Administrator / Identity Owner |
| `payroll_accountant` | محاسب رواتب | staff | 110 / 50 | 53 | Payroll Engine Operator |
| `external_client_rep` | ممثل العميل | external | 4 / 2 | 3 | Client Representative |
| `internal_auditor` | مدقّق داخلي | staff | 77 / 3 | 58 | Internal Auditor / Read-Only Observer |
| `data_entry` | مدخل بيانات | staff | 24 / 10 | 12 | Data Entry Clerk |
| `external_client_admin` | مدير حسابات العميل | external | 5 / 3 | 3 | Client Account Administrator |
| `employee_self_service` | الخدمة الذاتية للموظف | staff (scope `person_id = me`) | 4 / 2 | 2 | Self-Service Employee |

**Realm law:** the realm is the first dimension. `external_client_rep`/`external_client_admin` are `external`; all others `staff` (`matrix.ts:88-101`). A client rep can never be granted a staff scope (`matrix.ts:82-86`).

---

## 2. Role detail

### 2.1 `super_admin` — «مدير النظام» — staff — Platform Governor

- **Permission codes by module (L1 §9.2):** rules {read, activate, completeness_check.run, completeness_report.acknowledge, dry_run.run, dry_run_report.read, rule_template.read, rule_template.create, site_profile.read, trace.read}; tags {tag.read, tag.create, tag.update, tag_membership.read, tag_membership.create}; audit {audit_event.read, reason_code.read, reason_code.create, override.read, override.approve, override.reject, override.apply, override.void}; iam {user_account.read, session.revoke, users.read, users.invite, users.deactivate, users.grant_role, users.set_scope, role.set_field_visibility, external.read, external.invite, external.reverify, external.offboard, delegation.read, delegation.create, delegation.revoke}; org {client.\*, commercial_contract.\*, site.\*, department.\*, work_package.\*, price_list.\*}; lookups {lookup.\*, job_title.\*, job_title_rate.read/create}; identity {person.read, identifier.read, contract.read, allowance.read, merge.read, resolve.run, unresolved_badge.read, onboarding.read/create/submit, mobilization.read, document.read/upload, disbursement.read}; rostering {shift_type.\*, cycle.\*, pattern.\*, assignment.\*, flip.\*, projection.read, transition_day.read, special_period.\*, holiday.\*, declaration.\*, variance.read}; attendance {attendance_record.read/manage, adjustment.create, punch.manage, import.run, import_template.read/manage, queue.manage, ot_authorisation.manage, device.manage, device_health.read, travel_matrix.manage, roster_mismatch.read, signed_sheet.read, sync_status.read, metrics.read}; classification {run.execute, midnight_ph.decide}; payroll {run.compute/override_classification/read/freeze, payslip.read, period.read/approve_close/reopen/override_blocker, override.\*, settlement.\*, transfer.\*, advance.\*, leave.\*, ss.\*, tax.manage, eos.\*, cycle.\*, settings.\*}; disbursement {instruction.\*, channel_data.write, file.\*}; workflow {approval_chain.read/update, approval.read, notification.read/update, close_policy.read/update, queue_sla.read}; billing {billing_line.\*, billing_sheet.\*, correction.\*, quotation.\*, profitability.\*, coverage.\*, reconciliation.\*, run.\*, invoice.\*, credit_note.\*, non_labor_item.\*, invoice_template.\*}.
- **Screens (77):** A-1…A-9, A-11…A-21, E-1…E-8, E-10, R-1…R-11, T-1…T-15, P-1…P-13, B-1…B-7, N-1, RP-4. **Not openable:** A-10 (needs `rules.rule.update`, denied), C-1/C-2, S-1, RP-1/2/3.
- **Actions:** owns rule-set activation, close approval, invoice issue, IAM grants/scopes, override approve/apply, month reopen, role field-visibility.
- **Lifecycle phases:** every phase; owns activation (1), close approval (9), invoice issue (11).
- **SoD:** deliberately denied rule **authoring** (`matrix.ts:607-615`) and `payroll.period.propose_close` (holds approve, not propose). Override propose and apply are themselves split for `super_admin` (`matrix.ts:2623-2630`). `AuthorActivatorSame` 409 stops activating one's own set while another staff account exists (`activation.service.ts:436-453`). `SelfGrant` 409 forbids widening one's own reach (`users.admin.service.ts:641,726`).

### 2.2 `project_manager` — «مدير المشروع» — staff — Commercial Owner / Revenue Owner

- **Permission codes by module (L1 §9.2):** rules {read, activate, completeness_check.run, acknowledge, dry_run.\*, rule_template.read, site_profile.read, trace.read}; tags {read, membership.read}; audit {audit_event.read, reason_code.read, override.read/approve/reject/void}; iam {user_account.read, users.read, external.\*, delegation.read/create/revoke/create_own}; org {client.\*, commercial_contract.\*, site.\*, department.\*, work_package.\*, price_list.\*}; lookups {read, job_title.read, job_title_rate.read/create}; identity {person.read, identifier.read, contract.read/create/amend/close, allowance.read/manage, unresolved_badge.read, onboarding.read, mobilization.read}; rostering {shift_type.\*, cycle.\*, pattern.\*, assignment.\*, flip.\*, projection, transition_day, special_period.\*, holiday.\*, declaration.\*, variance}; attendance {read/manage, adjustment.create, punch.manage, import.run, import_template.read/manage, queue.manage, ot_authorisation.manage, device.manage, device_health.read, travel_matrix.manage, roster_mismatch.read, signed_sheet.read, sync_status.read, metrics.read}; classification {run.execute, midnight_ph.decide}; payroll {run.compute/override_classification/read, payslip.read, period.read/approve_close/reopen/override_blocker, override.read/approve, settlement.read, advance.read/approve/write_off, leave.read/decide, ss.read, eos.read, cycle.read/manage, settings.read}; disbursement {instruction.read/release, file.recall}; workflow {approval_chain.read/update, approval.read/act/reject, notification.\*, close_policy.read/update, queue_sla.read}; billing {billing_line.read/set_billable/override_title, billing_sheet.read, correction.read/choose, quotation.view/manage/accept, profitability.read/compute, coverage.read, reconciliation.classify, run.start, invoice.manage/issue/issue_without_client_approval/supersede, credit_note.manage/approve, non_labor_item.manage, invoice_template.manage}.
- **Screens (73):** as super_admin minus A-10 (does **not** hold `rules.rule.update`, `matrix.ts:681-686`); also excludes A-21? no — it opens A-21. Excludes A-10, S-1, C-1/C-2, RP-1/2/3.
- **Actions:** writes clients, contracts, sites, work packages, price lists and the full billing surface; approves payroll close; approves overrides; activates rule sets.
- **Lifecycle phases:** commercial setup (2), authoring-adjacent and activation (1), attendance/roster (4-6), payroll close approval (9), billing (11), override approval (8).
- **SoD:** cannot author rules (`rules.rule.update` denied) yet can activate; cannot propose a close (approve only); credit-note manage + approve both held at role level but the CHECK still forbids one ACTOR doing both (`matrix.ts:582`; `0704:239`).

### 2.3 `site_manager` — «مدير الموقع» — staff — Site Operations Manager

- **Permission codes by module (L1 §9.2):** rules {read, rule_template.read, site_profile.read, trace.read}; tags {read, membership.read/create}; audit {reason_code.read, override.read/propose}; org {client.read, commercial_contract.read, site.read/update, department.read/create/update/close, work_package.read}; lookups {read, job_title.read}; identity {person.read, identifier.read, contract.read, allowance.read, unresolved_badge.read, onboarding.read/create/submit, mobilization.read/create, document.read/upload}; iam {delegation.read/create_own}; rostering {shift_type.read/write, cycle.read/write/generate, pattern.read/write/mark_duplicate, assignment.read/write/close, flip.read/preview, projection.read, transition_day.read, special_period.read/write, holiday.read, declaration.read/import/set_mapping, variance.read}; attendance {read/manage, adjustment.create, punch.manage, import.run, import_template.read/manage, queue.manage, ot_authorisation.manage, device.manage, device_health.read, roster_mismatch.read, signed_sheet.read, sync_status.read, metrics.read}; payroll {period.read, advance.request, leave.read/request, cycle.read}; workflow {approval_chain.read, approval.read/act/reject/batch, notification.\*, queue_sla.read}; billing {billing_line.read, billing_sheet.read}.
- **Screens (54):** A-1…A-3, A-5, A-6, A-8, A-9, A-11, A-14, A-15, A-16, A-17, A-19, A-21, E-1…E-4, E-6…E-8, R-1…R-11, T-1…T-15, P-1, P-5, P-9, P-11, B-1, B-5, N-1. **Cannot open** A-4/A-7/A-10/A-12/A-13/A-18/A-20, C-\*, S-1.
- **Actions:** runs departments, roster writes, attendance, devices, OT authorisation, approvals; proposes overrides; imports client declarations.
- **Lifecycle phases:** site/department setup (2), rostering (4), attendance/OT/devices (5-6), approvals (6), advance/leave requests (8).
- **SoD:** **cannot see margins** (no `org.price_list.read`) and cannot approve a payroll close; override **propose** only (never approve). May preview a flip but may **not** confirm (`matrix.ts:1554-1570`).

### 2.4 `site_supervisor` — «مشرف الموقع» — staff — Field / Shift Supervisor

- **Permission codes by module (L1 §9.2):** rules {trace.read}; tags {read, membership.read}; audit {reason_code.read, override.read/propose}; org {site.read, department.read, work_package.read}; lookups {read, job_title.read}; identity {person.read, identifier.read, contract.read, allowance.read, unresolved_badge.read, onboarding.read/create/submit, mobilization.read/create, document.read/upload}; rostering {shift_type.read, cycle.read, pattern.read, assignment.read/write/close, flip.read/preview, projection.read, transition_day.read, special_period.read, holiday.read, declaration.read}; attendance {read/manage, punch.manage, queue.manage, device_health.read, roster_mismatch.read, signed_sheet.read, sync_status.read}; payroll {leave.read}; workflow {approval.read/act/reject/batch, notification.\*}; iam {delegation.create_own}; billing {billing_line.read, billing_sheet.read}.
- **Screens (40):** A-2, A-3, A-5, A-6, A-8, A-16, A-21, E-1…E-4, E-6…E-8, R-1…R-9, R-11, T-1…T-4, T-6, T-7, T-9, T-10, T-11, T-12, T-13, T-14, P-5, B-1, B-5, N-1. **No** A-17 (explicitly denied `ot_authorisation.manage`).
- **Actions:** day-of capture and approval — onboarding capture, attendance manage, queues, approvals; proposes overrides.
- **Lifecycle phases:** field identity capture (3), roster assignment (4), attendance capture/queues (5-6), approvals (6).
- **SoD:** **explicitly denied OT authorisation** (`matrix.ts:1755-1760`) yet can propose overrides; denied `attendance.adjustment.create` (segregation from the capture role, `matrix.ts:1704-1709`).

### 2.5 `department_head` — «رئيس القسم» — staff — Department Approver

- **Permission codes by module (L1 §9.2):** rules {trace.read}; tags {read, membership.read}; audit {reason_code.read, override.read/approve/reject}; org {site.read, department.read, work_package.read}; lookups {read, job_title.read}; identity {person.read, identifier.read, contract.read, allowance.read, unresolved_badge.read, onboarding.read/create/submit, mobilization.read/create, document.read/upload}; rostering {shift_type.read, cycle.read, pattern.read, assignment.read, flip.read/preview, projection.read, transition_day.read, special_period.read, holiday.read, declaration.read, variance.read}; attendance {read/manage, adjustment.create, queue.manage, ot_authorisation.manage, roster_mismatch.read, signed_sheet.read}; payroll {period.read, advance.request, leave.read/request}; workflow {approval.read/act/reject/batch, notification.\*}; iam {delegation.create_own}; billing {billing_line.read, billing_sheet.read}.
- **Screens (42):** A-2, A-3, A-5, A-6, A-8, A-16, A-17, A-21, E-1…E-4, E-6…E-8, R-1…R-11, T-1…T-4, T-7, T-8, T-9, T-10, T-13, T-14, P-1, P-5, P-11, B-1, B-5, N-1.
- **Actions:** **approves overrides** (`audit.override.approve/reject`); authorises OT; enters adjustments.
- **Lifecycle phases:** attendance adjustments/OT authorisation (5-6), override **approval** (1/ADR), approvals (6), leave/advance requests (8).
- **SoD:** the peer-level second signature for overrides; can propose advances/leave but not pay.

### 2.6 `hr` — «الموارد البشرية» — staff — HR Administrator / Identity Owner

- **Permission codes by module (L1 §9.2):** rules {read, site_profile.apply, rule_set.fork/retire/rebase, rule.create/update/archive, completeness_check.run, dry_run.run, dry_run_report.read, rule_template.read, trace.read}; tags {read/create/update, membership.read/create}; audit {reason_code.read}; iam {user_account.read, session.revoke, users.read/invite/deactivate, external.read, delegation.read/create_own}; org {client.read, commercial_contract.read, site.read, department.read}; lookups {read/create/update/archive, job_title.read/create/update, job_title_rate.read/create}; identity {person.read/create/update/archive, identifier.read/create/update, contract.read/create/amend/close/set_primary, allowance.read/manage, merge.read/preview/execute/dismiss, resolve.run, unresolved_badge.read/map, onboarding.read/create/submit/approve/reject, mobilization.read/create/commit, document.read/upload/verify, disbursement.read/update}; rostering {shift_type.read, cycle.read, pattern.read, assignment.read, flip.read, projection.read, transition_day.read, special_period.read, holiday.read/write}; attendance {read, roster_mismatch.read, signed_sheet.read}; classification {midnight_ph.decide}; payroll {run.read, payslip.read, period.read/approve_close, override.read/approve, settlement.read/component.write, transfer.write, advance.read/request/approve/recovery, leave.manage_types/read/request/decide/opening_balance, ss.read/override/acknowledge_warning, eos.read/terminate, cycle.read}; disbursement {instruction.read/hold/release, channel_data.write}; workflow {approval_chain.read, approval.read/act/reject/batch, notification.\*, close_policy.read, queue_sla.read}.
- **Screens (49):** A-1, A-2, A-5…A-10, A-12, A-13, A-14, A-16, A-18, A-19, A-21, E-1…E-8, E-10, R-1…R-5, R-7, R-8, R-11, T-4, T-9, T-13, T-14, P-1, P-3, P-4, P-5, P-6, P-7, P-8, P-9, P-10, P-11, P-12, P-13, N-1.
- **Actions:** authors rules, owns person/contract/identity, onboarding approval/rejection, merge execution, leave types, holiday write, invites staff; holds advances steps, SS/EOS.
- **Lifecycle phases:** identity/onboarding (3), rule **authoring** (1), holiday write (4), advance/leave/SS/EOS (8), payroll close **approval** (9), external-user read.
- **SoD:** **cannot activate a rule set** (authoring only) and cannot grant roles/scopes; holds `payroll.period.approve_close` (an HR close approval) but not propose.

### 2.7 `payroll_accountant` — «محاسب رواتب» — staff — Payroll Engine Operator

- **Permission codes by module (L1 §9.2):** rules {read, site_profile.apply/clone/update, rule_set.fork/retire/rebase, rule.create/update/archive, completeness_check.run, dry_run.run, dry_run_report.read, rule_template.read, site_profile.read, trace.read}; tags {read, membership.read}; audit {audit_event.read, reason_code.read, override.read/propose/apply/void}; org {client.read, commercial_contract.read, site.read, department.read, work_package.read, price_list.read}; lookups {read, job_title.read, job_title_rate.read}; identity {person.read, identifier.read, contract.read, allowance.read, disbursement.read/update}; rostering {shift_type.read, cycle.read, pattern.read, assignment.read, flip.read, projection.read, transition_day.read, special_period.read, holiday.read, declaration.read, variance.read}; attendance {read, roster_mismatch.read, signed_sheet.read}; classification {run.execute, midnight_ph.decide}; payroll {run.compute/read/freeze, payslip.read, period.read/propose_close, override.read/propose/apply, settlement.read/assemble/settle/component.write, transfer.write/apply, advance.read/request/review/voucher/disburse/recovery, leave.read, ss.read/override/acknowledge_warning, eos.read, cycle.read/manage, settings.read}; disbursement {instruction.read/hold/release, channel_data.write, file.generate/transmit/recall}; workflow {approval.read/act/reject/batch, notification.\*, close_policy.read, queue_sla.read}; iam {delegation.create_own}; billing {billing_line.read, billing_sheet.read, correction.read, quotation.view, profitability.read, coverage.read, reconciliation.classify, run.start, invoice.manage, profitability.compute}.
- **Screens (53):** A-1…A-6, A-8…A-12, A-16, A-19, A-21, E-1…E-3, E-6, E-10, R-1…R-5, R-7…R-11, T-4, T-9, T-13, T-14, P-1…P-13, B-1, B-2, B-4, B-5, B-7, N-1, RP-4.
- **Actions:** computes/freezes runs, assembles/settles, disbursement, SS, authors rules; proposes/applies overrides; **proposes** the close.
- **Lifecycle phases:** rule **authoring** (1), payroll run/settle/disburse (8), payroll close **propose** (9), override propose/apply (8), billing run (11).
- **SoD:** never approves the close (propose only); proposes/applies overrides but cannot approve them; **denied** `payroll.run.override_classification` (`matrix.ts:1870-1877`) — the accountant owns the classification gap and may not waive it; denied `rules.rule_set.activate`; `classifyAndReadPayrollCoverage`'s override needs the separate code.

### 2.8 `external_client_rep` — «ممثل العميل» — external — Client Representative

- **Permission codes (L1 §9.2):** portals {person.read, client.view, client.act, client.batch}.
- **Screens (3):** C-1, C-2, N-1.
- **Actions:** approve/reject the client's attendance sheets (single, batch) and read their own person/sheet.
- **Lifecycle phases:** client sheet approve/reject (6) — the client station.
- **SoD / realm law:** holds no staff code; the external realm is checked before role (`matrix.ts:88-101`); a client rep can never be granted a staff scope (`matrix.ts:82-86`). A foreign department is a 403 and audited (`portal-scope.ts:41-81`).

### 2.9 `internal_auditor` — «مدقّق داخلي» — staff — Internal Auditor / Read-Only Observer

- **Permission codes by module (L1 §9.2):** rules {read, dry_run_report.read, rule_template.read, site_profile.read, trace.read}; tags {read, membership.read}; audit {audit_event.read, reason_code.read, override.read}; iam {user_account.read, users.read, external.read, delegation.read}; org {client.read, commercial_contract.read, site.read, department.read, work_package.read, price_list.read}; lookups {read, job_title.read, job_title_rate.read}; identity {person.read, identifier.read, contract.read, allowance.read, merge.read, unresolved_badge.read, onboarding.read, mobilization.read, document.read, disbursement.read}; rostering {shift_type.read, cycle.read, pattern.read, assignment.read, flip.read/preview, projection.read, transition_day.read, special_period.read, holiday.read, declaration.read, variance.read}; attendance {read, import_template.read, device_health.read, roster_mismatch.read, signed_sheet.read, sync_status.read, metrics.read}; payroll {run.read, payslip.read, period.read, override.read, settlement.read, advance.read, leave.read, ss.read, eos.read, cycle.read, settings.read}; disbursement {instruction.read}; workflow {approval_chain.read, approval.read, notification.read/update, close_policy.read, queue_sla.read}; billing {billing_line.read, billing_sheet.read, correction.read, quotation.view, profitability.read, coverage.read, reconciliation.classify}.
- **Screens (58):** A-1…A-6, A-8, A-9, A-11, A-13, A-14, A-16, A-18, A-19, A-21, E-1…E-8, E-10, R-1…R-11, T-4, T-9, T-11…T-15, P-1, P-3…P-6, P-8…P-12, B-1, B-4, B-5, B-7, N-1, RP-4. **No** A-7/A-10/A-12/A-15/A-17/A-20 (write-coded gates).
- **Actions:** reads ~everything, writes almost nothing; the only writes are `rostering.flip.preview`, `workflow.notification.update`, `billing.reconciliation.classify`.
- **Lifecycle phases:** read/audit across all phases.
- **SoD / matrix comment:** «reads everything, writes nothing … the only way the answer is worth anything» (`matrix.ts:49-53`).

### 2.10 `data_entry` — «مدخل بيانات» — staff — Data Entry Clerk

- **Permission codes by module (L1 §9.2):** org {site.read, department.read, work_package.read}; lookups {read, job_title.read}; identity {person.read/create/update, identifier.read/create/update, contract.read, allowance.read, unresolved_badge.read/map, onboarding.read/create/submit, mobilization.read/create, document.read/upload}; workflow {notification.read/update}.
- **Screens (12):** A-2, A-3, A-5, A-6, E-1…E-4, E-6, E-7, E-8, N-1.
- **Actions:** captures identity/mobilization; **decides nothing**.
- **Lifecycle phases:** identity capture (3) — field onboarding/mobilization.
- **SoD:** deliberately not allowed to merge (`matrix.ts:54-56`); explicitly denied client-declaration import (`matrix.ts:1622-1649`; `0208_declaration_import_not_data_entry.sql:12-14`).

### 2.11 `external_client_admin` — «مدير حسابات العميل» — external — Client Account Administrator

- **Permission codes (L1 §9.2):** portals {person.read, client.view, external_admin.invite, external_admin.reverify, external_admin.offboard}.
- **Screens (3):** C-1, C-2, N-1 (via `portals.client.view`).
- **Actions:** administers its own client's reps (invite/reverify/offboard).
- **Lifecycle phases:** administers its own client's reps (6, PD-454).
- **SoD:** does **not** approve sheets (`matrix.ts:56-61`).

### 2.12 `employee_self_service` — «الخدمة الذاتية للموظف» — staff (scope `person_id = me`) — Self-Service Employee

- **Permission codes (L1 §9.2):** workflow {notification.read, notification.update, employee.view, employee.request}.
- **Screens (2):** S-1, N-1.
- **Actions:** sees only its own person/contract via `person_id = me`; files leave/advance requests; reads its own notifications.
- **Lifecycle phases:** own data + leave/advance requests (8).
- **SoD:** a person-less account is refused even at `/portal/me` (`employee-portal.service.ts:165-171`); all reads hard-scoped `person_id = me`, never `data_scope` (`:214,236,241,251`).

---

## 3. Roles whose names mislead (seed mapping and semantics)

From L1 §9.4. These are recorded because the *person's job title* and the *role code* diverge; they are not fixes.

- **Seeded account `U-152` «عبدالله الطراونة — مدقّق داخلي» is mapped to `super_admin`, not `internal_auditor`** (`accounts.ts:28`, comment «broadest read access of the eight; no dedicated auditor role in P0»). The person named *internal auditor* holds the largest write surface in the system.
- **Seeded account `U-140` «فادي النسور — محاسب فوترة» (billing accountant) is mapped to `project_manager`** (`accounts.ts:27`) — a billing job title with commercial-contract write authority.
- **Seeded account `U-160` «هبة القضاة — مدخلة بيانات» (data entry) is mapped to `site_manager`** (`accounts.ts:29`) — a data-entry job title with OT-authorisation, device and roster write authority; also the only **suspended** seeded account (`packages/seed-data/src/core.ts:215`).
- **Seeded account `U-112` «مهندس قسم» maps to `department_head`** (`accounts.ts:24`), `U-121` «مشرف موقع» → `site_supervisor` (`:25`), `U-133` «مدير الموارد البشرية» → `hr` (`:26`), `U-104` «محاسب رواتب» → `payroll_accountant` (`:23`), `U-171` «ممثل العميل» → `external_client_rep` (`:30`).
- **Role-code semantics vs the name:** `project_manager` is the commercial/billing owner, not a generic PM; `site_manager` manages operations but not commercial visibility; `department_head` is an override approver; `internal_auditor` (the role) has a near-empty write surface yet the seeded *person* named auditor is a `super_admin`.
- **`hr` holds `payroll.period.approve_close`** (`matrix.ts:1909-1924`) though the role name suggests no payroll authority.
- **`data_entry` cannot merge** (`matrix.ts:54-56`) and **`site_supervisor` cannot authorise OT** (`matrix.ts:1755-1760`) — both deliberate denials that contradict an intuitive reading of the role names.
- **Realm, not role, is the hard boundary:** `external_client_rep`/`external_client_admin` are `external`; both are labelled with client-* roles but are the two smallest permission sets (4 and 5 codes).

---

## 4. Segregation-of-duties checks (API / schema / matrix)

Enforced as schema CHECKs (strongest), service-level 409s, and role-level matrix splits (L1 §9.5; `VERIFIER-NOTES.md`).

| # | Rule | Kind | Evidence |
|---|---|---|---|
| 1 | A man may not approve his own overtime | DB CHECK + API 409 | `overtime_authorization_segregation CHECK (requested_by <> authorised_by)` (`0303:80`); 409 `SegregationOfDuties` (`overtime-authorization.controller.ts:95-104`) |
| 2 | The proposer of a close is never its approver | DB CHECK + service | `accounting_period_segregation` CHECK (`0502:53`, comment `:69-73`); `approveClose` requires a DIFFERENT actor (`periods.service.ts:69,182-186`); segregation survives delegation (`:185-193`) |
| 3 | A credit note's approver ≠ its preparer | DB CHECK | `credit_note_second_approver` (`0704:239`; comment `:258-259`) |
| 4 | Close-policy proposer role ≠ approver role | DB CHECK + matrix split | `close_policy_proposer_ne_approver` (`0605:30`); `CLOSE_PROPOSAL_PERMISSIONS` vs `CLOSE_APPROVAL_PERMISSIONS` (`matrix.ts:2633-2639`) |
| 5 | A held payment instruction is released by a different actor | DB CHECK | `payment_instruction_hold_release_segregated` (INV-14, `0510:151`) |
| 6 | A delegation cannot name the delegator as the delegatee | DB CHECK | `delegation_not_to_self` (`0105:108`) |
| 7 | A delegation never crosses the staff/external realm | DB trigger + service pre-check | `delegation_check_same_realm` (`0603:35-52`); `delegation.service.ts:338-356` |
| 8 | You may not widen your own reach (roles/scopes) | API 409 | `SelfGrant('roles')` (`users.admin.service.ts:641`); same for scopes (`:726`); UI self-row lock (`A13Users.tsx:428,441`) |
| 9 | You may not re-verify your own external account | API 409 | `external.service.ts:700-708` |
| 10 | A dual station needs two DISTINCT approvers | service 409 | `sameApproverTwice` on `SELECT DISTINCT coalesce(acting_for_user_id, actor_id)` (`approval.service.ts:560-571,660-667`); a delegate who also holds the station collapses with their delegator (`:333-346`) |
| 11 | Batch approval is refused at a dual station | service 409 | `dualStationBatchNotSupported` (`batch.service.ts:69-77,268`) |
| 12 | Rule authoring ≠ activation | role split + 409 | disjoint `RULE_AUTHORING_PERMISSIONS`/`RULE_ACTIVATION_PERMISSIONS` (`matrix.ts:2606-2621`); `hr`/`payroll_accountant` author, `super_admin`/`project_manager` activate (`:646-658`); runtime `AuthorActivatorSame` 409 (`activation.service.ts:436-453`) |
| 13 | Override proposal ≠ approval | role split | `OVERRIDE_PROPOSAL_PERMISSIONS` vs `OVERRIDE_APPROVAL_PERMISSIONS` (`matrix.ts:2623-2630`); `payroll_accountant` proposes, governing side approves |
| 14 | Completeness-check runner ≠ acknowledger | role split | run = `hr`/`payroll_accountant`/`super_admin`/`pm`; acknowledge = `super_admin`/`pm` only (`matrix.ts:693-709`) |
| 15 | A payroll run may not waive its own incomplete classification | role split | `payroll.run.override_classification`: `super_admin`/`pm` allow, `payroll_accountant` deny (`matrix.ts:1870-1877`) |
| 16 | Credit-note manage ≠ approve | role split + CHECK | both held by `super_admin`/`pm` at role level but the CHECK still forbids one ACTOR doing both (`matrix.ts:582`; `0704:239`) |
| 17 | Session revocation is not a free-standing act | — | `iam.session.revoke` declared but only reached as a side effect of deactivate/offboard (`users.admin.service.ts:548`; `external.service.ts:828`) |

---

## 5. Screen-opening matrix (permission intersection) — L1 §9.6

Computed from the registry `permission`/`alsoPermission` × the allow-set. `—` = the screen is not openable by that role.

| Screen | super | PM | siteM | siteS | deptH | hr | payAcc | extRep | intAud | dataEntry | extAdmin | ESS |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| A-1 | ✓ | ✓ | ✓ | – | – | ✓ | ✓ | – | ✓ | – | – | – |
| A-2 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | – | ✓ | ✓ | – | – |
| A-3 | ✓ | ✓ | ✓ | ✓ | ✓ | – | ✓ | – | ✓ | ✓ | – | – |
| A-4 | ✓ | ✓ | – | – | – | – | ✓ | – | ✓ | – | – | – |
| A-5 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | – | ✓ | ✓ | – | – |
| A-6 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | – | ✓ | ✓ | – | – |
| A-7 | ✓ | – | – | – | – | ✓ | – | – | – | – | – | – |
| A-8 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | – | ✓ | – | – | – |
| A-9 | ✓ | ✓ | ✓ | – | – | ✓ | ✓ | – | ✓ | – | – | – |
| A-10 | – | – | – | – | – | ✓ | ✓ | – | – | – | – | – |
| A-11 | ✓ | ✓ | ✓ | – | – | – | ✓ | – | ✓ | – | – | – |
| A-12 | ✓ | ✓ | – | – | – | ✓ | ✓ | – | – | – | – | – |
| A-13 | ✓ | ✓ | – | – | – | ✓ | – | – | ✓ | – | – | – |
| A-14 | ✓ | ✓ | ✓ | – | – | ✓ | – | – | ✓ | – | – | – |
| A-15 | ✓ | ✓ | ✓ | – | – | – | – | – | – | – | – | – |
| A-16 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | – | ✓ | – | – | – |
| A-17 | ✓ | ✓ | ✓ | – | ✓ | – | – | – | – | – | – | – |
| A-18 | ✓ | ✓ | – | – | – | ✓ | – | – | ✓ | – | – | – |
| A-19 | ✓ | ✓ | ✓ | – | – | ✓ | ✓ | – | ✓ | – | – | – |
| A-20 | ✓ | ✓ | – | – | – | – | – | – | – | – | – | – |
| A-21 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | – | ✓ | – | – | – |
| S-1 | – | – | – | – | – | – | – | – | – | – | – | ✓ |
| N-1 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| C-1/C-2 | – | – | – | – | – | – | – | ✓ | – | – | ✓ | – |
| Home | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ (no gate) |
| Login/AcceptInvitation | public | public | public | public | public | public | public | public | public | public | public | public |

**Reading this table (L1 §9.6):** the admin lane's screens are split into write-coded gates (A-7, A-10, A-12, A-15, A-17, A-20) that only the roles who can act on them may open, and read-coded gates that open far more widely. Several cross-cutting write actions sit on read-coded screens (e.g. A-4's create/activate, A-11's clone/apply, A-16's create/membership), so a role can often *open* a screen whose write buttons will 403 at the API — the API, not the screen, is the boundary (`ScreenGate.tsx:10-18`). The same pattern recurs across lanes: T-1/T-2/T-3/T-10 gate on `.manage` while the grid read API is `.read` (L3 §6.2); P-2 gates on `payroll.run.compute` (L4 §6); P-7/P-13/B-3 gate on write codes (L4 §2).
