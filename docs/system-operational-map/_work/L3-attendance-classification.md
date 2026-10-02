# L3 — Attendance and classification (operational map)

Commit: `cc909cb0` (detached worktree). All citations are repo-relative `path:line`.

---

## 1. Scope & method

### What I read (primary evidence)

- Screen registry: `app/src/nav/screens.ts` (T-block `:123-138`), router `app/src/App.tsx`, route gate `app/src/shell/ScreenGate.tsx`.
- 15 attendance page components under `app/src/pages/attendance/` (T01–T15), their sibling logic (`T01/logic.ts`, `T07/logic.ts`, `queue-payloads/`, `ClassificationCoverageCallout.tsx`, `cell-styles.ts`, `hours-draft.ts`, `site-department-scope.ts`, `useReasonCatalogue.ts`).
- App API clients: `app/src/api/attendance.ts`, `imports.ts`, `import-templates.ts`, `classification.ts`, plus the hooks those pages call (`punches.ts`, `queues.ts`, `devices.ts`, `sheets.ts`, `sync.ts`, `authorisations.ts`, `identity.ts`, `org.ts`, `users.ts`).
- Contracts: `packages/contracts/src/attendance/**` (`enums.ts`, `punch.ts`, `record.ts`, `day-facts.ts`, `grid.ts`, `queue.ts`, `authorisation.ts`, `device.ts`, `sync.ts`, `import-templates.ts`) and `packages/contracts/src/classification/**` (`api.ts`, `buckets.ts`, `coverage.ts`, `day-input.ts`, `requests.ts`, `source.ts`, `trace-steps.ts`).
- API controllers: `api/src/operations/attendance/{grid,ingestion,queues,devices,authorisation,records}/**`, `api/src/operations/classification/classification.controller.ts`, `api/src/surfaces/sync/{sync,daily-sheets}.controller.ts`.
- Services: `ingestion/import.service.ts`, `ingestion/import-template.service.ts`, `resolution.service.ts`, `records/attribution.service.ts`, `records/write-hooks.ts`, `grid/classification-coverage-reader.ts`, `classification/runner.ts`, `classification/coverage-reconcile.ts`, `classification/day-input.ts`, `classification/sources/**`, `classification/payroll-refresh.ts`, `classification/run.job.ts`, `money/payroll/close/support.ts`.
- Migrations: `api/db/migrations/0300–0311`, `0320`, `0400–0409`.
- Seeds: `api/db/migrations/0320:141-181` (system import templates), `api/db/seed/p3/imports.ts`.
- Permission matrix: `api/test/authz/matrix.ts:1660-1839`.
- Branch check: `git show cc38bb3a` (manual-attendance programme design) and `git merge-base --is-ancestor`.

### Screens covered (15 of 15)

T-1, T-2, T-3, T-4, T-5, T-6, T-7, T-8, T-9, T-10, T-11, T-12, T-13, T-14, T-15.

The registry block is titled "T — Attendance (14)" (`app/src/nav/screens.ts:123`) but actually declares **15** T entries (T-1…T-15); see §7.

### Could not fully verify

- The runtime behaviour of the async classification run worker (pg-boss) — `registerClassificationRunJob` is explicitly **never invoked in this tree**; registration is an application-bootstrap concern (`api/src/operations/classification/run.job.ts:71-93`). I verified the job body and the controller, not a running worker.
- The seeding of `classification_missing` into `queue_sla` rule parameters in every historical database (PD-542 defaults are code-side; `coverage-reconcile.ts:25-84`).
- Whether any bootstrap wires `sweepClassificationCoverageGaps()` on a schedule (it is exported but I found no registration in `api/src`; `coverage-reconcile.ts:304`).

---

## 2. Screen entries

### T-1 — شبكة الدوام الشهرية (موظف × يوم) (Monthly attendance grid, employee × day)

- Route: `/attendance/monthly-grid` (`app/src/nav/screens.ts:124`) · Component: `app/src/pages/attendance/T01MonthlyGrid.tsx` · Module/sidebar group: `attendance` / «الكشوف» · device `dual`.
- Permission to open (sidebar/gate): `attendance.attendance_record.manage` (`screens.ts:124`; `ScreenGate` checks it, `app/src/shell/ScreenGate.tsx:24-28`). No `alsoPermission`.
  - API permissions differ: the grid READ is `attendance.attendance_record.read` (`api/src/operations/attendance/grid/grid.controller.ts:51-52`, `:60-61`); manual create/accept are `.manage` (`grid/manual-entry.controller.ts:52-53`, `:71-73`); adjust is `attendance.adjustment.create` (`manual-entry.controller.ts:61-62`); suggest is `.read` (`grid/paste.controller.ts:60-62`); paste preview is `.manage` (`paste.controller.ts:70-72`), paste apply requires `.manage` **or** `.adjustment.create` and re-checks per-row needs (`paste.controller.ts:81-96`).
- Classification: operational (monthly) · exception handling · review/setup-adjacent (paste, out-of-roster acceptance, classification totals).
- Purpose (behaviour): one department × one month grid, rows are **contracts** grouped by person, cells are days; every total, alert, lock and count arrives on the payload, never computed in the browser (`app/src/pages/attendance/T01MonthlyGrid.tsx:79-100`; `packages/contracts/src/attendance/grid.ts:17-74`).
- Primary persona(s): `site_supervisor`/`site_manager`/`project_manager`/`department_head` (write); read-only roles hold the API `.read` but are locked out of this screen by the menu/gate (see §7). `super_admin`.
- Reads: `GET /attendance/grid?department=&period=[&exceptions_only=true]` (`app/src/api/attendance.ts:167-181`); `GET /classification/summary?department=|contract=|site=&period=` (`app/src/api/classification.ts:147-168`, called `T01MonthlyGrid.tsx:454-457`); `GET /traces/{id}` via `useTrace` for «لماذا هذا الرقم؟» (`T01MonthlyGrid.tsx:301,314-321`); sites/departments catalogue (`site-department-scope.ts`); reason codes (`useReasonCatalogue.ts`).
- Creates/modifies:
  - `POST /attendance/manual` — F2 create-from-to on a blank cell (`api/attendance.ts:295-308`; server `manual-entry.controller.ts:53-59`).
  - `PUT /attendance/{id}` — adjustment on an existing record, carrying `expected_version` (`api/attendance.ts:320-336`).
  - `POST /attendance/{id}/accept-out-of-roster` — positive decision on an out-of-roster day (`api/attendance.ts:346-362`).
  - `POST /attendance/suggest` — Ctrl+D suggestion; writes nothing (`api/attendance.ts:370-388`).
  - `POST /attendance/paste` then `POST /attendance/paste/{diff_id}/apply` — Excel-style block paste, position-matched; first call writes nothing (`api/attendance.ts:395-424`; modal `T01/PasteConfirmModal.tsx`).
  - Side effects: every write invalidates and refetches the grid (`api/attendance.ts:302-303,330-332,357-358,419-421`); the server records an `audit_event`, bumps `attendance_record.version`, recomputes payable, and synchronously reclassifies (write hook, `api/src/operations/attendance/records/write-hooks.ts:5-25`).
