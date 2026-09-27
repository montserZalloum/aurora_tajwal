# Payroll comparison — QA-PHX July 2026

This report joins the independent rules oracle, the oracle priced from B11/C02 observed attendance, the P-4 UI/“why this number” traces and guarded C02 DB rows, and the customer SALARY sheet cross-check. Product amounts are preview lines from the `payment` run; that run is **halted** (`ss_pot_missing`) for all four aliases, is not settled, and has no frozen snapshot. No value below is described as paid.

## Resolution and comparison method

- `legal_entity.ot_authorization_gate_from` was read as `2026-01-01`. The active system `ot_authorization` policy is `required`; no source evidence authorizes any cohort OT. The oracle baseline therefore uses gate-on / unpaid unauthorized OT. Gate-off is shown as a conditional variant only.
- The QA site has no site profile. The active system `rest_day_multiplier=1.5000` and `ph_multiplier=1.5000` were used by product; the independent requirements baseline uses the shifts rest premium of 1.25. The resolved 1.50 alternative is shown alongside it. No configuration was changed.
- E-2 showed `ss_enrolled=true` for all four aliases. `ss_registered_wage` remained NULL and read-only; no enrolment date was requested. The oracle source-rate proxy gives 7.5% SS for comparison, but the UI-observed payroll state gives SS=0 and the payment run halts because the contribution pot is missing.
- Product basic traces use `basic_hours × contract rate ÷ المطلوب` (for example `89.816666… × 763 ÷ 168`) and the contract is `attendance_type=شفتات`, `pay_model_override_id=NULL`. The rate is stored/displayed as `pay_rate_kind=hourly` / `JOD/hour`. The shifts formula treats the entered 763/1010/1391.10/1194.20 as monthly numerators; the result matches the shifts oracle, but the persisted unit label contradicts that usage. See E2E-006 and the cited contract-shape/pay-model sources.
- Each C02 product earning line is truncated to 4 decimal places (`truncated_4dp=true`, PD-20); the halted preview net is also 4 dp. The 2 dp BR-13 settlement truncation is **UNVERIFIED** because no payment run completed or froze.
- Product tax lines are present, but tax brackets/exemptions are unresolved in DD-5 and are absent from the independent oracle. Treat the product tax/net difference as **UNVERIFIED**, not a verified payroll defect. “Why this number” traces match the product line amounts and show the applicable tax calculation.

## Per-alias line comparison

### QA-E01

- Pay model: `shifts`; source numerator JOD 763.00; required hours 168.0000.
- Oracle attendance baseline: worked days 14; absence days 0; actual 179.2500 h; basic 168.0000 h; OT 11.2500 h (11.2500 h unauthorized); rest 0.0000 h; holiday 0.0000 h; المطلوب 168.0000 h.
- Product attendance priced in the halted payment preview: basic 89.8166666666666666666666666666666667 h; OT 0 h; rest 0 h; holiday 89.4333333333333333333333333333333333 h. The holiday bucket is explained by E2E-004; E04’s 2026-07-22 pairing also follows the roster-assisted M4-R-D6 reading.

| Line (JOD) | Oracle baseline | Observed-priced (system rest 1.5, SS 0) | Product halted payment preview | Customer SALARY sheet | Reconciliation |
| --- | --- | --- | --- | --- | --- |
| Line (JOD) | Oracle baseline | Observed-priced (system rest 1.5, SS 0) | Product halted payment preview | Customer SALARY sheet | Reconciliation |
| --- | --- | --- | --- | --- | --- |
| Basic | 763.0000 | 407.9173 | 407.9173 | 763.0000 | MATCH to observed-priced oracle |
| Authorized OT premium | 0.0000 | 0.0000 | 0.0000 | 0.0000 | MATCH to observed-priced oracle |
| Unauthorized OT information / premium | 0.0000 | 0.0000 | 0.0000 | — | MATCH: 0 premium under required authorization gate; E03/E04 customer sheet paid OT without source authorization |
| Rest entitlement | 0.0000 | 0.0000 | 0.0000 | — | MATCH to observed-priced oracle |
| Holiday allowance | 0.0000 | 0.0000 | 0.0000 | 0.0000 | MATCH to observed-priced oracle |
| Rest-day premium | 0.0000 | 0.0000 | 0.0000 | 0.0000 | MATCH to observed-priced oracle |
| Holiday-work premium | 0.0000 | 609.2645 | 609.2645 | 0.0000 | MATCH to observed-priced oracle |
| Allowances | 0.0000 | 0.0000 | 0.0000 | 0.0000 | MATCH to observed-priced oracle |
| SS employee share | 57.2250 | 0.0000 | 0.0000 (pot missing) | 57.2250 | UI observed SS enrolled, but registered wage NULL; SS=0 in product and run halted |
| Income tax | UNVERIFIED (DD-5) | UNVERIFIED (oracle omits tax) | 13.3590 | not reported | UNVERIFIED DD-5; product trace exists, customer sheet has no tax line |
| Advances | 0.0000 | 0.0000 | 0.0000 | 0.0000 | MATCH: no advances in this cohort |
| Other deductions | 0.0000 | 0.0000 | 0.0000 | 0.0000 | MATCH: none in this cohort |
| Gross before tax | 763.0000 | 1017.1818 | 1017.1818 | 763.0000 | Product equals observed-priced earnings; baseline difference is inherited/config/source-state |
| Net | 705.77 (2 dp, proxy SS, pre-tax) | 1017.18 (2 dp, SS 0, pre-tax) | 1003.8228 (4 dp; halted preview) | 705.7750 / bank 705.7700 | PAYROLL-LAYER candidate only for tax; DD-5 UNVERIFIED. Not settled. |

