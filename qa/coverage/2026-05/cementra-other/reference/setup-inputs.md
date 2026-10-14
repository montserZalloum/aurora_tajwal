# Cementra Other — May 2026 setup inputs

Reference map: [employees.json](employees.json), [rules.json](rules.json), [cases.md](cases.md), [self-check](self-check.md). SALARY is the payroll source; `5_2026` is a daily input mirror and contains five non-payroll ghosts.

## Client and scope

| Input | Value | Source / status |
|---|---|---|
| Client | `شركة سمنترا (Cementra)` — same client label as the July run | Workbook client label; distinct registered legal name is absent (`legal_name: null`). Confirm the legal entity. |
| Period / currency / timezone | May 2026 / JOD / Asia/Amman | Workbook and run convention. |
| Site | Not named | No site/address or work-package evidence in this workbook; request client input. |
| Department | `الراجحي-اقسام` on every SALARY row | Raw values are identical; normalized key is the trimmed value, unchanged. |
| Billing | Payroll only; not billed | No sale rate, invoice, PO or billable evidence. Workbook payment channel is `نقدي`; the BU truncation cell is not evidence of a bank transfer. |
| Population | 12 SALARY rows → 10 people → 12 contracts | O02 and O04 each have two overlapping contracts; `5_2026` has five ghosts / 320 h, excluded from payroll. |

## Identity, pattern and job-title inputs

| Alias | Person (SALARY primary name) | Employee no. | Contract / row | Department raw | Job title raw | Attendance type / pattern |
|---|---|---:|---|---|---|---|
| O01 | احمد متولي حجازي متولي | 1 | P / 28 | `الراجحي-اقسام` | `التشدير` | `يوميات` / KK |
| O02 | سعيد جمعة ابوالوفا حسنين | 2 | P / 29 | `الراجحي-اقسام` | `الشافطه` | `يوميات` / KK |
| O02 | سعيد جمعة ابوالوفا حسنين | 3 | S / 30 | `الراجحي-اقسام` | `التشدير` | `يوميات` / KK |
| O03 | طلعت عبده محمد مصطفى | 4 | P / 31 | `الراجحي-اقسام` | `الشافطه` | `يوميات` / KK |
| O04 | عتويل علي سالم | 5 | P / 32 | `الراجحي-اقسام` | `صيانه الاليات غسيل تشحيم ` (trailing space) | `يوميات` / KK |
| O04 | عتويل علي سالم | 6 | S / 33 | `الراجحي-اقسام` | `صيانه الاليات غسيل بناشر ` (trailing space) | `يوميات` / KK |
| O05 | علي عوض مصطفى علي | 7 | P / 34 | `الراجحي-اقسام` | `التشدير` | `يوميات` / KK |
| O06 | محمد احمد محمد النجار | 8 | P / 35 | `الراجحي-اقسام` | `سلامه عامه ` (trailing space) | `يوميات` / KK |
| O07 | محمد شعبان رجب | 9 | P / 36 | `الراجحي-اقسام` | `التشدير` | `يوميات` / KK |
| O08 | محمد عبدالرحمن فرج | 10 | P / 37 | `الراجحي-اقسام` | `التشدير` | `يوميات` / KK |
| O09 | محمد عبدالعزيز عبدالوهاب محمد | 11 | P / 38 | `الراجحي-اقسام` | `صيانه الاليات غسيل` | `يوميات` / KK |
| O10 | هاني الهادي عبد الغني عبدالغني | 12 | P / 39 | `الراجحي-اقسام` | `التشدير` | `يوميات` / KK |

SALARY rows 29/30 and 32/33 are concurrent P/S contracts under PROMPT lesson 21. The «1» suffix does not mark a dated rate change. Device work codes are required for O02 and O04 to disambiguate contract attendance; see [punches/README.md](../punches/README.md) and G-62.

## Per-contract money inputs

`—` means a blank source cell; formula results are listed as cached values in `employees.json` and `calc/expected.json`. BB/BC/BE are blank on every row. BN is 0 on every row. BF/BG and BH/BI are 0 on every row.

