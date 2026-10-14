# Golden May 2026 expected payroll

[`expected.json`](expected.json) is built by [`build_expected.py`](build_expected.py) from the hand-reviewed [`employees.json`](../../../reference/employees.json), the corpus unit, and written requirements/decisions. It contains 14 people × 31 dates, daily workbook and written-rule classifications, and paired workbook/system payslip amounts. The builder also writes [`ot-and-acceptances.json`](../../../punches/ot-and-acceptances.json) for UI pre-entry.

## Binding holiday and pattern decisions

- **CONVENTION CLIENT-PH-CALENDAR:** recognize May 25–30 only (May 25 Independence Day; May 26–30 Eid al-Adha). May 1 Labour Day stays ordinary unless the client confirms recognition. The client-calendar question is an input, not an owner ruling. A scheduled pattern-work date becomes PH; pattern rest remains rest (PD-66). `expected.json` contains exactly six recognized dates.
- **RULING GOLDEN-M-PATTERN:** M is 6-on/1-off with Friday rest: work 2–7, 9–14, 16–21, 23–28, 30–31; rest Fridays 1, 8, 15, 22, 29. Its five PH work dates are 25–28 and 30. The workbook's 25–30 blanks are an Eid rostering override, not M pattern rest. PH-inclusive roster R=208 h; required hours exclude the 40 PH hours and remain 21 × 8 = 168 h.
- D05/S1 has six PH dates / 96 h (May 25–30); required is 256 − 96 = 160 h. May 1 is ordinary S1 work. D04/S2 remains 240 required hours because the block falls on its rest days.
- **DERIVED HOLIDAY-CONTINUITY-LEAVE:** D02's paid Annual leave on scheduled boundary day May 31 satisfies continuity under FR-FRI-12 with zero worked hours; D14 has no attendance or leave and fails continuity. Thus D01–D03 and D06–D10 receive 40 allowance hours each; D14 receives zero. PD-387's vacuous-before/after rule applies only when the period has no employed pattern workday at that boundary.
- For M completion, BR-6a uses `MAX(0, 248 − PH-inclusive R)` = 40 h. The ratio denominator is 21 available non-PH pattern days; worked PH dates count in the numerator but not the denominator (PD-386). Approved annual and sick leave count (FR-FRI-12). D06 has 19 covered days / 21 (15 ordinary pattern days plus four worked PH dates), so rest entitlement is 36.190476… h.
- PD-573 pays the day's own M pattern hours for every PH work date, worked or not, within one folded Basic line; worked PH hours separately receive ×1.5 on C÷248. M work on 25/26/28/30 for D06–D09 is PH work, not rest-day work. Friday 29 is M rest under PD-66; its work remains rest-day ×1.5 (FR-FRI-8 prevents a Friday double dip).
- Daily-wage K stays holiday-blind in the oracle under BR-2. `ot-and-acceptances.json` separately lists the G-64 entity-calendar overlay that a broad system calendar may apply to K.

## Payslip model

- **Monthly M:** one Basic amount folds ordinary basic + BR-6a paid rest + holiday allowance (PD-364). Basic rate C÷248. OT ×1.25, rest work ×1.5, PH work ×1.5.
- **Shifts S1/S2:** basic hours × salary ÷ PH-exclusive required hours. There is no paid weekly rest or unworked-PH allowance. OT ×1.25, rest work ×1.25 (PD-428), PH work ×1.5, premiums on C÷required (PD-383).
- **Daily-wage K:** basic = (basic hours÷12) × (C÷27). OT = hours × 290÷248×1.25. K has no PH premium under BR-2. Rest work uses C÷324 by PD-438; the workbook's flat 1 JOD/h is retained as an accepted source difference. A-10 cannot express the flat rest rate exactly (G-54); A-9's daily-wage dry-run gap remains G-63.
- Annual/SICK pay uses exact dated rows and each person's basic hourly rate; 12 leave entries total 96 h. No synthetic dates were needed. Advance recovery is zero: `سلف` is headers-only and BK/BL are blank/zero under CONVENTION ADV-BL.
- **CONVENTION SS-BK:** enroll D01–D10, register wage C, employee share 7.5%; the four source SS thresholds remain setup metadata. Tax uses **CONVENTION TAX-JO2026 (G-28)**, static Jordan 2026 bracket/exemption data in [`tax-brackets.ts:29`](../../../../../../../api/db/seed/p5/tax-brackets.ts:29); accountant confirmation remains open. **CONVENTION HIRE-PLACEHOLDER:** 2026-01-01 for anyone with SS, advances or an opening leave balance; otherwise 2026-05-01.
- Manual BD differences, D04 BM30=96.98 and D14 BI40=274.78 are explicit override lines under PD-430 pending client evidence. D14's positive gross with no attendance is already SI-023.

## Aggregate line totals

Amounts below are JOD; quantities are hours. Rest entitlement and holiday allowance show zero separate-line amount because both are folded into Basic under PD-364. Manual earning overrides combine salary differences (BD) and BI40; the manual BM deduction is listed separately. Presentation values are shown to six decimal places; `expected.json` retains full Decimal precision as strings.

