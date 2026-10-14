# Cementra Other May 2026 — attempt 2 comparison

Source values: [`calc/expected.json`](../calc/expected.json). System amounts: [`system/payslips-r2.json`](../system/payslips-r2.json) and [`system/attendance-r2.json`](../system/attendance-r2.json), read from immutable `tajwal_qa_cemo05_202605_snap_computed_r2`. Payroll run `01M4WZYMBSJDMMQT4Z0AK7PC5Z` completed once in audit mode.

## Hours

| Scope | Compared cells | Workbook matches | Written-rule matches | Differences |
|---|---:|---:|---:|---:|
| Person-day | 1,240 | 1,240 | 1,240 | 0 |
| Contract-day | 1,488 | 1,488 | 1,488 | 0 |

Attendance is 2,314 h: 1,912 basic +402 overtime, 0 rest-day, and 0 public-holiday hours. OT authorization read-back is 51 contract-day rows /402 h; all are resolved. OT is paid at ×1.0 of each contract's personal hourly rate.

## Payslip granularity and comparison counts

The system persists one slip per employment contract: 12 slips for 10 people. Person/category rows are 125 matches and 25 differing rows out of 150. Contract/category rows are 148 matches and 32 differing rows out of 180. `differs` means at least one oracle column differs; it does not by itself indicate a product defect.

All 57 difference rows are classified in [`stage3-cemo05-money-line-classifications.csv`](../data/stage3-cemo05-money-line-classifications.csv). Multi-cause rows carry more than one label, so class counts overlap: source_inconsistency 20 rows, owner_ruling_needed 18, product precision 27, environment 6, and input 6. No difference row remains uncertain or harness.

## Person gross and net against both oracle columns

Amounts are JOD; each triplet is workbook / written rule / system.

| Alias | Gross: workbook / rule / system | Net: workbook / rule / system | Main difference |
|---|---|---|---|
| O01 | 243 / 243 / 243.0000 | 243 / 243 / 243.0000 | — |
| O02 | 431.185484 / 423.120968 / 423.1208 | 209.435484 / 201.370968 / 201.3708 | BA29 owner ruling; four-decimal allowance residual. Person ADV total matches. |
| O03 | 10.190476 / 9.806452 / 9.8064 | 10.190476 / 9.806452 / 9.8064 | BA31 owner ruling; four-decimal allowance residual. |
| O04 | 918 / 918 / 918.0000 | 696.25 / 696.25 / 687.8500 | 8.40 JOD O04 P tax from G-28 workaround. |
| O05 | 225 / 225 / 225.0000 | 225 / 225 / 225.0000 | — |
| O06 | 608 / 608 / 608.0000 | 486.25 / 486.25 / 486.2500 | — |
| O07 | 18 / 18 / 18.0000 | 18 / 18 / 18.0000 | — |
| O08 | 39.225806 / 39.225806 / 39.2258 | 39.225806 / 39.225806 / 39.2258 | Four-decimal allowance residual. |
| O09 | 285 / 280.967742 / 280.9677 | 285 / 280.967742 / 280.9677 | BA38 owner ruling; four-decimal allowance residual. |
| O10 | 333 / 333 / 333.0000 | 333 / 333 / 333.0000 | — |

The person-level SS/advance lines are as follows. O02 P is −15.8146 JOD, but O02 P+S totals +201.3708 JOD; no person net is negative or halted, so INV-12 is satisfied at its person-level scope.

| Alias | SS registered wage / pot | Employee SS | May advance recovery | Binding slip |
|---|---:|---:|---:|---|
| O02 | 290 / 290 | 21.75 once | 200 | O02 P |
| O04 | 290 / 290 | 21.75 once | 200 | O04 P |
| O06 | 290 / 290 | 21.75 once | 100 | O06 P |

The 5 scheduled May installments total 500 JOD. All three SS assessments report `pot_below_actual` while retaining the registered wage as the pot. G-48's earned-pay pot with no divergence warning was not reproduced. G-49 was not retested because there was one P-2 only.

## Contract-level notable differences