- Prerequisites: a department must be selected — the EmptyState says «اختر قسماً» and «الشبكة تعرض قسماً واحداً في كل مرة — «كل الأقسام» لا خادم لها» (`T01MonthlyGrid.tsx:928-933`); `useGrid` is disabled until a department id exists (`api/attendance.ts:177`). Contracts must exist and be attributed (else «لا توجد صفوف», `T01MonthlyGrid.tsx:943-944`). For F2 discretion adjustments a reason code in domain `attendance_correction` must exist (`T01MonthlyGrid.tsx:188`). Locked columns/cells are read-only (`T01MonthlyGrid.tsx:260,273,491-492,963-971`); a fully closed month shows «الشهر مقفل» (`T01MonthlyGrid.tsx:914-918`).
- Reached from: sidebar («الكشوف»); direct URL; no in-app incoming links discovered from other attendance pages.
- Leads to: no `navigate()`/`<Link>` out (`T01MonthlyGrid.tsx` contains none); the trace opens in-page («لماذا هذا الرقم؟»).
- Related screens: T-2/T-3 (same data, per-day/week); T-4 (one person); T-8 (adjustment form); T-7 (alerts/queue items); B-5 (billing lines from classification).
- Important actions (Arabic, from source): toolbar «دليل الرموز» (`:845-847`), «تصدير» (`:849-855`, toast-only, no server export), density «تلقائي/سطح مكتب/لمس» (`:125-129`); editor «إلغاء»/«حفظ» (`:1222-1223`); day panel «إغلاق» (`:1246`); keyboard F2 / Enter↓ / Tab→ / Esc / Ctrl+D (`:762-775,1220`).
- States/lifecycle: day tint from `ATTENDANCE_DAY_KINDS` (`packages/contracts/src/attendance/enums.ts:165-174`), source underline from `SOURCE_FLAGS` (آلي/يدوي/مقترح/مرحّل, `enums.ts:157`), corner mark for non-grace adjustments (`grid.ts:148-156`), locked columns from `locked_days`, per-cell lock from signed sheet (`grid.ts:176-185`), out-of-roster third state (`grid.ts:186-199`), classification totals render «—» until classified (`T01MonthlyGrid.tsx:151-163`).
- Doc-vs-code conflicts: permission mismatch (see §7); T-7 queue-kind count referenced on this screen's payload lineage.
- Open/unclear: `تصدير` has no API behind it (`T01MonthlyGrid.tsx:849-855`); the `matloub` column on the classification bar is intentionally null per `grid.ts:281-291`.

---

### T-2 — كشف الدوام اليومي للقسم (Daily department attendance sheet)

