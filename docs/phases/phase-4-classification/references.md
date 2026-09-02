# Phase 4 — references

Line numbers are for `docs/PRD.md`, `docs/requirements.md` and `analysis/*.md` at commit `2894954` (PRD v1.1). If a range does not match, grep the heading.

## PRD (`docs/PRD.md`)

| Lines | Section | Why this phase needs it |
|---|---|---|
| 175–231 | §2.3 module map and dependency law | `classification` never imports `payroll`; payroll and billing are siblings — enforced in CI |
| 511–544 | §3.2.5 Classification tables | `day_classification`, `person_day_classification` with the PRD's own comments (the two `CHECK`s, `UNIQUE(attendance_record_id)`, `midnight_split_source`, عتويل) |
| 426–511 | §3.2.4 Attendance tables | the inputs: `attendance_record` (`payable_seconds`, `out_of_roster` generated), `overtime_authorization`, `review_queue_item` kinds |
| 353–426 | §3.2.3 Rostering tables | `pattern_day` (PH days carry hours), `transition_day_override` read first |
| 920–955 | §3.3 invariants | INV-1 (this phase), INV-16 (D6, configuration-time), INV-21 (the split), INV-22 (why classification reads per-day pattern hours and never the projections) |
| 955–969 | §3.4 temporal model | `Asia/Amman` local midnight for `BR-5` / `BR-5a` |
| 1027–1075 | §4.3 template catalog | rows `ot_rule`, `ot_authorization`, `ph_multiplier`, `rest_day_multiplier`, `midnight_ph` (and the `bucket_source` note below the table), `qualifying_day`, `fingerprint_exempt_policy` |
| 1086–1146 | §4.5 the trace | step kinds and `from` strings the classification trace must follow |
| 1195–1221 | §5.0 pipeline | stations D → E → E2; classification happens once; rounding happens at D, never here |
| 1440–1447 | §5.3.5 alerts | >16 h alert / >24 h hard flag on the **person's** day total; geographic implausibility (phase 3) |
| 1455–1492 | §5.3.8 out-of-roster and overtime authorisation | the `classify_overtime` pseudocode this phase implements; the three properties |
| 1492–1584 | **§5.4 classification engine** | the deliverable: §5.4.1 identity, §5.4.2 multiplier matrix and the denominator narrowing, §5.4.3 midnight/PH with the A=14/R=12 example, §5.4.4 two layers, §5.4.5 concurrency limits |
| 2139 | §6.4 T-7 row | the queue kinds T-7 must render |
| 2220–2254 | §7.1 budgets | cell edit → persisted + reclassified < 300 ms; payroll run < 30 s per department (classification re-runs inside it) |
| 2354–2362 | §8.1 invariant suite | INV-1 test attempts the violation |
| 2406–2428 | §8.3 case bank | Group D row: D1–D7, gate phase 4 |
| 2501 | §9 P4 row | scope and gate, verbatim in `gate.md` |
| 2651–2653 | §12.1 classification endpoints | `POST /api/classification/run`, `GET /api/classification/person-day` |

## Requirements (`docs/requirements.md`)

| Lines | Section | Why |
|---|---|---|
| 108–111 | FR-EMP-2, FR-EMP-16 | concurrency rejection; classify per contract *and* per person-day, store both |
| 119 | FR-EMP-11 | fingerprint-exempt: hours documentary only — classification still runs, the policy declines premiums (phase 5) |
| 154–158 | FR-ATT-5, FR-ATT-6, FR-ATT-9 | four keys; OT only under a document; >16 h / >24 h on the person's total |
| 165–190 | **§4.4 hour classification engine — the invariant core** | the identity, the matrix, `BR-3`, `BR-5a` with the rationale for the mandatory choice |
| 289–336 | §5 business rules | BR-1, BR-2, BR-3, BR-5, BR-5a, BR-15, BR-20, BR-21, BR-23, BR-25 |
| 354–373 | §7 validation rules | §7-1 continuity hard block, §7-2 concurrency (unenforceable on totals-only sites), §7-3 day-hours alerts |
| 390–419 | §9.1 per-site parameters | rest-day / PH multipliers per attendance type; OT rule variants; midnight/PH row |
| 419–423 | §9.2 per-employee overrides | the person-scope multiplier deals (D4, D5) |
| 506–518 | **§10 Group D** | D1–D7, one test file each |

