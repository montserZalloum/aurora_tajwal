# Cementra May 2026 — payroll and hours comparison

## Scope and outcome

The one P-2 audit run was 01M4V5YVBAV47TWFC1S4NDE8G2, completed for شركة سمنترا (Cementra) / سمنترا — الراجحي / الراجحي. It produced 60 slips, no halted employees, and no close or payment action. System values below come from the immutable _snap_computed readback in [payslips.json](../system/payslips.json) and [attendance.json](../system/attendance.json). Expected values come only from [expected.json](../calc/expected.json); row detail is in the [shared payslip comparison](payslips/comparison.md) and [shared hours comparison](hours/comparison.md).

The money comparison contains 976 alias/category rows: 627 match, 333 differ, and 16 expected-only rows for M61, who was excluded under OR-01. The classifier adjudicated 349 differing or missing money rows: 190 product, 110 input, and 49 owner_ruling_needed. Hours comparison has 118 differing cells: 87 input and 31 owner_ruling_needed. Payslip line quantities have 64 differing rows: 61 input and 3 owner_ruling_needed. Full row classifications are in [classifications.json](classifications.json).

## Totals

| Measure | System P-2 | Workbook oracle | Written-rule oracle |
|---|---:|---:|---:|
| Gross JOD | 17,813.5922 | 19,583.5187 | 17,243.6049 |
| Deductions JOD | 3,409.5000 | 3,409.5000 | 3,409.5000 |
| Net JOD | 14,404.0922 | 16,174.0187 | 13,834.1049 |
| Net after excluding deferred signed BE JOD | 14,404.0922 | 16,065.6616 | 13,725.7478 |

The deferred signed BE total is +108.3571 JOD. Comparing system net with workbook net minus deferred BE gives −1,661.5694 JOD. Comparing system net with written-rule net minus deferred BE gives +678.3444 JOD. The system has not been recomputed to enter BE.

| Attendance line hours | System | Workbook | Written rule |
|---|---:|---:|---:|
| Basic | 8,167 | 8,591 | 8,439 |
| Overtime | 4,183 | 4,407 | 4,335 |
| Rest-day work | 104 | 104 | 104 |
| Public-holiday work | 0 | 512 | 472 |

There are 1,104 attendance and classification rows. The 72 PH-date attendance records on 25, 26 and 30 May remain unaccepted/out of roster and have zero payable seconds. All 87 non-M61 hour-comparison differences are PH work left open; the other 31 rows are M61 under OR-01.

## Rule resolution and explicit checks

The active payroll rules are a cloned site profile scoped to Cementra plus attendance type. Completeness had 0 errors and 0 warnings; the site profile was activated after the dry run and activation preview. The p0 system-rule digest was unchanged. The resolved-person readbacks are in [world.json](../system/world.json).

| Check | Readback and result | Classification |
|---|---|---|
| Monthly hourly base | The M profile stores monthly salary 290 and 8 hours/day; its formula is 290 ÷ (8 × 31) = 290/248 = 1.1693548387096774 JOD/hour. There is no literal 248 divisor field. M04's payslip line rate is 1.1693548387096774. | Closest supported rule; divisor behavior matches this May setup. |
| Mid-month monthly basic | M06 starts 18 May. P-2 basic line has 55 actual basic hours, but line amount is 121.7799 JOD, compared with workbook basic hours × 290/248 of 64.3145 JOD. P-2 does not prorate the monthly basic solely by employed calendar days; the system basic amount also absorbs rest/holiday entitlement quantities. | Product, G-65 candidate. |
| Weekly rest / BR-6a | M profile is weekly weighted, nominal 8 hours, minimum qualifying days 3. Thirty-five of 38 M payslip rest-entitlement hours differ from the independent BR-6a result by more than 0.01 h. M33 differs by +8.7619 h; M13 and M23 each by about +8.7617 h. | Product, existing G-55 reproduced. |
| PH holiday allowance | The M rule is roster_hours_of_day, continuity required, denial_cutoff 3, multiplier 1.0. Under the supplied ruling only M12, M20, M28, M35 and M38 qualify. The workbook carries a 48-hour lump for 36 M rows (OR-11). P-2 returns a 40-hour, 0.0000-JOD holiday_allowance line for M12; its basic line amount includes those 40 hours, while the separate holiday allowance amount is zero. | Source disagreement is OR-11; component/basic amount behavior is product, G-65 candidate. |
| PH work premium | M PH multiplier resolves enabled at 1.5. K resolves with PH multiplier disabled, despite the UI storing multiplier 1.5. There is no paid PH-work line in this run because PH rows remained unaccepted/out of roster. | Input for actual PH attendance; K premium offer recorded as a rule limitation. |
| Daily-wage amount and OT | K contract is 9 JOD per 8-hour day. P-2 resolves 1.125 JOD/hour and same_rate OT ×1.0; M01 has 148 OT hours at 1.125 JOD/hour, amount 166.50 JOD. Daily rest and holiday allowance are disabled. | Matches the instructed daily-wage convention. |
| Allowance day count | The editor offers worked_days ÷ pattern_days, cap 100%, rounding 2 dp. M resolves 21 pattern work days. K resolves 25 because the shared legal-entity holiday calendar turns 25–30 May into six public-holiday day kinds. The editor has no fixed 31-day denominator or attendance-type PH exclusion. No K general allowance is due in May. | Product limitation, proposed G-64; M denominator is 21. |
| Social security | There are 34 enrollments at registered wage 290, matching BK=21.75; 24 are monthly and 10 daily. All 34 have a May assessment, with the configured ≥16-day threshold; all system SS deductions match the comparison. Each assessment pot is 290 and includes a pot_warning. | G-48 not reproduced; P-8 bound was present before P-2 (G-50 setup satisfied). |
| Advances | Readback shows 29 plans, 2,895 JOD principal and 29 May-due entries totaling 2,670 JOD. All recovery comparisons match. M12 posts 250 JOD across current and old advances; M18's old 325-JOD principal posts 100 JOD in May and the remaining 225 JOD in June–August. | Matches ADV convention. |
| Tax and readiness | P-2 preflight had six labelled Jordan-2026 workaround brackets, one SS wage-bound row, 34 enrolments, 28 E-9 hire-date holders, 31 sheets and 19 approved sheets. No slip halted. | Tax remains a labelled workaround, not a confirmed client tax instruction. |

