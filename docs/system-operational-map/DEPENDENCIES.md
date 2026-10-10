# DEPENDENCIES — entity dependency chains, scope, and screen prerequisites

Commit `cc909cb0`, 28 Sep 2026. Derived from the source tree (FK constraints, service validation, UI empty states) as recorded by lanes L1 §3, L2 §3, L3 §3, L4 §3, with `VERIFIER-NOTES.md` corrections applied. Code wins over docs; citations are `path:line`.

This file answers the dependency questions **before** listing the scope of every entity and the prerequisite of every screen.

---

## 1. The explicit Q&A

### Q1. Can an employee (person) be created before a site exists?

**At the entity/API level, yes; through every screen that actually creates a person, no.**

- `person` has no site or department column: its FKs are only `legal_entity_id`, `nationality_id` and the self-reference (`api/db/migrations/0103_identity.sql:31-60`). `createPersonSchema` has no `site_id` (`packages/contracts/src/identity.ts:229-260`). `POST /persons` guards only `identity.person.create` (`api/src/kernel/identity/person.controller.ts:139-146`). `PgPersonService.create` computes a master job number and inserts the person + `internal_reference` identifier in one tx, consulting no site (`api/src/kernel/identity/person.service.ts:195-270`).
- **But the desktop has no "new employee" form:** E-1 is search/list only (`app/src/pages/employee/E01EmployeeList.tsx:231-441`, no create button) and the only app call to `/persons` is a GET in P-12 (`VERIFIER-NOTES.md:14`; L1 §9.2).
- **Both field paths require a site:** `onboarding_draft.site_id NOT NULL` (`0104_person_adjacent.sql:87`), enforced client-side by E-7 (`E07FieldOnboarding.tsx:255`, missing «الموقع» rejects); `mobilization_batch.site_id NOT NULL` (`0104_person_adjacent.sql:113`) sent by E-8 (`E08Mobilization.tsx:314`).
- The three reachable person-creation paths are therefore `POST /persons` (API-only), E-7 onboarding approval, and E-8 mobilization commit (L2 §1.1 q1, §3.3(a)). `SYSTEM_MAP.md:61-64` documents this.

### Q2. What must exist before assigning a roster / a work pattern?

An assignment is a `pattern_assignment` row. It requires:

- `person_id NOT NULL` (`0200_rostering.sql:362`), `employment_contract_id NOT NULL` (`:363`), `roster_pattern_id NOT NULL` (`:365`); `department_id` nullable (`:364`).
- The contract it points at requires `person_id`, `site_id`, `job_title_id` (`0103_identity.sql:146-150`); `department_id` nullable; a trigger refuses a draft person (`0106:16-36`; `contract.service.ts:116-127`).
- The pattern requires `scope_site_id NOT NULL` (`0200:218`) and scope must match the contract's site/department (`0311:371-378`, translated to 422 at `assignment-support.ts:186-204`). A trigger forces the assignment's person = contract's person and department = contract's department (`0200:476-522`; hardened by `0311:327-382`). Personal patterns are only for their own person (`0200:507-513`).
- Post-0735, if the chosen pattern is a generated snapshot, the insert is redirected to the cycle's continuous pattern and the window filled (`assignment.service.ts:151-153,340-348`). A cycle is required only indirectly: a *generated* pattern is stored against its cycle's continuous `period_kind='cycle'` pattern (PD-580); an authored pattern needs no cycle.
- No overlapping segment (`pattern_assignment_no_overlap`, `0200:375-379`).

**⇒ Before assigning a roster segment: an approved person; an employment contract (person + site + job title; department optional but must match); a `roster_pattern` for that site(+dept) and period — which itself needs a `cycle_definition` (with `shift_type` segments) if generated; and no overlapping segment.** (L2 §1.1 q2, §3.3(c))

### Q3. What must exist before attendance can be imported?

- **Required before any import:** a legal entity; a registered `device` for `biotime_export`/`filo_xls`; an active import template (for the T-5 preview path) **or** a site for `csv_upload`; the source file (L3 §3).
  - **V-L3-1:** `filo_xls` must **name** a registered device up front — the FILO sheet carries no device identity, so the import must supply `ctx.deviceId`; without one it is refused before insert («a filo_xls ingest requires ctx.deviceId», `import.service.ts:1702-1709`; DB `import_batch_filo_names_a_device` `0300:104-105`) and every punch takes that device's serial (`:1725`). For non-FILO sources serials come from the rows; an unknown serial that was never seen on a registered device records the **whole batch** `failed` with «unknown device serial(s)…» (`:1730-1758`, guard `sourceKind !== 'filo_xls'`). This whole-batch failure does **not** apply to FILO.
- **Required before a punch can become an attendance record:** a registered device serial (site binding — a punch gets its site only via `device.site_id`, `0304:37`); a badge mapped to a person via `person_identifier`; an active `employment_contract` on the entry day (attribution) (L3 §3).
- A `daily_sheet` row must exist before a T-2 sign-off (button disabled until known, «لا كشف لهذا اليوم بعد», `T02DailySheet.tsx:417-425`). System import templates are seeded by `api/db/migrations/0320:141-181` (BioTime export `.xlsx` sheet `Transaction`, FILO export `.xls` sheet `First In Last Out`, BioTime CSV).

### Q4. What must exist before classification runs?

