# GAS — May 2026 setup inputs

Reference: [employees.json](employees.json), [rules.json](rules.json), [cases](cases.md), [self-check](self-check.md), and [expected values](../runs/2026-10-14-run-01/calc/expected.json).

## Client and scope

| Input | Value | Evidence / status |
|---|---|---|
| Client / employer | شركة العطارات للتشغيل والصيانة (OMCO), gas project | SALARY!BX28:BX44 names OMCO. The 15 Aug file analysis says OMCO is the same Attarat company as Maint (decision س30); this is the same client/legal-entity label as Maint/Attarat, although no registration number appears in this workbook. |
| Site / work package | Gas project at Attarat; formal site/address and work package not named | The second-meeting analysis calls this “مشروع الغاز لدى العطارات.” SALARY has no site field; request the configured site and work package from the client. |
| Period / currency / timezone | May 2026 / JOD / Asia/Amman | Workbook and run convention. |
| Department | Raw `GAS CYLINDER` on all 17 SALARY rows; normalized value is the same trimmed string | SALARY!AS28:AS44. |
| Job titles | SALARY!AT28:AT44 is blank for every active row | Sheet1!AK2:AK18 says `عامل`, but Sheet1 is a stale value-only copy and this conflicts with the live title field (SI-019). Do not silently turn it into a job title. |
| Payroll population | 17 SALARY rows → 17 distinct persons; 12 Shifts / 5 daily-wage; `الدوام` has 17 matching rows and no ghosts | [Self-check](self-check.md); BY is the actual employee/reference number, A is a 1–17 display serial. |
| Billing | No sale rate, invoice, PO or billable flag appears in the workbook | Billing is not evidenced; obtain commercial scope before marking these hours billable or invoicing them. |

## Identity, patterns, and observed workbook boundaries

Observed first/last positive grid dates are not hire or end dates. Contract start is a client-confirmation input for all 17: use the `CONVENTION HIRE-DATES` placeholder 2026-05-01, no end date. The ten SS-enrolled aliases and seven posted-advance bearers use 2026-01-01 as the established-before-May placeholder.

| Alias | Person | BY employee no. | Department raw | Job title SALARY AT | Attendance / pattern | Required h | First–last positive date |
|---|---|---:|---|---|---|---:|---|
| G01 | ابراهيم جميل سلامه ابو قديري | 143363 | `GAS CYLINDER` | — | شفتات / GAS1 | 156 | 2026-05-14–2026-05-31 |
| G02 | الحسين كمال احمد قودس | 1361 | `GAS CYLINDER` | — | يوميات / K | 248 | 2026-05-18–2026-05-30 |
| G03 | انس عبدالله سليم المعيش | 274601 | `GAS CYLINDER` | — | شفتات / GAS1 | 156 | 2026-05-01–2026-05-31 |
| G04 | بلال خالد سوان الزواهره | 92695 | `GAS CYLINDER` | — | شفتات / GAS2 | 144 | 2026-05-02–2026-05-29 |
| G05 | حماده محمد عيسى محمد | 92562 | `GAS CYLINDER` | — | يوميات / K | 248 | 2026-05-17–2026-05-29 |
| G06 | حمدي ثابت مخمير علي | 52022 | `GAS CYLINDER` | — | يوميات / K | 248 | 2026-05-26–2026-05-29 |
| G07 | حمزه حسين عيد الحجايا | 92814 | `GAS CYLINDER` | — | شفتات / GAS1 | 156 | 2026-05-01–2026-05-31 |
| G08 | شافي محمد كريم الصرايره | 274768 | `GAS CYLINDER` | — | شفتات / GAS2 | 144 | 2026-05-12–2026-05-29 |
| G09 | صالح مرزوق صالح البزايعه | 223745 | `GAS CYLINDER` | — | شفتات / GAS2 | 144 | 2026-05-11–2026-05-21 |
| G10 | صفوان محمود سليمان المجالي | 163573 | `GAS CYLINDER` | — | شفتات / GAS1 | 156 | 2026-05-06–2026-05-25 |
| G11 | عبدالمجيد ماجد بركات المعيش | 234010 | `GAS CYLINDER` | — | شفتات / GAS2 | 144 | 2026-05-27–2026-05-27 |
| G12 | عمرو جمال هاشم محمد | 82335 | `GAS CYLINDER` | — | يوميات / K | 248 | 2026-05-16–2026-05-25 |
| G13 | فرحات عمر عبدالحليم فرحات | 52004 | `GAS CYLINDER` | — | يوميات / K | 248 | 2026-05-27–2026-05-27 |
| G14 | لؤي بلال محسن ابوقديري | 234081 | `GAS CYLINDER` | — | شفتات / GAS2 | 144 | 2026-05-19–2026-05-22 |
| G15 | نبيل ادغيم سودان الزواهره | 92729 | `GAS CYLINDER` | — | شفتات / GAS2 | 144 | 2026-05-02–2026-05-29 |
| G16 | يوسف احمد محمد ذهيبات | 163576 | `GAS CYLINDER` | — | شفتات / GAS1 | 156 | 2026-05-14–2026-05-31 |
| G17 | يونس صبحي سليمان العصيات | 143479 | `GAS CYLINDER` | — | شفتات / GAS2 | 144 | 2026-05-01–2026-05-31 |

