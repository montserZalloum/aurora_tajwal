# GAS May 2026 synthetic punches

Source: [SALARY daily grid / `employees.json`](../reference/employees.json). No client device export or real clock/break times were supplied. These are clean synthetic punches; one pair per person per positive workbook day, no jitter and no invented absence punches. Zero-hour cells produce no punches. Shift definitions below are conventions for the UI lane: create the matching shift types before importing these files.

## Shift types and clock windows

| Code | Pattern / attendance type | In | Nominal Out | Break | Nominal paid h | Crosses midnight? | UI creation / generator behavior |
|---|---|---:|---:|---:|---:|---|---|
| `gas1-day-12h` | GAS1 / شفتات | 08:00 | 20:00 same date | 00:00 | 12 | No | Create as the GAS1 day shift. The synthetic In uses 08:00; Out = In + the workbook's actual hours, so a partial shift ends earlier and extra hours extend later. |
| `gas2-night-12h` | GAS2 / شفتات | 20:00 | 08:00 next date | 00:00 | 12 | Yes | Create as the GAS2 night shift. Its entry date remains the workbook date; the checkout is next day. No actual May 30 GAS2 hours cross from a PH day into May 31. The off-pattern G17 May 31 pair checks the month-end next-date checkout. |
| `k-day-8h` | K / يوميات | 08:00 | 16:00 same date | 00:00 | 8 | No | Create as the K daily shift. OT extends the checkout beyond 16:00 by the exact excess hours. |

All breaks are zero because the workbook records payable hours only and provides no break duration to subtract. Times are clock conventions, not claims about Attarat's real roster. The generated Time values use `HH:MM:SS` so hundredths of an hour such as 8.77 are exact to the source second. Exact definitions are frozen in [`gas-2026-05.json`](../../../tools/punch-configs/gas-2026-05.json).

## Pattern schedules the UI lane must create

| Pattern | Cycle / work-rest sequence | May 2026 base work dates | Base rest dates | PH handling | Anchor |
|---|---|---|---|---|---|
| GAS1 | 4 work / 4 rest, 12 h on each work day | 1, 6–9, 14–17, 22–25, 30–31 | 2–5, 10–13, 18–21, 26–29 | Mark May 25–30 PH as the workbook does; this overlays the base cycle (25 is base work, 26–29 rest, 30 work). PH overrides the base day class; no required-hour credit on PH days. | 2026-04-28 is first work day of the cycle (Apr 28–May 1 work). |
| GAS2 | Opposite 4 work / 4 rest phase, 12 h on each work day | 2–5, 10–13, 18–21, 26–29 | 1, 6–9, 14–17, 22–25, 30–31 | Mark May 25–30 PH as the workbook does; this overlays the base cycle (25 rest, 26–29 work, 30 rest). PH overrides the base day class; no required-hour credit on PH days. | 2026-04-24 is first work day of the cycle (Apr 24–27 work; Apr 28–May 1 rest). |
| K | Every calendar day is a work day, 8 h; no rest days | 1–31 | None | Do not mark May 1 or May 25–30 PH on K. G-64 records the daily-wage PH overlay problem; these stay K basic/OT days. | Effective pattern starts 2026-05-01; no rotation anchor. |