- An **activated rule set** containing `classification_source`, `midnight_ph`, `ot_authorization` and the multiplier kinds (`rule_set` kind `system`, effective) — else the coverage read returns `failed` with «لا توجد مجموعة قواعد فعّالة لهذا الشهر» (`classification-coverage-reader.ts:44,253`); an unregistered source halts (`sources/index.ts:44-53`).
- The attendance records to classify.
- **Optional:** a roster/assignment (roster-null is a valid classification input; out-of-roster days are supported); reason codes (needed for manual adjustments/defer/resolve); overtime authorisations (only if the department policy requires them); travel matrix (holes → `not_evaluated`, not clean) (L3 §3).

### Q5. What must exist before payroll can run?

A run is `POST /payroll/runs` (`payroll-run.controller.ts:51-58`, permission `payroll.run.compute`). `createPayrollRunService().start()` (`run/service.ts:534-741`) requires, in order (L4 §1.4 Q1):

1. **A subject that is OPEN.** An `accounting_period` with `status ∈ {open, reopened}` (`run/service.ts:143-149`), or a `pay_cycle` (`:157-171`). A month named by `(department_id, year_month)` with no row yet is CREATED by the first run as `open` (PD-400, `:110-133`). A `proposed` or `closed` period is a 409 `PeriodClosed` (`:143-148`; P-2 disables the start button `P02PayrollRun.tsx:572-573`).
2. **An active system rule set** effective at the month's last day; else `NoRuleResolves` (`run/service.ts:174-194`).
3. **Complete live classification coverage** for the run's contract/period population — `classifyAndReadPayrollCoverage` runs the classification runner, then reads coverage (`run/service.ts:222-299`). Any `missing + stale > 0` throws `ClassificationIncomplete` (409) and audits a `reject` (`:609-638,475-500`). The ONLY way through is `input.classification_override` **plus** the separate permission `payroll.run.override_classification` (super_admin/project_manager only; accountant denied, `matrix.ts:1872-1877`) **plus** a mandatory reason (`run/service.ts:639-692,336-380`). There is no silent skip.
4. **An active person/contract/attendance/roster/rule population** for the month's contracts, read by `readPayrollInputs` (`run/inputs.ts:19-32`). A missing/ambiguous rule per subject is a per-subject HALT (`negative_net`, `continuity`, `no_rule`, `ambiguous_rule`, `tax_brackets_empty`, `roster_exceeds_nominal`, `ss_reservation_pending`, `denominator_inversion`, `ss_pot_missing`, `override_unmatched`, `negative_net_suspended` — `P02PayrollRun.tsx:96-160`; `run/service.ts:931-977`).
5. To settle or close, explicitly freeze the latest non-failed payment version in P-2 with a reason; it must be completed to freeze. Settlement and disbursement then complete while the accounting period remains open; P-11 snapshots that frozen version only after P-12/P-10 readiness. The other version kinds keep their existing predecessor-freeze behavior (`PRECEDING_VERSION_KIND`, `run/service.ts`).

### Q6. What must exist before a payroll run can be **closed**?

- An `accounting_period` row (a month never run cannot be proposed) (`periods.service.ts:116-121`).
- **No unresolved `blocks_close` blockers** — open non-classification `review_queue_item`s of the department × month, halted slips, and classification gaps are collected by `collectBlockers` (`close/support.ts:182-375`).
- **A disbursement-ready latest frozen payment run** — P-11 propose and approve require the latest non-failed run frozen, positive slips settled, current P-10 files for positive instructions, and no close blockers (PD-689…691). Approve snapshots the run without freezing it.
- The close-policy role gate (`before_propose`/`before_approve` hook); a department with no configured policy falls back to the matrix split (`close.ts:112-132`).
- Complete live classification coverage: a gap in the live 0408 department-month coverage read is itself a close blocker (PD-542; `close/support.ts:27,182-185,237-240`).

### Q7. What must exist before a billing run?

- **Complete classification coverage** for the run's own approved in-scope records (`ClassificationIncomplete`, PD-543; `classification-gate.ts:12-36,150-152`); **there is no override** ("nothing may be invoiced from a day whose hours were never classified", `:33-35`).
- A completed/frozen payroll run for payroll-derived components (`billing_line` rest/holiday components; else contributes 0 — `payslip-line.reads.ts:51-71,165-167`).
- A contract in force with `billing_invoice_basis='computed'` for B-2 (`invoices/service.ts:1187-1207`).

---

## 2. Entity dependency chains (derived)

