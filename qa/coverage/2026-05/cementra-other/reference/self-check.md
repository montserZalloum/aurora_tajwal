# cementra-other 2026-05 workbook self-check

Source: `docs/files-sent-from-them/Cementra Other Salary_5_2026.xlsx`. Employee rows: 10.

## Checks

- SALARY formula cells recomputed: 298/298 pass; 0 cached-value mismatch(es).
- Cross-sheet checks: 119/126 pass; 7 mismatch(es).
- Cross-sheet checks compare SALARY F:AJ to الدوام and 5_2026 day-by-day; verify row classification, Friday!AU against SALARY AP, Friday/rest pay against the no-rest KK rule, advances ledger against posted BL/BM and BQ, Sick records against BF/BG, خصومات against BN, manual SS against the 16-attended-date default, and daily source summary metadata. Known disagreements remain visible as SI records.
- Reconciliation: SALARY=12 rows → 10 persons; 2 extra rows grouped; الدوام=12 rows; Friday=12 rows; 5_2026=17 named rows, 5 ghosts / 320 hours; سلف=190 numbered ledger rows; Sick=27 named rows (0 in SALARY cohort); خصومات=0 named rows.

## Source inconsistencies

- `SI-002` `daily_source_ghost_rows_without_salary_person` — workbook-wide; 5_2026 has 5 named rows outside the SALARY population; preserve them as ghosts and do not assign them to payroll people.
- `SI-003` `allowance_amount_differs_from_31_day_positive_basic_proration` — workbook-wide; SALARY BA differs from D × positive-basic dates ÷ KK's 31 days; retain the cached amount as workbook truth and use the written-rule candidate only pending owner ruling.
- `SI-004` `daily_source_summary_differs_from_salary_inputs` — workbook-wide; 5_2026 summary rate and/or allowance fields disagree with mapped SALARY inputs; daily hours are audited separately.
- `SI-005` `advance_ledger_number_differs_from_salary_number` — workbook-wide; The name-mapped سلف row uses a distinct employee number from SALARY; it is source evidence, not proof of a period repayment.
- `SI-006` `manual_ss_list_differs_from_daily_16_day_default` — workbook-wide; Manual SALARY BK entries do not match the 16-attended-date default exactly; confirm enrolment and registered wage per person.
- `SI-007` `corpus_twin_rate_change_interpretation_conflicts_with_overlapping_contract_rows` — O02; The hand-reviewed corpus describes a dated rate change, but May SALARY rows carry simultaneous positive hours under distinct job titles; classify them as concurrent contracts under PROMPT lesson 21.
- `SI-008` `corpus_twin_rate_change_interpretation_conflicts_with_overlapping_contract_rows` — O04; The hand-reviewed corpus describes a dated rate change, but May SALARY rows carry simultaneous positive hours under distinct job titles; classify them as concurrent contracts under PROMPT lesson 21.

Full cell-level evidence: [`self-check.json`](self-check.json).
