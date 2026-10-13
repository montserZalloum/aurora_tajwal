# JPMC & Shadeeh — July 2026 setup inputs

## Client, legal entity and sites

- Client/project label: `JPMC & Shadeeh` (`JPMC` and `Shadeeh` are the two site labels used for this setup).
- Customer legal-name field in the workbook: `شركة مناجم الفوسفات الأردنية(JPMC)` in `SALARY!BX28:BX54`. The workbook does not supply a separate English legal-name field.
- Tajwal is the manpower supplier; the requirements identify it as International Tejwal for Investment. `SALARY!BX` names the customer company, not the supplier.
- The workbook's site source is `Roster!C3:C30`: raw `الأبيض` and `الشيدية`. Normalizing `الأبيض → JPMC` and `الشيدية → Shadeeh` is a setup convention; those English labels are not in the workbook.
- Site memberships from the mapped Roster rows: JPMC-only J01, J03, J04, J10, J14, J17, J18, J25, J27 (9); Shadeeh-only J02, J05, J07, J08, J09, J13, J20, J22, J23, J24, J26 (11); dual JPMC + Shadeeh J15, J21 (2); site not stated for J06, J11, J12, J16, J19 (5). Resolve the five missing assignments and the dual-site work allocation with the client.

## Departments and titles

- All 27 SALARY rows have raw department `Belt JPMC` in `SALARY!AS28:AS54`; normalized value is `Belt JPMC` (trim whitespace only).
- `SALARY!AT28:AT54` contains raw work-type value `صيانة القشاط` for all rows. Keep it as the source work type; do not translate it into a job title.
- Raw Roster job titles from `Roster!D3:D30`: `عامل`, `فني اقشطه`, `امين مستودع`, `مشرف سلامه`, `مهندس مقوقع`. Use the per-person rows below; no title is supplied for aliases without a Roster row.
- Roster reconciliation: 28 populated rows; 24 rows mapped to 22 salary aliases; four Roster-only ghost rows (8, 13, 18, 21); five SALARY aliases have no Roster row; J15 and J21 each have two site rows. J02/Roster 3 and J07/Roster 9 disagree with the SALARY pattern and need a schedule-authority decision.

## Pay rules by attendance type

Rules below are the complete setup candidates for these two cohorts. The pattern block is monthly/client scoped; the same pattern letter must not be reused for another site or month without remapping it.

| Rule | شهري (`monthly`, 9 people) | يوميات (`daily-wage`, 18 people) | Source |
|---|---|---|---|
| Pay model / rate unit | `C` is monthly JOD salary. July basic and premium hourly basis is `C ÷ (8 × 31)`; monthly formula is rate × (basic + paid weekly rest + holiday allowance). | Fixed site rate `14 JOD / 8 roster hours` = `1.75 JOD/basic hour`; `SALARY!C=290` is a reference value, not the daily pay rate. J04 has a separate workbook override in AV. | Corpus `07-jpmc-shadeeh.py`; requirements §4.6; BR-3 |
| Work/OT threshold | Pattern roster hours define basic; `min(actual, roster)` is basic and workday excess is OT. Authorized OT uses 1.25 × the monthly hourly basis. | Same BR-1 roster threshold; authorized workday excess is flat `1 JOD/hour`. | BR-1, BR-2, FR-ATT-6; corpus unit |
| Rest-day work | Work on a rest date is paid at 1.5 × the monthly hourly basis when authorized. | Flat `1 JOD/hour`; no monthly paid-rest entitlement. | BR-2; corpus unit |
| Paid weekly rest | Monthly-only. BR-6a candidate is `(8 × calendar days − roster hours) × completion ratio`; default ratio is weighted worked roster days / available roster days in Saturday–Thursday weeks. | None. | BR-6 / BR-6a; corpus unit |
| Nominal day / month | 8 h/day; July calendar denominator is 31 days, so 248 nominal hours. | 8 h/day; fixed daily rate is 14 JOD. | Corpus unit; July workbook pattern rows |
| Public-holiday pay | 8 paid hours per PH day at 1× for a continuous eligible monthly employee; worked PH hours are priced at 1.5×. No July PH marker/hours exist. | Daily-wage patterns do not carry a PH marker; no PH allowance. | BR-2, BR-8; corpus unit |
| Leave pay / denominator | BR-10b: approved leave-day roster hours × own basic hourly rate × configured tier; monthly hourly basis is `C/248` (`8×31`). The workbook legacy BI formula divides by 3 as well as the hourly denominator. | BR-10b uses fixed-site hourly basis `14/8`; there is no `/3` factor in the written rule. The workbook's BI formula still uses `C/(8×31×3)`; J05 overrides the day denominator to `8×30=240` in `BI32`. J05 has 72 annual leave hours; approval, dates, tier and available balance are not supplied. | Workbook `SALARY!BG28:BI54`; corpus unit leave `÷3` note; BR-10a / BR-10b |
| Social security | Default monthly coverage regardless of days, except a first month requires 16+ attendance days. Employee rate 7.5% of the registered wage. | Default coverage at 16+ attendance days in a calendar month; employee rate 7.5% of registered wage. | BR-9 / BR-9a / BR-9d |
| Advances / tax / rounding | Only posted voucher-keyed repayments reduce balances. Income tax is out of scope. No intermediate rounding; bank amount truncates toward zero at 2 decimals. | Same. | BR-12, BR-13, G-28 |

