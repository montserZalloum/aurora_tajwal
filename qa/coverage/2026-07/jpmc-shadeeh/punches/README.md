# JPMC & Shadeeh synthetic punches — July 2026

Source is the SALARY `F:AJ` daily grid in the JPMC workbook reference. Every positive-hour day receives one continuous Check In / Check Out pair; blank/zero days receive no punches. No machine evidence was supplied, so these rows are synthetic and cannot independently prove attendance.

## Shift setup for the UI lane

Create one shift type and assign it on every roster workday in the pattern table below:

The workbook provides hours, not clock times. `06:00–14:00` is a synthetic UI shift convention, not a claim about the client's actual shift; the zero break preserves the recorded hours exactly.

| Shift code | UI shift type | Start | Scheduled end | Break | Paid hours | Synthetic punch behavior |
|---|---|---:|---:|---:|---:|---|
| `day-8h` | Day 8h — JPMC/Shadeeh | 06:00 | 14:00 | 00:00 | 8 | In is 06:00; Out is exactly In + the SALARY grid hours. A longer grid day extends the same continuous shift; no invented split or break. |

The largest July grid value is 22 hours: J12, J13, J16, J19, J23 and J24 on July 11. Those continuous pairs end at 04:00 on July 12, attributed to the July 11 entry date. The 22-hour spans come from the workbook; no split or missing-punch noise is added. Every pattern code maps to `day-8h` in `qa/coverage/tools/punch-configs/jpmc-shadeeh.json`.

## July pattern setup

All workdays carry 8 roster hours. The generator uses the pattern row in SALARY as schedule authority; work actually recorded on a rest date is retained as an off-pattern day, not hidden or moved.

| Pattern | Assigned aliases | Work days | Rest days | Hours/day | Required hours |
|---|---|---|---|---:|---:|
| K | J01, J03–J06, J11–J13, J15–J19, J22–J26 | 1–31 | None | 8 | 248 |
| M | J02 | 1, 2, 4–9, 11–16, 18–23, 25–30 | 3, 10, 17, 24, 31 | 8 | 208 |
| M1 | J14, J20, J21 | 1, 2, 5–9, 12–16, 19–23, 26–30 | 3, 4, 10, 11, 17, 18, 24, 25, 31 | 8 | 176 |
| M2 | J10 | 1–5, 7–12, 14–19, 21–26, 28–31 | 6, 13, 20, 27 | 8 | 216 |
| M3 | J07, J27 | 1–9, 12–23, 26–31 | 10, 11, 24, 25 | 8 | 216 |
| M4 | J08 | 1–6, 8–13, 15–20, 22–27, 29–31 | 7, 14, 21, 28 | 8 | 216 |
| M5 | J09 | 1–4, 6–11, 13–18, 20–25, 27–31 | 5, 12, 19, 26 | 8 | 216 |

## Workbook off-pattern work

These SALARY-grid hours fall on a rest date in the employee's SALARY pattern. They are included as written and will be visible as roster mismatch candidates in the UI lane:

| Alias | Pattern | Off-pattern worked dates |
|---|---|---|
| J02 | M | 3, 10, 17, 24, 31 |
| J07 | M3 | 10, 11, 24, 25 |
| J08 | M4 | 7, 14, 21, 28 |
| J09 | M5 | 5, 12, 19, 26 |
| J10 | M2 | 20 |
| J21 | M1 | 11, 18, 25 |

J02's Roster row 3 and J07's Roster row 9 also disagree with the SALARY pattern. Those are workbook-only schedule conflicts; use the SALARY pattern for this fixture and keep the mismatch visible. No other SALARY pattern rest-day work is present.

## Files and verification

- `JPMC-SHADEEH-2026-07-SYNTHETIC.xlsx` — all 27 aliases.
- `JPMC-SHADEEH-2026-07-SYNTHETIC-2p.xlsx` — J01 (`يوميات`) and J02 (`شهري`).
- `manifest.json` — alias-to-synthetic-badge mapping, source workbook/sheet, shift mapping and generator self-test results.

Both workbooks are generated and self-checked by `qa/coverage/tools/synthetic_punches.py`. The self-test checks every alias/day pair, exactly one In/Out pair for positive hours, no pair for zero hours, exact span equality, and badge mapping.
