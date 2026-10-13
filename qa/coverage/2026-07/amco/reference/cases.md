# AMCO July 2026 workbook cases

This is the hours side of the AMCO invoice. It can establish person/day Regular, OT, and OT Holiday hours; it does not establish payroll, rates, or absence state. K-029 onward are proposals for the shared catalogue, not catalogue edits in this phase.

| K-id | Status | Situation | Evidence in this workbook / signed sheets | Coverage note |
|---|---|---|---|---|
| K-002 | Existing | Fixed night crew; shifts cross midnight | A02 row 12, A21 row 69, A22 row 72, A31 row 99, A32 row 102, A35 row 111, A46 row 144, A51 row 159; night section in PDF p. 3 | Eight night-section employees. Punch times are synthetic. |
| K-006 | Existing | OT on a rostered/work day | A01 rows 9–10, day 1: 8 Regular + 2 OT; A36 rows 114–115, day 1: 8 Regular + 3 OT | The grid proves class totals, not the employee's underlying roster. |
| K-029 | Proposed | AMCO OT determined by checkout band; standard 8+2 / 8+3 and no-OT checkout | A01 E9:E10 = 8+2; A36 E114:E115 = 8+3; A16 row 55 and A49 row 154 have zero OT for the month; A25 H81:H82 = 8+1 on 2026-07-04 | FR-BIL-6 and the phase-7 written rule use checkout bands. The 18:00 synthetic checkout on A25 gives no OT under those bands, while the workbook records 1 OT hour; see OR-AMCO-OT-THRESHOLD. |
| K-030 | Proposed | All Friday hours use the AMCO billing class OT Holiday | Friday dates 2026-07-03, 10, 17, 24, 31; e.g. A01 G11 = 10; total row 165 has Friday totals and zero elsewhere | This does not establish that Friday is a public holiday or weekly rest day. Do not map to K-008 or K-201 without that ruling. |
| K-031 | Proposed | Signed daily-sheet decimal notation and month total differ from the consolidation | A12 F42: PDF p. 3 says 4.3; workbook says 4.5. A13 F45 and AF45: PDF pp. 3, 29 say 6.3; workbook says 6.5. Signed total 12484.9 vs workbook AJ162 12485.5. | Source inconsistency, not formula failure. Three cells explain the 0.6-hour difference. |
| K-032 | Proposed | First/last appearance mid-month; employment dates are not recorded | A26 row 84 first appears day 2 and last day 15; A16 row 54 first day 6; A28 row 90 first day 16; A29 row 93 first day 24; A15 row 51 first day 26; A50 row 156 last appears day 5. | Could be hire/termination or an omitted daily-sheet row; ask for dates and do not treat blank cells as proven absence. |
| K-033 | Proposed | Blank person-day has zero recorded hours but no day-state reason | Example A01 row 9, 2026-07-26: AD9:AD11 blank. 316 person-days have no hours in the workbook grid. | Absence, not-yet-employed, rest, or missing source entry cannot be distinguished. |
| K-034 | Proposed | Daily HK/SV job code can change without appearing in the monthly category | A27 row 87 remains Expact Housekeeping; signed sheets show A27 as SV on July 10, 13, 17, 24, 31 while A36 (row 114, category SV) is OFF. | Verify billing-title/rate treatment with AMCO. |
| K-035 | Proposed | Category/name text normalization affects grouping and matching | A41 rows 129–131: Housekeeping / Housekeeping / housekeeping. A27 B87 has trailing whitespace. | Retain raw strings and surface the inconsistency; do not silently rewrite the reference. |
| K-036 | Proposed | Short partial workday is recorded without leave/absence reason | A01 AC9 = 5; A12 F42 = 4.5; A13 F45 and AF45 = 6.5. | Not enough information to call these a roster shortfall or an absence case. |
| K-201 | Existing, not present | Work on a public holiday | No public-holiday work is identified in July. All workbook OT Holiday hours fall on the five Fridays. | Check completed: OT Holiday is a Friday billing bucket under FR-BIL-6; it is not evidence of public-holiday work. |
| K-202 | Existing, not present | Site allowance from an allowances sheet | No allowances sheet or allowance values in this one-sheet hours workbook. | Not exercised. |
| K-101 | Existing, N-E | Missing IN or OUT punch | Synthetic file has a complete pair for each positive-hour person-day and none for zero-hour days. | No device export. |
| K-102 | Existing, N-E | Reversed In/Out state | No reversed pairs are generated. | Synthetic punches only. |
| K-103 | Existing, N-E | Unknown badge mapped after import | Synthetic badges are stable and mapped in punches/README.md; no unknown badge case is generated. | Synthetic punches only. |
| K-104 | Existing, N-E | One badge read by two devices | One synthetic device serial is used. | Synthetic punches only. |
| K-105 | Existing, N-E | Span over 20 hours | All generated work spans are under 12 hours. | Synthetic punches only. |
| K-106 | Existing, N-E | Clock times between quarter-hours / rounding | Generated times use workbook hour precision and no jitter. | Synthetic punches only. |

## Person count

The workbook contains 51 employee blocks (rows 9–161, every third row), matching the corpus and verification audit. The earlier “about 52” count is not a second workbook employee: the signed 2026-07-01 sheet lists one additional person as OFF, absent from the monthly workbook and the other 30 signed sheets. The monthly reference therefore has 51 aliases, A01–A51.

## Open questions

- Whether Friday OT Holiday means paid weekly rest, a public-holiday billing class, or a client-specific commercial bucket.
- Which total is the invoice basis: 12484.9 signed-sheet hours or 12485.5 workbook hours.
- Whether late first appearance / early last appearance is a true employment change or missing attendance evidence.
- Whether A27's five SV days use an SV billing rate.
- The pay model, worker rates, SS inputs, and AMCO sale rates are not in this workbook.
