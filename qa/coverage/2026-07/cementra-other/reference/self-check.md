# cementra-other 2026-07 workbook self-check

Source: `docs/files-sent-from-them/Cementra Other Salary_7_2026.xlsx`. Employee rows: 14.

## Checks

- SALARY formula cells recomputed: 477/477 pass; 0 cached-value mismatch(es).
- Cross-sheet checks: 178/186 pass; 8 mismatch(es).
- Cross-sheet checks compare all 20 SALARY grids with their row-addressed الدوام and 7_2026 daily inputs, reproduce the BR-1 classification per row/day, link Friday AP to AU, check Sick and خصومات against salary amounts, reconcile numbered advances and manual balances, and report 7_2026-only ghost rows.
- Reconciliation: SALARY=20 rows → 14 persons; 6 extra rows grouped; الدوام=20 rows; Friday=20 rows; 7_2026=24 named rows, 4 ghosts / 280 hours; سلف=46 numbered ledger rows; Sick=0 named rows; خصومات=0 named rows.

## Source inconsistencies

- `SI-002` `daily_source_ghost_rows_without_salary_person` — workbook-wide; 7_2026 has four named employee rows outside the 20-row SALARY population; these are preserved as ghosts and not assigned to a payroll person..
- `SI-003` `salary_name_differs_from_daily_source_name` — workbook-wide; Suffix-1 twin markers in SALARY are intentionally absent from 7_2026 and are normalized for row reconciliation. C03 still has an unresolved spelling/order difference; the hours row-align but identity needs confirmation..
- `SI-004` `allowance_precision_metadata_differs_from_formula` — workbook-wide; Corpus unit records two-decimal allowance rounding metadata, while workbook SALARY BA formulas contain no ROUND and retain repeating decimal results. Expected value uses exact division before net truncation..
- `SI-005` `daily_source_summary_differs_from_salary_inputs` — workbook-wide; The 7_2026 summary rate and/or allowance fields do not match the corresponding SALARY inputs for mapped attendance rows. Daily hours and row mapping are audited separately..
- `SI-006` `advance_ledger_number_differs_from_salary_number` — workbook-wide; The mapped سلف employee number differs from or is blank beside SALARY!A; the hand-reviewed name-to-row mapping preserves the record, but the workbook has no common person key or voucher id..
- `SI-007` `manual_ss_list_differs_from_daily_16_day_default` — workbook-wide; The corpus says its 290 JOD manual list does not follow the daily-wage 16-date threshold exactly; three 16+ date aliases have no BK amount..

Full cell-level evidence: [`self-check.json`](self-check.json).
