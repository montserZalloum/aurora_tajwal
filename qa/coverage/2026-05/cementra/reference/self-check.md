# cementra 2026-05 workbook self-check

Source: `docs/files-sent-from-them/Cementra Salary_5_2026.xlsx`. Employee rows: 61.

## Checks

- SALARY formula cells recomputed: 1720/1720 pass; 0 cached-value mismatch(es).
- Cross-sheet checks: 8/19 pass; 11 mismatch(es).
- Cross-sheet checks compare the SALARY day grid to row-addressed الدوام and Friday; recompute daily classifications and salary totals; check Friday AU against six slots plus Eid AV; reconcile advances, Sick, خصومات, sick-pay divisor and payment-channel counters; list ghosts, duplicate identity, row 88 outside totals, and Sheet1 formula/name/net status.
- Reconciliation: SALARY=61 rows → 61 row aliases / 60 normalized names; 61 unique employee numbers; الدوام=61 named rows (0 ghosts); Friday=60 named rows; Sick=27 named rows; سلف=190 numbered ledger rows; خصومات=0 named rows; Sheet1=60 abandoned rows; row(s) outside totals=[88].

## Source inconsistencies

- `SI-001` `duplicate_normalized_name_unresolved` — SALARY-IDENTITY-RECONCILIATION; duplicate_normalized_name_unresolved.
- `SI-002` `salary_attendance_row_link_conflict` — SALARY-GRID-ATTENDANCE; salary_attendance_row_link_conflict.
- `SI-003` `deleted_social_security_formulas` — SS-FORMULA-PRESENCE; deleted_social_security_formulas.
- `SI-004` `advance_ledger_salary_conflicts` — ADVANCE-LEDGER-RECONCILIATION; advance_ledger_salary_conflicts.
- `SI-005` `manual_sick_hours_missing_from_sick_sheet` — SICK-NAME-SUM; manual_sick_hours_missing_from_sick_sheet.
- `SI-006` `missing_daily_friday_ratio_formulas` — FRIDAY-DAILY-MISSING-SLOTS; missing_daily_friday_ratio_formulas.
- `SI-007` `abandoned_sheet1_diverges_from_salary` — SHEET1-ABANDONED-COPY; abandoned_sheet1_diverges_from_salary.
- `SI-008` `salary_total_control_contradiction` — SALARY-ROW90-CONTROLS; salary_total_control_contradiction.
- `SI-009` `sick_pay_divisor_differs_from_month_length` — SICK-PAY-DIVISOR; sick_pay_divisor_differs_from_month_length.
- `SI-010` `payment_channel_summary_incomplete_or_broken` — PAYMENT-CHANNEL-SUMMARY; payment_channel_summary_incomplete_or_broken.

Full cell-level evidence: [`self-check.json`](self-check.json).
