# Tadamon July 2026 — P-2 comparison

Database: `tajwal_qa_tadamon_202607` · payroll run: `01M4QHZFJ22Z7XK9EPKT5HC6Y6` · period: `2026-07` · run status: **halted**.

This is the one allowed July audit compute. It stopped before close, settlement or payment. Amounts below are diagnostic readbacks from a halted/computed audit run, not payable instructions.

## Method and scope

`qa/coverage/tools/compare_hours.py` produced [`hours/comparison.json`](hours/comparison.json). Its input is a normalized run-local copy at [`data/compare-expected.json.gz`](../data/compare-expected.json.gz); the source oracle [`calc/expected.json`](../calc/expected.json) remains untouched. The adapter maps Tadamon `basic/overtime/rest_day` to the shared tool's `regular/ot/ot_holiday` fields.

Billing is out of scope by CONVENTION: no work package, sale rate, price list, B-1 or invoice. The comparator's empty billing readback has 1,005 placeholder regular-hour rows; these are classified `environment` / not applicable under the payroll-only ruling, not product or attendance failures.

Money is compared here against `payslip_lines.*.workbook.amount` in `calc/expected.json` and against the direct DB readback [`system/payslips.json`](../system/payslips.json). A missing person-level line on a halted slip reads as zero; P-2 is not rerun to fill it.

The shared `compare_hours.py` covers attendance and payslip-hour quantities, and explicitly excludes money. The historical attempt-1 money tables were assembled by a run-local helper before the shared [`compare_payslips.py`](../../../../../tools/compare_payslips.py) was added. The helper was then removed; this attempt-1 report remains as a frozen historical result and is not used for the r2 comparison.

## Classification counts

Counts below use different units and overlap: per-person run halts are separate from the amount components they suppress; net rows aggregate those same components.

| Class | Count | Finding |
|---|---:|---|
| `owner_ruling_needed` | 35 halted slips | `roster_exceeds_nominal`; BR-6a applicability to Tadamon's all-or-prorate model is unresolved by OR-02. The inherited enabled rule has `nominal_day_hours=8`; the site shift is 10 h. |
| `owner_ruling_needed` | 13 component amount gaps | Four manual OT amounts (OR-01) plus nine BJ-backed SS amounts absent because the affected slips halted. |
| `owner_ruling_needed` | 1 conditional quantity difference | T18 basic payslip quantity is 248 h vs 210 h (+38 h rest candidate); workbook basic amount remains JOD 550. OR-02's conditional monthly-staff rest amount is JOD 84.27419354838709677419354839. |
| `input` | 4 component amount gaps | T03/T07/T09/T36 advance recoveries total JOD 500.00; client opening principal was not supplied, so no balance was invented. |
| `environment` | 1,005 comparator rows | Empty billing readback under the explicit payroll-only convention. |
| `product` / `harness` / `source_inconsistency` / `uncertain (synthetic times)` | 0 | All 1,116 payroll person-days match workbook and written-rule hours; there is no system-vs-source attendance-hours difference in this run. |

## Attendance and payslip-hour comparison

| Payroll class | Person-days | Match workbook | Match written rule | Difference class |
|---|---:|---:|---:|---|
| regular | 1116 | 1116/1116 | 1116/1116 | — |
| ot | 1116 | 1116/1116 | 1116/1116 | — |
| ot_holiday | 1116 | 1116/1116 | 1116/1116 | — |

| Payslip line | System hours | Workbook / written-rule hours | Aliases matched | Difference class |
|---|---:|---:|---:|---|
| basic | 10088.0000 | 10050.0000 | 35/36 | owner_ruling_needed (OR-02) |
| overtime | 0.0000 | 0.0000 | 36/36 | — |
| rest_day_work | 0.0000 | 0.0000 | 36/36 | — |
| holiday_work | 0.0000 | 0.0000 | 36/36 | — |

The only payslip quantity mismatch is T18: 248.0000 h system vs 210.0000 h expected (+38.0000 h). The amount on the basic line is JOD 550.00, equal to the workbook basic amount. The extra quantity is the unresolved paid-rest candidate, not an approved extra payment. There is no overtime, rest-day-work or holiday-work payslip line.

## Money differences by alias

The P-2 readback contains 36 basic lines (all match workbook basic amounts), one zero `income_tax` line on computed T18, no `overtime`, `advance_repayment` or `ss_employee` lines. The 35 halted slips did not enter the person-level deduction pass. Twenty-seven blank-BJ employees have no SS enrollment and zero workbook SS; nine BJ-backed employees are enrolled but their expected line did not post because their slips halted.

### Manual OT amounts — `owner_ruling_needed` OR-01

| Alias | Workbook OT JOD | System OT JOD | System − workbook | Class |
|---|---:|---:|---:|---|
| T02 | 25.00 | 0.00 | -25.00 | `owner_ruling_needed` |
| T20 | 25.00 | 0.00 | -25.00 | `owner_ruling_needed` |
| T26 | 87.00 | 0.00 | -87.00 | `owner_ruling_needed` |
| T28 | 25.00 | 0.00 | -25.00 | `owner_ruling_needed` |

These workbook cells are hand-entered amounts without hours; no OT was entered, per OR-01/K-038.

### July advance recoveries — `input`

| Alias | Workbook recovery JOD | System recovery JOD | System − workbook | Class |
|---|---:|---:|---:|---|
| T03 | 50.00 | 0.00 | -50.00 | `input` |
| T07 | 100.00 | 0.00 | -100.00 | `input` |
| T09 | 100.00 | 0.00 | -100.00 | `input` |
| T36 | 250.00 | 0.00 | -250.00 | `input` |

