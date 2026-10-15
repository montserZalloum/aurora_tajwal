# Maint May 2026 synthetic punches

The client supplied daily totals, not a BioTime export or clock times. Each positive salary-grid person-day gets one continuous IN/OUT pair with exact second precision and a zero break. The output is a coverage artifact, not device evidence. N01+N25 form the two-person sample and represent different May patterns. Alias badges use `MNT-<alias>` and are recorded in `manifest.json`.

## Shift definitions for the UI lane

| Code | Start | End | Break | Paid nominal | Crosses midnight? | Selection |
|---|---:|---:|---:|---:|---|---|
| maint-day-8h | 08:00 | 16:00 | 00:00 | 8 h | No | CONVENTION CLOCKS-DAY for every alias and date; IN 08:00, OUT = IN + source hours. |

CONVENTION CLOCKS-DAY replaces MP D/N-based clock selection: MP D/N labels are source information only and do not select clocks or a payroll premium. Every positive day uses one pair from 08:00 to 08:00 plus the source duration; zero hours produce no punches. N13's 24 h on 2026-05-02 (SALARY!G41) stays one pair 2026-05-02 08:00 → 2026-05-03 08:00. Under BR-5, its entry date is 2026-05-02 (date of the first IN); that 24 h single-span case is K-105 N-E. No fake split or break is added.

## Pattern schedule the UI lane must create

Create the May schedule templates below and assign each alias as shown. Identical May work/rest signatures are collapsed into R-# to reduce setup objects; the original MHD code list is retained. The cycle length is the shortest cycle consistent with SALARY days outside the PH text markers, anchored at May 1 because no earlier phase evidence is present. The client PH calendar applies May 25–30 only to scheduled work dates; the table lists each group's PH work dates from the SALARY cycle. MP D/N/OFF is source-only comparison data, not a payroll input. N03's May 25/27 roster differences are listed in SI-073, SI-074.