Only G03, G07 and G17 have positive hours on both May 1 and May 31. No workbook boundary is treated as a hire/termination date.

## Per-person money and leave inputs

All amounts are JOD. `—` means blank, not zero. C is monthly nominal salary for Shifts; daily-wage basic pay instead uses the 14 JOD/8 h site rate, while C remains present in the workbook and its SS formula. Columns: C salary/base; D general allowance; BB personal allowance / BC bonus; BE salary difference; BK employee SS; BL current / BM old recovery; BN other deduction; BQ remaining advance; `سلف` ledger row:amount; Sick sheet hours; BH annual hours.

| Alias | C | D | BB / BC | BE | BK | BL / BM | BN | BQ | `سلف` row:amount (JOD) | Sick h | BH annual h |
|---|---:|---:|---|---:|---:|---|---:|---:|---|---:|---:|
| G01 | 290 | 40 | — / — | — | 21.75 | 100 / — | 0 | 0 | 2:100 | — | — |
| G02 | 290 | — | — / — | — | 0 | 0 / — | 0 | 0 | — | — | — |
| G03 | 290 | 40 | — / — | — | 21.75 | 0 / — | 0 | 0 | — | — | — |
| G04 | 290 | 40 | — / — | — | 21.75 | 70 / — | 0 | 0 | 45:70 | — | — |
| G05 | 290 | — | — / — | — | 0 | — / — | 0 | 0 | 57:50 | — | — |
| G06 | 290 | — | — / — | — | 0 | — / — | 0 | 0 | 59:50 | — | — |
| G07 | 290 | 40 | — / — | — | 21.75 | 50 / — | 0 | 0 | 61:50 | — | — |
| G08 | 290 | 40 | — / — | — | 21.75 | 200 / — | 0 | 0 | 82:200 | — | — |
| G09 | 290 | 40 | — / — | — | 21.75 | 50 / — | 0 | 0 | 87:50 | — | — |
| G10 | 290 | 40 | — / — | — | 21.75 | 0 / — | 0 | 0 | — | — | — |
| G11 | 300 | 50 | — / — | — | 0 | — / — | 0 | 0 | 109:50 | — | — |
| G12 | 290 | — | — / — | — | 0 | 0 / — | 0 | 0 | 137:60 (no BY key) | — | — |
| G13 | 290 | — | — / — | — | 0 | 0 / — | 0 | 0 | — | — | — |
| G14 | 290 | 40 | — / — | — | 0 | — / — | 0 | 0 | 146:50 | 48 | — |
| G15 | 290 | 40 | — / — | — | 21.75 | 50 / — | 0 | 0 | 193:50 | — | — |
| G16 | 290 | 40 | — / — | — | 21.75 | 0 / — | 0 | 0 | — | — | — |
| G17 | 290 | 40 | — / — | — | 21.75 | 50 / — | 0 | 0 | 207:50 | — | — |

**CONVENTION ADV-BL:** the seven posted BL values are the May installment and equal the current advance amount: G01 100, G04 70, G07 50, G08 200, G09 50, G15 50 and G17 50 JOD (570 total). The `سلف` ledger has 11 rows matched by employee number plus the G12 name-only 60 JOD row; ledger-only rows G05/G06/G11/G14 and G12's no-key voucher have no recovery (0) pending client input. BM is blank for all active people. BQ's invalid 4th-column lookup returns 0; it is not a verified balance. Confirm ledger vouchers, current/old status, dates, employee keys and installments for those five aliases.

**CONVENTION SICK-NONE:** Sick!B23:C23 has 48 aggregate hours for G14, but no dates, approval, accrued balance or tier; SALARY!BF41/BG41 is the manual zero (SI-009). Nothing is entered and expected sick pay is 0 on both sides. Ask the client for dated leave if any is to be entered. No Annual rows or BH annual-hour inputs are present.

