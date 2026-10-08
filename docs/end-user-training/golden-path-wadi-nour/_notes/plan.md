# Golden Path lesson plan — Phase C

**Folder:** `docs/end-user-training/golden-path-wadi-nour/`  
**Fictional scenario:** Wadi Nour training site; one monthly-paid Shifts employee; September 2026.  
**Maintainer-only case mapping:** selected run alias E20, C01 fixed day crew; C04-A proves the 168-hour requirement. The learner pages use no run alias or real employee identifier.

## Course order — 23 lessons

Every screen title and menu breadcrumb below is from current `app/src/nav/screens.ts`. UI labels within the pages have source-file annotations in each HTML comment and are checked in `_notes/label-check.txt`.

| # / file | Title | Screen code — current title — menu path | Role / login | Creates or checks; exact values |
|---|---|---|---|---|
| 00 `00-start.html` | الدخول والأدوار | No Tajwal screen | All roles; account map and login preparation | Account table for seven required roles; seed password convention; no writes. |
| 01 `01-client-contract.html` | العميل والعقد التجاري | A-1 — العملاء والعقود التجارية — الإدارة والإعدادات → العملاء والمواقع | `super_admin`, U-152 عبدالله الطراونة | Client شركة أفق الوادي للتدريب / GP-CLIENT-01; commercial contract GP-CC-2026, 2026-09-01 to 2027-01-01 exclusive. |
| 02 `02-site-department-package.html` | الموقع والقسم وحزمة العمل | A-2 — المواقع والأقسام — الإدارة والإعدادات → العملاء والمواقع; A-3 — حزم العمل وأوامر الشراء — same path | `super_admin`, U-152 | Site GP-SITE-01; department GP-OPS-01 opens 2026-09-01; package name “حزمة تشغيل وادي النور”, PO GP-PO-01, 2026-09-01..2027-01-01. |
| 03 `03-title-grade.html` | المسمى والدرجة | A-5 — المسميات الوظيفية والدرجات — الإدارة والإعدادات → المرجعيات | `hr`, U-133 ريم الشوابكة | Title GP-OP-01 مشغّل مرافق تدريبية; leave optional English title blank; grade GP-G1; no title default rate. |
| 04 `04-scopes-chain.html` | نطاقات البيانات وسلسلة الاعتماد | A-13 — المستخدمون والأدوار والصلاحيات — الإدارة والإعدادات → الوصول والحوكمة; A-14 — سلاسل الاعتماد — same path | `super_admin`, U-152 | U-140 client GP-CLIENT-01; U-112 and U-121 site GP-SITE-01; each from 2026-09-01 open-ended. Client-wide GP-WN-2026 chain from September 1; four stations: site supervisor preparer → department head supervisor → HR → client representative; each required, single approver, no SLA/escalation. |
| 05 `05-client-rep.html` | دعوة ممثل العميل | A-18 — المستخدمون الخارجيون والتفويضات — الإدارة والإعدادات → الوصول والحوكمة | `super_admin` U-152 creates; `external_client_rep` gp.rep signs in | Invite display ممثل وادي النور, email gp.rep@wadi-nour.example, login gp.rep; activate promptly through one-time link (72h); automatic client scope GP-CLIENT-01. Later, C-2 shows the Arabic department name under «القسم». |
| 06 `06-shifts.html` | أنواع الشفتات | R-1 — أنواع الشفتات — الروستر والمطلوب → تعريف الروستر | `project_manager`, U-140 فادي النسور | DY 06:00–18:00 (12h); HP 12:00–18:00 (6h); HM 06:00–12:00 (6h). |
| 07 `07-cycle.html` | دورة الأربعة عشر يوم | R-2 — تعريفات الدورات — الروستر والمطلوب → تعريف الروستر | `project_manager`, U-140 | GP-A1; 14 days; site GP-SITE-01, scope GP-OPS-01; anchor 2026-09-06; HP×1, DY×6, HM×1, rest×6. |
| 08 `08-pattern.html` | توليد نمط أيلول | R-2 — تعريفات الدورات and R-3 — سجل الأنماط — الروستر والمطلوب → تعريف الروستر | `project_manager`, U-140 | Generate GP-A1-2026-09, monthly slice 2026-09-01..2026-09-30 from GP-A1; 168 roster hours. R-5 selects the generated pattern, not the raw cycle. |
| 09 `09-employee-onboarding.html` | تسجيل الموظف واعتماده | E-7 — التسجيل الميداني — الموظفون والعقود → الحشد والميدان; E-1 — سجل الموظفين — الموظفون والعقود → ملفات الموظفين | `site_supervisor`, U-121 creates; `hr`, U-133 approves | Fictional رائد الوادي, hire 2026-09-01, site GP-SITE-01. Upload local synthetic PDFs only; no national ID, phone, bank, or invented employee number. HR approval assigns the number. |
| 10 `10-ss-contract.html` | الضمان الاجتماعي وعقد العمل | E-2 — ملف الموظف (opened from E-1 «فتح الملف الكامل»); E-3 — ربط وإدارة العقود المتعددة (opened from E-2 «إدارة العقود») | `hr`, U-133 | Create the September-only contract with site/department/title/grade/package GP-SITE-01/GP-OPS-01/GP-OP-01/GP-G1/حزمة تشغيل وادي النور; 2026-09-01..2026-10-01; attendance type شفتات; monthly 780.1000 دينار; SS enrolled, wage 780.1000, enrollment September 1; no allowance. E-3 assigns its own internal id; there is no editable employment-contract code. |
| 11 `11-assignment.html` | إسناد النمط | R-5 — خط زمن الإسنادات — الروستر والمطلوب → التخطيط والإسناد | `project_manager`, U-140 | Assign the generated pattern GP-A1-2026-09 to the September contract selected by its displayed title/site/department/effective-date row; start 2026-09-01, then close at exclusive 2026-10-01. |
| 12 `12-device-badge.html` | جهاز البصمة وربط البطاقة | A-15 — أجهزة البصمة والتسجيل — الإدارة والإعدادات → الأجهزة والدوام; E-4 — ربط معرّفات البصمة — الموظفون والعقود → الهوية والربط | `project_manager` U-140 creates device; `hr` U-133 maps badge | One BioTime reader GPBIO001, قارئ وادي النور, model GP-Reader-01, site GP-SITE-01; position بوابة الموقع; source نظام الموارد البشرية. Badge 88888888 mapped only to رائد الوادي / GPBIO001 from September 1 to October 1 exclusive. |
| 13 `13-attendance-import.html` | استيراد ملف BioTime | T-5 — وحدة استيراد البصمة — الدوام والحضور → البصمة والتنظيف | `project_manager`, U-140 | `files/wadi-nour-september-2026-biotime.xlsx`; template تصدير BioTime; source device GPBIO001; preview 32 valid rows, 16 check-ins and 16 check-outs, no warnings. No CSV fallback. |
| 14 `14-daily-sheets.html` | إرسال كشوف الدوام اليومية | T-2 — كشف الدوام اليومي للقسم — الدوام والحضور → الكشوف | `site_supervisor`, U-121 | Send exactly Sep 6–13 and Sep 20–27 (16 attendance days). One detailed day, then repeat by date; no range sign action in T-2. |
| 15 `15-internal-approvals.html` | اعتماد القسم والموارد البشرية | T-16 — صندوق الاعتماد — الدوام والحضور → الكشوف | `department_head`, U-112 then `hr`, U-133 | Batch-approve the 16 sheets at station 2 then station 3; include a reason; route each batch only to the next station. |
| 16 `16-client-approval.html` | اعتماد ممثل العميل | C-2 — بوابة العميل — الكشف الشهري — البوابات والتقارير → بوابة العميل | `external_client_rep`, gp.rep | Client representative batch-approves the same 16 sheets at the final station after U-112 and U-133. |
| 17 `17-review-classification.html` | مراجعة الطوابير وتصنيف الشهر | T-7 — إجراءات تحت التحقق — الدوام والحضور → البصمة والتنظيف; T-4 — شهر الموظف الواحد — الدوام والحضور → الكشوف | `project_manager`, U-140 | September 2026; T-7 clear; T-4 complete; required/actual/basic 168.0h; 0 OT; 16 work days and 14 rest days. |
| 18 `18-ss-readiness.html` | مراجعة حد الضمان الاجتماعي | P-8 — تقدير الضمان الاجتماعي — الرواتب والصرف → الاستحقاقات | `payroll_accountant`, U-104 أحمد الرياحي | Before P-2, read only the effective wage ceiling; no employee assessment row exists yet. Do not edit bounds in lesson. |
| 19 `19-payroll-run.html` | تشغيل الرواتب | P-2 — تشغيل الرواتب — الرواتب والصرف → الدورة والاحتساب | `payroll_accountant`, U-104 | September 2026, GP-OPS-01, version الصرف. Expected completed; no classification override. |
| 20 `20-payslip.html` | قراءة قسيمة الراتب | P-4 — قسيمة الراتب (السلب) — الرواتب والصرف → الدورة والاحتساب | `payroll_accountant`, U-104 | Basic 780.1000; no OT line (0 quantity); worker SS 58.5075; tax 1.5050; employer SS display 111.1642; gross 780.1000; deductions 60.0125; net 720.0875 دينار. |
| 21 `21-period-close.html` | إقفال الفترة | P-11 — إقفال الفترة — الرواتب والصرف → الصرف والإقفال | `payroll_accountant`, U-104 proposes; `hr`, U-133 approves | Period GP-OPS-01 / 2026-09; completed payment run; approval by a different identity freezes the payment version. Stop before settlement/payment file. |
| 22 `22-cheat-sheet.html` | ملخّص الرحلة كاملة | No Tajwal screen | Read-only; U-104 reviews the result | One-page order, role handoffs, 168h and expected 720.0875 net. |

