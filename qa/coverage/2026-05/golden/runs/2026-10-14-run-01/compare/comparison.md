# Golden May 2026 — comparison adjudication

The shared comparators read sequence-2 payslips and attendance from `_snap_computed_r2`. The raw comparator outputs are preserved in `payslips/` and `hours/`; this file applies the Golden brief, REF's corrected oracle, and verified trace evidence.

## Counts

- Payslips: 238 alias/category rows; 71 differ from workbook amounts; 36 are flagged by a strict 0.0001 JOD written-rule check, while 26 exceed the four-decimal precision tolerance of 0.0005 JOD. 74 nonzero/comparator-different rows are adjudicated in `adjudication.csv`.
- Attendance hours: 1736 cells; 74 differ from workbook classes; 30 differ from the written-rule classes. The 30 K PH cells are existing G-64 behavior, explicitly expected for this lane; the other 44 are source inconsistencies.
- Payslip adjudication classes: `{"harness": 29, "source_inconsistency": 19, "input": 1, "product": 25}`.
- Hour adjudication classes: `source_inconsistency` 44; `product` / existing G-64 30.
- The 0.0005 JOD adjudication tolerance separates persisted amount precision from material deltas. Component lines store 20 decimal places and totals truncate to four decimal places (PD-20 / INV-6); the raw comparator status remains unchanged.

## Material differences against written rules

| Alias | Line / issue | System minus expected | Classification |
|---|---|---:|---|
| D06 | Basic (BR-6a) | 7.6804915514592933947708141 JOD | product, existing G-55 |
| D06 | Income tax (derived from D06 base) | 0.384013287250384024577572967 JOD | product, existing G-55 |
| D05 | Income tax | -3.20850000000000000000 JOD | product, proposed G-79 |
| D08 | Income tax | -0.25951084677419354838709675 JOD | product, proposed G-79 |
| D09 | Income tax | -0.246017580645161290322580625 JOD | product, proposed G-79 |
| D11–D13 | K rest-day work, each person | -1.75627240143369175628111111 JOD/person | product, proposed G-80 |
| D11–D13 | K gross/net, each person | -1.9748062724014336917562725 JOD/person gross; net is the same | product, existing G-64 plus proposed G-80 |
| D04 | Manual deduction sign | -193.96000000000000000000 JOD versus positive magnitude | input: P-7 correctly stores the requested -96.98 JOD |

The K G-64 inputs list 51 PH hours and a -0.2184139785 JOD cash delta per K employee (9 h total moved from OT to Basic across D11–D13). The K rest amount is a separate base-override mismatch: actual 9.35483871 versus expected 11.11111111 JOD on each 8 h May 29 item.

## Source-only differences

The 44 source-inconsistency hour cells are cases where the workbook class differs from the corrected written-rule oracle but the readback follows that oracle. This includes the M Eid 48 h workbook block versus 40 h PH allowance (Friday 29's 8 h double dip, FR-FRI-8), the workbook's deleted OT/rest formulas SI-001…018, and the K workbook grids. The five D05 PH dates are ordinary/PH distinctions from the workbook and match the corrected May calendar rule in the system.

The 30 G-64 cells are D11–D13 on May 25, 26, 28, and 30: basic hours move into PH; PH is recorded as 13/12/12/14 hours per employee on those dates, including 1 h and 2 h otherwise identified as OT on May 25 and 30. This lane instructed that overlay and the REF file specifies its expected cash effect, so the generic comparator's `uncertain (synthetic)` suggestion is adjudicated as existing G-64.

## Read-only product evidence

- D06 trace: 40 h rest entitlement at ratio 1; the corrected oracle requires 36.190476 h (19/21). The basic formula consequently uses 120 + 40 + 40 h and returns 403.22580645 JOD instead of 395.54531490 JOD. See `system/attendance.json`, `compare/payslips/comparison.json`, and `sql/stage2-gold05-trace-adjudication.json` (G-55).
- D05 tax trace: tax base 855.0000 JOD even though the same P-2 run has an approved +64.17 JOD settlement component and `taxable_base_definition` includes `settlement_component`. D08/D09 show the matching +5.19/+4.92 JOD P-7 lines and corresponding tax shortfalls. See `system/payslips.json`, `data/stage2-gold05-p7-lines.json`, and the read-only trace file (proposed G-79).
- D11 rest trace: the x1.0 rest rule resolves to 9.3548387097 JOD for 8 h, using the 290/248 OT base; expected personal rate is 450/324 = 1.3888888889 JOD/h, or 11.1111111111 JOD for 8 h. D12/D13 match (proposed G-80).

## Evidence and row-level classifications

`adjudication.csv` contains every payslip row with a comparator difference and every person-day/hour-class cell that differs from either the workbook or the written-rule oracle, with one of `product`, `input`, `source_inconsistency`, `harness`, or `uncertain (synthetic)` plus evidence paths.

- [Payslip comparison JSON](payslips/comparison.json) · [hour comparison JSON](hours/comparison.json)
- [Payslip lines](../system/payslips.json) · [attendance](../system/attendance.json) · [trace readback](../sql/stage2-gold05-trace-adjudication.json)
- [G-64 input and expected cash deltas](../../../punches/ot-and-acceptances.json)
