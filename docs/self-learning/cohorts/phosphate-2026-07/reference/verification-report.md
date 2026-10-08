# Phosphate July 2026 reference verification

- Employees extracted: **40** (SALARY rows 27–66).
- Formula and reference checks: **1161**; passed **1161**; unexplained mismatches **0**.
- Source inconsistencies: **36** recorded with source cells.
- Client verifier report cross-check: **pass** (the written report states 15,485 cells matched).
- Sensitive banking and identity fields omitted: IBAN, SWIFT, national ID, phone, and badge number.

## Recomputed payroll formulas

For every formula cell in SALARY rows 27–66, the builder reads the current formula text, recomputes the result from source inputs, and compares it with the cached workbook value at a 1e-9 numeric tolerance. The audit includes daily total, required hours, classified hours, premiums, allowances, leave pay, gross, social security, deductions, net, and bank net.

The workbook formula rules include: Shifts basic uses salary ÷ required hours; overtime and rest premiums use the formula in each row (including the two daily-wage rest overrides); leave uses a fixed ÷240 divisor; social security uses 7.5% when COUNT(F:AI) ≥ 8; bank net is TRUNC(net, 2). These are reference formulas, not system rulings.

## Source inconsistencies

| ID | Kind | Alias / date | Cells | Effect or handling |
|---|---|---|---|---|
| SI-001 | aggregate_formula_contains_literal_division_error | — / — | SALARY!BA86 | BA86 embeds #DIV/0! inside IFERROR; current output is coincidentally correct because allowance lines are zero |
| SI-002 | aggregate_formula_not_a_column_total | — / — | SALARY!BF86 | BF86 uses BE86/3/(240)*C86 and omits the row-pay subtotal |
| SI-003 | missing_aggregate_formula | — / — | SALARY!AX86 | AX86 is blank |
| SI-004 | missing_aggregate_formula | — / — | SALARY!BE86 | BE86 is blank |
| SI-005 | missing_aggregate_formula | — / — | SALARY!BG86 | BG86 is blank |
| SI-006 | payment_channel_count_control_is_false | — / — | SALARY!BQ90, SALARY!A27, SALARY!A85 | recorded as a source inconsistency |
| SI-007 | transaction_presence_disagrees_with_salary_hours | E04 / 2026-07-27 | SALARY!AF30, 20260804!A:J639 | transaction row(s) present |
| SI-008 | transaction_presence_disagrees_with_salary_hours | E21 / 2026-07-30 | SALARY!AI47, 20260804!A:J356, 20260804!A:J357 | transaction row(s) present |
| SI-009 | transaction_presence_disagrees_with_salary_hours | E25 / 2026-07-15 | SALARY!T51, 20260804!A:J338 | transaction row(s) present |
| SI-010 | allowance_link_points_to_another_row | E31 / — | SALARY!BA57, البدلات!AL56, البدلات!B56 | recorded as a source inconsistency |
| SI-011 | sick_balance_formula_references_adjacent_row | E31 / — | Sick!AK32 | none on July pay; affects displayed carry-forward balance |
| SI-012 | allowance_link_points_to_another_row | E32 / — | SALARY!BA58, البدلات!AL57, البدلات!B57 | recorded as a source inconsistency |
| SI-013 | sick_balance_formula_references_adjacent_row | E32 / — | Sick!AK33 | none on July pay; affects displayed carry-forward balance |
| SI-014 | allowance_link_points_to_another_row | E33 / — | SALARY!BA59, البدلات!AL58, البدلات!B58 | recorded as a source inconsistency |
| SI-015 | sick_balance_formula_references_adjacent_row | E33 / — | Sick!AK34 | none on July pay; affects displayed carry-forward balance |
| SI-016 | allowance_link_points_to_another_row | E34 / — | SALARY!BA60, البدلات!AL59, البدلات!B59 | recorded as a source inconsistency |
| SI-017 | sick_balance_formula_references_adjacent_row | E34 / — | Sick!AK35 | none on July pay; affects displayed carry-forward balance |
| SI-018 | allowance_link_points_to_another_row | E35 / — | SALARY!BA61, البدلات!AL60, البدلات!B60 | recorded as a source inconsistency |
| SI-019 | sick_balance_formula_references_adjacent_row | E35 / — | Sick!AK36 | none on July pay; affects displayed carry-forward balance |
| SI-020 | allowance_link_points_to_another_row | E36 / — | SALARY!BA62, البدلات!AL61, البدلات!B61 | recorded as a source inconsistency |
| SI-021 | sick_balance_formula_references_adjacent_row | E36 / — | Sick!AK37 | none on July pay; affects displayed carry-forward balance |
| SI-022 | sick_balance_formula_references_adjacent_row | E36 / — | Sick!AL37 | none on July pay; affects displayed carry-forward balance |
| SI-023 | allowance_link_points_to_another_row | E37 / — | SALARY!BA63, البدلات!AL62, البدلات!B62 | recorded as a source inconsistency |
| SI-024 | sick_balance_formula_references_adjacent_row | E37 / — | Sick!AK38 | none on July pay; affects displayed carry-forward balance |
| SI-025 | sick_balance_formula_references_adjacent_row | E37 / — | Sick!AL38 | none on July pay; affects displayed carry-forward balance |
| SI-026 | allowance_link_points_to_another_row | E38 / — | SALARY!BA64, البدلات!AL63, البدلات!B63 | recorded as a source inconsistency |
| SI-027 | sick_balance_formula_references_adjacent_row | E38 / — | Sick!AK39 | none on July pay; affects displayed carry-forward balance |
| SI-028 | sick_balance_formula_references_adjacent_row | E38 / — | Sick!AL39 | none on July pay; affects displayed carry-forward balance |
| SI-029 | transaction_presence_disagrees_with_salary_hours | E38 / 2026-07-26 | SALARY!AE64 | no transaction row on this date |
| SI-030 | allowance_link_points_to_another_row | E39 / — | SALARY!BA65, البدلات!AL64, البدلات!B64 | recorded as a source inconsistency |
| SI-031 | sick_balance_formula_references_adjacent_row | E39 / — | Sick!AK40 | none on July pay; affects displayed carry-forward balance |
| SI-032 | sick_balance_formula_references_adjacent_row | E39 / — | Sick!AL40 | none on July pay; affects displayed carry-forward balance |
| SI-033 | annual_and_sick_leave_overlap | E39 / 2026-07-13 | Annual!P40, Sick!P40 | keep both rows in the reference; owner/client decides which record governs |
| SI-034 | allowance_link_points_to_another_row | E40 / — | SALARY!BA66, البدلات!AL65, البدلات!B65 | recorded as a source inconsistency |
| SI-035 | sick_balance_formula_references_adjacent_row | E40 / — | Sick!AK41 | none on July pay; affects displayed carry-forward balance |
| SI-036 | sick_balance_formula_references_adjacent_row | E40 / — | Sick!AL41 | none on July pay; affects displayed carry-forward balance |

## Independent source controls

- Cross-workbook presence comparison follows the verified transaction mapping and lists the four known Phosphate attendance-presence disagreements as source inconsistencies.
- July has no public-holiday work in the payroll sheet. The linked allowance result column is blank, so the sheet allowance line is zero in all 40 employee rows.
- Annual and sick leave remain separate source records. The 13 July overlap is retained in both records; no choice is made in this reference.
- Row aliases are generated in SALARY row order: E01 = row 27 … E40 = row 66. The QA run folder contains aliases and row numbers only.

## Formula mismatches

No unexplained formula mismatches.
