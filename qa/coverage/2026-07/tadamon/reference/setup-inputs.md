# Tadamon July 2026 — UI setup inputs

Source workbook: `docs/files-sent-from-them/Tadamon_Salary 7 2026.xlsx`. The `source.md` estimate reconciles to **36 people** (SALARY rows 27–62).

## Client, legal name, sites

- **Client label:** `Tadamon` is the workstream/workbook label. The workbook does not contain a separate client-name field.
- **Company/legal-name candidate:** all 36 SALARY BX cells say `شركة مناجم الفوسفات الأردنية`. Confirm whether this is the employer/legal entity, the customer, or both before creating the client record.
- **Employee identifier:** SALARY A is an employee number; the workbook has no separate job-number field. Number 9 is duplicated for T06 and T27.
- **Site:** no site identifier is present in SALARY or SITE. SITE is a separate 34-row roster snapshot and its column D, headed `بدل`, contains job-title text. It is not a site or allowance field. Ask the client/UI lane for the actual site name and each person’s site assignment.
- **Department:** normalize to `تضامن`. Raw value in SALARY AS is `تضامن ` with a trailing space on all 36 rows (SI-003). SALARY AU `نوع الدوام` is blank on all rows (SI-002); do not fill attendance type from this column.
- **Attendance-type setup convention:** the existing hand-reviewed Tadamon unit maps T/TT/A/BB to `شهري` because AU is blank (`tools/corpus/units/07-tadamon.py`, `_templates.attendance_type_mapping`). This is a convention from prior reference work, not a workbook value; keep AU blank in source evidence and confirm it against the client contract.
- **Job titles:** SALARY D contains the employee’s job title despite the header `بدل`. Preserve each title from the employee table. Trailing-space raw values: T19 `صيانة `, T25 `مشغل وجن درل `, T31 `طاهي `, T35 `سائق دنبر ` (SI-005–SI-008). Normalize for setup after retaining these raw values in the case evidence.

## Pay, work and statutory inputs

