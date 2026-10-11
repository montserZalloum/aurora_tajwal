# Phosphate July 2026 case-to-row map

Case membership is taken from `docs/self-learning/cohorts/phosphate-2026-07/CASES.md`; SALARY row numbers are converted to run-safe aliases. `C05` expands the documented pattern families against the verified July reference; `C17` expands to the 39 rows with a positive source SS amount.

| Case | Behaviour | Workbook rows that show it (alias / SALARY row) |
|---|---|---|
| C01 | شفتات, fixed day crew (06–18) | E18 / R44, E20 / R46, E02 / R28, E03 / R29, E10 / R36, E15 / R41, E17 / R43, E26 / R52, E28 / R54, E36 / R62, E38 / R64 |
| C02 | شفتات, fixed night crew, shifts cross midnight (18–06) | E39 / R65, E01 / R27, E07 / R33, E29 / R55, E31 / R57, E32 / R58 |
| C03 | Rotating crew pattern — day block then night block (A3/A4/B3/B4) | E25 / R51, E09 / R35, E11 / R37, E19 / R45, E21 / R47, E23 / R49, E24 / R50, E34 / R60 |
| C04 | Two crews with different phase and required hours (A=168h, B=204h) | E18 / R44, E25 / R51, E39 / R65, E20 / R46 |
| C05 | Handover half-shift days (6h) | E18 / R44, E20 / R46, E25 / R51, E02 / R28, E03 / R29, E06 / R32, E09 / R35, E10 / R36, E11 / R37, E14 / R40, E15 / R41, E17 / R43, E19 / R45, E21 / R47, E23 / R49, E24 / R50, E26 / R52, E28 / R54, E30 / R56, E33 / R59, E34 / R60, E35 / R61, E36 / R62, E38 / R64 |
| C06 | Overtime on a rostered day | E18 / R44, E04 / R30, E06 / R32, E09 / R35, E10 / R36, E14 / R40, E15 / R41, E17 / R43, E26 / R52, E28 / R54, E30 / R56, E33 / R59, E35 / R61, E36 / R62 |
| C07 | Extra/second shift on the same day (double shift) | E18 / R44, E06 / R32, E30 / R56, E07 / R33, E09 / R35, E14 / R40, E17 / R43, E26 / R52, E28 / R54, E33 / R59, E35 / R61, E36 / R62 |
| C08 | Work on a rest day | E18 / R44, E04 / R30, E10 / R36, E12 / R38, E15 / R41, E28 / R54, E32 / R58 |
| C09 | Shortfall not covered by leave | E20 / R46, E39 / R65, E25 / R51, E01 / R27, E21 / R47, E23 / R49, E24 / R50, E36 / R62 |
| C10 | Annual leave paid within balance | E20 / R46, E39 / R65, E03 / R29, E10 / R36, E14 / R40, E26 / R52, E35 / R61, E38 / R64 |
| C11 | Annual leave beyond balance | E25 / R51, E24 / R50 |
| C12 | Sick leave | E39 / R65, E03 / R29 |
| C13 | Personal allowance entered by hand (BB) | E25 / R51, E08 / R34, E11 / R37, E13 / R39, E19 / R45, E23 / R49, E32 / R58, E38 / R64, E40 / R66 |
| C14 | Advance granted this month + instalment recovery | E25 / R51, E21 / R47, E26 / R52 |
| C15 | Advance recovery from an older advance only | E40 / R66 |
| C16 | Other deduction (BM) | E20 / R46 |
| C17 | Social security source formula at ≥8 COUNTed cells | E01 / R27, E02 / R28, E03 / R29, E04 / R30, E05 / R31, E06 / R32, E07 / R33, E08 / R34, E09 / R35, E10 / R36, E11 / R37, E12 / R38, E13 / R39, E14 / R40, E15 / R41, E17 / R43, E18 / R44, E19 / R45, E20 / R46, E21 / R47, E22 / R48, E23 / R49, E24 / R50, E25 / R51, E26 / R52, E27 / R53, E28 / R54, E29 / R55, E30 / R56, E31 / R57, E32 / R58, E33 / R59, E34 / R60, E35 / R61, E36 / R62, E37 / R63, E38 / R64, E39 / R65, E40 / R66 |
| C18 | Paid in cash, not bank | E25 / R51, E04 / R30, E16 / R42, E40 / R66 |
| C19 | Fingerprint vs sheet disagreement on a day | E25 / R51, E04 / R30, E21 / R47, E38 / R64 |
| C20 | شهري (monthly) pay with Friday ratio | E04 / R30 |
| C21 | يوميات on fixed non-crew patterns (T/F/KK) | E05 / R31, E12 / R38, E37 / R63 |
| C22 | Flat 8h ×31 pattern (MM), no fingerprint at all | E08 / R34, E13 / R39, E22 / R48, E40 / R66 |
| C23 | Zero hours all month, blank cells, net 0 | E16 / R42 |
| C24 | Zero hours but typed zeros, SS deducted, negative source net | E27 / R53 |
| C25 | Special pay formula for يوميات rest work ×1.5 | E12 / R38, E16 / R42 |
| C26 | Conflicting source records: 13 July in Sick and Annual | E39 / R65 |

## Rows not exercised by C01–C26

None. Every SALARY employee row 27–66 appears in at least one case row list.

## Additional source behaviours (C27+; not added to CASES.md)

| Proposed case | Behaviour and source evidence | Available row coverage / limitation |
|---|---|---|
| C27 | The workbook social-security threshold is `COUNT(F:AI)`: it counts typed zero cells but stops at day 30 and omits SALARY column AJ (31 July). | C24 covers typed-zero inclusion. Every July employee remains either above the 8-cell threshold without AJ or below it without AJ; no source row demonstrates an AJ-only threshold crossing. The boundary consequence is therefore not exercised in July. |
| C28 | Remaining-advance cells include repayment installments scheduled after July; written FR-PAY-10/BR-12 excludes future installments from the as-of balance. | E04 / SALARY!30, E21 / SALARY!47, E22 / SALARY!48, E25 / SALARY!51, E26 / SALARY!52, E40 / SALARY!66; use the reference's `advance_remaining` and `advances.recoveries` evidence. |

## Minimal UI cohort proposal

See `ui-cohort.json` for salary row, contract type, rate, pattern, required hours, covered cases and July transaction row evidence. The 11 aliases are: E04, E05, E12, E16, E18, E20, E25, E27, E37, E39, E40.

This is a minimum under the explicit case constraints: both C04 crews; C21 T/F/KK; one C22 no-fingerprint MM; one C19 mismatch; and the remaining case categories. The reverse C19 direction (E21 / E04 / E38) is only partially represented: E04 is already in the cohort, while E21 and E38 are not. The MM Shifts C22 variants are also outside the minimum. All other rows are represented by the reference and case matrix, but do not need a separate full UI pipeline to cover the 26 business cases.

Alias population: 40 employees; unexercised source rows: 0.
