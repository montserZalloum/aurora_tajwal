# Source manifest and cohort rationale

Run: `2026-09-25-run-01` · source period: July 2026.

## Source files

| Source file | SHA-256 | Used for |
|---|---|---|
| `Transaction_July_2026.xlsx` | `946d625e09729dcfe3cbf01dfeaae0f1a87934f4388a2ec731363f9f01b74e75` | BioTime punches; one selected employee section per alias |
| `Phosphate_Salary_7_2026.xlsx` | `0dd9cbc172cd8320185231c25c3ae8e7e8157cd6b37ae474aa95768ed6a4b856` | `SALARY`, `الدوام`, and `Roster` rows used for cohort matching, source cross-checks, and schedules |

## Cohort selection

The match was made privately using the source BioTime badge/name against the salary and attendance rows, then checked against the roster pattern. The crosswalk is only at `tajwal-qa-work/private/alias-map.json`. Public references below use file, sheet, and row numbers only.

| Alias | Source references | Pay type / source rate | Source-sheet profile | Situation exercised |
|---|---|---|---|---|
| `QA-E01` | Transactions `20260804` rows 774–805; `SALARY` row 57; `الدوام` row 32; `Roster` row 5 | شفتات / 763.00 JOD | Customer sheets: 14 attended roster days, 168 attendance hours, no recorded OT/rest hours, no allowance, advance, or other deduction. Oracle pairing of all 14 overnight intervals yields 179.25 rounded hours, with 11.25 workday excess; this is a source-versus-punch discrepancy, not a clean-hours assertion. | Night work crossing midnight on all 14 pairs; no unmatched punch; compares the customer’s roster-capped hours with exact punch-duration rules and the unauthorised-OT gate. Fridays with attendance: July 10 and 24. |
| `QA-E02` | Transactions `20260804` rows 1002–1042; `SALARY` row 50; `الدوام` row 25; `Roster` row 11 | شفتات / 1,010.00 JOD | Customer sheets: 17 attended days, one scheduled absence on July 29, 191.5 attendance/basic hours, no OT/rest hours, no allowance, advance, or other deduction. Punch-derived rounded time is 204.25 hours, including 13.00 workday excess. | One absent roster day, a 0.25-hour customer-sheet shortfall difference on July 4, seven midnight crossings, and one unmatched checkout at source row 1024 (July 15). Fridays with attendance: July 3, 17, and 31. |
| `QA-E03` | Transactions `20260804` rows 1043–1086; `SALARY` row 41; `الدوام` row 16; `Roster` row 4 | شفتات / 1,391.10 JOD | Customer sheets: 20 attended days, 221 attendance hours, 167 basic, 6 OT hours and 48 rest-day hours; no allowance, advance, or other deduction. Punch-derived rounded time is 235.5 hours: 167.25 basic, 19.75 OT, and 48.5 rest-day hours. | Work on roster rest days (July 13, 14, 27, 28), excess on a 6-hour boundary day and a long shift, plus one midnight crossing. This exercises the BR-3 premium denominator and the required authorisation gate. Fridays with attendance: July 10 and 24. |
| `QA-E04` | Transactions `20260804` rows 1670–1708; `SALARY` row 43; `الدوام` row 18; `Roster` row 4 | شفتات / 1,194.20 JOD | Customer sheets: 16 attended days, 181 attendance hours and 13 OT hours; no allowance, advance, or other deduction. The M4 kept-only baseline yields 170.00 rounded hours, 155.25 basic and 14.75 OT hours. | Adds actual M4 cleaning coverage: two same-state repeats within 3 minutes and one adjacent IN→OUT pair within 5 minutes. Source rows 1682–1683 are preserved but discarded as noise; rows 1676 and 1678 are collapsed duplicates. The baseline leaves a different unpaired Check In at row 1684. Roster-assisted reconsideration is UNVERIFIED because source clock windows are absent. Friday work: July 10 and 24. |

