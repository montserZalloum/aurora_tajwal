# Cementra May 2026 — R2 comparison (attempt 2)

Sequence 2 is the verdict basis. Sequence 1 is retained only for the advance-posting reproduction. The oracle fix marker is present at [`calc/ORACLE-R2.done`](../calc/ORACLE-R2.done); it defines folded monthly basic and keeps the two OR-11 holiday-allowance interpretations. The earlier-client comparator regression was byte-identical per the marker.

## Run and readbacks

- Database `tajwal_qa_cem05_202605`, period `2026-05`, sequence-2 run `01M4V9HDWR7FY2PVKN9HFSVG5G`; status completed, 60 slips, 0 halts.
- Payslip source: [`system/payslips-r2-seq2.json`](../system/payslips-r2-seq2.json). Attendance/classification source: [`system/attendance-r2-seq2.json`](../system/attendance-r2-seq2.json).
- Raw pay comparator: [`payslips/comparison.json`](payslips/comparison.json), [`payslips/comparison.md`](payslips/comparison.md). Raw hour comparator: [`hours/comparison.json`](hours/comparison.json), [Cementra hour adjudication](hours/comparison.md).
- Run-local line map [`data/compare-line-map-attempt2-adapted.json`](../data/compare-line-map-attempt2-adapted.json) adds the system’s `allowance_general`, `allowance_personal` and `settlement_component` names to REF’s line map. The `compare_hours.py` expected-data adapter is [`data/compare-hours-expected-adapted.json`](../data/compare-hours-expected-adapted.json); it only reshapes R2’s day classifications for the shared tool and adds no oracle values. No shared comparator was edited.

## Adjudicated deltas

The payslip comparator produced 1,037 money rows: 730 match, 290 differ against the compared workbook amount, and 17 missing-system-person rows for M61 (OR-01). The 379-row adjudication file includes both those 290 amount differences and component-quantity differences that may have a matching zero-money line. It re-counts as:

| Class | Rows | Main cause |
|---|---:|---|
| `product` | 145 | G-49 advance recovery; BR-6a differences (G-55); K PH calendar overlay (G-64 candidate) |
| `owner_ruling_needed` | 125 | OR-01 excluded person, OR-02 partial-week convention, OR-05 signed negative BE presentation, OR-11 workbook versus written allowance |
| `input` | 41 | OR-02 applied BR-6a versus historical Friday values, OR-06 missing sick dates, OR-10 manual BA cells, P-7’s directed two-decimal BE values |
| `harness` | 68 | Comparator compares a four-decimal stored amount with a full-precision expected value; component hours and exact amounts are retained in the raw line readback |

See [`adjudicated-money.csv`](adjudicated-money.csv) for every row, including alias, category, both expected amounts, system amount, hour quantity and assigned class. Every monthly M rest quantity is in [`rest-entitlement-by-person.csv`](rest-entitlement-by-person.csv); every M holiday-allowance quantity is in [`holiday-allowance-by-person.csv`](holiday-allowance-by-person.csv).

The hour comparison covers 1,891 person-days × four classes. Its 110 mismatches re-count as 71 product (G-64 K overlay), 8 `uncertain (synthetic)` (24-hour PH-date spans), and 31 owner-ruling (M61 absent under OR-01). There were no unmatched positive expected attendance days. The 31 aggregate payslip-hour mismatches are 28 daily K PH-overlay rows and 3 M61 rows. Row-level evidence and reasoning are in [`adjudicated-hours.csv`](adjudicated-hours.csv) and [`adjudicated-payslip-hours.csv`](adjudicated-payslip-hours.csv).

## Explicit rule checks