**Conditional variants**

| Variant | Status | Precondition | Basic h | OT h | Rest h payable | Holiday h | Gross | SS | Net | Key lines (4 dp) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Oracle baseline / gate on / rest 1.25 / SS source-rate proxy | ORACLE BASELINE | Rules attendance; gate effective from 2026-01-01; SS source-rate proxy; spec rest 1.25. | 168.0000 | 11.2500 | 0.0000 | 0.0000 | 763.0000 | 57.2250 | 705.77 | basic 763.0000; OT 0.0000; rest 0.0000; holiday 0.0000 |
| Gate on | CONDITIONAL | Gate effective on or before July 2026 (2026-01-01); no source authorization evidence, so OT premium is unpaid. | 168.0000 | 11.2500 | 0.0000 | 0.0000 | 763.0000 | 57.2250 | 705.77 | basic 763.0000; OT 0.0000; rest 0.0000; holiday 0.0000 |
| Gate off | CONDITIONAL | Gate is NULL or effective after 2026-07-31; the rule treats July OT as authorized and prices the premium at 1.25×. | 168.0000 | 11.2500 | 0.0000 | 0.0000 | 826.8671 | 57.2250 | 769.64 | basic 763.0000; OT 63.8671; rest 0.0000; holiday 0.0000 |
| Rest multiplier 1.25 | CONDITIONAL | Requirements §4.4 BR-3 and phase-5 spec §2.4 shift rest premium = 1.25×; independent baseline. | 168.0000 | 11.2500 | 0.0000 | 0.0000 | 763.0000 | 57.2250 | 705.77 | basic 763.0000; OT 0.0000; rest 0.0000; holiday 0.0000 |
| Resolved system rest multiplier 1.5 | CONFIGURATION_CONDITIONAL | Conditional configuration variant: the QA run resolved rest_day_multiplier=1.5 at scope=system because QA-PHX has no site profile. | 168.0000 | 11.2500 | 0.0000 | 0.0000 | 763.0000 | 57.2250 | 705.77 | basic 763.0000; OT 0.0000; rest 0.0000; holiday 0.0000 |
| UI-observed SS enrolled=true / registered wage missing (SS 0) | UI_OBSERVED_CONDITION | E-2 ss_enrolled=true persisted for all aliases; ss_registered_wage is NULL/read-only and ss_enrolled_from is absent. Payroll assessment reports pot=NULL and employee share 0. | 168.0000 | 11.2500 | 0.0000 | 0.0000 | 763.0000 | 0.0000 | 763.00 | basic 763.0000; OT 0.0000; rest 0.0000; holiday 0.0000 |
| Source-rate SS proxy (7.5%) | CONDITIONAL_UNVERIFIED_BASE | Source SALARY sheet SS equals 7.5% of the listed rate for this row; conditional only because the UI has no registered-wage or enrolment-date field. | 168.0000 | 11.2500 | 0.0000 | 0.0000 | 763.0000 | 57.2250 | 705.77 | basic 763.0000; OT 0.0000; rest 0.0000; holiday 0.0000 |
- **E2E-004 money effect:** product holiday-work line on phantom holiday hours = JOD 609.2645; the extra 0.5× premium above ordinary hours = JOD 203.0881. The line has no corresponding seeded/public holiday in July. This is a classification-inherited amount, not a payroll formula mismatch.
- Product trace evidence: [P-4 line trace screenshot](../screenshots/C02-P4-QA-E01-basic-trace.png); [C02 guarded payslip lines and trace quantities](C02-db.json); [C01 payment run result](C01-results.json). `pay_model=shifts` rate normalization is evidenced by the trace formula and C03 rule-resolution contract/model rows.

