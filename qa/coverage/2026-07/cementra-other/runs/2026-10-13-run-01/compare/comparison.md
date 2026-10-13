# Comparison — Cementra Other July 2026, attempt 2

The final comparison uses attempt-2 `_snap_computed_wc` read-backs and the REF-provided `calc/expected.json`. C12 follows the accepted one-contract ruling: row 42 Jul 23 (4 h) and row 47 Jul 27 (8 h) are one person's non-overlapping schedule, so all 12 h price on P at 1.125 JOD/h. `calc/` was not edited.

## Counts

| Comparison | Rows | Match | Differ | Interpretation |
|---|---:|---:|---:|---|
| Payslip, person/category | 224 | 167 | 57 | Most differences are source category placement, advance slip allocation, workaround tax, or sub-cent precision. |
| Payslip, logical contract/category | 304 | 223 | 81 | Each row is grouped across the Jul-1 predecessor and Jul-2 successor for the same logical contract. |
| Hours, contract/date/class | 589 per class | 589 per class | 0 | Basic, OT, Friday/rest-day and holiday all match workbook and written rule. |
| Hours, person/date/class vs workbook | 434 per class | 434 per class | 0 | Person totals preserve workbook categories. |
| Hours, person/date/class vs written-rule projection | basic 362/434; OT 362/434; rest/holiday 434/434 | — | 72 basic + 72 OT | Per-person aggregation combines multiple contracts; the contract view is the correct written-rule comparison for K-007. |

Machine outputs: [payslip comparison JSON](stage3-payslips/comparison.json) · [contract hours](stage3-hours-per-contract/comparison.json) · [person hours](stage3-hours-person/comparison.json). The row-level adjudication export is [`data/stage3-money-line-classifications.csv`](../data/stage3-money-line-classifications.csv); queue classifications are [`data/stage3-queue-classification.csv`](../data/stage3-queue-classification.csv).

The 138 differing payslip comparison rows are classified as source_inconsistency 52, owner_ruling_needed 8, environment 13, and uncertain (synthetic/sub-cent precision) 65. No differing money row is filed as product or input; input queue issues are separated below. All 390 exact comparison rows are `verified`. Row classes and reasons are in [`data/stage3-money-line-classifications.csv`](../data/stage3-money-line-classifications.csv).

## Difference classifications and examples

### Source inconsistency — workbook categories differ from per-contract rules

The system's line classes match `system_by_written_rule` per contract. Some workbook salary totals count rest-day or excess hours under basic and leave the OT/Friday columns at zero. Examples below show the system amount matching the written-rule column while differing from the workbook column:

| Alias / contract | Line | Workbook | Written rule | System | Difference class |
|---|---|---:|---:|---:|---|
| C04:P | basic | 396 | 234 | 234.0000 | source_inconsistency |
| C04:P | overtime | 0 | 153 | 153.0000 | source_inconsistency |
| C01:P | basic | 279 | 234 | 234.0000 | source_inconsistency |
| C01:P | rest_day_friday | 0 | 45 | 45.0000 | source_inconsistency |
| C07:P | basic | 558 | 468 | 468.0000 | source_inconsistency |
| C07:P | rest_day_friday | 0 | 90 | 90.0000 | source_inconsistency |
| C07:S | basic | 310 | 260 | 260.0000 | source_inconsistency |
| C07:S | rest_day_friday | 0 | 50 | 50.0000 | source_inconsistency |

C12:P has 12 h × 1.125 = 13.50 basic, with no second contract or second payslip. The workbook's two allowance rows each show 0.96 (1.92 total); the system applies 25 × 2/26 = 1.9230 JOD, or 1.92 at 2 dp. This reconciles the duplicate workbook rows as one contract; it is not a product defect.

### Allowance numerator — Friday-only days do not count

