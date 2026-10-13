# AMCO hour comparison

Period: `2026-07` · people: 51 · person-days: 1581

Payroll class source: `attendance_record + day_classification read-only SQL` · P-2 status: `computed` · runs: ['01M4NTQ64W7F2Q5K9W5DM74NNS', '01M4NTQ8AY0KJQZQG9JCKWG8ZQ', '01M4NTQ9NNM2A1HE4VQEVVWFB6']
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
| payroll / ot_holiday | 145 | -10.0000 | -10.0000 | product (suspected) / owner_ruling_needed | A01 2026-07-03, A01 2026-07-10, A01 2026-07-17, A01 2026-07-24, A01 2026-07-31, A02 2026-07-03, A02 2026-07-10, A02 2026-07-17 | All 1,265 classifications use contract-scope checkout_threshold on the payroll face; PRD v1.1 §1.1 describes checkout classification as billing-side and §2.4 resolves rules with a face. Friday therefore lands in holiday_seconds instead of expected payroll rest_day_seconds; owner to confirm design. |
| billing / regular | 42 | -8.0000 | -8.0000 | harness/input | A01 2026-07-01, A02 2026-07-01, A03 2026-07-01, A04 2026-07-01, A05 2026-07-01, A06 2026-07-01, A07 2026-07-01, A08 2026-07-01 | 42 July 1 records remain outside package scope: E-3 first-day correction is rate-only and cannot carry a work package; package-bearing successor contracts start July 2. |
| billing / ot | 36 | -2.0000 | -2.0000 | harness/input | A01 2026-07-01, A02 2026-07-01, A03 2026-07-01, A05 2026-07-01, A06 2026-07-01, A07 2026-07-01, A08 2026-07-01, A09 2026-07-01 | 42 July 1 records remain outside package scope: E-3 first-day correction is rate-only and cannot carry a work package; package-bearing successor contracts start July 2. |
| payroll / ot_holiday | 19 | -11.0000 | -11.0000 | product (suspected) / owner_ruling_needed | A11 2026-07-17, A17 2026-07-24, A17 2026-07-31, A20 2026-07-31, A22 2026-07-24, A22 2026-07-31, A27 2026-07-03, A27 2026-07-10 | All 1,265 classifications use contract-scope checkout_threshold on the payroll face; PRD v1.1 §1.1 describes checkout classification as billing-side and §2.4 resolves rules with a face. Friday therefore lands in holiday_seconds instead of expected payroll rest_day_seconds; owner to confirm design. |
| payroll / ot_holiday | 8 | -8.0000 | -8.0000 | product (suspected) / owner_ruling_needed | A04 2026-07-03, A04 2026-07-24, A07 2026-07-10, A09 2026-07-10, A10 2026-07-31, A34 2026-07-24, A40 2026-07-31, A41 2026-07-31 | All 1,265 classifications use contract-scope checkout_threshold on the payroll face; PRD v1.1 §1.1 describes checkout classification as billing-side and §2.4 resolves rules with a face. Friday therefore lands in holiday_seconds instead of expected payroll rest_day_seconds; owner to confirm design. |
| billing / ot | 3 | -3.0000 | -3.0000 | harness/input | A27 2026-07-01, A31 2026-07-01, A36 2026-07-01 | 42 July 1 records remain outside package scope: E-3 first-day correction is rate-only and cannot carry a work package; package-bearing successor contracts start July 2. |
| payroll / ot_holiday | 2 | -7.0000 | -7.0000 | product (suspected) / owner_ruling_needed | A04 2026-07-31, A34 2026-07-17 | All 1,265 classifications use contract-scope checkout_threshold on the payroll face; PRD v1.1 §1.1 describes checkout classification as billing-side and §2.4 resolves rules with a face. Friday therefore lands in holiday_seconds instead of expected payroll rest_day_seconds; owner to confirm design. |
| payroll / ot_holiday | 2 | -9.0000 | -9.0000 | product (suspected) / owner_ruling_needed | A22 2026-07-03, A46 2026-07-03 | All 1,265 classifications use contract-scope checkout_threshold on the payroll face; PRD v1.1 §1.1 describes checkout classification as billing-side and §2.4 resolves rules with a face. Friday therefore lands in holiday_seconds instead of expected payroll rest_day_seconds; owner to confirm design. |
| billing / ot | 1 | 0.0000 | 1.0000 | uncertain (synthetic times) | A25 2026-07-04 | The system gives A25 8+1, matching the workbook; §2.4 pseudo-code gives 9+0 because an 18:00 checkout has no band at or below 18:00. The system diverges from §2.4 pseudo-code toward the workbook (OR-AMCO-OT-THRESHOLD). |
| billing / regular | 1 | 0.0000 | -1.0000 | uncertain (synthetic times) | A25 2026-07-04 | The system gives A25 8+1, matching the workbook; §2.4 pseudo-code gives 9+0 because an 18:00 checkout has no band at or below 18:00. The system diverges from §2.4 pseudo-code toward the workbook (OR-AMCO-OT-THRESHOLD). |
| payroll / ot | 1 | 0.0000 | 1.0000 | uncertain (synthetic times) | A25 2026-07-04 | The system gives A25 8+1, matching the workbook; §2.4 pseudo-code gives 9+0 because an 18:00 checkout has no band at or below 18:00. The system diverges from §2.4 pseudo-code toward the workbook (OR-AMCO-OT-THRESHOLD). |
| payroll / ot_holiday | 1 | -4.0000 | -4.0000 | product (suspected) / owner_ruling_needed | A11 2026-07-24 | All 1,265 classifications use contract-scope checkout_threshold on the payroll face; PRD v1.1 §1.1 describes checkout classification as billing-side and §2.4 resolves rules with a face. Friday therefore lands in holiday_seconds instead of expected payroll rest_day_seconds; owner to confirm design. |
| payroll / regular | 1 | 0.0000 | -1.0000 | uncertain (synthetic times) | A25 2026-07-04 | The system gives A25 8+1, matching the workbook; §2.4 pseudo-code gives 9+0 because an 18:00 checkout has no band at or below 18:00. The system diverges from §2.4 pseudo-code toward the workbook (OR-AMCO-OT-THRESHOLD). |

