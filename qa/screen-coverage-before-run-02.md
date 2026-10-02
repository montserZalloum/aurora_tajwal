# Screen / feature coverage inventory: before Full-Lifecycle Run 02

- **Prepared:** 26 Sep 2026. This is an analysis only: no product code was changed, no DB was touched and no Run 02 step was executed.
- **Product baseline inspected:** `main` at `1e0d89a`, the build the verification ran on. The live tree has uncommitted P-11/close work (for example a «سحب الاقتراح» withdraw action). That work was **not** in the tested build and is treated as untested.
- **Screen registry:** `app/src/nav/screens.ts` lists 84 screens, and `app/src/App.tsx` routes every one of them through `ScreenGate`. Three more surfaces sit outside the registry: `/login` (`pages/Login.tsx`), invitation acceptance (`pages/AcceptInvitation.tsx`) and the landing page `/` (`pages/Home.tsx`). There are no other deep-link-only routes (`path="*"` redirects to `/`).
- **Evidence sources used:**

| Abbreviation | Path |
|---|---|
| `R01/` | `qa/full-lifecycle-runs/2026-09-25-run-01/` |
| `V/` | `qa/full-lifecycle-runs/2026-09-25-run-01/verification-2026-09-26/` |

  - Run 01: `REPORT.md`, `coverage.md`, `journey-log.md`, `scope-and-environment.md`, `issues/E2E-001…008`, `improvements/UX-001/002`, `scripts/harness.mjs`, `scripts/stage-*.mjs`, `data/*`, and the screenshot and trace listings.
  - Verification: `VERIFICATION-REPORT.md`, `journey-log.md`, `issues/E2E-009…016`, `scripts/v*.mjs`, `data/V*`, and the screenshot and trace listings.
  - The **route list actually navigated** was extracted from every Playwright script (`page.goto` / `waitForURL` / sidebar `href`). A screen whose route appears in no script, and in no journey-log entry, is **NOT COVERED** by definition.

## How the levels were applied
| Level | Rule used here |
|---|---|
| **FULLY EXERCISED** | The screen's primary workflow was driven through the UI, its result was read back after reload, and a downstream or DB check confirmed it. Secondary functions may still be missing; they are listed under "Missing coverage". A defect found during the flow does not lower coverage. Coverage means "was tested", not "passed". |
| **PARTIALLY EXERCISED** | The UI was used for real, but only part of its meaningful functionality was, or the only exercise of a write path was its refusal. |
| **VISITED ONLY** | The screen was opened, or a control's presence or disabled state was observed, with no business action completed. |
| **NOT COVERED** | No script, journey-log entry, screenshot or trace shows the screen. Backend logic that ran, and seed data it read, do not count. |
| **NOT APPLICABLE** | Used only where the screen cannot apply to a new customer on the monthly cycle with no roster flip. Three screens. |

"Required role/permission" is the gate code from `screens.ts` (the sidebar/`ScreenGate` code), followed by the QA account that used the screen, where one did. QA accounts: U-152 `super_admin`, U-133 `hr`, U-104 `payroll_accountant`, U-140 `project_manager`.

---

## 1. Screen-level coverage matrix (87 rows)

### 1.1 Shell / authentication (not in `screens.ts`)
| Screen / Feature | Route | Module | Required Role/Permission | Run 01 Coverage | Verification Coverage | Overall Status | What Was Actually Tested | Missing Coverage | Recommended Next Action |
|---|---|---|---|---|---|---|---|---|---|
| Login | `/login` | shell | none (U-152/133/104/140) | B01: 4 roles logged in; session survived reload | Expired states re-logged through the form (`V/journey-log.md` 11:15–11:16) | **FULLY EXERCISED** | Form login for 4 roles, reload persistence. Evidence: `R01/data/B01-login-results.json`, `R01/traces/B01-login-U-*.zip`, `R01/screenshots/B01-login-form.png` | Wrong password or lockout, logout, session expiry mid-action | Low: add a negative login and a logout to the Run 02 preamble |
| Accept invitation | (rendered by `AcceptInvitation.tsx`) | shell | invitation token | none | none | **NOT COVERED** | none | The whole invite → set password → first login flow | Focused access-control run (with A-13/A-18) |
| Home / landing | `/` | shell | any signed-in user | B01 recorded landing `/` for each role | none | **VISITED ONLY** | Landing reached, sidebar link counts recorded (75/47/51/71) | Any landing-page content or role-specific widgets | Low |

