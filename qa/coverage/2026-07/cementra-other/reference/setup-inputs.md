# Cementra Other — July 2026 setup inputs

## Client and population

- Workbook client label: `شركة سمنترا (Cementra)` at `الدوام!IA2`; the same client label appears in the May Cementra/Cementra Other workbook. A distinct registered legal name is not present (`legal_name: null`).
- Period/currency/time zone: July 2026 / JOD / Asia/Amman.
- Site: no site name/address is provided. Request the actual site and work-package assignment.
- SALARY department raw value: `الراجحي-اقسام` on all 20 rows. Normalized key is the trimmed raw text, unchanged: `الراجحي-اقسام`.
- Raw job-title values must be retained on the row contracts: `التشدير`; `الشافطه`; `تركيب شوادر`; `سلامه عامه  صباحي `; `سلامه عامه  مسائي `; `صيانه الاليات - غسيل  `; `صيانه الاليات -بناشر`; `صيانه الاليات غسيل تشحيم`.
- Reconciliation: 20 SALARY rows → 14 people and 20 contracts; six suffix-«1» rows are S contracts. Four 7_2026 attendance ghosts total 280 h and are excluded from payroll. The hand-reviewed row/pattern/rate mapping is in `employees.json`.
- `7_2026` is the daily attendance input/source sheet, not payroll truth: A employee number, B name, C department/role, D:AH days, AI total, AJ rate, AK allowance, AL pattern/type, AM allowance amount. SALARY drives this July oracle; SI-003/SI-005 mirror conflicts remain.

## Per-contract money inputs

Each SALARY row is a concurrent contract: `P` = earlier non-«1» row; `S` = same-person «1» row. The rate is personal hourly JOD; each row owns its title, rate, allowance D, KK pattern, attendance grid and money formulas. Effective dates are not applicable to these concurrent contracts.

| Person | Contract / SALARY row | Employee no. / job title | Rate C (JOD/hour) | General allowance D → cached BA (JOD) | SS row amount | July SALARY recovery / principal convention |
|---|---|---|---:|---:|---:|---|
| C01 | P / 28 | 1 / `سلامه عامه  صباحي ` | 1.125 | 25 → 25 | 21.75 once/person | current SALARY!BL28=100; principal 100 |
| C01 | S / 29 | 2 / `سلامه عامه  مسائي ` | 1.125 | 25 → 25 | 0 | none |
| C02 | P / 30 | 3 / `التشدير` | 1.125 | blank → 0 | 0 by CONV SS-LIST | none |
| C03 | P / 31 | 4 / `صيانه الاليات - غسيل  ` | 1.25 | 25 → 25 | 0 by CONV SS-LIST | none |
| C03 | S / 44 | 17 / `الشافطه` | 1.125 | 25 → 2.8846153846 | 0 | none |
| C04 | P / 32 | 5 / `التشدير` | 1.125 | blank → 0 | 21.75 once/person | ledger-only row 48 / 50: no SALARY recovery, use 0 |
| C05 | P / 33 | 6 / `التشدير` | 1.125 | blank → 0 | 0 by CONV SS-LIST | none |
| C06 | P / 34 | 7 / `التشدير` | 1.125 | blank → 0 | 21.75 once/person | old SALARY!BM34=100 + SALARY!BQ34=125 → principal 225; July recovery 100 |
| C06 | S / 41 | 14 / `الشافطه` | 1.125 | 25 → 25 | 0 | current SALARY!BL41=50; principal 50 |
| C07 | P / 35 | 8 / `صيانه الاليات -بناشر` | 2.25 | 25 → 25 | 21.75 once/person | current SALARY!BL35=300 → principal 300; old SALARY!BM35=100 + SALARY!BQ35=125 → old principal 225 |
| C07 | S / 36 | 9 / `صيانه الاليات غسيل تشحيم` | 1.25 | 25 → 25 | 0 | none |
| C08 | P / 37 | 10 / `تركيب شوادر` | 1.125 | blank → 0 | 0 | ledger-only row 42 / 50: no SALARY recovery, use 0 |
| C08 | S / 43 | 16 / `الشافطه` | 1.125 | 25 → 9.6153846154 | 0 | none |
| C09 | P / 38 | 11 / `تركيب شوادر` | 1.125 | blank → 0 | 0 | ledger-only row 40 / 70: no SALARY recovery, use 0 |
| C10 | P / 39 | 12 / `تركيب شوادر` | 1.125 | blank → 0 | 0 | none |
| C11 | P / 40 | 13 / `التشدير` | 1.125 | blank → 0 | 21.75 once/person | none |
| C12 | P / 42 | 15 / `الشافطه` | 1.125 | 25 → 0.9615384615 | 0 | ledger-only row 25 / 50: no SALARY recovery, use 0 |
| C12 | S / 47 | 20 / `الشافطه` | 1.125 | 25 → 0.9615384615 | 0 | none |
| C13 | P / 45 | 18 / `الشافطه` | 1.125 | 25 → 0.9615384615 | 0 | ledger-only row 27 / 50: no SALARY recovery, use 0 |
| C14 | P / 46 | 19 / `الشافطه` | 1.125 | 25 → 1.9230769231 | 0 | ledger-only row 39 / 50: no SALARY recovery, use 0 |