**Organisation / commercial axis (L1 §3):**
1. `legal_entity → client` — `client.legal_entity_id NOT NULL DEFAULT default_legal_entity_id()` (`0101_org.sql:33`); `client.code` UNIQUE across entities and archived rows (`:34`).
2. `client → commercial_contract / site / work_package` — all three have `client_id NOT NULL REFERENCES client(id)` (`0101_org.sql:54,108,174`).
3. `commercial_contract` self-versioning — `supersedes_commercial_contract_id` (`0101_org.sql:65`); EXCLUDE `commercial_contract_no_overlap` on `(client_id, code, daterange(valid_from, valid_to, '[)'))` (`:79-83`).
4. `commercial_contract ↔ price_list` mutual — `commercial_contract.price_list_id` FK added after `price_list` (`0102:203-205`); `price_list.commercial_contract_id NOT NULL` (`0102:163`).
5. `price_list → price_list_item` — `price_list_item.price_list_id NOT NULL` (`0102:184`); `billing_title_id → job_title` (`:185`); `grade_id → grade` (`:186`); `hour_class` closed to six classes (`:187-189`); live unique index on `(price_list_id, billing_title_id, grade_id, hour_class) WHERE archived_at IS NULL` (`0108:49-51`).
6. `job_title → grade → job_title_grade_rate` — `grade.job_title_id` (`0102:118`); rate EXCLUDE on `(job_title_id, grade_id, daterange)[)` (`0102:145-149`); a new rate closes the predecessor (`default-rate.service.ts:95`); defaults never feed the money path (`0102:151-157`).
7. `site → department and site_profile` — `department.site_id NOT NULL` (`0101_org.sql:138`); `site.profile_id → site_profile` (`:116`); `department_no_overlap` EXCLUDE on `(site_id, code, daterange(opened_on, closed_on, '[)'))` (`:152-156`).
8. `department → price_list override` — `department.price_list_override_id → price_list(id)` (`0102:207-209`).
9. `work_package ↔ client/contract` — `commercial_contract_id` nullable (`0101_org.sql:175`); no EXCLUDE (several concurrent packages allowed).
10. `employment_contract → site/department/work_package` — `site_id NOT NULL`, `department_id` nullable, `work_package_id` nullable (`0103_identity.sql:147-149`).
11. `billing_line → work_package / price_list_item` — `work_package_id → work_package` (`0703:70`); `price_list_item_id → price_list_item` (`0703:103`) with a CHECK (`:161`).
12. `commercial_contract` 0701 billing parameters — `bills_rest_pay`, `billing_class_multipliers` (JSONB), `cost_basis`, `tax_rate`, `currency`, `billing_invoice_basis`, `billing_terms_unconfirmed` (`0701:24-63`), NOT NULL with defaults.

**IAM / governance (L1 §3):**
13. `user_account → user_role → role → role_permission`; `user_account → data_scope`; `role → field_visibility` (`0005_iam.sql:23-168`). `data_scope` is applied as a MANDATORY predicate on every operations and money query (`:160-163`).
14. IAM phase-1 additions — `user_account.person_id`/`client_id` (`0105:28-32`); `external_user_link(user_account_id → user_account, → client)` (`0105:53-55`); reverify cadence from `commercial_contract.external_reverify_days` (`0105:43-50`); `delegation_not_to_self` (`0105:108`); delegation validity inclusive `[from_date, to_date]` (`0105:109`); withdrawal is a timestamp (`0110:19-29`).
15. Invitations — `user_account.invitation_*` hash + 72h expiry (`0107:54-67`); `0604:2-4` records no `invitation_token` table exists.
16. `delegation.station_id → approval_station` (`0601:299-300`); realm-crossing trigger `delegation_check_same_realm` (`0603:35-52`).
17. Rules — `rule_set.forked_from_id`/`superseded_by` (`0006:57-58`); status CHECK (`:52`); one-active-system unique index (`:77`); `rule.rule_set_id REFERENCES rule_set(id) ON DELETE RESTRICT` (`:94`); `rule.template_id → rule_template` (`:108`).
18. `site_profile = a rule_set` (`kind='site_profile'`, `0006:216-225`); `site.profile_id` points back.
19. `tag → tag_membership` (dated, EXCLUDE no-overlap, `0006:177-205`).
20. `reason_code` — `domain`+`code UNIQUE`, no `domain` CHECK (`0004:22-34`).
21. Holiday — `holiday.calendar_id → holiday_calendar`; `UNIQUE (calendar_id, date)`; `holiday_calendar_one_per_year UNIQUE(legal_entity_id, year)` (`0200:585-612`); create/archive flips `pattern_day.day_kind` work/public_holiday; `client_holiday_recognition` PK `(commercial_contract_id, holiday_id)` = **per contract** (`0200:617-626`).
22. Leave — `leave_tier.leave_type_id` + `UNIQUE(leave_type_id, sequence)` (`0506:51-66`); `leave_accrual_window.leave_type_id` PK (`:77-83`); `leave_balance.leave_type_id`/`leave_request.leave_type_id` FKs (`:95,126`); balance arithmetic CHECK `available = opening_days + accrued - taken + adjusted` (`:111-113`).
23. Devices — `punch_event.device_serial → device(serial)` (`0304:84-86`); `person_identifier.scope_device_serial → device(serial)` (`:76-78`); `import_batch.device_id → device(id)` (`:80-82`); a punch gets its site only via `device.site_id` (`:37`; `0300:121-124`); retirement never deletes — `device_retired_after_enrolled` CHECK (`:59-60`), no DELETE grant (`:224-225`).
24. Travel matrix — `travel_time_matrix_ordered_pair CHECK (site_a_id < site_b_id)` (PD-114, `0304:195`); helper `travel_minimum_minutes`, NULL = not evaluated never zero (`:208-217`).
25. OT authorisation — `hours_ceiling` CHECK (`0303:101-102`); `document_key NOT NULL` FK to `stored_object` (`:61`); `legal_entity.ot_authorization_gate_from` (`:27-34`); `CHECK (requested_by <> authorised_by)` (`0303:80`).
26. Approval chain → station — dated no-overlap on `(legal_entity_id, scope_kind, scope_ref, daterange)` (`0601:44,49-55`); `approval_station.chain_id`, `role_id`, `escalates_to_role_id`, `UNIQUE(chain_id, sequence)` (`:79-100`); `client_rep` must `holds_subject=false` (`:98-99`); `allows_dual` XOR `rotating` (`:102`).
27. Close policy / accounting period / notification — `close_policy_proposer_ne_approver` (`0605:30`); `UNIQUE (department_id, year_month)` (`0502:55-56`); `accounting_period_segregation` CHECK (`:53`); `closed` requires both approver+timestamp (`:57-59`); `notification.recipient_user_id NOT NULL` (`0606:27-28`), dedupe key kind+entity+recipient+day (`:12-16,52-56`).