### 1.2 A: Administration and configuration (20)
| Screen / Feature | Route | Module | Required Role/Permission | Run 01 Coverage | Verification Coverage | Overall Status | What Was Actually Tested | Missing Coverage | Recommended Next Action |
|---|---|---|---|---|---|---|---|---|---|
| A-1 Clients and commercial contracts | `/admin/clients` | admin | `org.client.read` (U-152; U-140 read) | B02 created client QA-PHX and its commercial contract; B10 duplicate-code probe (500, E2E-003); U-140 visibility (E2E-002) | V1: duplicate code now 409 with a field message, count 1→1 | **FULLY EXERCISED** | Create client and contract; persisted after reload; appeared in A-2 picker and downstream. Evidence: `R01/screenshots/B02-client-contract-persisted.png`, `R01/data/B02-readonly-verification.json`, `R01/traces/B10-duplicate-code.zip`, `V/screenshots/V1-E2E003-*.png` | Editing and dating commercial terms, price-list link (G-01), invoice template, holiday recognition per client, special-month billing face, archive | Run 02: create the new client with a price list and holiday recognition. Billing run: the rest |
| A-2 Sites and departments | `/admin/sites` | admin | `org.site.read` (U-152) | B02 created site QA-PHX-S1 and department QA-PHX-D1; C03 observed that profile can be chosen only at creation | none | **FULLY EXERCISED** | Create site and department; persisted; used by roster, device, import and payroll scope. Evidence: `R01/screenshots/B02-site-department-persisted.png`, `R01/screenshots/C03-A02-existing-site.png`, `R01/screenshots/C03-A02-new-site-profile-field.png` | **Site profile was never chosen** (hence rest ×1.5 instead of ×1.25), editing an existing site, department open/close dates, out-of-contract flag, price override, geo location | Run 02: choose the correct site profile at site creation and verify the rest multiplier in payroll |
| A-3 Work packages and POs | `/admin/work-packages` | admin | `org.work_package.read` | none | none | **NOT COVERED** | none | All | Billing run |
| A-4 Price lists | `/admin/price-lists` | admin | `org.price_list.read` | none (G-01 NOT REACHED) | none | **NOT COVERED** | none | All | Billing run; Run 02 only if billing is in scope |
| A-5 Job titles and grades | `/admin/job-titles` | admin | `lookups.job_title.read` (U-152) | B02 created QA-PHX-JT-01 and a grade | none | **FULLY EXERCISED** | Create title and grade; persisted; consumed by the E-3 contract. Evidence: `R01/screenshots/B02-job-title-grade-form.png`, `R01/screenshots/B02-job-title-grade-persisted.png` | Dated salaries (FR-EMP-6), billable-title flag, edits | Low |
| A-6 Lookups | `/admin/lookups` | admin | `lookups.lookup.read` | none | none | **NOT COVERED** | none | Reason codes (used by E-2/T-8/P-11 reopen), banks, allowance types, settlement categories | Separate config run; Run 02 depends on reason codes existing (seed) |
| A-7 Leave types | `/admin/leave-types` | admin | `payroll.leave.manage_types` | none | none | **NOT COVERED** | none | All | Leave/advances run |
| A-8 Holiday calendar | `/admin/holidays` | admin | `rostering.holiday.read` | none. Run 01 **depended** on the seeded calendar having no July holiday | none | **NOT COVERED** | none (calendar read by SQL only, `scope-and-environment.md`) | Add or edit a holiday, per-client recognition, holiday blocks. No holiday-in-month payroll was ever tested | **Must be in Run 02**: a month containing a recognised holiday, with the calendar verified or edited in A-8 |
| A-9 Rule-set versions | `/admin/rule-sets` | admin | `rules.rule_set.read` | none. Rules were read by SQL (`R01/scripts/C03-active-rule-read.sql`, `C03-rule-resolution.sql`) | none | **NOT COVERED** | none | Version list, diff, dry-run report, activation | Focused rules-engine run |
| A-10 Rules editor | `/admin/rule-editor` | admin | `rules.rule.update` | none. No script navigates to it; every rule effect (OT `required`, rest ×1.5, midnight_ph, rounding, ss_policy, income_tax) came from seed | none | **NOT COVERED** | none | Targeting builder, priority, template parameters, save, activation effect on classification and payroll | **Focused rules-engine run (top priority)** |
| A-11 Site profiles | `/admin/site-profiles` | admin | `rules.site_profile.read` (U-152) | C03 opened it; «تطبيق على موقع» was disabled, and still disabled after reload | none | **VISITED ONLY** | Observed a disabled apply control. Evidence: `R01/screenshots/C03-A11-apply-to-site-disabled.png`, `R01/data/C03-site-profile-ui.json`, `R01/traces/C03-site-profile-ui.zip` | Clone or edit a profile, apply it to a site, check the effect on multipliers | Rules-engine run; Run 02 picks the profile at site creation (A-2) |
| A-12 Configuration completeness | `/admin/completeness` | admin | `rules.completeness_check.run` | none | none | **NOT COVERED** | none | Gap and ambiguity list, links to editors, close-blocking behaviour (§4.6) | Rules-engine run; Run 02: open it once before the close |
| A-13 Users, roles and permissions | `/admin/users` | admin | `iam.user_account.read` | none. The 4 accounts are seed | none | **NOT COVERED** | none | Create user, role matrix, data scope (`A13/GrantsEditor.tsx`), field visibility, deactivate | **Focused access-control run** |
| A-14 Approval chains | `/admin/approval-chains` | admin | `workflow.approval_chain.read` | none (G-17/G-18 NOT REACHED) | none | **NOT COVERED** | none | Stations per client/department, client approval toggle, dual and rotating approvers | Approval-chain and client-portal run |
| A-15 Devices | `/admin/devices` | admin | `attendance.device.manage` (U-152) | B06 created QA-PHX-DEV-01 at QA-PHX-S1; registered-badges dialog opened | none | **FULLY EXERCISED** | Register device, bind serial to site; persisted; used by E-4 and T-5. Evidence: `R01/screenshots/B06-device-form.png`, `R01/screenshots/B06-device-persisted.png`, `R01/data/B06-results.json` | Connection is hard-coded `pull`, no push device; edit, move or retire a device; card-attribution source | Low; field/device run |
| A-16 Tags | `/admin/tags` | admin | `tags.tag.read` | none | none | **NOT COVERED** | none | Tag catalogue and membership (feeds A-10 targeting) | Rules-engine run |
| A-17 OT authorisations | `/admin/ot-authorisations` | admin | `attendance.ot_authorisation.manage` (U-152) | B09 opened it from the T-7 link, read-only; nothing saved (G-13 NOT REACHED) | none | **VISITED ONLY** | Form rendered with QA options. Evidence: `R01/screenshots/B09-A17-read-only-form.png` | **Creating an authorisation, attaching it to an OT item, and OT then being paid.** All OT in Run 01 was left unpaid | **Must be in Run 02** |
| A-18 External users and delegations | `/admin/external-users` | admin | `iam.external.read` | none | none | **NOT COVERED** | none | Client-rep invitations, re-verification, sponsor, termination; delegations (`A18/Delegations.tsx`) | Access-control / client-portal run |
| A-19 Queue SLAs and escalation | `/admin/queue-slas` | admin | `workflow.queue_sla.read` | none. Run 01 depended on `midnight_ph_choice` being `blocks_close=false` (QA-117) | none | **NOT COVERED** | none | Timeouts, escalation target, **which queue kinds block the close** | Rules/config run; Run 02: open it read-only to record which kinds block the close |
| A-20 Travel matrix | `/admin/travel-matrix` | admin | `attendance.travel_matrix.manage` | none | none | **NOT COVERED** | none | Site-pair minimum times feeding the geo-impossibility queue | Identity/device hygiene run (low) |

### 1.3 E: Employees and identity (10)
| Screen / Feature | Route | Module | Required Role/Permission | Run 01 Coverage | Verification Coverage | Overall Status | What Was Actually Tested | Missing Coverage | Recommended Next Action |
|---|---|---|---|---|---|---|---|---|---|
| E-1 Employee register | `/employee/list` | employee | `identity.person.read` (U-133, U-152) | B03 search for QA-E01, row navigation to E-2/E-3; U-152 no direct-create affordance | V1/V2: used as entry point to E-3 | **PARTIALLY EXERCISED** | Search by alias, row → file/contract navigation. Evidence: `R01/screenshots/B03-E01-normal-path-E1-search.png`, `R01/screenshots/B03-U152-person-creation-permission-probe.png` | Filters (site, type, status), job-number F3 search, status display | Run 02 incidental |
| E-2 Employee file | `/employee/file` | employee | `identity.person.read` (U-133) | C01 ticked SS enrolled ×4; wage was read-only (E2E-007) | V1 edited SS registered wage and enrolled-from ×4, with mandatory reason; audit rows = 4 | **PARTIALLY EXERCISED** | Only the «الضمان والامتثال» tab. Evidence: `R01/screenshots/C01-ss-enrolled-QA-E0*.png`, `V/screenshots/V1-E2E007-*.png`, `V/data/V1-E2E007-results.json`, `V/data/V1-E2E007-audit.txt` | Tabs «البيانات الأساسية» (hire date and other reason-gated edits), «قنوات الصرف والمالية» (needed for P-10), «معرّفات الأجهزة والبصمة», «الوثائق والتاغات», fingerprint exemption, masked-field behaviour | Run 02: enter disbursement channel data and one hire-date edit |
| E-3 Contracts | `/employee/contracts` | employee | `identity.contract.read` (U-133) | B04 created 4 شفتات contracts (unit defect E2E-006) | V1 inspected create/amend dialogs; V2/V3 amend attempts both **refused** (422 empty changes; 422 `pay_rate_kind_mismatch`, E2E-011) | **PARTIALLY EXERCISED** | Create: full, persisted, priced by payroll. Amend: refusal paths only. Evidence: `R01/screenshots/B04-contract-persisted-E01.png`, `R01/screenshots/B04-rate-unit-hourly.png`, `V/screenshots/V2-E2E006-amend-*.png`, `V/screenshots/V3-6b-amend-*.png` | **A successful amend** (successor row, payroll effect), end contract, concurrent contracts or dual pricing, overlap warnings, closed-month amend lock (E2E-013 masked) | **Must be in Run 02** (mid-month amend, and an end date) |
| E-4 Badge ID mapping | `/employee/id-mapping` | employee | `identity.unresolved_badge.read` (U-133) | B06 created badges 9101–9104 on QA-PHX-DEV-01 | none | **FULLY EXERCISED** | Create mapping; persisted; T-5 resolved 140/142 punches to people. Evidence: `R01/screenshots/B06-badge-mapping-form.png`, `R01/screenshots/B06-badge-persisted-E01.png`, `R01/data/B06-results.json`, `R01/data/B07-results.json` | Unresolved-badge list and resolution, validity-period close, auto-reprocess after mapping (PD-526) | Run 02: import one unmapped badge first, then map it |
| E-5 Duplicate merge | `/employee/duplicates` | employee | `identity.merge.read` | none. The 3 QA-E03 duplicate persons were left in place | none | **NOT COVERED** | none | Candidate pairs, preview, merge with reason | Identity hygiene run (the QA-E03 duplicates are a ready fixture) |
| E-6 Financial account | `/employee/financial-account` | employee | `identity.person.read` | none | none | **NOT COVERED** | none | Advances, trust balances, leave balances | Leave/advances run |
| E-7 Field onboarding | `/employee/field-onboarding` | employee | `identity.onboarding.read` (U-133) | B03: 4 persons, draft → documents → OCR review → submit → approve; E01 draft stranded (E2E-001) | V1: orphan resumed via «متابعة التعبئة»; new draft has `?draft=`, survives reload; duplicate-name probe (E2E-005 persists) | **FULLY EXERCISED** | Full touch onboarding with approval, persistence, downstream contracts. Evidence: `R01/screenshots/B03-QA-E0*-{capture-entry,draft-documents,ocr-reviewed,submit-review,approved}.png`, `R01/traces/B03-people-onboarding.zip`, `V/screenshots/V1-E2E001*.png` | HR reject / return-for-correction, duplicate-name disambiguation (E2E-005 open), national-ID path, approval by a second actor | Run 02: one reject-and-resubmit, and one person with a national ID |
| E-8 Mobilisation | `/employee/mobilization` | employee | `identity.mobilization.read` | none | none | **NOT COVERED** | none | Bulk mobilisation sheet | Field/offline run |
| E-9 Opening balances | `/employee/opening-balances` | employee | `payroll.opening_balance.manage` | none | none | **NOT APPLICABLE** (to a new customer with no carried balances) | none | Cut-over balances | Test in a migration/cut-over scenario, not lifecycle runs |
| E-10 End of service | `/employee/end-of-service` | employee | `payroll.eos.read` | none | none | **NOT COVERED** | none | EOS computation and settlement | Leave/EOS run (pairs with E-3 end-contract) |