The PH-block calendar for Jordan in May 2026 is May 25 Independence Day and May 26–30 Eid al-Adha; May 1 Labour Day is a national holiday but the workbook leaves it as an ordinary pattern date. [Jordan PM notice](https://www.pm.gov.jo/AR//NewsDetails/am0751), [CBJ 2026 holiday list](https://www.cbj.gov.jo/ebv4.0/root_storage/en/eb_list_page/banks_holidays_2026.pdf).

## Positive off-pattern work to preserve

Only these seven positive person-days have actual hours on a blank GAS1/GAS2 roster day. Classify them as rest-day work; they are the only intentional roster mismatches in the synthetic import. Do not move the hours to adjacent workdays.

| Alias | Date | Hours | Pattern / reason |
|---|---|---:|---|
| G07 | 2026-05-21 | 12 | GAS1 blank/rest date |
| G14 | 2026-05-22 | 12 | GAS2 blank/rest date |
| G17 | 2026-05-01 | 12 | GAS2 blank/rest date |
| G17 | 2026-05-09 | 12 | GAS2 blank/rest date |
| G17 | 2026-05-16 | 12 | GAS2 blank/rest date |
| G17 | 2026-05-17 | 11.7 | GAS2 blank/rest date |
| G17 | 2026-05-31 | 11.75 | GAS2 blank/rest date; Out is 2026-06-01 07:45 |

By-person rest-day acceptance hours: G07 12, G14 12, G17 59.45; all other aliases 0. **Overall: 83.45 h across 7 acceptances.**

Rostered numeric days with zero attendance are left without synthetic punches because the file has no absence reason. Positive hours on a workday that exceed its nominal 8/12 h remain one continuous pair and checkout after the nominal end; they are not extra shifts. For a midnight pair, retain the workbook entry date per BR-5. PH crossing classification follows BR-5a if an actual pair touches a PH boundary.

## UI authorisations and acceptances before daily sheets

The generated queue source is [`ot-and-acceptances.json`](ot-and-acceptances.json). The UI lane should create the OT authorisations and accept each rest-day/PH work item before daily sheets. The OT list measures raw hours over nominal shift length on a rostered date (including a PH date if it ever exceeds nominal); the workbook has no such GAS Shifts excess.

### OT authorisations

| Alias | Date | Actual h | Nominal h | Authorise excess h |
|---|---|---:|---:|---:|
| G02 | 2026-05-18 | 10.82 | 8 | 2.82 |
| G02 | 2026-05-26 | 12 | 8 | 4 |
| G02 | 2026-05-27 | 12 | 8 | 4 |
| G02 | 2026-05-28 | 12 | 8 | 4 |
| G02 | 2026-05-29 | 12 | 8 | 4 |
| G02 | 2026-05-30 | 12 | 8 | 4 |
| G06 | 2026-05-26 | 11.48 | 8 | 3.48 |
| G06 | 2026-05-27 | 12 | 8 | 4 |
| G06 | 2026-05-28 | 12 | 8 | 4 |
| G06 | 2026-05-29 | 12 | 8 | 4 |
| G12 | 2026-05-16 | 11.82 | 8 | 3.82 |
| G12 | 2026-05-18 | 12 | 8 | 4 |
| G13 | 2026-05-27 | 12 | 8 | 4 |

By-person authorized hours: G01 0, G02 22.82, G03 0, G04 0, G05 0, G06 15.48, G07 0, G08 0, G09 0, G10 0, G11 0, G12 7.82, G13 4, G14 0, G15 0, G16 0, G17 0. **Overall: 50.12 h across 13 authorisations.**

### PH-date work acceptance (Shifts only)

Every positive Shifts person-date on the workbook's May 25–30 PH overlay is listed here. K is excluded because it has no PH overlay.

| Alias | Date | Hours |
|---|---|---:|
| G01 | 2026-05-25 | 3.47 |
| G01 | 2026-05-30 | 12 |
| G03 | 2026-05-25 | 12 |
| G03 | 2026-05-30 | 11.45 |
| G04 | 2026-05-26 | 12 |
| G04 | 2026-05-28 | 12 |
| G04 | 2026-05-29 | 12 |
| G07 | 2026-05-25 | 10.62 |
| G07 | 2026-05-30 | 12 |
| G08 | 2026-05-26 | 12 |
| G08 | 2026-05-27 | 10.88 |
| G08 | 2026-05-28 | 12 |
| G08 | 2026-05-29 | 8 |
| G10 | 2026-05-25 | 12 |
| G11 | 2026-05-27 | 12 |
| G15 | 2026-05-26 | 12 |
| G15 | 2026-05-28 | 12 |
| G15 | 2026-05-29 | 11.43 |
| G16 | 2026-05-25 | 12 |
| G16 | 2026-05-30 | 11.8 |

**Total: 223.65 h across 20 PH work acceptances.**

### Roster shortfall / absence queue

Count a non-PH rostered date with no attendance or partial attendance; PH overlays are excluded from the regular roster shortfall queue. The JSON includes each date, rostered hours, actual hours, shortfall hours and state.

| Alias | Person-dates |
|---|---:|
| G01 | 7 |
| G02 | 25 |
| G03 | 6 |
| G04 | 3 |
| G05 | 31 |
| G06 | 27 |
| G07 | 6 |
| G08 | 9 |
| G09 | 10 |
| G10 | 9 |
| G11 | 12 |
| G12 | 28 |
| G13 | 30 |
| G14 | 12 |
| G15 | 4 |
| G16 | 9 |
| G17 | 6 |

**Total: 234 person-dates.**

## Generated files

- `GAS-2026-05-SYNTHETIC.xlsx` — all 17 people.
- `GAS-2026-05-SYNTHETIC-2p.xlsx` — G01 GAS1 plus G04 GAS2 for import-shape smoke.
- `manifest.json` — source, clock/pattern mapping, alias-to-badge mapping, generator revision and self-test results.

Run from the repository root with `/Users/montaser/projects/corex-customers/tajwal-qa-work/venv-phos/bin/python -I qa/coverage/tools/synthetic_punches.py --reference-json qa/coverage/2026-05/gas/reference/employees.json --config qa/coverage/tools/punch-configs/gas-2026-05.json`. Generator self-tests run for both files automatically.
