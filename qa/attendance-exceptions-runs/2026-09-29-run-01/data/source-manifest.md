# QP-1 source manifest

- Discovery path: `docs/files-sent-from-them/` (all direct child files inventoried).
- Punch-source finding: `Transaction_July_2026.xlsx` is the only event-level device export with BioTime-style `Check In`/`Check Out` states plus device columns in the scanned workbook headers.
- Candidate review: `FILO_20260815-101013.xls` contains the `First In Last Out` sheet (214 × 10), with one daily first-check-in / last-check-out summary row and no event sequence or device serial; it is a daily attendance summary, not another raw punch export. Other workbook tabs are payroll, roster, or attendance summaries without the BioTime event schema.
- Private handling: source names and badge values, raw per-employee punch profiles, and matching candidates are in `/Users/montaser/projects/corex-customers/tajwal-qa-work/private-qp1/qp1-source-crosswalk.json` and `qp1-source-profile.json`; neither is copied into RUN.

## Complete folder inventory

| File | SHA-256 | Bytes | Sheets (name; rows × columns) | Event-level device punches |
|---|---|---:|---|---|
| `AMCO Housekeeping 7-2026.pdf` | `0db35e7247e22bf81ebac9e28152e1231a3a0f9c0730c1a01876d76e149be470` | 19539226 | — | no |
| `AMCO Housekeeping 7-2026.xlsx` | `f4c8a655e5ac0dbdb134305bc8a8113456916409fc805f8e38cb57c06f0483b0` | 42798 | 7-2026 (502 × 36) | no |
| `Cementra Other Salary_5_2026.xlsx` | `6e27761a03559be875c1088c56f8d3f9121dfbcebe060da92f862e9a8285da5c` | 405117 | SALARY (150 × 83); الدوام (61 × 238); Friday (87 × 50); Sick (28 × 3); سلف (207 × 3); خصومات (1 × 3); 5_2026 (24 × 40) | no |
| `Cementra Other Salary_7_2026.xlsx` | `2fd2fdee1521713ed74760b47add0fe329f58dee2bba1a19cf55df12cc1970e5` | 404201 | SALARY (150 × 83); الدوام (61 × 238); Friday (87 × 50); Sick (1 × 3); سلف (50 × 4); خصومات (1 × 3); 7_2026 (26 × 39) | no |
| `Cementra Salary_5_2026.xlsx` | `76c2eee04b31a390e280097f6cdc06c553392133af29a3fde4c252d64d61ce6b` | 459109 | SALARY (157 × 83); الدوام (62 × 238); Friday (87 × 50); Sick (28 × 3); سلف (207 × 4); خصومات (1 × 3); Sheet1 (63 × 57) | no |
| `FILO_20260815-101013.xls` | `0a77f8ef5226724233f7a4ab032add3d33f6b510d48abee254e933357fb71eb9` | 42496 | First In Last Out (214 × 10) | daily summary only |
| `GAS_Salary_5_2026.xlsx` | `1d4704552e071131038ad9678cd9b44e953446e671989b7a15e8739492222142` | 414979 | SALARY (150 × 79); الدوام (61 × 238); Friday (87 × 50); Sick (28 × 3); سلف (207 × 4); خصومات (5 × 4); Sheet1 (18 × 57) | no |
| `Golden Salry_5_2026.xlsx` | `10691f88d57bfe8496c7ddd6e100bc78a618783d54b3c319b76b944d5ae01da4` | 434682 | SALARY (151 × 80); الدوام (61 × 238); سلف (236 × 5); Friday (86 × 49); Annual (64 × 41); SICK (64 × 38); الخصمات (62 × 38) | no |
| `JPMC & Shadeeh Salary_7_2026.xlsx` | `f3385f968e041956ac7d39d9a66d160b74aba3d6a9f5f5ceaa830d38809fd362` | 439761 | SALARY (149 × 79); الدوام (61 × 238); Friday (92 × 50); Sick (10 × 3); سلف (165 × 4); Roster (41 × 50); Sheet1 (28 × 57); Sheet1 (2) (28 × 57) | no |
| `Maint_Salary_5_2026.xlsx` | `935bba8e916a5d2c88770ee3c3392004ce1cf07f25d6833d71037fd8c8a41b6d` | 474406 | SALARY (145 × 79); Friday (87 × 50); الدوام (61 × 238); Annual (61 × 37); Sick (28 × 4); سلف (207 × 4); خصومات (5 × 4); May 2026 MHD Maint. MP (2) (96 × 38); Sheet1 (44 × 57) | no |
| `old hr system.docx` | `77202c1575ee2abf736d1cadb8912a26d251de3a1ca4a7b1fff94dbba11dfe25` | 1450435 | — | no |
| `Phosphate_Salary_7_2026.xlsx` | `0dd9cbc172cd8320185231c25c3ae8e7e8157cd6b37ae474aa95768ed6a4b856` | 555929 | SALARY (100 × 82); الدوام (61 × 237); البدلات (85 × 40); Friday (85 × 48); Annual (61 × 41); Sick (61 × 38); السلف (61 × 34); نقدي (90 × 78); بنك (90 × 78); Roster (11 × 405) | no |
| `Shutdown Salray 4_5 2026.xlsx` | `bec9b244f7da95d4aabb7e226333d3bbd13531c14886b6075b0e01d4c27e97a1` | 1049511 | المباشرات (366 × 69); DATA (941 × 68); All (Salary) (460 × 55); السلف المصدر (519 × 7); السلف تجميع (334 × 5); الدوام (573 × 237) | no |
| `Tadamon_Salary 7 2026.xlsx` | `c34f865a03d56885ba3489afb37c6de382917b16056769558cc57d2946574c45` | 490177 | SALARY (92 × 79); الدوام (61 × 237); البدلات (85 × 40); Friday (85 × 48); Annual (61 × 39); Sick (61 × 38); السلف (44 × 35); SITE (86 × 45) | no |
| `Transaction_July_2026.xlsx` | `946d625e09729dcfe3cbf01dfeaae0f1a87934f4388a2ec731363f9f01b74e75` | 70056 | 20260804 (1708 × 10) | yes |