### 1.4 R: Roster (11)
| Screen / Feature | Route | Module | Required Role/Permission | Run 01 Coverage | Verification Coverage | Overall Status | What Was Actually Tested | Missing Coverage | Recommended Next Action |
|---|---|---|---|---|---|---|---|---|---|
| R-1 Shift types | `/roster/shift-types` | roster | `rostering.shift_type.read` (U-152) | B05 created 4 shift types (12D, 12N, 06M, 06A) | none | **FULLY EXERCISED** | Create; persisted; المطلوب downstream matched source. Evidence: `R01/screenshots/B05-r01-shift-form.png`, `R01/screenshots/B05-r01-shift-types-persisted.png` | Edit or retire; the windows were QA-derived | none |
| R-2 Cycles | `/roster/cycles` | roster | `rostering.cycle.read` (U-152) | B05 created 3 cycles and generated July date-range patterns | V2: not used | **FULLY EXERCISED** | Cycle create, generation preview المطلوب 168/204/168. Evidence: `R01/screenshots/B05-r02-cycle-form.png`, `R01/screenshots/B05-r02-cycles-persisted.png`, `R01/screenshots/B05-r02-generation-preview.png` | Transition-day rule on a cycle, regenerating over an existing pattern | none |
| R-3 Patterns | `/roster/patterns` | roster | `rostering.pattern.read` (U-152) | Reached from R-2 «عرض الأنماط المولَّدة»; generated row checked after reload | none | **VISITED ONLY** | List read to confirm persistence (`R01/scripts/harness.mjs` B05) | Authored (manual) patterns (G-03), duplicate detector | Roster-change run |
| R-4 Yearly plan (Phosphate) | `/roster/yearly-plan` | roster | `rostering.pattern.read` | none | none | **NOT COVERED** | none | 403-day plan, monthly slice generation, boundary-day splits | Roster-change run (Phosphate-specific, so relevant) |
| R-5 Assignment timeline | `/roster/assignments` | roster | `rostering.assignment.read` (U-152) | B05 created 4 assignments from 1 July | V2 opened segment drawer: split/close disabled until a new date; nothing saved | **FULLY EXERCISED** | Create assignment; persisted; drove المطلوب and classification. Evidence: `R01/screenshots/B05-r05-assignment-form.png`, `R01/screenshots/B05-r05-assignments-persisted.png`, `V/screenshots/V2-reclass-R5-QA-E0*-drawer.png` | **Split or close a segment mid-month** (pattern change), conflict blocking | Run 02: one mid-month re-assignment |
| R-6 Roster flip | `/roster/flip` | roster | `rostering.flip.preview` | none | none | **NOT COVERED** | none | Preview of المطلوب and pay impact, days to reopen, apply | Roster-change run |
| R-7 المطلوب view | `/roster/matloub` | roster | `rostering.projection.read` (U-152) | B05 read المطلوب per alias | none | **FULLY EXERCISED** | 168/204/168/168 matched the source Roster rows. Evidence: `R01/screenshots/B05-r07-july-required-hours.png`, `R01/data/B05-results.json` | none significant (read-only screen) | Re-read in Run 02 |
| R-8 Special months | `/roster/special-months` | roster | `rostering.special_period.read` | none | none | **NOT COVERED** | none | Special month value or percentage, payroll and billing faces | Billing/roster run; Run 02 only if the month is a special month |
| R-9 Client roster declaration | `/roster/client-declaration` | roster | `rostering.declaration.read` | none | none | **NOT COVERED** | none | Import client D/N/OFF plan, map to patterns | Billing/roster run |
| R-10 Roster variance | `/roster/variance` | roster | `rostering.variance.read` | none | none | **NOT COVERED** | none | Declared vs actual coverage, priced | Billing/roster run |
| R-11 Transition days | `/roster/transition-days` | roster | `rostering.transition_day.read` | none | none | **NOT APPLICABLE** (read-only, populated only by an R-6 flip; Run 01 had none) | none | Transition rows after a flip | Cover inside the roster-change run with R-6 |

