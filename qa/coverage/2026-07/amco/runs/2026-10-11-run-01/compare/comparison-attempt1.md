# AMCO hour comparison

Period: `2026-07` · people: 51 · person-days: 1581

Payroll class source: `attendance_record + day_classification read-only SQL` · P-2 status: `not_computed` · runs: []
Billing class source: `B-1 UI run result + billing_classification/billing_line read-only SQL` · B-1 status: `complete` · run: `01M4NJBY37B5VVT5JCPG6SZA94` · candidates: 0 · lines: 0

Money is excluded. `class` is intentionally blank for adjudication.

## Matches and differences by comparison class

| Comparison / class | Cells | Matches workbook | Differs from workbook | Matches written rule | Differs from written rule |
|---|---:|---:|---:|---:|---:|
| payroll:regular | 1581 | 1581 | 0 | 1580 | 1 |
| payroll:ot | 1581 | 1581 | 0 | 1580 | 1 |
| payroll:ot_holiday | 1581 | 1404 | 177 | 1404 | 177 |
| payroll:rest_day | 1581 | 1404 | 177 | 1404 | 177 |
| billing:regular | 1581 | 493 | 1088 | 493 | 1088 |
| billing:ot | 1581 | 600 | 981 | 601 | 980 |
| billing:ot_holiday | 1581 | 1404 | 177 | 1404 | 177 |

## Top difference patterns