Written-rule SS eligibility is not the workbook `COUNT` test. The task/corpus overview says nine BK formulas were deleted; the cell-level verification report and current workbook show 12 blank formula cells (`SALARY!BK34`, `BK37`, `BK39:BK41`, `BK43`, `BK45:BK46`, `BK49:BK52`) plus manual `BK54=45`. I follow those cell-level findings because the cached workbook has no formula in those 12 cells; the overview comment at `tools/corpus/units/07-jpmc-shadeeh.py:451` understates the count. The workbook has contribution amounts in reference-table F and SALARY BK; neither is an explicit registered-wage or enrollment field. Treat default eligibility as a configuration candidate and request each person's actual enrollment and registered wage.

The corpus labels the observed leave convention `÷3`; the workbook formula is `leave_hours/(8×31)×C/3`, except J05's `SALARY!BI32 = BH32/(8×30)×C32/3` (denominator 240). That legacy formula is preserved as the workbook value. The system candidate follows BR-10b's leave-day roster hours × the employee's basic hourly rate × tier, without an extra `/3`; for J05, 72 hours at the daily fixed-site rate gives 126 JOD only if the request is approved and payable at 100% tier.

From the July grid, all 18 daily-wage employees reach 16 attendance days; monthly J02, J07–J10, J20 and J21 also reach 16. Monthly J14 (10 attendance days) and J27 (14) need actual hire dates to apply BR-9a's first-month exception; attendance dates do not prove a hire date.

## Employee setup register

Rate and allowance values below are workbook source values. `D` is general allowance input, `BA` is the workbook-prorated result, `BB` personal allowance, `BC` bonus. SS fields show reference-table contribution F and SALARY deduction BK; registered wage/enrollment are not explicit. Cell references are listed per row.