All four source records are paid as `شفتات`. July source sheets and the seed calendar contain no July holiday pay for the selected rows. The holiday calendar itself remains unconfirmed. The supplied files do not state hire/contract start or end dates; those fields are `UNVERIFIED` as source facts, including whether the first-month-under-16-days Social Security rule applies. The UI plan uses visibly synthetic dates only to make a July QA contract possible.

## Files produced and transformations

Primary upload: `data/imports/QA-PHX-2026-07-transactions.xlsx` (`biotime_export`). Fallback twin: `data/imports/QA-PHX-2026-07-transactions.csv` (`csv_upload`). Both parser paths accept the same ten-column BioTime layout (`api/src/operations/attendance/ingestion/biotime-export.parser.ts`, `biotime-export-xlsx.reader.ts`, and `csv-upload.parser.ts`).

Transformations applied:

1. Kept A1 `Transaction`, the original `From 2026-07-01 00:00:00 To 2026-08-01 23:59:59` line, the exact 10-column header, the original date/time/punch-state and other punch cells, and only the four selected sections.
2. Replaced each section identity with `موظف QA-E01 تجريبي` / `[9101]`, `موظف QA-E02 تجريبي` / `[9102]`, `موظف QA-E03 تجريبي` / `[9103]`, or `موظف QA-E04 تجريبي` / `[9104]`; each has the generic `[QA Worker]` position and `QA-PHX-D1[1]` department token. These are fabricated QA values.
3. Changed only punch columns H (`Serial Number`) and I (`Device Name`) to `QA-PHX-DEV-01` and `QA Phoenix BioTime Device 01`. Dates, times, states, masks, temperature, work codes/aliases, and data-source cells were carried unchanged.
4. The CSV uses the same title, window, per-person header, ten-column heading, blank separators, and punch values, serialized as UTF-8 CSV. It is a fallback; XLSX is primary.

The QA import contains no unselected person sections. No punch was repaired, dropped, reordered in the exported sections, or deduplicated.

## Source anomalies preserved

- `QA-E01`: 28 punches (14 Check In / 14 Check Out), 14 complete intervals, all crossing midnight. Source sections have single-event calendar dates at the overnight edges; after pairing, none is unmatched. Punch-time rounding produces 11.25 h over the roster even though the customer daily sheet records exactly 168 h and no OT.
- `QA-E02`: 37 punches (18 Check In / 19 Check Out), 17 complete intervals and one orphan Check Out at source row 1024. It remains in the import. The rostered July 29 absence remains absent; the unmatched event is on July 15, which has a valid attendance interval.
- `QA-E03`: 40 punches (20 Check In / 20 Check Out), 20 complete intervals and one crossing-midnight interval. The raw section preserves the long span and the boundary-day punches; rounded punch hours exceed the customer daily sheet by 14.5 h for the month.
- `QA-E04`: 37 raw punches (19 Check In / 18 Check Out). The M4 cleaning baseline collapses the later same-state events at source rows 1676 and 1678 and discards the adjacent IN→OUT noise pair at rows 1682–1683. The raw rows are unchanged in both imports. The kept-only baseline has one unpaired Check In at row 1684; an unambiguous roster-window override of the discarded pair is UNVERIFIED because no source clock window is provided. After cleaning and pairing it yields 170.00 rounded hours for 15 entry dates.
- M4 cleaning counts over the selected sections: two same-state punches collapsed and two punches discarded as one noise pair; other aliases have no such actions. No exact duplicate full punch events, zero-duration kept pair, or >20-hour paired span was found. Longest selected span is 18.22 hours before the cleaning actions. No July holiday is present in the QA seed calendar; calendar ownership and the customer holiday list are not confirmed.
- E02's source section also contains two August context punches in the export window; these remain unchanged. The import therefore contains 142 total source punch rows, of which 140 fall in July.

The public QA files contain only QA aliases, synthetic badge values, source row references, and non-identifying attendance/payroll quantities. The real↔alias crosswalk remains private at `tajwal-qa-work/private/alias-map.json`.