### QA-E02

- Pay model: `shifts`; source numerator JOD 1010.00; required hours 204.0000.
- Oracle attendance baseline: worked days 17; absence days 1; actual 204.2500 h; basic 191.2500 h; OT 13.0000 h (13.0000 h unauthorized); rest 0.0000 h; holiday 0.0000 h; المطلوب 204.0000 h.
- Product attendance priced in the halted payment preview: basic 152.966666666666666666666666666666667 h; OT 6.25 h; rest 0 h; holiday 45.0333333333333333333333333333333333 h. The holiday bucket is explained by E2E-004; E04’s 2026-07-22 pairing also follows the roster-assisted M4-R-D6 reading.

| Line (JOD) | Oracle baseline | Observed-priced (system rest 1.5, SS 0) | Product halted payment preview | Customer SALARY sheet | Reconciliation |
| --- | --- | --- | --- | --- | --- |
| Line (JOD) | Oracle baseline | Observed-priced (system rest 1.5, SS 0) | Product halted payment preview | Customer SALARY sheet | Reconciliation |
| --- | --- | --- | --- | --- | --- |
| Basic | 946.8750 | 757.3349 | 757.3349 | 948.1127 | MATCH to observed-priced oracle |
| Authorized OT premium | 0.0000 | 0.0000 | 0.0000 | 0.0000 | MATCH to observed-priced oracle |
| Unauthorized OT information / premium | 0.0000 | 0.0000 | 0.0000 | — | MATCH: 0 premium under required authorization gate; E03/E04 customer sheet paid OT without source authorization |
| Rest entitlement | 0.0000 | 0.0000 | 0.0000 | — | MATCH to observed-priced oracle |
| Holiday allowance | 0.0000 | 0.0000 | 0.0000 | 0.0000 | MATCH to observed-priced oracle |
| Rest-day premium | 0.0000 | 0.0000 | 0.0000 | 0.0000 | MATCH to observed-priced oracle |
| Holiday-work premium | 0.0000 | 334.4387 | 334.4387 | 0.0000 | MATCH to observed-priced oracle |
| Allowances | 0.0000 | 0.0000 | 0.0000 | 0.0000 | MATCH to observed-priced oracle |
| SS employee share | 75.7500 | 0.0000 | 0.0000 (pot missing) | 75.7500 | UI observed SS enrolled, but registered wage NULL; SS=0 in product and run halted |
| Income tax | UNVERIFIED (DD-5) | UNVERIFIED (oracle omits tax) | 17.0886 | not reported | UNVERIFIED DD-5; product trace exists, customer sheet has no tax line |
| Advances | 0.0000 | 0.0000 | 0.0000 | 0.0000 | MATCH: no advances in this cohort |
| Other deductions | 0.0000 | 0.0000 | 0.0000 | 0.0000 | MATCH: none in this cohort |
| Gross before tax | 946.8750 | 1091.7736 | 1091.7736 | 948.1127 | Product equals observed-priced earnings; baseline difference is inherited/config/source-state |
| Net | 871.12 (2 dp, proxy SS, pre-tax) | 1091.77 (2 dp, SS 0, pre-tax) | 1074.6850 (4 dp; halted preview) | 872.3627 / bank 872.3600 | PAYROLL-LAYER candidate only for tax; DD-5 UNVERIFIED. Not settled. |

**Conditional variants**