**Workforce / roster (L2 §3.3-3.4):**
28. Person / contract / assignment — see Q1/Q2 above.
29. Rostering entity parents (L2 §3.4 table): `shift_type`→`legal_entity_id` (optional `site_id`); `cycle_definition`→`scope_site_id`,`legal_entity_id` (optional `scope_department_id`); `roster_pattern`→`scope_site_id`,`legal_entity_id`+period (optional dept, `generated_from_cycle_id`, `person_id`, `sliced_from_pattern_id`, `dedup_of_pattern_id`); `pattern_day`→`roster_pattern_id` (optional `shift_type_id`); `pattern_assignment`→person, contract, pattern (optional dept, `flip_event_id`); `flip_event`→`new_pattern_id`,`actor_id`; `transition_day_override`→contract, incoming pattern, `flip_event_id`; `special_period_adjustment`→`scope_kind`,`scope_ref`; `client_roster_declaration`→`commercial_contract_id`,`department_id`,`period`; `rostering_projection`→contract, period (derived cache; written-only-by-refresh trigger).

**Attendance / classification (L3 §3):** see the per-object table in §4. Key: `punch_event` partitioned monthly; `attendance_record` per (person, contract, entry day) with site NOT NULL; `review_queue_item` subject-keyed; `day_classification` unique per attendance_record; `person_day_classification` per (person, entry day).

**Payroll / billing (L4 §3):**
30. Rule set (global/LE) → REQUIRED before any run (`run/service.ts:174-194`).
31. `accounting_period` (dept × month) → created on first run if absent.
32. `payroll_run` → `payslip` → `payslip_line`.
33. Override chain: `override` → `payslip_line.is_override` on apply; `exception_ledger_entry` written by the trigger on `applied`/`void` (PD-356).
34. Settlement chain: `settlement` (person × cycle/period; `net_payable` NULL until settled) REQUIRES payslips (`settlement.service.ts:94-109`); `payment_instruction` REQUIRES `net_payable` (`instruction.service.ts:121-175`); `suspense_balance` on hold/recall; `payment_file` per scope × channel.
35. Billing: `billing_line` REQUIRES a completed/frozen payroll run for its payroll-derived components; `invoice` REQUIRES eligible `billing_line` rows (`invoices/service.ts:479-554`); `credit_note` REQUIRES an issued invoice + an invoiced original line; `profitability_snapshot` REQUIRES issued invoices and completed/frozen runs.

---

## 3. Once-per-client / once-per-site (and similar singleton) configurations

"Singleton" means the schema/preconditions allow at most one live instance in the stated key; several are versioned or dated rather than literally one row.

| Singleton | Key / constraint | Citation |
|---|---|---|
| Default legal entity | one default via `default_legal_entity_id()` | `0101_org.sql:33` |
| Client code | `client.code` UNIQUE across entities and archived rows | `0101_org.sql:34`; `client.service.ts:17-29` |
| Active system rule set | `rule_set_one_active_system` unique index | `0006:77` |
| One live primary employment contract per person | PRD-INV-20 / BR-9c; `set_primary` | `E03:449-461`; `identity.ts:741-757` |
| One live owner per identifier (kind,value,scope,period) | `person_identifier_one_live_owner` 409 | `identifier.service.ts:63-74`; `E04:707-715` |
| Holiday calendar per (legal entity, year) | `holiday_calendar_one_per_year` | `0200:593` |
| Holiday per (calendar, date) | `UNIQUE (calendar_id, date)` | `0200:596-612` |
| Department code per site/period | `department_no_overlap` EXCLUDE | `0101_org.sql:152-156` |
| Site code | `SiteCodeExists` 409; `site.code` unique | `site.service.ts:17-25` |
| Commercial contract version per (client, code, period) | `commercial_contract_no_overlap` EXCLUDE | `0101_org.sql:79-83` |
| Accounting period per (department, month) | `UNIQUE (department_id, year_month)` | `0502:55-56` |
| Daily sheet per (department, day) | `UNIQUE (department_id, sheet_date)` (implied by sync contract) | `0305:31-36`; `sync.ts:538-540` |
| One cycle-cache pattern per cycle | `roster_pattern_one_cycle_cache` (0735) | `0735:21-33` |
| Pattern identity (code, site/dept, period) | `roster_pattern_identity_live` | `0200:215-245` |
| Assignment no-overlap per contract | `pattern_assignment_no_overlap` EXCLUDE | `0200:375-379` |
| Transition-day override per (contract, date) | `UNIQUE (employment_contract_id, date)` | `0200:410-466` |
| Travel pair | `travel_time_matrix_ordered_pair CHECK (site_a_id < site_b_id)` | `0304:195` |
| Job-title grade rate period | EXCLUDE on `(job_title_id, grade_id, daterange)[)` | `0102:145-149` |
| Leave tier sequence | `UNIQUE(leave_type_id, sequence)` | `0506:51-66` |
| Account login per realm | `UNIQUE (realm, login)` | `0005_iam.sql:42` |
| Permission / role code | `permission.code UNIQUE`, `role.code UNIQUE` | `0005_iam.sql:78-94` |
| Reason code per domain | `UNIQUE (domain, code)` | `0004:22-34` |
| Live import template name / version | one active version per template | `0320:11-120` |
| Close policy per (entity, coalesce(department,'')) | no-overlap | `0605:36-40` |
| Notification dedupe key | kind+entity+recipient+day | `0606:12-16,52-56` |

