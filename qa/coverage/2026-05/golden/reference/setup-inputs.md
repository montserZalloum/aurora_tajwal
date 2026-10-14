# Golden May 2026 — setup inputs for the UI lane

## Client and scope

- Workbook/client text: **شركة المثلث الذهبي**. `SALARY!AS27:AS40` is headed «القسم» but repeats the company name for every person. There is no evidence this is the same legal entity as Cementra, Cementra Other or GAS; set it up as a separate test client until registration proves otherwise. The workbook text is not proof of the formal legal name.
- Site name, site count, site code, address and client representative are absent. Use one clearly provisional test site, `موقع المثلث الذهبي — غير مسمى`, and request the real site data.
- Department raw value for all 14 people: `شركة المثلث الذهبي` (AS). It is a company value, not a trustworthy department. For the import fixture only, normalize to `عام`; keep the raw value in this reference and ask the client for the actual department. Do not use `عام` as the permanent department without confirmation.
- Job titles are `SALARY!AT27:AT40` below; D04/D05 contain trailing spaces after `امن بوابة`, normalized for display as `أمن بوابة`; D14 has no job title.
- No sale rate, client invoice, purchase order, or billable hours/rates are present. **Billability is unknown**, not “not billed”; keep billing setup pending client/site contract evidence.
- Raw payment channels are `بنك` for D01–D10 and D14, and `نقدي` for D11–D13. No bank/account should be invented from the workbook's account fields.

## Per-person money inputs

`C` is the source salary/nominal base. `D` is the general allowance input; `BB` is personal allowance; both are blank for every person, and formula outputs BA/BC are 0. BK is current advance (literal 0 for all); BL old advance is blank. The advances sheet is headers-only. “SS cutoff” below is the source formula threshold, not the live statutory rule. The salary difference and manual override columns are retained as separate amounts under PD-430; confirmation of reason/voucher is a client input.

