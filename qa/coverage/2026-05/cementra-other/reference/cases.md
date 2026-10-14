# Cementra Other — May 2026 cases

Source and aliases: [employees.json](employees.json), [self-check](self-check.md), [rules](rules.json). The workbook has 12 SALARY rows grouped into 10 people. No new K-id is needed; workbook-only quirks stay N-E under PROMPT lesson 18.

| Situation | K-id | Aliases | May evidence and expected interpretation |
|---|---|---|---|
| Rostered overtime | K-006 | O01, O02, O05, O06, O10 | 402 excess hours on KK roster days; all are paid at the contract's hourly rate ×1.0. SALARY AV folds all hours into one amount; AW is blank/zero. |
| Concurrent second contract / double shift | K-007 | O02, O04 | Rows 29/30 overlap on 18 dates and use different job titles; rows 32/33 overlap all 31 dates and use separate maintenance titles/rates. Use P/S contracts, not a dated rate change. This contradicts the corpus unit's `rate_change_effective_from` note; SI-007/SI-008 record the cell evidence. |
| Roster shortfall / blank KK dates | K-009 | O01–O03, O05, O07–O10 | Blank SALARY day cells have no absence/leave reason. They remain shortfalls; synthetic files contain no punches for zero-hour cells. |
| Current-month advance recovery | K-014 | O02, O04, O06 | SALARY BL totals 100 JOD per person. O02 uses 50 on each contract; O04/O06 use 100 on P. The mapped ledger has no period or voucher key. |
| Older advance recovery | K-015 | O02, O04 | SALARY BM=100 on each P row; BQ=325 remains visible. Treat the current and older lines separately and confirm the E-9 opening plan. |
| Person-level social security | K-017 | O02, O04, O06 | Manual BK is 21.75 JOD on P only, consistent with 290 × 7.5% once/person across contracts. |
| Personal-hourly daily wage, no premium | K-047 | O01–O10 | Each contract pays all actual hours at its own SALARY C rate; OT and Friday hours have no premium. |
| General allowance proration | K-048 | O02, O03, O04, O06, O08, O09 | D is prorated by positive-basic dates ÷31. BA29, BA31 and BA38 differ from that rule; keep the workbook and written-rule values side by side. |
| Manual SS list vs 16-day default | K-049 | O01, O05, O09, O10 | Each has 23–26 attended dates and no BK amount. Owner confirms enrollment and registered wage; the manual list is treated as an override only for the oracle convention. |
| Company-wide ledger has no shared person/voucher key | K-051 — N-E, workbook-only | O01, O02, O03, O04, O06–O09 | `سلف` has mapped amounts, distinct or blank employee numbers, and no period/voucher field. Ledger-only amounts are not loaded as payroll deductions without client evidence. |
| Daily-sheet rows with no SALARY person | K-052 — N-E, workbook-only | Workbook-wide | `5_2026` rows 4, 10, 16, 18 and 19 total 320 hours; preserve as five ghosts, not payroll people. |
| Daily source rate/allowance conflicts with SALARY | K-053 — N-E, workbook-only | O02 S, O04 P, O06, O08, O09 | `5_2026` row 6 has blank allowance vs D30=25; row 8 rate 2.25 vs C32=1.25; row 12 allowance 25 vs D35=50; row 14 blank vs D37=25; row 15 rate 1.125 vs C38=1.25. SALARY drives payroll. |
| Exact allowance fractions and manual/formula exceptions | K-054 — N-E, workbook-only | O02, O03, O08, O09 | Formula fractions are retained without intermediate rounding; BA29 and BA38 are manual 25, and BA31 is `=25/21`. SI-003 records differences from D × positive-basic dates ÷31. |
| First/last appearance is not a hire/termination date | K-032 | O01–O03, O05, O07, O08, O10 | Positive-attendance ranges include 2–31, 15–15, 22–23 and 1–11. Do not infer employment dates from those cells. |
| Blank scheduled day has no reason | K-033 | O01–O03, O05, O07–O10 | KK assigns 8 hours to every date, but many grid cells are blank. No absence reason is supplied. |
| Raw title/name whitespace and suffix marker | K-035 — N-E, workbook-only | O02, O04, O06, O09 | SALARY retains «1» in twin names and trailing spaces in several job titles; keep raw values in the reference and normalize only for mapping. |
| Work on an official public holiday | K-201 | O01, O02, O04–O06, O09, O10 | Positive grid hours fall on May 1 and/or May 25–30. KK is a daily-wage pattern without PH markers, so the written-rule holiday line is 0 and those hours remain basic/OT. Check G-64: a site-calendar overlay would incorrectly introduce PH classes and change the allowance denominator. |
| Site allowance from `البدلات` | K-202 — N-E | O01–O10 | No `البدلات` sheet or site allowance evidence exists; D is the workbook's general allowance input. |
| Synthetic-device edge cases | K-101–K-106 — N-E | O01–O10 | Generated files have paired, correctly ordered In/Out events, one badge per person, no clock jitter, no over-20-hour contract segment, and quarter-hour times. These do not cover missing/reversed/unknown/duplicate-device events. |

## Twin-row decision (lesson 21)

| Alias | Rows | Overlap | Decision and evidence |
|---|---|---|---|
| O02 | 29 P / 30 S | 18 positive dates | Concurrent contracts: `SALARY!AT29` is `الشافطه`, `AT30` is `التشدير`; both carry hours on the same dates. Rates are both 1.125 JOD/hour. A dated rate change cannot produce simultaneous hours. |
| O04 | 32 P / 33 S | All 31 dates | Concurrent contracts: `AT32` is maintenance/washing/greasing; `AT33` is maintenance/washing/tires. Both rows are 8 h every date; rates are 1.25 and 2.25 JOD/hour. |

The hand-reviewed corpus note calls both suffix «1» rows a dated rate change. The workbook's overlapping day grids and distinct titles establish the concurrent-contract reading here. There is no new K-id: use K-007, with SI-007/SI-008 as the reference disagreement record.
