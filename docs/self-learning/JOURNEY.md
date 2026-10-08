---
type: journey
cohort: "[[COHORT]]"
batch: "[[BATCH-1]]"
order_basis: "docs/end-user-training/محمد-ابراهيم-محمد-علاونه/PLAN.md (Opus-reviewed 25 Sep) + docs/system-operational-map/OPERATIONAL-LIFECYCLE.md, adapted to a multi-person real cohort"
statuses: [not_started, created, practiced, verified]
updated: 2026-10-01
---

# Operational journey — Batch 1

Order of the real work, not of the sidebar. Screen titles and menu groups come from `app/src/nav/screens.ts`; verify fields/buttons in the screen file **before** giving the step (memory rule: lessons are validated against code).
A step's `status` moves `not_started → created` (learner saved it) `→ practiced` (done for every batch member) `→ verified` (checked against the oracle or DB).
Accounts: only the ones verified in code are filled in; for the rest, check `api/test/authz/matrix.ts` at the step. U-160 is suspended in the fresh DB.

Chain: Client → commercial contract → site/department → job title → shift → cycle → pattern → person → employment contract → assignment → required hours → device → badge → import → punches → attendance/classification → leave/OT/rest acceptance → daily sheet → payroll → payslip → settlement → disbursement → close → billing.