| Alias / person | Row / contract | C rate (JOD/hour) | D general allowance | BK employee SS | BL current recovery | BM old recovery | BQ remaining | `سلف` row / ID / amount | BB / BC / BE | BN / Sick / annual |
|---|---|---:|---:|---:|---:|---:|---:|---|---|---|
| O01 احمد متولي حجازي متولي | 28 P | 1.125 | — | — | — | — | — | 19 / 627 / 10 | — / — / — | 0 / 0 / 0 |
| O02 سعيد جمعة ابوالوفا حسنين | 29 P | 1.125 | 25 | 21.75 | 50 | 100 | 325 | 75 / 654 / 100 | — / — / — | 0 / 0 / 0 |
| O02 سعيد جمعة ابوالوفا حسنين | 30 S | 1.125 | 25 | — | 50 | — | — | same person ledger row 75 | — / — / — | 0 / 0 / 0 |
| O03 طلعت عبده محمد مصطفى | 31 P | 1.125 | 25 | — | — | — | — | 96 / 652 / 50 | — / — / — | 0 / 0 / 0 |
| O04 عتويل علي سالم | 32 P | 1.25 | 25 | 21.75 | 100 | 100 | 325 | 114 / blank / 100 | — / — / — | 0 / 0 / 0 |
| O04 عتويل علي سالم | 33 S | 2.25 | 25 | — | — | — | — | same person ledger row 114 | — / — / — | 0 / 0 / 0 |
| O05 علي عوض مصطفى علي | 34 P | 1.125 | — | — | — | — | — | no mapped ledger row | — / — / — | 0 / 0 / 0 |
| O06 محمد احمد محمد النجار | 35 P | 1.125 | 50 | 21.75 | 100 | — | — | 153 / blank / 100 | — / — / — | 0 / 0 / 0 |
| O07 محمد شعبان رجب | 36 P | 1.125 | — | — | — | — | — | 160 / 285009 / 50 | — / — / — | 0 / 0 / 0 |
| O08 محمد عبدالرحمن فرج | 37 P | 1.125 | 25 | — | — | — | — | 163 / 254414 / 100 | — / — / — | 0 / 0 / 0 |
| O09 محمد عبدالعزيز عبدالوهاب محمد | 38 P | 1.25 | 25 | — | — | — | — | 164 / 650 / 150 | — / — / — | 0 / 0 / 0 |
| O10 هاني الهادي عبد الغني عبدالغني | 39 P | 1.125 | — | — | — | — | — | no mapped ledger row | — / — / — | 0 / 0 / 0 |

SS enrolment appears in SALARY only for O02, O04 and O06 at 21.75 JOD on P. The hand-reviewed corpus identifies 290 JOD registered wage × 7.5%, once per person. O01, O05, O09 and O10 have 16+ attended dates but no BK; confirm their enrolment (G-50/G-59).

The `سلف` rows have an independent or blank employee number and no voucher, installment or payroll-period field. The SALARY-posted current totals for O02/O04/O06 (100 JOD each) match their mapped ledger amount; O02/O04 also show BM=100 and BQ=325 as older-advance evidence. O01/O03/O07/O08/O09 have ledger amounts but no SALARY BL/BM/BQ recovery. Do not convert those ledger amounts into deductions without client confirmation. Any E-9 advance plan needs a confirmed hire date before May; use only the explicit QA placeholder inputs until confirmed.

## Attendance boundaries and hire-date inputs

| Alias | First–last positive workbook date | Hire-date input for QA | Status |
|---|---|---|---|
| O01 | 2026-05-02–2026-05-31 | 2026-05-01 | Placeholder; confirm. |
| O02 | 2026-05-02–2026-05-31 | 2026-01-01 | Placeholder before May for E-9; confirm. |
| O03 | 2026-05-15–2026-05-15 | 2026-05-01 | Placeholder; confirm. |
| O04 | 2026-05-01–2026-05-31 | 2026-01-01 | Placeholder before May for E-9; confirm. |
| O05 | 2026-05-02–2026-05-31 | 2026-05-01 | Placeholder; confirm. |
| O06 | 2026-05-01–2026-05-31 | 2026-01-01 | Placeholder before May for E-9; confirm. |
| O07 | 2026-05-22–2026-05-23 | 2026-05-01 | Placeholder; confirm. |
| O08 | 2026-05-01–2026-05-11 | 2026-05-01 | Placeholder; confirm. |
| O09 | 2026-05-01–2026-05-31 | 2026-05-01 | Placeholder; confirm. |
| O10 | 2026-05-02–2026-05-31 | 2026-05-01 | Placeholder; confirm. |

Observed attendance limits are not employment start/end dates. No termination dates are supplied. Ledger-only records O01/O03/O07/O08/O09 need client instructions and confirmed dates before any advance plan is created.

## Pay rules for the only attendance type: `يوميات`