| Alias | Name / raw job | Attendance / pay model | Salary or rate input | D general / BB personal | SS-BK: enrolled / registered wage / source cutoff | Advances: BK current / BL old / ledger | Deductions: ledger / BM salary amount | BD فروقات / manual BI gross | First–last positive workbook attendance | Channel / hire placeholder |
|---|---|---|---:|---|---|---|---|---|---|---|
| D01 | صابرين صلاح إبراهيم السودة / سكرتيرة | شهري, M / monthly | 500 JOD/month | blank / blank | Yes / 500 / 16 days | 0 / blank / none | empty / formula 0 | blank / formula | 2026-05-03–2026-05-31 | بنك / 2026-01-01 |
| D02 | احمد يوسف (محمد رمضان)الجوارنة / مدير تكنولوجيا معلومات ونائب مدير الموقع | شهري, M / monthly | 840 JOD/month | blank / blank | Yes / 840 / 16 days | 0 / blank / none | empty / formula 0 | blank / formula | 2026-05-02–2026-05-24 | بنك / 2026-01-01 |
| D03 | محمد حمد مطر السعادنة / سائق جك | شهري, M / monthly | 960 JOD/month | blank / blank | Yes / 960 / **12 days** | 0 / blank / none | empty / formula 0 | blank / formula | 2026-05-02–2026-05-31 | بنك / 2026-01-01 |
| D04 | غاصب جمعه عبد الغني العبيديين / أمن بوابة | شفتات, S2 / shifts | 430 JOD/month | blank / blank | Yes / 430 / **8 days** | 0 / blank / none | empty / **96.98 manual** | blank / formula | 2026-05-03–2026-05-31 | بنك / 2026-01-01 |
| D05 | محمود جاد اللة بخيت السوالقة / أمن بوابة | شفتات, S1 / shifts | 450 JOD/month | blank / blank | Yes / 450 / **8 days** | 0 / blank / none | empty / formula 0 | **64.17** / formula | 2026-05-01–2026-05-30 | بنك / 2026-01-01 |
| D06 | ابو بكر علي كمال علي / عامل تحميل وتنزيل | شهري, M / monthly | 500 JOD/month | blank / blank | Yes / 500 / 16 days | 0 / blank / none | empty / formula 0 | blank / formula | 2026-05-09–2026-05-31 | بنك / 2026-01-01 |
| D07 | محمود خالد محمود النعانعة / مأمور قبان | شهري, M / monthly | 350 JOD/month | blank / blank | Yes / 350 / 16 days | 0 / blank / none | empty / formula 0 | blank / formula | 2026-05-02–2026-05-31 | بنك / 2026-01-01 |
| D08 | محمد رائد ناهض ياسين / سائق جك | شهري, M / monthly | 475 JOD/month | blank / blank | Yes / 475 / 16 days | 0 / blank / none | empty / formula 0 | **5.19** / formula | 2026-05-02–2026-05-31 | بنك / 2026-01-01 |
| D09 | طراد ياسين موفق عبد ياسين / موظف عمليات | شهري, M / monthly | 450 JOD/month | blank / blank | Yes / 450 / 16 days | 0 / blank / none | empty / formula 0 | **4.92** / formula | 2026-05-02–2026-05-31 | بنك / 2026-01-01 |
| D10 | يوسف زعل حسين أبو نوير / موظف عمليات | شهري, M / monthly | 350 JOD/month | blank / blank | Yes / 350 / **8 days** | 0 / blank / none | empty / formula 0 | blank / formula | 2026-05-02–2026-05-31 | بنك / 2026-01-01 |
| D11 | احمد حمدي عبد السند امين عبد السند / عامل تحميل وتنزيل | يوميات, K / daily_wage | C=450; basic = hours÷12×C÷27 (1.388888… JOD/basic h) | blank / blank | No under SS-BK; BJ formula deleted / 0 / BR-9a daily threshold ≥16 | 0 / blank / none | empty / formula 0 | blank / formula | 2026-05-02–2026-05-31 | نقدي / 2026-01-01 |
| D12 | احمد جمال احمد عبدالكريم / عامل تحميل وتنزيل | يوميات, K / daily_wage | C=450; basic = hours÷12×C÷27 (1.388888… JOD/basic h) | blank / blank | No under SS-BK; BJ formula deleted / 0 / BR-9a daily threshold ≥16 | 0 / blank / none | empty / formula 0 | blank / formula | 2026-05-02–2026-05-31 | نقدي / 2026-01-01 |
| D13 | محمد إبراهيم عبداللطيف إبراهيم / عامل تحميل وتنزيل | يوميات, K / daily_wage | C=450; basic = hours÷12×C÷27 (1.388888… JOD/basic h) | blank / blank | No; BJ formula deleted / 0 / BR-9a daily threshold ≥16 (12 dates, below) | 0 / blank / none | empty / formula 0 | blank / formula | 2026-05-19–2026-05-31 | نقدي / 2026-05-01 |
| D14 | حسن غريب المطري / job blank | شهري, M / monthly | C=500 JOD/month | blank / blank | No; BJ formula deleted / 0 / monthly type normally covered, but no source SS under SS-BK | 0 / blank / none | empty / formula 0 | blank / **274.78 manual gross** | no positive attendance | بنك / 2026-05-01 |

The 16/12/8 source cutoff values appear in SI-025–028. The system's BR-9a default covers established monthly-salaried workers without an attendance threshold; day-threshold is a configurable `ss_policy` template, but these source exceptions are metadata/override candidates unless the client confirms them. D11/D12 have 28 attended dates each and would qualify under the daily-wage ≥16-day rule; SS-BK intentionally leaves them unenrolled because BJ37/BJ38 formulas were deleted. Ask before changing the coverage convention. No amount was inferred from missing cells.

## Leave balances and dated leave to enter

The Annual/SICK grids are per-person and dated. All positive leave rows are on dates with no source attendance. No synthetic dates are needed. The sheets store opening balances as hours; BR-10a stores system balances in days, so CONVENTION LEAVE-BALANCE-UNIT uses opening hours ÷ nominal hours/day (M=8, S1/S2=16, K=12) until the client confirms the opening balance and contract-year anchor.

