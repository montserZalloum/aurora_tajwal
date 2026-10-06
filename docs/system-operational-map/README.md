# Tajwal — System Operational Map

**Commit described:** `cc909cb0` ("Merge branch 'main' into issues/gaps-merge"), 28 Sep 2026.
**Tree described:** the detached worktree at that commit. Where a lane report and the source disagree, the source wins; where lanes disagree and source cannot settle it, both are recorded and marked `UNRESOLVED`.
**Scope:** the product **as it exists today** at that commit. Planned / spec-only / branch-only features are never described as existing; they are named as absent and cited.

This map is an evidence-grounded model of how Tajwal actually operates: the modules, the entity spine, the data flow, the lifecycle, the screens, the workflows, the personas, the dependencies, the navigation dead ends, and how far each thing has been verified.

---

## 1. What the system is

Tajwal is a multi-tenant workforce-and-payroll ERP for a Jordanian manpower/contracting operator. A legal entity registers **clients**, each client holds **commercial contracts**, under those sit **sites** and dated **departments**, and under those sit **employees** (persons) with **employment contracts**. Work is governed by **rule sets** (a versioned rule engine), scheduled by **rosters** (shift types → cycles → patterns → dated assignments), captured as **attendance** (fingerprints or manual entry), turned into priced **classification** buckets, paid through a monthly **payroll run** and **month close**, and then monetised through **billing/profitability** and the **client portal**.

The product is organised into **7 modules** (`app/src/nav/screens.ts:54-62`):

| Module key | Arabic label | Accent | Screens |
|---|---|---|---|
| `admin` | الإدارة والإعدادات (Administration & configuration) | slate | A-1…A-21 (21) |
| `employee` | الموظفون والعقود (Employees & contracts) | blue | E-1…E-10 (10) |
| `roster` | الروستر والمطلوب (Roster & required hours) | purple | R-1…R-11 (11) |
| `attendance` | الدوام والحضور (Attendance) | emerald | T-1…T-15 (15) |
| `payroll` | الرواتب والصرف (Payroll & disbursement) | amber | P-1…P-13 (13) |
| `billing` | الفوترة والربحية (Billing & profitability) | orange | B-1…B-7 (7) |
| `portal` | البوابات والتقارير (Portals & reports) | cyan | C-1, C-2, S-1, N-1, RP-1…RP-4 (8) |

**Screen count (source wins).** The registry `app/src/nav/screens.ts:66-173` declares **85** screens: A 21 + E 10 + R 11 + T 15 + P 13 + B 7 + C 2 + S 1 + N 1 + RP 4 = 85. The docs under-count it (`docs/screens.md:5,18` says 82; `app/AGENTS.md:3` says 82; PD-570 records the move "84→85" when A-21 landed). The registry block headers under-count in two places — `screens.ts:67` says «A … (20)» while 21 rows exist, and `screens.ts:123` says «T — Attendance (14)» while 15 T rows exist (L1 §1.2; L3 §1; L3 C2). R-12 «استثناء تغطية مؤقت» (PD-579) exists only on branch `issues/coverage-exception` (`b6f10c8d`) and is **not** in the registry (L2 §2.23; L5 §2 preamble). See §8.

---

## 2. The core entity spine

```
legal_entity  (global; default via default_legal_entity_id())
   └─ client                                          0101_org.sql:33
        ├─ commercial_contract  (effective-dated chain) 0101_org.sql:54
        │     ├─ price_list → price_list_item          0102:163,184-189
        │     └─ price_list_id (FK back)               0102:203-205
        ├─ site                                        0101_org.sql:108
        │     ├─ department (dated)                    0101_org.sql:138
        │     │     └─ price_list_override_id          0102:207-209
        │     └─ site.profile_id → site_profile        0101_org.sql:116
        └─ work_package  (commercial_contract_id opt.)  0101_org.sql:174-175

person ── employment_contract ── employment_contract.site/department/work_package
   │            │                  0103_identity.sql:146-150
   │            └─ contract_allowance (dated)         0513:26
   ├─ person_identifier (badge, scoped device/site)   0304:76-78
   ├─ person_document                                 0104:64
   └─ person_disbursement_profile                     0104:27

shift_type → cycle_definition → roster_pattern → pattern_day
                                   │                0200:215-284
                                   └─ pattern_assignment (dated, per contract)
                                                     0200:359-379
flip_event → transition_day_override (audit rows)    0200:315-466

punch_event → punch_pair → attendance_record → attendance_adjustment
             0300:140  0300:290   0301:32      0301:165
attendance_record → day_classification → person_day_classification
                     │                  0400:28        0401
                     └─ classification_run / classification_request  0402/0407

rule_set (kind=system, effective) → rule → rule_template
   │                                           0006:52-108
   ├─ site_profile (kind='site_profile')       0006:216-225
   └─ dry_run_report / completeness_report     0006:290-294

accounting_period (dept × month) → payroll_run → payslip → payslip_line
   0502:55-56                        run/service.ts  overrides/service.ts
        └─ settlement → payment_instruction → payment_file
             settlement.service.ts    instruction.service.ts   file.service.ts

billing_line → invoice → credit_note
  0703:70,103    invoices/service.ts   credit-note.service.ts
billable -- reads --> completed/frozen payroll run    payslip-line.reads.ts:51-71
```