| Alias | Name | Site (raw → normalized) | Job title (`Roster!D`) | Pay type / pattern | Rate / unit | Allowances: D / BA / BB / BC | SS: reference F / SALARY BK; registered wage/enrollment | Source cells |
|---|---|---|---|---|---|---|---|---|
| J01 | احمد اكرم محمد عبداللطيف | الأبيض → JPMC | عامل | يوميات / K | 14 JOD / 8 h (fixed site rate); C=290 reference value | 0 / 0 / — / — | F=— (no reference match); BK=21.75 (BK28); registered wage/enrollment not stated | SALARY!C28, D28, BA28, BB28, BC28, BK28, Roster!C6/D6 |
| J02 | احمد حسن موسى العلي | الشيدية → Shadeeh | فني اقشطه | شهري / M | 600 JOD/month | 100 / 100 / — / — | F=45 (F92); BK=45 (BK29); registered wage/enrollment not stated | SALARY!C29, D29, BA29, BB29, BC29, BK29, SALARY!F92, Roster!C3/D3 |
| J03 | احمد سالم عوض القطاونه | الأبيض → JPMC | عامل | يوميات / K | 14 JOD / 8 h (fixed site rate); C=290 reference value | 50 / 40.32258064516129 / — / — | F=21.75 (F93); BK=21.75 (BK30); registered wage/enrollment not stated | SALARY!C30, D30, BA30, BB30, BC30, BK30, SALARY!F93, Roster!C4/D4 |
| J04 | احمد غنيمه السيد احمد | الأبيض → JPMC | عامل | يوميات / K | 14 JOD / 8 h (fixed site rate); C=290 reference value | 0 / 0 / — / — | F=— (F94); BK=21.75 (BK31); registered wage/enrollment not stated | SALARY!C31, D31, BA31, BB31, BC31, BK31, SALARY!F94, Roster!C5/D5 |
| J05 | اكرم خليل الطوره | الشيدية → Shadeeh | عامل | يوميات / K | 14 JOD / 8 h (fixed site rate); C=290 reference value | 0 / 0 / — / — | F=21.75 (F95); BK=21.75 (BK32); registered wage/enrollment not stated | SALARY!C32, D32, BA32, BB32, BC32, BK32, SALARY!F95, Roster!C7/D7 |
| J06 | بشار ياسر ابراهيم الجيزاوي | not stated | not stated | يوميات / K | 14 JOD / 8 h (fixed site rate); C=290 reference value | 0 / 0 / — / — | F=21.75 (F96); BK=21.75 (BK33); registered wage/enrollment not stated | SALARY!C33, D33, BA33, BB33, BC33, BK33, SALARY!F96 |
| J07 | خالد ابراهيم مصطفى الداوديه | الشيدية → Shadeeh | فني اقشطه | شهري / M3 | 600 JOD/month | 100 / 74.07407407407408 / — / — | F=— (F97); BK=— (BK34); registered wage/enrollment not stated | SALARY!C34, D34, BA34, BB34, BC34, BK34, SALARY!F97, Roster!C9/D9 |
| J08 | خالد عبدالعزيز الجنيدي | الشيدية → Shadeeh | فني اقشطه | شهري / M4 | 710 JOD/month | 284 / 284 / — / — | F=53.25 (F98); BK=53.25 (BK35); registered wage/enrollment not stated | SALARY!C35, D35, BA35, BB35, BC35, BK35, SALARY!F98, Roster!C10/D10 |
| J09 | خميس ممدوح عبدالسميع عبدالعزيز | الشيدية → Shadeeh | فني اقشطه | شهري / M5 | 700 JOD/month | 200 / 200 / — / — | F=52.5 (F99); BK=52.5 (BK36); registered wage/enrollment not stated | SALARY!C36, D36, BA36, BB36, BC36, BK36, SALARY!F99, Roster!C11/D11 |
| J10 | رأفت خليل موسى الطراونه | الأبيض → JPMC | فني اقشطه | شهري / M2 | 600 JOD/month | 100 / 85.18518518518519 / — / — | F=— (F100); BK=— (BK37); registered wage/enrollment not stated | SALARY!C37, D37, BA37, BB37, BC37, BK37, SALARY!F100, Roster!C12/D12 |
| J11 | سهل غسان محمد الذنيبات | not stated | not stated | يوميات / K | 14 JOD / 8 h (fixed site rate); C=290 reference value | 0 / 0 / — / — | F=21.75 (F101); BK=21.75 (BK38); registered wage/enrollment not stated | SALARY!C38, D38, BA38, BB38, BC38, BK38, SALARY!F101 |
| J12 | صالح لملوم صالح | not stated | not stated | يوميات / K | 14 JOD / 8 h (fixed site rate); C=290 reference value | 0 / 0 / — / — | F=— (F102); BK=— (BK39); registered wage/enrollment not stated | SALARY!C39, D39, BA39, BB39, BC39, BK39, SALARY!F102 |
| J13 | طارق حسين عزت كامل | الشيدية → Shadeeh | عامل | يوميات / K | 14 JOD / 8 h (fixed site rate); C=290 reference value | 0 / 0 / — / — | F=— (F103); BK=— (BK40); registered wage/enrollment not stated | SALARY!C40, D40, BA40, BB40, BC40, BK40, SALARY!F103, Roster!C14/D14 |
| J14 | طايل عواد سالم الدليمان الهقيش | الأبيض → JPMC | امين مستودع | شهري / M1 | 400 JOD/month | 100 / 45.45454545454545 / — / — | F=30 (F104); BK=— (BK41); registered wage/enrollment not stated | SALARY!C41, D41, BA41, BB41, BC41, BK41, SALARY!F104, Roster!C15/D15 |
| J15 | عبدالله حمد سالم المراعيه | الأبيض → JPMC; الشيدية → Shadeeh | عامل | يوميات / K | 14 JOD / 8 h (fixed site rate); C=290 reference value | 0 / 0 / — / — | F=21.75 (F105); BK=21.75 (BK42); registered wage/enrollment not stated | SALARY!C42, D42, BA42, BB42, BC42, BK42, SALARY!F105, Roster!C16/D16, Roster!C17/D17 |
| J16 | عطية جمعة عبدالمجيد بريك | not stated | not stated | يوميات / K | 14 JOD / 8 h (fixed site rate); C=290 reference value | 0 / 0 / — / — | F=— (F106); BK=— (BK43); registered wage/enrollment not stated | SALARY!C43, D43, BA43, BB43, BC43, BK43, SALARY!F106 |
| J17 | علاء جاد الرب محمد عبدالرزاق | الأبيض → JPMC | عامل | يوميات / K | 14 JOD / 8 h (fixed site rate); C=290 reference value | 0 / 0 / — / — | F=21.75 (F107); BK=21.75 (BK44); registered wage/enrollment not stated | SALARY!C44, D44, BA44, BB44, BC44, BK44, SALARY!F107, Roster!C20/D20 |
| J18 | علاء محمد احمد الشريف | الأبيض → JPMC | عامل | يوميات / K | 14 JOD / 8 h (fixed site rate); C=290 reference value | 0 / 0 / — / — | F=— (F108); BK=— (BK45); registered wage/enrollment not stated | SALARY!C45, D45, BA45, BB45, BC45, BK45, SALARY!F108, Roster!C19/D19 |
| J19 | عماد محمد ابراهيم | not stated | not stated | يوميات / K | 14 JOD / 8 h (fixed site rate); C=290 reference value | 0 / 0 / — / — | F=— (F109); BK=— (BK46); registered wage/enrollment not stated | SALARY!C46, D46, BA46, BB46, BC46, BK46, SALARY!F109 |
| J20 | عمر محمد كمال المدادحة | الشيدية → Shadeeh | مشرف سلامه | شهري / M1 | 400 JOD/month | 0 / 0 / — / — | F=30 (F111); BK=30 (BK47); registered wage/enrollment not stated | SALARY!C47, D47, BA47, BB47, BC47, BK47, SALARY!F111, Roster!C22/D22 |
| J21 | قصي جمال محمد الشوامره | الأبيض → JPMC; الشيدية → Shadeeh | مهندس مقوقع | شهري / M1 | 600 JOD/month | 200 / 181.8181818181818 / 250 / — | F=45 (F112); BK=45 (BK48); registered wage/enrollment not stated | SALARY!C48, D48, BA48, BB48, BC48, BK48, SALARY!F112, Roster!C23/D23, Roster!C24/D24 |
| J22 | محمد السيد ابوغنيمه | الشيدية → Shadeeh | عامل | يوميات / K | 14 JOD / 8 h (fixed site rate); C=290 reference value | 0 / 0 / — / — | F=— (F113); BK=— (BK49); registered wage/enrollment not stated | SALARY!C49, D49, BA49, BB49, BC49, BK49, SALARY!F113, Roster!C25/D25 |
| J23 | محمد هلال عنتر سلوس | الشيدية → Shadeeh | عامل | يوميات / K | 14 JOD / 8 h (fixed site rate); C=290 reference value | 0 / 0 / — / — | F=— (F114); BK=— (BK50); registered wage/enrollment not stated | SALARY!C50, D50, BA50, BB50, BC50, BK50, SALARY!F114, Roster!C26/D26 |
| J24 | محمود حسين حسن نصر | الشيدية → Shadeeh | عامل | يوميات / K | 14 JOD / 8 h (fixed site rate); C=290 reference value | 0 / 0 / — / — | F=— (F115); BK=— (BK51); registered wage/enrollment not stated | SALARY!C51, D51, BA51, BB51, BC51, BK51, SALARY!F115, Roster!C27/D27 |
| J25 | محمود رضا رجب | الأبيض → JPMC | عامل | يوميات / K | 14 JOD / 8 h (fixed site rate); C=290 reference value | 0 / 0 / — / — | F=— (F116); BK=— (BK52); registered wage/enrollment not stated | SALARY!C52, D52, BA52, BB52, BC52, BK52, SALARY!F116, Roster!C28/D28 |
| J26 | مهند احمد محمد الوحواح | الشيدية → Shadeeh | عامل | يوميات / K | 14 JOD / 8 h (fixed site rate); C=290 reference value | 0 / 0 / — / — | F=21.75 (F117); BK=21.75 (BK53); registered wage/enrollment not stated | SALARY!C53, D53, BA53, BB53, BC53, BK53, SALARY!F117, Roster!C29/D29 |
| J27 | نديم نسيم جريان العبادي | الأبيض → JPMC | فني اقشطه | شهري / M3 | 600 JOD/month | 100 / 51.85185185185185 / — / — | F=45 (F118); BK=45 (BK54); registered wage/enrollment not stated | SALARY!C54, D54, BA54, BB54, BC54, BK54, SALARY!F118, Roster!C30/D30 |