| Alias / contract | Line | Workbook | Written rule | System | Classification |
|---|---|---:|---:|---:|---|
| O06 P | basic | 558 | 279 | 279.0000 | Source inconsistency: SALARY AV includes all hours on basic. |
| O06 P | overtime | 0 | 279 | 279.0000 | Source inconsistency; paid at 1.125 JOD/h ×1.0. |
| O10 P | overtime | 0 | 126 | 126.0000 | Source inconsistency; paid at 1.125 JOD/h ×1.0. |
| O01 P | overtime | 0 | 27 | 27.0000 | Source inconsistency; paid at 1.125 JOD/h ×1.0. |
| O02 S | overtime | 0 | 11.25 | 11.2500 | Source inconsistency; paid at 1.125 JOD/h ×1.0. |
| O05 P | overtime | 0 | 9 | 9.0000 | Source inconsistency; paid at 1.125 JOD/h ×1.0. |
| O02 P | advance recovery | 150 | 150 | 200.0000 | Input/owner ruling: person-level ADV places the full 200 JOD on primary P. |
| O02 S | advance recovery | 50 | 50 | 0.0000 | Input/owner ruling: person-level ADV, not source-row split. |
| O04 P | income tax | 0 | 0 | 8.4000 | Environment, G-28. |
| O02 P / S | net | 42.25 / 167.185484 | 34.185484 / 167.185484 | −15.8146 / 217.1854 | BA29 precision plus the 50 JOD P/S allocation under person-level ADV. Person aggregate matches ADV total. |

## Allowance and source presentation details

| Alias / contract | D input | SALARY BA amount | Exact written rule | Stored system amount | Difference class |
|---|---:|---:|---:|---:|---|
| O02 P (row 29) | 25 | 25 | 16.93548387 | 16.9354 | BA29 owner ruling needed + existing G-58 precision |
| O02 S (row 30) | 25 | 16.93548387 | 16.93548387 | 16.9354 | Existing G-58 precision |
| O03 P (row 31) | 25 | 1.19047619 | 0.80645161 | 0.8064 | BA31 owner ruling needed + existing G-58 precision |
| O04 P / S (rows 32 / 33) | 25 / 25 | 25 / 25 | 25 / 25 | 25.0000 / 25.0000 | Match |
| O06 P (row 35) | 50 | 50 | 50 | 50.0000 | Match |
| O08 P (row 37) | 25 | 3.22580645 | 3.22580645 | 3.2258 | Existing G-58 precision |
| O09 P (row 38) | 25 | 25 | 20.96774194 | 20.9677 | BA38 owner ruling needed + existing G-58 precision |

The resolved A-10 rule is closest to the client rule: `worked_days ÷ pattern_days`; the UI offers no positive-basic-days numerator or fixed-31 denominator field. The KK pattern has 31 work days, so the system resolves the denominator to 31. Exact versus stored allowance residuals are visible in the system read-back; none changes the 2-decimal cash amount here. The BA29/BA31/BA38 choice remains open in the needs register.

SALARY AV/AW presents OT differently from the written rule: AV includes all row hours × rate, while AW is blank/zero. Under the adopted day-wage rule, system pays 1,912 h basic and 402 h OT at the same personal hourly rate; contract and person gross amounts match the written-rule column except for allowance/tax differences shown above.

## Queue and case-level context

T-7 read 51/51 OT rows as resolved with `authorisation_attached`; the 22 remaining open `roster_mismatch` rows are period-level input noise: 10 May records related to source shortfalls/OT and 12 September records after May on open-ended contracts. No rest-day, PH-date, conflict, overlap, or ambiguous attribution item was returned. The `over_16h_person_day` overview count is 1 while the UI list and SQL detail read-back are both 0; uncertain, with no inferred subject. A second aggregate mismatch remains uncertain: overview total open is 0 while the UI and database lists show 22 open roster rows.

The national and site calendar read-backs show no May PH classification; no site holiday entries were created. Attendance includes 0 PH-classified hours, including 1 May and 25–30 May.