The **spine in one line:** `legal_entity → client → commercial_contract → site → department → person/employment_contract → pattern_assignment → punch/attendance_record → day_classification → payslip → settlement → payment_instruction → invoice` (L1 §3; L2 §3.1; L3 §3; L4 §3).

---

## 3. How data flows: setup → roster → attendance → classification → payroll → close → billing

1. **Setup** — a `legal_entity` exists by default; operators register `client`, then the effective-dated `commercial_contract` chain and its `price_list`, then `site` and dated `department`, then `work_package` (A-1, A-2, A-3, A-4), with `job_title`/`grade`/rates (A-5), reference lookups (A-6), leave types (A-7), reason codes (A-21), tags (A-16) as substrate. The rule engine is versioned forwards (A-9/A-10/A-11/A-12).
2. **Workforce** — people enter only via E-7 (field onboarding: draft → documents → OCR → HR approve, which mints the master job number and promotes to `probation`) or E-8 (bulk mobilization: preview → commit, which creates persons + daily contracts), or API-only `POST /persons`; contracts are created/amended/closed on E-3 (L2 §3.3).
3. **Roster** — `shift_type` (R-1) → `cycle_definition` (R-2) → generated `roster_pattern` (R-3) → dated `pattern_assignment` per employment contract (R-5); flips re-pattern forwards and write audit rows (R-6, R-11). `المطلوب` (required hours) is derived, never stored (R-7, `projection.ts:6-19`).
4. **Attendance** — fingerprints are imported on T-5 (preview → confirm → ingest → clean → resolve → pair → attribute → payable → classification enqueue), or captured manually on T-1/T-2/T-3/T-10; punches resolve their site only through `device.site_id` (`0304:37`); unknown badges go to E-4.
5. **Classification** — `day_classification`/`person_day_classification` are produced by an activated rule set; interactive writes reclassify synchronously, imports enqueue asynchronously (`classification` engine, L3 §4 W2). Roster-null is a valid classification input; out-of-roster days are supported.
6. **Payroll** — P-2 runs `POST /payroll/runs`, which requires an **open/reopened period**, an **active system rule set**, and **complete classification coverage** (or a guarded override); it computes payslips; P-4 reviews and overrides; P-12 assembles a settlement and mints one payment instruction; P-10 disburses; P-11 closes (L4 §1.4 Q1).
7. **Close** — P-2 freezes the final payment version with a reason while the accounting period stays open; P-12 settles that version; P-10 prepares current payment files; then P-11 proposes and approves (different actors) and snapshots the already-frozen run. A closed month is then a hard lock on payroll runs, attendance grid edits, queue resolves, contract amend/close into the month, import reruns, OT authorisation, settlement components, holiday blocks on paid months, and filed disbursement instructions (PD-689…691; L4 §1.4 Q2).
8. **Billing** — B-1 runs a billing run over classified attendance (which itself reads the completed/frozen payroll run for payroll-derived components), B-2 builds and issues invoices, B-3 adds non-labor items, B-6 handles post-issue corrections, B-4 computes profitability, B-7 quotations can write a contract price list (L4 §4 WF-3).

---

## 4. Lifecycle phases

| # | Phase | Recurrence | Primary screens | Entities produced | Depends on | Feeds |
|---|---|---|---|---|---|---|
| 1 | **Initial system setup** | once | A-9/A-10/A-11/A-12 (rules), A-5/A-6/A-7/A-8/A-16/A-21 (reference), A-13/A-14/A-18/A-19 (access/workflow) | `rule_set` (active system), catalogues, `site_profile`, `approval_chain`/`station`, `close_policy`, seed accounts/roles | `legal_entity` default | everything downstream |
| 2 | **Client onboarding** | per client | A-1 → A-2 → A-4 → A-3 | `client`, `commercial_contract` chain, `site`, `department`, `price_list`/`price_list_item`, `work_package` | legal entity | roster keys, billing, holiday recognition, external reps |
| 3 | **Workforce onboarding** | per worker / surge | E-7 (field) / E-8 (bulk) → E-3 → E-1/E-2 | `person`, `employment_contract`, `contract_allowance`, identifiers, documents, disbursement profile | site (field paths require a site); job title | roster assignment, attendance, payroll |
| 4 | **Roster setup** | per site/period | R-1 → R-2 → R-3 → (R-4) → R-5 | `shift_type`, `cycle_definition`, `roster_pattern`/`pattern_day`, `pattern_assignment` | sites/departments, employment contracts | المطلوب, attendance suggestions, classification roster field |
| 5 | **Daily attendance operations** | daily | T-5 (import) or T-1/T-2/T-3/T-10 (capture) → T-6 (repair) → T-9 (print) | `import_batch`, `punch_event`, `punch_pair`, `attendance_record`, `daily_sheet` | devices, badges/identifiers, contracts | classification, review queue, signed sheet |
| 6 | **Exception handling** | ad hoc | T-7 (queue) → the fixing screen (T-6/T-1/T-8/E-4/A-17/P-4) | `review_queue_item`; resolutions; `overtime_authorization`; adjustments | detectors shipped, queue_sla rules, reason codes | close gate, payroll buckets |
| 7 | **Month-end review** | per month | T-7 (close-blocking kinds), T-1/T-4 (coverage), P-1 (matrix), A-8 (holidays) | resolved queue items, classification coverage | daily ops complete | payroll run gate |
| 8 | **Payroll** | per month / cycle | P-1 → P-2 → P-3 → P-4 → P-7 → P-12 → P-10 | `accounting_period`, `payroll_run`, `payslip`/`payslip_line`, `override`, `settlement`, `payment_instruction`, `payment_file` | open period, active rule set, complete classification, completed/frozen preceding version | close, billing cost basis |
| 9 | **Closing** | per month | P-2 freeze → P-12 settle → P-10 file → P-11 propose → approve | `accounting_period.status='closed'`, `snapshot_run_id`, `approval_action` | latest frozen payment run, settled positive slips, current payment files, no blockers, close-policy role | post-close locks; billing may proceed |
| 10 | **Post-close** | per month | P-7 (فروقات), P-11 «إعادة الفتح», B-6 (credit notes on the billing side) | later-period settlement components, reopen event, `phase_7_correction_event` | a closed month and a reason | corrected later payslips / invoices |
| 11 | **Billing** | per month | B-1 → B-2 → (B-3) → B-5 → B-4 → B-6 | `billing_line`, `invoice`, `credit_note`, `profitability_snapshot`, `coverage_commitment_snapshot` | complete classification (no override), contract in force, completed/frozen payroll run for payroll-derived components | profitability, client portal, billing corrections |