- **Pay model:** `all_or_prorate` (derived from PD-432 and the observed SALARY AV formula). SALARY C is a monthly JOD salary. Per-person rate denominator is the pattern’s required monthly hours in SALARY AL; no separate hourly rate is stored. The exact hourly basis is `C / AL`, without intermediate rounding.
- **Patterns:** T = 260 h (26 × 10 h; Fridays off), TT = 310 h (31 × 10 h; all dates rostered), BB = 210 h (21 × 10 h; work 2026-07-03–2026-07-07, 2026-07-10–2026-07-14, 2026-07-17–2026-07-21, 2026-07-24–2026-07-28, and 2026-07-31). One employee uses BB. An `A` template exists at 300 h but has no July assignee.
- **Shift to create:** map T, TT and BB to the shared `TAD-10H` day shift, 06:00–16:00, 00:00 break. This is a synthetic clock convention because the workbook has no In/Out times. See [`../punches/README.md`](../punches/README.md).
- **Rest / Friday:** T has Friday rest; TT works all July dates; BB follows its 5-on/2-off template. Friday!AU is zero for all employees. BR-6/BR-6a weekly rest pay is monthly-staff-only; AU is blank and T18’s BB candidate is 38 h, so confirm employment type and rest-pay policy.
- **Overtime:** FR-ATT-6 requires approved hours; default multiplier is 1.25. BR-3 uses the same hourly denominator as basic pay. No person has roster excess; four AN/AW amounts are manual JOD values with no OT-hour or authorization evidence (T02 25, T20 25, T26 87, T28 25). Confirm their meaning before setup.
- **Public holidays:** none in July 2026 per the [Amman Stock Exchange official-holidays list](https://www.exchange.jo/ar/nbdht-n-albwrst/mn-nhn/alutl-alrsmyt). No holiday work is recorded.
- **Social security:** written default is employee 7.5% / employer 14.25% on the registered insurance wage (BR-9); keep the workbook BJ value only where present. Nine rows have BJ populated; 26 threshold-qualified rows have BJ blank and BK=0. Four rows T33–T36 use an 8-day workbook threshold; other rows use 14. Ask for missing registered wages and confirm coverage type; never copy monthly salary into BJ.
- **Allowances:** `البدلات!AL` is blank for all 36; SALARY BA=0, BB blank and BC=0 for all. No site allowance rate is evidenced. The K-202 check is in [`cases.md`](cases.md).
- **Leave:** Annual and Sick sheets have 36 people each. July hours/pay are zero. Workbook sick-pay formula is half-rate; annual-pay BH is calculated but omitted from gross BI. Confirm whether the omission is intentional (OR-05).
- **Advances:** July posted recoveries are T03=50, T07=100, T09=100, T36=250 JOD. Future Aug–Dec schedules total 2,650 JOD and are included in the workbook balance despite not yet being posted (K-028 / OR-04).
- **Payment channel:** 26 cash and 10 bank. The setup table records only the normalized channel; it omits bank names, IBAN, and SWIFT.
- **Tax:** income tax is out of scope under G-28; no tax line is present in SALARY.

## Employee setup table

`Model / rate unit` is the same for every person: `all_or_prorate`; monthly salary in JOD; effective hourly basis = salary / required pattern hours. `SS BJ/BK` gives registered base / workbook employee deduction (`—` means BJ blank). `Allowances BA/BB/BC` gives general / personal / total JOD as recorded. Payment channel is normalized to cash or bank.

| Alias | Name | Employee no. (A) | Job title | Pay model | Rate | Required h | SS base / deduction JOD | Allowances BA/BB/BC JOD | Channel |
|---|---|---:|---|---|---:|---:|---:|---|---|
| T01 | احمد ناصر عمار على | 1 | عامل صيانة | all_or_prorate | 350 JOD/month | 310 | — / 0 | 0 / — / 0 | cash |
| T02 | اسعد معمر شوقي صالح | 2 | كهربائي وميكانيك | all_or_prorate | 600 JOD/month | 260 | — / 0 | 0 / — / 0 | cash |
| T03 | بشير خلف الحربي | 4 | سائق لودر | all_or_prorate | 600 JOD/month | 260 | — / 0 | 0 / — / 0 | cash |
| T04 | جابر عبد الحفيظ عبد القادر | 5 | سائق دنبر | all_or_prorate | 500 JOD/month | 310 | — / 0 | 0 / — / 0 | cash |
| T05 | جبران ناجي حسين الديفاني | 6 | سائق دنبر | all_or_prorate | 450 JOD/month | 310 | — / 0 | 0 / — / 0 | cash |
| T06 | جمعه عبدالحميد حسن سالم | 9 | مشغل وقن | all_or_prorate | 650 JOD/month | 310 | — / 0 | 0 / — / 0 | cash |
| T07 | خلدون عبد الرحمن قاسم | 11 | مراقب | all_or_prorate | 600 JOD/month | 260 | — / 0 | 0 / — / 0 | cash |
| T08 | رجب عبد الحميد سليمان | 12 | سائق حفارة | all_or_prorate | 600 JOD/month | 310 | — / 0 | 0 / — / 0 | cash |
| T09 | رواد بلال حسن أبو ثابت | 13 | إداري | all_or_prorate | 650 JOD/month | 260 | 300 / 22.5 | 0 / — / 0 | bank |
| T10 | سعد حمد جريذي العمامره | 14 | مشحم | all_or_prorate | 350 JOD/month | 260 | 290 / 21.75 | 0 / — / 0 | bank |
| T11 | سعد يحيى محمد علي | 15 | سائق دنبر | all_or_prorate | 450 JOD/month | 310 | — / 0 | 0 / — / 0 | cash |
| T12 | عبدالرحمن فايز الطراونة | 16 | كهربائي | all_or_prorate | 450 JOD/month | 260 | 290 / 21.75 | 0 / — / 0 | bank |
| T13 | عزمي نزلاوي | 17 | مشغل غربال | all_or_prorate | 650 JOD/month | 310 | — / 0 | 0 / — / 0 | cash |
| T14 | علي راجح محسن | 18 | سائق دنبر | all_or_prorate | 450 JOD/month | 310 | — / 0 | 0 / — / 0 | cash |
| T15 | رمضان محمد الكردي | 20 | عامل | all_or_prorate | 400 JOD/month | 310 | — / 0 | 0 / — / 0 | cash |
| T16 | عماد رياض يحيى | 21 | سائق دنبر | all_or_prorate | 500 JOD/month | 310 | — / 0 | 0 / — / 0 | cash |
| T17 | عمار محمد حميد | 22 | سائق دنبر | all_or_prorate | 450 JOD/month | 310 | — / 0 | 0 / — / 0 | cash |
| T18 | عودة يوسف الذنيبات | 23 | خبير تفجير | all_or_prorate | 550 JOD/month | 210 | — / 0 | 0 / — / 0 | bank |
| T19 | فايز سلامة على الملطعه | 24 | صيانة | all_or_prorate | 600 JOD/month | 260 | 350 / 26.25 | 0 / — / 0 | bank |
| T20 | قاسم صالح العر | 25 | سائق دنبر | all_or_prorate | 450 JOD/month | 310 | — / 0 | 0 / — / 0 | cash |
| T21 | قصي محمد عبد الله علي | 26 | سائق دنبر | all_or_prorate | 450 JOD/month | 310 | — / 0 | 0 / — / 0 | cash |
| T22 | كريم عبد الكريم أبو عرار | 27 | سائق دنبر | all_or_prorate | 450 JOD/month | 260 | 300 / 22.5 | 0 / — / 0 | bank |
| T23 | مبروك علي الفقيه | 28 | سائق دنبر | all_or_prorate | 450 JOD/month | 310 | — / 0 | 0 / — / 0 | cash |
| T24 | محمد توفيق سالم السويطي | 29 | مساح | all_or_prorate | 1300 JOD/month | 260 | 1000 / 75 | 0 / — / 0 | bank |
| T25 | محمد سالم خليل جودالحق | 30 | مشغل وجن درل | all_or_prorate | 650 JOD/month | 260 | 500 / 37.5 | 0 / — / 0 | bank |
| T26 | محمد على حسن على | 31 | مشحم | all_or_prorate | 400 JOD/month | 310 | — / 0 | 0 / — / 0 | cash |
| T27 | محمد محمود احمد الشلبي | 9 | حارس | all_or_prorate | 350 JOD/month | 260 | 350 / 26.25 | 0 / — / 0 | bank |
| T28 | منصور يحيى صالح العبدي | 34 | سائق بلدوزر | all_or_prorate | 600 JOD/month | 310 | — / 0 | 0 / — / 0 | cash |
| T29 | معتز محمد حسين الكوز | 35 | مراقب | all_or_prorate | 900 JOD/month | 260 | 1000 / 75 | 0 / — / 0 | bank |
| T30 | نصير حسين هادي | 37 | سائق دنبر | all_or_prorate | 450 JOD/month | 310 | — / 0 | 0 / — / 0 | cash |
| T31 | أسامة عبدالله القيسي | 38 | طاهي | all_or_prorate | 400 JOD/month | 260 | — / 0 | 0 / — / 0 | cash |
| T32 | حسام جمال هاشم سليمان | 39 | سائق بلدوزر | all_or_prorate | 600 JOD/month | 310 | — / 0 | 0 / — / 0 | cash |
| T33 | احمد حسن حسن خليفه | 40 | سائق لودر | all_or_prorate | 600 JOD/month | 310 | — / 0 | 0 / — / 0 | cash |
| T34 | محمد مقبل امين | 41 | سائق حفارة | all_or_prorate | 600 JOD/month | 310 | — / 0 | 0 / — / 0 | cash |
| T35 | صفوان معمر شوقي | 46 | سائق دنبر | all_or_prorate | 450 JOD/month | 310 | — / 0 | 0 / — / 0 | cash |
| T36 | عبد الكريم سلامة مرعي الشلوح | 48 | مندوب | all_or_prorate | 1000 JOD/month | 260 | — / 0 | 0 / — / 0 | cash |

## Hire-date and identity inputs

Workbook attendance is not a hire-date source. TT employees T01, T04–T06, T08, T11, T14–T17, T20–T21, T23, T26, T28, T30, T32–T35 show positive hours from 2026-07-01–2026-07-31. T-pattern employees T02, T03, T07, T09, T10, T12, T19, T22, T24, T25, T27, T29, T31, T36 show positive hours 2026-07-01–2026-07-30 because 2026-07-31 is Friday rest. T18 follows the BB cycle with rostered work 2026-07-03–2026-07-31 because 2026-07-01–2026-07-02 are roster rest. T13 has no positive hours despite its 2026-07-01–2026-07-31 TT roster. These first/last workbook days are not proof of hire or termination; ask the client to confirm actual dates for each listed exception before creating employment dates.

SITE name annotations, retained as raw text and not parsed as dates: T08 `\ 10-6-2026`; T10 `يوجد بصمه`; T12 `يوجد بصمه`; T26 `يوجد بصمه`; T32 `\4-5-2026`; T33 `\1-5-2026`; T34 `\1-5-2026`; T35 `\26-6-2026`. T13 and T36 are absent from SITE. T06 and T27 share SALARY employee number 9; request a unique stable employee/job number.

## Client confirmations needed

1. Confirm client name, employer/legal entity, actual site name and per-person site assignment.
2. Confirm which roster is authoritative for the 15 SALARY/SITE disagreements and provide SITE entries for T13/T36.
3. Supply employee attendance type, registered SS wages, hire/termination dates and stable unique employee numbers.
4. Explain four manual OT amounts; confirm BB rest-pay eligibility/completion policy and whether BH annual pay should enter gross.
5. Confirm advance installments already collected before July; future scheduled repayments must not reduce current balance.
6. Confirm whether the client is billed. The docs include general billing rules, but no Tadamon sale rate, price list, invoice, or invoice amount is evidenced in this workbook or client-specific docs/verification artifacts; the payroll source alone does not establish billability.
