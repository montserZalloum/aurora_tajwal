# Cementra Other — synthetic punches, July 2026

Source: `docs/files-sent-from-them/Cementra Other Salary_7_2026.xlsx`, mapped SALARY contract rows and their `F:AJ` grids. The workbook has hours, not clocks; all times below are synthetic conventions in Asia/Amman. The reader's row map and the 7_2026 mirror checks are in [`reference/employees.json`](../reference/employees.json) and [`reference/self-check.json`](../reference/self-check.json).

## Shift types the UI lane must create

| Shift code | IN | OUT for an 8 h shift | Break | Contract role | Work Code |
|---|---:|---:|---:|---|---|
| `kk-day-8h` | 08:00 | 16:00 | none / 00:00 | P, earlier non-«1» SALARY row | `CEMO-P` |
| `kk-eve-8h` | 16:00 | 00:00 next date | none / 00:00 | S, concurrent «1» SALARY row | `CEMO-S` |

The shift starts are conventions; no workbook clock time exists. For every row-day with `h > 0`, emit one pair for that contract: P starts at 08:00; S starts at 16:00; OUT = IN + row hours. Zero row-hours produce no punches. The `Work Code` / `Work Code Alias` pair attributes each event to its P or S contract under FR-EMP-15. Each person uses one badge across contracts under FR-EMP-1: e.g. C07 P and S both use `CEMO-OTHER-C07`. Requirements FR-EMP-1/15 and PRD §5.3.1 define person badge mapping and Work Code attribution; they do not map a badge to a contract.

C06 Jul 1 demonstrates the pair schedule: P row 34 is 08:00–10:00; S row 41 is 16:00–08:00 on Jul 2. The intervals meet neither overlap nor exceed 24 hours. The generator self-test checked all 325 positive contract-days: **0 same-person interval overlaps, 0 contract-days over 24 hours, 0 person-days over 24 hours**.

## Pattern assignments the UI lane must create

| Workbook pattern | Contracts | Work/rest days | Required hours | Linked shift |
|---|---|---|---:|---|
| `KK` | Every P contract | Saturday–Thursday work, Friday rest | 8 h/day × 26 = 208 | `kk-day-8h` |
| `KK` | Every S contract | Saturday–Thursday work, Friday rest | 8 h/day × 26 = 208 | `kk-eve-8h` |
| `M` | Unused July template | Same 26 × 8 h shape; no employee contract assigned | 208 | none |

The UI lane should assign a separate KK schedule window to each contract (P day / S evening) while preserving the workbook pattern code `KK`. The 16:00 evening start follows C01's explicit morning/evening titles and creates non-overlapping attribution windows; other rows have no time evidence. No break is invented.

## Contract-day exceptions visible in the workbook

The tables below list every positive Friday, short rostered day, and long weekday (>8 h). Long-day entries show excess above the 8-hour KK day.

| Person / contract / row | Friday work (date = hours) | Short weekday | Long weekday excess (date = excess hours) |
|---|---|---|---|
| C01 P / 28 | 3, 10, 17, 24, 31 = 8 each | — | — |
| C01 S / 29 | 3, 10, 17, 24, 31 = 8 each | — | — |
| C02 P / 30 | — | — | 15, 25 = 8 each |
| C03 P / 31 | — | — | — |
| C03 S / 44 | 3, 10, 24, 31 = 8 each | — | — |
| C04 P / 32 | 24 = 8 | — | 2, 4, 6, 7, 9, 12, 14, 16, 18, 19, 20, 21, 22, 25, 27, 28, 29 = 8 each |
| C05 P / 33 | 17, 24 = 8 each | — | 2, 4, 5, 9, 11, 16, 20, 23, 26, 30 = 8 each |
| C06 P / 34 | 31 = 8 | Jul 1 = 2 h | — |
| C06 S / 41 | 17 = 16; 24, 31 = 8 each | — | 1, 2, 9, 16, 20, 27, 28, 30 = 8 each; 23 = 4 |
| C07 P / 35 | 3, 10, 17, 24, 31 = 8 each | — | — |
| C07 S / 36 | 3, 10, 17, 24, 31 = 8 each | — | — |
| C08 P / 37 | — | — | — |
| C08 S / 43 | — | — | 16 = 8 |
| C09 P / 38 | — | — | — |
| C10 P / 39 | — | — | — |
| C11 P / 40 | — | — | 1, 6, 7, 8, 11, 13, 19, 20, 21, 22, 23, 25, 27, 28 = 8 each |
| C12 P / 42 | — | Jul 23 = 4 h | — |
| C12 S / 47 | — | — | — |
| C13 P / 45 | 3, 10 = 8; 17 = 16 | — | — |
| C14 P / 46 | — | — | — |