Recurrence legend: **once** (system), **per client**, **per site/period**, **per worker**, **daily**, **per month**, **ad hoc**.

---

## 5. How many screens and workflows

- **Registered screens:** 85 (`app/src/nav/screens.ts:66-173`).
- **Non-registry user-facing pages:** 3 — `Home` (`/`, `app/src/pages/Home.tsx`), `Login` (`AuthBoundary`, `app/src/pages/Login.tsx`), `AcceptInvitation` (`/accept-invitation`, `app/src/pages/AcceptInvitation.tsx`). Total user-facing surfaces **88**.
- **Meaningful non-registry sub-screens / modals / wizards** the lanes found are listed at the end of `SCREEN-INVENTORY.md` (not repeated here).
- **Operational workflows documented here:** **53** (`WF-01`…`WF-53`), each with trigger, prerequisites, screens, key actions, output, approvals/SoD, downstream effects, exceptional branches, verification, and evidence tier. `WORKFLOWS.md` also carries a "requested topic → WF id(s)" table mapping every owner-requested topic to a dedicated entry.
- **Lifecycle phases:** 11.
- **Seeded roles:** 12 (`api/test/authz/matrix.ts:63-76`).
- **Permission codes:** 250 at the matrix's own count (L1 §1.4); shape `module.entity.action`.

The per-file map of screens and their full fields lives in `SCREEN-INVENTORY.md` (written by the parallel inventory lane; this synthesis references screens by code). Screen→screen edges live in `SCREEN-RELATIONSHIPS.md`.

---

## 6. Map of these files

| File | What it holds |
|---|---|
| `README.md` (this file) | Executive overview, module table, entity spine, data flow, lifecycle phases, counts, method & evidence, merged doc-vs-code conflicts. |
| `SCREEN-INVENTORY.md` | **Written by a parallel lane** — every screen (85 registered + 3 non-registry + sub-screens) with all fields: purpose, persona, permissions, classification, reads, creates/modifies, prerequisites, reached-from, leads-to, related, actions, states, conflicts, open points. Referenced by code throughout this map. |
| `DEPENDENCIES.md` | Derived entity dependency chains, the explicit Q&A (employee before site? before assignment? before import? before classification? before payroll run?), once-per-client/site configs, required-vs-optional config, the scope table for every entity, and the screen prerequisite table. |
| `WORKFLOWS.md` | WF-01…WF-53: the operational workflows, with all exception branches, plus the "requested topic → WF id(s)" map. |
| `SCREEN-RELATIONSHIPS.md` | Typed edges (`creates-data-for` / `navigates-to` / `alternative-or-exception-of` / `reviews-output-of`) grouped by flow, the "looks unrelated in the sidebar but belongs to one workflow" section, and an ASCII flow per major chain. |
| `OPERATIONAL-LIFECYCLE.md` | The 11 lifecycle phases — what happens, screens, entities, dependencies, recurrence. No tutorial, no recommended journey. |
| `PERSONAS.md` | The 12 seeded roles: permission codes by module, screens opened, actions, lifecycle participation, segregation-of-duties checks, behaviour-derived names, misleading names. |
| `NAVIGATION-GAPS.md` | NG-01…: every dead end / unclear navigation, deduplicated, categorised, with screens and citations. Document only. |
| `COVERAGE-GAPS.md` | Evidence coverage in five separated tiers (code / automated tests / live E2E-QA / real customer data / not yet verified), per screen and per workflow, plus open QA findings and QA-vs-code contradictions. |

---

## 7. Method & evidence

This map was assembled from **five independent reader lanes plus an orchestrator verification pass**, then synthesised here:

- **L1 — Platform, administration, organisation setup, access control, workflow/approvals, notifications, Home/Login/Invitation** (`_work/L1-platform-admin.md`): screens A-1…A-21, S-1, N-1, Home, Login, AcceptInvitation; traced page → `app/src/api/*` → controller → `@RequirePermission` → migration, and the authz matrix.
- **L2 — Workforce and rostering** (`_work/L2-workforce-roster.md`): E-1…E-10, R-1…R-11.
- **L3 — Attendance and classification** (`_work/L3-attendance-classification.md`): T-1…T-15.
- **L4 — Payroll, month close, billing/profitability, client portal, reports** (`_work/L4-payroll-billing-close.md`): P-1…P-13, B-1…B-7, C-1/C-2, RP-1…RP-4.
- **L5 — Evidence & coverage grounding** (`_work/L5-evidence-coverage.md`): scored every screen and workflow by *level of evidence*, across code, automated tests, live QA runs, and real customer workbooks.
- **Orchestrator verification** (`_work/VERIFIER-NOTES.md`): spot-checked and corrected the lanes. Its corrections **override the lane reports** and are applied here. The load-bearing ones:
  - **V-L3-1:** both `biotime_export` and `filo_xls` need a registered device, but by different mechanisms. `filo_xls` must name a registered device up front (`ctx.deviceId`; refused before insert «a filo_xls ingest requires ctx.deviceId», `import.service.ts:1702-1709`; DB `import_batch_filo_names_a_device` `0300:104-105`) and every punch takes that device's serial (`:1725`). Non-FILO sources take serials from the rows; an unknown serial fails the **whole batch** (`:1730-1758`, guard `sourceKind !== 'filo_xls'`). The whole-batch unknown-serial failure does **not** apply to FILO.
  - **L2:** no desktop person-create form — E-1 is list/search only; the only app call to `/persons` is a GET in P-12; `POST /persons` (`person.controller.ts:139-146`) is API-only; E-7/E-8 require a site (`0104_person_adjacent.sql:87,113` `site_id NOT NULL`). TopBar «ملف موظف جديد» (Ctrl+N, `app/src/shell/TopBar.tsx:13`) opens E-2 with no id — a blank workspace, **not** a create form. R-12/PD-579 absent; PD-580 cycle-backed assignments present.
  - **L1:** rule-set `AuthorActivatorSame` 409 applies only while more than one staff account exists (`activation.service.ts:436-453`); OT authorisation `SegregationOfDuties` requested_by ≠ authoriser (`overtime-authorization.controller.ts:95-104`); 12 roles in `api/test/authz/matrix.ts:63`.
  - **L4:** run requires open/reopened period (`run/service.ts:143-149`); classification waiver `payroll.run.override_classification` held only by super_admin + project_manager, accountant denied (`matrix.ts:1870-1877`); close SameActor incl. delegates (`periods.service.ts:185-193`); manual entry refused up front on a closed month (`manual-entry.service.ts:80-85`); P-2 closed-month callout text (`P02PayrollRun.tsx:589`); «After a month closes the path is فروقات, never an edit» (`closed-month-controls.spec.ts:16-17`).
  - **L5 provenance:** `qa/rules-engine-runs/**`, `qa/gap-retests/**`, `qa/screen-coverage-before-run-02.md` and the full-lifecycle run-02 are **untracked QA material in the owner's working tree, 26–28 Sep 2026** (copied into this worktree but not committed at `cc909cb0`). `COVERAGE-GAPS.md` labels them as such.

**Citations** are `path:line`, repo-relative, as recorded by the lanes or read directly from source for this synthesis. The primary source read directly here was `app/src/nav/screens.ts` (to settle the screen count and module table). Where lanes contradict each other and the source does not settle it, the item is marked `UNRESOLVED`.

**No tests, servers, migrations or database operations were run** to produce this map; it is a read-only synthesis.

---

## 8. Screen-count and registry discrepancies (recorded, not fixed)

