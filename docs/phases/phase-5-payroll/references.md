# Phase 5 — references

Line numbers are for `docs/PRD.md` and `docs/requirements.md` at commit `2894954` (PRD v1.1). If a range does not match, grep the heading.

## PRD (`docs/PRD.md`)

| Lines | Section | Why this phase needs it |
|---|---|---|
| 544–737 | **§3.2.6 payroll & disbursement tables** | every table of this phase, with the v1.1 corrections in the comments (`net_payable` only on `settlement`; person-level deductions on one slip; `aggregated_days` is `COUNT(DISTINCT)`; `rest_entitlement` CHECKs; `settlement` UNIQUE; channel ≠ status; `internal_transfer`; `advance_recovery` stages) |
| 511–544 | §3.2.5 classification tables | what payroll reads: `day_classification` buckets incl. the authorised/unauthorised split, `person_day_classification` |
| 920–955 | §3.3 invariants | INV-4, INV-6, INV-11, INV-12, INV-13, INV-14, INV-16, INV-17, INV-20 and the two v1.1 corrections (INV-4 per-record + detector; INV-16 narrowed to denominators) |
| 955–969 | §3.4 temporal model | decision time = the rule snapshot on the run; AD-2 recomputation law |
| 1027–1075 | §4.3 template catalog | pay models and every money template family with parameters, defaults, corpus witnesses; the weighted-proration and `rounding.applied_at` notes |
| 1086–1146 | §4.5 the trace | the golden trace for `monthly` (576.9230 / 576.92 / 600.0000) that every line's trace must match in shape |
| 1146–1193 | §4.6 completeness check | the money assertions: leave-tier contiguity per condition, accrual window set, `ss_allocation` unique per multi-contract person, `INV-16` denominators |
| 1455–1492 | §5.3.8 overtime authorisation | `classify_overtime`; unauthorised OT blocks close by default; premium priced only on the authorised half |
| 1492–1584 | §5.4 classification engine | the multiplier matrix (`BR-2`), premium denominator (`BR-3`), the midnight/PH split — consumed, not implemented here |
| 1584–1848 | **§5.5 payroll engine** | the behaviour of this phase end to end: §5.5.1 displayed-basic identity · §5.5.2 rest entitlement and its four corrections · §5.5.3 holiday allowance algebra · §5.5.4 leave · §5.5.5 allowances (DD-14) · §5.5.6 SS, tax, EOS, advances, recovery · §5.5.7 فروقات and mid-cycle changes · §5.5.8 free-date cycles, `BR-19`, settlements, «نقل» · §5.5.9 versions, close, disbursement |
| 1848–1887 | §5.6 approval workflow | `FR-WFL-4` payroll decoupled from client approval; `FR-WFL-5` close; blocking kinds — the chain itself is phase 6 |
| 2020–2051 | §5.11 migration & opening balances | the opening items this phase's tables must accept (advance **plans**, withheld-but-unvouchered, suspense, leave with anchor, insurance wage, hire date) |
| 2172–2190 | §6.5 payroll screens | rows P-1…P-13 |
| 2220–2254 | §7.1 scale and performance | payroll-run budgets: one department 456 × ~25 lines < 30 s; all departments < 5 min background; trace < 200 ms; payslip-line volume ~25,000/month |
| 2293–2313 | §7.4 audit, retention | `resolution_trace` ~900k rows/year (three versions per line) — partition growth this phase creates |
| 2362–2406 | **§8.2 the corpus parallel-run gate** | the gate procedure, the bucket rule, the ten-row expected-delta table, the caveats on rows 2, 6, 7, 10, the evidence-ladder caveat |
| 2406–2428 | §8.3 case bank | rows E–J and their phase gate |
| 2452–2528 | §9 delivery plan | the P5 row; runbooks 1, 3, 4, 5; "P5 cannot open without tax brackets" (this plan: shipped seed + halt path) |
| 2569–2592 | §11.2 decisions | DD-3…DD-7, DD-9, DD-10, DD-14…DD-17 |
| 2603–2611 | §11.4 findings for the record | the six financial findings that become §8.2 rows 1–6 |
| 2613–2686 | §12.1 API sketch | the classification & payroll block; the two API-level laws |

## Requirements (`docs/requirements.md`)