**Not singleton** (deliberately multiple/dated): `work_package` (several concurrent packages allowed, `work-package.service.ts:16-21`); `tag_membership` (dated); `contract_allowance` (effective-dated rows); `data_scope`/`user_role` (dated sets); `special_period_adjustment` (dated windows).

---

## 4. Required vs optional configuration

**Required before any attendance import:** legal entity; a `device` for `biotime_export`/`filo_xls`; an import template (for the T-5 preview path) or a site for `csv_upload`; the source file (L3 §3).

**Required before a punch can become a record:** a registered device serial (site binding); a badge mapped to a person via `person_identifier`; an active `employment_contract` on the entry day (attribution) (L3 §3).

**Required before classification:** an activated rule set containing `classification_source`, `midnight_ph`, `ot_authorization` and the multiplier kinds; the attendance records; optionally a roster (roster-null is valid).

**Optional throughout:** roster/assignment (out-of-roster days supported); reason codes (needed for manual adjustments/defer/resolve); overtime authorisations (only if department policy requires them); travel matrix (holes → `not_evaluated`, not clean) (L3 §3). `close_policy` row is optional (falls back to matrix split, `close.ts:112-132`); a `person_disbursement_profile` is effectively required for a complete payment instruction (else `cash`/`incomplete`, `instruction.service.ts:121-175`); `billing_invoice_basis='computed'` is required for B-2 (`invoices/service.ts:1187-1207`).

**Required-vs-optional summary (L1 §3):** A-1 client and contract are the mandatory root for billing; A-2 site requires a client and a site is required for a department; A-3's contract link is optional; A-4 requires a contract and a billing title; A-5 title/grade required for a price-list cell; A-7 leave types required before leave requests/balances; A-8 calendar required before a holiday; A-9 needs a fork before editing rules; A-13 needs an account before grants; A-14 station requires a chain and a role; A-15 device requires a site; A-17 authorisation requires a reason code and a staff requester account; A-18 rep invite requires a client; a delegation requires a recipient and a scope.

---

## 5. Scope table — every entity

Legend: **Global** = tenant-wide; **LE** = per legal entity; **C** = per client; **CC** = per commercial contract; **S** = per site; **D** = per department; **E** = per employee; **M** = per month/period. Merged from L1 §3, L2 §3.2/§3.4, L3 §3, L4 §3.

| Scope | Entities / configuration | Required parents (FK / validation) | Citation |
|---|---|---|---|
| **Global (tenant)** | `legal_entity`; `job_title`; `leave_type`; `ss_wage_bound`; `holiday_calendar`; `shift_type` with `site_id IS NULL`; `special_period_adjustment` scope `legal_entity`; `reason_code`; `tag`; `travel_time_matrix` (cross-site; global serial uniqueness on `device.serial`) | — / default LE | `0003_legal_entity.sql:12`; `0102:100,160`; `0506:21`; `0508:22,41-44`; `0200:105,143-146,529,587,593`; `0304:31-37,195` |
| **Per legal entity (LE)** | `user_account`; `role`; `permission`; `rule_set` (system); `site_profile`; `holiday_calendar`; `notification` (per recipient); `field_visibility` (role) | legal_entity | `0005:23,42,78-94`; `0006:52,216-225`; `0200:593`; `0606:27-28` |
| **Per client (C)** | `client`; `site`; `commercial_contract`; special-period scope `client` | legal_entity | `0101_org.sql:31,51,105`; `0200:529` |
| **Per commercial contract (CC)** | `price_list`; `price_list_item`; `client_holiday_recognition`; `client_roster_declaration`; `special_period_billing_face`; 0701 billing parameters | commercial_contract | `0102:160,183`; `0200:617-619,670-687`; `0701:24-63` |
| **Per site (S)** | `department` (dated); `cycle_definition.scope_site_id`; `roster_pattern.scope_site_id`; `shift_type.site_id` override; special-period scope `site`; `device`; `daily_sheet`; `data_scope` (scope_kind site) | client (for site); legal entity | `0101:135-156`; `0200:157,218,529`; `0304:31-37`; `0305:31-36`; `0005:140-158` |
| **Per department (D)** | `cycle_definition.scope_department_id` (nullable); `roster_pattern.scope_department_id` (nullable); `client_roster_declaration.department_id NOT NULL`; special-period scope `department`; assignment department must equal contract's; `accounting_period` (dept × month); `close_policy` (LE/D) | site (implicitly; nullable on some records) | `0200:158,219,674,529,476-522`; `0311:327-382`; `0502:55-56`; `0605:36-40` |
| **Per employee (E)** | `person`; `person_identifier`; `person_disbursement_profile`; `person_document`; `employment_contract`; `contract_allowance`; `pattern_assignment`; `leave_balance`; `advance`; `eos_accrual`; `ss_assessment`; personal `roster_pattern.person_id`; `user_account.person_id` | legal entity (person); person+site+job title (contract) | `0103:31,101,143-146`; `0104:27,64`; `0513:26`; `0200:231,359-363`; `0506:90`; `0507:48`; `0509:66`; `0508:53`; `0105:28-32` |
| **Per employee × site (× dept)** | `employment_contract` (site required, dept optional) | person, site, job title | `0103:146-148` |
| **Per month / period (M)** | `rostering_projection.period`; `client_roster_declaration.period`; `advance_installment.due_period`; `ss_assessment.year_month`; `rostering_projection_refresh_queue.period`; `accounting_period` (dept × month); `daily_sheet` (day); `classification_run`/`classification_request` (scope × period) | varies | `0201:58-68`; `0200:675`; `0507:102-114`; `0508:56,92`; `0201:170-175`; `0502:55-56`; `0305:31-36`; `0402:123-147`, `0407:9-47` |