| Step | Business action | Screen (menu group) | Account | Creates / checks | Oracle | Status |
|---|---|---|---|---|---|---|
| J-01 | Create the client | A-1 العملاء والعقود التجارية (العملاء والمواقع) | U-152 (org.client.create: super_admin, project_manager) | client | name = SALARY!BW | created |
| J-02 | Create the commercial contract | A-1, «إنشاء عقد» | U-152 | commercial contract | dates: convention (no source) | created |
| J-03 | Job titles حداد, كهربائي, سائق غارفة (+ grade/price if the screen requires) | A-5 المسميات الوظيفية والدرجات (المرجعيات) | verify | 3 job titles | SALARY!AT | created |
| J-04 | Price list — only if a later save requires it | A-4 قوائم الأسعار | verify | price list | no source rate → convention | skipped |
| J-05 | Decide the site profile (PHOSPHATE draft vs default) — Q-06 | A-11 بروفايلات المواقع (محرّك القواعد) | verify | profile choice | rest ×1.25 vs ×1.5 | verified |
| J-06 | Site + department — Q-05 | A-2 المواقع والأقسام | verify | site, department(s) | SALARY!AS / export departments | created |
| J-07 | Shift types: day 06–18, night 18–06, half 12–18, half 06–12 — Q-03 | R-1 أنواع الشفتات (تعريف الروستر) | verify | 4 shift types | [[COHORT]] shift windows | created |
| J-08 | Cycles B1, B2, B3, A1 | R-2 تعريفات الدورات | verify | 4 cycles | [[COHORT]] pattern shapes | created |
| J-09 | Patterns with anchors that reproduce July | R-3 سجل الأنماط (generated from R-2 «توليد») | verify | 4 patterns | oracle `roster.roster_hours_by_day` | verified (learner: totals match) |
| J-10 | Register the 4 people; HR approves | E-7 التسجيل الميداني (الحشد والميدان) | create: verify; approve: U-133 | 4 persons | names verbatim | verified (SELECT) |
| J-11 | Banks in A-6 (J-11a), then each file's disbursement channel in E-2 (J-11b); SS moves to J-12 | A-6 القوائم المرجعية + E-2 ملف الموظف | U-133 | person details | SALARY!BU, channel | partial (2 of 4; learner chose to skip the rest for now) |
| J-12 | Employment contracts: شفتات, monthly salary, OT-eligible | E-3 ربط وإدارة العقود المتعددة | U-133 | 4 contracts | SALARY!C, AU | verified (SELECT) |
| J-13 | Opening leave balances (annual from Annual!AJ, sick from Sick!AJ) if the screen supports it | E-9 الأرصدة الافتتاحية | verify | balances | inventory `annual_leave.balance_start_AJ` | skipped (learner's decision 2026-10-01; 8 plans left `entered`, batch not posted) |
| J-14 | Assign each person to their pattern | R-5 خط زمن الإسنادات | verify (U-152 worked on 27 Sep) | 4 assignments | — | verified (SELECT) |
| J-15 | Check required hours | R-7 عرض المطلوب | read | — | `roster`: 204/19, 204/18, 204/17, 168/16 | verified (SELECT) |
| J-16 | Devices Restaurant + Karaj | A-15 أجهزة البصمة والتسجيل | U-152 | 2 devices | serials in [[COHORT]] | created |
| J-17 | Badge mappings 55, 19, 57, 37 | E-4 ربط معرّفات البصمة | U-133 | 4 mappings | export ids | created |
| J-18 | Import the July punch file | T-5 وحدة استيراد البصمة (+ T-15 template) | verify | import batch | `import.punches_in_export` | verified (SELECT) |
| J-19 | Inspect each person's punches (attention days) | T-6 فاحص البصمات | verify | — | `import.attention_days` | practiced (learner: T-6 fine; agent verified by SELECT) |
| J-20 | Review each month | T-4 شهر الموظف الواحد / T-1 | read | — | `attendance` (record observed values) | not_started |
| J-21 | Leave types annual + sick | A-7 أنواع الإجازات | verify | 2 leave types | — | verified (SELECT) |
| J-22 | Leave: R46 annual 5–6, R51 annual 1–4, R65 sick 12–13 (+13 annual? Q-07) | P-5 طلبات الإجازات والأرصدة | verify | leave records | `leave` | created (3 approved; R65 13 Jul stays sick only — Q-07) |
| J-23 | R44: accept rest-day work, authorise OT | T-1/T-2 + A-17 تفويضات العمل الإضافي | verify | acceptances, OT authorisation | rest 38 h, OT 21 h (reference) | created (4 rest days accepted; OT authorised) |
| J-24 | Clear review queues | T-7 إجراءات تحت التحقق | verify | resolutions | — | practiced (blocking items 0; non-blocking left open) |
| J-25 | Sign daily sheets | T-2 / T-9 | U-121 (verify) | signed sheets | — | created (31 July sheets signed) |
| J-26 | Client approval — only if the contract requires it | A-18 → C-2 (U-171) | U-171 | approval | — | practiced (chain created; 1 of 31 July days sent+approved; remaining 30 deferred by learner) |
| J-27 | R51 advance 1,000 + recovery 333.33; R51 allowance 50; R46 deduction 102 | P-6 السلف; allowance/deduction screen: establish at step | verify | money items | `money_items` | not_started |
| J-28 | Run July payroll | P-2 تشغيل الرواتب | U-104 (verify) | payroll run | `payroll` | not_started |
| J-29 | Read the 4 payslips | P-4 قسيمة الراتب | U-104 | — | `payroll.reference` + `system_given_reference_hours` | not_started |
| J-30 | Settlement + payment instructions (R51 cash) | P-12 تجميع التسوية, P-10 الصرف وتعليمات الدفع | verify | settlement, disbursement | net / bank net | not_started |
| J-31 | Propose and approve the close | P-11 إقفال الفترة | proposer ≠ approver | closed period | — | not_started |
| J-32 | Billing (separate module) | B-1 بنود الفوترة, B-2 بنّاء الفواتير | verify | billing lines | no source invoice → observe | not_started |

## J-01 — prepared (ready to give)

Verified in `app/src/pages/admin/A01Clients.tsx:629,919-946` and `packages/contracts/src/org.ts:160-170` on 2026-10-01.

- Sign in to the fresh app (port 5273) as **U-152** (مدير النظام).
- Menu: الإدارة والإعدادات → العملاء والمواقع → **العملاء والعقود التجارية**.
- Click **«عميل جديد»**.
- Enter:
  - **الرمز**: `PHOSPHATE` — learner convention (the source has no client code; taken from the file name `Phosphate_Salary_7_2026.xlsx`). Required, 1–40 characters, must be unique.
  - **الاسم بالعربية**: `شركة مناجم الفوسفات الأردنية` (SALARY!BW).
  - **الاسم بالإنجليزية**: leave it empty (no English name in the source).
  - **حالة التعاقد**: `نشط`.
- Click **«حفظ العميل»**.
- Expected: the modal closes and the list shows the client with code `PHOSPHATE` (status نشط). Clicking the row shows «لا يوجد عقد تجاري لهذا العميل» with the hint to create the first contract via «إنشاء عقد» (`A01Clients.tsx:798-800`). Empty code/name → «راجع الرمز والاسم بالعربية — كلاهما مطلوب»; a taken code → the server's Arabic message under «الرمز» (`A01Clients.tsx:408,419`).

## J-03 — prepared (ready to give)

Verified in `app/src/pages/admin/A05JobTitles.tsx:248-320` on 2026-10-01.

We need to check if these 3 job titles exist in the fresh DB. If any are missing, create them now.

- Sign in as **U-152** (you should still be signed in).
- Menu: الإدارة والإعدادات → المرجعيات → **المسميات الوظيفية والدرجات**.
- Look at the list. Check if these 3 titles appear:
  - **حداد** (welder)
  - **كهربائي** (electrician)
  - **سائق غارفة** (loader driver)

If any are missing, click **«مسمى جديد»** and create it:
- **الرمز**: use the title name (e.g., `حداد`)
- **الاسم بالعربية**: the title (e.g., `حداد`)
- **الاسم بالإنجليزية**: leave empty
- Click **«حفظ»**.

- Expected result: all 3 titles appear in the list.

## J-04 — prepared (ready to give)

Verified in `app/src/pages/admin/A04PriceLists.tsx` on 2026-10-01.

A-4 is conditional: a price list is only needed if you want billing rates beyond the contract defaults. For now, we'll skip it and move directly to site setup (J-05). When you create the employment contract (J-12), the system will tell you if you need to define rates; at that point, come back here.

Expected result: nothing to do for now.

## J-05 — prepared (ready to give)

Verified in `app/src/pages/admin/A11SiteProfiles.tsx` on 2026-10-01. Decision point: the PHOSPHATE profile (draft, exists in fresh DB) sets rest-day ×1.25 and requires OT authorisation; the system default sets rest-day ×1.5 with no OT authorisation gate. Which one should the new site use?

For **this cohort**, we'll use the **PHOSPHATE profile** because it matches the client's current payroll rules and will calibrate our expected values against theirs.

- Open **A-11** (if not already there): Menu: الإدارة والإعدادات → محرّك القواعد → **بروفايلات المواقع**.
- Look for **«الفوسفات — شفتات»** (PHOSPHATE, draft status).
- Note: this screen is read-only; profiles are chosen when you create a site (J-06).

Expected result: you've seen the PHOSPHATE profile and understand it sets rest ×1.25.

## J-06 — prepared (ready to give)

Verified in `app/src/pages/admin/A02Sites.tsx:202-315` on 2026-10-01.

Create a new site for the Phosphate client, then add one department.

- Sign in as **U-152** (you should still be signed in).
- Menu: الإدارة والإعدادات → العملاء والمواقع → **المواقع والأقسام**.
- Click **«موقع جديد»**.

**Site fields:**
- **اختر العميل**: PHOSPHATE
- **الرمز**: `PH-001` (convention — no source code; chosen for Phosphate site #1)
- **اسم الموقع بالعربية**: `الفوسفات — الشيدية` (SALARY!AS; note: one space before and after the dash)
- **اسم الموقع بالإنجليزية**: leave empty
- **الموقع الجغرافي** (label): leave empty
- **خط العرض / خط الطول**: leave both empty (no GPS in source)
- **البروفايل**: leave empty (using system default, not PHOSPHATE profile)

Click **«حفظ الموقع»**. The site appears in the list.

Now, add a department to the site:
- The new site is selected. Click **«قسم جديد»**.
- **الرمز**: `الفوسفات` (convention — the source lists one department for all; chosen as the single code)
- **الاسم بالعربية**: `الفوسفات` (derived from the site; no separate department name in source)
- **الاسم بالإنجليزية**: leave empty
- **تاريخ الفتح**: `2026-07-01` (convention — July payroll)
- Leave all other fields empty.

Click **«حفظ القسم»**. The department appears under the site.

- Expected result: site «الفوسفات — الشيدية» appears in the list with one department «الفوسفات».

## J-07 — prepared (ready to give)

Verified in `app/src/pages/roster/R01ShiftTypes.tsx:150-206` on 2026-10-01.

Create 4 shift types with these windows (from [[COHORT]] shift windows, learner confirms at this step — Q-03):

| # | الكود | الاسم | الساعة من | الساعة إلى | ملاحظات |
|---|---|---|---|---|---|
| 1 | DY | صباحي | 06:00 | 18:00 | دوام نهاري ثابت |
| 2 | NG | مسائي | 18:00 | 06:00 | دوام ليلي (يعبر منتصف الليل) |
| 3 | HM | نصف صباحي | 06:00 | 12:00 | نصف شفت في الصباح (ساعات تسليم) |
| 4 | HP | نصف مسائي | 12:00 | 18:00 | نصف شفت في المساء (ساعات تسليم) |

- Sign in as **U-133** (الموارد البشرية — verify if you can; if not, U-152 works too).
- Menu: تعريف الروستر → **أنواع الشفتات**.
- Click **«شفت جديد»** for each:
  - **الكود**: (from table above)
  - **الاسم بالعربية**: (from table above)
  - **النافذة الزمنية**: start–end (from table)
  - **لحظة التسليم**: leave empty (only used for handover rosters)
  - **الموقع**: leave empty (global, not tied to a site)

Click «حفظ» after each.

- Expected result: all 4 shift types appear in the list with correct windows and codes.

## J-08 — prepared (ready to give)

Verified in `app/src/pages/roster/R02Cycles.tsx:129-200` on 2026-10-01.

Create 4 cycles from [[COHORT]] pattern shapes (re-derived 2026-10-01 from SALARY rows 4–16 and simulated day-by-day against all 31 July days; see [[CORRECTIONS]]). Each cycle is a repeating sequence of (shift, days) segments. The four July cohort patterns use these cycles:

| Code | Name | Length | Segments (shift, days each) | Anchor | Notes |
|---|---|---|---|---|---|
| B1 | صباحي ثابت | 14 days | HP 1, DY 6, HM 1, rest 6 | 2026-06-28 | 14-day day crew (204 h/19 days in July) |
| B2 | مسائي ثابت | 14 days | NG 7, rest 7 | 2026-06-28 | 14-day night crew (204 h/17 days in July) |
| B3 | صباحي متقلب | 28 days | NG 7, rest 7, HP 1, DY 6, HM 1, rest 6 | 2026-06-28 | 28-day rotating: night block then day block (204 h/18 days in July) |
| A1 | صباحي ثابت (A) | 14 days | HP 1, DY 6, HM 1, rest 6 | **2026-07-05** | Same segments as B1, different anchor (168 h/16 days in July) |

- Sign in as **U-133** (الموارد البشرية) or **U-152**.
- Menu: تعريف الروستر → **تعريفات الدورات**.
- Click **«دورة جديدة»**.

**For each cycle, enter these segments in order:**

**B1 — صباحي ثابت** (طول 14، بداية 2026-06-28):
1. HP (نصف مسائي): 1 day
2. DY (صباحي): 6 days
3. HM (نصف صباحي): 1 day
4. راحة: 6 days

**B2 — مسائي ثابت** (طول 14، بداية 2026-06-28):
1. NG (مسائي): 7 days
2. راحة: 7 days

**B3 — صباحي متقلب** (طول 28، بداية 2026-06-28):
1. NG (مسائي): 7 days
2. راحة: 7 days
3. HP (نصف مسائي): 1 day
4. DY (صباحي): 6 days
5. HM (نصف صباحي): 1 day
6. راحة: 6 days

**A1 — صباحي ثابت (A)** (طول 14، بداية **2026-07-05**):
1. HP (نصف مسائي): 1 day
2. DY (صباحي): 6 days
3. HM (نصف صباحي): 1 day
4. راحة: 6 days

**For each cycle:**
- Enter **الكود** and **الاسم** from the list above.
- Enter **طول الدورة** (cycle length).
- Add the **القطع** (segments) — pick shift or «راحة», then enter days.
- The green coverage bar must show "تم تغطية X من X أيام".
- Enter **تاريخ البداية** per cycle: 2026-06-28 for B1/B2/B3, **2026-07-05 for A1**.
- Leave other fields at defaults.
- Click «حفظ الدورة».

- Expected result: all 4 cycles appear in the list with correct codes and lengths (14, 14, 28, 14).

## J-09 — done (2026-10-01)

Patterns are not typed in R-3: they are generated from each cycle in R-2 (select cycle → «توليد»). Range from `2026-07-01` to `2026-07-31`, period kind «شريحة شهرية», pattern code = cycle code (B1, B2, B3, A1). The range only decides which days are stored; positions still come from each cycle's anchor. Learner confirmed July totals match the oracle (204 / 204 / 204 / 168 h).

## J-10 — prepared (ready to give)

Verified in `app/src/pages/employee/E07FieldOnboarding.tsx` on 2026-10-01 (read from code, not yet run). Four steps: التقاط صور الوثائق → مساعدة OCR → الملف المؤقت → الاعتماد. Repeat the whole flow once per person (R44, R51, R65, R46).

- Convention values (no source): hire date `2026-07-01`; any image file as document/photo; national ID stays empty if OCR reads nothing (not in any source).
- Sign in as a user with identity.onboarding.create/submit for entry, then **U-133** to approve (the approval grants the main job number).

## J-11 — prepared (ready to give)

Verified in `app/src/pages/employee/E02EmployeeFile.tsx` and `app/src/pages/admin/A06Lookups.tsx` on 2026-10-01 (read from code). Source channel = SALARY!BU (R44 بنك الاسكان, R46 البنك العربي, R51 نقدي, R65 بنك العربي — same bank as R46). The `bank` catalogue in `tajwal_fresh` is empty and a bank channel needs a catalogue bank + IBAN, so: **J-11a** add 2 banks in A-6, then **J-11b** set each person's channel in E-2. IBANs are not in any source: learner convention, mod-97-valid placeholders. SS number is not in any source and `ss_registered_wage` belongs to the contract (J-12), so SS is left for J-12.

J-11 outcome (SELECT, 2026-10-01): 90000 → bank, البنك العربي, IBAN `JO51ARAB…0065` (R65's IBAN typed on R46's file — placeholder, harmless); 90001 → cash. 90002 and 90003 have no channel yet; payroll/disbursement steps will need it later. Correction to the note above: SS enrolment, SS number and `ss_registered_wage` are on E-2 «الضمان والامتثال» (not the contract) — still left for later because no source has an SS number.

## J-12 — prepared (ready to give)

Verified in `app/src/pages/employee/E03ContractLinking.tsx` and `packages/contracts/src/common.ts` on 2026-10-01 (read from code, not run). شفتات forces pay-rate kind = monthly. The job titles exist in the DB (حداد, كهربائي, سائق غارفة). Salary = SALARY!C; OT eligibility only for R44 (the only one of the four with OT in the source — the others stay unticked); start date 2026-07-01 is a convention.

J-12 outcome (SELECT, 2026-10-01): 4 primary contracts, شفتات / monthly, 2026-07-01 → open, PH-001; salaries 780.1 / 945.6 / 955.5 / 996.8 match SALARY!C. OT-eligible is true for 90001 and 90003 (R65 was meant to be unticked — harmless, unauthorised OT pays 0).

## J-13 — blocked until J-21 (found 2026-10-01)

E-9 «leave_balance» needs a leave type, and `tajwal_fresh` has none. Do J-21 (annual + sick in A-7) first. Source balances are **hours** at the start of July (Annual / Sick, column AJ): annual R44 111.9978, R46 21.9978, R51 15.9978, R65 102.9978; sick R44/R51/R65 65.3259, R46 59.3259. E-9 takes **days** plus a contract-year anchor — the hours→days conversion is not in any source (open question to record as Q-09).

## J-21 — prepared (ready to give)

Verified in `app/src/pages/admin/A07LeaveTypes.tsx` (create form, lines ~600-690) on 2026-10-01; read from code, not run. The source has no entitlement/accrual rule, only July opening balances in hours (Annual!AJ = 111.9978 for most rows = 14 days × 8 h; Sick!AJ = 65.3259 ≈ 14 days × 8 h × 7/12). So 8 h/day and 14 days/year are **inferred from the numbers** (and match the form default), not stated by the client.

| Field | Annual | Sick |
|---|---|---|
| الكود | ANNUAL | SICK |
| اسم النوع | إجازة سنوية | إجازة مرضية |
| الاستحقاق السنوي (يوم) | 14 | 14 |
| طريقة التراكم | سنوي (balance already full in July) | شهري |
| نافذة الاستحقاق | سنة العقد | سنة العقد |
| سقف الرصيد | فارغ | فارغ |
| يُرحَّل الرصيد | نعم | لا |
| يتطلب مستند مساند | لا | نعم |
| يُحتسب ضمن أيام الراحة | default | default |

Leave pay in the sheet = hours / 240 × salary (COHORT calendar facts). Q-09 update: hours→days = ÷ 8 (inferred).

J-21 outcome (SELECT, 2026-10-01): ANNUAL (14 d, annual_grant, carries over) and SICK (14 d, monthly_pro_rata, no carry-over, document required) saved exactly as given.

## J-13 — prepared, part 1 of 2 (open batch + enter 8 plans)

Verified in `E09OpeningBalances.tsx` and `opening-balances/PlanForm.tsx` on 2026-10-01 (read from code, not run). Workflow: open batch (as-of date) → enter plans → a second user verifies each → supply control totals / reconcile → post (final, locks the batch). P-5 only reads balances, so E-9 is the only entry path. Hours ÷ 8 = days (Q-09, inferred); `leave_balance.opening_days` has 2 decimals. Anchor 2026-01-01 and as-of 2026-07-01 are conventions (the sick figure = 7/12 of a year implies a January start).

| Person | Annual days (source h) | Sick days (source h) | Source ref |
|---|---|---|---|
| 90001 R44 | 14.00 (111.9978) | 8.17 (65.3259) | Annual!AJ19 / Sick!AJ19 |
| 90000 R46 | 2.75 (21.9978) | 7.42 (59.3259) | Annual!AJ21 / Sick!AJ21 |
| 90002 R51 | 2.00 (15.9978) | 8.17 (65.3259) | Annual!AJ26 / Sick!AJ26 |
| 90003 R65 | 12.87 (102.9978) | 8.17 (65.3259) | Annual!AJ40 / Sick!AJ40 |

J-13 part 1 outcome (done by API as U-133 at the learner's request, 2026-10-01): the learner's first batch (as-of 2026-05-01, empty) was voided with a new reason code `MIG-01` (created by U-152 — no migration reason code existed); a new batch as-of 2026-07-01 holds 8 leave_balance plans, status `entered`, matching the table above. SICK was changed to `carries_over = true` (the system refuses an opening balance for a non-carrying type). Not yet done: verify by another user, control totals/reconcile, post.

## J-14 — prepared (ready to give)

Verified in `app/src/pages/roster/R05AssignmentTimeline.tsx` (create drawer, lines ~205-240) on 2026-10-01 (read from code, not run). J-13 was skipped, so there are no posted leave balances: the «capped at balance» case for R51 (C-annual_capped_by_balance) will not reproduce until balances exist.

R-5 «خط زمن الإسنادات» → «إسناد جديد», per person: الموظف, تاريخ البدء `2026-07-01`, العقد (the only one), النمط:

| Person | Pattern |
|---|---|
| 90001 R44 | B1 |
| 90002 R51 | B3 |
| 90003 R65 | B2 |
| 90000 R46 | A1 |

J-14 outcome (SELECT, 2026-10-01): 4 open assignments from 2026-07-01 — 90001 B1, 90002 B3, 90003 B2, 90000 A1.

## J-15 — prepared (ready to give)

R-7 «عرض المطلوب» (read-only), month July 2026, one row per person. Compare «المطلوب» and «roster_hours» with the oracle: 90001 R44 204 h / 19 days, 90002 R51 204 h / 18, 90003 R65 204 h / 17, 90000 R46 168 h / 16. Open a person's detail to see the produced segments. Read from `R07Matloub.tsx` (filters: الشهر, العميل, الموقع, القسم, الوجه), not run.

J-15 note: the learner moved on without reporting the R-7 numbers; I did not verify them (open check: 204/204/204/168).

## J-16 — prepared (ready to give)

A-15 «أجهزة البصمة والتسجيل» → «إضافة جهاز» (`A15Devices.tsx` lines ~404-428, read from code, not run). Serials and names are from the punch export; model, physical position and pull interval are not in any source (conventions).

| Field | Device 1 | Device 2 |
|---|---|---|
| الرقم التسلسلي | `BRMC225360022` | `BRMC220860113` |
| اسم الجهاز | Restaurant | Karaj |
| الموديل | convention: `BioTime` | convention: `BioTime` |
| الموقع | الفوسفات — الشيدية (PH-001) | same |
| الموضع الفعلي | convention: Restaurant / Karaj | |
| مصدر إسناد البطاقة | الجهاز نفسه | same |
| جدولة السحب | default (15) | default |

J-16 note: learner confirmed the 2 devices; not verified in the DB at their request.

## J-17 — prepared (ready to give)

E-4 «ربط معرّفات البصمة» → add mapping (`E04IdMapping.tsx` ~679-950, read from code, not run). The export's employee number is a BioTime id, and R44 appears on both devices under the same number, so one site-level `biotime_id` per person covers both devices: kind «معرّف ساعة البصمة على مستوى موقع», site الفوسفات — الشيدية, valid from 2026-07-01, no end. Mappings: 90001 R44 → 55, 90002 R51 → 19, 90003 R65 → 57, 90000 R46 → 37.

J-17 note: learner reports the 4 badge mappings done (not verified in the DB).

## J-18 — prepared (ready to give)

T-5 «وحدة استيراد البصمة» → «رفع ملف» (`T05ImportConsole.tsx` ~666-735, read from code, not run). File: `docs/files-sent-from-them/Transaction_July_2026.xlsx`. Template «BioTime export» (system, reader `biotime`; the other two are FILO and BioTime CSV). That reader requires a source device in the form even though the file carries a serial on every row — which device to pick is not settled by the code I read; Restaurant is the convention. Preview first (nothing is created), then «تأكيد وبدء الاستيراد». Oracle: `import.punches_in_export` per person (R44 54, others in `oracle.yaml`).

J-18 outcome (SELECT, 2026-10-01): 1 import batch `completed`. Resolved/kept punches per person: 90001 R44 54, 90002 R51 27, 90003 R65 30, 90000 R46 31 (+2 collapsed duplicates = 33 = oracle). All four match `punches_in_export`. 1,344 + 26 other punches quarantined (people outside Batch 1) — expected. See CORRECTIONS for the device-serial finding.

## J-19 — prepared (ready to give)

T-6 «فاحص البصمات» (`T06PunchInspector.tsx`): filter الموظف + التاريخ, read the cards (معتمدة / مطوية كتكرار / مستبعدة كضجيج / غير مقترنة), the 24-hour timeline, raw punches, pairing decisions. Read-only unless you use «إصلاح الاقتران». Attention days per oracle: R44 two shift starts on 16, 18, 26 Jul; R51 15 Jul sheet hours but no punch + 1 orphan in/out; R65 2→3 Jul shift of 18.48 h + 1 orphan in/out; R46 none.

J-19 DB check (SELECT, 2026-10-01, all four, punch by punch against the source file; learner confirmed T-6 for 90001 shows the same): raw punches match the file exactly for 90001/90002/90003; 90000 matches except 2 collapsed duplicates (9 Jul 06:07, 22 Jul 06:10). Pairs: 90001 27 (26 in July), 90002 12, 90003 14, 90000 14 — equal to `july_shifts_paired_by_verified_rule`. Orphans: 90002 out 15 Jul 18:11, in 27 Jul 17:48 (+ in 1 Aug 17:43, beyond July); 90003 out 1 Jul 06:09 (shift began 30 Jun), in 1 Aug 17:53. 90000 has 3 unpaired check-ins (10 Jul 06:02, 12 Jul 05:40, 23 Jul 05:57) 4–8 minutes after the paired check-in: the default duplicate window is 3 minutes (`grace_policy.duplicate_window_minutes`), so these are not collapsed — the oracle says 0 orphans because the verified script dedups wider. Rule difference, not a defect.

J-15/J-20 DB check (SELECT, 2026-10-01, July 2026; classification complete, 64 day rows): required from `pattern_day` = 204 / 204 / 204 / 168 h (19/18/17/16 days) → J-15 verified from the DB. `attendance_record` totals (device before rounding / payable after quarter-hour rounding): 90001 R44 268.48 / 230.50 (23 days); 90002 R51 134.98 / 135.00 (12); 90003 R65 177.37 / 177.00 (14); 90000 R46 141.98 / 142.25 (14). Sheet actual (basic+OT+rest): R44 263 (204+21+38), R51 153 (+15.9978 annual), R65 165 (+24 sick +12 annual), R46 143.5 (+18 annual). R44's rest-day work (6, 7, 20, 21 Jul = 38.2 h of punches) has payable 0 until accepted (J-23). R51 days 15 and 27 have no pair (orphans), days 1–4 and R65 12–14, R46 5–6 have no leave recorded (no leave entered yet — J-22). Statutory split (8 h/day) in `person_day_classification` is a different measure from the sheet's basic/OT: R44 148.75/81.75, R51 90/45, R65 112/65, R46 98.75/43.5.

## J-22 — prepared (ready to give)

P-5 «طلبات الإجازات والأرصدة» (`P05Leave.tsx`, read from code, not run): pick الموظف → «طلب إجازة جديد» → نوع الإجازة, من, إلى, العقد → «إرسال الطلب» → approve in the list («اعتماد»; the approve drawer may ask for a supporting-document condition). First request: 90000 R46, ANNUAL, 2026-07-05 → 2026-07-06 (2 days). The 8 balance plans from J-13 are not posted, so the request may show «capped at balance»; record what appears.

J-22 outcome 1 (learner + SELECT, 2026-10-01): R46 (90000) ANNUAL 2026-07-05→06, 2 days, `approved`, not capped, no document. Both days have `pay_percentage` 0.00 in `tier_applied` («خارج شرائح الشرط بدون شرط — لا نسبة»): ANNUAL has no pay tiers, whereas the sheet pays leave at 100%. To check at payroll (J-28) / possibly add tiers in A-7.

## J-22 — next (ready to give)

P-5, person 90002 R51, ANNUAL 2026-07-01 → 2026-07-04 (4 days), submit, approve.

J-22 outcome 2 (SELECT, 2026-10-01): R51 (90002) ANNUAL 2026-07-01→04, 4 days: two requests exist — one `rejected`, one `approved` (learner's duplicate/rejection, harmless); approved is not capped.

## J-22 — next (ready to give)

R65 (90003) SICK 2026-07-12 → 2026-07-13 (2 days, source pays 24 h = 3 days at ÷8; sheet row also lists 13 Jul as annual — Q-07). Sick requires a supporting document: attach any file or pick the condition in the approve drawer. Annual for R65 13 Jul: the learner chooses (Q-07).

J-22 outcome 3 (learner + SELECT, 2026-10-01): R65 (90003) SICK 2026-07-12→13, 2 days, approved with a document, condition «قرار لجنة طبية». Pay 0% both days. `leave_tier` is empty (no tiers on any leave type), so every condition yields 0% (extends Q-10: sick too).

Q-07 decision (learner, 2026-10-01): 13 Jul stays sick only; no annual request for R65.

## J-23 — prepared (ready to give)

DB before (SELECT): R44 has 4 `attendance_record` rows `out_of_roster = true`, not accepted, payable 0: 6 Jul (12.08 h device), 7 Jul (6.27), 20 Jul (11.82), 21 Jul (8.05). T-2 «كشف الدوام اليومي» (`T02DailySheet.tsx`): date picker, site, department; per row the button «قبول خارج الروستر» (badge «مقبول» afterwards). Step 1: accept 6 Jul, then the other three; then OT authorisation in A-17 «تفويض جديد» (needs a supporting document + reason code; scope, dates, hours ceiling) — separate step.

J-23 outcome 1 (learner + SELECT, 2026-10-01): 6 Jul accepted; payable 0 → 12.00 h (device 12.08, rounded down to the quarter hour). Status stays `captured` (not yet approved/signed).

J-23 outcome 2 (learner): 7, 20, 21 Jul accepted; hours as expected (6.25 / 11.75 / 8.00). Learner asked why the system rounds (Q-11) and suggested T-2 show from/to times instead of hours.

## J-23 part 2 — prepared (OT authorisation)

Verified in `A17OtAuthorisations.tsx` + `A21ReasonCodes.tsx` + authz matrix (read from code, not run). The domain `overtime_authorization` has NO reason codes in `tajwal_fresh` (SELECT), and A-17 cannot save without one → step 1 in A-21 (needs `audit.reason_code.create`: super_admin only): domain `overtime_authorization`, code `OT-01` (convention), Arabic label «عمل إضافي مطلوب من العميل» (convention). Step 2 in A-17 «تفويض جديد» (`attendance.ot_authorisation.manage`; requester must differ from the signed-in user): scope «شخص-فترة», site الفوسفات — الشيدية, department, person عبدالله دويليب, from 2026-07-01 to 2026-07-31, ceiling empty (open), reason OT-01, requester another staff account, note, mandatory PDF/image attachment. Oracle: OT 21 h reference; pay 100.0887 vs 121.6765 if all authorised.

J-23 part 2 outcome 1 (SELECT, 2026-10-01): reason code OT-01 saved in the «اعتماد العمل الإضافي» domain. Next: the authorisation in «تفويضات العمل الإضافي».

J-23 part 2 outcome 2 (SELECT, 2026-10-01): OT authorisation saved (status authorised). Effect: عبدالله دويليب's 10 `unauthorised_overtime` queue items are now `resolved`.

## J-24 — prepared (ready to give)

Queue state (SELECT, open items per person, July): عبدالله دويليب: 2 `over_16h_person_day` (16 and 18 Jul — the two shift starts per the oracle) + roster_mismatch (3 months incl. empty Sep/Aug); فادي الشعيبات: 11 unauthorised_overtime (blocks close) + orphan_out 1 + unpaired_punch 2 + roster_mismatch; هاني الطراونه: 9 unauthorised_overtime (blocks) + orphan_out + over_16h 1 + unpaired_punch 1 (Aug); عصام الطحان: 2 unauthorised_overtime (blocks) + 3 unpaired_punch. Also 150 items with no person (other employees' badges) — outside Batch 1, leave alone. Start: «إجراءات تحت التحقق», filter person عبدالله دويليب, open the 16 Jul `over_16h_person_day` item.

J-24 outcome 1 (learner + SELECT): عبدالله دويليب over-16h 16 Jul acknowledged (`resolved`). 18 Jul still open.

J-24 outcome 2 (SELECT): both over-16h items of عبدالله دويليب `resolved`. Next: his 3 `roster_mismatch` items (Jul: actual 230.5 h vs roster 204 h, deviation +26.5 h, tolerance 24 h — explained by the 4 accepted rest days; Aug: 12 h vs 186 h; Sep: 0 vs 168 h — assignment is open-ended, no punches yet).

J-24 outcome 3 (SELECT): عبدالله دويليب roster_mismatch: Jul and Aug `resolved`, Sep open (future month, left). Next: فادي الشعيبات 11 unauthorised_overtime items — evidence: policy `not_required`, note `contract_not_eligible` (his contract is not OT-eligible), unauthorised 15–75 min per day; they block close.

J-24 outcome 4 (SELECT): فادي الشعيبات 11 unauthorised_overtime `resolved`. Open: هاني الطراونه 9 (policy `required`, `no_authorisation`, 12.5 h total — his contract was left OT-eligible by mistake at J-12, the sheet pays him no OT → accept unauthorised) and عصام الطحان 2 (`not_required`, 0.5 h).

J-24 outcome 5 (SELECT, 2026-10-01): all 32 `unauthorised_overtime` items `resolved`; 0 open items block close. Left open (non-blocking, deliberately): orphans/unpaired punches (فادي، هاني), roster_mismatch (Sep etc.), هاني over-16h 1.

## J-25 — prepared (ready to give)

All 64 `attendance_record` rows are `captured`; `payroll_eligible` is true only for `approved`, so the days must be signed. `daily_sheet` signing is per day (`POST /daily-sheets/:id/sign`, permission `attendance.attendance_record.manage` — same as the rest-day acceptance); locks the day against direct edits (DS-59). 32 distinct days with records (1 Jul–1 Aug). First: «كشف الدوام اليومي», date 2026-07-01, site الفوسفات — الشيدية, «اعتماد وتوقيع الكشف اليومي» → «تأكيد وتوقيع الكشف».

J-25 outcome (learner + SELECT, 2026-10-01): 20 Jul عبدالله دويليب had NOT been accepted (learner caught it); accepted afterwards (payable 11.75). 31 `daily_sheet` rows `supervisor_signed` (1–31 Jul); 4 stay `open` (30 Jun, 1 Aug, and two stray dates in Oct) — outside July. FINDING: all 64 `attendance_record` rows are still `captured` (`payroll_eligible` false): the sign hook submits records to the approval chain, but `approval_chain`/`approval_station` are empty in the fresh DB, so nothing becomes `approved`. Effect (code, `payroll/close/support.ts`): the payroll run still computes every classified day, but the period close and the payment-run freeze are blocked by «days not yet approved for payroll». `commercial_contract.client_approval_enabled` = false.


## J-26 — update 2026-10-03 (ready to give)

The earlier gap is closed: «سلاسل الاعتماد» (`A14ApprovalChains.tsx`, HEAD 65680925) now creates chains. Read from code, not run. Flow: pick العميل → «إنشاء سلسلة» → اسم السلسلة (default «سلسلة اعتماد»), تاريخ السريان (default today; for July days choose a date on/before 2026-07-01), محطتان على الأقل (المحطة 1 = المُعِدّ fixed, المحطة 2 = نوع + الدور; «إضافة محطة» for more) → «إنشاء سلسلة من تاريخ …». Station roles/kinds are a convention to decide with the owner (Q-12). After saving: re-submit the signed days (check how in T-2) and look for «مقبول».

J-26 outcome 1 (learner + SELECT, 2026-10-03): chain «اعتماد الفوسفات» saved with 2 stations (رئيس القسم → الموارد البشرية). OPEN ISSUE: the 31 July sheets were signed before the chain existed (`daily_sheet` supervisor_signed, `approval_instance` = 0); T-2 treats a non-open sheet as locked («مقفل») unless returned to the preparer, so re-submitting may not be possible from the UI. To observe: open one July day in T-2.

J-26 outcome 2 (owner-authorised SQL, 2026-10-03): July sheets signed before the chain existed were locked with no approval instance and no UI/API way back (T-2 shows «مقفل»; the recheck sweep only handles live instances). Owner authorised a one-off UPDATE; the same reset the product itself uses in `sheet-recheck.ts` (status open, signatures cleared) was applied to the 31 July `daily_sheet` rows (none had an instance or payroll basis). Now all 35 sheets are `open`. Product finding: creating a chain after signing strands signed days — no re-submit path. Next: learner re-signs the 31 days in T-2 (now routed to the chain), starting 2026-07-01.

J-26 outcome 3 (learner + SELECT, 2026-10-04): 2026-07-06 sheet (one person, 12 h snapshot) submitted by one account at station 1 (رئيس القسم) and approved by a second account at station 2 (الموارد البشرية): `approval_instance` state `completed`, cycle 1, two `approval_action` rows (submit, approve). Earlier errors: U-152 (مدير النظام) lacks the station role and cannot edit its own roles; fix = login as U-112 (dev quick-login button added to the login screen, `.env` VITE_DEV_DEPT_HEAD_*). 30 July days remain open.

J-26 closed for now (learner, 2026-10-04): stop at the 6 Jul sheet; the other 30 July days will be practised later. Consequence: period close / payment-run freeze stay blocked by unapproved days (observe at J-28/J-11). Next: J-27 — first item: فادي الشعيبات advance 1,000 in «السلف» (P-6): request → review → approve → voucher → disburse; recovery 333.33 from July (oracle: advance_recovery_BK). P-6 needs the request window open (`windowState`), else «طلب سلفة جديدة» is disabled.

J-27 outcome 1 (learner + SELECT, 2026-10-04): advance request saved as above. Next: review (U-104 payroll accountant: `advance.review`, `voucher`, `disburse`) → approve (needs hr U-133 or project manager U-140 or super_admin; differs from requester) → voucher number → disburse.

J-27 outcome 2 (learner + SELECT, 2026-10-04): advance reviewed and approved, both by U-152 (super admin) rather than accountant + HR as suggested — accepted by the system; status `approved`, approved_amount 1000, no voucher yet. Next: voucher number (convention VCH-2026-07-001), then disburse.

J-27 outcome 3 (learner + SELECT, 2026-10-04): voucher saved; learner typed «١٢٣» (not the suggested VCH-2026-07-001) — convention, harmless. Status still `approved`, not disbursed. Next: «صرف» (channel fixed to bank by the screen).

J-27 outcome 4 (learner + SELECT, 2026-10-04): advance disbursed (channel bank, recovery_status `in_recovery`; `disbursed_at` stored as 2026-06-30 21:00 UTC = 1 Jul 00:00 Amman, from the issue date). 3 instalments exist, none posted to a payslip yet (`posted_payslip_line_id` null) — they are taken by the July payroll run at J-28. Next: allowance 50 for فادي الشعيبات? (oracle: personal allowance BB 50 belongs to the R51 row) and deduction 102 for عصام الطحان — screen to establish from code.

J-27 next (prepared 2026-10-04, read from code): allowance 50 for فادي الشعيبات is a recurring contract allowance, not a one-off: «ربط وإدارة العقود المتعددة» (`E03ContractLinking.tsx`) → row of his contract → «بدلات العقد المتكررة» (coin icon) → «إضافة بدل»: نوع البدل «بدل شخصي» (oracle personal_allowance_BB), المبلغ 50, ساري من 2026-07-01, إلى empty (convention: open-ended; source shows July only), السبب free text. Needs `identity.allowance.manage` (HR / project manager / super admin). The 102 deduction for عصام الطحان has no obvious screen yet — establish from code after the allowance.

J-27 outcome 5 (learner + SELECT, 2026-10-04): personal allowance 50 saved on فادي الشعيبات's contract. DEDUCTION 102 (عصام الطحان): from code (`money/payroll/overrides/service.ts`) a one-off deduction is a manual payslip line (override with reason) added on the slip AFTER a run exists — so it is done after J-28, at J-29 in «قسيمة الراتب». J-27 therefore practised for advance + allowance; deduction deferred to J-29.

J-28 outcome 1 (learner, 2026-10-04): run refused — «تصنيف أيام الدوام غير مكتمل (2 يوم)»: فادي الشعيبات 15 Jul and 27 Jul are rostered work days with no attendance record and no enabled absence policy (`unassessed_day`, `facts/unassessed-day-gaps.ts`, PD-673 loud refusal). Matches the oracle: sheet pays 12 h on both days (15 Jul 'sheet hours, no punch'; 27 Jul orphan check-in 17:48 without out). Two ways out: (a) record the day in «كشف الدوام اليومي» («إدخال أوقات الدوام», date still open since the sheets were reopened) — accepting the roster's prefilled pair needs no reason code; (b) enable an absence policy (a rule-set change, would make them absent = 0 h). Chosen: (a), to match the sheet. Learner to open 15 Jul in T-2 and report what فادي's cell shows.

J-28 outcome 2 (learner + SELECT, 2026-10-04): the run still refuses. Cause: the learner «approved» the 15 Jul sheet (submit + approve, instance `completed`, sheet `supervisor_signed`) WITHOUT entering the times — no `attendance_record` exists for فادي on 15 or 27 Jul. Sheet signed ⇒ T-2 locked. Product path: «فاحص البصمات» (T-6) manual repair — 15 Jul: complete the missing check-IN for the lone check-out 18:11 (type 06:00); 27 Jul: complete the missing check-OUT for the lone check-in 17:48 (type 06:00, next day). Reason code from attendance_correction + note required. Expect ≈12.25 h each after quarter-hour rounding vs 12 in the sheet (explained delta). After a post-approval change the product starts a new approval cycle for 15 Jul.

J-28 outcome 3 (learner + SELECT, 2026-10-04): 15 Jul repaired (punch_pair manual_completion, in 06:00 / out 18:11). 27 Jul: the lone check-in 17:48 exists (kept, unpaired, entry_date 2026-07-27); T-6 shows it as «بصمة الدخول» only in the «إكمال الخروج المفقود» mode (in «إكمال الدخول المفقود» the field is hidden) — likely the learner stayed in the previous mode. CORRECTION to my earlier guidance: do NOT tick «دوام 24 ساعة (ينتهي في اليوم التالي)» for the night shift: an out clock earlier than the in clock already means the next day; the flag is only for equal clocks.

J-28 outcome 4 (learner screenshot + SELECT, 2026-10-04): 27 Jul repaired; the July run now starts and completes, but all 4 payslips are held «محجوبة» with reason «شرائح الضريبة مفقودة» (`income_tax_bracket` has 0 rows) — answers Q-04. Payroll never pays 'no tax by default'. No UI to add brackets; `PUT /tax-brackets` {valid_from, valid_to, brackets[{sequence,lower,upper,rate,annual_exemption}], source, confirmed}. Proposed convention (owner to approve): one bracket valid from 2026-01-01, lower 0, upper empty, rate 0, annual_exemption 0, source «Convention: no tax column in the client sheet», confirmed false → tax = 0, matches the sheet. Then re-run.

J-28 outcome 5 (agent via API, owner-authorised «1», 2026-10-04): convention 0% tax bracket saved (SELECT confirmed). Next: learner re-runs payroll and reports the slip statuses.

J-28 outcome 6 (learner screenshot + SELECT, 2026-10-04): after the 0% bracket the run completes, 4 slips «محتسبة», no holds. Observed (latest run, computed; sheet reference in brackets):
- عبدالله دويليب gross 1365.0939 [1226.8016]: basic 938.6470 [945.6], overtime 162.2352 [100.0887], rest_day_work 264.2117 [181.1129], tax 0 — rest/OT rate differs (system default ×1.5 vs sheet ×1.25, Q-06; OT hours may differ too).
- عصام الطحان gross 658.2093 [724.8429]: basic only; annual leave 0 (sheet 58.5075) — leave tiers empty (Q-10).
- فادي الشعيبات gross 768.9669 [830.3162]: basic 718.9669 + allowance_personal 50; leave 0 (sheet 63.6912).
- هاني الطراونه gross 803.7921 [955.7553]: basic only; sick/annual 0 (sheet 99.68 + 49.84).
- No social-security line on any slip (sheet 7.5%).
- Deductions 0.0000 on all: فادي's advance instalment 1 (333.3333) is NOT on the current slip — it was posted (`advance_installment.posted_payslip_line_id`) to an `advance_repayment` line of an EARLIER halted run (01M4393FFZ…), and later runs do not re-take it. 8 runs exist (each click creates one). Possible product defect (instalment stays bound to an abandoned halted run) — classify: uncertain/product, to verify in code.
- UI: P-2 per-employee rows show «undefined» for gross/deductions/net (footer totals fine) — display defect to report; the real numbers are in P-4 قسيمة الراتب.

J-29 outcome 1 (learner screenshot + code/SELECT, 2026-10-04): P-4 for فادي matches the DB: basic 718.9669 (153.5 h = 552,600 s), overtime 0 (6 h, unauthorised), personal allowance 50 → 768.9669; tax 0.0000; no social-security line («لا يوجد بند ضمان اجتماعي لهذا الشهر»); no advance line. Findings:
- SS: `ss_assessment` for July = `not_enrolled` for all 4 (`person.ss_enrolled` false by default; `ss_registered_wage`/`ss_number` empty) and `ss_wage_bound` has 0 rows. The sheet's 7.5% will appear only after enrolling people (E-2 profile, to verify the screen) and adding the wage bound.
- Advance: by design (`releaseAdvanceRepaymentPostingsForRun`) a failed/halted/superseded run must not consume an instalment; here instalment 1 still points at a line of an old halted run (01M4393FFZ…), so later runs skip it. Unclear whether the release hook should have fired for these re-starts — product-or-uncertain, to read further before filing.
- 102 deduction (عصام الطحان): P-4 can only OVERRIDE the value of an existing line («تجاوز»); no screen adds a one-off deduction line (line types `penalty`/`difference_negative` exist; no UI). Product gap, same class as tax brackets / approval-chain creation. Parked.

J-29 comparison with the sheet (agent, SELECT on run 01M43AHZ5D…, 2026-10-04) — every gross delta is explained:
- Hourly rate = salary ÷ pattern hours matches the sheet for all four (4.63529 / 4.68382 / 4.88627 / 4.64345).
- فادي: +0.50 h basic (device 12.25 vs sheet 12 on 15 and 27 Jul) = +2.34; annual leave 0 vs 63.69 (Q-10) → 768.97 vs 830.32 (−61.35 = +2.34 − 63.69).
- هاني: −0.5 h basic (−2.44); sick 0 vs 99.68, annual not entered (Q-07 decision) → 803.79 vs 955.76 (−151.96).
- عصام: −1.75 h basic (−8.13; sheet 143.5 vs punches 142.25 − 0.5 unauthorised OT); annual 0 vs 58.51 → 658.21 vs 724.84 (−66.63).
- عبدالله: gross 1365.09 vs 1226.80 (+138.29): basic hours 202.5 vs 204 (−6.95); overtime 28 h vs 21 h and the system divides by 204 where the sheet divides by 248 (OT +62.15: +40.56 hours, +21.59 denominator); rest-day work: system ×1.5 on ÷204 vs sheet ×1.25 on ÷248 (+83.10: +44.04 multiplier, +39.06 denominator). OT multiplier is 1.25 in both.
Not yet in the system: SS (7.5%), advance recovery 333.33, deduction 102, leave pay.