Per-row values and source cells for every SALARY money column are in `employees.json` (`contracts[].salary_money_columns`). BB personal allowance, BC bonus, BE salary difference, sick BF/BG, annual BH/BI and other deduction BN are blank/zero for these rows. `Sick` and `خصومات` contain no named records.

### Advances

Use CONV ADV: only SALARY BL/BM July recoveries are loaded. July installment equals the recovery; principal equals recovery + BQ where BQ exists, otherwise recovery. Thus C01 principal 100 (`SALARY!BL28`); C06 total principal 275 (`SALARY!BL41` current 50 + `SALARY!BM34` 100 + `SALARY!BQ34` 125); C07 total principal 525 (`SALARY!BL35` current 300 + `SALARY!BM35` 100 + `SALARY!BQ35` 125). Do not use the company-wide `سلف` amount as recovery. C04/C08/C09/C12/C13/C14 are ledger-only ADV-LEDGER client inputs and use 0 recovery. SALARY sources are `BL28:BM47` and `BQ28:BQ47`; mapped ledger cells remain visible in `employees.json` and SI-006.

## Dates, insurance, holidays, billing

- Positive-hours first/last calendar dates across each person's contracts (blank/zero cells are not attendance). A partial range is an attendance observation, not a hire/termination date; confirm it with the client:

| Person | First–last attended day in July | Contract row ranges |
|---|---|---|
| C01 | 1–31 | P 28: 1–31; S 29: 1–31 |
| C02 | 1–30 | P 30: 1–30 |
| C03 | 1–31 | P 31: 1–30; S 44: 1–31 |
| C04 | 1–30 | P 32: 1–30 |
| C05 | 1–30 | P 33: 1–30 |
| C06 | 1–31 | P 34: 1–31; S 41: 1–31 |
| C07 | 1–31 | P 35: 1–31; S 36: 1–31 |
| C08 | 1–30 | P 37: 1–5; S 43: 1–30 |
| C09 | 6–6 | P 38: 6–6 |
| C10 | 1–6 | P 39: 1–6 |
| C11 | 1–30 | P 40: 1–30 |
| C12 | 23–27 | P 42: 23–23; S 47: 27–27 |
| C13 | 1–17 | P 45: 1–17 |
| C14 | 2–9 | P 46: 2–9 |