| Variant | Status | Precondition | Basic h | OT h | Rest h payable | Holiday h | Gross | SS | Net | Key lines (4 dp) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Oracle baseline / gate on / rest 1.25 / SS source-rate proxy | ORACLE BASELINE | Rules attendance; gate effective from 2026-01-01; SS source-rate proxy; spec rest 1.25. | 191.2500 | 13.0000 | 0.0000 | 0.0000 | 946.8750 | 75.7500 | 871.12 | basic 946.8750; OT 0.0000; rest 0.0000; holiday 0.0000 |
| Gate on | CONDITIONAL | Gate effective on or before July 2026 (2026-01-01); no source authorization evidence, so OT premium is unpaid. | 191.2500 | 13.0000 | 0.0000 | 0.0000 | 946.8750 | 75.7500 | 871.12 | basic 946.8750; OT 0.0000; rest 0.0000; holiday 0.0000 |
| Gate off | CONDITIONAL | Gate is NULL or effective after 2026-07-31; the rule treats July OT as authorized and prices the premium at 1.25×. | 191.2500 | 13.0000 | 0.0000 | 0.0000 | 1027.3284 | 75.7500 | 951.57 | basic 946.8750; OT 80.4534; rest 0.0000; holiday 0.0000 |
| Rest multiplier 1.25 | CONDITIONAL | Requirements §4.4 BR-3 and phase-5 spec §2.4 shift rest premium = 1.25×; independent baseline. | 191.2500 | 13.0000 | 0.0000 | 0.0000 | 946.8750 | 75.7500 | 871.12 | basic 946.8750; OT 0.0000; rest 0.0000; holiday 0.0000 |
| Resolved system rest multiplier 1.5 | CONFIGURATION_CONDITIONAL | Conditional configuration variant: the QA run resolved rest_day_multiplier=1.5 at scope=system because QA-PHX has no site profile. | 191.2500 | 13.0000 | 0.0000 | 0.0000 | 946.8750 | 75.7500 | 871.12 | basic 946.8750; OT 0.0000; rest 0.0000; holiday 0.0000 |
| UI-observed SS enrolled=true / registered wage missing (SS 0) | UI_OBSERVED_CONDITION | E-2 ss_enrolled=true persisted for all aliases; ss_registered_wage is NULL/read-only and ss_enrolled_from is absent. Payroll assessment reports pot=NULL and employee share 0. | 191.2500 | 13.0000 | 0.0000 | 0.0000 | 946.8750 | 0.0000 | 946.87 | basic 946.8750; OT 0.0000; rest 0.0000; holiday 0.0000 |
| Source-rate SS proxy (7.5%) | CONDITIONAL_UNVERIFIED_BASE | Source SALARY sheet SS equals 7.5% of the listed rate for this row; conditional only because the UI has no registered-wage or enrolment-date field. | 191.2500 | 13.0000 | 0.0000 | 0.0000 | 946.8750 | 75.7500 | 871.12 | basic 946.8750; OT 0.0000; rest 0.0000; holiday 0.0000 |
- **E2E-004 money effect:** product holiday-work line on phantom holiday hours = JOD 334.4387; the extra 0.5× premium above ordinary hours = JOD 111.4795. The line has no corresponding seeded/public holiday in July. This is a classification-inherited amount, not a payroll formula mismatch.
- Product trace evidence: [P-4 line trace screenshot](../screenshots/C02-P4-QA-E02-basic-trace.png); [C02 guarded payslip lines and trace quantities](C02-db.json); [C01 payment run result](C01-results.json). `pay_model=shifts` rate normalization is evidenced by the trace formula and C03 rule-resolution contract/model rows.

### QA-E03

- Pay model: `shifts`; source numerator JOD 1391.10; required hours 168.0000.
- Oracle attendance baseline: worked days 20; absence days 0; actual 235.5000 h; basic 167.2500 h; OT 19.7500 h (19.7500 h unauthorized); rest 48.5000 h; holiday 0.0000 h; المطلوب 168.0000 h.
- Product attendance priced in the halted payment preview: basic 167.25 h; OT 19.4166666666666666666666666666666667 h; rest 48.5 h; holiday 0.333333333333333333333333333333333333 h. The holiday bucket is explained by E2E-004; E04’s 2026-07-22 pairing also follows the roster-assisted M4-R-D6 reading.

