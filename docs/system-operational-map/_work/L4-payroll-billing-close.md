# L4 — Payroll, month close, billing/profitability, client portal, reports

Read-only evidence map of the Tajwal codebase at commit `cc909cb0`. Code wins over docs; every
important claim is cited `path:line` (repo-relative). Arabic UI labels are quoted verbatim.

---

## 1. Scope & method

### 1.1 What I read

- Screen registry + routes: `app/src/nav/screens.ts` (all 26 in-scope rows), `app/src/App.tsx:12-14`,
  `app/src/shell/ScreenGate.tsx:20-49`.
- Pages read directly in full: `app/src/pages/payroll/P01CycleDashboard.tsx`,
  `P02PayrollRun.tsx`, `P11Close.tsx`.
- Pages/API/controllers read by focused investigation (parallel read lanes, spot-checked): P-3…P-10,
  P-12, P-13; B-1…B-7; C-1, C-2; RP-1…RP-4 — every page component plus the API client module(s)
  it imports and the API controller/service that serves each route.
- API domain: `api/src/money/payroll/**`, `api/src/money/disbursement/**`,
  `api/src/money/billing/**`, `api/src/surfaces/portals/**`, `api/src/surfaces/reporting/index.ts`,
  `api/src/kernel/audit/**`, `api/src/surfaces/workflow/**` (close/approval subscriptions).
- Cross-cutting: `api/test/authz/matrix.ts`, `api/test/authz/screen-permissions.spec.ts`,
  `api/test/gates/e2/closed-month-controls.spec.ts`, `docs/phases/phase-5-payroll/spec.md`,
  `docs/phases/DECISIONS.md`, `docs/screens.md`, `docs/screens-ar.md`, `docs/PRD.md`, the QA run-01
  verification report and its `E2E-013…016` issue files.
- App API clients: `payroll.ts`, `periods.ts`, `close.ts`, `overrides.ts`, `disbursement.ts`,
  `settlements.ts`, `payments.ts`, `transfers.ts`, `cycles.ts`, `advances.ts`, `leave.ts`, `ss.ts`,
  `billing-lines.ts`, `invoices.ts`, `billing-corrections.ts`, `non-labor.ts`, `profitability.ts`,
  `quotations.ts`, `billing-sheet.ts`, `portal.ts`, `audit.ts`, `query-plumbing.ts`.

### 1.2 Screens covered (26)

| Domain | Screens | Count |
|---|---|---|
| Payroll (P) | P-1 … P-13 | 13 |
| Billing (B) | B-1 … B-7 | 7 |
| Client portal (C) | C-1, C-2 | 2 |
| Reports (RP) | RP-1 … RP-4 | 4 |
| **Total** | | **26** |

Every screen has a real page component under `app/src/pages/` and a registry row; none is a
`seed-data`-only placeholder except the three report screens (RP-1, RP-2, RP-3 — see §2).

### 1.3 Screens I could not fully verify

- **RP-1, RP-2, RP-3** are front-end prototypes with no API: no `reporting.*` client module exists,
  `api/src/surfaces/reporting/index.ts:1` is a single comment ("Phase 8"), and the three
  `reporting.*` permission codes are explicitly listed as unbacked (`api/test/authz/screen-permissions.spec.ts:68-72`)
  and are absent from `matrix.ts` — so no real role can open them through `ScreenGate`
  (`app/src/shell/ScreenGate.tsx:24-31`). What exists is documented below from the page source.
- **P-9 participant list** has no read endpoint; the participants card only populates from the
  `POST …/participants` response in-session (see P-9 entry).
- **B-7 quotations** is not in the approved screen catalog (`docs/screens.md:143-152` lists B-1…B-6;
  `docs/screens-ar.md:142` says "B — الفوترة (6)") yet exists in code and the phase-7 spec.

### 1.4 Explicit answers to the three questions

**Q1 — What must exist before payroll can run?**

A run is `POST /payroll/runs` (`api/src/money/payroll/payroll-run.controller.ts:51-58`, permission
`payroll.run.compute`). `createPayrollRunService().start()` (`api/src/money/payroll/run/service.ts:534-741`)
requires, in order:

1. **A subject that is OPEN.** Either an `accounting_period` whose `status ∈ {open, reopened}`
   (`run/service.ts:143-149`), or a `pay_cycle` (`run/service.ts:157-171`). A month named by
   `(department_id, year_month)` with no row yet is CREATED by the first run as `open` (PD-400,
   `run/service.ts:110-133`). A `proposed` or `closed` period is a 409 `PeriodClosed`
   (`run/service.ts:143-148`; `PeriodClosed` also refused by P-2's start button — `P02PayrollRun.tsx:288-291,572-573`).
2. **An active system rule set.** `resolveRuleSnapshot` needs a `rule_set` with `kind='system'`,
   `status ∈ {active, superseded}`, effective at the month's last day; otherwise
   `NoRuleResolves` (`run/service.ts:174-194`).
3. **Complete live classification coverage** for the run's own contract/period population.
   `classifyAndReadPayrollCoverage` runs the classification runner, then reads coverage and gaps
   (`run/service.ts:222-299`). Any `missing + stale > 0` throws `ClassificationIncomplete` (409) and
   audits a `reject` (`run/service.ts:609-638`, `475-500`). The ONLY way through is
   `input.classification_override` **plus** the separate permission
   `payroll.run.override_classification` (held only by `super_admin`/`project_manager`, denied to the
   accountant — `api/test/authz/matrix.ts:1872-1877`) **plus** a mandatory reason (reason code or
   note; a code with `requires_note` needs a note too) (`run/service.ts:639-692`, `336-380`). The
   override is written as an `override` row + `resolution_trace` and linked on the run
   (`run/service.ts:382-473`). **There is no way to skip the classification gate silently.**
4. **An active person/contract/attendance/roster/rule population** for the month's contracts, read
   by `readPayrollInputs` (`run/inputs.ts:19-32`). A missing/ambiguous rule per subject is a
   per-subject HALT (`negative_net`, `continuity`, `no_rule`, `ambiguous_rule`, `tax_brackets_empty`,
   `roster_exceeds_nominal`, `ss_reservation_pending`, `denominator_inversion`, `ss_pot_missing`,
   `override_unmatched`, `negative_net_suspended` — `P02PayrollRun.tsx:96-160`, `api/src/money/payroll/run/service.ts:931-977`).
5. For settlement and close, explicitly freeze the latest completed **payment** version in P-2
   with a reason. It remains the immutable settlement source while the month is open; complete
   P-12 settlement and P-10 files before P-11 close.

The run is synchronous (rule snapshot + input snapshot + compute inline; progress is polled from
`GET /payroll/runs/{id}`, PD-292 — `app/src/api/payroll.ts:232-257`). Re-entrancy: a re-run after a
`failed`/`halted` run INSERTs a new row with `resumed_from_run_id` and the next sequence; the failed
row is never mutated (PD-374, `run/service.ts:46-52,567-572`).

**Q2 — What locks after close?**

A month is `closed` when `approveClose` runs (`api/src/money/payroll/close/periods.service.ts`):
it snapshots the latest already-frozen `payment` run (`snapshot_run_id`) and sets
`accounting_period.status='closed'`. The separate P-2 freeze happens before settlement and does not
close the month. After close:

- **New payroll runs** are refused: P-2 disables «احتساب الرواتب» with a Callout (`P02PayrollRun.tsx:572-573,581-593`),
  and the server refuses `start()` (`run/service.ts:143-148`).
- **Payslip line edits** are impossible except through overrides, and overrides are refused at
  proposal time when the target run is frozen (`overrides/service.ts:309-342`). Freeze makes
  that run version immutable; the accounting period remains open until P-11 approval. Only
  `apply` used to refuse, E2E-016 moved it up to propose/approve.
- **Attendance inputs**: T-1/T-4 read `locked_days` = every day of a closed month
  (`api/test/gates/e2/closed-month-controls.spec.ts:162-181`; `api/src/operations/attendance/grid/closed-month-days.ts:1-10`).
  Manual entry/adjust/accept-out-of-roster are refused up front with 409 `PeriodClosed` (PD-565,
  `api/src/operations/attendance/grid/manual-entry.service.ts:83`).
- **Review-queue items** of a closed month read `period_closed:true` and refuse resolve/defer/escalate
  with 409 `PeriodClosed` (E2E-014, `closed-month-controls.spec.ts:125-159`;
  `api/src/operations/attendance/queues/queue.service.ts:342`).
- **Contract amend/close** dated inside (or before) a closed month, or that would stop covering its
  days, is refused with 409 `PeriodClosed` (E2E-013, `closed-month-controls.spec.ts:60-123`;
  `api/src/kernel/identity/contract.service.ts:170,865,937,1173`).
- **Import rerun** of a batch whose footprint lands in a closed month is refused whole-batch, and the
  shared `attribute()` backstop refuses any per-pair write into a closed month (PD-565,
  `api/src/operations/attendance/ingestion/import.service.ts:2402`).
- **OT authorisations** `create`/`revoke` refuse a closed month up front (PD-565 / R2-010,
  `docs/phases/DECISIONS.md:857`).
- **Settlement-component (فروقات) writes** for the closed period are refused (`PeriodClosed`,
  `api/src/money/payroll/allowances/components.service.ts:135-145`).
- **A holiday block** touching a month already PAID is locked (`payroll_paid`, PD-482,
  `api/src/operations/rostering/holiday-impact.ts:15-21,166-187`).
- **Disbursement**: a filed instruction can't be re-coordinated; only recall/void frees it
  (`api/src/money/disbursement/instruction.service.ts:258-277,377-393`).

**Q3 — What can still change after close, and through which screen?**

- **فروقات (settlement components) in a LATER period** — the legitimate correction path. It is the
  service's own policy and the QA spec's own words: "After a month closes the path is فروقات, never
  an edit" (`api/test/gates/e2/closed-month-controls.spec.ts:16-17`). Entered on **P-7**; the new line
  is priced into a later payslip (and supersedes/creates settlements via
  `components.service.ts:359-376`). Post-close text on P-2 says the same:
  "للتصحيح بعد الإقفال استخدم بند فروقات (تسوية)، أو أعد فتح الفترة" (`P02PayrollRun.tsx:589`).
- **Reopening the month** — **P-11** «إعادة الفتح» (`payroll.period.reopen`; `periods.service.ts:296-372`).
  It sets `status='reopened'`, increments `reopened_count`, supersedes the month's `settlement` rows
  (`periods.service.ts:333-339`), and writes a `phase_7_correction_event` for billing
  (`periods.service.ts:350-354`). A reason code is mandatory.
- **Contract amendments/close dated AFTER the closed month** are accepted
  (`closed-month-controls.spec.ts:84-92,118-122`).
- **Billing corrections** after an invoice is issued: **B-6** credit note or next-period adjustment
  (`api/src/money/billing/corrections/**`), and **B-2** invoice supersede.
- **Advance recovery / write-off** (P-6) is not period-keyed and can still run; rescheduling a plan
  refuses closed/proposed months (`api/src/money/payroll/advances/service.ts:472-487,908-939`).
- **P-13 internal transfers** apply is refused under a frozen run (`transfers/service.ts:127-150,523-524,582-583`),
  so after close a transfer is not the path.

**Withdraw/close lifecycle (PD-547, superseded by PD-689…691).** A `proposed` month can be withdrawn
with a reason, but P-11 close now also requires the latest payment run frozen in P-2, all positive
slips settled in P-12, and current P-10 files for positive instructions. `approveClose` snapshots
the already-frozen run and does not freeze it (`periods.service.ts`).
`POST /payroll/periods/{id}/withdraw-close` (E2E-009) returns a `proposed` month to
`open`/`reopened` with a mandatory reason (`periods.service.ts:233-294`; route
`api/src/money/payroll/payroll-period.controller.ts:133-144`, permission `payroll.period.propose_close`
**OR** `payroll.period.approve_close`). This is the single mechanism that un-sticks a proposal.

---

## 2. Screen entries

Notation: registry row = `app/src/nav/screens.ts`. Sidebar gate = the screen's `permission` (the API
is the security boundary). Every non-GET from `app/src/api/*` carries an `Idempotency-Key`
(`app/src/api/client.ts`). A foreign-entity or missing id is a 404, never a 403 (PD-191), in every
payroll/disbursement/billing controller.

### P-1 — لوحة الدورة الشهرية (Monthly cycle dashboard)
- Route: `/payroll/cycle-dashboard` · Component: `app/src/pages/payroll/P01CycleDashboard.tsx` · Module/group: payroll / «الدورة والاحتساب» (`screens.ts:141`).
- Permission to open: `payroll.period.read` (`screens.ts:141`). No `alsoPermission`. No writes; read-only.
- Classification: reporting/read-only + navigation hub (operational monthly).
- Purpose: the department × month matrix with close state, blocking counts by kind+owner, SLA
  breaches, and the target-day alert (never a lock).
