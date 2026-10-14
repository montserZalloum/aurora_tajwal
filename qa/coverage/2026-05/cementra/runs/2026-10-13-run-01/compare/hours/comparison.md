# Cementra May 2026 — hour comparison, attempt 2

Sequence 2 is the verdict basis. The expected hours are from the R2 oracle; system records are the post-P-2 attendance and day_classification readback. The raw per-alias/day/class results are in [comparison.json](comparison.json), and assigned classes are in [adjudicated-hours.csv](../adjudicated-hours.csv).

## Scope and count

- Period: 2026-05.
- 1,891 expected person-days × four attendance classes.
- 60 registered people; M61 is a source alias excluded under OR-01.
- 1,104 expected positive-attendance days; all 1,104 have a system attendance record.
- 110 person-day/class comparison rows require adjudication: 71 K calendar-overlay product rows (G-64 candidate), 8 uncertain synthetic-time rows, and 31 M61 rows (owner_ruling_needed OR-01).
- At payslip-line level, 31 hour rows differ: 28 K calendar-overlay rows and 3 M61 rows. The 28 K differences move 152 hours between basic and overtime; K pays both at 1.125 JOD/hour, so this classification movement has no cash impact.

## Pay-hour totals

| Line | System hours | Workbook hours | R2 written-rule hours | Reading |
|---|---:|---:|---:|---|
| Basic | 8,591 | 8,591 | 8,439 | Includes 152 K public-holiday overlay hours classified as basic rather than overtime. |
| Overtime | 4,183 | 4,407 | 4,335 | 152 K hours move to basic under the overlay; K uses the same rate for both lines. |
| M rest-day work | 104 | 104 | 104 | Eight instructed M rest-day cells accepted and paid. |
| Public-holiday work | 472 | 512 | 472 | The 472 system M hours are paid at ×1.5. The additional workbook amount includes historical classification differences. |

## Adjudication

1. **K public-holiday overlay — product candidate G-64.** All 424 K hours on May 25, 26 and 30 were accepted. The system classifies 392 h as holiday_seconds and 32 h as basic_seconds even though K is every-day and its daily-wage rule has no PH premium. K has no holiday_work line; its basic and overtime rate is the same 1.125 JOD/h. The readback confirms the classification path and no total K cash change.
2. **Synthetic long spans — uncertain.** Eight comparison rows are tied to generated 24-hour spans. Their source supplies daily totals, not real punch times; do not treat clock-boundary classifications as observed client behavior.
3. **M61 — owner ruling OR-01.** The 31 expected M61 rows have no system person or contract because the duplicated-name row has no pay rate, pattern, or attendance and is outside totals.

No unmatched positive expected-attendance day remains. Every non-PASS class is listed in the adjudicated CSV with alias, date, hours, and reason. Workbook-only anomalies are N-E and are listed in the [case matrix](../../coverage-matrix.csv).
