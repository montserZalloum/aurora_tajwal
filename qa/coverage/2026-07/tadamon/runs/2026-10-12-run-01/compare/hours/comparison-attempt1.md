# AMCO hour comparison

Period: `2026-07` · people: 36 · person-days: 1116

Payroll class source: `read-only stored day_classification + attendance_record DB readback; P-2 does not create classifications, so only classified attendance rows are included` · P-2 status: `halted` · runs: ['01M4QHZFJ22Z7XK9EPKT5HC6Y6']
Billing class source: `not_applicable: payroll-only convention; no work package, price list, B-1, or invoice in this run` · B-1 status: `not_run_by_scope` · run: `None` · candidates: 0 · lines: 0

Friday mapping: payroll `rest_day_seconds` is compared to workbook/written-rule OT Holiday hours; billing `overtime_holiday_seconds` is compared to those same hours. The label mapping itself is not counted as a difference; quantity mismatches remain visible.

Money is excluded. `class` is intentionally blank for adjudication.

## Matches and differences by comparison class

| Comparison / class | Cells | Matches workbook | Differs from workbook | Matches written rule | Differs from written rule |
|---|---:|---:|---:|---:|---:|
| payroll:regular | 1116 | 1116 | 0 | 1116 | 0 |
| payroll:ot | 1116 | 1116 | 0 | 1116 | 0 |
| payroll:ot_holiday | 1116 | 1116 | 0 | 1116 | 0 |
| billing:regular | 1116 | 111 | 1005 | 111 | 1005 |
| billing:ot | 1116 | 1116 | 0 | 1116 | 0 |
| billing:ot_holiday | 1116 | 1116 | 0 | 1116 | 0 |

## Top difference patterns

| Comparison / class | Cells | Δ vs workbook (h) | Δ vs written rule (h) | Suggested class | Examples | Reason |
|---|---:|---:|---:|---|---|---|
| billing / regular | 1005 | -10.0000 | -10.0000 | environment | T01 2026-07-01, T01 2026-07-02, T01 2026-07-03, T01 2026-07-04, T01 2026-07-05, T01 2026-07-06, T01 2026-07-07, T01 2026-07-08 | Orchestrator CONVENTION 2: client is not billed; no sale rate/price list is present in source. |

## Payslip line quantities

Monthly hour lines by alias and line code are compared with workbook totals and the written payroll mapping. Unit rates and observed multipliers remain on each alias/code row in `comparison.json` and on each source line in `system/payslips.json`; money amounts are not compared.

| Line code | System hours | Workbook/mapped hours | Written-rule hours | Source lines | Observed multiplier(s) |
|---|---:|---:|---:|---:|---|
| basic | 10088.0000 | 10050.0000 | 10050.0000 | 36 | — |
| overtime | 0.0000 | 0.0000 | 0.0000 | 0 | — |
| rest_day_work | 0.0000 | 0.0000 | 0.0000 | 0 | — |
| holiday_work | 0.0000 | 0.0000 | 0.0000 | 0 | — |

Tadamon interpretation: the shared comparator's generic Friday footer does not apply here. July had no public holiday. The run-local adapter maps the source workbook's `rest_day` field into the shared comparator's `ot_holiday` bucket for the hours table; that label mapping does not mean public-holiday pay. The direct payslip readback has zero `holiday_work` and `rest_day_work` lines, matching the Tadamon workbook expectations.

## Detail file

`comparison.json` contains one row per comparison × alias × date × class, source cells, system record IDs, and the blank adjudication column.