### Attendance-specific scope (L3 §3)

| Object | Scope | Requires (FK / validation) | Citation |
|---|---|---|---|
| `device` | per site (global serial) | legal_entity, site; `serial` globally unique | `0304:31-37` |
| `person_identifier` (badge) | per device serial / per site | device(`serial`) by `scope_device_serial` | `0304:78`; `punch.ts:282` |
| `import_batch` | per entity / optional site+device | legal_entity; `site_id` nullable; `filo_xls` requires `device_id` | `0300:41-106` |
| `punch_event` | per import batch, partitioned monthly | `import_batch_id NOT NULL`; `person_id` nullable; `device_serial` must be a registered serial at ingest | `0300:140-147,164`; `import.service.ts:1730-1758` |
| `punch_pair` | per entity / per import | punch events (composite FK, nullable for manual); person/contract nullable | `0300:290-336` |
| `attendance_record` | per (person, contract, entry day) | person, employment_contract, site (all NOT NULL); department/work_package nullable | `0301:32-99` |
| `attendance_adjustment` | per attendance record | attendance_record; reason_code (null only for grace); override optional | `0301:165-182` |
| `review_queue_item` | per entity, subject-keyed | optional site/dept/person/import_batch; `queue_sla` rule for due/escalation/block | `0302:34-133` |
| `overtime_authorization` | per entity / scope ref / department | department NOT NULL; `document_key NOT NULL`; `requested_by <> authorised_by` | `0303`; `authorisation.ts:160-211` |
| `device_pull` / `device_alert_rule` / `device_alert` | per device / per entity+site | device; site nullable on alert rule | `0304:95-166` |
| `daily_sheet` | per (department, day) | site, department; UNIQUE | `0305:31-36`; `sync.ts:538-540` |
| `sync_device_client` / `sync_reference_slice` / `sync_outbox_receipt` | per tablet / per site | site; slice optional dept; receipt FK to record/sheet/queue item | `0305:106-188` |
| `attendance_import_template` (+version, +preview) | system (global) or per entity | version required for confirm | `0320:11-120` |
| `day_classification` | per attendance_record (unique) | attendance_record, contract, person, activated rule_set | `0400:28-118` |
| `person_day_classification` | per (person, entry day) | person; supersession pair | `0401`; `classification/api.ts:137-171` |
| `midnight_ph_decision` | per day_classification occurrence | day_classification, review_queue_item, reason_code | `0402:29-92` |
| `classification_run` | per scope × period | rule_set | `0402:123-147` |
| `classification_request` | per (entity, scope, period) | classification_run (nullable until run) | `0407:9-47` |

### Payroll / billing scope (L4 §3)

| Object | Scope | Requires | Citation |
|---|---|---|---|
| `rule_set` (system, effective) | global / LE | — | `run/service.ts:174-194` |
| `accounting_period` | per department × month | created on first run if absent | PD-400 |
| `payroll_run` | per period/cycle × version kind × sequence | period, rule set, classification | `run/service.ts` |
| `payslip` / `payslip_line` | per contract × run / per component | run | `payroll-run.controller.ts` |
| `override` / `exception_ledger_entry` | per subject (JSONB) | run/payslip | `overrides/service.ts`; PD-356 |
| `payroll_negative_net_decision` / `_carried` / `_suspension` | per person × period | slip | `overrides/service.ts:943-1063` |
| `settlement` | per person × cycle/period | payslips | `settlement.service.ts:94-109` |
| `payment_instruction` | per settlement / channel | `net_payable` | `instruction.service.ts:121-175` |
| `payment_file` | per scope × channel | instructions | `file.service.ts:109-178` |
| `billing_line` | per contract × period (billing run) | classified attendance; completed/frozen payroll run for payroll-derived parts | `0703`; `payslip-line.reads.ts:51-71` |
| `invoice` | per contract/package/period | eligible `billing_line` rows | `invoices/service.ts:479-554` |
| `credit_note` | per issued invoice × eligible line | issued invoice; preparer ≠ approver | `0704:239`; `credit-note.service.ts:422-428` |
| `profitability_snapshot` / `coverage_commitment_snapshot` | per scope × month | issued invoices; completed/frozen runs | `profitability/service.ts:2340-2408` |