- Persona: HR/payroll accountant/governing side/auditor (`payroll.period.read` holders:
  super_admin, project_manager, site_manager, department_head, hr, payroll_accountant,
  internal_auditor — `api/test/authz/matrix.ts:1906-1911`).
- Reads: `GET /payroll/periods?site=&from=&to=` via `usePayrollPeriods` (`P01CycleDashboard.tsx:103-110`;
  `app/src/api/payroll.ts:173-200`; controller `api/src/money/payroll/payroll-period.controller.ts:93-100`);
  one `GET /approvals/stats` (`useApprovalStats`, `P01CycleDashboard.tsx:144`); `GET /sites`,
  `GET /departments` for names (`P01CycleDashboard.tsx:92-96`).
- Creates/modifies: none.
- Prerequisites: served matrix; empty state «لا خلايا في هذا النطاق» with hint «…القراءة لا تُنشئ صف
  فترة.» (`P01CycleDashboard.tsx:391-398`). `earliest_year_month` floors the navigable window
  (`P01CycleDashboard.tsx:98-126`).
- Reached from: sidebar; TopBar? (no inbound Link to this path). Natural previous step: none (entry point).
- Leads to: each blocking count links to **T-7** `/attendance/queues?kind=` (`P01CycleDashboard.tsx:80-83,244-255`).
  Drawer names next steps P-2/P-11 (`P01CycleDashboard.tsx:571-575`). No `navigate()` calls.
- Related: P-2, P-11, T-7, A-19.
- Important actions: month-window prev/next (`TESTIDS.p1.prevMonths`/`nextMonths`), site filter,
  «الأقسام المتأخرة» checkbox, row click opens the drawer, blocking links to T-7. Status legend
  always visible (`P01CycleDashboard.tsx:330-337`).
- States: `open` «مفتوح» (tone red), `proposed` «مقترح للإقفال» (amber), `closed` «مقفل» (emerald),
  `reopened` «معاد فتحه» (purple) with hints (`P01CycleDashboard.tsx:61-78`). Alert is `days_late`.
- Doc-vs-code: docs/screens-ar.md:128 titles it «لوحة دورات الرواتب والإغلاق», code «لوحة الدورة الشهرية».
- Open: SLA/blocking-queue cells render «—» (not 0) for a department the stats read did not return
  (`P01CycleDashboard.tsx:144-148,211-233`).

### P-2 — تشغيل الرواتب (Payroll run)
- Route: `/payroll/run` · Component: `app/src/pages/payroll/P02PayrollRun.tsx` · Module/group: payroll / «الدورة والاحتساب» (`screens.ts:142`).
- Permission to open: `payroll.run.compute` (`screens.ts:142`) — the SIDEBAR GATE IS A WRITE PERMISSION.
  API guards: `POST /payroll/runs` and `POST /payroll/runs/{id}/freeze` = `payroll.run.compute`;
  `GET /payroll/runs*`, `GET /payroll/runs/{id}/diff/{b}`, payslip reads = `payroll.run.read` /
  `payroll.payslip.read` (`api/src/money/payroll/payroll-run.controller.ts:51,60,69,78,88,98,107,116,125`).
  Classification override additionally needs `payroll.run.override_classification` (checked in
  `run/service.ts:639-653`; UI gate `P02PayrollRun.tsx:250`).
- Classification: operational (monthly) + exception handling (halt list, classification override,
  negative-net decision).
- Purpose: pick department × month (or a free-date cycle) + version kind, start the run, poll
  progress, read results and the halt list, and record a negative-net decision.
- Persona: payroll accountant + super_admin for compute; read is broader.
- Reads: `GET /payroll/periods` (`P02PayrollRun.tsx:256`), `GET /payroll/runs`, `GET /payroll/runs/{id}`,
  `GET /payroll/runs/{id}/payslips?halted=` (`P02PayrollRun.tsx:292-298`), `GET /pay-cycles`,
  `GET /pay-cycles/{id}/halves` (`P02PayrollRun.tsx:277,295`), `GET /reason-codes?domain=payroll`,
  `GET /persons`, `GET /sites`, `GET /departments`.
- Creates/modifies: `POST /payroll/runs` (`useStartPayrollRun`); overrides via the negative-net
  dialog; P-2 freezes the latest completed payment run through a reasoned confirmation dialog
  (`useFreezePayrollRun`).
- Prerequisites: a period/month + complete classification (else the red callout «تعذّر بدء التشغيل» /
  «لا يمكن احتساب الرواتب: تصنيف أيام الدوام غير مكتمل» with up to 200 gap rows, `P02PayrollRun.tsx:644-687`).
  Override modal «احتساب رغم نقص التصنيف» requires a reason code or a ≥3-char note
  (`P02PayrollRun.tsx:596-642,252-255`). Blocked month shows «الشهر مُقفل …» / «الشهر مقترح للإقفال …»
  (`P02PayrollRun.tsx:581-593`).
- Reached from: P-1 drawer prose; P-11 blocker rows link to `/payroll/run` (`P11Close.tsx:340,728`).
- Leads to: T-7 queue links from halt rows (`P02PayrollRun.tsx:449-463`), «افتح جاهزية التصنيف» →
  `/payroll/close?department=&period=` (`P02PayrollRun.tsx:348-350,662-666`).
- Important actions: «احتساب الرواتب» (start), month control, version-kind control (`تدقيق` audit /
  `ما بعد التدقيق` post_audit / `الصرف` payment — `app/src/api/payroll.ts:96-100`), department×month
  picker incl. free-date cycles, «سجّل القرار» for a negative-net halt, classification override modal.
- States: run statuses `queued/running/completed/failed/halted/frozen` (`PAYROLL_RUN_STATUS_LABEL_AR`);
  slip statuses `computed/halted/approved/settled/held/suspended` (`P02PayrollRun.tsx:82-89`); 11 halt
  reasons with a legend explaining why the system halts rather than estimates (`P02PayrollRun.tsx:96-160`).
- Doc-vs-code: none material.
- Open: P-2's own title row is gated on the compute permission, so a reader without compute cannot see
  the run results page at all (though `payroll.run.read` can read via API); P-3 is the read screen.

### P-3 — مقارنة الإصدارات (Version comparison / diff)
- Route: `/payroll/version-diff` · Component: `app/src/pages/payroll/P03VersionDiff.tsx` · Module/group: payroll / «الدورة والاحتساب» (`screens.ts:143`).
- Permission to open: `payroll.run.read` (`screens.ts:143`). No writes.
- Classification: reporting/read-only.
- Purpose: compare two runs per person per `line_type` with before/after/delta + a closed reason vocabulary.
- Persona: accountant/HR/governing/auditor (`payroll.run.read`, `matrix.ts:1878-1883`).
- Reads: `GET /payroll/runs` (`P03VersionDiff.tsx:74`), `GET /payroll/runs/{a}/diff/{b}`
  (`P03VersionDiff.tsx:86`; hook `app/src/api/payroll.ts:286-299`; controller `payroll-run.controller.ts:88-96`).
- Creates/modifies: none.
- Prerequisites: ≥1 run; empty pickers otherwise. Load errors render red callouts (`P03VersionDiff.tsx:191-200`).
- Reached from: sidebar only (no inbound link).
- Leads to: nothing (no outbound navigation).
- Important actions: two run selects + «السبب» filter; reason labels `تغيير مجموعة قواعد`, `تجاوز
  مسبَّب`, `بند مخالصة`, `إعادة فتح يوم`, `نقل داخلي`, `تغيّر مدخل` (`P03VersionDiff.tsx:32-39`).
- States: `audit`/`post_audit`/`payment` version kinds; delta tone by sign.
- Doc-vs-code: `docs/screens-ar.md:130` «مقارنة نسخ الرواتب (Diff)» vs code «مقارنة الإصدارات»;
  `docs/screens.md:131`, `docs/PRD.md:2191` "Version diff" match.
- Open: service aggregates per `(person, contract, line_type)` (`api/src/money/payroll/run/diff.ts:89-110`),
  not merely per person.

### P-4 — قسيمة الراتب (السلب) (Payslip / the assembly)
- Route: `/payroll/payslip` · Components: `app/src/pages/payroll/P04Payslip.tsx` + `P04/NegativeNetDecision.tsx` + `P04/Overrides.tsx` + `P04/vocab.ts` · Module/group: payroll / «الدورة والاحتساب» (`screens.ts:144`).
- Permission to open: `payroll.payslip.read` (`screens.ts:144`). Write permissions per API guard:
  `payroll.override.read` (`GET /overrides`), `payroll.override.propose` (`GET /overrides/preview`,
  `POST /overrides`), `payroll.override.approve` (`POST /overrides/{id}/approve`),
  `payroll.override.apply` (`POST /overrides/{id}/apply` and `/void`)
  (`api/src/money/payroll/payroll-override.controller.ts:48,57,66,75,87,99`).
- Classification: reporting/read-only + exception handling (override lifecycle, negative-net decision).
- Purpose: person-level «السلب» across sibling contracts and free-date halves, each line with
  «لماذا هذا الرقم؟», print preview, and the override/negative-net decision workflow.
- Persona: readers broad; override propose/apply = payroll_accountant (+super_admin), approve =
  governing side (project_manager, hr, super_admin) (`matrix.ts:1947-1971`).
- Reads: `GET /persons/{id}/payslip?period=&run_id=`, `GET /payslips/{id}`, `GET /payslips/{id}/trace`,
  `GET /persons`, `GET /leave-types`, line overrides list, negative-net decision list
  (`P04Payslip.tsx:267,263,298,299,315`; controller `payroll-run.controller.ts:107-138`).
- Creates/modifies: override propose/approve/apply/void; negative-net decision propose/approve/apply.
  Side effects server-side: apply is the ONLY writer of `payslip_line.is_override`
  (`api/src/money/payroll/overrides/service.ts:1265-1271`), re-derives slip totals, supersedes the
  settlement containing the slip (`overrides/service.ts:352-364`), and for a negative-net decision may
  insert `payroll_negative_net_decision`/`carried`/`suspension`, resolve the queue item, or suspend
  slips with `net=0` (`overrides/service.ts:943-1063`).
- Prerequisites: person+period+slip; empty texts «لا يوجد أشخاص», «لا توجد قسيمة لهذا الشخص في هذه
  الفترة» (`P04Payslip.tsx:350-356,538-540`). A `halted` slip renders a red callout; a locked slip
  («القسيمة مقفلة — لا تعديل») disables «تجاوز»; a historical version is read-only
  (`P04Payslip.tsx:338,419-430,465-486`).
- Reached from: **T-7** deep link `/payroll/payslip?person_id=&period=` (`app/src/pages/attendance/T07ReviewQueues.tsx:140`).
- Leads to: modals only (no outbound navigation).
- Important actions: «معاينة الطباعة» (internal preview, not a financial document — `P04Payslip.tsx:544-576`);
  per-line «تجاوز»; override strip actions «اعتماد»/«تطبيق» (reason required)/«إلغاء» (reason
  required); «سجّل القرار» → NegativeNetDecisionDialog (decisions RC-P08 `ترحيل إلى الشهر التالي`,
  RC-P09 `تتحمله الشركة`, RC-P10 `تعليق موثّق`; note required) (`P04/NegativeNetDecision.tsx:18-34,98-166`).
- States: slip statuses / 11 halt reasons (`P04/vocab.ts:14-36`); lock when `settled` or `locked`;
  `stale` decision warning «القرار السابق لم يعد مطابقاً للصافي الحالي — يلزم قرار جديد»
  (`P04/NegativeNetDecision.tsx:209-220`); closed-month `PeriodClosed` at propose/approve/apply.
- Doc-vs-code: `docs/screens.md:132` promises "remaining advances" on the payslip — the card
  «الصافي وباقي السلف» (`P04Payslip.tsx:218-238`) shows net/gross/deductions and the display-only
  employer SS share but NO remaining-advance figure; advances appear only as `advance_repayment`
  deduction lines (`P04/vocab.ts:96`). Docs say "both SS shares" — code matches and marks the employer
  share «معلوماتي — لا تُخصم من الصافي» (`P04Payslip.tsx:97,185-197`).
- Open: `wireAmount` casts a string to number for `WhyThisNumber` (render projection only,
  `P04Payslip.tsx:63-68`).

### P-5 — طلبات الإجازات والأرصدة (Leave requests & balances)
- Route: `/payroll/leave` · Component: `app/src/pages/payroll/P05Leave.tsx` · Module/group: payroll / «الاستحقاقات» (`screens.ts:145`).
- Permission to open: `payroll.leave.read` (`screens.ts:145`). Writes: `POST /leave-requests` =
  `payroll.leave.request`; `POST /leave-requests/{id}/approve|reject|cancel` = `payroll.leave.decide`;
  evidence upload `POST /persons/{id}/documents` = `identity.document.upload`
  (`api/src/money/payroll/payroll-leave.controller.ts:138,147,158,171,184`; `document.controller.ts:68`).