E-9's opening-balance path was not posted because the client opening principal is missing. This delta does not create an assumed balance or recoveries.

### BJ-backed Social Security — `owner_ruling_needed` via P-2 halt

| Alias | Registered wage JOD | Workbook SS JOD | System SS JOD | Class |
|---|---:|---:|---:|---|
| T09 | 300.00 | 22.50 | 0.00 | `owner_ruling_needed` (slip halted) |
| T10 | 290.00 | 21.75 | 0.00 | `owner_ruling_needed` (slip halted) |
| T12 | 290.00 | 21.75 | 0.00 | `owner_ruling_needed` (slip halted) |
| T19 | 350.00 | 26.25 | 0.00 | `owner_ruling_needed` (slip halted) |
| T22 | 300.00 | 22.50 | 0.00 | `owner_ruling_needed` (slip halted) |
| T24 | 1000.00 | 75.00 | 0.00 | `owner_ruling_needed` (slip halted) |
| T25 | 500.00 | 37.50 | 0.00 | `owner_ruling_needed` (slip halted) |
| T27 | 350.00 | 26.25 | 0.00 | `owner_ruling_needed` (slip halted) |
| T29 | 1000.00 | 75.00 | 0.00 | `owner_ruling_needed` (slip halted) |

### Net vs workbook

A positive delta means the system net is higher than the workbook net. Net differences below are aggregates of the OT, advance and SS component differences above; T09 combines an input gap and a halted SS line.

| Alias | Workbook net JOD | P-2 net JOD | System − workbook | Component classification |
|---|---:|---:|---:|---|
| T36 | 750.00 | 1000.00 | +250.00 | July advance recovery JOD 250 not posted; opening principal is client input (input) |
| T09 | 527.50 | 650.00 | +122.50 | JOD 100 advance principal missing (input) + JOD 22.50 SS line absent because P-2 halted (owner_ruling_needed) |
| T07 | 500.00 | 600.00 | +100.00 | July advance recovery JOD 100 not posted; opening principal is client input (input) |
| T26 | 487.00 | 400.00 | -87.00 | OR-01 manual OT JOD 87 not entered (owner_ruling_needed) |
| T29 | 825.00 | 900.00 | +75.00 | JOD 75 SS line absent because P-2 halted (owner_ruling_needed) |
| T24 | 1225.00 | 1300.00 | +75.00 | JOD 75 SS line absent because P-2 halted (owner_ruling_needed) |
| T03 | 550.00 | 600.00 | +50.00 | July advance recovery JOD 50 not posted; opening principal is client input (input) |
| T25 | 612.50 | 650.00 | +37.50 | JOD 37.50 SS line absent because P-2 halted (owner_ruling_needed) |
| T27 | 323.75 | 350.00 | +26.25 | JOD 26.25 SS line absent because P-2 halted (owner_ruling_needed) |
| T19 | 573.75 | 600.00 | +26.25 | JOD 26.25 SS line absent because P-2 halted (owner_ruling_needed) |
| T28 | 625.00 | 600.00 | -25.00 | OR-01 manual OT JOD 25 not entered (owner_ruling_needed) |
| T20 | 475.00 | 450.00 | -25.00 | OR-01 manual OT JOD 25 not entered (owner_ruling_needed) |
| T02 | 625.00 | 600.00 | -25.00 | OR-01 manual OT JOD 25 not entered (owner_ruling_needed) |
| T22 | 427.50 | 450.00 | +22.50 | JOD 22.50 SS line absent because P-2 halted (owner_ruling_needed) |
| T12 | 428.25 | 450.00 | +21.75 | JOD 21.75 SS line absent because P-2 halted (owner_ruling_needed) |
| T10 | 328.25 | 350.00 | +21.75 | JOD 21.75 SS line absent because P-2 halted (owner_ruling_needed) |

## P-2 halt, P-12 gate, and product assessment

Persisted audit run `01M4QHZFJ22Z7XK9EPKT5HC6Y6` is `halted` with 35 `roster_exceeds_nominal` halts and one computed slip (T18); each halt had no queue item. The resolved `all_or_prorate` rule is pattern-thresholded, while the E-3 monthly attendance type inherits enabled BR-6a rest-proration with an 8 h nominal. This input/policy interaction is classified `owner_ruling_needed` under expected.json OR-02, not as a confirmed product defect; no rules or inputs were changed and no recompute was run.
P-12 T01 readiness: التسوية بانتظار تجميد نسخة الدفع لا توجد نسخة دفع حديثة لقسائم الشخص المختار. راجع P-2 قبل التسوية. Assemble enabled=False; settle enabled=False. Close/payment actions: 0.

No new payroll-compute product defect is confirmed in this comparison. The separate T-7 site-filter overview inconsistency is recorded as a suspected product finding in [`smoke-results.md`](../smoke-results.md), with its UI response and read-only DB evidence. Stage-0's A-10 scalar `weekday_as_holiday='[]'` refusal remains the other product finding recorded there.

## Evidence

- Payroll hours and source cells: [`hours/comparison.json`](hours/comparison.json).
- Attendance / classification and payslip lines / SS / net: [`system/attendance.json`](../system/attendance.json), [`system/payslips.json`](../system/payslips.json).
- P-2 one-run preflight and persisted run: [`data/stage1-p2-preflight.json`](../data/stage1-p2-preflight.json), [`data/stage1-p2-run.json`](../data/stage1-p2-run.json).
- P-12 read-only readiness: [`data/stage1-p12-post-p2-readiness.json`](../data/stage1-p12-post-p2-readiness.json).