---

## 6. Screen prerequisite table

Each row: the screen, the entities that must already exist for it to be usable, and the screen that creates those entities. `—` means no data prerequisite beyond a session (or the prerequisite is created outside the registry, e.g. seed or API). Screens are grouped by module. Where a screen is read-only over existing data, the prerequisite is the data, and the creating screen is named. Sources: the per-screen prerequisite/empty-state lines in L1 §2, L2 §2, L3 §2, L4 §2.

### Admin (A)

| Screen | Must-exist entities | Created by |
|---|---|---|
| A-1 Clients & contracts | `legal_entity` (default) | system default |
| A-2 Sites & departments | `client`; for a profile, an existing `site_profile`/rule set | A-1; A-11/A-9 (profile) |
| A-3 Work packages | `client`; optional `commercial_contract` | A-1 |
| A-4 Price lists | `commercial_contract`; ≥1 billing `job_title` to add rows | A-1; A-5 |
| A-5 Job titles & grades | none (creates the substrate) | — |
| A-6 Reference lookups | none (creates catalogues) | — |
| A-7 Leave types | none | — |
| A-8 Holiday calendar | a `holiday_calendar` for the year before adding a holiday; clients/contracts for the recognition matrix | A-8 itself (calendar); A-1 (contracts) |
| A-9 Rule sets | an existing system rule set to fork | seed / prior activation |
| A-10 Rule editor | reach with `?set=`; ≥1 condition before save | A-9 (fork) |
| A-11 Site profiles | seeded profiles; sites to apply to | seed; A-2 (sites) |
| A-12 Completeness | a draft/dry_run_ready rule set (or any active) | A-9 |
| A-13 Users/roles/grants | an account; roles (seeded); for ESS a `person` | A-13 (invite); E-7/E-8 (person) |
| A-14 Approval chains | roles (seeded); a dated chain per (legal entity, scope) created in A-14: the client default, or a site or department override | A-13 (roles); A-1/A-2 for the client, site and department |
| A-15 Devices | `site`; `GET /sites` resolves | A-2 |
| A-16 Tags | none (catalogue); for membership, a subject | A-16 itself |
| A-17 OT authorisations | `site`, `department`, persons/contracts, staff accounts, reason code; a document file | A-2; E-7/E-8; A-13; A-21 |
| A-18 External users & delegations | a `client`; for delegation, a recipient + a scope | A-1; A-13/A-18 |
| A-19 Queue SLAs | roles (for escalation names); queue-kind rules live in rule sets | A-9/A-10; seed |
| A-20 Travel matrix | `site` with coordinates (`GET /sites` non-empty) | A-2 |
| A-21 Reason codes | none | — |

### Employee (E)

| Screen | Must-exist entities | Created by |
|---|---|---|
| E-1 Employee register | none (lists persons) | E-7/E-8/API |
| E-2 Employee file | a `person` id (`?id`/`?person`); from TopBar with no id it is a blank workspace | E-1; E-7/E-8 |
| E-3 Contract linking | `person` (not draft), `site`, `job_title`; reason codes for close | E-7/E-8; A-2; A-5; A-21 |
| E-4 Badge/device mapping | an approved (not draft/archived) person; for manual add a device (A-15) or a site | E-7/E-8; A-15 |
| E-5 Duplicate merge | `identity.merge.read`; reason codes; ≥2 persons | E-7/E-8/API; A-21 |
| E-6 Financial account | a person id; empty until P5 | E-1/E-2 |
| E-7 Field onboarding | a `site` (`onboarding_draft.site_id NOT NULL`) | A-2 |
| E-8 Bulk mobilization | a `site`; job titles; persons are created on commit | A-2; A-5 |
| E-9 Opening balances | none (P8 prototype, seed-only) | — |
| E-10 End of service | a `person` with `hire_date` and a monthly-wage last contract | E-7/E-8; E-3 |

### Roster (R)

| Screen | Must-exist entities | Created by |
|---|---|---|
| R-1 Shift types | none (creates the substrate); sites optional for override | A-2 |
| R-2 Cycles | `site` (and optional `department`); `shift_type` segments | A-2; R-1 |
| R-3 Patterns | a `roster_pattern` for the period (generated or authored); `period` mandatory | R-2 (generate); R-4 (slice) |
| R-4 Yearly plan | a `yearly_plan` pattern | R-2/R-3 |
| R-5 Assignment timeline | an `employment_contract` (person+site+job title; department must match); a `roster_pattern` for site(+dept)/period; no overlapping segment | E-3; R-2/R-3 |
| R-6 Flip | a live pattern for the scope/period; `rostering.flip.preview` | R-2/R-3 |
| R-7 Matloub | a `period`; an employment contract (row grain per contract) | E-3 |
| R-8 Special months | a `site`; optionally a pattern for the site | A-2; R-3 |
| R-9 Client declaration | a `commercial_contract`, a `department`, a `period` | A-1/A-2 |
| R-10 Roster variance | a `client` (`enabled: !!effectiveClientId`) and a period | A-1 |
| R-11 Transition days | a `period`; rows produced by R-6 flips | R-6 |