- Classification: operational (monthly) + approval.
- Purpose: file, review, approve/reject leave; show the applied per-day tier ladder and per-type balances.
- Persona: request = site_manager/department_head/hr; decide = super_admin/project_manager/hr
  (`matrix.ts:2080-2097`).
- Reads: `GET /leave-types`, `GET /leave-balances?person=&as_of=`, `GET /leave-requests?person=&as_of=`,
  `GET /persons/{id}/contracts?as_of=` (`P05Leave.tsx:259-266,134`).
- Creates/modifies: leave request; approve/reject; document upload. Server approval writes one
  `leave_balance` movement with `source:'request'` and stores `tier_applied`
  (`api/src/money/payroll/leave/requests.service.ts:586-598,138-157`).
- Prerequisites: person + live contract; modal «لا يمكن إنشاء طلب» otherwise
  (`P05Leave.tsx:611-615`); empty contract «— لا عقد سارٍ في هذا التاريخ —» (`P05Leave.tsx:177`).
- Reached from: sidebar only.
- Leads to: no outbound navigation; feeds P-4's `leave_pay` lines.
- Important actions: «طلب إجازة جديد», per-row «اعتماد»/«رفض», approval modal with mandatory
  «الشرط الذي تدعمه الوثيقة» (`بلا شرط`/`دخول مستشفى`/`قرار لجنة طبية`) and optional document
  (`P05Leave.tsx:52-56,618-716`).
- States: `requested` «بانتظار الموافقة» → `approved`/`rejected`/`cancelled` (`P05Leave.tsx:37-42`);
  balance-exhausted 409 `LeaveBalanceExhausted`; a beyond-balance request is capped, not refused
  (`requests.service.ts:533-563`).
- Doc-vs-code: `docs/screens-ar.md:132` «طلبات وأرصدة الإجازات» vs code «طلبات الإجازات والأرصدة».
- Open: status filter is client-side (`P05Leave.tsx:283-290`), so the card totals describe the
  unfiltered set; opening balances (`POST /leave-balances/opening`) are not reachable from P-5.

### P-6 — السلف (Advances)
- Route: `/payroll/advances` · Component: `app/src/pages/payroll/P06Advances.tsx` · Module/group: payroll / «الاستحقاقات» (`screens.ts:146`).
- Permission to open: `payroll.advance.read` (`screens.ts:146`). Write permissions (all
  `api/src/money/payroll/payroll-advance.controller.ts`): request `payroll.advance.request` (`:73,82`);
  review `payroll.advance.review` (`:91`); approve/reschedule `payroll.advance.approve` (`:101,138`);
  voucher `payroll.advance.voucher` (`:111`); disburse `payroll.advance.disburse` (`:121`); recovery
  `payroll.advance.recovery` (`:176,186`); write-off `payroll.advance.write_off` (`:196`).
- Classification: operational (monthly) + approval + exception handling.
- Purpose: the whole advance lifecycle + ledger reconciliation + recovery/write-off.
- Persona: request = site_manager/department_head/hr/payroll_accountant; review = accountant;
  approve = super_admin/project_manager/hr; voucher/disburse = accountant; write-off =
  super_admin/project_manager (`matrix.ts:2024-2070`).
- Reads: `GET /advances`, `GET /advances/reconciliation`, `GET /advances/{id}/installments`
  (`P06Advances.tsx:155-156,210`); `GET /persons`, `GET /users`, `GET /lookups/advance-reasons`.
- Creates/modifies (each invalidates `['advances']`): `POST /advance-windows`, `POST /advances`,
  `/review`, `/approve`, `/voucher`, `/disburse`, `/reschedule`, `/recovery`, `/recovery/stage`,
  `/recovery/write-off` (`app/src/api/advances.ts:192-388`). Disburse materialises
  `advance_installment` rows (`advances/service.ts:306-408`).
- Lifecycle (who may do each): window (`payroll.advance.request`) → request (`.request`) → review
  (`.review`, amount adjustable down only) → approve (`.approve`, needs an `approved_amount`) →
  voucher (`.voucher`, non-blank unique `voucher_no`, INV-17) → disburse (`.disburse`, needs voucher) →
  installments/reschedule (`.approve`) → recovery (`.recovery`, ordered stages) → write-off
  (`.write_off`, needs a reason AND a second registered approver distinct from the actor)
  (`advances/service.ts:94-186,188-215,217-252,254-304,306-408,418-591`; `recovery.service.ts:60-218`).
- Prerequisites: persons; for reschedule a disbursed advance with unpaid instalments in open months.
  Empty/edge: «نافذة الطلب مغلقة», reconciliation gap empty state «لا توجد فجوات — كل الاقتطاعات
  مطابقة لسندات», «لا أقساط مجدولة لهذه السلفة» (`P06Advances.tsx:552-605,762`).
- Reached from: sidebar only.
- Leads to: no outbound navigation.
- Important actions: «فتح نافذة», «طلب سلفة جديدة», «مراجعة», «اعتماد», «سند الصرف», «صرف»,
  «الأقساط», «استرجاع», «إعادة جدولة», «شطب السلفة» (`P06Advances.tsx:531,547,427,430,433,436,441,442,746,871`).
- States: `requested`/`under_review`/`approved`/`disbursed`/`completed`/`rejected`/`cancelled`
  (`P06Advances.tsx:59-67`); recovery stages `رُصد → تم التواصل → جُدول الاقتطاع → صُعِّد → إجراء
  قانوني → مغلق` (`P06Advances.tsx:79-86`).
- Doc-vs-code: `docs/screens-ar.md:133` «السلف والأقساط والمطابقة» vs code «السلف».
- Open: status filter client-side (`P06Advances.tsx:164-169`); the request form sends
  `pay_cycle_id/request_window_id/statement_ref` as null (`P06Advances.tsx:286-288`).

### P-7 — التسويات والفروقات (Settlements & فروقات)
- Route: `/payroll/settlements` · Component: `app/src/pages/payroll/P07Settlements.tsx` · Module/group: payroll / «الاستحقاقات» (`screens.ts:147`).
- Permission to open: `payroll.settlement_component.write` (`screens.ts:147`) — the gate equals the
  write permission, deliberately, because the matrix has no `…component.read`
  (`api/src/money/payroll/payroll-component.controller.ts:33-39`). All routes including the list read
  are `payroll.settlement_component.write` (`:39,48,57`).
- Classification: operational (monthly) / exception handling.
- Purpose: create/edit typed ± `settlement_component` lines on a payslip with an A-6 category and a
  target period — the post-close correction path.
- Persona: HR and payroll accountant (`matrix.ts:1996-2001`).
- Reads: `GET /settlement-components?person=&period=`, `GET /persons`, `GET /lookups/settlement-categories`,
  and (while the create form is open) `GET /persons/{id}/payslip` (`P07Settlements.tsx:60-99`).
- Creates/modifies: `POST /settlement-components`, `PUT /settlement-components/{id}`
  (`app/src/api/settlements.ts:102-140`). Server: category must be an A-6 row with a matching sign,
  refuses closed period / frozen run, re-derives slip totals and supersedes affected settlements
  (`allowances/components.service.ts:64-75,135-145,400-424,563,359-376`).
- Prerequisites: person + ≥1 settlement category; «لا قسيمة مُجمَّعة لهذه الفترة — تُحلّ عند الإنشاء»
  (`P07Settlements.tsx:311,334-340`).
- Reached from: sidebar only.
- Leads to: no outbound navigation; feeds P-4/P-12.
- Important actions: «تسوية جديدة», per-row «تعديل», sign segmented «إضافة (+)/خصم (−)», mandatory
  «السبب»; submits «حفظ كمسوّدة»/«حفظ» (`P07Settlements.tsx:261,291-347,349-397`).
- States: local «مسوّدة» until wire; then payable yes/no (`P07Settlements.tsx:220-228`); frozen/closed
  immutable (`components.service.ts:64-75`).
- Doc-vs-code: `docs/screens-ar.md:134` «الفروقات والتسويات المصنَّفة» vs code «التسويات والفروقات».
- Open: the wire list mapper returns no `reason` (`components.service.ts:311-348`), so reason shows «—»
  for wire rows.

### P-8 — تقدير الضمان الاجتماعي (SS assessment)
- Route: `/payroll/social-security` · Component: `app/src/pages/payroll/P08SocialSecurity.tsx` · Module/group: payroll / «الاستحقاقات» (`screens.ts:148`).
- Permission to open: `payroll.ss.read` (`screens.ts:148`). Writes: override `payroll.ss.override`;
  acknowledge-warning `payroll.ss.acknowledge_warning`; wage bounds `payroll.ss.manage_bounds`
  (`api/src/money/payroll/payroll-ss.controller.ts:63,77,91,100`).
- Classification: review + exception handling + setup (wage bounds).
- Purpose: per-person/month SS assessment (distinct days across statements, coverage basis, pot,
  both shares, pot-vs-actual warning) + acknowledge/override.
- Persona: read = many; override/ack = super_admin/hr/accountant; wage bounds = super_admin only
  (`matrix.ts:2106-2129`).
- Reads: `GET /ss-assessments?period=&site=&warning=`, `GET /sites`, `GET /lookups/ss-reasons`,
  `GET /traces/{id}`, `GET /ss-wage-bounds` (`P08SocialSecurity.tsx:60-63,79,432`).
- Creates/modifies: `POST /ss-assessments/{person}/{month}/override` (proposes through the phase-0
  override service; the run honours it only after a DIFFERENT actor approves —
  `assessment.service.ts:785-816`); `POST …/acknowledge-warning` (mandatory reason; refuses a no-warning
  row — `assessment.service.ts:824-891`); `PUT /ss-wage-bounds` (`source:'P-8 manual'`, `confirmed:false`).
- Prerequisites: a period (default `currentPeriod()`); empty «لا تقديرات لهذه الفترة»
  (`P08SocialSecurity.tsx:302`).
- Reached from: sidebar only.
- Leads to: drawers/modals only.
- Important actions: «إقرار التنبيه» (only when `pot_warning !== 'none'`), «تجاوز», «لماذا هذا الرقم؟»,
  «حدود الأجر» (`P08SocialSecurity.tsx:212-254,307-422`).
- States: `SS_POT_WARNINGS` `none`/`pot_below_actual`/`pot_above_actual`/`pot_above_ceiling`
  (`P08SocialSecurity.tsx:47-52`); a missing `posting_payslip_id` renders «محجوز».
- Doc-vs-code: `docs/screens-ar.md:135` «وعاء الضمان الاجتماعي» vs code «تقدير الضمان الاجتماعي»;
  docs say "overrides" but code adds the explicit acknowledge-warning flow.
- Open: «حدود الأجر» / `GET /ss-wage-bounds` need `payroll.ss.manage_bounds` (super_admin only); a
  non-admin reader who clicks gets a 403 with no UI pre-check.

### P-9 — دورة التواريخ الحرة (Free-date cycle)
- Route: `/payroll/free-date-cycle` · Component: `app/src/pages/payroll/P09FreeDateCycle.tsx` · Module/group: payroll / «الصرف والإقفال» (`screens.ts:149`).
- Permission to open: `payroll.cycle.read` (`screens.ts:149`). Writes: create/update/participants/
  close-by-decision = `payroll.cycle.manage` (`api/src/money/payroll/pay-cycle.controller.ts:53,62,72,82`).
- Classification: setup + operational (monthly halves).
- Purpose: declare a free-date cycle (start, end mode, standard hours, pay-model rule, advance batch,
  work packages), add population with routing/rate/memo, read halves and window-breach alerts, close
  by decision.
- Persona: manage = super_admin/project_manager/payroll_accountant; read is broader
  (`matrix.ts:2150-2161`).
- Reads: `GET /work-packages`, `GET /persons`, `GET /persons/{id}/contracts?as_of=`, `GET /pay-cycles`,
  `GET /pay-cycles/{id}/halves`, `GET /review-queue?kind=cycle_window_breach` (`P09FreeDateCycle.tsx:111-148`).
- Creates/modifies: `POST /pay-cycles`, `PUT /pay-cycles/{id}`, `POST /pay-cycles/{id}/participants`,
  `POST /pay-cycles/{id}/close-by-decision` (`app/src/api/cycles.ts:118-196`). A personal rate without
  a source document is accepted and flagged `rate_without_document` (BR-18) rather than refused
  (`cycles/service.ts:547-552`).
- Prerequisites: persons/work packages. Empty: «لا توجد حزم معلنة لهذه الجهة.», «— لا دفعة سلف
  مرتبطة —», KPI «لم تُعَلن دورة بعد» (`P09FreeDateCycle.tsx:423,532,384`).
- Reached from: sidebar only.
- Leads to: names P-12 in prose only (`P09FreeDateCycle.tsx:458`).
- Important actions: «إغلاق بقرار», «إنشاء الدورة»/«تحديث الدورة», «إضافة المشارك»
  (`P09FreeDateCycle.tsx:280-287,475`).
- States: status open/closed; end mode `planned_editable`/`open_closed_by_decision`; a closed cycle is
  immutable for update/participants (`cycles/service.ts:406-412,478-484`).