| Alias | Annual opening balance (AI hours) → source used / closing (AJ hours) | Annual May dates / hours | SICK opening balance (AI hours) → source used / closing (AJ hours) | Sick May dates / hours |
|---|---|---|---|---|
| D01 | 71.2966 → 8 / 63.2966 | 2026-05-02: 8 h | 96 → 0 / 96 | SICK-NONE |
| D02 | 197.33333333333334 → 8 / 189.33333333333334 | 2026-05-31: 8 h | 112 → 0 / 112 | SICK-NONE |
| D03 | 407.33333333333337 → 0 / 407.33333333333337 | ANNUAL-NONE | 112 → 16 / 96 | 2026-05-23: 8 h; 2026-05-24: 8 h |
| D04 | 0 → 0 / 0 | ANNUAL-NONE | 112 → 0 / 112 | SICK-NONE |
| D05 | 0 → 0 / 0 | ANNUAL-NONE | 112 → 0 / 112 | SICK-NONE |
| D06 | blank → 0 / blank | ANNUAL-NONE | 112 → 0 / 112 | SICK-NONE |
| D07 | 59.332899999999995 → 24 / 35.332899999999995 | May 12, 13, 14: 8 h each | 112 → 0 / 112 | SICK-NONE |
| D08 | 113.3329 → 0 / 113.3329 | ANNUAL-NONE | 112 → 0 / 112 | SICK-NONE |
| D09 | 229.3329 → 8 / 221.3329 | 2026-05-06: 8 h | 112 → 0 / 112 | SICK-NONE |
| D10 | 85.3329 → 8 / 77.3329 | 2026-05-06: 8 h | 112 → 24 / 88 | May 16, 23, 24: 8 h each |
| D11 | 113.3329 → 0 / 113.3329 | ANNUAL-NONE | 112 → 0 / 112 | SICK-NONE |
| D12 | 0 → 0 / 0 | ANNUAL-NONE | 112 → 0 / 112 | SICK-NONE |
| D13 | 0 → 0 / 0 | ANNUAL-NONE | 0 → 0 / 0 | SICK-NONE |
| D14 | 0 → 0 / 0 | ANNUAL-NONE | 0 → 0 / 0 | SICK-NONE |

Entry screens: create/inspect Annual and Sick leave types on **A-7**; enter each dated leave request and approval on **P-5**; set opening leave balances, contract-year anchor, hire date, and SS wage/enrolment on **E-9** (E-6 exposes the financial-account view). E-3 carries the contract attendance type/pay amount and effective dates. Leave tier behavior is configured in A-10's `leave_policy`; dates/approvals belong to P-5.

## Pay-rule matrix and A-9/A-10 expressibility