### 1.5 T: Attendance (15)
| Screen / Feature | Route | Module | Required Role/Permission | Run 01 Coverage | Verification Coverage | Overall Status | What Was Actually Tested | Missing Coverage | Recommended Next Action |
|---|---|---|---|---|---|---|---|---|---|
| T-1 Monthly grid | `/attendance/monthly-grid` | attendance | `attendance.attendance_record.manage` (U-152, U-133) | B08/B11: July coverage and totals viewed and reloaded | V1/V2: «صنِّف الآن» absent; locked for U-104; U-152 grid read | **PARTIALLY EXERCISED** | Read-only: coverage callout, grid, role lock. Evidence: `R01/screenshots/B08-T1-july-coverage.png`, `R01/screenshots/B11-T1-AC1-after-reload.png`, `V/screenshots/V2-reclass-T1-U152-grid.png`, `V/screenshots/V1-reclass-T1-permission-state.png` | **F2 manual attendance entry and edit with reason code**, manual-edit marker, closed-day lock (E2E-015) | **Must be in Run 02** (one manual correction through F2) |
| T-2 Daily sheet | `/attendance/daily-sheet` | attendance | `attendance.attendance_record.manage` (U-152) | B09 accepted QA-E03 out-of-roster days 13/14/27/28 Jul | V2: acceptances confirmed unchanged (SELECT) | **PARTIALLY EXERCISED** | Out-of-roster acceptance, persisted, flowed to rest hours (48.5) and rest premium. Evidence: `R01/screenshots/B09-T2-E03-out-of-roster-before.png`, `R01/screenshots/B09-T2-E03-out-of-roster-after-reload.png` | Suggested fill, exception edit, **supervisor signature**, reject out-of-roster | Run 02: exception edit and sign-off |
| T-3 Weekly sheet | `/attendance/weekly-sheet` | attendance | `attendance.attendance_record.manage` | none | none | **NOT COVERED** | none | Same as T-2 over a week | Field run (low) |
| T-4 Employee month | `/attendance/employee-month` | attendance | `attendance.attendance_record.read` (U-152, U-133, U-104) | B08/B11: per-alias month totals, compared with AC-1 | V1 stale totals; V2 after re-class matches AC-1 exactly; V3 closed-month drawer, no lock | **FULLY EXERCISED** | Totals for 4 aliases vs oracle, before and after the fix, with reload and SELECT. Evidence: `R01/screenshots/B11-T4-QA-E0*-after-reload.png`, `V/screenshots/V2-T4-after-reclass-QA-E0*.png`, `V/data/V2-T4-after-reclass.json`, `V/screenshots/V3-6d-t4-*.png` | Multi-contract split (cohort had one contract each), closed-day lock (E2E-015) | Run 02: an employee with two concurrent contracts |
| T-5 Import console | `/attendance/import` | attendance | `attendance.import.run` (U-152) | B07 XLSX upload → preview → confirm; duplicate re-upload warned and not confirmed | none | **FULLY EXERCISED** | 142 punches, 140 resolved; batch persisted; auto-classification followed. Evidence: `R01/screenshots/B07-xlsx-preview.png`, `R01/screenshots/B07-duplicate-preview.png`, `R01/screenshots/B07-import-batch-persisted.png`, `R01/data/B07-results.json` | «إعادة تشغيل الدفعة», «تنزيل تقرير التنظيف», CSV path, a second partial-overlap file | Run 02: download the cleaning report; import in two batches |
| T-15 Import templates | `/attendance/import-templates` | attendance | `attendance.import_template.read` | none (system BioTime template used) | none | **NOT COVERED** | none | Custom template, versions, mapping, sample download | Separate config run (medium) |
| T-6 Punch inspector | `/attendance/punch-inspector` | attendance | `attendance.punch.manage` (U-152) | B09 opened raw punches per alias/day and compared with source rows | none | **PARTIALLY EXERCISED** | Read raw punches for 4 alias-days. Evidence: `R01/screenshots/B09-T6-QA-E0*.png`, `R01/data/B09-results.json` | Pairing decisions, manual repair and who applied it | Run 02: one manual pairing fix (the QA-E02 orphan OUT is a natural candidate) |
| T-7 Review queues | `/attendance/queues` | attendance | `attendance.queue.manage` (U-152, U-133) | B09 listed 45 items; C04 set 22 OT items to `accepted_unauthorised` (one 409 `DatedRowStarted`) | V2 23 OT items accepted-unauthorised; V3 closed-month item offered live decisions (E2E-014) | **PARTIALLY EXERCISED** | Only 2 of ~20 queue kinds were present; one resolution type was used. Evidence: `R01/screenshots/B09-T7-*.png`, `R01/screenshots/C04-T7-OT-*.png`, `R01/data/C04-ot-resolution-results.json`, `V/screenshots/V2-T7-*.png`, `V/screenshots/V3-6c-t7-*.png` | «إرفاق تفويض», «تأجيل مع سبب», «تصعيد», **midnight/PH decision** (never submitted), unpaired, orphan, >20 h, ambiguous attribution, unknown badge, geo impossibility, SLA escalation | **Must be in Run 02** (authorise, defer, escalate; a midnight decision in a holiday month) |
| T-8 Adjustments and overrides | `/attendance/adjustments` | attendance | `attendance.adjustment.create` | none | none | **NOT COVERED** | none | From→to adjustment, reason code, cap check, actor | **Must be in Run 02** |
| T-9 Signed daily sheet | `/attendance/signed-sheet` | attendance | `attendance.signed_sheet.read` | none | none | **NOT COVERED** | none | Client-template sheet with two signatures | Field / client-portal run |
| T-10 Offline capture | `/attendance/offline-capture` | attendance | `attendance.attendance_record.manage` | none (B03 «capture control check» concerned E-7 capture, not T-10) | none | **NOT COVERED** | none | Offline day sheet, sign, sync replay | Field/offline run |
| T-11 Sync status | `/attendance/sync-status` | attendance | `attendance.sync_status.read` | none | none | **NOT COVERED** | none | Outbox depth, staleness, conflicts | Field/offline run |
| T-12 Device health | `/attendance/device-health` | attendance | `attendance.device_health.read` | none | none | **NOT COVERED** | none | Last pull, 24 h punches, silence alerts | Low |
| T-13 Roster mismatch | `/attendance/roster-mismatch` | attendance | `attendance.roster_mismatch.read` | none | none | **NOT COVERED** | none | Assigned vs declared vs actual, tolerance (PD-546 detector) | Roster-change run; Run 02: open it once for the month |
| T-14 Roster vs actual | `/attendance/roster-vs-actual` | attendance | `attendance.roster_mismatch.read` | none | none | **NOT COVERED** | none | Department and employee comparisons | Run 02: open it once (cheap cross-check against AC-1) |