| Comparison / class | Cells | Δ vs workbook (h) | Δ vs written rule (h) | Suggested class | Examples | Reason |
|---|---:|---:|---:|---|---|---|
| billing / regular | 1060 | -8.0000 | -8.0000 | environment | A01 2026-07-01, A01 2026-07-02, A01 2026-07-04, A01 2026-07-05, A01 2026-07-06, A01 2026-07-07, A01 2026-07-08, A01 2026-07-09 | B-1 found no billable candidate records: the 51 employment contracts have no work_package_id and AMCO has no work_package, so the billing scope join from attendance_record to commercial_contract returns 0 of 1,265 July attendance records. |
| billing / ot | 870 | -2.0000 | -2.0000 | environment | A01 2026-07-01, A01 2026-07-02, A01 2026-07-04, A01 2026-07-05, A01 2026-07-06, A01 2026-07-07, A01 2026-07-08, A01 2026-07-09 | B-1 found no billable candidate records: the 51 employment contracts have no work_package_id and AMCO has no work_package, so the billing scope join from attendance_record to commercial_contract returns 0 of 1,265 July attendance records. |
| billing / ot_holiday | 145 | -10.0000 | -10.0000 | environment | A01 2026-07-03, A01 2026-07-10, A01 2026-07-17, A01 2026-07-24, A01 2026-07-31, A02 2026-07-03, A02 2026-07-10, A02 2026-07-17 | B-1 found no billable candidate records: the 51 employment contracts have no work_package_id and AMCO has no work_package, so the billing scope join from attendance_record to commercial_contract returns 0 of 1,265 July attendance records. |
| payroll / ot_holiday | 145 | -10.0000 | -10.0000 | owner_ruling_needed | A01 2026-07-03, A01 2026-07-10, A01 2026-07-17, A01 2026-07-24, A01 2026-07-31, A02 2026-07-03, A02 2026-07-10, A02 2026-07-17 | Workbook labels Friday work OT Holiday; this run classifies it as weekly rest-day work under the accepted roster pattern. |
| payroll / rest_day | 145 | 10.0000 | 10.0000 | owner_ruling_needed | A01 2026-07-03, A01 2026-07-10, A01 2026-07-17, A01 2026-07-24, A01 2026-07-31, A02 2026-07-03, A02 2026-07-10, A02 2026-07-17 | Workbook labels Friday work OT Holiday; this run classifies it as weekly rest-day work under the accepted roster pattern. |
| billing / ot | 110 | -3.0000 | -3.0000 | environment | A11 2026-07-02, A11 2026-07-05, A11 2026-07-06, A11 2026-07-07, A11 2026-07-08, A11 2026-07-12, A11 2026-07-13, A11 2026-07-15 | B-1 found no billable candidate records: the 51 employment contracts have no work_package_id and AMCO has no work_package, so the billing scope join from attendance_record to commercial_contract returns 0 of 1,265 July attendance records. |
| billing / ot_holiday | 19 | -11.0000 | -11.0000 | environment | A11 2026-07-17, A17 2026-07-24, A17 2026-07-31, A20 2026-07-31, A22 2026-07-24, A22 2026-07-31, A27 2026-07-03, A27 2026-07-10 | B-1 found no billable candidate records: the 51 employment contracts have no work_package_id and AMCO has no work_package, so the billing scope join from attendance_record to commercial_contract returns 0 of 1,265 July attendance records. |
| payroll / ot_holiday | 19 | -11.0000 | -11.0000 | owner_ruling_needed | A11 2026-07-17, A17 2026-07-24, A17 2026-07-31, A20 2026-07-31, A22 2026-07-24, A22 2026-07-31, A27 2026-07-03, A27 2026-07-10 | Workbook labels Friday work OT Holiday; this run classifies it as weekly rest-day work under the accepted roster pattern. |
| payroll / rest_day | 19 | 11.0000 | 11.0000 | owner_ruling_needed | A11 2026-07-17, A17 2026-07-24, A17 2026-07-31, A20 2026-07-31, A22 2026-07-24, A22 2026-07-31, A27 2026-07-03, A27 2026-07-10 | Workbook labels Friday work OT Holiday; this run classifies it as weekly rest-day work under the accepted roster pattern. |
| billing / regular | 11 | -6.0000 | -6.0000 | environment | A04 2026-07-05, A11 2026-07-14, A13 2026-07-23, A18 2026-07-11, A20 2026-07-21, A23 2026-07-11, A23 2026-07-21, A34 2026-07-04 | B-1 found no billable candidate records: the 51 employment contracts have no work_package_id and AMCO has no work_package, so the billing scope join from attendance_record to commercial_contract returns 0 of 1,265 July attendance records. |
| billing / regular | 10 | -7.0000 | -7.0000 | environment | A10 2026-07-11, A12 2026-07-05, A25 2026-07-16, A25 2026-07-30, A26 2026-07-05, A26 2026-07-09, A40 2026-07-05, A40 2026-07-09 | B-1 found no billable candidate records: the 51 employment contracts have no work_package_id and AMCO has no work_package, so the billing scope join from attendance_record to commercial_contract returns 0 of 1,265 July attendance records. |
| billing / ot_holiday | 8 | -8.0000 | -8.0000 | environment | A04 2026-07-03, A04 2026-07-24, A07 2026-07-10, A09 2026-07-10, A10 2026-07-31, A34 2026-07-24, A40 2026-07-31, A41 2026-07-31 | B-1 found no billable candidate records: the 51 employment contracts have no work_package_id and AMCO has no work_package, so the billing scope join from attendance_record to commercial_contract returns 0 of 1,265 July attendance records. |
| payroll / ot_holiday | 8 | -8.0000 | -8.0000 | owner_ruling_needed | A04 2026-07-03, A04 2026-07-24, A07 2026-07-10, A09 2026-07-10, A10 2026-07-31, A34 2026-07-24, A40 2026-07-31, A41 2026-07-31 | Workbook labels Friday work OT Holiday; this run classifies it as weekly rest-day work under the accepted roster pattern. |
| payroll / rest_day | 8 | 8.0000 | 8.0000 | owner_ruling_needed | A04 2026-07-03, A04 2026-07-24, A07 2026-07-10, A09 2026-07-10, A10 2026-07-31, A34 2026-07-24, A40 2026-07-31, A41 2026-07-31 | Workbook labels Friday work OT Holiday; this run classifies it as weekly rest-day work under the accepted roster pattern. |
| billing / ot_holiday | 2 | -7.0000 | -7.0000 | environment | A04 2026-07-31, A34 2026-07-17 | B-1 found no billable candidate records: the 51 employment contracts have no work_package_id and AMCO has no work_package, so the billing scope join from attendance_record to commercial_contract returns 0 of 1,265 July attendance records. |
| billing / ot_holiday | 2 | -9.0000 | -9.0000 | environment | A22 2026-07-03, A46 2026-07-03 | B-1 found no billable candidate records: the 51 employment contracts have no work_package_id and AMCO has no work_package, so the billing scope join from attendance_record to commercial_contract returns 0 of 1,265 July attendance records. |
| billing / regular | 2 | -5.0000 | -5.0000 | environment | A01 2026-07-25, A49 2026-07-25 | B-1 found no billable candidate records: the 51 employment contracts have no work_package_id and AMCO has no work_package, so the billing scope join from attendance_record to commercial_contract returns 0 of 1,265 July attendance records. |
| billing / regular | 2 | -6.5000 | -6.5000 | environment | A13 2026-07-02, A13 2026-07-28 | B-1 found no billable candidate records: the 51 employment contracts have no work_package_id and AMCO has no work_package, so the billing scope join from attendance_record to commercial_contract returns 0 of 1,265 July attendance records. |
| payroll / ot_holiday | 2 | -7.0000 | -7.0000 | owner_ruling_needed | A04 2026-07-31, A34 2026-07-17 | Workbook labels Friday work OT Holiday; this run classifies it as weekly rest-day work under the accepted roster pattern. |
| payroll / ot_holiday | 2 | -9.0000 | -9.0000 | owner_ruling_needed | A22 2026-07-03, A46 2026-07-03 | Workbook labels Friday work OT Holiday; this run classifies it as weekly rest-day work under the accepted roster pattern. |
| payroll / rest_day | 2 | 7.0000 | 7.0000 | owner_ruling_needed | A04 2026-07-31, A34 2026-07-17 | Workbook labels Friday work OT Holiday; this run classifies it as weekly rest-day work under the accepted roster pattern. |
| payroll / rest_day | 2 | 9.0000 | 9.0000 | owner_ruling_needed | A22 2026-07-03, A46 2026-07-03 | Workbook labels Friday work OT Holiday; this run classifies it as weekly rest-day work under the accepted roster pattern. |
| billing / ot | 1 | -1.0000 | 0.0000 | environment | A25 2026-07-04 | B-1 found no billable candidate records: the 51 employment contracts have no work_package_id and AMCO has no work_package, so the billing scope join from attendance_record to commercial_contract returns 0 of 1,265 July attendance records. |
| billing / ot_holiday | 1 | -4.0000 | -4.0000 | environment | A11 2026-07-24 | B-1 found no billable candidate records: the 51 employment contracts have no work_package_id and AMCO has no work_package, so the billing scope join from attendance_record to commercial_contract returns 0 of 1,265 July attendance records. |
| billing / regular | 1 | -4.0000 | -4.0000 | environment | A30 2026-07-23 | B-1 found no billable candidate records: the 51 employment contracts have no work_package_id and AMCO has no work_package, so the billing scope join from attendance_record to commercial_contract returns 0 of 1,265 July attendance records. |
| billing / regular | 1 | -4.5000 | -4.5000 | environment | A12 2026-07-02 | B-1 found no billable candidate records: the 51 employment contracts have no work_package_id and AMCO has no work_package, so the billing scope join from attendance_record to commercial_contract returns 0 of 1,265 July attendance records. |
| billing / regular | 1 | -8.0000 | -9.0000 | environment | A25 2026-07-04 | B-1 found no billable candidate records: the 51 employment contracts have no work_package_id and AMCO has no work_package, so the billing scope join from attendance_record to commercial_contract returns 0 of 1,265 July attendance records. |
| payroll / ot | 1 | 0.0000 | 1.0000 | uncertain (synthetic times) | A25 2026-07-04 | A25's synthetic 09:00–18:00 span falls before the 19:00 checkout band; the workbook's 8+1 and written band rule's 9+0 require an owner ruling. |
| payroll / ot_holiday | 1 | -4.0000 | -4.0000 | owner_ruling_needed | A11 2026-07-24 | Workbook labels Friday work OT Holiday; this run classifies it as weekly rest-day work under the accepted roster pattern. |
| payroll / regular | 1 | 0.0000 | -1.0000 | uncertain (synthetic times) | A25 2026-07-04 | A25's synthetic 09:00–18:00 span falls before the 19:00 checkout band; the workbook's 8+1 and written band rule's 9+0 require an owner ruling. |
| payroll / rest_day | 1 | 4.0000 | 4.0000 | owner_ruling_needed | A11 2026-07-24 | Workbook labels Friday work OT Holiday; this run classifies it as weekly rest-day work under the accepted roster pattern. |

## Detail file

`comparison.json` contains one row per comparison × alias × date × class, source cells, system record IDs, and the blank adjudication column.
