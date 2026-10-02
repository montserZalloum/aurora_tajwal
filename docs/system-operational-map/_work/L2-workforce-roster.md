# L2 — Workforce (employees, employment contracts) and Rostering

Operational map of the product as it exists in this worktree, at commit `cc909cb0`
("Merge branch 'main' into issues/gaps-merge"). Read-only source; this report is the
only file created. Every load-bearing claim is cited `path:line`; where docs disagree
with code, the code is taken as truth and the conflict recorded.

## 1. Scope & method

**Screens covered (21):** E-1 … E-10 (employee & contracts) and R-1 … R-11 (rostering),
from `app/src/nav/screens.ts:99-121`. All were read at the page level,
their `app/src/api/*` hooks, the matching `api/src/**` controllers/services, the
permission matrix `api/test/authz/matrix.ts`, and the SQL migrations in
`api/db/migrations/`. Docs cross-checked: `docs/screens.md:64-92`,
`docs/screens-ar.md:66-92`, `docs/operations-guide/SYSTEM_MAP.md`, `docs/PRD.md`.

**Verification method.** For each screen: page component → its API hook module → the
controller route string + `@RequirePermission` code → the service validation → the DB
table/constraint. Wired-vs-prototype was decided by grepping page imports for
`@tajwal/seed-data` (PD-7 fallback). Key citations (person/contract FKs, assignment
insert path, E-9/E-8/R-10 code, flip dual-permission, device→person mapping, screen
count, TopBar links) were independently re-read in the source for this report.

**Result at a glance.**

| Screen | Route | Wired to API? | Route permission |
|---|---|---|---|
| E-1 | `/employee/list` | yes | `identity.person.read` |
| E-2 | `/employee/file` (hidden from nav) | yes | `identity.person.read` |
| E-3 | `/employee/contracts` | yes | `identity.contract.read` |
| E-4 | `/employee/id-mapping` | yes | `identity.unresolved_badge.read` |
| E-5 | `/employee/duplicates` | yes | `identity.merge.read` |
| E-6 | `/employee/financial-account` | yes (returns empty until P5) | `identity.person.read` |
| E-7 | `/employee/field-onboarding` | yes | `identity.onboarding.read` |
| E-8 | `/employee/mobilization` | yes | `identity.mobilization.read` |
| E-9 | `/employee/opening-balances` | **no — seed-data prototype** | `payroll.opening_balance.manage` (not in matrix) |
| E-10 | `/employee/end-of-service` | yes | `payroll.eos.read` |
| R-1 | `/roster/shift-types` | yes | `rostering.shift_type.read` |
| R-2 | `/roster/cycles` | yes | `rostering.cycle.read` |
| R-3 | `/roster/patterns` | yes | `rostering.pattern.read` |
| R-4 | `/roster/yearly-plan` | yes | `rostering.pattern.read` |
| R-5 | `/roster/assignments` | yes | `rostering.assignment.read` |
| R-6 | `/roster/flip` | yes (touch) | `rostering.flip.preview` (+ confirm code internally) |
| R-7 | `/roster/matloub` | yes | `rostering.projection.read` |
| R-8 | `/roster/special-months` | yes | `rostering.special_period.read` |
| R-9 | `/roster/client-declaration` | yes | `rostering.declaration.read` |
| R-10 | `/roster/variance` | yes | `rostering.variance.read` |
| R-11 | `/roster/transition-days` | yes | `rostering.transition_day.read` |

Screens in scope not fully verifiable end-to-end from code: **E-9** (no API, no
migration — prototype; see entry) and **E-6** (endpoint exists but is hard-wired to
return empty ledgers until phase 5). **R-12 / PD-579 does not exist in this commit**
(branch-only — §2.22).

**Non-`screens.ts` user-facing surfaces that matter:** E-2's tabs are sub-routes only
by tab state (no routes); E-7 has a review panel / capture wizard; E-8 a preview modal;
R-2 a create dialog, segments editor and generate dialog; R-3 a details modal and a
mark-duplicate dialog; R-5 create/split/close drawers; R-6 setup→preview two-step;
R-9 a declaration editor modal. None are registered screens; all are documented inside
their parent screen entry.

### 1.1 Three explicit questions — short answers (detail in §3)

1. **Can an employee be created before a site exists?**
   *At the entity/API level, yes; through every screen that actually creates a person,
   no.* `person` has no site or department column — FKs are only
   `legal_entity_id`, `nationality_id`, and the self-reference
   (`api/db/migrations/0103_identity.sql:31-60`); `createPersonSchema` has no `site_id`
   (`packages/contracts/src/identity.ts:229-260`); `POST /persons` guards only
   `identity.person.create` (`api/src/kernel/identity/person.controller.ts:139-146`).
   But the desktop has **no "new employee" form** — E-1 is search/list only
   (`app/src/pages/employee/E01EmployeeList.tsx:231-441`; no create button) — and both
   field paths require a site: `onboarding_draft.site_id NOT NULL`
   (`0104_person_adjacent.sql:87`), enforced client-side by E-7
   (`E07FieldOnboarding.tsx:255`, missing `الموقع` rejects), and
   `mobilization_batch.site_id NOT NULL` (`0104_person_adjacent.sql:113`) sent by E-8
   (`E08Mobilization.tsx:314`). The three reachable person-creation paths are
   `POST /persons` (API-only), E-7 onboarding approval, and E-8 mobilization commit.

2. **What must exist before assigning a roster / a work pattern?**
   An assignment is a `pattern_assignment` row. It requires:
   `employment_contract_id NOT NULL` (`api/db/migrations/0200_rostering.sql:363`),
   `roster_pattern_id NOT NULL` (`:365`), `person_id NOT NULL` (`:362`); the pattern
   requires `scope_site_id NOT NULL` (`:218`); and a contract requires
   `person` + `site` + `job_title` (`0103_identity.sql:146-150`). The assignment's
   `department_id` is nullable but the trigger forces it to equal the contract's own
   department (`0200:476-522`, hardened by `0311:327-382`). A cycle is required only
   indirectly: a *generated* pattern is stored against its cycle's continuous
   `period_kind='cycle'` pattern (PD-580, `assignment.service.ts:151-153`); an authored
   pattern needs no cycle. Full chain in §3.3 and workflow W-R1.

3. **What is per client / per site / per department / per employee?**
   See the scope table in §3.2. Contract/site/department are the commercial axis
   (`client → commercial_contract → site → department`); `shift_type` is global (or
   site-overridden), `cycle`/`pattern` are per site (+optional department) per period,
   an assignment is per employee-*contract*, and declarations/projections are per
   month.

---

## 2. Screen entries

### 2.1 E-1 — سجل الموظفين (Employee register/list)
- Route: `/employee/list` · Component: `app/src/pages/employee/E01EmployeeList.tsx` ·
  Module `employee` (`الموظفون والعقود`, `screens.ts:56`) / sidebar group
  `ملفات الموظفين` · `device: 'desktop'` · phase P1 (`app/src/nav/screens.ts:99`).
- Permission to open: `identity.person.read` (`screens.ts:99`); route gate
  `app/src/shell/ScreenGate.tsx:20-31`; sidebar filter `app/src/shell/Sidebar.tsx:34-56`.
  The same code (OR `portals.person.read`) guards `GET /persons` and `GET /persons/{id}`
  (`api/src/kernel/identity/person.controller.ts:99,149`). Matrix holders:
  `super_admin, project_manager, site_manager, site_supervisor, department_head, hr,
  payroll_accountant, internal_auditor, data_entry` (`api/test/authz/matrix.ts:1111-1116`).
- Classification: master/reference data + read-only operational index.
- Purpose: a server-paged/filtered register of persons. Search hits the server (`q` =
  job-number prefix, national-id exact, name contains — one `WHERE`,
  `E01EmployeeList.tsx:26-42`; `person.controller.ts:93-98`); the count is the server's
  over the whole filtered set (INV-9, `E01:136,310-323`). F3 focuses the search box,
  Enter looks up the typed number via the merge-following endpoint and opens the file
  (`E01:147-171,244-248`).
- Primary persona: HR / data entry / supervisors looking a person up.
- Reads: `usePersons` → `GET /persons?q&site&attendance_type&status&tag&page&limit`
  (`app/src/api/identity.ts:312-348`); `useSiteCatalogue` → `GET /sites`
  (`identity.ts:523-534`); `useTags` → `GET /tags` (`app/src/api/tags.ts:74-88`);
  `usePersonByJobNumber` → `GET /persons/by-job-number/{n}` (`identity.ts:356-368`);
  `useMe` → `GET /auth/me`. Row shape `PersonListRow`
  (`packages/contracts/src/identity.ts:795-806`). Columns: `الرقم الوظيفي`, `الاسم`,
  `المواقع` (sub `عقود سارية`), `نوع الدوام`, `الحالة`, `التاغات`
  (`E01:175-229`). Attendance badges `شهري`/`شفتات`/`يوميات`/`مقطوع` (`E01:46-50`);
  statuses `مسوّدة`/`تحت التجربة`/`نشط`/`موقوف`/`مؤرشف`
  (`app/src/api/identity.ts:1216-1222`).
- Creates/modifies: **none** — read-only screen; no create form and no mutation hook.
- Prerequisites / empty states: no site/client needed. Error
  `لم يُحمَّل السجل — لا تُعرض أي بيانات بديلة` (`E01:298-300`); lookup error
  `لم يُفتح أي ملف` (`E01:304-306`); table empty `جارٍ التحميل…` / `لا توجد بيانات`
  (`E01:352`). Rows with `merged` render a purple `مدموج` badge (`E01:183`); missing
  job number shows `بلا رقم وظيفي بعد` in the drawer (`E01:393`). Deferred: the
  `الموقوف صرفه` filter is deliberately absent (callout, `E01:326-336`).
- Reached from: TopBar File menu `سجل الموظفين` (F3) → `/employee/list`
  (`app/src/shell/TopBar.tsx:12`). No other in-app link.
- Leads to: E-2 `/employee/file?id=…` (`E01:170,381`) and
  E-3 `/employee/contracts?person=…` (`E01:372`, `إدارة العقود`, only if
  `identity.contract.read`, `E01:87,367`).
- Important actions: search box (`aria-label="بحث في سجل الموظفين"`, placeholder
  `بحث بالاسم أو الرقم الوظيفي أو الرقم الوطني…`, `E01:239-253`); filters `الموقع`,
  `نوع الدوام`, `الحالة`, `التاغ` (`E01:256-284`); row-click drawer; drawer buttons
  `إدارة العقود` and `فتح الملف الكامل` (`E01:365-386`). No confirm dialogs (no writes).
- States/lifecycle: person status closed set `draft|probation|active|suspended|archived`
  (`packages/contracts/src/identity.ts:72`); `merged` flag. `include_drafts` is never
  sent, so unapproved drafts are excluded server-side (`identity.ts:308-310`).
- Doc-vs-code conflicts: nav title `سجل الموظفين` vs docs `Employee list` /
  `قائمة الموظفين` (`docs/screens.md:66`, `docs/screens-ar.md:66`); code adds a
  `التاغات` column and site/type/status/tag filters and name+NID search, absent from
  the doc row (`screens.md:66`).
- Open/unclear: none material.

### 2.2 E-2 — ملف الموظف (Employee file, tabs)
- Route: `/employee/file` · Component: `app/src/pages/employee/E02EmployeeFile.tsx`
  (+ `app/src/pages/employee/E02/`) · `hideFromNav: true` (`screens.ts:36-42,100`) ·
  group `ملفات الموظفين` · desktop · P1.
- Permission to open: `identity.person.read` (`screens.ts:100`); sub-actions check
  `identity.contract.read` (`E02EmployeeFile.tsx:130`), `identity.document.upload`
  (`E02:134`), `tags.tag_membership.create` (`E02:137`), `tags.tag_membership.read`
  (`E02:138`).