| Line (JOD) | Oracle baseline | Observed-priced (system rest 1.5, SS 0) | Product halted payment preview | Customer SALARY sheet | Reconciliation |
| --- | --- | --- | --- | --- | --- |
| Line (JOD) | Oracle baseline | Observed-priced (system rest 1.5, SS 0) | Product halted payment preview | Customer SALARY sheet | Reconciliation |
| --- | --- | --- | --- | --- | --- |
| Basic | 1384.8897 | 1384.8897 | 1384.8897 | 1382.8196 | MATCH to observed-priced oracle |
| Authorized OT premium | 0.0000 | 0.0000 | 0.0000 | 42.0696 | MATCH to observed-priced oracle |
| Unauthorized OT information / premium | 0.0000 | 0.0000 | 0.0000 | — | MATCH: 0 premium under required authorization gate; E03/E04 customer sheet paid OT without source authorization |
| Rest entitlement | 0.0000 | 0.0000 | 0.0000 | — | MATCH to observed-priced oracle |
| Holiday allowance | 0.0000 | 0.0000 | 0.0000 | 0.0000 | MATCH to observed-priced oracle |
| Rest-day premium | 501.9966 | 602.3959 | 602.3959 | 336.5565 | CONFIG + accepted out-of-roster days; product uses 1.5, rules baseline 1.25 |
| Holiday-work premium | 0.0000 | 4.1401 | 4.1401 | 0.0000 | MATCH to observed-priced oracle |
| Allowances | 0.0000 | 0.0000 | 0.0000 | 0.0000 | MATCH to observed-priced oracle |
| SS employee share | 104.3325 | 0.0000 | 0.0000 (pot missing) | 104.3325 | UI observed SS enrolled, but registered wage NULL; SS=0 in product and run halted |
| Income tax | UNVERIFIED (DD-5) | UNVERIFIED (oracle omits tax) | 123.7138 | not reported | UNVERIFIED DD-5; product trace exists, customer sheet has no tax line |
| Advances | 0.0000 | 0.0000 | 0.0000 | 0.0000 | MATCH: no advances in this cohort |
| Other deductions | 0.0000 | 0.0000 | 0.0000 | 0.0000 | MATCH: none in this cohort |
| Gross before tax | 1886.8863 | 1991.4257 | 1991.4257 | 1761.4457 | Product equals observed-priced earnings; baseline difference is inherited/config/source-state |
| Net | 1782.55 (2 dp, proxy SS, pre-tax) | 1991.42 (2 dp, SS 0, pre-tax) | 1867.7119 (4 dp; halted preview) | 1657.1132 / bank 1657.1100 | PAYROLL-LAYER candidate only for tax; DD-5 UNVERIFIED. Not settled. |

**Conditional variants**

