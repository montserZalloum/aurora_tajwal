# AMCO July 2026 synthetic punches

These files are synthetic, deterministic BioTime-format inputs generated from the monthly hours workbook. A positive person-day gets one complete In/Out pair whose span equals Regular + OT + OT Holiday; a zero-hour day gets no punches. No noise, break, missed punch, duplicate, or rounding adjustment is added.

## Start table

| Shift code | Synthetic IN | Basis |
|---|---:|---|
| day | 09:00 | Inferred from the FR-BIL-6 19:00/20:00 checkout bands and an exact no-break span. |
| night | 21:00 | Inferred from the FR-BIL-6 07:00/08:00 night checkout bands and an exact no-break span. |

The signed PDF shows 08:00 day In and 20:00 night In, with examples of 19:00/20:00 day checkout and 07:00/08:00 night checkout. The signed sheet's Working Time is one hour less than those clock spans, consistent with a one-hour break. The synthetic export must not add a break, so the start times above are shifted by one hour to preserve both the source checkout bands and the required Out = In + workbook hours rule. They are test conventions, not actual punches or an asserted roster.

Eight aliases use the night section seen in the signed sheets: A02, A21, A22, A31, A32, A35, A46, A51. The remaining 43 aliases use day.

## Stable synthetic badges

Badges are invented from aliases; no client/device badge is copied.

| Alias | Synthetic badge | Alias | Synthetic badge | Alias | Synthetic badge |
|---|---|---|---|---|---|
| A01 | AMCO-A01 | A18 | AMCO-A18 | A35 | AMCO-A35 |
| A02 | AMCO-A02 | A19 | AMCO-A19 | A36 | AMCO-A36 |
| A03 | AMCO-A03 | A20 | AMCO-A20 | A37 | AMCO-A37 |
| A04 | AMCO-A04 | A21 | AMCO-A21 | A38 | AMCO-A38 |
| A05 | AMCO-A05 | A22 | AMCO-A22 | A39 | AMCO-A39 |
| A06 | AMCO-A06 | A23 | AMCO-A23 | A40 | AMCO-A40 |
| A07 | AMCO-A07 | A24 | AMCO-A24 | A41 | AMCO-A41 |
| A08 | AMCO-A08 | A25 | AMCO-A25 | A42 | AMCO-A42 |
| A09 | AMCO-A09 | A26 | AMCO-A26 | A43 | AMCO-A43 |
| A10 | AMCO-A10 | A27 | AMCO-A27 | A44 | AMCO-A44 |
| A11 | AMCO-A11 | A28 | AMCO-A28 | A45 | AMCO-A45 |
| A12 | AMCO-A12 | A29 | AMCO-A29 | A46 | AMCO-A46 |
| A13 | AMCO-A13 | A30 | AMCO-A30 | A47 | AMCO-A47 |
| A14 | AMCO-A14 | A31 | AMCO-A31 | A48 | AMCO-A48 |
| A15 | AMCO-A15 | A32 | AMCO-A32 | A49 | AMCO-A49 |
| A16 | AMCO-A16 | A33 | AMCO-A33 | A50 | AMCO-A50 |
| A17 | AMCO-A17 | A34 | AMCO-A34 | A51 | AMCO-A51 |

## Outputs and checks

- AMCO-2026-07-SYNTHETIC.xlsx has all 51 people.
- AMCO-2026-07-SYNTHETIC-2p.xlsx has A01 (day) and A02 (night), for the UI lane's format check.
- manifest.json records the source workbook/sheet, clock table, aliases/badges, generator revision, and self-test result.
- Device cases K-101…K-106 are N-E; the generated pairs intentionally do not exercise device errors.

The generator reopens each workbook and asserts the employee set, stable synthetic badges, one pair per positive day, no punches on zero-hour days, and exact elapsed span per person-day. The month-end night Out is dated 2026-08-01 and the declared window extends through 2026-08-01 23:59:59.