| Item | Figures | Resolution |
|---|---|---|
| Registered screens | `screens.ts` **85**; `docs/screens.md:5,18` **82**; `docs/screens-ar.md:5,13,18` **81**; `app/AGENTS.md:3` **82**; `Home.tsx:36,80` hardcodes «81»; `TopBar.tsx:32` «81 شاشة» | **Source wins: 85.** R-12/PD-579 is branch-only (`b6f10c8d`). PD-570 records "84→85" (`DECISIONS.md:862`). (L1 §7 #1/#28; L2 C22; L3 C1; L5 §2 preamble) |
| A block header | `screens.ts:67` «A … (20)» | 21 A rows (A-1…A-21). Header stale. |
| T block header | `screens.ts:123` «T — Attendance (14)» | 15 T rows (T-1…T-15). Header stale. (L3 C2) |
| B block header | `screens.ts:155` «B — Billing (6)» | 7 B rows (B-1…B-7). Header stale. |
| T-7 queue kinds | registry `screens.ts:131` «عشرون نوع طابور» (twenty) | contract has **29** kinds (`enums.ts:216-249`); phase 3 ships 15 (`:299-315`). (L3 C3/C4) |

---

## 9. Doc-vs-code conflicts (merged from all lanes)

This table merges the conflict tables of L1 §7, L2 §7 (C1–C24), L3 §7 (C1–C7) and L4 §7. **Code wins** in every row unless the Resolution column says otherwise. Arabic labels are quoted verbatim.

### 9.1 Platform / admin / access (L1)

| # | Topic | Doc / claim | Code | Resolution |
|---|---|---|---|---|
| D1 | Screen count | `docs/screens.md:5,18`=82; `Home.tsx:36,79`/`TopBar.tsx:32`=81; `app/AGENTS.md:3`=82 | registry = 85 rows; `docs/screens.md` lacks A-21, B-7, T-15 | code wins: 85 |
| D2 | A-1 invoice template | `docs/PRD.md:306,2090`; `docs/screens.md:41` list it as content | `A01Clients.tsx:204-207,253-259` renders `ReadOnly` «— غير مسند · قوالب الفواتير تُبنى في مرحلة الفوترة»; no entity | doc describes planned, code read-only |
| D3 | A-1 holiday recognition | `docs/PRD.md:307,2090`; `docs/screens.md:41` | `A01Clients.tsx:829-843`; `0101_org.sql:96-98` | read-only pending phase 2 |
| D4 | A-1 writes 0701 params | `0701:9-14` | `A01Clients.tsx:855-910` read-only; PUT omits columns (`commercial-contract.service.ts:123-143`) | code: only defaults/successor carry them |
| D5 | A-2 title | `docs/screens.md:42` "Sites & departments"; `docs/screens-ar.md:42` «…المؤرَّخة» | `screens.ts:69` «المواقع والأقسام» | code title |
| D6 | A-2 price override | `docs/screens.md:42`; `docs/PRD.md:312` "price override" | `A02Sites.tsx:939-960` price-LIST pointer (FR-BIL-9) | code: pointer, not typed rate |
| D7 | A-3 key content | `docs/screens.md:43`; `docs/PRD.md:2092` (no status/budget) | `A03WorkPackages.tsx:303-317,621-628`; `0101_org.sql:180-182` | code adds status+budget |
| D8 | A-4 price-list name | `docs/PRD.md:316` sketch has no name | `0715:2-14` NOT NULL `name_ar`; `A04PriceLists.tsx:752-754` | code requires the name |
| D9 | A-6 scope | `docs/screens.md:46` lists departments + reason codes among tabs | `A06Lookups.tsx:50-59` removed both, added exchange-houses + 2 reason vocabularies; JSDoc «Seven tables» vs 9 tabs | code |
| D10 | A-7 permission gate | `screens.ts:12-15` says a read screen gates on the read code | `screens.ts:74` gates on write code `payroll.leave.manage_types` | code contradicts its own rule |
| D11 | A-7 `GET /leave-types/{id}` | `app/src/api/leave.ts:42-48` says not landed | `payroll-leave.controller.ts:85-90` serves it | stale comment |
| D12 | A-8 content | `docs/screens.md:48`/`screens.ts:75` omit block confirmation; say «لكل عميل» | `0610` adds confirmation; key is `commercial_contract_id` (`A08Holidays.tsx:44-47`) | code |
| D13 | A-9 → A-12 hand-off | `A12Completeness.tsx:124-127` claims `?set=` from A-9 | no link in A-9 | stale comment |
| D14 | A-11 "four profiles" | `screens.md:51`/`screens.ts:78` | paginated data-driven; "four" only KPI text (`A11SiteProfiles.tsx:228,248-289`) | code |
| D15 | `rules.site_profile.update` | matrix `matrix.ts:752-757` (permission exists) | no route (`site-profile.controller.ts:20-22`) | permission declared, unwired |
| D16 | `tags.tag.update` | matrix `matrix.ts:783-788` | no route/UI (`tag.controller.ts`) | permission declared, unwired |
| D17 | A-12 "blocks close" | `screens.ts:79` «حاجب للإقفال» | `A12Completeness.tsx:325` «بنود حاجبة للتفعيل»; gate in activation (`activation.service.ts:377-401`) | code: blocks activation |
| D18 | A-16 "current membership" | `screens.ts:83` «العضوية الحالية» | `A16Tags.tsx:196-197,242-244` dated/as-of | code |
| D19 | A-13/A-18 `GET /roles` "unregistered" | `app/src/api/users.ts:45-61`; `A18ExternalUsers.tsx:91-103` | `users-admin.controller.ts:268-304` «P1-FIX-18»; `user.controller.ts:10-36` «P1-FIX-19» | stale comments |
| D20 | Invitation token table | `0107:36-37` + PD-37 promise a phase-6 `invitation_token` table | `0604:2-4`; only 0107 exists; invitations on `user_account` | code follows 0604 |
| D21 | `external_user_link` invitation comments | `external.service.ts:126`; `phase1.ts:126` | `0107:54-67` moved columns to `user_account` | stale comments |
| D22 | A-15 content | `docs/screens.md:55` registry+serial+attribution | code adds retirement + unresolved queue (`A15Devices.tsx`) | code richer |
| D23 | A-17 "authoriser" | `docs/screens.md:57`/`screens.ts:84` list «المفوِّض» as authored | `A17OtAuthorisations.tsx:55-59,713-728` authoriser = session, form picks «مقدِّم الطلب» | code |
| D24 | `requested_by` meaning | `packages/contracts/src/attendance/authorisation.ts:150` «the man the hours are FOR» | `A17OtAuthorisations.tsx:116-123` R2-006 staff-requester semantics | stale comment |
| D25 | A-19 queue-sla projection | `app/src/api/workflow.ts:59-65` says schema lacks `role_id`/`allows_dual`/`rotating`, falls back to `useChains()` | `packages/contracts/src/workflow/chain.ts:214-225` has them; `A19QueueSlas.tsx:16-21,86-96` imports neither | stale comment |
| D26 | A-6 JSDoc | `A06Lookups.tsx:27` «Seven tables, seven URL segments» | `DOMAINS` 9 tabs; `LOOKUP_KINDS` 9 segments (`packages/contracts/src/lookups.ts:310-320`) | stale comment |
| D27 | S-1 title | `docs/screens-ar.md:159` «بوابة الموظف الذاتية» | `screens.ts:167` «بوابة الموظف» | code |
| D28 | Demo chrome | — | `Home.tsx:36,80`, `StatusBar.tsx:69-71`, `TopBar.tsx:94,99,104` still say demo/static; TopBar bell badge hardcoded «7» | code != product state |
| D29 | A-10 grade source | `app/AGENTS.md` says a wired screen deletes its fake-data fallback | `ConditionBuilder.tsx:7,64` still reads `GRADES` from `@tajwal/seed-data` (justified in-file) | code exception |

### 9.2 Workforce & roster (L2 C1–C24)

| # | Claim | Doc citation | Code citation | Winner |
|---|---|---|---|---|
| D30 | E-1 `قائمة الموظفين`; E-2 `الملف الشامل للموظف`; E-4 `خريطة مطابقة البصمات`; E-5 `دمج الحسابات المكررة`; E-7 `المباشرة والتسجيل الميداني`; E-9 `الأرصدة الافتتاحية والمطابقة`; E-10 `مكافأة نهاية الخدمة` | `docs/screens-ar.md:66,67,69,70,72,74,75` | `screens.ts:99,100,102,103,105,107,108` | code |
| D31 | E-1 content = job number/name/site/type/status only | `docs/screens.md:66` | code adds `التاغات` column + filters + name/NID search (`E01EmployeeList.tsx:216-284`) | code |
| D32 | E-4 badge maps to "الرقم الوظيفي المركزي" | `docs/screens-ar.md:69` | badge is not the job number (`E04IdMapping.tsx:757-760,686`) | code |
| D33 | E-5 executes "with reason" | `docs/screens.md:70`; `docs/screens-ar.md:70` | requires reason **code + note ≥3 + acknowledgement + matching preview hash** (`E05DuplicateMerge.tsx:449-506`; `merge.service.ts:319-328`) | code |
| D34 | E-6 content list, no phase caveat | `docs/screens.md:71` | endpoint returns empty ledgers until P5 (`person.controller.ts:213-263`) | code |
| D35 | E-8 `364 عاملاً دفعة واحدة` | `docs/screens-ar.md:73` | `TARGET_HEADCOUNT = 456` (`E08Mobilization.tsx:70`) | code |
| D36 | E-8 requires profession + grade | `docs/screens.md:73`; `docs/screens-ar.md:73` | grade always `null`, no picker (`E08Mobilization.tsx:296-298,385`) | code |
| D37 | E-9 opening balances "Not built" | `docs/operations-guide/SYSTEM_MAP.md:34` | screen + route exist as a prototype, no table/API (`E09OpeningBalances.tsx:13`; `api/src/surfaces/migration/index.ts:1`) | mixed (doc right on backend, code ships a screen) |
| D38 | E-10 "settlement on termination" | `docs/screens.md:75`; `docs/screens-ar.md:75` | endpoint returns a **preview** only; writes the `eos_accrual` upsert (`api/src/money/payroll/eos/service.ts:372-396`) | code |
| D39 | R-2 shift sequence editable "fixed/flipping" | `docs/screens.md:82`; `docs/screens-ar.md:82` | flipping is a read-only badge; no toggle (`R02Cycles.tsx:288-289,469`) | code |
| D40 | R-3 has a "merge tool by name+content" | `docs/screens-ar.md:83` | only marks `dedup_of_pattern_id`; never merges; never name-based (`pattern.service.ts:139-153,386-414`) | code (`screens.md:83` agrees with code) |
| D41 | R-3 scoped by (site/department, period) | `docs/screens.md:83` | page exposes only site + period; no department control (`R03Patterns.tsx:309-340`) | code |
| D42 | R-4 "403-day plan" / "58 boundary Sundays"; "generate monthly slices" | `docs/screens.md:84`; `docs/screens-ar.md:84` | dynamic length/count; one month per click; any `yearly_plan` (`R04YearlyPlan.tsx:130,167,246`) | code |
| D43 | R-5 "Per employee"; "drag to split" | `docs/screens.md:85`; `docs/screens-ar.md:85` | per `employment_contract_id`; click-prefill + button, no drag (`R05AssignmentTimeline.tsx:303-316,387-398`) | code |
| D44 | R-6 scope = site/department/**person**; Touch approve/preview only | `docs/screens.md:86`; `docs/screens-ar.md:86` | scope = site/department/**contract**; full setup form on the device (`flip.ts:29`; `R06Flip.tsx:80,123-124,229-306`) | code |
| D45 | R-6 "list of approved days that will re-open" as a deliverable | `docs/screens.md:86` | list is empty by construction and empty ≠ "nothing reopens" (`R06Flip.tsx:401-407`) | code |
| D46 | R-7 "Per person/month" | `docs/screens.md:87` | per (employment contract, period) (`projection.ts:74-92`) | code |
| D47 | R-8 "Month, pattern, value-or-ratio" | `docs/screens.md:88`; `docs/screens-ar.md:88` | a dated window `[from,to)`, PD-9 (`R08SpecialMonths.tsx:306-308`) | code |
| D48 | R-9 "Imported client plan … ومطابقته" | `docs/screens.md:89`; `docs/screens-ar.md:89` | import **plus** manual typed/pasted entry (`R09ClientDeclaration.tsx:376-393`) | code |
| D49 | R-10 "priced (BR-24)"; `تباين الروستر والربحية`; overtime | `docs/screens.md:90`; `docs/screens-ar.md:90` | no price (locked stub), no overtime (`R10Variance.tsx:162-168`; `variance.ts:30-31`) | code |
| D50 | R-11 group / order | `docs/PRD.md:2137`; `docs/screens.md:91` | R-11 in `التخطيط والإسناد`, last (`screens.ts:121`) | cosmetic; code |
| D51 | Screen totals 82/81 | `docs/screens.md:5,14,18`; `docs/screens-ar.md:5,13,18` | 85 registered (`screens.ts:66-173`; `screen-permissions.spec.ts:88-90`) | code |
| D52 | E-9 permission `payroll.opening_balance.manage` | (docs carry no permission) | not in `matrix.ts`; nearest `payroll.leave.opening_balance` (`matrix.ts:381`); `KNOWN_UNBACKED` (`screen-permissions.spec.ts:74-79`) | registry is internally unbacked |
| D53 | E-7 local status labels vs shared contract labels | `packages/contracts/src/onboarding.ts:301-306` | page uses `لم تُرسل للاعتماد بعد`/`بانتظار الاعتماد` (`E07FieldOnboarding.tsx:108-113`) | code-vs-code divergence |

### 9.3 Attendance & classification (L3 C1–C7)

| # | Doc / registry claim | Code reality | Citations |
|---|---|---|---|
| D54 | `docs/screens.md:5,18` "82 screens"; its T-list ends at **T-14** | `screens.ts` declares **85**, 15 T screens incl. **T-15** | `docs/screens.md:5,18,99-112`; `screens.ts:123-138` |
| D55 | `screens.ts:123` block header says "T — Attendance (**14**)" | block declares 15 entries | `screens.ts:123-138` |
| D56 | `screens.ts:131` / `gate.md:162` say T-7 rail is «عشرون نوع طابور» | `QUEUE_KINDS` has **29**; phase 3 alone ships 15 | `screens.ts:131`; `enums.ts:216-249,299-315` |
| D57 | `docs/screens.md:105` lists 17 T-7 kinds | 29 kinds in the contract | `docs/screens.md:105`; `enums.ts:216-249` |
| D58 | Branch design doc (`cc38bb3a`) says T-11 «اعتماد المحلي»/«اعتماد الخادم» "mutate local state only" | they call `POST /review-queue/{id}/resolve` — not local-only | `T11SyncStatus.tsx:50-54,266-269,625-632` |
| D59 | `docs/screens.md:31` implies T-1 is the tablet surface | registry marks T-1 `dual` with T-2/T-3 as touch | `docs/screens.md:24-31,99-100`; `screens.ts:124-125` |
| D60 | `grid.ts:60-67` notes `hoursString` "owed" 1-dp guarantee | server supplies 1-dp strings; type alone does not enforce | `grid.ts:60-67` (known debt) |

### 9.4 Payroll / billing / close / portal / reports (L4)

| # | Topic | Doc says | Code does | Citations |
|---|---|---|---|---|
| D61 | P-3 title | «مقارنة نسخ الرواتب (Diff)» | «مقارنة الإصدارات» | `docs/screens-ar.md:130` vs `screens.ts:143` |
| D62 | P-4 payslip content | includes "remaining advances" | no remaining-advance figure; advances only as lines | `docs/screens.md:132` vs `P04Payslip.tsx:218-238` |
| D63 | P-5 title | «طلبات وأرصدة الإجازات» | «طلبات الإجازات والأرصدة» | `docs/screens-ar.md:132` vs `screens.ts:145` |
| D64 | P-6 title | «السلف والأقساط والمطابقة» | «السلف» | `docs/screens-ar.md:133` vs `screens.ts:146` |
| D65 | P-7 title | «الفروقات والتسويات المصنَّفة» | «التسويات والفروقات» | `docs/screens-ar.md:134` vs `screens.ts:147` |
| D66 | P-8 title | «وعاء الضمان الاجتماعي» | «تقدير الضمان الاجتماعي» | `docs/screens-ar.md:135` vs `screens.ts:148` |
| D67 | P-9 title | «دورات التواريخ الحرة (شت داون)» | «دورة التواريخ الحرة» | `docs/screens-ar.md:136` vs `screens.ts:149` |
| D68 | P-10 title + scope | «الصرف والمبالغ المحجوزة»; «الموقوفين للمخالصة» | «الصرف وتعليمات الدفع»; held query only `status='موقف'` | `docs/screens-ar.md:137` vs `screens.ts:150`, `suspense.service.ts:32` |
| D69 | P-11 title | «الإغلاق الشهري للقسم» | «إقفال الفترة» | `docs/screens-ar.md:138` vs `screens.ts:151` |
| D70 | P-12 title | «تجميع المخالصة» | «تجميع التسوية» | `docs/screens-ar.md:139` vs `screens.ts:152` |
| D71 | B-1/B-2/B-4 titles | «قيود وسطور الفوترة» / «منشئ الفواتير والمطالبات» / «لوحة تحليل الربحية» | «بنود الفوترة» / «بنّاء الفواتير» / «الربحية» | `docs/screens-ar.md:146,147,149` vs `screens.ts:156,157,159` |
| D72 | B-5 identity | «AMCO-style billing sheet» / «كشف فوترة نموذج AMCO» | «كشف الفوترة حسب مصدر التصنيف» reads `billing_line`, not `billing_classification` | `docs/screens.md:151`, `docs/screens-ar.md:150`, `docs/PRD.md:2211` vs `screens.ts:160`, `billing-sheet.ts:67-73` |
| D73 | B-7 existence | screen catalog lists B-1…B-6 only | B-7 exists in code + phase-7 spec | `docs/screens.md:143-152`, `docs/screens-ar.md:142`, `docs/PRD.md:2207-2212` vs `screens.ts:162`, phase-7 spec `:435` |
| D74 | C-2 "before billing" | monthly sheet approved «قبل الفوترة» | no billing gate/linkage; client track never gates payroll | `docs/screens-ar.md:158` vs `C02ClientMonthly.tsx:23-51`, `0602:47-58` |
| D75 | RP-1/RP-2/RP-3 | described as shipped products (exports, templates, ledger) | front-end prototypes, no API; codes unbacked | `docs/screens.md:162-164`, `docs/PRD.md:2011-2019` vs `api/src/surfaces/reporting/index.ts:1`, `screen-permissions.spec.ts:68-72` |
| D76 | RP-3/RP-4 titles | «سجل الاستثناءات والتعديلات» / «مستكشف التدقيق الجنائي» | «سجل الاستثناءات والتجاوزات» / «مستكشف سجل التدقيق» | `docs/screens-ar.md:163,164` vs `screens.ts:171,172` |
| D77 | RP-4 IP | shows IP address | `AuditEventRow` omits `ip` although the server returns it | `docs/screens-ar.md:164` vs `app/src/api/audit.ts:23-36`, `api/src/kernel/audit/index.ts:383` |
| D78 | P-13 amount form | "hours or amount" | UI sends hours only; amount branch unreachable | `docs/screens.md:141`, `docs/PRD.md:2201` vs `P13Transfers.tsx:127-136,391-398` |
| D79 | P-12 preview | settlement "preview" endpoint | no preview endpoint; assembles directly | phase-5 spec `:710` vs `P12SettlementAssembly.tsx:53-73` |
| D80 | PD-547 close | (fix) propose needs a completed payment run + withdraw route | matches code | `docs/phases/DECISIONS.md:851` vs `periods.service.ts:116-121,233-294` |

### 9.5 Feature-existence corrections (brief-vs-tree)

| # | Claim | Reality | Citation |
|---|---|---|---|
| D82 | R-12 / temporary coverage exception (PD-579) | absent at `cc909cb0`; branch `issues/coverage-exception` only | L2 §2.23; L5 §2 preamble |
| D83 | manual-attendance programme (`issues/manual-attendance*`, commit `cc38bb3a`) | absent (not an ancestor of HEAD): MA-1/MA-2/MA-3/MA-4 not implemented | L3 §8.1 |
| D84 | PD-580 cycle-backed assignments | **present** at `cc909cb0` (migration `0735_cycle_backed_assignments.sql`) | L2 §2.24 |

---

## 10. Branch-only / absent features (stated explicitly)

The following are named so they are not mistaken for existing behaviour. None is described as operational anywhere in this map:

- **R-12 / PD-579 temporary coverage exception** — branch `issues/coverage-exception` (`b6f10c8d`), not in the registry (L2 §2.23).
- **Manual-attendance programme** — branches `issues/manual-attendance*` (`cc38bb3a` design doc); the proposed MA-1…MA-4 are not implemented; in this commit manual attendance is whatever already exists: `POST /attendance/manual` (reason optional on create), `PUT /attendance/{id}` (reason required), paste, T-10 replay, the T-6 repair (L3 §8.1).
- **RP-1 / RP-2 / RP-3** — front-end prototypes with no API; their gate permission codes are unbacked, so no role can open them through `ScreenGate` (L4 §1.3; L5 §2; D75).
- **E-9 opening balances** — a P8 prototype shipped in the nav, no table/API; its gate code `payroll.opening_balance.manage` is unbacked (L2 §2.9; D52).
- **Unmerged live-tree edits** named by the orchestrator (T-1, T-2, T-4, T-6, E-2, E-3, R-4, R-5, R-7, Trace UI, classification trace-builder) and unmerged branches (manual attendance, coverage exception R-12) are **not** part of `cc909cb0`; this map describes `cc909cb0` only (`VERIFIER-NOTES.md:3`).
