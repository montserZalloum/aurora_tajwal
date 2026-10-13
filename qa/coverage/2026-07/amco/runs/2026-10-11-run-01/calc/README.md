# AMCO expected values

expected.json carries two hour-class results for every person-day:

- workbook: the three raw workbook class cells.
- system_by_written_rule: an independent calculation from the AMCO billing rule in the written docs and the documented synthetic start-time convention.

The source is an invoice-hours workbook, not payroll. This calculation produces no pay, SS, deductions, or invoice amount.

## Rule sources

The AMCO-specific written model is checkout_threshold in docs/phases/phase-7-billing/spec.md §2.4 and PRD §§3.2.7, 4.3, and 5.7.3. It defines a standard 10-hour day with 8 Regular hours, checkout bands at 19:00 → 2 OT and 20:00 → 3 OT, night bands through 07:00/08:00, Friday as the holiday weekday, and hh:mm parsing for partial hours. Requirements FR-BIL-6 states the same AMCO-specific checkout/Friday rules.

For a non-Friday day, the expected overtime is the last documented checkout band at or before the synthetic checkout, capped at the recorded total. Regular is the remainder. If no band matches, OT is zero. Friday hours go to OT Holiday. The expected values use the written AMCO billing rule, not api/src code or system output.

## Differences that need a ruling

| ID | Person-day | Workbook | Written rule | Status |
|---|---|---|---|---|
| OR-AMCO-OT-THRESHOLD | A25, 2026-07-04 | 8 Regular + 1 OT | Synthetic 09:00–18:00 has no checkout band, so 9 Regular + 0 OT | owner_ruling_needed |

The competing general classification rule in requirements §4.4 says basic = MIN(actual, roster) and overtime = MAX(actual − roster, 0). With an 8-hour roster it yields the workbook's 8+1. The AMCO-specific checkout bands have no band before 19:00. The one-hour difference depends on the selected synthetic clock times and is not a product defect.

Friday class values match the AMCO-specific written rule and workbook. The meaning and contract billability of the OT Holiday label remain unresolved: FR-BIL-6 says Friday on the billing side, FR-BIL-3 defers to client contract recognition, and DD-8 is open.

The signed sheets total 12484.9 hours and the workbook AJ162 total is 12485.5. FR-BIL-6 still says the invoice basis needs confirmation; the decision summary says س61 dropped under manual migration. No invoice basis is selected.

## Synthetic clocks

The PDF's signed daily sheet shows 08:00 day In and 20:00 night In; the examples include 19:00/20:00 day checkout and 07:00/08:00 night checkout. Those clock spans include a one-hour difference from the recorded work hours. The synthetic rule requires Out = In + workbook hours, with no break or jitter. The generator therefore uses 09:00 for day workers and 21:00 for night workers so a 10/11-hour span ends at 19:00/20:00 or 07:00/08:00. These are synthetic clock choices, not a claim that the staff actually started at 09:00/21:00.

## Owner rulings and client inputs

See owner_rulings and client_inputs in expected.json. The open items cover Friday meaning/billability, invoice basis, the checkout band versus 8-hour threshold, worker pay model and rates, SS registration, sale rates by HK/SV title, hire/termination dates, and OT supporting documents.

## Validation

build_expected.py sums daily values, compares workbook employee totals to AJ row totals, applies only written rule parameters, and writes decimal hours as strings. The reference self-check is in ../reference/self-check.md; the synthetic punch span check is in ../punches/manifest.json.