## Full fictional value set

| Object | Training value |
|---|---|
| Client | شركة أفق الوادي للتدريب — `GP-CLIENT-01` |
| Commercial contract | `GP-CC-2026`; valid from `2026-09-01` through exclusive `2027-01-01` |
| Site | موقع وادي النور التدريبي — `GP-SITE-01`; English Wadi Nour Training Site; no coordinates; no site profile (`بدون بروفايل`) |
| Department | قسم التشغيل التدريبي — `GP-OPS-01`; opens `2026-09-01`; no close date; inside base contract |
| Work package | Name `حزمة تشغيل وادي النور`; PO `GP-PO-01`; client GP-CLIENT-01 / contract GP-CC-2026; Sep 1 to exclusive Jan 1, 2027; no budget ceiling. There is no separate code field in A-3. |
| Job title / grade | مشغّل مرافق تدريبية — `GP-OP-01`; optional English title blank; grade `GP-G1` / الدرجة التدريبية الأولى; no default title rate |
| Employee | رائد الوادي (fictional); hire/start date `2026-09-01`; employee number generated by HR; no national ID, phone, bank account or IBAN |
| Employment contract | E-3-created internal id (not user-entered); identify the September contract in R-5 by title/site/department/effective date; site GP-SITE-01; department GP-OPS-01; title/grade GP-OP-01/GP-G1; work package “حزمة تشغيل وادي النور”; `شفتات`; monthly salary `780.1000 دينار`; Sep 1 to exclusive Oct 1; basic only |
| SS profile | enrolled; registered wage 780.1000; enrollment date Sep 1; worker rate 7.5%, employer rate 14.25%, 2026 ceiling 3,733.0000 |
| Shifts | DY نهاري كامل 06:00–18:00; HP نصف نهاري مسائي 12:00–18:00; HM نصف نهاري صباحي 06:00–12:00 |
| Cycle | `GP-A1`, 14 days, site GP-SITE-01, department GP-OPS-01, anchor `2026-09-06`; HP×1 → DY×6 → HM×1 → rest×6 |
| Generated pattern | `GP-A1-2026-09`; monthly slice Sep 1–30; 168 required roster hours |
| Assignment | September contract selected by its R-5 row label → GP-A1-2026-09; start Sep 1, separately closed on exclusive Oct 1 |
| Approval chain | `GP-WN-2026`; client-wide scope GP-CLIENT-01; effective Sep 1; preparer site_supervisor → supervisor department_head → HR hr → client_rep external_client_rep; all required, single, no rotation/escalation/SLA |
| Device / badge | Serial `GPBIO001`; قارئ وادي النور; model `GP-Reader-01`; GP-SITE-01; بوابة الموقع; HR source; badge `88888888` mapped for Sep 1..exclusive Oct 1 |
| External user | `gp.rep` / ممثل وادي النور; placeholder email `gp.rep@wadi-nour.example`; invitation link copied once; automatic client scope; user-created password >=12 characters |
| Data scopes | U-140 client GP-CLIENT-01; U-112 and U-121 site GP-SITE-01; `valid_from=2026-09-01`, open-ended; U-104/U-133/U-152 retain checked-in broad legal-entity scope |
| Payroll exclusions | no leave, advance, allowance, manual deduction, rest-day work, public-holiday work, authorized or unauthorized OT, unmatched punch, T-6 correction, or classification override |

