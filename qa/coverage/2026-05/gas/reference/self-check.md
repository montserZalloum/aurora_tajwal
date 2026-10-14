# gas 2026-05 workbook self-check

Source: `docs/files-sent-from-them/GAS_Salary_5_2026.xlsx`. Employee rows: 17.

## Checks

- SALARY formula cells recomputed: 483/483 pass; 0 cached-value mismatch(es).
- Cross-sheet checks: 6/12 pass; 6 mismatch(es).
- Formula checks independently recompute every formula in SALARY rows 28–44. Cross-sheet checks compare the daily grid and classification buckets; match pattern rows 4–26 to required hours; reconcile advances, Sick, خصومات, manual SS cells, Friday and the excluded SS list; inspect the abandoned Sheet1 copy and row/person counts. Workbook exceptions and all other detected contradictions receive SI identifiers.
- Reconciliation: SALARY=17 rows → 17 persons / 17 normalized names / 17 employee numbers; الدوام=17 matched names, 0 ghosts; Friday=0 live day/slot cells; سلف=190 numbered ledger rows; Sick=27 names (1 cohort); خصومات=0 names; Sheet1=17 parallel rows.

## Source inconsistencies

- `SI-001` `source_inconsistency` — workbook-wide; BK35 is a literal instead of the row's >8 numeric-day formula; rule value 21.75, cell value 21.75..
- `SI-002` `source_inconsistency` — workbook-wide; BK36 is a literal instead of the row's >8 numeric-day formula; rule value 0, cell value 21.75..
- `SI-003` `source_inconsistency` — workbook-wide; BK37 is a literal instead of the row's >8 numeric-day formula; rule value 21.75, cell value 21.75..
- `SI-004` `source_inconsistency` — workbook-wide; BK43 is a literal instead of the row's >8 numeric-day formula; rule value 0, cell value 21.75..
- `SI-005` `source_inconsistency` — workbook-wide; BL32 has no VLOOKUP formula; the employee-number ledger lookup is 50 JOD..
- `SI-006` `source_inconsistency` — workbook-wide; BL33 has no VLOOKUP formula; the employee-number ledger lookup is 50 JOD..
- `SI-007` `source_inconsistency` — workbook-wide; BL38 has no VLOOKUP formula; the employee-number ledger lookup is 50 JOD..
- `SI-008` `source_inconsistency` — workbook-wide; BL41 has no VLOOKUP formula; the employee-number ledger lookup is 50 JOD..
- `SI-009` `source_inconsistency` — workbook-wide; BF41 is a literal 0 while the exact-name Sick lookup totals 48 hours..
- `SI-010` `source_inconsistency` — workbook-wide; SALARY!BO38 has no sum formula; its inputs sum to 0 JOD, so the net value is unchanged..
- `SI-011` `source_inconsistency` — workbook-wide; سلف row 137 names G12 but has no employee number; the SALARY lookup key cannot match its 60 JOD amount..
- `SI-012` `source_inconsistency` — workbook-wide; SALARY!B91:F105 is a retained manual SS list: 10 live shifters show the opposite GAS pattern, 2 names are absent from the active 17, and 4 active names are missing. It is excluded from the May payroll reference..
- `SI-013` `source_inconsistency` — workbook-wide; Friday day/slot grids are empty; SALARY!AV's شفتات branch reads Friday!AX, which has no header. Current PH and rest lines do not use that field, so AP stays 0..
- `SI-014` `source_inconsistency` — workbook-wide; Sheet1 repeats the daily grid but its pasted AG hours differ on 10/17 workers (+86.65 hours total); it uses 260/248 without the live pay lines, and all 17 net values differ (Sheet1 1,946.79 vs SALARY 2,438.25). Exclude it..
- `SI-015` `source_inconsistency` — workbook-wide; Two live channel labels are unrecognised by the summary, and the bank/علاونة COUNTIFs use the literal =BQ91 criterion and return zero..
- `SI-016` `source_inconsistency` — workbook-wide; The BJ89 self-check compares due total without BE; it passes here only because all active BE cells are zero..
- `SI-017` `source_inconsistency` — workbook-wide; The live employee BK formulas use >8, while unused template formulas below the cohort retain >16; a later employee would inherit a different SS threshold..
- `SI-018` `source_inconsistency` — workbook-wide; Unused template formulas in BG76:BG87 and BI75:BI87 use hard-coded 240-hour divisors instead of 8×31=248..
- `SI-019` `source_inconsistency` — workbook-wide; SALARY!AT is blank for all 17 active employees while Sheet1 records نوع العمل=عامل; no job title is given in SALARY..
- `SI-020` `source_inconsistency` — workbook-wide; Inactive Friday pattern lookups use $C$3:$D$24 or $C$3:$D$25 inconsistently; the live pattern block ends at row 6, so this did not change May amounts..
- `SI-021` `source_inconsistency` — workbook-wide; Friday!C1 is labelled راتب, but C3:C6 contain pattern codes and C27:C86 point to SALARY allowance column D; the adjacent D column returns pattern-day counts. The sheet is inactive for this payroll..

Full cell-level evidence: [`self-check.json`](self-check.json).