- Classification: master data (one person's file) + operational edits.
- Purpose: the single file — identity, SS/compliance, disbursement channel,
  device/badge identifiers, documents — tabs over one file. One audited
  `GET /persons/{id}` per open (`E02:64-67`). Masked (`•••`) fields render as received
  and are never put in editable controls; hidden fields render label-only (PD-26,
  `E02:47-60,80-99`).
- Primary persona: HR.
- Reads: `usePerson` `GET /persons/{id}`; `useContracts` `GET /persons/{id}/contracts?as_of=`
  (`as_of = todayIso()`, `E02:107,113`); `useIdentifiers` `GET /persons/{id}/identifiers`;
  `useDisbursement` `GET /persons/{id}/disbursement`; `useDocuments`
  `GET /persons/{id}/documents`; `useSiteCatalogue` `GET /sites`; `useTags` `GET /tags`;
  `useLookup` `GET /lookups/{kind}` for banks/nationalities/exchange-houses
  (`E02:112-118,191-199`; hooks in `app/src/api/identity.ts:371-493`,
  `app/src/api/lookups.ts:198-225`).
- Creates/modifies:
  - `useUpdatePerson` → **`PUT /persons/{id}`** (`identity.ts:894-907`; controller
    `person.controller.ts:159-172`, `identity.person.update`).
  - `useUpsertDisbursement` → **`PUT /persons/{id}/disbursement`**
    (`identity.ts:915-929`; `disbursement.controller.ts:83-111`,
    `identity.disbursement.update`; schema `packages/contracts/src/onboarding.ts:164-192`).
  - `useUploadDocument` → **`POST /persons/{id}/documents`** (multipart, ≤10 MB,
    `identity.document.upload`, `onboarding.ts:277-294`).
  - `useDocumentDownload` → **`GET /documents/{id}/content`** (`identity.document.read`).
  - Tag membership → **`POST /tags/{id}/members`** and
    **`PATCH /tags/{id}/members/{memberId}`** (`app/src/api/tags.ts:151-186`), reason
    required.
  - Reasoned edits: `REASONED_PERSON_FIELDS = [ss_registered_wage, ss_enrolled,
    ss_enrolled_from, hire_date, fingerprint_exempt]` (`identity.ts:277-284`); the
    reason diff drives `reasonMissing` and disables Save (`E02:161,565`); amber callout
    `تعديل يؤثر على الرواتب — اذكر السبب` (`E02:601-610`). Disbursement per-channel
    server refinement: bank → `bank_id`+`iban`; wallet → `wallet_provider`+`wallet_phone`;
    exchange_house → `exchange_house_id` (`onboarding.ts:177-190`).
- Every tab (Arabic label → content):
  1. `البيانات الأساسية` (`basic`, `E02:654-758`) — Card `البيانات الشخصية والرقم الموحد`
     (refId `FR-EMP-1 / FR-EMP-13`): `الرقم الوظيفي الموحد (Master ID)`, `الاسم الكامل
     (بالعربية)*`, `الاسم الكامل (بالإنجليزية)`, `الرقم الوطني`, `رقم الجواز / الإقامة`,
     `تاريخ الميلاد`, `تاريخ التعيين (Hire Date)*`, `الجنس`, `الجنسية`, `الهاتف`,
     `حالة الحساب` (`E02:638-649`). Plus Card `العقود السارية لهذا الموظف`
     (refId `FR-EMP-2 / PD-33`) with `حالة العقد`/rates and note «التاغات لكل عقد على
     حدة — لا على الشخص (PD-10)» (`E02:722-756`).
  2. `الضمان والامتثال` (`compliance`, badge `BR-9`, `E02:760-832`) — `خاضع للضمان
     الاجتماعي`, `رقم الضمان الاجتماعي`, `راتب الاشتراك المعتمد (JOD)`, `تاريخ الاشتراك
     في الضمان`; rates `7.50%`/`14.25%` from strings (`E02:810-814`). Card
     `فئة الإعفاء من البصمة` (refId `FR-EMP-11`, `E02:817-830`).
  3. `قنوات الصرف والمالية` (`disbursement`, `E02:834-979`) — `قناة الصرف المعتمدة*`,
     `تاريخ سريان القناة*`; channel-conditional bank/wallet/exchange-house fields, plus
     derived read-only SWIFT (`E02:855-971`). Channel labels `حوالة بنكية` / `نقداً —
     أمين الصندوق` / `شركة صرافة` / `محفظة إلكترونية` / `شيك` (`identity.ts:1239-1245`).
     Empty: `لا توجد قناة صرف مسجَّلة لهذا الموظف بعد` (`E02:836-840`).
  4. `معرّفات الأجهزة والبصمة` (`identifiers`, badge = live count, `E02:981-1004`) —
     Card `سلاسل الربط ومعرّفات الأجهزة` (refId `FR-EMP-1`); read-only here, footer
     «يُحرَّر مداها من شاشة E-4». Empty: `لا توجد معرّفات مسجَّلة لهذا الموظف`
     (`E02:1001`).
  5. `الوثائق والتاغات` (`documents`, `E02:1006-1120`) — upload Card `إضافة وثيقة`
     (only if `identity.document.upload`) with `اسم الوثيقة`, `نوع الوثيقة*`,
     `تنتهي في`, `الملف*` (`صورة أو PDF، بحد أقصى ١٠ ميغابايت`); documents Card
     `الوثائق المرفقة` (status `موثَّقة` / `بانتظار التوثيق`); Card
     `التاغات الموجهة لقواعد الرواتب` (refId `PD-10 / §4.1`) + `ملاحظات إدارية`
     (`E02:1006-1118`). Empty: `لا توجد وثائق مرفوعة لهذا الموظف` (`E02:1091`).
- Important actions: `حفظ` (Ctrl+S, disabled when reason missing on a reasoned tab,
  `E02:559-568`); `إدارة العقود` (only if `identity.contract.read`, → E-3, `E02:728-737`);
  contracts table `تاغ` / end-tag X (permission-gated, `E02:445-462`); documents
  `رفع الوثيقة` (disabled unless file+kind, `E02:343,1060-1068`) and per-row `تنزيل`
  (`E02:520-529`). No confirm dialogs on the file.
- Prerequisites / states: needs a person id from `?id`/`?person` (`E02:102-104`);
  from TopBar `ملف موظف جديد` it opens with **no id** and renders a blank workspace
  (real reachable state, `app/src/shell/TopBar.tsx:13`, `E02:112-116,617`). Loading
  `جارٍ التحميل…`; error `لم يُفتح الملف — لا تُعرض أي بيانات بديلة` (`E02:588-591`);
  server refusals `رفض الخادم الحفظ`, `رفض الخادم تعديل قناة الصرف` (`E02:596-614`);
  contract empty `لا يوجد عقد ساري في هذا التاريخ` (`E02:754`); SS warning
  `راتب الاشتراك غير مسجّل` (`E02:804-808`).
- Reached from: E-1 (F3 / drawer / `فتح الملف الكامل`) and TopBar `ملف موظف جديد`
  (no id). Leads to: E-3 via `إدارة العقود`.
- Extra code finding: the `حالة الحساب` select posts `status` in the PUT body
  (`E02:638-649`, `E02/logic.ts:139`) but `updatePersonSchema` is `patchOf(personFields)`
  with no `status` (`identity.ts:229-253,269,286`); a non-strict `z.object` strips it,
  so the status change is silently dropped server-side. Also, `حفظ` is **not**
  permission-gated client-side (only load/pending/reason, `E02:565`), so a read-only
  role sees an enabled Save the API will 403.
- Doc-vs-code conflicts: title `ملف الموظف` vs docs `Employee file` /
  `الملف الشامل للموظف` (`screens.md:67`, `screens-ar.md:67`); docs omit the
  device/badge identifiers tab and the admin-notes field (`E02:981-1004,1114`).
- Open/unclear: whether the `status` drop is intentional (a comment at
  `identity.ts:224-227` says status is absent because "neither is the caller's to
  choose" — yet the E-2 UI offers it).

### 2.3 E-3 — ربط وإدارة العقود المتعددة (Contract linking)
- Route: `/employee/contracts` · Component:
  `app/src/pages/employee/E03ContractLinking.tsx` (+ `E03/`) · group `ملفات الموظفين` ·
  desktop · P1 (`screens.ts:101`).
- Permission to open: `identity.contract.read` (`screens.ts:101`). Write permissions
  (API): `identity.contract.create`, `.amend`, `.close`, `.set_primary`
  (`api/src/kernel/identity/contract.controller.ts:89,112,127,141`) and
  `identity.allowance.manage` (`contract-allowance.controller.ts:72,86,106`).
- Classification: master/reference data + operational (contract lifecycle).
- Purpose: the FR-EMP-2 reference screen — many concurrent contracts per person side by
  side with a timeline, the three dated verbs (create / amend = close+successor / close)
  and recurring allowances. Overlap: same (site, dept, title) overlap is a **409
  refusal rendered on the date fields**; a broader overlap is a **non-blocking advisory**
  (`E03:47-81`; `packages/contracts/src/identity.ts:392-401`). There is deliberately no
  `PUT /contracts/{id}` (`contract.controller.ts:46-48`).
- Primary persona: HR (contract administration); payroll/internal audit view-only.
- Reads: `GET /persons/{id}` (toolbar, `E03:149,583-584`); `GET /persons/{id}/contracts?as_of=`
  (`E03:150`; controller `contract.controller.ts:68-82`; row `EmploymentContractRow`
  `identity.ts:923-963`); `GET /reason-codes` (`E03:151`); `GET /sites`,
  `GET /departments?as_of=`, `GET /job-titles`, `GET /tags` (`E03:155`;
  `app/src/api/org.ts:448-468,529-559`; `app/src/api/lookups.ts:309-335`); per-row
  `GET /contracts/{id}/allowances` (`E03:124-138,179`).
- Creates/modifies:
  - `POST /persons/{id}/contracts` (`useCreateContract`, `identity.ts:663-677`;
    `identity.contract.create`); `createContractSchema` (`identity.ts:402-445`) —
    half-open dates + `contractShapeIssues`.
  - `POST /contracts/{id}/amend` (`identity.ts:693-707`; `identity.contract.amend`);
    `amendContractSchema` requires `effective_from` + `reason` and ≥1 changed field
    (`identity.ts:488-512`).
  - `POST /contracts/{id}/close` (`identity.ts:718-732`; `identity.contract.close`);
    schema = `effective_to` + `reason_code_id` + optional `note` (`identity.ts:519-524`).
  - `POST /contracts/{id}/set-primary` (`identity.ts:741-757`;
    `identity.contract.set_primary`); exactly one live primary (PRD-INV-20/BR-9c).
  - Allowances: `POST /contracts/{id}/allowances`,
    `POST …/{allowanceId}/amend`, `POST …/{allowanceId}/end` (`identity.ts:819-880`;
    `contract-allowance.controller.ts`; schemas `identity.ts:596-646`: amount>0, ≤4
    decimals, half-open, reason required).
  - `requiredPayRateKind` maps `شهري→monthly`, `يوميات→daily`, `شفتات→monthly`,
    `مقطوع→undefined` (`packages/contracts/src/common.ts:155-191`); `مقطوع` is never
    OT-eligible (`common.ts:193-206`); same-post overlap refused by DB constraint
    `employment_contract_no_same_post_overlap` (`identity.ts:392-397`).
- Important actions: `إضافة عقد جديد` (Ctrl+N, `E03:566`); primary-star per row
  (aria `تعيين هذا العقد كعقد أساسي`, `E03:449-461`); row icons
  `بدلات العقد المتكررة` / `تعديل العقد بتاريخ سريان` / `إنهاء العقد بتاريخ`
  (close disabled when `status !== 'active'`, `E03:552-556`); add modal footer
  `تثبيت العقد` with note `التداخل يقرّره الخادم — لا يُرفض شيء في المتصفح.` (`E03:757`);
  close uses danger `تأكيد الإنهاء` (`E03:1084`); allowance modals
  `حفظ البدل`/`تعديل البدل بتاريخ سريان`/`إنهاء البدل بتاريخ` with
  `تأكيد الإنهاء` (`E03:1125-1351`); Ctrl/⌘+N opens add, Escape closes modals
  (`E03:228-246`).
- Prerequisites / states: person id + (for create) site, job title, optional dept;
  reason codes must load for close. Empty: table `لا يوجد أي عقد ساري في هذا التاريخ`
  (`E03:703`); timeline `لا يوجد عقد لعرضه على المحور الزمني` (`E03:716-718`); load
  failure `لم تُحمَّل العقود` (`E03:590-594`); advisory warning strip
  `تنبيه من الخادم — حُفظ العقد` (`E03:607-624`); amend success
  `اعتُمد التعديل — صفّان بتاريخين، بلا يوم مشترك` (`E03:626-659`); allowance refused
  `حُفظ العقد، لكن رُفض البدل` (`E03:596-605`); 409 inline date errors
  (`ADD_DATE_ERROR_ID`/`ADD_DATE_TO_ERROR_ID`, `E03:767-779,864-897`); reason-required
  inline messages (`E03:1064-1066,962,1245`); `مقطوع` OT auto-untoggle message
  (`E03:800-811`). Billing rate is read-only for HR (sale price in A-1/A-4,
  `E03:856-859,1045-1048`).
- States/lifecycle: `ContractStatus = active | ended | suspended`
  (`identity.ts:93-94`); `منتهٍ`/`معلّق` rows; `supersedes_contract_id` renders
  `يلي …` (`E03:485-487`); close is a dated row, never a delete (INV-10).
- Reached from: E-1 drawer and E-2 contracts card (`إدارة العقود`). Leads to: nowhere.
- Doc-vs-code conflicts: title `ربط وإدارة العقود المتعددة` vs docs `Contract linking` /
  `ربط العقود المتعددة` (`screens.md:68`, `screens-ar.md:68`); docs omit the recurring
  allowances manager, the primary-contract star / PRD-INV-20, the amend (close+successor)
  and dated-close verbs, and the timeline (`E03:446-559,707-746,1125-1351`); docs list
  "billing rates" as HR entry but the code sends `billing_rate: null` (HR display-only).
- Open/unclear: no client-side write gating — read-only roles that hold
  `identity.contract.read` see enabled write controls (API 403).

### 2.4 E-4 — ربط معرّفات البصمة (Badge/card ↔ device mapping)
- Route: `/employee/id-mapping` · Component: `app/src/pages/employee/E04IdMapping.tsx` ·
  group `الهوية والربط` · desktop · P1 (`screens.ts:102`).
- Permission to open: `identity.unresolved_badge.read` (`screens.ts:102`). Writes:
  `identity.identifier.create` (`person.controller.ts:190-198`),
  `identity.identifier.update` (`identifier.controller.ts:20-35`),
  `identity.unresolved_badge.map` (`onboarding/unresolved-badge.controller.ts:54,80,99`).
- Classification: exception handling + master/reference data (identifier chains).
- Purpose: case A1 — one man may hold several disjoint identifiers (internal reference,
  client badge on a device, BioTime id at a site) unique only within
  `(kind, scope, period)`, plus a queue of badges seen on a device that matched nobody.
  Stated rule: «الرقم بلا نطاقه لا يدلّ على أحد» (`E04IdMapping.tsx:599-611`); a badge
  value is **not** the job number (`E04:757-760`).
- Reads: `GET /sites` (`identity.ts:523-533`), `GET /persons?q=` (`identity.ts:312-347`),
  `GET /persons/{id}` lazy (`identity.ts:371-381`), `GET /persons/{id}/identifiers`
  (`identity.ts:407-424`), `GET /identity/unresolved-badges?site_id&status&raw_badge&device_serial`
  (`identity.ts:599-624`), `GET /devices` (`app/src/api/devices.ts:86-113`),
  `GET /devices/badges?device=` (`devices.ts:125-149`), `GET /auth/me`. Chains table:
  `kind`/`value`/`scope`/`validity`; queue rows: `raw_badge`, `device_serial`+site,
  `first_seen_at`, `last_seen_at`, `punch_count` (server-sorted desc,
  `E04:402-480,659`). Focus params `?badge=&device=&returnTo=` narrow the queue
  (`E04:171-177,331-348`).
- Creates/modifies:
  - `POST /persons/{id}/identifiers` — body `{kind, value, scope_device_serial,
    scope_site_id, valid_from, valid_to, source:'e4_manual_mapping'}`
    (`E04:707-715`); `createIdentifierSchema` (`identity.ts:304-325`); server refuses
    `client_badge`/`biotime_id` for a draft/archived person (422
    `لا يمكن ربط بصمة بشخص مسودة أو مؤرشف`, `identifier.service.ts:63-74`); duplicate
    live `(kind,value,scope,period)` → 409 `person_identifier_one_live_owner`.
  - `PUT /identifiers/{id}` — only `{valid_from, valid_to}`; kind/value/scope never
    edited in place (`identity.ts:1011-1042`).
  - `POST /identity/unresolved-badges/{id}/map` body `{person_id, valid_from}` —
    creates a `client_badge` scoped to the **sighting's own device**, `valid_to: null`
    (`unresolved-badge.service.ts:145-158`); refuses draft/archived (422); asserts
    sighting `open`; reprocesses quarantined punches (`:185-186`).
  - `POST …/mark-foreign` body `{note}` — status `foreign_candidate`, kept, no
    `resolved_person_id` (`unresolved-badge.service.ts:198-210`).
  - `POST …/dismiss` body `{reason}` — reason mandatory (`onboarding.ts:777`,
    `ReasonRequired` at `unresolved-badge.service.ts:219`).
- Important actions (Arabic): `ربط بطاقة بموظف` (`E04:619-626`); queue row icons
  `إسناد إلى موظف` / `بطاقة شركة أخرى` / `استبعاد البطاقة` (`E04:474-476`); chain
  `تعديل فترة الصلاحية` (`E04:444-449`); modal footers `حفظ الربط` / `تأكيد الإسناد` /
  `تأكيد` / `تأكيد الاستبعاد`(danger) (`E04:744,1014,1119,1166`); contextual
  `عرض الطابور كاملاً` (`E04:572`); held-elsewhere jump
  `عرض ربط «{name}» لإنهائه` (`E04:980`); `ReprocessNote` links
  `العودة إلى الدفعة` / `وحدة استيراد البصمة` shown only to `attendance.import.run`
  holders (`E04:93-102`).
- Prerequisites / empty states: chains empty `ابحث برقم وظيفي أو اسم لعرض سلاسل معرّفات
  الموظف` / `جارٍ التحميل…` / `لا توجد معرّفات مسجَّلة لهذا الموظف` (`E04:638-642`);
  queue `جارٍ التحميل…` / `لا توجد بطاقات غير محلولة حالياً` (`E04:670`); errors
  `لم يُحمَّل طابور البطاقات` / `لم تُحمَّل سلاسل المعرّفات` (`E04:557,562`).
  Card sources: map = sighting device; manual add = device serial from the A-15
  registry (never typed, `E04:276-282`; free-text fallback if device list fails,
  `E04:857-872`) or a site for `biotime_id` (`E04:912-929`); validity
  `سريان من`/`سريان حتى (اختياري)` (`E04:931-949`).
- Reached from: **T-5** quarantine row → `/employee/id-mapping?badge=&device=&returnTo=`
  (link text `ربط البطاقة بموظف`, `T05ImportConsole.tsx:394-406`); **T-7**
  unknown-badge callout → `ربط معرّفات البصمة` (`T07ReviewQueues.tsx:602-609`).
  Leads to: `/attendance/import`, `returnTo` batch.
- States/lifecycle: sighting `open → mapped | foreign_candidate | dismissed` (terminal;
  only `open` actionable, `unresolved-badge.service.ts:69-79`; labels `مربوطة`,
  `بطاقة شركة أخرى`, `مستبعدة` at `E04:126-130`); identifier open (`مستمر`) vs closed
  (`E04:435-437,635`).
- Extra finding: the device picker calls `GET /devices`, restricted to
  `attendance.device.manage` OR `attendance.import.run` (`app/src/api/devices.ts:83-85`);
  the E-4 write roles `hr`/`data_entry` hold neither (`matrix.ts:1245-1250,1722-1727`),
  so the free-text fallback is the workaround.
- Doc-vs-code conflicts: nav `ربط معرّفات البصمة` vs `docs/screens-ar.md:69`
  `خريطة مطابقة البصمات` and "الرقم الوظيفي المركزي"; code asserts the badge is not
  the job number (`E04:757-760,686`).

### 2.5 E-5 — دمج السجلات المكرّرة (Duplicate merge)
- Route: `/employee/duplicates` · Component:
  `app/src/pages/employee/E05DuplicateMerge.tsx` · group `الهوية والربط` · desktop · P1
  (`screens.ts:103`).
- Permission to open: `identity.merge.read` (`screens.ts:103`). Writes:
  `identity.merge.preview`, `.execute`, `.dismiss` (`api/src/kernel/identity/merge/merge.controller.ts:100,111,130,143`).
- Classification: exception handling / review.
- Purpose: review, preview and execute an **irreversible** merge of two duplicate person
  files under three rules: a name never scores a pair; the preview is mandatory and its
  hash goes into the execute; a merge needs a reason **code** + a mandatory **note** +
  an explicit acknowledgement (`E05DuplicateMerge.tsx:38-58`).
- Reads: `GET /identity/merge-candidates?status=` (`identity.ts:633-651`),
  `GET /persons/{id}` per party (`identity.ts:388-400`), `GET /reason-codes`
  (`identity.ts:542-556`), `GET /auth/me`. Table: `score`, `matched_on`
  (`MERGE_SIGNAL_AR`), party A/B name+job number, `detected_at`, `status`
  (`E05:76-90,375-400`).
- Creates/modifies:
  - `POST /persons/merge-candidates/scan` (`identity.ts:1196-1207`;
    `identity.merge.preview`) — upserts candidates, returns `{scanned, created, updated}`
    (`merge.service.ts:223-268`).
  - `POST /persons/merge/preview` `{a,b,survivor}` → `{movers, conflicts, preview_hash}`
    (`identity.ts:1128-1141`), re-fired on pair/survivor change (`E05:132-141`).
  - `POST /persons/merge` `{a,b,survivor,reason_code_id,note,preview_hash}`
    (`identity.ts:1155-1167`; `identity.merge.execute`); `mergeExecuteSchema` = note
    trimmed 3–1000, reason required, hash 1–128 (`identity.ts:753-767`); server
    recomputes the hash else 409 `المعاينة غير مطابقة — أعد المعاينة قبل تنفيذ الدمج`
    (`merge.service.ts:319-328`); missing reason → 422
    `سبب الدمج مطلوب — الدمج إجراء حساس` (`:299-309`).
  - `POST /persons/merge-candidates/{id}/dismiss` `{reason}` min 3 (`identity.ts:1172-1188`;
    `merge.service.ts:410-419`).
  - Execute side effects (one tx): identifier collisions on the same `(kind,value,scope)`
    closed at merge date; all registered movers move; merged row archived with
    `merged_into_person_id`; `person_merge` row; candidates closed; one audit
    `action:'merge'` (`merge.service.ts:331-395`).
- Candidate-pair evidence: only `national_id` 0.60, `passport_no` 0.50,
  `identifier_value` 0.40, `birth_date_phone` 0.30; threshold pending ≥ 0.70 else weak
  (`api/src/kernel/identity/index.ts:468-476`); DB CHECK refuses `name`
  (`identity.ts:112-116`); callout `لا ترشيح بالاسم وحده أبداً` (`E05:310-321`).
- Important actions: `إعادة فحص المكرّرات` (`E05:236`); status `Segmented`
  `الكل`/`بانتظار المراجعة`/`مرشّح ضعيف`/`مؤكَّد`/`مدموج` (`E05:64-70`); survivor
  `السجل الباقي:` (`E05:356-366`); `تنفيذ الدمج نهائياً` / `تم الدمج` (danger,
  `disabled={!canExecute}`, `E05:499-506`); `ليسا نفس الشخص` (disabled until note ≥3,
  `E05:512-518`); fields `ملاحظة الدمج`* , `رمز سبب الدمج`*, ack
  `أؤكد أن هذا الإجراء نهائي ولا يمكن التراجع عنه.` (`E05:449-475`).
- Prerequisites / states: empty `لا يوجد تطابق في هذا الطابور` (`E05:345`); preview
  `جارٍ حساب المعاينة…` (`E05:405`); merge error `رفض الخادم الدمج — لم يُنقل أي صفّ`
  (`E05:479-489`); locked `مقفل — هذا الزوج مدموج بالفعل` (`E05:492-505`). Candidate
  lifecycle `pending → confirmed | dismissed | merged` (`identity.ts:96-104`).
- Reached from: **nothing in-app** (only the sidebar entry; grep of `employee/duplicates`
  finds only `screens.ts:103`). Leads to: nowhere (stays with the result callout).
- Doc-vs-code conflicts: title `دمج السجلات المكرّرة` vs `docs/screens-ar.md:70`
  `دمج الحسابات المكررة`; docs understate the code+note+ack gate; `مستبعَد` is a status
  label but absent from the status filters (`E05:64-70`).

### 2.6 E-6 — الحساب المالي للموظف (Employee financial account)
- Route: `/employee/financial-account` · Component:
  `app/src/pages/employee/E06FinancialAccount.tsx` · group `ملفات الموظفين` · desktop ·
  P1 (`screens.ts:104`).
- Permission to open: `identity.person.read` (`screens.ts:104`); API
  `GET /persons/{id}/financial-account` guarded `identity.person.read`
  (`person.controller.ts:231-236`).
- Classification: reporting / read-only.
- Purpose: a read-only, person-scoped financial account. Its real point is honesty about
  **why** it is empty: loading, genuinely-empty (phase-5 data not yet written) and failed
  are three distinct renders (`E06FinancialAccount.tsx:16-38`); `total_row_count: 0` is
  an explicit answer (INV-9).
- Reads (single endpoint): `GET /persons/{id}/financial-account`
  (`app/src/api/identity.ts:501-513`). Response `FinancialAccount` (`identity.ts:239-258`):
  `current_advance` (with `withheld_to_date`, `vouchered_to_date`, server-computed
  `undocumented_gap`, `installments`), three list envelopes `advances`/`ledger`/`leave`
  (`rows`, `total_row_count`, `totals`), and `suspense { balance, opened_at, reason, held }`.
  KPI tiles `الرصيد الجاري للسلفة`, `رصيد الأمانات (موقف)`, `إجمالي أيام الإجازات
  المتبقية`, `أقساط السلفة الحالية`; cards `خطة السلفة الحالية وجدول الأقساط`,
  `السلف القديمة (مغلقة)`, `أرصدة الإجازات — بالمرساة التعاقدية`,
  `كشف الحركة المالية (سجل السلف والاستقطاعات)` (`E06:170-347`).
- Creates/modifies: **none** — no form, no mutation, no confirm; money stays a string
  and the browser computes no total (`E06:46-50,231-234`).
- Prerequisites / states: no person id → callout `لم يُحدَّد موظف` + toolbar
  `الحساب المالي يخصّ الشخص لا العقد — يُفتح من سجل الموظفين أو من ملف الموظف.`
  (`E06:150-168`). Failure `لم يُحمَّل الحساب المالي — لا تُعرض أي أرقام بديلة`
  (`E06:156-160`). Per-section: `جارٍ التحميل…`, `تعذّر تحميل هذا القسم`, or
  section-specific empties (`لا توجد خطة سلفة قائمة…`, `لا توجد سلف مغلقة…`,
  `لا توجد أرصدة إجازات…`, `لا توجد حركات مالية…`) plus
  `تصل بيانات هذا القسم مع المرحلة 5 …` (`E06:41-44,256-329`). Server phase-1 returns
  a well-formed empty account (`person.controller.ts:213-263`), so a fresh install shows
  the phase-5 note.
- Reached from: **nothing in-app** (grep finds only `screens.ts:104` and the api module);
  the screen's own text says it should open from E-1/E-2, but no such link exists.
  Leads to: nowhere.
- Doc-vs-code conflicts: docs `E-6` list the content but omit the phase-5 empty caveat
  (`screens.md:71`, `screens-ar.md:71`).
- Open/unclear: the stated navigation (open from E-1/E-2) is not implemented.

### 2.7 E-7 — التسجيل الميداني (Field onboarding)
- Route: `/employee/field-onboarding` · Component:
  `app/src/pages/employee/E07FieldOnboarding.tsx` · group `الحشد والميدان` · `device:
  'touch'` · P1 (`screens.ts:105`).
- Permission to open: `identity.onboarding.read` (`screens.ts:105`). Writes:
  `identity.onboarding.create` (create + update + ocr, `onboarding.controller.ts:74,99,145`),
  `identity.document.upload` (upload, `:119`), `identity.onboarding.submit` (`:164`),
  `identity.onboarding.approve` (`:183`), `identity.onboarding.reject` (`:197`).
- Classification: operational (field) + approval (HR queue).
- Purpose: four-step tablet wizard — capture name/hire date/site, create a draft,
  photograph documents to the server, run OCR assist into editable fields, submit for HR
  approval. Rule: a machine may present evidence and may not reach a verdict (INV-8;
  `E07FieldOnboarding.tsx:36-43`; OCR writes no person column,
  `onboarding.service.ts:264-268`). A draft is not an employee: no master job number and
  cannot hold a contract until approval (`E07:44-48`). Steps: `التقاط صور الوثائق`,
  `مساعدة OCR`, `الملف المؤقت`, `الاعتماد` (`E07:95-100`).
- Reads: `GET /sites` (`app/src/api/onboarding.ts:181-192`),
  `GET /onboarding?status=submitted` and `?status=in_progress`
  (`onboarding.ts:128-144`), `GET /onboarding/{id}` (`onboarding.ts:147-157`),
  `GET /persons/{id}/documents` (`identity.ts:476-493`), `GET /auth/me`. Fields
  `person_name_ar`, `site_id`, `submitted_at`, `status`, `rejection_reason`,
  `reviewed_at`, `person_id`, `ocr_suggestions` (`E07:226-240`).
- Creates/modifies:
  - `POST /onboarding` creates the draft **and** a `person(status='draft')` in one tx
    (`onboarding.service.ts:147-190`); `createOnboardingSchema` requires `site_id`,
    `name_ar`, `hire_date` (`packages/contracts/src/onboarding.ts:355-367`). Client
    pre-flight missing required field → `أدخل «${missing}» قبل التصوير أو المتابعة`
    (`E07:255-259`).
  - `PUT /onboarding/{id}` subset patch; server refuses once `approved`; `national_id`
    checked free (`onboarding.service.ts:203-216`).
  - `POST /onboarding/{id}/documents` multipart (`onboarding.controller.ts:113-138`),
    10 MB.
  - `POST /onboarding/{id}/ocr {document_id}` — suggestions only, no person column
    (`onboarding.service.ts:248-278`); 422 `الوثيقة لا تخص هذه المسودة`.
  - `POST /onboarding/{id}/submit` — from `in_progress`/`rejected` only
    (`onboarding.service.ts:281-313`), fires the notification hook.
  - `POST /onboarding/{id}/approve` — assigns master job number, promotes the person to
    `probation`, writes the `internal_reference` identifier (`onboarding.service.ts:315-357`).
  - `POST /onboarding/{id}/reject {reason}` — reason mandatory (`onboarding.service.ts:359-368`).
- Important actions: step chips (disabled unless done/submitted, `E07:826-859`); capture
  tiles (`<input type=file capture=environment disabled={!online}>`, `E07:897-934`);
  OCR `تصحيح`/`تأكيد` (`E07:989-1003`); bottom `السابق` / dynamic
  `إرسال للاعتماد`|`التالي` (`E07:1124-1145`); review panel `العودة إلى قائمة الانتظار`,
  `متابعة التعبئة`, `تصحيح وإعادة الإرسال`, `اعتماد ومنح الرقم الوظيفي`,
  `رفض مع بيان السبب` (`E07:501-676`); queue `تسجيل جديد` (`E07:746-758`); reject modal
  `تأكيد الرفض` with required `سبب الرفض` and client floor
  `السبب مطلوب — ثلاثة أحرف على الأقل، فالمهندس في الموقع يحتاج أن يعرف ماذا يصوِّر من
  جديد.` (`E07:473-480,1150-1178`). **No confirm dialog for approve** — it fires directly.
- Prerequisites / states: online required (offline banner
  `لا يوجد اتصال بالخادم — الإرسال متوقف`, `E07:791-800`); queue
  `جارٍ تحميل التسجيلات…` / `لا توجد تسجيلات بانتظار الاعتماد` (`E07:760-762`); 404
  `المسودة غير موجودة أو حُذفت` (`E07:530`); server refusal `رفض الخادم الإجراء`
  (`E07:808`); status callouts `لم تُرسل للاعتماد بعد` / `بانتظار اعتماد الموارد البشرية`
  / `اعتُمدت` / `رُفض الملف المؤقت` (`E07:547-580`).
- Reached from: backend notification deep link
  `link: /employee/field-onboarding?draft=${draft.id}`
  (`api/src/surfaces/workflow/notifications/subscriptions.ts:140,159`); page reads
  `?draft=` (`E07:176-186`). Leads to: nothing (URL state only).
- States/lifecycle: draft `in_progress | submitted | approved | rejected`
  (`packages/contracts/src/onboarding.ts:299`); UI modes showReview/showQueue/showCapture
  (`E07:199-203`). Local status labels differ from the contract's
  `ONBOARDING_STATUS_LABEL_AR` (`onboarding.ts:301-306`) — see conflicts.
- Doc-vs-code conflicts: nav `التسجيل الميداني` vs `docs/screens-ar.md:72`
  `المباشرة والتسجيل الميداني`; local labels `لم تُرسل للاعتماد بعد` /
  `بانتظار الاعتماد` vs the shared contract labels `قيد الإدخال` / `مُرسل للمراجعة`
  (`packages/contracts/src/onboarding.ts:301-306`).

### 2.8 E-8 — كشف المباشرات (الحشد الجماعي) (Bulk mobilization)
- Route: `/employee/mobilization` · Component:
  `app/src/pages/employee/E08Mobilization.tsx` · group `الحشد والميدان` · `device:
  'touch'` · P1 (`screens.ts:106`).
- Permission to open: `identity.mobilization.read` (`screens.ts:106`). Writes:
  `identity.mobilization.create` (`mobilization.controller.ts:48`),
  `identity.mobilization.commit` (`:74`).
- Classification: operational (field, bulk data entry) + review.
- Purpose: bulk mobilization sheet — paste/type a crew, request a **server-computed
  preview** of four outcomes, then commit exactly that preview. Creates nobody until
  commit (`E08Mobilization.tsx:36-56`). `TARGET_HEADCOUNT = 456` (`E08:70`).
- Reads: `GET /sites` (`app/src/api/org.ts:448-475`), `GET /sites/{id}/departments`
  (`org.ts:487-514`), `GET /work-packages?client=` (`org.ts:642-662`), `GET /job-titles`
  (`app/src/api/lookups.ts:335`), `GET /mobilization/batches/{id}` (stale-batch re-read,
  `app/src/api/onboarding.ts:166-178`). Row fields `row_no, name_ar, national_id,
  id_or_passport, job_title_id, grade_id, daily_rate, start_date, readiness{medical,
  safety,equipment}, notes` (`packages/contracts/src/onboarding.ts:501-515`).
- Creates/modifies:
  - `POST /mobilization/batches` — preview only, creates nobody
    (`app/src/api/onboarding.ts:349-354`); body built by `sheetForTheWire()`
    (`E08:296-321`): `grade_id: null` always (no control; `E08:296-298`),
    `department_id: null` always (`E08:317-318`), `attendance_type`, `rows`.
    `createMobilizationBatchSchema` requires `site_id`, `attendance_type`, rows 1–2000
    (`onboarding.ts:522-535`). Server refuses a `شهري`/`شفتات` batch because the rate
    column is daily (sheet-denomination guard, `mobilization.service.ts:132-152`).
  - `POST /mobilization/batches/{id}/commit {preview_hash}` — applies exactly the
    previewed outcomes (`onboarding.ts:382-401`); three 409 `PreviewStale` cases
    (`mobilization.service.ts:63-84,361-374,397-403`).
  - Commit **does create** persons and contracts (`mobilization.service.ts:411-485`):
    `new_person` → `PersonService.create` (status `probation`), `matched_existing` reuse
    the match, then `ContractService.create` per row with `pay_rate_kind:'daily'`,
    `pay_rate = row.daily_rate`, `is_primary` only for `new_person`; readiness chips
    become contract tag memberships (`:510-523`); `duplicate_candidate`/`invalid` are
    committed `false` and left for a human (`:281-284,431-443`).
- Preview invalid reasons (Arabic, `E08:111-118`): `لا يوجد رقم وطني ولا جواز على الصف`,
  `المهنة غير معروفة في دليل المهن`, `تاريخ المباشرة أقدم من 60 يوماً`,
  `الصف مكرّر داخل الكشف نفسه`, `لا يوجد أجر يومي — لا يمكن إنشاء عقد بلا أجر`.
  Backdate window 60 days (`onboarding.ts:478-479`).
- Important actions: `معاينة الكشف` (disabled if rows empty, `E08:457-459`) / `بدء كشف
  جديد` when locked; toolbar selects `الموقع`,`القسم`,`حزمة العمل`,`نوع الدوام`, date
  `تاريخ المباشرة الافتراضي` (disabled when locked, badge `مقفل — مثبّت على الخادم`,
  `E08:465-501`); `إدراج الصفوف` (`E08:532`); `إضافة صف` (`E08:546`); per-row
  `تكرار الصف` / `حذف الصف` (`E08:440-441`); readiness chips `فحص طبي`,`تدريب سلامة`,
  `معدات` (`E08:412-414`); preview footer `تثبيت الكشف` (`E08:573-575`). No reopen/edit
  after preview ("the fix for a bad sheet is a new batch", `E08:352-361`).
- Prerequisites / states: empty sheet `الكشف فارغ` + hint
  `الصق الكشف الذي بين يديك أعلاه، أو أضف صفاً واحداً وابدأ بالإدخال. لا توجد أسماء
  جاهزة هنا — كل اسم في هذا الكشف يصير شخصاً.` (`E08:554-558`); commit error
  `رُفض التثبيت — لم يُكتب شيء` (`E08:505-512`); locked footer
  `الكشف مقفل: لا يوجد تعديل على صف بعد التثبيت …` (`E08:548-549`). Batch status
  `previewed | committed | abandoned` (`onboarding.ts:441-447`).
- Reached from: sidebar only (no deep link, no in-app navigate; grep of `app/src`+`api/src`).
  Leads to: nowhere.
- Doc-vs-code conflicts: `docs/screens-ar.md:73` says **364** workers per batch, code
  `TARGET_HEADCOUNT = 456` and the callout says 456 (`E08:70,516`); docs require
  `profession + grade` but grade is always null with no picker (`E08:296-298,385`).
  Device/phase agree.

### 2.9 E-9 — الأرصدة الافتتاحية (Opening balances)
- Route: `/employee/opening-balances` · Component:
  `app/src/pages/employee/E09OpeningBalances.tsx` · group `الهوية والربط` · desktop ·
  phase **P8** (`screens.ts:107`).
- Permission to open: `payroll.opening_balance.manage` (`screens.ts:107`). **This code
  does not exist in the matrix** — the nearest is `payroll.leave.opening_balance`
  (`api/test/authz/matrix.ts:381,2098`); the screen-permissions gate only covers P0/P1/P2,
  so it does not catch P8 (`screens.ts:17-26`). The permission is in
  `KNOWN_UNBACKED` (`api/test/authz/screen-permissions.spec.ts:74-79`).
- Classification: migration/setup + reporting/read-only.
- **Wiring: NOT wired.** The only data import is `@tajwal/seed-data`
  (`E09OpeningBalances.tsx:13`: `EMPLOYEES, ADVANCES, SETTLEMENTS, DUPLICATE_CANDIDATES,
  siteById, seeded`). There is no `app/src/api/*` migration/opening module, and the
  backend surface is a one-line placeholder:
  `api/src/surfaces/migration/index.ts:1` (`// surfaces/migration — opening balances,
  reconciliation, override migration. Phase 8.`).
- Purpose: static migration/reconciliation console — as-of date, opening advance plans,
  unvouchered withholdings, suspense balances, leave balances with contract-year anchors,
  registered SS wage vs actual, in-flight items, system-vs-control reconciliation. States
  the migration is manual by design (FR-MIG-1/2); minimum carry-forward is hire date
  (`E09:167-169`).
- Reads (seed only): `EMPLOYEES` → sample `OB_SAMPLE` and `SUSPENSE_EMPLOYEES`
  (`E09:19,37`); `ADVANCES` (`E09:60-106`); `SETTLEMENTS` filtered `نقل داخلي` non-posted
  (`E09:40`); `DUPLICATE_CANDIDATES` pending (`E09:41`); `siteById`.
- Creates/modifies: **none.** Only local state (`asOfDate`, `selectedRecon`,
  `exportFlash`, `advanceFilter`, `E09:53-56`). The export action is a 3-second flash,
  no file (`E09:145`); as-of exclusion is client arithmetic (`E09:60-62`).
- Important actions: `تصدير تقرير المطابقة` (no-op flash, `E09:145-147`); date
  `تاريخ الأساس (as-of)` default `2026-08-01` (`E09:53,152-154`); advance filter `الكل`
  / `غير مكتملة فقط` (`E09:183-184`); reconciliation row click reveals its note
  (`E09:284-300`).
- Prerequisites / states: `تاريخ الأساس (as-of)` with note
  `لا استيراد آلي (FR-MIG-1)` (`E09:155-157`); badge `<n> خطة سلفة بعد تاريخ الأساس —
  خارج اللقطة` (`E09:158-162`). KPI tiles `محتجز خطط السلف`, `محتجز غير مسند`
  (`«سلم لم توزع»`), `أمانات الموقوفين`, `رصيد إجازة (عينة الأساس)`, `بنود مطابقة فاشلة`
  (`E09:172-176`). Plan-level reconciliation with tolerance `{money: 0.5, days: 0.5}`
  (`E09:70-77`) and status `مطابق` / `تحقّق مطلوب` (`E09:280`). Empty in-flight lists
  `لا توجد عمليات نقل مفتوحة عند تاريخ الأساس.` / `لا توجد طلبات دمج معلَّقة.`
  (`E09:226-265`).
- Reached from: TopBar File menu `الأرصدة الافتتاحية` → `/employee/opening-balances`
  (`app/src/shell/TopBar.tsx:14`). Leads to: nowhere.
- Doc-vs-code conflicts: `docs/screens-ar.md:74` `الأرصدة الافتتاحية والمطابقة` vs nav
  `الأرصدة الافتتاحية`; `SYSTEM_MAP.md:34` calls opening balances "Not built" which is
  true for the backend but a screen component exists as a prototype; phase-8 spec
  describes planned endpoints (`docs/phases/phase-8-reporting-migration/spec.md:295-303`).
- Open/unclear: the screen is a P8 prototype shipped in the nav; its permission code is
  unbacked so it is effectively hidden from every role by `can()` fail-closed.

### 2.10 E-10 — نهاية الخدمة (End of service)
- Route: `/employee/end-of-service` · Component:
  `app/src/pages/employee/E10EndOfService.tsx` · group `ملفات الموظفين` · desktop · P5
  (`screens.ts:108`).
- Permission to open: `payroll.eos.read` (`screens.ts:108`); write
  `payroll.eos.terminate` (`api/src/money/payroll/payroll-tax-eos.controller.ts:63,73`).
  Foreign entity/missing person → 404 never 403 (`:84-98`, PD-164/PD-191).
- Classification: operational (monthly-ish, per-person) + calculation/trace.
- Purpose: pick a person and termination date; read the server-computed EOS accrual
  (service from `hire_date`, last basic wage, template params with `غير مؤكّد` badge),
  render the amount with its served resolution trace, and post a termination to obtain a
  **settlement preview** (`gross/deductions/net/net_payable`). All arithmetic is
  server-side (`E10EndOfService.tsx:24-38,60-65`).
- Reads: `GET /persons` (`app/src/api/identity.ts:312-348`), `useSiteNames`
  (`app/src/api/name-resolvers.ts:112`), `GET /eos/{person_id}?as_of=`
  (`app/src/api/eos.ts:59-74`; response `EosAccrualResponse`
  `packages/contracts/src/payroll/eos.ts:17-40`), `GET /traces/{id}`
  (`app/src/api/rules.ts:392-402`). Rendered fields: `service_days`, `service_years`,
  `last_basic_wage`, `accrued`, `template_code`, `template_parameters{months_per_year,
  year_basis, enrolled_service_share, wage_base, accrue_after_ssc_enrolment,
  unconfirmed}`, `trace_id`, `confirmed` (`eos.ts:17-40`). `hire_date` is read from the
  trace's `input` step because it is not on `EosAccrualResponse` (`E10:36-37,67-70`).
- Creates/modifies: `POST /eos/{person_id}/terminate` body
  `{termination_date, reason_code_id: null, note: reason}` (`E10:99-105`); schema
  `terminatePreviewSchema` (`packages/contracts/src/payroll/eos.ts:43-48`). The chosen
  reason travels as **`note`**; `reason_code_id` is sent `null` (no reason-code lookup
  wired, `E10:43-44,103`). **Side effect: preview only** — the service recomputes/upserts
  `eos_accrual` and returns `settlement_preview`; it does **not** insert a settlement or
  terminate the person/contract (`api/src/money/payroll/eos/service.ts:372-396`;
  accrual upsert `:283-310`). Server rules: formula
  `accrued = service_years × last_basic_wage × months_per_year` (PD-369), monthly wage
  base only (a daily/hourly last contract → 422 `eos_wage_base_unsupported`, `:36-39,77-87`),
  SS-enrolment split from `person.ss_enrolled_from` (PD-372, `:178-194`),
  `net_payable = trunc(net, 2)` (`:379-386`).
- Important actions: `اعتماد التسوية والصرف` (shown only when `!settlement`; replaced by
  badge `معاينة التسوية جاهزة`; no confirm dialog, `E10:265-269`); toolbar person picker,
  date `تاريخ الإنهاء (وبتاريخه يُقرأ الاستحقاق)` default `2026-08-26`, reason select
  `سبب الإنهاء` with options `استقالة`, `إنهاء عقد — انتهاء المدة`, `إنهاء من قِبل صاحب
  العمل`, `تقاعد`, `فصل تأديبي`, `وفاة` (`E10:45-52,139-155`). Selecting `فصل تأديبي`
  shows callout `سبب الإنهاء يستوجب مراجعة قانونية` (`E10:159-163`).
- Prerequisites / states: person error `تعذّر تحميل السجل`; empty `لا يوجد أشخاص` /
  `لم يُعدّ الخادم أي شخص بعد.` (`E10:107-123`); EOS loading `جارٍ احتساب نهاية الخدمة…`
  (`E10:241-243`); EOS error `تعذّر احتساب نهاية الخدمة` (`E10:165-170`); termination
  error `تعذّر تكوين معاينة التسوية` with per-field labels (`E10:272-285`). Template
  card footer states the template is unconfirmed pending DD-6 (`E10:212-237`).
- Reached from: sidebar only (no deep link, no navigate). Leads to: nowhere.
- Doc-vs-code conflicts: nav `نهاية الخدمة` vs `docs/screens-ar.md:75`
  `مكافأة نهاية الخدمة`; the button label `اعتماد التسوية والصرف` and doc wording imply
  the termination is committed, but the endpoint only returns a preview and writes the
  `eos_accrual` upsert (`eos/service.ts:372-396`). The terminate button is not
  permission-gated client-side (page does not use `useMe`), so a read-only role can
  click into a 403.

### 2.11 Non-`screens.ts` surfaces (sub-pages / modals / wizards meaningful in this domain)
- **E-7 review/capture wizard** — same route; `showReview`/`showQueue`/`showCapture`
  modes (`E07FieldOnboarding.tsx:199-203`); reject modal (`:1150-1178`).
- **E-8 preview modal** `معاينة كشف المباشرة — قبل التثبيت` (`E08Mobilization.tsx:567`).
- **E-2 tabs** — five in-page tabs (`SideTabs`, `E02EmployeeFile.tsx:534-585`); no routes.
- **E-3 modals** — add/amend/close/allowances/amend-allowance/end-allowance
  (`E03ContractLinking.tsx:749-1351`).
- **E-5** has no modal; ack checkbox + danger button (`E05DuplicateMerge.tsx:449-506`).
- **R-2 create dialog + segments editor + generate dialog** (`R02Cycles.tsx:604,165-177,553-757`).
- **R-3 details modal + mark-duplicate dialog** (`R03Patterns.tsx:111,425`).
- **R-5 create/split/close drawers** (`R05AssignmentTimeline.tsx:593,665`).
- **R-6 two-step setup→preview** (`R06Flip.tsx:84,322-443`).
- **R-9 declaration editor modal** `app/src/pages/roster/R09/DeclarationEditorModal.tsx`.
- **R-8 help modal** `app/src/pages/roster/R08SpecialMonths.help.tsx`.

### 2.12 R-1 — أنواع الشفتات (Shift types)
- Route: `/roster/shift-types` · Component: `app/src/pages/roster/R01ShiftTypes.tsx` ·
  group `تعريف الروستر` · desktop · P2 (`screens.ts:111`).
- Permission to open: `rostering.shift_type.read` (`screens.ts:111`; matrix
  `api/test/authz/matrix.ts:1462-1470`). Writes `rostering.shift_type.write`,
  `rostering.shift_type.retire` (`shift-type.controller.ts:40,49,59,69`).
- Classification: setup / master reference data.
- Purpose: define a shift as a **window** + a **handover moment**; the boundary day is
  derived, never stored (`R01ShiftTypes.tsx:21-31`;
  `packages/contracts/src/rostering/shift-type.ts:16-34`). Live 24h timeline and live
  boundary-split hint.
- Reads: `GET /shift-types?site&include_retired&page&limit` (`app/src/api/rostering.ts:398-420`),
  `GET /sites` (`R01:160`). Table `الكود`,`الاسم`(+site),`النافذة الزمنية`,
  `يعبر منتصف الليل`,`الساعات الاسمية`,`لحظة التسليم`,`الأنماط المستهلِكة`,`الحالة`
  (`R01:211-263`). `usage_count` counts live patterns whose cycle names the shift
  (`shift-type.service.ts:29-38`).
- Creates/modifies: `POST /shift-types` / `PUT /shift-types/{id}` via
  `createShiftTypeSchema.safeParse` (`R01:181-206`); schema refuses a
  24h window (`window_start===window_end`) and a handover outside the window
  (`shift-type.ts:52-71`); `nominal_seconds` and `crosses_midnight` derived server-side
  (`shift-type.service.ts:46-47,74-75`); retire/unretire are POSTs (archival, INV-10).
  No reason field; `code` disabled in edit mode (`R01:376`).
- Important actions: `إضافة نوع شفت` (`R01:270`); row `تعديل نوع الشفت` (`R01:253`);
  `سحب من الخدمة` (immediate, no confirm, `R01:255`); `إعادة للخدمة` + confirm modal
  `تأكيد الإعادة للخدمة` (`R01:258,413-428`); modal `حفظ`/`إلغاء` (`R01:364-365`);
  checkbox `إظهار المسحوبة` (`R01:281`); site filter `كل المواقع` (`R01:276`).
- Prerequisites / states: loading `جارٍ التحميل…` (`R01:283`); errors
  `تعذّر تحميل أنواع الشفتات`, `تعذّر سحب نوع الشفت من الخدمة`,
  `تعذّرت إعادة نوع الشفت للخدمة`, `تعذّر حفظ نوع الشفت` (`R01:299-370`); validation
  banner `راجع الحقول — الكود والاسم والنافذة الزمنية إلزامية` (`R01:196`); field error
  `لحظة التسليم تقع خارج النافذة الزمنية — قيمة غير صالحة` (`R01:197`); empty
  `لا توجد بيانات` (`app/src/ui/DataTable.tsx:78`). Retired hidden unless toggled,
  badge `مسحوب` (`R01:247`).
- Reached from / leads to: no in-app navigation (sidebar only).
- Doc-vs-code conflicts: docs omit retirement/reinstatement and `usage_count`
  (`screens.md:81`); label drift `لحظة التسليم` vs `لحظة التسليم والاستلام`
  (`screens-ar.md:81`).
- Open/unclear: page and `boundarySplit` model a 24h window, but the schema refuses it —
  the 24h branch is unreachable through this form (`R01:67-68`; `shift-type.ts:52-59`).

### 2.13 R-2 — تعريفات الدورات (Cycle definitions)
- Route: `/roster/cycles` · Component: `app/src/pages/roster/R02Cycles.tsx` · group
  `تعريف الروستر` · desktop · P2 (`screens.ts:112`). (Note `app/src/api/cycles.ts` is a
  **different** payroll `/pay-cycles` domain — R-2 uses `app/src/api/rostering.ts`,
  `R02:20-29`.)
- Permission to open: `rostering.cycle.read` (`screens.ts:112`); `rostering.cycle.write`
  (create/update) and `rostering.cycle.generate` (`cycle.controller.ts:34,46,55,72`).
- Classification: setup / master reference data.
- Purpose: a cycle = length + anchor date + ordered `(shift, days)` segments summing to
  the length; flipping is two work shifts in one sequence, not a flag (`R02:37-46`;
  `packages/contracts/src/rostering/cycle.ts:13-35`).
- Reads: `GET /cycles` (`rostering.ts:496-512`) over `cycle_definition`; `GET /cycles/{id}`
  (linked row on another page, `R02:251`); `GET /sites`, `GET /sites/{siteId}/departments`,
  `useDepartmentNames`, `usePatternNames`, `GET /shift-types` (options)
  (`R02:265-286`). 28-day projection is client-side (`محسوب من التسلسل والمرساة — لا
  يستدعي الخادم.`, `R02:331-349,593`).
- Creates/modifies:
  - `POST /cycles` (`submitCreate`, `R02:367-386`); `createCycleSchema`
    (`cycle.ts:57-121`): length 1–366; boundary 1–7 nullable; segment sum must equal
    length; if a boundary day is declared, length must be whole weeks and every segment
    start on a week boundary. Scope mandatory once a site picked
    (`اختر النطاق — قسماً محدداً أو «كل أقسام الموقع»`, `R02:370`).
  - `PUT /cycles/{id}` (`saveSequence`, `R02:309-329`); scope change refused once
    generated (`لا يمكن تغيير نطاق دورة وُلِّدت منها أنماط — أنشئ دورة جديدة للنطاق
    الآخر`, `cycle.service.ts:121-134`).
  - `POST /cycles/{id}/generate` (`submitGenerate`, `R02:399-414`) body
    `{from,to,period_kind,crew_offsets:[0],pattern_codes:[code]}`; response is the
    preview `GenerateSummary` with per-pattern/month `required_seconds`/`roster_seconds`,
    `work_days`,`rest_days`,`boundary_split_days`,`unchanged` (`cycle.ts:159-176`);
    `unchanged:true` → `لم يتغيّر شيء — الخطة موجودة مسبقاً بهذه المعطيات` (`R02:689`).
    Identity `(legal_entity, site, department, code, period_kind, period_start)` with a
    `generator_version` bump retiring the old row, never deleting
    (`generator/yearly-plan.ts:19-31,353-377`).
  - Side effect on update: `refreshCycleCache` + `drainRefreshQueue` when cached days
    moved (`cycle.service.ts:189-196`). No reason field.
- Important actions: `دورة جديدة` (`R02:429`); list item `r2.edit` (`R02:452-455`);
  `أنماط هذه الدورة` (only if `rostering.pattern.read`, fail-open, `R02:256-258,496`);
  `حفظ` (`R02:500`); segments `إضافة قطعة` / `حذف القطعة` (disabled when one segment,
  `R02:165-177`); `توليد` (`R02:553,681`); after generate `عرض الأنماط المولَّدة` /
  `إغلاق` (`R02:671-676`). Transition-rule options `شفت مزدوج`,`راحة إجبارية`,
  `تقسيم عند التسليم` (`R02:48-52`); period-kind `خطة سنوية`,`شريحة شهرية`,`مدى تواريخ`
  (`R02:54-58`).
- Prerequisites / states: coverage checker messages `أدخل طول الدورة أولاً`,
  `كل قطعة يجب أن تغطي يوماً واحداً على الأقل`, `التسلسل أقصر من الدورة — ينقصه N …`,
  `التسلسل أطول من الدورة بـ N …` (`R02:112-125,180-185`); boundary-week rule message
  (`R02:230-231`); list error `تعذّر تحميل الدورات`; empty `لا توجد دورات` /
  `لم تُعرَّف أي دورة لهذا الكيان القانوني بعد.` (`R02:444-448`); update/create/generate
  errors (`R02:506,607,720`); detail placeholder `اختر دورة من القائمة` (`R02:486`).
- Reached from: R-3 via `/roster/cycles?cycle={id}` (`R03Patterns.tsx:136`); R-2 reads
  `?cycle=` (`R02:241-244`). Leads to: R-3 via `/roster/patterns?site=&period=&cycle=`
  (`R02:260-263,496,672`).
- Doc-vs-code conflicts: docs expose "shift sequence (fixed/flipping)" as editable; code
  shows flipping only as a read-only badge `متبادلة`/`ثابتة` (`R02:288-289,469`) — the
  contract comment claiming "R-2's flipping toggle stays" is stale (`cycle.ts:33-34`).
  Transition-rule label drift `راحة إجبارية` (page) vs `راحة مفروضة` (contract
  `cycle.ts:42`).
- Open/unclear: no boundary-day editor (UI-created cycles get `null`, `R02:522-523,637`);
  no retire control (retired cycles always filtered, `cycle.service.ts:140`).

### 2.14 R-3 — سجل الأنماط (Work-pattern register)
- Route: `/roster/patterns` · Component: `app/src/pages/roster/R03Patterns.tsx` · group
  `تعريف الروستر` · desktop · P2 (`screens.ts:113`).
- Permission to open: `rostering.pattern.read` (`screens.ts:113`); `rostering.pattern.write`
  (create/update/days), `rostering.pattern.mark_duplicate` (`pattern.controller.ts:79,88,99,113`).
- Classification: master/reference data + review (duplicate detector).
- Purpose: a pattern register keyed by BR-14 identity `(code, site/department, period)` —
  a bare code is not a key (`R03:32-41`; `packages/contracts/src/rostering/pattern.ts:5-23`).
  Shows generated vs authored, duplicate pairs, and lets a human **mark** (never merge).
- Reads: `GET /patterns?site&department&period&period_to&person&include_retired`
  (`rostering.ts:584-618`; `period_kind`/`cycle` are **client-side post-filters**,
  `rostering.ts:256-273,604-610`); `GET /patterns/duplicates?site=&period=`
  (`rostering.ts:656-673`); `GET /patterns/{id}/days?from=&to=` (`rostering.ts:688-702`).
  Table `الكود`,`الاسم`(+`شخصي`),`الموقع`,`الفترة الفعّالة`,`المنشأ (مؤلَّف/مولَّد)`,
  `ساعات الفترة`,`أيام العمل`,`الحالة (أصلي/تكرار)` (`R03:263-303`).
- Creates/modifies: **only** `POST /patterns/{id}/mark-duplicate-of/{other}` with
  `{reason}` (`rostering.ts:761-777`); `markDuplicateSchema` reason min 3 nullable
  (`pattern.ts:208-210`); the write sets `dedup_of_pattern_id` only — **no assignment,
  member or hour is moved** (`pattern.service.ts:139-153,386-414`; DB CHECK
  `roster_pattern_not_its_own_duplicate`, migration 0200). Dialog text says so
  (`R03:441-442`). No create/edit/days UI: `useCreatePattern`/`useUpdatePattern`/
  `usePutPatternDays` exist but are not imported (`rostering.ts:704-757`).
- Important actions: row click → details modal (footer `إغلاق`, `R03:111,368`); duplicate
  pair `تعليم كتكرار — {patternName} {code}` (`R03:409-411`); mark dialog `تعليم`/`إلغاء`
  (`R03:430-431`); details modal `فتح الدورة` (only if `rostering.cycle.read`, `R03:132-139`);
  toolbar `الفترة` (`اختر شهراً…`), `الموقع` (`كل المواقع`), cycle chip with clear button
  (`R03:312-337`).
- Prerequisites / states: `period` mandatory for the list and the duplicate detector
  (`pattern-support.ts:179-220`; `R03:338`); there is **no department control** on the page
  (`R03:309-340`) though the API supports `department` (`pattern.service.ts:252-254`);
  table empties `اختر الفترة لعرض الأنماط (BR-14)` / `لا توجد أنماط مولَّدة من هذه الدورة
  في هذه الفترة` / `لا توجد أنماط لهذه الفترة` (`R03:373`); duplicates error/empty
  (`R03:386-390`); days error/empty (`R03:171-175`); mark error `تعذّر تعليم التكرار`
  (`R03:436`). Duplicate detector is cell-for-cell over `date|day_kind|seconds`, never on a
  monthly total; direction is the lexicographically later id (`dedup.ts:6-26,95-122`).
- States/lifecycle: `retired_at` shown only in the details modal `متقاعد منذ {date}`
  (`R03:152-153`); `dedup_of_pattern_id` renders `تكرار — {name}` vs `أصلي`
  (`R03:296-301`); `sliced_from_pattern_id`/`person_id` shown in details (`R03:145-150`).
  No retire/unretire action.
- Reached from: R-2 (`/roster/patterns?site=&period=&cycle=`, `R02:262`). Leads to: R-2
  (`/roster/cycles?cycle=`, `R03:136`).
- Doc-vs-code conflicts: `docs/screens-ar.md:83` advertises a **merge** tool; code only
  marks (`R03:441-442`). Both docs say "scoped by (site/department, period)"; the page
  offers no department control. Title `سجل الأنماط` vs `سجل الأنماط ومطابِق التكرار`
  (`screens-ar.md:83`).
- Extra note: migration `0311_pattern_scope_is_not_the_worker_department.sql:1-35` — a
  pattern's department is a *scope*; a worker's is a *fact* from the employment contract.
  A pattern with `scope_department_id === null` is site-wide (`R03:118-120`).

### 2.15 R-4 — الخطة السنوية (الفوسفات) (Yearly plan)
- Route: `/roster/yearly-plan` · Component: `app/src/pages/roster/R04YearlyPlan.tsx` ·
  group `التخطيط والإسناد` · desktop · P2 (`screens.ts:114`).
- Permission to open: `rostering.pattern.read` (`screens.ts:114`); the slice button calls
  `POST /patterns/{id}/slices` guarded `rostering.pattern.write`
  (`pattern-slice.controller.ts:26`) — **no client-side write check** (`R04:202`).
- Classification: planning / reporting + generation.
- Purpose: display a yearly plan (Phosphate 403-day) as month groups and day cells, expose
  per-day kinds/hours and boundary splits, and cut a monthly slice from the selected
  month. Generic `yearly_plan` viewer, not Phosphate-filtered (`R04:130`).
- Reads: `GET /patterns` with `{period, period_kind:'yearly_plan'}` (`R04:130`);
  `GET /patterns/{id}/days` with no from/to (`R04:144`), grouped client-side by month
  (`R04:70-88`). KPIs `طول الخطة` (= `planDays.length`, dynamic), `عدد أشهر الخطة`,
  `إجمالي ساعات الخطة`, `أيام حد الدورة`, then `أيام عمل`,`أيام راحة`,`أيام عطل رسمية`,
  `أنماط سنوية متاحة` (`R04:244-260`).
- Creates/modifies: `POST /patterns/{id}/slices` `{months:[selectedMonthKey]}` — **one
  month per click**, no confirm, no reason, no preview (`R04:164-168`); `sliceSchema`
  months 1–24 (`pattern.ts:131-135`). Each slice is a separate `roster_pattern`
  (`period_kind='monthly_slice'`, `sliced_from_pattern_id` back to the plan) carrying a
  copy of that month's `pattern_day` rows, idempotent (`generator/slices.ts:1-19,93-105,191-218`).
  No other write (`PUT /patterns/{id}/days` not imported).
- Important actions: `توليد الشرائح الشهرية` (disabled unless pattern+month, `R04:200-206`);
  `إعادة الضبط` (`R04:207`); toolbar `النمط` (`اختر نمطاً`), `تاريخ بداية الخطة`
  (default `2026-01-01`, second option `2025-10-01 — الفترة السابقة`) (`R04:212-225`).
- Prerequisites / states: list error `تعذّر تحميل قائمة الأنماط` (`R04:233`); slice
  error `تعذّر توليد الشرائح الشهرية` (`R04:239`); days error `تعذّر تحميل أيام الخطة`
  (`R04:296`); empty plans `لا توجد خطط سنوية لهذه الفترة` / `اختر تاريخ بداية آخر من
  الشريط أعلاه.` (`R04:270-273`); empty days (`R04:308-311`). Boundary split rendered as
  a narrow half-cell with tooltip `نصف يوم عند حد الدورة` (`R04:342-357`); legend
  (`R04:374-377`). Handover explainer table `HANDOVER_EXAMPLES` (`R04:44-55,287-292`).
  Callout `المطلوب لا يُخزَّن أبداً` (FR-ROS-3b/§5.2.3, `R04:262-266`).
- Reached from / leads to: no in-app navigation (sidebar only). No `TESTIDS` on R-4.
- Doc-vs-code conflicts: docs say 403-day plan / 58 boundary Sundays; code displays a
  **dynamic** length and generic boundary count, and the plan range is any `yearly_plan`
  in the chosen period (`screens.md:84`, `screens-ar.md:84`; `R04:130,161,246`). Docs say
  "generate monthly slices" (plural); the button cuts one month.
- Open/unclear: registry permission `.read` but the slice writes; read-only holders get 403.

### 2.16 R-5 — خط زمن الإسنادات (Assignment timeline)
- Route: `/roster/assignments` · Component:
  `app/src/pages/roster/R05AssignmentTimeline.tsx` · group `التخطيط والإسناد` · desktop ·
  P2 (`screens.ts:115`).
- Permission to open: `rostering.assignment.read` (`screens.ts:115`); writes
  `rostering.assignment.write` (`PUT /assignments`, `assignment.controller.ts:44`),
  `rostering.assignment.close` (`POST /assignments/{id}/close`, `:56`).
- Classification: operational (planning and assignment).
- Purpose: one bar-row per **employment contract** (grouped by
  `row.employment_contract_id`, not by person, `R05:303-316`) across a year calendar
  strip. A segment is `[valid_from, valid_to)`; `valid_to: null` is open-ended
  (`packages/contracts/src/rostering/assignment.ts:29-32`). A write whose `valid_from`
  falls inside a standing segment **splits** it; else **opens** (`assignment.controller.ts:38-43`).
- Reads: `GET /assignments?contract&person&department&period&pattern_code&q`
  (`rostering.ts:808-819`; `assignment.service.ts:269-308`); `GET /patterns?site&...`
  (`rostering.ts:584-618`); `GET /persons/{id}/contracts?as_of=` (`identity.ts:431-441`);
  `GET /sites`; `GET /auth/me`. `AssignmentRow` includes joined person/site/pattern names
  (`assignment.ts:65-89`); totals `distinct_person_count` + `pattern_options`
  (`assignment.service.ts:324-332`).
- Creates/modifies:
  - `PUT /assignments` — same call for `إسناد جديد` and `تقسيم المقطع`. Body
    `{employment_contract_id, department_id, roster_pattern_id, valid_from, valid_to:null,
    reason:null}` (`R05:186-196,427-434`); `putAssignmentSchema` superRefine half-open
    (`assignment.ts:24-43`).
  - `POST /assignments/{id}/close` — sets exclusive `valid_to`, keeps the row (INV-10)
    (`assignment.controller.ts:55`; `closeAssignmentSchema` `assignment.ts:45-50`).
  - Overlap blocking is the DB EXCLUDE (409 `AssignmentOverlap`, `assignment-support.ts:50-51,168-170`);
    the screen never pre-checks (`R05:44-60,502-504`). Same-day split guard raises overlap
    (`assignment.service.ts:193-213`). Other refusals: department ≠ contract department
    (422 `قسم المقطع لا يطابق قسم العقد …`, `assignment-support.ts:176-184`);
    pattern-scope (422 `النمط لا يناسب عقد الموظف …`, `:189-204`); personal-pattern
    (409 `هذا النمط شخصي ولا يجوز إسناده لهذا الشخص …`, `:208-216`).
  - Side effects: client invalidates assignments + both projections (`rostering.ts:838-842,859-863`);
    server runs `ensureCycleCoverage` then `drainRefreshQueue` in the same tx on put
    (`assignment.service.ts:337-351`), `drainRefreshQueue` on close (`:353-362`). No
    confirm dialogs; `reason` always `null` (R-5 imposes no reason rule).
- Important actions: `إسناد جديد` (only if `rostering.assignment.write`, `R05:290-291,455-459`);
  `إنشاء الإسناد` (disabled unless contract+pattern+date, `R05:225`); `تقسيم المقطع`
  (`R05:628`); `إغلاق المقطع` (danger, `R05:651`); segment bars are buttons; clicking
  pre-fills the split date from pointer position (`R05:563-567,387-398`); search
  `بحث بالاسم أو الرقم الوظيفي…` (300 ms debounce, `R05:462-474`); filters `النمط`
  (`كل الأنماط`) and `التكبير الشهري` (`السنة كاملة` + 12 months) (`R05:475-486`).
- Prerequisites / states: `إسناد جديد` needs a person → live contracts on the start date →
  contract → eligible pattern (client filters by `patternFitsDepartment`, personal patterns
  only for their person; `R05:114-148,201-223`); contract empties
  `— لا عقد سارٍ في هذا التاريخ —` / `— اختر موظفاً أولاً —` (`R05:209`); load callout
  `تعذّر تحميل خط الزمن — لا تُعرض أي بيانات بديلة` (`R05:490-494`); empty state
  `لا إسنادات ضمن هذا الفلتر/التكبير` with hints (`R05:583-589`); creation flash
  `قُسِم المقطع القائم وفُتح المقطع الجديد` / `فُتح مقطع الإسناد` (`R05:667-670`).
- States/lifecycle: selectedId drawer; zoom month; put/close pending/error states
  (`R05:225,300-301,628,651`).
- Reached from / leads to: no in-app navigation (sidebar only).
- Doc-vs-code conflicts: docs say **"Per employee"**; code groups by
  `employment_contract_id`, so a person with two contracts is two rows
  (`screens.md:85`; `R05:303-316`). Docs say **drag** to split; the real drag handler
  "belongs to the manual walk" — the click pre-fills a date and a button submits
  (`R05:387-398,628`). Docs say "conflicts blocked"; the screen shows the server 409 inline
  and refuses local detection (`R05:502-504`). Title drift `خط زمن الإسنادات` vs
  `الخط الزمني لتعيين الأنماط` (`screens-ar.md:85`).
- PD-580 effect (commit `0f91cc0b`, an ancestor of HEAD): no R-5 page change; the stored
  `roster_pattern_id` is now the continuous cycle pattern (name `… — مستمر`), so an
  open-ended segment's coverage no longer stops at a slice's `to`
  (`api/db/migrations/0735_cycle_backed_assignments.sql:21-33,74-118`;
  `generator/cycle-cache.ts:66-117,229-252`; `assignment.service.ts:151-153,340-348`).

### 2.17 R-6 — قلب الروستر (Flip)
- Route: `/roster/flip` · Component: `app/src/pages/roster/R06Flip.tsx` · group
  `التخطيط والإسناد` · `device: 'touch'` · P2 (`screens.ts:116`).
- Permission to open: `rostering.flip.preview` (`screens.ts:116`); the run route admits
  either `rostering.flip.preview` **or** `rostering.flip.confirm`
  (`api/src/operations/rostering/flip.controller.ts:149`) then re-checks by branch —
  preview `rostering.flip.preview` (`:159`), confirm `rostering.flip.confirm` (`:164`).
  `site_manager` may preview but not confirm (`api/test/authz/matrix.ts:1554-1570`).
- Classification: operational + approval (two-step).
- Purpose: two-step — setup (scope, effective date, new pattern, transition-day rule,
  mandatory reason) then preview of server-computed impact; confirm posts
  `{preview_id, reason}` only, so what is applied is the picture the actor saw
  (`R06Flip.tsx:37-45`). The page computes no المطلوب, transition day, or pay impact.
- Reads: `GET /flips?scope_kind&scope_ref&period` (history, `rostering.ts:912-931`);
  `GET /patterns?site&department&period` (`rostering.ts:584-618`); `GET /sites`,
  `GET /sites/{id}/departments`; `GET /persons?site=`; `GET /sites/{site}/departments/
  {department}/contracts` (page-local hook, `R06:64-78`).
- Creates/modifies:
  - `POST /flips?preview=true` (`usePreviewFlip`, `rostering.ts:885-893`); body
    `flipPreviewSchema` (`flip.ts:44-55`), with `compensation_allowance_rule_id: null`
    hardcoded (`R06:157`).
  - `POST /flips` (`useConfirmFlip`, `rostering.ts:895-910`); body `confirmFlipSchema`
    `{preview_id, reason}` (`flip.ts:57-72`); confirm requires trimmed reason ≥3 else 422
    `سبب تأكيد قلب الروستر إلزامي — إجراء حساس (PD-44)`
    (`api/src/operations/rostering/flip/confirm.ts:39-49,263-264`). Forward-only: a
    backdated `effective_from` → 409 `BackdatedFlip` `تاريخ التطبيق … أقدم من اليوم …
    — القلب يسري للأمام فقط` (`preview.ts:56-66`; UI clamps `min={todayIso()}` and hint
    `يُطبَّق قدَماً من اليوم المحدد — لا رجعية.`, `R06:280-285`). Staleness → 409
    `PreviewStale` (`confirm.ts:51-65,293-311`); UI offers `معاينة جديدة` (`R06:425-431`).
  - Confirm writes (one tx): closes the covering segment at `effective_from`, opens a new
    segment on the new pattern (via `assignablePatternId`), writes the transition-day
    override per touched contract, drains the refresh queue, records `flip_event`,
    reopens approvals (`confirm.ts:19-37,324-433`); calls `ensureCycleCoverage`
    (`:394-395`). Pay impact is labelled **indicative** (may be `not_computed`,
    `flip.ts:109-128`).
- Important actions: scope `Segmented` (`الموقع بالكامل`/`قسم محدد`/`شخص واحد`,
  `R06:242-246`); rule `Segmented` (`تقسيم عند لحظة التسليم`/`شفت مزدوج`/`راحة إجبارية`,
  `R06:47-51,298-300`); `معاينة الأثر` (primary, disabled unless scope+pattern+date+reason,
  `R06:315,161-166`); `رجوع للتعديل` (`R06:442`); `تأكيد القلب` (danger, no confirm
  dialog, `R06:443`); `معاينة جديدة` (only on `PreviewStale`, `R06:427-429`); fields
  `الموقع`,`القسم` (when scope≠site),`الموظف` (when scope=person),`تاريخ السريان`,
  `النمط الجديد`,`قاعدة يوم الانتقال`,`تفصيل السبب` (required, «إلزامي — يُحفَظ في سجل
  حدث القلب») (`R06:231-304`).
- Preview content: `لحظة الانتقال — س٦`; `المطلوب وساعات الروستر — قبل/بعد، والأثر المالي
  التقديري`; `أيام الانتقال — الشفت الخارج والداخل` with `>16h` badge `يتجاوز 16 ساعة —
  تنبيه لا يمنع`; `الأيام المعتمدة التي ستُعاد فتحها` (empty by construction until
  approval stations exist, and empty explicitly ≠ "nothing reopens", `R06:324-407`).
  Errors `تعذّرت معاينة القلب` / `تعذّر تأكيد القلب`; success `تم تأكيد القلب`
  (`R06:308-439`). History card `آخر عمليات القلب` (`R06:217-223,450-471`).
- Reached from / leads to: no in-app navigation (sidebar only).
- Doc-vs-code conflicts: docs R-6 scope = site/department/**person**; code scope is
  site/department/**contract** (the "person" option is sent as `scope_kind:'contract'`
  with the person's contract, `R06:80,123-124`; `flip.ts:29` `FLIP_SCOPE_KINDS =
  ['site','department','contract']`). Docs say Touch "approve/preview only"; the page
  carries the whole setup form too. Title drift `قلب الروستر (Flip)` vs
  `محاكي وتدوير الشفت (Flip)` (`screens-ar.md:86`). Rule-label drift (page vs shared
  `TRANSITION_DAY_RULE_LABEL_AR` `تقسيم عند التسليم`/`راحة مفروضة`).
- Open/unclear: `compensation_allowance_rule_id` hardcoded null (FR-PAY-14 off by default).

### 2.18 R-7 — عرض المطلوب (Matloub / required hours)
- Route: `/roster/matloub` · Component: `app/src/pages/roster/R07Matloub.tsx` · group
  `المطلوب والفروقات` · desktop · P2 (`screens.ts:117`).
- Permission to open: `rostering.projection.read` (`screens.ts:117`; both projection
  controllers `projection.controller.ts:33,43`). Transition-days read is
  `rostering.transition_day.read` (`transition-day.controller.ts:22`).
- Classification: reporting / read-only.
- Purpose: **two quantities side by side, never derived one from the other** — `المطلوب`
  is PH-exclusive and carries the PH-adjacent absence reduction; `roster_hours` is
  PH-inclusive with no absence concession (`projection.ts:6-19`; `R07Matloub.tsx:26-42`).
  Both are derived on every read and stored nowhere (`R07:38-42,415-419`).
- Reads: `GET /required-hours?person&contract&department&site&client&period&face`
  (`rostering.ts:1426-1447`); `GET /roster-hours?person&contract&department&site&client&period`
  (no `face`, `rostering.ts:1455-1475`); `GET /transition-days?contract&department&period`
  (`rostering.ts:1479-1501`); `GET /clients`,`GET /sites?client`,
  `GET /sites/{id}/departments` (`app/src/api/org.ts:190,448,487`). Responses
  `RequiredHoursResponse` / `RosterHoursResponse` / `BreakdownEntry` (`projection.ts:54-108`).
  Row grain is per **(employment contract, period)** (`projection.ts:74-92`; `read.ts:163-179`).
- Creates/modifies: **none — read-only by construction.** No mutation hooks, no submit
  control, no non-GET verb (`R07:1-24,351-509`); enforced by
  `app/test/r07-has-no-mutations.spec.ts:6-23` and by the GET-only controllers
  (`projection.controller.ts:17-30`).
- Important actions: filters `الشهر` (default `currentPeriod`), `العميل`,`الموقع`,`القسم`
  (disabled until a site is picked, title `اختر موقعاً أولاً`), `PersonPicker`
  (`R07:357-397`); `مسح الفلاتر` (only when a filter is set, `R07:398-400`); face
  `Segmented` `الرواتب`/`الفوترة` (applies to المطلوب only, `R07:401-407`); badge
  `مشتق — غير مخزَّن` (`R07:408`); day-detail `جدول`/`بطاقات` (`R07:466-473`). No writes.
- Prerequisites / states: both projections require a `period` (`rostering.ts:1443,1471`);
  KPI cards `عدد الموظفين`,`إجمالي المطلوب` (PH-exclusive),`إجمالي roster_hours`
  (PH-inclusive),`متأثرون بعطلة رسمية` (`R07:428-431`); table empties `جارٍ التحميل…`,
  `لا يوجد موظفون يطابقون الفلاتر لهذا الشهر`, `لا توجد بيانات لهذا الشهر` (`R07:453`);
  if no PH fell on a work day `لا فرق بين الرقمين هذا الشهر — وهذا نتيجة، لا خطأ`
  (`R07:491-494`); day rows empty `لا توجد أيام موظَّفة ضمن هذا الشهر لهذا الموظف`
  (`R07:497-498`); override without a transition row `جارٍ التحميل…`; `source:'none'`
  `بلا إسناد` (`R07:87,135`); read error `تعذّرت قراءة المطلوب` (`R07:421-425`).
- Reached from: no in-app navigation (sidebar only). Leads to: nowhere.
- Doc-vs-code conflicts: docs say "Per person/month"; the row grain is per contract
  (`screens.md:87`; `projection.ts:74-92`). Docs omit the face toggle and the filters
  (`screens.md:87`, `screens-ar.md:87`). Title drift `عرض المطلوب` vs `عرض ساعات المطلوب`.

### 2.19 R-8 — الأشهر الخاصة (Special months)
- Route: `/roster/special-months` · Component: `app/src/pages/roster/R08SpecialMonths.tsx`
  (+ `R08SpecialMonths.help.tsx`) · group `المطلوب والفروقات` · desktop · P2
  (`screens.ts:118`).
- Permission to open: `rostering.special_period.read` (`screens.ts:118`); write
  `rostering.special_period.write` (`special-period.controller.ts:28,52,61`). Matrix:
  read broad, write only `super_admin, project_manager, site_manager`
  (`api/test/authz/matrix.ts:1586-1599`).
- Classification: setup/configuration (monthly-adjacent windows).
- Purpose: a special period is a dated **window** `[valid_from, valid_to)`, not a month;
  payroll face is the row's own `(adjust_kind, adjust_value)`, billing face resolves
  through the client's contract unless this window overrides it (`R08:34-44`). The
  application to a day happens in the projection walk, not these endpoints
  (`special-period.service.ts:35-40`).
- Reads: `GET /special-periods` (`rostering.ts:1233-1254`; `special-period.service.ts:43-54`);
  `GET /patterns?site=&period=` per touched month (`R08:194-197`, `rostering.ts:625-652`);
  `GET /sites`; name resolvers. Table `اسم النافذة`(+`غير مؤكدة` badge),`المدى (حتى آخر
  يوم)`,`الأشهر المتأثرة`,`النطاق`,`النمط`(`كل الأنماط`),`وجه الرواتب`,`وجه الفوترة`
  (`تُحسم حسب عقد العميل`) (`R08:248-289`).
- Creates/modifies: `POST /special-periods` / `PUT /special-periods/{id}` via
  `createSpecialPeriodSchema.safeParse` (`R08:210-235`; schema `special-period.ts:58-135`):
  half-open range, billing kind+value both-or-null, `ratio` ≠ 0, `explicit_hours` whole
  seconds. `scope_kind: 'site'` is **hard-coded** and `reason: null` sent unconditionally
  (`R08:210-224`) although the DB accepts `legal_entity|client|site|department`
  (`0200_rostering.sql:529`). Overlap → 409 `SpecialPeriodOverlap` carrying
  `conflicting_window` (`calendar-support.ts:177-196`); the UI appends
  `تتداخل مع النافذة «{name}»` (`R08:81-85,348`). Success invalidates special-periods +
  both projections; the service drains the refresh queue (`rostering.ts:1273-1297`,
  `special-period.service.ts:99-104,149`).
- Important actions: `إضافة نافذة خاصة` (`R08:297`); row `تعديل` (`R08:287`); modal
  `حفظ`/`إلغاء` (no confirm dialog, `R08:340`); payroll face fields
  `وضع القيمة (وجه الرواتب)` (`ساعات صريحة`/`نسبة`) + value with hint
  `مثال: 0.75 تعني 75% من المطلوب المعياري` (`R08:374-384`); billing override checkbox
  `تجاوز وجه الفوترة لهذه النافذة — بدل عقد العميل` (`R08:391-406`); unconfirmed checkbox
  `غير مؤكد — طول نمط لم يؤكدده العميل صراحةً (س7)` (`R08:385-390`).
- Prerequisites / states: pattern picker hints `اختر الموقع أولاً — القائمة تعرض أنماط
  الموقع المختار فقط` / `حدّد تاريخ البداية وآخر يوم …` / `لا توجد أنماط لهذا الموقع …`
  / `فارغ = كل الأنماط ضمن النطاق` (`R08:203-208`); last-day hint
  `اليوم الأخير المشمول — يُحفظ داخلياً كـ +يوم واحد (المدى نصف مفتوح)` (`R08:358`);
  list error `تعذّر تحميل الأشهر الخاصة` (`R08:319-322`); empty
  `لا توجد نوافذ خاصة مسجَّلة` (`R08:328`); save error `تعذّر حفظ النافذة` (`R08:342-349`).
  No delete/archive control.
- Reached from / leads to: no in-app navigation (sidebar only).
- Doc-vs-code conflicts: docs call R-8 "Month, pattern, value-or-ratio…"; the code
  implements a dated window explicitly not a month (PD-9; `R08:306-308`;
  `special-period.service.ts:21-26`). Title/name drift: `الأشهر الخاصة (رمضان)`
  (`screens-ar.md:88`).

### 2.20 R-9 — إعلان روستر العميل (Client roster declaration)
- Route: `/roster/client-declaration` · Component:
  `app/src/pages/roster/R09ClientDeclaration.tsx` (+ `app/src/pages/roster/R09/`) · group
  `المطلوب والفروقات` · desktop · P2 (`screens.ts:119`).
- Permission to open: `rostering.declaration.read` (`screens.ts:119`); `rostering.declaration.import`
  and `.set_mapping` (`declaration.controller.ts:31,52`). Matrix: `.import`/`.set_mapping`
  only `super_admin, project_manager, site_manager`; **`data_entry` explicitly denied**
  (`api/test/authz/matrix.ts:1622-1649`); migration
  `0208_declaration_import_not_data_entry.sql:12-14` deletes the grant from `data_entry`
  (a permission migration, not a UI change).
- Classification: operational (import/mapping) + master data.
- Purpose: the client's plan (D/N/OFF, duty strings like `12*2`) and Tajwal's employment
  roster are two separate objects; this screen is the translation layer — import previews
  the diff/unmapped codes and writes nothing until confirmed; mapping a code onto a
  pattern is a human policy (س62), never inferred (`R09:31-41`). Callout
  `خطة العميل مقابل الإسناد الداخلي — كائنان منفصلان بقصد` (BR-24/FR-ROS-8, `R09:359-361`).
- Reads: `GET /client-roster-declarations?department&period&contract`
  (`rostering.ts:1336-1359`; `declaration.service.ts:326-392`); `GET /patterns`
  (`R09:218`); `GET /clients`, `GET /commercial-contracts?client=`, `GET /sites`,
  `GET /sites/{site}/departments` (`R09:117-126`). Row `DeclarationRow`
  (`declaration.ts:94-111`). Table `رمز العميل`,`سلسلة الدوام`,`عدد الموظفين المعلن`,
  `يقابله النمط الداخلي` (Select),`الحالة` (`مربوط — {name} {code}` / `غير مربوط`)
  (`R09:283-314`). Period discovery: until picked, the most recent period for the
  `(contract, department)` is read (`R09:130-158`).
- Creates/modifies:
  - Manual entry **exists**: `إدخال إعلان العميل` opens `DeclarationEditorModal`
    (`R09:376-393`, `DeclarationEditorModal.tsx:35-53`), supporting typing + Excel paste;
    `raw_source:{entered_via:'R-9'}` (`declaration-editor.ts:112-129`). Migration 0208 is
    a permission deletion, **not** an import-only restriction.
  - `POST /client-roster-declarations/import` — **preview** writes nothing; `?confirm=true`
    writes (`rostering.ts:1313-1334`; `declaration.service.ts:188-324`). Import
    **adds and updates, never deletes** (`declaration.service.ts:180-183,233-306`); new
    rows start `mapped_pattern_id = NULL`; UI states
    `الاستيراد يضيف ويعدّل فقط — لا يحذف` (`DeclarationEditorModal.tsx:122-131`).
  - `PUT /client-roster-declarations/{id}/mapping` — auto-saves on select change, no
    dialog (`R09:257-259`); server asserts `patternFitsDepartment` else 422
    `النمط المختار ليس لقسم هذا الإعلان ولا لكل أقسام موقعه` (`declaration.service.ts:143-173`).
  - Validation `importDeclarationSchema` (`declaration.ts:29-66`): duty string
    `^\d{1,2}(\.\d)?\*\d{1,2}$`; headcount int 0…100000; rows 1–2000; duplicate code
    refused; batch-ref ≤64. Client messages in `declaration-editor.ts:131-181`.
- Important actions: `إدخال إعلان العميل` (only if `canImport`, disabled until scope set
  with title `اختر العقد والقسم والفترة أولاً`, `R09:376-392`); `تأكيد الاستيراد`
  (`R09:459-461`); editor `معاينة`/`جارٍ التحضير…`,`إضافة صف`,`حذف الصف {n}`,
  `نقل إلى سلسلة الدوام`,`إضافة الصفوف الملصوقة`,`إلغاء`
  (`DeclarationEditorModal.tsx:66-104,192-230,160-168`); per-row mapping Select option
  `— غير مربوط —` (`R09:298-302`). No delete/archive control; the former `إعادة استيراد`
  was removed deliberately (`R09:232-235`).
- Prerequisites / states: scope cascade defaults; `scopeReady = !!contract && !!dept`
  (`R09:128,140`); empty strings `لا يوجد عملاء` / `لا يوجد عقد تجاري لهذا العميل` /
  `لا توجد مواقع لهذا العميل` / `لا توجد أقسام في هذا الموقع` (`R09:186-191`);
  load error `تعذّر تحميل الإعلان — لا تُعرض أي بيانات بديلة` (`R09:370-374`);
  preview header `معاينة فقط — لم يُكتب شيء بعد …` / `تم الاستيراد — كُتب على الجدول`
  (`R09:417-419`); changes verdicts `دون تغيير`/`معدَّل`/`جديد` (`R09:50-54,95-99,438`).
- Reached from / leads to: no in-app navigation (sidebar only). Test ids
  `r9-preview-kept-codes`, `r9-dialog-kept-codes` (`app/src/testids.ts:383`).
- Doc-vs-code conflicts: nav `إعلان روستر العميل` vs `docs/screens-ar.md:89`
  `إعلان خطة العميل`; docs frame it as import + matching, but manual typed/pasted entry
  exists (`R09:376-393`).

### 2.21 R-10 — فروقات الروستر (Roster variance)
- Route: `/roster/variance` · Component: `app/src/pages/roster/R10Variance.tsx` · group
  `المطلوب والفروقات` · desktop · P2 (`screens.ts:120`).
- Permission to open: `rostering.variance.read` (`screens.ts:120`; `variance.controller.ts:22`).
  Matrix `A` for `super_admin, project_manager, site_manager, department_head,
  payroll_accountant, internal_auditor`; `site_supervisor` denied
  (`api/test/authz/matrix.ts:1652-1657`).
- Classification: reporting / read-only (one stubbed pricing column).
- Purpose: heads and seconds only, no `priced` field, no client-side price; the gap is
  **declared minus employed** (PD-91); a negative gap is a real answer; every total/count
  is the server's over the whole filtered set (INV-9); a client is always chosen because a
  total across two clients is meaningless (`R10:18-32`).
- Reads: `GET /roster-variance?period&client&site&department&contract` (`rostering.ts:1382-1409`;
  `variance.controller.ts:28-34`). `VarianceRow` (`declaration.ts:130-146`); declared side
  = `Σ heads` and `Σ heads × dutyHours × 3600 × days` (`variance.ts:82-115`); employed
  side = `count(DISTINCT employment_contract_id)` with a segment intersecting the period,
  `roster_seconds = COALESCE(sum(pd.seconds),0)` (`variance.ts:117-162`). Table
  `القسم`,`عدد الموظفين المعلن`,`عدد الموظفين على الروستر`,`فرق عدد الموظفين`,`الساعات
  المعلنة`,`ساعات الروستر`,`فارق الساعات`, and the disabled `الأثر المسعّر`
  (`R10:133-169`).
- Creates/modifies: **none.** No mutation, no form, no confirm. `useRosterVariance` is
  pure GET; `VarianceRow` has no `priced` field (`rostering.ts:1382-1409`;
  `variance.ts:30-31`). The `الأثر المسعّر` column is deliberately locked:
  `aria-disabled="true"`, `Lock` icon, `—` cells, footer
  `عمود «الأثر المسعّر» يُملأ في المرحلة السابعة — لا تُحسب هذه الشاشة أي سعر بنفسها.`
  (`R10:162-168,264-266`).
- Important actions: only the sort toggle `ArrowUpDown` (`تنازلي`/`تصاعدي`, `R10:204-206`).
  Toolbar selects `الشهر`,`العميل`,`الموقع`,`القسم` (`R10:178-190`).
- Prerequisites / states: needs a client (`enabled: !!effectiveClientId`, `R10:86`);
  callouts `اختر فترة لعرض الفروقات` / `لا يوجد عملاء لعرض فروقاتهم` /
  `تعذّر تحميل الفروقات — لا تُعرض أي بيانات بديلة` /
  `لا توجد فروقات لهذا النطاق في هذه الفترة … سكون، لا صفر.` (`R10:210-225`); table
  `لا توجد بيانات` (`R10:262`). KPI cards (`R10:228-240`).
- Reached from / leads to: no in-app navigation (sidebar only). `RP2ReportRunner`
  references a `rosterVariance` dataset (report RPT-02) but not a router link
  (`app/src/pages/portal/RP2ReportRunner.tsx:39,71`).
- Doc-vs-code conflicts: docs say R-10 is "priced (BR-24)" / `تباين الروستر والربحية`
  with overtime; code computes no price (stub), reads no overtime
  (`screens.md:90`, `screens-ar.md:90`; `R10:162-168`; `SYSTEM_MAP.md:89` already says
  "(unpriced)").

### 2.22 R-11 — أيام الانتقال (Transition days)
- Route: `/roster/transition-days` · Component:
  `app/src/pages/roster/R11TransitionDays.tsx` · group `التخطيط والإسناد` · desktop · P2
  (`screens.ts:121`).
- Permission to open: `rostering.transition_day.read` (`screens.ts:121`;
  `transition-day.controller.ts:22`). Matrix `A` for eight staff roles; external reps,
  `data_entry`, `employee_self_service` denied (`api/test/authz/matrix.ts:1579-1585`).
- Classification: reporting / audit, read-only by construction.
- Purpose: read-only rows `transition_day_override` produced by flips; the day's size is
  read off the two stored halves `outgoing_seconds`/`incoming_seconds`, never off
  `rule_applied` alone (`R11:29-33`). Callout `مولَّد تلقائياً — سجل تدقيق حد 6 الساعات`
  (FR-ROS-6a/§5.2.2) — written by `قلب الروستر` on confirm, never edited, a mistaken row
  fixed by a later flip (`R11:157-165`). DB proof: `UNIQUE (employment_contract_id, date)`,
  halves-sum/sane CHECKs, trigger refusing an insert outside a flip confirm
  (`0200_rostering.sql:410-466`).
- Reads: `GET /transition-days?contract&department&period` (`rostering.ts:1479-1501`;
  `projections/read.ts:237-315`). `TransitionDayRow` (`flip.ts:195-221`); totals
  `affected_people_count`, `flip_count` (`read.ts:305-313`). Table `التاريخ`,`الموظف`,
  `النمط الخارج`,`النمط الداخل`,`الانقسام (خارج + داخل)`,`إجمالي اليوم`,`القاعدة المطبّقة`,
  `القلب المولّد` (`R11:90-120`). Row tone warn for a genuine split, muted when
  `seconds===0` (`R11:45-49,184`); `تحويل كامل` badge for a whole transfer (`R11:51-60`).
- Creates/modifies: **none** — no create/update/delete endpoint or control; only row
  selection (`R11:163-164,182-183`). The generating side effect is `useConfirmFlip`
  invalidating `transitionDaysAll()` (`rostering.ts:895-910`).
- Important actions: rule filter native select `كل القواعد` + `تقسيم 6/6 على حد الدورة` /
  `وردية مضاعفة` / `راحة إجبارية` (`R11:36-40,131-140`); MonthPicker stepper labels come
  from the primitive (`app/src/ui/MonthPicker.tsx:20,24,62,80,89`); detail badge
  `مولَّد — للقراءة فقط` (`R11:196`).
- Prerequisites / states: period always present (`currentPeriod()`, `R11:63`); loading
  `جارٍ التحميل…` (`R11:141`); error `تعذّر تحميل أيام الانتقال` (`R11:145-148`); empty
  `لا توجد أيام انتقال لهذا الشهر` (`R11:189`); no-selection hint
  `اضغط على أي صف في الجدول أعلاه لعرض تفاصيله هنا — بدون أي إمكانية تعديل.` (`R11:199`).
- Reached from / leads to: no in-app navigation (sidebar only); R-7 also reads
  `GET /transition-days` but does not link here (`R07Matloub.tsx:28,37`).
- Extra finding: the `rule` param is accepted by the hook type but **never sent** on the
  query string (`rostering.ts:1486-1490`); rule filtering is client-side over the loaded
  page only, so a rule-specific count is the page count, not a server total
  (`R11:70-72`).
- Doc-vs-code conflicts: none material (`screens.md:91`, `screens-ar.md:91`).

### 2.23 R-12 / PD-579 (temporary coverage exceptions) — ABSENT in this commit
- R-12 is **not** in `app/src/nav/screens.ts` (registry ends at R-11, `:121`); not in
  `docs/screens.md` (ends R-11, `:91`), `docs/screens-ar.md` (`:91`), or PRD §6.3
  (`:2130-2140`).
- `grep "PD-579"` over `api app docs packages` returns no matches in this tree; grep for
  `temporary coverage` / `غطاء مؤقت` / `coverage exception` finds nothing.
- The work exists on branch **`issues/coverage-exception`** (commits `b6f10c8d`,
  `40f9f27c`, `70fc8d14`, `4a05680e`, `567e76e9`, `19a3cc60`), none of which are ancestors
  of HEAD. Nearest reference in HEAD: `docs/phases/DECISIONS.md:871` reassigns PD-580 to
  cycle-backed assignments, and commit `4d9c978d` states "PD-579 is taken by the
  coverage-exception branch". **Conclusion: PD-579/R-12 is reserved but not present at
  `cc909cb0`.**

### 2.24 Cross-cutting PD threads in scope
- **PD-580 (cycle-backed assignments) — EXISTS** at `cc909cb0`: migration
  `api/db/migrations/0735_cycle_backed_assignments.sql`; engine
  `api/src/operations/rostering/generator/cycle-cache.ts` + `cycle-cache-sweep.ts`;
  assignment insert at `assignment.service.ts:151-153`; flip confirm
  `flip/confirm.ts:141-142,394-395`; decision `docs/phases/DECISIONS.md:871`. App-visible
  changes are on R-2/R-3 only (`git show --stat 0f91cc0b`); R-5/R-6/R-7 are transparent.
- **PD-546 (roster-mismatch detector) — EXISTS, in attendance (T-13), out of this lane's
  screens.** App `app/src/pages/attendance/T13RosterMismatch.tsx` (PD-546 cited `:44,64`);
  API `api/src/operations/attendance/grid/roster-mismatch-detector.job.ts`,
  `roster-mismatch-trigger.ts:8`, `mismatch-tolerance.ts:7`, `comparison.service.ts:77,471,580`;
  contracts `packages/contracts/src/attendance/grid.ts:733,798,837`; decision
  `docs/phases/DECISIONS.md:850`; screen `screens.ts:137` (`T-13`,
  `attendance.roster_mismatch.read`).
- **PD-570/571 (reason codes) — EXIST** (`app/src/nav/screens.ts:88-96`, A-21; PD-571
  moved `ss`/`advance` domains to A-6, `docs/phases/DECISIONS.md:862-863`).
- **PD-7 (seed fallback) — EXISTS**; E-9 is the in-scope live example
  (`E09OpeningBalances.tsx:13`).

---

## 3. Entity dependency chains

All tables live in `api/db/migrations/`. "Scope" is the level a row's keys hang off.
Required vs optional is stated per entity.

### 3.1 The chain
`legal_entity` → `client` → `commercial_contract` → `site` → `department` →
`employment_contract` → `pattern_assignment` (assignment). In parallel:
`employment_contract` → `contract_allowance`; `person` → identifiers/documents/
disbursement/advances/eos; site/department/period → `cycle_definition` →
`roster_pattern` → `pattern_day`; `roster_pattern` → `pattern_assignment`;
flip → `flip_event` + `transition_day_override`; declarations/projections are per month.

### 3.2 Scope classification (definitive)

| Level | Entities / config | Citation |
|---|---|---|
| **global (tenant)** | `legal_entity`; `job_title`; `leave_type`; `ss_wage_bound`; `holiday_calendar`; `shift_type` with `site_id IS NULL`; `special_period_adjustment` scope `legal_entity` | `0003_legal_entity.sql:12`; `0102:100,160`; `0506:21`; `0508:22,41-44`; `0200:105,143-146,529,587,593` |
| **per client** | `client`; `site`; `commercial_contract`; special-period scope `client` | `0101_org.sql:31,51,105`; `0200:529` |
| **per commercial contract** | `price_list`; `price_list_item`; `client_holiday_recognition`; `client_roster_declaration`; `special_period_billing_face` | `0102:160,183`; `0200:617-619,670-687` |
| **per site** | `department` (dated); `cycle_definition.scope_site_id`; `roster_pattern.scope_site_id`; `shift_type.site_id` override; special-period scope `site` | `0101:135-156`; `0200:157,218,529` |
| **per department (of a site)** | `cycle_definition.scope_department_id` (nullable); `roster_pattern.scope_department_id` (nullable); `client_roster_declaration.department_id NOT NULL`; special-period scope `department`; assignment department must equal contract's | `0200:158,219,674,529,476-522`; `0311:327-382` |
| **per employee** | `person`; `person_identifier`; `person_disbursement_profile`; `person_document`; `employment_contract`; `contract_allowance`; `pattern_assignment`; `leave_balance`; `advance`; `eos_accrual`; `ss_assessment`; personal `roster_pattern.person_id` | `0103:31,101,143-146`; `0104:27,64`; `0513:26`; `0200:231,359-363`; `0506:90`; `0507:48`; `0509:66`; `0508:53` |
| **per employee × site (× dept)** | `employment_contract` (site required, dept optional) | `0103:146-148` |
| **per month / period** | `rostering_projection.period`; `client_roster_declaration.period`; `advance_installment.due_period`; `ss_assessment.year_month`; `rostering_projection_refresh_queue.period` | `0201:58-68`; `0200:675`; `0507:102-114`; `0508:56,92`; `0201:170-175` |

### 3.3 The three required chains (with the explicit answers)

**(a) Person.** `person` requires only `legal_entity_id` (default), `name_ar`,
`hire_date`; `nationality_id` optional; no site/department column
(`0103_identity.sql:31-60`). `createPersonSchema` has no site (`identity.ts:229-260`);
`POST /persons` guards only `identity.person.create` (`person.controller.ts:139-146`);
`PgPersonService.create` computes a master job number and inserts the person +
`internal_reference` identifier in one tx, consulting no site
(`api/src/kernel/identity/person.service.ts:195-270`). **⇒ A person can exist before any
site, at the entity/API level; but no screen exposed on the desktop can reach
`POST /persons`.** The two field paths require a site (`onboarding_draft.site_id NOT NULL`,
`0104:87`; `mobilization_batch.site_id NOT NULL`, `0104:113`), and E-7 enforces it in the
client (`E07:255`). `SYSTEM_MAP.md:61-64` documents this: a person enters only via E-7 or
E-8, no desktop "new employee" form.

**(b) Employment contract.** Requires `person_id NOT NULL` (`0103:146`),
`site_id NOT NULL` (`0103:147`), `job_title_id NOT NULL` (`0103:150`); `department_id`
nullable (`0103:148`). It refuses a draft person via trigger (`0106:16-36`;
`contract.service.ts:116-127`). `createContractSchema` requires `site_id`, nullable
`department_id` (`identity.ts:402-413`). **⇒ Before any contract: a person (not draft),
a site, a job title; department is optional.** `SYSTEM_MAP.md:154` agrees.

**(c) Roster / pattern assignment.** `pattern_assignment` requires
`person_id NOT NULL` (`0200:362`), `employment_contract_id NOT NULL` (`:363`),
`roster_pattern_id NOT NULL` (`:365`); `department_id` nullable (`:364`). The trigger
forces the assignment's person = contract's person, and its department = contract's
department (`0200:476-522`; `0311:327-382`). The pattern requires
`scope_site_id NOT NULL` (`0200:218`); scope must match the contract's site/department
(`0311:371-378`, translated to 422 at `assignment-support.ts:186-204`). Personal
patterns only for their person (`0200:507-513`). No overlapping segment
(`pattern_assignment_no_overlap`, `0200:375-379`). Post-0735, if the chosen pattern is a
generated snapshot, the insert is redirected to the cycle's continuous pattern and the
window is filled (`assignment.service.ts:151-153,340-348`). **⇒ Before assigning a roster
segment: an approved person; an employment contract (person+site+job title; department
optional but must match); a `roster_pattern` for that site(+dept) and period — which
itself needs a `cycle_definition` (with `shift_type` segments) if generated; and no
overlapping segment.** `SYSTEM_MAP.md:156` agrees.

### 3.4 Rostering entity details

| Entity | Required parents | Optional | Scope | Notable constraints | Citation |
|---|---|---|---|---|---|
| `shift_type` | `legal_entity_id` | `site_id` (null = all sites) | global or per site | nominal matches window; handover in window; `shift_type_code_live` unique | `0200:102-146` |
| `cycle_definition` | `scope_site_id`, `legal_entity_id` | `scope_department_id` | per site/dept | length/anchor/boundary/sequence CHECKs; `cycle_definition_code_live` | `0200:154-183` |
| `roster_pattern` | `scope_site_id`, `legal_entity_id`; period | `scope_department_id`, `generated_from_cycle_id`, `person_id`, `sliced_from_pattern_id`, `dedup_of_pattern_id` | per site/dept + period | `roster_pattern_identity_live`; `roster_pattern_one_cycle_cache` (0735); `period_kind` now includes `'cycle'` | `0200:215-245`; `0735:21-33` |
| `pattern_day` | `roster_pattern_id` | `shift_type_id` | per pattern × date | PK `(pattern,date)`; rest-empty / split-has-role | `0200:271-284` |
| `pattern_assignment` | person, contract, pattern | `department_id`, `flip_event_id` | per employee contract (dated) | EXCLUDE no-overlap; contract-department trigger | `0200:359-379,476-522` |
| `flip_event` | `new_pattern_id`, `actor_id` | `compensation_allowance_rule_id` | per scope kind site/dept/contract | scope CHECK; reason-present; append-only | `0200:315-334,707-716` |
| `transition_day_override` | contract, incoming pattern, `flip_event_id` | outgoing pattern | per contract × day | UNIQUE(contract,date); halves-sum; written-only-by-flip trigger | `0200:410-466` |
| `special_period_adjustment` | `scope_kind`, `scope_ref` | `roster_pattern_id` | legal_entity/client/site/department | EXCLUDE no-overlap; billing pair | `0200:526-557` |
| `client_roster_declaration` | `commercial_contract_id`, `department_id`, `period` | `mapped_pattern_id` | per contract × dept × month | one per code | `0200:670-687` |
| `rostering_projection` | contract, period | — | per contract × month × face | derived cache, never a source; written-only-by-refresh trigger | `0201:58-142` |
| `holiday_calendar`/`holiday` | calendar: legal entity; holiday: calendar | — | global per year/date | one per year; one per date | `0200:585-611` |

Notes: there is **no** `roster_day` table — the day grain is the function
`rostering_day(...)` (`0299_rostering_day_grain.sql:34`), and the month cache is
`rostering_projection` (`0201:58`). `roster_day`/`special_period`/`transition_day`/
`cycle`/`pattern`/`pattern_day` names in the prompt map to `rostering_day()`/
`special_period_adjustment`/`transition_day_override`/`cycle_definition`/`roster_pattern`/
`pattern_day`.

---

## 4. Workflows in this domain

The API is the security boundary; every screen's menu permission is a promise, and every
write re-checks its own code (`api/src/platform/http/permission.guard.ts:104-162`;
refusal text `ليست لديك صلاحية لهذا الإجراء`, `permission.guard.ts:79`). Below, "SoD"
names the permission whose holder may NOT perform the next step, with the check cited.

### W-E1 — Field onboarding to employable person (E-7 → HR queue → approved person)
- **Trigger:** a site engineer/HR meets a worker in the field and starts E-7.
- **Prerequisites:** a `site` must exist (`onboarding_draft.site_id NOT NULL`,
  `0104:87`); the actor needs `identity.onboarding.create` (site roles + HR + data_entry,
  `matrix.ts:1261-1266`).
- **Screens in order:** E-7 (capture → draft → documents → OCR → submit) → E-7 review
  panel / HR queue → approve or reject.
- **Key actions:** `POST /onboarding` creates the draft person (`status='draft'`);
  document upload; OCR; submit (`identity.onboarding.submit`); approve
  (`identity.onboarding.approve`) mints the master job number and promotes to `probation`.
- **Output:** a `person` with a `master_job_number` and an `internal_reference`
  identifier, visible in E-1; a candidate for a contract in E-3.
- **SoD:** the site roles (site_manager/site_supervisor/department_head/data_entry) hold
  create+submit but NOT approve/reject; approval and rejection are HR alone
  (`matrix.ts:1261-1287`, with the owner-decision comment at `:1257-1260`). The service
  refuses `PUT /onboarding/{id}` once approved (`onboarding.service.ts:203-211`).
- **Downstream:** E-1/E-2 (file), E-3 (contracts), then rostering (W-R1).
- **Exceptional branches:** rejected → `تصحيح وإعادة الإرسال` (only if the actor has
  create+submit, `E07:584-597`); a draft is not employable and cannot hold a contract
  (0106 trigger, `contract.service.ts:116-127`); offline blocks submit/capture
  (`E07:791-800`); OCR is advisory only (`onboarding.service.ts:264-268`).
- **Verify success:** E-7 review shows `اعتُمدت` + the minted job number (`E07:570-578`);
  E-1 lists the person as `تحت التجربة`.

### W-E2 — Bulk mobilization surge (E-8 → persons + contracts)
- **Trigger:** a project needs hundreds of workers at once.
- **Prerequisites:** a `site`; `attendance_type`; job titles in the catalog; actor has
  `identity.mobilization.create` (`matrix.ts:1288-1293`).
- **Screens in order:** E-8 alone (paste rows → `معاينة الكشف` → `تثبيت الكشف`).
- **Key actions:** `POST /mobilization/batches` (preview, creates nobody) →
  `POST …/{id}/commit {preview_hash}`.
- **Output:** `new_person` rows become persons (`probation`) + daily contracts; readiness
  chips become tag memberships; `duplicate_candidate`/`invalid` rows are left for a human
  with no creation (`mobilization.service.ts:411-485`).
- **SoD:** create vs commit are separate codes (`identity.mobilization.create` /
  `.commit`); both held by the same site/PM roles per the matrix (`matrix.ts:1288-1299`
  region), so within a role the same actor may preview and commit — the guard is the
  preview hash, not a different person.
- **Exceptional branches:** a `شهري`/`شفتات` batch is refused because the sheet rate is
  daily (`mobilization.service.ts:132-152`); `PreviewStale` on a moved population
  (`:361-374`); no reopen — a wrong sheet means a new batch (`E08:352-361`).
- **Verify success:** commit result badges `أُنشئ`/`مطابق لسجل قائم`/`مرشّح تكرار`/
  `غير صالح` (`E08:103-108`); E-1 then lists the new persons.

### W-E3 — Employment contract lifecycle (E-3)
- **Trigger:** a contract is needed for an approved person, or a rate/period changes, or
  the contract ends.
- **Prerequisites:** person (not draft), site, job title; for close a live reason code.
- **Screens in order:** E-3 only (create / amend / close / set-primary / allowances).
- **Key actions:** `POST /persons/{id}/contracts`; `POST /contracts/{id}/amend`
  (close+successor sharing zero days); `POST /contracts/{id}/close`; `set-primary`;
  allowance create/amend/end.
- **Output:** dated contract rows; exactly one live primary (PRD-INV-20/BR-9c); recurring
  allowances as separate effective-dated rows.
- **SoD:** create/amend/close held by `project_manager` + `hr`; `set_primary` **hr only**
  (`matrix.ts:1161-1184`); allowance manage `project_manager` + `hr`
  (`matrix.ts:1196-1201`). Reason codes are mandatory on close and on allowance writes
  (`identity.ts:519-524,596-646`).
- **Downstream:** rostering (assignment requires a contract), payroll/attendance.
- **Exceptional branches:** same-post overlap → 409 inline on the date fields
  (`identity.ts:392-397`); broader overlap → advisory warning, saves
  (`E03:607-624`); `مقطوع` is never OT-eligible (`common.ts:193-206`).
- **Verify success:** the row/`اعتُمد التعديل — صفّان بتاريخين، بلا يوم مشترك`
  (`E03:626-659`).

### W-E4 — Duplicate resolution (E-5)
- **Trigger:** duplicates detected by scan or offered by the system on a NID collision.
- **Prerequisites:** `identity.merge.read`; reason codes loaded.
- **Screens in order:** E-5 (scan → select pair → choose survivor → preview → execute).
- **Key actions:** `POST /persons/merge-candidates/scan`; `POST /persons/merge/preview`;
  `POST /persons/merge` (reason code + note ≥3 + ack + matching preview hash);
  `…/dismiss`.
- **Output:** one surviving person; the merged row archived with
  `merged_into_person_id`; the job number redirects to the survivor; movers relocated.
- **SoD:** read `project_manager`/`internal_auditor`/`hr`; preview HR (+super_admin);
  execute and dismiss **HR alone** (`matrix.ts:1202-1228`).
- **Downstream:** all person-scoped data (contracts, identifiers, attendance, payroll)
  moves to the survivor (`api/src/kernel/identity/merge/movers.ts:191-645`).
- **Exceptional branches:** stale preview → 409; identifier collisions closed at merge
  date; exclusion-constraint collision → 409 (`merge.service.ts:101-119`); self-merge
  refused (`identity.ts:753-767`).
- **Verify success:** `اكتمل الدمج` callout naming survivor/merged (`E05:263-286`); the
  merged job number later resolves to the survivor in E-1's F3 lookup.

### W-E5 — Device/badge → person mapping (T-5 import → E-4 → attendance)
- **Trigger:** the attendance importer meets a badge that resolves to nobody, or a new
  badge must be pre-registered.
- **Prerequisites:** an approved (not draft/archived) person; for manual add a device from
  A-15 or a site.
- **Screens in order:** T-5 import console (quarantine row `ربط البطاقة بموظف`) or T-7
  unknown-badge callout → E-4 → back to the batch.
- **Key actions:** `POST /identity/unresolved-badges/{id}/map` (creates a `client_badge`
  scoped to the sighting device, `unresolved-badge.service.ts:145-158`); manual
  `POST /persons/{id}/identifiers`; `mark-foreign`; `dismiss` (reason).
- **Output:** a live `person_identifier`; quarantined punches reprocessed
  (`unresolved-badge.service.ts:185-186`).
- **SoD:** read broad; map/mark/dismiss held by `hr` + `data_entry`
  (`matrix.ts:1245-1250`).
- **Downstream:** attendance import resolution (`identity.resolve.run`, HR only,
  `matrix.ts:1232-1237`).
- **Exceptional branches:** draft/archived person → 422; already-owned badge within the
  same `(kind,value,scope,period)` → 409; a badge held elsewhere shows
  `عرض ربط «{name}» لإنهائه` (`E04:980`).
- **Verify success:** the queue row leaves `open` (`مربوطة`/`بطاقة شركة أخرى`/`مستبعدة`)
  and the reprocess note names the batch (`E04:84-124`).

### W-R1 — Roster definition → assignment (R-1 → R-2 → R-3 → R-5)
- **Trigger:** a site's roster must be defined and men assigned.
- **Prerequisites:** `shift_types` (R-1); a `cycle_definition` scoped to the site (+dept)
  (R-2); a generated or authored `roster_pattern` for the period (R-3/R-4); an
  `employment_contract` (person+site+job title) whose department matches (W-E3). The
  full required chain is in §3.3(c).
- **Screens in order:** R-1 `أنواع الشفتات` → R-2 `تعريفات الدورات` (`توليد`) → R-3
  `سجل الأنماط` (inspect / mark duplicates) → R-5 `خط زمن الإسنادات` (`إسناد جديد`).
  R-4 `الخطة السنوية` generates monthly slices from a yearly plan.
- **Key actions:** `POST /shift-types`; `POST/PUT /cycles`; `POST /cycles/{id}/generate`;
  `PUT /assignments` (open or split); `POST /assignments/{id}/close`.
- **Output:** a dated `pattern_assignment` per contract; a lot of derived projection
  caches (`rostering_projection`) refreshed by the queue.
- **SoD:** shift-type write/retire, cycle write/generate, pattern write/mark-duplicate and
  assignment write/close are distinct codes; the matrix distributes them across
  `super_admin`/`project_manager`/`site_manager`/`hr` (`matrix.ts:1462-1544` region).
- **Downstream:** R-7 `المطلوب`, attendance (T-1/T-2), payroll, billing.
- **Exceptional branches:** pattern scope/department mismatch → 422; personal pattern to
  another person → 409; overlapping segment → 409 (`assignment-support.ts:161-216`);
  generated pattern days cannot be edited → 409 `GeneratedPattern`
  (`pattern.service.ts:337-350`).
- **Verify success:** R-5 renders the segment (`فُتح مقطع الإسناد` / `قُسِم المقطع القائم
  وفُتح المقطع الجديد`, `R05:667-670`); R-7 recomputes.

### W-R2 — Flip (R-6) and its audit trail (R-11)
- **Trigger:** a roster must change pattern from a date forward.
- **Prerequisites:** a live pattern for scope/period; actor has `rostering.flip.preview`.
- **Screens in order:** R-6 setup → R-6 `معاينة الأثر` → R-6 `تأكيد القلب` → R-11
  `أيام الانتقال`.
- **Key actions:** `POST /flips?preview=true`; `POST /flips` (preview id + reason).
- **Output:** the covering assignment closed at `effective_from`, a new segment on the new
  pattern, `transition_day_override` rows, a `flip_event`, refreshed projections.
- **SoD:** `site_manager` may preview and may **not** confirm; confirm is refused by name
  (`rostering.flip.confirm`) — `flip.controller.ts:50-53,159-164`,
  `matrix.ts:1554-1570`.
- **Downstream:** R-5 (segment), R-11 (audit rows), R-7 (recomputed المطلوب), T-13
  roster-mismatch detector (PD-546).
- **Exceptional branches:** backdated date → 409 `BackdatedFlip`; stale preview → 409
  `PreviewStale` + `معاينة جديدة` (`R06:425-431`); empty reopen list is explicitly not
  "nothing reopens" (`R06:401-407`).
- **Verify success:** `تم تأكيد القلب` (`R06:435-439`) and the row in R-11.

### W-R3 — Client declaration → variance (R-9 → R-10)
- **Trigger:** the client's plan arrives (import or typed sheet).
- **Prerequisites:** a commercial contract, a department, a period; `identity.…` no —
  `rostering.declaration.import`.
- **Screens in order:** R-9 `إدخال إعلان العميل` / import (`معاينة` → `تأكيد الاستيراد`)
  → map each code to an internal pattern → R-10 `فروقات الروستر`.
- **Key actions:** `POST /client-roster-declarations/import` (preview then
  `?confirm=true`); `PUT …/{id}/mapping`.
- **Output:** declaration rows (add/update, never delete); a mapped pattern per code; the
  variance table.
- **SoD:** import/set-mapping only `super_admin`/`project_manager`/`site_manager`;
  `data_entry` explicitly denied (`matrix.ts:1622-1649`,
  `0208_declaration_import_not_data_entry.sql:12-14`).
- **Downstream:** R-10 (declared vs employed); P-3 classification (out of lane).
- **Exceptional branches:** pattern not of the declaration's department → 422; unmapped
  codes highlighted (`R09:423-425`); the priced column is phase 7 (stub).
- **Verify success:** `تم الاستيراد — كُتب على الجدول` (`R09:417-419`); R-10 shows the
  gap (a gap of zero is "no difference", a true negative).

### W-R4 — Special period → projections (R-8 → R-7)
- **Trigger:** a reduction window (e.g. Ramadan) affects required hours.
- **Prerequisites:** a site; a pattern for the site's months (optional).
- **Screens in order:** R-8 `إضافة نافذة خاصة` → R-7 `عرض المطلوب`.
- **Key actions:** `POST/PUT /special-periods`.
- **Output:** a dated window with payroll face (and optional billing override); the
  projection walk applies it on the next read.
- **SoD:** write `super_admin`/`project_manager`/`site_manager`; readers broader
  (`matrix.ts:1586-1599`).
- **Exceptional branches:** overlapping window → 409 naming the conflicting window.
- **Verify success:** R-7's المطلوب changes for the affected month.

### W-E6 — End of service (E-10)
- **Trigger:** an employee leaves.
- **Prerequisites:** a person with a `hire_date`; a monthly-wage last contract.
- **Screens in order:** E-10 `احتساب` → `اعتماد التسوية والصرف` (preview) → settlement
  write (phase 5/T13, not on this screen).
- **Key actions:** `GET /eos/{id}`; `POST /eos/{id}/terminate`.
- **Output:** an upserted `eos_accrual` row + a settlement preview. **No settlement row is
  written here** (`eos/service.ts:372-396`).
- **SoD:** read `payroll.eos.read`; terminate `payroll.eos.terminate`
  (`payroll-tax-eos.controller.ts:63,73`).
- **Exceptional branches:** `فصل تأديبي` triggers a legal-review callout, values unchanged
  (`E10:159-163`); daily/hourly last contract → 422 `eos_wage_base_unsupported`.
- **Verify success:** `معاينة التسوية جاهزة` + the four settlement stats (`E10:267-297`).

### W-E7 — Financial account read (E-6)
- **Trigger:** a query about advances/suspense/leave for a person.
- **Screens in order:** E-6 only; read-only. Returns empty until phase 5
  (`person.controller.ts:213-263`).
- **Verify success:** the phase-5 note (`تصل بيانات هذا القسم مع المرحلة 5 …`) is the
  correct empty answer.

---

## 5. Screen relationships (edges)

Navigation edges (cited):
- `E-1 --navigates to--> E-2` (`/employee/file?id=`, `E01EmployeeList.tsx:170,381`).
- `E-1 --navigates to--> E-3` (`/employee/contracts?person=`, `E01EmployeeList.tsx:372`).
- `E-2 --navigates to--> E-3` (`/employee/contracts?person=`, `E02EmployeeFile.tsx:733`).
- `TopBar --navigates to--> E-1` (`app/src/shell/TopBar.tsx:12`).
- `TopBar --navigates to--> E-2` **without an id** (`TopBar.tsx:13`) — lands on a blank
  workspace.
- `TopBar --navigates to--> E-9` (`TopBar.tsx:14`).
- `T-5 --navigates to--> E-4` (`?badge=&device=&returnTo=`, `T05ImportConsole.tsx:394-406`).
- `T-7 --navigates to--> E-4` (`T07ReviewQueues.tsx:602-609`).
- `E-4 --navigates to--> T-5` (`/attendance/import`, `E04IdMapping.tsx:93-102`).
- `N-1/notification --navigates to--> E-7` (`?draft=`,
  `api/src/surfaces/workflow/notifications/subscriptions.ts:140,159`).
- `R-2 --navigates to--> R-3` (`/roster/patterns?site=&period=&cycle=`, `R02Cycles.tsx:262`).
- `R-3 --navigates to--> R-2` (`/roster/cycles?cycle=`, `R03Patterns.tsx:136`).

Data-consumption edges (`A --creates data consumed by--> B`):
- `E-7 --creates person(draft) consumed by--> E-1/E-2` (approve promotes; `onboarding.service.ts:315-357`).
- `E-8 --creates persons+contracts consumed by--> E-1/E-2/E-3` (`mobilization.service.ts:411-485`).
- `E-3 --creates employment_contract consumed by--> R-5` (assignment FK `0200:363`).
- `E-3 --creates contract_allowance consumed by--> payroll` (`0513:26`).
- `E-4 --creates person_identifier consumed by--> T-5 import resolve / attendance`.
- `E-5 --moves all person-scoped data consumed by--> E-1/E-2/E-3/R-5/attendance/payroll`
  (`merge/movers.ts`).
- `R-1 --creates shift_type consumed by--> R-2` (cycle `shift_sequence`).
- `R-2 --generates cycle_definition + patterns consumed by--> R-3/R-5/R-7`.
- `R-4 --slices yearly plan into monthly_slice patterns consumed by--> R-5/R-7`
  (`generator/slices.ts`).
- `R-5 --creates pattern_assignment consumed by--> R-7/R-11/attendance/payroll`
  (`0200:359`; projections `0201`).
- `R-6 --creates flip_event + transition_day_override + assignment changes consumed by--> R-5/R-7/R-11/T-13`
  (`flip/confirm.ts:19-37,324-433`).
- `R-8 --creates special_period_adjustment consumed by--> R-7` (projection walk,
  `special-period.service.ts:35-40`).
- `R-9 --creates client_roster_declaration consumed by--> R-10 + classification`
  (`variance.ts:82-115`).
- `E-9 (planned) --would consume--> advances/suspense/leave/SS` (prototype reads seed).

Alternative / exception edges:
- `E-2 --alternative to--> E-1` for one person (row vs file).
- `E-7 --alternative to--> E-8` for person creation (one man vs a cohort).
- `E-4 --exception handler for--> T-5/T-7` (unresolved badges).
- `E-5 --exception/cleanup of--> E-1` (duplicate persons).
- `R-3 --reviews output of--> R-2` (generated patterns; mark duplicate).
- `R-10 --reviews output of--> R-9` (declared vs employed).
- `R-11 --reviews output of--> R-6` (flip audit trail).
- `R-7 --reviews output of--> R-5/R-8/R-6` (المطلوب derived from assignments/special
  periods/flip overrides).
- `E-10 --reviews/offboards--> E-3` (last wage from the contract).
- `E-6 --reviews output of--> P-6/P-5` (phase-5 advances/leave).

Cross-domain edges discovered:
- `E-4 <--> T-5/T-7` (attendance import quarantine), `T-13` (roster-mismatch) consumes
  the assignments/declarations produced here (`api/src/operations/attendance/grid/roster-mismatch-detector.job.ts`).
- `R-9 --feeds--> P-3 classification` and `R-10` (`variance.ts`).
- `E-3 --feeds--> P-4/P-6/P-8` (pay rates, allowances, SS), `B-*` billing rates are
  entered in A-1/A-4 not E-3.
- `E-2 --feeds--> P-8` (SS wage/enrolment) and `E-10` (hire_date).

---

## 6. Navigation gaps / dead ends (documentation only — no fixes proposed)

1. **E-2 is hidden from the sidebar** (`screens.ts:100` `hideFromNav: true`) and is only
   reachable from E-1 or a deep link; the TopBar `ملف موظف جديد` opens it with **no id**,
   rendering a blank workspace (`TopBar.tsx:13`; `E02:112-116,617`).
2. **E-5 and E-6 have no inbound link anywhere in `app/src`** (grep of
   `employee/duplicates` and `financial-account` finds only `screens.ts`); E-6's own text
   claims it opens from E-1/E-2, but no such link exists (`E06:151,163-167`).
3. **E-5's `مستبعَد` status cannot be filtered** (absent from `STATUS_FILTERS`,
   `E05:64-70`); dismissed candidates are only reachable via `الكل`.
4. **Most rostering screens are sidebar-only** — **no** in-app `navigate()`/`Link` targets
   `/roster/shift-types`, `/roster/assignments`, `/roster/flip`, `/roster/matloub`,
   `/roster/special-months`, `/roster/variance`, `/roster/transition-days`; a user must
   leave the flow to the sidebar. Only R-2↔R-3 are linked.
5. **Sidebar grouping hides workflow relationships:** R-11 `أيام الانتقال` sits in
   `التخطيط والإسناد` (`screens.ts:121`) while R-8/R-9/R-10 sit in `المطلوب والفروقات`
   (`:118-120`), even though R-11 is R-6's audit trail; E-9 `الأرصدة الافتتاحية` is in
   `الهوية والربط` (`:107`) although it is a phase-8 payroll/migration screen.
6. **No direct "open the contract" from R-5/R-7** — those screens name the person/contract
   but offer no link to E-3.
7. **E-4's device picker needs `attendance.device.manage` or `attendance.import.run`**,
   which E-4's own write roles (`hr`, `data_entry`) do not hold — a functional dead end
   patched by a free-text fallback (`devices.ts:83-85`; `matrix.ts:1245-1250`;
   `E04:857-872`).
8. **R-7's `تفصيل الأيام` links to nothing** and R-11 also reads transition days but the
   two do not link, so the same data is shown in two disconnected places.
9. **Overlapping screens:** R-7 (`عرض المطلوب`) and R-10 (`فروقات الروستر`) both present
   declared-vs-roster comparisons from different angles with no cross-link; R-3/R-4 both
   present patterns (register vs yearly plan).

---

## 7. Doc-vs-code conflicts (table)

| # | Claim | Doc citation | Code citation | Winner |
|---|---|---|---|---|
| C1 | E-1 title `قائمة الموظفين`; E-2 `الملف الشامل للموظف`; E-4 `خريطة مطابقة البصمات`; E-5 `دمج الحسابات المكررة`; E-7 `المباشرة والتسجيل الميداني`; E-9 `الأرصدة الافتتاحية والمطابقة`; E-10 `مكافأة نهاية الخدمة` | `docs/screens-ar.md:66,67,69,70,72,74,75` | `app/src/nav/screens.ts:99,100,102,103,105,107,108` | code |
| C2 | E-1 content = job number/name/site/type/status only | `docs/screens.md:66` | code adds `التاغات` column + site/type/status/tag filters + name/NID search (`E01EmployeeList.tsx:216-284`) | code |
| C3 | E-4 badge maps to "الرقم الوظيفي المركزي" | `docs/screens-ar.md:69` | badge is not the job number (`E04IdMapping.tsx:757-760,686`) | code |
| C4 | E-5 executes "with reason" | `docs/screens.md:70`, `docs/screens-ar.md:70` | requires reason **code + note ≥3 + acknowledgement + matching preview hash** (`E05DuplicateMerge.tsx:449-506`; `merge.service.ts:319-328`) | code |
| C5 | E-6 content list, no phase caveat | `docs/screens.md:71` | endpoint returns empty ledgers until P5 (`person.controller.ts:213-263`) | code |
| C6 | E-8 `364 عاملاً دفعة واحدة` | `docs/screens-ar.md:73` | `TARGET_HEADCOUNT = 456` (`E08Mobilization.tsx:70`) | code |
| C7 | E-8 requires profession + grade | `docs/screens.md:73`, `docs/screens-ar.md:73` | grade always `null`, no picker (`E08Mobilization.tsx:296-298,385`) | code |
| C8 | E-9 opening balances "Not built" | `docs/operations-guide/SYSTEM_MAP.md:34` | screen + route exist as a prototype, no table/API (`E09OpeningBalances.tsx:13`; `api/src/surfaces/migration/index.ts:1`) | mixed (doc right on backend, code ships a screen) |
| C9 | E-10 "settlement on termination" | `docs/screens.md:75`, `docs/screens-ar.md:75` | endpoint returns a **preview** only; writes the `eos_accrual` upsert (`api/src/money/payroll/eos/service.ts:372-396`) | code |
| C10 | R-2 shift sequence editable "fixed/flipping" | `docs/screens.md:82`, `docs/screens-ar.md:82` | flipping is a read-only badge; no toggle (`R02Cycles.tsx:288-289,469`) | code |
| C11 | R-3 has a "merge tool by name+content" | `docs/screens-ar.md:83` | only marks `dedup_of_pattern_id`; never merges; never name-based (`pattern.service.ts:139-153,386-414`) | code (screens.md:83 agrees with code) |
| C12 | R-3 scoped by (site/department, period) | `docs/screens.md:83` | page exposes only site + period; no department control (`R03Patterns.tsx:309-340`) | code |
| C13 | R-4 "403-day plan" / "58 boundary Sundays"; "generate monthly slices" | `docs/screens.md:84`, `docs/screens-ar.md:84` | dynamic length/count; one month per click; any `yearly_plan` (`R04YearlyPlan.tsx:130,167,246`) | code |
| C14 | R-5 "Per employee"; "drag to split" | `docs/screens.md:85`, `docs/screens-ar.md:85` | per `employment_contract_id`; click-prefill + button, no drag (`R05AssignmentTimeline.tsx:303-316,387-398`) | code |
| C15 | R-6 scope = site/department/**person**; Touch approve/preview only | `docs/screens.md:86`, `docs/screens-ar.md:86` | scope = site/department/**contract**; the full setup form is on the device (`flip.ts:29`; `R06Flip.tsx:80,123-124,229-306`) | code |
| C16 | R-6 "list of approved days that will re-open" as a deliverable | `docs/screens.md:86` | list is empty by construction and empty ≠ "nothing reopens" (`R06Flip.tsx:401-407`) | code |
| C17 | R-7 "Per person/month" | `docs/screens.md:87` | per (employment contract, period) (`projection.ts:74-92`) | code |
| C18 | R-8 "Month, pattern, value-or-ratio" | `docs/screens.md:88`, `docs/screens-ar.md:88` | a dated window `[from,to)`, PD-9 (`R08SpecialMonths.tsx:306-308`) | code |
| C19 | R-9 "Imported client plan … ومطابقته" | `docs/screens.md:89`, `docs/screens-ar.md:89` | import **plus** manual typed/pasted entry (`R09ClientDeclaration.tsx:376-393`) | code |
| C20 | R-10 "priced (BR-24)"; `تباين الروستر والربحية`; overtime | `docs/screens.md:90`, `docs/screens-ar.md:90` | no price (locked stub), no overtime (`R10Variance.tsx:162-168`; `variance.ts:30-31`) | code (`SYSTEM_MAP.md:89` agrees) |
| C21 | R-11 group / order | `docs/PRD.md:2137`, `docs/screens.md:91` | R-11 in `التخطيط والإسناد`, last (`screens.ts:121`) | cosmetic; code |
| C22 | Screen totals 82 (screens.md) / 81 (screens-ar.md) | `docs/screens.md:5,14,18`, `docs/screens-ar.md:5,13,18` | 85 registered (`screens.ts:66-173`; `api/test/authz/screen-permissions.spec.ts:88-90`) | code |
| C23 | E-9 permission `payroll.opening_balance.manage` | (docs carry no permission) | not in `api/test/authz/matrix.ts`; nearest `payroll.leave.opening_balance` (`matrix.ts:381`); `KNOWN_UNBACKED` (`screen-permissions.spec.ts:74-79`) | code/registry is internally unbacked |
| C24 | E-7 local status labels vs shared contract labels | `packages/contracts/src/onboarding.ts:301-306` | page uses `لم تُرسل للاعتماد بعد`/`بانتظار الاعتماد` (`E07FieldOnboarding.tsx:108-113`) | code-vs-code divergence |

---

## 8. Open questions (things the code does not settle)

1. **E-2 `حالة الحساب`:** the select posts `status` but `updatePersonSchema` has no
   `status`; the comment at `packages/contracts/src/identity.ts:224-227` says status is
   intentionally absent. Is the select a UI leak that should be read-only, or is a
   status-edit path missing?
2. **E-1 `الموقوف صرفه` filter:** deferred to phase 5 (`E01EmployeeList.tsx:326-336`);
   `GET /persons` neither sends nor accepts the field. What is the intended phase-5 gate?
3. **E-9 wiring:** the phase-8 spec describes endpoints
   (`docs/phases/phase-8-reporting-migration/spec.md:295-303`) that do not exist; the
   permission is unbacked. Is E-9 deliberately visible-but-unwired, or should its nav
   permission be corrected before P8?
4. **E-10 termination commit:** the button label `اعتماد التسوية والصرف` implies a
   committed settlement; the endpoint only previews and the comment says the actual write
   is deferred to T13 (`eos/service.ts:380-381`). Which screen performs the final write?
5. **R-3 department scope:** the API supports a `department` filter but the page offers no
   control; two patterns of the same code at site-wide vs department scope cannot be
   distinguished from R-3. Is the department filter intentionally withheld?
6. **R-6 "person" scope:** the UI offers `شخص واحد` but the server model is
   `contract` scope; a person with two contracts has no single scope ref. Which contract
   is chosen, and is that documented?
7. **R-11 rule filter:** the hook accepts `rule` but never sends it, so counts are page-
   local (`rostering.ts:1486-1490`). Is server-side rule filtering planned?
8. **R-4 slice count:** one month per click, no batch; is a multi-month slice generation
   intended (docs say "slices")?
9. **PD-579/R-12:** reserved on `issues/coverage-exception`, absent at this commit. When
   it lands it will likely add an R-12 screen and a `rostering.coverage_exception.*`
   permission surface — not present today.
10. **E-5 movers labels:** `MERGE_ENTITY_AR` covers only nine entities
    (`app/src/api/identity.ts:1276-1286`), so entities outside the nine render `—` in the
    preview/result (`E05DuplicateMerge.tsx:280,421`). Is that cosmetic or a
    completeness gap?
11. **No self-approval guard found in E-7/E-8:** SoD is enforced only by the permission
    matrix (site roles hold submit but not approve), not by an actor ≠ submitter check in
    the service. Is a same-actor guard intended for onboarding/mobilization confirm?