- Doc-vs-code: `docs/screens-ar.md:136` «دورات التواريخ الحرة (شت داون)» vs code «دورة التواريخ الحرة».
- Open: no participants GET — the participants card only fills from the POST response and KPI shows 0
  for an existing cycle (`P09FreeDateCycle.tsx:255-259,381`).

### P-10 — الصرف وتعليمات الدفع (Disbursement & payment instructions)
- Route: `/payroll/disbursement` · Component: `app/src/pages/payroll/P10Disbursement.tsx` · Module/group: payroll / «الصرف والإقفال» (`screens.ts:150`).
- Permission to open: `disbursement.instruction.read` (`screens.ts:150`). Writes (all
  `api/src/money/disbursement/disbursement.controller.ts`): hold `disbursement.instruction.hold` (`:164`),
  release `.release` (`:176`), channel-data `.channel_data.write` (`:187`), generate/export/void
  `.file.generate` (`:90,110,154`), transmit `.file.transmit` (`:128`), recall `.file.recall` (`:137`).
- Classification: operational (monthly) + exception handling + reporting.
- Purpose: per-channel payment instructions; complete channel coordinates, hold («موقف») / release,
  generate → export → transmit → recall/void a payment file; the exclusion equation is shown explicitly.
- Persona: accountant (generate/transmit/void), HR (hold/release/channel-data); release must be a
  DIFFERENT actor than the holder (`api/src/money/disbursement/instruction.service.ts:52,323-332`).
- Reads: `GET /payments/scopes`, `GET /payments?scope=&channel=&status=`, `GET /payments/held`,
  `GET /reason-codes?domain=payroll` (`P10Disbursement.tsx:133-144`).
- Creates/modifies: hold inserts a `suspense_balance` + sets `status='موقف'` (`instruction.service.ts:279-306`);
  release clears the balance (`:310-359`); channel-data PUT re-derives status (`:362-419`);
  generate writes bytes + `payment_file` (`file.service.ts:109-178`); transmit (`:257-279`); recall
  moves instructions back to «موقف» with a recall suspense (`:281-329`); void frees instructions
  (`:331-381`). The file query reads only `status='normal' AND payment_file_id IS NULL` — held money
  is excluded by construction (INV-13, `file.service.ts:385-404`).
- Prerequisites: settled settlements (P-12) create instructions; a person without a disbursement
  profile gets a `cash` instruction with empty coordinates, listed `incomplete`
  (`instruction.service.ts:121-175`). Empty: «لا تعليمات موقوفة في هذا النطاق», «لا تعليمات على قناة …».
- Reached from: sidebar; TopBar «عمليات».
- Leads to: no outbound navigation.
- Important actions: «بيانات القناة», «إيقاف الصرف» (holds the first row — see open), «حجز»/«رفع الحجز»,
  «تصدير ملف الدفع», «تصدير (تنزيل)», «إرسال», «استدعاء», «إلغاء الملف» (`P10Disbursement.tsx:349-394,625-696`).
- States: instruction statuses `incomplete/normal/موقف/موقف_للمخالصة/تمت_المخالصة/transferred_على_راتبه`
  (`packages/contracts/src/payroll/enums.ts:345-361`); file `generated/transmitted/recalled/voided`;
  suspense sources `hold/recall/opening_*`.
- Doc-vs-code: `docs/screens-ar.md:137` «الصرف والمبالغ المحجوزة» vs code «الصرف وتعليمات الدفع»;
  void is absent from the spec's endpoint table but implemented (`file.service.ts:331-343`).
- Open: «إيقاف الصرف» targets `holdRow ?? currentRows[0]` — the first instruction, not all rows
  (`P10Disbursement.tsx:202-213`); the held card's «رفع الحجز» only renders when the held list is empty
  (`:592-596`); the in-session generated-file state is lost on reload (`:131,638`).

### P-11 — إقفال الفترة (Period close)
- Route: `/payroll/close` · Component: `app/src/pages/payroll/P11Close.tsx` · Module/group: payroll / «الصرف والإقفال» (`screens.ts:151`).
- Permission to open: `payroll.period.read` (`screens.ts:151`). Write permissions per API guard
  (`api/src/money/payroll/payroll-period.controller.ts`): propose `payroll.period.propose_close` (`:102`),
  approve `.approve_close` (`:115`), withdraw-close `.propose_close` OR `.approve_close` (`:133`),
  reopen `.reopen` (`:146`), override-blocker `.override_blocker` (`:175`).
  Reads: `payroll.period.read` for matrix, close-blockers, and audit; `payroll.settings.*` not used here.
- Classification: approval + exception handling + reporting.
- Purpose: two-step close per department × month (propose → approve), blocking items by kind+owner,
  classification readiness, the frozen payment snapshot, reopen with reason, override a blocker, and
  the period's audit timeline.
- Persona (SoD): proposer = payroll_accountant ONLY; approver = governing side (super_admin,
  project_manager, hr), NEVER payroll_accountant (`matrix.ts:1916-1931`). The service ALSO blocks a
  delegate of the proposer (`periods.service.ts:188-193`, `effectiveIdentities`). Blocking override
  and reopen = super_admin/project_manager (`matrix.ts:1925-1934`).
- Reads: `GET /payroll/periods`, `GET /payroll/periods/{id}/close-blockers` (`payroll.period.read`),
  `GET /payroll/runs?period=`, `GET /audit?entity_type=accounting_period`, `GET /close-policies`,
  `GET /roles`, `GET /auth/me`, `GET /classification/coverage`, `GET /classification/requests`
  (`P11Close.tsx:185-228`).
- Creates/modifies: `POST …/propose-close`, `POST …/approve-close`, `POST …/withdraw-close`,
  `POST …/reopen`, `POST …/override-blocker`. Approve snapshots the already-frozen payment run
  only after P-12 settlements and P-10 files are ready; it never freezes the run again. Reopen supersedes the month's `settlement` rows and writes a
  `phase_7_correction_event` (`periods.service.ts:333-357`). Every decision writes an `audit_event`
  and an `approval_action(subject_kind='accounting_period')`, and notifies the department's stations
  (`api/src/surfaces/workflow/subscriptions/close.ts:139-237`).
- Prerequisites: an `accounting_period` row; no unresolved `blocks_close` blockers; the latest payment
  run frozen; all positive slips settled and all positive instructions covered by current P-10 files;
  classification coverage live. The API returns a state and counts, and refuses either close step
  until every prerequisite is ready.
  (`api/src/money/payroll/close/support.ts:194-375`). The close-policy role gate is a `before_propose`/
  `before_approve` hook — a department with no configured policy falls back to the matrix split
  (`close.ts:112-132`; `P11Close.tsx:238-246`).
- Reached from: P-2's «افتح جاهزية التصنيف» deep link with `?department=&period=`; P-1 drawer prose.
- Leads to: blocker rows → `/attendance/queues?kind=…` or `/payroll/run`; classification link to itself.
- Important actions: «اقتراح الإقفال», «اعتماد الإقفال», «سحب الاقتراح», «إعادة الفتح», per-blocker
  «تجاوز» (disabled with «مقفل» badge without `payroll.period.override_blocker`), with mandatory
  reason on the override/withdraw/reopen dialogs (`P11Close.tsx:756-761,738-747,419-423,449-451,482-490`).
  Check-list rows: blocking items count, payment-run readiness, target-day lateness, two-station chain
  (`P11Close.tsx:553-593`).
- States: `open`/`proposed`/`closed`/`reopened` (`P11Close.tsx:84-96`); a closed month shows the slate
  bar «مقفل. لا تعديل مباشر — أي تصحيح يمر عبر فروقات أو إعادة فتح مسبَّبة.» (`P11Close.tsx:529-535`).
- Doc-vs-code (PD-547, superseded by PD-689…691): the earlier completed-payment-run requirement is
  stricter now: the latest payment run must be frozen and fully settled/disbursement-ready. Successful
  close specs seed a frozen run; the dedicated lane test covers the full flow.
- Open: P-11 renders two blocker panels (the matrix's by-kind list and the dedicated `close-blockers`
  read) plus a `BlockingItems` 409 panel — three overlapping renderings of the same data
  (`P11Close.tsx:669-753`).

### P-12 — تجميع التسوية (Settlement assembly)
- Route: `/payroll/settlement-assembly` · Component: `app/src/pages/payroll/P12SettlementAssembly.tsx` · Module/group: payroll / «الصرف والإقفال» (`screens.ts:152`).
- Permission to open: `payroll.settlement.read` (`screens.ts:152`). Writes: assemble =
  `payroll.settlement.assemble` (`api/src/money/disbursement/disbursement.controller.ts:61`); settle =
  `payroll.settlement.settle` (`:79`). Bootstrap reads need `identity.person.read`,
  `payroll.payslip.read`, `payroll.cycle.read`.
- Classification: operational (monthly) + review + approval (the settle act).
- Purpose: assemble a person's slips (free-date halves + sibling contracts) into ONE `settlement`, then
  apply `TRUNC(net,2)` exactly once and mint ONE payment instruction.
- Persona: payroll_accountant/super_admin; HR/auditor may read but a 403 on the actions.
- Reads: `GET /persons`, `GET /persons/{id}/payslip?period=`, `GET /pay-cycles`, `GET /pay-cycles/{id}/halves`.
- Creates/modifies: `POST /settlements` (`{pay_cycle_id|period, person_id}`) with `net_payable` NULL
  (PD-398) and status `assembled` (`api/src/money/disbursement/settlement.service.ts:71-158`);
  `POST /settlements/{id}/settle` — the module's ONLY `truncate` call (`settlement.service.ts:45-51,201-202`),
  opens the `tajwal.settle_write` GUC, writes `net_payable`, calls instruction create, marks slips
  `settled` (`:166-229`). Negative net → `NegativeNet` (`:193-200`).
- Prerequisites: computed/approved slips in the period/cycle. States: settlement
  `assembled`/`settled`/`superseded`; empty «— لا يُصرف قبل الاعتماد —» (`P12SettlementAssembly.tsx:282-295`).
- Reached from: sidebar only.
- Leads to: no outbound navigation; the instruction then appears on P-10.
- Important actions: «تجميع قسائم الشخص», «اعتماد تعليمة الصرف»; callout «P-12 ≠ P-7»; «القطع الواحد»
  card showing «عدد مرات تطبيق القطع على هذه التسوية: 1» (`P12SettlementAssembly.tsx:221-319,232-235,278-305`).
- Doc-vs-code: `docs/screens-ar.md:139` «تجميع المخالصة» vs code «تجميع التسوية»; the phase-5 spec
  promises a "preview" endpoint that does not exist — the page assembles directly and shows the
  assembled slip as "preview" (`P12SettlementAssembly.tsx:53-73`).
- Open: `assemble` and `settle` share the same roles (no maker/checker between them); all settlement
  state is in-session React state, so a reload loses it (`P12SettlementAssembly.tsx:131-132`).

### P-13 — التحويلات الداخلية (Internal transfers)
- Route: `/payroll/transfers` · Component: `app/src/pages/payroll/P13Transfers.tsx` · Module/group: payroll / «الصرف والإقفال» (`screens.ts:153`).
- Permission to open: `payroll.transfer.write` (`screens.ts:153`) — the list read is gated by the write
  code because there is no `payroll.transfer.read` (`api/src/money/payroll/payroll-transfer.controller.ts:34-40`).
  Preview/create/void = `payroll.transfer.write` (`:48,57,75`); APPLY = `payroll.transfer.apply`
  (sensitive) (`:66`). Roles: write = super_admin/hr/accountant; apply = super_admin/accountant (HR
  denied) (`matrix.ts:2002-2015`).
- Classification: operational (monthly) + exception handling.
- Purpose: record an explicit move of hours («نقل», between departments) or amount («على راتبه»,
  cycle→monthly) from a source slip to a target slip, with preview of both deltas, decider, reason.
- Persona: HR/accountant draft; accountant/super_admin apply.
- Reads: `GET /internal-transfers?person=&period=`, `GET /payslips/{id}` (`app/src/api/transfers.ts:81-100`;
  `P13Transfers.tsx:112-113`).
- Creates/modifies: `POST /internal-transfers/preview` (read-only), `POST /internal-transfers` (draft),
  `POST …/{id}/apply` (zeroes the source's moved lines, writes `transfer_out`/`transfer_in`, re-derives
  both slips, supersedes settlements, and for «على راتبه» sets the cycle instruction
  `transferred_على_راتبه`), `POST …/{id}/void` (reverses, never deletes — INV-10)
  (`api/src/money/payroll/transfers/service.ts:374-668,709-793`).
- Prerequisites: both source and target slips must already exist; a frozen run blocks apply (409
  `PeriodClosed`, `transfers/service.ts:127-150,523-524,582-583`).