**CONVENTION SS-BK:** enroll exactly G01/G03/G04/G07/G08/G09/G10/G15/G16/G17 at registered wage 290 JOD and 7.5% employee share = 21.75 JOD each (217.50 total). Use 2026-01-01 hire-date placeholders for these ten. G11/G14 are not enrolled under the convention, pending client confirmation. The five K employees are not enrolled in this May model because none reaches 16 attended dates.

**CONVENTION TAX-JO2026 (G-28):** for the UI lane's seeded workaround, annualise each person's monthly taxable earning lines, deduct the 9,000 JOD annual exemption, apply the six progressive rates in `api/db/seed/p5/tax-brackets.ts` (static bracket data only), then divide annual tax by 12. The seed marks the table unconfirmed; the accountant still needs to confirm this basis under DD-5. GAS monthly earnings are below the exemption threshold, so expected tax is 0 for this cohort. SALARY has no separate tax line; workbook tax is shown as 0/not applicable.

## Delta 1 convention register

| Label | Applied input | Status and source |
|---|---|---|
| **CONVENTION SS-BK** | Enrol G01/G03/G04/G07/G08/G09/G10/G15/G16/G17 at registered wage 290 JOD and 7.5% employee share (21.75 each; 217.50 total); hire-date placeholder 2026-01-01. G11/G14 are not enrolled. | G11/G14 enrollment and wage remain client inputs; five K workers are below 16 dates. SALARY BK/C; BR-9a–d; G-50. |
| **CONVENTION ADV-BL** | Posted BL equals the May installment for G01/G04/G07/G08/G09/G15/G17, totaling 570 JOD. G05/G06/G11/G14 ledger-only and G12's no-key row recover 0. | Confirm the five ledger-only vouchers, keys, current/old status and installment. SALARY BL; `سلف`; BR-12; SI-005…SI-008/SI-011. |
| **CONVENTION SICK-NONE** | G14's 48 hours are undated; nothing is entered and both pay amounts are 0. | Client may supply approved dates/balance; SALARY BF41/BG41 manual 0; SI-009. |
| **CONVENTION TAX-JO2026** | Annualise taxable earning lines ×12, subtract 9,000 JOD, apply the repo's six annual brackets, divide tax by 12; GAS expected tax is 0. | Accountant confirmation remains open under DD-5/G-28. Static exemption, bracket and taxable-line data: `api/db/seed/p5/tax-brackets.ts:29-65`. |
| **CONVENTION HIRE-DATES** | Start 2026-05-01 placeholder for all 17, no end date; 2026-01-01 placeholder for the ten SS enrollees and seven posted-advance bearers. | Client input; placeholders are not workbook facts. |

## Complete payroll rules by attendance type