| Variant | Status | Precondition | Basic h | OT h | Rest h payable | Holiday h | Gross | SS | Net | Key lines (4 dp) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Oracle baseline / gate on / rest 1.25 / SS source-rate proxy | ORACLE BASELINE | Rules attendance; gate effective from 2026-01-01; SS source-rate proxy; spec rest 1.25. | 167.2500 | 19.7500 | 48.5000 | 0.0000 | 1886.8863 | 104.3325 | 1782.55 | basic 1384.8897; OT 0.0000; rest 501.9966; holiday 0.0000 |
| Gate on | CONDITIONAL | Gate effective on or before July 2026 (2026-01-01); no source authorization evidence, so OT premium is unpaid. | 167.2500 | 19.7500 | 48.5000 | 0.0000 | 1886.8863 | 104.3325 | 1782.55 | basic 1384.8897; OT 0.0000; rest 501.9966; holiday 0.0000 |
| Gate off | CONDITIONAL | Gate is NULL or effective after 2026-07-31; the rule treats July OT as authorized and prices the premium at 1.25×. | 167.2500 | 19.7500 | 48.5000 | 0.0000 | 2091.3076 | 104.3325 | 1986.97 | basic 1384.8897; OT 204.4213; rest 501.9966; holiday 0.0000 |
| Rest multiplier 1.25 | CONDITIONAL | Requirements §4.4 BR-3 and phase-5 spec §2.4 shift rest premium = 1.25×; independent baseline. | 167.2500 | 19.7500 | 48.5000 | 0.0000 | 1886.8863 | 104.3325 | 1782.55 | basic 1384.8897; OT 0.0000; rest 501.9966; holiday 0.0000 |
| Resolved system rest multiplier 1.5 | CONFIGURATION_CONDITIONAL | Conditional configuration variant: the QA run resolved rest_day_multiplier=1.5 at scope=system because QA-PHX has no site profile. | 167.2500 | 19.7500 | 48.5000 | 0.0000 | 1987.2856 | 104.3325 | 1882.95 | basic 1384.8897; OT 0.0000; rest 602.3959; holiday 0.0000 |
| UI-observed SS enrolled=true / registered wage missing (SS 0) | UI_OBSERVED_CONDITION | E-2 ss_enrolled=true persisted for all aliases; ss_registered_wage is NULL/read-only and ss_enrolled_from is absent. Payroll assessment reports pot=NULL and employee share 0. | 167.2500 | 19.7500 | 48.5000 | 0.0000 | 1886.8863 | 0.0000 | 1886.88 | basic 1384.8897; OT 0.0000; rest 501.9966; holiday 0.0000 |
| Source-rate SS proxy (7.5%) | CONDITIONAL_UNVERIFIED_BASE | Source SALARY sheet SS equals 7.5% of the listed rate for this row; conditional only because the UI has no registered-wage or enrolment-date field. | 167.2500 | 19.7500 | 48.5000 | 0.0000 | 1886.8863 | 104.3325 | 1782.55 | basic 1384.8897; OT 0.0000; rest 501.9966; holiday 0.0000 |
| E03 out-of-roster days accepted | CONDITIONAL | A supervisor accepts all four source-supported out-of-roster dates (PRD §5.3.8(1), M4-R-F8, M5-R-A8); 48.5 rounded attendance hours remain payable under the independent per-day rounding rule. The customer sheet totals 48.0 h, a 0.5 h rounding difference. | 167.2500 | 19.7500 | 48.5000 | 0.0000 | 1886.8863 | 104.3325 | 1782.55 | basic 1384.8897; OT 0.0000; rest 501.9966; holiday 0.0000 |
| E03 out-of-roster days not accepted | CONDITIONAL | No supervisor acceptance; payable rest-day hours are zero. Attendance classification still records the four out-of-roster days. | 167.2500 | 19.7500 | 0.0000 | 0.0000 | 1384.8897 | 104.3325 | 1280.55 | basic 1384.8897; OT 0.0000; rest 0.0000; holiday 0.0000 |
- Out-of-roster disposition: B09 accepted 2026-07-13, 2026-07-14, 2026-07-27, 2026-07-28 based on source sheet evidence. Oracle: accepted rest payable 48.5000 h / gross 1886.8863; not accepted rest payable 0 h / gross 1384.8897. Customer sheet has 48.0000 h across those dates; 48.5 h oracle rounding is 0.5 h higher.
- **E2E-004 money effect:** product holiday-work line on phantom holiday hours = JOD 4.1401; the extra 0.5× premium above ordinary hours = JOD 1.3800. The line has no corresponding seeded/public holiday in July. This is a classification-inherited amount, not a payroll formula mismatch.
- Product trace evidence: [P-4 line trace screenshot](../screenshots/C02-P4-QA-E03-basic-trace.png); [C02 guarded payslip lines and trace quantities](C02-db.json); [C01 payment run result](C01-results.json). `pay_model=shifts` rate normalization is evidenced by the trace formula and C03 rule-resolution contract/model rows.

### QA-E04

- Pay model: `shifts`; source numerator JOD 1194.20; required hours 168.0000.
- Oracle attendance baseline: worked days 15; absence days 0; actual 170.0000 h; basic 155.2500 h; OT 14.7500 h (14.7500 h unauthorized); rest 0.0000 h; holiday 0.0000 h; المطلوب 168.0000 h.
- Product attendance priced in the halted payment preview: basic 167.25 h; OT 14.4333333333333333333333333333333333 h; rest 0 h; holiday 0.316666666666666666666666666666666667 h. The holiday bucket is explained by E2E-004; E04’s 2026-07-22 pairing also follows the roster-assisted M4-R-D6 reading.