| Pattern | SALARY codes | Aliases | Cycle / anchor | May work dates | May rest dates | Hours/day | Required h by pattern | PH work dates (25–30) |
|---|---|---|---|---|---|---:|---|---|
| R-1 | MHD19 | N31 | 7d, anchor 2026-05-01 | 03,04,05,06,07,10,11,12,13,14,17,18,19,20,21,24,25,26,27,28,31 | 01,02,08,09,15,16,22,23,29,30 | 8 | N31:136h | 25,26,27,28 |
| R-2 | MHD14 | N25 | 14d, anchor 2026-05-01 | 03,04,05,06,07,08,09,10,11,12,13,14,17,18,19,20,21,22,23,24,25,26,27,28,31 | 01,02,15,16,29,30 | 8 | N25:168h | 25,26,27,28 |
| R-3 | M, MHD4 | N01, N02, N10, N13, N15, N18, N21, N36, N39, N41 | 7d, anchor 2026-05-01 | 02,03,04,05,06,07,09,10,11,12,13,14,16,17,18,19,20,21,23,24,25,26,27,28,30,31 | 01,08,15,22,29 | 8 | N01:168h, N02:168h, N10:168h, N13:168h, N15:168h, N18:168h, N21:168h, N36:168h, N39:168h, N41:168h | 25,26,27,28,30 |
| R-4 | MHD7 | N08, N26 | 14d, anchor 2026-05-01 | 02,03,04,05,06,07,08,09,10,11,12,13,16,17,18,19,20,21,22,23,24,25,26,27,30,31 | 01,14,15,28,29 | 8 | N08:176h, N26:176h | 25,26,27,30 |
| R-5 | MHD6 | N32 | 14d, anchor 2026-05-01 | 01,04,05,06,07,08,09,10,11,12,13,14,15,18,19,20,21,22,23,24,25,26,27,28,29 | 02,03,16,17,30,31 | 8 | N32:160h | 25,26,27,28,29 |
| R-6 | MHD1 | N06, N22, N23, N29, N37 | 7d, anchor 2026-05-01 | 01,03,04,05,06,07,08,10,11,12,13,14,15,17,18,19,20,21,22,24,25,26,27,28,29,31 | 02,09,16,23,30 | 8 | N06:168h, N22:168h, N23:168h, N29:168h, N37:168h | 25,26,27,28,29 |
| R-7 | MHD18 | N30, N33 | 14d, anchor 2026-05-01 | 01,02,05,06,07,08,09,10,11,12,13,14,15,16,19,20,21,22,23,24,25,26,27,28,29,30 | 03,04,17,18,31 | 8 | N30:160h, N33:160h | 25,26,27,28,29,30 |
| R-8 | MHD2 | N11 | 7d, anchor 2026-05-01 | 01,02,04,05,06,07,08,09,11,12,13,14,15,16,18,19,20,21,22,23,25,26,27,28,29,30 | 03,10,17,24,31 | 8 | N11:160h | 25,26,27,28,29,30 |
| R-9 | MHD11 | N05, N17, N38 | 14d, anchor 2026-05-01 | 01,02,03,06,07,08,09,10,11,12,13,14,15,16,17,20,21,22,23,24,25,26,27,28,29,30,31 | 04,05,18,19 | 8 | N05:168h, N17:168h, N38:168h | 25,26,27,28,29,30 |
| R-10 | MHD5 | N19, N34 | 14d, anchor 2026-05-01 | 01,02,03,04,07,08,09,10,11,12,13,14,15,16,17,18,21,22,23,24,25,26,27,28,29,30,31 | 05,06,19,20 | 8 | N19:168h, N34:168h | 25,26,27,28,29,30 |
| R-11 | MHD13 | N04, N12 | 7d, anchor 2026-05-01 | 01,02,03,04,06,07,08,09,10,11,13,14,15,16,17,18,20,21,22,23,24,25,27,28,29,30,31 | 05,12,19,26 | 8 | N04:176h, N12:176h | 25,27,28,29,30 |
| R-12 | MHD3 | N14, N20 | 14d, anchor 2026-05-01 | 01,02,03,04,05,06,09,10,11,12,13,14,15,16,17,18,19,20,23,24,25,26,27,28,29,30,31 | 07,08,21,22 | 8 | N14:168h, N20:168h | 25,26,27,28,29,30 |
| R-13 | MHD17 | N07 | 14d, anchor 2026-05-01 | 01,02,03,04,05,06,07,10,11,12,13,14,15,16,17,18,19,20,21,24,25,26,27,28,29,30,31 | 08,09,22,23 | 8 | N07:168h | 25,26,27,28,29,30 |
| R-14 | MHD9 | N28, N40 | 14d, anchor 2026-05-01 | 01,02,03,04,05,06,07,08,11,12,13,14,15,16,17,18,19,20,21,22,25,26,27,28,29,30,31 | 09,10,23,24 | 8 | N28:168h, N40:168h | 25,26,27,28,29,30 |
| R-15 | MHD15 | N27 | 14d, anchor 2026-05-01 | 01,02,03,04,05,06,07,08,09,12,13,14,15,16,17,18,19,20,21,22,23,26,27,28,29,30,31 | 10,11,24,25 | 8 | N27:176h | 26,27,28,29,30 |
| R-16 | MHD10 | N09, N16, N24, N35 | 14d, anchor 2026-05-01 | 01,02,03,04,05,06,07,08,09,10,13,14,15,16,17,18,19,20,21,22,23,24,27,28,29,30,31 | 11,12,25,26 | 8 | N09:184h, N16:184h, N24:184h, N35:184h | 27,28,29,30 |
| R-17 | MHD8 | N03 | 13d, anchor 2026-05-01 | 01,02,03,04,05,06,07,08,09,10,11,14,15,16,17,18,19,20,21,22,23,24,27,28,29,30,31 | 12,13,25,26 | 8 | N03:184h | 27,28,29,30 |
| R-18 | MHD16 | N42 | 14d, anchor 2026-05-01 | 01,02,03,04,05,06,07,08,09,10,11,12,15,16,17,18,19,20,21,22,23,24,25,26,29,30,31 | 13,14,27,28 | 8 | N42:184h | 25,26,29,30 |

