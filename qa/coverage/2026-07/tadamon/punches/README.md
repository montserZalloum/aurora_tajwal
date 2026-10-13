# Tadamon synthetic punches — July 2026

Create one UI shift type named `TAD-10H` and map each payroll pattern code below to it. The workbook has no clock times; 06:00–16:00 is the explicit synthetic convention used to represent each 10-hour roster day. Break is zero, so the In/Out span equals the workbook hours exactly.

| Workbook code | Shift type for UI lane | Start | End | Break | Paid span |
|---|---|---:|---:|---:|---:|
| T | TAD-10H | 06:00 | 16:00 | 00:00 | 10 h |
| TT | TAD-10H | 06:00 | 16:00 | 00:00 | 10 h |
| BB | TAD-10H | 06:00 | 16:00 | 00:00 | 10 h |

## Roster days

- `T`: 10 h Sunday–Thursday; Friday rest. Rostered workdays are 2026-07-01–2026-07-02, 2026-07-04–2026-07-09, 2026-07-11–2026-07-16, 2026-07-18–2026-07-23, and 2026-07-25–2026-07-30.
- `TT`: 10 h every calendar day, including Fridays.
- `BB` (T18): 10 h on 2026-07-03–2026-07-07, 2026-07-10–2026-07-14, 2026-07-17–2026-07-21, 2026-07-24–2026-07-28, and 2026-07-31; the remaining dates are roster rest.
- The source pattern template `A` exists but no July employee uses it.

The generator writes one In/Out pair for each positive SALARY day and no punches for zero/blank hours. It adds no jitter, missing reads, or device-specific behavior. T13 remains a workbook shortfall: 31 TT roster days and 0 recorded hours, so no punches are generated. The other 35 employees’ daily spans equal their SALARY hours with no rest-day or roster-excess hours.

Files: `TADAMON-2026-07-SYNTHETIC.xlsx`, `TADAMON-2026-07-SYNTHETIC-2p.xlsx`, and `manifest.json`. K-101…K-106 are N-E because these punches are synthetic.