- Reached from: sidebar only.
- Leads to: no outbound navigation; P-12 re-assembly after a supersede.
- Important actions: «تحويل جديد», dialog «تحويل داخلي جديد» (kind segmented «نقل — ساعات بين أقسام» /
  «على راتبه — دورة إلى الراتب الشهري»; source/target slip ids; hours; reason), row «تطبيق», row
  «إلغاء» with a ≥3-char reason; drawer «أثر الحركة على الطرفين» (`P13Transfers.tsx:249-276,377-450,452-482`).
- States: `draft`/`applied`/`void`; source line `transferred`.
- Doc-vs-code: `docs/screens.md:141` / `docs/PRD.md:2201` say "hours OR amount"; the P-13 form has NO
  amount field and always sends `hours_seconds` (default 8) (`P13Transfers.tsx:127-136,391-398`), so the
  backend amount branch (`transfers/service.ts:256-265`) is unreachable from the screen.
- Open: the period filter is a no-op (`onChange={() => undefined}`, `P13Transfers.tsx:263-267`); the
  list hook never receives person/period; `previewMutation.error` is not shown, so a preview failure
  silently stops the chained create (`P13Transfers.tsx:167`).

### B-1 — بنود الفوترة (Billing lines)
- Route: `/billing/lines` · Component: `app/src/pages/billing/B01BillingLines.tsx` · Module/group: billing / «الفوترة» (`screens.ts:156`).
- Permission to open: `billing.billing_line.read` (`screens.ts:156`). Writes: start run
  `billing.run.start` (`api/src/money/billing/run/controller.ts:50`), set billable
  `billing.billing_line.set_billable` (`:98`), title override `.override_title` (`:108`, no UI).
- Classification: operational (monthly) + exception handling (billable toggle).
- Purpose: the `billing_line` register produced by a billing run, priced at sale rates, with the
  billable flag and cost-charged department; it is also where the run is launched.
- Persona: billing/commercial clerk (read + set billable), commercial owner (run).
- Reads: `GET /billing/lines?contract=&period=&hour_class=&status=&billable=`, `GET /billing/lines/{id}`,
  `GET /billing/runs/{id}` (polled 500 ms until terminal), `GET /reason-codes?domain=billing`
  (`app/src/api/billing-lines.ts:59-171`).
- Creates/modifies: `POST /billing/runs` produces `billing_line` rows (draft/held), a `billing_run`, a
  trace, `billing_no_rate` queue items, and after commit runs correction detection
  (`api/src/money/billing/run/service.ts:2010-2032,2336-2407`). `PUT /billing/lines/{id}/billable`
  takes the contract-period advisory lock (`run/lock.ts:8-17`), permits only draft/held
  `source_kind='attendance'` lines, refuses a held line (409) or an invoiced/void line
  (`UseCorrection`), and writes an override (`run/line-service.ts:298-377`).