CONVENTION CLIENT-PH-CALENDAR recognizes May 25–30; May 1 is ordinary pending client confirmation. SALARY pattern cycles determine scheduled work/rest status throughout the PH block; MP D/N/OFF remains source-only and does not enter payroll. The PH overlay applies to scheduled days only (PD-66); a pattern-rest PH stays rest. Monthly holiday allowance pays every recognized scheduled PH date whether worked or not, if continuity and denial_cutoff=0 pass, and PH work stacks ×1.5 (PD-573).

## Workbook off-pattern work

Every positive attendance on a written-rule rest date should be accepted as rest-day work. This list is generated from each person's May calendar.

| Alias | Date | Hours | Expected classification |
|---|---|---:|---|
| N01 | 2026-05-08 | 11.5 | rest-day work |
| N05 | 2026-05-04 | 7.5 | rest-day work |
| N10 | 2026-05-01 | 10.5 | rest-day work |
| N10 | 2026-05-08 | 11 | rest-day work |
| N12 | 2026-05-12 | 9 | rest-day work |
| N18 | 2026-05-08 | 11 | rest-day work |
| N22 | 2026-05-30 | 11 | rest-day work |
| N23 | 2026-05-30 | 11 | rest-day work |
| N25 | 2026-05-01 | 11 | rest-day work |
| N25 | 2026-05-02 | 11 | rest-day work |
| N28 | 2026-05-23 | 11 | rest-day work |
| N28 | 2026-05-24 | 6 | rest-day work |
| N29 | 2026-05-02 | 8.5 | rest-day work |
| N29 | 2026-05-09 | 9 | rest-day work |
| N29 | 2026-05-16 | 8 | rest-day work |
| N29 | 2026-05-23 | 8 | rest-day work |
| N29 | 2026-05-30 | 8 | rest-day work |
| N32 | 2026-05-30 | 11 | rest-day work |
| N32 | 2026-05-31 | 8 | rest-day work |
| N33 | 2026-05-04 | 12.5 | rest-day work |
| N35 | 2026-05-25 | 10.5 | rest-day work |
| N35 | 2026-05-26 | 11 | rest-day work |
| N36 | 2026-05-29 | 11 | rest-day work |
| N37 | 2026-05-09 | 15 | rest-day work |

## Authorization, acceptance, leave and advance queues

See [`ot-and-acceptances.json`](ot-and-acceptances.json): 494 OT authorization rows / 1444 h; 24 rest-day-work acceptances / 242 h; 133 PH-work acceptances / 1215.5 h.
OT authorization hours are actual hours above the 8 h nominal on scheduled workdays. OT reason is absent from the workbook and must be entered/confirmed via A-17; no reason is invented. For a PH scheduled date, the authorization row overlaps the PH acceptance but payroll classification remains PH work, not a second OT pay line.

Shortfall counts exclude recognized PH dates, whose scheduled hours are handled by the holiday rule. The sidecar lists raw and uncovered shortfalls per person and dated Sick entries. Sick totals have no workbook dates: the synthetic date allocator prefers whole-shift uncovered capacity and never exceeds a date's missing hours. N07's 2.5 h remainder is on 2026-05-28, a scheduled PH date with zero attendance, because all ordinary non-PH shortfall capacity is exhausted; that placement is flagged SI-014 and needs client approval. N07 partial-hour requests (0.5–2.5 h) are not expressible as whole-day P-5 requests; if P-5 refuses them, replace the complete original 24 h Sick set (including the two original 8 h entries) with the sidecar's three 8 h dates. Only two zero-attendance scheduled non-client-PH dates are available; the fallback minimizes PH use and May 1 Labour Day recognition remains pending. Annual has no positive date.

`advance_entries_to_enter` lists each ADV-BL current May installment and each ADV-OLD `سلف قديمة` installment separately; enter them before sequence 1 as advances, not P-7. Run P-2 sequence 1 → P-7 entries/approvals → P-2 sequence 2. G-49 is fixed by PD-735/PD-742; verify every current and old recovery carries exactly once to sequence 2. `p7_entries_to_enter` holds BE and signed BN adjustments with reasons/source references.