- Route: `/attendance/daily-sheet` (`screens.ts:125`) · Component: `app/src/pages/attendance/T02DailySheet.tsx` · group «الكشوف» · device `touch`.
- Permission to open: `attendance.attendance_record.manage` (`screens.ts:125`). API: same grid/manual/adjust codes as T-1 plus daily-sheet routes guarded `attendance.attendance_record.manage` OR `attendance.signed_sheet.read` for list/print, and `.manage` alone for sign (`api/src/surfaces/sync/daily-sheets.controller.ts:32-55`).
- Classification: operational (daily) · exception handling · approval (sign-off).
- Purpose: one department, one day; suggested fill pre-loaded; edit exceptions only; supervisor sign-off (`screens.ts:125`; page doc `T02DailySheet.tsx:41-79`).
- Personas: site supervisor (touch device); same write roles.
- Reads: `GET /attendance/grid` (department, that day's month), `GET /daily-sheets?department=&date=` (`T02DailySheet.tsx:151-162`), `POST /attendance/suggest` (`:217-221`).
- Creates/modifies: `POST /attendance/manual`, `PUT /attendance/{id}`, `POST /attendance/{id}/accept-out-of-roster`, `POST /daily-sheets/{id}/sign` (`T02DailySheet.tsx:383-410`; server `daily-sheets.controller.ts:47-56`).
- Prerequisites: department selected; the day's `daily_sheet` row must exist before signing — button disabled until known with hint «لا كشف لهذا اليوم بعد» (`T02DailySheet.tsx:417-425,472-473`); reason code required for a manual/adjust commit (`:350`); a signed sheet locks the day («الكشف موقَّع», `:564-568`).
- Reached from: sidebar; T-3 (weekly alternative).
- Leads to: no navigation out.
- Related: T-1, T-3, T-9 (the printed artifact), T-10 (offline equivalent).
- Important actions: «اعتماد وتوقيع الكشف اليومي» (`:468-476`), modal «تراجع»/«تأكيد وتوقيع الكشف» (`:784-787`), row «قبول خارج الروستر» (`:699-707`), «تعديل / إضافة ملاحظة» (`:713`), day nav «اليوم السابق/التالي» (`:485-495`).
- States: sheet status «مفتوح/مقفل/لا كشف بعد» (`:534`); source badges `آلي/يدوي/مرحّل/مقترح/غير مسجل` (`:87-93`); blank ≠ zero footer (`:576-580`).
- Doc-vs-code conflicts: none specific.
- Open: sign-off does not lock through the offline channel here (T-10 handles offline).

---

### T-3 — كشف الدوام الأسبوعي للقسم (Weekly department attendance sheet)

- Route: `/attendance/weekly-sheet` (`screens.ts:126`) · Component: `app/src/pages/attendance/T03WeeklySheet.tsx` · group «الكشوف» · device `touch`.
- Permission to open: `attendance.attendance_record.manage` (`screens.ts:126`); API same grid/manual/adjust codes.
- Classification: operational (weekly) · exception handling.
- Purpose: the daily sheet over a week range (`screens.ts:126`; page doc `T03WeeklySheet.tsx:32-70`).
- Reads: `GET /attendance/grid` for the months the week spans (`T03WeeklySheet.tsx:148-153`).
- Creates/modifies: `PUT /attendance/{id}` / `POST /attendance/manual` only (`:237-295`). No suggest/paste/sign — explicitly by design (`:62-66`).
- Prerequisites: department selected; contracts; reason code; locked cells read-only (`:204-208,342,349`).
- Reached from: sidebar; T-2/T-1.
- Leads to: none.
- Related: T-2 (day), T-1 (month).
- Important actions: week nav «الأسبوع السابق/التالي» (`:404-411`); modal «إلغاء»/«تثبيت التعديل» (`:508-511`).
- States: footer notes signing is on T-2 not here (`:469-472`).
- Open: fixed start week `'2026-08-16'` default (`:120`).

---

### T-4 — شهر الموظف الواحد (One employee's month)

- Route: `/attendance/employee-month` (`screens.ts:127`) · Component: `app/src/pages/attendance/T04EmployeeMonth.tsx` · group «الكشوف» · device `dual`.
- Permission to open: `attendance.attendance_record.read` (`screens.ts:127`). API: `attendance.attendance_record.read` for `GET /attendance/person-month` (`grid/grid.controller.ts:60-62`); reads classification summary/person-day under `classification.run.execute` (`classification.controller.ts:141-166`); `classification.run.execute` gates the summary call.
- Classification: operational (monthly) · reporting/read-only.
- Purpose: one person across all his contracts, one strip per contract plus a combined person-day strip; **read-only** (`screens.ts:127`; page doc `T04EmployeeMonth.tsx:40-50`).
- Personas: supervisors, HR, payroll accountant, internal auditor (wide `.read`).
- Reads: `GET /attendance/person-month?person=&period=` (`api/attendance.ts:191-207`); `GET /classification/person-day?person=&period=` (`api/classification.ts:119-139`); `GET /classification/summary?contract=` (`T04EmployeeMonth.tsx:511`); sites/departments; reason codes.
- Creates/modifies: none (no write hook imported).
- Prerequisites: an employee must be chosen — «اختر موظفاً» (`T04EmployeeMonth.tsx:262-267`); classification detail needs `classification.run.execute` else «لا تملك صلاحية عرض تفاصيل التصنيف.» (`:517-520`); closed month shows «الشهر مقفل» (`:299-303`).
- Reached from: sidebar; home/person lookups (`usePersonByJobNumber`).
- Leads to: none.
- Related: T-1, T-2, E-2 (employee file), P-4 (payslip).
- Important actions: employee picker, MonthPicker, density; day cells open an in-page Drawer (`:357,439`); classification coverage callout with «صنِّف الآن»/«أعد التصنيف» (`ClassificationCoverageCallout.tsx:141,170`).
- States/exposes attendance policies (G-21): day facts (present/absent/pending/rest/public_holiday/leave/exempt/not_rostered/not_employed/upcoming/not_assessed) and lateness counts are shown on T-4 only; the grid T-1 is not wired for them (`api/src/operations/attendance/facts/day-facts.ts`; `docs/end-user-training/gaps.html:244`; `T04EmployeeMonth.tsx:94,146-169`). Month totals include أيام مسجَّلة/صفرية/خارج الروستر/بانتظار قبول/معدَّلة (`:485-489`).
- Open: person strip vs per-contract strip semantics; `not_assessed` explicitly «بلا سياسة غياب» (`:164`).

---

### T-5 — وحدة استيراد البصمة (Fingerprint import console)

- Route: `/attendance/import` (`screens.ts:128`) · Component: `app/src/pages/attendance/T05ImportConsole.tsx` · group «البصمة والتنظيف» · device `desktop`.
- Permission to open: `attendance.import.run` (`screens.ts:128`). API: `attendance.import.run` for `/imports*` and `/import-previews*` (`ingestion/imports.controller.ts:58,73,98,110,122`; `import-previews.controller.ts:31,53`); template read is a separate `attendance.import_template.read` for the button (`T05ImportConsole.tsx:160`).
- Classification: operational (ingestion) · setup/configuration (template) · review.
- Purpose: batch list, source, declared window, row counts, quarantined, cleaning report, rerun (`screens.ts:128`; page doc `T05ImportConsole.tsx:42-56`).
- Personas: `project_manager`/`site_manager` (manage); `internal_auditor` (template read only). `site_supervisor` denied (`matrix.ts:1722-1727`).
- Reads: `GET /imports?site=&device=&status=&source_kind=&from=&to=&page=&limit=` (`api/imports.ts:101-143`); `GET /imports/{id}/cleaning-report` polled every 2s until terminal (`api/imports.ts:154-176`; PD-292); `GET /import-templates`, `GET /devices`, `GET /sites`.
- Creates/modifies:
  - Upload path is **preview-then-confirm**, not a direct multipart upload: `POST /import-previews` with `{file, template_id, device_id?, site_id?}` (`api/import-templates.ts:148-157`) then `POST /import-previews/{id}/confirm` (`:159-167`). The confirm calls the same `importService.upload(...)` with the template version (`import-template.service.ts:619-664`).
  - `POST /imports/{id}/rerun` with mandatory reason (`T05ImportConsole.tsx:333-350`; `api/imports.ts:207-222`).
  - `useUploadImport` (`POST /imports`) is defined (`api/imports.ts:193-204`) but **not used by T-5** (grep: only definition in `app/src`).
- Prerequisites: at least one active import template (system templates seeded by `api/db/migrations/0320:141-181`: BioTime export `.xlsx` sheet `Transaction`, FILO export `.xls` sheet `First In Last Out`, BioTime CSV); an active device for device formats or a site for csv_upload; the file itself.
- Reached from: sidebar; T-7 (unknown badge/queue links route here); T-15.
- Leads to: `navigate('/attendance/import-templates')` (`T05ImportConsole.tsx:428`); `navigate('/attendance/punch-inspector')` (`:429`); `<Link to="/employee/id-mapping?...">` «ربط البطاقة بموظف» (`:395-406`); an `<a href={'/attendance/review-queues?item='...}>` for a quarantined punch (`:383-388`) — **dead route, see §6**.
- Related: T-15 (templates), T-6 (punches), E-4 (badge mapping), T-7 (queues).
- Important actions: «رفع ملف» (`:430`), modal «إلغاء»/«معاينة» (`:551`) then «تأكيد وبدء الاستيراد» (`:595`); «إعادة تشغيل الدفعة» with reason (`:490,623-626`); «تنزيل تقرير التنظيف» toast-only (`:489`); «إدارة قوالب الاستيراد» (`:428`); «فاحص البصمات» (`:429`).
- States: batch status `received/parsing/cleaning/completed/completed_with_warnings/failed/superseded` (`T05ImportConsole.tsx:74-82`); tabs «الصفوف المحجوزة»/«الصفوف المُصلحة»/«التكرارات المطوية» (`:123-127`); classification status per batch (`:139-152`).
- Open: the `<a href>` deep-link is broken (§6); `useUploadImport` unused.

---

### T-15 — إدارة قوالب الاستيراد (Import template management)

- Route: `/attendance/import-templates` (`screens.ts:129`) · Component: `app/src/pages/attendance/T15ImportTemplates.tsx` · group «البصمة والتنظيف» · device `desktop`.
- Permission to open: sidebar `attendance.import_template.read` (`screens.ts:129`). API: read routes `attendance.import_template.read`; create/update/archive/inspect `attendance.import_template.manage` (`ingestion/import-templates.controller.ts:45,64,74,87,102,117`).
- Classification: setup/configuration (master data).
- Purpose: system and custom templates, versions, visual mapping, download sample files (`screens.ts:129`).
- Personas: `project_manager`/`site_manager` manage; `internal_auditor` read.
- Reads: `GET /import-templates[?include_archived=]`, `GET /import-templates/{id}`, `GET /import-templates/{id}/sample` (`api/import-templates.ts:42-106`).
- Creates/modifies: `POST /import-templates` (new template; creates v1), `PATCH /import-templates/{id}` (new version), `POST /import-templates/{id}/archive` (reason hardcoded), `POST /import-templates/inspect-sample` (multipart) (`api/import-templates.ts:57-135`; controller cited above).
- Prerequisites: `attendance.import_template.manage` to create/edit/archive (`T15ImportTemplates.tsx:222,387`); system templates are immutable/never editable/archivable (badges «نظامي»/«مخصص», `:366`; service throws on system edit `import-template.service.ts:423,506`).
- Reached from: sidebar; T-5 button.
- Leads to: none.
- Related: T-5 (consumes templates).
- Important actions: «قالب جديد» (`:387`), «تنزيل نموذج» (`:375`), «تعديل» (`:376`), «أرشفة» (`:377`), editor modal «حفظ القالب» (`:406`), «إضافة ربط»/«إضافة قيمة حالة» (`:453,467`), sample inspect file input (`:436`). Validation errors list `:170-188`.
- States: status «نشط/مؤرشف» (`:367`); edit issues a new version «الحفظ ينشئ إصداراً جديداً» (`:409`).
- Open: no reader-mode selector in the UI (`reader_mode` only used as a fallback label, `T15ImportTemplates.tsx:205-214`); archive reason hardcoded (`:353`).

---

### T-6 — فاحص البصمات (Punch inspector)

- Route: `/attendance/punch-inspector` (`screens.ts:130`) · Component: `app/src/pages/attendance/T06PunchInspector.tsx` · group «البصمة والتنظيف» · device `desktop`.
- Permission to open: `attendance.punch.manage` (`screens.ts:130`). API: all three punch routes `attendance.punch.manage` (`ingestion/punches.controller.ts:29,41,62`).
- Classification: exception handling · review · operational (repair).
- Purpose: raw punches for a person-day, pairing decisions, exact seconds, the repair applied and by whom (`screens.ts:130`; page doc `T06PunchInspector.tsx:25-40`).
- Personas: `site_supervisor`/`site_manager`/`project_manager` (site-local evidence); `department_head` denied (`matrix.ts:1713-1717`).
- Reads: `GET /punches?person=&date=&include_cleaned=true` (`api/punches.ts`; `T06PunchInspector.tsx:190-201`), `GET /punches/unresolved?period=` (`:201-202`), `GET /persons` search (`:187-188`), reason codes.
- Creates/modifies: `POST /punches/pair` — writes a `punch_pair` with pairing_method `manual_pair` and a `cleaning_action`, with a **mandatory reason code** (`T06PunchInspector.tsx:146-171,382`; server `punches.controller.ts:41-58`; contract `packages/contracts/src/attendance/punch.ts:842-920`). It writes no attendance record/classification itself (see design gap below).
- Prerequisites: person and date selected; reason codes in scope (`:150,382`); note `include_cleaned=true` always (`:35-37`).
- Reached from: sidebar; T-5 button.
- Leads to: none.
- Related: T-7 (unpaired/orphan queue kinds), T-8, E-4.
- Important actions: «تنفيذ الاقتران اليدوي» (`:382`), «لماذا هذا الاقتران؟» trace (`:343-345`), unresolved list paging.
- States/evidence: `PUNCH_STATE_LABEL` دخول/خروج (`:53`), `CLEANING_STATE_LABEL` معتمدة/مطوية/مستبعدة (`:57-61`), `PAIRING_METHOD_LABEL` (`:74-83`), `PAIR_CONFIDENCE_LABEL` (`:84-88`).
- Doc-vs-code / known gap: the contract documents that a repair with exactly one real event has no valid method (`punch.ts:879-886`), and that a manual pair writes no attribution/record until a later import rerun (from the branch design doc; in this commit `POST /punches/pair` is the only punch write route).
- Open: the manual-pair path does not accept a typed `out_at` in the screen (only existing punches).

---

### T-7 — إجراءات تحت التحقق (Review queue)

- Route: `/attendance/queues` (`screens.ts:131`) · Component: `app/src/pages/attendance/T07ReviewQueues.tsx` · group «البصمة والتنظيف» · device `dual`.
- Permission to open: `attendance.queue.manage` (`screens.ts:131`). API: one queue code, no `.read` — all six routes `attendance.queue.manage` (`queues/queue.controller.ts:50,62,71,83,97,112`).
- Classification: exception handling · review · approval-adjacent.
- Purpose: twenty-nine queue kinds with due dates, escalation, assignee, per-kind admissible resolutions (`screens.ts:131`; `packages/contracts/src/attendance/enums.ts:216-249`; page doc `T07ReviewQueues.tsx:53-73`).
- Personas: `site_supervisor`/`site_manager`/`project_manager`/`department_head`; `hr`/`payroll_accountant` denied (`matrix.ts:1745-1750`).
- Reads: `GET /review-queue?kind=&age=&overdue=&blocks_close=&assigned=&site=&department=&page=&limit=` (`api/queues.ts`), `GET /review-queue/{id}` (detail + `admissible_resolutions`), users catalogue for assignment.
- Creates/modifies: `POST /review-queue/{id}/assign|defer|escalate|resolve` (`api/queues.ts:227-302`). Defer requires both `until` and reason (`T07ReviewQueues.tsx:748-771`); resolve requires a per-kind admissible `resolution_kind` and its `resolution_ref` (`queue.ts:641-700`); midnight/PH decisions route to `POST /classification/midnight-ph/{item}/decide` via the `MidnightPhChoice` payload (`queue-payloads/MidnightPhChoice.tsx:240-248`).
- Prerequisites: catalogue (users/reasons) loaded before actions enable (`:674,676-681`); the item must be open and the period unlocked — a closed month disables resolve/defer/escalate and shows «الشهر مقفل — التصحيح عبر الفروقات» (`:622,647-650,695,703,709`).
- Reached from: sidebar; T-1 alerts (person-day badges link to T-7 per contract `grid.ts:344-357`); T-5 quarantined links (broken route, §6); T-13 «فتح في الطابور» (`T13RosterMismatch.tsx:125`).
- Leads to: `/employee/id-mapping` (`:605`), `/attendance/import` (`:607`), `/payroll/payslip?person_id=&period=` for `negative_net` (`:131-141,659`), `/admin/ot-authorisations` from `UnauthorisedOvertime` (`queue-payloads/UnauthorisedOvertime.tsx:33,158`).
- Related: T-5, T-6, A-17, E-4, P-4, A-19.
- Important actions: rail kind filters + «يحجب إقفال الشهر» aggregate (`:427-465`), resolve buttons from `admissible_resolutions` (`:688-702`), «تأجيل مع سبب» (`:703`), «تصعيد» (`:704-713`), inline ref form (`:716-724`), candidate pick for midnight/PH (`:618-637`).
- States: status open/deferred/escalated/resolved; overdue badge; `detector_shipped=false` kinds greyed «لم يُشحن الكاشف بعد» (`:439-447`); «لا توجد قاعدة» when no `queue_sla` rule (`:462-463,562`); `period_closed` read-only (`:430`).
- Doc-vs-code conflicts: the screen registry summary says «عشرون نوع طابور» (`screens.ts:131`) and `docs/phases/phase-3-attendance/gate.md:162` says twenty, but the contract now has **29** kinds (`enums.ts:216-249`). The KPI wording is stale. See §7.
- Open: `unassigned` filter has no URL parameter (`queue.ts:572-574`).

---

### T-8 — إدخال التعديلات والتجاوزات (Adjustments and overrides entry)

- Route: `/attendance/adjustments` (`screens.ts:132`) · Component: `app/src/pages/attendance/T08Adjustments.tsx` · group «التعديلات والتوقيع» · device `touch`.
- Permission to open: `attendance.adjustment.create` (`screens.ts:132`). API: `PUT /attendance/{id}` is `attendance.adjustment.create` (`manual-entry.controller.ts:61-62`).
- Classification: exception handling · operational (correction).
- Purpose: from-to correction, reason code, note, ceiling check, actor (`screens.ts:132`; page doc `T08Adjustments.tsx:34-62`).
- Personas: `site_manager`/`project_manager`/`department_head`; **`site_supervisor` deliberately denied** — segregation from the capture role (`matrix.ts:1704-1709`).
- Reads: `GET /attendance/grid` for the department/period to resolve the record + version (`T08Adjustments.tsx:113,251-253`); sites/departments; reason codes.
- Creates/modifies: `PUT /attendance/{id}` (`T08Adjustments.tsx:130,346-353`). The server refuses a `discretion` above BR-16's ceiling without an approved override with 422 `DiscretionCeilingExceededDetails` (`packages/contracts/src/attendance/record.ts:424-543`).
- Prerequisites: an existing record on the day — «لا سجل لهذا اليوم — أدخله من T-1/T-2» (`T08Adjustments.tsx:319-321,349`); a non-null `version` (`:168-169`); reason code (mandatory, and a note when `discretion`/`requires_note`) (`:135-138,263,350`).
- Reached from: sidebar; natural predecessor T-1/T-2.
- Leads to: none.
- Related: T-1, T-2, T-6, A-17.
- Important actions: «حفظ التعديل المسبَّب» (`:346-353`), «مسح» (`:354`).
- States: adjustment kinds تصحيح/تقدير (BR-16)/إصلاح — `grace` excluded (`api/attendance.ts:103-110`); ceiling badges «فوق السقف»/«ضمن السقف» (`:232`).
- Open: no `GET /attendance/{id}`; the log shows only the last successful write in-session (`T08Adjustments.tsx:377`).

---

### T-9 — الكشف اليومي الموقَّع (Signed daily sheet, print)

- Route: `/attendance/signed-sheet` (`screens.ts:133`) · Component: `app/src/pages/attendance/T09SignedSheet.tsx` · group «التعديلات والتوقيع» · device `touch`.
- Permission to open: `attendance.signed_sheet.read` (`screens.ts:133`). API: list/print under `attendance.attendance_record.manage` OR `attendance.signed_sheet.read` (`daily-sheets.controller.ts:32,41`).
- Classification: reporting/read-only · approval artifact.
- Purpose: generated per client template, both-party signature blocks (`screens.ts:133`; page doc `T09SignedSheet.tsx:26-49`).
- Personas: any role with `signed_sheet.read` (wide operational + auditor); the client's own view is phase-6 `portals.*` (`matrix.ts:1799-1804`).
- Reads: `GET /daily-sheets?date=` (`api/sheets.ts:92-124`), `GET /daily-sheets/{id}/print` (`:136-148`).
- Creates/modifies: none — the only action is `window.print()` (`T09SignedSheet.tsx:196`).
- Prerequisites: a `daily_sheet` must exist for a department on the date — «لا كشف لهذا اليوم» (`:239-243`); sheet picker disabled when none (`:212`).
- Reached from: sidebar; T-2 (the signing act) is the predecessor.
- Leads to: none.
- Related: T-2, C-1 (client portal daily).
- Important actions: «طباعة» (`:196`).
- States: supervisor/client signature chips «موقَّع/بانتظار» (`:262-263`); status «مفتوح/موقَّع من المشرف/موقَّع من العميل/مقفل» (`:55-60`).
- Open: client signature block is always pending in phase 3 (`sync.ts:946-950`); PDF rendering is phase 8.

---

### T-10 — الالتقاط دون اتصال (Offline capture)

- Route: `/attendance/offline-capture` (`screens.ts:134`) · Component: `app/src/pages/attendance/T10OfflineCapture.tsx` · group «الميدان والمزامنة» · device `touch`.
- Permission to open: `attendance.attendance_record.manage` (`screens.ts:134`). API: `GET /sync/reference-data` and `POST /sync/outbox` accept `.manage` OR `attendance.sync_status.read` / `.adjustment.create` (`sync.controller.ts:64,82`).
- Classification: operational (field/offline) · exception handling.
- Purpose: supervisor's tablet surface at a no-signal site; suggested fill, exception edit, sign — full offline (`screens.ts:134`; page doc `T10OfflineCapture.tsx:40-63`).
- Personas: `site_supervisor` (the Shidiya case).
- Reads: `GET /sync/reference-data?site=&department=&covers_days=&device_client_id=&label=` (`api/sync.ts:87-112`); renders from Dexie cache + outbox, never seed data (`:42-44`).
- Creates/modifies: writes the PWA outbox only (`buildCaptureCommands` + `enqueueCommands`, `:323-335`); sign-off does **not** POST. Replay later posts `POST /sync/outbox` (`T11SyncStatus.tsx:236-254`; `sync.controller.ts:82-101`).
- Prerequisites: a cached reference slice — «لا شريحة مخزَّنة … زامن قبل التوجه إلى الموقع (T-11)» (`:566-570,586`); a device site; valid row values.
- Reached from: sidebar; navigation is textual references to T-11 (no actual links).
- Leads to: none (references T-11).
- Related: T-2, T-11, T-9.
- Important actions: «تحديث الشريحة» (`:482-485`), «غياب» (`:435-438`), «استعادة» (`:440-444`), «توقيع واعتماد كشف اليوم» → modal «تراجع»/«توقيع وإضافة للصادر» (`:590-592,636-637`).
- States: stale slice degrades the fill but capture still works («شريحة الروستر المخزَّنة قديمة», `:522-524`); offline/online callouts (`:493-498`); locked pending sign-off (`:543,582`).
- Open: the outbox is replayed from T-11 or automatically; no reason collection for typed rows in this commit (the manual-attendance programme would change this — absent, §7).

---

### T-11 — حالة المزامنة والبيانات المرجعية (Sync status and reference data)

- Route: `/attendance/sync-status` (`screens.ts:135`) · Component: `app/src/pages/attendance/T11SyncStatus.tsx` · group «الميدان والمزامنة» · device `touch`.
- Permission to open: `attendance.sync_status.read` (`screens.ts:135`). API: `GET /sync/status` `attendance.sync_status.read`; slice `.manage` OR `.sync_status.read`; outbox `.manage` OR `.adjustment.create` (`sync.controller.ts:64,73,82`).
- Classification: operational (field/sync) · exception handling (sync conflicts).
- Purpose: outbox depth, last successful sync, reference-slice age, conflicts awaiting review (`screens.ts:135`; page doc `T11SyncStatus.tsx:26-66`).
- Personas: `site_supervisor`/`site_manager`/`project_manager`; `internal_auditor` read.
- Reads: `GET /sync/status?device_client_id=&since=` (`api/sync.ts`), `GET /sync/reference-data`, `GET /sites`.
- Creates/modifies: `POST /sync/outbox` replay (`T11SyncStatus.tsx:236-254`; server `sync.controller.ts:82-101`); `POST /review-queue/{id}/resolve` for a `sync_conflict` with `server_version_kept`/`offline_version_applied` (`T11SyncStatus.tsx:266-269,625-632`); local `storeSlice`.
  - **Correction to the branch design doc**: the buttons «اعتماد المحلي»/«اعتماد الخادم» are NOT local-state-only in this commit — they call `POST /review-queue/{id}/resolve` (`T11SyncStatus.tsx:266-269`; the page header at `:50-54` states the decision is routed to the queue).
- Prerequisites: the site picker must load (`:345-352`); refresh refuses until a device row is read (`:257-258`).
- Reached from: sidebar; textual references from T-10.
- Leads to: none.
- Related: T-10, T-7, A-15.
- Important actions: «مزامنة الآن» (`:369-372`), «تحديث البيانات المرجعية» (`:256-264,428-432`), conflict decisions (`:625-632`).
- States: stale/warning/fresh badges «قديم — {N}ي/يقترب من السقف/حديث» (`:500`); «بانتظار القرار» (`:599`); slice age.
- Open: T-11 hard-codes the fallback but reads the effective window from the response (`sync.ts:76-78`).

---

### T-12 — صحة الأجهزة (Device health)

- Route: `/attendance/device-health` (`screens.ts:136`) · Component: `app/src/pages/attendance/T12DeviceHealth.tsx` · group «الميدان والمزامنة» · device `desktop`.
- Permission to open: `attendance.device_health.read` (`screens.ts:136`). API: `GET /devices/health` `attendance.device_health.read` (`devices.controller.ts:90-96`); `GET /devices/alert-rules` either `.device.manage` or `.device_health.read`; `PUT /devices/alert-rules` and `POST /devices/{id}/pull` `attendance.device.manage` (`:126,134,80`).
- Classification: operational (monitoring) · setup (alert rules).
- Purpose: last successful pull, punches in 24h, failures, silence alerts (`screens.ts:136`; page doc `T12DeviceHealth.tsx:18-43`).
- Personas: `site_supervisor`/`site_manager`/`project_manager`.
- Reads: `GET /devices/health?site=&status=&breaching_only=` (`api/devices.ts`), `GET /devices/alert-rules`, `GET /sites`.
- Creates/modifies: `POST /devices/{id}/pull` (`T12DeviceHealth.tsx:148-159,394-396`). Alert-rule edits and «إعلام الآن»/«تفعيل تنبيه الآن»/«حفظ القواعد»/«إضافة قاعدة» are **local-only toasts** in this commit (`:139-146,162-167,320-321,336,397`) — the collection PUT exists server-side (`devices.controller.ts:134-141`) but T-12 does not call it.
- Prerequisites: devices enrolled (`GET /devices` etc.); a device with `connection='pull'` for the pull button; a resolving `device_alert_rule` for breach computation (`device.ts:464-480`).
- Reached from: sidebar.
- Leads to: none (drill-down is in-page Drawer).
- Related: A-15, T-5 (device picker), T-11.
- Important actions: «سحب الآن» (`:394-396`), «التفاصيل» (`:254,344`), «إعلام الآن»/«تفعيل تنبيه الآن» local (`:253,397`).
- States: «سليم/تحذير/صامت/بانتظار بيانات الدخول/لم يُسحب بعد» (`:31-51`); breach banner «{N} جهاز تجاوز حد الصمت» (`:236`).
- Doc-vs-code / open: alert-rule editing is local-only on T-12 (the editable home is A-15); «إعلام الآن» is local-only.

---

### T-13 — تعارض الروستر مع الدوام (Roster mismatch, three-way)

- Route: `/attendance/roster-mismatch` (`screens.ts:137`) · Component: `app/src/pages/attendance/T13RosterMismatch.tsx` · group «الميدان والمزامنة» · device `desktop`.
- Permission to open: `attendance.roster_mismatch.read` (`screens.ts:137`). API: `GET /attendance/mismatch` `attendance.roster_mismatch.read` (`grid/comparison.controller.ts:58-65`).
- Classification: reporting/read-only · review.
- Purpose: assigned pattern · client-declared roster · actual fingerprints, with a configurable tolerance (`screens.ts:137`; page doc `T13RosterMismatch.tsx:21-30`).
- Personas: wide read (all operational + auditor).
- Reads: `GET /attendance/mismatch?period=&site=&department=&person=&contract=&tolerance_seconds=&mismatch_only=` (`api/attendance.ts:224-251`); sites/departments.
- Creates/modifies: none — pure read (`comparison.controller.ts:52-54`).
- Prerequisites: a period; site then department (department disabled until a site is chosen, `T13RosterMismatch.tsx:172`); tolerance defaults to each row's resolved `grace_policy.roster_mismatch_tolerance_hours` (`grid.ts:731-735`).
- Reached from: sidebar.
- Leads to: `Link to="/attendance/queues"` «فتح في الطابور» (`T13RosterMismatch.tsx:125`).
- Related: T-14 (T-13's subject at day granularity, same permission), R-10, R-9.
- Important actions: «العودة إلى القاعدة» (`:183`), tolerance slider 0–48h (`:177-185`), «التعارضات فقط» (`:186`).
- States: verdict «تعارض/متوافق» (`:116`), «عمل بيوم راحة» (`:118`), «لم يُصرَّح» (`:109`).
- Open: the detector runs off-request after imports (`import.service.ts:1991`).

---

### T-14 — الروستر مقابل الفعلي (Roster vs actual)

- Route: `/attendance/roster-vs-actual` (`screens.ts:138`) · Component: `app/src/pages/attendance/T14RosterVsActual.tsx` · group «الميدان والمزامنة» · device `desktop`.
- Permission to open: `attendance.roster_mismatch.read` (`screens.ts:138`). API: same code (`comparison.controller.ts:67-80`).
- Classification: reporting/read-only · review.
- Purpose: two levels — department (every contract, roster vs actual by day) and employee (one person, two facing rows per contract) (`screens.ts:138`; page doc `T14RosterVsActual.tsx:27-41`).
- Reads: `GET /attendance/roster-vs-actual?period=&department=|&person=[&deviations_only=true]` (`api/attendance.ts:262-284`).
- Creates/modifies: none.
- Prerequisites: exactly one of department/person — «اختر قسماً أو موظفاً» (`T14RosterVsActual.tsx:275-279`; schema `grid.ts:868-891`); site-before-department gating (`:225`).
- Reached from: sidebar.
- Leads to: none.
- Related: T-13 (month contract-level), T-1, R-7.
- Important actions: level Segmented «مستوى القسم/مستوى الموظف» (`:203-212`), «الانحرافات فقط» (`:254`).
- Open: tolerance is the applied band, no slider here (`T14RosterVsActual.tsx:296`).

---

### Non-registry but meaningful user-facing surfaces

These are not `screens.ts` entries but are real operational UI reached within attendance:

- **Paste confirm dialog** — `app/src/pages/attendance/T01/PasteConfirmModal.tsx`: the mandatory preview/confirm for T-1's Excel paste; apply requires a reason code and `expected_change_count` (`packages/contracts/src/attendance/grid.ts:567-589`).
- **`MidnightPhChoice` payload** — `app/src/pages/attendance/queue-payloads/MidnightPhChoice.tsx`: T-7's priced midnight/PH decision; `POST /classification/midnight-ph/{id}/decide` (reason mandatory), locked period disables it (`:112,240-248`).
- **`UnauthorisedOvertime` payload** — `app/src/pages/attendance/queue-payloads/UnauthorisedOvertime.tsx`: T-7's `unauthorised_overtime` card; its only action is a link to `/admin/ot-authorisations` (`:33,158`).
- **`ClassificationCoverageCallout`** — `app/src/pages/attendance/ClassificationCoverageCallout.tsx`: shared coverage/rerun control on T-1/T-4; «صنِّف الآن»/«أعد التصنيف» enqueue `POST /classification/requests` (`:102-144,161-172`); withholds rerun on a closed month (`:93-100`).
- **`T01/logic.ts`, `T07/logic.ts`, `queue-payloads/`, `T02/`** — pure decision helpers (editor commits, Ctrl+D fill, paste parsing, resolution admissibility).
- **PWA outbox/cache** — `app/src/pwa/**` (declared off-limits to page lanes per `app/AGENTS.md`): the real store behind T-10/T-11.

---

## 3. Entity dependency chains (scope + required/optional)

Derived from FK constraints in migrations, API validation, and UI empty states. "Required" means the dependent object cannot be created/usable without it.

| Object | Scope | Requires (FK / validation) | Citation |
|---|---|---|---|
| `legal_entity` | global (one default) | — | `api/db/migrations/0300:43`; `0301:35` |
| `site` | per client | legal_entity | `0300:52`; `0301:38`; `0304:37` |
| `department` | per site/client | site (implicitly; nullable on records) | `0301:39`; `0302:69` |
| `device` | per site (global serial) | legal_entity, site; `serial` globally unique | `0304:31-37` |
| `person_identifier` (badge) | per device serial / per site | device(`serial`) by `scope_device_serial` | `0304:78`; `punch.ts:282` |
| `import_batch` | per entity / optional site+device | legal_entity; `site_id` nullable; filo_xls requires `device_id` | `0300:41-106` |
| `punch_event` | per import batch, partitioned monthly | `import_batch_id NOT NULL`; `person_id` nullable; `device_serial` must be a registered serial at ingest | `0300:140-147,164`; `import.service.ts:1730-1758` |
| `punch_pair` | per entity / per import | punch events (composite FK, nullable for manual); person/contract nullable | `0300:290-336` |
| `attendance_record` | per (person, contract, entry day) | person, employment_contract, site (all NOT NULL); department/work_package nullable | `0301:32-99` |
| `attendance_adjustment` | per attendance record | attendance_record; reason_code (null only for grace); override optional | `0301:165-182` |
| `review_queue_item` | per entity, subject-keyed | optional site/dept/person/import_batch; `queue_sla` rule for due/escalation/block | `0302:34-133` |
| `overtime_authorization` | per entity / scope ref / department | department NOT NULL; scope_ref typed by kind; `document_key NOT NULL`; `requested_by <> authorised_by` | `0303`; `authorisation.ts:160-211` |
| `device_pull` / `device_alert_rule` / `device_alert` | per device / per entity+site | device; site nullable on alert rule (entity default) | `0304:95-166` |
| `travel_time_matrix` | per unordered site pair | two sites | `0304:183-185` |
| `daily_sheet` | per (department, day) | site, department; `UNIQUE (department_id, sheet_date)` (implied by sync contract) | `0305:31-36`; `sync.ts:538-540` |
| `sync_device_client` / `sync_reference_slice` / `sync_outbox_receipt` | per tablet / per site | site; slice optional dept; receipt FK to record/sheet/queue item | `0305:106-188` |
| `attendance_import_template` (+version, +preview) | system (global) or per entity | version required for confirm; preview FK to stored_object | `0320:11-120` |
| `day_classification` | per attendance_record (unique) | attendance_record, contract, person, activated rule_set | `0400:28-118` |
| `person_day_classification` | per (person, entry day) | person; supersession pair | `0401`; `classification/api.ts:137-171` |
| `midnight_ph_decision` | per day_classification occurrence | day_classification, review_queue_item, reason_code | `0402:29-92` |
| `classification_run` | per scope × period | rule_set | `0402:123-147` |
| `classification_request` | per (entity, scope, period) | classification_run (nullable until run) | `0407:9-47` |
| `accounting_period` | per department × month (payroll) | used by close gate; blocks classification re-runs | `close/support.ts`; `classification-coverage-reader.ts:81-95` |

**Required vs optional configuration:**
- Required before any import: legal entity, a `device` for `biotime_export`/`filo_xls`, an import template (for the T-5 preview path) or a site for csv_upload, and the source file.
- Required before a punch can become a record: a registered device serial (site binding), and a badge mapped to a person via `person_identifier`, and an active `employment_contract` on the entry day (attribution).
- Required before classification: an activated rule set containing `classification_source`, `midnight_ph`, `ot_authorization` and the multiplier kinds; the attendance records; optionally a roster (roster null is a valid classification input).
- Optional: roster/assignment (out-of-roster days are supported), reason codes (needed for manual adjustments/defer/resolve), overtime authorisations (only if the department policy requires them), travel matrix (holes → `not_evaluated`, not clean).

---

## 4. Workflows

### W1 — Import a fingerprint file → punches → records → classification
- Trigger: an operator uploads a file on T-5.
- Prerequisites: active import template (system templates seeded `0320:141-181`); device registered for device formats; site for csv_upload; file.
- Screens in order: T-5 (upload/preview/confirm) → T-5 cleaning report → T-7 (quarantine) or E-4 (badge mapping) → T-1/T-4 (records) → T-7 (midnight/OT) → P-11 (close).
- Key actions: `POST /import-previews` → `POST /import-previews/{id}/confirm` → server runs `ingest` → `clean` → `resolve` → `pair` → `attribute` → `payable` → enqueue classification (`import.service.ts:1960-1991`).
- Output: `import_batch` + `punch_event` + `punch_pair` + `attendance_record` + `classification_request`.
- Approvals/SoD: import is `attendance.import.run` (project/site manager, not supervisor — `matrix.ts:1722-1727`); punch pairing is the supervisor's (`matrix.ts:1713-1717`); adjustments are a different role from capture (`matrix.ts:1704-1709`).
- Downstream consumers: classification, payroll (payable seconds), billing, T-7 queue.
- Exceptional branches: duplicate checksum → existing batch, 200 (`import.service.ts:1682-1687,1857-1858`); unknown device serial → whole batch `failed` (`:1730-1758`); declared-window rejection → warning, not drop (`:140-165`); pipeline failure after ingest commit → batch marked `failed` but punches/pairs kept (`:1992-2021`).
- Verify success: T-5 batch status + cleaning report counts; T-1/T-4 records; coverage callout.

### W2 — Attendance → classification
- Trigger: import (async `classification_request`), an interactive write (synchronous hook), a rule activation, or a manual enqueue/run.
- Prerequisites: an activated rule set with `classification_source` (+ `midnight_ph`, `ot_authorization`); attendance records.
- Screens: T-1/T-4 coverage callout «صنِّف الآن»/«أعد التصنيف»; T-7 for `midnight_ph_choice`/`unauthorised_overtime`; P-11 for the coverage gate.
- Key actions: `POST /classification/run|reclassify`, `POST /classification/requests`, `POST /classification/midnight-ph/{id}/decide`.
- Output: `day_classification`, `person_day_classification`, `classification_run`, queue items.
- SoD: `classification.run.execute` is held by `payroll_accountant`/`project_manager`, not field roles (`matrix.ts:1828-1833`); `classification.midnight_ph.decide` adds `hr` (`matrix.ts:1837-1839`).
- Downstream: payroll prices the buckets; billing lines; T-1/T-4 totals.
- Exceptional branches: no active rule set → coverage `failed` with «لا توجد مجموعة قواعد فعّالة لهذا الشهر» (`classification-coverage-reader.ts:44,253`); ambiguity/no-rule → subject **halted**, prior classification untouched (`runner.ts:835-863,947-952`); unregistered source → halt (`sources/index.ts:44-53`); locked period → `locked_skipped` (`runner.ts:843-847`).
- Verify: T-1/T-4 bucket totals; coverage status complete/partial/none/stale/empty (`coverage.ts:80-88`).

### W3 — Daily capture and sign-off (T-2 online, T-10 offline)
- Trigger: supervisor opens a day's sheet.
- Prerequisites: department + day; a `daily_sheet` row; reason codes; for T-10 a cached reference slice.
- Screens: T-2 (online) or T-10 (offline) → T-11 (replay) → T-9 (print) → C-1 (client portal).
- Key actions: manual entry/adjustment, accept out-of-roster, sign (`POST /daily-sheets/{id}/sign` or a `sheet_sign` outbox command).
- Output: records + a signed `daily_sheet`; offline commands replayed by `POST /sync/outbox`.
- SoD: signing requires `.manage`; `signed_sheet.read` may print but not sign (`daily-sheets.controller.ts:47`).
- Exceptional branches: offline conflict → `sync_conflict` queue item, both versions retained, never last-writer-wins (`sync.ts:563-593`); stale slice → degrade, never refuse (`sync.ts:326-352`).
- Verify: sheet status chips; T-11 receipts (`applied/duplicate/conflict_queued/rejected`).

### W4 — Exception resolution (T-7)
- Trigger: a detector raises a queue item.
- Prerequisites: `queue_sla` rule (due/escalation/block); the underlying data fixable on its own screen.
- Screens: T-7 → the fixing screen (T-6, T-1/T-2/T-8, E-4, A-17, P-4) → T-7 resolve.
- Key actions: assign/defer (date+reason)/escalate/resolve (admissible kind per queue kind).
- SoD: no explicit second-approver gate inside T-7; close-blocking is derived from the rule.
- Downstream: P-11 close (only `unauthorised_overtime` and `negative_rest_gap` block by rule; plus `classification_missing` from live coverage) (`close/support.ts:194-305`; `queue.ts:51-65`).
- Exceptional: closed period → read-only; `negative_net` routes to the payslip (`T07ReviewQueues.tsx:653-665`).
- Verify: rail counts, item status, close blocker list.

### W5 — Month finalisation and what payroll consumes
- Trigger: payroll proposes/closes a department × month (P-11).
- Prerequisites: an `accounting_period`; classification complete (or the gap is waived by override).
- Screens: P-1/P-11 (payroll, out of L3 scope) consume attendance/classification.
- Key actions: `collectBlockers` reads open queue items (resolved `blocks_close`), the **live** 0408 coverage for the department-month, and halted slips (`close/support.ts:194-360`).
- Output: a blocker list; close refused while any blocker stands (unless an approved override waves a single item, `close/support.ts:168-177`).
- SoD: ownership roles from `queue_sla`; classification gate owner defaults to `payroll_accountant` (`coverage-reconcile.ts:27-37`).
- Downstream: payroll prices `day_classification` buckets and `attendance_record.payable_seconds`.
- Exceptional: classification coverage gap raises/repairs a `classification_missing` item (`coverage-reconcile.ts:100-296`); closed months skip reclassification (`classification-coverage-reader.ts:81-95`).
- Verify: P-11 blocker list with owners.

### W6 — Device estate and pulls
- Trigger: scheduled or manual pull; silence alert.
- Prerequisites: registered device bound to a site; credentials for polled devices.
- Screens: A-15 (enrol/edit/retire), T-12 (health/pull), T-5 (device picker).
- Key actions: `POST /devices/{id}/pull` with no client window (`device.ts:322-339`); retire is a status change, never delete (`device.ts:154-173`).
- Exceptional: no credentials → `skipped_no_credentials`, not a successful zero (`device.ts:492-503`); not polled → no silence alert (`device.ts:377-409`).
- Verify: T-12 silence/punch counts/alerts.

---

## 5. Screen relationships

- T-5 —creates data consumed by→ T-1, T-4, T-7, E-4 (`import.service.ts:1960-1991`).
- T-5 —navigates to→ T-15 (`T05ImportConsole.tsx:428`).
- T-5 —navigates to→ T-6 (`T05ImportConsole.tsx:429`).
- T-5 —navigates to→ E-4 with badge/device/returnTo (`T05ImportConsole.tsx:395-406`).
- T-5 —(broken link)→ T-7 via `/attendance/review-queues?item=` (`T05ImportConsole.tsx:384`) — see §6.
- T-13 —navigates to→ T-7 via `/attendance/queues` (`T13RosterMismatch.tsx:125`).
- T-7 —navigates to→ E-4 (`T07ReviewQueues.tsx:605`), T-5 (`:607`), P-4 (`:131-141,659`), A-17 (`queue-payloads/UnauthorisedOvertime.tsx:158`).
- T-7 —reviews/is raised by→ T-5 (quarantine), T-6 (unpaired/orphan), T-1 (person-day alerts), T-13 (roster mismatch).
- T-7 —decides via→ classification midnight/PH (`queue-payloads/MidnightPhChoice.tsx`).
- T-12 —reviews output of→ device pulls (`devices.controller.ts:90-96`).
- T-9 —documents output of→ T-2/T-10 sign-off (`T09SignedSheet.tsx:26-49`).
- T-14 —is alternative/aggregate of→ T-13 (`comparison.controller.ts:58,67`).
- T-1 —creates data consumed by→ T-4, T-8, P-11, B-5.
- T-15 —configures input of→ T-5 (`0320`; `import-template.service.ts:619-664`).
- Classification coverage —reviews→ T-1/T-4 and P-11 via the live 0408 read (`coverage-reconcile.ts:270-305`; `classification-coverage-reader.ts`).
- Cross-domain: A-15/A-20 (devices/travel) feed T-12/T-6/T-7; A-17 (OT authorisations) feeds T-7 and classification; A-8 (holidays) feeds classification `calendar`/`public_holiday`; R-* roster feeds suggestions and classification `roster_comparison`; P-11 consumes attendance+classification.

---

## 6. Navigation gaps / dead ends (document only)

1. **Dead deep-link from T-5 to a review-queue item.** `T05ImportConsole.tsx:384` emits `href={'/attendance/review-queues?item=' + ...}`, but T-7's route is `/attendance/queues` (`screens.ts:131`). `App.tsx:15` routes any unmatched path to `/`, so the operator clicking a quarantined punch's subject is silently redirected to Home instead of the queue item. T-13 uses the correct path (`T13RosterMismatch.tsx:125`).
2. **T-1/T-2/T-3/T-10 are menu-locked to `.manage` while the grid read API is `.read`.** Read-only roles (`hr`, `payroll_accountant`, `internal_auditor`) hold `attendance.attendance_record.read` (`matrix.ts:1681-1686`) but `ScreenGate` refuses the route (`screens.ts:124-125,134`; `ScreenGate.tsx:24-28`). T-4 is gated on `.read` (`screens.ts:127`). There is no read-only month grid for the roles the API admits.
3. **`useUploadImport` (`POST /imports`) is dead in the app.** Only `api/imports.ts:193-204` defines it; T-5 uses `/import-previews` (`T05ImportConsole.tsx:248-249`). The two entry paths exist server-side with different prerequisites (template-based preview vs direct multipart).
4. **T-12's alert-rule editor and «إعلام الآن» buttons do nothing server-side** (`T12DeviceHealth.tsx:139-146,320-321,336,397`), while `PUT /devices/alert-rules` exists (`devices.controller.ts:134-141`). The editable home is A-15, so the workflow relationship is hidden by grouping (T-12 sits under «الميدان والمزامنة», alert rules under A-15 «الأجهزة والدوام»).
5. **T-6's manual pair does not accept a typed check-out in the UI**, although `manualPairSchema` accepts `out_at` (`punch.ts:887-907`) and the contract documents the one-real-event gap (`punch.ts:879-886`). The «one real event» repair is unreachable from the screen.
6. **T-8 has no `GET /attendance/{id}`** — its audit log only shows the last write of the session (`T08Adjustments.tsx:377`; PD-145 note).
7. **T-1's «تصدير» is a toast with no server export** (`T01MonthlyGrid.tsx:849-855`); **T-5's «تنزيل تقرير التنظيف» is a toast** (`T05ImportConsole.tsx:489`).
8. **Offline screens reference each other only in prose.** T-10 says «راجع حالة المزامنة (T-11)» but has no link (`T10OfflineCapture.tsx:494,597`); T-11 has no link back to T-10.
9. **`T15ImportTemplates.tsx` has no top doc comment and no reader-mode control**; `reader_mode` is only a fallback label (`T15ImportTemplates.tsx:205-214`), so the mode that governs parsing for a custom template is set implicitly from `source_kind`.
10. **T-7's `unassigned` count is a total with no filter** (`queue.ts:572-574`; `Totals.unassigned` at `queue.ts:800-803`) — the "nobody owns this" work cannot be isolated.

---

## 7. Doc-vs-code conflicts

| # | Doc / registry claim | Code reality | Citations |
|---|---|---|---|
| C1 | `docs/screens.md:5,18` "82 screens", "81 `PRD.md` §6.7/§9 plus T-14", and its T-list (`:99-112`) ends at **T-14**. | `screens.ts` declares **85** `{ id: ... }` screens and **15** T screens including **T-15** (import templates). | `docs/screens.md:5,18,99-112`; `app/src/nav/screens.ts:123-138`; count 85 via `grep -c "  { id: '"` |
| C2 | `app/src/nav/screens.ts:123` block header says "T — Attendance (**14**)". | The block declares 15 entries. | `app/src/nav/screens.ts:123-138` |
| C3 | `app/src/nav/screens.ts:131` and `docs/phases/phase-3-attendance/gate.md:162` say the T-7 rail is «عشرون نوع طابور» (twenty kinds). | `QUEUE_KINDS` has **29** kinds and the rail is counted across all of them (`queue.ts:764-768`); phase 3 alone ships 15 (`enums.ts:299-315`). | `screens.ts:131`; `packages/contracts/src/attendance/enums.ts:216-249,299-315`; `docs/phases/phase-3-attendance/gate.md:162` |
| C4 | `docs/screens.md:105` lists 17 T-7 kinds. | 29 kinds in the contract. | `docs/screens.md:105`; `enums.ts:216-249` |
| C5 | Branch design doc (`cc38bb3a`, `docs/handoffs/manual-attendance-design.md`) says T-11's «اعتماد المحلي»/«اعتماد الخادم» "mutate local state only". | In this commit they call `POST /review-queue/{id}/resolve` — not local-only. | `T11SyncStatus.tsx:50-54,266-269,625-632`; `git show cc38bb3a --stat` |
| C6 | `docs/screens.md:31` implies T-1 is the tablet surface. | The registry marks T-1 `device: 'dual'` with T-2/T-3 as the touch surfaces; the doc itself later says the tablet surface is T-2/T-3. | `docs/screens.md:24-31,99-100`; `screens.ts:124-125` |
| C7 | `packages/contracts/src/attendance/grid.ts:60-67` notes `hoursString` accepts «11» and «0», so the 1-dp guarantee is "owed" to the grid service. | Server grid service supplies 1-dp strings; the type alone does not enforce it. (Recorded as a known debt, not a live conflict.) | `grid.ts:60-67` |

**Doc-vs-code disagreements resolved in favour of code:** C1–C5 all resolved by reading `screens.ts`, `enums.ts`, the T-11 page and `git show`.

---

## 8. Open questions (the code does not settle)

1. **Manual-attendance programme is absent from this commit.** Branches `issues/manual-attendance`, `issues/manual-attendance-a`, `issues/manual-attendance-b` contain commit `cc38bb3a` («manual-attendance programme design + shared write-scope guard», adding `docs/handoffs/manual-attendance-design.md`, `api/src/operations/attendance/write-scope.ts`, and an identity export). `git merge-base --is-ancestor cc38bb3a HEAD` returns false, so it is **not** in `cc909cb0`. In this commit, manual attendance is whatever already exists: `POST /attendance/manual` (reason optional on create), `PUT /attendance/{id}` (reason required), paste, T-10 replay, the T-6 repair. The programme's proposed MA-1 (one write-admissibility rule), MA-2 (mandatory reason on manual create), MA-3 (new `مصلح` source flag / `manual_completion` pairing method) and MA-4 (T-6 three-shape repair) are **not** implemented here.
2. **Was `GET /attendance/{id}` ever intended?** T-8's doc says it is not implemented (`T08Adjustments.tsx:377`; PD-145).
3. **Does anything schedule `sweepClassificationCoverageGaps()`?** Exported (`coverage-reconcile.ts:304`) but no registration found in `api/src`; the reconciliation runs inside classification `finishRun` (`coverage-reconcile.ts:64-68` comment). Unclear whether a dormant sweep means a department-month can stay ungated until the next run.
4. **Is `classification_missing` guaranteed a `queue_sla` entry in every deployed DB?** PD-542 defaults are code-side (`coverage-reconcile.ts:25-84`); the close gate derives the blocker from live coverage regardless (`close/support.ts:270-305`), but the queue item's owner/due depends on those defaults.
5. **The exact runtime bootstrap of the pg-boss classification worker** is not in this tree (`run.job.ts:71-93`).
6. **`POST /imports` (direct multipart, no preview) vs `/import-previews` path** — which is the supported integration for a non-UI client is not stated; the app uses the preview path only.
7. **T-6 punch repairs produce no attendance record/classification in this commit**; whether the queue item's resolution is expected to trigger attribution is not wired (the branch design addresses this; absent here).
8. **Export actions** on T-1/T-5 are UI-only; no export endpoint exists in the attendance surface.
9. **`person_day_classification` statutory day is hard-coded to 8h** until phase 5 (`runner.ts:157-158`); whether it should resolve from a rule is unresolved in code.
10. **`allowance`/`phAllowance` semantics** are classification outputs consumed by phase 5; no attendance screen displays `ph_allowance` directly (seen only in classification summary buckets).