| Attendance type | Pay model and required-hours basis | BR-6a rest / nominal / weekly rest | Holiday allowance, PH work and rest-day work | OT | Leave/sick and allowances | SS threshold | A-10 / A-9 |
|---|---|---|---|---|---|---|---|
| شهري / M (9 rows) | `monthly`; required=168 h (21 non-PH × 8); PH-inclusive roster R=208 h (26 × 8); Basic = C÷248 × folded basic/rest/holiday quantities. | **RULING GOLDEN-M-PATTERN:** six-on/one-off with Friday rest. BR-6a gap `max(0,248−208)=40 h`; completion ratio has 21 available non-PH pattern days, with worked PH dates in its numerator (PD-386). Approved Annual/SICK count toward completion (FR-FRI-12). Nominal day=8 h; weekly proration is not used. | **CONVENTION CLIENT-PH-CALENDAR:** May 25–30 only; the five M pattern-work dates 25–28 and 30 contribute 8 h each (40 h) if continuity passes. D02's Annual leave May 31 satisfies the boundary under FR-FRI-12 with zero worked hours; D14 has no attendance or leave and is denied. PH work ×1.5; May 29 is M rest, and its work is rest-day ×1.5. | ×1.25 on C÷248 | Annual/sick use that date's roster hours × C÷248; first sick tier 100%. D general allowance × basic-work days ÷ pattern days; BB personal is not prorated. Both inputs blank here. | BR-9a: established monthly-salaried coverage has no day threshold. CONVENTION SS-BK enrolls D01–D10; D11–D14 have deleted BJ cells and need client confirmation. | A-10 expresses these templates/parameters; A-9 manages version/dry run/activation. G-55's open issue concerns weekly proration, not Golden's monthly mode. |
| شفتات / S1, S2 (2 rows) | `shifts`; basic = hours × C÷required. S1=256 workbook pattern hours; system required=160 after six recognized 16 h PH dates (96 h); May 1 is ordinary. S2=240. | `none`; no paid weekly rest. Nominal shift=16 h. | No unworked-PH allowance. PH work ×1.5; rest work ×1.25. | ×1.25 on C÷system required (PD-383). | Annual/SICK formulas/tier are available, but no dated leave rows; no allowance inputs. | BR-9a treats established shift salary as monthly-salaried; SS-BK enrolls D04/D05, wage C. Workbook cutoffs D04=8, D05=8 remain source metadata only. | A-10 expresses shift model and multipliers; A-9 can dry-run/activate. |
| يوميات / K (3 rows) | `daily_wage`; basic = (basic hours÷12)×(C÷27); K pattern has 27×12=324 h. | `none`; no paid weekly rest. Nominal shift=12 h. | No unworked-PH allowance and K is never PH-marked. PH work has no applicable multiplier. Rest work written rule = plain personal basic hourly rate C÷324; source AY pays a flat 1 JOD/h. | Golden site OT = hours × (290÷248) ×1.25. | Annual/SICK use the daily basic rate if dated leave exists; none does here. D/BB blank. | BR-9a daily-wage default is ≥16 attended dates. D11/D12 (28 days) would qualify, D13 (12) would not; SS-BK leaves all three unenrolled because their source BJ formulas are deleted, pending confirmation. | A-10 expresses daily-wage rate source, nominal day, and OT template; it cannot represent a flat 1 JOD/h rest line exactly (G-54). A-9's daily-wage dry run is missing (G-63). G-64 is the K holiday-overlay risk; K remains unmarked here. |

For all attendance types the written PH multiplier is 1.5 where PH-work is applicable; no work is split across midnight/PH in this month. Leave type parameters live on A-7/A-10 and dated requests on P-5. The first/last attendance dates below are workbook facts, not start/end dates for E-3 contracts.

## Explicit setup conventions

- **CONVENTION SS-BK:** enroll exactly D01–D10, the people with a nonzero employee-SS value in SALARY; use C as each registered wage and 7.5% as the employee share. Their placeholder hire date is 2026-01-01. Preserve D03=12, D04=8, D05=8 and D10=8 days as source thresholds; the other surviving formula thresholds are 16. The system accepts per-person enrolment, registered wage and threshold overrides (FR-EMP-10; PRD §9.2), alongside A-10's `ss_policy` default. BJ37:BJ40 were deleted, so D11–D14 stay unenrolled until confirmed, including D11/D12 who each attended 28 dates.
- **CONVENTION ADV-BL:** a posted BK/BL amount is treated as the May installment at that amount. The `سلف` sheet is headers-only and all salary advance values are blank/zero, so no recovery is entered.
- **CONVENTION TAX-JO2026 (G-28):** apply the repository's static Jordan 2026 annual exemption and progressive bands from `api/db/seed/p5/tax-brackets.ts:29-65`, annualise and divide calculated tax by 12. This remains pending accountant confirmation (DD-5).
- **CONVENTION HIRE-PLACEHOLDER:** use 2026-01-01 for anyone with SS, an advance, or an opening Annual/SICK balance; otherwise use 2026-05-01. D01–D12 use January 1; D13 and D14 use May 1 because their source balances are zero and they have no SS/advance under SS-BK.
- **CONVENTION LEAVE-DATE-SOURCE:** use the dated Annual/SICK grid entries (12 total); do not invent leave dates. If a summary amount had no dates, label it `ANNUAL-NONE` or `SICK-NONE` and do not enter a guessed date. Golden has no such undated positive entry.
- **CONVENTION LEAVE-BALANCE-UNIT:** source opening/closing balances are hours; convert to system days using nominal day hours (M=8, S1/S2=16, K=12) until the client confirms balances and contract-year anchor.
- **CONVENTION MANUAL-OVERRIDES:** retain BD differences, D04 `BM30=96.98`, and D14 `BI40=274.78` as separate explicit lines under PD-430; obtain the reason/voucher from the client. BI40 is a positive earning override.
- **CONVENTION CLIENT-PH-CALENDAR:** use May 25–30 only (May 25 Independence Day; May 26–30 Eid al-Adha). May 1 Labour Day is ordinary in this oracle; ask the client whether to recognize it. Only scheduled work days become PH; rostered rest stays rest, and daily-wage K remains unmarked.
- **RULING GOLDEN-M-PATTERN (PD-66):** M works May 2–7, 9–14, 16–21, 23–28, 30–31; Fridays 1, 8, 15, 22, 29 rest. The workbook's blank May 25–30 band is an Eid rostering override, not a pattern rest. System R=208, required=168.
- **DERIVED HOLIDAY-CONTINUITY-LEAVE:** D02's paid Annual leave on the May 31 scheduled boundary date counts as continuity under FR-FRI-12, without adding worked hours; D14 has no attendance or leave and fails continuity. Seven other M employees have actual attendance on May 31.
- **CONVENTION CLOCKS:** shift starts and zero breaks in [`punches/README.md`](../punches/README.md) are synthetic because the workbook contains hours only. Each positive day is a continuous IN/OUT pair; seconds preserve fractional hours.