### Attendance — every date of September 2026

September 2026 begins Tuesday. The A1 anchor is Sunday September 6. The month slice has 12 full shifts and four half shifts: `12 × 12 + 4 × 6 = 168 hours`. Exact boundary punches have no early/late minutes or overtime.

| Date | Roster | In | Out | Hours |
| 2026-09-01 | Rest | — | — | 0 |
| 2026-09-02 | Rest | — | — | 0 |
| 2026-09-03 | Rest | — | — | 0 |
| 2026-09-04 | Rest | — | — | 0 |
| 2026-09-05 | Rest | — | — | 0 |
| 2026-09-06 | HP | 12:00 | 18:00 | 6 |
| 2026-09-07 | DY | 06:00 | 18:00 | 12 |
| 2026-09-08 | DY | 06:00 | 18:00 | 12 |
| 2026-09-09 | DY | 06:00 | 18:00 | 12 |
| 2026-09-10 | DY | 06:00 | 18:00 | 12 |
| 2026-09-11 | DY | 06:00 | 18:00 | 12 |
| 2026-09-12 | DY | 06:00 | 18:00 | 12 |
| 2026-09-13 | HM | 06:00 | 12:00 | 6 |
| 2026-09-14 | Rest | — | — | 0 |
| 2026-09-15 | Rest | — | — | 0 |
| 2026-09-16 | Rest | — | — | 0 |
| 2026-09-17 | Rest | — | — | 0 |
| 2026-09-18 | Rest | — | — | 0 |
| 2026-09-19 | Rest | — | — | 0 |
| 2026-09-20 | HP | 12:00 | 18:00 | 6 |
| 2026-09-21 | DY | 06:00 | 18:00 | 12 |
| 2026-09-22 | DY | 06:00 | 18:00 | 12 |
| 2026-09-23 | DY | 06:00 | 18:00 | 12 |
| 2026-09-24 | DY | 06:00 | 18:00 | 12 |
| 2026-09-25 | DY | 06:00 | 18:00 | 12 |
| 2026-09-26 | DY | 06:00 | 18:00 | 12 |
| 2026-09-27 | HM | 06:00 | 12:00 | 6 |
| 2026-09-28 | Rest | — | — | 0 |
| 2026-09-29 | Rest | — | — | 0 |
| 2026-09-30 | Rest | — | — | 0 |
**Attendance file:** `files/wadi-nour-september-2026-biotime.xlsx`, parser `تصدير BioTime`, serial GPBIO001, badge 88888888; 32 event rows across the 16 attendance dates (parser accepts the BioTime export order), 16 check-in + 16 check-out. A no-DB parser check returned 32 rows, no batch error and no warnings; see `resolutions.md` §9 and `_notes/label-check.txt` for UI sources.