| Payslip line | Workbook amount | Written-rule amount | Workbook hours | Written-rule hours |
|---|---:|---:|---:|---:|
| Basic (folded) | 6060.591398 | 6085.168971 | 2380 | 2380 |
| Overtime | 833.048387 | 1485.366935 | 407.17 | 550.17 |
| Rest-day work | 849.226815 | 483.091398 | 354 | 165 |
| PH work | 0 | 915.105847 | 0 | 285 |
| Holiday allowance (folded into Basic) | 0 | 0 | 384 | 320 |
| Paid-rest entitlement (folded into Basic) | 0 | 0 | 240 | 316.190476 |
| Annual leave pay | 102.903226 | 102.903226 | 56 | 56 |
| Sick leave pay | 95.806452 | 95.806452 | 40 | 40 |
| Allowances | 0 | 0 | 0 | 0 |
| Salary differences + manual earning overrides | 349.060000 | 349.060000 | — | — |
| Other deductions (including D04 manual BM30) | 96.980000 | 96.980000 | — | — |
| Advance recovery | 0 | 0 | — | — |
| Employee Social Security | 397.875000 | 397.875000 | — | — |
| Income tax | 0 | 91.932588 | — | — |
| Gross | 8290.636277 | 9516.502828 | — | — |
| Net (person-level INV-12) | 7795.781277 | 8929.715240 | — | — |

## M allowance, rest and classification by person

Basic is workbook / written-rule amount. The holiday allowance quantity is 40 h for each continuity-covered employee and 0 for D14. All allowed hours are folded into Basic.

| Alias | Allowance | Continuity | BR-6a rest h | PH-work h | Rest-work h | Basic workbook / system JOD |
|---|---:|---|---:|---:|---:|---:|
| D01 | 40 h | Granted: worked before and May 31 after | 40 | 0 | 0 | 483.870968 / 483.870968 |
| D02 | 40 h | Granted: Annual leave May 31 is paid boundary coverage (FR-FRI-12); last actual work May 24 | 40 | 0 | 26.5 | 812.903226 / 812.903226 |
| D03 | 40 h | Granted: worked before and May 31 after | 40 | 0 | 0 | 898.064516 / 898.064516 |
| D06 | 40 h | Granted: worked before and May 31 after | 36.190476 | 50.5 | 34 | 370.967742 / 395.545315 |
| D07 | 40 h | Granted: worked before and May 31 after | 40 | 43.5 | 19.5 | 316.129032 / 316.129032 |
| D08 | 40 h | Granted: worked before and May 31 after | 40 | 44.5 | 33 | 475 / 475 |
| D09 | 40 h | Granted: worked before and May 31 after | 40 | 50.5 | 28 | 435.483871 / 435.483871 |
| D10 | 40 h | Granted: worked before and May 31 after | 40 | 0 | 0 | 304.838710 / 304.838710 |
| D14 | 0 h | Denied: no attendance or paid leave on either boundary side | 0 | 0 | 0 | 0 / 0 |

D06's system rest allowance is `40 × 19/21`; the four worked PH days count in the numerator per PD-386. D02's Annual May 31 adds leave coverage, not worked attendance hours. The workbook's 48 h Eid block (six 8-hour dates) vs the system's 40 h (five M PH-work pattern dates) is the existing Friday-29 double dip, recorded under FR-FRI-8 as SI-029, SI-030–033, SI-035–036 and SI-038–047; SI-034 and SI-037 are separate findings. It is not an owner ruling.

## D05 / S1

D05 has 256 PH-inclusive roster hours; May 25–30 are six PH work dates / 96 h, so system required is 160 h. May 1 is ordinary. Basic hours are 160 and Basic is 450 JOD in both columns (system rate 450÷160). PH work is paid separately at ×1.5 on the 160-hour denominator.

## G-64 K overlay classification note

The written oracle leaves D11–D13 holiday-blind. The legal-entity calendar overlay candidate is limited here to worked May 25, 26, 28 and 30 dates. GAS May showed PH-classified daily-wage hours paid in Basic; Golden's Basic rate is C÷324 while its OT rate is 290÷248×1.25.

| K alias | Hours moved to PH | From Basic | From OT | Cash delta if overlay applies |
|---|---:|---:|---:|---:|
| D11 | 51 | 48 | 3 | −0.2184139785 JOD |
| D12 | 51 | 48 | 3 | −0.2184139785 JOD |
| D13 | 51 | 48 | 3 | −0.2184139785 JOD |
| Total | 153 | 144 | 9 | −0.6552419355 JOD |

This is an existing G-64 product comparison, not an oracle rule or new gap.

## Authorization and entry queues

- OT authorization: 130 person-dates / 613.17 h. This includes 63 h above nominal on PH dates; these are authorized, while all PH-day actual hours remain PH work and do not receive a second OT payment. The priced written-rule overtime line is 550.17 h.
- Rest-day work acceptance: 16 dates / 165 h (M Friday-rest work plus K May 29 work).
- Written-rule PH-date work acceptance: 22 dates / 285 h = D05's six dates / 96 h + D06–D09's four M PH dates / 189 h.
- G-64 K overlay list: 12 person-dates / 153 h; 9 h otherwise OT; cash effect −0.6552419355 JOD total. It is separate from PH acceptance in the oracle.
- Roster shortfalls exclude recognized PH dates: 55 dates / 504 h raw; 12 dates / 96 h covered by paid leave; 43 dates / 408 h uncovered. Uncovered: D06 6/48 h, D13 16/192 h, D14 21/168 h.
- Leave to enter: 12 Annual/SICK person-dates / 96 h, with dates and source cells in the sidecar.

## Oracle closure and adjudication

- System amount null count: **0**. Every zero is encoded as the string `"0"`; zero-by-rule lines use `status: not_applicable`. Component quantities may be nonzero when the amount is folded into Basic.
- `owner_ruling_needed`: **none**. PD-573, PD-66, PD-386, FR-FRI-8, FR-FRI-12 and BR-2 resolve the calendar, pattern, stacking, rest completion, continuity-leave treatment and K classification used here. May 1 recognition, SS enrollment/wages, actual hire dates, manual override evidence, leave balances and client/site billing status remain client inputs.
- Rounding: exact decimal hours; punches serialize to integer seconds; payroll uses full Decimal precision without intermediate line rounding. JSON money values remain decimal strings. INV-12 is checked at person level after summing that person's lines.
