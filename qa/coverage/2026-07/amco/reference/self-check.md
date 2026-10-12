# AMCO reference self-check

- Employees: **51**; workbook person-days: **1581**.
- Formula cells recomputed against cached values: **281**; mismatches: **0**.
- Row/day class conservation checks: **1581**; mismatches: **0**.
- Totals rows 162–165: **128** cached cells checked; mismatches: **0**.
- Row 162 versus rows 163–165 conservation: **32** columns; mismatches: **0**.
- Source inconsistencies: **10** listed; raw-grid class rule violations: **0**.

## Formula and aggregate checks

| Check | Result | Evidence |
|---|---:|---|
| Cached formula cells | 281 / 281 | AJ for 153 employee class rows; 128 cells in rows 162–165 |
| Formula mismatches | 0 | Every AJ and totals-row formula recomputed from E:AI raw values |
| Person-day conservation | 1581 / 1581 | Regular + OT + OT Holiday equals recorded daily total |
| Grid-rule violations | 0 | Friday and class exclusivity checks |

## Monthly hours

| Class | Workbook total | Source cell |
|---|---:|---|
| Regular | 8655.5 | 7-2026!AJ163 |
| OT | 2071 | 7-2026!AJ164 |
| OT Holiday | 1759 | 7-2026!AJ165 |
| All hours | 12485.5 | 7-2026!AJ162 |

## Independent audit cross-check

- Cross-check result: **pass** against the corpus unit and committed AMCO audit.
- The prior audit reports 281 formula cells, 1581 signed person-days, zero arithmetic differences, and 3 notation differences.
- Signed-paper total: **12484.9**; workbook AJ162 total: **12485.5**.
- Its 313 aggregate checks reconcile as 281 formula-cell recomputations plus 32 column-level conservation checks.

## Source inconsistencies

| ID | Kind | Alias / date | Detail |
|---|---|---|---|
| AMCO-GRID-01 | employee_name_has_surrounding_whitespace | A27 | The source name contains leading or trailing whitespace; the raw value is retained. |
| AMCO-GRID-02 | category_differs_within_employee_block | A41 | Category cells differ within the three-row block: ['Housekeeping', 'Housekeeping', 'housekeeping']. |
| AMCO-PAPER-01 | signed_paper_hhmm_written_as_decimal | A12 / 2026-07-02 | The signed sheet writes 4.3 as clock-style decimal notation; the workbook records 4.5 decimal hours. This is a notation/source discrepancy, not a cached-formula mismatch. |
| AMCO-PAPER-02 | signed_paper_hhmm_written_as_decimal | A13 / 2026-07-02 | The signed sheet writes 6.3 as clock-style decimal notation; the workbook records 6.5 decimal hours. This is a notation/source discrepancy, not a cached-formula mismatch. |
| AMCO-PAPER-03 | signed_paper_hhmm_written_as_decimal | A13 / 2026-07-28 | The signed sheet writes 6.3 as clock-style decimal notation; the workbook records 6.5 decimal hours. This is a notation/source discrepancy, not a cached-formula mismatch. |
| AMCO-PAPER-04 | signed_month_total_differs_from_workbook | — | The 31 signed-sheet totals sum to 12484.9 hours; the workbook total is 12485.5 hours, a 0.6-hour difference attributable to the three notation cells AMCO-PAPER-01 through AMCO-PAPER-03. |
| AMCO-PAPER-05 | daily_sheet_headcount_disagrees_with_working_rows | — | The 2026-07-12 sheet prints 36 people while its working rows and printed 280 regular hours support 35; the workbook grid uses the working rows. |
| AMCO-PAPER-06 | signed_sheet_name_has_no_workbook_block | — | The 2026-07-01 signed sheet lists BASAR MAHER MUFIJH ALMAISH as OFF; this person is absent from all 51 workbook blocks and the other 30 sheets. |
| AMCO-PAPER-07 | blank_consolidated_days_do_not_identify_absence_or_employment | — | Five people first appear after July 1 and two stop appearing before July 31; the audit also found 111 employee-days absent from the signed sheet roster. Blank workbook cells do not distinguish absence, not-yet-employed, departure, or an omitted daily row. |
| AMCO-PAPER-08 | daily_job_code_not_preserved_in_monthly_category | A27 | The signed daily sheets show employee A27 as SV on July 10, 13, 17, 24 and 31 while supervisor A36 is OFF; the workbook retains A27 under Expact Housekeeping on all three rows. |

The 281 formula checks prove the workbook’s formulas reproduce its raw grid and caches. The signed-paper differences are separately labelled source inconsistencies; they do not count as formula mismatches.