- Prerequisites / **BILLING GATE (PD-543)**: a run refuses with `ClassificationIncomplete` (409) when
  the run's own approved in-scope records are missing/stale — «لا يمكن تشغيل الفوترة قبل اكتمال تصنيف
  سجلات الحضور» (`packages/contracts/src/errors.ts:663-688`; gate `api/src/money/billing/run/classification-gate.ts:12-36,150-152`).
  **There is no override permission** ("nothing may be invoiced from a day whose hours were never
  classified", `classification-gate.ts:33-35`; no `billing.*` override code in `matrix.ts`). B-1
  renders the refusal as a red callout with missing/stale counts and up to the first gaps
  (`B01BillingLines.tsx:376-395`).
- Reached from: sidebar; no inbound link.
- Leads to: no outbound link (natural next step B-2, unreachable by link).
- Important actions: «تشغيل الفوترة», filters, «قابل للفوترة» toggle with mandatory reason,
  «لماذا هذا الرقم؟» trace (`B01BillingLines.tsx:279-326,401-430`).
- States: line `draft`/`held`/`invoiced`/`void` with 5 hold reasons; run
  `queued/running/completed/failed/void`.
- Doc-vs-code: `docs/screens-ar.md:146` «قيود وسطور الفوترة» vs code «بنود الفوترة».
- Open: title-override route has no UI control.

### B-2 — بنّاء الفواتير (Invoice builder)
- Route: `/billing/invoice-builder` · Component: `app/src/pages/billing/B02InvoiceBuilder.tsx` · Module/group: billing / «الفوترة» (`screens.ts:157`).
- Permission to open: `billing.invoice.manage` (`screens.ts:157`). API guards
  (`api/src/money/billing/invoices/controller.ts`): preview/create/list/get/regenerate/cancel = `manage`
  (`:38,49,59,80,91,112`); issue = `billing.invoice.issue` (`:101`); supersede/approve/reject =
  `billing.invoice.supersede` (`:123,134,145`). The client-approval override permission
  `billing.invoice.issue_without_client_approval` (`matrix.ts:470`) has no UI.
- Classification: operational (monthly) + review/approval (issue) + exception handling (supersede).
- Purpose: aggregate a contract/work-package/period's `billing_line` source rows by title/class,
  preview subtotals/tax/grand total and blockers, create a draft, issue it with a number, and run the
  supersede request/approve flow.
- Persona: billing accountant (manage/create/cancel), billing approver (issue), commercial owner
  (supersede request; a second user approves).
- Reads: `POST /invoices/preview`, `GET /invoices?contract=&package=&period=`,
  `GET /invoice-templates?contract=`, `GET /credit-notes?invoice=`, `GET /reason-codes?domain=billing`.
- Creates/modifies: `POST /invoices` (draft + lines; claims waiting next-period corrections), `/regenerate`,
  `/issue` (assigns `INV-YYYY-NNNN`, freezes `issued_snapshot`, marks source lines `invoiced`, records
  `client_approval_ref`), `/cancel`, `/supersede` (+ approve/reject). Issue refuses
  `HeldLines`/`OpenQueueItems`/`ClientApprovalOutstanding`; only client approval is overridable
  (`invoices/service.ts:1933-1966`). A stale draft → 409 `draft_stale` (`invoices/service.ts:984-992`).
- Prerequisites: contract in force; `billing_invoice_basis='computed'`; no live issued invoice for the
  scope (else period locks with a Link to B-6) (`B02InvoiceBuilder.tsx:359-362`).
- Reached from: sidebar only.
- Leads to: `Link to="/billing/credit-notes"` (`B02InvoiceBuilder.tsx:361`).
- Important actions: «احتساب», «إصدار الفاتورة», «إلغاء المسوّدة» (reason required), «طلب استبدال
  الفاتورة» (reason required), «اعتماد الطلب»/«رفض الطلب» (preparer blocked) (`B02InvoiceBuilder.tsx:349-482`).
- States: invoice draft/issued/credited/superseded/cancelled; supersede credit-note
  pending_second_approval/issued/void.
- Doc-vs-code: `docs/screens-ar.md:147` «منشئ الفواتير والمطالبات» vs code «بنّاء الفواتير».
- Open: PD-543 is NOT re-expressed as a B-2 blocker — B-2 trusts the run-produced lines.

### B-3 — كتالوج البنود غير العمالية (Non-labor catalog)
- Route: `/billing/non-labor` · Component: `app/src/pages/billing/B03NonLabor.tsx` · Module/group: billing / «الفوترة» (`screens.ts:158`).
- Permission to open: `billing.non_labor_item.manage` (`screens.ts:158`) — every route including GETs
  uses the same write code (`api/src/money/billing/non-labor/non-labor.controller.ts:40-96`).
- Classification: setup + master/reference data + operational usage recording.
- Purpose: per-contract non-labor catalog (dated rates) + record usage that writes a `billing_line`
  of `source_kind='non_labor'`.
- Persona: billing clerk / contract administrator.
- Reads: `GET /non-labor-items?contract=`, `GET /non-labor-usage?period=`, `GET /lookups/non-labor-kinds`.
- Creates/modifies: `POST/PUT /non-labor-items` (dated versions; a past-dated item cannot be edited
  in place — 409 `DatedRowStarted`, `non-labor.service.ts:89-97,417`); `POST /non-labor-usage`
  (requires an in-force item + work package; inserts `non_labor_usage` + a draft `billing_line`).
- Prerequisites: contract; kinds lookup; work packages for usage. Empty states at
  `B03NonLabor.tsx:297,323`.
- Reached from: sidebar only.
- Leads to: no outbound link.
- Important actions: «بند جديد», «تسجيل استخدام» (`B03NonLabor.tsx:253-255,306-313`).
- States: item active/retired; usage recorded/voided.
- Doc-vs-code: docs describe the catalog only; code adds per-period usage (phase-7 spec
  `docs/phases/phase-7-billing/spec.md:474`).
- Open: retire and void-usage routes have no UI hooks.

### B-4 — الربحية (Profitability)
- Route: `/billing/profitability` · Component: `app/src/pages/billing/B04Profitability.tsx` · Module/group: billing / **«التحليل»** (`screens.ts:159`).
- Permission to open: `billing.profitability.read` (`screens.ts:159`). Writes: `POST /profitability/compute`
  = `billing.profitability.compute`; coverage tab `GET /coverage-commitment` = `billing.coverage.read`
  (`api/src/money/billing/profitability/controller.ts:30,39,48`).
- Classification: reporting/read-only + a recompute write.
- Purpose: revenue vs same-workers payroll cost per scope/period, KPIs, charts, drill-down
  (special-month gap, roster variance, coverage gap, unbilled cost) + a coverage-commitment tab.
- Persona: commercial/finance analyst (read), billing manager (compute).
- Reads: `GET /profitability?scope_kind=&scope_ref=&from=&to=`, `GET /coverage-commitment?contract=&period=`
  (fanned per month, max 12) (`app/src/api/profitability.ts:57-131`). Revenue from issued/credited/
  superseded invoice lines + issued credit-note lines; labour cost from **completed/frozen** payroll runs
  only (`api/src/money/payroll/profitability.reads.ts:65`); non-labor cost from
  `non_labor_usage × cost_rate`.
- Creates/modifies: `POST /profitability/compute` writes `profitability_snapshot` +
  `coverage_commitment_snapshot` rows, traces, SSE progress (`profitability/service.ts:2340-2408`).
  Window limit 36 months → 422.
- Prerequisites: a scope; coverage tab requires `scope_kind='commercial_contract'` and ≤12 months.
- Reached from: sidebar; **TopBar** link `الربحية` (`app/src/shell/TopBar.tsx:29`).
- Leads to: no outbound link.
- Important actions: «إعادة الاحتساب»; tabs «الربحية»/«التزام التغطية»; scope/range controls
  (`B04Profitability.tsx:448-482`).
- States: one snapshot per scope-month (latest by `computed_at`); coverage `declared_seconds=null` →
  «غير محدد». No payroll run in a period contributes 0 cost silently (`payslip-line.reads.ts:165-167`).
- Doc-vs-code: `docs/screens-ar.md:149` «لوحة تحليل الربحية» vs code «الربحية»; PRD declares two
  variance lines, code/spec add `coverage_gap` + `unbilled_cost` (`profitability/service.ts:2330-2335`).
- Open: the coverage tab is not UI-gated on `billing.coverage.read`.

### B-5 — كشف الفوترة حسب مصدر التصنيف (Billing sheet by classification source)
- Route: `/billing/sheet` · Component: `app/src/pages/billing/B05BillingSheet.tsx` · Module/group: billing / «الفوترة» (`screens.ts:160`).
- Permission to open: `billing.billing_sheet.read` (`screens.ts:160`). Both sheet routes guarded by it
  (`api/src/money/billing/run/controller.ts:65,74`). The A-10 deep link needs `rules.rule.update`
  (`B05BillingSheet.tsx:151`).
- Classification: reporting/read-only.
- Purpose: for a contract+month, the classification source(s) and parameters, a 3-hour-class × day grid
  per employee, and the consolidation of signed daily sheets with the signed-vs-computed difference.
- Persona: billing/attendance analyst.
- Reads: `GET /billing/sheet/source`, `GET /billing/sheet?contract=&period=`, `GET /daily-sheets?…`
  (`app/src/api/billing-sheet.ts:13-50`; `B05BillingSheet.tsx:154`). The grid reads `billing_line`
  (`source_kind='attendance'`), not `billing_classification` (spec conflict below).
- Creates/modifies: none.
- Prerequisites: contract with classifications/lines. Empty: «لم تُصنَّف أيام هذه الفترة بعد»,
  «لا توجد ساعات مصنّفة لهذه الفترة», «لا توجد كشوف موقّعة لهذه الفترة بعد` (`B05BillingSheet.tsx:55,258,276`).
- Reached from: sidebar only.
- Leads to: A-10 `/admin/rule-editor?set=&rule=` (`B05BillingSheet.tsx:81-88`).
- Important actions: contract picker, month picker, per-employee pager, source deep-link.
- States: three hour classes/day; held badge «معلّق»; signed-sheet statuses
  `supervisor_signed|client_signed|locked`.
- Doc-vs-code: rename — docs «AMCO-style» / «كشف فوترة نموذج AMCO» (`docs/screens.md:151`,
  `docs/screens-ar.md:150`, `docs/PRD.md:2211`) vs code/spec «كشف الفوترة حسب مصدر التصنيف»
  (`B05BillingSheet.tsx:309`, `docs/phases/phase-7-billing/spec.md:433`); the 0.6 h defect callout is
  replaced by a generic signed-vs-computed difference (`B05BillingSheet.tsx:279-283`).
- Open: none material.

### B-6 — الإشعارات الدائنة وتعديل الفواتير (Credit notes & invoice revisions)
- Route: `/billing/credit-notes` · Component: `app/src/pages/billing/B06CreditNotes.tsx` · Module/group: billing / «الفوترة» (`screens.ts:161`).
- Permission to open: `billing.credit_note.manage` (`screens.ts:161`). API guards
  (`api/src/money/billing/corrections/controller.ts`): corrections read `billing.correction.read` (`:26`);
  choose `.correction.choose` (`:35`); create credit note `.credit_note.manage` (`:45`); approve/issue
  `.credit_note.approve` (`:56,66`); void `.credit_note.manage` (`:76`); list `.credit_note.manage` (`:86`).
- Classification: exception handling + approval + operational (monthly).
- Purpose: post-issuance corrections; route a `client_choice` to credit note or next-period
  adjustment; create a manual credit note from an eligible invoiced line; approve (second user) /
  issue / void; show the resulting document.
- Persona: billing accountant (create/void), billing approver (approve/issue, must differ from
  preparer), commercial owner (choose correction policy).
- Reads: `GET /billing/corrections`, `GET /credit-notes`, `GET /invoices?limit=500`,
  `GET /billing/lines?limit=500`, `GET /billing/lines?invoice=`, `GET /reason-codes?domain=billing`.
- Creates/modifies: `POST /billing/corrections/{id}/choose`; `POST /invoices/{invoiceId}/credit-notes`
  (writes correction + negative adjustment line + credit-note line + override/exception-ledger entry);
  `POST /credit-notes/{id}/approve` (422 `SecondApproverRequired` if preparer = approver —
  `credit-note.service.ts:422-428`); `/issue`; `/void`. `routeCorrection` (`corrections/detector.ts:1093-1164`)
  is the automatic post-issuance path: draft invoice → adjust the draft; else policy `credit_note` →
  create and link a correction credit note; else `next_period_adjustment` → the next period's draft;
  a non-draft `client_choice` parks `awaiting_choice` + a queue item.
- Prerequisites: an issued invoice + an eligible `invoiced` original line; empty states at
  `B06CreditNotes.tsx:298,370,414`.
- Reached from: B-2's locked-period callout `Link`.
- Leads to: `Link to="/billing/invoice-builder"` on supersede notes (`B06CreditNotes.tsx:347`).
- Important actions: «بدء تصحيح جديد», correction route buttons «إشعار دائن»/«تسوية الفترة التالية»,
  credit-note «اعتماد»/«إصدار»/«إلغاء» (`B06CreditNotes.tsx:275,251-258,329-358`).
- States: correction `detected/awaiting_choice/routed/applied/void`; credit note
  `draft/pending_second_approval/approved/issued/void`.
- Doc-vs-code: none material.
- Open: the create wizard sends only `billing_line_id`; quantity overrides are unreachable
  (`B06CreditNotes.tsx:207`).

### B-7 — عروض الأسعار (Quotations)
- Route: `/billing/quotations` · Component: `app/src/pages/billing/B07Quotations.tsx` · Module/group: billing / «الفوترة» (`screens.ts:162`).
- Permission to open: `billing.quotation.view` (`screens.ts:162`). Writes
  (`api/src/money/billing/quotations/controller.ts`): create/update/send/reject/supersede =
  `billing.quotation.manage` (`:48,63,73,85,97`); accept preview/accept = `billing.quotation.accept` (`:109,118`).
- Classification: operational + approval (accept writes the contract's price list).
- Purpose: list quotations; draft editor (lines by kind, title+grade or person); send/reject/supersede;
  accept with a price-list preview before confirming.
- Persona: commercial/sales (manage), commercial owner/approver (accept).
- Reads: `GET /quotations?client=&status=`, `GET /quotations/{id}`, clients, billing job titles/grades,
  persons, contracts.
- Creates/modifies: `POST /quotations` (draft), `PUT` (drafts only), `/send` (assigns `QUO-YYYY-NNNN`),
  `/reject`, `/supersede`, `/accept/preview`, `/accept` (requires «دليل التوقيع» and «اسم ممثل العميل»,
  clones/applies the price list, points the contract at it). With no contract in force → 409
  «لا يمكن قبول العرض قبل إنشاء العقد التجاري في A-1» (`quotations/service.ts:197-210`).
- Prerequisites: client; a contract in force for accept. Editor locks after send («العرض مقفل بعد
  إرساله», `B07Quotations.tsx:251-255`); empty list «لا توجد عروض بهذه الحالة» (`:586`).
- Reached from: sidebar only.
- Leads to: no outbound link.
- Important actions: «عرض سعر جديد», line buttons «إضافة بند مسمى ودرجة»/«إضافة بند شخص», row
  «إرسال»/«قبول»/«رفض»/«استبدال», accept modal «تأكيد القبول» (`B07Quotations.tsx:563,299-300,523-552,601-645`).
- States: `draft/sent/accepted/rejected/expired/superseded`; `expired` has no service transition.
- Doc-vs-code: B-7 is absent from `docs/screens.md` (ends at B-6), `docs/screens-ar.md` («B … (6)»)
  and `docs/PRD.md` §6; it exists only in code and the phase-7 spec.
- Open: the UI only ever returns `amend_contract` for `contract_action`; no create-contract path.

### C-1 — بوابة العميل — الكشف اليومي (Client portal — daily sheet)
- Route: `/portal/client-daily` · Component: `app/src/pages/portal/C01ClientDaily.tsx` · Module/group: portal / «بوابة العميل» (`screens.ts:165`).
- Permission to open: `portals.client.view` (`screens.ts:165`). API guards
  (`api/src/surfaces/portals/client-portal.controller.ts:45,58,67` = view). Writes:
  approve one `POST /approvals/{station}/act` = `workflow.approval.act` OR `portals.client.act`;
  reject `POST /approvals/{subjectKind}/{subjectRef}/reject` = `workflow.approval.reject` OR
  `portals.client.act`; batch `POST /approvals/{station}/batch` = `workflow.approval.batch` OR
  `portals.client.batch`; history = `workflow.approval.read` OR `portals.client.view`
  (`api/src/surfaces/workflow/approval.controller.ts:269,280,291,303`). Reason vocabulary read =
  `audit.reason_code.read` OR `portals.client.act` (`reason-code.controller.ts:67`).
- Classification: operational (daily) + approval, EXTERNAL REALM.
- Purpose: an external client rep reviews one department/day, approves rows individually, rejects a
  row with a reason, and bulk-approves "all except flagged" with the count on the button.
- Persona: `external_client_rep` (view+act+batch); `external_client_admin` read-only
  (`matrix.ts:2358-2379`); staff roles denied by the realm prefix (`api/src/kernel/iam/index.ts:244-248`).
- Reads: `GET /portal/client/departments`, `GET /portal/client/sheets/daily?department_id=&date=`,
  `GET /reason-codes?domain=workflow`, `GET /approvals/attendance_record/{ref}/history`
  (`app/src/api/portal.ts:68-192`). Scoping is `client_id` from `external_user_link` PLUS a live
  `data_scope` row; a foreign department is a 403 and audited (`portal-scope.ts:41-81`;
  `client-portal.service.ts:138-145`).
- Creates/modifies: a client `act` writes one `approval_action` and updates `client_approval.state`
  (`approval.service.ts:632-710`); a reject writes an `approval_action` with the reason, sets
  `state='rejected'`, and notifies the creator/supervisor pool (`approval.service.ts:843-889`); a
  batch writes `approval_batch` + N `approval_action` + `state='approved'` + a notification
  (`batch.service.ts:339-441`). It never moves `attendance_record.current_station_id`.
- Prerequisites: a row with no `client_approval` item shows «لم يصل بعد» with no controls
  (`C01ClientDaily.tsx:208-212`); `client_approval_enabled=false` shows «كشف للقراءة فقط» and disables
  everything (`:309-313`).
- Reached from: sidebar / Home catalog.
- Leads to: no outbound navigation.
- Important actions: «اعتماد <N> يوم-شخص؛ <M> مؤشَّرة تبقى للمراجعة», per-row «اعتماد الصف» /
  «رفض — يتطلب سبباً», batch modal «تأكيد اعتماد الدفعة» (mandatory reason), reject modal «رفض صف»
  (mandatory reason code; note if `requires_note`), history drawer (`C01ClientDaily.tsx:253-442`).
- States: `client_approval.state` `pending/approved/rejected/reopened/not_required`; record status
  `captured/in_chain/approved/reopened`.
- Doc-vs-code: docs match (`docs/screens.md:158`); docs do NOT describe the `client_approval:null` or
  read-only cases the code implements.
- Open: the portal never writes a `station_view_receipt`, so a department-day over
  `workflow_setting.batch_view_threshold` (default 200) is refused `409 ExceptionsNotViewed` with no
  way to create the receipt on this screen (`client-portal.service.ts:216-219`; `batch.service.ts:156-165,319-325`);
  a dual client station keeps the batch button enabled but the server refuses 409 (`batch.service.ts:268`).

### C-2 — بوابة العميل — الكشف الشهري (Client portal — monthly sheet)
- Route: `/portal/client-monthly` · Component: `app/src/pages/portal/C02ClientMonthly.tsx` · Module/group: portal / «بوابة العميل» (`screens.ts:166`).
- Permission to open: `portals.client.view` (`screens.ts:166`); same write guards as C-1.
- Classification: operational (monthly) + approval, EXTERNAL REALM.
- Purpose: same wire as C-1 over a month, grouped client-side into a person × day grid.
- Reads: `GET /portal/client/departments`, `GET /portal/client/sheets/monthly`,
  `GET /reason-codes?domain=workflow` (`C02ClientMonthly.tsx:90-107`). Same `client_id` + `data_scope`
  scoping. No history query (no drawer).
- Creates/modifies: same three routes as C-1; a single row action targets `g.rows[0]` (the earliest
  day of that person's month) — one worker-day per POST (`C02ClientMonthly.tsx:44-50,216-239`).
- Prerequisites: same as C-1; empty «لا توجد بيانات» (`C02ClientMonthly.tsx:323`).
- Reached from: sidebar / Home catalog.
- Leads to: nothing.
- Important actions: identical labels to C-1 except the reject title «رفض يوم» (`C02ClientMonthly.tsx:329-402`).
- States: identical.
- Doc-vs-code: `docs/screens-ar.md:158` says the monthly sheet is approved «قبل الفوترة» ("before
  billing") — the code has NO billing gate/linkage on C-2, and server-side the client track never
  gates payroll (`api/db/migrations/0602_attendance_workflow_columns.sql:47-58`).
- Open: an employee-month is approved day-by-day while the batch button approves the whole
  department-month — two granularities coexist (`C02ClientMonthly.tsx:44-50,132-150`).

### RP-1 — مصمّم التقارير (Report designer)
- Route: `/reports/designer` · Component: `app/src/pages/portal/RP1ReportDesigner.tsx` · Module/group: portal / «التقارير» (`screens.ts:169`).
- Permission to open: `reporting.report_definition.manage` (`screens.ts:169`) — INVENTED/UNBACKED
  (`api/test/authz/screen-permissions.spec.ts:68-72`; absent from `matrix.ts`). No API route exists
  (`api/src/surfaces/reporting/index.ts:1`). `ScreenGate` locks it once a session resolves.
- Classification: reporting/read-only prototype (no persistence).
- Purpose: semantic fields + Layer-1 filter groups + grouping + totals with row counts.
- Persona: none realisable.
- Reads: seed only — `EMPLOYEES, PAYSLIPS, BILLING_LINES, ASSIGNMENTS, PATTERNS, siteById, clientById`
  (`RP1ReportDesigner.tsx:15,40-75`).
- Creates/modifies: none persisted; «حفظ كقالب» pushes local state and flashes (`RP1ReportDesigner.tsx:304-315`).
- Prerequisites: none server-side; preview empty «لا صفوف مطابقة»; group-empty hint; totals filtered
  warning naming the 42,368 JOD incident (`RP1ReportDesigner.tsx:502-506,563-569`).
- Reached from: sidebar; TopBar «تقارير» (`app/src/shell/TopBar.tsx:25`); Home.
- Leads to: none; the save flash's claim the template is available in RP-2 is cosmetic (independent seed).
- Important actions: «إعادة ضبط», «حفظ كقالب» (`RP1ReportDesigner.tsx:352-353,595-610`), tabs.
- States: none.
- Doc-vs-code: `docs/screens-ar.md:161` «مصمم التقارير المخصص» vs code «مصمّم التقارير»; PRD promises a
  server semantic layer + exports that do not exist.
- Open: the whole screen is a prototype (see §1.3).

### RP-2 — مشغّل التقارير والتصدير (Report runner & exports)
- Route: `/reports/runner` · Component: `app/src/pages/portal/RP2ReportRunner.tsx` · Module/group: portal / «التقارير» (`screens.ts:170`).
- Permission to open: `reporting.report.run` (`screens.ts:170`) — INVENTED/UNBACKED
  (`screen-permissions.spec.ts:71`; not in `matrix.ts`). No API route.
- Classification: reporting/read-only prototype.
- Purpose: run one of 8 catalog templates, "export" Excel/PDF, manage recurring schedules.
- Reads: seed only; live API only for name resolvers (`RP2ReportRunner.tsx:15-22`).
- Creates/modifies: local state only; export only flashes «تم تصدير … إلى Excel/PDF» with no file and
  no request (`RP2ReportRunner.tsx:166-169`). No job entity, no async status.
- Prerequisites: results empty «لم يُشغَّل هذا القالب بعد في هذه الجلسة» (`RP2ReportRunner.tsx:253-258`).
- Reached from: sidebar; TopBar «تقارير» → «مشغّل التقارير» (`TopBar.tsx:26`).
- Leads to: none.
- Important actions: «تشغيل», «تصدير Excel», «تصدير PDF», «جدولة جديدة» (in-system notification only)
  (`RP2ReportRunner.tsx:236-240,291-293,353`).
- States: literal strings `نجاح`/`فشل جزئي`; schedule `active`/`lastOutcome`.
- Doc-vs-code: `docs/PRD.md:2015` promises server-rendered RTL Excel/PDF; code produces none.
- Open: prototype (see §1.3).

### RP-3 — سجل الاستثناءات والتجاوزات (Exceptions & overrides ledger)
- Route: `/reports/exceptions` · Component: `app/src/pages/portal/RP3Exceptions.tsx` · Module/group: portal / «التقارير» (`screens.ts:171`).
- Permission to open: `reporting.exception.read` (`screens.ts:171`) — INVENTED/UNBACKED
  (`screen-permissions.spec.ts:70`; not in `matrix.ts`). No API route.
- Classification: review / exception handling prototype.
- Purpose: one ledger of every deviation with actor/reason/before/applied/delta, plus a chase list.
- Reads: seed only (`EMPLOYEES, SITES, REASON_CODES, USERS, SETTLEMENTS, ADVANCES, SS_ASSESSMENTS`),
  including 150 deterministic synthetic rows (`RP3Exceptions.tsx:14,39-103`). The real tables
  (`override`, `exception_ledger_entry`, `billing_correction`) exist but are NOT queried.
- Creates/modifies: local only.
- Reached from: sidebar; TopBar «تقارير» → «سجل الاستثناءات» (`TopBar.tsx:27`).
- Leads to: none.
- Important actions: filters, «توثيق السبب» modal (`RP3Exceptions.tsx:174,261-280`).
- States (screen-local): `معتمد/بانتظار مراجعة/مرفوض`; kinds `تسوية رواتب/سلفة غير موثقة/تجاوز وعاء
  ضمان/تجاوز يدوي`. The real state machine it models is `override.status ∈ proposed/approved/applied/
  rejected/void` (`api/src/kernel/audit/index.ts:121`).
- Doc-vs-code: `docs/screens-ar.md:163` «سجل الاستثناءات والتعديلات» vs code «سجل الاستثناءات
  والتجاوزات»; PRD lists the ledger among shipped reports and requires migrated historical deviations
  to appear — the screen reads none of those tables.
- Open: prototype (see §1.3).

### RP-4 — مستكشف سجل التدقيق (Audit explorer)
- Route: `/reports/audit` · Component: `app/src/pages/portal/RP4AuditExplorer.tsx` · Module/group: portal / «التقارير» (`screens.ts:172`).
- Permission to open: `audit.audit_event.read` (`screens.ts:172`) — REAL and in the matrix: super_admin,
  project_manager, payroll_accountant, internal_auditor (`matrix.ts:808-813`). Reads: `GET /audit`
  (`api/src/kernel/audit/audit.controller.ts:18`), `GET /rule-sets` = `rules.rule_set.read`
  (`api/src/kernel/rules/rule-set.controller.ts:74-75`). No writes.
- Classification: reporting/read-only audit review.
- Purpose: pick an entity instance and read its append-only audit timeline with before/after diffs,
  actor, action and reason.
- Reads (live): `GET /audit?entity_type=&entity_id=&actor_id=&from=&to=&page=&limit=`
  (`app/src/api/audit.ts:82-112`), `GET /rule-sets`. Five of six entity pickers still come from seed
  (`RP4AuditExplorer.tsx:13,48-55`).
- Creates/modifies: none.
- Prerequisites: empty «لا أحداث ضمن نطاق التصفية الحالي»; no-selection «اختر سجلاً ثم حدثاً من
  الخط الزمني» (`RP4AuditExplorer.tsx:274-290`).
- Reached from: sidebar; TopBar «تقارير» → «مستكشف التدقيق» (`TopBar.tsx:28`).
- Leads to: none (timeline entries select an event, not links).
- Important actions: entity-type buttons, search, filters «الفاعل»/«نوع الإجراء»/«من»/«إلى», timeline
  click, pager (`RP4AuditExplorer.tsx:230-270`).
- States: `AUDIT_ACTION_LABEL_AR`; append-only.
- Doc-vs-code: `docs/screens-ar.md:164` promises «عنوان الـ IP»; the code's `AuditEventRow` omits `ip`
  even though the server returns it (`app/src/api/audit.ts:23-36`; `api/src/kernel/audit/index.ts:383`).
- Open: «يوم دوام»→`attendance_day` and «قسيمة»→`payslip` entity types are not in
  `AUDIT_ENTITY_TYPES` (`packages/contracts/src/audit.ts:92-139`) and read empty; actor filter is seed
  ids, not `GET /users`.

### Screen-like routes / modals / sub-pages NOT in `screens.ts`
- `app/src/pages/payroll/P04/` subfolder: `NegativeNetDecision.tsx` (`NegativeNetDecisionDialog` shared
  by P-2 and P-4 with `mode:'p2'|'p4'`; `NegativeNetDecisionPanel` P-4 only), `Overrides.tsx`
  (`OverrideStrip`, `OverrideModal`, `VoidOverrideModal`), `vocab.ts` (display vocabulary).
- P-2/P-11 classification override modal; P-4 print-preview modal; P-5 new-request + approval modals;
  P-6 window/request/review/voucher/installments/recovery modals; P-7 create/edit modals; P-8
  acknowledge/override drawers + trace + wage-bounds modals; P-9 add-participant modal; B-1 billable
  modal; B-2 issue/cancel/supersede modals; B-3 item/usage modals; B-4 —; B-6 wizard + void modal;
  B-7 quotation editor + accept preview + supersede modals; C-1/C-2 batch/reject/history drawers.
- No additional route paths exist beyond the 26 registry rows; `hideFromNav` is used only by E-2.
- TopBar «تقارير» links RP-1..RP-4 unconditionally including the three locked/unbacked ones
  (`app/src/shell/TopBar.tsx:24-30`).

---

## 3. Entity dependency chains in this domain

Scope legend: global | per client | per commercial contract | per site | per department | per employee
| per month. Required vs optional noted.

**Payroll spine**
- `rule_set` (kind `system`, effective) — global/per legal entity; REQUIRED before any run
  (`run/service.ts:174-194`).
- `accounting_period` (department × month) — per department, per month; created on first run if absent
  (PD-400); status `open|proposed|closed|reopened`.
- `payroll_run` — per period/cycle × version kind × sequence; REQUIRED for payslips and close.
- `payslip` — per contract × run; `payslip_line` per component.
- Override chain: `override` (subject JSONB) → `payslip_line.is_override` on apply; `exception_ledger_entry`
  written by the trigger on `applied`/`void` (PD-356).
- Negative net: `payroll_negative_net_decision` / `payroll_carried_negative_net` /
  `payroll_negative_net_suspension` (`overrides/service.ts:943-1063`).
- Settlement chain: `settlement` (person × cycle/period; `net_payable` NULL until settled) REQUIRES
  payslips (`settlement.service.ts:94-109`); `payment_instruction` REQUIRES `net_payable`
  (`instruction.service.ts:121-175`); `suspense_balance` on hold/recall; `payment_file` per scope × channel.
- Billing spine: `billing_line` REQUIRES a completed/frozen payroll run for its payroll-derived
  components (rest/holiday) else contributes 0 (`api/src/money/payroll/payslip-line.reads.ts:51-71,165-167`);
  `invoice` REQUIRES eligible `billing_line` rows (`invoices/service.ts:479-554`);
  `credit_note` REQUIRES an issued invoice + an invoiced original line; `profitability_snapshot`
  REQUIRES issued invoices and completed/frozen runs.
- Attendance → classification: `day_classification` coverage is REQUIRED before a payroll run or a
  billing run (PD-542/PD-543); the billing gate reads `classification_coverage_gaps` directly.
- Holiday: `holiday` block (A-8) feeds `holiday_allowance` (template `holiday-allowance.ts:9-67`);
  a block in a PAID month is locked (`holiday-impact.ts:15-21`).

Required vs optional: `billing_invoice_basis='computed'` is required for B-2 (`invoices/service.ts:1187-1207`);
a `person_disbursement_profile` is effectively required for a complete instruction (else `cash`/`incomplete`);
a `close_policy` row is optional (shipped default falls back to the matrix split, `close.ts:112-132`).

---

## 4. Workflows in this domain

### WF-1 Payroll monthly cycle (the core flow)
- Trigger: a month is open; attendance approved and classified.
- Prerequisites: open period; active rule set; complete classification (or guarded override).
- Screens in order: **P-1** (matrix: open + blockers) → **P-2** (run audit → results → resolves halts,
  possibly overrides, records negative-net decisions) → re-run post_audit → payment version →
  **P-3** (compare versions) → **P-4** (per-person payslip review; overrides) → **P-7** (فروقات) →
  **P-12** (assemble + settle) → **P-10** (disbursement) → **P-11** (close).
- Key actions: start run (compute), record negative-net decision, propose/approve close.
- Approvals/SoD: run compute = accountant; negative-net/line-override propose+apply = accountant,
  approve = governing side (a DIFFERENT actor, §7.3); close propose = accountant ONLY, approve =
  governing side and NEVER the accountant (`matrix.ts:1916-1931`); release of a held payment = a
  different actor (`instruction.service.ts:323-332`).
- Output: payslips, settlements, one payment instruction per settlement, a frozen payment run.
- Downstream consumers: billing (`billing_line` reads completed/frozen runs), profitability, RP-3/RP-4.
- Exceptional branches: classification-incomplete refusal + guarded override; halted slips; rerun after
  fail/halt (new row); negative net decision (carry / employer-bears / documented suspension).
- Verify success: P-2 run status `completed`; P-11 status badge; P-10 instruction status; P-4 slip status.

### WF-2 Month close (incl. withdraw) — PD-547 / E2E-009, superseded by PD-689…691
- Trigger: latest payment run frozen, settlements settled, and current P-10 files ready.
- Prerequisites: no unresolved `blocks_close` blockers; disbursement-ready workflow; close-policy role.
- Screens: **P-2** freeze → **P-12** settle → **P-10** generate files → **P-11** propose → optionally withdraw → approve.
- Key actions: `propose-close`, `approve-close` (snapshots the already-frozen payment run),
  `withdraw-close`, `reopen`.
- SoD: approver ≠ proposer and not a delegate of the proposer (`periods.service.ts:188-193`); route
  permissions + close-policy role check.
- Output: `status='closed'`, the same frozen run as `snapshot_run_id`, `approval_action` row, `close_state_change` notification.
- Downstream: all post-close locks (§1.4 Q2); billing may proceed.
- Exceptional branch: a proposed month with a halted run is un-closeable — withdraw it, fix, rerun.
- Verify: P-11 status badge; P-11 «النسخة المجمَّدة عند الإقفال» card; P-11 audit timeline.

### WF-3 Billing monthly cycle (PD-543 gate)
- Trigger: month classified; run billing.
- Prerequisites: complete classification coverage (NO override); completed/frozen payroll run for
  payroll-derived components.
- Screens: **B-1** run → **B-2** preview/create/issue → **B-4** profitability; corrections via **B-6**;
  **B-5** for the sheet/source view.
- Key actions: «تشغيل الفوترة», set billable, build invoice, issue (number), record non-labor usage.
- Approvals/SoD: invoice issue is a distinct permission from manage; client approval may gate issue
  with a sensitive override; credit-note approve must differ from the preparer.
- Output: `billing_line` rows, issued invoices, price lists (from accepted quotations), snapshots.
- Exceptional branch: classification incomplete → red callout, no override; held/no-rate lines; a
  post-issue correction routed to credit note or next period.
- Verify: B-1 run counts, B-2 issued badge, B-4 snapshot KPIs.

### WF-4 Client portal approval (external realm)
- Trigger: an internal chain station completes and the next station is `client_rep`.
- Prerequisites: an opened `client_approval`; `client_approval_enabled`; in-scope department.
- Screens: **C-1** (daily) / **C-2** (monthly).
- Key actions: approve one, reject with reason, bulk approve except flagged.
- Output: `approval_action` rows + `client_approval` state; notifications.
- Downstream: billing's client-approval gate may block invoice issue; payroll NEVER reads
  `client_approval` (`0602_attendance_workflow_columns.sql:47-58`).
- Exceptional: no item «لم يصل بعد»; read-only sheet; over-threshold batch `ExceptionsNotViewed` (see
  C-1 open points).
- Verify: row badges, history drawer (C-1 only).

### WF-5 Advances lifecycle (P-6)
- Trigger: an open request window.
- Prerequisites: person; window open (`payroll.advance.request`).
- Screens: **P-6** (request → review → approve → voucher → disburse → installments/reschedule);
  recovery/write-off; feeds P-4 `advance_repayment` lines.
- SoD: the five step permissions are held by different role sets (see P-6); write-off additionally
  requires a second distinct approver (`recovery.service.ts:142-218`).

### WF-6 Internal transfers (P-13) and settlement supersede
- Trigger: hours/amount must move between payroll objects before settlement.
- Prerequisites: both slips exist.
- Screens: **P-13** preview → create → apply (sensitive) → void. Applying supersedes any settlement
  containing either slip (`transfers/support.ts:351-377`), which then requires **P-12** re-assembly.

---

## 5. Screen relationships

- `P-1 --navigates to--> T-7` for each blocking kind (`P01CycleDashboard.tsx:244-255`).
- `P-1 --reviews status of--> P-2, P-11` (drawer next steps, `P01CycleDashboard.tsx:571-575`).
- `P-2 --creates data consumed by--> P-3, P-4, P-12` (runs → diffs/payslips/settlements).
- `P-2 --navigates to--> T-7` per halt row (`P02PayrollRun.tsx:449-463`), and to
  `/payroll/close?department=&period=` for classification readiness (`P02PayrollRun.tsx:348-350`).
- `P-2 --shares modal with--> P-4` (NegativeNetDecisionDialog, `P02PayrollRun.tsx:825-834`).
- `T-7 --navigates to--> P-4` via `/payroll/payslip?person_id=&period=` (`T07ReviewQueues.tsx:140`).
- `P-4 --reviews output of--> P-2`; `P-7 --creates lines consumed by--> P-4, P-12`.
- `P-6 --feeds--> P-4` (`advance_repayment` deduction lines).
- `P-8 --produces lines consumed by--> P-4` (`ss_employee` / `ss_employer_display`).
- `P-9 --declares cycles consumed by--> P-2, P-12`.
- `P-12 --creates data consumed by--> P-10` (payment instruction).
- `P-13 --supersedes--> P-12` (settlements), `P-13 --alternative/exception of--> P-7` (explicit move vs a typed settlement component).
- `P-2 --freezes--> latest payment run`; P-12 creates payment instructions for P-10; P-10 readiness
  gates P-11; P-11 snapshots the already-frozen run. P-11 blocker rows navigate to T-7 or P-2.
- `B-1 --creates data consumed by--> B-2, B-4, B-5, B-6` (lines).
- `B-2 --navigates to--> B-6` (`B02InvoiceBuilder.tsx:361`); `B-6 --navigates to--> B-2` (`B06CreditNotes.tsx:347`).
- `B-6 --alternative/exception of--> B-2` (post-issue correction vs direct edit).
- `B-7 --accept writes price list consumed by--> B-2`.
- `C-1 --alternative of--> C-2` (same wire, day vs month).
- `C-1/C-2 --approvals consumed by--> B-2` via the billing client-approval gate
  (`invoice-client-approval.ts:22-113`).
- `RP-4 --reviews audit trail of--> P-4, P-11, B-2, C-1/C-2` (approval/override/audit events).
- `P-7 --consumed by--> RP-3` conceptually; RP-3 actually reads seed (no edge in code).

---

## 6. Navigation gaps / dead ends (document only)

- **P-2 is gated on a write permission.** To open «تشغيل الرواتب» the session must hold
  `payroll.run.compute` (`screens.ts:142`); a role with only `payroll.run.read` (e.g. `internal_auditor`,
  `hr`) cannot reach the run screen despite the API allowing the reads. P-3 is the read-only diff screen.
- **B-1 → B-2 has no link.** The run callout shows counts but no route to the invoice builder
  (`B01BillingLines.tsx:328-332`); the operator leaves via the sidebar.
- **P-3, P-5, P-6, P-7, P-8, P-9, P-12, P-13 have no inbound or outbound `navigate()`/`Link`** in
  `app/src` — they are sidebar-only leaves; a reviewer must leave the flow to find them.
- **B-4 is in the sidebar group «التحليل», not «الفوترة»** (`screens.ts:159`), hiding its place in the
  billing flow; TopBar links it directly (`TopBar.tsx:29`).
- **RP-1/RP-2/RP-3 are unreachable for every real role** (unbacked codes, `ScreenGate` fails closed)
  yet TopBar links them unconditionally (`TopBar.tsx:24-30`), which will show a «مقفل» screen.
- **P-11 renders the same blocker data three ways** — the matrix by-kind list, a dedicated
  `close-blockers` list, and a `BlockingItems` 409 panel — with slightly different labels
  (`P11Close.tsx:669-753`).
- **P-12's settlement state is in-session only**; there is no read-back of a persisted settlement, so
  reloading loses the view even though `GET /settlements/{id}` exists (`app/src/api/disbursement.ts:101-114`).
- **P-10's generated-file row disappears on reload** (local state only; no `GET /payments/files/{id}`),
  and «إيقاف الصرف» holds only the first row (`P10Disbursement.tsx:131,202-213,638`).
- **P-13's period selector is a dead control** (`P13Transfers.tsx:263-267`); the list hook ignores
  person/period even though the API supports them.
- **P-9's participant list resets** and shows 0 for existing cycles (no read endpoint,
  `P09FreeDateCycle.tsx:255-259,381`).
- **P-4/P-8 have no link to P-12/P-10**; a reviewer of a halted/overridden slip must know to go to the
  settlement/disbursement screens manually.
- **B-5's rule deep-link** goes to `/admin/rule-editor` (A-10) — a cross-domain jump that requires
  `rules.rule.update` (`B05BillingSheet.tsx:81-88,151`); a reader without it gets a 403.

---

## 7. Doc-vs-code conflicts

| # | Topic | Doc says | Code does | Citations |
|---|---|---|---|---|
| 1 | P-3 title | «مقارنة نسخ الرواتب (Diff)» | «مقارنة الإصدارات» | `docs/screens-ar.md:130` vs `screens.ts:143` |
| 2 | P-4 payslip content | includes "remaining advances" | no remaining-advance figure; advances only as lines | `docs/screens.md:132` vs `P04Payslip.tsx:218-238` |
| 3 | P-5 title | «طلبات وأرصدة الإجازات» | «طلبات الإجازات والأرصدة» | `docs/screens-ar.md:132` vs `screens.ts:145` |
| 4 | P-6 title | «السلف والأقساط والمطابقة» | «السلف» | `docs/screens-ar.md:133` vs `screens.ts:146` |
| 5 | P-7 title | «الفروقات والتسويات المصنَّفة» | «التسويات والفروقات» | `docs/screens-ar.md:134` vs `screens.ts:147` |
| 6 | P-8 title | «وعاء الضمان الاجتماعي» | «تقدير الضمان الاجتماعي» | `docs/screens-ar.md:135` vs `screens.ts:148` |
| 7 | P-9 title | «دورات التواريخ الحرة (شت داون)» | «دورة التواريخ الحرة» | `docs/screens-ar.md:136` vs `screens.ts:149` |
| 8 | P-10 title + scope | «الصرف والمبالغ المحجوزة»; «الموقوفين للمخالصة» | «الصرف وتعليمات الدفع»; held query only `status='موقف'` | `docs/screens-ar.md:137` vs `screens.ts:150`, `api/src/money/disbursement/suspense.service.ts:32` |
| 9 | P-11 title | «الإغلاق الشهري للقسم» | «إقفال الفترة» | `docs/screens-ar.md:138` vs `screens.ts:151` |
| 10 | P-12 title | «تجميع المخالصة» | «تجميع التسوية» | `docs/screens-ar.md:139` vs `screens.ts:152` |
| 11 | B-1/B-2/B-4 titles | «قيود وسطور الفوترة» / «منشئ الفواتير والمطالبات» / «لوحة تحليل الربحية» | «بنود الفوترة» / «بنّاء الفواتير» / «الربحية» | `docs/screens-ar.md:146,147,149` vs `screens.ts:156,157,159` |
| 12 | B-5 identity | «AMCO-style billing sheet» / «كشف فوترة نموذج AMCO» | «كشف الفوترة حسب مصدر التصنيف» reads `billing_line`, not `billing_classification` | `docs/screens.md:151`, `docs/screens-ar.md:150`, `docs/PRD.md:2211` vs `screens.ts:160`, `api/src/money/billing/run/billing-sheet.ts:67-73` |
| 13 | B-7 existence | screen catalog lists B-1…B-6 only | B-7 exists in code + phase-7 spec | `docs/screens.md:143-152`, `docs/screens-ar.md:142`, `docs/PRD.md:2207-2212` vs `screens.ts:162`, `docs/phases/phase-7-billing/spec.md:435` |
| 14 | C-2 "before billing" | monthly sheet approved «قبل الفوترة» | no billing gate/linkage; client track never gates payroll | `docs/screens-ar.md:158` vs `C02ClientMonthly.tsx:23-51`, `api/db/migrations/0602_attendance_workflow_columns.sql:47-58` |
| 15 | RP-1/RP-2/RP-3 | described as shipped products (exports, templates, ledger) | front-end prototypes, no API; codes unbacked | `docs/screens.md:162-164`, `docs/PRD.md:2011-2019` vs `api/src/surfaces/reporting/index.ts:1`, `api/test/authz/screen-permissions.spec.ts:68-72` |
| 16 | RP-3/RP-4 titles | «سجل الاستثناءات والتعديلات» / «مستكشف التدقيق الجنائي» | «سجل الاستثناءات والتجاوزات» / «مستكشف سجل التدقيق» | `docs/screens-ar.md:163,164` vs `screens.ts:171,172` |
| 17 | RP-4 IP | shows IP address | `AuditEventRow` omits `ip` although the server returns it | `docs/screens-ar.md:164` vs `app/src/api/audit.ts:23-36`, `api/src/kernel/audit/index.ts:383` |
| 18 | P-13 amount form | "hours or amount" | UI sends hours only; amount branch unreachable | `docs/screens.md:141`, `docs/PRD.md:2201` vs `P13Transfers.tsx:127-136,391-398` |
| 19 | P-12 preview | settlement "preview" endpoint | no preview endpoint; assembles directly | `docs/phases/phase-5-payroll/spec.md:710` vs `P12SettlementAssembly.tsx:53-73` |
| 20 | PD-547 close | (fix) propose needs a completed payment run + withdraw route | base fix retained; current precondition is superseded by PD-689…691 | `docs/phases/DECISIONS.md:851`, `docs/handoffs/pf-freeze-decisions.md` |

---

## 8. Open questions (the code does not settle)

1. P-2's sidebar gate is `payroll.run.compute`; is a read-only payroll viewer intended to have no run
   screen, or should P-2's gate be `payroll.run.read` (and P-3 be the only read view)?
2. B-1 → B-2 (and B-2 → B-4/B-5) have no in-app links; is the billing flow intended to be sidebar-only?
3. P-12's `assemble` and `settle` share roles — is a maker/checker split intended between assembly and
   the TRUNC cut, or is the accountant sole owner by design?
4. P-10's «إيقاف الصرف» holds only the first row while its test id is `p10-hold-all`; is a bulk hold
   intended? (`P10Disbursement.tsx:202-213`; `app/src/testids.ts`.)
5. C-1/C-2 can approve a month payroll already consumed, and the portal never writes a
   `station_view_receipt`; is the over-threshold batch path (`ExceptionsNotViewed`) intended to be
   unreachable from the portal?
6. RP-1/RP-2/RP-3 have no server and their gate codes are unbacked — are they intentionally
   unreachable until phase 8, or should they be hidden from the sidebar/TopBar?
7. P-5/P-6/P-7 status filters are client-side, so the card totals describe the unfiltered set — is
   that the intended meaning of the totals?
8. P-9 has no participants read; is the participant list intended to reset on reload?
9. P-13's period filter is a dead control and the list ignores person/period — is server-side filtering
   intended?
10. The close-policy role check is skipped when no policy row exists (falls back to the matrix split);
    is a department with no configured policy supposed to be entirely ungoverned by close policy?
11. E2E-014/015 fixed the *reads* (`period_closed`, `locked_days`) and E2E-013/016 the *writes*, but
    the QA run-01 report listed all four as "control gaps"; are any additional post-close write paths
    still unguarded (e.g. paths outside the PD-565 inventory)?