## Accounts used and evidence

| Role | Checked-in account | Seed display name | Why |
|---|---|---|---|
| `super_admin` | U-152 | عبدالله الطراونة | Client/site/reference setup, scopes, chain, A-18 invite |
| `hr` | U-133 | ريم الشوابكة | Onboarding approval, employee file, HR station, P-11 approval |
| `project_manager` | U-140 | فادي النسور | Roster, attendance import, and T-7/T-4 review |
| `site_supervisor` | U-121 | سامي العبادي | Onboarding draft and daily sheet preparer |
| `department_head` | U-112 | م. خلدون المجالي | Internal approval station 2 |
| `payroll_accountant` | U-104 | أحمد الرياحي | P-8, P-2, P-4, P-11 proposal |
| `external_client_rep` | Seed U-171 م. زياد حدادين exists; course uses A-18-created gp.rep | ممثل وادي النور | U-171 is scoped to CL-02; gp.rep is scoped automatically to GP-CLIENT-01 for C-2 |

Seed role bindings come from `api/db/seed/accounts.ts`; demo display names come from `packages/seed-data/src/core.ts`; Arabic role names come from `api/db/seed/access-control.ts`. There is a presentation mismatch in the static demo-data card: U-140 displays a billing label and U-152 an auditor label there, while the authentication seed binds them to `project_manager` and `super_admin`. Use the actual account-role seed for authorization. Internal passwords use `SEED_DEFAULT_PASSWORD`; the `.env.example` sample is not a guaranteed deployed password. Quick-login buttons are dev-only and only appear when Vite credentials are configured.

