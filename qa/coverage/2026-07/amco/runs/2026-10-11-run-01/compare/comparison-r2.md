# AMCO hour comparison

Period: `2026-07` · people: 51 · person-days: 1581

Payroll class source: `attendance_record + day_classification read-only SQL` · P-2 status: `halted_with_person_holds` · runs: ['01M4NRBD3QEJF2VH0AP244KR7P', '01M4NRBF9AQCB1XA4TRVGDCRXQ', '01M4NRBGMMR6W1G240XQHT60E1']
Billing class source: `B-1 UI run result + billing_classification/billing_line read-only SQL` · B-1 status: `complete` · run: `01M4NRG142TB54W94S15Q4ZMTX` · candidates: 1223 · lines: 2165

Friday mapping: payroll `rest_day_seconds` is compared to workbook/written-rule OT Holiday hours; billing `overtime_holiday_seconds` is compared to those same hours. The label mapping itself is not counted as a difference; quantity mismatches remain visible.

Money is excluded. `class` is intentionally blank for adjudication.

## Matches and differences by comparison class

| Comparison / class | Cells | Matches workbook | Differs from workbook | Matches written rule | Differs from written rule |
|---|---:|---:|---:|---:|---:|
| payroll:regular | 1581 | 1581 | 0 | 1580 | 1 |
| payroll:ot | 1581 | 1581 | 0 | 1580 | 1 |
| payroll:ot_holiday | 1581 | 1404 | 177 | 1404 | 177 |
| billing:regular | 1581 | 1539 | 42 | 1538 | 43 |
| billing:ot | 1581 | 1542 | 39 | 1541 | 40 |
| billing:ot_holiday | 1581 | 1581 | 0 | 1581 | 0 |

## Top difference patterns

| Comparison / class | Cells | Δ vs workbook (h) | Δ vs written rule (h) | Suggested class | Examples | Reason |
|---|---:|---:|---:|---|---|---|
| payroll / ot_holiday | 145 | -10.0000 | -10.0000 | product | A01 2026-07-03, A01 2026-07-10, A01 2026-07-17, A01 2026-07-24, A01 2026-07-31, A02 2026-07-03, A02 2026-07-10, A02 2026-07-17 | The accepted payroll mapping expects Friday hours in rest_day_seconds; read-only classification rows instead place them in holiday_seconds under checkout_threshold. |
| billing / regular | 42 | -8.0000 | -8.0000 | input | A01 2026-07-01, A02 2026-07-01, A03 2026-07-01, A04 2026-07-01, A05 2026-07-01, A06 2026-07-01, A07 2026-07-01, A08 2026-07-01 | 42 imported July 1 attendance records remain outside the AMCO work-package scope; the package was linked to successor contracts from July 2. |
| billing / ot | 36 | -2.0000 | -2.0000 | input | A01 2026-07-01, A02 2026-07-01, A03 2026-07-01, A05 2026-07-01, A06 2026-07-01, A07 2026-07-01, A08 2026-07-01, A09 2026-07-01 | 42 imported July 1 attendance records remain outside the AMCO work-package scope; the package was linked to successor contracts from July 2. |
| payroll / ot_holiday | 19 | -11.0000 | -11.0000 | product | A11 2026-07-17, A17 2026-07-24, A17 2026-07-31, A20 2026-07-31, A22 2026-07-24, A22 2026-07-31, A27 2026-07-03, A27 2026-07-10 | The accepted payroll mapping expects Friday hours in rest_day_seconds; read-only classification rows instead place them in holiday_seconds under checkout_threshold. |
| payroll / ot_holiday | 8 | -8.0000 | -8.0000 | product | A04 2026-07-03, A04 2026-07-24, A07 2026-07-10, A09 2026-07-10, A10 2026-07-31, A34 2026-07-24, A40 2026-07-31, A41 2026-07-31 | The accepted payroll mapping expects Friday hours in rest_day_seconds; read-only classification rows instead place them in holiday_seconds under checkout_threshold. |
| billing / ot | 3 | -3.0000 | -3.0000 | input | A27 2026-07-01, A31 2026-07-01, A36 2026-07-01 | 42 imported July 1 attendance records remain outside the AMCO work-package scope; the package was linked to successor contracts from July 2. |
| payroll / ot_holiday | 2 | -7.0000 | -7.0000 | product | A04 2026-07-31, A34 2026-07-17 | The accepted payroll mapping expects Friday hours in rest_day_seconds; read-only classification rows instead place them in holiday_seconds under checkout_threshold. |
| payroll / ot_holiday | 2 | -9.0000 | -9.0000 | product | A22 2026-07-03, A46 2026-07-03 | The accepted payroll mapping expects Friday hours in rest_day_seconds; read-only classification rows instead place them in holiday_seconds under checkout_threshold. |
| billing / ot | 1 | 0.0000 | 1.0000 | uncertain (synthetic times) | A25 2026-07-04 | A25's synthetic 09:00–18:00 span falls before the 19:00 checkout band; the workbook's 8+1 and written band rule's 9+0 require an owner ruling. |
| billing / regular | 1 | 0.0000 | -1.0000 | uncertain (synthetic times) | A25 2026-07-04 | A25's synthetic 09:00–18:00 span falls before the 19:00 checkout band; the workbook's 8+1 and written band rule's 9+0 require an owner ruling. |
| payroll / ot | 1 | 0.0000 | 1.0000 | uncertain (synthetic times) | A25 2026-07-04 | A25's synthetic 09:00–18:00 span falls before the 19:00 checkout band; the workbook's 8+1 and written band rule's 9+0 require an owner ruling. |
| payroll / ot_holiday | 1 | -4.0000 | -4.0000 | product | A11 2026-07-24 | The accepted payroll mapping expects Friday hours in rest_day_seconds; read-only classification rows instead place them in holiday_seconds under checkout_threshold. |
| payroll / regular | 1 | 0.0000 | -1.0000 | uncertain (synthetic times) | A25 2026-07-04 | A25's synthetic 09:00–18:00 span falls before the 19:00 checkout band; the workbook's 8+1 and written band rule's 9+0 require an owner ruling. |

## Detail file

`comparison.json` contains one row per comparison × alias × date × class, source cells, system record IDs, and the blank adjudication column.
