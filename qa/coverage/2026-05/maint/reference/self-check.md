# maint 2026-05 workbook self-check

Source: `docs/files-sent-from-them/Maint_Salary_5_2026.xlsx`. Employee rows: 42.

## Checks

- SALARY formula cells recomputed: 1251/1251 pass; 0 cached-value mismatch(es).
- Cross-sheet checks: 780/794 pass; 14 mismatch(es).
- Formula checks cover every formula cell in a named SALARY employee row; the blank row slot remains in reconciliation.
- Cross-sheet checks cover daily grid/classification, formula summaries, pattern hours, Friday slots/grid, Annual, Sick, advances, deductions, client roster and Sheet1.

## Source inconsistencies

- `SI-001` `client_duty_label_conflicts_with_salary_monthly_type` — workbook-wide; Client roster duty is 12*2 while every matched SALARY row is شهري with 8-hour pattern cells; no pay model is inferred from the duty label..
- `SI-002` `client_duty_label_conflicts_with_salary_monthly_type` — workbook-wide; Client roster duty is 6*1 while every matched SALARY row is شهري with 8-hour pattern cells; no pay model is inferred from the duty label..
- `SI-003` `client_roster_pattern_code_differs` — N06; The source pattern labels differ, although the daily schedule templates are equivalent..
- `SI-004` `corpus_report_exception` — N02; The corpus records a manual value equal to the formula counterfactual; retain the exception-ledger provenance without treating the amount as divergent..
- `SI-005` `corpus_report_exception` — N11; Manual SS value differs from the corpus formula counterfactual..
- `SI-006` `corpus_report_exception` — N12; The corpus records a deleted formula whose zero equals the counterfactual; retain the exception-ledger provenance..
- `SI-007` `corpus_report_exception` — N29; Manual SS value differs from the corpus formula counterfactual..
- `SI-008` `corpus_report_exception` — N31; Manual SS value differs from the corpus formula counterfactual..
- `SI-009` `corpus_report_exception` — N35; Manual deduction amount has no matching named خصومات ledger row..
- `SI-010` `corpus_report_exception` — N38; Manual deduction amount differs from the named خصومات ledger row..
- `SI-011` `corpus_report_exception` — N39; Deleted SS formula cell differs from the corpus formula counterfactual..
- `SI-012` `corpus_report_exception` — N41; The corpus records a deleted formula whose zero equals the counterfactual; retain the exception-ledger provenance..
- `SI-013` `cross_sheet_reconciliation_failed` — N05; Cross-sheet check FRIDAY-GRID-N05 did not reconcile..
- `SI-014` `cross_sheet_reconciliation_failed` — N07; Cross-sheet check SICK-DATE-CAPACITY-N07 did not reconcile..
- `SI-015` `cross_sheet_reconciliation_failed` — N13; Cross-sheet check SHEET1-TOTAL-N13 did not reconcile..
- `SI-016` `cross_sheet_reconciliation_failed` — N25; Cross-sheet check SHEET1-TOTAL-N25 did not reconcile..
- `SI-017` `cross_sheet_reconciliation_failed` — N37; Cross-sheet check FRIDAY-GRID-N37 did not reconcile..
- `SI-018` `cross_sheet_reconciliation_failed` — N42; Cross-sheet check SHEET1-TOTAL-N42 did not reconcile..
- `SI-019` `cross_sheet_reconciliation_failed` — RECONCILIATION; Cross-sheet check MP-RECONCILIATION did not reconcile..
- `SI-020` `cross_sheet_reconciliation_failed` — RECONCILIATION; Cross-sheet check SHEET1-RECONCILIATION did not reconcile..
- `SI-021` `department_trailing_whitespace` — N01; Raw department has trailing whitespace; normalized value is retained separately..
- `SI-022` `department_trailing_whitespace` — N02; Raw department has trailing whitespace; normalized value is retained separately..
- `SI-023` `department_trailing_whitespace` — N03; Raw department has trailing whitespace; normalized value is retained separately..
- `SI-024` `department_trailing_whitespace` — N04; Raw department has trailing whitespace; normalized value is retained separately..
- `SI-025` `department_trailing_whitespace` — N05; Raw department has trailing whitespace; normalized value is retained separately..
- `SI-026` `department_trailing_whitespace` — N06; Raw department has trailing whitespace; normalized value is retained separately..
- `SI-027` `department_trailing_whitespace` — N07; Raw department has trailing whitespace; normalized value is retained separately..
- `SI-028` `department_trailing_whitespace` — N08; Raw department has trailing whitespace; normalized value is retained separately..
- `SI-029` `department_trailing_whitespace` — N09; Raw department has trailing whitespace; normalized value is retained separately..
- `SI-030` `department_trailing_whitespace` — N10; Raw department has trailing whitespace; normalized value is retained separately..
- `SI-031` `department_trailing_whitespace` — N11; Raw department has trailing whitespace; normalized value is retained separately..
- `SI-032` `department_trailing_whitespace` — N12; Raw department has trailing whitespace; normalized value is retained separately..
- `SI-033` `department_trailing_whitespace` — N13; Raw department has trailing whitespace; normalized value is retained separately..
- `SI-034` `department_trailing_whitespace` — N14; Raw department has trailing whitespace; normalized value is retained separately..
- `SI-035` `department_trailing_whitespace` — N15; Raw department has trailing whitespace; normalized value is retained separately..
- `SI-036` `department_trailing_whitespace` — N16; Raw department has trailing whitespace; normalized value is retained separately..
- `SI-037` `department_trailing_whitespace` — N17; Raw department has trailing whitespace; normalized value is retained separately..
- `SI-038` `department_trailing_whitespace` — N18; Raw department has trailing whitespace; normalized value is retained separately..
- `SI-039` `department_trailing_whitespace` — N19; Raw department has trailing whitespace; normalized value is retained separately..
- `SI-040` `department_trailing_whitespace` — N20; Raw department has trailing whitespace; normalized value is retained separately..
- `SI-041` `department_trailing_whitespace` — N21; Raw department has trailing whitespace; normalized value is retained separately..
- `SI-042` `department_trailing_whitespace` — N22; Raw department has trailing whitespace; normalized value is retained separately..
- `SI-043` `department_trailing_whitespace` — N23; Raw department has trailing whitespace; normalized value is retained separately..
- `SI-044` `department_trailing_whitespace` — N24; Raw department has trailing whitespace; normalized value is retained separately..
- `SI-045` `department_trailing_whitespace` — N25; Raw department has trailing whitespace; normalized value is retained separately..
- `SI-046` `department_trailing_whitespace` — N26; Raw department has trailing whitespace; normalized value is retained separately..
- `SI-047` `department_trailing_whitespace` — N27; Raw department has trailing whitespace; normalized value is retained separately..
- `SI-048` `department_trailing_whitespace` — N28; Raw department has trailing whitespace; normalized value is retained separately..
- `SI-049` `department_trailing_whitespace` — N29; Raw department has trailing whitespace; normalized value is retained separately..
- `SI-050` `department_trailing_whitespace` — N30; Raw department has trailing whitespace; normalized value is retained separately..
- `SI-051` `department_trailing_whitespace` — N31; Raw department has trailing whitespace; normalized value is retained separately..
- `SI-052` `department_trailing_whitespace` — N32; Raw department has trailing whitespace; normalized value is retained separately..
- `SI-053` `department_trailing_whitespace` — N33; Raw department has trailing whitespace; normalized value is retained separately..
- `SI-054` `department_trailing_whitespace` — N34; Raw department has trailing whitespace; normalized value is retained separately..
- `SI-055` `department_trailing_whitespace` — N35; Raw department has trailing whitespace; normalized value is retained separately..
- `SI-056` `department_trailing_whitespace` — N36; Raw department has trailing whitespace; normalized value is retained separately..
- `SI-057` `department_trailing_whitespace` — N37; Raw department has trailing whitespace; normalized value is retained separately..
- `SI-058` `department_trailing_whitespace` — N38; Raw department has trailing whitespace; normalized value is retained separately..
- `SI-059` `department_trailing_whitespace` — N39; Raw department has trailing whitespace; normalized value is retained separately..
- `SI-060` `department_trailing_whitespace` — N40; Raw department has trailing whitespace; normalized value is retained separately..
- `SI-061` `department_trailing_whitespace` — N41; Raw department has trailing whitespace; normalized value is retained separately..
- `SI-062` `department_trailing_whitespace` — N42; Raw department has trailing whitespace; normalized value is retained separately..
- `SI-063` `duplicate_pattern_templates` — workbook-wide; Pattern M is cell-identical to MHD4; this is a workbook-only duplicate label..
- `SI-064` `salary_person_absent_from_client_roster` — N12; The salary person has no client roster row; SALARY pattern is retained and PH-block schedule is inferred from its cycle..
- `SI-065` `salary_person_absent_from_client_roster` — N31; The salary person has no client roster row; SALARY pattern is retained and PH-block schedule is inferred from its cycle..
- `SI-066` `salary_person_absent_from_client_roster` — N41; The salary person has no client roster row; SALARY pattern is retained and PH-block schedule is inferred from its cycle..
- `SI-067` `sheet1_daily_grid_disagrees_with_salary` — N05; Sheet1 is a parallel flat-rate workbook calculation; its daily hours differ from the primary SALARY grid..
- `SI-068` `sheet1_daily_grid_disagrees_with_salary` — N13; Sheet1 is a parallel flat-rate workbook calculation; its daily hours differ from the primary SALARY grid..
- `SI-069` `sheet1_daily_grid_disagrees_with_salary` — N37; Sheet1 is a parallel flat-rate workbook calculation; its daily hours differ from the primary SALARY grid..
- `SI-070` `sheet1_daily_grid_disagrees_with_salary` — N37; Sheet1 is a parallel flat-rate workbook calculation; its daily hours differ from the primary SALARY grid..
- `SI-071` `sheet1_daily_grid_disagrees_with_salary` — N37; Sheet1 is a parallel flat-rate workbook calculation; its daily hours differ from the primary SALARY grid..
- `SI-072` `sheet1_daily_grid_disagrees_with_salary` — N37; Sheet1 is a parallel flat-rate workbook calculation; its daily hours differ from the primary SALARY grid..
- `SI-073` `mp_ph_status_disagrees_with_salary_pattern_cycle` — N03; MP D/N/OFF remains source-only. The payroll PH work/rest status follows the SALARY pattern cycle..
- `SI-074` `mp_ph_status_disagrees_with_salary_pattern_cycle` — N03; MP D/N/OFF remains source-only. The payroll PH work/rest status follows the SALARY pattern cycle..

Full cell-level evidence: [`self-check.json`](self-check.json).