## Largest compared rows

Amounts are JOD and deltas are system minus the named oracle. Mixed causes are shown where the row contains both a product difference and an unentered input.

| Class / cause | Alias and line | System | Oracle | Delta | Readback |
|---|---|---:|---:|---:|---|
| Product | M23 basic vs written rule | 272.6824 | 183.5887 | +89.0937 | Basic amount prices actual basic + rest entitlement + holiday-allowance quantities. |
| Product | M13 basic vs written rule | 285.5453 | 196.4516 | +89.0937 | Same component-amount mismatch as M23. |
| Product | M38 basic vs written rule | 273.9631 | 187.0968 | +86.8663 | Same component-amount mismatch; rest entitlement also differs from BR-6a. |
| Input / product | M33 net vs workbook | 222.7429 | 331.1991 | −108.4562 | PH attendance was left open; M33 sick leave has no dates (OR-06); monthly basic/rest behavior also differs. |
| Input | M01 net vs workbook | 382.5000 | 427.5000 | −45.0000 | Synthetic PH attendance was not accepted and therefore has zero payable PH seconds. |
| Input | M57 salary difference | 0.0000 | −40.0000 | +40.0000 | Signed BE is deferred because P-7 requires a compiled payslip. |
| Input | M33 sick leave pay | 0.0000 | 28.0645 | −28.0645 | OR-06: source supplies 72 hours but no dates or exact leave record. |
| Product / OR-11 | M12 holiday_allowance | 0.0000 | 56.1290 | −56.1290 | P-2 line quantity is 40 hours and amount is zero; 48-hour source lump is retained as OR-11. |

The net comparison by alias is in [net-without-deferred-BE.csv](net-without-deferred-BE.csv); every money/hour row and its class is in [classifications.json](classifications.json). The per-person rates, allowances, SS, starts, hire dates and advance inputs are in [money-inputs.csv](../data/stage2-cem05-money-inputs.csv).

## Findings connected to existing gap IDs

- G-23 reproduced on 18 auto-cleared May roster_mismatch rows: stale actual_seconds remain in queue history after the condition clears. Pay reads the classification and was unaffected.
- G-55 reproduced: BR-6a weekly rest differs for 35 of 38 M people.
- G-48 was not reproduced: all 34 enrolled assessments use registered wage 290 and carry a warning; all SS slip deductions match.
- G-50 was addressed by entering the SS bound on P-8 before this single P-2. No SS-related halt occurred.
- G-54 was not exercised: K has no weekly rest and no daily rest work was present.
- G-58/G-60 precision is visible in single-version line amounts stored at four decimal places, but this run has no mid-month contract-version split that reproduces the documented split case.
- G-28 remains a tax setup workaround. A-10's rejected empty-array text for counted_entitled_states is related to G-40; the inherited empty array remained in the active profile.

See [findings.md](../findings.md) for the proposed G-63–G-65 descriptions. GAPS.md and the case catalogue were not edited.