| Line (JOD) | Oracle baseline | Observed-priced (system rest 1.5, SS 0) | Product halted payment preview | Customer SALARY sheet | Reconciliation |
| --- | --- | --- | --- | --- | --- |
| Line (JOD) | Oracle baseline | Observed-priced (system rest 1.5, SS 0) | Product halted payment preview | Customer SALARY sheet | Reconciliation |
| --- | --- | --- | --- | --- | --- |
| Basic | 1103.5687 | 1188.8687 | 1188.8687 | 1194.2000 | INHERITED — product uses roster-assisted 2026-07-22 pair; see AC-1 |
| Authorized OT premium | 0.0000 | 0.0000 | 0.0000 | 78.2490 | MATCH to observed-priced oracle |
| Unauthorized OT information / premium | 0.0000 | 0.0000 | 0.0000 | — | MATCH: 0 premium under required authorization gate; E03/E04 customer sheet paid OT without source authorization |
| Rest entitlement | 0.0000 | 0.0000 | 0.0000 | — | MATCH to observed-priced oracle |
| Holiday allowance | 0.0000 | 0.0000 | 0.0000 | 0.0000 | MATCH to observed-priced oracle |
| Rest-day premium | 0.0000 | 0.0000 | 0.0000 | 0.0000 | MATCH to observed-priced oracle |
| Holiday-work premium | 0.0000 | 3.3764 | 3.3764 | 0.0000 | MATCH to observed-priced oracle |
| Allowances | 0.0000 | 0.0000 | 0.0000 | 0.0000 | MATCH to observed-priced oracle |
| SS employee share | 89.5650 | 0.0000 | 0.0000 (pot missing) | 89.5650 | UI observed SS enrolled, but registered wage NULL; SS=0 in product and run halted |
| Income tax | UNVERIFIED (DD-5) | UNVERIFIED (oracle omits tax) | 23.3911 | not reported | UNVERIFIED DD-5; product trace exists, customer sheet has no tax line |
| Advances | 0.0000 | 0.0000 | 0.0000 | 0.0000 | MATCH: no advances in this cohort |
| Other deductions | 0.0000 | 0.0000 | 0.0000 | 0.0000 | MATCH: none in this cohort |
| Gross before tax | 1103.5687 | 1192.2451 | 1192.2451 | 1272.4490 | Product equals observed-priced earnings; baseline difference is inherited/config/source-state |
| Net | 1014.00 (2 dp, proxy SS, pre-tax) | 1192.24 (2 dp, SS 0, pre-tax) | 1168.8540 (4 dp; halted preview) | 1182.8840 / bank 1182.8800 | PAYROLL-LAYER candidate only for tax; DD-5 UNVERIFIED. Not settled. |

**Conditional variants**

| Variant | Status | Precondition | Basic h | OT h | Rest h payable | Holiday h | Gross | SS | Net | Key lines (4 dp) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Oracle baseline / gate on / rest 1.25 / SS source-rate proxy | ORACLE BASELINE | Rules attendance; gate effective from 2026-01-01; SS source-rate proxy; spec rest 1.25. | 155.2500 | 14.7500 | 0.0000 | 0.0000 | 1103.5687 | 89.5650 | 1014.00 | basic 1103.5687; OT 0.0000; rest 0.0000; holiday 0.0000 |
| Gate on | CONDITIONAL | Gate effective on or before July 2026 (2026-01-01); no source authorization evidence, so OT premium is unpaid. | 155.2500 | 14.7500 | 0.0000 | 0.0000 | 1103.5687 | 89.5650 | 1014.00 | basic 1103.5687; OT 0.0000; rest 0.0000; holiday 0.0000 |
| Gate off | CONDITIONAL | Gate is NULL or effective after 2026-07-31; the rule treats July OT as authorized and prices the premium at 1.25×. | 155.2500 | 14.7500 | 0.0000 | 0.0000 | 1234.6285 | 89.5650 | 1145.06 | basic 1103.5687; OT 131.0598; rest 0.0000; holiday 0.0000 |
| Rest multiplier 1.25 | CONDITIONAL | Requirements §4.4 BR-3 and phase-5 spec §2.4 shift rest premium = 1.25×; independent baseline. | 155.2500 | 14.7500 | 0.0000 | 0.0000 | 1103.5687 | 89.5650 | 1014.00 | basic 1103.5687; OT 0.0000; rest 0.0000; holiday 0.0000 |
| Resolved system rest multiplier 1.5 | CONFIGURATION_CONDITIONAL | Conditional configuration variant: the QA run resolved rest_day_multiplier=1.5 at scope=system because QA-PHX has no site profile. | 155.2500 | 14.7500 | 0.0000 | 0.0000 | 1103.5687 | 89.5650 | 1014.00 | basic 1103.5687; OT 0.0000; rest 0.0000; holiday 0.0000 |
| UI-observed SS enrolled=true / registered wage missing (SS 0) | UI_OBSERVED_CONDITION | E-2 ss_enrolled=true persisted for all aliases; ss_registered_wage is NULL/read-only and ss_enrolled_from is absent. Payroll assessment reports pot=NULL and employee share 0. | 155.2500 | 14.7500 | 0.0000 | 0.0000 | 1103.5687 | 0.0000 | 1103.56 | basic 1103.5687; OT 0.0000; rest 0.0000; holiday 0.0000 |
| Source-rate SS proxy (7.5%) | CONDITIONAL_UNVERIFIED_BASE | Source SALARY sheet SS equals 7.5% of the listed rate for this row; conditional only because the UI has no registered-wage or enrolment-date field. | 155.2500 | 14.7500 | 0.0000 | 0.0000 | 1103.5687 | 89.5650 | 1014.00 | basic 1103.5687; OT 0.0000; rest 0.0000; holiday 0.0000 |
| E04 kept-only baseline | CONDITIONAL | M4-R-C2/C3 kept-only baseline; the adjacent pair on 2026-07-22 is discarded as noise because no source clock window is supplied. | 155.2500 | 14.7500 | 0.0000 | 0.0000 | 1103.5687 | 89.5650 | 1014.00 | basic 1103.5687; OT 0.0000; rest 0.0000; holiday 0.0000 |
| E04 roster-assisted M4-R-D6 | UNVERIFIED_PRECONDITION | If the QA-derived 06:00–18:00 roster window is accepted and M4-R-D6/PD-342 pairs 06:10 IN with 18:07 OUT on 2026-07-22 as a 12.00 h shift. | 167.2500 | 14.7500 | 0.0000 | 0.0000 | 1188.8687 | 89.5650 | 1099.30 | basic 1188.8687; OT 0.0000; rest 0.0000; holiday 0.0000 |
- Pairing: product produced 182 h total, matching the roster-assisted 182.0000 h reading, not kept-only 170.0000 h. The 2026-07-22 IN/OUT pair is 12.00 h only under the QA-derived 06:00–18:00 window; the roster clock window is an assumption. The two variants price gross 1103.5687 vs 1188.8687 under the baseline SS proxy.
- **E2E-004 money effect:** product holiday-work line on phantom holiday hours = JOD 3.3764; the extra 0.5× premium above ordinary hours = JOD 1.1254. The line has no corresponding seeded/public holiday in July. This is a classification-inherited amount, not a payroll formula mismatch.
- Product trace evidence: [P-4 line trace screenshot](../screenshots/C02-P4-QA-E04-basic-trace.png); [C02 guarded payslip lines and trace quantities](C02-db.json); [C01 payment run result](C01-results.json). `pay_model=shifts` rate normalization is evidenced by the trace formula and C03 rule-resolution contract/model rows.

