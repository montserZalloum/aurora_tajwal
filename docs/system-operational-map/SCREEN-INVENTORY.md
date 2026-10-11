# SCREEN-INVENTORY — Tajwal operational screen map

**Commit:** `cc909cb0` (detached worktree, branch `issues/gaps-merge`; `git rev-parse HEAD` = `cc909cb0cfcb9f919de522665ff8967b2ae90e06`), 28 Sep 2026.
**Source of truth:** the tree at this commit. Where a lane report and the code disagree, code wins; where lanes disagree and source cannot resolve it, both are recorded and marked `UNRESOLVED`.
**Inputs synthesised:** `docs/system-operational-map/_work/L1-platform-admin.md`, `L2-workforce-roster.md`, `L3-attendance-classification.md`, `L4-payroll-billing-close.md`, `L5-evidence-coverage.md` (§2), and `VERIFIER-NOTES.md` (all corrections applied; V-L3-1 governs the T-5 unknown-serial statement). Every claim below carries the lane's or the source's citation.

> **Screen count.** The registry at this commit declares **85** screens: A 21 + E 10 + R 11 + T 15 + P 13 + B 7 + C 2 + S 1 + N 1 + RP 4 (`app/src/nav/screens.ts:66-173`). R-12 «استثناء تغطية مؤقت» (PD-579) exists only on branch `issues/coverage-exception` (`b6f10c8d`) and is **not** in the registry (L2 §2.23). This inventory covers the 85 registered screens, plus the three non-registry pages `Home`, `Login`, `AcceptInvitation` (L1 §2), plus the meaningful non-registry sub-screens/modals/wizards the lanes found (separate section at the end).

---

## Legend

### Classification values
Every screen entry's own `Classification:` line is quoted verbatim under its section. The vocabulary the lanes use is:

| Value | Meaning (as the lanes use it) |
|---|---|
| **setup / configuration** | configuration or master-data definition that other screens consume |
| **master / reference data** | catalogues and effective-dated reference tables |
| **operational** | day-to-day working screen (daily / weekly / monthly / per-person / ingestion / sync as the lane qualifies it) |
| **reporting / read-only** | no writes by construction |
| **review** | a human reviews output produced elsewhere |
| **approval** | a decision act with a distinct holder (approval / approval-adjacent / sign-off as the lane qualifies it) |
| **exception handling** | resolves a queue item or an unreconciled case |
| **planning / generation** | produces dated derivative rows |
| **migration / setup** | P8 migration console |
| **navigation hub** | entry/index screen over other screens |
| **prototype (unwired)** | page exists but has no API; P8 or seed-only |
| **non-screen landing/index** | Home |

### Evidence tiers (L5 §2)
- **(a)** code only — implementation exists, no automated test found.
- **(b)** automated tests — api specs and/or app page specs.
- **(c)** live E2E / QA run — browser walk or full-lifecycle run.
- **(d)** real customer data — corpus unit or workbook replay exercising the screen's engine. Written `c(+d)` where the table's per-row cell is **(c)** but the screen's *engine* is additionally corpus-diffed (L5 §2 note).
- **(e)** not operationally verified — prototype/no QA, or seed-only.

**Tier roll-up (from the per-screen rows of L5 §2; verified by the orchestrator):** **(d) 6** — A-8, T-1, T-4, T-5, P-2, P-4. **(c) 71** (26 of them marked c(+d): live QA plus a corpus-diffed engine; includes A-9, A-10, A-21 — exercised live by the rules-engine runs and full-lifecycle run 02 — and RP-4, P-7). **(b) 4** — A-16, E-6, E-10, T-15. **(e) 4** — E-9, RP-1, RP-2, RP-3. No screen is **(a)**.

### Open permission
The `permission` (and, where present, `alsoPermission`) on the screen's row in `app/src/nav/screens.ts`. This is the **sidebar/menu gate**, not the API security boundary (`app/src/shell/ScreenGate.tsx:10-18`; `screens.ts:8-27`). Write-action permissions are listed per screen in its section. Several screens gate on a **write/manage/run** code (A-7, A-10, A-12, A-15, A-17, A-20, A-21, P-2, P-7, P-13, B-3, E-9, RP-1..RP-3), contrary to the registry's own read-code rule (`screens.ts:12-15`) — recorded as UNRESOLVED-2.

---

## Summary table

| Code | Route | titleAr | English gloss | Module / sidebar group | Classification | Primary persona | Open permission | Evidence tier (L5 §2) |
|---|---|---|---|---|---|---|---|---|
| A-1 | `/admin/clients` | العملاء والعقود التجارية | Clients & commercial contracts | admin / العملاء والمواقع | setup + master/reference data + operational (dated entity) | super_admin / project_manager (write); read-only site_manager, hr, payroll_accountant, internal_auditor | `org.client.read` | c |
| A-2 | `/admin/sites` | المواقع والأقسام | Sites & departments | admin / العملاء والمواقع | setup + master/reference data + operational (dated departments) | super_admin/project_manager (site+profile); site_manager (department) | `org.site.read` | c |
| A-3 | `/admin/work-packages` | حزم العمل وأوامر الشراء | Work packages & POs | admin / العملاء والمواقع | master/reference data + operational (billing key) | super_admin / project_manager (write) | `org.work_package.read` | c |
| A-4 | `/admin/price-lists` | قوائم الأسعار | Price lists | admin / العملاء والمواقع | master/reference data (rate card) + operational | super_admin / project_manager (write) | `org.price_list.read` | c |
| A-5 | `/admin/job-titles` | المسميات الوظيفية والدرجات | Job titles & grades | admin / المرجعيات | setup / master reference data | hr + super_admin (title); payroll_accountant + hr (rates) | `lookups.job_title.read` | c |
| A-6 | `/admin/lookups` | القوائم المرجعية | Reference lookups | admin / المرجعيات | setup / master reference data | hr + super_admin (write) | `lookups.lookup.read` | c |
| A-7 | `/admin/leave-types` | أنواع الإجازات | Leave types | admin / المرجعيات | setup / master reference data | hr + super_admin (write) | `payroll.leave.manage_types` (write code) | c |
| A-8 | `/admin/holidays` | تقويم العطل الرسمية | Public-holiday calendar | admin / المرجعيات | setup / master reference data + operational governance + per-contract billing matrix | write: super_admin/project_manager/hr; recognition: super_admin/project_manager | `rostering.holiday.read` | d |
| A-9 | `/admin/rule-sets` | إصدارات مجموعات القواعد | Rule-set versions | admin / محرّك القواعد | wired, write-capable governance/lifecycle | activator super_admin/project_manager; authoring roles fork/dry-run; internal_auditor read-only | `rules.rule_set.read` | c |
| A-10 | `/admin/rule-editor` | محرّر القواعد | Rule editor | admin / محرّك القواعد | wired, write-capable authoring | rule author hr / payroll_accountant | `rules.rule.update` (write code) | c |
| A-11 | `/admin/site-profiles` | بروفايلات المواقع | Site profiles | admin / محرّك القواعد | wired, write-capable configuration | clone: payroll_accountant; apply: hr + payroll_accountant | `rules.site_profile.read` | c |
| A-12 | `/admin/completeness` | اكتمال الإعدادات | Configuration completeness | admin / محرّك القواعد | wired, actionable governance | acknowledge: super_admin/project_manager; run: hr/payroll_accountant | `rules.completeness_check.run` (write code) | c |
| A-13 | `/admin/users` | المستخدمون والأدوار والصلاحيات | Users, roles & permissions | admin / الوصول والحوكمة | wired | super_admin (all writes); hr (invite/deactivate) | `iam.user_account.read` | c |
| A-14 | `/admin/approval-chains` | سلاسل الاعتماد | Approval chains | admin / الوصول والحوكمة | wired (P6-T12) | super_admin/project_manager (edit); broad read | `workflow.approval_chain.read` | c |
| A-15 | `/admin/devices` | أجهزة البصمة والتسجيل | Fingerprint devices & enrolment | admin / الأجهزة والدوام | wired (P3-T18/T31/T32), desktop | estate/site engineer (attendance.device.manage) | `attendance.device.manage` (write code) | c(+d) |
| A-16 | `/admin/tags` | التاغات (الوسوم) | Tags | admin / محرّك القواعد | wired, write-capable reference-data + dated-membership | hr (catalogue); site_manager (memberships) | `tags.tag.read` | b |
| A-17 | `/admin/ot-authorisations` | تفويضات العمل الإضافي | Overtime authorisations | admin / الأجهزة والدوام | wired (P3-T18/T10/T28); outstanding list deliberate zero | authorisers: site/project manager, department head | `attendance.ot_authorisation.manage` (write code) | c |
| A-18 | `/admin/external-users` | المستخدمون الخارجيون والتفويضات | External users & delegations | admin / الوصول والحوكمة | wired (reps lifecycle P1; delegations writable P6) | super_admin/project_manager (write) | `iam.external.read` | c |
| A-19 | `/admin/queue-slas` | مدد الطوابير والتصعيد | Queue SLAs & escalation | admin / الوصول والحوكمة | wired (P6-T12) | super_admin/project_manager (stations) | `workflow.queue_sla.read` | c |
| A-20 | `/admin/travel-matrix` | مصفوفة أزمنة التنقّل | Travel-time matrix | admin / الأجهزة والدوام | wired (P3-T18/T31) | super_admin / project_manager (cross-site) | `attendance.travel_matrix.manage` (write code) | c |
| A-21 | `/admin/reason-codes` | رموز الأسباب | Reason codes | admin / المرجعيات | setup / master reference data | super_admin (create); broad read | `audit.reason_code.read` | c |
| E-1 | `/employee/list` | سجل الموظفين | Employee register | employee / ملفات الموظفين | master/reference data + read-only operational index | HR / data entry / supervisors | `identity.person.read` | c(+d) |
| E-2 | `/employee/file` (hideFromNav) | ملف الموظف | Employee file | employee / ملفات الموظفين | master data (one person's file) + operational edits | HR | `identity.person.read` | c |
| E-3 | `/employee/contracts` | ربط وإدارة العقود المتعددة | Contract linking & management | employee / ملفات الموظفين | master/reference data + operational (contract lifecycle) | HR (contract admin); payroll/internal audit view-only | `identity.contract.read` | c(+d) |
| E-4 | `/employee/id-mapping` | ربط معرّفات البصمة | Badge/device identifier mapping | employee / الهوية والربط | exception handling + master/reference data | hr + data_entry (map/mark/dismiss) | `identity.unresolved_badge.read` | c(+d) |
| E-5 | `/employee/duplicates` | دمج السجلات المكرّرة | Duplicate record merge | employee / الهوية والربط | exception handling / review | HR (execute/dismiss) | `identity.merge.read` | c(+d) |
| E-6 | `/employee/financial-account` | الحساب المالي للموظف | Employee financial account | employee / ملفات الموظفين | reporting / read-only | broad read | `identity.person.read` | b |
| E-7 | `/employee/field-onboarding` | التسجيل الميداني | Field onboarding | employee / الحشد والميدان | operational (field) + approval (HR queue) | field engineer / HR approver | `identity.onboarding.read` | c |
| E-8 | `/employee/mobilization` | كشف المباشرات (الحشد الجماعي) | Mobilization sheet (bulk) | employee / الحشد والميدان | operational (field, bulk data entry) + review | field roles + HR | `identity.mobilization.read` | c(+d) |
| E-9 | `/employee/opening-balances` | الأرصدة الافتتاحية | Opening balances | employee / الهوية والربط | migration/setup + reporting/read-only (prototype) | (gate code unbacked) | `payroll.opening_balance.manage` (write code; **not in matrix**) | e |
| E-10 | `/employee/end-of-service` | نهاية الخدمة | End of service | employee / ملفات الموظفين | operational (monthly-ish, per-person) + calculation/trace | payroll/HR (payroll.eos.read / .terminate) | `payroll.eos.read` | b |
| R-1 | `/roster/shift-types` | أنواع الشفتات | Shift types | roster / تعريف الروستر | setup / master reference data | super_admin/project_manager/site_manager (write) | `rostering.shift_type.read` | c |
| R-2 | `/roster/cycles` | تعريفات الدورات | Cycle definitions | roster / تعريف الروستر | setup / master reference data | super_admin/project_manager/site_manager (write/generate) | `rostering.cycle.read` | c(+d) |
| R-3 | `/roster/patterns` | سجل الأنماط | Pattern register | roster / تعريف الروستر | master/reference data + review (duplicate detector) | site/PM (write), broad read | `rostering.pattern.read` | c(+d) |
| R-4 | `/roster/yearly-plan` | الخطة السنوية (الفوسفات) | Yearly plan (Phosphate) | roster / التخطيط والإسناد | planning / reporting + generation | roster planners (pattern.write for slice) | `rostering.pattern.read` | c(+d) |
| R-5 | `/roster/assignments` | خط زمن الإسنادات | Assignment timeline | roster / التخطيط والإسناد | operational (planning and assignment) | site/PM (assignment.write/close) | `rostering.assignment.read` | c |
| R-6 | `/roster/flip` | قلب الروستر (Flip) | Roster flip | roster / التخطيط والإسناد | operational + approval (two-step) | preview broad; confirm super_admin/project_manager | `rostering.flip.preview` | c |
| R-7 | `/roster/matloub` | عرض المطلوب | Required-hours view (Matloub) | roster / المطلوب والفروقات | reporting / read-only | broad read | `rostering.projection.read` | c(+d) |
| R-8 | `/roster/special-months` | الأشهر الخاصة | Special months | roster / المطلوب والفروقات | setup/configuration (dated windows) | write: super_admin/project_manager/site_manager | `rostering.special_period.read` | c |
| R-9 | `/roster/client-declaration` | إعلان روستر العميل | Client roster declaration | roster / المطلوب والفروقات | operational (import/mapping) + master data | super_admin/project_manager/site_manager (import/set_mapping) | `rostering.declaration.read` | c(+d) |
| R-10 | `/roster/variance` | فروقات الروستر | Roster variance | roster / المطلوب والفروقات | reporting / read-only (one stubbed pricing column) | broad read (site_supervisor denied) | `rostering.variance.read` | c(+d) |
| R-11 | `/roster/transition-days` | أيام الانتقال | Transition days | roster / التخطيط والإسناد | reporting / audit, read-only by construction | eight staff roles read | `rostering.transition_day.read` | c(+d) |
| T-1 | `/attendance/monthly-grid` | شبكة الدوام الشهرية (موظف × يوم) | Monthly attendance grid (employee × day) | attendance / الكشوف | operational (monthly) · exception handling · review/setup-adjacent | site_supervisor/site_manager/project_manager/department_head (write) | `attendance.attendance_record.manage` (write code) | d |
| T-2 | `/attendance/daily-sheet` | كشف الدوام اليومي للقسم | Daily department attendance sheet | attendance / الكشوف | operational (daily) · exception handling · approval (sign-off) | site supervisor (touch) | `attendance.attendance_record.manage` (write code) | c(+d) |
| T-3 | `/attendance/weekly-sheet` | كشف الدوام الأسبوعي للقسم | Weekly department attendance sheet | attendance / الكشوف | operational (weekly) · exception handling | site supervisor (touch) | `attendance.attendance_record.manage` (write code) | c |
| T-4 | `/attendance/employee-month` | شهر الموظف الواحد | One employee's month | attendance / الكشوف | operational (monthly) · reporting/read-only | supervisors/HR/accountant/auditor (wide read) | `attendance.attendance_record.read` | d |
| T-5 | `/attendance/import` | وحدة استيراد البصمة | Fingerprint import console | attendance / البصمة والتنظيف | operational (ingestion) · setup (template) · review | project_manager/site_manager (manage); internal_auditor template-read | `attendance.import.run` | d |
| T-15 | `/attendance/import-templates` | إدارة قوالب الاستيراد | Import template management | attendance / البصمة والتنظيف | setup/configuration (master data) | project_manager/site_manager manage; internal_auditor read | `attendance.import_template.read` | b |
| T-6 | `/attendance/punch-inspector` | فاحص البصمات | Punch inspector | attendance / البصمة والتنظيف | exception handling · review · operational (repair) | site_supervisor/site_manager/project_manager | `attendance.punch.manage` | c(+d) |
| T-7 | `/attendance/queues` | إجراءات تحت التحقق | Review queue (items under verification) | attendance / البصمة والتنظيف | exception handling · review · approval-adjacent | site_supervisor/site_manager/project_manager/department_head | `attendance.queue.manage` | c(+d) |
| T-8 | `/attendance/adjustments` | إدخال التعديلات والتجاوزات | Adjustments & overrides entry | attendance / التعديلات والتوقيع | exception handling · operational (correction) | site_manager/project_manager/department_head (site_supervisor denied) | `attendance.adjustment.create` (write code) | c |
| T-9 | `/attendance/signed-sheet` | الكشف اليومي الموقَّع | Signed daily sheet (print) | attendance / التعديلات والتوقيع | reporting/read-only · approval artifact | any signed_sheet.read holder | `attendance.signed_sheet.read` | c(+d) |
| T-10 | `/attendance/offline-capture` | الالتقاط دون اتصال | Offline capture | attendance / الميدان والمزامنة | operational (field/offline) · exception handling | site_supervisor (Shidiya case) | `attendance.attendance_record.manage` (write code) | c |
| T-11 | `/attendance/sync-status` | حالة المزامنة والبيانات المرجعية | Sync status & reference data | attendance / الميدان والمزامنة | operational (field/sync) · exception handling (sync conflicts) | site_supervisor/site_manager/project_manager; internal_auditor read | `attendance.sync_status.read` | c |
| T-12 | `/attendance/device-health` | صحة الأجهزة | Device health | attendance / الميدان والمزامنة | operational (monitoring) · setup (alert rules) | site_supervisor/site_manager/project_manager | `attendance.device_health.read` | c(+d) |
| T-13 | `/attendance/roster-mismatch` | تعارض الروستر مع الدوام | Roster vs attendance mismatch | attendance / الميدان والمزامنة | reporting/read-only · review | wide read | `attendance.roster_mismatch.read` | c |
| T-14 | `/attendance/roster-vs-actual` | الروستر مقابل الفعلي | Roster vs actual | attendance / الميدان والمزامنة | reporting/read-only · review | wide read | `attendance.roster_mismatch.read` | c(+d) |
| P-1 | `/payroll/cycle-dashboard` | لوحة الدورة الشهرية | Monthly cycle dashboard | payroll / الدورة والاحتساب | reporting/read-only + navigation hub (operational monthly) | HR/accountant/governing/auditor | `payroll.period.read` | c |
| P-2 | `/payroll/run` | تشغيل الرواتب | Payroll run | payroll / الدورة والاحتساب | operational (monthly) + exception handling | accountant + super_admin (compute) | `payroll.run.compute` (write code) | d |
| P-3 | `/payroll/version-diff` | مقارنة الإصدارات | Version comparison / diff | payroll / الدورة والاحتساب | reporting/read-only | accountant/HR/governing/auditor | `payroll.run.read` | c |
| P-4 | `/payroll/payslip` | قسيمة الراتب (السلب) | Payslip | payroll / الدورة والاحتساب | reporting/read-only + exception handling | readers broad; override propose/apply accountant; approve governing | `payroll.payslip.read` | d |
| P-5 | `/payroll/leave` | طلبات الإجازات والأرصدة | Leave requests & balances | payroll / الاستحقاقات | operational (monthly) + approval | request site/HR; decide super_admin/PM/hr | `payroll.leave.read` | c |
| P-6 | `/payroll/advances` | السلف | Advances | payroll / الاستحقاقات | operational (monthly) + approval + exception handling | five-step split across roles | `payroll.advance.read` | c(+d) |
| P-7 | `/payroll/settlements` | التسويات والفروقات | Settlements & differences | payroll / الاستحقاقات | operational (monthly) / exception handling | HR + payroll accountant | `payroll.settlement_component.write` (write code) | b(+)c |
| P-8 | `/payroll/social-security` | تقدير الضمان الاجتماعي | Social-security assessment | payroll / الاستحقاقات | review + exception handling + setup (wage bounds) | read many; override/ack accountant+HR; bounds super_admin | `payroll.ss.read` | c(+d) |
| P-9 | `/payroll/free-date-cycle` | دورة التواريخ الحرة | Free-date cycle | payroll / الصرف والإقفال | setup + operational (monthly halves) | manage super_admin/PM/accountant | `payroll.cycle.read` | c(+d) |
| P-10 | `/payroll/disbursement` | الصرف وتعليمات الدفع | Disbursement & payment instructions | payroll / الصرف والإقفال | operational (monthly) + exception handling + reporting | accountant (generate/transmit/void); HR (hold/release) | `disbursement.instruction.read` | c |
| P-11 | `/payroll/close` | إقفال الفترة | Period close | payroll / الصرف والإقفال | approval + exception handling + reporting | propose accountant ONLY; approve governing | `payroll.period.read` | c |
| P-12 | `/payroll/settlement-assembly` | تجميع التسوية | Settlement assembly | payroll / الصرف والإقفال | operational (monthly) + review + approval | accountant/super_admin | `payroll.settlement.read` | c(+d) |
| P-13 | `/payroll/transfers` | التحويلات الداخلية | Internal transfers | payroll / الصرف والإقفال | operational (monthly) + exception handling | draft HR/accountant; apply accountant/super_admin | `payroll.transfer.write` (write code) | c |
| B-1 | `/billing/lines` | بنود الفوترة | Billing lines | billing / الفوترة | operational (monthly) + exception handling | billing clerk (read+set billable); owner (run) | `billing.billing_line.read` | c(+d) |
| B-2 | `/billing/invoice-builder` | بنّاء الفواتير | Invoice builder | billing / الفوترة | operational (monthly) + review/approval + exception handling | billing accountant; approver (issue) | `billing.invoice.manage` | c |
| B-3 | `/billing/non-labor` | كتالوج البنود غير العمالية | Non-labor item catalog | billing / الفوترة | setup + master/reference data + operational usage | billing clerk / contract administrator | `billing.non_labor_item.manage` (write code) | c |
| B-4 | `/billing/profitability` | الربحية | Profitability | billing / التحليل | reporting/read-only + a recompute write | commercial/finance analyst; billing manager (compute) | `billing.profitability.read` | c(+d) |
| B-5 | `/billing/sheet` | كشف الفوترة حسب مصدر التصنيف | Billing sheet by classification source | billing / الفوترة | reporting/read-only | billing/attendance analyst | `billing.billing_sheet.read` | c(+d) |
| B-6 | `/billing/credit-notes` | الإشعارات الدائنة وتعديل الفواتير | Credit notes & invoice revisions | billing / الفوترة | exception handling + approval + operational | billing accountant; approver (second user) | `billing.credit_note.manage` | c |
| B-7 | `/billing/quotations` | عروض الأسعار | Quotations | billing / الفوترة | operational + approval (accept writes price list) | commercial/sales; owner (accept) | `billing.quotation.view` | c |
| C-1 | `/portal/client-daily` | بوابة العميل — الكشف اليومي | Client portal — daily sheet | portal / بوابة العميل | operational (daily) + approval, EXTERNAL REALM | external_client_rep (view+act+batch) | `portals.client.view` | c |
| C-2 | `/portal/client-monthly` | بوابة العميل — الكشف الشهري | Client portal — monthly sheet | portal / بوابة العميل | operational (monthly) + approval, EXTERNAL REALM | external_client_rep | `portals.client.view` | c |
| S-1 | `/portal/employee` | بوابة الموظف | Employee portal | portal / بوابة الموظف | WIRED (P6-T14, FR-EMP-12) | employee_self_service (person-bound) | `workflow.employee.view` | c |
| N-1 | `/portal/notifications` | مركز الإشعارات | Notification centre | portal / الإشعارات | WIRED (P6-T14) | any authenticated user | `workflow.notification.read` (+ `alsoPermission: portals.client.view`) | c |
| RP-1 | `/reports/designer` | مصمّم التقارير | Report designer | portal / التقارير | reporting/read-only prototype (no persistence) | none realisable (gate unbacked) | `reporting.report_definition.manage` (unbacked) | e |
| RP-2 | `/reports/runner` | مشغّل التقارير والتصدير | Report runner & export | portal / التقارير | reporting/read-only prototype | none realisable (gate unbacked) | `reporting.report.run` (unbacked) | e |
| RP-3 | `/reports/exceptions` | سجل الاستثناءات والتجاوزات | Exceptions & overrides ledger | portal / التقارير | review / exception handling prototype | none realisable (gate unbacked) | `reporting.exception.read` (unbacked) | e |
| RP-4 | `/reports/audit` | مستكشف سجل التدقيق | Audit-log explorer | portal / التقارير | reporting/read-only audit review | super_admin/PM/payroll_accountant/internal_auditor | `audit.audit_event.read` | c |

## Module A — Administration & configuration (21 screens)

### A-1 — العملاء والعقود التجارية (Clients & commercial contracts)
- **Route / component / group:** `/admin/clients` · `app/src/pages/admin/A01Clients.tsx` · module `admin` «الإدارة والإعدادات» (`screens.ts:55`) / group «العملاء والمواقع» (`screens.ts:68`).
- **Open permission:** `org.client.read` (`screens.ts:68`; gate `ScreenGate.tsx:24-31`).
- **Write-action permissions:** `POST /clients` → `org.client.create` (`client.controller.ts:63`); `PUT /clients/{id}` → `org.client.update` (`:72`); `POST /clients/{id}/archive|unarchive` → `org.client.archive` (`:86,98`); `POST /commercial-contracts` → `org.commercial_contract.create` (`commercial-contract.controller.ts:79`); `PUT /commercial-contracts/{id}` and `POST .../successor` → `org.commercial_contract.update` (`:89,99`).
- **Classification:** setup + master/reference data + operational (monthly billing configuration); a dated entity (`screens.ts:68`).
- **Purpose:** register clients and the effective-dated commercial-contract chain that billing hangs off — contract period, price-list pointer, client-approval flag, re-verification cadence.
- **Persona(s):** `super_admin`/`project_manager` (only holders of all write codes, `matrix.ts:907-942`); read-only `site_manager`, `hr`, `payroll_accountant`, `internal_auditor` (`matrix.ts:901-930`).
- **Reads:** `client`, `commercial_contract`, `site` (count), `price_list` (fan-out per version). `GET /clients?status=&q=&include_archived=&page=&limit=` (`app/src/api/org.ts:202-211`), `GET /clients/{id}/commercial-contracts?as_of=` (`org.ts:237-240`), `GET /sites?client=` (`org.ts:464-468`), `GET /price-lists?contract=` (`org.ts:760-770`).
- **Creates/modifies:** `client` (`POST/PUT`, full replacement, `client.service.ts:46-80`); archive/unarchive sets/clears `archived_at` + audit `activate`/`archive` (`:72-90`); first contract `POST /commercial-contracts` (`commercial-contract.service.ts:69-110`); in-place `PUT` only when `valid_from` future (`:339-368`); `successor` closes predecessor + inserts new row atomically, carrying 0701 parameters forward (`:166-254`). Side effects: audit per write; `cascadeIfNoLongerLive` runs the external-user expiry cascade in-txn (`:61-64,156,251`) — the called `createExternalUserService` still throws «P1-T09 has not run» (`:36-40`).
- **Prerequisites (incl. empty/disabled texts):** `client` before a contract (`commercial_contract.client_id NOT NULL REFERENCES client(id)`, `0101_org.sql:54`). Empty: «لا يوجد عملاء»/«لم يُسجَّل أي عميل مطابق…» (`A01Clients.tsx:680-683`); «لا يوجد عقد تجاري لهذا العميل» (`:797-800`); «لا توجد إصدارات» (`:810`). «إنشاء عقد» only when the chain is empty (`:311-316`); first-contract price-list picker inert: «تُنشأ قوائم الأسعار من شاشة قوائم الأسعار بعد حفظ العقد…» (`:333-339`).
- **Reached from:** no `navigate()`/`<Link>` to `/admin/clients` anywhere in `app/src` (only `screens.ts:68`); sidebar + Home grid (`Home.tsx:22-27,94-97`). Natural previous: none (root of org flow).
- **Leads to:** no router link out. Textual: price lists (`:237`), A-8 (`:841`), B-2 tag (`:255`). Natural next: A-2 / A-4.
- **Related screens:** A-4, A-8, A-14 (client-approval station), B-2 (not built).
- **Important actions (Arabic verbatim):** «عميل جديد» (`:628`) → create modal (`:916-947`), `createClientSchema`, 409 `ClientCodeExists` mapped to the code field (`client.service.ts:21-29`); «تعديل بيانات العميل» (`:727`); «أرشفة»/«إلغاء الأرشفة» (`:729-743`, confirm `:980-1016`, **no reason**, `client.controller.ts:82-85`); «إنشاء عقد» (`:704-710`, requires «رقم العقد» + «ساري من تاريخ»); «تعديل العقد» (`:711-716`, disabled while `started`); «إصدار جديد للعقد» (`:717-722`) refuses an all-unchanged successor «الإصدار الجديد لا بدّ أن يغيّر بنداً واحداً على الأقل…» (`:584-588`), server requires `effective_from > predecessor.valid_from` (`commercial-contract.service.ts:376-395`).
- **States / lifecycle:** `client.status ∈ {active, renewing, ended}` «نشط / قيد التجديد / منتهٍ» (`:74-78`; CHECK `0101_org.sql:38-39`); «مؤرشف» (`:616-617`); started contract «مقفل» + «هذا الإصدار بدأ سريانه — للاطلاع فقط» (`:702,749-753`); `billing_terms_unconfirmed` «غير مؤكدة / مؤكدة» (`:903-907`); price-list «مسودة / سارية / مستبدلة» (`:93-97`).
- **Doc-vs-code conflicts:** invoice template listed as A-1 content (`docs/PRD.md:306,2090`; `docs/screens.md:41`) but rendered `ReadOnly` with no entity («— غير مسند · قوالب الفواتير تُبنى في مرحلة الفوترة», `A01Clients.tsx:204-207,253-259`); holiday recognition likewise read-only pending phase 2 (`:829-843`; `0101_org.sql:96-98`); `0701:9-14` says A-1 writes the seven commercial parameters but A-1 renders them `ReadOnly` (`:855-910`) and the PUT omits those columns (`commercial-contract.service.ts:123-143`).
- **Open points:** `hr` holds `org.client.read` but not `org.price_list.read` (`matrix.ts:901-903,1011-1015`) → fan-out 403s; `usePage` un-namespaced (`A01Clients.tsx:297`; `query-plumbing.ts:101-109`); no `TESTIDS` for A-1.

### A-2 — المواقع والأقسام (Sites & departments)
- **Route / component / group:** `/admin/sites` · `app/src/pages/admin/A02Sites.tsx` · admin / «العملاء والمواقع» (`screens.ts:69`).
- **Open permission:** `org.site.read` (`screens.ts:69`).
- **Write-action permissions:** `POST /sites` → `org.site.create` (`site.controller.ts:63`); `POST /departments` → `org.department.create` (`department.controller.ts:49`); `PUT /departments/{id}` → `org.department.update` (`:58`); `POST /departments/{id}/close` → `org.department.close` (`:69`); `POST /site-profiles/{id}/apply` → `rules.site_profile.apply` (`site-profile.controller.ts:110`). Reads: `GET /sites` (`site.controller.ts:30`), `GET /sites/{id}/departments` (`:46`), `GET /clients/{id}/commercial-contracts` (`client.controller.ts:50`), `GET /price-lists?contract=` (`price-list.controller.ts:60`), `GET /site-profiles` (`site-profile.controller.ts:36`).
- **Classification:** setup + master/reference data + operational (dated departments feed rostering/attendance).
- **Purpose:** define sites under a client (geo, timezone, site profile) and the dated departments (open/close dates, outside-base-contract flag, price-list override).
- **Persona(s):** `super_admin`/`project_manager` for site creation + profile apply (`matrix.ts:949-954,640-645`); `site_manager` for department create/update/close (`matrix.ts:969-989`); broad read.
- **Reads:** `site`, `department`, `commercial_contract`, `price_list`, `site_profile`, `client`. `GET /sites?client=` (`org.ts:464-468`), `GET /sites/{id}/departments?as_of=&include_closed=` (`org.ts:504-514`), `GET /clients/{id}/commercial-contracts` (`org.ts:237-240`), `GET /price-lists?contract=` (`org.ts:760-770`), `GET /site-profiles` (`site-profiles.ts:34`).
- **Creates/modifies:** `site` `POST /sites` (`site.service.ts:42-68`); `department` `POST/PUT` (`department.service.ts:50-136`; update cannot carry `closed_on`, `packages/contracts/src/org.ts:403-425`); `POST /departments/{id}/close` keeps the row (`:142-151`); `POST /site-profiles/{id}/apply` copies the profile's rules into a successor draft, retargets onto the site, points `site.profile_id` (`site-profile.controller.ts:90-152`). Side effects: audit; close carries `reason` into the audit event (`department.controller.ts:68,77`).
- **Prerequisites (incl. empty/disabled texts):** `site.client_id NOT NULL REFERENCES client(id)` (`0101_org.sql:108`); a site selected before «قسم جديد» (`A02Sites.tsx:435-441`). Empty: «لا توجد مواقع» (`:482-485`); «لا توجد أقسام» (`:588-591`); site-profile 403 degrades the picker to «بدون بروفايل» (`:156-158`).
- **Reached from:** sidebar/Home only (grep: `/admin/sites` only `screens.ts:69`). Previous: A-1.
- **Leads to:** none; textual «راجع «قوائم الأسعار» (A-4)» (`:604`) and A-11 note (`:733`).
- **Related screens:** A-1, A-11, A-4, R-3/R-5 (rostering keys on site+department, `0101_org.sql:160-165`).
- **Important actions (Arabic verbatim):** «موقع جديد» (`:430-434`, only with `org.site.create`, `:146`), modal `:689-746`, `createSiteSchema`, duplicate «رمز الموقع مستخدم من قبل» + 409 `SiteCodeExists` (`site.service.ts:17-25`); «قسم جديد» (`:435-441`); «تغيير البروفايل» (`:511-518`, only with `rules.site_profile.apply`, `:173`), **reason required** (`:188-189`; 422 `ReasonRequired`, `site-profile.apply.ts:165-168`); drawer «حفظ التغييرات» (`:996-1003`); «إغلاق القسم» → «تأكيد الإغلاق» (`:668`), **reason ≥3 chars** (`closeDepartmentSchema`, `packages/contracts/src/org.ts:433-436`), server repeats (`department.service.ts:210-218`) and refuses a second close 409 `DatedRowStarted` (`:220-229`).
- **States / lifecycle:** `archived_at` exists (`0101_org.sql:118`) but no archive/edit-site UI and no archive route (`site.controller.ts:22-26`); «مفتوح/مغلق» (`:392-400`), locked drawer «قسم مغلق — للاطلاع فقط» + «مقفل» (`:907-911`), outside-base-contract «نعم» (`:403-407`), `headcount` server-computed as-of (`department.service.ts:34-37`).
- **Doc-vs-code conflicts:** title drift `docs/screens.md:42` "Sites & departments" vs `docs/screens-ar.md:42` «المواقع والأقسام المؤرَّخة» vs code «المواقع والأقسام» (`screens.ts:69`); docs "price override" (`docs/screens.md:42`; `docs/PRD.md:312`) but code is a price-LIST pointer (`:939-960`) consistent with FR-BIL-9 (`:303-306`).
- **Open points:** `org.site.update` + `PUT /sites/{id}` exist (`site.controller.ts:72-80`) but no UI; override picker needs `org.price_list.read`, which site_manager/supervisor/department_head lack, so the drawer shows the read error (`:942-943`).

### A-3 — حزم العمل وأوامر الشراء (Work packages / POs)
- **Route / component / group:** `/admin/work-packages` · `app/src/pages/admin/A03WorkPackages.tsx` · admin / «العملاء والمواقع» (`screens.ts:70`).
- **Open permission:** `org.work_package.read` (`screens.ts:70`).
- **Write-action permissions:** `POST /work-packages` → `org.work_package.create` (`work-package.controller.ts:40`); `PUT /work-packages/{id}` → `org.work_package.update` (`:49`).
- **Classification:** master/reference data + operational (billing key for shutdown packages); FR-BIL-9.
- **Purpose:** register work packages (and client PO numbers) that billing/profitability match against.
- **Persona(s):** writes only `super_admin`/`project_manager` (`matrix.ts:996-1007`); read broad (`matrix.ts:990-995`).
- **Reads:** `work_package`, `client`, `commercial_contract`. `GET /work-packages?client=&contract=&status=&q=` (`org.ts:655-662`), `GET /clients` (`:206`), contracts fan-out (`org.ts:283-288`).
- **Creates/modifies:** `POST /work-packages` (`work-package.service.ts:35-59`), full-body `PUT` (`:61-88`). The screen's only mutation is «تحديث الحالة», cycling `نشطة → معلّقة → مكتملة → نشطة` (`A03WorkPackages.tsx:63-67`) by sending the whole row (`:252-268`) because the repository writes every column unconditionally (`org.ts:691-695`).
- **Prerequisites (incl. empty/disabled texts):** `client` (`work_package.client_id NOT NULL REFERENCES client(id)`, `0101_org.sql:174`); `commercial_contract_id` optional (`:175`). Empty: «لا توجد حزم مطابقة» (`:468-470`); «لا توجد بيانات ميزانية» (`:444`); error callout refuses to claim "none": «فشل الطلب قبل أن يصل ردّ من الخادم…» (`:429-432`).
- **Reached from / Leads to:** sidebar/Home only. Natural next: B-1.
- **Related screens:** B-1 (billing line consumer).
- **Important actions (Arabic verbatim):** «حزمة عمل جديدة» (`:356-360`, only with `org.work_package.create`, `:154-155`), modal `:550-633`, `createWorkPackageSchema`, client-side contract/client cross-check `CONTRACT_CLIENT_MISMATCH_AR` because the server does NOT verify it (`org.ts:671-677`); row click → drawer (`:476`); «تحديث الحالة» (`:538-544`, **not permission-gated**).
- **States / lifecycle:** `status ∈ {active, completed, suspended}` «نشطة / مكتملة / معلّقة» (`:50-54`; CHECK `0101_org.sql:180-181`); «بلا سقف متفق عليه» (`:305-306`); consumed honest zero «لم يُحسب بعد — الاستهلاك تكتبه المرحلة 7» (`:401-407`); `overBudgetCount` hard-coded 0 (`:236-237`).
- **Doc-vs-code conflicts:** docs list only client/contract/PO/period (`docs/screens.md:43`; `docs/PRD.md:2092`); code adds `status`+`budget` (`0101_org.sql:180-182`) — extension.
- **Open points:** read-only holders get a «—» client column and an enabled «تحديث الحالة» that 403s.

### A-4 — قوائم الأسعار (Price lists)
- **Route / component / group:** `/admin/price-lists` · `app/src/pages/admin/A04PriceLists.tsx` · admin / «العملاء والمواقع» (`screens.ts:71`).
- **Open permission:** `org.price_list.read` (`screens.ts:71`).
- **Write-action permissions:** `POST /price-lists` → `org.price_list.create` (`price-list.controller.ts:87`); `PUT /price-lists/{id}` (activation) → `org.price_list.update` (`:97`); `POST /price-lists/{id}/clone` → `org.price_list.clone` (`:110`); `PUT /price-lists/{id}/items` (preview + apply) → `org.price_list.update` (`:127`). Reads: `GET /price-lists?contract=` (`:60`), `GET /price-lists/{id}/items` (`:77`).
- **Classification:** master/reference data (priced rate card) + operational.
- **Purpose:** price the matrix billing title × grade (or NULL «كل الدرجات») × hour class → rate, per contract, with preview-before-write bulk editor and immutable active versions. Exact grade wins; a graded contract falls back to the all-grades cell, while an ungraded contract uses only that cell.
- **Persona(s):** writes only `super_admin`/`project_manager` (`matrix.ts:1017-1034`); read `payroll_accountant`, `internal_auditor` (`matrix.ts:1011-1015`). Site roles denied deliberately (margin visibility, `matrix.ts:1008-1010`).
- **Reads:** `price_list`, `price_list_item`, `client`, `commercial_contract`, `job_title`, `grade` (`0102:163,184-189`).
- **Creates/modifies:** `POST /price-lists` (draft, empty, `price-list.service.ts:367-384`); `PUT /price-lists/{id}` (header, only while `draft`, only way to set `status='active'`, `:386-429`); `POST .../clone` (`:431-469`); bulk `PUT .../items?preview=true|false` (`:608-736`). Active clone supersedes its source (`:124-186,416-423`); apply writes an audit event with the full diff (`:709-732`); a removed cell is ARCHIVED not deleted (`:697-707`; `0108:29-59`).
- **Prerequisites (incl. empty/disabled texts):** `commercial_contract` (`price_list.commercial_contract_id NOT NULL`, `0102:163`); a billing title to add rows (`A04PriceLists.tsx:159`). Empty: «لا توجد قوائم أسعار لهذا العقد» (`:532`); «لا توجد بنود سعرية… الخلية غير الموجودة فجوة فوترة… لا سعر صفر.» (`:666-672`); diff «لا توجد تغييرات» (`:718`).
- **Reached from / Leads to:** sidebar/Home only. Activation notes «الاعتماد لا يُسند القائمة إلى العقد تلقائياً…» (`:801-803`). Next: B-1.
- **Related screens:** B-1 (billing_line consumer), A-1, A-2, A-5.
- **Important actions (Arabic verbatim):** «قائمة جديدة» (`:511-513`); matrix cell editing disabled when `locked` (`:438,440`); grade picker begins with «كل الدرجات» (`:649-655`); «إضافة صف»; «مراجعة التغييرات» (`:557-563`) → preview then re-posts the same payload (`:258-271`), diff modal «تأكيد الحفظ» (`:698`); «اعتماد القائمة» (`:564-571`, blocked while dirty `:313-321`); «نسخ إلى قائمة جديدة بتاريخ سريان» (`:572-577`).
- **States / lifecycle:** `status ∈ {draft, active, superseded}` «مسودة / سارية / مستبدلة» (`:59-63`; CHECK `0102:167-168`); `locked = status !== 'draft'` → disabled cells, «مقفل» badge, lock callout (`INV-15`, `:586-590`); premium-inversion warning by decimal comparison (`:192-202`).
- **Doc-vs-code conflicts:** `docs/PRD.md:316` sketch omits `name_ar`, added by `0715:2-14` and required in the form (`:752-754`); `docs/screens.md:44` omits clone/activation/preview/unconfirmed.
- **Open points:** `payroll_accountant`/`internal_auditor` can open but no write button is permission-gated, so those users get enabled buttons that 403.

### A-5 — المسميات الوظيفية والدرجات (Job titles & grades)
- **Route / component / group:** `/admin/job-titles` · `app/src/pages/admin/A05JobTitles.tsx` · admin / «المرجعيات» (`screens.ts:72`).
- **Open permission:** `lookups.job_title.read` (`screens.ts:72`).
- **Write-action permissions:** `POST /job-titles` → `lookups.job_title.create` (`job-title.controller.ts:63`); `PUT/:id`, `POST /:id/archive|unarchive` → `lookups.job_title.update` (`:72,85,106`); `POST /:id/grades` → `create` (`:137`); `POST /:id/grades/:gradeId/archive|unarchive` → `update` (`:155,173`); `GET /:id/rates` → `lookups.job_title_rate.read` (`:192`); `POST /:id/rates` → `lookups.job_title_rate.create` (`:211`).
- **Classification:** setup / master reference data (HR catalogue, effective-dated defaults).
- **Purpose:** one catalogue of job titles, each owning grades and effective-dated default pay/billing rates; the matrix tab projects rates *as of* a date; both table and matrix state rates are prefill defaults, never the paid amount (`A05JobTitles.tsx:43-46,521-529`).
- **Persona(s):** HR + `super_admin` for `job_title.create/update` (`matrix.ts:1071-1082`); everyone reads (`:1065-1070`); `payroll_accountant`+`hr` create rates (`:1086-1097`).
- **Reads:** `job_title`, `grade`, `job_title_grade_rate` (`0102:100,116,131`). `GET /job-titles` (`lookups.ts:309-342`), `/grades` (`:361-387`), `/rates?as_of=` (`:399-418`).
- **Creates/modifies:** `POST /rates` **closes the open predecessor** and opens a successor, returning `{predecessor, successor}` (`default-rate.service.ts:69-141`; `packages/contracts/src/lookups.ts:501-520`). Audit via `RowRepository` (`repository.ts:79-134`).
- **Prerequisites (incl. empty/disabled texts):** grades need a selected title («اختر مسمى وظيفياً لعرض درجاته», `:484`); history «لم يُسجَّل سعر افتراضي…» (`:512`); matrix «لا توجد درجات تحت هذا المسمى» (`:558`); list «لا توجد مسميات وظيفية» (`:446`). Buttons disabled with no selection (`:459,461,462,536`).
- **Reached from / Leads to:** no literal route link (only `screens.ts:72`). E-8 reads `GET /api/job-titles` (`E08Mobilization.tsx:62`); E-3 reads title-scoped grade options but does not prefill pay rates from A-5 defaults. Next: A-4 / E-3.
- **Related screens:** A-4, E-3, E-8.
- **Important actions (Arabic verbatim):** tabs «الجدول الرئيسي» / «مصفوفة الدرجات والأسعار» (`:337-338`); «الأسعار كما في تاريخ», `RefTag FR-EMP-6` (`:353`); «إضافة مسمى» (`:330`); «إظهار المؤرشفة» (`:408`); «أرشفة المسمى / إلغاء أرشفة المسمى / تعديل المسمى / إضافة درجة» (`:457-462`); «إضافة سعر» (`:537`); modals «حفظ المسمى» (`:580`), «حفظ الدرجة» (`:631`), «حفظ السعر» (`:660`), confirms «تأكيد الأرشفة» (`:736`), «تأكيد إلغاء الأرشفة» (`:731`). `code` immutable on edit (`:587-595`); rate fields required with `valid_from` hint (`:668-692`); reason «السبب» **optional** («اختياري — يُسجَّل في محضر التدقيق متى أُدخل», `:775`).
- **States / lifecycle:** live / «مؤرشف» (`:254`), «ساري» open rate (`:292`); archive dialog warns when `headcount > 0` (`:763-767`) and that grades do not archive with the title (`:769-773`). No delete (INV-10, `lookups.ts:55-59`).
- **Doc-vs-code conflicts:** `docs/screens.md:45` matches. Registry calls rates «الرواتب المؤرَّخة» (`screens.ts:72`) but schema/page stress prefill defaults (`0102:151-157`; `A05JobTitles.tsx:524`).
- **Open points:** matrix/history need `lookups.job_title_rate.read`, which site roles lack though they hold `.read` (`matrix.ts:1065-1091`); `useJobTitle` (`lookups.ts:344`) is unused by A-5.

### A-6 — القوائم المرجعية (Reference lookups)
- **Route / component / group:** `/admin/lookups` · `app/src/pages/admin/A06Lookups.tsx` · admin / «المرجعيات» (`screens.ts:73`).
- **Open permission:** `lookups.lookup.read` (`screens.ts:73`).
- **Write-action permissions:** `POST /lookups/:kind` → `lookups.lookup.create` (`lookups.controller.ts:79`); `PUT /:kind/:id` → `.update` (`:99`); `POST /:kind/:id/archive|unarchive` → `.archive` (`:115,138`).
- **Classification:** setup / master reference data.
- **Purpose:** every dropdown is a table with its own editor; nothing deletes — rows archive (INV-10) (`A06Lookups.tsx:37-52`).
- **Persona(s):** HR + `super_admin` own writes (`matrix.ts:1047-1064`); everyone reads (`:1041-1046`).
- **Tabs (9, `DOMAINS`):** الجنسيات `nationalities` (`:76`), أنواع العقود `contract-types` (`:81`), البنوك `banks` (`:86`), شركات الصرافة `exchange-houses` (`:91`), أنواع البدلات والاستقطاعات `allowance-types` (`:96`), فئات التسويات `settlement-categories` (`:101`), أنواع البنود غير العمالية `non-labor-kinds` (`:106`), أسباب الضمان الاجتماعي `ss-reasons` (`:111`), أسباب السلف `advance-reasons` (`:116`).
- **Reads:** `GET /lookups/{kind}` (`app/src/api/lookups.ts:198-225`); entities `nationality`, `contract_type`, `bank`, `exchange_house`, `allowance_type`, `settlement_category`, `non_labor_kind`, plus `reason_code` for the last two (`0102:20,29,43,58,73,87`; `0611:31`; `lookup-catalogue.service.ts:59-81`).
- **Creates/modifies:** a row of the active kind via `payloadFor` (`:173-191`): banks carry `swift`; allowance-types `kind/taxable/prorated`; settlement-categories `sign`; rest `code/name_ar/name_en`. `code` immutable on edit. For `ss-reasons`/`advance-reasons` archive writes `reason_code.retired_at` scoped by domain (`lookup-catalogue.service.ts:50-57,116`). The API refuses a NEW reference to an archived row (`assertReferenceable`, `:384-420`) — issued by other screens.
- **Prerequisites (incl. empty/disabled texts):** list empty «لا توجد عناصر في هذه القائمة» (`:450`); read failure shows «القائمة غير متاحة للاطّلاع» warning not to add before reading (`:438-441`).
- **Reached from / Leads to:** no literal route link. Consumers: E-2 (`E02EmployeeFile.tsx:192,704,712,860,932,946`), E-8 job titles, P-7 settlement categories, P-8 ss reasons, P-6 advance reasons. Footer pointer to A-21 (`:351`).
- **Related screens:** E-2, P-7, P-8, P-6, A-21.
- **Important actions (Arabic verbatim):** «إضافة عنصر» (`:418`), «إظهار المؤرشفة» (`:414`), row «تعديل/أرشفة/إلغاء الأرشفة» (`:315-320`), modal «حفظ» (`:467`), «تأكيد الأرشفة» (`:559`), «تأكيد إلغاء الأرشفة» (`:555`), «تراجع» (`:552`). Fields: «الرمز» (immutable), «التسمية بالإنجليزية», «رمز السويفت», «طبيعة البند» (بدل/استرداد/مكافأة/استقطاع), «المعالجة الضريبية», «التناسب مع المدة», «اتجاه السطر» (يُضاف/يُخصم); reason «السبب» **optional** (`:592`).
- **States / lifecycle:** live / «مؤرشف» (`:265`); archive dialog warns when `usage_count > 0` (`:586-590`); unarchive callout (`:566`). No delete.
- **Doc-vs-code conflicts:** `docs/screens.md:46` lists «Departments» and «reason codes» among A-6 tabs; code removed both (departments = `GET /sites/{id}/departments`; reason codes = A-21) and added exchange-houses + two reason vocabularies (`A06Lookups.tsx:50-59`); JSDoc says «**Seven tables, seven URL segments**» (`:27`) while there are nine (`packages/contracts/src/lookups.ts:310-320`).
- **Open points:** allowance-types/settlement-categories/non-labor-kinds have no referencing table in this phase, so their `usage_count` is structurally 0 (`lookup-catalogue.service.ts:121-127`); exchange-houses/banks counts include historical profiles (`liveWhere: null`, `:142-163`).

### A-7 — أنواع الإجازات (Leave types)
- **Route / component / group:** `/admin/leave-types` · `app/src/pages/admin/A07LeaveTypes.tsx` · admin / «المرجعيات» (`screens.ts:74`).
- **Open permission:** `payroll.leave.manage_types` (`screens.ts:74`; note this is a **write** code). Reads `payroll.leave.read` (`payroll-leave.controller.ts:76,86`); writes `payroll.leave.manage_types` (`:92,101`).
- **Write-action permissions:** same code `payroll.leave.manage_types`.
- **Classification:** setup / master reference data (payroll entitlement configuration).
- **Purpose:** leave-type catalogue: entitlement, accrual rule, carry-over/expiry, balance cap, documentation, rest-week counting, direct grant, accrual window, per-condition tier ladder (`A07LeaveTypes.tsx:1-22,264-283`).
- **Persona(s):** HR + `super_admin` only for writes (`matrix.ts:2073-2078`); read is wide (`:2080-2085`).
- **Reads:** `GET /leave-types` (`app/src/api/leave.ts:108-120`), `GET /leave-types/{id}` → `{leave_type, tiers, window_kind, contiguity_errors}` (`:127-139`); entities `leave_type`, `leave_tier`, `leave_accrual_window` (`0506:21,51,77`).
- **Creates/modifies:** one payload writes `leave_type` + tiers + accrual window (`packages/contracts/src/payroll/leave.ts:64-82`). `PUT` replaces the ladder as a set, 422 `details.errors[]` when a condition's days are non-contiguous (`leave.ts:211-233`; `contracts/.../leave.ts:84-91`).
- **Prerequisites (incl. empty/disabled texts):** none → EmptyState «لا توجد أنواع إجازات» («حين يُسجَّل نوع إجازة على الخادم يظهر هنا…», `:357-361`); a type with no ladder shows «بلا جدول شرائح» and flat-100% explanation (`:446-453`); errors «تعذّر جلب أنواع الإجازات» (`:337-342`), «تعذّر الحفظ» (`:564-568`).
- **Reached from / Leads to:** no literal route link. Consumer: P-04 (`P04Payslip.tsx:79`), E-9 opening balances (`leave.ts:236-252`), E-6. Next: P-5.
- **Related screens:** P-5, E-6, E-9.
- **Important actions (Arabic verbatim):** «نوع إجازة جديد» (`:298`); «إضافة شريحة» (`:427`); «حفظ الجدول» (`:430`); «نافذة الاستحقاق» options «سنة العقد / لكل طلب / مدى الخدمة» (`:437-441`); tier headers «تسلسل / من يوم / إلى يوم / النسبة / الشرط / المستند المساند»; condition options «بلا شرط / دخول مستشفى / قرار لجنة طبية» (`:28-32`); create «حفظ» (`:606`)/«إلغاء» (`:598`); fields «الكود», «اسم النوع», «الاستحقاق السنوي (يوم)», «طريقة التراكم» (شهري/سنوي/منحة مباشرة), «سقف الرصيد (يوم)» hint «اتركه فارغاً = بلا سقف», checkboxes «يُرحَّل الرصيد غير المستخدم», «ينتهي مع سنة العقد», «يتطلب مستند مساند», «يُحتسب ضمن أيام الراحة», «منح مباشر» (`:634-688`). Contiguity enforced server-side, rendered inline (`:545-562,577-582`).
- **States / lifecycle:** `accrual_rule` badge (`:38-48,270`), `requires_document` (`:281`), «ينتهي مع سنة العقد / منح مباشر / بلا سقف» stats (`:377-408`). No archive control on this screen.
- **Doc-vs-code conflicts:** `docs/screens.md:47` matches (+ accrual window). `app/src/api/leave.ts:42-48` says `GET /leave-types/{id}` is not landed; the controller now serves it (`payroll-leave.controller.ts:85-90`).
- **Open points:** `useLeaveTypes()` called with no page argument (`:152`), so always fetches `OPTION_PAGE` (`query-plumbing.ts:40`) and the Pager is cosmetic; the screen gates on a **write** code, contradicting the registry's own read-code rule (`screens.ts:12-15`).

### A-8 — تقويم العطل الرسمية (Holiday calendar)
- **Route / component / group:** `/admin/holidays` · `app/src/pages/admin/A08Holidays.tsx` · admin / «المرجعيات» (`screens.ts:75`).
- **Open permission:** `rostering.holiday.read` (`screens.ts:75`).
- **Write-action permissions:** (`holiday.controller.ts`) all GETs → `rostering.holiday.read` (`:47,68,95,104,115`); `POST holiday-calendars`, `POST holidays`, `POST holidays/confirm|unconfirm`, `PUT holidays/:id`, `POST holidays/:id/archive|unarchive` → `rostering.holiday.write` (`:56,129,143,153,163,186,197`); `PUT holidays/:id/recognition` → `rostering.holiday.set_recognition` (`:173`).
- **Classification:** setup / master reference data (annual calendar) + operational governance (confirmation/archive) + per-contract billing matrix.
- **Purpose:** a holiday is data, one row per day; a multi-day block shares a `block_id`. The internal payroll effect is entity-wide; per-client recognition is a **contract option** keyed `(commercial_contract_id, holiday_id)` (`A08Holidays.tsx:40-49`; `0200_rostering.sql:596-644`).
- **Persona(s):** read wide; `write` = super_admin + project_manager + hr only (site managers denied because the payroll effect is entity-wide) (`matrix.ts:1600-1613`); recognition = super_admin + project_manager (`:1616-1621`).
- **Reads:** `GET /holiday-calendars` (`rostering.ts:947-961`), `GET /holidays?year=&calendar_id=` (`:987-1019`), `GET /holidays/:id/impact` (`:1144-1155`), `GET /holidays/impact` (`:1163-1178`), `GET /clients` + contracts for matrix columns (`A08Holidays.tsx:307-310`). Entities `holiday_calendar`, `holiday`, `client_holiday_recognition` (`0200:585,596,617`), `pattern_day` (`0200:271`).
- **Creates/modifies:** `POST /holiday-calendars` (one per entity/year, `0200:593`); `POST /holidays` (one row/day, client sends `block_id`/`length_days`/`day_index`, `:527-547`). Create converts matching `pattern_day.day_kind` `work → public_holiday` and awaits `drainRefreshQueue` so classification/المطلوب refresh in-txn (`holiday.service.ts:189-200`); archive reverts and drains (`:306-324`); unarchive re-converts (`:334-345`). Payslips untouched; next run re-reads `day_classification` (`A08Holidays.tsx:146-162`). `PUT /holidays/:id/recognition` upserts and fires classification hooks (`holiday.service.ts:258-303`). Confirm/unconfirm stamp per member in one txn, one audit event per row (`:356-383,651-745`; `0610:37-78`). UI archives/restores block members sequentially (`A08Holidays.tsx:465-496`).
- **Prerequisites (incl. empty/disabled texts):** «عطلة جديدة» disabled with no calendar (`:768`); empty «لا توجد بيانات عطل رسمية لعام N» (`:821-828`); load failure callout (`:817-820`); Save disabled while `newHolidayLocked` or impact pending (`:1068`).
- **Reached from / Leads to:** no literal route link. `A01Clients.tsx:841` textually refers but does not link. Next: R-3/R-7, B-1/P-2.
- **Related screens:** A-1, R-7, R-10, B-5, P-2.
- **Important actions (Arabic verbatim):** «تقويم سنة جديدة» (`:765`), «عطلة جديدة» (`:768`); filters «السنة», «حالة الأرشفة» (النشطة/المؤرشفة/الكل, `:794-796`); derived badge «تقويم مؤكد / مؤكد جزئياً / غير مؤكد» (`:801-810`); KPI «أيام العطل الرسمية», «إجمالي أيام العطل», «فجوات اعتراف غير محسومة» (تُحسم افتراضياً حسب DD-8), «إجمالي الأنماط المتأثرة» (`:832-835`); overview day axis LTR Sunday-first (`:838-908`); bulk «تأكيد المحدد (n)» (`:922`), «إلغاء التحديد» (`:925`); per-row «إلغاء الأرشفة» (`:654`) or «تأكيد العطلة»/«إلغاء التأكيد» + «أرشفة» (`:663-668`); recognition matrix checkbox + `billing_treatment` options «تحتسب كيوم عمل / تحتسب كعطلة / لا تفوتر» (`:52-56,733-745`); impact modal actions «إلغاء التأكيد / أرشفة / إلغاء الأرشفة» (`:136-144`).
- **Validation:** new-holiday `date`, `days` (1–31), `name`; block pre-checked against paid payroll (`:372-380`). Archive/unarchive/unconfirm are **impact-gated**: confirm disabled while `locked || loading || impact.isError || !row || pending` (`:218`); **no reason text collected** (impact meaning shown instead, `:163-182`). `HolidayInPaidPayroll` 409 detail `paid_period_refs` surfaced («الأشهر: …», `:92-95,1078-1080,961-963`).
- **States / lifecycle:** «مؤكدة»/«غير مؤكدة» (`:635-637`), «مؤرشفة» (`:638`), confirmed-by name/date (`:640-645`), recognition cells «معترف / غير معترف / لم يُجب العميل بعد» (`:727`), amber «غير محدد» (`:749`). Impact tiers «none/rosters/calculations/payroll_unpaid/payroll_paid» (`:98-132`; `contracts/src/rostering/holiday.ts:133-161`).
- **Doc-vs-code conflicts:** `docs/screens.md:48` / `screens.ts:75` omit block confirmation (PD-482, migration 0610) and say «لكل عميل» while the key is per contract (`A08Holidays.tsx:44-47`); `0200:589,604` `unconfirmed` columns were dropped by `0610:56-57`.
- **Open points:** archive filter is a client-side projection because the list schema has no archive filter (`:288-296`); matrix unpaged (`:989-993`); a contract with no recognition row is reported but never written (`holiday.service.ts:442-447`).

### A-9 — إصدارات مجموعات القواعد (Rule-set versions)
- **Route / component / group:** `/admin/rule-sets` · `app/src/pages/admin/A09RuleSets.tsx` · admin / «محرّك القواعد» (`screens.ts:76`).
- **Open permission:** `rules.rule_set.read` (`screens.ts:76`).
- **Write-action permissions:** fork → `rules.rule_set.fork` (`rule-set.controller.ts:133`; UI gate `A09RuleSets.tsx:362,589`); dry run → `rules.dry_run.run` (`:264`; gate `:354`); rebase → `rules.rule_set.rebase` (`:227`; gate `:358`); activate → `rules.rule_set.activate` (`:233`; gate `:366`); retire → `rules.rule_set.retire` (`:201`; gate `:357`). Reads: `GET /rule-sets[/{id}]` (`:74,114`), `GET /rule-sets/{a}/diff/{b}` (`:140`), `GET /rule-sets/{id}/activation-preview` (`:254`), `GET /dry-run-reports/{id}` (`rules.dry_run_report.read`, `dry-run-report.controller.ts:40`), `GET /rule-templates` (`rules.rule_template.read`).
- **Classification:** wired, write-capable governance/lifecycle.
- **Purpose:** version list + lifecycle (activate/diff/dry-run/fork/rebase/retire), guardrails 2–3 (`0006_rules.sql:6-12`).
- **Persona(s):** activator (`super_admin`, `project_manager` — hold `.activate`); authoring roles that may fork/dry-run; `internal_auditor` read-only.
- **Reads:** `rule_set`, `rule`, `rule_template`, `dry_run_report`, `rule_set_list_totals.pending_count` (`rule-set.controller.ts:96-103`).
- **Creates/modifies:** `POST /rule-sets/{id}/fork` (new v+1 draft + copied rules, `rule-set.service.ts:272-322`); `/dry-run` (writes `dry_run_report`, `:264-289`); `/activate` (`activation.service.ts:561-567`); `/rebase` (`:845+`); `/retire` (soft delete, `:618-643`). Activation side effects: supersede/empty intersecting system windows (`activation.service.ts:522-559`), classification activation hook same tx (`:584-606`), audit (`:626-649`).
- **Prerequisites (incl. empty/disabled texts):** empty table «لا توجد مجموعات قواعد بعد» (`A09RuleSets.tsx:693`); activation disabled with reason when dry-run/completeness missing or draft stale (`:459-469,744-746`).
- **Reached from:** A-19 «إدارة عبر مجموعات القواعد (A-9/A-10)» link (`A19QueueSlas.tsx:224-226`); otherwise sidebar/Home.
- **Leads to:** none (no outbound nav).
- **Related screens:** A-10, A-12, A-11 (profiles are `kind='site_profile'` rule sets).
- **Important actions (Arabic verbatim):** «تفريع» (`:589-599`); «تشغيل جاف» + MonthPicker (`:485-488,708-719`); «إعادة البناء على الإصدار الحالي» (only when `isStale && canRebase`, `:721-731`); «تفعيل» → confirm modal (`:985-1099`), **reason required** (`confirmActivate` bails without `reason.trim()`, `:491`), past `يسري من` needs reason + preview check, backdate to closed/proposed month refused (`:1065-1071`); «حذف المسودة» confirm (`:1101-1134`); tabs «الفرق عن السابق» / «التشغيل الجاف» (`:806-813`), stale-only «الفرق عن النسخة النشطة الآن» (`:837-859`).
- **States / lifecycle:** `draft, dry_run_ready, active, superseded, retired` «مسوّدة / جاهزة للتفعيل / نشط / مؤرشف / مسحوب» (`app/src/api/rules.ts:41-50`); edits only for draft/dry_run_ready (DB trigger `rule_freeze`, `0006_rules.sql:126-165`).
- **Doc-vs-code conflicts:** A-12's comment claims A-9 hands A-12 `?set=` (`A12Completeness.tsx:124-127`) but A-9 has no link to `/admin/completeness`; registry lists «تقرير التشغيل الجاف» as a list column but it renders in the detail tab (`A09RuleSets.tsx:861-979`).
- **Open points:** «الإصدار النشط» KPI derives from the current page, can show `—` (`:304`); `site_manager` can open A-9 but lacks `rules.dry_run_report.read`, so the dry-run tab 403s (`:870-871`).

### A-10 — محرّر القواعد (Rule editor)
- **Route / component / group:** `/admin/rule-editor?set=&rule=&param=` · `app/src/pages/admin/A10RuleEditor.tsx` + siblings `app/src/pages/admin/rule-editor/{ConditionBuilder,ParamsForm,paramSchema,targeting,vocab}` · admin / «محرّك القواعد» (`screens.ts:77`).
- **Open permission:** `rules.rule.update` (`screens.ts:77`).
- **Write-action permissions:** save rule → `rules.rule.create` (`rule-set.controller.ts:166`); archive → `rules.rule.archive` (`:211`; UI gate `A10RuleEditor.tsx:163,326`). Reads `rules.rule_set.read`, `rules.rule_template.read`, catalogues.
- **Classification:** wired, write-capable authoring.
- **Purpose:** three-layer builder — Layer 1 targeting, Layer 2 priority/scope, Layer 3 template+parameters (`:380,397,468`).
- **Persona(s):** rule author (`hr`, `payroll_accountant`) (`matrix.ts:681-686`).
- **Reads:** `rule_set`, `rule`, `rule_template`, org/identity/lookup catalogues (`:126-147`).
- **Creates/modifies:** `POST /rule-sets/{id}/rules` (create/update in place, `rule-set.controller.ts:166-194`; camelCase→snake_case `app/src/api/rules.ts:438-469`); `POST .../rules/{ruleId}/archive` (`rule-set.service.ts:655-709`).
- **Prerequisites (incl. empty/disabled texts):** must be reached with `?set=`; without it «لم تُحدَّد مجموعة قواعد» (`:351-355`); ≥1 condition before save (`:538-539,317`); template loading «جارٍ تحميل القوالب…» (`:405-416`).
- **Reached from:** server-built completeness fix links `/admin/rule-editor?set=&rule=&param=` (`api/src/kernel/rules/completeness/messages.ts:15-21`; A-12 «افتح المحرّر», `A12Completeness.tsx:258`); billing classification source link (`B05BillingSheet.tsx:84`); attendance policy report link (`policy-report.ts:104`).
- **Leads to:** none (unsaved-changes guard intercepts leaving, `:41-42,256-276`).
- **Related screens:** A-9, A-12, A-16.
- **Important actions (Arabic verbatim):** Layer 1 «و — AND» / «أو — OR», «إضافة شرط», «إضافة مجموعة فرعية», trash (`ConditionBuilder.tsx:250,279,281,213-217`); Layer 2 «الأولوية», read-only «مستوى النطاق» (`:233-234,468-486`), sibling list «قواعد أخرى بنفس مجموعة القواعد — الأعلى نطاقاً ثم الأعلى أولوية يفوز» (`:490`); Layer 3 «نوع القاعدة», «قالب الاحتساب», «ملاحظات» (`:397-463`); «حفظ» disabled if locked/pending/no conditions/no set (`:317,531-537`), success «تم حفظ القاعدة ضمن نسخة المسودة.» (`:527-529`); «أرشفة القاعدة» confirm (irreversible, `:546-591`).
- **States / lifecycle:** editable only while set is draft/dry_run_ready; else «مقفل» + lock callout (`:236-239,347,510-514`); archive soft-deletes a rule.
- **Doc-vs-code conflicts:** `targeting.ts:44-51` folds a server `not` group into AND on load (no `not` builder) — saving loses negation (documented in-file).
- **Open points:** catalogue pickers capped at `OPTION_PAGE` (500) (`:148-158`); `grade` still fed from `@tajwal/seed-data` GRADES, not the live DB (`ConditionBuilder.tsx:32-37,64`); `attendance_type` local const.

### A-11 — بروفايلات المواقع (Site profiles)
- **Route / component / group:** `/admin/site-profiles` · `app/src/pages/admin/A11SiteProfiles.tsx` · admin / «محرّك القواعد» (`screens.ts:78`).
- **Open permission:** `rules.site_profile.read` (`screens.ts:78`).
- **Write-action permissions:** clone → `rules.site_profile.clone` (`site-profile.controller.ts:65-66`); apply → `rules.site_profile.apply` (`:110`). **Neither is UI-gated.** Reads `rules.site_profile.read`, `rules.rule_set.read`, `org.site.read`, `rules.rule_template.read`.
- **Classification:** wired, write-capable configuration.
- **Purpose:** ship ready-made profiles and configure sites by cloning/applying (guardrail 4; `A11SiteProfiles.tsx:240-242`).
- **Persona(s):** `payroll_accountant` (only clone holder, `matrix.ts:746-751`); apply held by `hr` + `payroll_accountant` (`:640-645`).
- **Reads/Creates:** `site_profile` + `rule_set`/`rule`/`rule_template`/`site`. `POST .../clone` → new draft rule_set + deep-copied rules + new site_profile row + audit (`site-profile.clone.ts:92-152`); `POST .../apply` → fork of active system set retargeted + `site.profile_id` update + audit (`site-profile.apply.ts:161-279`). Apply requires **non-blank reason** (422 `ReasonRequired`, `:120-130,167-168`) and refuses a zero-retarget apply (PD-32, `:183-205`).
- **Prerequisites (incl. empty/disabled texts):** profiles must exist (seeded four); pending «جارٍ تحميل البروفايلات…» (`:244-245`); parameters empty «لا توجد قواعد على هذا البروفايل بعد» (`:435-436`).
- **Reached from / Leads to:** none (no link into `/admin/site-profiles`; sidebar only). A-2 consumes the same profile list but not via navigation (`A02Sites.tsx:158-159`). Success callouts point to A-10/A-9 in prose (`:215-224`).
- **Related screens:** A-2, A-9, A-10.
- **Important actions (Arabic verbatim):** «المعاملات» read-only parameter viewer (`:258,414-446`); «تطبيق على موقع» modal «تطبيق — <name>» (`:324-412`) with «أثر التطبيق» preview and **سبب التطبيق required** (`:403-411`), «تأكيد التطبيق»; «استنساخ» modal (`:297-322`) with draft name + «إنشاء المسودة». Every profile card badged «لم يُفعَّل» (`:265`).
- **States / lifecycle:** each catalogue entry is a DRAFT never activated directly (`:241`); activation via A-9; `cloned_from_id` provenance (`:266-270`).
- **Doc-vs-code conflicts:** `screens.md:51`/registry say «أربعة بروفايلات جاهزة»; grid is paginated/data-driven, "four" is only KPI context text (`:228,248-289`). `rules.site_profile.update` exists in the matrix but `PUT /site-profiles/{id}` remains **unrouted** (`site-profile.controller.ts:20-22`).
- **Open points:** no permission gating on clone/apply buttons (`:256-261`) — only payroll_accountant may clone, others get an enabled button that 403s.

### A-12 — اكتمال الإعدادات (Configuration completeness)
- **Route / component / group:** `/admin/completeness?set=` · `app/src/pages/admin/A12Completeness.tsx` · admin / «محرّك القواعد» (`screens.ts:79`).
- **Open permission:** `rules.completeness_check.run` (`screens.ts:79`).
- **Write-action permissions:** run check → `rules.completeness_check.run` (`rule-set.controller.ts:151`); acknowledge → `rules.completeness_report.acknowledge` (`completeness-report.controller.ts:49`; UI gate `A12Completeness.tsx:172,254`).
- **Classification:** wired, actionable governance.
- **Purpose:** surface gaps/ambiguities/missing defaults/premium inversions, each linked to its editor; block activation until clean (`:343-357`).
- **Persona(s):** activators (`super_admin`, `project_manager`) acknowledge; `hr`/`payroll_accountant` run the check (cannot acknowledge) (`matrix.ts:695-709`).
- **Reads:** `GET /rule-sets` (bounded 500, `:132`), `GET /rule-sets/{id}`, `GET /rule-templates`; the report arrives from the mutation response and lives in local state (no `GET /completeness-reports/{id}`, `:152-160`).
- **Creates/modifies:** `POST /rule-sets/{id}/completeness-check` (writes `completeness_report`, repoints `rule_set.completeness_report_id`, `rule-set.controller.ts:151-164`); `POST /completeness-reports/{id}/acknowledge` (`warningKeys` replaces the stored set, caller sends the union, `:174-181`; service `checker.ts:683-705`). Errors can never be acknowledged away (`:692-698`).
- **Prerequisites (incl. empty/disabled texts):** pick a draft/dry_run_ready set, else any active (`:134-137`); before running «لم يُشغَّل فحص الاكتمال بعد» (`:360-364`).
- **Reached from:** none (sidebar only; the claimed A-9 `?set=` hand-off is not backed by a link).
- **Leads to:** A-10 via `fix_link` rendered as a real `<a>` «افتح المحرّر» (`:109-120,258`); gap link to A-4 (`/admin/price-lists`, `checker.ts:427`); A-11 mention.
- **Related screens:** A-9, A-10, A-4, A-11.
- **Important actions (Arabic verbatim):** «تشغيل فحص الاكتمال» (`:269-277`); «إقرار صريح» only for warnings and with permission, else «لا تملك صلاحية الإقرار» (`:251-257`); «افتح المحرّر» deep link (`:258`); filter «التصنيف» + «ما الذي يحجب التفعيل؟» + «N من M بنداً» (`:286-296`).
- **States / lifecycle:** report is transient local state; `isBlocking = severity==='error'` (`:203`); `blocked` drives callout (`:344-357`).
- **Doc-vs-code conflicts:** registry says findings are «حاجب للإقفال» (blocking *closing*, `screens.ts:79`), but the KPI is «بنود حاجبة للتفعيل» and the gate is in activation (`activation.service.ts:377-401`), not close.
- **Open points:** report not re-fetched on mount, so `?set=` does not auto-load a prior report; the A-9→A-12 `?set=` trigger has no UI.

### A-13 — المستخدمون والأدوار والصلاحيات (Users, roles & permissions)
- **Route / component / group:** `/admin/users` · `app/src/pages/admin/A13Users.tsx` (siblings `A13/GrantsEditor.tsx`, `A13/grants.ts`) · admin / «الوصول والحوكمة» (`screens.ts:80`).
- **Open permission:** `iam.user_account.read` (`screens.ts:80`; API `GET /users`, `user.controller.ts:41`).
- **Write-action permissions:** `GET /roles` and `GET /roles/{id}/field-visibility` require `iam.users.read` (`users-admin.controller.ts:282,306`); holders of both codes are identical (`super_admin`, `project_manager`, `hr`, `internal_auditor` — `matrix.ts:875-880,1350-1355`). `POST /users/invite` → `iam.users.invite|iam.external.invite|portals.external_admin.invite` (`:121`); `POST /users/{id}/link-person` → `iam.users.invite` (`:138`); resend same three (`:156`); deactivate/reactivate → `iam.users.deactivate` (`:179,196`); `PUT /users/{id}/roles` → `iam.users.grant_role` (SENSITIVE, `:242`; `matrix.ts:507`); `PUT /users/{id}/scopes` → `iam.users.set_scope` (SENSITIVE, `:252`; `matrix.ts:508`); `PUT /roles/{id}/field-visibility` → `iam.role.set_field_visibility` (SENSITIVE, `:317`; `matrix.ts:509`); `POST /users/{id}/accept-invitation` is `@Public()` (`:170`). `iam.session.revoke` exists in the matrix (`matrix.ts:158,883-888`) but has **no route and no UI**.
- **Classification:** wired.
- **Purpose:** three tabs — «المستخدمون» (directory), «مصفوفة الأدوار» (role catalogue, read-only), «ظهور الحقول» (per-role sensitive-column visibility) (`A13Users.tsx:99-103`).
- **Persona(s):** `super_admin` (all writes), `hr` (invite/deactivate/reactivate), `project_manager`/`internal_auditor` read-only.
- **Reads:** `GET /users` (`app/src/api/users.ts:131`), `GET /roles` (`:153`), `GET /roles/{id}/field-visibility` (`:179`), scope catalogues (`A13Users.tsx:133-136`).
- **Creates/modifies:** invite (`users.ts:311`), link-person (`:336`), resend (`:355`), deactivate/reactivate (`:397,417`), roles (`:442`), scopes (`:461`), field-visibility (`:485`). Invitation issues a one-time token (returned once; hash-only stored) shown via `InvitationLinkModal` (`A13Users.tsx:931`; `users.ts:72`). Deactivate revokes live sessions + audit `deactivate` (`users.admin.service.ts:539-558`). Grant/scope PUT writes whole before/after set to audit (`:703-715,788-798`); withdrawal closes `valid_to` + stamps `withdrawn_at` (`:685-691,761-767`; `0110:19-26`).
- **Prerequisites (incl. empty/disabled texts):** «لا توجد حسابات» (`:648`), «لا توجد أدوار» (`:668`), «لا توجد أعمدة محقومة لهذا الدور» (`:693`).
- **Reached from / Leads to:** sidebar only. Text points the operator to A-18 for client-rep invites («دعوة ممثل العميل من A-18», `A13Users.tsx:885`).
- **Related screens:** A-18, A-9/A-10, S-1.
- **Important actions (Arabic verbatim):** «دعوة مستخدم» (`:526`) → «إرسال الدعوة» (`:841`); ESS requires a person before API (`:288`). «الأدوار» (`:444`) → `GrantsEditor`: «حفظ» add (`:215`), «سحب» withdraw (`:147`), «تأكيد السحب» (`:256`); add requires «سبب التغيير» (`reasonGiven` ≥3 chars, `app/src/lib/reason-text.ts:3-4`), withdrawal requires «سبب السحب» (server 422 `ReasonRequired`, `users.admin.service.ts:642,727`). «ربط بموظف» (`:461`) → «تأكيد الربط» (`:905`), reason required (`:922`). «تعطيل» (`:465`) → «تأكيد التعطيل» (`:779`, reason required, `variant="danger"`). «إعادة تفعيل» (`:470`) → «تأكيد إعادة التفعيل» (`:806`, reason required; an offboarded rep is re-invited not reactivated, `:812-814`; server `AccountOffboarded`, `users.admin.service.ts:588`). «حفظ» field-visibility sends the whole role matrix and requires «سبب تغيير الظهور» (`:701-707`). Self-row lock: `is_self` row read-only («مقفل — حسابك», `:428`; «لا يعدّل المستخدم صلاحياته بنفسه», `:441`); server 409 `SelfGrant` (`users.admin.service.ts:641,726`).
- **States / lifecycle:** account `status ∈ {invited, active, suspended, deactivated}` (`A13Users.tsx:71-76`; `0005_iam.sql:30-31`); grants/scopes are half-open periods `[valid_from, valid_to)` with no DELETE (`0005_iam.sql:123-133,147-154`); badges «سارٍ / فترة منتهية / مسحوب / مفتوح» (`GrantsEditor.tsx:157-167`); field visibility `visible|masked|hidden` «ظاهر/مقنّع/مخفي» (`A13Users.tsx:87-91`; `0005_iam.sql:168`).
- **Doc-vs-code conflicts:** `app/src/api/users.ts:45-61` claims `GET /roles` unregistered and `GET /users` the narrow phase-0 SELECT — both stale (`users-admin.controller.ts:268-304` «P1-FIX-18»; `user.controller.ts:10-36` «P1-FIX-19»). `0107:36-37` promises a phase-6 `invitation_token` table; `0604:2-4` says none exists and invitations stay on `user_account` (code follows 0604).
- **Open points:** no distinct session-revoke control; role picker offers external roles and `setRoles` does no cross-realm check (service `:633-719`), inert only at `can()` time (`api/src/kernel/iam/index.ts:244-247,551`).

### A-14 — سلاسل الاعتماد (Approval chains)
- **Route / component / group:** `/admin/approval-chains` · `app/src/pages/admin/A14ApprovalChains.tsx` · admin / «الوصول والحوكمة» (`screens.ts:81`).
- **Open permission:** `workflow.approval_chain.read` (`approval.controller.ts:129-130`); KPI `GET /approvals/stats` needs `workflow.approval.read` (`escalation.controller.ts:33`).
- **Write-action permissions:** edit station `PUT /approval-chains/{id}/stations/{sid}` → `workflow.approval_chain.update` (SENSITIVE, `approval.controller.ts:179`; `matrix.ts:570`); fork, end, remove and create use the same guard.
- **Classification:** wired (P6-T12).
- **Purpose:** per client, the default approval chain and optional site and department chains (PD-720). The tree shows the client chain, then each site and department with its effective chain and a badge; the screen edits station role, approver mode, turnaround SLA and escalation role; creates a site or department chain prefilled from the inherited one; forks a dated version; ends an override from a date; removes an override no approval uses; and lists, per department, the departments with no valid effective chain.
- **Persona(s):** `super_admin`/`project_manager` edit; `site_manager`, `hr`, `internal_auditor` read (`matrix.ts:2226-2231`).
- **Reads:** `GET /approval-chains/tree?client_id=&date=`, `GET /approval-chains?client_id=`, `GET /approval-chains/coverage`, `GET /approval-chains/editor-options`, `POST /approval-chains/preview` (`app/src/api/approval-routing.ts`); `GET /roles` and `GET /approvals/stats` (`app/src/api/workflow.ts`). Writes: station PUT; fork PUT (`/approval-chains/{id}`); end POST (`/approval-chains/{id}/end`); remove DELETE (`/approval-chains/{id}`); create POST (`/approval-chains`).
- **Prerequisites (incl. empty/disabled texts):** «اختر عميلاً لعرض سلاسل الاعتماد.»; «لا توجد سلسلة اعتماد افتراضية لهذا العميل.» (client without a default chain); «بلا سلسلة اعتماد سارية» callout (site or department with no effective chain; create action only with update permission); «كل الأقسام النشطة لها سلسلة سارية.» (empty coverage list); «لا تحكم هذه السلسلة أي قسم حالياً (كل الأقسام لها سلاسل خاصة)» (chain governs no department).
- **Reached from / Leads to:** sidebar only; none out.
- **Related screens:** A-19 (same station route), A-9/A-10, P-1/P-11 (close policy), C-1/C-2 (client station).
- **Important actions (Arabic verbatim):** «إنشاء سلسلة» (client, top of the screen; coverage row when missing); «إنشاء سلسلة خاصة» (site or department with no own chain, or an inherited node); «تعديل خصائص المحطات الحالية»; «إنشاء إصدار جديد» (fork, saved as «حفظ كنسخة جديدة من تاريخ …»); «إنهاء التخصيص»; «حذف السلسلة الخاصة»; «فتح السلسلة» (coverage row with an invalid or ending chain). Badges: «تتبع سلسلة العميل», «تتبع سلسلة الموقع», «سلسلة خاصة بالموقع», «سلسلة خاصة بالقسم», «تحل محل سلسلة العميل», «تحل محل سلسلة الموقع», «تحل محل سلسلة العميل» (department), «بلا سلسلة», «السلسلة المطبّقة غير صالحة». Editor title «إنشاء سلسلة اعتماد» (client) or «إنشاء سلسلة خاصة» (site, department). Station fields: role select, «مطلوبة» / «يمكن تخطيها», «اعتماد واحد» / «موافقتان مستقلتان» / «اعتماد بالتناوب», «مهلة المحطة بالساعات», escalation role «بلا تصعيد». Before saving, the editor states from the start date which departments the chain will govern.
- **States / lifecycle:** chain `valid_from/valid_to` half-open; versions of one scope never overlap (different levels may); an archived chain never resolves and frees its dates; an override can be ended from a date (the scope falls back) or removed while no approval instance references it; client chains cannot be ended or removed; `allows_dual` XOR `rotating` CHECK; `client_rep` must `holds_subject=false`.
- **Doc-vs-code conflicts:** none material.
- **Open points:** role dropdown unfiltered (`:306`); `sequence`/`station_kind` not editable (`workflow.ts:210-211`).

### A-15 — أجهزة البصمة والتسجيل (Devices & enrollment)
- **Route / component / group:** `/admin/devices` · `app/src/pages/admin/A15Devices.tsx` · admin / «الأجهزة والدوام» (`screens.ts:82`).
- **Open permission:** `attendance.device.manage` (`screens.ts:82`).
- **Write-action permissions:** all A-15 writes under the same code: create (`devices.controller.ts:144-145`), retire (`:166-168`); server also has `PUT /devices/{id}` (`:154-155`) and `PUT /devices/alert-rules` (`:134-135`) unwired from this page. Reads differ: `GET /devices` accepts `attendance.device.manage` OR `attendance.import.run` OR `identity.identifier.create` (`:182-183`); `GET /devices/badges` accepts `manage` OR `identity.identifier.create` (`:115-116`); `GET /devices/health` requires `attendance.device_health.read` (`:90-91`).
- **Classification:** wired (P3-T18/T31/T32), desktop.
- **Purpose:** device registry giving a punch its site — serial↔site binding, badge-attribution source, enrolment/retirement; plus an unresolved-badge queue.
- **Persona(s):** estate/site engineer (`attendance.device.manage`: super_admin, project_manager, site_manager — `matrix.ts:1763-1768`).
- **Reads:** `GET /devices?site=&connection=&include_retired=` (`app/src/api/devices.ts:99-112`), `GET /devices/badges` (`:138-149`), `GET /devices/health` (`:171-188`), `GET /sites`, `GET /persons`, `GET /identity/unresolved-badges` (`identity.ts:599-624`).
- **Creates/modifies:** `POST /devices` (`devices.ts:218-229`), `POST /devices/{id}/retire` (`:237-251`, reason required). Side effects: query-key invalidation (`:223-225,243-247`).
- **Prerequisites (incl. empty/disabled texts):** `GET /sites` must resolve (`:123-125`); empty «لا أجهزة مطابقة» (`:358`); error «تعذّر تحميل السجل — أعد المحاولة» (`:358`); unresolved empty «لا توجد بطاقات معلّقة — تم إسناد الكل» (`:365`).
- **Reached from / Leads to:** no inbound/outbound nav. The unresolved «إسناد» button only flashes a message, does **not** navigate to E-4 (`:380`).
- **Related screens:** T-12 health, T-5 picker (`T05ImportConsole.tsx:219`), E-4 mapping, A-02 geo.
- **Important actions (Arabic verbatim):** «إضافة جهاز» modal «إضافة جهاز بصمة جديد»: «الرقم التسلسلي» (uppercased), «اسم الجهاز», «الموديل», «الموقع — ربط الرقم التسلسلي بالموقع», «الموضع الفعلي», «مصدر إسناد البطاقة», «جدولة السحب (دقيقة)» (`:408-425`); `connection` hard-coded `'pull'`, `has_credentials:false`, `ip:null` (`:172-175`); confirm «حفظ وربط بالموقع» (`:404`). Row click → «البطاقات المسجّلة على …» dialog (`:388-396,460-518`). «إيقاف الجهاز» → `إيقاف الجهاز {name} — الرقم التسلسلي {serial}` (`:429-448`), **reason ≥3 chars**, «تأكيد الإيقاف» (`:190,438`); retirement ≠ deletion (INV-10, `:443`). Filters «الموقع / كل المواقع», «الاتصال / كل الاتصالات», «إظهار المتقاعدة» (`:244-266`). Unresolved tab candidate `Select` narrowed to the sighting's site, «إسناد» disabled until chosen and only flashes «يُستكمل إسناد البطاقة من شاشة E-4…» (`:368-380`).
- **States / lifecycle:** `retired_at` → «متقاعد منذ {date}» (`:210-211`); active pull with/without credentials → «بيانات الاعتماد متوفرة / بلا بيانات اعتماد» (`:212-215`); retired rows muted and stay visible (`:353`).
- **Doc-vs-code conflicts:** `docs/screens.md:55` lists only registry + serial↔site + badge attribution; code adds retirement and an unresolved-badge queue. `screens.ts:82` repeats the narrower doc list.
- **Open points:** `PUT /devices/{id}` and `PUT /devices/alert-rules` exist server-side but no UI; A-15 fires `GET /devices/health` needing `attendance.device_health.read` (held by a superset in practice, implicit coupling); page deliberately renders no health verdict (`:26-28`).

### A-16 — التاغات (الوسوم) (Tags)
- **Route / component / group:** `/admin/tags` · `app/src/pages/admin/A16Tags.tsx` (shared `app/src/ui/TagMembershipModal.tsx`) · admin / «محرّك القواعد» (`screens.ts:83`).
- **Open permission:** `tags.tag.read` (`screens.ts:83`).
- **Write-action permissions:** create tag → `tags.tag.create` (`tag.controller.ts:128`; holders super_admin + hr, `matrix.ts:777-782`); membership add/end → `tags.tag_membership.create` (`tag.controller.ts:168,220`; holders super_admin + site_manager, `matrix.ts:798-800`); membership read `tags.tag_membership.read` (`:101`). **Neither write button is UI-gated.**
- **Classification:** wired, write-capable reference-data + dated-membership.
- **Purpose:** tag catalogue (closed `applies_to` set) and dated membership as-of a date (`:22-36`).
- **Persona(s):** `hr` (catalogue), `site_manager` (memberships) (`matrix.ts:795-797`).
- **Reads:** `tag` (+ `contract_tag_count`/`person_tag_count`, `tag.controller.ts:80-87`), `tag_membership` (half-open filter, `:110-117`), name resolvers.
- **Creates/modifies:** `POST /tags` (server assigns `code`; `:128-160`); `POST /tags/{id}/members` (`:168-212`); `PATCH /tags/{id}/members/{memberId}` closes interval via `valid_to`, no DELETE (`:220-255`). Membership `reason` required by the shared modal (`tags.ts:146-165`; `TagMembershipModal.tsx:100-101`).
- **Prerequisites (incl. empty/disabled texts):** catalogue empty «لا توجد تاغات بعد» (`:217`); members empty «لا يوجد أعضاء لهذا التاغ في هذا التاريخ» (`:269`).
- **Reached from / Leads to:** none.
- **Related screens:** A-10 (tags are the only user-extensible targeting attribute; `A10RuleEditor.tsx:136-138`); E-2 shares the modal (`E02EmployeeFile.tsx:1127-1154`).
- **Important actions (Arabic verbatim):** «تاغ جديد» modal with «اسم التاغ», «ينطبق على» (موظف/عقد/قسم/سجل), «وصف» (`:275-297`); «إضافة عضوية» modal with «المرجع» free text («لا يوجد منتقٍ بعد قبل المرحلة 1», `:319-321`), «من تاريخ» + required «السبب» (`TagMembershipModal.tsx:96-102`); «إنهاء» ends membership today (`:68-72`); «كما في تاريخ» re-queries (`:234-235`).
- **States / lifecycle:** membership DATED with `valid_from`/`valid_to` (`valid_to:null` = «مستمر», `:149`); ended rows never deleted; overlapping live rows refused by EXCLUDE (`0006_rules.sql:201-205`); retired tag filtered from A-10's picker (`A10RuleEditor.tsx:137`).
- **Doc-vs-code conflicts:** registry says «العضوية الحالية» (`screens.ts:83`) but the screen is dated/as-of (`:196-197,242-244`); `tags.tag.update` exists in the matrix (`matrix.ts:783-788`) but no update/retire route and no UI.
- **Open points:** «تاغ جديد» sends `applies_to` as a single-element array (`:100`) though schema allows multiple (`tags.ts:35`); membership subject picker is raw text.

### A-17 — تفويضات العمل الإضافي (Overtime authorisations)
- **Route / component / group:** `/admin/ot-authorisations` · `app/src/pages/admin/A17OtAuthorisations.tsx` · admin / «الأجهزة والدوام» (`screens.ts:84`).
- **Open permission:** `attendance.ot_authorisation.manage` (`screens.ts:84`).
- **Write-action permissions:** every A-17 route carries the same guard (`overtime-authorization.controller.ts:84-85` create, `:135-136` revoke, `:153-154` list, `:164-165` policy-report, `:186-187` unauthorised). Roles: super_admin, project_manager, site_manager, department_head (`matrix.ts:1755-1760`; site_supervisor denied).
- **Classification:** wired (P3-T18/T10/T28); outstanding list is a deliberate phase-3 zero.
- **Purpose:** the approve side of INV-21 — authorise overtime by scope/period/ceiling with a mandatory attached document; revoke with a reason; show unauthorised-outstanding that gates closing.
- **Persona(s):** authorisers — site/project manager, department head.
- **Reads:** `GET /overtime-authorizations?site=&scope_kind=&status=` (`app/src/api/authorisations.ts:96-102`), `GET /overtime/unauthorised?period=` (`:133`; period `2026-08`), `GET /reason-codes?domain=overtime_authorization` (`identity.ts:542-555`), `GET /users?realm=staff` (`users.ts:112-131`), `GET /sites`, `GET /departments`, `GET /persons`, `GET /work-packages`, `GET /persons/{id}/contracts`.
- **Creates/modifies:** `POST /overtime-authorizations` multipart (`authorisations.ts:167-176`, file part required); `POST /overtime-authorizations/{id}/revoke` (`:199-200`). Server runs a classification trigger hook in the same txn (create `overtime-authorization.service.ts:146-155`; revoke `:325-334`).
- **Prerequisites (incl. empty/disabled texts):** reason-code catalogue non-empty (`:734-745`); sites/departments/persons/staff accounts resolve (`:210-237,362-365`). Empty authorisations «لا تفويضات مطابقة» (`:555`); error «تعذّر تحميل السجل — أعد المحاولة» (`:555`); empty outstanding «لا إضافي غير مفوَّض عن 2026-08 — القائمة تأتي من الخادم، ومصنِّفها يصل في المرحلة الرابعة» (`:592`).
- **Reached from:** T-7's unauthorised-overtime payload card `Link to "/admin/ot-authorisations"` labelled «منح تفويض بأثر رجعي — A-17» (`app/src/pages/attendance/queue-payloads/UnauthorisedOvertime.tsx:157-164`, path const `:33`).
- **Leads to:** `Link to "/admin/reason-codes"` (A-21) when the reason catalogue is empty and user holds `audit.reason_code.create` (`A17OtAuthorisations.tsx:738-740`).
- **Related screens:** A-21, A-12 (consumes `/overtime-authorizations/policy-report`), T-7, A-13.
- **Important actions (Arabic verbatim):** «تفويض جديد» modal (`:596-769`). «النطاق» over five kinds (`:611-618`; `SCOPE_AR` `:67-73`: «شخص-يوم»، «شخص-فترة»، «عقد»، «قسم»، «حزمة عمل»); «الموقع» required; «القسم — يُقيَّد به الاعتراف» required; scope-dependent pickers; «سقف الساعات» hint «اتركه فارغًا لتفويض مفتوح السقف — الصفر حظر وليس سقفًا» (`:698-700`); «رمز السبب» required; «مقدِّم الطلب» required with hint «…يجب أن يختلف عن المفوِّض (أنت)…» (`:715-728`). «المفوِّض» is **not** a form field. Document-required: file input under «المستند المساند (إلزامي — لا يُحفظ التفويض بدونه، PRD-INV-21)» with red hint (`:751-768`); submit returns early without a file (`:332`), disabled while `!file` (`:607`). «إلغاء التفويض» → revoke modal (`:771-797`), «رمز سبب الإلغاء» required, «تأكيد الإلغاء» disabled without it (`:401,781`); revoke = status change not delete (`:786`).
- **States / lifecycle:** status `authorised|revoked|expired` → «نشط/ملغى/منتهٍ» (`:80-81,472`); only `authorised` rows revocable (`:476-478`); revoke of non-authorised refused 409 (`overtime-authorization.service.ts:257-274`); closed-month refused (`authorisation-support.ts:361-382`); consumed/ceiling shown `consumed / hours_ceiling` or «بلا سقف» (`:443-449`).
- **Segregation of duties:** `requested_by === session.userAccountId` → 409 `SegregationOfDuties`, «لا يجوز أن يكون طالب الساعات الإضافية هو نفسه من يعتمدها» (`overtime-authorization.controller.ts:95-104`); `authorised_by` bound from session (`:116`; service `:120`); DB `CHECK (requested_by <> authorised_by)` (`0303:80`).
- **Doc-vs-code conflicts:** `docs/screens.md:57`/`screens.ts:84` list «authoriser» as content; code makes the authoriser the session and adds «مقدِّم الطلب» (`:55-59,713-728`); `packages/contracts/src/attendance/authorisation.ts:150` still says `requested_by` is «the man the hours are FOR» — stale vs R2-006 (`A17OtAuthorisations.tsx:116-123`); UI «الصفر حظر وليس سقفًا» vs `min={0}` permitting zero that the contract refuses (`authorisation.ts:72-75`).
- **Open points:** outstanding list intentionally empty in phase 3 (`overtime-authorization.service.ts:412-422`); «مقدِّم الطلب» needs `iam.user_account.read`, not held by site_manager/department_head (`matrix.ts:875-880` vs `:1755-1760`), so their picker is empty.

### A-18 — المستخدمون الخارجيون والتفويضات (External users & delegations)
- **Route / component / group:** `/admin/external-users` · `app/src/pages/admin/A18ExternalUsers.tsx` (siblings `A18/Delegations.tsx`, `A18/reverify-state.ts`) · admin / «الوصول والحوكمة» (`screens.ts:85`).
- **Open permission:** `iam.external.read` (`users-admin.controller.ts:98`).
- **Write-action permissions:** invite → three OR-ed codes (`:121`); resend (`:156`); reverify → `iam.external.reverify|portals.external_admin.reverify` (`:212`); offboard → `iam.external.offboard|portals.external_admin.offboard` (SENSITIVE, `:231`; `matrix.ts:510`); delegation read `iam.delegation.read` (`delegation.controller.ts:28`); create `iam.delegation.create|iam.delegation.create_own` (`:43`); revoke `iam.delegation.revoke` (`:54`).
- **Classification:** wired (reps lifecycle since P1; delegations writable in phase 6).
- **Purpose:** two tabs — «ممثلو العميل» (invitation, re-verification countdown, sponsor, offboard) and «التفويضات» (dated, scoped delegations).
- **Persona(s):** `super_admin`/`project_manager` (invite/reverify/offboard/delegations); `hr`, `internal_auditor` read.
- **Reads:** `GET /users/external?client=` (`users.ts:213`), `GET /delegations` (`delegations.ts:78`), `GET /auth/me`, `GET /users` (`Delegations.tsx:128`). Writes: invite (`users.ts:311`), resend (`:355`), reverify (`:511`), offboard (`:539`), delegation create (`delegations.ts:98`), revoke (`:118`).
- **Offboard side effects (one txn):** status → deactivated, sessions revoked (`external.service.ts:828`), every live delegation revoked either direction (`:835-840`), every `data_scope` closed + `withdrawn_at` (`:845-851`), audit `deactivate` with `offboarded_side` (`:853-866`). Invitation issues a 72-hour one-time token («إليه يُرسَل رابط الدعوة لمرة واحدة، ويعيش 72 ساعة», `A18ExternalUsers.tsx:485`; `0107:56-63`).
- **Prerequisites (incl. empty/disabled texts):** reps «لا يوجد ممثلون» (`:451`); delegations «لا توجد تفويضات» (`Delegations.tsx:365`). Delegations list only fetched when its tab is active (`:102`) but the component is always mounted, so its error callout shows on both tabs (`A18ExternalUsers.tsx:377-378`).
- **Reached from / Leads to:** sidebar only; none out.
- **Related screens:** A-13 (cross-references A-18 at `A13Users.tsx:885`), C-1/C-2, S-1.
- **Important actions (Arabic verbatim):** «دعوة ممثل جديد» (`:430`) modal «دعوة ممثل عميل جديد» (`:460`, fields «الاسم»/«العميل»/«البريد الإلكتروني», derived read-only «اسم الدخول» `:475-488`); role hard-wired to `external_client_rep` (`:103,166-168`), scope `[{scope_kind:'client', scope_ref: clientId}]` (`:187`). «توليد رابط دعوة جديد» only for `invited` (`:308-317`). «إعادة التحقق» for non-invited/non-closed (`:319-327`), no reason. «إنهاء الخدمة» → «تأكيد إنهاء الخدمة» (`:504`), `variant="danger"`, requires «سبب إنهاء الخدمة» (`:512`). Delegations: «تفويض جديد» (`:349`) modal with «إلى (المفوَّض إليه)» picker, «النطاق» restricted to the session's own scopes (`:404-413`), optional «المحطة (اختياري)» raw id (`:414-416`), «من تاريخ»/«إلى تاريخ», required «السبب» (`:425-427`); «إنهاء مبكر» → «تأكيد الإنهاء» (`:439`), required «سبب الإنهاء المبكر» (`:449`), archival not delete.
- **States / lifecycle:** rep status «مدعو/نشط/موقوف/أُنهي» (`:66-71`); re-verification clock computed server-side in Asia/Amman, screen only buckets: closed → no-clock → overdue → soon(≤7) → ok (`reverify-state.ts:14-19`); clock starts at accept, default 90 days (`0105:44`); «Silence deactivates» (`A18ExternalUsers.tsx:38-60`). Reverifying a contract-expiry-suspended rep revives only if a live contract exists (`external.service.ts:729-759`). Self-reverify refused 409 `SelfGrant` (`:700-708`). Offboarding is terminal (`0608:18-20`; `users.admin.service.ts:585-588`). Delegation validity is **inclusive** `[from_date, to_date]` unlike every other dated table (`Delegations.tsx:249-256`; `0105:109`; `0603:25-29`); client-derived status active/upcoming/ended/revoked (`:57-64`).
- **Doc-vs-code conflicts:** stale `GET /roles`-unregistered comments (`:91-103`; `users-admin.controller.ts:268-304`). `0604:25-47` defers `offboarding_has_side`; `0608` lands it NOT VALID (`:13-20`).
- **Open points:** «تفويض جديد» not UI-gated (only `internal_auditor` lacks create, so its button 403s); `super_admin` holds `create` but not `create_own`, and the form hard-codes `from_user_id = me` (`Delegations.tsx:184`), so the service treats it as self-service (`delegation.service.ts:326-333`); station field is a raw id input (`:415`).

### A-19 — مدد الطوابير والتصعيد (Queue SLAs & escalation)
- **Route / component / group:** `/admin/queue-slas` · `app/src/pages/admin/A19QueueSlas.tsx` · admin / «الوصول والحوكمة» (`screens.ts:86`).
- **Open permission:** `workflow.queue_sla.read` (`escalation.controller.ts:53`).
- **Write-action permissions:** station turnaround `PUT /approval-chains/{id}/stations/{sid}` → **`workflow.approval_chain.update`** (`approval.controller.ts:179`) — a different code from the gate, SENSITIVE, super_admin/project_manager only. Queue-kind rules have **no write route** here (locked DS-59; edits via A-9/A-10, `A19QueueSlas.tsx:33-44,228`). «أقدم العناصر المتأخرة» `GET /review-queue?overdue=true` → `attendance.queue.manage` (`queue.controller.ts:50`).
- **Classification:** wired (P6-T12).
- **Purpose:** show per-queue-kind SLA rules read-only, allow direct editing of per-station turnaround + escalation role, surface the oldest overdue queue items.
- **Persona(s):** `super_admin`/`project_manager` edit stations; `site_manager`, `hr`, `payroll_accountant`, `internal_auditor` read; queue holders for overdue.
- **Reads:** `GET /queue-slas` (`workflow.ts:266`; response `queue_kinds[]` + `stations[]`), `GET /roles` (`A19QueueSlas.tsx:55`), `GET /review-queue?overdue=true` (`queues.ts:195`). Writes: station PUT (`workflow.ts:213`; body assembled `:86-96`).
- **Prerequisites (incl. empty/disabled texts):** «لا توجد قواعد مدد لأنواع الطوابير» (`:236`), «لا توجد محطات معرَّفة» (`:261`), overdue «لا توجد عناصر تجاوزت مهلتها حالياً» (`:273`).
- **Reached from / Leads to:** sidebar only. Leads to: A-9 via «إدارة عبر مجموعات القواعد (A-9/A-10)» link `to="/admin/rule-sets"` (`:224-226`).
- **Related screens:** A-14, T-7, P-11.
- **Important actions (Arabic verbatim):** queue-kind table **always locked**: status «مقفل» (`:136`), footer «كل صف مقفل (DS-59) — تعديل مهلة نوع الطابور يمرّ عبر مجموعة قواعد جديدة، لا عبر هذه الشاشة.» (`:228`); columns «المهلة (ساعة)», «يتصعّد إلى», «يمنع الإقفال» («حاجب»/«لا يحجب») (`:119-138`). Station table: «تحرير الإعدادات»/«حفظ الإعدادات» (`:250`), «هدف الدوران (ساعة)» (`:149-158`), footer documents the route (`:253`). KPI «أنواع الطوابير», «أنواع تحجب الإقفال», «متأخر عبر كل الطوابير», «يحجب إقفال الشهر الآن» (`:203-208`); callout «إعدادات مدد الطوابير والمحطات نطاقها محدود… لا توجد صفحات لهذه الجداول.» (`:217-219`).
- **States / lifecycle:** queue-kind SLA rows served whole; station `turnaround_sla_hours` nullable (`0601:85-86`) with `escalates_to_role_id` optional (`:87`). No reason fields.
- **Doc-vs-code conflicts:** `app/src/api/workflow.ts:59-65` claims `queueSlaStationRowSchema` lacks `role_id`/`allows_dual`/`rotating` and A-19 falls back to `useChains()` — **wrong on both halves**: the schema carries them (`packages/contracts/src/workflow/chain.ts:214-225`) and A-19 imports neither (`A19QueueSlas.tsx:16-21,86-96`). Page header (`:36-40`) is correct.
- **Open points:** escalation role names resolve via `useRoles`; if `GET /roles` fails both columns render «—»; `saveStations` fires one PUT per edited station without awaiting and immediately closes edit mode (`:80-111`) — per-row failure only via the shared `updateStation.isError` callout (`:197-201`).

### A-20 — مصفوفة أزمنة التنقّل (Travel-time matrix)
- **Route / component / group:** `/admin/travel-matrix` · `app/src/pages/admin/A20TravelMatrix.tsx` · admin / «الأجهزة والدوام» (`screens.ts:87`).
- **Open permission:** `attendance.travel_matrix.manage` (`screens.ts:87`); both routes carry it (`travel-matrix.controller.ts:35-36` GET, `:44-45` PUT). Roles: super_admin, project_manager only (`matrix.ts:1781-1786`; site_manager denied because a cell is cross-site, comment `:1778-1780`).
- **Write-action permissions:** `PUT /travel-matrix` (same gate).
- **Classification:** wired (P3-T18/T31).
- **Purpose:** edit the site-pair → minimum travel-minutes matrix feeding the server-side geographic-implausibility check (FR-ATT-5); report coverage.
- **Persona(s):** centralized admin/project manager (cross-site authority).
- **Reads:** `GET /travel-matrix[?site=]` (`devices.ts:266-273`), `GET /sites` (`A20TravelMatrix.tsx:72`). Modifies: `PUT /travel-matrix` bulk preview-then-commit (`devices.ts:294-297`); `putTravelMatrixSchema` requires 1–500 pairs, distinct sites, refuses both directions of one pair (`packages/contracts/src/attendance/device.ts:658-709`); `source` not accepted (`:642-644`).
- **Prerequisites (incl. empty/disabled texts):** `GET /sites` non-empty (`:72-73,251`); unevaluated cell empty (`:91-94,160`); «أزواج غير مقيَّمة» KPI «يتخطّاها الفحص بصمت — الهدف صفر» (`:228-234`); nearest pair «لا أزواج مقيَّمة بعد» (`:245`).
- **Reached from / Leads to:** no inbound/outbound nav (grep: only `screens.ts:87`).
- **Related screens:** T-7 (`geographic_implausibility` queue items, `:262-267`), A-02 (site geo/`sites_without_geo`).
- **Important actions (Arabic verbatim):** edit a cell clamps `[0,1440]`, keyed by sorted unordered pair (`:96-104`; `pairKey` `:45-47`); «حفظ التعديلات (n)» disabled with no pending edits/while saving (`:197-199`), flash «اعتُمدت المصفوفة — {updated+created} زوج محدّث» (`:120`); «تجاهل التعديلات» (`:196`); diagonal «—» (`:151`); input `min=0 max=1440 step=1` (`:155-160`), `minimumMinutes = z.int().min(0).max(1440)` (`device.ts:624`) — `0` means «لا حدّ» distinct from empty meaning «not evaluated» (`:23-27,209-210`).
- **States / lifecycle:** cell precedence pending → server → empty (`:91-94`); coverage KPIs from server `totals`: `pairs_possible`, `pairs_not_evaluated`, `computed`, `edited`, `sites_without_geo` (`:213-248`; server `travel-matrix.service.ts:189-191`). Storage: `travel_time_matrix_ordered_pair CHECK (site_a_id < site_b_id)` (PD-114, `0304:195`); helper `travel_minimum_minutes` reads either direction, NULL = not evaluated never zero (`:208-217`).
- **Doc-vs-code conflicts:** `docs/screens.md:60` matches.
- **Open points:** `useTravelMatrix` accepts a `site` filter server-side (`devices.ts:261-274`) but A-20 always calls it with no argument (`:68`), so the matrix is always the full set.

### A-21 — رموز الأسباب (Reason codes)
- **Route / component / group:** `/admin/reason-codes` · `app/src/pages/admin/A21ReasonCodes.tsx` · admin / «المرجعيات» (`screens.ts:96`).
- **Open permission:** `audit.reason_code.read` (`screens.ts:96`).
- **Write-action permissions:** create → `audit.reason_code.create` (`api/src/kernel/audit/reason-code.controller.ts`; UI gate `A21ReasonCodes.tsx:104,218`). The API has **list + create only** — no edit/archive route (`A21ReasonCodes.tsx:35-38`).
- **Classification:** setup / master reference data (closed reason vocabulary).
- **Purpose:** the single catalogue of reason codes across every domain the product's `useReasonCodes('<domain>')` call sites read — attendance correction, settlement, deduction, closure, billing, identity merge, payroll, workflow, close, overtime authorisation; **view + add only** (`screens.ts:96`; `A21ReasonCodes.tsx:52-67`).
- **Persona(s):** `super_admin` (holds create); `internal_auditor`, `hr`, `payroll_accountant`, site roles read.
- **Reads:** `GET /reason-codes?domain=&page=&limit=` (`app/src/api/identity.ts:542-555`); entity `reason_code` (`0004_audit.sql:22-34`; `UNIQUE (domain, code)`). Domains enumerated `KNOWN_DOMAINS` (`A21ReasonCodes.tsx:56-67`) plus `LOOKUP_MANAGED_DOMAINS` for `ss`/`advance` (`:70-73`).
- **Creates/modifies:** `POST /reason-codes` (`domain`, `code`, `name_ar`, `name_en`, `requires_note`, `requires_approval`). No update/archive. An unwanted row is superseded by a new code (`:35-38,195-197`). PD-571: `ss`/`advance` domains moved to A-6 and the server refuses them on `POST /reason-codes` (`:45-49,70-73`).
- **Prerequisites (incl. empty/disabled texts):** none; empty «لا توجد رموز أسباب في هذا النطاق بعد» (`:237`); read failure callout «تعذّر قراءة الكتالوج» (`:189-193`).
- **Reached from:** A-17's empty-catalogue link `Link to="/admin/reason-codes"` (`A17OtAuthorisations.tsx:738-740`); otherwise sidebar/Home.
- **Leads to:** none.
- **Related screens:** A-6 (the `ss`/`advance` reason tabs per PD-571), A-17 (OT reasons).
- **Important actions (Arabic verbatim):** filter by domain (`TESTIDS.a21.domainFilter`, `:209-217`); «إضافة رمز» (`:219`) → modal «إضافة رمز سبب» (`:241-292`); fields «النطاق» (+ «أخرى…» custom, `:257-268`), «الرمز» (unique within domain), «التسمية بالعربية», «التسمية بالإنجليزية», «يتطلب ملاحظة» («لا يكتمل الاستخدام دون ملاحظة»), «يتطلب اعتماداً إضافياً» («فعل حسّاس — يحتاج معتمِداً ثانياً»); submit blocked if domain/code/name blank or a lookup-managed custom domain is typed (`:123,251,265-267`); success flash «تمت إضافة «…» إلى نطاق …» (`:136`).
- **States / lifecycle:** none (no statuses/locks); callouts document the no-edit/no-archive rule (`:195-197`) and the A-6 split (`:199-201`).
- **Doc-vs-code conflicts:** `docs/PRD.md:1249,2095` list reason codes among the lookups "managed from their own screens"; A-06 documents that reason codes are NOT one of its tabs («لها مصادرها الخاصة», `A21ReasonCodes.tsx:28-33`; `A06Lookups.tsx:50-59`). `docs/screens.md` has no A-21 row at all.
- **Open points:** `domain` has no CHECK in migration 0004, deliberately open vocabulary (`A21ReasonCodes.tsx:40-43`); the OT domain seeds no codes yet (R2-008), so A-17 was unusable until one is added.

## Module E — Employees & contracts (10 screens)

### E-1 — سجل الموظفين (Employee register/list)
- **Route / component / group:** `/employee/list` · `app/src/pages/employee/E01EmployeeList.tsx` · module `employee` («الموظفون والعقود», `screens.ts:56`) / group «ملفات الموظفين» · `device: 'desktop'` · phase P1 (`app/src/nav/screens.ts:99`).
- **Open permission:** `identity.person.read` (`screens.ts:99`; route gate `ScreenGate.tsx:20-31`; sidebar filter `Sidebar.tsx:34-56`). The same code (OR `portals.person.read`) guards `GET /persons` and `GET /persons/{id}` (`person.controller.ts:99,149`). Matrix holders: `super_admin, project_manager, site_manager, site_supervisor, department_head, hr, payroll_accountant, internal_auditor, data_entry` (`matrix.ts:1111-1116`).
- **Write-action permissions:** none — read-only screen.
- **Classification:** master/reference data + read-only operational index.
- **Purpose:** a server-paged/filtered register of persons. Search hits the server (`q` = job-number prefix, national-id exact, name contains — one `WHERE`, `E01EmployeeList.tsx:26-42`; `person.controller.ts:93-98`); the count is the server's over the whole filtered set (INV-9, `E01:136,310-323`). F3 focuses the search box, Enter looks up the typed number via the merge-following endpoint and opens the file (`E01:147-171,244-248`).
- **Persona(s):** HR / data entry / supervisors looking a person up.
- **Reads:** `usePersons` → `GET /persons?q&site&attendance_type&status&tag&page&limit` (`app/src/api/identity.ts:312-348`); `useSiteCatalogue` → `GET /sites` (`identity.ts:523-534`); `useTags` → `GET /tags` (`app/src/api/tags.ts:74-88`); `usePersonByJobNumber` → `GET /persons/by-job-number/{n}` (`identity.ts:356-368`); `useMe` → `GET /auth/me`. Row shape `PersonListRow` (`packages/contracts/src/identity.ts:795-806`). Columns: `الرقم الوظيفي`, `الاسم`, `المواقع` (sub `عقود سارية`), `نوع الدوام`, `الحالة`, `التاغات` (`E01:175-229`). Attendance badges `شهري`/`شفتات`/`يوميات`/`مقطوع` (`E01:46-50`); statuses `مسوّدة`/`تحت التجربة`/`نشط`/`موقوف`/`مؤرشف` (`app/src/api/identity.ts:1216-1222`).
- **Creates/modifies:** **none** — read-only screen; no create form and no mutation hook.
- **Prerequisites (incl. empty/disabled texts):** no site/client needed. Error `لم يُحمَّل السجل — لا تُعرض أي بيانات بديلة` (`E01:298-300`); lookup error `لم يُفتح أي ملف` (`E01:304-306`); table empty `جارٍ التحميل…` / `لا توجد بيانات` (`E01:352`). Rows with `merged` render a purple `مدموج` badge (`E01:183`); missing job number shows `بلا رقم وظيفي بعد` in the drawer (`E01:393`). Deferred: the `الموقوف صرفه` filter is deliberately absent (callout, `E01:326-336`).
- **Reached from:** TopBar File menu `سجل الموظفين` (F3) → `/employee/list` (`app/src/shell/TopBar.tsx:12`). No other in-app link.
- **Leads to:** E-2 `/employee/file?id=…` (`E01:170,381`) and E-3 `/employee/contracts?person=…` (`E01:372`, `إدارة العقود`, only if `identity.contract.read`, `E01:87,367`).
- **Related screens:** E-2, E-3.
- **Important actions (Arabic verbatim):** search box (`aria-label="بحث في سجل الموظفين"`, placeholder `بحث بالاسم أو الرقم الوظيفي أو الرقم الوطني…`, `E01:239-253`); filters `الموقع`, `نوع الدوام`, `الحالة`, `التاغ` (`E01:256-284`); row-click drawer; drawer buttons `إدارة العقود` and `فتح الملف الكامل` (`E01:365-386`). No confirm dialogs (no writes).
- **States / lifecycle:** person status closed set `draft|probation|active|suspended|archived` (`packages/contracts/src/identity.ts:72`); `merged` flag. `include_drafts` is never sent, so unapproved drafts are excluded server-side (`identity.ts:308-310`).
- **Doc-vs-code conflicts:** nav title `سجل الموظفين` vs docs `Employee list` / `قائمة الموظفين` (`docs/screens.md:66`, `docs/screens-ar.md:66`); code adds a `التاغات` column and site/type/status/tag filters and name+NID search, absent from the doc row (`screens.md:66`).
- **Open points:** none material.

### E-2 — ملف الموظف (Employee file, tabs)
- **Route / component / group:** `/employee/file` · `app/src/pages/employee/E02EmployeeFile.tsx` (+ `app/src/pages/employee/E02/`) · `hideFromNav: true` (`screens.ts:36-42,100`) · group «ملفات الموظفين» · desktop · P1.
- **Open permission:** `identity.person.read` (`screens.ts:100`); sub-actions check `identity.contract.read` (`E02EmployeeFile.tsx:130`), `identity.document.upload` (`E02:134`), `tags.tag_membership.create` (`E02:137`), `tags.tag_membership.read` (`E02:138`).
- **Write-action permissions:** `PUT /persons/{id}` (`identity.person.update`), `PUT /persons/{id}/disbursement` (`identity.disbursement.update`), `POST /persons/{id}/documents` (`identity.document.upload`), `GET /documents/{id}/content` (`identity.document.read`), tag membership `tags.tag_membership.create`.
- **Classification:** master data (one person's file) + operational edits.
- **Purpose:** the single file — identity, SS/compliance, disbursement channel, device/badge identifiers, documents — tabs over one file. One audited `GET /persons/{id}` per open (`E02:64-67`). Masked (`•••`) fields render as received and are never put in editable controls; hidden fields render label-only (PD-26, `E02:47-60,80-99`).
- **Persona(s):** HR.
- **Reads:** `usePerson` `GET /persons/{id}`; `useContracts` `GET /persons/{id}/contracts?as_of=` (`as_of = todayIso()`, `E02:107,113`); `useIdentifiers` `GET /persons/{id}/identifiers`; `useDisbursement` `GET /persons/{id}/disbursement`; `useDocuments` `GET /persons/{id}/documents`; `useSiteCatalogue` `GET /sites`; `useTags` `GET /tags`; `useLookup` `GET /lookups/{kind}` for banks/nationalities/exchange-houses (`E02:112-118,191-199`; hooks in `app/src/api/identity.ts:371-493`, `app/src/api/lookups.ts:198-225`).
- **Creates/modifies:** `useUpdatePerson` → **`PUT /persons/{id}`** (`identity.ts:894-907`; controller `person.controller.ts:159-172`, `identity.person.update`). `useUpsertDisbursement` → **`PUT /persons/{id}/disbursement`** (`identity.ts:915-929`; `disbursement.controller.ts:83-111`, `identity.disbursement.update`; schema `packages/contracts/src/onboarding.ts:164-192`). `useUploadDocument` → **`POST /persons/{id}/documents`** (multipart, ≤10 MB, `identity.document.upload`, `onboarding.ts:277-294`). `useDocumentDownload` → **`GET /documents/{id}/content`** (`identity.document.read`). Tag membership → **`POST /tags/{id}/members`** and **`PATCH /tags/{id}/members/{memberId}`** (`app/src/api/tags.ts:151-186`), reason required. Reasoned edits: `REASONED_PERSON_FIELDS = [ss_registered_wage, ss_enrolled, ss_enrolled_from, hire_date, fingerprint_exempt]` (`identity.ts:277-284`); the reason diff drives `reasonMissing` and disables Save (`E02:161,565`); amber callout `تعديل يؤثر على الرواتب — اذكر السبب` (`E02:601-610`). Disbursement per-channel server refinement: bank → `bank_id`+`iban`; wallet → `wallet_provider`+`wallet_phone`; exchange_house → `exchange_house_id` (`onboarding.ts:177-190`).
- **Every tab (Arabic label → content):**
  1. `البيانات الأساسية` (`basic`, `E02:654-758`) — Card `البيانات الشخصية والرقم الموحد` (refId `FR-EMP-1 / FR-EMP-13`): `الرقم الوظيفي الموحد (Master ID)`, `الاسم الكامل (بالعربية)*`, `الاسم الكامل (بالإنجليزية)`, `الرقم الوطني`, `رقم الجواز / الإقامة`, `تاريخ الميلاد`, `تاريخ التعيين (Hire Date)*`, `الجنس`, `الجنسية`, `الهاتف`, `حالة الحساب` (`E02:638-649`). Plus Card `العقود السارية لهذا الموظف` (refId `FR-EMP-2 / PD-33`) with `حالة العقد`/rates and note «التاغات لكل عقد على حدة — لا على الشخص (PD-10)» (`E02:722-756`).
  2. `الضمان والامتثال` (`compliance`, badge `BR-9`, `E02:760-832`) — `خاضع للضمان الاجتماعي`, `رقم الضمان الاجتماعي`, `راتب الاشتراك المعتمد (JOD)`, `تاريخ الاشتراك في الضمان`; rates `7.50%`/`14.25%` from strings (`E02:810-814`). Card `فئة الإعفاء من البصمة` (refId `FR-EMP-11`, `E02:817-830`).
  3. `قنوات الصرف والمالية` (`disbursement`, `E02:834-979`) — `قناة الصرف المعتمدة*`, `تاريخ سريان القناة*`; channel-conditional bank/wallet/exchange-house fields, plus derived read-only SWIFT (`E02:855-971`). Channel labels `حوالة بنكية` / `نقداً — أمين الصندوق` / `شركة صرافة` / `محفظة إلكترونية` / `شيك` (`identity.ts:1239-1245`). Empty: `لا توجد قناة صرف مسجَّلة لهذا الموظف بعد` (`E02:836-840`).
  4. `معرّفات الأجهزة والبصمة` (`identifiers`, badge = live count, `E02:981-1004`) — Card `سلاسل الربط ومعرّفات الأجهزة` (refId `FR-EMP-1`); read-only here, footer «يُحرَّر مداها من شاشة E-4». Empty: `لا توجد معرّفات مسجَّلة لهذا الموظف` (`E02:1001`).
  5. `الوثائق والتاغات` (`documents`, `E02:1006-1120`) — upload Card `إضافة وثيقة` (only if `identity.document.upload`) with `اسم الوثيقة`, `نوع الوثيقة*`, `تنتهي في`, `الملف*` (`صورة أو PDF، بحد أقصى ١٠ ميغابايت`); documents Card `الوثائق المرفقة` (status `موثَّقة` / `بانتظار التوثيق`); Card `التاغات الموجهة لقواعد الرواتب` (refId `PD-10 / §4.1`) + `ملاحظات إدارية` (`E02:1006-1118`). Empty: `لا توجد وثائق مرفوعة لهذا الموظف` (`E02:1091`).
- **Important actions (Arabic verbatim):** `حفظ` (Ctrl+S, disabled when reason missing on a reasoned tab, `E02:559-568`); `إدارة العقود` (only if `identity.contract.read`, → E-3, `E02:728-737`); contracts table `تاغ` / end-tag X (permission-gated, `E02:445-462`); documents `رفع الوثيقة` (disabled unless file+kind, `E02:343,1060-1068`) and per-row `تنزيل` (`E02:520-529`). No confirm dialogs on the file.
- **Prerequisites (incl. empty/disabled texts):** needs a person id from `?id`/`?person` (`E02:102-104`); from TopBar `ملف موظف جديد` it opens with **no id** and renders a blank workspace (real reachable state, `app/src/shell/TopBar.tsx:13`, `E02:112-116,617`). Loading `جارٍ التحميل…`; error `لم يُفتح الملف — لا تُعرض أي بيانات بديلة` (`E02:588-591`); server refusals `رفض الخادم الحفظ`, `رفض الخادم تعديل قناة الصرف` (`E02:596-614`); contract empty `لا يوجد عقد ساري في هذا التاريخ` (`E02:754`); SS warning `راتب الاشتراك غير مسجّل` (`E02:804-808`).
- **Reached from:** E-1 (F3 / drawer / `فتح الملف الكامل`) and TopBar `ملف موظف جديد` (no id).
- **Leads to:** E-3 via `إدارة العقود`.
- **Related screens:** E-1, E-3.
- **Extra code finding:** the `حالة الحساب` select posts `status` in the PUT body (`E02:638-649`, `E02/logic.ts:139`) but `updatePersonSchema` is `patchOf(personFields)` with no `status` (`identity.ts:229-253,269,286`); a non-strict `z.object` strips it, so the status change is silently dropped server-side. Also, `حفظ` is **not** permission-gated client-side (only load/pending/reason, `E02:565`), so a read-only role sees an enabled Save the API will 403.
- **Doc-vs-code conflicts:** title `ملف الموظف` vs docs `Employee file` / `الملف الشامل للموظف` (`screens.md:67`, `screens-ar.md:67`); docs omit the device/badge identifiers tab and the admin-notes field (`E02:981-1004,1114`).
- **Open points:** whether the `status` drop is intentional (a comment at `identity.ts:224-227` says status is absent because "neither is the caller's to choose" — yet the E-2 UI offers it).

### E-3 — ربط وإدارة العقود المتعددة (Contract linking)
- **Route / component / group:** `/employee/contracts` · `app/src/pages/employee/E03ContractLinking.tsx` (+ `E03/`) · group «ملفات الموظفين» · desktop · P1 (`screens.ts:101`).
- **Open permission:** `identity.contract.read` (`screens.ts:101`).
- **Write-action permissions (API):** `identity.contract.create`, `.amend`, `.close`, `.set_primary` (`contract.controller.ts:89,112,127,141`) and `identity.allowance.manage` (`contract-allowance.controller.ts:72,86,106`).
- **Classification:** master/reference data + operational (contract lifecycle).
- **Purpose:** the FR-EMP-2 reference screen — many concurrent contracts per person side by side with a timeline, the three dated verbs (create / amend = close+successor / close) and recurring allowances. Overlap: same (site, dept, title) overlap is a **409 refusal rendered on the date fields**; a broader overlap is a **non-blocking advisory** (`E03:47-81`; `packages/contracts/src/identity.ts:392-401`). There is deliberately no `PUT /contracts/{id}` (`contract.controller.ts:46-48`).
- **Persona(s):** HR (contract administration); payroll/internal audit view-only.
- **Reads:** `GET /persons/{id}` (toolbar, `E03:149,583-584`); `GET /persons/{id}/contracts?as_of=` (`E03:150`; controller `contract.controller.ts:68-82`; row `EmploymentContractRow` `identity.ts:923-963`, including nullable `grade_id`); `GET /reason-codes` (`E03:151`); `GET /sites`, `GET /departments?as_of=`, `GET /job-titles`, title-scoped `GET /job-titles/{id}/grades`, `GET /tags` (`E03:155`; `app/src/api/org.ts:448-468,913-929`; `app/src/api/lookups.ts:309-335`); per-row `GET /contracts/{id}/allowances` (`E03:124-138,179`).
- **Creates/modifies:** `POST /persons/{id}/contracts` (`useCreateContract`, `identity.ts:663-677`; `identity.contract.create`); `createContractSchema` (`identity.ts:402-445`) — nullable optional `grade_id`, half-open dates + `contractShapeIssues`. `POST /contracts/{id}/amend` (`identity.ts:693-707`; `identity.contract.amend`); `amendContractSchema` requires `effective_from` + `reason` and ≥1 changed field (`identity.ts:488-512`); an unnamed successor inherits grade, explicit null clears it, and the service validates grade ownership against the merged job title. `POST /contracts/{id}/close` (`identity.ts:718-732`; `identity.contract.close`); schema = `effective_to` + `reason_code_id` + optional `note` (`identity.ts:519-524`). `POST /contracts/{id}/set-primary` (`identity.ts:741-757`; `identity.contract.set_primary`); exactly one live primary (PRD-INV-20/BR-9c). Allowances: `POST /contracts/{id}/allowances`, `POST …/{allowanceId}/amend`, `POST …/{allowanceId}/end` (`identity.ts:819-880`; `contract-allowance.controller.ts`; schemas `identity.ts:596-646`: amount>0, ≤4 decimals, half-open, reason required). `requiredPayRateKind` maps `شهري→monthly`, `يوميات→daily`, `شفتات→monthly`, `مقطوع→undefined` (`packages/contracts/src/common.ts:155-191`); `مقطوع` is never OT-eligible (`common.ts:193-206`); same-post overlap refused by DB constraint `employment_contract_no_same_post_overlap` (`identity.ts:392-397`).
- **Important actions (Arabic verbatim):** `إضافة عقد جديد` (Ctrl+N, `E03:566`); primary-star per row (aria `تعيين هذا العقد كعقد أساسي`, `E03:449-461`); row icons `بدلات العقد المتكررة` / `تعديل العقد بتاريخ سريان` / `إنهاء العقد بتاريخ` (close disabled when `status !== 'active'`, `E03:552-556`); add modal footer `تثبيت العقد` with note `التداخل يقرّره الخادم — لا يُرفض شيء في المتصفح.` (`E03:757`); close uses danger `تأكيد الإنهاء` (`E03:1084`); allowance modals `حفظ البدل`/`تعديل البدل بتاريخ سريان`/`إنهاء البدل بتاريخ` with `تأكيد الإنهاء` (`E03:1125-1351`); Ctrl/⌘+N opens add, Escape closes modals (`E03:228-246`).
- **Prerequisites (incl. empty/disabled texts):** person id + (for create) site, job title, optional dept and optional grade belonging to that title; reason codes must load for close. Empty: table `لا يوجد أي عقد ساري في هذا التاريخ` (`E03:703`); timeline `لا يوجد عقد لعرضه على المحور الزمني` (`E03:716-718`); load failure `لم تُحمَّل العقود` (`E03:590-594`); advisory warning strip `تنبيه من الخادم — حُفظ العقد` (`E03:607-624`); amend success `اعتُمد التعديل — صفّان بتاريخين، بلا يوم مشترك` (`E03:626-659`); allowance refused `حُفظ العقد، لكن رُفض البدل` (`E03:596-605`); 409 inline date errors (`ADD_DATE_ERROR_ID`/`ADD_DATE_TO_ERROR_ID`, `E03:767-779,864-897`); reason-required inline messages (`E03:1064-1066,962,1245`); `مقطوع` OT auto-untoggle message (`E03:800-811`). Billing rate is read-only for HR (sale price in A-1/A-4, `E03:856-859,1045-1048`).
- **States / lifecycle:** `ContractStatus = active | ended | suspended` (`identity.ts:93-94`); `منتهٍ`/`معلّق` rows; `supersedes_contract_id` renders `يلي …` (`E03:485-487`); close is a dated row, never a delete (INV-10).
- **Reached from:** E-1 drawer and E-2 contracts card (`إدارة العقود`).
- **Leads to:** nowhere.
- **Related screens:** E-1, E-2, R-5 (assignment FK).
- **Doc-vs-code conflicts:** title `ربط وإدارة العقود المتعددة` vs docs `Contract linking` / `ربط العقود المتعددة` (`screens.md:68`, `screens-ar.md:68`); docs omit the recurring allowances manager, the primary-contract star / PRD-INV-20, the amend (close+successor) and dated-close verbs, and the timeline (`E03:446-559,707-746,1125-1351`); docs list "billing rates" as HR entry but the code sends `billing_rate: null` (HR display-only).
- **Open points:** no client-side write gating — read-only roles that hold `identity.contract.read` see enabled write controls (API 403).

### E-4 — ربط معرّفات البصمة (Badge/card ↔ device mapping)
- **Route / component / group:** `/employee/id-mapping` · `app/src/pages/employee/E04IdMapping.tsx` · group «الهوية والربط» · desktop · P1 (`screens.ts:102`).
- **Open permission:** `identity.unresolved_badge.read` (`screens.ts:102`).
- **Write-action permissions:** `identity.identifier.create` (`person.controller.ts:190-198`), `identity.identifier.update` (`identifier.controller.ts:20-35`), `identity.unresolved_badge.map` (`onboarding/unresolved-badge.controller.ts:54,80,99`).
- **Classification:** exception handling + master/reference data (identifier chains).
- **Purpose:** case A1 — one man may hold several disjoint identifiers (internal reference, client badge on a device, BioTime id at a site) unique only within `(kind, scope, period)`, plus a queue of badges seen on a device that matched nobody. Stated rule: «الرقم بلا نطاقه لا يدلّ على أحد» (`E04IdMapping.tsx:599-611`); a badge value is **not** the job number (`E04:757-760`).
- **Persona(s):** hr + data_entry (map/mark/dismiss).
- **Reads:** `GET /sites` (`identity.ts:523-533`), `GET /persons?q=` (`identity.ts:312-347`), `GET /persons/{id}` lazy (`identity.ts:371-381`), `GET /persons/{id}/identifiers` (`identity.ts:407-424`), `GET /identity/unresolved-badges?site_id&status&raw_badge&device_serial` (`identity.ts:599-624`), `GET /devices` (`app/src/api/devices.ts:86-113`), `GET /devices/badges?device=` (`devices.ts:125-149`), `GET /auth/me`. Chains table: `kind`/`value`/`scope`/`validity`; queue rows: `raw_badge`, `device_serial`+site, `first_seen_at`, `last_seen_at`, `punch_count` (server-sorted desc, `E04:402-480,659`). Focus params `?badge=&device=&returnTo=` narrow the queue (`E04:171-177,331-348`).
- **Creates/modifies:** `POST /persons/{id}/identifiers` — body `{kind, value, scope_device_serial, scope_site_id, valid_from, valid_to, source:'e4_manual_mapping'}` (`E04:707-715`); `createIdentifierSchema` (`identity.ts:304-325`); server refuses `client_badge`/`biotime_id` for a draft/archived person (422 `لا يمكن ربط بصمة بشخص مسودة أو مؤرشف`, `identifier.service.ts:63-74`); duplicate live `(kind,value,scope,period)` → 409 `person_identifier_one_live_owner`. `PUT /identifiers/{id}` — only `{valid_from, valid_to}`; kind/value/scope never edited in place (`identity.ts:1011-1042`). `POST /identity/unresolved-badges/{id}/map` body `{person_id, valid_from}` — creates a `client_badge` scoped to the **sighting's own device**, `valid_to: null` (`unresolved-badge.service.ts:145-158`); refuses draft/archived (422); asserts sighting `open`; reprocesses quarantined punches (`:185-186`). `POST …/mark-foreign` body `{note}` — status `foreign_candidate`, kept, no `resolved_person_id` (`unresolved-badge.service.ts:198-210`). `POST …/dismiss` body `{reason}` — reason mandatory (`onboarding.ts:777`, `ReasonRequired` at `unresolved-badge.service.ts:219`).
- **Important actions (Arabic verbatim):** `ربط بطاقة بموظف` (`E04:619-626`); queue row icons `إسناد إلى موظف` / `بطاقة شركة أخرى` / `استبعاد البطاقة` (`E04:474-476`); chain `تعديل فترة الصلاحية` (`E04:444-449`); modal footers `حفظ الربط` / `تأكيد الإسناد` / `تأكيد` / `تأكيد الاستبعاد`(danger) (`E04:744,1014,1119,1166`); contextual `عرض الطابور كاملاً` (`E04:572`); held-elsewhere jump `عرض ربط «{name}» لإنهائه` (`E04:980`); `ReprocessNote` links `العودة إلى الدفعة` / `وحدة استيراد البصمة` shown only to `attendance.import.run` holders (`E04:93-102`).
- **Prerequisites (incl. empty/disabled texts):** chains empty `ابحث برقم وظيفي أو اسم لعرض سلاسل معرّفات الموظف` / `جارٍ التحميل…` / `لا توجد معرّفات مسجَّلة لهذا الموظف` (`E04:638-642`); queue `جارٍ التحميل…` / `لا توجد بطاقات غير محلولة حالياً` (`E04:670`); errors `لم يُحمَّل طابور البطاقات` / `لم تُحمَّل سلاسل المعرّفات` (`E04:557,562`). Card sources: map = sighting device; manual add = device serial from the A-15 registry (never typed, `E04:276-282`; free-text fallback if device list fails, `E04:857-872`) or a site for `biotime_id` (`E04:912-929`); validity `سريان من`/`سريان حتى (اختياري)` (`E04:931-949`).
- **Reached from:** **T-5** quarantine row → `/employee/id-mapping?badge=&device=&returnTo=` (link text `ربط البطاقة بموظف`, `T05ImportConsole.tsx:394-406`); **T-7** unknown-badge callout → `ربط معرّفات البصمة` (`T07ReviewQueues.tsx:602-609`).
- **Leads to:** `/attendance/import`, `returnTo` batch.
- **Related screens:** T-5, T-6, T-7.
- **States / lifecycle:** sighting `open → mapped | foreign_candidate | dismissed` (terminal; only `open` actionable, `unresolved-badge.service.ts:69-79`; labels `مربوطة`, `بطاقة شركة أخرى`, `مستبعدة` at `E04:126-130`); identifier open (`مستمر`) vs closed (`E04:435-437,635`).
- **Extra finding:** the device picker calls `GET /devices`, restricted to `attendance.device.manage` OR `attendance.import.run` (`app/src/api/devices.ts:83-85`); the E-4 write roles `hr`/`data_entry` hold neither (`matrix.ts:1245-1250,1722-1727`), so the free-text fallback is the workaround.
- **Doc-vs-code conflicts:** nav `ربط معرّفات البصمة` vs `docs/screens-ar.md:69` `خريطة مطابقة البصمات` and "الرقم الوظيفي المركزي"; code asserts the badge is not the job number (`E04:757-760,686`).
- **Open points:** see the device-picker permission finding above.

### E-5 — دمج السجلات المكرّرة (Duplicate merge)
- **Route / component / group:** `/employee/duplicates` · `app/src/pages/employee/E05DuplicateMerge.tsx` · group «الهوية والربط» · desktop · P1 (`screens.ts:103`).
- **Open permission:** `identity.merge.read` (`screens.ts:103`).
- **Write-action permissions:** `identity.merge.preview`, `.execute`, `.dismiss` (`merge.controller.ts:100,111,130,143`).
- **Classification:** exception handling / review.
- **Purpose:** review, preview and execute an **irreversible** merge of two duplicate person files under three rules: a name never scores a pair; the preview is mandatory and its hash goes into the execute; a merge needs a reason **code** + a mandatory **note** + an explicit acknowledgement (`E05DuplicateMerge.tsx:38-58`).
- **Persona(s):** HR (execute/dismiss); preview HR (+super_admin); read project_manager/internal_auditor/hr.
- **Reads:** `GET /identity/merge-candidates?status=` (`identity.ts:633-651`), `GET /persons/{id}` per party (`identity.ts:388-400`), `GET /reason-codes` (`identity.ts:542-556`), `GET /auth/me`. Table: `score`, `matched_on` (`MERGE_SIGNAL_AR`), party A/B name+job number, `detected_at`, `status` (`E05:76-90,375-400`).
- **Creates/modifies:** `POST /persons/merge-candidates/scan` (`identity.ts:1196-1207`; `identity.merge.preview`) — upserts candidates, returns `{scanned, created, updated}` (`merge.service.ts:223-268`). `POST /persons/merge/preview` `{a,b,survivor}` → `{movers, conflicts, preview_hash}` (`identity.ts:1128-1141`), re-fired on pair/survivor change (`E05:132-141`). `POST /persons/merge` `{a,b,survivor,reason_code_id,note,preview_hash}` (`identity.ts:1155-1167`; `identity.merge.execute`); `mergeExecuteSchema` = note trimmed 3–1000, reason required, hash 1–128 (`identity.ts:753-767`); server recomputes the hash else 409 `المعاينة غير مطابقة — أعد المعاينة قبل تنفيذ الدمج` (`merge.service.ts:319-328`); missing reason → 422 `سبب الدمج مطلوب — الدمج إجراء حساس` (`:299-309`). `POST /persons/merge-candidates/{id}/dismiss` `{reason}` min 3 (`identity.ts:1172-1188`; `merge.service.ts:410-419`). Execute side effects (one tx): identifier collisions on the same `(kind,value,scope)` closed at merge date; all registered movers move; merged row archived with `merged_into_person_id`; `person_merge` row; candidates closed; one audit `action:'merge'` (`merge.service.ts:331-395`).
- **Candidate-pair evidence:** only `national_id` 0.60, `passport_no` 0.50, `identifier_value` 0.40, `birth_date_phone` 0.30; threshold pending ≥ 0.70 else weak (`api/src/kernel/identity/index.ts:468-476`); DB CHECK refuses `name` (`identity.ts:112-116`); callout `لا ترشيح بالاسم وحده أبداً` (`E05:310-321`).
- **Important actions (Arabic verbatim):** `إعادة فحص المكرّرات` (`E05:236`); status `Segmented` `الكل`/`بانتظار المراجعة`/`مرشّح ضعيف`/`مؤكَّد`/`مدموج` (`E05:64-70`); survivor `السجل الباقي:` (`E05:356-366`); `تنفيذ الدمج نهائياً` / `تم الدمج` (danger, `disabled={!canExecute}`, `E05:499-506`); `ليسا نفس الشخص` (disabled until note ≥3, `E05:512-518`); fields `ملاحظة الدمج`*, `رمز سبب الدمج`*, ack `أؤكد أن هذا الإجراء نهائي ولا يمكن التراجع عنه.` (`E05:449-475`).
- **Prerequisites (incl. empty/disabled texts):** empty `لا يوجد تطابق في هذا الطابور` (`E05:345`); preview `جارٍ حساب المعاينة…` (`E05:405`); merge error `رفض الخادم الدمج — لم يُنقل أي صفّ` (`E05:479-489`); locked `مقفل — هذا الزوج مدموج بالفعل` (`E05:492-505`). Candidate lifecycle `pending → confirmed | dismissed | merged` (`identity.ts:96-104`).
- **Reached from:** **nothing in-app** (only the sidebar entry; grep of `employee/duplicates` finds only `screens.ts:103`).
- **Leads to:** nowhere (stays with the result callout).
- **Related screens:** E-1.
- **Doc-vs-code conflicts:** title `دمج السجلات المكرّرة` vs `docs/screens-ar.md:70` `دمج الحسابات المكررة`; docs understate the code+note+ack gate; `مستبعَد` is a status label but absent from the status filters (`E05:64-70`).
- **Open points:** the `مستبعَد` status cannot be filtered (absent from `STATUS_FILTERS`); dismissed candidates only reachable via `الكل`.

### E-6 — الحساب المالي للموظف (Employee financial account)
- **Route / component / group:** `/employee/financial-account` · `app/src/pages/employee/E06FinancialAccount.tsx` · group «ملفات الموظفين» · desktop · P1 (`screens.ts:104`).
- **Open permission:** `identity.person.read` (`screens.ts:104`); API `GET /persons/{id}/financial-account` guarded `identity.person.read` (`person.controller.ts:231-236`).
- **Write-action permissions:** none — read-only.
- **Classification:** reporting / read-only.
- **Purpose:** a read-only, person-scoped financial account. Its real point is honesty about **why** it is empty: loading, genuinely-empty (phase-5 data not yet written) and failed are three distinct renders (`E06FinancialAccount.tsx:16-38`); `total_row_count: 0` is an explicit answer (INV-9).
- **Persona(s):** broad read.
- **Reads (single endpoint):** `GET /persons/{id}/financial-account` (`app/src/api/identity.ts:501-513`). Response `FinancialAccount` (`identity.ts:239-258`): `current_advance` (with `withheld_to_date`, `vouchered_to_date`, server-computed `undocumented_gap`, `installments`), three list envelopes `advances`/`ledger`/`leave` (`rows`, `total_row_count`, `totals`), and `suspense { balance, opened_at, reason, held }`. KPI tiles `الرصيد الجاري للسلفة`, `رصيد الأمانات (موقف)`, `إجمالي أيام الإجازات المتبقية`, `أقساط السلفة الحالية`; cards `خطة السلفة الحالية وجدول الأقساط`, `السلف القديمة (مغلقة)`, `أرصدة الإجازات — بالمرساة التعاقدية`, `كشف الحركة المالية (سجل السلف والاستقطاعات)` (`E06:170-347`).
- **Creates/modifies:** **none** — no form, no mutation, no confirm; money stays a string and the browser computes no total (`E06:46-50,231-234`).
- **Prerequisites (incl. empty/disabled texts):** no person id → callout `لم يُحدَّد موظف` + toolbar `الحساب المالي يخصّ الشخص لا العقد — يُفتح من سجل الموظفين أو من ملف الموظف.` (`E06:150-168`). Failure `لم يُحمَّل الحساب المالي — لا تُعرض أي أرقام بديلة` (`E06:156-160`). Per-section: `جارٍ التحميل…`, `تعذّر تحميل هذا القسم`, or section-specific empties (`لا توجد خطة سلفة قائمة…`, `لا توجد سلف مغلقة…`, `لا توجد أرصدة إجازات…`, `لا توجد حركات مالية…`) plus `تصل بيانات هذا القسم مع المرحلة 5 …` (`E06:41-44,256-329`). Server phase-1 returns a well-formed empty account (`person.controller.ts:213-263`), so a fresh install shows the phase-5 note.
- **Reached from:** **nothing in-app** (grep finds only `screens.ts:104` and the api module); the screen's own text says it should open from E-1/E-2, but no such link exists.
- **Leads to:** nowhere.
- **Related screens:** E-1, E-2, P-6, P-5.
- **Doc-vs-code conflicts:** docs `E-6` list the content but omit the phase-5 empty caveat (`screens.md:71`, `screens-ar.md:71`).
- **Open points:** the stated navigation (open from E-1/E-2) is not implemented.

### E-7 — التسجيل الميداني (Field onboarding)
- **Route / component / group:** `/employee/field-onboarding` · `app/src/pages/employee/E07FieldOnboarding.tsx` · group «الحشد والميدان» · `device: 'touch'` · P1 (`screens.ts:105`).
- **Open permission:** `identity.onboarding.read` (`screens.ts:105`).
- **Write-action permissions:** `identity.onboarding.create` (create + update + ocr, `onboarding.controller.ts:74,99,145`), `identity.document.upload` (upload, `:119`), `identity.onboarding.submit` (`:164`), `identity.onboarding.approve` (`:183`), `identity.onboarding.reject` (`:197`).
- **Classification:** operational (field) + approval (HR queue).
- **Purpose:** four-step tablet wizard — capture name/hire date/site, create a draft, photograph documents to the server, run OCR assist into editable fields, submit for HR approval. Rule: a machine may present evidence and may not reach a verdict (INV-8; `E07FieldOnboarding.tsx:36-43`; OCR writes no person column, `onboarding.service.ts:264-268`). A draft is not an employee: no master job number and cannot hold a contract until approval (`E07:44-48`). Steps: `التقاط صور الوثائق`, `مساعدة OCR`, `الملف المؤقت`, `الاعتماد` (`E07:95-100`).
- **Persona(s):** field engineer / HR approver. SoD: site roles hold create+submit but NOT approve/reject; approval/rejection HR alone (`matrix.ts:1261-1287`, owner-decision comment `:1257-1260`).
- **Reads:** `GET /sites` (`app/src/api/onboarding.ts:181-192`), `GET /onboarding?status=submitted` and `?status=in_progress` (`onboarding.ts:128-144`), `GET /onboarding/{id}` (`onboarding.ts:147-157`), `GET /persons/{id}/documents` (`identity.ts:476-493`), `GET /auth/me`. Fields `person_name_ar`, `site_id`, `submitted_at`, `status`, `rejection_reason`, `reviewed_at`, `person_id`, `ocr_suggestions` (`E07:226-240`).
- **Creates/modifies:** `POST /onboarding` creates the draft **and** a `person(status='draft')` in one tx (`onboarding.service.ts:147-190`); `createOnboardingSchema` requires `site_id`, `name_ar`, `hire_date` (`packages/contracts/src/onboarding.ts:355-367`). Client pre-flight missing required field → `أدخل «${missing}» قبل التصوير أو المتابعة` (`E07:255-259`). `PUT /onboarding/{id}` subset patch; server refuses once `approved`; `national_id` checked free (`onboarding.service.ts:203-216`). `POST /onboarding/{id}/documents` multipart (`onboarding.controller.ts:113-138`), 10 MB. `POST /onboarding/{id}/ocr {document_id}` — suggestions only, no person column (`onboarding.service.ts:248-278`); 422 `الوثيقة لا تخص هذه المسودة`. `POST /onboarding/{id}/submit` — from `in_progress`/`rejected` only (`onboarding.service.ts:281-313`), fires the notification hook. `POST /onboarding/{id}/approve` — assigns master job number, promotes the person to `probation`, writes the `internal_reference` identifier (`onboarding.service.ts:315-357`). `POST /onboarding/{id}/reject {reason}` — reason mandatory (`onboarding.service.ts:359-368`).
- **Important actions (Arabic verbatim):** step chips (disabled unless done/submitted, `E07:826-859`); capture tiles (`<input type=file capture=environment disabled={!online}>`, `E07:897-934`); OCR `تصحيح`/`تأكيد` (`E07:989-1003`); bottom `السابق` / dynamic `إرسال للاعتماد`|`التالي` (`E07:1124-1145`); review panel `العودة إلى قائمة الانتظار`, `متابعة التعبئة`, `تصحيح وإعادة الإرسال`, `اعتماد ومنح الرقم الوظيفي`, `رفض مع بيان السبب` (`E07:501-676`); queue `تسجيل جديد` (`E07:746-758`); reject modal `تأكيد الرفض` with required `سبب الرفض` and client floor `السبب مطلوب — ثلاثة أحرف على الأقل، فالمهندس في الموقع يحتاج أن يعرف ماذا يصوِّر من جديد.` (`E07:473-480,1150-1178`). **No confirm dialog for approve** — it fires directly.
- **Prerequisites (incl. empty/disabled texts):** online required (offline banner `لا يوجد اتصال بالخادم — الإرسال متوقف`, `E07:791-800`); queue `جارٍ تحميل التسجيلات…` / `لا توجد تسجيلات بانتظار الاعتماد` (`E07:760-762`); 404 `المسودة غير موجودة أو حُذفت` (`E07:530`); server refusal `رفض الخادم الإجراء` (`E07:808`); status callouts `لم تُرسل للاعتماد بعد` / `بانتظار اعتماد الموارد البشرية` / `اعتُمدت` / `رُفض الملف المؤقت` (`E07:547-580`).
- **Reached from:** backend notification deep link `link: /employee/field-onboarding?draft=${draft.id}` (`api/src/surfaces/workflow/notifications/subscriptions.ts:140,159`); page reads `?draft=` (`E07:176-186`).
- **Leads to:** nothing (URL state only).
- **Related screens:** E-1, E-2, E-3, E-8.
- **States / lifecycle:** draft `in_progress | submitted | approved | rejected` (`packages/contracts/src/onboarding.ts:299`); UI modes showReview/showQueue/showCapture (`E07:199-203`). Local status labels differ from the contract's `ONBOARDING_STATUS_LABEL_AR` (`onboarding.ts:301-306`) — see conflicts.
- **Doc-vs-code conflicts:** nav `التسجيل الميداني` vs `docs/screens-ar.md:72` `المباشرة والتسجيل الميداني`; local labels `لم تُرسل للاعتماد بعد` / `بانتظار الاعتماد` vs the shared contract labels `قيد الإدخال` / `مُرسل للمراجعة` (`packages/contracts/src/onboarding.ts:301-306`).
- **Open points:** no self-approval guard found in E-7 (SoD enforced only by the permission matrix, not an actor≠submitter check) — L2 §8.11.

### E-8 — كشف المباشرات (الحشد الجماعي) (Bulk mobilization)
- **Route / component / group:** `/employee/mobilization` · `app/src/pages/employee/E08Mobilization.tsx` · group «الحشد والميدان» · `device: 'touch'` · P1 (`screens.ts:106`).
- **Open permission:** `identity.mobilization.read` (`screens.ts:106`).
- **Write-action permissions:** `identity.mobilization.create` (`mobilization.controller.ts:48`), `identity.mobilization.commit` (`:74`).
- **Classification:** operational (field, bulk data entry) + review.
- **Purpose:** bulk mobilization sheet — paste/type a crew, request a **server-computed preview** of four outcomes, then commit exactly that preview. Creates nobody until commit (`E08Mobilization.tsx:36-56`). `TARGET_HEADCOUNT = 456` (`E08:70`).
- **Persona(s):** field roles + HR. SoD: create vs commit are separate codes; both held by the same site/PM roles per the matrix, so within a role the same actor may preview and commit — the guard is the preview hash, not a different person (`matrix.ts:1288-1299`).
- **Reads:** `GET /sites` (`app/src/api/org.ts:448-475`), `GET /sites/{id}/departments` (`org.ts:487-514`), `GET /work-packages?client=` (`org.ts:642-662`), `GET /job-titles` (`app/src/api/lookups.ts:335`), `GET /mobilization/batches/{id}` (stale-batch re-read, `app/src/api/onboarding.ts:166-178`). Row fields `row_no, name_ar, national_id, id_or_passport, job_title_id, grade_id, daily_rate, start_date, readiness{medical, safety,equipment}, notes` (`packages/contracts/src/onboarding.ts:501-515`).
- **Creates/modifies:** `POST /mobilization/batches` — preview only, creates nobody (`app/src/api/onboarding.ts:349-354`); body built by `sheetForTheWire()` (`E08:296-321`): `grade_id: null` always (no control; `E08:296-298`), `department_id: null` always (`E08:317-318`), `attendance_type`, `rows`. `createMobilizationBatchSchema` requires `site_id`, `attendance_type`, rows 1–2000 (`onboarding.ts:522-535`). Server refuses a `شهري`/`شفتات` batch because the rate column is daily (sheet-denomination guard, `mobilization.service.ts:132-152`). `POST /mobilization/batches/{id}/commit {preview_hash}` — applies exactly the previewed outcomes (`onboarding.ts:382-401`); three 409 `PreviewStale` cases (`mobilization.service.ts:63-84,361-374,397-403`). Commit **does create** persons and contracts (`mobilization.service.ts:411-485`): `new_person` → `PersonService.create` (status `probation`), `matched_existing` reuse the match, then `ContractService.create` per row with `pay_rate_kind:'daily'`, `pay_rate = row.daily_rate`, `is_primary` only for `new_person`; readiness chips become contract tag memberships (`:510-523`); `duplicate_candidate`/`invalid` are committed `false` and left for a human (`:281-284,431-443`).
- **Preview invalid reasons (Arabic, `E08:111-118`):** `لا يوجد رقم وطني ولا جواز على الصف`, `المهنة غير معروفة في دليل المهن`, `تاريخ المباشرة أقدم من 60 يوماً`, `الصف مكرّر داخل الكشف نفسه`, `لا يوجد أجر يومي — لا يمكن إنشاء عقد بلا أجر`. Backdate window 60 days (`onboarding.ts:478-479`).
- **Important actions (Arabic verbatim):** `معاينة الكشف` (disabled if rows empty, `E08:457-459`) / `بدء كشف جديد` when locked; toolbar selects `الموقع`,`القسم`,`حزمة العمل`,`نوع الدوام`, date `تاريخ المباشرة الافتراضي` (disabled when locked, badge `مقفل — مثبّت على الخادم`, `E08:465-501`); `إدراج الصفوف` (`E08:532`); `إضافة صف` (`E08:546`); per-row `تكرار الصف` / `حذف الصف` (`E08:440-441`); readiness chips `فحص طبي`,`تدريب سلامة`,`معدات` (`E08:412-414`); preview footer `تثبيت الكشف` (`E08:573-575`). No reopen/edit after preview ("the fix for a bad sheet is a new batch", `E08:352-361`).
- **Prerequisites (incl. empty/disabled texts):** empty sheet `الكشف فارغ` + hint `الصق الكشف الذي بين يديك أعلاه، أو أضف صفاً واحداً وابدأ بالإدخال. لا توجد أسماء جاهزة هنا — كل اسم في هذا الكشف يصير شخصاً.` (`E08:554-558`); commit error `رُفض التثبيت — لم يُكتب شيء` (`E08:505-512`); locked footer `الكشف مقفل: لا يوجد تعديل على صف بعد التثبيت …` (`E08:548-549`). Batch status `previewed | committed | abandoned` (`onboarding.ts:441-447`).
- **Reached from:** sidebar only (no deep link, no in-app navigate; grep of `app/src`+`api/src`).
- **Leads to:** nowhere.
- **Related screens:** E-1, E-2, E-3.
- **Doc-vs-code conflicts:** `docs/screens-ar.md:73` says **364** workers per batch, code `TARGET_HEADCOUNT = 456` and the callout says 456 (`E08:70,516`); docs require `profession + grade` but grade is always null with no picker (`E08:296-298,385`). Device/phase agree.
- **Open points:** no self-approval guard (same as E-7) — L2 §8.11.

### E-9 — الأرصدة الافتتاحية (Opening balances)
- **Route / component / group:** `/employee/opening-balances` · `app/src/pages/employee/E09OpeningBalances.tsx` · group «الهوية والربط» · desktop · phase **P8** (`screens.ts:107`).
- **Open permission:** `payroll.opening_balance.manage` (`screens.ts:107`). **This code does not exist in the matrix** — the nearest is `payroll.leave.opening_balance` (`matrix.ts:381,2098`); the screen-permissions gate only covers P0/P1/P2, so it does not catch P8 (`screens.ts:17-26`). The permission is in `KNOWN_UNBACKED` (`screen-permissions.spec.ts:74-79`).
- **Write-action permissions:** none (unwired).
- **Classification:** migration/setup + reporting/read-only.
- **Wiring: NOT wired.** The only data import is `@tajwal/seed-data` (`E09OpeningBalances.tsx:13`: `EMPLOYEES, ADVANCES, SETTLEMENTS, DUPLICATE_CANDIDATES, siteById, seeded`). There is no `app/src/api/*` migration/opening module, and the backend surface is a one-line placeholder: `api/src/surfaces/migration/index.ts:1` (`// surfaces/migration — opening balances, reconciliation, override migration. Phase 8.`).
- **Purpose:** static migration/reconciliation console — as-of date, opening advance plans, unvouchered withholdings, suspense balances, leave balances with contract-year anchors, registered SS wage vs actual, in-flight items, system-vs-control reconciliation. States the migration is manual by design (FR-MIG-1/2); minimum carry-forward is hire date (`E09:167-169`).
- **Persona(s):** (gate code unbacked — effectively hidden from every role by `can()` fail-closed, `E09` open note).
- **Reads (seed only):** `EMPLOYEES` → sample `OB_SAMPLE` and `SUSPENSE_EMPLOYEES` (`E09:19,37`); `ADVANCES` (`E09:60-106`); `SETTLEMENTS` filtered `نقل داخلي` non-posted (`E09:40`); `DUPLICATE_CANDIDATES` pending (`E09:41`); `siteById`.
- **Creates/modifies:** **none.** Only local state (`asOfDate`, `selectedRecon`, `exportFlash`, `advanceFilter`, `E09:53-56`). The export action is a 3-second flash, no file (`E09:145`); as-of exclusion is client arithmetic (`E09:60-62`).
- **Important actions (Arabic verbatim):** `تصدير تقرير المطابقة` (no-op flash, `E09:145-147`); date `تاريخ الأساس (as-of)` default `2026-08-01` (`E09:53,152-154`); advance filter `الكل` / `غير مكتملة فقط` (`E09:183-184`); reconciliation row click reveals its note (`E09:284-300`).
- **Prerequisites (incl. empty/disabled texts):** `تاريخ الأساس (as-of)` with note `لا استيراد آلي (FR-MIG-1)` (`E09:155-157`); badge `<n> خطة سلفة بعد تاريخ الأساس — خارج اللقطة` (`E09:158-162`). KPI tiles `محتجز خطط السلف`, `محتجز غير مسند` (`«سلم لم توزع»`), `أمانات الموقوفين`, `رصيد إجازة (عينة الأساس)`, `بنود مطابقة فاشلة` (`E09:172-176`). Plan-level reconciliation with tolerance `{money: 0.5, days: 0.5}` (`E09:70-77`) and status `مطابق` / `تحقّق مطلوب` (`E09:280`). Empty in-flight lists `لا توجد عمليات نقل مفتوحة عند تاريخ الأساس.` / `لا توجد طلبات دمج معلَّقة.` (`E09:226-265`).
- **Reached from:** TopBar File menu `الأرصدة الافتتاحية` → `/employee/opening-balances` (`app/src/shell/TopBar.tsx:14`).
- **Leads to:** nowhere.
- **Related screens:** P-6, P-5 (planned consumers).
- **Doc-vs-code conflicts:** `docs/screens-ar.md:74` `الأرصدة الافتتاحية والمطابقة` vs nav `الأرصدة الافتتاحية`; `SYSTEM_MAP.md:34` calls opening balances "Not built" which is true for the backend but a screen component exists as a prototype; phase-8 spec describes planned endpoints (`docs/phases/phase-8-reporting-migration/spec.md:295-303`).
- **Open points:** the screen is a P8 prototype shipped in the nav; its permission code is unbacked so it is effectively hidden from every role by `can()` fail-closed.

### E-10 — نهاية الخدمة (End of service)
- **Route / component / group:** `/employee/end-of-service` · `app/src/pages/employee/E10EndOfService.tsx` · group «ملفات الموظفين» · desktop · P5 (`screens.ts:108`).
- **Open permission:** `payroll.eos.read` (`screens.ts:108`).
- **Write-action permissions:** `payroll.eos.terminate` (`payroll-tax-eos.controller.ts:63,73`). Foreign entity/missing person → 404 never 403 (`:84-98`, PD-164/PD-191).
- **Classification:** operational (monthly-ish, per-person) + calculation/trace.
- **Purpose:** pick a person and termination date; read the server-computed EOS accrual (service from `hire_date`, last basic wage, template params with `غير مؤكّد` badge), render the amount with its served resolution trace, and post a termination to obtain a **settlement preview** (`gross/deductions/net/net_payable`). All arithmetic is server-side (`E10EndOfService.tsx:24-38,60-65`).
- **Persona(s):** payroll/HR (read `payroll.eos.read`; terminate `payroll.eos.terminate`).
- **Reads:** `GET /persons` (`app/src/api/identity.ts:312-348`), `useSiteNames` (`app/src/api/name-resolvers.ts:112`), `GET /eos/{person_id}?as_of=` (`app/src/api/eos.ts:59-74`; response `EosAccrualResponse` `packages/contracts/src/payroll/eos.ts:17-40`), `GET /traces/{id}` (`app/src/api/rules.ts:392-402`). Rendered fields: `service_days`, `service_years`, `last_basic_wage`, `accrued`, `template_code`, `template_parameters{months_per_year, year_basis, enrolled_service_share, wage_base, accrue_after_ssc_enrolment, unconfirmed}`, `trace_id`, `confirmed` (`eos.ts:17-40`). `hire_date` is read from the trace's `input` step because it is not on `EosAccrualResponse` (`E10:36-37,67-70`).
- **Creates/modifies:** `POST /eos/{person_id}/terminate` body `{termination_date, reason_code_id: null, note: reason}` (`E10:99-105`); schema `terminatePreviewSchema` (`packages/contracts/src/payroll/eos.ts:43-48`). The chosen reason travels as **`note`**; `reason_code_id` is sent `null` (no reason-code lookup wired, `E10:43-44,103`). **Side effect: preview only** — the service recomputes/upserts `eos_accrual` and returns `settlement_preview`; it does **not** insert a settlement or terminate the person/contract (`api/src/money/payroll/eos/service.ts:372-396`; accrual upsert `:283-310`). Server rules: formula `accrued = service_years × last_basic_wage × months_per_year` (PD-369), monthly wage base only (a daily/hourly last contract → 422 `eos_wage_base_unsupported`, `:36-39,77-87`), SS-enrolment split from `person.ss_enrolled_from` (PD-372, `:178-194`), `net_payable = trunc(net, 2)` (`:379-386`).
- **Important actions (Arabic verbatim):** `اعتماد التسوية والصرف` (shown only when `!settlement`; replaced by badge `معاينة التسوية جاهزة`; no confirm dialog, `E10:265-269`); toolbar person picker, date `تاريخ الإنهاء (وبتاريخه يُقرأ الاستحقاق)` default `2026-08-26`, reason select `سبب الإنهاء` with options `استقالة`, `إنهاء عقد — انتهاء المدة`, `إنهاء من قِبل صاحب العمل`, `تقاعد`, `فصل تأديبي`, `وفاة` (`E10:45-52,139-155`). Selecting `فصل تأديبي` shows callout `سبب الإنهاء يستوجب مراجعة قانونية` (`E10:159-163`).
- **Prerequisites (incl. empty/disabled texts):** person error `تعذّر تحميل السجل`; empty `لا يوجد أشخاص` / `لم يُعدّ الخادم أي شخص بعد.` (`E10:107-123`); EOS loading `جارٍ احتساب نهاية الخدمة…` (`E10:241-243`); EOS error `تعذّر احتساب نهاية الخدمة` (`E10:165-170`); termination error `تعذّر تكوين معاينة التسوية` with per-field labels (`E10:272-285`). Template card footer states the template is unconfirmed pending DD-6 (`E10:212-237`).
- **Reached from:** sidebar only (no deep link, no navigate).
- **Leads to:** nowhere.
- **Related screens:** E-2, E-3, P-7.
- **Doc-vs-code conflicts:** nav `نهاية الخدمة` vs `docs/screens-ar.md:75` `مكافأة نهاية الخدمة`; the button label `اعتماد التسوية والصرف` and doc wording imply the termination is committed, but the endpoint only returns a preview and writes the `eos_accrual` upsert (`eos/service.ts:372-396`). The terminate button is not permission-gated client-side (page does not use `useMe`), so a read-only role can click into a 403.
- **Open points:** the button label implies a committed settlement; which screen performs the final write? — L2 §8.4.

## Module R — Rostering (11 screens)

### R-1 — أنواع الشفتات (Shift types)
- **Route / component / group:** `/roster/shift-types` · `app/src/pages/roster/R01ShiftTypes.tsx` · group «تعريف الروستر» · desktop · P2 (`screens.ts:111`).
- **Open permission:** `rostering.shift_type.read` (`screens.ts:111`; matrix `matrix.ts:1462-1470`).
- **Write-action permissions:** `rostering.shift_type.write`, `rostering.shift_type.retire` (`shift-type.controller.ts:40,49,59,69`).
- **Classification:** setup / master reference data.
- **Purpose:** define a shift as a **window** + a **handover moment**; the boundary day is derived, never stored (`R01ShiftTypes.tsx:21-31`; `packages/contracts/src/rostering/shift-type.ts:16-34`). Live 24h timeline and live boundary-split hint.
- **Persona(s):** super_admin/project_manager/site_manager (write).
- **Reads:** `GET /shift-types?site&include_retired&page&limit` (`app/src/api/rostering.ts:398-420`), `GET /sites` (`R01:160`). Table `الكود`,`الاسم`(+site),`النافذة الزمنية`,`يعبر منتصف الليل`,`الساعات الاسمية`,`لحظة التسليم`,`الأنماط المستهلِكة`,`الحالة` (`R01:211-263`). `usage_count` counts live patterns whose cycle names the shift (`shift-type.service.ts:29-38`).
- **Creates/modifies:** `POST /shift-types` / `PUT /shift-types/{id}` via `createShiftTypeSchema.safeParse` (`R01:181-206`); schema refuses a 24h window (`window_start===window_end`) and a handover outside the window (`shift-type.ts:52-71`); `nominal_seconds` and `crosses_midnight` derived server-side (`shift-type.service.ts:46-47,74-75`); retire/unretire are POSTs (archival, INV-10). No reason field; `code` disabled in edit mode (`R01:376`).
- **Important actions (Arabic verbatim):** `إضافة نوع شفت` (`R01:270`); row `تعديل نوع الشفت` (`R01:253`); `سحب من الخدمة` (immediate, no confirm, `R01:255`); `إعادة للخدمة` + confirm modal `تأكيد الإعادة للخدمة` (`R01:258,413-428`); modal `حفظ`/`إلغاء` (`R01:364-365`); checkbox `إظهار المسحوبة` (`R01:281`); site filter `كل المواقع` (`R01:276`).
- **Prerequisites (incl. empty/disabled texts):** loading `جارٍ التحميل…` (`R01:283`); errors `تعذّر تحميل أنواع الشفتات`, `تعذّر سحب نوع الشفت من الخدمة`, `تعذّرت إعادة نوع الشفت للخدمة`, `تعذّر حفظ نوع الشفت` (`R01:299-370`); validation banner `راجع الحقول — الكود والاسم والنافذة الزمنية إلزامية` (`R01:196`); field error `لحظة التسليم تقع خارج النافذة الزمنية — قيمة غير صالحة` (`R01:197`); empty `لا توجد بيانات` (`app/src/ui/DataTable.tsx:78`). Retired hidden unless toggled, badge `مسحوب` (`R01:247`).
- **Reached from / leads to:** no in-app navigation (sidebar only).
- **Related screens:** R-2 (cycle `shift_sequence`).
- **Doc-vs-code conflicts:** docs omit retirement/reinstatement and `usage_count` (`screens.md:81`); label drift `لحظة التسليم` vs `لحظة التسليم والاستلام` (`screens-ar.md:81`).
- **Open points:** page and `boundarySplit` model a 24h window, but the schema refuses it — the 24h branch is unreachable through this form (`R01:67-68`; `shift-type.ts:52-59`).

### R-2 — تعريفات الدورات (Cycle definitions)
- **Route / component / group:** `/roster/cycles` · `app/src/pages/roster/R02Cycles.tsx` · group «تعريف الروستر» · desktop · P2 (`screens.ts:112`). (Note `app/src/api/cycles.ts` is a **different** payroll `/pay-cycles` domain — R-2 uses `app/src/api/rostering.ts`, `R02:20-29`.)
- **Open permission:** `rostering.cycle.read` (`screens.ts:112`).
- **Write-action permissions:** `rostering.cycle.write` (create/update) and `rostering.cycle.generate` (`cycle.controller.ts:34,46,55,72`).
- **Classification:** setup / master reference data.
- **Purpose:** a cycle = length + anchor date + ordered `(shift, days)` segments summing to the length; flipping is two work shifts in one sequence, not a flag (`R02:37-46`; `packages/contracts/src/rostering/cycle.ts:13-35`).
- **Persona(s):** super_admin/project_manager/site_manager (write/generate).
- **Reads:** `GET /cycles` (`rostering.ts:496-512`) over `cycle_definition`; `GET /cycles/{id}` (linked row on another page, `R02:251`); `GET /sites`, `GET /sites/{siteId}/departments`, `useDepartmentNames`, `usePatternNames`, `GET /shift-types` (options) (`R02:265-286`). 28-day projection is client-side (`محسوب من التسلسل والمرساة — لا يستدعي الخادم.`, `R02:331-349,593`).
- **Creates/modifies:** `POST /cycles` (`submitCreate`, `R02:367-386`); `createCycleSchema` (`cycle.ts:57-121`): length 1–366; boundary 1–7 nullable; segment sum must equal length; if a boundary day is declared, length must be whole weeks and every segment start on a week boundary. Scope mandatory once a site picked (`اختر النطاق — قسماً محدداً أو «كل أقسام الموقع»`, `R02:370`). `PUT /cycles/{id}` (`saveSequence`, `R02:309-329`); scope change refused once generated (`لا يمكن تغيير نطاق دورة وُلِّدت منها أنماط — أنشئ دورة جديدة للنطاق الآخر`, `cycle.service.ts:121-134`). `POST /cycles/{id}/generate` (`submitGenerate`, `R02:399-414`) body `{from,to,period_kind,crew_offsets:[0],pattern_codes:[code]}`; response is the preview `GenerateSummary` with per-pattern/month `required_seconds`/`roster_seconds`, `work_days`,`rest_days`,`boundary_split_days`,`unchanged` (`cycle.ts:159-176`); `unchanged:true` → `لم يتغيّر شيء — الخطة موجودة مسبقاً بهذه المعطيات` (`R02:689`). Identity `(legal_entity, site, department, code, period_kind, period_start)` with a `generator_version` bump retiring the old row, never deleting (`generator/yearly-plan.ts:19-31,353-377`). Side effect on update: `refreshCycleCache` + `drainRefreshQueue` when cached days moved (`cycle.service.ts:189-196`). No reason field.
- **Important actions (Arabic verbatim):** `دورة جديدة` (`R02:429`); list item `r2.edit` (`R02:452-455`); `أنماط هذه الدورة` (only if `rostering.pattern.read`, fail-open, `R02:256-258,496`); `حفظ` (`R02:500`); segments `إضافة قطعة` / `حذف القطعة` (disabled when one segment, `R02:165-177`); `توليد` (`R02:553,681`); after generate `عرض الأنماط المولَّدة` / `إغلاق` (`R02:671-676`). Transition-rule options `شفت مزدوج`,`راحة إجبارية`,`تقسيم عند التسليم` (`R02:48-52`); period-kind `خطة سنوية`,`شريحة شهرية`,`مدى تواريخ` (`R02:54-58`).
- **Prerequisites (incl. empty/disabled texts):** coverage checker messages `أدخل طول الدورة أولاً`, `كل قطعة يجب أن تغطي يوماً واحداً على الأقل`, `التسلسل أقصر من الدورة — ينقصه N …`, `التسلسل أطول من الدورة بـ N …` (`R02:112-125,180-185`); boundary-week rule message (`R02:230-231`); list error `تعذّر تحميل الدورات`; empty `لا توجد دورات` / `لم تُعرَّف أي دورة لهذا الكيان القانوني بعد.` (`R02:444-448`); update/create/generate errors (`R02:506,607,720`); detail placeholder `اختر دورة من القائمة` (`R02:486`).
- **Reached from:** R-3 via `/roster/cycles?cycle={id}` (`R03Patterns.tsx:136`); R-2 reads `?cycle=` (`R02:241-244`).
- **Leads to:** R-3 via `/roster/patterns?site=&period=&cycle=` (`R02:260-263,496,672`).
- **Related screens:** R-3, R-5, R-7.
- **Doc-vs-code conflicts:** docs expose "shift sequence (fixed/flipping)" as editable; code shows flipping only as a read-only badge `متبادلة`/`ثابتة` (`R02:288-289,469`) — the contract comment claiming "R-2's flipping toggle stays" is stale (`cycle.ts:33-34`). Transition-rule label drift `راحة إجبارية` (page) vs `راحة مفروضة` (contract `cycle.ts:42`).
- **Open points:** no boundary-day editor (UI-created cycles get `null`, `R02:522-523,637`); no retire control (retired cycles always filtered, `cycle.service.ts:140`).

### R-3 — سجل الأنماط (Work-pattern register)
- **Route / component / group:** `/roster/patterns` · `app/src/pages/roster/R03Patterns.tsx` · group «تعريف الروستر» · desktop · P2 (`screens.ts:113`).
- **Open permission:** `rostering.pattern.read` (`screens.ts:113`).
- **Write-action permissions:** `rostering.pattern.write` (create/update/days), `rostering.pattern.mark_duplicate` (`pattern.controller.ts:79,88,99,113`).
- **Classification:** master/reference data + review (duplicate detector).
- **Purpose:** a pattern register keyed by BR-14 identity `(code, site/department, period)` — a bare code is not a key (`R03:32-41`; `packages/contracts/src/rostering/pattern.ts:5-23`). Shows generated vs authored, duplicate pairs, and lets a human **mark** (never merge).
- **Persona(s):** site/PM (write), broad read.
- **Reads:** `GET /patterns?site&department&period&period_to&person&include_retired` (`rostering.ts:584-618`; `period_kind`/`cycle` are **client-side post-filters**, `rostering.ts:256-273,604-610`); `GET /patterns/duplicates?site=&period=` (`rostering.ts:656-673`); `GET /patterns/{id}/days?from=&to=` (`rostering.ts:688-702`). Table `الكود`,`الاسم`(+`شخصي`),`الموقع`,`الفترة الفعّالة`,`المنشأ (مؤلَّف/مولَّد)`,`ساعات الفترة`,`أيام العمل`,`الحالة (أصلي/تكرار)` (`R03:263-303`).
- **Creates/modifies:** **only** `POST /patterns/{id}/mark-duplicate-of/{other}` with `{reason}` (`rostering.ts:761-777`); `markDuplicateSchema` reason min 3 nullable (`pattern.ts:208-210`); the write sets `dedup_of_pattern_id` only — **no assignment, member or hour is moved** (`pattern.service.ts:139-153,386-414`; DB CHECK `roster_pattern_not_its_own_duplicate`, migration 0200). Dialog text says so (`R03:441-442`). No create/edit/days UI: `useCreatePattern`/`useUpdatePattern`/`usePutPatternDays` exist but are not imported (`rostering.ts:704-757`).
- **Important actions (Arabic verbatim):** row click → details modal (footer `إغلاق`, `R03:111,368`); duplicate pair `تعليم كتكرار — {patternName} {code}` (`R03:409-411`); mark dialog `تعليم`/`إلغاء` (`R03:430-431`); details modal `فتح الدورة` (only if `rostering.cycle.read`, `R03:132-139`); toolbar `الفترة` (`اختر شهراً…`), `الموقع` (`كل المواقع`), cycle chip with clear button (`R03:312-337`).
- **Prerequisites (incl. empty/disabled texts):** `period` mandatory for the list and the duplicate detector (`pattern-support.ts:179-220`; `R03:338`); there is **no department control** on the page (`R03:309-340`) though the API supports `department` (`pattern.service.ts:252-254`); table empties `اختر الفترة لعرض الأنماط (BR-14)` / `لا توجد أنماط مولَّدة من هذه الدورة في هذه الفترة` / `لا توجد أنماط لهذه الفترة` (`R03:373`); duplicates error/empty (`R03:386-390`); days error/empty (`R03:171-175`); mark error `تعذّر تعليم التكرار` (`R03:436`). Duplicate detector is cell-for-cell over `date|day_kind|seconds`, never on a monthly total; direction is the lexicographically later id (`dedup.ts:6-26,95-122`).
- **Reached from:** R-2 (`/roster/patterns?site=&period=&cycle=`, `R02:262`).
- **Leads to:** R-2 (`/roster/cycles?cycle=`, `R03:136`).
- **Related screens:** R-2, R-4.
- **States / lifecycle:** `retired_at` shown only in the details modal `متقاعد منذ {date}` (`R03:152-153`); `dedup_of_pattern_id` renders `تكرار — {name}` vs `أصلي` (`R03:296-301`); `sliced_from_pattern_id`/`person_id` shown in details (`R03:145-150`). No retire/unretire action.
- **Doc-vs-code conflicts:** `docs/screens-ar.md:83` advertises a **merge** tool; code only marks (`R03:441-442`). Both docs say "scoped by (site/department, period)"; the page offers no department control. Title `سجل الأنماط` vs `سجل الأنماط ومطابِق التكرار` (`screens-ar.md:83`).
- **Extra note:** migration `0311_pattern_scope_is_not_the_worker_department.sql:1-35` — a pattern's department is a *scope*; a worker's is a *fact* from the employment contract. A pattern with `scope_department_id === null` is site-wide (`R03:118-120`).
- **Open points:** department filter intentionally withheld? — L2 §8.5.

### R-4 — الخطة السنوية (الفوسفات) (Yearly plan)
- **Route / component / group:** `/roster/yearly-plan` · `app/src/pages/roster/R04YearlyPlan.tsx` · group «التخطيط والإسناد» · desktop · P2 (`screens.ts:114`).
- **Open permission:** `rostering.pattern.read` (`screens.ts:114`).
- **Write-action permissions:** the slice button calls `POST /patterns/{id}/slices` guarded `rostering.pattern.write` (`pattern-slice.controller.ts:26`) — **no client-side write check** (`R04:202`).
- **Classification:** planning / reporting + generation.
- **Purpose:** display a yearly plan (Phosphate 403-day) as month groups and day cells, expose per-day kinds/hours and boundary splits, and cut a monthly slice from the selected month. Generic `yearly_plan` viewer, not Phosphate-filtered (`R04:130`).
- **Persona(s):** roster planners (pattern.write for slice).
- **Reads:** `GET /patterns` with `{period, period_kind:'yearly_plan'}` (`R04:130`); `GET /patterns/{id}/days` with no from/to (`R04:144`), grouped client-side by month (`R04:70-88`). KPIs `طول الخطة` (= `planDays.length`, dynamic), `عدد أشهر الخطة`, `إجمالي ساعات الخطة`, `أيام حد الدورة`, then `أيام عمل`,`أيام راحة`,`أيام عطل رسمية`,`أنماط سنوية متاحة` (`R04:244-260`).
- **Creates/modifies:** `POST /patterns/{id}/slices` `{months:[selectedMonthKey]}` — **one month per click**, no confirm, no reason, no preview (`R04:164-168`); `sliceSchema` months 1–24 (`pattern.ts:131-135`). Each slice is a separate `roster_pattern` (`period_kind='monthly_slice'`, `sliced_from_pattern_id` back to the plan) carrying a copy of that month's `pattern_day` rows, idempotent (`generator/slices.ts:1-19,93-105,191-218`). No other write (`PUT /patterns/{id}/days` not imported).
- **Important actions (Arabic verbatim):** `توليد الشرائح الشهرية` (disabled unless pattern+month, `R04:200-206`); `إعادة الضبط` (`R04:207`); toolbar `النمط` (`اختر نمطاً`), `تاريخ بداية الخطة` (default `2026-01-01`, second option `2025-10-01 — الفترة السابقة`) (`R04:212-225`).
- **Prerequisites (incl. empty/disabled texts):** list error `تعذّر تحميل قائمة الأنماط` (`R04:233`); slice error `تعذّر توليد الشرائح الشهرية` (`R04:239`); days error `تعذّر تحميل أيام الخطة` (`R04:296`); empty plans `لا توجد خطط سنوية لهذه الفترة` / `اختر تاريخ بداية آخر من الشريط أعلاه.` (`R04:270-273`); empty days (`R04:308-311`). Boundary split rendered as a narrow half-cell with tooltip `نصف يوم عند حد الدورة` (`R04:342-357`); legend (`R04:374-377`). Handover explainer table `HANDOVER_EXAMPLES` (`R04:44-55,287-292`). Callout `المطلوب لا يُخزَّن أبداً` (FR-ROS-3b/§5.2.3, `R04:262-266`).
- **Reached from / leads to:** no in-app navigation (sidebar only). No `TESTIDS` on R-4.
- **Related screens:** R-3, R-5, R-7.
- **Doc-vs-code conflicts:** docs say 403-day plan / 58 boundary Sundays; code displays a **dynamic** length and generic boundary count, and the plan range is any `yearly_plan` in the chosen period (`screens.md:84`, `screens-ar.md:84`; `R04:130,161,246`). Docs say "generate monthly slices" (plural); the button cuts one month.
- **Open points:** registry permission `.read` but the slice writes; read-only holders get 403; is multi-month slice generation intended? — L2 §8.8.

### R-5 — خط زمن الإسنادات (Assignment timeline)
- **Route / component / group:** `/roster/assignments` · `app/src/pages/roster/R05AssignmentTimeline.tsx` · group «التخطيط والإسناد» · desktop · P2 (`screens.ts:115`).
- **Open permission:** `rostering.assignment.read` (`screens.ts:115`).
- **Write-action permissions:** `rostering.assignment.write` (`PUT /assignments`, `assignment.controller.ts:44`), `rostering.assignment.close` (`POST /assignments/{id}/close`, `:56`).
- **Classification:** operational (planning and assignment).
- **Purpose:** one bar-row per **employment contract** (grouped by `row.employment_contract_id`, not by person, `R05:303-316`) across a year calendar strip. A segment is `[valid_from, valid_to)`; `valid_to: null` is open-ended (`packages/contracts/src/rostering/assignment.ts:29-32`). A write whose `valid_from` falls inside a standing segment **splits** it; else **opens** (`assignment.controller.ts:38-43`).
- **Persona(s):** site/PM (assignment.write/close).
- **Reads:** `GET /assignments?contract&person&department&period&pattern_code&q` (`rostering.ts:808-819`; `assignment.service.ts:269-308`); `GET /patterns?site&...` (`rostering.ts:584-618`); `GET /persons/{id}/contracts?as_of=` (`identity.ts:431-441`); `GET /sites`; `GET /auth/me`. `AssignmentRow` includes joined person/site/pattern names (`assignment.ts:65-89`); totals `distinct_person_count` + `pattern_options` (`assignment.service.ts:324-332`).
- **Creates/modifies:** `PUT /assignments` — same call for `إسناد جديد` and `تقسيم المقطع`. Body `{employment_contract_id, department_id, roster_pattern_id, valid_from, valid_to:null, reason:null}` (`R05:186-196,427-434`); `putAssignmentSchema` superRefine half-open (`assignment.ts:24-43`). `POST /assignments/{id}/close` — sets exclusive `valid_to`, keeps the row (INV-10) (`assignment.controller.ts:55`; `closeAssignmentSchema` `assignment.ts:45-50`). Overlap blocking is the DB EXCLUDE (409 `AssignmentOverlap`, `assignment-support.ts:50-51,168-170`); the screen never pre-checks (`R05:44-60,502-504`). Same-day split guard raises overlap (`assignment.service.ts:193-213`). Other refusals: department ≠ contract department (422 `قسم المقطع لا يطابق قسم العقد …`, `assignment-support.ts:176-184`); pattern-scope (422 `النمط لا يناسب عقد الموظف …`, `:189-204`); personal-pattern (409 `هذا النمط شخصي ولا يجوز إسناده لهذا الشخص …`, `:208-216`). Side effects: client invalidates assignments + both projections (`rostering.ts:838-842,859-863`); server runs `ensureCycleCoverage` then `drainRefreshQueue` in the same tx on put (`assignment.service.ts:337-351`), `drainRefreshQueue` on close (`:353-362`). No confirm dialogs; `reason` always `null` (R-5 imposes no reason rule).
- **Important actions (Arabic verbatim):** `إسناد جديد` (only if `rostering.assignment.write`, `R05:290-291,455-459`); `إنشاء الإسناد` (disabled unless contract+pattern+date, `R05:225`); `تقسيم المقطع` (`R05:628`); `إغلاق المقطع` (danger, `R05:651`); segment bars are buttons; clicking pre-fills the split date from pointer position (`R05:563-567,387-398`); search `بحث بالاسم أو الرقم الوظيفي…` (300 ms debounce, `R05:462-474`); filters `النمط` (`كل الأنماط`) and `التكبير الشهري` (`السنة كاملة` + 12 months) (`R05:475-486`).
- **Prerequisites (incl. empty/disabled texts):** `إسناد جديد` needs a person → live contracts on the start date → contract → eligible pattern (client filters by `patternFitsDepartment`, personal patterns only for their person; `R05:114-148,201-223`); contract empties `— لا عقد سارٍ في هذا التاريخ —` / `— اختر موظفاً أولاً —` (`R05:209`); load callout `تعذّر تحميل خط الزمن — لا تُعرض أي بيانات بديلة` (`R05:490-494`); empty state `لا إسنادات ضمن هذا الفلتر/التكبير` with hints (`R05:583-589`); creation flash `قُسِم المقطع القائم وفُتح المقطع الجديد` / `فُتح مقطع الإسناد` (`R05:667-670`).
- **Reached from / leads to:** no in-app navigation (sidebar only).
- **Related screens:** R-3, R-6, R-7, R-11.
- **States / lifecycle:** selectedId drawer; zoom month; put/close pending/error states (`R05:225,300-301,628,651`).
- **Doc-vs-code conflicts:** docs say **"Per employee"**; code groups by `employment_contract_id`, so a person with two contracts is two rows (`screens.md:85`; `R05:303-316`). Docs say **drag** to split; the real drag handler "belongs to the manual walk" — the click pre-fills a date and a button submits (`R05:387-398,628`). Docs say "conflicts blocked"; the screen shows the server 409 inline and refuses local detection (`R05:502-504`). Title drift `خط زمن الإسنادات` vs `الخط الزمني لتعيين الأنماط` (`screens-ar.md:85`).
- **PD-580 effect (commit `0f91cc0b`, an ancestor of HEAD):** no R-5 page change; the stored `roster_pattern_id` is now the continuous cycle pattern (name `… — مستمر`), so an open-ended segment's coverage no longer stops at a slice's `to` (`0735_cycle_backed_assignments.sql:21-33,74-118`; `generator/cycle-cache.ts:66-117,229-252`; `assignment.service.ts:151-153,340-348`).
- **Open points:** **Q-P2-1** (`PUT /assignments` on a segment's own start — 409 now, design question open, L5 §5.3; `qa/discovery/L6-debt-and-risk.md:39`); run-02 split/close not exercised (drawer only, L5 §2).

### R-6 — قلب الروستر (Flip)
- **Route / component / group:** `/roster/flip` · `app/src/pages/roster/R06Flip.tsx` · group «التخطيط والإسناد» · `device: 'touch'` · P2 (`screens.ts:116`).
- **Open permission:** `rostering.flip.preview` (`screens.ts:116`).
- **Write-action permissions:** the run route admits either `rostering.flip.preview` **or** `rostering.flip.confirm` (`flip.controller.ts:149`) then re-checks by branch — preview `rostering.flip.preview` (`:159`), confirm `rostering.flip.confirm` (`:164`). `site_manager` may preview but not confirm (`matrix.ts:1554-1570`).
- **Classification:** operational + approval (two-step).
- **Purpose:** two-step — setup (scope, effective date, new pattern, transition-day rule, mandatory reason) then preview of server-computed impact; confirm posts `{preview_id, reason}` only, so what is applied is the picture the actor saw (`R06Flip.tsx:37-45`). The page computes no المطلوب, transition day, or pay impact.
- **Persona(s):** preview broad; confirm super_admin/project_manager.
- **Reads:** `GET /flips?scope_kind&scope_ref&period` (history, `rostering.ts:912-931`); `GET /patterns?site&department&period` (`rostering.ts:584-618`); `GET /sites`, `GET /sites/{id}/departments`; `GET /persons?site=`; `GET /sites/{site}/departments/{department}/contracts` (page-local hook, `R06:64-78`).
- **Creates/modifies:** `POST /flips?preview=true` (`usePreviewFlip`, `rostering.ts:885-893`); body `flipPreviewSchema` (`flip.ts:44-55`), with `compensation_allowance_rule_id: null` hardcoded (`R06:157`). `POST /flips` (`useConfirmFlip`, `rostering.ts:895-910`); body `confirmFlipSchema` `{preview_id, reason}` (`flip.ts:57-72`); confirm requires trimmed reason ≥3 else 422 `سبب تأكيد قلب الروستر إلزامي — إجراء حساس (PD-44)` (`flip/confirm.ts:39-49,263-264`). Forward-only: a backdated `effective_from` → 409 `BackdatedFlip` `تاريخ التطبيق … أقدم من اليوم … — القلب يسري للأمام فقط` (`preview.ts:56-66`; UI clamps `min={todayIso()}` and hint `يُطبَّق قدَماً من اليوم المحدد — لا رجعية.`, `R06:280-285`). Staleness → 409 `PreviewStale` (`confirm.ts:51-65,293-311`); UI offers `معاينة جديدة` (`R06:425-431`). Confirm writes (one tx): closes the covering segment at `effective_from`, opens a new segment on the new pattern (via `assignablePatternId`), writes the transition-day override per touched contract, drains the refresh queue, records `flip_event`, reopens approvals (`confirm.ts:19-37,324-433`); calls `ensureCycleCoverage` (`:394-395`). Pay impact is labelled **indicative** (may be `not_computed`, `flip.ts:109-128`).
- **Important actions (Arabic verbatim):** scope `Segmented` (`الموقع بالكامل`/`قسم محدد`/`شخص واحد`, `R06:242-246`); rule `Segmented` (`تقسيم عند لحظة التسليم`/`شفت مزدوج`/`راحة إجبارية`, `R06:47-51,298-300`); `معاينة الأثر` (primary, disabled unless scope+pattern+date+reason, `R06:315,161-166`); `رجوع للتعديل` (`R06:442`); `تأكيد القلب` (danger, no confirm dialog, `R06:443`); `معاينة جديدة` (only on `PreviewStale`, `R06:427-429`); fields `الموقع`,`القسم` (when scope≠site),`الموظف` (when scope=person),`تاريخ السريان`,`النمط الجديد`,`قاعدة يوم الانتقال`,`تفصيل السبب` (required, «إلزامي — يُحفَظ في سجل حدث القلب») (`R06:231-304`).
- **Preview content:** `لحظة الانتقال — س٦`; `المطلوب وساعات الروستر — قبل/بعد، والأثر المالي التقديري`; `أيام الانتقال — الشفت الخارج والداخل` with `>16h` badge `يتجاوز 16 ساعة — تنبيه لا يمنع`; `الأيام المعتمدة التي ستُعاد فتحها` (empty by construction until approval stations exist, and empty explicitly ≠ "nothing reopens", `R06:324-407`). Errors `تعذّرت معاينة القلب` / `تعذّر تأكيد القلب`; success `تم تأكيد القلب` (`R06:308-439`). History card `آخر عمليات القلب` (`R06:217-223,450-471`).
- **Reached from / leads to:** no in-app navigation (sidebar only).
- **Related screens:** R-5, R-7, R-11, T-13.
- **Doc-vs-code conflicts:** docs R-6 scope = site/department/**person**; code scope is site/department/**contract** (the "person" option is sent as `scope_kind:'contract'` with the person's contract, `R06:80,123-124`; `flip.ts:29` `FLIP_SCOPE_KINDS = ['site','department','contract']`). Docs say Touch "approve/preview only"; the page carries the whole setup form too. Title drift `قلب الروستر (Flip)` vs `محاكي وتدوير الشفت (Flip)` (`screens-ar.md:86`). Rule-label drift (page vs shared `TRANSITION_DAY_RULE_LABEL_AR` `تقسيم عند التسليم`/`راحة مفروضة`).
- **Open points:** `compensation_allowance_rule_id` hardcoded null (FR-PAY-14 off by default); "person" scope has no single scope ref for a two-contract person — L2 §8.6.

### R-7 — عرض المطلوب (Matloub / required hours)
- **Route / component / group:** `/roster/matloub` · `app/src/pages/roster/R07Matloub.tsx` · group «المطلوب والفروقات» · desktop · P2 (`screens.ts:117`).
- **Open permission:** `rostering.projection.read` (`screens.ts:117`; both projection controllers `projection.controller.ts:33,43`). Transition-days read is `rostering.transition_day.read` (`transition-day.controller.ts:22`).
- **Write-action permissions:** none.
- **Classification:** reporting / read-only.
- **Purpose:** **two quantities side by side, never derived one from the other** — `المطلوب` is PH-exclusive and carries the PH-adjacent absence reduction; `roster_hours` is PH-inclusive with no absence concession (`projection.ts:6-19`; `R07Matloub.tsx:26-42`). Both are derived on every read and stored nowhere (`R07:38-42,415-419`).
- **Persona(s):** broad read.
- **Reads:** `GET /required-hours?person&contract&department&site&client&period&face` (`rostering.ts:1426-1447`); `GET /roster-hours?person&contract&department&site&client&period` (no `face`, `rostering.ts:1455-1475`); `GET /transition-days?contract&department&period` (`rostering.ts:1479-1501`); `GET /clients`,`GET /sites?client`, `GET /sites/{id}/departments` (`app/src/api/org.ts:190,448,487`). Responses `RequiredHoursResponse` / `RosterHoursResponse` / `BreakdownEntry` (`projection.ts:54-108`). Row grain is per **(employment contract, period)** (`projection.ts:74-92`; `read.ts:163-179`).
- **Creates/modifies:** **none — read-only by construction.** No mutation hooks, no submit control, no non-GET verb (`R07:1-24,351-509`); enforced by `app/test/r07-has-no-mutations.spec.ts:6-23` and by the GET-only controllers (`projection.controller.ts:17-30`).
- **Important actions (Arabic verbatim):** filters `الشهر` (default `currentPeriod`), `العميل`,`الموقع`,`القسم` (disabled until a site is picked, title `اختر موقعاً أولاً`), `PersonPicker` (`R07:357-397`); `مسح الفلاتر` (only when a filter is set, `R07:398-400`); face `Segmented` `الرواتب`/`الفوترة` (applies to المطلوب only, `R07:401-407`); badge `مشتق — غير مخزَّن` (`R07:408`); day-detail `جدول`/`بطاقات` (`R07:466-473`). No writes.
- **Prerequisites (incl. empty/disabled texts):** both projections require a `period` (`rostering.ts:1443,1471`); KPI cards `عدد الموظفين`,`إجمالي المطلوب` (PH-exclusive),`إجمالي roster_hours` (PH-inclusive),`متأثرون بعطلة رسمية` (`R07:428-431`); table empties `جارٍ التحميل…`, `لا يوجد موظفون يطابقون الفلاتر لهذا الشهر`, `لا توجد بيانات لهذا الشهر` (`R07:453`); if no PH fell on a work day `لا فرق بين الرقمين هذا الشهر — وهذا نتيجة، لا خطأ` (`R07:491-494`); day rows empty `لا توجد أيام موظَّفة ضمن هذا الشهر لهذا الموظف` (`R07:497-498`); override without a transition row `جارٍ التحميل…`; `source:'none'` `بلا إسناد` (`R07:87,135`); read error `تعذّرت قراءة المطلوب` (`R07:421-425`).
- **Reached from / leads to:** no in-app navigation (sidebar only).
- **Related screens:** R-5, R-6, R-8, R-11, T-1, T-14.
- **Doc-vs-code conflicts:** docs say "Per person/month"; the row grain is per contract (`screens.md:87`; `projection.ts:74-92`). Docs omit the face toggle and the filters (`screens.md:87`, `screens-ar.md:87`). Title drift `عرض المطلوب` vs `عرض ساعات المطلوب`.
- **Open points:** `تفصيل الأيام` links to nothing; R-11 also reads transition days but the two do not link (L2 §6.8).

### R-8 — الأشهر الخاصة (Special months)
- **Route / component / group:** `/roster/special-months` · `app/src/pages/roster/R08SpecialMonths.tsx` (+ `R08SpecialMonths.help.tsx`) · group «المطلوب والفروقات» · desktop · P2 (`screens.ts:118`).
- **Open permission:** `rostering.special_period.read` (`screens.ts:118`).
- **Write-action permissions:** `rostering.special_period.write` (`special-period.controller.ts:28,52,61`). Matrix: read broad, write only `super_admin, project_manager, site_manager` (`matrix.ts:1586-1599`).
- **Classification:** setup/configuration (monthly-adjacent windows).
- **Purpose:** a special period is a dated **window** `[valid_from, valid_to)`, not a month; payroll face is the row's own `(adjust_kind, adjust_value)`, billing face resolves through the client's contract unless this window overrides it (`R08:34-44`). The application to a day happens in the projection walk, not these endpoints (`special-period.service.ts:35-40`).
- **Persona(s):** write super_admin/project_manager/site_manager; readers broader.
- **Reads:** `GET /special-periods` (`rostering.ts:1233-1254`; `special-period.service.ts:43-54`); `GET /patterns?site=&period=` per touched month (`R08:194-197`, `rostering.ts:625-652`); `GET /sites`; name resolvers. Table `اسم النافذة`(+`غير مؤكدة` badge),`المدى (حتى آخر يوم)`,`الأشهر المتأثرة`,`النطاق`,`النمط`(`كل الأنماط`),`وجه الرواتب`,`وجه الفوترة` (`تُحسم حسب عقد العميل`) (`R08:248-289`).
- **Creates/modifies:** `POST /special-periods` / `PUT /special-periods/{id}` via `createSpecialPeriodSchema.safeParse` (`R08:210-235`; schema `special-period.ts:58-135`): half-open range, billing kind+value both-or-null, `ratio` ≠ 0, `explicit_hours` whole seconds. `scope_kind: 'site'` is **hard-coded** and `reason: null` sent unconditionally (`R08:210-224`) although the DB accepts `legal_entity|client|site|department` (`0200_rostering.sql:529`). Overlap → 409 `SpecialPeriodOverlap` carrying `conflicting_window` (`calendar-support.ts:177-196`); the UI appends `تتداخل مع النافذة «{name}»` (`R08:81-85,348`). Success invalidates special-periods + both projections; the service drains the refresh queue (`rostering.ts:1273-1297`, `special-period.service.ts:99-104,149`).
- **Important actions (Arabic verbatim):** `إضافة نافذة خاصة` (`R08:297`); row `تعديل` (`R08:287`); modal `حفظ`/`إلغاء` (no confirm dialog, `R08:340`); payroll face fields `وضع القيمة (وجه الرواتب)` (`ساعات صريحة`/`نسبة`) + value with hint `مثال: 0.75 تعني 75% من المطلوب المعياري` (`R08:374-384`); billing override checkbox `تجاوز وجه الفوترة لهذه النافذة — بدل عقد العميل` (`R08:391-406`); unconfirmed checkbox `غير مؤكد — طول نمط لم يؤكدده العميل صراحةً (س7)` (`R08:385-390`).
- **Prerequisites (incl. empty/disabled texts):** pattern picker hints `اختر الموقع أولاً — القائمة تعرض أنماط الموقع المختار فقط` / `حدّد تاريخ البداية وآخر يوم …` / `لا توجد أنماط لهذا الموقع …` / `فارغ = كل الأنماط ضمن النطاق` (`R08:203-208`); last-day hint `اليوم الأخير المشمول — يُحفظ داخلياً كـ +يوم واحد (المدى نصف مفتوح)` (`R08:358`); list error `تعذّر تحميل الأشهر الخاصة` (`R08:319-322`); empty `لا توجد نوافذ خاصة مسجَّلة` (`R08:328`); save error `تعذّر حفظ النافذة` (`R08:342-349`). No delete/archive control.
- **Reached from / leads to:** no in-app navigation (sidebar only).
- **Related screens:** R-7.
- **Doc-vs-code conflicts:** docs call R-8 "Month, pattern, value-or-ratio…"; the code implements a dated window explicitly not a month (PD-9; `R08:306-308`; `special-period.service.ts:21-26`). Title/name drift: `الأشهر الخاصة (رمضان)` (`screens-ar.md:88`).

### R-9 — إعلان روستر العميل (Client roster declaration)
- **Route / component / group:** `/roster/client-declaration` · `app/src/pages/roster/R09ClientDeclaration.tsx` (+ `app/src/pages/roster/R09/`) · group «المطلوب والفروقات» · desktop · P2 (`screens.ts:119`).
- **Open permission:** `rostering.declaration.read` (`screens.ts:119`).
- **Write-action permissions:** `rostering.declaration.import` and `.set_mapping` (`declaration.controller.ts:31,52`). Matrix: `.import`/`.set_mapping` only `super_admin, project_manager, site_manager`; **`data_entry` explicitly denied** (`matrix.ts:1622-1649`); migration `0208_declaration_import_not_data_entry.sql:12-14` deletes the grant from `data_entry` (a permission migration, not a UI change).
- **Classification:** operational (import/mapping) + master data.
- **Purpose:** the client's plan (D/N/OFF, duty strings like `12*2`) and Tajwal's employment roster are two separate objects; this screen is the translation layer — import previews the diff/unmapped codes and writes nothing until confirmed; mapping a code onto a pattern is a human policy (س62), never inferred (`R09:31-41`). Callout `خطة العميل مقابل الإسناد الداخلي — كائنان منفصلان بقصد` (BR-24/FR-ROS-8, `R09:359-361`).
- **Persona(s):** super_admin/project_manager/site_manager (import/set_mapping).
- **Reads:** `GET /client-roster-declarations?department&period&contract` (`rostering.ts:1336-1359`; `declaration.service.ts:326-392`); `GET /patterns` (`R09:218`); `GET /clients`, `GET /commercial-contracts?client=`, `GET /sites`, `GET /sites/{site}/departments` (`R09:117-126`). Row `DeclarationRow` (`declaration.ts:94-111`). Table `رمز العميل`,`سلسلة الدوام`,`عدد الموظفين المعلن`,`يقابله النمط الداخلي` (Select),`الحالة` (`مربوط — {name} {code}` / `غير مربوط`) (`R09:283-314`). Period discovery: until picked, the most recent period for the `(contract, department)` is read (`R09:130-158`).
- **Creates/modifies:** Manual entry **exists**: `إدخال إعلان العميل` opens `DeclarationEditorModal` (`R09:376-393`, `DeclarationEditorModal.tsx:35-53`), supporting typing + Excel paste; `raw_source:{entered_via:'R-9'}` (`declaration-editor.ts:112-129`). Migration 0208 is a permission deletion, **not** an import-only restriction. `POST /client-roster-declarations/import` — **preview** writes nothing; `?confirm=true` writes (`rostering.ts:1313-1334`; `declaration.service.ts:188-324`). Import **adds and updates, never deletes** (`declaration.service.ts:180-183,233-306`); new rows start `mapped_pattern_id = NULL`; UI states `الاستيراد يضيف ويعدّل فقط — لا يحذف` (`DeclarationEditorModal.tsx:122-131`). `PUT /client-roster-declarations/{id}/mapping` — auto-saves on select change, no dialog (`R09:257-259`); server asserts `patternFitsDepartment` else 422 `النمط المختار ليس لقسم هذا الإعلان ولا لكل أقسام موقعه` (`declaration.service.ts:143-173`). Validation `importDeclarationSchema` (`declaration.ts:29-66`): duty string `^\d{1,2}(\.\d)?\*\d{1,2}$`; headcount int 0…100000; rows 1–2000; duplicate code refused; batch-ref ≤64. Client messages in `declaration-editor.ts:131-181`.
- **Important actions (Arabic verbatim):** `إدخال إعلان العميل` (only if `canImport`, disabled until scope set with title `اختر العقد والقسم والفترة أولاً`, `R09:376-392`); `تأكيد الاستيراد` (`R09:459-461`); editor `معاينة`/`جارٍ التحضير…`,`إضافة صف`,`حذف الصف {n}`,`نقل إلى سلسلة الدوام`,`إضافة الصفوف الملصوقة`,`إلغاء` (`DeclarationEditorModal.tsx:66-104,192-230,160-168`); per-row mapping Select option `— غير مربوط —` (`R09:298-302`). No delete/archive control; the former `إعادة استيراد` was removed deliberately (`R09:232-235`).
- **Prerequisites (incl. empty/disabled texts):** scope cascade defaults; `scopeReady = !!contract && !!dept` (`R09:128,140`); empty strings `لا يوجد عملاء` / `لا يوجد عقد تجاري لهذا العميل` / `لا توجد مواقع لهذا العميل` / `لا توجد أقسام في هذا الموقع` (`R09:186-191`); load error `تعذّر تحميل الإعلان — لا تُعرض أي بيانات بديلة` (`R09:370-374`); preview header `معاينة فقط — لم يُكتب شيء بعد …` / `تم الاستيراد — كُتب على الجدول` (`R09:417-419`); changes verdicts `دون تغيير`/`معدَّل`/`جديد` (`R09:50-54,95-99,438`).
- **Reached from / leads to:** no in-app navigation (sidebar only). Test ids `r9-preview-kept-codes`, `r9-dialog-kept-codes` (`app/src/testids.ts:383`).
- **Related screens:** R-10, P-3 (classification, out of lane).
- **Doc-vs-code conflicts:** nav `إعلان روستر العميل` vs `docs/screens-ar.md:89` `إعلان خطة العميل`; docs frame it as import + matching, but manual typed/pasted entry exists (`R09:376-393`).

### R-10 — فروقات الروستر (Roster variance)
- **Route / component / group:** `/roster/variance` · `app/src/pages/roster/R10Variance.tsx` · group «المطلوب والفروقات» · desktop · P2 (`screens.ts:120`).
- **Open permission:** `rostering.variance.read` (`screens.ts:120`; `variance.controller.ts:22`). Matrix `A` for `super_admin, project_manager, site_manager, department_head, payroll_accountant, internal_auditor`; `site_supervisor` denied (`matrix.ts:1652-1657`).
- **Write-action permissions:** none.
- **Classification:** reporting / read-only (one stubbed pricing column).
- **Purpose:** heads and seconds only, no `priced` field, no client-side price; the gap is **declared minus employed** (PD-91); a negative gap is a real answer; every total/count is the server's over the whole filtered set (INV-9); a client is always chosen because a total across two clients is meaningless (`R10:18-32`).
- **Persona(s):** broad read (site_supervisor denied).
- **Reads:** `GET /roster-variance?period&client&site&department&contract` (`rostering.ts:1382-1409`; `variance.controller.ts:28-34`). `VarianceRow` (`declaration.ts:130-146`); declared side = `Σ heads` and `Σ heads × dutyHours × 3600 × days` (`variance.ts:82-115`); employed side = `count(DISTINCT employment_contract_id)` with a segment intersecting the period, `roster_seconds = COALESCE(sum(pd.seconds),0)` (`variance.ts:117-162`). Table `القسم`,`عدد الموظفين المعلن`,`عدد الموظفين على الروستر`,`فرق عدد الموظفين`,`الساعات المعلنة`,`ساعات الروستر`,`فارق الساعات`, and the disabled `الأثر المسعّر` (`R10:133-169`).
- **Creates/modifies:** **none.** No mutation, no form, no confirm. `useRosterVariance` is pure GET; `VarianceRow` has no `priced` field (`rostering.ts:1382-1409`; `variance.ts:30-31`). The `الأثر المسعّر` column is deliberately locked: `aria-disabled="true"`, `Lock` icon, `—` cells, footer `عمود «الأثر المسعّر» يُملأ في المرحلة السابعة — لا تُحسب هذه الشاشة أي سعر بنفسها.` (`R10:162-168,264-266`).
- **Important actions (Arabic verbatim):** only the sort toggle `ArrowUpDown` (`تنازلي`/`تصاعدي`, `R10:204-206`). Toolbar selects `الشهر`,`العميل`,`الموقع`,`القسم` (`R10:178-190`).
- **Prerequisites (incl. empty/disabled texts):** needs a client (`enabled: !!effectiveClientId`, `R10:86`); callouts `اختر فترة لعرض الفروقات` / `لا يوجد عملاء لعرض فروقاتهم` / `تعذّر تحميل الفروقات — لا تُعرض أي بيانات بديلة` / `لا توجد فروقات لهذا النطاق في هذه الفترة … سكون، لا صفر.` (`R10:210-225`); table `لا توجد بيانات` (`R10:262`). KPI cards (`R10:228-240`).
- **Reached from / leads to:** no in-app navigation (sidebar only). `RP2ReportRunner` references a `rosterVariance` dataset (report RPT-02) but not a router link (`app/src/pages/portal/RP2ReportRunner.tsx:39,71`).
- **Related screens:** R-9, R-7, T-13.
- **Doc-vs-code conflicts:** docs say R-10 is "priced (BR-24)" / `تباين الروستر والربحية` with overtime; code computes no price (stub), reads no overtime (`screens.md:90`, `screens-ar.md:90`; `R10:162-168`; `SYSTEM_MAP.md:89` already says "(unpriced)").

### R-11 — أيام الانتقال (Transition days)
- **Route / component / group:** `/roster/transition-days` · `app/src/pages/roster/R11TransitionDays.tsx` · group «التخطيط والإسناد» · desktop · P2 (`screens.ts:121`).
- **Open permission:** `rostering.transition_day.read` (`screens.ts:121`; `transition-day.controller.ts:22`). Matrix `A` for eight staff roles; external reps, `data_entry`, `employee_self_service` denied (`matrix.ts:1579-1585`).
- **Write-action permissions:** none.
- **Classification:** reporting / audit, read-only by construction.
- **Purpose:** read-only rows `transition_day_override` produced by flips; the day's size is read off the two stored halves `outgoing_seconds`/`incoming_seconds`, never off `rule_applied` alone (`R11:29-33`). Callout `مولَّد تلقائياً — سجل تدقيق حد 6 الساعات` (FR-ROS-6a/§5.2.2) — written by `قلب الروستر` on confirm, never edited, a mistaken row fixed by a later flip (`R11:157-165`). DB proof: `UNIQUE (employment_contract_id, date)`, halves-sum/sane CHECKs, trigger refusing an insert outside a flip confirm (`0200_rostering.sql:410-466`).
- **Persona(s):** eight staff roles read.
- **Reads:** `GET /transition-days?contract&department&period` (`rostering.ts:1479-1501`; `projections/read.ts:237-315`). `TransitionDayRow` (`flip.ts:195-221`); totals `affected_people_count`, `flip_count` (`read.ts:305-313`). Table `التاريخ`,`الموظف`,`النمط الخارج`,`النمط الداخل`,`الانقسام (خارج + داخل)`,`إجمالي اليوم`,`القاعدة المطبّقة`,`القلب المولّد` (`R11:90-120`). Row tone warn for a genuine split, muted when `seconds===0` (`R11:45-49,184`); `تحويل كامل` badge for a whole transfer (`R11:51-60`).
- **Creates/modifies:** **none** — no create/update/delete endpoint or control; only row selection (`R11:163-164,182-183`). The generating side effect is `useConfirmFlip` invalidating `transitionDaysAll()` (`rostering.ts:895-910`).
- **Important actions (Arabic verbatim):** rule filter native select `كل القواعد` + `تقسيم 6/6 على حد الدورة` / `وردية مضاعفة` / `راحة إجبارية` (`R11:36-40,131-140`); MonthPicker stepper labels come from the primitive (`app/src/ui/MonthPicker.tsx:20,24,62,80,89`); detail badge `مولَّد — للقراءة فقط` (`R11:196`).
- **Prerequisites (incl. empty/disabled texts):** period always present (`currentPeriod()`, `R11:63`); loading `جارٍ التحميل…` (`R11:141`); error `تعذّر تحميل أيام الانتقال` (`R11:145-148`); empty `لا توجد أيام انتقال لهذا الشهر` (`R11:189`); no-selection hint `اضغط على أي صف في الجدول أعلاه لعرض تفاصيله هنا — بدون أي إمكانية تعديل.` (`R11:199`).
- **Reached from / leads to:** no in-app navigation (sidebar only); R-7 also reads `GET /transition-days` but does not link here (`R07Matloub.tsx:28,37`).
- **Related screens:** R-6, R-7.
- **Extra finding:** the `rule` param is accepted by the hook type but **never sent** on the query string (`rostering.ts:1486-1490`); rule filtering is client-side over the loaded page only, so a rule-specific count is the page count, not a server total (`R11:70-72`).
- **Doc-vs-code conflicts:** none material (`screens.md:91`, `screens-ar.md:91`).
- **Open points:** is server-side rule filtering planned? — L2 §8.7.

### R-12 / PD-579 (temporary coverage exceptions) — ABSENT in this commit
- R-12 is **not** in `app/src/nav/screens.ts` (registry ends at R-11, `:121`); not in `docs/screens.md` (ends R-11, `:91`), `docs/screens-ar.md` (`:91`), or PRD §6.3 (`:2130-2140`).
- `grep "PD-579"` over `api app docs packages` returns no matches in this tree; grep for `temporary coverage` / `غطاء مؤقت` / `coverage exception` finds nothing.
- The work exists on branch **`issues/coverage-exception`** (commits `b6f10c8d`, `40f9f27c`, `70fc8d14`, `4a05680e`, `567e76e9`, `19a3cc60`), none of which are ancestors of HEAD. Nearest reference in HEAD: `docs/phases/DECISIONS.md:871` reassigns PD-580 to cycle-backed assignments, and commit `4d9c978d` states "PD-579 is taken by the coverage-exception branch". **Conclusion: PD-579/R-12 is reserved but not present at `cc909cb0`.**

## Module T — Attendance (15 screens; the registry block header says "14" — see doc-vs-code)

> **Registry vs docs:** the block header at `app/src/nav/screens.ts:123` reads "T — Attendance (14)" but the block declares **15** T entries including T-15 (import templates) (L3 §1, §7 C1–C2). The per-screen tier is from L5 §2.

### T-1 — شبكة الدوام الشهرية (موظف × يوم) (Monthly attendance grid, employee × day)
- **Route / component / group:** `/attendance/monthly-grid` (`screens.ts:124`) · `app/src/pages/attendance/T01MonthlyGrid.tsx` · module/sidebar group `attendance` / «الكشوف» · device `dual`.
- **Open permission:** `attendance.attendance_record.manage` (`screens.ts:124`; `ScreenGate` checks it, `app/src/shell/ScreenGate.tsx:24-28`). No `alsoPermission`.
- **Write-action permissions (API differ):** the grid READ is `attendance.attendance_record.read` (`grid/grid.controller.ts:51-52`, `:60-61`); manual create/accept are `.manage` (`grid/manual-entry.controller.ts:52-53`, `:71-73`); adjust is `attendance.adjustment.create` (`manual-entry.controller.ts:61-62`); suggest is `.read` (`grid/paste.controller.ts:60-62`); paste preview is `.manage` (`paste.controller.ts:70-72`), paste apply requires `.manage` **or** `.adjustment.create` and re-checks per-row needs (`paste.controller.ts:81-96`).
- **Classification:** operational (monthly) · exception handling · review/setup-adjacent (paste, out-of-roster acceptance, classification totals).
- **Purpose (behaviour):** one department × one month grid, rows are **contracts** grouped by person, cells are days; every total, alert, lock and count arrives on the payload, never computed in the browser (`T01MonthlyGrid.tsx:79-100`; `packages/contracts/src/attendance/grid.ts:17-74`).
- **Persona(s):** `site_supervisor`/`site_manager`/`project_manager`/`department_head` (write); read-only roles hold the API `.read` but are locked out of this screen by the menu/gate (§7). `super_admin`.
- **Reads:** `GET /attendance/grid?department=&period=[&exceptions_only=true]` (`app/src/api/attendance.ts:167-181`); `GET /classification/summary?department=|contract=|site=&period=` (`app/src/api/classification.ts:147-168`, called `T01MonthlyGrid.tsx:454-457`); `GET /traces/{id}` via `useTrace` for «لماذا هذا الرقم؟» (`T01MonthlyGrid.tsx:301,314-321`); sites/departments catalogue (`site-department-scope.ts`); reason codes (`useReasonCatalogue.ts`).
- **Creates/modifies:** `POST /attendance/manual` — F2 create-from-to on a blank cell (`api/attendance.ts:295-308`; server `manual-entry.controller.ts:53-59`). `PUT /attendance/{id}` — adjustment on an existing record, carrying `expected_version` (`api/attendance.ts:320-336`). `POST /attendance/{id}/accept-out-of-roster` — positive decision on an out-of-roster day (`api/attendance.ts:346-362`). `POST /attendance/suggest` — Ctrl+D suggestion; writes nothing (`api/attendance.ts:370-388`). `POST /attendance/paste` then `POST /attendance/paste/{diff_id}/apply` — Excel-style block paste, position-matched; first call writes nothing (`api/attendance.ts:395-424`; modal `T01/PasteConfirmModal.tsx`). Side effects: every write invalidates and refetches the grid (`api/attendance.ts:302-303,330-332,357-358,419-421`); the server records an `audit_event`, bumps `attendance_record.version`, recomputes payable, and synchronously reclassifies (write hook, `records/write-hooks.ts:5-25`).
- **Prerequisites (incl. empty/disabled texts):** a department must be selected — EmptyState «اختر قسماً» and «الشبكة تعرض قسماً واحداً في كل مرة — «كل الأقسام» لا خادم لها» (`T01MonthlyGrid.tsx:928-933`); `useGrid` disabled until a department id exists (`api/attendance.ts:177`). Contracts must exist and be attributed (else «لا توجد صفوف», `T01MonthlyGrid.tsx:943-944`). For F2 discretion adjustments a reason code in domain `attendance_correction` must exist (`T01MonthlyGrid.tsx:188`). Locked columns/cells read-only (`:260,273,491-492,963-971`); a fully closed month shows «الشهر مقفل» (`:914-918`).
- **Reached from:** sidebar («الكشوف»); direct URL; no in-app incoming links discovered from other attendance pages.
- **Leads to:** no `navigate()`/`<Link>` out (`T01MonthlyGrid.tsx` contains none); the trace opens in-page («لماذا هذا الرقم؟»).
- **Related screens:** T-2/T-3 (same data, per-day/week); T-4 (one person); T-8 (adjustment form); T-7 (alerts/queue items); B-5 (billing lines from classification).
- **Important actions (Arabic verbatim):** toolbar «دليل الرموز» (`:845-847`), «تصدير» (`:849-855`, toast-only, no server export), density «تلقائي/سطح مكتب/لمس» (`:125-129`); editor «إلغاء»/«حفظ» (`:1222-1223`); day panel «إغلاق» (`:1246`); keyboard F2 / Enter↓ / Tab→ / Esc / Ctrl+D (`:762-775,1220`).
- **States / lifecycle:** day tint from `ATTENDANCE_DAY_KINDS` (`enums.ts:165-174`), source underline from `SOURCE_FLAGS` (آلي/يدوي/مقترح/مرحّل, `enums.ts:157`), corner mark for non-grace adjustments (`grid.ts:148-156`), locked columns from `locked_days`, per-cell lock from signed sheet (`grid.ts:176-185`), out-of-roster third state (`grid.ts:186-199`), classification totals render «—» until classified (`T01MonthlyGrid.tsx:151-163`).
- **Doc-vs-code conflicts:** permission mismatch (see §7); T-7 queue-kind count referenced on this screen's payload lineage.
- **Open points:** `تصدير` has no API behind it (`T01MonthlyGrid.tsx:849-855`); the `matloub` column on the classification bar is intentionally null per `grid.ts:281-291`.

### T-2 — كشف الدوام اليومي للقسم (Daily department attendance sheet)
- **Route / component / group:** `/attendance/daily-sheet` (`screens.ts:125`) · `app/src/pages/attendance/T02DailySheet.tsx` · group «الكشوف» · device `touch`.
- **Open permission:** `attendance.attendance_record.manage` (`screens.ts:125`).
- **Write-action permissions:** API: same grid/manual/adjust codes as T-1 plus daily-sheet routes guarded `attendance.attendance_record.manage` OR `attendance.signed_sheet.read` for list/print, and `.manage` alone for sign (`api/src/surfaces/sync/daily-sheets.controller.ts:32-55`).
- **Classification:** operational (daily) · exception handling · approval (sign-off).
- **Purpose:** one department, one day; suggested fill pre-loaded; edit exceptions only; supervisor sign-off (`screens.ts:125`; page doc `T02DailySheet.tsx:41-79`).
- **Persona(s):** site supervisor (touch device); same write roles.
- **Reads:** `GET /attendance/grid` (department, that day's month), `GET /daily-sheets?department=&date=` (`T02DailySheet.tsx:151-162`), `POST /attendance/suggest` (`:217-221`).
- **Creates/modifies:** `POST /attendance/manual`, `PUT /attendance/{id}`, `POST /attendance/{id}/accept-out-of-roster`, `POST /daily-sheets/{id}/sign` (`T02DailySheet.tsx:383-410`; server `daily-sheets.controller.ts:47-56`).
- **Prerequisites (incl. empty/disabled texts):** department selected; the day's `daily_sheet` row must exist before signing — button disabled until known with hint «لا كشف لهذا اليوم بعد» (`T02DailySheet.tsx:417-425,472-473`); reason code required for a manual/adjust commit (`:350`); a signed sheet locks the day («الكشف موقَّع», `:564-568`). **Verifier-confirmed:** «لا كشف لهذا اليوم بعد» (`T02DailySheet.tsx:414,424`), «الكشف موقَّع» (`:565`).
- **Reached from:** sidebar; T-3 (weekly alternative).
- **Leads to:** no navigation out.
- **Related:** T-1, T-3, T-9 (the printed artifact), T-10 (offline equivalent).
- **Important actions (Arabic verbatim):** «اعتماد وتوقيع الكشف اليومي» (`:468-476`), modal «تراجع»/«تأكيد وتوقيع الكشف» (`:784-787`), row «قبول خارج الروستر» (`:699-707`), «تعديل / إضافة ملاحظة» (`:713`), day nav «اليوم السابق/التالي» (`:485-495`).
- **States:** sheet status «مفتوح/مقفل/لا كشف بعد» (`:534`); source badges `آلي/يدوي/مرحّل/مقترح/غير مسجل` (`:87-93`); blank ≠ zero footer (`:576-580`).
- **Doc-vs-code conflicts:** none specific.
- **Open:** sign-off does not lock through the offline channel here (T-10 handles offline).

### T-3 — كشف الدوام الأسبوعي للقسم (Weekly department attendance sheet)
- **Route / component / group:** `/attendance/weekly-sheet` (`screens.ts:126`) · `app/src/pages/attendance/T03WeeklySheet.tsx` · group «الكشوف» · device `touch`.
- **Open permission:** `attendance.attendance_record.manage` (`screens.ts:126`).
- **Write-action permissions:** API same grid/manual/adjust codes.
- **Classification:** operational (weekly) · exception handling.
- **Purpose:** the daily sheet over a week range (`screens.ts:126`; page doc `T03WeeklySheet.tsx:32-70`).
- **Reads:** `GET /attendance/grid` for the months the week spans (`T03WeeklySheet.tsx:148-153`).
- **Creates/modifies:** `PUT /attendance/{id}` / `POST /attendance/manual` only (`:237-295`). No suggest/paste/sign — explicitly by design (`:62-66`).
- **Prerequisites (incl. empty/disabled texts):** department selected; contracts; reason code; locked cells read-only (`:204-208,342,349`).
- **Reached from:** sidebar; T-2/T-1. **Leads to:** none.
- **Related:** T-2 (day), T-1 (month).
- **Important actions:** week nav «الأسبوع السابق/التالي» (`:404-411`); modal «إلغاء»/«تثبيت التعديل» (`:508-511`).
- **States:** footer notes signing is on T-2 not here (`:469-472`).
- **Open:** fixed start week `'2026-08-16'` default (`:120`).

### T-4 — شهر الموظف الواحد (One employee's month)
- **Route / component / group:** `/attendance/employee-month` (`screens.ts:127`) · `app/src/pages/attendance/T04EmployeeMonth.tsx` · group «الكشوف» · device `dual`.
- **Open permission:** `attendance.attendance_record.read` (`screens.ts:127`).
- **Write-action permissions:** none. API: `attendance.attendance_record.read` for `GET /attendance/person-month` (`grid/grid.controller.ts:60-62`); reads classification summary/person-day under `classification.run.execute` (`classification.controller.ts:141-166`); `classification.run.execute` gates the summary call.
- **Classification:** operational (monthly) · reporting/read-only.
- **Purpose:** one person across all his contracts, one strip per contract plus a combined person-day strip; **read-only** (`screens.ts:127`; page doc `T04EmployeeMonth.tsx:40-50`).
- **Persona(s):** supervisors, HR, payroll accountant, internal auditor (wide `.read`).
- **Reads:** `GET /attendance/person-month?person=&period=` (`api/attendance.ts:191-207`); `GET /classification/person-day?person=&period=` (`api/classification.ts:119-139`); `GET /classification/summary?contract=` (`T04EmployeeMonth.tsx:511`); sites/departments; reason codes.
- **Creates/modifies:** none (no write hook imported).
- **Prerequisites (incl. empty/disabled texts):** an employee must be chosen — «اختر موظفاً» (`T04EmployeeMonth.tsx:262-267`); classification detail needs `classification.run.execute` else «لا تملك صلاحية عرض تفاصيل التصنيف.» (`:517-520`); closed month shows «الشهر مقفل» (`:299-303`).
- **Reached from:** sidebar; home/person lookups (`usePersonByJobNumber`). **Leads to:** none.
- **Related:** T-1, T-2, E-2 (employee file), P-4 (payslip).
- **Important actions:** employee picker, MonthPicker, density; day cells open an in-page Drawer (`:357,439`); classification coverage callout with «صنِّف الآن»/«أعد التصنيف» (`ClassificationCoverageCallout.tsx:141,170`).
- **States/exposes attendance policies (G-21):** day facts (present/absent/pending/rest/public_holiday/leave/exempt/not_rostered/not_employed/upcoming/not_assessed) and lateness counts are shown on T-4 only; the grid T-1 is not wired for them (`facts/day-facts.ts`; `docs/end-user-training/gaps.html:244`; `T04EmployeeMonth.tsx:94,146-169`). Month totals include أيام مسجَّلة/صفرية/خارج الروستر/بانتظار قبول/معدَّلة (`:485-489`).
- **Open:** person strip vs per-contract strip semantics; `not_assessed` explicitly «بلا سياسة غياب» (`:164`).

### T-5 — وحدة استيراد البصمة (Fingerprint import console)
- **Route / component / group:** `/attendance/import` (`screens.ts:128`) · `app/src/pages/attendance/T05ImportConsole.tsx` · group «البصمة والتنظيف» · device `desktop`.
- **Open permission:** `attendance.import.run` (`screens.ts:128`). API: `attendance.import.run` for `/imports*` and `/import-previews*` (`ingestion/imports.controller.ts:58,73,98,110,122`; `import-previews.controller.ts:31,53`); template read is a separate `attendance.import_template.read` for the button (`T05ImportConsole.tsx:160`).
- **Classification:** operational (ingestion) · setup/configuration (template) · review.
- **Purpose:** batch list, source, declared window, row counts, quarantined, cleaning report, rerun (`screens.ts:128`; page doc `T05ImportConsole.tsx:42-56`).
- **Persona(s):** `project_manager`/`site_manager` (manage); `internal_auditor` (template read only). `site_supervisor` denied (`matrix.ts:1722-1727`).
- **Reads:** `GET /imports?site=&device=&status=&source_kind=&from=&to=&page=&limit=` (`api/imports.ts:101-143`); `GET /imports/{id}/cleaning-report` polled every 2s until terminal (`api/imports.ts:154-176`; PD-292); `GET /import-templates`, `GET /devices`, `GET /sites`.
- **Creates/modifies:** upload path is **preview-then-confirm**, not a direct multipart upload: `POST /import-previews` with `{file, template_id, device_id?, site_id?}` (`api/import-templates.ts:148-157`) then `POST /import-previews/{id}/confirm` (`:159-167`). The confirm calls the same `importService.upload(...)` with the template version (`import-template.service.ts:619-664`). `POST /imports/{id}/rerun` with mandatory reason (`T05ImportConsole.tsx:333-350`; `api/imports.ts:207-222`). `useUploadImport` (`POST /imports`) is defined (`api/imports.ts:193-204`) but **not used by T-5** (grep: only definition in `app/src`).
- **Prerequisites (incl. empty/disabled texts):** at least one active import template (system templates seeded by `api/db/migrations/0320:141-181`: BioTime export `.xlsx` sheet `Transaction`, FILO export `.xls` sheet `First In Last Out`, BioTime CSV); an active device for device formats or a site for csv_upload; the file itself.
- **Reached from:** sidebar; T-7 (unknown badge/queue links route here); T-15.
- **Leads to:** `navigate('/attendance/import-templates')` (`T05ImportConsole.tsx:428`); `navigate('/attendance/punch-inspector')` (`:429`); `<Link to="/employee/id-mapping?...">` «ربط البطاقة بموظف» (`:395-406`); an `<a href={'/attendance/review-queues?item='...}>` for a quarantined punch (`:383-388`) — **dead route, see §6**.
- **Related:** T-15 (templates), T-6 (punches), E-4 (badge mapping), T-7 (queues).
- **Important actions (Arabic verbatim):** «رفع ملف» (`:430`), modal «إلغاء»/«معاينة» (`:551`) then «تأكيد وبدء الاستيراد» (`:595`); «إعادة تشغيل الدفعة» with reason (`:490,623-626`); «تنزيل تقرير التنظيف» toast-only (`:489`); «إدارة قوالب الاستيراد» (`:428`); «فاحص البصمات» (`:429`).
- **States:** batch status `received/parsing/cleaning/completed/completed_with_warnings/failed/superseded` (`T05ImportConsole.tsx:74-82`); tabs «الصفوف المحجوزة»/«الصفوف المُصلحة»/«التكرارات المطوية» (`:123-127`); classification status per batch (`:139-152`).
- **Open:** the `<a href>` deep-link is broken (§6); `useUploadImport` unused.
- **Exception branch (with V-L3-1 applied):** an unknown device serial fails the **whole batch** `failed` **only for non-FILO sources** (e.g. `biotime_export`) — `import.service.ts:1730-1758` runs inside `if (ctx.sourceKind !== 'filo_xls')`, so `filo_xls` is guarded out; FILO instead **requires a registered `device_id`** and substitutes that device's serial for the rows (`import.service.ts:1702-1709`; `effectiveSerialOf` `:1724-1725`). Any statement that FILO imports fail on an unknown serial is therefore **rewritten**: FILO resolves its device/site through the required registered device, not through a per-row serial check. (Verifier V-L3-1; L3 W1 originally stated «unknown device serial → whole batch failed (`:1730-1758`)» without the FILO exclusion.)

### T-15 — إدارة قوالب الاستيراد (Import template management)
- **Route / component / group:** `/attendance/import-templates` (`screens.ts:129`) · `app/src/pages/attendance/T15ImportTemplates.tsx` · group «البصمة والتنظيف» · device `desktop`.
- **Open permission:** sidebar `attendance.import_template.read` (`screens.ts:129`).
- **Write-action permissions:** API: read routes `attendance.import_template.read`; create/update/archive/inspect `attendance.import_template.manage` (`ingestion/import-templates.controller.ts:45,64,74,87,102,117`).
- **Classification:** setup/configuration (master data).
- **Purpose:** system and custom templates, versions, visual mapping, download sample files (`screens.ts:129`).
- **Persona(s):** `project_manager`/`site_manager` manage; `internal_auditor` read.
- **Reads:** `GET /import-templates[?include_archived=]`, `GET /import-templates/{id}`, `GET /import-templates/{id}/sample` (`api/import-templates.ts:42-106`).
- **Creates/modifies:** `POST /import-templates` (new template; creates v1), `PATCH /import-templates/{id}` (new version), `POST /import-templates/{id}/archive` (reason hardcoded), `POST /import-templates/inspect-sample` (multipart) (`api/import-templates.ts:57-135`; controller cited above).
- **Prerequisites (incl. empty/disabled texts):** `attendance.import_template.manage` to create/edit/archive (`T15ImportTemplates.tsx:222,387`); system templates are immutable/never editable/archivable (badges «نظامي»/«مخصص», `:366`; service throws on system edit `import-template.service.ts:423,506`).
- **Reached from:** sidebar; T-5 button. **Leads to:** none.
- **Related:** T-5 (consumes templates).
- **Important actions (Arabic verbatim):** «قالب جديد» (`:387`), «تنزيل نموذج» (`:375`), «تعديل» (`:376`), «أرشفة» (`:377`), editor modal «حفظ القالب» (`:406`), «إضافة ربط»/«إضافة قيمة حالة» (`:453,467`), sample inspect file input (`:436`). Validation errors list `:170-188`.
- **States:** status «نشط/مؤرشف» (`:367`); edit issues a new version «الحفظ ينشئ إصداراً جديداً» (`:409`).
- **Open:** no reader-mode selector in the UI (`reader_mode` only used as a fallback label, `:205-214`); archive reason hardcoded (`:353`).

### T-6 — فاحص البصمات (Punch inspector)
- **Route / component / group:** `/attendance/punch-inspector` (`screens.ts:130`) · `app/src/pages/attendance/T06PunchInspector.tsx` · group «البصمة والتنظيف» · device `desktop`.
- **Open permission:** `attendance.punch.manage` (`screens.ts:130`).
- **Write-action permissions:** API: all three punch routes `attendance.punch.manage` (`ingestion/punches.controller.ts:29,41,62`).
- **Classification:** exception handling · review · operational (repair).
- **Purpose:** raw punches for a person-day, pairing decisions, exact seconds, the repair applied and by whom (`screens.ts:130`; page doc `T06PunchInspector.tsx:25-40`).
- **Persona(s):** `site_supervisor`/`site_manager`/`project_manager` (site-local evidence); `department_head` denied (`matrix.ts:1713-1717`).
- **Reads:** `GET /punches?person=&date=&include_cleaned=true` (`api/punches.ts`; `T06PunchInspector.tsx:190-201`), `GET /punches/unresolved?period=` (`:201-202`), `GET /persons` search (`:187-188`), reason codes.
- **Creates/modifies:** `POST /punches/pair` — writes a `punch_pair` with pairing_method `manual_pair` and a `cleaning_action`, with a **mandatory reason code** (`T06PunchInspector.tsx:146-171,382`; server `punches.controller.ts:41-58`; contract `packages/contracts/src/attendance/punch.ts:842-920`). It writes no attendance record/classification itself (see design gap below).
- **Prerequisites (incl. empty/disabled texts):** person and date selected; reason codes in scope (`:150,382`); note `include_cleaned=true` always (`:35-37`).
- **Reached from:** sidebar; T-5 button. **Leads to:** none.
- **Related:** T-7 (unpaired/orphan queue kinds), T-8, E-4.
- **Important actions (Arabic verbatim):** «تنفيذ الاقتران اليدوي» (`:382`), «لماذا هذا الاقتران؟» trace (`:343-345`), unresolved list paging.
- **States/evidence:** `PUNCH_STATE_LABEL` دخول/خروج (`:53`), `CLEANING_STATE_LABEL` معتمدة/مطوية/مستبعدة (`:57-61`), `PAIRING_METHOD_LABEL` (`:74-83`), `PAIR_CONFIDENCE_LABEL` (`:84-88`).
- **Doc-vs-code / known gap:** the contract documents that a repair with exactly one real event has no valid method (`punch.ts:879-886`), and that a manual pair writes no attribution/record until a later import rerun (from the branch design doc; in this commit `POST /punches/pair` is the only punch write route).
- **Open:** the manual-pair path does not accept a typed `out_at` in the screen (only existing punches).

### T-7 — إجراءات تحت التحقق (Review queue)
- **Route / component / group:** `/attendance/queues` (`screens.ts:131`) · `app/src/pages/attendance/T07ReviewQueues.tsx` · group «البصمة والتنظيف» · device `dual`.
- **Open permission:** `attendance.queue.manage` (`screens.ts:131`).
- **Write-action permissions:** API: one queue code, no `.read` — all six routes `attendance.queue.manage` (`queues/queue.controller.ts:50,62,71,83,97,112`).
- **Classification:** exception handling · review · approval-adjacent.
- **Purpose:** twenty-nine queue kinds with due dates, escalation, assignee, per-kind admissible resolutions (`screens.ts:131`; `enums.ts:216-249`; page doc `T07ReviewQueues.tsx:53-73`).
- **Persona(s):** `site_supervisor`/`site_manager`/`project_manager`/`department_head`; `hr`/`payroll_accountant` denied (`matrix.ts:1745-1750`).
- **Reads:** `GET /review-queue?kind=&age=&overdue=&blocks_close=&assigned=&site=&department=&page=&limit=` (`api/queues.ts`), `GET /review-queue/{id}` (detail + `admissible_resolutions`), users catalogue for assignment.
- **Creates/modifies:** `POST /review-queue/{id}/assign|defer|escalate|resolve` (`api/queues.ts:227-302`). Defer requires both `until` and reason (`T07ReviewQueues.tsx:748-771`); resolve requires a per-kind admissible `resolution_kind` and its `resolution_ref` (`queue.ts:641-700`); midnight/PH decisions route to `POST /classification/midnight-ph/{item}/decide` via the `MidnightPhChoice` payload (`queue-payloads/MidnightPhChoice.tsx:240-248`).
- **Prerequisites (incl. empty/disabled texts):** catalogue (users/reasons) loaded before actions enable (`:674,676-681`); the item must be open and the period unlocked — a closed month disables resolve/defer/escalate and shows «الشهر مقفل — التصحيح عبر الفروقات» (`:622,647-650,695,703,709`). **Verifier-confirmed:** T-7 closed-month callout `T07…:648`.
- **Reached from:** sidebar; T-1 alerts (person-day badges link to T-7 per contract `grid.ts:344-357`); T-5 quarantined links (broken route, §6); T-13 «فتح في الطابور» (`T13RosterMismatch.tsx:125`).
- **Leads to:** `/employee/id-mapping` (`:605`), `/attendance/import` (`:607`), `/payroll/payslip?person_id=&period=` for `negative_net` (`:131-141,659`), `/admin/ot-authorisations` from `UnauthorisedOvertime` (`queue-payloads/UnauthorisedOvertime.tsx:33,158`).
- **Related:** T-5, T-6, A-17, E-4, P-4, A-19.
- **Important actions (Arabic verbatim):** rail kind filters + «يحجب إقفال الشهر» aggregate (`:427-465`), resolve buttons from `admissible_resolutions` (`:688-702`), «تأجيل مع سبب» (`:703`), «تصعيد» (`:704-713`), inline ref form (`:716-724`), candidate pick for midnight/PH (`:618-637`).
- **States:** status open/deferred/escalated/resolved; overdue badge; `detector_shipped=false` kinds greyed «لم يُشحن الكاشف بعد» (`:439-447`); «لا توجد قاعدة» when no `queue_sla` rule (`:462-463,562`); `period_closed` read-only (`:430`).
- **Doc-vs-code conflicts:** the screen registry summary says «عشرون نوع طابور» (`screens.ts:131`) and `docs/phases/phase-3-attendance/gate.md:162` says twenty, but the contract now has **29** kinds (`enums.ts:216-249`). The KPI wording is stale. `docs/screens.md:105` lists 17 kinds.
- **Open:** `unassigned` filter has no URL parameter (`queue.ts:572-574`).

### T-8 — إدخال التعديلات والتجاوزات (Adjustments and overrides entry)
- **Route / component / group:** `/attendance/adjustments` (`screens.ts:132`) · `app/src/pages/attendance/T08Adjustments.tsx` · group «التعديلات والتوقيع» · device `touch`.
- **Open permission:** `attendance.adjustment.create` (`screens.ts:132`).
- **Write-action permissions:** API: `PUT /attendance/{id}` is `attendance.adjustment.create` (`manual-entry.controller.ts:61-62`).
- **Classification:** exception handling · operational (correction).
- **Purpose:** from-to correction, reason code, note, ceiling check, actor (`screens.ts:132`; page doc `T08Adjustments.tsx:34-62`).
- **Persona(s):** `site_manager`/`project_manager`/`department_head`; **`site_supervisor` deliberately denied** — segregation from the capture role (`matrix.ts:1704-1709`).
- **Reads:** `GET /attendance/grid` for the department/period to resolve the record + version (`T08Adjustments.tsx:113,251-253`); sites/departments; reason codes.
- **Creates/modifies:** `PUT /attendance/{id}` (`T08Adjustments.tsx:130,346-353`). The server refuses a `discretion` above BR-16's ceiling without an approved override with 422 `DiscretionCeilingExceededDetails` (`packages/contracts/src/attendance/record.ts:424-543`).
- **Prerequisites (incl. empty/disabled texts):** an existing record on the day — «لا سجل لهذا اليوم — أدخله من T-1/T-2» (`T08Adjustments.tsx:319-321,349`); a non-null `version` (`:168-169`); reason code (mandatory, and a note when `discretion`/`requires_note`) (`:135-138,263,350`).
- **Reached from:** sidebar; natural predecessor T-1/T-2. **Leads to:** none.
- **Related:** T-1, T-2, T-6, A-17.
- **Important actions (Arabic verbatim):** «حفظ التعديل المسبَّب» (`:346-353`), «مسح» (`:354`).
- **States:** adjustment kinds تصحيح/تقدير (BR-16)/إصلاح — `grace` excluded (`api/attendance.ts:103-110`); ceiling badges «فوق السقف»/«ضمن السقف» (`:232`).
- **Open:** no `GET /attendance/{id}`; the log shows only the last successful write in-session (`T08Adjustments.tsx:377`).

### T-9 — الكشف اليومي الموقَّع (Signed daily sheet, print)
- **Route / component / group:** `/attendance/signed-sheet` (`screens.ts:133`) · `app/src/pages/attendance/T09SignedSheet.tsx` · group «التعديلات والتوقيع» · device `touch`.
- **Open permission:** `attendance.signed_sheet.read` (`screens.ts:133`).
- **Write-action permissions:** API: list/print under `attendance.attendance_record.manage` OR `attendance.signed_sheet.read` (`daily-sheets.controller.ts:32,41`).
- **Classification:** reporting/read-only · approval artifact.
- **Purpose:** generated per client template, both-party signature blocks (`screens.ts:133`; page doc `T09SignedSheet.tsx:26-49`).
- **Persona(s):** any role with `signed_sheet.read` (wide operational + auditor); the client's own view is phase-6 `portals.*` (`matrix.ts:1799-1804`).
- **Reads:** `GET /daily-sheets?date=` (`api/sheets.ts:92-124`), `GET /daily-sheets/{id}/print` (`:136-148`).
- **Creates/modifies:** none — the only action is `window.print()` (`T09SignedSheet.tsx:196`).
- **Prerequisites (incl. empty/disabled texts):** a `daily_sheet` must exist for a department on the date — «لا كشف لهذا اليوم» (`:239-243`); sheet picker disabled when none (`:212`).
- **Reached from:** sidebar; T-2 (the signing act) is the predecessor. **Leads to:** none.
- **Related:** T-2, C-1 (client portal daily).
- **Important actions:** «طباعة» (`:196`).
- **States:** supervisor/client signature chips «موقَّع/بانتظار» (`:262-263`); status «مفتوح/موقَّع من المشرف/موقَّع من العميل/مقفل» (`:55-60`).
- **Open:** client signature block is always pending in phase 3 (`sync.ts:946-950`); PDF rendering is phase 8.

### T-10 — الالتقاط دون اتصال (Offline capture)
- **Route / component / group:** `/attendance/offline-capture` (`screens.ts:134`) · `app/src/pages/attendance/T10OfflineCapture.tsx` · group «الميدان والمزامنة» · device `touch`.
- **Open permission:** `attendance.attendance_record.manage` (`screens.ts:134`).
- **Write-action permissions:** API: `GET /sync/reference-data` and `POST /sync/outbox` accept `.manage` OR `attendance.sync_status.read` / `.adjustment.create` (`sync.controller.ts:64,82`).
- **Classification:** operational (field/offline) · exception handling.
- **Purpose:** supervisor's tablet surface at a no-signal site; suggested fill, exception edit, sign — full offline (`screens.ts:134`; page doc `T10OfflineCapture.tsx:40-63`).
- **Persona(s):** `site_supervisor` (the Shidiya case).
- **Reads:** `GET /sync/reference-data?site=&department=&covers_days=&device_client_id=&label=` (`api/sync.ts:87-112`); renders from Dexie cache + outbox, never seed data (`:42-44`).
- **Creates/modifies:** writes the PWA outbox only (`buildCaptureCommands` + `enqueueCommands`, `:323-335`); sign-off does **not** POST. Replay later posts `POST /sync/outbox` (`T11SyncStatus.tsx:236-254`; `sync.controller.ts:82-101`).
- **Prerequisites (incl. empty/disabled texts):** a cached reference slice — «لا شريحة مخزَّنة … زامن قبل التوجه إلى الموقع (T-11)» (`:566-570,586`); a device site; valid row values.
- **Reached from:** sidebar; navigation is textual references to T-11 (no actual links). **Leads to:** none (references T-11).
- **Related:** T-2, T-11, T-9.
- **Important actions (Arabic verbatim):** «تحديث الشريحة» (`:482-485`), «غياب» (`:435-438`), «استعادة» (`:440-444`), «توقيع واعتماد كشف اليوم» → modal «تراجع»/«توقيع وإضافة للصادر» (`:590-592,636-637`).
- **States:** stale slice degrades the fill but capture still works («شريحة الروستر المخزَّنة قديمة», `:522-524`); offline/online callouts (`:493-498`); locked pending sign-off (`:543,582`).
- **Open:** the outbox is replayed from T-11 or automatically; no reason collection for typed rows in this commit (the manual-attendance programme would change this — absent, §7).

### T-11 — حالة المزامنة والبيانات المرجعية (Sync status and reference data)
- **Route / component / group:** `/attendance/sync-status` (`screens.ts:135`) · `app/src/pages/attendance/T11SyncStatus.tsx` · group «الميدان والمزامنة» · device `touch`.
- **Open permission:** `attendance.sync_status.read` (`screens.ts:135`).
- **Write-action permissions:** API: `GET /sync/status` `attendance.sync_status.read`; slice `.manage` OR `.sync_status.read`; outbox `.manage` OR `.adjustment.create` (`sync.controller.ts:64,73,82`).
- **Classification:** operational (field/sync) · exception handling (sync conflicts).
- **Purpose:** outbox depth, last successful sync, reference-slice age, conflicts awaiting review (`screens.ts:135`; page doc `T11SyncStatus.tsx:26-66`).
- **Persona(s):** `site_supervisor`/`site_manager`/`project_manager`; `internal_auditor` read.
- **Reads:** `GET /sync/status?device_client_id=&since=` (`api/sync.ts`), `GET /sync/reference-data`, `GET /sites`.
- **Creates/modifies:** `POST /sync/outbox` replay (`T11SyncStatus.tsx:236-254`; server `sync.controller.ts:82-101`); `POST /review-queue/{id}/resolve` for a `sync_conflict` with `server_version_kept`/`offline_version_applied` (`T11SyncStatus.tsx:266-269,625-632`); local `storeSlice`. **Correction to the branch design doc:** the buttons «اعتماد المحلي»/«اعتماد الخادم» are NOT local-state-only in this commit — they call `POST /review-queue/{id}/resolve` (`T11SyncStatus.tsx:266-269`; the page header at `:50-54` states the decision is routed to the queue).
- **Prerequisites (incl. empty/disabled texts):** the site picker must load (`:345-352`); refresh refuses until a device row is read (`:257-258`).
- **Reached from:** sidebar; textual references from T-10. **Leads to:** none.
- **Related:** T-10, T-7, A-15.
- **Important actions (Arabic verbatim):** «مزامنة الآن» (`:369-372`), «تحديث البيانات المرجعية» (`:256-264,428-432`), conflict decisions (`:625-632`).
- **States:** stale/warning/fresh badges «قديم — {N}ي/يقترب من السقف/حديث» (`:500`); «بانتظار القرار» (`:599`); slice age.
- **Open:** T-11 hard-codes the fallback but reads the effective window from the response (`sync.ts:76-78`).

### T-12 — صحة الأجهزة (Device health)
- **Route / component / group:** `/attendance/device-health` (`screens.ts:136`) · `app/src/pages/attendance/T12DeviceHealth.tsx` · group «الميدان والمزامنة» · device `desktop`.
- **Open permission:** `attendance.device_health.read` (`screens.ts:136`).
- **Write-action permissions:** API: `GET /devices/health` `attendance.device_health.read` (`devices.controller.ts:90-96`); `GET /devices/alert-rules` either `.device.manage` or `.device_health.read`; `PUT /devices/alert-rules` and `POST /devices/{id}/pull` `attendance.device.manage` (`:126,134,80`).
- **Classification:** operational (monitoring) · setup (alert rules).
- **Purpose:** last successful pull, punches in 24h, failures, silence alerts (`screens.ts:136`; page doc `T12DeviceHealth.tsx:18-43`).
- **Persona(s):** `site_supervisor`/`site_manager`/`project_manager`.
- **Reads:** `GET /devices/health?site=&status=&breaching_only=` (`api/devices.ts`), `GET /devices/alert-rules`, `GET /sites`.
- **Creates/modifies:** `POST /devices/{id}/pull` (`T12DeviceHealth.tsx:148-159,394-396`). Alert-rule edits and «إعلام الآن»/«تفعيل تنبيه الآن»/«حفظ القواعد»/«إضافة قاعدة» are **local-only toasts** in this commit (`:139-146,162-167,320-321,336,397`) — the collection PUT exists server-side (`devices.controller.ts:134-141`) but T-12 does not call it.
- **Prerequisites (incl. empty/disabled texts):** devices enrolled (`GET /devices` etc.); a device with `connection='pull'` for the pull button; a resolving `device_alert_rule` for breach computation (`device.ts:464-480`).
- **Reached from:** sidebar. **Leads to:** none (drill-down is in-page Drawer).
- **Related:** A-15, T-5 (device picker), T-11.
- **Important actions (Arabic verbatim):** «سحب الآن» (`:394-396`), «التفاصيل» (`:254,344`), «إعلام الآن»/«تفعيل تنبيه الآن» local (`:253,397`).
- **States:** «سليم/تحذير/صامت/بانتظار بيانات الدخول/لم يُسحب بعد» (`:31-51`); breach banner «{N} جهاز تجاوز حد الصمت» (`:236`).
- **Doc-vs-code / open:** alert-rule editing is local-only on T-12 (the editable home is A-15); «إعلام الآن» is local-only.

### T-13 — تعارض الروستر مع الدوام (Roster mismatch, three-way)
- **Route / component / group:** `/attendance/roster-mismatch` (`screens.ts:137`) · `app/src/pages/attendance/T13RosterMismatch.tsx` · group «الميدان والمزامنة» · device `desktop`.
- **Open permission:** `attendance.roster_mismatch.read` (`screens.ts:137`).
- **Write-action permissions:** API: `GET /attendance/mismatch` `attendance.roster_mismatch.read` (`grid/comparison.controller.ts:58-65`).
- **Classification:** reporting/read-only · review.
- **Purpose:** assigned pattern · client-declared roster · actual fingerprints, with a configurable tolerance (`screens.ts:137`; page doc `T13RosterMismatch.tsx:21-30`).
- **Persona(s):** wide read (all operational + auditor).
- **Reads:** `GET /attendance/mismatch?period=&site=&department=&person=&contract=&tolerance_seconds=&mismatch_only=` (`api/attendance.ts:224-251`); sites/departments.
- **Creates/modifies:** none — pure read (`comparison.controller.ts:52-54`).
- **Prerequisites (incl. empty/disabled texts):** a period; site then department (department disabled until a site is chosen, `T13RosterMismatch.tsx:172`); tolerance defaults to each row's resolved `grace_policy.roster_mismatch_tolerance_hours` (`grid.ts:731-735`).
- **Reached from:** sidebar. **Leads to:** `Link to="/attendance/queues"` «فتح في الطابور» (`T13RosterMismatch.tsx:125`).
- **Related:** T-14 (T-13's subject at day granularity, same permission), R-10, R-9.
- **Important actions (Arabic verbatim):** «العودة إلى القاعدة» (`:183`), tolerance slider 0–48h (`:177-185`), «التعارضات فقط» (`:186`).
- **States:** verdict «تعارض/متوافق» (`:116`), «عمل بيوم راحة» (`:118`), «لم يُصرَّح» (`:109`).
- **Open:** the detector runs off-request after imports (`import.service.ts:1991`).

### T-14 — الروستر مقابل الفعلي (Roster vs actual)
- **Route / component / group:** `/attendance/roster-vs-actual` (`screens.ts:138`) · `app/src/pages/attendance/T14RosterVsActual.tsx` · group «الميدان والمزامنة» · device `desktop`.
- **Open permission:** `attendance.roster_mismatch.read` (`screens.ts:138`).
- **Write-action permissions:** API: same code (`comparison.controller.ts:67-80`).
- **Classification:** reporting/read-only · review.
- **Purpose:** two levels — department (every contract, roster vs actual by day) and employee (one person, two facing rows per contract) (`screens.ts:138`; page doc `T14RosterVsActual.tsx:27-41`).
- **Reads:** `GET /attendance/roster-vs-actual?period=&department=|&person=[&deviations_only=true]` (`api/attendance.ts:262-284`).
- **Creates/modifies:** none.
- **Prerequisites (incl. empty/disabled texts):** exactly one of department/person — «اختر قسماً أو موظفاً» (`T14RosterVsActual.tsx:275-279`; schema `grid.ts:868-891`); site-before-department gating (`:225`).
- **Reached from:** sidebar. **Leads to:** none.
- **Related:** T-13 (month contract-level), T-1, R-7.
- **Important actions (Arabic verbatim):** level Segmented «مستوى القسم/مستوى الموظف» (`:203-212`), «الانحرافات فقط» (`:254`).
- **Open:** tolerance is the applied band, no slider here (`T14RosterVsActual.tsx:296`).

## Module P — Payroll (13 screens)

> Every P screen's *engine* is additionally exercised by the corpus gate against real workbooks; the corpus proves computation, the screen proof is the separate evidence tier (L5 §2). Notation for this module: a foreign-entity or missing id is a 404, never a 403 (PD-191), in every payroll/disbursement/billing controller; every non-GET from `app/src/api/*` carries an `Idempotency-Key` (`app/src/api/client.ts`) (L4 §2).

### P-1 — لوحة الدورة الشهرية (Monthly cycle dashboard)
- **Route / component / group:** `/payroll/cycle-dashboard` · `app/src/pages/payroll/P01CycleDashboard.tsx` · payroll / «الدورة والاحتساب» (`screens.ts:141`).
- **Open permission:** `payroll.period.read` (`screens.ts:141`). No `alsoPermission`.
- **Write-action permissions:** none; read-only.
- **Classification:** reporting/read-only + navigation hub (operational monthly).
- **Purpose:** the department × month matrix with close state, blocking counts by kind+owner, SLA breaches, and the target-day alert (never a lock).
- **Persona(s):** HR/payroll accountant/governing side/auditor (`payroll.period.read` holders: super_admin, project_manager, site_manager, department_head, hr, payroll_accountant, internal_auditor — `matrix.ts:1906-1911`).
- **Reads:** `GET /payroll/periods?site=&from=&to=` via `usePayrollPeriods` (`P01CycleDashboard.tsx:103-110`; `app/src/api/payroll.ts:173-200`; controller `payroll-period.controller.ts:93-100`); one `GET /approvals/stats` (`useApprovalStats`, `P01CycleDashboard.tsx:144`); `GET /sites`, `GET /departments` for names (`:92-96`).
- **Creates/modifies:** none.
- **Prerequisites (incl. empty/disabled texts):** served matrix; empty state «لا خلايا في هذا النطاق» with hint «…القراءة لا تُنشئ صف فترة.» (`:391-398`). `earliest_year_month` floors the navigable window (`:98-126`).
- **Reached from:** sidebar; no inbound Link to this path. Natural previous step: none (entry point).
- **Leads to:** each blocking count links to **T-7** `/attendance/queues?kind=` (`:80-83,244-255`). Drawer names next steps P-2/P-11 (`:571-575`). No `navigate()` calls.
- **Related screens:** P-2, P-11, T-7, A-19.
- **Important actions (Arabic verbatim):** month-window prev/next (`TESTIDS.p1.prevMonths`/`nextMonths`), site filter, «الأقسام المتأخرة» checkbox, row click opens the drawer, blocking links to T-7. Status legend always visible (`:330-337`).
- **States / lifecycle:** `open` «مفتوح» (tone red), `proposed` «مقترح للإقفال» (amber), `closed` «مقفل» (emerald), `reopened` «معاد فتحه» (purple) with hints (`:61-78`). Alert is `days_late`.
- **Doc-vs-code:** `docs/screens-ar.md:128` titles it «لوحة دورات الرواتب والإغلاق», code «لوحة الدورة الشهرية».
- **Open:** SLA/blocking-queue cells render «—» (not 0) for a department the stats read did not return (`:144-148,211-233`).

### P-2 — تشغيل الرواتب (Payroll run)
- **Route / component / group:** `/payroll/run` · `app/src/pages/payroll/P02PayrollRun.tsx` · payroll / «الدورة والاحتساب» (`screens.ts:142`).
- **Open permission:** `payroll.run.compute` (`screens.ts:142`) — **the sidebar gate IS a write permission.**
- **Write-action permissions:** API guards: `POST /payroll/runs` = `payroll.run.compute`; `POST /payroll/runs/{id}/freeze` = existing `payroll.run.freeze` grant; `GET /payroll/runs*`, `GET /payroll/runs/{id}/diff/{b}`, payslip reads = `payroll.run.read` / `payroll.payslip.read` (`payroll-run.controller.ts`). Classification override additionally needs `payroll.run.override_classification`.
- **Classification:** operational (monthly) + exception handling (halt list, classification override, negative-net decision).
- **Purpose:** pick department × month (or a free-date cycle) + version kind, start the run, poll progress, read results and the halt list, and record a negative-net decision.
- **Persona(s):** payroll accountant + super_admin for compute; read is broader.
- **Reads:** `GET /payroll/periods` (`P02PayrollRun.tsx:256`), `GET /payroll/runs`, `GET /payroll/runs/{id}`, `GET /payroll/runs/{id}/payslips?halted=` (`:292-298`), `GET /pay-cycles`, `GET /pay-cycles/{id}/halves` (`:277,295`), `GET /reason-codes?domain=payroll`, `GET /persons`, `GET /sites`, `GET /departments`.
- **Creates/modifies:** `POST /payroll/runs` (`useStartPayrollRun`); overrides via the negative-net dialog; P-2 explicitly freezes the latest completed payment run through a reasoned confirmation dialog (`useFreezePayrollRun`, `app/src/api/payroll.ts`, `P02PayrollRun.tsx`). This locks the run version while the month remains open; P-12 and P-10 follow before P-11.
- **Prerequisites (incl. empty/disabled texts):** a period/month + complete classification (else the red callout «تعذّر بدء التشغيل» / «لا يمكن احتساب الرواتب: تصنيف أيام الدوام غير مكتمل» with up to 200 gap rows, `:644-687`). Override modal «احتساب رغم نقص التصنيف» requires a reason code or a ≥3-char note (`:596-642,252-255`). Blocked month shows «الشهر مُقفل …» / «الشهر مقترح للإقفال …» (`:581-593`).
- **Reached from:** P-1 drawer prose; P-11 blocker rows link to `/payroll/run` (`P11Close.tsx:340,728`).
- **Leads to:** T-7 queue links from halt rows (`:449-463`), «افتح جاهزية التصنيف» → `/payroll/close?department=&period=` (`:348-350,662-666`).
- **Related screens:** P-1, P-3, P-4, P-11, P-12, T-7.
- **Important actions (Arabic verbatim):** «احتساب الرواتب» (start), month control, version-kind control (`تدقيق` audit / `ما بعد التدقيق` post_audit / `الصرف` payment — `app/src/api/payroll.ts:96-100`), department×month picker incl. free-date cycles, «سجّل القرار» for a negative-net halt, classification override modal.
- **States / lifecycle:** run statuses `queued/running/completed/failed/halted/frozen` (`PAYROLL_RUN_STATUS_LABEL_AR`); slip statuses `computed/halted/approved/settled/held/suspended` (`:82-89`); 11 halt reasons with a legend explaining why the system halts rather than estimates (`:96-160`).
- **Doc-vs-code:** none material.
- **Open:** P-2's own title row is gated on the compute permission, so a reader without compute cannot see the run results page at all (though `payroll.run.read` can read via API); P-3 is the read screen.

### P-3 — مقارنة الإصدارات (Version comparison / diff)
- **Route / component / group:** `/payroll/version-diff` · `app/src/pages/payroll/P03VersionDiff.tsx` · payroll / «الدورة والاحتساب» (`screens.ts:143`).
- **Open permission:** `payroll.run.read` (`screens.ts:143`).
- **Write-action permissions:** none.
- **Classification:** reporting/read-only.
- **Purpose:** compare two runs per person per `line_type` with before/after/delta + a closed reason vocabulary.
- **Persona(s):** accountant/HR/governing/auditor (`payroll.run.read`, `matrix.ts:1878-1883`).
- **Reads:** `GET /payroll/runs` (`P03VersionDiff.tsx:74`), `GET /payroll/runs/{a}/diff/{b}` (`:86`; hook `app/src/api/payroll.ts:286-299`; controller `payroll-run.controller.ts:88-96`).
- **Creates/modifies:** none.
- **Prerequisites (incl. empty/disabled texts):** ≥1 run; empty pickers otherwise. Load errors render red callouts (`:191-200`).
- **Reached from:** sidebar only (no inbound link). **Leads to:** nothing (no outbound navigation).
- **Related screens:** P-2, P-4.
- **Important actions (Arabic verbatim):** two run selects + «السبب» filter; reason labels `تغيير مجموعة قواعد`, `تجاوز مسبَّب`, `بند مخالصة`, `إعادة فتح يوم`, `نقل داخلي`, `تغيّر مدخل` (`:32-39`).
- **States:** `audit`/`post_audit`/`payment` version kinds; delta tone by sign.
- **Doc-vs-code:** `docs/screens-ar.md:130` «مقارنة نسخ الرواتب (Diff)» vs code «مقارنة الإصدارات»; `docs/screens.md:131`, `docs/PRD.md:2191` "Version diff" match.
- **Open:** service aggregates per `(person, contract, line_type)` (`api/src/money/payroll/run/diff.ts:89-110`), not merely per person.

### P-4 — قسيمة الراتب (السلب) (Payslip / the assembly)
- **Route / component / group:** `/payroll/payslip` · `app/src/pages/payroll/P04Payslip.tsx` + `P04/NegativeNetDecision.tsx` + `P04/Overrides.tsx` + `P04/vocab.ts` · payroll / «الدورة والاحتساب» (`screens.ts:144`).
- **Open permission:** `payroll.payslip.read` (`screens.ts:144`).
- **Write-action permissions per API guard:** `payroll.override.read` (`GET /overrides`), `payroll.override.propose` (`GET /overrides/preview`, `POST /overrides`), `payroll.override.approve` (`POST /overrides/{id}/approve`), `payroll.override.apply` (`POST /overrides/{id}/apply` and `/void`) (`payroll-override.controller.ts:48,57,66,75,87,99`).
- **Classification:** reporting/read-only + exception handling (override lifecycle, negative-net decision).
- **Purpose:** person-level «السلب» across sibling contracts and free-date halves, each line with «لماذا هذا الرقم؟», print preview, and the override/negative-net decision workflow.
- **Persona(s):** readers broad; override propose/apply = payroll_accountant (+super_admin), approve = governing side (project_manager, hr, super_admin) (`matrix.ts:1947-1971`).
- **Reads:** `GET /persons/{id}/payslip?period=&run_id=`, `GET /payslips/{id}`, `GET /payslips/{id}/trace`, `GET /persons`, `GET /leave-types`, line overrides list, negative-net decision list (`P04Payslip.tsx:267,263,298,299,315`; controller `payroll-run.controller.ts:107-138`).
- **Creates/modifies:** override propose/approve/apply/void; negative-net decision propose/approve/apply. Side effects server-side: apply is the ONLY writer of `payslip_line.is_override` (`api/src/money/payroll/overrides/service.ts:1265-1271`), re-derives slip totals, supersedes the settlement containing the slip (`overrides/service.ts:352-364`), and for a negative-net decision may insert `payroll_negative_net_decision`/`carried`/`suspension`, resolve the queue item, or suspend slips with `net=0` (`overrides/service.ts:943-1063`).
- **Prerequisites (incl. empty/disabled texts):** person+period+slip; empty texts «لا يوجد أشخاص», «لا توجد قسيمة لهذا الشخص في هذه الفترة» (`:350-356,538-540`). A `halted` slip renders a red callout; a locked slip («القسيمة مقفلة — لا تعديل») disables «تجاوز»; a historical version is read-only (`:338,419-430,465-486`).
- **Reached from:** **T-7** deep link `/payroll/payslip?person_id=&period=` (`T07ReviewQueues.tsx:140`).
- **Leads to:** modals only (no outbound navigation).
- **Related screens:** P-2, P-6, P-7, P-8, P-12.
- **Important actions (Arabic verbatim):** «معاينة الطباعة» (internal preview, not a financial document — `:544-576`); per-line «تجاوز»; override strip actions «اعتماد»/«تطبيق» (reason required)/«إلغاء» (reason required); «سجّل القرار» → NegativeNetDecisionDialog (decisions RC-P08 `ترحيل إلى الشهر التالي`, RC-P09 `تتحمله الشركة`, RC-P10 `تعليق موثّق`; note required) (`P04/NegativeNetDecision.tsx:18-34,98-166`).
- **States:** slip statuses / 11 halt reasons (`P04/vocab.ts:14-36`); lock when `settled` or `locked`; `stale` decision warning «القرار السابق لم يعد مطابقاً للصافي الحالي — يلزم قرار جديد» (`P04/NegativeNetDecision.tsx:209-220`); closed-month `PeriodClosed` at propose/approve/apply.
- **Doc-vs-code:** `docs/screens.md:132` promises "remaining advances" on the payslip — the card «الصافي وباقي السلف» (`P04Payslip.tsx:218-238`) shows net/gross/deductions and the display-only employer SS share but NO remaining-advance figure; advances appear only as `advance_repayment` deduction lines (`P04/vocab.ts:96`). Docs say "both SS shares" — code matches and marks the employer share «معلوماتي — لا تُخصم من الصافي» (`:97,185-197`).
- **Open:** `wireAmount` casts a string to number for `WhyThisNumber` (render projection only, `:63-68`).

### P-5 — طلبات الإجازات والأرصدة (Leave requests & balances)
- **Route / component / group:** `/payroll/leave` · `app/src/pages/payroll/P05Leave.tsx` · payroll / «الاستحقاقات» (`screens.ts:145`).
- **Open permission:** `payroll.leave.read` (`screens.ts:145`).
- **Write-action permissions:** `POST /leave-requests` = `payroll.leave.request`; `POST /leave-requests/{id}/approve|reject|cancel` = `payroll.leave.decide`; evidence upload `POST /persons/{id}/documents` = `identity.document.upload` (`payroll-leave.controller.ts:138,147,158,171,184`; `document.controller.ts:68`).
- **Classification:** operational (monthly) + approval.
- **Purpose:** file, review, approve/reject leave; show the applied per-day tier ladder and per-type balances.
- **Persona(s):** request = site_manager/department_head/hr; decide = super_admin/project_manager/hr (`matrix.ts:2080-2097`).
- **Reads:** `GET /leave-types`, `GET /leave-balances?person=&as_of=`, `GET /leave-requests?person=&as_of=`, `GET /persons/{id}/contracts?as_of=` (`P05Leave.tsx:259-266,134`).
- **Creates/modifies:** leave request; approve/reject; document upload. Server approval writes one `leave_balance` movement with `source:'request'` and stores `tier_applied` (`requests.service.ts:586-598,138-157`).
- **Prerequisites (incl. empty/disabled texts):** person + live contract; modal «لا يمكن إنشاء طلب» otherwise (`:611-615`); empty contract «— لا عقد سارٍ في هذا التاريخ —» (`:177`).
- **Reached from:** sidebar only. **Leads to:** no outbound navigation; feeds P-4's `leave_pay` lines.
- **Related screens:** P-4, A-7, S-1.
- **Important actions (Arabic verbatim):** «طلب إجازة جديد», per-row «اعتماد»/«رفض», approval modal with mandatory «الشرط الذي تدعمه الوثيقة» (`بلا شرط`/`دخول مستشفى`/`قرار لجنة طبية`) and optional document (`:52-56,618-716`).
- **States:** `requested` «بانتظار الموافقة» → `approved`/`rejected`/`cancelled` (`:37-42`); balance-exhausted 409 `LeaveBalanceExhausted`; a beyond-balance request is capped, not refused (`requests.service.ts:533-563`).
- **Doc-vs-code:** `docs/screens-ar.md:132` «طلبات وأرصدة الإجازات» vs code «طلبات الإجازات والأرصدة».
- **Open:** status filter is client-side (`:283-290`), so the card totals describe the unfiltered set; opening balances (`POST /leave-balances/opening`) are not reachable from P-5.

### P-6 — السلف (Advances)
- **Route / component / group:** `/payroll/advances` · `app/src/pages/payroll/P06Advances.tsx` · payroll / «الاستحقاقات» (`screens.ts:146`).
- **Open permission:** `payroll.advance.read` (`screens.ts:146`).
- **Write-action permissions (all `api/src/money/payroll/payroll-advance.controller.ts`):** request `payroll.advance.request` (`:73,82`); review `payroll.advance.review` (`:91`); approve/reschedule `payroll.advance.approve` (`:101,138`); voucher `payroll.advance.voucher` (`:111`); disburse `payroll.advance.disburse` (`:121`); recovery `payroll.advance.recovery` (`:176,186`); write-off `payroll.advance.write_off` (`:196`).
- **Classification:** operational (monthly) + approval + exception handling.
- **Purpose:** the whole advance lifecycle + ledger reconciliation + recovery/write-off.
- **Persona(s):** request = site_manager/department_head/hr/payroll_accountant; review = accountant; approve = super_admin/project_manager/hr; voucher/disburse = accountant; write-off = super_admin/project_manager (`matrix.ts:2024-2070`).
- **Reads:** `GET /advances`, `GET /advances/reconciliation`, `GET /advances/{id}/installments` (`P06Advances.tsx:155-156,210`); `GET /persons`, `GET /users`, `GET /lookups/advance-reasons`.
- **Creates/modifies (each invalidates `['advances']`):** `POST /advance-windows`, `POST /advances`, `/review`, `/approve`, `/voucher`, `/disburse`, `/reschedule`, `/recovery`, `/recovery/stage`, `/recovery/write-off` (`app/src/api/advances.ts:192-388`). Disburse materialises `advance_installment` rows (`advances/service.ts:306-408`).
- **Lifecycle (who may do each):** window (`payroll.advance.request`) → request (`.request`) → review (`.review`, amount adjustable down only) → approve (`.approve`, needs an `approved_amount`) → voucher (`.voucher`, non-blank unique `voucher_no`, INV-17) → disburse (`.disburse`, needs voucher) → installments/reschedule (`.approve`) → recovery (`.recovery`, ordered stages) → write-off (`.write_off`, needs a reason AND a second registered approver distinct from the actor) (`advances/service.ts:94-186,188-215,217-252,254-304,306-408,418-591`; `recovery.service.ts:60-218`).
- **Prerequisites (incl. empty/disabled texts):** persons; for reschedule a disbursed advance with unpaid instalments in open months. Empty/edge: «نافذة الطلب مغلقة», reconciliation gap empty state «لا توجد فجوات — كل الاقتطاعات مطابقة لسندات», «لا أقساط مجدولة لهذه السلفة» (`P06Advances.tsx:552-605,762`).
- **Reached from:** sidebar only. **Leads to:** no outbound navigation.
- **Related screens:** P-4, E-6, E-9.
- **Important actions (Arabic verbatim):** «فتح نافذة», «طلب سلفة جديدة», «مراجعة», «اعتماد», «سند الصرف», «صرف», «الأقساط», «استرجاع», «إعادة جدولة», «شطب السلفة» (`P06Advances.tsx:531,547,427,430,433,436,441,442,746,871`).
- **States:** `requested`/`under_review`/`approved`/`disbursed`/`completed`/`rejected`/`cancelled` (`:59-67`); recovery stages `رُصد → تم التواصل → جُدول الاقتطاع → صُعِّد → إجراء قانوني → مغلق` (`:79-86`).
- **Doc-vs-code:** `docs/screens-ar.md:133` «السلف والأقساط والمطابقة» vs code «السلف».
- **Open:** status filter client-side (`:164-169`); the request form sends `pay_cycle_id/request_window_id/statement_ref` as null (`:286-288`); run-02 **C16** UI probe BLOCKED — no issue-date/schedule control at the time, E2E-R02-007 fixed `214d4531` (L5 §2).

### P-7 — التسويات والفروقات (Settlements & فروقات)
- **Route / component / group:** `/payroll/settlements` · `app/src/pages/payroll/P07Settlements.tsx` · payroll / «الاستحقاقات» (`screens.ts:147`).
- **Open permission:** `payroll.settlement_component.write` (`screens.ts:147`) — the gate equals the write permission, deliberately, because the matrix has no `…component.read` (`payroll-component.controller.ts:33-39`).
- **Write-action permissions:** all routes including the list read are `payroll.settlement_component.write` (`:39,48,57`).
- **Classification:** operational (monthly) / exception handling.
- **Purpose:** create/edit typed ± `settlement_component` lines on a payslip with an A-6 category and a target period — the post-close correction path.
- **Persona(s):** HR and payroll accountant (`matrix.ts:1996-2001`).
- **Reads:** `GET /settlement-components?person=&period=`, `GET /persons`, `GET /lookups/settlement-categories`, and (while the create form is open) `GET /persons/{id}/payslip` (`P07Settlements.tsx:60-99`).
- **Creates/modifies:** `POST /settlement-components`, `PUT /settlement-components/{id}` (`app/src/api/settlements.ts:102-140`). Server: category must be an A-6 row with a matching sign, refuses closed period / frozen run, re-derives slip totals and supersedes affected settlements (`components.service.ts:64-75,135-145,400-424,563,359-376`).
- **Prerequisites (incl. empty/disabled texts):** person + ≥1 settlement category; «لا قسيمة مُجمَّعة لهذه الفترة — تُحلّ عند الإنشاء» (`:311,334-340`).
- **Reached from:** sidebar only. **Leads to:** no outbound navigation; feeds P-4/P-12.
- **Related screens:** P-4, P-12, A-6.
- **Important actions (Arabic verbatim):** «تسوية جديدة», per-row «تعديل», sign segmented «إضافة (+)/خصم (−)», mandatory «السبب»; submits «حفظ كمسوّدة»/«حفظ» (`:261,291-347,349-397`).
- **States:** local «مسوّدة» until wire; then payable yes/no (`:220-228`); frozen/closed immutable (`components.service.ts:64-75`).
- **Doc-vs-code:** `docs/screens-ar.md:134` «الفروقات والتسويات المصنَّفة» vs code «التسويات والفروقات».
- **Open:** the wire list mapper returns no `reason` (`components.service.ts:311-348`), so reason shows «—» for wire rows.

### P-8 — تقدير الضمان الاجتماعي (SS assessment)
- **Route / component / group:** `/payroll/social-security` · `app/src/pages/payroll/P08SocialSecurity.tsx` · payroll / «الاستحقاقات» (`screens.ts:148`).
- **Open permission:** `payroll.ss.read` (`screens.ts:148`).
- **Write-action permissions:** override `payroll.ss.override`; acknowledge-warning `payroll.ss.acknowledge_warning`; wage bounds `payroll.ss.manage_bounds` (`payroll-ss.controller.ts:63,77,91,100`).
- **Classification:** review + exception handling + setup (wage bounds).
- **Purpose:** per-person/month SS assessment (distinct days across statements, coverage basis, pot, both shares, pot-vs-actual warning) + acknowledge/override.
- **Persona(s):** read = many; override/ack = super_admin/hr/accountant; wage bounds = super_admin only (`matrix.ts:2106-2129`).
- **Reads:** `GET /ss-assessments?period=&site=&warning=`, `GET /sites`, `GET /lookups/ss-reasons`, `GET /traces/{id}`, `GET /ss-wage-bounds` (`P08SocialSecurity.tsx:60-63,79,432`).
- **Creates/modifies:** `POST /ss-assessments/{person}/{month}/override` (proposes through the phase-0 override service; the run honours it only after a DIFFERENT actor approves — `assessment.service.ts:785-816`); `POST …/acknowledge-warning` (mandatory reason; refuses a no-warning row — `assessment.service.ts:824-891`); `PUT /ss-wage-bounds` (`source:'P-8 manual'`, `confirmed:false`).
- **Prerequisites (incl. empty/disabled texts):** a period (default `currentPeriod()`); empty «لا تقديرات لهذه الفترة» (`:302`).
- **Reached from:** sidebar only. **Leads to:** drawers/modals only.
- **Related screens:** P-4, A-6.
- **Important actions (Arabic verbatim):** «إقرار التنبيه» (only when `pot_warning !== 'none'`), «تجاوز», «لماذا هذا الرقم؟», «حدود الأجر» (`:212-254,307-422`).
- **States:** `SS_POT_WARNINGS` `none`/`pot_below_actual`/`pot_above_actual`/`pot_above_ceiling` (`:47-52`); a missing `posting_payslip_id` renders «محجوز».
- **Doc-vs-code:** `docs/screens-ar.md:135` «وعاء الضمان الاجتماعي» vs code «تقدير الضمان الاجتماعي»; docs say "overrides" but code adds the explicit acknowledge-warning flow.
- **Open:** «حدود الأجر» / `GET /ss-wage-bounds` need `payroll.ss.manage_bounds` (super_admin only); a non-admin reader who clicks gets a 403 with no UI pre-check.

### P-9 — دورة التواريخ الحرة (Free-date cycle)
- **Route / component / group:** `/payroll/free-date-cycle` · `app/src/pages/payroll/P09FreeDateCycle.tsx` · payroll / «الصرف والإقفال» (`screens.ts:149`).
- **Open permission:** `payroll.cycle.read` (`screens.ts:149`).
- **Write-action permissions:** create/update/participants/close-by-decision = `payroll.cycle.manage` (`pay-cycle.controller.ts:53,62,72,82`).
- **Classification:** setup + operational (monthly halves).
- **Purpose:** declare a free-date cycle (start, end mode, standard hours, pay-model rule, advance batch, work packages), add population with routing/rate/memo, read halves and window-breach alerts, close by decision.
- **Persona(s):** manage = super_admin/project_manager/payroll_accountant; read is broader (`matrix.ts:2150-2161`).
- **Reads:** `GET /work-packages`, `GET /persons`, `GET /persons/{id}/contracts?as_of=`, `GET /pay-cycles`, `GET /pay-cycles/{id}/halves`, `GET /review-queue?kind=cycle_window_breach` (`P09FreeDateCycle.tsx:111-148`).
- **Creates/modifies:** `POST /pay-cycles`, `PUT /pay-cycles/{id}`, `POST /pay-cycles/{id}/participants`, `POST /pay-cycles/{id}/close-by-decision` (`app/src/api/cycles.ts:118-196`). A personal rate without a source document is accepted and flagged `rate_without_document` (BR-18) rather than refused (`cycles/service.ts:547-552`).
- **Prerequisites (incl. empty/disabled texts):** persons/work packages. Empty: «لا توجد حزم معلنة لهذه الجهة.», «— لا دفعة سلف مرتبطة —», KPI «لم تُعَلن دورة بعد» (`:423,532,384`).
- **Reached from:** sidebar only. **Leads to:** names P-12 in prose only (`:458`).
- **Related screens:** P-2, P-12, A-3.
- **Important actions (Arabic verbatim):** «إغلاق بقرار», «إنشاء الدورة»/«تحديث الدورة», «إضافة المشارك» (`:280-287,475`).
- **States:** status open/closed; end mode `planned_editable`/`open_closed_by_decision`; a closed cycle is immutable for update/participants (`cycles/service.ts:406-412,478-484`).
- **Doc-vs-code:** `docs/screens-ar.md:136` «دورات التواريخ الحرة (شت داون)» vs code «دورة التواريخ الحرة».
- **Open:** no participants GET — the participants card only fills from the POST response and KPI shows 0 for an existing cycle (`:255-259,381`).

### P-10 — الصرف وتعليمات الدفع (Disbursement & payment instructions)
- **Route / component / group:** `/payroll/disbursement` · `app/src/pages/payroll/P10Disbursement.tsx` · payroll / «الصرف والإقفال» (`screens.ts:150`).
- **Open permission:** `disbursement.instruction.read` (`screens.ts:150`).
- **Write-action permissions (all `api/src/money/disbursement/disbursement.controller.ts`):** hold `disbursement.instruction.hold` (`:164`), release `.release` (`:176`), channel-data `.channel_data.write` (`:187`), generate/export/void `.file.generate` (`:90,110,154`), transmit `.file.transmit` (`:128`), recall `.file.recall` (`:137`).
- **Classification:** operational (monthly) + exception handling + reporting.
- **Purpose:** per-channel payment instructions; complete channel coordinates, hold («موقف») / release, generate → export → transmit → recall/void a payment file; the exclusion equation is shown explicitly.
- **Persona(s):** accountant (generate/transmit/void), HR (hold/release/channel-data); release must be a DIFFERENT actor than the holder (`instruction.service.ts:52,323-332`).
- **Reads:** `GET /payments/scopes`, `GET /payments?scope=&channel=&status=`, `GET /payments/held`, `GET /reason-codes?domain=payroll` (`:133-144`).
- **Creates/modifies:** hold inserts a `suspense_balance` + sets `status='موقف'` (`instruction.service.ts:279-306`); release clears the balance (`:310-359`); channel-data PUT re-derives status (`:362-419`); generate writes bytes + `payment_file` (`file.service.ts:109-178`); transmit (`:257-279`); recall moves instructions back to «موقف» with a recall suspense (`:281-329`); void frees instructions (`:331-381`). The file query reads only `status='normal' AND payment_file_id IS NULL` — held money is excluded by construction (INV-13, `file.service.ts:385-404`).
- **Prerequisites (incl. empty/disabled texts):** settled settlements (P-12) create instructions; a person without a disbursement profile gets a `cash` instruction with empty coordinates, listed `incomplete` (`instruction.service.ts:121-175`). Empty: «لا تعليمات موقوفة في هذا النطاق», «لا تعليمات على قناة …».
- **Reached from:** sidebar; TopBar «عمليات». **Leads to:** no outbound navigation.
- **Related screens:** P-12, P-6, E-2.
- **Important actions (Arabic verbatim):** «بيانات القناة», «إيقاف الصرف» (holds the first row — see open), «حجز»/«رفع الحجز», «تصدير ملف الدفع», «تصدير (تنزيل)», «إرسال», «استدعاء», «إلغاء الملف» (`:349-394,625-696`).
- **States:** instruction statuses `incomplete/normal/موقف/موقف_للمخالصة/تمت_المخالصة/transferred_على_راتبه` (`packages/contracts/src/payroll/enums.ts:345-361`); file `generated/transmitted/recalled/voided`; suspense sources `hold/recall/opening_*`.
- **Doc-vs-code:** `docs/screens-ar.md:137` «الصرف والمبالغ المحجوزة» vs code «الصرف وتعليمات الدفع»; void is absent from the spec's endpoint table but implemented (`file.service.ts:331-343`).
- **Open:** «إيقاف الصرف» targets `holdRow ?? currentRows[0]` — the first instruction, not all rows (`:202-213`); the held card's «رفع الحجز» only renders when the held list is empty (`:592-596`); the in-session generated-file state is lost on reload (`:131,638`).

### P-11 — إقفال الفترة (Period close)
- **Route / component / group:** `/payroll/close` · `app/src/pages/payroll/P11Close.tsx` · payroll / «الصرف والإقفال» (`screens.ts:151`).
- **Open permission:** `payroll.period.read` (`screens.ts:151`).
- **Write-action permissions per API guard (`payroll-period.controller.ts`):** propose `payroll.period.propose_close` (`:102`), approve `.approve_close` (`:115`), withdraw-close `.propose_close` OR `.approve_close` (`:133`), reopen `.reopen` (`:146`), override-blocker `.override_blocker` (`:175`). Reads: `payroll.period.read` for matrix, close-blockers, and audit; `payroll.settings.*` not used here.
- **Classification:** approval + exception handling + reporting.
- **Purpose:** two-step close per department × month (propose → approve), blocking items by kind+owner, P-2/P-12/P-10 workflow readiness, snapshot of the already-frozen payment version, reopen with reason, override a blocker, and the period's audit timeline.
- **Persona(s) (SoD):** proposer = payroll_accountant ONLY; approver = governing side (super_admin, project_manager, hr), NEVER payroll_accountant (`matrix.ts:1916-1931`). The service ALSO blocks a delegate of the proposer (`periods.service.ts:188-193`, `effectiveIdentities`). Blocking override and reopen = super_admin/project_manager (`matrix.ts:1925-1934`).
- **Reads:** `GET /payroll/periods`, `GET /payroll/periods/{id}/close-blockers` (`payroll.period.read`), `GET /payroll/runs?period=`, `GET /audit?entity_type=accounting_period`, `GET /close-policies`, `GET /roles`, `GET /auth/me`, `GET /classification/coverage`, `GET /classification/requests` (`:185-228`).
- **Creates/modifies:** `POST …/propose-close`, `POST …/approve-close`, `POST …/withdraw-close`, `POST …/reopen`, `POST …/override-blocker`. Approve snapshots the already-frozen run and does not freeze it again. Reopen supersedes the month's `settlement` rows and writes a `phase_7_correction_event`. Every decision writes an `audit_event` and an `approval_action(subject_kind='accounting_period')`, and notifies the department's stations.
- **Prerequisites (incl. empty/disabled texts):** latest payment run is frozen; positive slips are settled in P-12; current payment files cover all positive instructions in P-10; no close blockers. Both propose and approve recheck these conditions on the server. The screen disables close controls and points to the unfinished screen. The close-policy role gate remains a `before_propose`/`before_approve` hook.
- **Reached from:** P-2's «افتح جاهزية التصنيف» deep link with `?department=&period=`; P-1 drawer prose.
- **Leads to:** blocker rows → `/attendance/queues?kind=…` or `/payroll/run`; classification link to itself.
- **Related screens:** P-1, P-2, T-7, A-14, A-19.
- **Important actions (Arabic verbatim):** «اقتراح الإقفال», «اعتماد الإقفال», «سحب الاقتراح», «إعادة الفتح», per-blocker «تجاوز» (disabled with «مقفل» badge without `payroll.period.override_blocker`), with mandatory reason on the override/withdraw/reopen dialogs (`:756-761,738-747,419-423,449-451,482-490`). Check-list rows: blocking items count, payment-run readiness, target-day lateness, two-station chain (`:553-593`).
- **States:** `open`/`proposed`/`closed`/`reopened` (`:84-96`); a closed month shows the slate bar «مقفل. لا تعديل مباشر — أي تصحيح يمر عبر فروقات أو إعادة فتح مسبَّبة.» (`:529-535`).
- **Doc-vs-code (PD-547, superseded by PD-689…691):** close requires the latest frozen payment run, settled positive slips, and current payment files; withdraw-close still returns a proposed month to open/reopened. See `docs/handoffs/pf-freeze-decisions.md`. **Verifier-confirmed:** E2E-008 label fix `P11Close.tsx`.
- **Open:** P-11 renders two blocker panels (the matrix's by-kind list and the dedicated `close-blockers` read) plus a `BlockingItems` 409 panel — three overlapping renderings of the same data (`:669-753`).

### P-12 — تجميع التسوية (Settlement assembly)
- **Route / component / group:** `/payroll/settlement-assembly` · `app/src/pages/payroll/P12SettlementAssembly.tsx` · payroll / «الصرف والإقفال» (`screens.ts:152`).
- **Open permission:** `payroll.settlement.read` (`screens.ts:152`).
- **Write-action permissions:** assemble = `payroll.settlement.assemble` (`disbursement.controller.ts:61`); settle = `payroll.settlement.settle` (`:79`). Bootstrap reads need `identity.person.read`, `payroll.payslip.read`, `payroll.cycle.read`.
- **Classification:** operational (monthly) + review + approval (the settle act).
- **Purpose:** assemble a person's slips (free-date halves + sibling contracts) into ONE `settlement`, then apply `TRUNC(net,2)` exactly once and mint ONE payment instruction.
- **Persona(s):** payroll_accountant/super_admin; HR/auditor may read but a 403 on the actions.
- **Reads:** `GET /persons`, `GET /persons/{id}/payslip?period=`, `GET /pay-cycles`, `GET /pay-cycles/{id}/halves`.
- **Creates/modifies:** `POST /settlements` (`{pay_cycle_id|period, person_id}`) with `net_payable` NULL (PD-398) and status `assembled` (`settlement.service.ts:71-158`); `POST /settlements/{id}/settle` — the module's ONLY `truncate` call (`settlement.service.ts:45-51,201-202`), opens the `tajwal.settle_write` GUC, writes `net_payable`, calls instruction create, marks slips `settled` (`:166-229`). Negative net → `NegativeNet` (`:193-200`).
- **Prerequisites (incl. empty/disabled texts):** computed/approved slips in the period/cycle. States: settlement `assembled`/`settled`/`superseded`; empty «— لا يُصرف قبل الاعتماد —» (`:282-295`).
- **Reached from:** sidebar only. **Leads to:** no outbound navigation; the instruction then appears on P-10.
- **Related screens:** P-4, P-7, P-10, P-13.
- **Important actions (Arabic verbatim):** «تجميع قسائم الشخص», «اعتماد تعليمة الصرف»; callout «P-12 ≠ P-7»; «القطع الواحد» card showing «عدد مرات تطبيق القطع على هذه التسوية: 1» (`:221-319,232-235,278-305`).
- **Doc-vs-code:** `docs/screens-ar.md:139` «تجميع المخالصة» vs code «تجميع التسوية»; the phase-5 spec promises a "preview" endpoint that does not exist — the page assembles directly and shows the assembled slip as "preview" (`:53-73`).
- **Open:** `assemble` and `settle` share the same roles (no maker/checker between them); all settlement state is in-session React state, so a reload loses it (`:131-132`).

### P-13 — التحويلات الداخلية (Internal transfers)
- **Route / component / group:** `/payroll/transfers` · `app/src/pages/payroll/P13Transfers.tsx` · payroll / «الصرف والإقفال» (`screens.ts:153`).
- **Open permission:** `payroll.transfer.write` (`screens.ts:153`) — the list read is gated by the write code because there is no `payroll.transfer.read` (`payroll-transfer.controller.ts:34-40`).
- **Write-action permissions:** preview/create/void = `payroll.transfer.write` (`:48,57,75`); APPLY = `payroll.transfer.apply` (sensitive) (`:66`). Roles: write = super_admin/hr/accountant; apply = super_admin/accountant (HR denied) (`matrix.ts:2002-2015`).
- **Classification:** operational (monthly) + exception handling.
- **Purpose:** record an explicit move of hours («نقل», between departments) or amount («على راتبه», cycle→monthly) from a source slip to a target slip, with preview of both deltas, decider, reason.
- **Persona(s):** HR/accountant draft; accountant/super_admin apply.
- **Reads:** `GET /internal-transfers?person=&period=`, `GET /payslips/{id}` (`app/src/api/transfers.ts:81-100`; `P13Transfers.tsx:112-113`).
- **Creates/modifies:** `POST /internal-transfers/preview` (read-only), `POST /internal-transfers` (draft), `POST …/{id}/apply` (zeroes the source's moved lines, writes `transfer_out`/`transfer_in`, re-derives both slips, supersedes settlements, and for «على راتبه» sets the cycle instruction `transferred_على_راتبه`), `POST …/{id}/void` (reverses, never deletes — INV-10) (`transfers/service.ts:374-668,709-793`).
- **Prerequisites (incl. empty/disabled texts):** both source and target slips must already exist; a frozen run blocks apply (409 `PeriodClosed`, `transfers/service.ts:127-150,523-524,582-583`).
- **Reached from:** sidebar only. **Leads to:** no outbound navigation; P-12 re-assembly after a supersede.
- **Related screens:** P-12, P-4.
- **Important actions (Arabic verbatim):** «تحويل جديد», dialog «تحويل داخلي جديد» (kind segmented «نقل — ساعات بين أقسام» / «على راتبه — دورة إلى الراتب الشهري»; source/target slip ids; hours; reason), row «تطبيق», row «إلغاء» with a ≥3-char reason; drawer «أثر الحركة على الطرفين» (`:249-276,377-450,452-482`).
- **States:** `draft`/`applied`/`void`; source line `transferred`.
- **Doc-vs-code:** `docs/screens.md:141` / `docs/PRD.md:2201` say "hours OR amount"; the P-13 form has NO amount field and always sends `hours_seconds` (default 8) (`:127-136,391-398`), so the backend amount branch (`transfers/service.ts:256-265`) is unreachable from the screen.
- **Open:** the period filter is a no-op (`onChange={() => undefined}`, `:263-267`); the list hook never receives person/period; `previewMutation.error` is not shown, so a preview failure silently stops the chained create (`:167`).

## Module B — Billing (7 screens)

### B-1 — بنود الفوترة (Billing lines)
- **Route / component / group:** `/billing/lines` · `app/src/pages/billing/B01BillingLines.tsx` · billing / «الفوترة» (`screens.ts:156`).
- **Open permission:** `billing.billing_line.read` (`screens.ts:156`).
- **Write-action permissions:** start run `billing.run.start` (`run/controller.ts:50`), set billable `billing.billing_line.set_billable` (`:98`), title override `.override_title` (`:108`, no UI).
- **Classification:** operational (monthly) + exception handling (billable toggle).
- **Purpose:** the `billing_line` register produced by a billing run, priced at sale rates, with the billable flag and cost-charged department; it is also where the run is launched.
- **Persona(s):** billing/commercial clerk (read + set billable), commercial owner (run).
- **Reads:** `GET /billing/lines?contract=&period=&hour_class=&status=&billable=`, `GET /billing/lines/{id}`, `GET /billing/runs/{id}` (polled 500 ms until terminal), `GET /reason-codes?domain=billing` (`app/src/api/billing-lines.ts:59-171`).
- **Creates/modifies:** `POST /billing/runs` produces `billing_line` rows (draft/held), a `billing_run`, a trace, `billing_no_rate` queue items, and after commit runs correction detection (`run/service.ts:2010-2032,2336-2407`). `PUT /billing/lines/{id}/billable` takes the contract-period advisory lock (`run/lock.ts:8-17`), permits only draft/held `source_kind='attendance'` lines, refuses a held line (409) or an invoiced/void line (`UseCorrection`), and writes an override (`run/line-service.ts:298-377`).
- **Prerequisites — BILLING GATE (PD-543):** a run refuses with `ClassificationIncomplete` (409) when the run's own approved in-scope records are missing/stale — «لا يمكن تشغيل الفوترة قبل اكتمال تصنيف سجلات الحضور» (`packages/contracts/src/errors.ts:663-688`; gate `run/classification-gate.ts:12-36,150-152`). **There is no override permission** ("nothing may be invoiced from a day whose hours were never classified", `classification-gate.ts:33-35`; no `billing.*` override code in `matrix.ts`). B-1 renders the refusal as a red callout with missing/stale counts and up to the first gaps (`B01BillingLines.tsx:376-395`).
- **Reached from:** sidebar; no inbound link. **Leads to:** no outbound link (natural next step B-2, unreachable by link).
- **Related screens:** B-2, B-4, B-5, B-6.
- **Important actions (Arabic verbatim):** «تشغيل الفوترة», filters, «قابل للفوترة» toggle with mandatory reason, «لماذا هذا الرقم؟» trace (`:279-326,401-430`).
- **States:** line `draft`/`held`/`invoiced`/`void` with 5 hold reasons; run `queued/running/completed/failed/void`.
- **Doc-vs-code:** `docs/screens-ar.md:146` «قيود وسطور الفوترة» vs code «بنود الفوترة».
- **Open:** title-override route has no UI control.

### B-2 — بنّاء الفواتير (Invoice builder)
- **Route / component / group:** `/billing/invoice-builder` · `app/src/pages/billing/B02InvoiceBuilder.tsx` · billing / «الفوترة» (`screens.ts:157`).
- **Open permission:** `billing.invoice.manage` (`screens.ts:157`).
- **Write-action permissions (API `invoices/controller.ts`):** preview/create/list/get/regenerate/cancel = `manage` (`:38,49,59,80,91,112`); issue = `billing.invoice.issue` (`:101`); supersede/approve/reject = `billing.invoice.supersede` (`:123,134,145`). The client-approval override permission `billing.invoice.issue_without_client_approval` (`matrix.ts:470`) has no UI.
- **Classification:** operational (monthly) + review/approval (issue) + exception handling (supersede).
- **Purpose:** aggregate a contract/work-package/period's `billing_line` source rows by title/class, preview subtotals/tax/grand total and blockers, create a draft, issue it with a number, and run the supersede request/approve flow.
- **Persona(s):** billing accountant (manage/create/cancel), billing approver (issue), commercial owner (supersede request; a second user approves).
- **Reads:** `POST /invoices/preview`, `GET /invoices?contract=&package=&period=`, `GET /invoice-templates?contract=`, `GET /credit-notes?invoice=`, `GET /reason-codes?domain=billing`.
- **Creates/modifies:** `POST /invoices` (draft + lines; claims waiting next-period corrections), `/regenerate`, `/issue` (assigns `INV-YYYY-NNNN`, freezes `issued_snapshot`, marks source lines `invoiced`, records `client_approval_ref`), `/cancel`, `/supersede` (+ approve/reject). Issue refuses `HeldLines`/`OpenQueueItems`/`ClientApprovalOutstanding`; only client approval is overridable (`invoices/service.ts:1933-1966`). A stale draft → 409 `draft_stale` (`invoices/service.ts:984-992`).
- **Prerequisites (incl. empty/disabled texts):** contract in force; `billing_invoice_basis='computed'`; no live issued invoice for the scope (else period locks with a Link to B-6) (`:359-362`).
- **Reached from:** sidebar only. **Leads to:** `Link to="/billing/credit-notes"` (`:361`).
- **Related screens:** B-1, B-4, B-5, B-6, B-7.
- **Important actions (Arabic verbatim):** «احتساب», «إصدار الفاتورة», «إلغاء المسوّدة» (reason required), «طلب استبدال الفاتورة» (reason required), «اعتماد الطلب»/«رفض الطلب» (preparer blocked) (`:349-482`).
- **States:** invoice draft/issued/credited/superseded/cancelled; supersede credit-note pending_second_approval/issued/void.
- **Doc-vs-code:** `docs/screens-ar.md:147` «منشئ الفواتير والمطالبات» vs code «بنّاء الفواتير».
- **Open:** PD-543 is NOT re-expressed as a B-2 blocker — B-2 trusts the run-produced lines.

### B-3 — كتالوج البنود غير العمالية (Non-labor catalog)
- **Route / component / group:** `/billing/non-labor` · `app/src/pages/billing/B03NonLabor.tsx` · billing / «الفوترة» (`screens.ts:158`).
- **Open permission:** `billing.non_labor_item.manage` (`screens.ts:158`) — every route including GETs uses the same write code (`non-labor.controller.ts:40-96`).
- **Write-action permissions:** same `billing.non_labor_item.manage`.
- **Classification:** setup + master/reference data + operational usage recording.
- **Purpose:** per-contract non-labor catalog (dated rates) + record usage that writes a `billing_line` of `source_kind='non_labor'`.
- **Persona(s):** billing clerk / contract administrator.
- **Reads:** `GET /non-labor-items?contract=`, `GET /non-labor-usage?period=`, `GET /lookups/non-labor-kinds`.
- **Creates/modifies:** `POST/PUT /non-labor-items` (dated versions; a past-dated item cannot be edited in place — 409 `DatedRowStarted`, `non-labor.service.ts:89-97,417`); `POST /non-labor-usage` (requires an in-force item + work package; inserts `non_labor_usage` + a draft `billing_line`).
- **Prerequisites (incl. empty/disabled texts):** contract; kinds lookup; work packages for usage. Empty states at `B03NonLabor.tsx:297,323`.
- **Reached from:** sidebar only. **Leads to:** no outbound link.
- **Related screens:** B-1, A-3, A-6.
- **Important actions (Arabic verbatim):** «بند جديد», «تسجيل استخدام» (`:253-255,306-313`).
- **States:** item active/retired; usage recorded/voided.
- **Doc-vs-code:** docs describe the catalog only; code adds per-period usage (phase-7 spec `docs/phases/phase-7-billing/spec.md:474`).
- **Open:** retire and void-usage routes have no UI hooks.

### B-4 — الربحية (Profitability)
- **Route / component / group:** `/billing/profitability` · `app/src/pages/billing/B04Profitability.tsx` · billing / **«التحليل»** (`screens.ts:159`).
- **Open permission:** `billing.profitability.read` (`screens.ts:159`).
- **Write-action permissions:** `POST /profitability/compute` = `billing.profitability.compute`; coverage tab `GET /coverage-commitment` = `billing.coverage.read` (`profitability/controller.ts:30,39,48`).
- **Classification:** reporting/read-only + a recompute write.
- **Purpose:** revenue vs same-workers payroll cost per scope/period, KPIs, charts, drill-down (special-month gap, roster variance, coverage gap, unbilled cost) + a coverage-commitment tab.
- **Persona(s):** commercial/finance analyst (read), billing manager (compute).
- **Reads:** `GET /profitability?scope_kind=&scope_ref=&from=&to=`, `GET /coverage-commitment?contract=&period=` (fanned per month, max 12) (`app/src/api/profitability.ts:57-131`). Revenue from issued/credited/superseded invoice lines + issued credit-note lines; labour cost from **completed/frozen** payroll runs only (`api/src/money/payroll/profitability.reads.ts:65`); non-labor cost from `non_labor_usage × cost_rate`.
- **Creates/modifies:** `POST /profitability/compute` writes `profitability_snapshot` + `coverage_commitment_snapshot` rows, traces, SSE progress (`profitability/service.ts:2340-2408`). Window limit 36 months → 422.
- **Prerequisites (incl. empty/disabled texts):** a scope; coverage tab requires `scope_kind='commercial_contract'` and ≤12 months.
- **Reached from:** sidebar; **TopBar** link `الربحية` (`app/src/shell/TopBar.tsx:29`). **Leads to:** no outbound link.
- **Related screens:** B-1, B-2, R-10.
- **Important actions (Arabic verbatim):** «إعادة الاحتساب»; tabs «الربحية»/«التزام التغطية»; scope/range controls (`:448-482`).
- **States:** one snapshot per scope-month (latest by `computed_at`); coverage `declared_seconds=null` → «غير محدد». No payroll run in a period contributes 0 cost silently (`payslip-line.reads.ts:165-167`).
- **Doc-vs-code:** `docs/screens-ar.md:149` «لوحة تحليل الربحية» vs code «الربحية»; PRD declares two variance lines, code/spec add `coverage_gap` + `unbilled_cost` (`profitability/service.ts:2330-2335`).
- **Open:** the coverage tab is not UI-gated on `billing.coverage.read`.

### B-5 — كشف الفوترة حسب مصدر التصنيف (Billing sheet by classification source)
- **Route / component / group:** `/billing/sheet` · `app/src/pages/billing/B05BillingSheet.tsx` · billing / «الفوترة» (`screens.ts:160`).
- **Open permission:** `billing.billing_sheet.read` (`screens.ts:160`). Both sheet routes guarded by it (`run/controller.ts:65,74`). The A-10 deep link needs `rules.rule.update` (`B05BillingSheet.tsx:151`).
- **Write-action permissions:** none.
- **Classification:** reporting/read-only.
- **Purpose:** for a contract+month, the classification source(s) and parameters, a 3-hour-class × day grid per employee, and the consolidation of signed daily sheets with the signed-vs-computed difference.
- **Persona(s):** billing/attendance analyst.
- **Reads:** `GET /billing/sheet/source`, `GET /billing/sheet?contract=&period=`, `GET /daily-sheets?…` (`app/src/api/billing-sheet.ts:13-50`; `B05BillingSheet.tsx:154`). The grid reads `billing_line` (`source_kind='attendance'`), not `billing_classification` (spec conflict below).
- **Creates/modifies:** none.
- **Prerequisites (incl. empty/disabled texts):** contract with classifications/lines. Empty: «لم تُصنَّف أيام هذه الفترة بعد», «لا توجد ساعات مصنّفة لهذه الفترة», «لا توجد كشوف موقّعة لهذه الفترة بعد` (`:55,258,276`).
- **Reached from:** sidebar only. **Leads to:** A-10 `/admin/rule-editor?set=&rule=` (`:81-88`).
- **Related screens:** B-1, B-4, A-10, T-1.
- **Important actions (Arabic verbatim):** contract picker, month picker, per-employee pager, source deep-link.
- **States:** three hour classes/day; held badge «معلّق»; signed-sheet statuses `supervisor_signed|client_signed|locked`.
- **Doc-vs-code:** rename — docs «AMCO-style» / «كشف فوترة نموذج AMCO» (`docs/screens.md:151`, `docs/screens-ar.md:150`, `docs/PRD.md:2211`) vs code/spec «كشف الفوترة حسب مصدر التصنيف» (`B05BillingSheet.tsx:309`, `docs/phases/phase-7-billing/spec.md:433`); the 0.6 h defect callout is replaced by a generic signed-vs-computed difference (`:279-283`).
- **Open:** none material.

### B-6 — الإشعارات الدائنة وتعديل الفواتير (Credit notes & invoice revisions)
- **Route / component / group:** `/billing/credit-notes` · `app/src/pages/billing/B06CreditNotes.tsx` · billing / «الفوترة» (`screens.ts:161`).
- **Open permission:** `billing.credit_note.manage` (`screens.ts:161`).
- **Write-action permissions (API `corrections/controller.ts`):** corrections read `billing.correction.read` (`:26`); choose `.correction.choose` (`:35`); create credit note `.credit_note.manage` (`:45`); approve/issue `.credit_note.approve` (`:56,66`); void `.credit_note.manage` (`:76`); list `.credit_note.manage` (`:86`).
- **Classification:** exception handling + approval + operational (monthly).
- **Purpose:** post-issuance corrections; route a `client_choice` to credit note or next-period adjustment; create a manual credit note from an eligible invoiced line; approve (second user) / issue / void; show the resulting document.
- **Persona(s):** billing accountant (create/void), billing approver (approve/issue, must differ from preparer), commercial owner (choose correction policy).
- **Reads:** `GET /billing/corrections`, `GET /credit-notes`, `GET /invoices?limit=500`, `GET /billing/lines?limit=500`, `GET /billing/lines?invoice=`, `GET /reason-codes?domain=billing`.
- **Creates/modifies:** `POST /billing/corrections/{id}/choose`; `POST /invoices/{invoiceId}/credit-notes` (writes correction + negative adjustment line + credit-note line + override/exception-ledger entry); `POST /credit-notes/{id}/approve` (422 `SecondApproverRequired` if preparer = approver — `credit-note.service.ts:422-428`); `/issue`; `/void`. `routeCorrection` (`corrections/detector.ts:1093-1164`) is the automatic post-issuance path: draft invoice → adjust the draft; else policy `credit_note` → create and link a correction credit note; else `next_period_adjustment` → the next period's draft; a non-draft `client_choice` parks `awaiting_choice` + a queue item.
- **Prerequisites (incl. empty/disabled texts):** an issued invoice + an eligible `invoiced` original line; empty states at `:298,370,414`.
- **Reached from:** B-2's locked-period callout `Link`. **Leads to:** `Link to="/billing/invoice-builder"` on supersede notes (`:347`).
- **Related screens:** B-2, B-1.
- **Important actions (Arabic verbatim):** «بدء تصحيح جديد», correction route buttons «إشعار دائن»/«تسوية الفترة التالية», credit-note «اعتماد»/«إصدار»/«إلغاء» (`:275,251-258,329-358`).
- **States:** correction `detected/awaiting_choice/routed/applied/void`; credit note `draft/pending_second_approval/approved/issued/void`.
- **Doc-vs-code:** none material.
- **Open:** the create wizard sends only `billing_line_id`; quantity overrides are unreachable (`:207`).

### B-7 — عروض الأسعار (Quotations)
- **Route / component / group:** `/billing/quotations` · `app/src/pages/billing/B07Quotations.tsx` · billing / «الفوترة» (`screens.ts:162`).
- **Open permission:** `billing.quotation.view` (`screens.ts:162`).
- **Write-action permissions (`quotations/controller.ts`):** create/update/send/reject/supersede = `billing.quotation.manage` (`:48,63,73,85,97`); accept preview/accept = `billing.quotation.accept` (`:109,118`).
- **Classification:** operational + approval (accept writes the contract's price list).
- **Purpose:** list quotations; draft editor (lines by kind, title+grade or person); send/reject/supersede; accept with a price-list preview before confirming.
- **Persona(s):** commercial/sales (manage), commercial owner/approver (accept).
- **Reads:** `GET /quotations?client=&status=`, `GET /quotations/{id}`, clients, billing job titles/grades, persons, contracts.
- **Creates/modifies:** `POST /quotations` (draft), `PUT` (drafts only), `/send` (assigns `QUO-YYYY-NNNN`), `/reject`, `/supersede`, `/accept/preview`, `/accept` (requires «دليل التوقيع» and «اسم ممثل العميل», clones/applies the price list, points the contract at it). With no contract in force → 409 «لا يمكن قبول العرض قبل إنشاء العقد التجاري في A-1» (`quotations/service.ts:197-210`).
- **Prerequisites (incl. empty/disabled texts):** client; a contract in force for accept. Editor locks after send («العرض مقفل بعد إرساله», `B07Quotations.tsx:251-255`); empty list «لا توجد عروض بهذه الحالة» (`:586`).
- **Reached from:** sidebar only. **Leads to:** no outbound link.
- **Related screens:** A-1, A-4, B-2.
- **Important actions (Arabic verbatim):** «عرض سعر جديد», line buttons «إضافة بند مسمى ودرجة»/«إضافة بند شخص», row «إرسال»/«قبول»/«رفض»/«استبدال», accept modal «تأكيد القبول» (`:563,299-300,523-552,601-645`).
- **States:** `draft/sent/accepted/rejected/expired/superseded`; `expired` has no service transition.
- **Doc-vs-code:** B-7 is absent from `docs/screens.md` (ends at B-6), `docs/screens-ar.md` («B … (6)») and `docs/PRD.md` §6; it exists only in code and the phase-7 spec.
- **Open:** the UI only ever returns `amend_contract` for `contract_action`; no create-contract path.

## Module C / S / N — Portals & notifications (4 screens)

### C-1 — بوابة العميل — الكشف اليومي (Client portal — daily sheet)
- **Route / component / group:** `/portal/client-daily` · `app/src/pages/portal/C01ClientDaily.tsx` · portal / «بوابة العميل» (`screens.ts:165`).
- **Open permission:** `portals.client.view` (`screens.ts:165`).
- **Write-action permissions:** API guards (`client-portal.controller.ts:45,58,67` = view). Writes: approve one `POST /approvals/{station}/act` = `workflow.approval.act` OR `portals.client.act`; reject `POST /approvals/{subjectKind}/{subjectRef}/reject` = `workflow.approval.reject` OR `portals.client.act`; batch `POST /approvals/{station}/batch` = `workflow.approval.batch` OR `portals.client.batch`; history = `workflow.approval.read` OR `portals.client.view` (`approval.controller.ts:269,280,291,303`). Reason vocabulary read = `audit.reason_code.read` OR `portals.client.act` (`reason-code.controller.ts:67`).
- **Classification:** operational (daily) + approval, EXTERNAL REALM.
- **Purpose:** an external client rep reviews one department/day, approves rows individually, rejects a row with a reason, and bulk-approves "all except flagged" with the count on the button.
- **Persona(s):** `external_client_rep` (view+act+batch); `external_client_admin` read-only (`matrix.ts:2358-2379`); staff roles denied by the realm prefix (`api/src/kernel/iam/index.ts:244-248`).
- **Reads:** `GET /portal/client/departments`, `GET /portal/client/sheets/daily?department_id=&date=`, `GET /reason-codes?domain=workflow`, `GET /approvals/attendance_record/{ref}/history` (`app/src/api/portal.ts:68-192`). Scoping is `client_id` from `external_user_link` PLUS a live `data_scope` row; a foreign department is a 403 and audited (`portal-scope.ts:41-81`; `client-portal.service.ts:138-145`).
- **Creates/modifies:** a client `act` writes one `approval_action` and updates `client_approval.state` (`approval.service.ts:632-710`); a reject writes an `approval_action` with the reason, sets `state='rejected'`, and notifies the creator/supervisor pool (`approval.service.ts:843-889`); a batch writes `approval_batch` + N `approval_action` + `state='approved'` + a notification (`batch.service.ts:339-441`). It never moves `attendance_record.current_station_id`.
- **Prerequisites (incl. empty/disabled texts):** a row with no `client_approval` item shows «لم يصل بعد» with no controls (`C01ClientDaily.tsx:208-212`); `client_approval_enabled=false` shows «كشف للقراءة فقط» and disables everything (`:309-313`).
- **Reached from:** sidebar / Home catalog. **Leads to:** no outbound navigation.
- **Related screens:** C-2, A-14, B-2.
- **Important actions (Arabic verbatim):** «اعتماد <N> يوم-شخص؛ <M> مؤشَّرة تبقى للمراجعة», per-row «اعتماد الصف» / «رفض — يتطلب سبباً», batch modal «تأكيد اعتماد الدفعة» (mandatory reason), reject modal «رفض صف» (mandatory reason code; note if `requires_note`), history drawer (`:253-442`).
- **States:** `client_approval.state` `pending/approved/rejected/reopened/not_required`; record status `captured/in_chain/approved/reopened`.
- **Doc-vs-code:** docs match (`docs/screens.md:158`); docs do NOT describe the `client_approval:null` or read-only cases the code implements.
- **Open:** the portal never writes a `station_view_receipt`, so a department-day over `workflow_setting.batch_view_threshold` (default 200) is refused `409 ExceptionsNotViewed` with no way to create the receipt on this screen (`client-portal.service.ts:216-219`; `batch.service.ts:156-165,319-325`); a dual client station keeps the batch button enabled but the server refuses 409 (`batch.service.ts:268`).

### C-2 — بوابة العميل — الكشف الشهري (Client portal — monthly sheet)
- **Route / component / group:** `/portal/client-monthly` · `app/src/pages/portal/C02ClientMonthly.tsx` · portal / «بوابة العميل» (`screens.ts:166`).
- **Open permission:** `portals.client.view` (`screens.ts:166`); same write guards as C-1.
- **Write-action permissions:** same three routes as C-1.
- **Classification:** operational (monthly) + approval, EXTERNAL REALM.
- **Purpose:** same wire as C-1 over a month, grouped client-side into a person × day grid.
- **Persona(s):** `external_client_rep`.
- **Reads:** `GET /portal/client/departments`, `GET /portal/client/sheets/monthly`, `GET /reason-codes?domain=workflow` (`C02ClientMonthly.tsx:90-107`). Same `client_id` + `data_scope` scoping. No history query (no drawer).
- **Creates/modifies:** same three routes as C-1; a single row action targets `g.rows[0]` (the earliest day of that person's month) — one worker-day per POST (`C02ClientMonthly.tsx:44-50,216-239`).
- **Prerequisites (incl. empty/disabled texts):** same as C-1; empty «لا توجد بيانات» (`:323`).
- **Reached from:** sidebar / Home catalog. **Leads to:** nothing.
- **Related screens:** C-1.
- **Important actions (Arabic verbatim):** identical labels to C-1 except the reject title «رفض يوم» (`:329-402`).
- **States:** identical.
- **Doc-vs-code:** `docs/screens-ar.md:158` says the monthly sheet is approved «قبل الفوترة» ("before billing") — the code has NO billing gate/linkage on C-2, and server-side the client track never gates payroll (`api/db/migrations/0602_attendance_workflow_columns.sql:47-58`).
- **Open:** an employee-month is approved day-by-day while the batch button approves the whole department-month — two granularities coexist (`:44-50,132-150`).

### S-1 — بوابة الموظف (Employee portal)
- **Route / component / group:** `/portal/employee` · `app/src/pages/portal/S01EmployeePortal.tsx` · module/group `portal` «البوابات والتقارير» (`screens.ts:61`) / «بوابة الموظف» (`screens.ts:167`); device `touch`.
- **Open permission:** `workflow.employee.view` (`screens.ts:167`).
- **Write-action permissions:** `POST /portal/me/leave-requests` and `POST /portal/me/advance-requests` → `workflow.employee.request` (`employee-portal.controller.ts:98,107`); all reads `workflow.employee.view` (`:55,61,70,80,89`). Both codes granted to `employee_self_service` only (`matrix.ts:2341-2353`).
- **Classification:** WIRED (P6-T14, FR-EMP-12) (`S01EmployeePortal.tsx:37`).
- **Purpose:** the worker's own self-service surface — identity, own attendance, payslip, advance balance, leave request — a responsive touch screen of the same SPA (`:38-39`).
- **Persona(s):** `employee_self_service` (bound to one `person_id`); a person-less account is refused even at `/portal/me` (`employee-portal.service.ts:165-171`).
- **Reads:** `GET /portal/me`, `/me/attendance`, `/me/payslip`, `/me/advances`, `/me/leave-balances` (`app/src/api/employee.ts:83,100,118,131,147`); payslip trace reuses `GET /payslips/{id}/trace` (`:44-45,340`). Writes: leave request (`:172`), advance request (`:195`), both create phase-5 rows `status:'requested'` (`:161,183`). Side effects: leave → notification to `hr` (`employee-portal.service.ts:122-136`, kind `assignment`), advance → `payroll_accountant` (`:142-153`), scoped to the contract's department/site; all reads hard-scoped `person_id = me` (`:214,236,241,251`), never `data_scope` (`:38-41,58-70`).
- **Prerequisites (incl. empty/disabled texts):** authenticated session with `workflow.employee.view` and a person-linked account. Tabs «بياناتي / دوامي / قسيمتي / رصيد سلفتي / طلب إجازة» (`:167-173`). Empties: «لا يوجد عقد نشط على حسابك حالياً.» (`:245`), «لا يوجد دوام مسجَّل لهذه الفترة» (`:325`), «لا توجد قسيمة لهذه الفترة» (`:369`), «لا توجد سلف مسجَّلة» + «اضغط «طلب سلفة جديدة»…» (`:470`), «لا توجد أرصدة إجازات مسجَّلة» (`:572`).
- **Reached from / Leads to:** sidebar portal → «بوابة الموظف»; Home grid; TopBar global search. No outbound navigation; slip line traces open `WhyThisNumber` inline (`:421`).
- **Related screens:** N-1, P-5, P-6.
- **Important actions (Arabic verbatim):** month steppers «الشهر السابق»/«الشهر التالي» (`:64,74`, 44px); «طلب سلفة جديدة» (`:448`) modal (`:526`), «المبلغ المطلوب (د.أ)» required, «إرسال طلب السلفة» (`:533-534`), success «أُرسل طلب سلفتك — الحالة: …» (`:459-461`) — **no confirm, no reason**; «طلب إجازة جديد» (`:641`), «نوع الإجازة», «الرصيد المتاح لهذا النوع», «من تاريخ»/«إلى تاريخ», live balance checks and errors «الرصيد لا يكفي» / «تاريخ النهاية يجب أن يكون بعد تاريخ البداية أو يساويه.» (`:666-674`), «إرسال الطلب» disabled when `exceeds || days<=0` (`:683`), success «أُرسل طلبك ودخل طابور المراجعة — الحالة: …» (`:588`). «لماذا هذا الرقم؟» per line (`:421`); SS-employer line «معلوماتي — لا تُخصم من صافيك» (`:418`).
- **States / lifecycle:** leave `requested/approved/rejected/cancelled` (`:132-137`); advance `requested/under_review/approved/disbursed/completed/rejected/cancelled` (`:143-151`); attendance fallback labels (`:162-165`); `contentClass="text-sm"`, 44px fields (`:83,183`).
- **Doc-vs-code:** `docs/screens-ar.md:159` names S-1 «بوابة الموظف الذاتية» while the registry title is «بوابة الموظف» (`screens.ts:167`).
- **Open:** `employee-portal.service.ts:58-70` feeds money reads a synthetic `legal_entity` scope with empty roles/permissions, correctness resting on each read hardcoding `person_id = me` (file flags seeded empty `scopes` as OPEN, `:44-57`); multi-contract leave defaults to `contracts[0]` (server orders `effective_from DESC`, `:190-195`).

### N-1 — مركز الإشعارات (Notification centre)
- **Route / component / group:** `/portal/notifications` · `app/src/pages/portal/N01Notifications.tsx` · portal / «الإشعارات» (`screens.ts:168`); desktop.
- **Open permission:** `workflow.notification.read` **+ alsoPermission `portals.client.view`** (`screens.ts:168`; OR logic `ScreenGate.tsx:26-27`, `Sidebar.tsx:44`). The `alsoPermission` exists because the external realm can hold no `workflow.*` code (PD-454, `screens.ts:29-35`).
- **Write-action permissions:** `POST /notifications/{id}/read` and `/read-all` → `workflow.notification.update|portals.client.view` (`notifications.controller.ts:41,59`); read guarded the same OR (`:31`). Recipient is always the session's own `userAccountId`, never a parameter (`:16-17,37-38`).
- **Classification:** WIRED (P6-T14) (`N01Notifications.tsx:29`).
- **Purpose:** the single in-system notification surface; «in-system notifications are the ONLY channel» (§4.11 rules out email) (`:146-147`; `docs/screens.md:161`).
- **Persona(s):** any authenticated user; staff via `workflow.notification.*`, external via `portals.client.view`.
- **Reads/writes:** `GET /notifications?unread=&kind=&page=&limit=` (`notifications.ts:85`); `POST /notifications/{id}/read` (`:105`); `POST /notifications/read-all` (`:120`). Live badge transport: module-level `EventSource` on `/api/events` (`:131,150-164`), consumed by `StatusBar.tsx:35`. Server `unread_count` whole-set ignores filters; `total_row_count` honours `kind` not `unread` (`service.ts:5-24,91-93`). Opening a row auto-marks read (`N01:99-102`).
- **Prerequisites (incl. empty/disabled texts):** «لا توجد إشعارات مطابقة» + «جرّب تغيير الفلاتر أعلاه» (`:167`); loading (`:165`); error callout (`:151`).
- **Reached from / Leads to:** sidebar portal; StatusBar bell count (display only); TopBar bell `nav('/portal/notifications')` with a **hardcoded badge «7»** (`TopBar.tsx:102-104`); Home grid. Leads to: the drawer's «الانتقال إلى المرجع» — in-app paths via react-router `<Link>`, absolute URLs via `<a>` (`:207-228`).
- **Kinds (16):** `KIND_META` (`:43-60`); `NOTIFICATION_KINDS` from `@tajwal/contracts`; DB CHECK evolved from 14 (`0606:29-34`) to +`contract_expired` (`0609:10-15`) +`classification_missing` (`0613:5-10`).
- **Producers:** E-7 onboarding (`subscriptions.ts:143-162`), A-13/A-18 invitations (`external.service.ts:594-605`), approvals/escalation/close/batch (`approval.service.ts:415`, `escalation.job.ts:155,308,388`, `close-policy.service.ts:312`, `batch.service.ts:429`), device-silent (`subscriptions.ts:87-119`), S-1 requests (`employee-portal.service.ts:122-153`).
- **Important actions (Arabic verbatim):** kind filter «النوع»/«كل الأنواع» (`:110-115`); read segmented «الكل / غير مقروء / مقروء» (`:122-124`); «تحديد الكل كمقروء» (`:137`) disabled while pending or once zero unread (`:135`). **No confirm/reason.**
- **States:** unread rows tinted/dotted (`:175,186`); opening marks read then invalidates `['notifications']` (`notifications.ts:185-187`); badge rise in StatusBar (`StatusBar.tsx:40-49`).
- **Doc-vs-code:** `KIND_META` indexes without fallback (`:170,205,237`) — a served kind beyond the 16 labels throws; `StatusBar.tsx:69-71` still says «بيانات تجريبية — واجهة عرض فقط» and «قواعد الرواتب النشطة: إصدار 7» though the app is API-wired.
- **Open:** the `invitation` notification sets no `link`, so its drawer offers only «إغلاق»; it fires only for external invites with a `sponsor_user_id` (`external.service.ts:591-605`); TopBar bell «7» is static vs live StatusBar count (`docs/operations-guide/PROGRESS.md:53`).

## Module RP — Reporting (4 screens)

### RP-1 — مصمّم التقارير (Report designer)
- **Route / component / group:** `/reports/designer` · `app/src/pages/portal/RP1ReportDesigner.tsx` · portal / «التقارير» (`screens.ts:169`).
- **Open permission:** `reporting.report_definition.manage` (`screens.ts:169`) — INVENTED/UNBACKED (`api/test/authz/screen-permissions.spec.ts:68-72`; absent from `matrix.ts`). No API route exists (`api/src/surfaces/reporting/index.ts:1`). `ScreenGate` locks it once a session resolves.
- **Write-action permissions:** none persisted.
- **Classification:** reporting/read-only prototype (no persistence).
- **Purpose:** semantic fields + Layer-1 filter groups + grouping + totals with row counts.
- **Persona(s):** none realisable.
- **Reads:** seed only — `EMPLOYEES, PAYSLIPS, BILLING_LINES, ASSIGNMENTS, PATTERNS, siteById, clientById` (`RP1ReportDesigner.tsx:15,40-75`).
- **Creates/modifies:** none persisted; «حفظ كقالب» pushes local state and flashes (`:304-315`).
- **Prerequisites (incl. empty/disabled texts):** none server-side; preview empty «لا صفوف مطابقة»; group-empty hint; totals filtered warning naming the 42,368 JOD incident (`:502-506,563-569`).
- **Reached from:** sidebar; TopBar «تقارير» (`TopBar.tsx:25`); Home. **Leads to:** none; the save flash's claim the template is available in RP-2 is cosmetic (independent seed).
- **Related screens:** RP-2.
- **Important actions (Arabic verbatim):** «إعادة ضبط», «حفظ كقالب» (`:352-353,595-610`), tabs.
- **States:** none.
- **Doc-vs-code:** `docs/screens-ar.md:161` «مصمم التقارير المخصص» vs code «مصمّم التقارير»; PRD promises a server semantic layer + exports that do not exist.
- **Open:** the whole screen is a prototype (see L4 §1.3).

### RP-2 — مشغّل التقارير والتصدير (Report runner & exports)
- **Route / component / group:** `/reports/runner` · `app/src/pages/portal/RP2ReportRunner.tsx` · portal / «التقارير» (`screens.ts:170`).
- **Open permission:** `reporting.report.run` (`screens.ts:170`) — INVENTED/UNBACKED (`screen-permissions.spec.ts:71`; not in `matrix.ts`). No API route.
- **Write-action permissions:** none persisted.
- **Classification:** reporting/read-only prototype.
- **Purpose:** run one of 8 catalog templates, "export" Excel/PDF, manage recurring schedules.
- **Persona(s):** none realisable.
- **Reads:** seed only; live API only for name resolvers (`:15-22`).
- **Creates/modifies:** local state only; export only flashes «تم تصدير … إلى Excel/PDF» with no file and no request (`:166-169`). No job entity, no async status.
- **Prerequisites (incl. empty/disabled texts):** results empty «لم يُشغَّل هذا القالب بعد في هذه الجلسة» (`:253-258`).
- **Reached from:** sidebar; TopBar «تقارير» → «مشغّل التقارير» (`TopBar.tsx:26`). **Leads to:** none.
- **Related screens:** RP-1, R-10 (names a `rosterVariance` dataset, no link).
- **Important actions (Arabic verbatim):** «تشغيل», «تصدير Excel», «تصدير PDF», «جدولة جديدة» (in-system notification only) (`:236-240,291-293,353`).
- **States:** literal strings `نجاح`/`فشل جزئي`; schedule `active`/`lastOutcome`.
- **Doc-vs-code:** `docs/PRD.md:2015` promises server-rendered RTL Excel/PDF; code produces none.
- **Open:** prototype (L4 §1.3).

### RP-3 — سجل الاستثناءات والتجاوزات (Exceptions & overrides ledger)
- **Route / component / group:** `/reports/exceptions` · `app/src/pages/portal/RP3Exceptions.tsx` · portal / «التقارير» (`screens.ts:171`).
- **Open permission:** `reporting.exception.read` (`screens.ts:171`) — INVENTED/UNBACKED (`screen-permissions.spec.ts:70`; not in `matrix.ts`). No API route.
- **Write-action permissions:** none persisted.
- **Classification:** review / exception handling prototype.
- **Purpose:** one ledger of every deviation with actor/reason/before/applied/delta, plus a chase list.
- **Persona(s):** none realisable.
- **Reads:** seed only (`EMPLOYEES, SITES, REASON_CODES, USERS, SETTLEMENTS, ADVANCES, SS_ASSESSMENTS`), including 150 deterministic synthetic rows (`:14,39-103`). The real tables (`override`, `exception_ledger_entry`, `billing_correction`) exist but are NOT queried.
- **Creates/modifies:** local only.
- **Reached from:** sidebar; TopBar «تقارير» → «سجل الاستثناءات» (`TopBar.tsx:27`). **Leads to:** none.
- **Related screens:** P-4, P-7, B-6 (conceptually).
- **Important actions (Arabic verbatim):** filters, «توثيق السبب» modal (`:174,261-280`).
- **States (screen-local):** `معتمد/بانتظار مراجعة/مرفوض`; kinds `تسوية رواتب/سلفة غير موثقة/تجاوز وعاء ضمان/تجاوز يدوي`. The real state machine it models is `override.status ∈ proposed/approved/applied/rejected/void` (`api/src/kernel/audit/index.ts:121`).
- **Doc-vs-code:** `docs/screens-ar.md:163` «سجل الاستثناءات والتعديلات» vs code «سجل الاستثناءات والتجاوزات»; PRD lists the ledger among shipped reports and requires migrated historical deviations to appear — the screen reads none of those tables.
- **Open:** prototype (L4 §1.3).

### RP-4 — مستكشف سجل التدقيق (Audit explorer)
- **Route / component / group:** `/reports/audit` · `app/src/pages/portal/RP4AuditExplorer.tsx` · portal / «التقارير» (`screens.ts:172`).
- **Open permission:** `audit.audit_event.read` (`screens.ts:172`) — REAL and in the matrix: super_admin, project_manager, payroll_accountant, internal_auditor (`matrix.ts:808-813`).
- **Write-action permissions:** none.
- **Classification:** reporting/read-only audit review.
- **Purpose:** pick an entity instance and read its append-only audit timeline with before/after diffs, actor, action and reason.
- **Persona(s):** super_admin/PM/payroll_accountant/internal_auditor.
- **Reads (live):** `GET /audit?entity_type=&entity_id=&actor_id=&from=&to=&page=&limit=` (`app/src/api/audit.ts:82-112`), `GET /rule-sets` = `rules.rule_set.read` (`rule-set.controller.ts:74-75`). Five of six entity pickers still come from seed (`RP4AuditExplorer.tsx:13,48-55`).
- **Creates/modifies:** none.
- **Prerequisites (incl. empty/disabled texts):** empty «لا أحداث ضمن نطاق التصفية الحالي»; no-selection «اختر سجلاً ثم حدثاً من الخط الزمني» (`:274-290`).
- **Reached from:** sidebar; TopBar «تقارير» → «مستكشف التدقيق» (`TopBar.tsx:28`). **Leads to:** none (timeline entries select an event, not links).
- **Related screens:** A-9, P-4, P-11, B-2, C-1/C-2 (audit trails).
- **Important actions (Arabic verbatim):** entity-type buttons, search, filters «الفاعل»/«نوع الإجراء»/«من»/«إلى», timeline click, pager (`:230-270`).
- **States:** `AUDIT_ACTION_LABEL_AR`; append-only.
- **Doc-vs-code:** `docs/screens-ar.md:164` promises «عنوان الـ IP»; the code's `AuditEventRow` omits `ip` even though the server returns it (`app/src/api/audit.ts:23-36`; `api/src/kernel/audit/index.ts:383`).
- **Open:** «يوم دوام»→`attendance_day` and «قسيمة»→`payslip` entity types are not in `AUDIT_ENTITY_TYPES` (`packages/contracts/src/audit.ts:92-139`) and read empty; actor filter is seed ids, not `GET /users`.

## Non-registry screens & meaningful sub-screens

### Home — دليل شاشات النظام (Screen catalogue / landing)
- **Route / component / group:** `/` · `app/src/pages/Home.tsx` (no `screen` prop) · not in `SCREENS`; no sidebar group.
- **Open permission:** **none** — `App.tsx:11` routes `/` without `ScreenGate`; any authenticated session reaches it.
- **Classification:** non-screen landing/index; KPI/subtitle copy is static demo material («بيانات تجريبية، بلا قاعدة بيانات», `Home.tsx:36,80`), not wired.
- **Purpose:** navigation index of the full catalogue, filterable by device class and phase, with search (`:22-27`).
- **Persona(s):** anyone signed in (dev/reviewer-facing index).
- **Reads/Creates:** none; reads `SCREENS`/`MODULES` in-process (`:10-11`).
- **Prerequisites (incl. empty/disabled texts):** session established by AuthBoundary; module card renders only when `g.screens.length` (`:31`); «{rows.length} من {SCREENS.length} شاشة» (`:59-61`).
- **Reached from / Leads to:** root route and catch-all (`App.tsx:11,15`); TopBar «مساعدة → دليل الشاشات (81 شاشة)» → `/` (`TopBar.tsx:32`); post-login default landing. Leads to: every screen via `onClick={() => nav(s.path)}` (`Home.tsx:96`).
- **Important actions (Arabic verbatim):** search «ابحث في الشاشات…» matching `titleAr`/`id`/`summary` (`:23,42`); device segmented «الكل / سطح مكتب / لمس ميداني / مزدوجة» (`:47-52`); phase select `['الكل','P0','P1','P2','P3','P5','P6','P7','P8']` (`:14,54-58`).
- **Doc-vs-code conflicts:** hardcodes «81 شاشة» / «81/81» (`:36,80`) while the registry has 85 and counts dynamically via `SCREENS.length` (`:60`); same stale «81» in `TopBar.tsx:32` and `docs/screens.md:175,187`; `app/AGENTS.md:3` says 82.
- **Open/unclear:** Home lists **all** screens unfiltered by permission (`:22-27` filters only q/device/phase), so the full catalogue is visible to any signed-in user even though the sidebar hides it; clicking lands on `ScreenGate`'s locked card. The phase filter omits `P4` (`:14`) — P4 ships no screens.

### Login — تسجيل الدخول (Sign in)
- **Route / component / group:** none — rendered by `AuthBoundary` in place of the shell when no session resolves (`AuthBoundary.tsx:122`; «it replaces the app, it is not a route inside it», `Login.tsx:14-16`) · `app/src/pages/Login.tsx`.
- **Open permission:** **none** — auth endpoints carry no permission code (`matrix.ts:18-21`; `app/src/api/auth.ts:6-10`).
- **Classification:** WIRED login form; dev quick-login buttons are dev-only (`Login.tsx:70-72`).
- **Purpose:** establish the cookie session; realm select + credentials validated by the same `loginSchema` the API parses (`Login.tsx:4,59-61`; `auth.controller.ts:38`).
- **Persona(s):** staff «طاقم تجوال» and external «ممثل عميل» realms (`Login.tsx:96-98`; `REALM_LABEL_AR`, `auth.ts:23-26`).
- **Reads/Creates:** `POST /auth/login` (`auth.ts:122`); on success invalidates `['auth','me']` (`:127`) so AuthBoundary re-bootstraps `GET /auth/me` (`:87-91`). Server sets an httpOnly signed cookie (`auth.controller.ts:48-58`).
- **Prerequisites (incl. empty/disabled texts):** no session; AuthBoundary renders this on 401/403 or any confirm failure (`AuthBoundary.tsx:100-108,120-123`). Error box `TESTIDS.login.error` (`Login.tsx:110-114,150-154`).
- **Reached from / Leads to:** AuthBoundary when unauthenticated; AcceptInvitation success `navigate('/', { replace: true })` (`AcceptInvitation.tsx:62`). Leads to: on success AuthBoundary renders `App`, returning to a parked deep link (`AuthBoundary.tsx:110-113,124-125`).
- **Important actions (Arabic verbatim):** «النطاق» realm select (`:94-99`), «اسم المستخدم» required (`:102-104`), «كلمة المرور» required (`:106-108`), «دخول» (`:116-119`); dev-only «دخول كمشرف عام (تجريبي)»/«دخول كموارد بشرية (تجريبي)» under «للتطوير فقط» (`:37-49,121-143`).
- **States:** `pending = login.isPending || isSubmitting` disables inputs/buttons (`:68,134`).
- **Open/unclear:** login response is `{user, realm}` only; roles/permissions/scopes are not reconstructed client-side but re-read via `/auth/me` (`auth.ts:124-127`) — a deliberate extra round-trip.

### AcceptInvitation — تفعيل الحساب (Activate account)
- **Route / component / group:** `/accept-invitation` — **not a `<Route>`**: matched by `AuthBoundary` on `location.pathname === ACCEPT_INVITATION_PATH` and rendered outside `<Routes>` (`AuthBoundary.tsx:82,118`; `app/src/lib/invitation-link.ts:16`). Params `?u=<userId>&t=<token>` (`invitation-link.ts:19`; `AcceptInvitation.tsx:30-31`).
- **Open permission:** **none** — «the token IS the authentication» (`AcceptInvitation.tsx:16-17`); the API route is `@Public()` (`users-admin.controller.ts:165-177`).
- **Classification:** WIRED; «The public half of the invitation flow» (`:13`).
- **Purpose:** set the first password for an invited account, spending the one-time token.
- **Persona(s):** anyone opening an invitation link, unauthenticated (`AuthBoundary.tsx:78-82`).
- **Reads/Creates:** `POST /users/{id}/accept-invitation` with `{token, password}` (`app/src/api/users.ts:371-384`); response is a plain `UserRow`, not a session (`:364-369`). Server `acceptInvitation` (`phase1.ts:192-204`); staff branch spends the invitation + audit `update` (`users.admin.service.ts:510-524`); external branch delegates and starts the re-verify clock (`:503-507`; `phase1.ts:318-323`). Token spend validates hash+expiry and nulls the columns (`external.service.ts:1023-1048`).
- **Token store:** hash + 72h expiry on `user_account` (`0107:54-67`); hashing `invitationTokenHash` (`external.service.ts:166`); TTL «the invitation link is good for 72 hours» (`phase1.ts:124`).
- **Prerequisites (incl. empty/disabled texts):** `u` and `t` present, else «رابط غير صالح» state (`:39-51`).
- **Reached from / Leads to:** the one-time link in `InvitationLinkModal` («هذا الرابط يظهر مرة واحدة فقط…», `InvitationLinkModal.tsx:59-64`), opened from A-13 (`A13Users.tsx:931`) and A-18 (`A18ExternalUsers.tsx:525`). Leads to: «تم تفعيل الحساب» then «الذهاب لتسجيل الدخول» → `navigate('/', { replace: true })` (`:53-67`).
- **Related:** Login (first login after activation), A-13/A-18 (issuers).
- **Important actions (Arabic verbatim):** heading «تفعيل الحساب» + «حدّد كلمة مرور لإكمال قبول الدعوة» (`:88-89`); «كلمة المرور الجديدة» required, inline error «12 حرفاً على الأقل (الحالي: n)» (`:92-104`; `MIN_PASSWORD_LENGTH=12` `:10`); «تأكيد كلمة المرور» with «كلمتا المرور غير متطابقتين» (`:106-114`); «تفعيل الحساب» (`:122-125`); `canSubmit` requires ≥12 chars and match (`:70-72`). **No confirm/reason.**
- **States:** invalid link / success / form (`:39-68`); error «تعذّر تفعيل الحساب» (`:139-143`). Lifecycle: invite (hash+expiry+`status='invited'`, `external.service.ts:543-561`; staff `users.admin.service.ts:350-386`) → resend mints fresh token (`phase1.ts:182-190`) → accept moves to `active` (`users.admin.service.ts:519-522`) → ordinary Login.
- **Doc-vs-code conflicts:** `external.service.ts:126` and `phase1.ts:126` still comment `expiresAt` as `external_user_link.invitation_expires_at`, but 0107 moved those to `user_account` (`0107:54-67`); `0107:36-37` + PD-37 promise a phase-6 `invitation_token` table, but no such migration exists (`glob api/db/migrations/*invitation*` → only 0107).
- **Open/unclear:** the page sends no session, so a user must still complete Login afterward (by design, `:22-25`); no client-visible rate limit (phase-1 spec calls for one on `/accept-invitation`, server-side).

### Shell & navigation surfaces (not screens)
- `ScreenGate` LockedScreen — the URL-accessible locked card («هذه الشاشة خارج صلاحياتك الحالية» / «مقفل», `ScreenGate.tsx:34-49`).
- Shell (not screens): Sidebar (`Sidebar.tsx`), TopBar (`TopBar.tsx`), StatusBar (`StatusBar.tsx`).
- Help surface: TopBar menu «مساعدة → دليل الشاشات» (`TopBar.tsx:32`).
- Every route is generated from `SCREENS`: `<Route path={s.path} element={<ScreenGate screen={s} />} />` (`App.tsx:12-14`), gated on `permission`/`alsoPermission` (`ScreenGate.tsx:24-31`). Home renders every screen and calls `nav(s.path)` (`Home.tsx:22-27,94-97`); TopBar «دليل الشاشات» → `/` (`TopBar.tsx:32`); catch-all `*` → `/` (`App.tsx:15`). Sidebar filters `navTree()` by `me.permissions` (`Sidebar.tsx:34-50,56`).

### Meaningful non-registry sub-screens / modals / wizards found by the lanes
- **A domain (L1 §2.1):** A-2 department drawer (item editor + close modal, effectively a sub-screen, `A02Sites.tsx:817-1003`); A-6's 9 tabs (each lookup kind is its own editable surface within one screen, `A06Lookups.tsx:74-120`); A-8 annual overview + impact modal + per-contract recognition matrix (`A08Holidays.tsx:838-908,977-993,136-144`); A-10 rule-editor sub-components `rule-editor/{ConditionBuilder,ParamsForm,paramSchema,targeting,vocab}` (three-layer builder split across files, no separate route); A-13 tabs + `GrantsEditor` drawer + `InvitationLinkModal` (`A13Users.tsx:99-103`; `A13/GrantsEditor.tsx`; `InvitationLinkModal.tsx`); A-18 tabs (`A18/Delegations.tsx`) + invite/offboard modals (`A18ExternalUsers.tsx:460-522`; `A18/Delegations.tsx:375-455`).
- **E/R domain (L2 §2.11):** E-7 review/capture wizard (same route; `showReview`/`showQueue`/`showCapture` modes, `E07FieldOnboarding.tsx:199-203`; reject modal `:1150-1178`); E-8 preview modal `معاينة كشف المباشرة — قبل التثبيت` (`E08Mobilization.tsx:567`); E-2's five in-page tabs (`SideTabs`, `E02EmployeeFile.tsx:534-585`; no routes); E-3 add/amend/close/allowances/amend-allowance/end-allowance modals (`E03ContractLinking.tsx:749-1351`); E-5 ack checkbox + danger button (`E05DuplicateMerge.tsx:449-506`); R-2 create dialog + segments editor + generate dialog (`R02Cycles.tsx:604,165-177,553-757`); R-3 details modal + mark-duplicate dialog (`R03Patterns.tsx:111,425`); R-5 create/split/close drawers (`R05AssignmentTimeline.tsx:593,665`); R-6 two-step setup→preview (`R06Flip.tsx:84,322-443`); R-9 declaration editor modal `app/src/pages/roster/R09/DeclarationEditorModal.tsx`; R-8 help modal `app/src/pages/roster/R08SpecialMonths.help.tsx`.
- **T domain (L3 non-registry surfaces):** Paste confirm dialog `app/src/pages/attendance/T01/PasteConfirmModal.tsx` (T-1's mandatory preview/confirm; apply requires a reason code and `expected_change_count`, `packages/contracts/src/attendance/grid.ts:567-589`); `MidnightPhChoice` payload `app/src/pages/attendance/queue-payloads/MidnightPhChoice.tsx` (T-7's priced midnight/PH decision; `POST /classification/midnight-ph/{id}/decide`, reason mandatory, locked period disables it, `:112,240-248`); `UnauthorisedOvertime` payload `app/src/pages/attendance/queue-payloads/UnauthorisedOvertime.tsx` (only action is a link to `/admin/ot-authorisations`, `:33,158`); `ClassificationCoverageCallout` `app/src/pages/attendance/ClassificationCoverageCallout.tsx` (shared coverage/rerun control on T-1/T-4; «صنِّف الآن»/«أعد التصنيف» enqueue `POST /classification/requests`, `:102-144,161-172`; withholds rerun on a closed month `:93-100`); `T01/logic.ts`, `T07/logic.ts`, `queue-payloads/`, `T02/` (pure decision helpers); PWA outbox/cache `app/src/pwa/**` (the real store behind T-10/T-11).
- **P/B/C/RP domain (L4 screen-like routes/modals/sub-pages NOT in `screens.ts`):** `app/src/pages/payroll/P04/` subfolder — `NegativeNetDecision.tsx` (`NegativeNetDecisionDialog` shared by P-2 and P-4 with `mode:'p2'|'p4'`; `NegativeNetDecisionPanel` P-4 only), `Overrides.tsx` (`OverrideStrip`, `OverrideModal`, `VoidOverrideModal`), `vocab.ts` (display vocabulary). P-2/P-11 classification override modal; P-4 print-preview modal; P-5 new-request + approval modals; P-6 window/request/review/voucher/installments/recovery modals; P-7 create/edit modals; P-8 acknowledge/override drawers + trace + wage-bounds modals; P-9 add-participant modal; B-1 billable modal; B-2 issue/cancel/supersede modals; B-3 item/usage modals; B-6 wizard + void modal; B-7 quotation editor + accept preview + supersede modals; C-1/C-2 batch/reject/history drawers. No additional route paths exist beyond the 26 registry rows (P/B/C/RP); `hideFromNav` is used only by E-2. TopBar «تقارير» links RP-1..RP-4 unconditionally including the three locked/unbacked ones (`app/src/shell/TopBar.tsx:24-30`).

---

## UNRESOLVED items

- **RESOLVED-1 — A-9 / A-10 / A-21 / RP-4 evidence tier.** L5 §2's first-pass roll-up sentence listed them as (b); its per-screen rows (written after the untracked rules-engine and run-02 QA material was added) mark them **c** — A-9 run-02 B03/B06/B08, A-10 B04, A-21 B13 (`qa/full-lifecycle-runs/2026-09-27-run-02/journey-log.md:309-310`), RP-4 via the audit API walks. The orchestrator verified the rows; the roll-up above follows them.
- **UNRESOLVED-2 — screen gate on a write code.** The registry's own rule says a read screen gates on its read code (`screens.ts:12-15`), yet A-7, A-10, A-12, A-15, A-17, A-20, A-21, P-2, P-7, P-13, B-3 and the three RP screens gate on write/manage/run codes. L1 §8.8 asks which convention is intended; the code literally does use the write codes, so both the rule and the practice are recorded, unresolved by source. (For E-9 and RP-1..RP-3 the gate code is additionally **unbacked** — `payroll.opening_balance.manage`, `reporting.*` — absent from `matrix.ts`; `screen-permissions.spec.ts:68-79`.)
- **UNRESOLVED-3 — T-7 queue-kind count.** The registry summary says «عشرون نوع طابور» (twenty, `screens.ts:131`) and `docs/phases/phase-3-attendance/gate.md:162` says twenty, while the contract `QUEUE_KINDS` has **29** kinds (`packages/contracts/src/attendance/enums.ts:216-249`; phase 3 alone ships 15, `:299-315`). Code wins per the synthesis rule; the registry/doc wording is stale. Not a lane-vs-lane contradiction, recorded for completeness.
- **UNRESOLVED-4 — E-9 / RP-1..RP-3 writability.** L5 marks E-9, RP-1, RP-2, RP-3 tier **(e)** and L2/L4 confirm no API; E-9's permission is unbacked and RP-1..RP-3's are unbacked. They are described here as prototypes only, never as existing features.