| Rule | Setup / expected behavior | Source |
|---|---|---|
| Pay model and rate | Daily-wage `personal_hourly`; each contract pays actual hours × its own SALARY C JOD/hour. | Corpus `05-cementra-other.py`; SALARY C/AV. |
| Pattern and nominal day | KK works every calendar date, 8 h/day × 31 = 248 roster hours/contract; no roster rest days. | SALARY E / pattern row; corpus `KK` 31 d / 248 h. |
| Paid rest proration | None for this profile. | Corpus says no rest machinery; docs/requirements.md BR-6a. |
| Weekly rest / Friday | No weekly rest entitlement; Fridays are ordinary KK workdays. No Friday multiplier. | Pattern KK and Friday sheet AU/AP=0; corpus; docs/requirements.md FR-FRI-1. |
| Public-holiday pattern handling | No KK day is marked PH. Jordan's May dates below remain ordinary KK roster days. Do not overlay a site PH marker on this daily-wage pattern. | docs/requirements.md §4.4; workbook pattern; G-64 (calendar overlay risk). |
| Holiday allowance | None for daily wage. | docs/requirements.md BR-8; corpus. |
| Holiday-work multiplier | Not applicable: no PH-marked KK dates. Holiday-work line expected 0 even on dates in the official calendar. | docs/requirements.md §4.4; corpus; G-64. |
| Overtime | Roster excess is OT at the same contract hourly rate ×1.0; no premium. OT still needs approval evidence before production use. | Corpus `ot_rule=same_rate`; docs/requirements.md FR-ATT-6, BR-21. |
| Leave / sick / annual | Approved leave value is that day's roster hours × personal hourly rate × configured tier. No cohort-matched Sick row or approved leave dates/balance/tier; May values are 0. | docs/requirements.md BR-10a/b; FR-PAY-2/15; Sick sheet cross-check. |
| General allowance | D × dates with positive basic hours ÷31. Exact decimal division; no intermediate rounding. BB/BC, if later supplied, are unprorated. BA29/BA31/BA38 are source exceptions; see SI-003 and owner rulings. | docs/requirements.md BR-11; SALARY BA; corpus allowance ÷31. |
| Social security | Daily/hourly default: at least 16 distinct attended dates per person/month; sum across contracts and charge once/person. Manual list is O02/O04/O06 at 290 ×7.5%=21.75. | docs/requirements.md BR-9a–9d; corpus; SALARY BK; G-50/G-59. |
| Advances | Only SALARY BL current and BM older posted repayment reduce payroll net. BQ is remaining-balance evidence. The company ledger amount is not a period installment without a voucher/period key. | docs/requirements.md BR-12; SALARY BL/BM/BQ; `سلف`; G-49/G-59. |
| Other deductions and salary differences | خصومات has only a header; BN=0. BE signed differences are blank/0 for all 12 rows. | SALARY BE/BN; `خصومات!A1:C1`. |
| Tax and net | Tax 0 under labelled G-28 workaround. Net = gross − SS − posted advances − other deductions − tax. Truncate BU toward zero to 2 decimals; evaluate INV-12 net at the person total. | G-28 / DD-5; docs/requirements.md BR-12/13; PROMPT lesson 23. |

## May 2026 public holidays

The Central Bank of Jordan 2026 holiday list names Labour Day on May 1, Independence Day on May 25 and Eid al-Adha from May 26 for five days; the Prime Ministry notice confirms the Eid break runs May 26–30. [CBJ 2026 holidays](https://www.cbj.gov.jo/ebv4.0/root_storage/en/eb_list_page/banks_holidays_2026.pdf), [Prime Ministry Eid/Independence notice](https://www.pm.gov.jo/AR//NewsDetails/am0751).

The workbook uses KK, not a PH pattern, and has no PH classification/pay for these dates. Positive attendance exists on the holidays. Requirements §4.4 says daily-wage patterns are never marked PH; G-64 records the existing site-calendar overlay problem on another Cementra May daily-wage run. This oracle expects no PH line and a 31-day KK allowance denominator.

## Inputs still needed from the client/owner

- Confirm registered legal entity, work site/work-package and canonical department/title values.
- Confirm all hire/end dates; especially the pre-May hire date needed before E-9 for O02/O04/O06.
- Confirm SS enrolment and registered wage for O01/O05/O09/O10, each with 16+ attended dates; confirm O02/O04/O06's manual 290 JOD wage.
- Confirm voucher, grant date, due installment and person key for ledger rows 19, 75, 96, 114, 153, 160, 163 and 164; confirm BL/BM/BQ current-vs-old schedule.
- Confirm the three allowance values BA29, BA31 and BA38 against BR-11's 31-day rule.
- Attach approval for the 402 OT hours; confirm the G-28 tax workaround before production setup.
- Keep KK daily-wage patterns free of PH overlays as required by §4.4; watch the G-64 configuration issue.
- No sale rate, invoice or PO was supplied; billing remains out of scope.