## Patterns and date inputs

Pattern assignments and exact work/rest dates are in [`../punches/README.md`](../punches/README.md). All patterns use 8-hour workdays: K 31/248, M 26/208, M1 22/176, M2–M5 27/216.

Positive attendance begins or ends inside July for J01 (2–31), J05 (1–30), J10 (1–30), J11 (1–30), J14 (1–15), J20 (1–28), J21 (1–29), and J27 (1–30). These are attendance bounds only. Request effective hire/end dates; do not infer them from first/last punches. Those dates affect first-month SS and monthly rest-pay calculations.

## Advances, SS and client evidence

- SALARY current advance BL is nonzero for J02 (50), J03 (50), J05 (175), J06 (100), J11 (100), J14 (200), J15 (70), and J26 (50). Old advance BM is nonzero for J09 (200) and J17 (200). Values are SALARY deductions/entries, not proof of posted repayments.
- Employee-number joins to `سلف!A:C` match J11 and J14. J02, J03, J05, J06, J15 and J26 have nonzero SALARY BL but no employee-number match in `سلف`. Obtain the supporting vouchers, posted repayment dates and opening balances. For E-9, enter a confirmed pre-July hire date for each advance-bearing employee; FR-MIG-2 also requires the actual hire date for end-of-service. Do not infer it from the first attendance day.
- No registered wage or explicit SS enrollment flag is supplied. Reference-table F is a contribution amount. Confirm enrollment and registered wage per person; do not use `SALARY!C` or the workbook's COUNT>16 output as the registered wage.
- The workbook has no July public-holiday marker. The official 2026 Amman Stock Exchange holiday calendar lists national/religious holiday closures in June and August, with none in July: [official ASE holiday calendar](https://exchange.jo/en/Corporate-Profile/About-Us/Official-Holiday). The workbook corroborates no PH hours in `SALARY!F:AJ` and `الدوام!EF:FK`.

## Billing evidence

Billing is **not established** by this workbook. It contains no sale rate, invoice, purchase order or billable-status evidence. Obtain the JPMC/Shadeeh contract, site sale rates and billable/non-billable rules before configuring invoice values; do not copy worker pay rates into sale rates.