## Screens and prototype

| File | What |
|---|---|
| `docs/screens.md` line 105 (T-7), 131 (P-4), build-order table | the P4 row: no new screens |
| `app/src/pages/attendance/T07ReviewQueues.tsx` | the queue UI phase 3 wired; add payload renderers for `midnight_ph_choice` and `unauthorised_overtime` |
| `app/src/data/attendance.ts` lines 195–233 (`QUEUE_KINDS`, `buildQueueItems`), line 6 (`DayKind`), line 59 (`buildGridRows`) | the prototype's queue kinds and grid rows — now in `packages/seed-data`; the fixtures for T-7's msw examples |
| `app/src/data/core.ts` line 199 (`HOUR_CLASSES`) | the six hour classes the UI already names |
| `app/src/ui/Trace.tsx` | `TraceStep` (`layer: مدخل | استهداف | أولوية | قالب | تجاوز | ناتج`) — the adapter maps API step kinds onto these layers |
| `app/src/pages/payroll/P04Payslip.tsx` lines 14–105, 150 | how a trace is consumed per line — the shape the classification trace must satisfy |

## Third meeting (`docs/third-meeting/تحليل الاجتماع الثالث — 1 أيلول 2026.md`)

| Section | What | Where it lands |
|---|---|---|
| §1.2 (lines 23–33) | OT authorisation: document required; unauthorised blocks close; per-department toggle; recognition eligibility per employee and department | the split honours the toggle; blocking is phase 5 |
| §2.2 (lines 69–90) | no client-named screens; **classification source** is a profile parameter with three mechanisms; billing reads the source's output; continuity holds in all three | `ClassificationSource` interface, `roster_comparison` here, PD-11 |
| §5.1 | authorisation gate from go-live; parallel-run months with the gate off | PD-13, honoured in the split |

## Analysis (evidence for the fixtures)

| Path · lines | What |
|---|---|
| `analysis/verification-analysis.md` 340–367 (§13 synthesis) | the only invariant across all files: the identity, confirmed 10×; per-site OT/rest/PH rules |
| `analysis/verification-analysis.md` 51–81 (unit 07/jpmc-shadeeh), esp. 68–72 | the 7 monthly rows with the OT link deleted (385.5 h ≈ 1,185 JOD), قصي's 6 OT + 27 rest reclassified by hand, احمد غنيمه's personal `(20/11)` deal, pattern-code overwrites |
| `analysis/verification-analysis.md` 81–111 (unit 07/phosphate), esp. 86–89 | shift rule on the pattern denominator, premiums on 248; طه المصرى / عبد العظيم ×1.5 rest deal (D5) |
| `analysis/verification-analysis.md` 184–200 (unit 05/cementra-other), esp. 189–190 | KK May = 31d/248h; محمد النجار 496 h = 16 h/day, half OT, all at plain rate (D2) |
| `analysis/verification-analysis.md` 200–225 (unit 05/cementra-main), esp. 203 | 2,586 OT hours paid without a multiplier |
| `analysis/verification-analysis.md` 225–254 (unit 05/gas) | the denominator split: basic 1.859–2.014 vs PH 1.754 (D6) |
| `analysis/excel-07-analysis.md` 122, 235–244 | the deleted `AN` link; duplicate-person rows (`عتويل علي سالم 1`) — one row per department, two rates |
| `analysis/excel-05-analysis.md` 76–77, 131 | two hourly rates coexisting for one shift employee; flat 1 JD/h daily OT |
| `verification-scripts/07/jpmc-shadeeh/`, `07/cementra/`, `07/phosphate/`, `05/cementra-other/`, `05/gas/` | the scripts that reproduce each file's grid — the fixture extractor reads their outputs; ⚠ they are evidence extractors, not reference implementations (PRD §8.2 caution) |
| `docs/files-sent-from-them/JPMC & Shadeeh Salary_7_2026.xlsx`, `Cementra Other Salary_5_2026.xlsx`, `Cementra Salary_5_2026.xlsx`, `GAS_Salary_5_2026.xlsx`, `Phosphate_Salary_7_2026.xlsx` | the source grids for D1–D7 |