Zero-hour scheduled weekdays also have no punches. The aliases/dates below are the workbook's absence/shortfall evidence; they are not synthetic punch omissions.

| Contract | Zero-hour KK weekdays (July dates) |
|---|---|
| C02 P / 30 | 9, 12, 13, 14, 18, 19, 20, 21, 29 |
| C03 S / 44 | 2, 4, 5, 6, 7, 8, 9, 11, 12, 13, 14, 16, 18, 19, 20, 21, 22, 23, 26, 27, 28, 29, 30 |
| C05 P / 33 | 8, 25 |
| C06 P / 34 | 2, 9, 15, 16, 20, 22, 23, 27, 28, 30 |
| C08 P / 37 | 4, 6, 7, 8, 9, 11, 12, 13, 14, 15, 16, 18, 19, 20, 21, 22, 23, 25, 26, 27, 28, 29, 30 |
| C08 S / 43 | 2, 4, 5, 6, 7, 9, 11, 12, 15, 18, 21, 22, 25, 26, 28, 29 |
| C09 P / 38 | 1, 2, 4, 5, 7, 8, 9, 11, 12, 13, 14, 15, 16, 18, 19, 20, 21, 22, 23, 25, 26, 27, 28, 29, 30 |
| C10 P / 39 | 4, 7, 8, 9, 11, 12, 13, 14, 15, 16, 18, 19, 20, 21, 22, 23, 25, 26, 27, 28, 29, 30 |
| C11 P / 40 | none |
| C12 P / 42 | 1, 2, 4, 5, 6, 7, 8, 9, 11, 12, 13, 14, 15, 16, 18, 19, 20, 21, 22, 25, 26, 27, 28, 29, 30 |
| C12 S / 47 | 1, 2, 4, 5, 6, 7, 8, 9, 11, 12, 13, 14, 15, 16, 18, 19, 20, 21, 22, 23, 25, 26, 28, 29, 30 |
| C13 P / 45 | 2, 4, 5, 6, 7, 8, 9, 11, 12, 13, 14, 15, 16, 18, 19, 20, 21, 22, 23, 25, 26, 27, 28, 29, 30 |
| C14 P / 46 | 1, 4, 5, 6, 7, 8, 11, 12, 13, 14, 15, 16, 18, 19, 20, 21, 22, 23, 25, 26, 27, 28, 29, 30 |

Rostered >8 h, Friday work, short rows and these zero-hour weekdays are the only schedule variances. The generated files preserve the source hours exactly; see `calc/expected.json` for contract and person-day classification, including the FR-EMP-16 person exposure layer.

## Outputs and self-test

- [`CEMENTRA-OTHER-2026-07-SYNTHETIC.xlsx`](CEMENTRA-OTHER-2026-07-SYNTHETIC.xlsx): 14 people, 20 contracts, 650 event rows / 325 In-Out pairs.
- [`CEMENTRA-OTHER-2026-07-SYNTHETIC-2p.xlsx`](CEMENTRA-OTHER-2026-07-SYNTHETIC-2p.xlsx): C07 (both concurrent contracts with different rates) plus plain C02; 2 people, 3 contracts, 158 event rows / 79 pairs.
- [`manifest.json`](manifest.json): alias → one badge, alias+contract → shift and Work Code, source and file counts, overlap/24-hour/pair self-tests.
- Full test: 620 contract-days / 434 person-days; 325 positive pairs, 295 zero contract-days; no span mismatch, no segment overlap, no contract/person date above 24 h.
- Two-person test: 93 contract-days / 62 person-days; 79 positive pairs, 14 zero contract-days; same checks pass.
- K-101–K-106 are N-E: these files do not introduce missing, reversed, unknown, duplicate-device, over-20-hour or quarter-boundary events.
