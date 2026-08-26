# Exhaustive Analysis of the Verification-Scripts Work (05/ and 07/)

Analyst pass over `/Users/montaser/projects/corex-customers/tajwal/verification-scripts/` — every file in all 12 units read (READMEs, تحقق برمجي.md manifests, verification-run reports, Python verifiers, sabotage tests). Date of analysis: 2026-08-16. All monetary figures are JOD.

**Confidence tags used throughout:**
- **CONFIRMED** — explicit customer artifact/statement or multiple independent sources agree.
- **OBSERVED** — demonstrated in the customer files by the verification run (cell-for-cell reproduction), but only inside that file.
- **INFERRED** — generalized from examples; not customer-confirmed.
- **OPEN** — insufficient evidence; needs the customer.

---

## 0. What this body of work is, and how strong it is

- **Method (OBSERVED, uniform across units):** "one script per sheet" — each script rebuilds the entire payroll statement *from raw inputs only* (day-grids, roster pattern blocks, salary columns, side-sheets for sick/annual/advances) and compares against the file **cell by cell**. Comparison tolerance is `EPS = 1e-9` (absolute in 07 scripts, relative `abs(a-b) <= EPS*max(1,|a|,|b|)` in 05 scripts) — i.e. **exact matching, no fudge tolerance anywhere**. Exit code 0 = perfect match, 1 = any difference.
- **Every cell that deviates from its column formula (deleted / manual / special formula) is enumerated explicitly, not swallowed** — these exception lists are where the business rules and anomalies live (see §14).
- **12 units, all "perfect match":** 07: cementra (4,523 cells), jpmc-shadeeh (8,375), phosphate (15,485), tadamon (10,659), amco-housekeeping (281 computed + 1,581 matched against the signed PDF), transaction-fingerprint (1,560 punches; 1,147 attendance cells matched against two payrolls). 05: cementra-other (2,766), cementra-main (18,295), gas (5,262), golden (12,688), maint (17,343), shutdown (31,208).
- **Sabotage testing** (deliberate corruption of raw inputs in a copy, via direct XML surgery on the xlsx package because openpyxl saving drops either formulas or cached values): performed for all units; detection counts: cementra-07 25 cells, jpmc 22, phosphate 138, tadamon 129, amco 22 (+6 diffs vs the signed sheets), transaction 9 faults across 4 sections, cementra-other-05 136, cementra-main 808, gas 177, golden 163, maint 263, shutdown 51 cells / 18 independent fingerprints (each of 10 mutations detected through its own chain).
- **Key methodological caveat (the series' own conclusion): perfect internal match proves the file computes what was typed into it, not that what was typed happened.** Tadamon passed 10,659 cells perfectly and was then shown by the fingerprint unit to have a **generated, not recorded, attendance grid** (33 of 36 rows have zero fingerprint backing).
- **Archival gap (OBSERVED):** the sabotage-test scripts are **not saved** for 3 of the 6 July units — `07/cementra/`, `07/jpmc-shadeeh/`, `07/phosphate/` contain no `اختبار التخريب.py` even though their manifests report sabotage results (25/22/138 cells). Those three runs are not reproducible from the repo. All six 05 units and 07/tadamon, 07/amco, 07/transaction have the scripts.
- **Report-file quirk (OBSERVED):** the stored `Tadamon_Salary 7 2026 — تقرير التحقق.txt` is the **sabotaged-run** output (header path `…/Tadamon_SABOTAGED.xlsx`, conclusion "✗ 129 differences of 10,659"). The clean-run report (0 differences) was overwritten. The clean result is attested by the manifest only. Similarly the 07/cementra report was generated on another machine (`/home/claude/tajwal_verify/…`).

---

## 1. Unit 07/cementra — `Cementra Other Salary_7_2026` (July, Cementra "other departments", 20 rows / 14 unique people, all يوميات on pattern KK = 26 days/208h; second pattern M 26/208 defined)

**Question answered:** does the daily-wage payroll for Cementra's other departments reproduce from the raw day-grid, and what is the داily-wage pay rule at this site?

**Formulas implemented (OBSERVED):**
- Daily classification: basic = MIN(actual, roster); OT = excess; day with empty roster but worked ⇒ all hours "rest-day work" (column mislabeled "official-holiday hours"); PH day ⇒ eid. Continuity check basic+OT+rest+eid = total holds in all rows.
- **Pay: fully flat.** Basic pay AV = (basic + OT + rest hours) × hourly rate, where the "راتب" column holds the hourly rate directly (**1.125 / 1.25 / 2.25**) — no daily wage divided, no salary. **The OT/rest/eid premium columns are deleted from live rows** (Σ OT premium = 0 for everyone); the dormant template holds richer rules never used: OT ×(18/16), rest ×1 JD/h, eid ×(rate/248×1.5).
- Allowances prorated by days with basic>0 ÷ 26 (Fridays classified as rest-work do **not** raise the allowance counter, while "عدد أيام الدوام" counts all days — two different day counters in the same statement).
- Friday ratio = 0 for all rows ("اليومي ما إله جمعة" — daily-wage gets no Friday ratio).
- Insurance: **manual values, one per person not per row/contract** — 21.75 (7.5% × 290 insurance salary) for exactly 5 named people; template formula `IF(days>16 ⇒ rate×7.5%)` disabled. Day counts do NOT explain inclusion: محمد عبدالجليل (17d), احمد الشافعي (26d), علي عوض (26d) above threshold with zero deduction.
- Net bank = TRUNC(net, 2) — cut, not rounding (5.4615 → 5.46).
- Deduction chain: deductions = insurance + this-month advance + old advances + خصومات; advances VLOOKUP is dead (reference-number column empty) — actual advances typed manually (100 احمد عبدالمنعم, 300 عتويل, 50 سعيد جمعة-second row).

**Observed results:** 4,523 cells, zero differences. Totals: 3,026h (2,318 basic + 420 OT + 288 rest), gross 3,907.56, deductions 758.75, net 3,148.81, all rows channel "بنك".

**Edge cases / hand-coded exceptions:**
- 6 people carry two rows (two contracts/stints) distinguished only by a "1" suffix in the name (عطوه/عطوه1, عتويل/عتويل 1, …). Insurance deducted only from the first row of a two-row person (**per-person, answers tail of س15 — INFERRED from 2 sites**).
- عتويل علي سالم: rate 2.25 on first row and 1.25 on second — **reversed vs. the May file** (see §7 contradiction).
- 4 people in the daily field-sheet `7_2026` have no SALARY row (زيد المشاقبه with 240h!, علاء المشاقبه, علي المشاقبه, قيس البدارين) — presumed carried in Cementra main July (not sent). OPEN.
- Central advance sheet lists amounts for 6 employees of this statement that were NOT deducted — "who gets deducted this month" rule unknown (OPEN, recurring across units).
- "Cash" counter in channel summary counts 8 empty template rows — summary misleading.

**Sabotage:** manifest reports a 2-input mutation (one day-hour, one insurance value) detected in 25 cells; **script not archived**.

---

## 2. Unit 07/jpmc-shadeeh — `JPMC & Shadeeh Salary_7_2026` (27 rows: 18 يوميات + 9 شهري; patterns M 26/208, K 31/248, M1 22/176, M2–M5 27/216; sites الأبيض/الشيدية)

**Question answered:** first file mixing two work systems — activates both branches of the basic-pay formula, the Friday sheet, insurance formula and advances VLOOKUP.

**Formulas (OBSERVED):**
- Daily classification identical to cementra (4th confirmation). No PH in July ⇒ eid branch dead.
- **Monthly:** AV = (salary ÷ 248) × (basic + Friday ratio); OT ×(sal/248)×1.25; rest-day work ×1.5; PH ×1.5.
- **Daily-wage:** AV = (basic ÷ 8) × **14 JD flat/day**; OT pay AW = AN (**1 JD per hour, no rate**); rest AY = AQ (1 JD/h). The "راتب" column (290) is irrelevant to daily pay — used only for insurance and leave pay.
- Friday slots F1..F6 are **manual** values: 8 for a full week, 6.66/5.33/4 for partial, **16 for double-rest pattern M1**. (Slot formulas exist on the pattern row but are unused.)
- Leave: sick/annual = hours/248 × salary **÷ 3** (first live test: 72 annual hours for اكرم الطوره; his annual row uses denominator **240** instead of 248 → 29.00 not 28.06).
- Insurance: template `IF(days>16؛ salary×7.5%؛0)` — live in 14 rows, **cell deleted in 12 rows**, manual in 1. The **governing source is the external reference table (F92:F118)**: 24 agreements vs 2 conflicts. Counter-evidence to the threshold: نديم العبادي 14 days (< threshold ⇒ formula says 0) but 45 deducted manually per the table; صالح لملوم et al. 31 days with 0.
- Net bank = TRUNC(net,2) (2nd confirmation).
- Khsomat (BN) column globally dead: `VLOOKUP(…, #REF!, …)` wrapped in IFERROR ⇒ 0 always.

**Observed:** 8,375 cells, zero differences; 37 documented overrides. Real totals: 7,885.5h; gross 15,556.32; net 13,894.82. **The totals row shows only 5,404.22** because an active filter hides 15 of 27 rows and the totals are `SUBTOTAL(9,…)`; C88/D88 use `SUM` (mixed semantics in one row); "نقدي" summary = SUMIF (unfiltered) while both cash rows are hidden ⇒ BP90 is meaningless. **⚠ Which number was actually paid is OPEN (asked of customer).**

**Money-affecting exceptions (all enumerated):**
- **AN (OT transfer cell) deleted in 7 monthly rows ⇒ 385.5 computed OT hours never paid ≈ 1,185**: احمد العلي 78h/235.89, الداوديه 60h/181.45, الجنيدي 81h/289.87, خميس 81h/285.79, رأفت 40.5h/122.48, عمر المدادحة 3h/6.05, نديم 42h/127.02. Deletion is selective (column live in other rows).
- قصي الشوامره: manual 27 in OT and 0 in rest while الدوام computes 6 OT + 27 rest ⇒ rest hours paid at 1.25 instead of 1.5 and 6 real OT hours lost. Continuity flag AR=FALSE in 8 rows — the only alarm, unread.
- **Personal contract in a cell:** row 31 احمد غنيمه AV = `(20/11) × total hours` (20 JD per 11-hour day) ⇒ 627.27 instead of 434.00 by the daily rule; his OT premium cell deleted.
- Pattern code E manually overwritten vs reference table in **7 rows** (M/M5, M3/M2, M4/M3, M5/M4, M2/M4, M1/M, M3/M7) — the field that decides basic-vs-OT splitting is free-typed.
- Roster sheet (client D/OFF calendar) vs assigned pattern: mismatch of rest-day positions in 2 rows (احمد العلي: pattern M rest [3,10,17,24,31] vs roster [1,2,15,16,31]; الداوديه shifted by one day) — same day-count, different days ⇒ reclassification risk. 5 statement rows unmatched in Roster, 4 Roster names unmatched (name spelling).
- One name in statement absent from reference table (احمد اكرم عبداللطيف ⇒ XLOOKUP 0 ⇒ salary typed manually 290); one table name with no row (عمر الرواد).
- `Sheet1`/`Sheet1 (2)`: two frozen parallel snapshots of the same 27 names with a **12-hour day instead of 11** and extra columns ("بدل استمرار", "مصنع"); identical totals to each other (9,393.6h / net 12,130.87) but different from live statement (7,885.5 / 13,894.82) and differing from each other in 701 detail cells. OPEN: what are they, which was approved.
- Template rows 55–87 still carry another company's name (OMCO) — copied template.

**Sabotage:** 2 raw inputs (one day-hour, one old advance) → 22 cells across three sheets + totals row. Script not archived.

---

## 3. Unit 07/phosphate — `Phosphate_Salary_7_2026` (40 rows: 32 شفتات, 7 يوميات, 1 شهري; 13 patterns: A1 16d/168, A2 14/168, A3 15/168, A4 15/168, B1 19/204, B2 17/204, B3 18/204, B4 18/204, M 26/208, T 27/324, MM 31/248, KK 22/264, F 20/228; 10 sheets incl. Roster calendar 405 columns 2026-01-01→2027-02-07)

**Question answered:** closes the last untested branch — the **shift (شفتات) rule** — and first activates البدلات/Annual/نقدي/بنك sheets.

**Formulas (OBSERVED):**
- **Shift rule (first live test):** basic pay = basic hours × (salary ÷ pattern required hours); OT ×(sal/248)×1.25; rest ×1.25 (monthly ×1.5); PH ×1.5. So basic is on the pattern denominator and premiums on calendar 248.
- Monthly: (sal/248)×(basic+Friday) — 2nd confirmation. Friday>0 only for the single monthly row (ايمن دويرج 40h) — "daily-wage no Friday" 3rd confirmation.
- **"يوميات" branch is textually dead**: `AV = IF(AU="شهري";…; IF(AU="يوميات"; (C/AL)*AM; AM*(C/AL)))` — 2nd and 3rd branches are the same product in reverse order. The 7 "يوميات" rows compute exactly as شفتات. Only OT/rest change (1 JD/h). **Third distinct meaning of "يوميات" in a single month** (vs cementra flat hourly-rate, vs JPMC 14/day).
  - Hand-edited in 2 rows (طه المصرى, عبد العظيم): daily branch of AW/AY changed to ×1.5 ⇒ طه got 72 instead of 48 for 48 rest hours. Personal deal inside a cell.
- Leave: sick BE read from `Sick!AI` (raw, uncapped), annual BG from `Annual!AL` (capped by balance: `IF(bal≥0؛taken؛bal)`) — asymmetric; both paid at **/240 × salary, no ÷3** (vs JPMC ÷3 at 248) ⇒ leave hour 3.3% dearer than salary hour. 9 rows affected (e.g., احمد الخلايفة 36 sick h ⇒ 168.66 instead of 163.22 at /248).
- Insurance: `IF(COUNT(F27:AI27) >= 8؛ salary×7.5%؛ 0)` — **threshold 8 days**, base = full (registered) salary column, range **F:AI = days 1..30 only**; separate counter BZ = COUNT(F:AJ) 31 days. The two counters differ in 22 of 40 rows.
- Net bank TRUNC(net,2) — 3rd confirmation.

**Observed:** 15,485 cells, zero differences; 43 documented overrides; totals 7,977.5h (7,261 basic + 423 OT + 293.5 rest), gross 44,912.09, deductions 4,496.01, net 40,416.08 (cash 3,118.26 / bank 37,297.82). Totals row is **correct** here (no active filter hiding live rows).

**Headline anomalies:**
- **Negative net −59.625 (مجدي صبح, row 53): zero hours, insurance deducted anyway** because his 31 days are typed as `0` (COUNT counts zeros) while عبد العظيم (row 42), identically absent, has blank cells and pays nothing. "Did not attend" written two ways; formula treats them differently. **The blank-vs-zero semantic is load-bearing.** OPEN with customer whether the 59.62 was actually withheld.
- **Allowances sheet fully wired but cut:** statement column BA = `=البدلات!AL` and **column AL in البدلات is entirely empty** (the counter lives in AK) ⇒ Σ allowances 0.00 for all 40. Worse: `#REF!` at البدلات row 56 (a deleted SALARY row) shifted everything after by one row ⇒ **10 employees (SALARY rows 57–66) read their neighbor's allowance row**. Latent fault — invisible while the column is empty.
- Sick/Annual balance columns (AK/AL) have **15 shifted references** in live rows 57–66 — corrupts the carried-over balance shown next month (not this month's pay).
- Totals row: `BA86 = IFERROR(#DIV/0!, SUBTOTAL(...))` (error constant as 1st argument — works by accident); `BF86` is a per-row formula on the totals row **with a ÷3 that exists nowhere in the row formulas**; columns AX/BE/BG have no totals cell at all; integrity check `BQ90` permanently False (template numbering counted).
- نقدي/بنك sheets are frozen value-copies of the statement split by channel — matching today, no mechanism to track drift; column BZ never copied.
- Roster calendar matches the 8 rotating patterns **exactly** for July (closes JPMC's problem #4: one source, consistent). Non-rotating patterns (M,T,MM,KK,F) exist only inside the statement.
- Reference-number column BX empty in all 40 rows — all inter-sheet linking is by row position (the direct cause of the shifted-row fault class).
- 7 bank names free-typed including «بنك العربي» and «البنك العربي» (same bank, two spellings).
- BB "personal allowances" contains `=50+90` written as a formula (rows 45,58) — numbers inside formulas in a manual column.

**Sabotage:** 5 raw inputs (a day-hour, a pattern hour, a salary, an advance, a leave hour) → 138 cells through the chain to the totals row and both channel snapshot sheets. Script not archived.

---

## 4. Unit 07/tadamon — `Tadamon_Salary 7 2026` (36 rows; patterns T 26d/260h, TT 31/310, A 25/300 unused, BB 21/210; work-type column empty everywhere)

**Question answered:** the only file NOT using the three-way work-type formula; also first file with an external WhatsApp link and two contradictory attendance records.

**Formulas (OBSERVED):**
- **Fourth basic-pay rule: all-or-prorate.** `AV = IFERROR(IF(AK >= AL؛ C؛ (AM + AQ) × (C ÷ AL))؛ 0)` — reach your pattern's hours ⇒ full salary; else prorate. 35 of 36 hit their pattern exactly (0 spare hours), 1 (عزمي نزلاوي) zero ⇒ 0.
  - ⚠ Guard mismatch: condition compares AK (total actual hours) but the prorate numerator is (AM+AQ) (basic+rest) — someone with OT some days and absence others can pass the guard on hours that don't enter the numerator. INFERRED hazard, not exercised this month.
- OT: **manual JD numbers**, no link to computed OT. `AW = AN` literally (no rate). Actual payments: 4 rows (25/25/87/25 = 162 JD) to people whose الدوام shows **zero** OT hours. Eid AX = AQ×10 (a 10-JD/h rate unlike anything else) — dead branch (AQ empty everywhere).
- Sick pay BF = hours **÷ 2** / 248 × salary (half pay) — **fourth leave-pay rule** (JPMC ÷3@248, phosphate ÷1@240, tadamon ÷2@248, cementra leave door inactive).
- **Annual leave pay BH is computed but EXCLUDED from gross**: `BI = AV+AZ+BC+BD+BF` — no BH. Dormant (0 hours this month). OPEN: intended?
- Insurance: `IF(COUNT(F:AI) >= threshold؛ BJ × 7.5%؛ 0)` — live in all 36 rows, but **threshold is 14 days in 32 rows and 8 days in 4 rows** (rows 59–62), and the base is the manual **"راتب الضمان" pot column BJ** (filled in only 9 of 36; values ≠ salary; one pot higher than salary: معتز 900 salary / 1000 pot ⇒ 75). **26 employees passed their threshold with empty pot ⇒ zero deducted.** The pot is the real decision; the formula is scenery.
- Advances remaining `AG = S − SUM(T:AE)` — subtracts **all 2026 months including future scheduled installments** ⇒ shows debts as settled that aren't: real outstanding is 2,650 higher across 4 employees (بشير 250, خلدون 700 shown 200, رواد 725 shown −75, عبد الكريم 2,750 shown −1,500).
- No bank-net column at all (no TRUNC here).

**Observed:** clean run 10,659 cells zero differences (per manifest; stored report is the sabotage run). Real totals: 10,050h all basic, gross 19,462.00, deductions 828.50 (insurance 328.50 + advances 500), net 18,633.50. **Totals row displays 12,812.00**: filter on the "البنك" column allows only {"البنك","نقدي"}+blanks, so the 10 rows with actual bank names (ARAB BANK PLC, Jordan Islamic Bank, …) are hidden; SUBTOTAL drops them; and the channel block claims **bank = 0.00** while its own COUNTA counter says 10 bank employees. 5,821.50 for 10 employees absent from every summary number. OPEN: what was actually paid.

**Structural faults:** 112 shifted references (BA→البدلات, BE→Sick, BG→Annual, AP→Friday) — every row reads a colleague's row (fully enumerated in the report; worst: rows 57&58 read the same source row; some read outside the employee range); harmless this month only because all source columns are zeros. Reference number BY empty in all 36; **the employee number differs between SALARY and الدوام in 34 of 36 rows** (e.g., سعد العمامره 14 vs 10); duplicate number 9 for two people; six Swift codes have trailing/NBSP characters; company column says "شركة مناجم الفوسفات الأردنية" in all rows while القسم says "تضامن ".

**SITE sheet (2nd attendance record, from a WhatsApp file on `C:\Users\Hazem\…\WhatsAppDesktop…\كشف رواتب 7-2026البحبوح.xlsx`):** 16 of 36 differ in hours; **3 employees have SITE = 0 hours yet were paid a full month (1,243.50 net)** — سعد العمامره, عبدالرحمن الطراونة, محمد على حسن على — names annotated "(يوجد بصمه)" in SITE; **pattern T defined as 310h in SITE vs 260 in SALARY** (if SITE's definition applied, all 14 T employees fall below the all-or-prorate threshold); SITE rows don't align (2 employees missing ⇒ shift); notes embedded inside name fields.

**Sabotage (script archived — the 07 model):** 6 raw inputs — day-hour of one employee, roster hour of pattern T (propagates to 14 employees), a salary, an insurance pot, an advance, a sick hour — detected in **129 cells** across SALARY/الدوام/Sick/السلف/Friday/البدلات up to the totals row and channel summary. Pass criterion: exit 1, ≥50 differing cells, ≥4 sheets.

---

## 5. Unit 07/amco-housekeeping — `AMCO Housekeeping 7-2026` (51 employees × 31 days × 3 rows Regular/OT/OT Holiday; an hours-only invoice-side sheet, not payroll; stored path `Z:\Share Data\ATTART INVOICES\2026\7-2026\AMCO\amco\hk\`)

**Question answered:** does the Excel faithfully transcribe the 31 signed daily attendance sheets (scanned PDF, no OCR — transcribed manually and self-checked against each page's printed totals), and what is the classification rule?

**Rules (OBSERVED — and this is a *fifth* system, not a variant of the four):**
- **No pay formula at all** — hours only, every daily cell manual (2,246 manual cells; zero formulas in the grid).
- **Classification is purely calendrical:** all Friday hours (July Fridays: 3,10,17,24,31) go as one block into `OT Holiday`; all other days split `Regular` + `OT`. Zero exceptions in 1,581 cells. **"Holiday" here means Friday, not eid** (no PH in July — 5th confirmation).
- Standard day = **10h = 8 Regular + 2 OT** (870 of 1,088 work cells; standard Friday 10h in 145/177). All 218 + 32 non-standard cells enumerated by name/day/cell.
- **OT is a function of check-out time, not discretion:** 19:00⇒2h, 20:00⇒3h, 17:00⇒0; night shift (20:00→) out 7:00⇒2, 8:00⇒3. Consistent across all 31 sheets. Fixed night crew of 8 people all month.
- Totals: Regular 8,655.5 + OT 2,071 + OT Holiday 1,759 = **12,485.5h**; 51 employees (35 Expact Housekeeping, 15 Housekeeping, 1 SV).

**Source-document match:** 1,581 cells vs the signed sheets — **zero computational differences**. The only 3 differing cells are a **notation defect in the paper**: shifts ending 15:30/13:30 written "6.3"/"4.3" (hh:mm as decimal) and *summed as such into the printed totals* ⇒ signed total for the month = **12,484.9** vs Excel **12,485.5** (Δ = 0.6 = 3 × 0.2). **The Excel is arithmetically right; the signed number is wrong; the invoice basis is OPEN** (customer question + suggested fix to the daily form).
- Day-12 sheet self-contradicts: printed headcount 36 vs 35 actual rows (its own printed work total 280 = 35×8 proves the rows). The "Total Hours" box actually holds a headcount on all 31 sheets — label ≠ content.
- A name on the day-1 signed sheet does not exist in the Excel or any other sheet: «بشار ماهر مفلح المعيش» (OFF, no monetary effect). OPEN.
- Roster churn mid-month undocumented: 5 late joiners (days 2,6,16,24,26), 2 early leavers (day 5 with 20h total, day 15); 111 employee-day cases absent from their day's sheet entirely — Excel records 0, which is inference not transcription (no distinction between "absent" and "not yet an employee").
- **No fingerprint backing exists for any of the 51** — the July Transaction export covers 37 mechanics/drivers/electricians/blacksmiths, zero name overlap. The signed paper is the sole evidence for 12,485.5 billed hours (⚠ risk).
- عبدالعال سالم works as SV on the 5 days the supervisor is OFF per the paper; the Excel does not carry this distinction (billing rate SV vs HK — OPEN).
- Data hygiene: category `housekeeping` lowercase in one row of block #41; name #27 stored with trailing space; the file's identity (company/month/site) exists only in a floating text box (`drawing1.xml`) — programmatic readers find an anonymous grid.
- **None of the copy-template faults of the payroll files exist here** (sums are SUM/explicit + chains — filter has no criteria; no cross-sheet refs; no external links) — its entire risk is in the input, not the math.

**Sabotage (archived):** 6 raw cells across the grid (Regular/OT/OT Holiday, different employees/days) → 22 cells in the computed chain + 6 mismatches against the transcribed signed sheets.

---

## 6. Unit 07/transaction-fingerprint — `Transaction_July_2026` (BioTime export: 1,708 lines, 1,560 raw punches, 37 employee blocks, two devices Restaurant/Karaj; **an evidence source verified *with*, not a file verified *by itself***)

**Question answered (direction reversed):** what does the only machine evidence prove about the two statements it covers (Phosphate & Tadamon July)?

**Method (OBSERVED):**
- Structural audit: all 1,708 lines classified (1 title + 1 range + 37 employee headers + 37 column headers + 1,560 punches + 72 blank); 10 column constants value-by-value; merges; declared range 2026-07-01→2026-08-01; Check In 798 / Check Out 762; device/serial pairing.
- **Punch-pairing rule (the core of the script):** at each Check Out, pair with the **oldest pending Check In that yields a plausible duration (≤ 20h, `MAX_SPAN = 20.0`)**. Oldest-absolute breaks when an exit punch is missing (the orphan entry swallows next day's exit → chain shifts a day → tomorrow reads as absence — this actually happened with the first rule: 11 false diffs in phosphate, 7 from this shift alone). Newest-absolute breaks duplicate-entry-at-exit cases (05:17 In, 18:26 In, 18:28 Out ⇒ 2-minute shift). Unpairable shifts kept and listed, never dropped.
- **Entry-day rule implemented:** a shift is attributed to the day of its first entry punch. The 40 punches dated 1 Aug are closures of the July-31 night shifts and count into July 31. **This is our implementation of the customer's entry-day rule and it reproduces the phosphate attendance to 99.6% — the strongest indirect confirmation of the rule so far (no PH nights in July, so the suspected س1 exception is untested).**
- **Comparison only on what the evidence supports:** attendance-days (binary presence) cell-by-cell — 1,147 cells; hours are *reconciled* (distribution of differences) not judged, because **no rounding rule reproduces the الدوام cells from punches** (same file: 11h22m→11.5 nearest half; 5h40m→6 nearest hour). The grid is manually entered, guided by the fingerprint, not derived from it.

**Findings (OBSERVED):**
- **Phosphate: 1,050/1,054 attendance cells match (99.6%).** All 6 no-fingerprint rows explained: 2 zero-hours rows (the same عبد العظيم/مجدي pair from the insurance anomaly) and 4 rows on flat pattern MM 248h (8×31, never varies). Everyone with *variable* hours has fingerprint backing.
- The 4 phosphate diffs, named: فادي الشعيبات day 15 (12h, no punch), نزية الخلفات day 26 (6h, no punch), ايمن دويرج day 27 (11h, no punch — his punches are broken all month), and **علي ابو شوشة day 30: punched In 05:40, credited nothing — while on day 1 the identical situation (In 05:39, no Out) was credited 12h.** Same machine state, opposite outcomes.
- **Tadamon: 33 of 36 rows have zero punches; the 3 that do differ from the statement in 35 of 93 cells (62.4% match).** The tadamon الدوام grid is a **template, not a record**: 36 employees / 4 daily patterns, 20 rows literally identical (10h×31), 14 identical at 260. Two employees claimed 26 days (260h ⇒ full salary via the all-or-prorate rule) with only **14 punched days**: سعد العمامره (161.54 unbacked) and عبدالرحمن الطراونة (207.69) — **369.23 rests on days with no machine trace**; and these are 2 of only 3 checkable rows. Their company column = Phosphate itself, same site, same devices ⇒ **absence of punches is not absence of a device**.
- Hours reconciliation (phosphate only): of 1,054 cells — 454 both zero, 247 |Δ|≤0.5h, 137 ≤1h, 126 ≤2h, **90 >2h**; punch-sum 7,579.6 vs الدوام 6,985.5 (Δ +594.1h).
- **9.5% of punches (148/1,560) fit no valid shift** (56 orphan exits, 12 orphan entries, 80 ignored duplicate entries). Shift-length histogram peaks at 11–13h.
- **Two badges show near-24h continuous presence** (حذيفة الزغول #6, محمد البياري #30 — electricians: Out 06:10, In 06:12, Out 18:1x, In 18:2x cycles; 13 and 12 days >20h, max 24.02/24.05h). Statement credits them a flat **18h/day** (neither the punches' 24 nor their B1 pattern's 12 explains 18). 3 more people have isolated >20h days from missing exits.
- Export defects: doubled header token for طه المصري; two headers lack the Arabic name (`ibahemalqwsme`, `Mohmad Ali Hasan Ali`) — matched by Latin transliteration only (weaker link); employee numbers 8..68 with **24 numbers missing** (necessarily including tadamon's uncovered 33); sheet named by export date `20260804` with **no company/site identity anywhere**; Temperature=N/A ×1,560, Mask/Work Code are device constants; 17 employees punch on both devices, 2 on Karaj only.
- **Evidence ladder for the whole series** (OBSERVED): Phosphate = machine-backed 99.6% › AMCO = faithful transcription of a signed paper (paper itself unverifiable) › Tadamon = no backing (template grid) › Cementra/JPMC = no source document at all received.
- **FILO note:** the Attarat FILO export (`FILO_20260815-101013.xls`, the one known to split night shifts across rows) is **outside this unit's scope** (dated 15 Aug, not July) — FILO splitting was NOT verified by any script in these folders. OPEN/limitation.

**Sabotage (archived):** 6 punch-level mutations — a date shifted (day disappears/appears), an In flipped to Out, a time moved 05:37→19:37 (creates a >22h shift), Temperature constant broken, device/serial mismatch, an employee header renamed — detected as 9 faults across 4 report sections (structure, chains, matching, day-comparison).

---

## 7. Unit 05/cementra-other — `Cementra Other Salary_5_2026` (May; 12 rows / 10 people; **all on KK which in May = 31 days/248h, zero rest days, zero PH**)

**Question answered:** May counterpart of unit §1; exposes that **pattern codes are month-scoped**.

**Key rules (OBSERVED):**
- **KK in May ≠ KK in July**: 31d/248h with no rest day (vs 26d/208h in July, same site, same people). Consequences: Friday is an ordinary workday in May (no rest-work, no Friday ratio at all) and the allowance denominator is 31 not 26. → **A pattern is only meaningful scoped to (site, period). CONFIRMED by two files.**
- Flat daily-wage pay again: all hours × hourly rate from "راتب" column; OT premium column deleted from live rows ⇒ **402 OT hours paid at plain rate** (clearest: محمد النجار 496h = 16h/day × 31 days, half OT, all ×1.125).
- Allowance = days(basic>0)/31 × allowance; violated in 3 cells (+12.48 total): سعيد جمعة manual 25.00 vs rule 16.94; طلعت special formula `=25/21` (denominator **21 = pattern M's days, the wrong pattern**) vs rule 0.81; محمد عبدالعزيز manual 25.00 vs 20.97.
- Insurance manual (3 people × 21.75, once per person); 4 people above template threshold not deducted.
- Net TRUNC(net,2). Whole statement paid **cash** (July: all bank) — site-wide channel flip between months.
- Sabotage (archived, **the 05 model script**): 6 raw inputs in 6 chains → 136 cells across 3 sheets.

**Daily field-sheet `5_2026` vs SALARY (both inside the file):** hours identical for the 12 shared names (2,314h) — but **rates and allowances differ**: عتويل rate 2.25/2.25 in daily sheet vs 1.25/2.25 in SALARY (Δ 248.00 on 248h) — and in July the two rows' rates are swapped; محمد عبدالعزيز 1.125 vs 1.25 (Δ −26 in the employee's favor); allowance differs in 6 rows (+57.6 net to employees). 5 daily-sheet names have no SALARY row, their rows **hidden**: 3 tagged «نقل» (transferred), one «لم ينقل مداوم 16 ساعة», one (هايل زياد توفيق) with no note at all. Hiding is used as a human-only "migrated" marker.

---

## 8. Unit 05/cementra-main — `Cementra Salary_5_2026` (the mother statement; 61 rows / 60 people: 39 شهري on M = 21d/168h with **6 PH days 25–30 May** (Independence + Adha), 22 يوميات on K = 31d/248h)

**Formulas (OBSERVED):**
- **Daily-wage rate hardcoded inside the formula: `AV = basic × (18/16)` = 1.125/h for all 22**, and `AW = OT × (18/16)` — same rate, so **2,586 OT hours (2,909.25) paid with no multiplier**. The "راتب" column (290 everywhere) is never read for pay. **Directly contradicts the sibling file for the same site/month** (cementra-other reads individual hourly rates from the راتب column). Two structurally different implementations of one rule in one shipment.
- Monthly: (sal/248)×(basic + Friday); OT ×1.25; eid ×1.5; rest ×1.5 — no exception in 39 rows.
- **Eid paid twice, as a rule not an exception (first live PH in month 5):** manual lump of **48h** (6 PH days × 8) in `Friday!AV` enters basic pay at rate 1.0, **plus** hours actually worked on PH days paid ×1.5 in the eid column (472h = 827.90; worked days only 25 (5 rows), 26 (5 rows), 30 (28 rows)). 36 of 38 monthly rows took the full un-prorated 48; the 2 who worked 1–2 days were denied the whole lump — denial is a manual decision at an unwritten cutoff, not proration.
- Rest-day work live: 104h ×1.5 (182.42) on Fridays 1/15/22 May.
- **Friday-ratio formula uncovered for the first time:** worked-days-in-week 6⇒8h, 5⇒6.66, 4⇒5.33, 3⇒4, below⇒0. Only 3 of 6 slots are computed (Fridays 8/15/22); F2 (Friday 1 May) manual because its week lies in April (**cross-month Friday-week edge case**); F1/F6 dead. Formula deleted from all 22 daily-wage rows (would have yielded 458.61h; zero money impact because the daily AV doesn't read AP — but it feeds Σ and would become money if anyone's type flips to شهري).
- Insurance: **live formula `IF(days >= 16؛ salary×7.5%؛0)` = 21.75** (note `>=16` here vs `>16` in the July template) — but **deleted from 13 rows** (12 يوميات + 1 شهري at exactly 16 days) ⇒ 217.50 not deducted from 10 above-threshold rows, while **10 other يوميات with the same day-counts were deducted**. Neither the threshold nor the work-type explains inclusion — de-facto policy implemented by hand-deleting formula cells.
- Advances: VLOOKUP by reference number **live** (filled 56/61) — 2,370 deducted in 26 rows; 3 manual overrides (+20 بشار, **−100 سعيد جمعة: a documented advance manually cancelled**, +100 عصام who has no ref number); 5 rows lack ref numbers; 3 names with vouchers not deducted (190).
- Sick: hours/248×sal÷3 — the only live sick case (عصمت, 72h ⇒ 28.06) is a **manual value typed over the SUMIF** (the central Sick sheet contains none of this statement's names). Rows 76–88 have denominator hardcoded 240 (pays MORE than rule if used); annual rows 75–88 hardcoded 248 (coincidentally right in 31-day months only).
- Net TRUNC(net,2).

**Observed:** 18,295 cells zero diff. Totals (rows 28–87): 13,350h (8,439 basic + 4,335 OT + 472 eid + 104 rest; Friday 2,566.46), gross 19,583.52, deductions 3,409.50, net 16,174.02; channels 40 نقدي / 16 بنك / 5 «البنك الاسلامي الاردني» (unknown to the summary).

**The two most dangerous structural finds of month 5:**
1. **A live employee row outside every total:** row 88 (سامي العموش, #61, net 50.00) lies outside the SUBTOTAL/SUMIF range 28:87 — in no total, no channel summary. Paid-but-invisible.
2. **A literal duplicate name breaks الدوام's INDEX/MATCH:** the same سامي العموش duplicates row 47's name with no "1" suffix ⇒ MATCH returns first occurrence ⇒ his الدوام row is a copy of the other man's (basic 152 + OT 72 + eid 40 ghost hours). Money didn't move only because his راتب cell is empty. Continuity flag AR88=FALSE is the only witness. (The uniqueness precondition documented in cementra-other is *actually violated* here.)

Also: broken self-check BJ90 (omits BE فروقات ⇒ FALSE always — permanent false alarm); manual BE فروقات in 10 rows (+108.36 incl. one **negative −40** — the column doubles as clawback); Sheet1 parallel flat statement: hours identical (13,350) but **net differs in 59/60 rows, Σ 15,196.78 vs 16,174.02 (Δ 977), in both directions**; a typo'd name «المشافبه» present in both Sheet1 and the abandoned block (provenance chain of stale lists); abandoned block rows 93–150 with XLOOKUP range ending at 131 while the list runs to 142 (last 11 names unreachable); «نقل» rows resolved: the 3 transferred names appear here **with different hours than the other file** (زيد 176 there / 224 here) ⇒ the two statements cover different work periods of the same person in the same month, and **nothing prevents double-counting a single day** (OPEN, feeds the dedup requirement).

**Sabotage (archived):** 8 raw inputs (day-hour, roster day-31 hour of K → hits 22 rows, M's day-30 PH→workday → flips the whole eid branch, manual April-week Friday slot, Friday grid manual copy cell, personal allowance, salary, **reference number swapped to another voucher** → advance chain) → **808 cells** across 3 sheets and 63 fields.

---

## 9. Unit 05/gas — `GAS_Salary_5_2026` (17 rows: 12 شفتات on GAS1 = 13d×12h = 156h / GAS2 = 12d×12h = 144h, exact mirror rosters, both carrying PH 25–30; 5 يوميات on K = 31/248)

**Headline (OBSERVED): the denominator split makes every premium hour cheaper than a basic hour.**
```
AV (basic) = (basic + Friday!AX) × (salary ÷ required)      → ÷156 or ÷144
AW (OT)    = OT   × (salary ÷ 248) × 1.25
AX (PH)    = eid  × (salary ÷ 248) × 1.5
AY (rest)  = rest × (salary ÷ 248) × 1.25
```
Effective rates at salary 290: basic GAS1 1.859/GAS2 2.014 vs OT/rest 1.462, PH 1.754 ⇒ **PH hour < plain hour despite ×1.5**; OT = 73–79% of basic. Live money: 223.65 PH h + 83.45 rest h — computed on the pattern denominator they'd be worth **+347.00 more**. (Shift OT itself is 0h this month — a 12h shift never exceeded — rule defined, not yet monetized.) OPEN with customer whether the split is intended.

- **Daily-wage (4th distinct implementation in one month):** AV = (basic ÷ 8) × **14 JD/day** (1.75/h; راتب column 290 unread) — and OT `AW = AN`: **hours-as-dinars, 1 JD/h = 57% of their own basic hour**. 50.12 OT hours paid 50.12 (vs 109.64 at own rate ×1.25).
- Eid NOT double-paid here (unlike cementra-main/golden/maint): Friday sheet completely dead (no 48h lump) — eid is pay for hours actually worked only.
- Allowances: days/pattern-days (13/12/31) × allowance — formula intact in all 17 rows.
- **Insurance threshold `> 8 days`** on COUNT(F:AJ) — the lowest observed anywhere — **split within one column**: rows 28–46 (live) `> 8`, template rows 47–80 `> 16` ⇒ any employee added below row 46 silently computes under another threshold. 4 rows have the manual value 21.75 pasted over the formula, **copied verbatim from a stale block below the statement (rows 91–105)** — two of them (صالح 5 days, يوسف 7 days) are **below the live threshold: 43.50 deducted contrary to the live rule**.
- The stale block itself: 15 names whose **pattern is the exact mirror swap GAS1⇄GAS2 in 10 of 15** (not random error — the opposite shift), 2 names not in the statement, 4 statement names missing (4 of the 5 يوميات) — an older shift allocation still used as a live source for insurance values.
- Advances: formula deleted from exactly **the 4 rows that have vouchers** (50 each = 200 not deducted; no unvouchered row deleted, no vouchered row kept) — a choice, not an oversight, executed by hand row-by-row. Plus عمرو جمال: voucher of 60 recorded **without an employee number** — the VLOOKUP key — undetectable forever; **16 of 206 vouchers in the central سلف sheet lack employee numbers (780 JD) — structurally un-deductible in any statement.**
- Sick: the only entitled row (لؤي, 48h in the central Sick list) has a **manual zero typed over the SUMIF** — 18.71 suppressed. Same row 41 also had its advance formula deleted.
- «باقي السلف» BQ dead by construction: `VLOOKUP(BY، سلف!A:C، 4، 0)` — column 4 of a 3-column range ⇒ #REF!⇒IFERROR⇒0 always; the "remaining" column in سلف itself is empty ⇒ **nobody knows any advance balance**.
- Self-check BJ89 broken the same way as cementra-main but reports **TRUE always** (Σفروقات = 0 by coincidence) — a false pass that gets believed, worse than the false alarm.
- Shift branch reads `Friday!AX` (an unlabeled column) not AU ⇒ any future Friday ratio will reach monthly rows and **never** reach shift rows. Silent today (Friday dead), monetary later.
- Sheet1 (3-layer contradiction): day-grid identical to SALARY (0 diffs) — but Sheet1's own "total hours" column exceeds its own grid in 10/17 rows (+86.65h, mostly clean multiples of 4 = whole days from another pattern), and its pay is flat **260/248 = 1.048/h on a salary of 260** (not 290/300) with no basic/OT distinction ⇒ net differs in 17/17 rows (1,946.79 vs 2,438.25, Δ 491.46, both directions). **Grid consistency ⇏ hours consistency ⇏ pay consistency.**
- Clean of three faults seen elsewhere: no duplicate name, no live row outside totals, no hidden live row.
- Sabotage (archived): 9 raw inputs incl. flipping a PH day to a workday (changes allowance denominator 12⇒13), pumping the dangling `Friday!AX`, changing a manual insurance value, swapping a ref number to another voucher → 177 cells over 3 sheets, 61 fields.

**Totals:** 1,586.35h (1,229.13 basic + 50.12 OT + 223.65 PH + 83.45 rest), gross 3,225.75, deductions 787.50, net 2,438.25.

---

## 10. Unit 05/golden — `Golden Salry_5_2026` (Golden Triangle; 14 rows: 9 شهري on M 21d/168h, 2 شفتات on personal 16h patterns S1 16d×16h=256 / S2 15×16=240, 3 يوميات on K 27d×12h=324)

**Three pay rules in one file (OBSERVED):**
- **شهري:** (sal/248)×(basic + AP) where AP = Friday slots + eid lump; OT ×1.25; rest ×**1.5**.
- **شفتات:** basic × (sal/required) — completing your roster yields exactly your salary; OT ×(sal/248)×1.25; rest ×**1.25**.
- **يوميات:** AV = (basic ÷ 12) × (salary ÷ **27**) — a 12-hour-day wage on pattern-K day count; **OT computed on 290 not on their own salary** ⇒ effective multiplier **1.05×** not 1.25×; rest-day work = **hours-as-dinars 1 JD/h** (their hour is 1.39; rightful ×1.5 = 2.08). Three denominators in one row.

**The "complete to 248" rule — the template's real purpose (OBSERVED, first exposure):** pattern M = roster 168 + Friday 32 + eid lump 48 = **248 = 8×31** ⇒ a monthly employee reaches exactly nominal salary. 7 of 8 full-month monthlies total exactly 248 because **leave hours plug the absence gap exactly** (absent 1 day ⇒ 8 annual h; 2 ⇒ 16; 3 ⇒ 24; e.g. يوسف أبو نوير 136+80+8+24=248). "Leave" here is arithmetic filler, not an independent entitlement — corroborated by templated SICK balances (112 for everyone) vs genuinely individual Annual balances (71.2966…407.3333). **INFERRED as policy; needs customer confirmation (question 8 in the unit).**

- **Eid paid through the Friday channel, not the PH branch:** zero PH cells in any pattern (days 25–30 emptied from M as plain rest) ⇒ the AX eid branch is structurally dead; instead a manual **48h** in Friday!AV for the 8 attending monthly-M employees, paid at rate 1.0 through AP. The template's dedicated PH branch (×1.25 here!) never used. Shift/daily rows: zero eid allowance. And **4 people who worked 5 of the 6 eid days got their hours classified rest-day ×1.5 (107.96–175.40 each) on top of the 48h lump** — double payment with a straight face. The 48 includes Friday 29 May, which F5 already pays ⇒ **8 double-paid hours × 8 people = 64h ≈ 142.74** (is the official holiday 5 days or 6? OPEN).
- **Friday ratio manual and more generous than its own rule:** recomputation (6⇒8, 5⇒6.66, 4⇒5.33, 3⇒4) exposes **14 non-conforming slots inside the monthlies, net +93.51 in workers' favor**; mostly slot F5 (week 23–28) where roster-M has only 2 days because eid emptied the rest — completing the week is impossible, yet 6 people were granted full 8h, one (محمد السعادنة) without attending a single day of it (−30.97). "Non-monthly gets no Friday" confirmed 4th time (14 slots the rule would have granted them are all zero).
- **Insurance = 7.5% of FULL salary (not 290) — 3rd distinct base** — with per-row thresholds `≥16` (7 rows), `≥12` (1), `≥8` (3), **deleted entirely (4: the 3 يوميات + the zero-attendance row)**; day counter F..AI (drops day 31) vs BZ = F..AJ — two counters again. Effectively a manual list.
- Leave paid at full rate — **no ÷3** — paid = `IF(balance-after ≥ 0؛ taken؛ prior balance)`.
- Allowance column D empty for all 14 ⇒ proration formula present but untested.
- Advances: سلف sheet completely empty; all advance cells manual zeros. Ref numbers empty.

**The money finding: deleted columns silently drop 786.96.** `AN/AO/AR/AW/AX/AY` deleted from rows 28–31: احمد الجوارنة loses 65.5 OT h + 26.5 rest h (411.96), محمد السعادنة 77.5 OT h (375.00). The **continuity check column AR is deleted from exactly those 4 rows** — the tripwire removed where it was needed. And both rows' gross came out **exactly at nominal salary** (840/960) thanks to the 248 rule ⇒ the deletion is invisible to eyeball review (the number looks perfectly expected). The file testifies against itself: template-author check `BI88` = FALSE, Δ = 274.78 = the manual `BI40` (حسن المطري: zero hours, zero everything, gross typed 274.78 — likely part-month salary with no attendance entered; OPEN). Nobody reads the check.

- Also: `BM30 = 96.98` manual deduction with الخصمات sheet completely empty (no voucher);
- **Three formula generations in one column:** template rows 41–86 hold an older AV with يوميات = (basic/8)×14 (the JPMC rule!), an AW without the shift branch, an AX at flat ×1.5 without IF ⇒ **any new employee copied from below the statement computes under a different rule generation** (time bomb; recurs in maint).
- Day-31 header cell AJ holds the date 1-May again (harmless only because math keys on day numbers); `shifta`/`shiftb` defined names both #REF!; الخصمات day-name row computes TEXT() of 1..31 as 1900-epoch dates; Friday's 3-of-6 slot formulas have windows (6–11, 13–18, 20–25) that don't match May weeks and COUNT() counts formula cells ⇒ always 6 ⇒ always 8 — dead thrice, hence the manual slots; Friday's manual copy of the attendance grid drifted in 1 cell (السعادنة day 2); old block rows 91–108: `BP{r} = BO{r-64} − F{r}` compares **misaligned rows** (18 old names vs 14 current) incl. 4 names not in this month's statement; CA/CB unlabeled columns on the 3 cash daily-wage rows: CA = 290 (or `=(290/راتب)×المستحق`), CB = gross − CA — an undocumented pay-split that looks like a minimum-wage carve-out (OPEN).
- Sabotage (archived): 7 inputs (incl. shrinking صابرين's eid lump 48⇒24, cutting an annual prior balance to flip the `IF` capping branch, a يوميات day) → 163 cells over 4 sheets.

**Totals:** 3,380.17h (2,476 basic + 550.17 OT + 354 rest + 0 eid), Friday 240h + eid-lump 384h, gross 8,290.64, deductions 494.86, net 7,795.78 (11 bank 6,540.57 / 3 cash 1,255.21).

---

## 11. Unit 05/maint — `Maint_Salary_5_2026` (MHD maintenance at OMCO/Attarat; 42 employees, ALL شهري, 21 defined patterns / 19 used; PH days 25–30 marked in ALL patterns; client's original roster sheet `May 2026 MHD Maint. MP (2)` with D/N/OFF codes inside the workbook)

**The month's most important conceptual correction (OBSERVED): "نسبة الجمعة" is not a Friday ratio — it is a REST-DAY allowance.**
1. **Filled slot count = the employee's roster rest-day count** (outside eid days) — true in 37 of 42 rows. That's why there are six slots and only five Fridays; MHD rest days aren't Fridays at all (MHD8 rests 12,13,26,27; MHD10 rests 11,12,25,26 — consecutive pairs).
2. **Hard cap: slots + roster hours + eid lump ≤ 248** — never exceeded in any of 42 rows, hit exactly by 10. Cap = 8 × rest-day count. Table: MHD8/10/16 = 184+16+48; MHD7/13/15 = 176+24+48; M/MHD1/4/… = 168+32+48; MHD2/6/18 = 160+40+48 — all = 248. **Second confirmation of the 248-completion rule**, in a sharper form: in golden the gap is plugged by *leave hours*, here by *rest-day allowance* (Annual sheet completely empty — zero leave in the file).
3. **But each slot's individual value is manual judgment**: values come from the rule set {8, 6.66, 5.33, 4}, yet no reconstruction reproduces them — not attendance between consecutive rest days (41% = 65/157 slots), not Sat–Thu weeks (51%), not the template formula windows. **The cap is the rule; the distribution inside it is discretionary.** (5 exceptions to the slot-count rule enumerated, incl. عوني ماجد with 8 rest days into 6 slots ⇒ doubled slots 16,16,16,9.6 = 57.6 ≤ 64 cap.)
4. Slot usage: F1=16, F2=39, F3=41, F4=36, F5=15, F6=1; the only surviving formula (pattern-M row) covers F3..F6 only.

**Other rules (OBSERVED):**
- Pay: (sal/248)×(basic + AP); OT ×1.25; **eid hours ×1.5 with no IF — 1.5 hardcoded for everyone**; rest ×1.5. Fifth/sixth pay branches (يوميات/شفتات) present, untested (all monthly).
- **Eid double payment, 3rd and largest confirmation:** 39 × 48h = 1,872h at 1.0 via the Friday channel (4,227.10) **plus** 1,289 actually-worked PH hours ×1.5 (4,499.12); **38 of 39 got both ⇒ 1,219h ≈ 2,832.64 paid twice**. Unlike golden, days 25–30 are marked `PH` in all 21 patterns, so both live branches pay. **Denial is not by absence: the 3 denied are exactly the 3 absent from the client roster** (حسام عصمت 'موقف للمخالصة', عوني ماجد 'تمت المخالصة', نضال المرافي 2 attendance days) — i.e. end-of-employment, written **in the bank column**.
- **Leave "÷3" rule finally becomes money:** 4 employees × 144 sick hours paid **109.68** instead of 329.03 without the division ((h/248)×salary÷3, verified per name: 48h@600⇒38.71, 24@400⇒12.90, 48@600⇒38.71, 24@600⇒19.35).
- **Insurance — cleanest rule, dirtiest application:** single explicit threshold `> 15 days` on ONE counter COUNT(F:AJ) covering all 31 days (no dual-counter conflict), base = full salary ×7.5%. Violated in exactly 4 rows, and **all 4 manual values are copied verbatim from the dead block below the statement (rows 92–134, column F): BK39=45 (rule 75) = F102; BK57=22.5 (rule 96) = F122; BK59=300 (rule 0 — 15% of a 2,000 salary for a man below threshold!) = F124; BK67=0 (rule 30) = F132.** The block's own numbers aren't 7.5% in the 3 copied cases, and **its pattern column contradicts the statement in 38 of 43 names** ⇒ it is another month's list still used as a live source. (Verbatim repeat of the gas mechanism.)
- Two manual deductions without/against vouchers: BN63=200 (name absent from خصومات entirely), BN66=12.90 (voucher says 24; 12.90 = 400/31 = exactly one day's pay — looks like "dock one day" typed over a 24 voucher). Net effect of all overrides on deductions: **+355.40 (more withheld than the formulas say)**.
- Allowances: days/pattern-days × allowance — first wide live use (2,938.28 across 42 rows).
- Advances: VLOOKUP live by employee number; 35 vouchers 4,050 all matched ✓; the 16 numberless vouchers (780) touch nobody here.
- Net bank = TRUNC(net,2) (implemented inline in the script).

**Client roster as an external source (CONFIRMED — first real external-source match in the project):**
- **Every MHD pattern grid derives literally from the client's D/N/OFF codes** (D or N ⇒ 8h, OFF ⇒ blank, days 25–30 ⇒ PH regardless of code): 39 employees × 31 days, zero differences. The 21-pattern block is a faithful translation, not an invention.
- BUT the roster's DUTY column declares **24 of 39 workers on shift `12*2`** (and 15 on `6*1`) while **every payroll row is "شهري"** on an 8h grid with excess as OT ×1.25 ⇒ the شفتات branch defined in the template was NOT used for people the client itself declares to be shift workers. **Major open question feeding س6/roster semantics.**
- Pattern dedup: M ≡ MHD4 and MHD1 ≡ MHD12 cell-for-cell (real patterns 19); K and MHD12 unused; 1 employee's code differs between statement and roster (MHD1 vs MHD12 — identical grids, no impact).
- The roster sheet's own second numeric copy of the patterns is missing **16 PH cells across 11 patterns** vs the SALARY copy — 4th proof this month that duplicated copies drift (also: Friday's manual attendance copy drifted in 3 cells here; 1 cell in golden).
- **Raw-input plausibility flag: two 24-hours-in-one-day entries** (خالد علي day 2, محمود اسحاق day 1) — maximum in the file, physically implausible; Sheet1 records 8 for the same days. OPEN.
- Sheet1 here = **flat-rate parallel computation at 2.5 or 3.125 JD/h** (30 rows @2.5, 12 @3.125, 1 @2.469) with no basic/OT/eid distinction, no allowances/insurance/advances; net 24,086.95 vs statement 27,433.17 (**Δ 3,346.22**); contains a name not in the statement (ايهاب البايض); 6 grid cells differ; its own totals column exceeds its own grid in 3 rows (+29.33/+30.66/+25.33). **This is the س48 flat-rate sheet phenomenon observed inside the maint file — reconciliation-or-billing question unresolved.**
- Structure: **cleanest file of the month** — no duplicate name, no live row outside totals, no hidden live row, no deleted money column on a live row, single day-counter, AR continuity TRUE in all 60 rows. The broken template is inherited **piecemeal, not wholesale** (same conclusion as gas). Still present: IFERROR(#DIV/0!…), BJ89 false-alarm self check, BR92 literal-text COUNTIF, dead BQ (col 4/3), channel summary knowing only "نقدي" of **14 bank-column labels** (two of which are termination states, not banks), unexplained external anchors BO89=28,599.65 and BQ94=27,527.55 compared against net with residuals −1,166.48 / −94.38 (**unexplained residuals — OPEN**), BP93 SUBTOTAL range ending at 75, two insurance formula generations (`>15` rows 28–86, `>=16` row 87 — arithmetically equivalent), two eid-lump generations in Friday template rows (`COUNTIF(...)*2` — **a new employee copied from the bottom gets eid = his-days×2, not 48**), the lone rest-ratio formula dead thrice, `shifta`/`shiftb` #REF!, abandoned hand-calculation cells AM136/AO136/AO137 (a manual attempt to reach 248 for one row).

**Totals:** 8,962.5h (6,238 basic + 1,267 OT + 1,289 eid + 168.5 rest) + AP channel 3,001.58h (1,872 eid lump + 1,129.58 rest-day slots); gross 34,400.58, deductions 6,967.40, net 27,433.17 (8 cash 4,565.48; 34 bank-ish 22,867.70).

**Sabotage (archived):** 8 inputs (day-hour; roster hour of MHD4 → 9 employees; **flipping day-25 PH⇒8 → reclassifies eid into basic/OT**; salary; F2 slot; eid lump 48⇒24; sick hours in the central sheet → SUMIF+÷3 chain; advance voucher → VLOOKUP chain) → **263 cells** across 3 sheets, through totals and channel summary.

---

## 12. Unit 05/shutdown — `Shutdown Salray 4_5 2026` (456 rows; cross-month cycle 13 Apr → 17 May, 35 day-columns in one sheet; sheets: All (Salary), DATA (909/932 raw lines from 31 source day-sheets), المباشرات (364 hire/assignment memos), السلف المصدر (517 vouchers) + السلف تجميع (332 names), dead «الدوام» mirror)

**Pay rule — simplest in the batch (OBSERVED):**
```
total hours (AN) = Σ 35 day-columns, each = SUMIF(DATA!B:B, name, DATA!<day-col>)
gross (AP)       = (daily rate ÷ 12) × total hours
```
No basic/OT/eid/Friday/allowances/**no insurance at all** (AQ empty ×456 — OPEN: intended for shutdown cycles? feeds س37/س39). **The ÷12 means the "daily rate" prices a 12-hour day, not 8.** Mean hourly 2.5632; nine rates in use: 17 (cleaning ×123), 20 (helper ×143), 25 ×4, 30 ×4, 35 ×1, 40 ×146, 45 ×10, 80 (HP welder ×17), and 0 ×8 (4 deliberately zeroed «على راتبه» + 4 ghosts). **Only file in the batch with NO daily classification** — الدوام mirror's six grids empty; no roster exists to classify against.

**What is really under test here is identity/joining, and it is broken by design (Arabic name as the literal join key):**
- **4 ghost rows** (channels+ref numbers, zero money) exist because their names are misspellings of colleagues who have their real paid rows: علاءالدين/علاء الدين (one space), عماد/عمار (one letter), الصقور & الاشقر vs الضمور & الشقيرات ⇒ **true headcount 452 not 456**; 3 ghosts carry genuine reference numbers and would import as real employees into any system.
- When the join truly breaks (r14: name's tokens reordered in DATA), the fix is **hand-writing all 35 day cells over the formulas** (right by luck, dead to automation forever). r457 (ماجد العبيسات, «اداري» 25) doesn't exist in DATA at all — fully hand-typed row (205h = 427.08).
- **`SUMIF` adds and never warns:** 26 person-day cells filled from 2 source sheets at once — 275.5 extra hours, days reaching 16h (e.g., ابوقرشين 27/4 = 4+12) — could be genuine two-project days or double counting; **no check flags a >24h day**. Direct extension of the cementra «نقل» risk.
- **The advance ledger is decorative:** vouchers 19,280 (517) = تجميع 19,280 (332 names), but actual withheld = **25,750 in 337 rows** ⇒ **6,470 with no voucher — and the file knows**: `AR460 = تجميع − withheld = −6,470` hand-labeled **«سلم لم توزع»** (advances handed out, never recorded). Root cause: the deduction column AR is pure manual entry, reading nothing. Inside التجميع itself, the same name-spelling disease is **known and worked around by hand 11 times** (manual value over SUMIF + a second emptied row holding the other spelling: الختاتبه/الختاتنه, سباعنه/سباغنه, عبد العاطي/عبد العاصي… 7 of 11 reconcile exactly as the sum of two spellings = 560). 155 voucher names (8,240) match no statement name literally.
- **Rate is personal, not occupational:** 17 rows deviate from their occupation's dominant rate — 5 backed by المباشرات memos (deliberate personal rates), 8 agree with DATA but have no memo, **4 contradict DATA too** (hand entries with no source): 3 rows raised 17⇒20 (+123.12 total) and **r418 نورالدين احمد, WELDER LP: 20 hand-written where DATA=40, المباشرات=40 and 13 same-occupation rows=40 ⇒ 313.33 UNDERpaid — the clearest single money error in the file** (both independent sources contradict the statement).
- **المباشرات = the strongest external match of month 5:** daily rate identical in **335 of 338 matched rows** (3 mismatches all explained: a ghost, a zeroed «على راتبه», and r418). But the document is April-only ("كشوفات التشفيت اومكو / شهر 4/2026") while the cycle runs to 17 May ⇒ **118 workers are paid at rates with no document in the shipment** (OPEN — request May memos).
- **Job-change with effective date:** implemented by splitting a person into two rows, the second = same name + "1", with DATA lines split identically. **All six twins are clean: zero overlapping days — no hour paid at two rates** (positive control). But it hangs entirely on typing the "1" in both sheets, keyless. Against the memos: **the effective day itself is paid at the OLD rate in both dated cases** ("من 24-4" read as "from the next day"; −20 each; systematic, not a slip); two memos have **no effective date at all** — one (حسني الختاتنه, memo text cut off at «من") was never split (all 186h at the new 40 rate despite a Helper-20 memo existing), the other (شريف السعدي) was split but his title **reverts** from طوبرجي(35) to HK(17) for 13–17 May (60h, Δ90 — intended? OPEN).
- **Totals row does not balance by simple subtraction:** SUBTOTAL range of gross/«مكافئة» is 2:453 while employees run to 457 ⇒ **4 employees (581.08) outside gross but inside net** (net/advance ranges are full) ⇒ declared 191,278.13 − 26,255.00 = 165,023.13 ≠ declared net 165,604.21. No self-check exists at all in this file (worse than broken checks elsewhere). 3 of the 4 are rows appended after construction.
- **DATA carries two price layers for the same hours:** AO (live formula (h/12)×rate) Σ **187,127.00** vs AZ (pasted from source sheet) Σ **102,626.87** — equal in **0 of 909 rows**; AZ's implied hourly 1.13–2.33 across ALL occupations = the ordinary monthly-statement pricing (worker at 14/day — the same hardcoded rate seen in gas/JPMC daily-wage!), while the statement re-prices the same hours by occupation 1.42–6.67. **Δ 84,500.13 on identical hours — the sharpest two-sources-in-one-file contradiction of the month, and the concrete bridge to س48 (payroll-rate vs flat-rate parallel sheets).**
- More live faults: DATA formulas stop at row 910 while data runs to 933 (23 lines/1,319h paid via SUMIF but outside DATA totals); DATA totals row **written on top of a live employee line** (AO911 = SUBTOTAL over the row of احمد ابو عمره); **a forgotten filter on DATA hides 185 employee rows ⇒ SUBTOTAL declares 144,758.58 instead of 187,127.00 (42,368.42 hidden by a filter)** — the inherited fault finally live, not theoretical; XLOOKUP by blank ref number hits the first blank cell in the lookup column (blank == 0 in Excel) — returned 'OMCO' by luck, could have silently switched an employee's company; scratch cells inside the day grid (`Q940=40/12`, `S940=12*40` in a nameless row — 483.33 fake "hours" that don't pay but poison any column sum); mirror «الدوام» references a nonexistent column BD ⇒ 0; «موقف» tag stops nothing (568.33 net inside totals for عمر ابو هويدي); «على راتبه» executed by manually zeroing the rate — the only channel a computation actually reads; **payout impossible from this file: 346 rows tagged «علاونة» (141,219.79) with Iban/bank/English-name/transfer-name columns empty in 456 of 456** (DATA has IBANs for only 47) — the statement says who and how much, never with-what.
- Reconciliation closes exactly: DATA 75,128.83 − scratch 483.33 − unmatched-name hours 184.00 + 2 hand rows 389.00 = **74,850.50 = AN458 ✓**; 191,859.21 − 25,750 − 505 = 165,604.21 = AU458 ✓.

**Sabotage (archived, richest):** 10 inputs, each traced through its own chain (18 independent fingerprints): a DATA day-hour; the rate in a name's FIRST DATA line (XLOOKUP reads only the first); occupation; **a DATA name with an extra space ⇒ SUMIF misses ⇒ 324h vanish from their owner**; ref number retargeted ⇒ company flips to AMCO; a manual advance; a manual deduction; a voucher amount ⇒ تجميع SUMIF + its totals + the reconciliation; a day cell in the fully hand-written row (chain bypassing DATA); DATA company cell ⇒ XLOOKUP.

---

## 13. SYNTHESIS — the parameterized formula table (the strongest evidence of what must be configurable)

Legend: den = hour-denominator. "248" = 8 × calendar days (31-day months here). Empty = branch dead/absent in that file.

| Unit (site, month) | Work types live | Basic-pay rule | OT rule | Rest-day rule | PH(eid) rule | Eid lump | Friday/rest allowance | Leave pay | Insurance (as coded) | Allowance proration | Bank-net rounding | Advances mechanism |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **07 Cementra-other** | يوميات | Σall hours × hourly rate from راتب col (1.125/1.25/2.25) | none (flat; premium cols deleted) | flat (inside basic) | — (no PH July) | — | 0 (daily has none) | ÷3 @248 (defined, untested) | manual list; 21.75=290×7.5%; once/person | days(basic>0)/26 | TRUNC(net,2) | VLOOKUP dead (no ref) ⇒ manual |
| **07 JPMC & Shadeeh** | يوميات 18, شهري 9 | daily: (basic/8)×14 flat; monthly: (sal/248)×(basic+Fri) | monthly ×(sal/248)×1.25; daily = hours ×1 JD | monthly ×1.5; daily ×1 JD | ×1.5 (dead) | — | manual slots 8/6.66/5.33/4; 16 for M1; monthly only | ÷3 @248 (one row @240) | template >16 gutted; **external ref table governs** | days/pattern-days | TRUNC(net,2) | VLOOKUP by ref + manual over |
| **07 Phosphate** | شفتات 32, يوميات 7, شهري 1 | shift/daily: basic×(sal/req); monthly: (sal/248)×(basic+Fri) | ×(sal/248)×1.25 | shift ×1.25; monthly ×1.5 | ×1.5 (dead) | — | monthly only (1 row) | **no ÷** @**240**; annual capped by balance, sick not | `COUNT(F:AI) ≥ 8` × full salary ×7.5% | days/pattern-days | TRUNC(net,2) | position-based (ref col empty) |
| **07 Tadamon** | none (typeless) | **AK≥AL ⇒ full salary; else (AM+AQ)×(C/AL)** | manual JD (AW=AN) | dead (AQ empty) | dead (AX=AQ×10!) | — | sheet locked (all empty) | sick **÷2** @248; annual computed, **excluded from gross** | `COUNT(F:AI) ≥ 14` (32 rows) / **≥ 8** (4 rows) × **manual pot BJ** ×7.5% | dead (البدلات!AL empty) | **no bank-net column** | manual; remaining = S−SUM incl. future months |
| **07 AMCO** | hours-only | — (no pay) | day = 8+2; OT = f(checkout) | — | Friday ⇒ OT-Holiday block | — | — | — | — | — | — | — |
| **05 Cementra-other** | يوميات | Σall hours × hourly rate (راتب col) | flat (col deleted) | dead (KK-May no rest day) | dead | — | 0 | ÷3 @248 (untested) | manual list (3×21.75, once/person) | days/**31** | TRUNC(net,2) | VLOOKUP dead ⇒ manual |
| **05 Cementra-main** | شهري 39, يوميات 22 | daily: basic×**(18/16)** hardcoded; monthly: (sal/248)×(basic+Fri) | daily ×(18/16) (=no premium); monthly ×1.25 | ×1.5 (monthly) | ×1.5 live (472h) | **48h @1.0 via Friday!AV** (36/38; denied wholly at 1–2 days) | computed 3 of 6 slots (6d⇒8, 5⇒6.66, 4⇒5.33, 3⇒4); F2 manual (April week); deleted for all daily rows | ÷3 @248 (rows 76+ @240/@248 hardcoded) | live `≥ 16` ⇒ 21.75; deleted in 13 rows | days/pattern (M=21, K=31) | TRUNC(net,2) | VLOOKUP by ref LIVE (56/61) |
| **05 GAS** | شفتات 12, يوميات 5 | shift: (basic+Friday!AX)×(sal/req: 156/144); daily: (basic/8)×14 | shift ×(sal/**248**)×1.25; daily = hours ×1 JD | shift ×(sal/248)×1.25; daily ×1 JD | ×(sal/**248**)×1.5 (live 223.65h) — **cheaper than basic hour** | none (no double pay) | dead (sheet empty; shift branch reads unlabeled AX) | ÷3 @248 (suppressed by manual 0) | live `> 8` (rows 28–46) / template `> 16` (47–80) × full salary | days/pattern (13/12/31) | TRUNC(net,2) | VLOOKUP live; formula deleted exactly on vouchered rows |
| **05 Golden** | شهري 9, شفتات 2, يوميات 3 | monthly (sal/248)×(basic+AP); shift basic×(sal/req 256/240); daily (basic/12)×(sal/**27**) | monthly/shift ×(sal/248)×1.25; daily on **290** ⇒ eff 1.05× | monthly ×1.5; shift ×1.25; daily = hours ×1 JD | branch dead (no PH cells; ×1.25 in template unused) | **48h @1.0** (8 monthly-M only) + workers on eid days also got rest ×1.5 | manual slots; rule 6⇒8…; 14 slots deviate +93.51 | **full rate, no ÷3**; paid = IF(bal≥0؛taken؛prior bal) | full salary ×7.5%; thresholds **≥16/≥12/≥8/deleted** per row | present, untested (allowances 0) | (channel-row net only) | none this month (سلف empty) |
| **05 Maint (OMCO/MHD)** | شهري 42 | (sal/248)×(basic+AP) | ×1.25 | ×1.5 | **×1.5 hardcoded, no IF** — live 1,289h | **48h @1.0 ×39** (+ worked PH ×1.5 ⇒ 1,219h double) | **rest-day allowance**: slot count = roster rest days; **cap: slots+roster+eid = 248**; values manual | **÷3 @248 LIVE** (109.68 paid) | **`> 15` on COUNT(F:AJ)** × full salary; 4 manual overrides from stale block | days/pattern days (live, 2,938.28) | TRUNC(net,2) | VLOOKUP live (35 vouchers OK) |
| **05 Shutdown** | none | **(daily rate ÷ 12) × Σ SUMIF hours** | — | — | — | — | — | — | **none (column empty ×456)** | — | — | pure manual (ledger not read; 6,470 unvouchered) |

**What survives across ALL payroll files (the only invariants):**
1. **Daily classification** — basic = MIN(actual, roster); OT = excess; empty-roster day worked ⇒ rest-day work; PH day ⇒ eid; continuity basic+OT+rest+eid = actual. **Confirmed 10×** (every payroll unit except shutdown, which has no classification at all). This is the single portable rule. (CONFIRMED)
2. **Non-monthly gets no Friday ratio** — confirmed 4× live + consistent everywhere testable. (CONFIRMED)
3. **Bank net = TRUNC(net, 2)** — cut toward zero, not rounding — in 7 files (both Cementras ×2 months, JPMC, Phosphate, GAS, Maint); tadamon has no such column; shutdown/golden n/a per-row. (CONFIRMED)
4. **248-completion**: the monthly template is engineered so basic + Friday/rest allowance + eid lump (+ leave filler) = 8 × calendar days = nominal salary, with a hard cap. Confirmed twice in two different mechanisms (golden: leave; maint: rest-day allowance). (OBSERVED→INFERRED as design intent)
5. **Everything else is per-(site, month) configuration**, including the meaning of a pattern code and the meaning of the word "يوميات" (at least 6 concrete implementations: hourly-rate-from-column; (18/16) hardcoded; 14/day per 8h; shift-identical; (basic/12)×(sal/27) with OT on 290; rate/12 shutdown).

---

## 14. Insurance thresholds AS CODED, per unit (feeds س37)

| Unit | Coded rule | Counter range | Base (pot) | Live counter-examples inside the same file |
|---|---|---|---|---|
| 07 Cementra-other | manual values only (template `>16` disabled) | — | 290 × 7.5% = 21.75, **once per person** | 3 people >16 days with 0; day counts don't explain inclusion |
| 07 JPMC | template `> 16` — live 14 rows, **deleted 12**, manual 1 | F:AI? (30d template) | salary × 7.5% | نديم 14d deducted 45 (matches ext. table); 8 rows ≥30d with 0; احمد غنيمه deducted though table says 0; طايل table says 30, deducted 0. **Governing source = external table (24 agree / 2 conflict)** |
| 07 Phosphate | `COUNT(F:AI) >= 8` | days 1–30 (drops 31) | full salary × 7.5% | zero-vs-blank ⇒ negative net −59.625 for a no-show; BZ counts F:AJ ⇒ counters differ in 22/40 rows |
| 07 Tadamon | `COUNT(F:AI) >= 14` in 32 rows; `>= 8` in rows 59–62 | days 1–30 | **manual pot BJ** × 7.5% (filled 9/36; one pot > salary) | 26 rows above threshold, empty pot ⇒ 0; counters differ 21/36 |
| 05 Cementra-other | manual values only | — | 290 × 7.5%, once/person | 4 people ≥ template threshold, 0 deducted |
| 05 Cementra-main | live `>= 16` | (COUNT of day row) | 290 (salary col) × 7.5% = 21.75 | **deleted in 13 rows** (12 يوميات) ⇒ 217.50 skipped, while 10 same-profile يوميات were deducted |
| 05 GAS | live `> 8` rows 28–46; template rows 47–80 still `> 16` | COUNT(F:AJ) | full salary × 7.5% | 2 rows **below** threshold deducted 21.75 (copied from stale mirror-shift block) = +43.50 wrongly |
| 05 Golden | per-row: `>= 16` ×7, `>= 12` ×1, `>= 8` ×3, deleted ×4 | F:AI (drops day 31) vs BZ F:AJ | **full salary** × 7.5% | 27-day daily-wage rows: no deduction (formula deleted); 11-day monthly: none |
| 05 Maint | `> 15` (rows 28–86); row 87 `>= 16` (equivalent) | **COUNT(F:AJ) — full 31 days, single counter** | full salary × 7.5% | 4 manual overrides copied from a stale block: 45 vs 75, 22.5 vs 96, **300 vs 0**, 0 vs 30 |
| 05 Shutdown | **no insurance at all** (AQ empty ×456) | — | — | while 3 statements of the same month carry live formulas |

**Net for س37:** the *coded* thresholds observed are `>16 / ≥16 / >15 / ≥14 / >8 / ≥8` — with **intra-file splits** (gas live-vs-template, tadamon 14-vs-8, golden 16/12/8) and **two different day-counter ranges (F:AI 30 days vs F:AJ 31 days) coexisting in four files**. The base is 290 at Cementra, full salary at Golden/Maint/Phosphate/GAS, and a free manual pot at Tadamon. In three files the effective decision is an external/manual **list**, not the formula. Deduction is **once per person even with multiple contract rows** (both Cementra months) — partially answers س15. Recommendation the data supports: model insurance as (eligibility list per person) × (pot per person) × 7.5%/14.25%, with the day-threshold as a site-month parameter that must tolerate being overridden per person, and treat zero-vs-blank attendance as identical.

---

## 15. Verified vs assumed

**Verified to the fils (matched at 1e-9, no tolerance):** every computed cell of every unit, including reproduction of the files' broken outputs (FALSE self-checks, filtered SUBTOTALs, dead IFERROR chains). Zero unexplained residual cells anywhere; the two named "unexplained residuals" are *inputs* the customer must explain (maint BO89/BQ94 anchors; the golden BI40=274.78 manual gross; maint BE=33.85 فروقات without derivable basis).

**How "100%" was achieved — important nuance:** the scripts classify each cell as formula/deleted/manual/special before checking. Cells that deviate from the column rule are matched **as inputs** and pushed to the exceptions ledger instead of being forced through the rule. So the match rate proves *faithful reconstruction of the file as it is*, and the exceptions ledger (37 JPMC, 43 Phosphate, 0 Tadamon-formula +13 manual-inputs, 9 Maint, 22+2+4 Golden, 3+13+22+3 Cementra-main, 17+7+2+22 Shutdown, …) is the actual inventory of hand-coded business decisions. **Nothing "never reconciled"; instead ~200 cells across the corpus are documented as human overrides**, each with its rule-value and delta.

**Assumed by the scripts (INFERRED, would need customer sign-off):**
- The pairing rule (oldest-plausible ≤ 20h) and entry-day attribution in the fingerprint unit are our reconstruction, validated only by the 99.6% phosphate day-match.
- The Friday-ratio *rule* (6⇒8, 5⇒6.66, 4⇒5.33, 3⇒4) is extracted from a partially-alive formula in one file (cementra-main weeks 2–4) and contradicted by the manual values in golden (+93.51 more generous) and unreproducible slot values in maint — the *rule* is inferred, the *cap* (248) is observed.
- The "rest-day allowance" reinterpretation of نسبة الجمعة (maint) is a strong statistical demonstration (37/42, 0/42 cap violations), not a customer statement.
- "Insurance once per person" from 2 files at one site.
- All "policies implemented by deleting formula cells" (daily-wage insurance exemption at Cementra-main; advance skipping at GAS) are inferred policies.

**Employees flagged (money at stake, consolidated):** JPMC 7 rows OT unpaid 1,185 + قصي misclassified; Phosphate مجدي صبح −59.625 net, 10-row allowance shift latent, 2 personal ×1.5 deals; Tadamon 3 SITE-zero full-month payments 1,243.50, 162 unexplained OT, 369.23 unbacked by fingerprint, 2,650 advance-balance mirage; Golden 786.96 deleted OT/rest, 274.78 unexplained gross, 96.98 unvouchered deduction, 142.74 double Friday-eid, +93.51 slot generosity; Cementra-main row-88 (50 invisible), 217.50 insurance skipped, 2,586 OT hours flat, eid double 472h leg; Maint 2,832.64 eid double, +355.40 over-withheld, 300 insurance to a below-threshold man; GAS 347.00 denominator loss on PH/rest, 43.50 wrongful insurance, 200 undeducted advances, 18.71 suppressed sick; Shutdown r418 −313.33, +123.12 unexplained raises, 6,470 unvouchered advances, 581.08 out-of-range totals, 42,368.42 filter-hidden, 84,500 pricing-layer gap; Cementra-other-05 عتويل 248.00 rate conflict.

---

## 16. What the transaction-fingerprint unit established (for the fingerprint/attendance pipeline design)

- **Punch pairing needs a stateful, bounded matcher** (oldest-pending-in ≤ 20h at each out), tolerant of: missing exits (56), missing entries (12), duplicate entries (80) — 9.5% of real punches are noise. Naive first/last pairing produces *day-shift cascades* that read as false absences.
- **Entry-day rule works and is machine-verifiable**: all hours of a midnight-crossing shift attributed to the entry date reproduced 99.6% of phosphate attendance; punches dated next-month day 1 belong to day 31. The س1 PH-night exception remains untested (no PH in July).
- **Punches prove presence, not hours**: no rounding rule (half-hour and whole-hour rounding coexist in one statement) maps punch durations to الدوام cells ⇒ the system must treat device hours and payable hours as separate layers with human adjustment in between (matching the v3 approved-attendance concept).
- **Device data quality issues to design for:** per-badge pathologies (2 badges in permanent ~24h loops credited flat 18h/day by a rule nobody can name); punch-state column is trustworthy (1,318 correct alternations vs 14 breaches); two devices per site with per-device column constants; exports carry no site/company identity and skip 24 of 61 employee IDs; two employees identified only by Latin transliteration.
- **FILO not covered**: the Attarat FILO export (row-split night shifts, no computed totals) was explicitly left out of the July scope — the FILO-splitting behavior in the v3 doc rests on file inspection only, no verification script exists for it yet. (OPEN/risk)

---

## 17. Contradiction ledger (each side sourced)

1. **KK pattern = 26d/208h (July, both Cementra files' pattern block) vs 31d/248h with zero rest days (May, cementra-other report §[intro] and manifest §1)** — same site, same people. Pattern codes are month-scoped, not just site-scoped (extends v3's per-site caveat).
2. **"يوميات" ≠ "يوميات"**: hourly-rate-from-column (07+05 cementra-other) vs (18/16) hardcoded ignoring the راتب column (05 cementra-main — same site, same month as #1's file!) vs 14 JD/8h flat (JPMC; also GAS داily) vs shift-identical dead branch (phosphate) vs (basic/12)×(sal/27)+OT-on-290 (golden) vs rate/12 (shutdown).
3. **Insurance**: bases 290 / full salary / manual pot; thresholds >16/≥16/>15/≥14/>8/≥8; intra-file splits (gas rows 28–46 vs 47–80; tadamon 32 vs 4 rows; golden 3 thresholds + deletions); counters F:AI vs F:AJ divergent in 22/40 (phosphate), 21/36 (tadamon), per-row (golden); zero deduction in shutdown while three sibling statements deduct.
4. **Two sources inside one file disagree — five instances, escalating:** (a) 05 cementra-other: daily sheet vs SALARY — same hours, different rates (عتويل Δ248) and 6 allowance diffs; (b) 05 cementra-main: Sheet1 — same hours (13,350 exact), net differs 59/60 rows (Δ977); (c) 05 gas: Sheet1 — identical grid, its own totals column ≠ its own grid (+86.65h), pay on salary 260 flat ⇒ net differs 17/17 (Δ491.46); (d) 05 maint: Sheet1 flat 2.5/3.125 ⇒ Δ3,346.22 + roster second copy missing 16 PH cells; (e) 05 shutdown DATA: AO vs AZ — identical hours, **hourly price itself differs, Δ84,500.13, 0/909 rows equal**.
5. **عتويل's two contract rows swap rates between May and July** (May SALARY 1.25/2.25; July 2.25/1.25; May daily-sheet says 2.25/2.25).
6. **Tadamon SALARY vs SITE (WhatsApp)**: hours differ for 15–16 of 36; 3 paid full month with SITE=0 ("يوجد بصمه" notes); **pattern T = 260 (SALARY) vs 310 (SITE)** — the all-or-prorate rule flips for 14 employees depending on which is true.
7. **Tadamon vs fingerprint**: statement claims 26 days for two men; device recorded 14 (369.23 unbacked). Fingerprint vs statement differ in 35/93 checkable cells.
8. **JPMC assigned pattern vs Roster sheet**: rest-day positions differ for 2 employees (same count, shifted days); statement pattern code vs reference table differ in 7 rows.
9. **Maint: client roster declares 24 workers on 12*2 shifts; payroll computes all 42 as monthly-8h with OT ×1.25** (the defined شفتات branch unused for declared shift workers).
10. **Eid handling**: double payment (48h lump @1.0 + worked PH ×1.5) at cementra-main and maint; at golden the same double via rest-×1.5 (PH branch defined ×1.25, unused); at GAS no lump at all (single payment) — same holiday, same month, three treatments; and eid days are coded PH in all maint patterns vs plain rest in golden vs PH-only-on-M at cementra.
11. **Leave pay**: ÷3 @248 (JPMC, Cementra, Maint — live at Maint) vs ÷2 @248 sick-only, annual excluded from gross (Tadamon) vs no division @240 with annual-capped/sick-uncapped asymmetry (Phosphate) vs full rate with balance-cap IF (Golden).
12. **AMCO's "Holiday"** = Friday, while every payroll file's holiday branch = official PH — same word, different semantics on the billing side.
13. **Signed paper vs Excel (AMCO)**: signed monthly total 12,484.9 vs correct 12,485.5 (paper's "6.3" notation) — the customer-signed number is the arithmetically wrong one.
14. **Shutdown r418**: hand-written rate 20 vs DATA 40 vs المباشرات 40 vs 13 peers 40.
15. **Maint insurance manual values vs its own live rule** (45/75, 22.5/96, 300/0, 0/30), copied from a block whose patterns contradict the statement in 38/43 names.

---

## 18. Behaviors present in this material but absent from (or correcting) the customer-approved v3 requirements doc

1. **نسبة الجمعة is (at least at MHD/Golden-type sites) a rest-day allowance with a 248 cap** — slot count = roster rest days (not Fridays), values discretionary under the cap; the v3 "Friday ratio, weekly, actual/available×8" model does not describe months 5's observed mechanics. Also the F2-April edge (a Friday whose week lies in the previous month is manually valued) is a real cross-month rule.
2. **The 248-completion design**: monthly salary is *engineered* to reach 8×calendar-days via allowance/leave filler — leave as arithmetic filler is not in v3.
3. **Shift denominator split** (basic on pattern hours; OT/PH/rest on 248) making premium hours cheaper than basic hours — v3's multiplier table (1.0/1.25/1.25/1.5) is silent about the denominators, which change the actual price more than the multipliers do.
4. **Leave-pay divisors** (÷3, ÷2, none) and denominators (248 vs fixed 240), annual-vs-sick balance-capping asymmetry, annual pay computed but excluded from gross (tadamon).
5. **Eid lump mechanics**: fixed 48h through the Friday channel at 1.0 stacking with worked-PH ×1.5 (v3 has the 8h/day 1x + 1.5 stack concept, but not: the 6-day=48h lump, the double-covered Friday inside it, denial-at-unwritten-cutoff, denial-by-termination-not-absence, or that some sites pay no lump at all).
6. **Insurance once per person across multiple contract rows** (س15 partial answer), the **manual pot column (راتب الضمان)** as the real base, and eligibility as an external list overriding the formula.
7. **A 4th basic-pay archetype**: tadamon's typeless "full-if-pattern-reached else prorate" — v3's four employment types don't include it (closest to مقطوع? OPEN).
8. **Personal (not occupational) day-rates** in shutdown; **effective-date job change via twin rows with a "1" name suffix**, effective day paid at the old rate; memos without dates; a title that reverts.
9. **Advance-ledger findings**: vouchers without employee numbers are permanently un-deductible (16/206 = 780); "remaining balance" columns are dead everywhere (VLOOKUP col 4-of-3) or include future scheduled installments (tadamon); shutdown withheld 6,470 above the ledger, self-labeled «سلم لم توزع». v3's advance request/approval cycle needs a *reconciliation & balance* requirement.
10. **Channels**: «علاونة» statement carries zero payment coordinates (no IBAN/bank/transfer-name for 141,220); «موقف» does not stop payment (568.33 paid-in-totals); «على راتبه» is implemented by zeroing the rate manually; termination states written in the bank column; bank names as free text with duplicate spellings/NBSP-polluted Swift codes. Direct evidence for س38.
11. **Zero-vs-blank semantics** decide money (negative net); two competing day counters (F:AI/F:AJ) in one row; template rows carrying older formula generations so a copied new-employee row silently computes differently; live rows outside SUBTOTAL ranges; active filters silently amputating totals (JPMC 8,490.59; tadamon 5,821.50; shutdown-DATA 42,368.42). These are systemic failure modes the new system must make impossible — they belong in the requirements as negative requirements/controls.
12. **Same-person-two-statements in one month** («نقل»): periods split across files with nothing preventing a single day being counted in both — a dedup constraint is required (extends س39 beyond cycle boundaries).
13. **AMCO billing-side model**: calendar classification (Friday⇒Holiday bucket), OT determined by check-out time, invoice basis vs signed-paper discrepancy, supervisor-substitution days not represented — none of this billing-side detail is in v3's billing section.
14. **Duplicate-name discipline**: the "1"-suffix convention is the only thing keeping name-keyed SUMIF/MATCH alive, and it failed once (cementra-main row 88) and is circumvented case-by-case in shutdown (11 hand-merged spellings, 4 ghost rows) — hard requirement for stable person IDs (v3 has the ID-mapping table; this adds the quantified failure evidence).
15. **Pattern month-scoping** (KK) and pattern duplication under different codes (M≡MHD4, MHD1≡MHD12).

---

## 19. Known limitations of the verification (risk register)

- **Input truth unverified for most units**: only Phosphate (fingerprint 99.6%) and AMCO (signed paper, itself unverifiable) have external evidence; Tadamon's grid is demonstrably a template; **Cementra (both) and JPMC have no source document at all**; Golden/Maint/GAS/Cementra-05 verified against *internal* secondary sources only (daily sheets, client roster, Sheet1) — of which several themselves contradict the statement.
- **No PH day in July** ⇒ the entire eid machinery of the July units is verified only structurally; May units exercise it, but only at 3 sites and with 3 different treatments.
- **Shift OT never monetized** (0 hours at GAS) — the ×1.25-on-248 rule for shifts is read from formulas, not from paid money.
- **The س1 midnight-PH exception, FILO row-splitting, rounding/grace (س2), roster flip (س6), multi-contract insurance beyond 2 sites (س15), closing ownership (س25), legal entity (س31)** — none exercised by any script.
- Sabotage scripts unarchived for 07/cementra, 07/jpmc-shadeeh, 07/phosphate; stored tadamon report is the sabotage run, not the clean run.
- Month 6 files, and regular Attarat/Phosphate files for months 5–6, absent from the shipment — cross-month continuity (balances, advances, «نقل») cannot be verified.
- The verification deliberately reproduces the files **bug-for-bug** (broken checks, filtered totals); anyone reusing these scripts as "reference implementations" of payroll rules must strip the bug-compatibility layer first.
- Name-keyed joining pervades the scripts (mirroring the files); they inherit the same fragility they diagnose (mitigated by explicit unmatched-name listings).

---

## 20. Consolidated open questions for the customer (deduplicated across units, highest value first)

1. **Which totals were actually disbursed** where filters amputate the totals row (JPMC: 5,404.22 vs 13,894.82; Tadamon: 12,812.00 vs 18,633.50 — did the 10 bank employees get paid)?
2. **Insurance (س37/س15)**: what is the real eligibility rule/list? Source of the راتب الضمان pot? Why thresholds differ inside one file? Is shutdown genuinely insurance-free? Was مجدي صبح's 59.625 actually withheld? Confirm once-per-person.
3. **Denominator intent**: is shift OT/PH/rest on 248 (making premium < basic) intended? Is daily OT at 1 JD/h (below own basic) contractual or a dropped column? Is (18/16) a site-wide contracted daily rate?
4. **Eid**: is the lump+×1.5 double payment intended? 5 or 6 days (Friday-29 double)? Denial cutoff? Why no lump at GAS?
5. **نسبة الجمعة / rest allowance**: who fills F1..F6, by what written rule? Confirm the 248 cap and rest-day-count semantics.
6. **Deleted-formula policies**: daily-wage insurance exemption (cementra-main), advance skipping exactly where vouchers exist (GAS), and the suppressed sick pay — policies or errors?
7. **Rate conflicts**: عتويل (which source, why the swap); r418 نورالدين (313.33 short); 3× 17⇒20 raises; the two 24h/day entries.
8. **Parallel sheets (س48)**: what are Sheet1/Sheet1(2)/SITE/DATA-AZ (flat 2.5/3.125 & 260/248 & 12h-day layers) — estimates, client-billing, or older payroll? Which number was authoritative each time?
9. **Advances**: rule for "who gets deducted this month"; the 6,470 «سلم لم توزع»; balances (dead columns; future-installment subtraction); numberless vouchers.
10. **Shutdown operations (س39/س38)**: effective-day rate on job change; undated memos; 118 workers without April memos; ghost rows' administrative status; where do payment coordinates for 346 علاونة rows live; why «موقف» doesn't stop payment.
11. **Golden**: BI40 = 274.78 gross for zero attendance; BM30 = 96.98 unvouchered; CA/CB pay-split columns; is leave-as-filler policy?
12. **Maint**: BO89/BQ94 external anchor numbers; MHD 12*2 declared shifts paid as monthly; M≡MHD4 duplication intent.
13. **Fingerprint**: the 18h/day crediting for the two loop-badges; علي ابو شوشة's inconsistent day-1/day-30 treatment; fadi/نزية no-punch full days; can we get exports for Cementra, JPMC/Shadeeh, and AMCO housekeeping; the 24 missing employee IDs.
14. **AMCO**: invoice basis (12,484.9 signed vs 12,485.5 computed); بشار المعيش identity; SV substitution billing; late-joiner/leaver status.

---
*Sources: all files under `verification-scripts/05/{cementra-other,cementra-main,gas,golden,maint,shutdown}` and `verification-scripts/07/{cementra,jpmc-shadeeh,phosphate,tadamon,amco-housekeeping,transaction-fingerprint}` — READMEs, `تحقق برمجي.md`, `* — تقرير التحقق.txt`, `*.py`, `اختبار التخريب.py` — read in full; formula transcriptions cross-checked against script code (e.g., `trunc2`, EPS constants, threshold regexes, pairing MAX_SPAN=20.0).*
