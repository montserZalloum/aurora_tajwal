# jpmc-shadeeh 2026-07 workbook self-check

Source: `docs/files-sent-from-them/JPMC & Shadeeh Salary_7_2026.xlsx`. Employee rows: 27.

## Checks

- SALARY formula cells recomputed: 799/799 pass; 0 cached-value mismatch(es).
- Cross-sheet checks: 504/536 pass; 32 mismatch(es).
- Cross-sheet checks cover daily grid ↔ الدوام classification and totals, Friday manual slots and AP links, employee-number advances, Sick sums, SALARY pattern ↔ Roster day codes, reference-table joins, direct-link identities, BK formula presence, and the two stale pasted copies.
- Reconciliation: SALARY=27; الدوام=27 rows/27 matched; Friday=27 rows/27 matched; Sick=0 rows; سلف=164 rows/164 unique employee numbers; Roster=28 rows/22 salary aliases matched, 4 unmatched rows, 5 salary aliases missing; reference table=27 rows/26 matched, 1 salary aliases missing, 1 unmatched names; stale copies=2.

## Source inconsistencies

- `SI-001` `cross_sheet_check_failed` — ADVANCE-J02; employee number 52044 has `سلف` match '0' but BL29='50'.
- `SI-002` `cross_sheet_check_failed` — ADVANCE-J03; employee number 264568 has `سلف` match '0' but BL30='50'.
- `SI-003` `cross_sheet_check_failed` — ADVANCE-J05; employee number 284916 has `سلف` match '0' but BL32='175'.
- `SI-004` `cross_sheet_check_failed` — ADVANCE-J06; employee number 213711 has `سلف` match '0' but BL33='100'.
- `SI-005` `cross_sheet_check_failed` — ADVANCE-J15; employee number 284902 has `سلف` match '0' but BL42='70'.
- `SI-006` `cross_sheet_check_failed` — ADVANCE-J26; employee number 274879 has `سلف` match '0' but BL53='50'.
- `SI-007` `cross_sheet_check_failed` — AN-DAWAM-J02; AN29=None (formula None) vs CW3='78'.
- `SI-008` `cross_sheet_check_failed` — AN-DAWAM-J07; AN34=None (formula None) vs CW8='60'.
- `SI-009` `cross_sheet_check_failed` — AN-DAWAM-J08; AN35=None (formula None) vs CW9='81'.
- `SI-010` `cross_sheet_check_failed` — AN-DAWAM-J09; AN36=None (formula None) vs CW10='81'.
- `SI-011` `cross_sheet_check_failed` — AN-DAWAM-J10; AN37=None (formula None) vs CW11='40.5'.
- `SI-012` `cross_sheet_check_failed` — AN-DAWAM-J20; AN47=None (formula None) vs CW21='3'.
- `SI-013` `cross_sheet_check_failed` — AN-DAWAM-J21; AN48='27' (formula 27) vs CW22='6'.
- `SI-014` `cross_sheet_check_failed` — AN-DAWAM-J27; AN54=None (formula None) vs CW28='42'.
- `SI-015` `cross_sheet_check_failed` — AQ-DAWAM-J21; AQ48='0' (formula 0) vs ED22='27'.
- `SI-016` `cross_sheet_check_failed` — BK-FORMULA-PRESENCE; 12 expected BK formulas absent at J07:BK34, J10:BK37, J12:BK39, J13:BK40, J14:BK41, J16:BK43, J18:BK45, J19:BK46, J22:BK49, J23:BK50, J24:BK51, J25:BK52; manual value without formula: J27:BK54=45.
- `SI-017` `cross_sheet_check_failed` — REFERENCE-J01; B28 has no unique matching name row in SALARY!B92:B118.
- `SI-018` `cross_sheet_check_failed` — REFERENCE-J02; E29='M' vs E92='M5'.
- `SI-019` `cross_sheet_check_failed` — REFERENCE-J07; E34='M3' vs E97='M2'.
- `SI-020` `cross_sheet_check_failed` — REFERENCE-J08; E35='M4' vs E98='M3'.
- `SI-021` `cross_sheet_check_failed` — REFERENCE-J09; E36='M5' vs E99='M4'.
- `SI-022` `cross_sheet_check_failed` — REFERENCE-J10; E37='M2' vs E100='M4'.
- `SI-023` `cross_sheet_check_failed` — REFERENCE-J14; E41='M1' vs E104='M'.
- `SI-024` `cross_sheet_check_failed` — REFERENCE-J27; E54='M3' vs E118='M7'.
- `SI-025` `cross_sheet_check_failed` — ROSTER-PATTERN-J02; day 1: E3='OFF' vs F4='8'; day 2: F3='OFF' vs G4='8'; day 3: G3='D' vs H4=None; day 10: N3='D' vs O4=None; day 15: S3='OFF' vs T4='8'; day 16: T3='OFF' vs U4='8'; day 17: U3='D' vs V4=None; day 24: AB3='D' vs AC4=None.
- `SI-026` `cross_sheet_check_failed` — ROSTER-PATTERN-J07; day 9: M9='OFF' vs N8='8'; day 11: O9='D' vs P8=None; day 23: AA9='OFF' vs AB8='8'; day 25: AC9='D' vs AD8=None.
- `SI-027` `cross_sheet_check_failed` — ROSTER-RECONCILIATION; 28 Roster rows; unmatched/ghost rows 8, 13, 18, 21; SALARY aliases without Roster row: J06, J11, J12, J16, J19.
- `SI-028` `cross_sheet_check_failed` — SS-REFERENCE-J04; F94=None vs BK31='21.75' (formula '=IF(COUNT(F31:AJ31)>16,(C31*7.5%),0)').
- `SI-029` `cross_sheet_check_failed` — SS-REFERENCE-J14; F104='30' vs BK41=None (formula None).
- `SI-030` `cross_sheet_check_failed` — STALE-COPIES-PAIR; 701 person-day cells differ; both copies report 9393.63 hours and net 12130.87.
- `SI-031` `cross_sheet_check_failed` — STALE-Sheet1; 800 daily cells differ; live/stale grid sums 7885.5/8592.5; reported total hours 7885.5/9393.63; net 13894.81583985011401/12130.87.
- `SI-032` `cross_sheet_check_failed` — STALE-Sheet1 (2); 99 daily cells differ; live/stale grid sums 7885.5/7885.5; reported total hours 7885.5/9393.63; net 13894.81583985011401/12130.87.

Full cell-level evidence: [`self-check.json`](self-check.json).
