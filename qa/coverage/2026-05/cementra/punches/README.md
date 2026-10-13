# Cementra main — May 2026 synthetic punches

Source totals come from `reference/employees.json` (SALARY grid F:AJ, joined by row to `الدوام`). They contain no clock times or break records. The UI lane should create the two shift types and pattern schedules below before importing the files. All records use `Asia/Amman`.

## Shift types

| Code | Start | End | Break | Definition |
|---|---:|---:|---:|---|
| `cementra-m-day-8h` | 08:00 | 16:00 | 00:00 | M pattern's synthetic base day |
| `cementra-k-day-8h` | 08:00 | 16:00 | 00:00 | K pattern's synthetic base day |

The end column is the base 8-hour shift. A generated pair starts at 08:00 and checks out at `In + the source day's hours`; it does not round or cap hours at the base shift end. Thus 8h is 08:00–16:00, 16h is 08:00–00:00 next day, and 24h is 08:00–08:00 next day. These are one continuous pair per positive source cell, with no invented break or second shift.

## Pattern schedules

| Code | Work dates | Rest dates | Hours/day | Required hours | Public-holiday handling |
|---|---|---|---:|---:|---|
| M | May 2–7, 9–14, 16–21, 23–24 and 31 (21 ordinary roster days) | Fridays May 1, 8, 15 and 22 | 8 | 168 | May 25–30 carry the PH code, 8 pattern-hours/day for the monthly holiday-allowance rule; they are not counted in the 168 ordinary required hours. Classify actual work on these six dates as PH. |
| K | May 1–31, every calendar day | None | 8 | 248 | No PH codes. K remains an ordinary daily-wage pattern on May 25–30; do not add PH pay or holiday allowance from the calendar alone. |

The UI lane should assign M to the 38 monthly M-pattern aliases and K to the 22 daily K-pattern aliases. M61 is a live monthly-typed row but lacks a rate and pattern; keep it as an unresolved row alias rather than inventing a pattern or second contract. SALARY row 88 is outside totals.

## Source off-pattern work

These eight cells have positive hours on blank M rest dates. Keep them as rest-day work; they are the only M roster-off-pattern attendance in this source. K has no off-pattern dates because every calendar day is rostered.

| Alias | Date | Hours | Source |
|---|---|---:|---|
| M33 | 2026-05-01 | 8 | SALARY!F60 |
| M13 | 2026-05-15 | 16 | SALARY!T40 |
| M23 | 2026-05-15 | 8 | SALARY!T50 |
| M33 | 2026-05-15 | 8 | SALARY!T60 |
| M35 | 2026-05-15 | 16 | SALARY!T62 |
| M33 | 2026-05-22 | 16 | SALARY!AA60 |
| M35 | 2026-05-22 | 16 | SALARY!AA62 |
| M38 | 2026-05-22 | 16 | SALARY!AA65 |

## Public holidays

The M pattern marks May 25–30. The Jordan calendar identifies May 25 as Independence Day and May 26–30 as Eid al-Adha. Actual PH work is recorded May 25 (M12, M20, M28, M35, M38), May 26 (same five), and May 30 (M04, M05, M06, M09, M12, M15, M20, M23, M24, M25, M26, M28, M30, M31, M33, M34, M35, M38, M41, M42, M43, M44, M47, M51, M53, M55, M57, M59). There is no PH attendance May 27–29. Workbook hours on May 1 remain an M rest-day case; May 1 is not marked PH in the source.

Written-rule holiday allowance uses the six M-pattern PH dates, continuity, and three attended PH days. The workbook's Friday sheet instead has a manual 48-hour lump for 36 M rows: only M12, M20, M28, M35 and M38 meet the three-day cutoff. This is an owner ruling, not a punch-generation adjustment. Sources: [Jordan Securities Commission official holiday notice](https://www.jsc.gov.jo/News/ar/12648) and [Central Bank of Jordan 2026 bank-holiday calendar](https://www.cbj.gov.jo/ebv4.0/root_storage/en/eb_list_page/banks_holidays_2026.pdf).

## Pairing choice and files

The workbook supplies a single person/day total, not separate shifts or contracts. All 16-hour days (518 cells) use one pair, including 492 cells with rostered OT; 21 are PH-classified and five fall on M rest dates. There are also 18 exact 24-hour cells (M01, M08, M14, M18, M26, M29, M40, M46, M48, M53). These remain source-derived continuous spans; if a time-based exception depends on those synthetic clock choices, classify it as `uncertain (synthetic times)`. K-101–K-106 remain N-E because the generated data has no device noise.

- `CEMENTRA-2026-05-SYNTHETIC.xlsx`: all 61 aliases.
- `CEMENTRA-2026-05-SYNTHETIC-2p.xlsx`: M04 (monthly/M) and M01 (daily/K).
- `manifest.json`: badge map, source workbook, shift table, generator revision and self-test results.

Badge values are generated from aliases with the `CEMENTRA-MAY-` prefix; no real badge is copied. `M39`'s possible reordered-name advance match and M20/M61 identity do not create a second contract or device Work Code.