## National holidays, punch setup and date edges

**CONVENTION CLIENT-PH-CALENDAR:** use 2026-05-25 through 2026-05-30 (25 Independence Day; 26–30 Eid al-Adha). Ask separately whether this client recognizes **May 1 Labour Day**; it is not PH in this oracle and D05/S1 works it as ordinary time. M's pattern-work PH dates are 25–28 and 30 (40 allowance hours, continuity-dependent); Friday 29 is rest. D05/S1 has six PH work dates / 96 h, leaving 160 required hours. S2 has no PH work on this block; K stays holiday-blind under BR-2. The workbook has no PH markers; its blank M dates 25–30 are a client Eid rostering override. PD-573 decides the allowance formula, and no owner ruling remains.

Synthetic start/end/break times and pattern details are in [`punches/README.md`](../punches/README.md). D06–D09's positive hours on May 25/26/28/30 are PH work, not rest work; their May 15/22/29 work remains Friday rest-day work. D02's May 15/22, D11–D13's May 29, and other off-pattern positives are rest-day-work acceptances. Shortfall queues exclude recognized PH roster dates; K's holiday-blind dates remain ordinary K roster days, with G-64 overlays listed separately.

| Alias | First positive workbook attendance | Last positive workbook attendance | Client confirmation needed |
|---|---|---|---|
| D01 | 2026-05-03 | 2026-05-31 | Yes; first punch is not hire evidence |
| D02 | 2026-05-02 | 2026-05-24 | Yes |
| D03 | 2026-05-02 | 2026-05-31 | Yes |
| D04 | 2026-05-03 | 2026-05-31 | Yes |
| D05 | 2026-05-01 | 2026-05-30 | Yes; last punch is not contract end evidence |
| D06 | 2026-05-09 | 2026-05-31 | Yes; six uncovered rostered absences May 2–7 |
| D07 | 2026-05-02 | 2026-05-31 | Yes |
| D08 | 2026-05-02 | 2026-05-31 | Yes |
| D09 | 2026-05-02 | 2026-05-31 | Yes |
| D10 | 2026-05-02 | 2026-05-31 | Yes |
| D11 | 2026-05-02 | 2026-05-31 | Yes |
| D12 | 2026-05-02 | 2026-05-31 | Yes |
| D13 | 2026-05-19 | 2026-05-31 | Yes; 16 uncovered K-pattern absences May 2–18 (excluding rest days) |
| D14 | no positive attendance | no positive attendance | Yes; 21 uncovered M-pattern absences and BI40 manual gross |

Advances: none. People with dated sick leave: D03 and D10; they require pre-May hire dates under the opening-balance convention. All D01–D12 also have positive opening Annual/SICK balance, so their placeholder date is 2026-01-01. D13/D14 have zero opening leave and no SS/advance, so use 2026-05-01 pending actual dates.