## Source case references

| Alias | Transaction / sheet / rows | Payroll workbook rows (SALARY / الدوام / Roster) |
|---|---|---|
| `QP1-E01` | `Transaction_July_2026.xlsx` / `20260804` / 774–805 | 57 / 32 / 5 |
| `QP1-E02` | `Transaction_July_2026.xlsx` / `20260804` / 1002–1042 | 50 / 25 / 11 |
| `QP1-E03` | `Transaction_July_2026.xlsx` / `20260804` / 1043–1086 | 41 / 16 / 4 |
| `QP1-E04` | `Transaction_July_2026.xlsx` / `20260804` / 1670–1708 | 43 / 18 / 4 |
| `QP1-E05` | `Transaction_July_2026.xlsx` / `20260804` / 1422–1479 | no SALARY / الدوام / Roster match; unknown-badge candidate only |

The source workbook row-level crosswalk is private. The public source refs above identify exact rows without publishing names, badge numbers, or other identifiers.


## QP-1 selection and import preparation

QP1-E01 through QP1-E04 reuse Run 01's four employee sections. Two additional real source sections were selected because they add an unknown-badge case (E05) and multiple plausible punch candidates plus residual unpaired punches (E06). No other employee sections were added.

| Added alias | Transaction source rows | Phosphate payroll reference |
|---|---|---|
| QP1-E06 | Transaction_July_2026.xlsx / 20260804 / rows 347–412 | SALARY 47 / الدوام 22 / Roster 11 |

The prepared workbook hashes are:

| Prepared file | SHA-256 | Sheet | Worksheet rows | Punch source rows |
|---|---|---|---:|---:|
| QP1-batch-1-july.xlsx | 357f11f833fdc01038bb20739db6cdd2fd77e75b18f371006afe2b6c5112a448 | 20260804 | 264 | 250 |
| QP1-batch-2-derived-june.xlsx | 4b7a9b0dac52df710f9d3444b8c2c88f8e0b5fc27a500140798ce0b77e260924 | 20260804 | 16 | 8 |

Batch 1 contains the selected cohort's July events. It also keeps source row 1426, the August 1 06:35 OUT needed to complete the July 31 overnight pair from row 1427. Other August 1 events are excluded from the July batch. Both workbooks use BioTime columns and synthetic device/badge values; neither workbook was imported.

Batch 2 contains only real source punch rows whose dates were changed for the June 17 confirmed, client-recognized holiday or the derived >20-hour queue case. Times, states, and source event order are unchanged.

| Case | Alias / source rows | Original dates | Prepared dates | Why and changed field |
|---|---|---|---|---|
| QP1-D-MIDNIGHT-PH-WORKDAY-TO-PH | E02 / 1021, 1020 | 2026-07-16, 2026-07-17 | 2026-06-16, 2026-06-17 | July has no recognized holiday. Dates only move the unchanged overnight pair across confirmed June 17. |
| QP1-D-MIDNIGHT-PH-PH-TO-WORKDAY | E02 / 1019, 1018 | 2026-07-17, 2026-07-18 | 2026-06-17, 2026-06-18 | Dates only place the unchanged pair from the holiday into a normal day. |
| QP1-D-MIDNIGHT-PH-REST | E01 / 799, 798 | 2026-07-07, 2026-07-08 | 2026-06-17, 2026-06-18 | Dates only place the unchanged pair across the holiday while E01's A2 roster is at rest. |
| QP1-D-OVER20H-DATE-ONLY | E06 / 356, 354 | 2026-07-30, 2026-07-31 | 2026-06-15, 2026-06-16 | No natural cleaned pair exceeds 20 h. Dates only create the minimum 36 h 34 min review case from real punches. |

The source employee/name/badge/payroll crosswalk and raw private profile remain under the PRIVATE folder. Public artifacts use aliases and workbook row references. RUN contains no original employee names, identifiers, or source badge values.