## Payslip line quantities

Monthly hour lines by alias and line code are compared with workbook totals and the written payroll mapping. Unit rates and observed multipliers remain on each alias/code row in `comparison.json` and on each source line in `system/payslips.json`; money amounts are not compared.

| Line code | System hours | Workbook/mapped hours | Written-rule hours | Source lines | Observed multiplier(s) |
|---|---:|---:|---:|---:|---|
| basic | 8655.5000 | 8655.5000 | 8656.5000 | 102 | 1 |
| overtime | 2071.0000 | 2071.0000 | 2070.0000 | 88 | 1.25 |
| rest_day_work | 0.0000 | 1759.0000 | 1759.0000 | 0 | — |
| holiday_work | 1759.0000 | 0.0000 | 0.0000 | 44 | 1.5 |

Friday pay readback: `holiday_work` / hour class `holiday` contains 1759 h at observed multiplier(s) 1.5; `rest_day_work` contains 0 h. The persisted payroll classification therefore paid the Friday hours as public-holiday work, not rest-day work.

## B-2 invoice preview totals

Preview blockers: 0 · preview line rows: 2165. Invoice issue status and number are in `system/invoice.json`.

| Billing class | Preview hours | Workbook hours | Δ hours | Source lines | Workbook line count |
|---|---:|---:|---:|---:|---:|
| regular | 8319.5000 | 8655.5000 | -336.0000 | 1046 | not supplied |
| ot | 1990.0000 | 2071.0000 | -81.0000 | 942 | not supplied |
| ot_holiday | 1759.0000 | 1759.0000 | 0.0000 | 177 | not supplied |

Source-line counts describe the billing lines included in the preview; the workbook has no invoice line-count field.

## Detail file

`comparison.json` contains one row per comparison × alias × date × class, source cells, system record IDs, and the blank adjudication column.