## Month selection and course validity

September 2026 is the training month, anchored on Sunday 2026-09-06. P-2 can reach the earliest available payroll-data month after the September records exist. P-11 opened from the menu offers only the current month and two months before it. Walk this course by 2026-11-30. After that, shift the month forward, re-anchor to a Sunday, preserve the cycle and 16 work dates, then update every dated object and the punch file. No earlier-month contract or close is created.

## Visual assets and local use

- Copy `docs/end-user-training/assets/training.css` into the course and remove the remote Google Fonts import, so pages work offline from `file://`.
- Build a course-local `assets/course.js` manifest and navigation script, plus `assets/course-manifest.json`; progress storage is optional and guarded when `file://` disallows local storage.
- No bitmap assets are copied. The existing course asset folder is a layout reference only; none of its learner files or identity-bearing material is copied. The local PDF placeholders and BioTime workbook are generated for this scenario.

## Grounded assumptions and open points

- Current main's tax seed is present and its default income-tax rule is enabled: 1.5050 JOD is expected. If effective brackets are absent, P-2 halts; do not use zero-tax arithmetic.
- Current main's SS bound seed has ceiling 3,733 and rates 7.5%/14.25%, but the seed rows are `confirmed=false`. A trainer must verify the bound is active in the tenant; the lesson does not write statutory values.
- All internal U accounts exist in the checked-in seed; the runtime password remains environment-configured and cannot be grounded to a checked-in secret. A-18 can create/invite a scoped external user; its link is single-use and expires after 72 hours.
- Current seed role bindings for U-140/U-152 differ from the display labels in the static seed-data user table; authorization source is `api/db/seed/accounts.ts`.
- Current main can select September after attendance data is present. That date-picker conclusion assumes seeded attendance remains available for the training tenant.
- Final payroll assumes current-main tax brackets, default tax rule, active SS bound, full A-14 approvals and exactly the 16 full-attendance days.