| Check | Readback and result |
|---|---|
| Monthly base 290/248 | M04’s active unit rate is `1.16935483870967741935` JOD/h (`290 ÷ (8 × 31)`). The monthly model emits one `basic` money line. M04’s 152 basic hours, 32.380833 rest hours and 40 holiday-allowance hours are folded into `basic` = 262.3809 JOD; `rest_entitlement` and `holiday_allowance` carry their quantities with amount zero. This is PD-364 / PRD §5.5.1, not G-65. |
| Mid-month monthly basic | M06 starts 18 May. Its `basic` line is 55 work hours at the same 290/248 rate; folded rest/allowance produce 121.7799 JOD, matching the R2 rule amount 121.7799539 to four-decimal storage. It is not prorated by employed calendar days. |
| BR-6a rest | 27 M quantities match the written calculation within 0.01 h. Nine differ by more than 0.01 h (G-55); M19 and M36 are separately `owner_ruling_needed` (OR-02) because the oracle applies full weight to their partial contract weeks while the configured three-day floor returns zero. Exact per-person values are in the rest table. |
| Holiday allowance | Actual is 40 h for 34 M people and 0 h for M16/M19/M33/M36. That matches the R2 whole-May attendance cutoff plus continuity candidate, not the earlier PH-block-only interpretation (only M12/M20/M28/M35/M38). The workbook records 48 h for 36 M rows. This remains OR-11, not a product claim. |
| M public-holiday work | All 472 M PH hours (38 records / 28 aliases) are payable. `holiday_work` totals 827.9019 JOD at `1.5 × 290/248` (four-decimal line storage). |
| K PH dates | All 424 K PH-date hours are payable; attendance classifies 392 h as PH and 32 h as basic because the global calendar overlays K’s every-day pattern. K has no `holiday_work` payslip line and no 1.5 premium. Its rule profile disables PH premium. The overlay moves 152 h from K overtime to basic; both use 1.125 JOD/h, so K basic is 3,894 h / 4,380.75 JOD versus 3,742 h / 4,209.75 expected, and OT is 2,434 h / 2,738.25 versus 2,586 h / 2,909.25 expected; combined cash is unchanged at 7,119 JOD. This is the G-64 calendar cause, with no K D allowance due in May. |
| Daily-wage OT ×1.0 | The effective K rule is `same_rate`, multiplier 1.0000. M01’s 148 h OT line is 1.125 JOD/h = 166.50 JOD. The 152-hour aggregate class shift above is not an OT-premium money loss. |
| General allowance | M denominator resolves to 21 pattern days. The five D=25 inputs yield 21.4285, 22.6190, 25.0000, 17.8571 and 22.6190 JOD at stored four-decimal precision. Personal amounts are M03=60, M47=40, M56=32. M17/M59 receive none under OR-10. |
| Social security | 34 of 60 are enrolled; 24 are covered as monthly salaried, 10 K workers meet the 16-day threshold, and 26 are not enrolled. All enrolled `pot` values equal the 290 JOD registered wage; G-48 is not reproduced. The nine 05-xx joiners are not on the SS-LIST-MAY enrollment list. |
| Advances | 29 plans, 2,895 JOD principal; 29 May instalments total 2,670 JOD. Every `posted_payslip_line_id` still joins a sequence-1 `advance_repayment`; sequence 2 has zero such lines. G-49 is reproduced. |
| BE | Ten sequence-2 `settlement_component` lines equal the directed inputs, net +108.35 JOD. Six comparator differences are only the specified 2 dp input versus cached formula precision. M57’s -40 line reduces net correctly but is presented as +40 gross / +40 deductions relative to the oracle; OR-05 presentation is owner-ruling-needed, not a net defect. |

## Largest remaining net differences

Positive amounts below mean sequence-2 system net exceeds the R2 written-rule net; the dominant cause is G-49 unless noted.

| Alias | Actual net | Written-rule net | Delta | Cause |
|---|---:|---:|---:|---|
| M12 | 397.4816 | 138.5740 | +258.9076 | 250 JOD missing advance + 8.91 JOD G-55 rest quantity |
| M16 | 243.1923 | 43.1924 | +199.9999 | 200 JOD missing advance |
| M04 | 373.9373 | 173.9374 | +199.9999 | 200 JOD missing advance |
| M35 | 419.9040 | 256.5401 | +163.3639 | 150 JOD missing advance + 13.36 JOD G-55 rest quantity |
| M50 | 194.2500 | 44.2500 | +150.0000 | 150 JOD missing advance |
| M60 | 299.0986 | 149.0987 | +149.9999 | 150 JOD missing advance |

Other rule-sensitive lines include M20 basic +8.91 JOD versus R2 (G-55), M19/M36 partial-week rest underpayments (OR-02), and M33 missing sick pay (OR-06; no dates) plus G-55. The unrounded line-by-line data is preserved in the comparator JSON and adjudicated CSVs.

## Findings and G-IDs

- **G-49 reproduced:** the sequence-2 advance-binding readback records 29 posted instalments on sequence 1 and zero sequence-2 repayment lines. See [`data/stage3-cem05-advance-binding.json`](../data/stage3-cem05-advance-binding.json) and sequence-2 SQL readback.
- **G-55 rechecked:** nine M aliases exceed 0.01 h versus BR-6a; M19/M36 are OR-02. Cite [G-55](../../../../../GAPS.md) and requirements BR-6a. The affected folded basic component is intentional per PD-364; its quantity difference is not G-65.
- **G-23 observed:** M35 and M33 T-7 `roster_mismatch` evidence still says `actual_seconds=0` although the R2 attendance readback totals 252 h / 200 h respectively. This is existing [G-23](../../../../../GAPS.md); it is queue evidence only and does not change P-2 money.
- **G-48 not reproduced:** registered-wage pots match for all 34 enrolled persons.
- **G-63 remains a proposed product limitation:** A-9 screen text says the cohort form cannot price `pay_model.daily_wage` from contract rates; it needs the 9 JOD/day rate and the 8-hour conversion. It skipped 25 daily-wage kinds but did not block activation or P-2.
- **G-64 remains a proposed product limitation:** A-10 offers `worked_days / pattern_days`, not fixed ÷31. K resolves to 25 because the shared PH calendar overlays its every-day pattern; that same overlay produces the observed K PH class shifts. There is no K D allowance in May, so the denominator has no cash impact in this run.
- **G-65 withdrawn:** PD-364 deliberately folds rest/holiday allowance hours into one basic money line and keeps separate component lines at zero amount. R2’s basic comparator matches the written formula apart from the separately classified G-55 / OR-02 quantities and four-decimal storage.

No new G-ID is proposed. `GAPS.md`, `COVERAGE.md` and `CASE-CATALOGUE.md` were not edited.