| Rule | `شفتات` / GAS1 and GAS2 | `يوميات` / K | A-9 / A-10 expression and source |
|---|---|---|---|
| Pay model / salary or rate | Monthly-pay Shifts: basic hours × C ÷ required hours; E2E-006 confirms the month unit. C is 290 JOD (G11 300). | Daily-wage fixed-site rate: basic hours ÷ 8 × 14 JOD; C is not the daily basic formula. | A-10 has `shifts` and `daily_wage` pay-model templates; PRD §4.3. A-9 daily-wage cohort dry-run cannot price from contract rates (G-63), so that dry-run path is limited. |
| Required-hours basis | Sum numeric roster hours for the person's scoped pattern; PH dates excluded: GAS1 156 h, GAS2 144 h. | K has 31 × 8 = 248 roster hours; daily rate uses an 8 h divisor. | A-10 rules can reference the resolved pattern/required-hours basis; A-9 can version and dry-run the profile, subject to G-63 for daily-wage. |
| Nominal day / weekly rest | 12 h per work day; opposed 4-on/4-off phases. No paid weekly-rest entitlement for Shifts. | 8 h every calendar day; no K rest dates and no paid weekly-rest entitlement. | Set `rest_proration=none` in A-10; BR-6. G-55's JPMC weekly-paid-rest issue does not apply to Shifts/daily-wage, which receive none. |
| Rest-day work | ×1.25 at the basic hourly rate C ÷ required; G07/G14/G17 have seven off-pattern dates. Workbook SALARY!AY uses C ÷ 248; this is `source_inconsistency (decided, PD-383)`, with PD-428 setting ×1.25. | Flat 1.00 JOD/h. No K rest-day hours occur in this workbook. | A-10 `rest_day_multiplier` supports the Shifts multiplier. A-10 cannot express flat JOD/hour rest work (G-54); it is a documented feature gap for a future daily rest-day event. |
| Overtime | ×1.25 at basic hourly rate C ÷ required. Workbook SALARY!AW uses C ÷ 248; this is `source_inconsistency (decided, PD-383)`. | Flat 1.00 JOD/h above the 8 h/day roster. | A-10 `ot_rule` supports multiplier and `flat_per_hour` (PRD §4.4); A-9 profile dry-run for daily-wage remains limited under G-63. OT authorization is a separate BR-21 input. |
| PH work / unworked PH allowance / denial cutoff | Work on PH-coded dates ×1.5 at basic hourly rate. Workbook SALARY!AX uses C ÷ 248; this is `source_inconsistency (decided, PD-383)`. Shifts are not entitled to unworked-PH allowance under BR-2. BR-22 `denial_cutoff` is not applicable while allowance is `none`. | No PH-coded K dates; daily-wage has no PH allowance. `denial_cutoff` is not applicable. | A-10 exposes `ph_multiplier` and `holiday_allowance`; configure allowance `none` for these attendance types. G-64 warns against a client calendar overlay on daily K. |
| Leave / sick / annual | Approved leave: that date's roster hours × own basic hourly rate × configured tier; require dates, approval and balance. | Approved leave uses the day's K roster hours × 1.75 JOD/h × configured tier. | A-7 leave types hold balance/tier; A-10 configures the site payroll rules (BR-10a/b). G14 needs client evidence for 48 h. |
| Allowance proration | D × dates with positive basic hours ÷ numeric pattern workdays (GAS1 13, GAS2 12); personal BB/BC are unprorated. | D, BB and BC are blank. | A-10 configures BR-11 proration; A-9 dry-run values are derived from the employee attendance/reference inputs. |
| Employee SS | BR-9a applies to enrolled monthly-salaried Shifts; `CONVENTION SS-BK` enrols ten aliases with BK=21.75 at registered wage 290 and 7.5%, total 217.50; G11/G14 remain client confirmation items. | 16 distinct attended dates in month. All five K employees are below 16, so expected SS is 0. | A-10 configures person-level enrollment and registered wage (BR-9a–d). G-50; workbook `>8` formula is not the written threshold. |
| Tax / advances / other deductions | `CONVENTION TAX-JO2026` applies the repo annual ladder and 9,000 exemption as a G-28 workaround; expected GAS tax is 0 under the table. `CONVENTION ADV-BL` treats posted BL as current May instalment; ledger-only rows have 0 recovery pending client input. No named `خصومات` rows exist. | Same tax/advance and deduction conventions. | A-10 tax basis needs accountant confirmation (DD-5/G-28); BR-12 requires due installments; other deductions require a named ledger item. |
| Monthly Basic display | Monthly pay lines are folded into Basic per lesson 26 / PD-364. GAS Shifts have no paid-rest or unworked-PH allowance to add, so the fold adds 0. | K is daily-wage; no monthly Basic fold. | Expected output keeps Basic as one line; BR-2, BR-6, PD-364. |

## May 2026 public holidays

Jordan's 2026 list includes Labour Day on May 1, Independence Day on May 25, and Eid al-Adha May 26–30; the Prime Ministry notice confirms the May 26–30 Eid break. [Central Bank of Jordan 2026 holidays](https://www.cbj.gov.jo/ebv4.0/root_storage/en/eb_list_page/banks_holidays_2026.pdf), [Prime Ministry notice](https://www.pm.gov.jo/AR//NewsDetails/am0751).

The workbook marks **May 25–30** as PH on M, GAS1 and GAS2; M has no active employees. K is 8 h/day on all 31 days and is never marked PH. May 1 is a public holiday nationally but remains an ordinary GAS1/K roster date and a GAS2 rest date in this workbook. Daily-wage K must not receive a site PH overlay (G-64).

## Inputs still needed

- Confirm formal legal registration, gas site/address, work package, canonical department and titles. The OMCO/Attarat company match to Maint is supported by the hand-reviewed August analysis; the site/work-package is still absent.
- No owner ruling remains open for the premium denominator: PD-383 decides basic-denominator premiums; workbook C÷248 lines are classified as `source_inconsistency (decided, PD-383)`.
- Confirm actual start/end dates for all 17, G11/G14 SS enrollment and wage, and ledger keys/vouchers/current-vs-old status/installments for G05/G06/G11/G12/G14. The documented 2026-05-01 and 2026-01-01 values are placeholders.
- Provide dated approved G14 leave and balance if any Sick time is intended; undated 48 hours stay unentered under SICK-NONE.
- Obtain accountant confirmation for TAX-JO2026; expected values use the repository table as a G-28 workaround.
- Confirm formal legal registration, gas site/address, work package, canonical department and titles. The OMCO/Attarat company match to Maint is supported by the hand-reviewed August analysis; the site/work-package is still absent.
- Supply sale rates / PO / invoice scope and a billable flag if any hours should be priced for a client; this workbook contains no such evidence.
