# Golden May 2026 synthetic punches

The workbook contains hour totals, not punch times or breaks. Every positive person-day therefore gets one clean continuous IN/OUT pair from the shift start below, with no invented noise. Fractional-hour cells require second precision. The full file and D01+D05 two-person file are generated from `reference/employees.json`; badge mapping is synthetic (`GOLD-D01`…`GOLD-D14`) and recorded in `manifest.json`.

## Shift definitions for the UI lane

| Code | Start | End | Break | Paid nominal | Crosses midnight | People |
|---|---:|---:|---:|---:|---|---|
| M | 08:00 | 16:00 | 00:00 | 8 h | No | D01–D03, D06–D10, D14 |
| S1 | 06:00 | 22:00 | 00:00 | 16 h | No | D05 |
| S2 | 14:00 | 06:00 next day | 00:00 | 16 h | Yes | D04 |
| K | 08:00 | 20:00 | 00:00 | 12 h | No | D11–D13 |

All four windows are clock-time conventions for import. The source provides no evidence for start, end, or break times. For every positive source day the generator sets OUT = IN + the exact source duration. A day with zero/blank source hours has no punch pair. Each 16-hour shift is a single continuous pair, matching the source's one daily total.

## Pattern schedule the UI lane must create

Use the exact one-month slices below. Do not infer employment dates from the attendance range. The SALARY templates cover all workers; a blank source attendance cell is a shortfall, not a missing pattern.

| Pattern | Cycle / anchor | Work and rest dates in May | Hours/day | R (PH-inclusive) / required hours | PH handling |
|---|---|---|---:|---:|---|
| M | **RULING GOLDEN-M-PATTERN:** 6-on/1-off; 2026-05-01 is Friday rest, then first work 2026-05-02 | Work 2–7, 9–14, 16–21, 23–28, 30–31. Rest Fridays 1, 8, 15, 22, 29. | 8 | R=208; required=168 (21 non-PH days × 8) | **CONVENTION CLIENT-PH-CALENDAR:** May 25–30 only. PH work/allowance dates are 25–28 and 30 (5 × 8 = 40 h); Friday 29 stays rest under PD-66. May 1 is ordinary. The source May 25–30 blanks are not pattern rest. |
| S1 | 7-on/7-off, anchor 2026-04-26 as first ON day | Work 1–2, 10–16, 24–30. Rest 3–9, 17–23, 31. | 16 | R=256; required=160 (10 non-PH days × 16) | May 25–30 are six PH work dates / 96 h. May 1 is an ordinary S1 workday. Shift workers have no unworked-PH allowance; PH work is ×1.5. |
| S2 | 7-on/7-off, anchor 2026-05-03 as first ON day | Work 3–9, 17–23, 31. Rest 1–2, 10–16, 24–30. | 16 | R=240; required=240 | May 25–30 fall on rest; May 1 is ordinary rest. No PH work dates. |
| K | Static 31-day slice, anchor 2026-05-01; no repeating cycle is evidenced | Work 2–7, 9–26, 28, 30–31. Rest 1, 8, 27, 29. | 12 | R=324; required=324 | K is holiday-blind under BR-2. May 25, 26, 28 and 30 are ordinary K work dates. The separate entity-calendar overlay list documents G-64. |

**CONVENTION CLIENT-PH-CALENDAR:** the oracle recognizes May 25–30 only (25 Independence Day; 26–30 Eid al-Adha). May 1 Labour Day is ordinary; client recognition is an open input. Only a pattern-work date converts to PH. The M PH workdays are 25–28 and 30; May 29 remains Friday rest. D05/S1 has six PH work dates (96 h) and 160 required hours. The workbook has no `PH` marker. PD-573 already resolves the holiday-allowance formula, so no owner ruling is raised.

National date source: [Jordan Prime Ministry circular](https://www.pm.gov.jo/AR//NewsDetails/am0751). The workbook's Golden M pattern deliberately remains ordinary rest on 25–30; this system calendar overlay affects S1's rostered work only. Daily-wage K stays holiday-blind, including the known G-64 risk if a broad entity-wide calendar overlay is applied.

## Workbook-only off-pattern work

These are the positive punch dates that are off-pattern under the corrected schedule. The UI lane should accept them as rest-day work. D06–D09's May 25/26/28/30 hours are on-pattern M PH work, not rest work.

| Alias | Date / source hours | Expected classification |
|---|---|---|
| D02 | May 15: 10.5 h; May 22: 16 h | rest-day work |
| D06 | May 15: 10.5 h; May 22: 16 h; May 29: 7.5 h | rest-day work; May 25/26/28/30 are PH work |
| D07 | May 22: 12 h; May 29: 7.5 h | rest-day work; May 25/26/28/30 are PH work |
| D08 | May 15: 10.5 h; May 22: 15 h; May 29: 7.5 h | rest-day work; May 25/26/28/30 are PH work |
| D09 | May 15: 4.5 h; May 22: 16 h; May 29: 7.5 h | rest-day work; May 25/26/28/30 are PH work |
| D11 | May 29: 8 h | rest-day work |
| D12 | May 29: 8 h | rest-day work |
| D13 | May 29: 8 h | rest-day work |

## Authorization, acceptance and leave queues

See [`ot-and-acceptances.json`](ot-and-acceptances.json) for every person-date. There are 130 OT authorizations / 613.17 h, 16 rest-day-work acceptances / 165 h, and 22 PH-work acceptances / 285 h. PH acceptance is D05 on May 25–30 (96 h) plus D06–D09 on May 25/26/28/30 (189 h). OT authorization hours are actual hours above shift nominal on a rostered work date; if that date is PH, the authorization overlaps PH acceptance, while all the day's actual hours remain PH work under PD-573 and are not paid again as OT.

**G-64 K list:** the legal-entity calendar may overlay May 25, 26, 28 and 30 on K. D11, D12 and D13 each have 51 h across those four dates (153 h total) that could move from basic/OT classification to PH seconds. Nine hours (3 h/person) are otherwise overtime; the GAS May product behavior prices those PH seconds in Basic at C÷324 instead of Golden OT's 290÷248×1.25, for an expected cash change of −0.2184139785 JOD/person (−0.6552419355 JOD total). This is a comparison annotation, not the K oracle (BR-2); see the date-level decomposition in the sidecar and `calc/README.md`.

Raw roster shortfalls total 55 person-dates / 504 h. Of these, 12 dates / 96 h are fully covered by dated Annual/SICK entries. Uncovered shortfalls are D06: 6 dates / 48 h; D13: 16 dates / 192 h; D14: 21 dates / 168 h (43 dates / 408 h overall). Recognized PH work dates are excluded from monthly/shift shortfall counts because system required hours exclude them; K's PH-looking dates stay ordinary K schedule under BR-2.

The sidecar also lists the 12 leave entries to enter on P-5: annual for D01, D02, D07 (three days), D09, D10; sick for D03 (two days), D10 (three days). Their exact dates, hours and source cells are listed there. No synthetic leave dates are needed.