- Hire-date convention: `2026-01-01` for C01/C06/C07 (the SALARY advance bearers); `2026-07-01` for C02/C03/C04/C05/C08/C09/C10/C11/C12/C13/C14. These are explicit placeholders for the oracle; the client must confirm actual hire dates and any termination dates. Attendance presence does not establish dates.
- SS convention SS-LIST: C01/C04/C06/C07/C11 are enrolled at registered wage 290 JOD and employee rate 7.5%; 21.75 JOD once/person across P/S. C02/C03/C05 are set not enrolled and 0 in this oracle. Confirm every person's enrolment/wage; the three 16+ day non-BK cases remain K-049 owner rulings under BR-9a.
- Public holidays: no July PH marker or PH hours occur in the workbook. Jordan holiday references: [Central Bank of Jordan 2026 bank holidays](https://www.cbj.gov.jo/EN/List/Official_Holidays) and [Ministry of Foreign Affairs public holidays](https://www.mfa.gov.jo/content/public-holidays). Set no July PH for this case.
- Billing: not billed; this is payroll-only. No sale rate, invoice, PO or billable evidence is supplied. The client must provide commercial evidence before any future billing comparison.

## Pay-rule list for the only attendance type: `يوميات`

| Rule | System setup input | Source / owner input |
|---|---|---|
| Pay model / rate | `daily_wage`, personal-hourly: actual contract hours × that contract row's rate C. P and S have separate rates. | Corpus `07-cementra.py`; SALARY C/AV. |
| Contract attribution | One person per alias and one attendance contract per SALARY row; use Work Code + non-overlapping contract shift windows. SS remains once/person. | FR-EMP-2/3/10/15/16; PD-673; P/S convention. |
| Threshold source | Daily-wage SS written default counts ≥16 distinct attended calendar dates per person, not row-day sums. Manual CONV SS-LIST enrolment overrides to the explicit five-person list. | BR-9a/9c/9d; corpus manual list; confirm C02/C03/C05. |
| Rest proration / nominal day | No paid daily rest entitlement (`rest_proration=none`). KK nominal contract day 8 h; Sat–Thu work, Friday rest; 26 × 8 = 208 required hours/contract. | Corpus 07; SALARY pattern row 5. |
| Holiday allowance | None; no July PH in source or official holiday lists. | Corpus 07 `holiday_allowance=none`; linked official holiday sources above. |
| Overtime | No premium: recorded excess hours remain payable at personal hourly rate ×1.0. CONV OT-AUTH authorizes exactly workbook excess and accepts workbook Fridays. FR-ATT-6 still requires supporting approval evidence. | Corpus `ot_rule=none`; FR-ATT-6/BR-21; client approval attachment input. |
| Leave / sick | Sick/annual 0 for July; written pay is approved roster hours × personal hourly rate × configured tier, within leave balance. No leave request/balance/tier is present. | Corpus 07; BR-10a/b; FR-PAY-2/15; client must supply leave inputs. |
| Allowance proration | Per contract: D × dates with positive basic hours ÷ 26; BB/BC, if entered, are unprorated. Keep exact decimal precision. | Workbook BA formula; corpus 07; BR-11. |
| SS threshold / amount | Once per person: listed enrolment × 290 × 7.5% = 21.75; otherwise 0 per the explicit convention. The 16-day mismatch is retained for C02/C03/C05. | Corpus SS manual list; FR-EMP-10; BR-9a/9c/9d; K-049. |
| Advances, deductions, tax, net | Only SALARY-posted BL/BM recovery; ledger-only 0 per ADV-LEDGER. Other deductions 0; tax 0 under labelled G-28 Jordan-2026 workaround. DD-5/G-28 bracket/exemption data are unconfirmed, so the claim that each person's wages are below a first threshold is not established from this workbook. Net = gross − SS − advances − other − tax; bank net truncates to 2 dp toward zero. | BR-12/13; G-28; DD-5; CONV ADV/TAX. |

## Patterns and rate handling

All 20 contracts use pattern KK, with Saturday–Thursday work at 8 h/day, Friday blank/rest, 208 required hours. P uses `kk-day-8h` 08:00–16:00; S uses `kk-eve-8h` 16:00–00:00. M is an unused matching template, not assigned in July. Dates with no work are not evidence of a changed pattern.

The «1» twins are concurrent second contracts with their own row rates; they are not mid-month rate changes. If a genuinely dated mid-cycle rate/title change is requested later, use E-3 amend/successor contract per FR-PAY-11 and PD-592/PD-593: apply the effective date and move attendance/roster to the successor as documented. Do not split these July P/S contracts by date.

## Client inputs still needed

- Confirm site/work-package and canonical identity for C03's SALARY versus 7_2026 name difference; retain SALARY rates/allowances for July under this oracle.
- Confirm hire/termination dates, SS enrollment/registered wage (especially K-049), and the ledger-only no-recovery decision ADV-LEDGER.
- Attach FR-ATT-6 approval evidence for recorded excess hours; confirm OT-AUTH and Friday work acceptance for production setup.
- Confirm the G-28 tax workaround before configuration, correct the 7_2026 mirror conflicts for future migration, and supply commercial billing evidence only if the scope changes from payroll-only.