## Cross-alias conclusions

- Product earning lines exactly match the independent oracle when it is given the attendance buckets actually observed by B11/C02, with the resolved system rest multiplier 1.5 and the UI-observed SS state of zero. No earning-line payroll-layer discrepancy is established.
- Product gross differs from the source-rules baseline because AC-1/E2E-004 reclassified after-midnight hours into holiday-work, E03 rest days were accepted under the source evidence, E03 system rest multiplier is 1.5 rather than the spec’s shifts 1.25, and E04’s 2026-07-22 noise pair was roster-assisted. These are inherited attendance/configuration assumptions, not payroll formula drift.
- The source SALARY sheet paid JOD 42.0696 OT 1.25 plus JOD 336.5565 1.5/rest on E03, and JOD 78.2490 OT 1.25 on E04 (about 6 h and 13 h respectively). No day-level source authorization evidence exists; the gate is on and product premium is 0. This is a source-versus-authorization policy difference.
- Customer net vs product net also includes product income-tax lines. DD-5 remains UNVERIFIED, so tax cannot be called correct or defective from this oracle. Product net is a halted 4 dp preview, not a settled value.
- Total phantom holiday-work line across the cohort is JOD 951.2197; extra 0.5× premium over ordinary pay is JOD 317.0730. These are C02 line totals and calculations from their recorded seconds/rates.

## Sources and artifacts

- Independent rules and source-sheet cross-checks: [expected-values.md](expected-values.md) and [expected-values.json](expected-values.json).
- Input attendance produced by the UI: [observed-attendance.json](observed-attendance.json); pricing variants: [observed-attendance-priced.json](observed-attendance-priced.json).
- Product DB line and trace evidence: [C02-db.json](C02-db.json), [C02-payment-db-readonly-verification.txt](C02-payment-db-readonly-verification.txt), [C01-results.json](C01-results.json).
- UI cross-check: P-4 screenshots and [C02 trace](../traces/C02-p4-traces.zip).
- Attendance differences inherited from AC-1: [attendance-checkpoint.md](attendance-checkpoint.md) and [E2E-004](../issues/E2E-004.md).