| Lines | Section | Why |
|---|---|---|
| 190–208 | §4.5 Friday ratio & public holidays (`FR-FRI-1`…`FR-FRI-13`) | the rest-entitlement and holiday-allowance requirements; `FR-FRI-12` leave-counts-toward-rest as a `(scope × leave type)` parameter |
| 208–239 | §4.6 payroll computation (`FR-PAY-1`…`FR-PAY-17`) | the four base formulas; allowances; leave; deductions; channels (`FR-PAY-17` a–f); `TRUNC`; versions; advances; mid-cycle change; free-date cycles |
| 289–336 | §5 business rules | `BR-6`, `BR-6a`, `BR-7`, `BR-8`, `BR-9a`…`BR-9e`, `BR-10a`, `BR-10b`, `BR-11`, `BR-12`, `BR-13`, `BR-16`, `BR-18`, `BR-19`, `BR-21`, `BR-22`, `BR-23`, `BR-25` |
| 390–419 | §9.1 per-site parameters (observed value sets) | the values the four profiles carry for every money kind |
| 419–423 | §9.2 per-employee overrides | which person-scope rules the corpus needs (registered pot, personal rates, personal allowances, «على راتبه») |
| 518–594 | **§10 groups E, F, G, H, I, J** | the case bank of this phase, one test file per row |
| 622–636 | §11 verification findings | the method, the evidence ladder, the money-at-stake list, **the caution: scripts are evidence extractors, not reference implementations** |
| 636–654 | §12 confirmed requirements | what is safe to implement without sign-off |
| 774–799 | §17 statutory references | SS coverage conditions, ceiling 3,733 JOD (2026), 7.5 % / 14.25 %, sick-leave tiers and non-carry-over — secondary sources, hence `unconfirmed` tags |

## Screens and design

| File | What |
|---|---|
| `docs/screens.md` lines 47, 75, 124–140 | A-7, E-10, P-1…P-13 rows; P-1 is **Dual** |
| `docs/screens.md` lines 165–191 | build order (A-7, E-10, P-1…P-13 ship with P5) |

## Third meeting (`docs/third-meeting/تحليل الاجتماع الثالث — 1 أيلول 2026.md`)

| Lines | Section | Where it lands |
|---|---|---|
| 23–34 | §1.2 OT authorisation: unauthorised **blocks close**; per-department toggle; recognition eligibility per employee and department | close blocking kinds; `ot_authorization` resolved per department (phase 3) and honoured by the run |
| 189–195 | §5.1 the authorisation gate must not block the parallel run | `payroll_setting.ot_authorization_gate_from` (PD-13); harness runs with the gate off |
| 195–212 | §5.2 override is an action, the ledger is immutable, "يرجع على الرواتب", permission-restricted | the override → `payslip_line` path, `money_effect` before approval, closed-period block, trigger to ledger |

## Verification units (`verification-scripts/`) — the corpus harness's sources

| Unit folder | Customer file (`docs/files-sent-from-them/`) | Rows | Cells matched | What the fixture extracts |
|---|---|---|---|---|
| `05/cementra-other/` | `Cementra Other Salary_5_2026.xlsx` | 12 | 2,766 | KK = 31 d/248 h, daily-wage hourly-from-column (1.125/1.25/2.25), manual SS 21.75 ×3 |
| `05/cementra-main/` | `Cementra Salary_5_2026.xlsx` | 61 | 18,295 | 39 monthly on M (21 d/168 h, PH 25–30) + 22 daily on K (31/248); stepped weekly ratio; 48 h Eid lump; SS `≥16` deleted in 13 rows; 10 hand فروقات |
| `05/gas/` | `GAS_Salary_5_2026.xlsx` | 17 | 5,262 | 12 shifts GAS1/GAS2 (156/144 h) + 5 daily `(basic÷8)×14`, OT flat 1 JD/h; premiums on ÷248 (row 10 delta); SS `>8` with 2 wrongful rows |
| `05/golden/` | `Golden Salry_5_2026.xlsx` | 14 | 12,688 | 9 monthly M + 2 shifts S1/S2 (256/240) + 3 daily `(basic÷12)×(salary÷27)`, OT on 290; leave as filler; Friday-in-Eid double (row 2) |
| `05/maint/` | `Maint_Salary_5_2026.xlsx` | 42 | 17,343 | all monthly, 21 patterns, PH 25–30 in all; rest-day allowance slots capped at 248; ÷3 leave live (109.68); SS `>15` with 4 stale overrides |
| `05/shutdown/` | `Shutdown Salray 4_5 2026.xlsx` | 456 | 31,208 | free-date cycle 13 Apr–17 May, `(rate ÷ 12) × hours`, 9 packages, channels علاونة 346 / نقدي 105 / على راتبه 4 / موقف 1, 517 vouchers vs 25,750 withheld, r418 override (row 9), no SS (row 7) |
| `07/cementra/` | `Cementra Other Salary_7_2026.xlsx` | 20 | 4,523 | KK = 26 d/208 h in July (same code, different pattern — `BR-14`) |
| `07/jpmc-shadeeh/` | `JPMC & Shadeeh Salary_7_2026.xlsx` | 27 | 8,375 | 18 daily `(basic÷8)×14` + 9 monthly; **OT link deleted on 7 monthly rows** (row 1: +385.5 h); external SS table governs |
| `07/phosphate/` | `Phosphate_Salary_7_2026.xlsx` | 40 | 15,485 | 32 shifts on A/B patterns (المطلوب 168–204), 7 daily, 1 monthly; leave ÷240 (row 6); SS `≥8` with the zero-vs-blank −59.62 (`G4`) |
| `07/tadamon/` | `Tadamon_Salary 7 2026.xlsx` | 36 | 10,659 | `all_or_prorate` (T 260 / TT 310); sick ÷2; annual computed and dropped (row 5); manual pot; **grid template-generated** (computation only) |
| `07/amco-housekeeping/` | `AMCO Housekeeping 7-2026.xlsx` + `.pdf` | 51 | 281 + 1,581 | hours-only billing sheet — **not a payroll unit**; phase 7's `billing_ot.by_checkout_time` witness; excluded from the payroll gate count of 12? **No**: §8.2 counts 12 units = the 6 May + 6 July folders; AMCO's unit passes vacuously on payroll lines (none) and is asserted on hours only |
| `07/transaction-fingerprint/` | `Transaction_July_2026.xlsx` | 1,708 lines | 1,147 attendance cells | evidence *for* Phosphate (99.6 %) and *against* Tadamon; the harness uses it only to label input-truth per unit |

