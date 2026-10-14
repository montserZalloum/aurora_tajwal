# golden 2026-05 workbook self-check

Source: `docs/files-sent-from-them/Golden Salry_5_2026.xlsx`. Employee rows: 14.

## Checks

- SALARY formula cells recomputed: 372/372 pass; 0 cached-value mismatch(es).
- Cross-sheet checks: 132/150 pass; 18 mismatch(es).
Every existing SALARY formula in rows 27–40 is independently recomputed against the cached value. Cross-sheet checks cover salary/attendance day grids and class partition, pattern-to-required hours, Annual/SICK dates and totals, advances, deductions, Friday columns and the 14-person row/name reconciliation. The exception ledger carries 22 deleted formulas, two manual-over-formula cells, four person-specific SS thresholds, and the Friday ratio/double-dip review.
- Reconciliation: SALARY=14 rows → 14 persons / 14 unique normalized names; الدوام=14 named rows / 14 matched / 0 ghosts; Friday=14 named rows; Annual=14 named rows; SICK=14 named rows; الخصمات=14 named rows; سلف=0 named rows.
- Duplicate check: all 14 employee numbers and normalized names are unique; no duplicate or `1`-suffixed person row was found.

## Source inconsistencies

- `SI-001` `deleted_formula_cell` — D02; Column formula was deleted; source cell is blank and its cached formula result cannot be replayed from the workbook..
- `SI-002` `deleted_formula_cell` — D03; Column formula was deleted; source cell is blank and its cached formula result cannot be replayed from the workbook..
- `SI-003` `deleted_formula_cell` — D04; Column formula was deleted; source cell is blank and its cached formula result cannot be replayed from the workbook..
- `SI-004` `deleted_formula_cell` — D05; Column formula was deleted; source cell is blank and its cached formula result cannot be replayed from the workbook..
- `SI-005` `deleted_formula_cell` — D02; Column formula was deleted; source cell is blank and its cached formula result cannot be replayed from the workbook..
- `SI-006` `deleted_formula_cell` — D03; Column formula was deleted; source cell is blank and its cached formula result cannot be replayed from the workbook..
- `SI-007` `deleted_formula_cell` — D04; Column formula was deleted; source cell is blank and its cached formula result cannot be replayed from the workbook..
- `SI-008` `deleted_formula_cell` — D05; Column formula was deleted; source cell is blank and its cached formula result cannot be replayed from the workbook..
- `SI-009` `deleted_formula_cell` — D02; Column formula was deleted; source cell is blank and its cached formula result cannot be replayed from the workbook..
- `SI-010` `deleted_formula_cell` — D03; Column formula was deleted; source cell is blank and its cached formula result cannot be replayed from the workbook..
- `SI-011` `deleted_formula_cell` — D04; Column formula was deleted; source cell is blank and its cached formula result cannot be replayed from the workbook..
- `SI-012` `deleted_formula_cell` — D05; Column formula was deleted; source cell is blank and its cached formula result cannot be replayed from the workbook..
- `SI-013` `deleted_formula_cell` — D02; Column formula was deleted; source cell is blank and its cached formula result cannot be replayed from the workbook..
- `SI-014` `deleted_formula_cell` — D03; Column formula was deleted; source cell is blank and its cached formula result cannot be replayed from the workbook..
- `SI-015` `deleted_formula_cell` — D02; Column formula was deleted; source cell is blank and its cached formula result cannot be replayed from the workbook..
- `SI-016` `deleted_formula_cell` — D03; Column formula was deleted; source cell is blank and its cached formula result cannot be replayed from the workbook..
- `SI-017` `deleted_formula_cell` — D02; Column formula was deleted; source cell is blank and its cached formula result cannot be replayed from the workbook..
- `SI-018` `deleted_formula_cell` — D03; Column formula was deleted; source cell is blank and its cached formula result cannot be replayed from the workbook..
- `SI-019` `deleted_formula_cell` — D11; Employee social-security formula was deleted; the source cell is blank..
- `SI-020` `deleted_formula_cell` — D12; Employee social-security formula was deleted; the source cell is blank..
- `SI-021` `deleted_formula_cell` — D13; Employee social-security formula was deleted; the source cell is blank..
- `SI-022` `deleted_formula_cell` — D14; Employee social-security formula was deleted; the source cell is blank..
- `SI-023` `manual_value_without_formula` — D14; Manual gross on a zero-hours row; no formula remains; PD-430 treats it as a reasoned manual difference override..
- `SI-024` `manual_value_without_formula` — D04; Manual deduction with an empty الخصمات row; no formula remains; PD-430 treats it as a reasoned manual deduction override..
- `SI-025` `person_scope_ss_threshold` — D03; Person-specific live formula threshold; the workbook uses 16 for most rows, with this explicit exception..
- `SI-026` `person_scope_ss_threshold` — D04; Person-specific live formula threshold; the workbook uses 16 for most rows, with this explicit exception..
- `SI-027` `person_scope_ss_threshold` — D05; Person-specific live formula threshold; the workbook uses 16 for most rows, with this explicit exception..
- `SI-028` `person_scope_ss_threshold` — D10; Person-specific live formula threshold; the workbook uses 16 for most rows, with this explicit exception..
- `SI-029` `friday_ratio_template_and_double_dip` — workbook-wide; Audit §9 reports 14 mismatched Friday slots in monthly rows (+93.51 JOD); eight 48-hour Eid blocks include May 29 while F5 pays eight more hours. Aggregate details and source cells are cross-linked in cases.md..
- `SI-030` `cross_sheet_check_failed` — FRIDAY-EID-D01; friday_eid_allowance_to_recognised_ph_roster_hours.
- `SI-031` `cross_sheet_check_failed` — FRIDAY-DOUBLE-D01; eid_lump_and_f5_overlap_on_may_29.
- `SI-032` `cross_sheet_check_failed` — FRIDAY-EID-D02; friday_eid_allowance_to_recognised_ph_roster_hours.
- `SI-033` `cross_sheet_check_failed` — FRIDAY-DOUBLE-D02; eid_lump_and_f5_overlap_on_may_29.
- `SI-034` `cross_sheet_check_failed` — FRIDAY-GRID-D03; friday_duplicate_daily_grid_to_salary.
- `SI-035` `cross_sheet_check_failed` — FRIDAY-EID-D03; friday_eid_allowance_to_recognised_ph_roster_hours.
- `SI-036` `cross_sheet_check_failed` — FRIDAY-DOUBLE-D03; eid_lump_and_f5_overlap_on_may_29.
- `SI-037` `cross_sheet_check_failed` — DEDUCTION-D04; deductions_ledger_to_salary.
- `SI-038` `cross_sheet_check_failed` — FRIDAY-EID-D06; friday_eid_allowance_to_recognised_ph_roster_hours.
- `SI-039` `cross_sheet_check_failed` — FRIDAY-DOUBLE-D06; eid_lump_and_f5_overlap_on_may_29.
- `SI-040` `cross_sheet_check_failed` — FRIDAY-EID-D07; friday_eid_allowance_to_recognised_ph_roster_hours.
- `SI-041` `cross_sheet_check_failed` — FRIDAY-DOUBLE-D07; eid_lump_and_f5_overlap_on_may_29.
- `SI-042` `cross_sheet_check_failed` — FRIDAY-EID-D08; friday_eid_allowance_to_recognised_ph_roster_hours.
- `SI-043` `cross_sheet_check_failed` — FRIDAY-DOUBLE-D08; eid_lump_and_f5_overlap_on_may_29.
- `SI-044` `cross_sheet_check_failed` — FRIDAY-EID-D09; friday_eid_allowance_to_recognised_ph_roster_hours.
- `SI-045` `cross_sheet_check_failed` — FRIDAY-DOUBLE-D09; eid_lump_and_f5_overlap_on_may_29.
- `SI-046` `cross_sheet_check_failed` — FRIDAY-EID-D10; friday_eid_allowance_to_recognised_ph_roster_hours.
- `SI-047` `cross_sheet_check_failed` — FRIDAY-DOUBLE-D10; eid_lump_and_f5_overlap_on_may_29.

Full cell-level evidence: [`self-check.json`](self-check.json).