### Attendance (T)

| Screen | Must-exist entities | Created by |
|---|---|---|
| T-1 Monthly grid | a selected `department`; contracts attributed; a `reason_code` in `attendance_correction` for F2 discretion | A-2; E-7/E-8/E-3; A-21 |
| T-2 Daily sheet | a selected department + day; reason code; a `daily_sheet` row before signing | A-2; A-21; sheet generation |
| T-3 Weekly sheet | a selected department; contracts; reason code | A-2; E-3; A-21 |
| T-4 Employee month | a chosen employee; `classification.run.execute` for classification detail | E-7/E-8; A-13 |
| T-5 Import console | an active import template; a device (device formats) or site (csv); the file | T-15/seed (`0320`); A-15; A-2 |
| T-15 Import templates | none (system templates seeded) | seed `0320` |
| T-6 Punch inspector | a person + date; reason codes; punches | T-5; A-21 |
| T-7 Review queue | `queue_sla` rules; the underlying data fixable elsewhere; catalogue (users/reasons) loaded | seed/A-9; A-21 |
| T-8 Adjustments | an existing attendance record on the day; a non-null `version`; reason code | T-1/T-2; A-21 |
| T-9 Signed sheet | a `daily_sheet` for a department on the date | T-2 signing act |
| T-10 Offline capture | a cached reference slice (else «زامن قبل التوجه»); a device site | T-11 sync |
| T-11 Sync status | a site picker; a device row before refresh | A-15/A-2 |
| T-12 Device health | enrolled devices; a `connection='pull'` device for pull; an alert rule for breach | A-15 |
| T-13 Roster mismatch | a period; site then department | A-2; R-9 (declaration) |
| T-14 Roster vs actual | exactly one of department/person; site before department | A-2; E-7/E-8 |

### Payroll (P)

| Screen | Must-exist entities | Created by |
|---|---|---|
| P-1 Cycle dashboard | served matrix; a period row `earliest_year_month` | created on first run (PD-400) |
| P-2 Payroll run | an open/reopened period; active system rule set; complete classification (or override); inputs | P-1/period creation; A-9; T-1/T-5 |
| P-3 Version diff | ≥1 completed run | P-2 |
| P-4 Payslip | a computed slip for person+period (+ an available run) | P-2 |
| P-5 Leave requests | a person + live contract; leave types | E-7/E-8; E-3; A-7 |
| P-6 Advances | persons; an open request window | E-7/E-8; P-6 itself |
| P-7 Settlements | a person + ≥1 settlement category (A-6) | E-7/E-8; A-6 |
| P-8 SS assessment | a period; SS wage bounds for the bounds panel | default period; A-13 (bounds) |
| P-9 Free-date cycle | persons; work packages | E-7/E-8; A-3 |
| P-10 Disbursement | settled settlements create instructions; channel data | P-12; E-2 (disbursement profile) |
| P-11 Close | an `accounting_period`; no open blockers; latest run frozen; positive slips settled; current P-10 files; close policy | P-2 → P-12 → P-10; A-9/A-19 |
| P-12 Settlement assembly | computed/approved slips in the period/cycle | P-2/P-4 |
| P-13 Transfers | both source and target slips already exist | P-2 |

### Billing (B) / Portal (C/S/N/RP)

| Screen | Must-exist entities | Created by |
|---|---|---|
| B-1 Billing lines | a contract + period; complete classification; completed/frozen payroll run for payroll-derived parts | A-1; T-1/T-5; P-2 |
| B-2 Invoice builder | a contract in force (`billing_invoice_basis='computed'`); eligible `billing_line`; no live issued invoice for the scope | A-1; B-1 |
| B-3 Non-labor catalog | a contract; kinds lookup; work packages for usage | A-1; A-6; A-3 |
| B-4 Profitability | a scope; coverage tab needs `scope_kind='commercial_contract'` and ≤12 months | issued invoices / runs |
| B-5 Billing sheet | a contract with classifications/lines; signed daily sheets | B-1; T-2/T-9 |
| B-6 Credit notes | an issued invoice + an eligible `invoiced` original line | B-2 |
| B-7 Quotations | a `client`; a contract in force for accept | A-1 |
| C-1 Client daily portal | an opened `client_approval`; `client_approval_enabled`; in-scope department | approval chain (A-14) / internal chain |
| C-2 Client monthly portal | same as C-1 (month scope) | A-14 / internal chain |
| S-1 Employee portal | an authenticated session with `workflow.employee.view` and a person-linked account | A-13 (ESS link) |
| N-1 Notifications | a recipient account; producers fire events | A-13/A-18 (invite); runtime |
| RP-1 Report designer | none server-side (P8 prototype, seed-only) | — |
| RP-2 Report runner | none server-side (P8 prototype, seed-only) | — |
| RP-3 Exceptions ledger | none server-side (P8 prototype, seed-only) | — |
| RP-4 Audit explorer | entity instances with audit rows; `audit.audit_event.read` | runtime writes |

### Non-registry pages

| Page | Must-exist entities | Created by |
|---|---|---|
| Home | an authenticated session (no `ScreenGate`) | Login |
| Login | none (auth endpoints carry no permission code) | — |
| AcceptInvitation | a valid one-time invitation link (`u` + `t`) | A-13 (staff) / A-18 (external) |