Each unit folder holds the script `<file>.py`, the report `… — تقرير التحقق.txt` (with the **exception table**: cell · name · column · `يدوية`/`محذوفة`/`خاصة` · file value · rule value · delta — this is bucket (a)'s source), `تحقق برمجي.md` (rules proven, problems, open questions), and for nine units `اختبار التخريب.py` (XML-level mutation). Read `05/README.md` (38.7 KB) and `07/README.md` (13.7 KB) for the per-month findings.

## Analysis (evidence)

| Path | Lines | Use |
|---|---|---|
| `analysis/verification-analysis.md` | 340–367 §13 | the parameterized formula table per unit — the profile values for the harness |
| same | 367–386 §14 | insurance thresholds **as coded** per unit, counters F:AI vs F:AJ, bases — Group G's six configurations |
| same | 413–433 §17 | contradiction ledger — what the harness must not "fix" silently |
| same | 453–466 §19 | limitations — the units whose input truth is unverified |
| same | 314–340 §12 | the shutdown unit in depth (ghost rows, twins, r418, 6,470, filter-hidden 42,368) |
| `analysis/excel-05-analysis.md` | 344–381 §7 | per-site parameter matrix (May) |
| same | 452–484 §10.2–10.3 | channels, «على راتبه» by rate-blanking, «موقف», advances subsystem |
| `analysis/excel-07-analysis.md` | 339–375 §9–§10 | per-site parameters (July); insurance evidence |
| `docs/left-questions.md` | whole | the six financial findings with amounts; the opening-balances and hire-date notes |
| `analysis/scripts/xl.py`, `inv.py` | — | openpyxl helpers reusable by the extractor |

## Prototype code to wire

| Path | Use |
|---|---|
| `app/src/pages/payroll/P01CycleDashboard.tsx` … `P13Transfers.tsx` | the thirteen screens; keep layout, replace `PAYSLIPS`, `CYCLE_MATRIX`, `ADVANCES`, `SETTLEMENTS`, `SS_ASSESSMENTS` with hooks |
| `app/src/pages/admin/A07LeaveTypes.tsx`, `app/src/pages/employee/E10EndOfService.tsx` | A-7, E-10 |
| `packages/seed-data/payroll.ts` (moved from `app/src/data/payroll.ts`) | `buildPayslip`'s line codes (`HC-BASIC`, `HC-OT1`, `REST-ENT`, `HC-REST`, `HC-PH`, `AL-*`, `DD-*`) map onto `payslip_line.line_type`; its `TraceStep` layers (`مدخل` `استهداف` `أولوية` `قالب` `ناتج`) are what `app/src/ui/Trace.tsx` renders — the API trace adapter targets this shape |
| `packages/seed-data/core.ts` | `SS_EMPLOYEE_RATE 0.0750`, `SS_EMPLOYER_RATE 0.1425`, `DISBURSEMENT_CHANNELS`, `BANKS`, `LEAVE_TYPES`, `ALLOWANCE_TYPES`, `REASON_CODES` |