### 1.6 P: Payroll (13)
| Screen / Feature | Route | Module | Required Role/Permission | Run 01 Coverage | Verification Coverage | Overall Status | What Was Actually Tested | Missing Coverage | Recommended Next Action |
|---|---|---|---|---|---|---|---|---|---|
| P-1 Cycle dashboard | `/payroll/cycle-dashboard` | payroll | `payroll.period.read` | none. The `/payroll/periods` hits in scripts are API waits, not this screen | none | **NOT COVERED** | none | Department × month status, blocking counts, target day | Run 02: use it as the month's control panel |
| P-2 Payroll run | `/payroll/run` | payroll | `payroll.run.compute` (U-104) | C01 ran audit, post_audit and payment; all halted (E2E-007) | V2 ran all 3 to completion; slips match the oracle; V3: a new run on the closed month was refused 409 `PeriodClosed` | **FULLY EXERCISED** | Compute 3 versions, halted surfacing, completed results, post-close refusal. Evidence: `R01/screenshots/C01-*-results.png`, `R01/data/C01-results.json`, `V/screenshots/V2-payroll-*-results.png`, `V/data/V2-expected-vs-observed.json`, `V/screenshots/V3-6a-p2-*.png` | Error list for missing rule or continuity break, the 3-month picker window (G-19) | Re-run in Run 02 |
| P-3 Version diff | `/payroll/version-diff` | payroll | `payroll.run.read` | none (several versions existed but were never compared) | none | **NOT COVERED** | none | Per-employee and per-line diff across versions, with reasons | **Run 02** (cheap; versions already exist naturally) |
| P-4 Payslip | `/payroll/payslip` | payroll | `payroll.payslip.read` (U-104) | C02 all 4 slips and every «لماذا هذا الرقم؟» trace rendered (halted previews) | V2 correct slip found only by tab index; default view stale and summed (E2E-010); V3 override buttons enabled on the frozen slip (E2E-016) | **PARTIALLY EXERCISED** | Line review and traces: full. Overrides: never submitted. Evidence: `R01/screenshots/C02-P4-QA-E0*-basic-trace.png`, `R01/data/C02-results.json`, `V/screenshots/V2-payslip-*.png`, `V/screenshots/V3-p4-*.png`, `V/screenshots/V3-6e-p4-*.png` | **Line override propose → approve → apply** (pre-close), version selection, allowances and advance-balance lines | **Must be in Run 02** |
| P-5 Leave | `/payroll/leave` | payroll | `payroll.leave.read` | none | none | **NOT COVERED** | none | Request, approve, balance cap, pay effect | Leave/advances run (or Run 02 if the cohort has leave) |
| P-6 Advances | `/payroll/advances` | payroll | `payroll.advance.read` | none | none | **NOT COVERED** | none | Request, review, approve, instalments, deduction on payslip | Leave/advances run |
| P-7 Settlements (فروقات) | `/payroll/settlements` | payroll | `payroll.settlement_component.write` (U-104) | none | V3 opened the new-component dialog; default target period 2026-09; nothing created | **VISITED ONLY** | Dialog defaults observed. Evidence: `V/screenshots/V3-6f-p7-list.png`, `V/screenshots/V3-6f-p7-new-dialog.png` | **Create a correction for a closed month and see it land in the next month's payroll** | **Must be in Run 02** (the post-close path) |
| P-8 Social security | `/payroll/social-security` | payroll | `payroll.ss.read` | none | none | **NOT COVERED** | none | Aggregated days, coverage base, pot-vs-wage warning, overrides | Run 02: open it after the payment run (SS was the Run 01 blocker) |
| P-9 Free-date cycle | `/payroll/free-date-cycle` | payroll | `payroll.cycle.read` | none | none | **NOT APPLICABLE** (the cohort is on the calendar-month cycle) | none | All | Only for a free-date population |
| P-10 Disbursement | `/payroll/disbursement` | payroll | `disbursement.instruction.read` | none | none | **NOT COVERED** | none | Payment instructions by channel, required-field validation, payment file export | **Run 02** (the natural step after close) |
| P-11 Close | `/payroll/close` | payroll | `payroll.period.read` (U-104 propose, U-133 approve, U-152 overrides) | C04: 4 blocker overrides (U-152), proposal accepted, approval refused 409 `no_payment_run` | V1 readiness wording; V3 readiness, propose → self-approval 403 → U-133 approve → `closed`, snapshot frozen | **FULLY EXERCISED** | Readiness, override, propose, approve, SoD refusal, snapshot freeze, DB check. Evidence: `R01/screenshots/C04-P11-*.png`, `R01/data/C04-p11-overrides.json`, `R01/screenshots/C04R-U133-*.png`, `V/screenshots/V3-close-*.png`, `V/screenshots/V3-p11-readiness-*.png`, `V/data/V3-close-db-verification.txt` | **Reopen with reason**, withdraw proposal (not in tested build; E2E-009), department-specific close policy, target-day alert | **Must be in Run 02** (propose → withdraw → re-propose → approve; reopen in a focused run) |
| P-12 Settlement assembly | `/payroll/settlement-assembly` | payroll | `payroll.settlement.read` | none (E2E-010's P-12 claim is from code) | none | **NOT COVERED** | none | One settlement per person across contracts and halves, one TRUNC, one instruction | Run 02 if a multi-contract employee is included |
| P-13 Transfers | `/payroll/transfers` | payroll | `payroll.transfer.write` | none | none | **NOT COVERED** | none | «نقل» / «على راتبه» transfers | Leave/advances run |

### 1.7 B: Billing (7)
Run 01 was payroll-only by design (`REPORT.md` §8). None of these screens appears in any script.

| Screen / Feature | Route | Module | Required Role/Permission | Run 01 Coverage | Verification Coverage | Overall Status | What Was Actually Tested | Missing Coverage | Recommended Next Action |
|---|---|---|---|---|---|---|---|---|---|
| B-1 Billing lines | `/billing/lines` | billing | `billing.billing_line.read` | none | none | **NOT COVERED** | none | All | Billing run |
| B-2 Invoice builder | `/billing/invoice-builder` | billing | `billing.invoice.manage` | none | none | **NOT COVERED** | none | All | Billing run |
| B-3 Non-labour catalogue | `/billing/non-labor` | billing | `billing.non_labor_item.manage` | none | none | **NOT COVERED** | none | All | Billing run |
| B-4 Profitability | `/billing/profitability` | billing | `billing.profitability.read` | none | none | **NOT COVERED** | none | All | Billing run |
| B-5 Billing sheet | `/billing/sheet` | billing | `billing.billing_sheet.read` | none | none | **NOT COVERED** | none | All (includes the PD-543 classification gate) | Billing run |
| B-6 Credit notes | `/billing/credit-notes` | billing | `billing.credit_note.manage` | none | none | **NOT COVERED** | none | All | Billing run |
| B-7 Quotations | `/billing/quotations` | billing | `billing.quotation.view` | none | none | **NOT COVERED** | none | All | Billing run |

### 1.8 Portals, notifications and reports (8)
| Screen / Feature | Route | Module | Required Role/Permission | Run 01 Coverage | Verification Coverage | Overall Status | What Was Actually Tested | Missing Coverage | Recommended Next Action |
|---|---|---|---|---|---|---|---|---|---|
| C-1 Client portal, daily | `/portal/client-daily` | portal | `portals.client.view` | none | none | **NOT COVERED** | none | Client approve/reject with reason, «اعتماد الكل عدا المؤشَّر» | Approval-chain and client-portal run |
| C-2 Client portal, monthly | `/portal/client-monthly` | portal | `portals.client.view` | none | none | **NOT COVERED** | none | Same, monthly | Approval-chain and client-portal run |
| S-1 Employee portal | `/portal/employee` | portal | `workflow.employee.view` | none. E2E-010's portal impact is code-inferred, not observed | none | **NOT COVERED** | none | Own data, attendance, payslip (E2E-010 «الصافي المجمَّع»), advance balance, leave request | Run 02: log in as one cohort employee after close |
| N-1 Notifications | `/portal/notifications` | portal | `workflow.notification.read` | B03 opened it once to look for a QA-E01 draft mention | none | **VISITED ONLY** | Page opened. Evidence: `R01/screenshots/B03-E01-normal-path-notifications.png` | Close-state-change, approval, rejection and escalation notifications actually arriving | Run 02: check N-1 after propose and after approve |
| RP-1 Report designer | `/reports/designer` | portal | `reporting.report_definition.manage` | none | none | **NOT COVERED** | none | All | Low / later |
| RP-2 Report runner | `/reports/runner` | portal | `reporting.report.run` | none | none | **NOT COVERED** | none | Run, schedule, Excel/PDF export | Low / later |
| RP-3 Exceptions log | `/reports/exceptions` | portal | `reporting.exception.read` | none | none | **NOT COVERED** | none | Deviations with actor and reason | Run 02: open it after overrides (cheap) |
| RP-4 Audit explorer | `/reports/audit` | portal | `audit.audit_event.read` | none. Audit rows were checked by SQL only (`V/data/V1-E2E007-audit.txt`) | none | **NOT COVERED** | none | Entity timeline, before/after, reason, actor | Run 02: confirm one E-2 edit and one override in the UI |

---

## 2. Feature-level coverage (72 rows)
These rows split screens that hold several distinct business flows, plus the cross-cutting controls. The screen-level rows above are unaffected.

| # | Feature | Screen(s) | Run 01 | Verification | Overall Status | Evidence / note |
|---|---|---|---|---|---|---|
| F-01 | Create client and commercial contract | A-1 | ✓ | none | **FULLY EXERCISED** | `R01/screenshots/B02-client-contract-persisted.png` |
| F-02 | Duplicate client-code validation | A-1 | 500 (E2E-003) | 409 + field message | **FULLY EXERCISED** | `V/screenshots/V1-E2E003-after-submit.png` |
| F-03 | Edit or date commercial terms (price list, invoice template, holiday recognition, special-month face) | A-1 | none | none | **NOT COVERED** | none |
| F-04 | Create site and department | A-2 | ✓ | none | **FULLY EXERCISED** | `R01/screenshots/B02-site-department-persisted.png` |
| F-05 | Choose site profile at creation / change it on an existing site | A-2, A-11 | observed only | none | **VISITED ONLY** | `R01/data/C03-site-profile-ui.json`. The QA site has `profile_id NULL` |
| F-06 | Department open/close dates, out-of-contract flag, price override | A-2 | none | none | **NOT COVERED** | none |
| F-07 | Rule-set version diff, dry-run and activation | A-9 | none | none | **NOT COVERED** | Rules read by SQL only |
| F-08 | Rules editor: create or edit a rule (targeting, priority, parameters) | A-10 | none | none | **NOT COVERED** | No script reaches `/admin/rule-editor` |
| F-09 | Clone or edit a site profile and apply it to a site | A-11 | disabled control seen | none | **VISITED ONLY** | `R01/screenshots/C03-A11-apply-to-site-disabled.png` |
| F-10 | Roles, data scope and field-visibility grants | A-13 | none | none | **NOT COVERED** | none |
| F-11 | Create or invite a user → accept invitation → first login | A-13, A-18, AcceptInvitation | none | none | **NOT COVERED** | Accounts were seed |
| F-12 | Close-policy configuration (proposer/approver roles) | none: `useUpdateClosePolicy` in `app/src/api/close.ts` has **no page consumer** | none | none | **NOT COVERED** (no UI found) | Policy read by SQL: `R01/scripts/C04-close-policy.sql` |
| F-13 | Close-policy enforcement (non-approver disabled, proposer ≠ approver) | P-11 | U-152 approve disabled | U-104 self-approve 403; U-133 approve 200 | **FULLY EXERCISED** (default policy only) | `R01/screenshots/C04-P11-U152-approval-disabled-control.png`, `V/data/V3-close-results.json` |
| F-14 | OT-authorisation policy and gate date configuration | A-10 (rule), gate: no UI found | none | none | **NOT COVERED** | Seed `ot_authorization=required`, gate 2026-01-01 (`scope-and-environment.md`) |
| F-15 | Queue kind SLA and `blocks_close` configuration | A-19 | none | none | **NOT COVERED** | Run 01 relied on `midnight_ph_choice` not blocking |
| F-16 | Holiday calendar maintenance and per-client recognition | A-8 | none | none | **NOT COVERED** | Seed calendar; no holiday in July |
| F-17 | E-7 draft → documents → OCR → submit → HR approve | E-7 | ✓ ×4 | none | **FULLY EXERCISED** | `R01/screenshots/B03-QA-E0*-approved.png` |
| F-18 | E-7 resume an in-progress draft after reload | E-7 | failed (E2E-001) | ✓ | **FULLY EXERCISED** | `V/screenshots/V1-E2E001*.png` |
| F-19 | E-7 duplicate-name disambiguation | E-7 | no cue | still no cue (E2E-005) | **PARTIALLY EXERCISED** | `V/data/V1-E2E005-results.json` |
| F-20 | E-7 HR reject / return for correction | E-7 | none | none | **NOT COVERED** | none |
| F-21 | E-2 SS enrolment toggle | E-2 | ✓ ×4 | none | **FULLY EXERCISED** | `R01/screenshots/C01-ss-enrolled-QA-E0*.png` |
| F-22 | E-2 SS registered wage and enrolled-from, with mandatory reason | E-2 | no UI (E2E-007) | ✓ ×4 + audit rows | **FULLY EXERCISED** | `V/data/V1-E2E007-results.json` |
| F-23 | E-2 basic data (hire date), disbursement channels, device IDs, documents and tags, fingerprint exemption | E-2 | none | none | **NOT COVERED** | none |
| F-24 | E-3 create contract | E-3 | ✓ ×4 | dialog inspected | **FULLY EXERCISED** | `R01/data/B04-final-readonly-verification.txt` |
| F-25 | E-3 amend (dated successor) | E-3 | none | 2 attempts, both 422 | **PARTIALLY EXERCISED** (refusals only) | `V/data/V2-E2E006-amend-results.json`, `V/data/V3-postclose-results.json` |
| F-26 | E-3 end contract | E-3 | none | none | **NOT COVERED** | none |
| F-27 | E-3 concurrent contracts, dual pricing, overlap warnings | E-3 | none | none | **NOT COVERED** | Every alias had one contract |
| F-28 | E-4 create badge mapping | E-4 | ✓ ×4 | none | **FULLY EXERCISED** | `R01/data/B06-results.json` |
| F-29 | E-4 resolve an unresolved badge (and the auto-reprocess) | E-4 | none | none | **NOT COVERED** | none |
| F-30 | R-2 cycle definition | R-2 | ✓ ×3 | none | **FULLY EXERCISED** | `R01/screenshots/B05-r02-cycles-persisted.png` |
| F-31 | R-2 generate a date-range pattern | R-2 | ✓ ×3 | none | **FULLY EXERCISED** | `R01/screenshots/B05-r02-generation-preview.png` |
| F-32 | R-3 authored pattern / duplicate detector | R-3 | none | none | **NOT COVERED** | G-03 NOT REACHED |
| F-33 | R-5 create assignment | R-5 | ✓ ×4 | none | **FULLY EXERCISED** | `R01/screenshots/B05-r05-assignments-persisted.png` |
| F-34 | R-5 split or close a segment mid-month | R-5 | none | drawer opened, disabled, nothing saved | **VISITED ONLY** | `V/data/V2-reclass-probe-results.json` |
| F-35 | R-6 flip with preview and apply | R-6 | none | none | **NOT COVERED** | none |
| F-36 | T-5 upload, preview and confirm | T-5 | ✓ | none | **FULLY EXERCISED** | `R01/data/B07-results.json` |
| F-37 | T-5 duplicate-file refusal | T-5 | ✓ | none | **FULLY EXERCISED** | `R01/screenshots/B07-duplicate-preview.png` |
| F-38 | T-5 re-run batch / cleaning report download | T-5 | none | none | **NOT COVERED** | none |
| F-39 | Automatic classification after import, read in T-1/T-4 | T-1, T-4 | ✓ (buckets wrong, E2E-004) | ✓ matches AC-1 | **FULLY EXERCISED** | `R01/data/B08-results.json`, `V/data/V2-T4-after-reclass.json` |
| F-40 | A user-triggered re-classification | T-1/T-4 «صنِّف الآن» | none | control absent; re-class happened only as a P-2 side effect | **VISITED ONLY** | `V/data/V1-reclass-probe-results.json` |
| F-41 | T-1 F2 manual attendance entry or edit with reason | T-1 | none | none | **NOT COVERED** | none |
| F-42 | T-2 out-of-roster acceptance | T-2 | ✓ 4 days | re-confirmed by SELECT | **FULLY EXERCISED** | `R01/screenshots/B09-T2-E03-out-of-roster-after-reload.png` |
| F-43 | T-2 exception edit and supervisor signature | T-2 | none | none | **NOT COVERED** | none |
| F-44 | T-8 attendance adjustment or override (reason, cap, actor) | T-8 | none | none | **NOT COVERED** | none |
| F-45 | T-6 raw punch inspection | T-6 | ✓ 4 alias-days | none | **PARTIALLY EXERCISED** | `R01/screenshots/B09-T6-QA-E0*.png` |
| F-46 | T-6 manual pairing or repair | T-6 | none | none | **NOT COVERED** | none |
| F-47 | T-7 unauthorised OT → `accepted_unauthorised` | T-7 | ✓ 22 | ✓ 23 | **FULLY EXERCISED** | `R01/data/C04-ot-resolution-results.json`, `V/data/V2-T7-dispositions-results.json` |
| F-48 | T-7 «إرفاق تفويض» → A-17 authorisation → OT paid on the payslip | T-7, A-17, P-4 | none | none | **NOT COVERED** | G-13 NOT REACHED |
| F-49 | T-7 defer with reason / escalate | T-7 | none | none | **NOT COVERED** | Actions listed in `R01/journey-log.md` 23:30:32; none chosen |
| F-50 | T-7 midnight/PH choice decision | T-7 | detail opened | detail opened | **VISITED ONLY** | `R01/screenshots/B09-T7-midnight-choice-open.png`, `V/screenshots/V3-6c-t7-*.png` |
| F-51 | T-7 other queue kinds (unpaired, orphan, >20 h, ambiguous attribution, unknown badge, geo impossibility, cross-sheet duplicate) | T-7 | none present | none present | **NOT COVERED** | Only 2 kinds appeared |
| F-52 | P-2 compute audit, post_audit and payment | P-2 | ✓ (halted) | ✓ completed | **FULLY EXERCISED** | `V/data/V2-payroll-results.json` |
| F-53 | P-2 halted-slip surfacing | P-2, P-11 | ✓ 12 halted | readiness wording ✓ | **FULLY EXERCISED** | `R01/data/C01-results.json`, `V/data/V1-E2E008-results.json` |
| F-54 | P-3 compare run versions | P-3 | none | none | **NOT COVERED** | none |
| F-55 | P-4 lines and «لماذا هذا الرقم؟» traces | P-4 | ✓ | ✓ vs oracle | **FULLY EXERCISED** | `R01/data/C02-results.json`, `V/data/V2-payslips-results.json` |
| F-56 | P-4 selecting the right version / summed net | P-4 | none | defect found (E2E-010) | **PARTIALLY EXERCISED** | `V/data/V3-p4-before-close-results.json` |
| F-57 | P-4 line override propose → approve → apply | P-4 | none | buttons seen enabled on frozen slip only | **VISITED ONLY** | `V/screenshots/V3-6e-p4-override-modal-open.png` |
| F-58 | P-11 readiness checklist | P-11 | ✓ (misleading, E2E-008) | ✓ | **FULLY EXERCISED** | `V/data/V3-p11-readiness-results.json` |
| F-59 | P-11 blocker override with note | P-11 | ✓ 4 (U-152) | none | **FULLY EXERCISED** | `R01/data/C04-p11-overrides.json`, `R01/data/C04-db-verification.json` |
| F-60 | P-11 propose close | P-11 | ✓ | ✓ | **FULLY EXERCISED** | `V/screenshots/V3-close-U104-after-proposal.png` |
| F-61 | P-11 approve close → snapshot frozen | P-11 | 409 (E2E-007) | ✓ closed, frozen | **FULLY EXERCISED** | `V/data/V3-close-db-verification.txt` |
| F-62 | P-11 reopen with reason | P-11 | none | none | **NOT COVERED** | none |
| F-63 | P-11 withdraw a proposal | P-11 | none (did not exist; E2E-009) | none | **NOT COVERED** | Uncommitted work in the live tree only |
| F-64 | Post-close: new payroll run refused | P-2 | none | ✓ 409 `PeriodClosed` | **FULLY EXERCISED** | `V/screenshots/V3-6a-p2-after-run-attempt.png` |
| F-65 | Post-close: contract amend dated inside a closed month | E-3 | none | masked by shape refusal (E2E-013) | **PARTIALLY EXERCISED** | `V/data/V3-postclose-results.json` |
| F-66 | Post-close: T-7 decisions locked | T-7 | none | controls seen live, not submitted (E2E-014) | **VISITED ONLY** | `V/screenshots/V3-6c-t7-detail.png` |
| F-67 | Post-close: T-1/T-4 lock shown | T-1, T-4 | none | no lock rendered (E2E-015) | **VISITED ONLY** | `V/screenshots/V3-6d-t4-drawer.png` |
| F-68 | Post-close: P-4 override refused | P-4 | none | buttons enabled, not submitted (E2E-016) | **VISITED ONLY** | `V/screenshots/V3-6e-p4-frozen-slip.png` |
| F-69 | Post-close: فروقات via P-7 landing in the next month's payroll | P-7, P-2, P-4 | none | dialog only | **VISITED ONLY** | `V/screenshots/V3-6f-p7-new-dialog.png` |
| F-70 | Role-based sidebar gating | shell | 4 roles, link counts; U-104's expected-route list was empty | none | **PARTIALLY EXERCISED** | `R01/data/B01-login-results.json`. No per-screen expected-vs-actual matrix |
| F-71 | Server-side refusals for the wrong role | P-11, T-1, P-4 | U-104 override disabled | U-104 T-1 locked, self-approve 403 | **PARTIALLY EXERCISED** | `R01/data/C04-p11-U104-override-permission.json`, `V/data/V3-close-results.json` |
| F-72 | Project-manager data scope (U-140) | A-1, A-2 | sees all clients (E2E-002, requirements question) | none | **PARTIALLY EXERCISED** | `R01/data/B10-results.json` |

---

## 3. Totals

### Screens (87 = 84 registry + login, invitation, landing)
| Level | Count | Screens |
|---|---:|---|
| FULLY EXERCISED | **15** | Login, A-1, A-2, A-5, A-15, E-4, E-7, R-1, R-2, R-5, R-7, T-4, T-5, P-2, P-11 |
| PARTIALLY EXERCISED | **8** | E-1, E-2, E-3, T-1, T-2, T-6, T-7, P-4 |
| VISITED ONLY | **6** | Home, A-11, A-17, R-3, P-7, N-1 |
| NOT COVERED | **55** | AcceptInvitation; A-3, A-4, A-6, A-7, A-8, A-9, A-10, A-12, A-13, A-14, A-16, A-18, A-19, A-20; E-5, E-6, E-8, E-10; R-4, R-6, R-8, R-9, R-10; T-3, T-8, T-9, T-10, T-11, T-12, T-13, T-14, T-15; P-1, P-3, P-5, P-6, P-8, P-10, P-12, P-13; B-1…B-7; C-1, C-2, S-1, RP-1…RP-4 |
| NOT APPLICABLE | **3** | E-9, R-11, P-9 |

By registry module (84), counted as FULLY / PARTIALLY / VISITED ONLY / NOT COVERED / NOT APPLICABLE:

| Module | Screens | F | P | V | NC | NA |
|---|---:|---:|---:|---:|---:|---:|
| A admin | 20 | 4 | 0 | 2 | 14 | 0 |
| E employee | 10 | 2 | 3 | 0 | 4 | 1 |
| R roster | 11 | 4 | 0 | 1 | 5 | 1 |
| T attendance | 15 | 2 | 4 | 0 | 9 | 0 |
| P payroll | 13 | 2 | 1 | 1 | 8 | 1 |
| B billing | 7 | 0 | 0 | 0 | 7 | 0 |
| C/S/N/RP portal | 8 | 0 | 0 | 1 | 7 | 0 |

**Only 29 of 87 screens (33%) were opened at all.** Only 6 of the 20 admin/configuration screens were opened. Of the eight rules-engine and governance screens (A-9, A-10, A-11, A-12, A-13, A-14, A-16, A-19), only A-11 was opened, and only read-only.

### Features (72)
| Level | Count |
|---|---:|
| FULLY EXERCISED | 26 |
| PARTIALLY EXERCISED | 8 |
| VISITED ONLY | 10 |
| NOT COVERED | 28 |
| NOT APPLICABLE | 0 |

---

## Important uncovered screens/features
Ranking criteria, in order: (1) business criticality, (2) payroll/attendance/security risk, (3) configuration used by many downstream modules, (4) Run 01 depended on it without testing its UI, (5) hard to reach in the normal lifecycle.

| Rank | Screen / feature | Why it matters | Run 01 dependency |
|---|---|---|---|
| 1 | **A-10 Rules editor + A-9 rule-set activation** (F-07, F-08) | Every classification and pay number comes from rules. A wrong edit or activation silently changes every department's payroll. Global config; hard to reach in a lifecycle. | **Yes, fully.** OT `required`, rest ×1.5, midnight_ph, rounding, SS and tax rules were all seed values read by SQL. The Rules Editor was **never opened**; no script navigates to `/admin/rule-editor` or `/admin/rule-sets`. |
| 2 | **A-13 users/roles/permissions + AcceptInvitation + A-18** (F-10, F-11) | Security boundary. Grants decide who can override blockers, approve closes and see masked SS/bank fields. | **Yes.** Segregation of duties (U-104 → U-133) and U-152's override rights all came from seeded grants. |
| 3 | **A-8 Holiday calendar** (F-16) + a holiday-in-month payroll | Holiday premium, PH multiplier, midnight/PH split (the E2E-004 fix now depends on holiday boundaries) and per-client recognition. | **Yes.** The whole AC-1 result rests on "no July holiday". The fixed midnight split has **never been exercised on a real holiday.** |
| 4 | **A-17 OT authorisation → paid OT** (F-48) + OT gate config (F-14) | OT is the biggest pay swing (Run 01: 6 h and 13 h paid by the customer but unpaid by Tajwal). The paid-OT path has never been seen end-to-end. | **Yes.** All 45 OT items were left unpaid. |
| 5 | **T-8 adjustments + T-1 F2 manual entry + T-6 repair** (F-41, F-44, F-46) | Manual attendance correction is daily supervisor work and feeds payroll directly (reason codes, caps, actor audit). | Indirect: T-1 was used read-only only. |
| 6 | **P-11 reopen, withdraw and close-policy config** (F-12, F-62, F-63) | Reopen/withdraw are the only recovery paths from a wrong close. E2E-009 needed a DB write because no exit existed. Close policy has **no UI at all** (`useUpdateClosePolicy` is unused). | **Yes.** The proposer/approver split came from a seeded policy. |
| 7 | **Post-close controls** (F-65…F-69) and **P-7 فروقات → next month** | After close, the only legitimate correction path is فروقات. Four control gaps (E2E-013…016) were found by looking, not by submitting. | Run 01 never closed; the verification only looked. |
| 8 | **A-11 site profile / A-2 profile on existing site** (F-05, F-09) | Chooses rest and PH multipliers per site. It is the reason for the E03 rest ×1.5 vs ×1.25 difference. | **Yes** (CONFIG gap in `REPORT.md` §4). |
| 9 | **A-19 queue SLA / `blocks_close`** (F-15) and **A-12 completeness** | Decide which review items and config gaps block every close. Global. | **Yes.** QA-117 relied on `midnight_ph_choice` not blocking. |
| 10 | **E-3 successful amend / end contract** (F-25, F-26) | Rate changes and terminations are monthly events. Amend has only ever been seen refused, and the closed-month check is missing (E2E-013). | Partly (E2E-011 blocks legacy rows). |
| 11 | **R-6 flip, R-5 split, R-4 yearly plan** (F-34, F-35) | Mid-month roster changes change المطلوب and therefore pay. R-4 is Phosphate's own planning tool. | No, but high pay impact. |
| 12 | **P-10 disbursement + E-2 disbursement channels** | Payment file export is the business outcome of the close. | Not reached. |
| 13 | **A-14 approval chains + C-1/C-2 client portal** | Client approval can gate billing and attendance acceptance. | Not reached (G-17/G-18). |
| 14 | **P-3 version diff, P-8 SS, P-1 dashboard, RP-4 audit, S-1 employee portal** | Cheap read screens that would have exposed E2E-010 (S-1) and the SS problem (P-8) earlier. | Data existed; screens never opened. |
| 15 | **E-5 duplicate merge** | Identity integrity. Run 01 created 3 QA-E03 duplicate persons that nothing cleaned up. | Fixture exists. |

---

## Run 02 recommendations

### Must include in Run 02
These belong naturally in a new customer's month-end lifecycle and should be scheduled on purpose, not left to chance. The first recommendation shapes the rest: **pick a source month that contains a recognised holiday** (the seed calendar has 26 Aug, المولد النبوي) and **at least one employee with authorised OT**.

1. **A-2 + A-11:** create the site **with the correct site profile** and verify the rest/PH multiplier on the payslip.
2. **A-8:** open the calendar, confirm (or add) the in-month holiday, then verify holiday hours in T-4 and the holiday premium in P-4. Include one overnight shift crossing into the holiday, which exercises the post-E2E-004 split for real.
3. **E-7:** one HR **reject → correct → resubmit**, and one person with a national ID.
4. **E-2:** fill SS wage and enrolled-from at onboarding time (not as a repair), plus **disbursement channel** data (needed by P-10) and one reason-gated hire-date edit.
5. **E-3:** a **successful mid-month amend** (rate change) on a shape-valid contract, and one **end date**. Verify the successor row and the split pricing in payroll. Include one employee with **two concurrent contracts** (it also covers T-4 split and P-12).
6. **E-4:** import one unmapped badge first, **resolve it in E-4**, and confirm the auto-reprocess.
7. **R-5:** one **mid-month segment split** (pattern change), with المطلوب re-checked in R-7.
8. **T-5:** download the cleaning report; import in two batches.
9. **T-1 F2 / T-8 / T-6:** one manual attendance correction with a reason code, one adjustment through T-8 (cap check), and one pairing repair in T-6. Verify each in T-4 and on the payslip.
10. **T-2:** exception edit and **supervisor signature**.
11. **T-7 + A-17:** **attach an authorisation** (create it in A-17) so some OT is **paid**; **defer** one item with a reason; **escalate** one; **decide** a midnight/PH choice on the holiday crossing.
12. **P-1:** use it as the month's control panel.
13. **P-2 → P-3:** run audit/post_audit/payment and **compare versions in P-3**.
14. **P-4:** verify E2E-010 fixed, then one **line override propose → approve → apply** before close. **P-8:** read after the payment run.
15. **P-11:** readiness → propose → **withdraw** (if the uncommitted withdraw work has landed) → re-propose → approve. Check N-1 after each state change.
16. **After close:** P-2 refusal; E-3 amend inside the closed month (E2E-013); T-7/T-4/P-4 lock attempts (**submitted**, not just looked at, if the owner agrees that the refusal is the expected outcome); then **P-7 فروقات** for the closed month and verify it **lands in the next month's P-2/P-4**.
17. **P-10:** generate payment instructions and export the file for the closed month.
18. **RP-4 / RP-3:** confirm the E-2 edit, one T-8 adjustment and one P-4 override appear with actor and reason. **S-1:** log in as one cohort employee and read the payslip.
19. **A-12, A-19, T-13, T-14:** open each once before the close and record what they show (read-only, cheap cross-checks).

### Separate focused QA run
These should not be forced into Run 02. Each needs its own fixture and a controlled change-and-observe design.

| Focused run | Screens / features | Why separate |
|---|---|---|
| **Rules engine and configuration** (highest priority) | A-9, A-10, A-11, A-12, A-16, F-14 (OT gate), A-19 | Change a rule (for example the rest multiplier or OT mode) through the editor, dry-run it, activate it, and prove the classification and payroll change (and that other departments do not). Needs a before/after oracle; would contaminate the lifecycle run. |
| **Access control and security** | A-13, A-18, AcceptInvitation, F-70/F-71 as a full per-role × per-screen matrix, masked fields, U-140 scope (E2E-002) | Needs purpose-built users and negative probes on every write endpoint. |
| **Close recovery and governance** | P-11 reopen with reason, withdraw, department-specific close policy (config has **no UI**, which is a gap to raise), E2E-009 path, P-7 after reopen | Reopening a closed month is destructive to the lifecycle state. |
| **Approval chains and client portal** | A-14, C-1, C-2, T-9, A-18 delegations, N-1 escalations | Needs an external client user and chain configuration. |
| **Billing** | A-3, A-4, F-03, B-1…B-7, R-8, R-9, R-10 | Run 01 scope excluded it; needs price lists and a work package. |
| **Roster change** | R-3 authored patterns, R-4 yearly plan, R-6 flip, R-11, T-13 | A flip mid-period reopens days and changes pay; isolate it. |
| **Leave, advances and end of service** | A-7, P-5, P-6, E-6, E-10, P-12, P-13, E-3 end contract with EOS | The Run 01 cohort had none of these. |
| **Field / offline** | E-7 on touch, E-8, T-3, T-10, T-11, T-12 | Device and offline behaviour. |
| **Identity hygiene** | E-5 merge (the QA-E03 duplicates are ready), E2E-005, A-20, T-15 custom template | Low lifecycle coupling. |

### Low priority / later
- **RP-1, RP-2:** the report designer and runner; informational.
- **A-6 lookups and A-16 tags:** edits are rare. Run 02 only needs the seeded reason codes to exist.
- **T-12 device health, T-11 sync status:** monitoring.
- **Home, the N-1 inbox as a page, E-1 filters:** navigation.
- **Not applicable to a new calendar-month customer:** E-9 opening balances, P-9 free-date cycle, and R-11 (which comes with R-6).

---

## Notes and limits of this inventory
- Coverage was read from the recorded artifacts. Traces were **not** unzipped; the classification relies on the scripts, journey logs, result JSON and screenshot names, which agree with each other. If a trace shows extra navigation, it could only raise a NOT COVERED screen to VISITED ONLY.
- Two claims in the prior reports are code-inferred rather than UI-observed, and are marked that way above:
  - the S-1/P-12 impact of E2E-010
  - the halted-slip label in E2E-008
- G-19 is time-bound: P-2's 3-month picker drops July on 1 Oct 2026, so any Run 02 step that needs July in P-2 must run before then.