The active site rule uses `worked_days ÷ pattern_days` with 26 KK workdays. The read-back matches positive-basic worked days, excluding Friday-only rest-day work. C13 has one 8 h basic date and three Friday work dates; its general allowance is 25 × 1/26 = 0.9615 JOD, so the Friday-only dates did not add numerator days. C01 has 26 positive-basic dates and five Friday dates; the allowance remains 25 × 26/26 = 25 JOD (24.9999 after line storage). C12 has two positive-basic dates and one allowance amount 1.9230. These values follow the configured and read-back proration. [Payslip lines](../system/payslips.json) · [active rule](../data/stage1-site-rules.json).

### Owner ruling needed — advance recovery slip allocation

Amounts are right at person level, but the P/S placement differs from the workbook's contract rows. All installments attach to the primary contract slip:

| Person | Workbook P / S | System P / S | Aggregate | Difference class |
|---|---:|---:|---:|---|
| C01 | 100 / 0 | 100 / 0 | 100 | match |
| C06 | 100 / 50 | 150 / 0 | 150 | owner_ruling_needed |
| C07 | 300 / 100 | 400 / 0 | 400 | owner_ruling_needed |

ADV is person-level, but the accepted ruling did not state whether instalments should follow their source contract or the primary slip. No product claim is made. C06's P primary slip is −25.50; S is +371.4999; with the Jul-1 predecessor slips the person sum is 345.9999 (346 at 2 dp), so the person-level INV-12 check does not halt. G-58 is withdrawn; settlement/payment remains unverified because no settlement ran.

### Environment — tax workaround and contract versioning

Jordan-2026 brackets are unconfirmed and were seeded as a labelled workaround. C07's person-level taxable base is 917.9998. The system annualizes it: `max(0, 917.9998 × 12 − 9,000) = 2,015.9976`; 5% yields 100.79988/year, divided by 12 = 8.39999/month. The stored line is 8.3999 on C07:P. Thus the system calculated tax across P+S and posted it once to P; this is not per-contract annualization. Attempt 1's 1.40 predates recovered Friday work. The API workaround's dated successors create 38 physical payslip rows, grouped here into 19 logical P/S contracts; Jul-1 values stay on predecessor rows.

Evidence: [Jordan-2026 table](../data/workaround-tax-brackets.json) · [C07 tax SQL trace](../sql/1791890239818-stage3-cemo-c07-primary-income-tax-trace.txt) · [physical and logical slip mapping](../system/payslips.json).

### Uncertain (synthetic) — sub-cent allowance persistence

Fractional allowances persist at four decimals. Examples include C12:P 1.9230 vs exact 1.923076… (1.92 at 2 dp) and C01's repeated contract allowance 24.9999 vs 25. The amount is below 0.01 JOD; the exact customer rounding rule is not inferred from synthetic input. No product gap is proposed.

### Product and input findings

- **Product, G-57:** the engine handles FR-EMP-15 step 1 when work codes are present; the E-3/onboarding UI paths do not expose the field. Attempt-2 attribution and money comparisons pass after the labelled API workaround, so K-007 is PART due to setup UI coverage. [Finding](../findings.md#f-01--work-code-is-not-settable-from-a-contract-screen).
- **Product, G-23:** stale open roster evidence recurred in 12 zero-second July rows and four mid-acceptance C01/C07 rows. Queue evidence did not update to the later attendance state; pay was not affected. No new gap is proposed.
- **Input:** C02 is 152 h actual vs 208 h roster with no source absence reason; C06 Jul 1 is 18 h across P/S vs the 16 h person-day threshold. Both remain open. C12's duplicate SALARY row is a workbook source inconsistency.
- **Existing checks:** G-48 was not reproduced (five 290 JOD SS bases, 21.75 employee share each, once/person); G-49 was not tested because there was only one P-2 run; G-54 is not implicated (OT/rest multiplier 1.0 works for this per-hour setup).
- **Harness/environment:** no comparator harness failure remained. Attempt 1/2 model comparison changed only for the explicitly changed work-code setup and subsequent acceptances; no Tadamon/JPMC/AMCO comparison tool was edited in this lane.
