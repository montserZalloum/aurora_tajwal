# Forensic Analysis — Month 7/2026 Payroll Files + Fingerprint Files (Tajwal / تجوال)

Analyst run date: 2026-08-16.
Source directory: `/Users/montaser/projects/corex-customers/tajwal/docs/files-sent-from-them/`
Method: every payroll workbook loaded twice with openpyxl (`data_only=True` for values, `data_only=False` for formulas); formulas normalized to relative R1C1 tokens and grouped per column to find the dominant pattern and every deviation; FILO read with xlrd; AMCO PDF read visually (pages 1–3, 32).

Confidence tags: **CONFIRMED** (multiple independent sources / explicit), **OBSERVED** (demonstrated in the files), **INFERRED** (generalized, not customer-confirmed), **OPEN** (insufficient evidence).

---

## 0. File inventory & duplicate check

| File | Size | md5 |
|---|---|---|
| JPMC & Shadeeh Salary_7_2026.xlsx | 429.5K | 97e9fcc23209e6ab95f1f966e3a29951 |
| Phosphate_Salary_7_2026.xlsx | 542.9K | e3c0da696742eda4074dbaa177e4cd6a |
| Cementra Other Salary_7_2026.xlsx | 394.7K | 201c7985a3f178ad25b4f4a47cbaa616 |
| Tadamon_Salary 7 2026.xlsx | 478.7K | 0f8398b05b038e3808e1e05aa16ea3a8 |
| AMCO Housekeeping 7-2026.xlsx | 41.8K | 366fc75e696c23ecd266b0a01e0e7741 |
| AMCO Housekeeping 7-2026.pdf | 18.6M | b84589cd008f298bed0c99e6dba4f0d7 |
| Transaction_July_2026.xlsx | 68.4K | (BioTime export) |
| FILO_20260815-101013.xls | 41.5K | (Attarat client FILO report) |

**OBSERVED**: All six files that also exist in `/docs/first-meeting/first-meeting-docs/` are **byte-identical** (md5-equal) to the copies in `files-sent-from-them/`. There is no unique content in the first-meeting copies; everything below references the `files-sent-from-them` copies.

No hidden sheets exist in any of the five payroll workbooks (all sheets `state=visible`).

---

## 1. The common workbook architecture (the "site model")

All four computed payrolls (JPMC, Phosphate, Cementra Other, Tadamon) share one architecture — **CONFIRMED** (4 independent files):

1. **SALARY sheet** (the master):
   - Rows 4–25/26: a **roster-template helper table** — one row per roster *type code* (col B/E = code), daily planned hours for the month in F:AJ (day 1–31), AK = template total = **المطلوب (required hours)**, AL = the code again. Cell **A3 = 31** (days in month) is the global denominator parameter.
   - A repeated header row (JPMC row 27, Phosphate/Tadamon row 26), then **employee rows** (JPMC 28–54: 27 employees; Phosphate 27–66: 40 employees + spare rows 67–85; Cementra 28–47: 20 rows; Tadamon 27–62: 36 employees).
   - Employee columns: A serial, B name, C راتب (salary/rate), D بدل (general allowance; at Tadamon D = job title instead), E Type (roster code), F:AJ daily actual hours, then the computed block (AK…) and payment columns.
2. **الدوام sheet** (the classification engine): raw daily hours (D:AH), then four daily 31-column blocks: **Basic**, **Over_1**, **Over_2**, **Over-ph**, then a daily **Roster** block, then a mirror of all SALARY money columns (link formulas back to SALARY).
3. **Friday sheet**: weekly Friday-ratio slots F1..F6 (F6 header also says عيد) + AT sum + AV manual-adjustment column; **AU = AT + AV** is what SALARY reads.
4. Advance sheets (سلف/السلف), Sick/Annual, and site-specific extras.

### 1.1 The daily classification engine — identical formula in JPMC, Phosphate, Cementra — **CONFIRMED**

Each daily cell in الدوام looks up two SALARY rows via `INDEX/MATCH`: the employee's actual row (matched by **name**, col B) and the roster template row (matched by **type code**, col C of الدوام). Per day *d* with `roster = template[type][d]`, `actual = actualRow[d]`:

- **Basic** (`AK:BO`, total BP): `roster=="PH" → 0; roster==0 → 0; else min(actual, roster)`
- **Over_1** (`BR:CV`, total CW): `roster=="PH" → 0; roster==0 → 0; else max(actual − roster, 0)` → daily excess on a scheduled workday (1.25 class).
- **Over_2** (`CY:EC`, total ED): `roster=="PH" → 0; roster==0 AND actual>0 → actual; else 0` → all hours worked on a scheduled **rest day** (1.5 class for monthly / 1.25 for shifts).
- **Over-ph** (`EF:FJ`, total FK): `roster=="PH" → actual; else 0` → all hours worked on a public-holiday day (e.g. الدوام!FF2 in JPMC).

Continuity identity `Basic + Over_1 + Over_2 + Over-ph = Total actual` **holds in الدوام for every employee in every file** (verified numerically for all 27 JPMC rows). The SALARY-level check column الاستمرار re-verifies it (see the JPMC exception in §2.4).

**OBSERVED**: "PH" is written *into the roster template row*, and a PH day contributes 0 to المطلوب (demonstrated live in the stale Dec-2025 sheets inside Phosphate `نقدي`/`بنك`: template M has `AD='PH'` on 25 Dec 2025 → AK=208 not 216; GAS2 has PH on the same day → 180). **No PH day exists in July 2026** — all five files show Over-ph = 0 and no "PH" cell in any July template.

### 1.2 المطلوب — **CONFIRMED**

`SALARY!AL = VLOOKUP(Type, helper_A4:AL25, 33, 0)` → required hours = sum of the type's template row. It is *month-specific* because the template holds that month's slice of the pattern (see the Phosphate yearly roster §3.3).

### 1.3 Friday ratio (نسبة الجمعة) — **OBSERVED, fully manual**

The weekly F1..F6 cells are **typed literals** (occasionally inline arithmetic like `=6.6666*2` — JPMC Friday!AO30), *not* formulas. Observed values and their meaning (JPMC Friday rows 27–53):
- `8` = full week (worked all available days; one-rest-day monthly type) — e.g. احمد حسن row 28: AO:AS = 8×5 → 40.
- `16` = full week for the **two-rest-day** type M1 (rows 46–47 عمر محمد كمال / قصي الشوامره) — confirms v3's 16h-over-5-day rule.
- Fractions: `6.6666` (=8×5/6, worked 5 of 6 available days), `5.333` (=8×4/6), `10.6666` (=16×4/6 two-rest-day partial), `0`.
- **يوميات employees get no Friday ratio** (their F cells are empty; e.g. JPMC row 27 احمد اكرم).
- Only **شهري** rows feed AP in SALARY; at Phosphate only the single M-type employee (ايمن دويرج, AP=40) has entries.
- Friday!AV is a manual add-on merged into AU; SALARY reads AU.

**INFERRED**: the system must automate `weekly_ratio = worked_days/available_days × 8` (or ×16 for 2-rest-day staff), because today it is 100% hand-computed → this is a top error source.

---

## 2. JPMC & Shadeeh Salary_7_2026.xlsx

Sheets: SALARY (149×79), الدوام (61×238), Friday (92×50), Sick (10×3, **empty**), سلف (165×4), Roster (41×50), Sheet1 (28×57), Sheet1 (2) (28×57).

Company label BX: `شركة مناجم الفوسفات الأردنية(JPMC)`; القسم AS = `Belt JPMC`; نوع العمل AT = `صيانة القشاط` (belt maintenance). Sites in Roster sheet col C: **الشيدية** (Shidiya) and **الأبيض** (Al-Abyad).

### 2.1 Roster type codes (helper rows 4–10) — **OBSERVED**

| Code | Pattern (July 2026) | Required |
|---|---|---|
| M | 8h/day, Fridays off (3,10,17,24,31) → 26 days | 208 |
| K | 8h/day × **all 31 days** (no rest day at all) | 248 |
| M1 | 8h/day, **Fri+Sat off** → 22 days (2-rest-day staff) | 176 |
| M2 | 8h/day, Mondays off (6,13,20,27) → 27 days | 216 |
| M3 | 8h/day, off 10,11,24,25 (alternate Fri+Sat) → 27 days | 216 |
| M4 | 8h/day, Tuesdays off → 27 days | 216 |
| M5 | 8h/day, Sundays off → 27 days | 216 |

Helper col C stores the **required days count** (M=26, K=31, M1=22, M2–M5=27) used to prorate the general allowance (§2.3). The Roster sheet mirrors these as D/OFF grids per employee with per-site rows; sheet-internal templates at Roster rows 36–41 re-encode them as 8/blank.

**OBSERVED data-quality issues in the Roster sheet**: same employee duplicated across both sites (عبدالله حمد سالم المراعيه rows 16–17; قصي الشوامره rows 23–24); احمد حسن العلي (row 3) has an irregular OFF set (1,2,15,16,31) labeled `M1` although SALARY types him `M`; misspelled names vs SALARY (بشار ساسر, علا محمد, عطيه جمعه عبد الواجد). The bottom SALARY payment block (rows 92–118, a stale prior-month remittance list — see §2.6) types the same people differently (احمد حسن العلي = M5 there, M in the live block; رأفت = M4 vs M2; codes M6/M7 appear only there). → Roster identity is name-keyed and inconsistent.

### 2.2 Money formulas (dominant patterns, SALARY rows 28–54) — **OBSERVED**

Let `HR_month = C/(8×A3) = C/248` (**hourly rate uses calendar days ×8, not المطلوب**).

- **AV basic**: `IF(AU="شهري", HR_month×(AM+AP), IF(AU="يوميات", (AM/8)×14, AM×(C/AL)))`
  - Monthly: (basic hours + Friday-ratio hours) × C/248.
  - **يوميات: 14 JD per 8-hour day** (site day-rate; C=290 is kept in col C but is *not* the pay basis — it is the insurance basis).
  - Fallback (شفتات/مقطوع): hourly = C/المطلوب.
- **AW OT-1.25**: `شهري/شفتات: AN×HR_month×1.25; else (يوميات): AN` → **daily-wage overtime is paid a flat 1 JD/hour** (e.g. row 28: AN=96h → AW=96 JD, vs base 1.75 JD/h). **OBSERVED**, worth explicit customer confirmation.
- **AX** (labeled الاجازة الرسمية but consumes AO=Over-ph hours): `AO×HR_month×1.5`.
- **AY** (labeled إضافي 1.5 العيد but consumes AQ=Over_2 rest-day hours): `شهري: AQ×HR_month×1.5; شفتات: ×1.25; else: AQ×1`. → **the two header labels are swapped relative to their hour sources** in JPMC (in Phosphate the mapping differs again, §3). Net effect matches v3 multipliers; the labels cannot be trusted.
- **AZ** = AW+AX+AY; **BD** = BA+BB+BC; **BJ** gross = AV+AZ+BD+BE+BG+BI; **BO** = BK+BL+BM+BN; **BP net** = BJ−BO; **BU** = TRUNC(BP,2) (bank amount truncated, not rounded).
- **BA general allowance**: `COUNTIF(الدوام basic-days block > 0) / helper_days(type) × D` → prorated on **days attended within the roster** (rest-day extra shifts do not raise it beyond the cap).
- **BB personal allowance**: literal (row 48 قصي = 250). **BC مكافأة** (bonus): empty in July.
- **BF sick hours** = `SUMIF(Sick!B:B, name, Sick!C:C)` (Sick sheet is empty in July). **BG sick pay = BF/248 × C / 3** → **one-third rate**. **BI annual pay = BH/248 × C / 3** (also /3); deviant row 32 اكرم uses `/(8×30)` = /240 — a hand-edited denominator. BH literal: 72h (9 days) for اكرم only.
- **BN الخصومات**: `VLOOKUP(...,#REF!,2,0)` inside IFERROR → the deductions source sheet was **deleted**; the formula silently returns 0 for all 27 rows. **OBSERVED** (broken-link hazard).
- **CA** = COUNT(F:AJ) = attendance-day count; **BY الرقم المرجعي** = company-wide job number (matches سلف!A key space); **BZ** = copy of AU.

### 2.3 Social security (الضمان) — evidence for س37 — **OBSERVED**

`BK = IF(COUNT(F28:AJ28) > 16, C×7.5%, 0)` — threshold **>16 recorded day-cells (≥17)**; COUNT counts *numeric* cells including zeros.
- Only 14 of 27 rows carry the formula; **12 rows are blank** (employee not registered — e.g. rows 39,40,43,45,46,49–52 despite 31/31 attendance) → **insurance participation is a per-employee flag, independent of attendance**.
- 1 hardcoded override: row 54 نديم العبادي BK=45 although CA=14 days (< threshold) → **manually charged below the threshold**.
- Insurance base = **contract salary C**, not fixed 290 (600→45, 700→52.5, 710→53.25, 400→30; the 290-workers naturally give 21.75).

### 2.4 The monthly-staff Over_1 drop — biggest silent anomaly — **OBSERVED**

For all 7 شهري rows, the SALARY `AN` link (→الدوام CW) was **deleted**, so their Over_1 hours exist in الدوام but are dropped from pay, and the sheet's own continuity column AR shows **False**:
| Row | Name | Over_1 in الدوام (unpaid) | Over_2 paid ×1.5 |
|---|---|---|---|
| 29 | احمد حسن العلي | 78h | 55h |
| 34 | خالد ابراهيم الداوديه | 60h | 44h |
| 35 | خالد عبدالعزيز الجنيدي | 81h | 44h |
| 36 | خميس ممدوح | 81h | 44h |
| 37 | رأفت الطراونه | 40.5h | 11h |
| 47 | عمر محمد كمال | 3h | 0 |
| 54 | نديم العبادي | 42h | 0 |

Row 48 (قصي, شهري M1) is the opposite: `AN` hardcoded **27** (his الدوام shows CW=6, ED=27) and `AQ` hardcoded 0 → his rest-day hours were manually reclassified into the 1.25 class. **OPEN**: is "monthly staff at JPMC gets no 1.25 daily-excess OT" policy, or sheet negligence? The check column flagging False for 6/7 rows suggests deliberate practice, not oversight.

Manual override on basic: row 31 احمد غنيمه (يوميات) `AV=(20/11)×AK` → flat **20 JD per 11-hour day applied to ALL hours** (345h → 627.27), AW blank. A per-person flat day-rate contract inside a standard site. **OBSERVED**.

### 2.5 Payment channels — **OBSERVED** (new evidence for س38)

Bottom remittance block (rows 92–118) and BV column values: `بنك` (bank transfer with IBAN + SWIFT + English name), `نقدي` (cash — row 109 عماد محمد ابراهيم), and **`محفظة` (mobile wallet)** with wallet provider names **اورنج مني (Orange Money)** and **زين كاش (Zain Cash)** stored in the English-name column and the wallet *phone number* stored in the IBAN column (e.g. row 94: `0775110998` / اورنج مني). This wallet channel does not exist in the v3 doc. No `موقف` or `على راتبه` statuses appear in any July file.

### 2.6 The bottom remittance block is stale — **OBSERVED**

Rows 92–118 (no header) repeat name/راتب/بدل/Type/insurance-amount/IBAN-or-wallet/net/channel, but the net amounts do **not** equal this month's BP (e.g. احمد حسن: 209.19 vs BP 804.60; قصي: 1265.15 vs 1036.21), one employee exists only there (عمر عبدالله مرضي الرواد, type M6) and one only in the live block (احمد اكرم). It is a leftover prior-month bank/wallet file. Total row 88: C=10430, D=1234 (sums of the live block).

### 2.7 سلف sheet — company-wide advances list — **OBSERVED**

Columns: `الرقم الوظيفي` (job number = SALARY BY key), name, المبلغ, باقي سلف. **165 rows spanning ALL Tajwal sites** (names from AMCO PDF and other sites appear, e.g. ايوب محمد احمد ابو شيخه #52100 = FILO badge TB140's person). Amounts 20–150 JD, mostly 20/30/50 — looks like a uniform month advance (possibly Eid). `SALARY!BL = VLOOKUP(BY, سلف!A:C, 3, 0)` with 6 hardcoded overrides (rows 29,30=50; 32=175; 33=100; 42=70; 53=50). BM سلف قديمة literal 200 (rows 36,44); BQ باقي السلف literal (100,175).

### 2.8 Sheet1 / Sheet1 (2) — the س48 parallel flat-rate statement — **OBSERVED**

Both sheets: same 27 employees, **all literals** (no formulas), columns: name, daily hours 1–31, مجموع الساعات AG, الاضافي AH, القسم (الشيديه / صيانة القشاط / mixed), نوع العمل=عامل, money (AL basic, AM بدل اضافي, AR total, AZ net), Iban/بنك/English name, and **الرقم المرجعي BE**.
- **Sheet1 displays every worked day as 12h; Sheet1 (2) displays the identical data as 11h days** — with *identical* totals AG and identical money. The daily display is cosmetic; AG ≠ sum of the displayed dailies in either version (e.g. row 2: dailies sum 366 (12h version) / 336 (11h version) vs AG=398).
- Money model: `AL = AG × r`, `AM = AH × r`, `AR = AZ = (AG+AH) × r` where **r = 1.129 JD/h for القسم=الشيديه and r = 1.169 JD/h for صيانة القشاط** (verified across all 27 rows). OT hours are counted once inside AG and again in AH → effectively double-credited at the flat rate.
- AG totals match SALARY!AK for the same person (398=336+... actually AG=398 vs SALARY AK=336 for احمد اكرم → AG = AK + AH? 336+56.5=392.5≠398 — the AG/AH figures are their own series, close to but not derivable from SALARY; **OPEN** which system produced them).
- Reference numbers BE mostly equal SALARY BY but **not row-for-row** (احمد حسن = 52044 in Sheet1 vs a different BY in SALARY; طايل = 82306 vs 82306/41972 family) → two parallel reference chains for the same person. **Feeds س48 directly** — same construct as the month-5 2.5/3.125 sheet, here with rates 1.129/1.169.

---

## 3. Phosphate_Salary_7_2026.xlsx — the س6 file

Sheets: SALARY (100×82), الدوام (61×237), البدلات (85×40), Friday (85×48), Annual (61×41), Sick (61×38), السلف (61×34), نقدي (90×78), بنك (90×78), Roster (11×405).
Company BW: `شركة مناجم الفوسفات الأردنية`. Site AS: `الفوسفات- الشيدية`. 40 employees (rows 27–66), SUBTOTAL row 86. Salaries 400–2882 JD (professional crew: welders حداد, electricians, mechanics, drivers غارفة, engineers, a maintenance manager at 2882).

### 3.1 Roster type codes (SALARY helper rows 4–16) — **OBSERVED**

| Code | Description (col D) | July pattern | Required (AK) |
|---|---|---|---|
| A1 | صباحي ثابت (A) fixed morning, crew A | **6h on 5,12,19,26**; 12h on 6–11 & 20–25; off 1–4,13–18,27–31 | 168 |
| A2 | مسائي ثابت (A) fixed evening | clean 12h on 5–11 & 19–25 | 168 |
| A3 | مسائي متقلب (A) flipping evening | 12h 5–11; **6h on 19,26**; 12h 20–25 | 168 |
| A4 | صباحي متقلب (A) flipping morning | **6h on 5,12**; 12h 6–11; clean 12h 19–25 | 168 |
| B1 | صباحي ثابت, crew B | 12h 1–4; **6h 5**; **6h 12**; 12h 13–18; **6h 19**; **6h 26**; 12h 27–31 | 204 |
| B2 | مسائي ثابت | clean 12h on 1–4, 12–18, 26–31 | 204 |
| B3 | صباحي متقلب | 12h 1–4; **6h 12,19**; 12h 13–18, 27–31 | 204 |
| B4 | مسائي متقلب | 12h 1–4, 13–18; **6h 5, 26**; 12h 27–31 | 204 |
| M | شهري | 8h ×26 (Fri off) | 208 |
| T | مقطوع | 12h ×27 (days 1–27) | 324 |
| MM | مقطوع 2 | 8h ×31 | 248 |
| KK | "ناجح" — **personal roster named after employee ناجح سليم المعايطة** (row 63) | 12h on 1–7, 12–20, 26–31 | 264 |
| F | "طاعي" — personal roster (إبراهيم القواسمي, row 31) | 6h on 5,19; 12h on 6–14 & 20–28 | 228 |

### 3.2 The 6-hour transition days (س6) — **OBSERVED, now fully specified**

- Crews run **7 on / 7 off with 12h shifts**; A-crew works 5–11 & 19–25, B-crew the complement (1–4, 12–18, 26–31) — mirrored halves.
- **Every 6h day falls on a SUNDAY** (block boundary). From the yearly Roster sheet (row 2 dates = 2026-01-01 → 2027-02-07, 403 dated columns):
  - **A1 (fixed morning)**: 6h on *all 58* boundary Sundays of the year (both the entering and the leaving Sunday of every work block): 01-04, 01-11, 01-18, 01-25, 02-01 … 12-27, plus 2027 dates.
  - **A2 (fixed evening)**: **zero** 6h days all year.
  - **A3 (flipping evening)**: 6h Sundays **in pairs on alternate cycles** (01-04&01-11, 02-01&02-08, 03-01&03-08, …, 12-06&12-13) = 30/year.
  - **A4 (flipping morning)**: the complementary alternate cycles (01-18&01-25, 02-15&02-22, …, 12-20&12-27) = 28/year.
  - B1/B3/B4 mirror this on the B-crew boundaries (B1: all 58; B3: 29; B4: 29); **B2 (fixed evening): zero**.
- Consequence: **المطلوب varies per pattern per month**: A1 = 168 (Jan/Feb/Jun/Jul/Dec), 174 (Nov), 186 (Aug), 192 (Apr/Sep), 198 (Mar/May), 204 (Oct); B1 = 204 (Jan/Jul/Dec) … 168 (Apr/Sep/Oct). Full 12-month tables extracted (see Roster totals in this analysis run).
- **INFERRED** (mechanism): morning shift blocks and flip weeks put a half-shift (6h) on each boundary Sunday, while fixed-evening blocks keep whole 12h shifts attributed to the entry day. This asymmetric split — plus per-month varying required hours — is exactly the "roster flip" complexity that broke the previous vendor. The *rule generator* the system needs: yearly pattern table per type code → monthly slice → template row → المطلوب.
- Rest days move with the blocks (off-weeks between blocks); there is no fixed weekly rest day for A/B crews.

### 3.3 Money formulas (rows 27–85; row 86 SUBTOTAL) — **OBSERVED**

Column order here: AO = ساعات الاجازة الرسمية ← الدوام **FK (Over-ph)**; AQ = إضافي 1.5 العيد ← الدوام **ED (Over_2)** (again labels vs sources crossed relative to JPMC).
- AV basic: `شهري: C/248×(AM+AP); يوميات: (C/AL)×AM; else: AM×(C/AL)` → **for shifts/lump-sum/daily at Phosphate, hourly = salary/المطلوب** and basic prorates on basic-hours (e.g. row 29 احمد رجا A1: 112h of 168 → 1124.4×112/168 = 749.60 ✓; row 47 علي مطلق B4: 184/204×1324.6 = 1194.74 ✓).
- AW OT-1.25: `شهري/شفتات: AN×C/248×1.25; else AN×1` — with **2 deviants ×1.5**: rows 38 طه حسن and 42 عبد العظيم (both Type T يوميات) → their rest-day/OT hours are paid **1.5 JD/hour flat** (row 38: AQ=48h → AY=72 JD).
- AX = AO×C/248×1.5 (PH work); AY = `شهري: AQ×C/248×1.5; شفتات: ×1.25; else ×1(/1.5 for the two deviants)`.
- **BF sick pay = BE/240 × C (FULL rate, denominator 8×30=240)** — unlike JPMC's ÷3 at /248. Spare rows 85–86 contain a `/3/240` variant → **intra-file contradiction on sick-rate**. BH annual = BG/240 × C (full rate; deviant /248 at spare row 85).
- BI gross = AV+AZ+BC+BD+BF+BH (IFERROR-wrapped).
- **BJ الضمان = IF(COUNT(F:AJ) >= 8, C×7.5%, 0)** → threshold **≥8 recorded day-cells**; base = **full contract salary** (1496.2→112.22, 2882→216.15!).
- BK سلف ← السلف!Z (July repayment column); BM خصومات hardcoded 102 (row 46 عصام الطحان); BN = BJ+BK+BL+BM (rows 67–78 spare variant omits BM); BO net = BI−BN; BP باقي السلف ← السلف!AG; BQ الرتب التحويل = TRUNC(BO,2).
- Structural rot: rows 67–78 and 83–85 carry different link offsets (`R[-24]` vs `R[-25]`, السلف col C[-41]/C[-43]) — row-insertion drift. البدلات!B56 row is `#REF!` (deleted employee محمد عمر البياري's twin row).

### 3.4 Edge cases — **OBSERVED**

- **Negative net salary**: row 53 مجدي صبح (T, worked 0h) — his day cells contain **zeros** (numeric) → COUNT≥8 satisfied → ضمان 59.62 deducted → **BO = −59.62**. Row 42 عبد العظيم also worked 0h but his cells are **blank** → COUNT=0 → no deduction, net 0. Zero-vs-blank decides money. Critical fragility to replace with explicit rules.
- **Advances with installment plans**: السلف is a **yearly ledger**: F=carry-over 2025 (ترحيل), G:R = new advances per month, S=total, T:AE = repayments per month, AF=repaid, AG=remaining. Examples: ايمن دويرج carry 1200 + May 800 = 2000, repaid 200×5+250×2=1500, remaining 500, and an `.` text placeholder in August (skip month); فادي الشعيبات repays `=1000/3` (333.33/month × 3). July deductions: علي مطلق 250, مالك 300, وليد 400, فادي 333.33 — all match SALARY BK ✓.
- **Annual/Sick sheets are hour-balance ledgers**: daily hours taken (F:AJ), AI total, AJ رصيد بداية الشهر (fractional balances like 103.9978 → monthly accrual with residue), AK = AJ−AI, AL المحتسب = `IF(AK>=0, AI, AJ)` → **paid leave capped at available balance**. Annual!AM note: **"تم إضافة 24 بدل وفاه"** — 24h bereavement allowance credited into the balance (new leave type, بدل وفاة). SALARY reads **Annual!AL (capped)** but **Sick!AI (raw, uncapped)** — inconsistency.
- **Personal allowances BB**: hardcoded 100 (rows 34,39 the two مندوب), 485 (row 66 وليد, MM), 90, 50, and `=50+90` composites.
- **البدلات sheet**: per-employee row with C=roster description, D=scheduled-days count (A=14/16, B=17/18/19, M=26, T=27, MM=31, F=20, KK=22), daily area F:AJ (empty in July → all allowances BA=0), and AK = `COUNT(...)` over **hand-picked per-employee day ranges** matching that person's roster blocks — 20+ distinct hand-built range sets. General allowance therefore = attended-scheduled-days–driven, but the day selection is manual.
- **Payment-channel split sheets**: `نقدي` lists the 4 cash-paid employees (#4 ايمن, #16 عبد العظيم, #25 فادي, #40 وليد); `بنك` lists the other 36. Both sheets' template/header rows are **stale December-2025 copies** (dates 2025-12, GAS1/GAS2 4×4 templates, PH on 25 Dec) — recycled from a GAS workbook. Banks (SALARY BU): بنك الاسكان, البنك العربي, بنك الاتحاد, بنك الاسلامي الاردني, بنك القاهرة عمان, بنك صفوة الاسلامي, JDIB + نقدي; SWIFT codes in BT.
- BioTime linkage: the 36 employees in Transaction_July_2026.xlsx are precisely this Phosphate crew (ناجح المعايطة BioTime ID [10] = SALARY row 63; معاذ البشايرة [12] = row 61 …) → Phosphate hours come from Tajwal's own BioTime devices (Karaj/Restaurant), Type KK's odd block layout matches ناجح's punches.

---

## 4. Cementra Other Salary_7_2026.xlsx

Sheets: SALARY (150×83), الدوام, Friday, Sick (empty), سلف (50×4), خصومات (**empty but referenced**), 7_2026 (26×39).
Company BX: `شركة سمنترا (Cementra)`; القسم AS: `الراجحي-اقسام`. 20 SALARY rows (28–47), totals row 88 (C=23.875, D=300).

### 4.1 Hourly-wage model — **OBSERVED**

- C = **hourly rate**: 1.125 JD/h (17 rows), 1.25 (2), 2.25 (1). D = monthly allowance 25 JD (where granted). All نوع الدوام = يوميات; types M/KK both = 26 days / 208h required (Fridays off).
- **AV = AK × C (total hours × rate, flat)** — no OT premium at all (AW/AX/AY empty; هاني: 352h→396 JD flat despite Over_1=136h). Rest-day (Friday) work lands in AQ (Over_2; e.g. 40h = 5 Fridays) but is paid inside the flat total.
- **BA allowance = COUNTIF(الدوام basic-day block > 0)/26 × 25** → prorated on roster-day attendance: 1 day → 0.96; 10 days → 9.62; ≥26 → 25 (cap by construction).
- BG/BI sick & annual: same JPMC formulas (`/248 ×C /3`); all zero in July.
- BN → `VLOOKUP(..., خصومات!B:C, ...)` — the deductions sheet exists but is empty (0 rows) → all zero.
- All 20 paid by bank; all IBANs `JOxxJONB9999…` (Jordan Kuwait/National 9999 payroll-card series); 14 distinct persons.

### 4.2 Multi-contract rows (feeds س15/س48) — **OBSERVED**

**6 duplicate-person rows** created by appending `1` to the name: `احمد عبدالمنعم عطوه1`, `عتويل علي سالم 1`, `سعيد جمعة ابوالوفا حسنين1`, `محمد عبدالعزيز عبدالوهاب محمد1`, `احمد الشافعي الشبرواي محمد 1`, `صلاح ثروت الشبراوي1`. Each row = a **separate assignment/department** with its own hours, rate and allowance. عتويل علي سالم holds two rates simultaneously (2.25 and 1.25). Insurance (21.75) is charged on the **primary row only** (rows 28, 32, 34, 35, 40 — literal values, no formula): the duplicate row never carries ضمان → double-deduction avoided manually.

### 4.3 Insurance — **OBSERVED** (feeds س37)

No formula at all: **literal 21.75** (=290×7.5%) on 5 of 20 rows. Charged even at 130h/16 days attendance (row 34 سعيد, net collapses to 24.50 after 21.75 + 100 old advance). → July Cementra has **no threshold rule**, only manual practice on the registered 290 base.

### 4.4 The `7_2026` sheet — per-department assignment source — **OBSERVED**

Layout: الرقم, NAME, القسم, daily hours 1–31 (day-of-week row: WED..FRI), TOTAL (AI), راتب (AJ hourly), بدل (AK=25), Type (AL: KK/M), قيمة البدل (AM). 24 assignment rows:
- One row per person **per department** (عطوه: سلامه عامه صباحي + مسائي; عتويل: بناشر + غسيل تشحيم — both at 2.25 here although SALARY prices the second at 1.25 → **rate contradiction between source sheet and payroll**; same for احمد الشافعي: 2.25 in 7_2026 غسيل row vs 1.25 in SALARY).
- 16-hour double-shift days appear (e.g. هاني: 16h on many days; محمد عبدالجليل R=16, AB=16).
- **4 rows are Type "M" persons who are NOT in Cementra SALARY at all** (علي صالح المشاقبه, قيس البدارين, زيد مقبول المشاقبه, علاء المشاقبه) — monthly employees of another site doing extra shifts at Cementra; their allowance value AM is computed here (attended/26×25: 22.115, 0.962) but their pay is not in this workbook → **cross-site assignment scenario** (billed under Cementra, paid elsewhere). Departments: التشدير, الشافطه, تركيب شوادر, سلامه عامه (صباحي/مسائي), صيانه الاليات (غسيل/بناشر/تشحيم).
- **No trainee (تدريب التعبئة) rows exist in July** — the س47 trainee population from month 5 is absent this month.

---

## 5. Tadamon_Salary 7 2026.xlsx (التضامن)

Sheets: SALARY (92×79), الدوام, البدلات, Friday, Annual, Sick, السلف (44×35), SITE (86×45). القسم AS = `تضامن`. 36 employees (rows 27–62). Serial gaps (1,2,4,5,6,9,…48) = leavers; duplicate serial 9 used twice (rows 32, 53).

### 5.1 Site parameters — **OBSERVED**

- Types: **T = 10h × 26 days (Fridays off) = 260**; **TT = 10h × 31 days = 310**; **A = 12h × 25 selected days = 300**; **BB = 10h × 21 selected days = 210** (custom roster of عودة يوسف الذنيبات, خبير تفجير/blasting expert). 10-hour standard day (only site with 10h base).
- Header uniqueness: **BJ = راتب الضمان** (declared insurance salary — its own column!), BR = راتب الدوام, D = job title (سائق دنبر, مشغل وقن, خبير تفجير, مساح, طاهي, حارس…).
- **AV basic = IF(AK>=AL, C_full, (AM+AP)×C/AL)** → **full salary once total hours reach required; otherwise prorate**. In July every employee hit AK=AL → everyone got full salary.
- **AW OT = AN, and AN is typed manually in JD** (only 4 entries: 25, 25, 25, 87 — rows 28, 46, 54, 52). AX = AQ×10 (PH pay at 10 JD/h equivalent; unused in July). Continuity check AR reduced to `AM=AK` (no OT classes tracked).
- **BF sick = BE/2/248 × C → HALF rate** (third different sick rate across files!). BH annual = BG/248 × C full rate, **but BH is NOT included in the BI gross formula** (`BI = AV+AZ+BC+BD+BF`) — annual-leave pay computed and dropped; harmless in July (all BG=0) but a live bug. **OBSERVED**.
- **BK = IF(COUNT(days)>=14, BJ×7.5%, 0) for rows 27–58, but >=8 for rows 59–62** (the four newest employees) → **two different thresholds inside one sheet**. Base = BJ (290 default; observed 290, 300, 350, 500, 1000). 9 of 36 insured. **Edge case: معتز الكوز BJ=1000 > actual salary C=900** (insurance salary above real salary). محمد توفيق: BJ=1000, C=1300.
- Advances: السلف = yearly ledger like Phosphate **plus channel column AI=نقدي**, and **future installments pre-scheduled** (بشير: 50/month already typed through December; خلدون: 100/month, remaining 200). BQ = السلف remaining × (−1) (sign-flipped). #REF! in السلف col A rows 5, 9 (broken serial links).
- Link rot is worst here: BA/BE/BG source offsets differ per employee block (`R[-25]` … `R[-18]`, 8 variants) — every row insertion shifted the wiring for later rows.

### 5.2 SITE sheet — the raw site record — **OBSERVED**

- Same layout as SALARY but with the **real** daily record: بشير AK=270 (27 days incl. worked Fridays) vs SALARY's normalized 260; معتز SITE=270 vs SALARY 260 → **the SALARY daily block is normalized to the roster** (Friday work at Tadamon earns nothing extra), the SITE sheet keeps the truth.
- **Hire/transfer dates are appended inside the name string**: "رجب عبد الحميد سليمان\ 10-6-2026", "حسام جمال هاشم \4-5-2026", "احمد حسن حسن خليفه \1-5-2026", "محمد مقبل امين \1-5-2026", "صفوان معمر شوقي \26-6-2026".
- **"( يوجد بصمه )" ("has fingerprint") annotations** on 3 employees (سعد حمد العمامره, عبدالرحمن فايز الطراونة, محمد على حسن على) whose SITE rows are empty (AK=0) — those three clock on a fingerprint device, the site sheet does not track them, yet SALARY shows them at full required hours → **mixed attendance sources inside one site** (manual site log + fingerprint), merged by hand. (محمد على حسن على & عبدالرحمن الطراونة & سعد العمامره indeed appear as BioTime IDs 8, 68, 65 in Transaction_July_2026.xlsx — i.e., their fingerprint lives in the **Phosphate** BioTime device set.) **CONFIRMED cross-link**.

---

## 6. AMCO Housekeeping 7-2026 (xlsx + pdf)

### 6.1 xlsx — monthly consolidated timesheet — **OBSERVED**

Single sheet `7-2026` (data rows 9–161 + daily totals 162–165; rows 166–502 empty). **No money columns at all** — a pure hours statement. Structure: **3 rows per employee** (51 employees):
- `Regular` — 8h per attended day (partials appear: 5h on AC for employee 1; 7h etc.)
- `OT` — daily overtime hours (typically 2h → 10-hour days)
- `OT Holiday` — **Friday work as a single 10h figure** on Fridays (3,10,17,24,31 = cols G,N,U,AB,AI)
Columns: No., name (Arabic), C = category `Housekeeping` / `Expact Housekeeping` (expat vs local!), D = Hours Type, E:AI days 1–31, AJ = SUM total. Only formula: `AJ=SUM(E:AI)` (153 rows).
Daily totals block: row 162 grand total per day (e.g. day 1 = 417, day 31 = 346), rows 163–165 split by Regular (8655.5) / OT (2071) / OT Holiday (1759); month total 12485.5h.

### 6.2 pdf — NOT a print of the xlsx — **CONFIRMED**

32 pages = 1 Tejwal cover ("AMCO_H.K July-2026", handwritten mark) + **31 signed daily attendance sheets** ("Daily Attendance Sheet — International Tejwal for Investment Company", AMCO-HK), one page per day 1-7-2026 … 31-7-2026, signed/stamped by Company (AMCO), AMCO HR, and contractor Tejwal. Per-day columns: Ser, الاسم, NAME, JOB (**HK** / **SV** supervisor), IN, OUT, Working Time, OT HRS, OT TYPE (`N`), Place; a separate **NIGHT SHIFT section** (8 workers, 20:00→07:00, recorded as 8.0 + 2/3 OT on the entry-day page). Day-page totals reconcile exactly with the xlsx daily-totals row: 1-7: 336+81=417 = xlsx E162 ✓; 31-7: 279+67=346 = xlsx AI162 ✓ (2-7: 428.6 vs xlsx 429 — sub-hour rounding at consolidation, e.g. 6.3h and 4.3h partial days on 2-7).
→ Pipeline **CONFIRMED**: signed daily paper sheets (client-countersigned) → monthly consolidated xlsx (Regular/OT/OT-Holiday) → (payroll & billing elsewhere; AMCO workers' pay runs through other structures — many of these names hold advances in the JPMC workbook's company-wide سلف list).
Fractional day values (6.3, 4.3, 7.0) show early-leave partial days measured to tenths of an hour. OFF rows are greyed per day; the roster grew mid-month (39 day-shift rows on 1-7 → 41 on 31-7 with new hires like حماده سيد صالح بغدادي).

---

## 7. Transaction_July_2026.xlsx — BioTime raw punches (ingestion interface #1)

Sheet `20260804` (export date 4 Aug 2026), 1708 rows. **Report window: 2026-07-01 → 2026-08-01 23:59:59** (deliberately includes 1 Aug to capture month-crossing night shifts).

### 7.1 Exact schema — **OBSERVED**

- Row 1: `Transaction`; Row 2: `From <date> To <date>`.
- Per-employee **section header line in column A**: `Employee: <latin name> <arabic name>,,<gender> [<BioTime ID>]  Position: [<pos>]  Department: <dept name>[<dept id>]` — e.g. `Employee: Najeh Al Maeeteh ناجح المعايطة,,Male [10] Position: [] Department: قسم الميكانيك[1]`.
- Then a column header row and punch rows: **Date** (yyyy-mm-dd), **Time** (HH:MM), **Punch State** (`Check In`/`Check Out` — explicit state), **Mask** (`N/A`/`No`), **Temperature** (`N/A`), **Work Code** (0/blank), **Work Code Alias**, **Serial Number** (device serial), **Device Name**, **Data Sources** (`Device`). Punches are listed per employee in descending date order.
- 36 employees, BioTime IDs 8–68 **with gaps** (13,15,18,20–23,… absent) — IDs are a separate space from payroll job numbers → mapping table required. All 36 are the **Phosphate crew**; departments: قسم الميكانيك[1], قسم الحداين[2], قسم الكهرباء[3], قسم السواقين[4].
- 2 devices: `BRMC220860113` / **Karaj** (الكراج, 156 punches) and `BRMC225360022` / **Restaurant** (المطعم, 1404 punches) — an employee may punch on either (mixed within one shift).
- Data-quality: one employee's name field is mangled (`ibahemalqwsme` [11] = إبراهيم القواسمي); [16] has a stray Arabic diacritic prefix in the Latin name.

### 7.2 Punch statistics & pathologies — **OBSERVED** (drives the re-pairing algorithm)

- **798 Check In vs 762 Check Out** (matches the expected 798/762): 36 more ins than outs.
- Naive state-machine pairing over sorted punches yields **172 unpaired events** (double-ins, double-outs, trailing opens), **49 duplicate punches within ≤3 min of the same state** (some literally same-minute: معاذ البشايرة 05:57 & 05:57 on 3 Jul), and **13 short in→out pairs ≤5 min** (e.g. ناجح 06:00 in → 06:01 out on 2 Jul — the out of the previous night shift and a stray; عامر 18:06→18:08).
- **260 paired shifts cross midnight**; **9 cross the July→August month boundary** (e.g. ناجح in 31-07 17:44 → out 01-08 06:00; فادي الشعيبات 17:44→06:06; سعد العمامره 17:32→06:35), plus trailing 1-Aug evening check-ins — evidence for the **entry-day rule** (these hours belong to 31 July) and for why the export window extends into the next month.
- Long anomalies: shifts up to **20.7h** (عامر 07-07 06:10 → 07-08 02:50), 18.8h/18.2h (25–26 Jul), night-outs at 00:19/22:13.
- Typical day-shift punches ~05:30–06:10 in / ~18:00–18:45 out (12h+ presence for a 12h roster); evening crew ~17:20–17:50 in / ~06:00–06:40 out.

**INFERRED — re-pairing algorithm requirements**: (1) collapse same-state duplicates within a small window (≥3 min observed; suggest 5–10 min parameter); (2) do not trust Punch State alone — reconcile against the roster's expected shift window; (3) attribute a midnight-crossing pair wholly to the entry date (entry-day rule), with the س1 PH-night exception still open; (4) flag one-sided days for human review instead of silently dropping (172/1560 ≈ 11% of events need repair); (5) pull the export with a buffer into the next month.

---

## 8. FILO_20260815-101013.xls — Attarat client device (ingestion interface #2)

Old-format .xls, sheet `First In Last Out`, 213 data rows, exported 2026-08-15 10:10 (per filename), covering exactly **two days**: Friday 2026-08-14 (100 rows) and Saturday 2026-08-15 (113 rows) — i.e., a daily report with the previous day.

### 8.1 Exact schema — **OBSERVED**

Columns: **Employee ID** (badge), **First Name** (full name in one field), **Last Name** (always empty), **Department Code**, **Department**, **Date** (yyyy-mm-dd text), **Weekday**, **First Check In** (HH:MM), **Last Check Out** (HH:MM), **Total Time**.
- Badge formats: `TEJ###` (147 rows — Tejwal Housekeeping crew) and `TB###` (66 rows — TB1xx/2xx/3xx/4xx series, ITI-contractor-tagged Tajwal workers). 120 unique badges; 93 have rows on both days.
- Departments (client's own cost-center tree): 127 `Contractors - Tejwal Housekeeping` (144), 125 `ITI Contractors - MH Maintenance` (54), 147 `BMD-HESSB Running Maintenance` (7), 133 `Contractors - Gas - TEJ` (5), 130 `Contractors - ITI - SRIP - Boiler & Aux` (2), 122 `Contractors - TOPKEY - ITI - Boiler & Aux` (1) — the department string encodes the **billing bucket**.

### 8.2 The night-shift split — **CONFIRMED (212 of 213 rows)**

- **112 rows have only First Check In** (entry day: e.g. TB140 ايوب ابو شيخه Fri 19:34 in), **100 rows have only Last Check Out** (the same shift's exit on the next day's row: TB140 Sat 07:51 out), `Total Time` blank on all of them. The report never joins a shift across midnight — reconstruction is on us.
- The **single** row with both sides: `TEJ465 Omar Hamdy Hasan Nasr, 2026-08-14, in 16:51, out 16:52, Total 00:00` — a one-minute stray pair (mis-punch) that the device happily totals as 00:00. (The expected TB121-type example: `TB121 Hossam Ebraheem Hamad Elzoghby` row 1, Friday, out-only 16:01.)
- Day-shift workers show in ~08:16 Saturday with no out yet (report cut at 10:10).
- **ID mapping**: no field ties TB140 to the payroll job number; the person (ايوب محمد احمد ابو شيخه) exists in the company-wide سلف sheet as **#52100** — so badge↔job-number↔BioTime-ID↔statement-serial mapping must be maintained explicitly. **CONFIRMED requirement.**

**INFERRED — client-device ingestion spec**: parse xls (BIFF) FILO rows; group by badge; merge `out-only` row at date D with `in-only` row at date D−1 when `in > out` clock-wise (night shift); attribute merged hours to the entry date; treat sub-5-minute in/out pairs as noise; keep the client department string for billing attribution.

---

## 9. Unified parameterized rule set (July sites) — **INFERRED synthesis**

Per site parameters observed in July:

| Parameter | JPMC | Phosphate | Cementra Other | Tadamon |
|---|---|---|---|---|
| Pay model | шهري: C/248×(basic+Friday); يوميات: 14 JD/day | شهري: C/248×(basic+Friday); шифт/lump: C/المطلوب×basic | flat hourly C×total hours | full C if hours≥required else prorate (basic+Friday)×C/المطلوب |
| Base day length | 8h (11h presence typical) | 12h shifts / 8h monthly | 8h units (16h doubles) | 10h |
| OT 1.25 | monthly: dropped (unpaid!); يوميات: 1 JD/h flat | monthly/shifts ×1.25 on C/248; يوميات 1 JD/h (2 men 1.5 flat) | none (flat) | manual JD amounts |
| Rest-day class | ×1.5 monthly (Over_2) | ×1.5 monthly /×1.25 shifts | folded into flat 1× | not paid (normalized away) |
| PH class | ×1.5 (none in July) | ×1.5 (none in July) | none in July | AQ×10 JD (unused) |
| Friday ratio | manual weekly 8/16 & fractions | manual (M-type only) | none | included in prorate branch |
| Allowance proration | days/26 (or type-days) ×D | manual COUNT ranges (0 in July) | days/26×25 | BA=0 (sheet linked, unused) |
| Sick pay rate | 1/3 (÷248) | full (÷240) | 1/3 (÷248) | 1/2 (÷248) |
| Annual pay | 1/3 | full (÷240), capped at balance | 1/3 | full but not summed into gross (bug) |
| Insurance base | contract C | contract C | fixed 290 | declared راتب الضمان column |
| Insurance threshold | COUNT>16 | COUNT>=8 | none (manual) | COUNT>=14 and >=8 mixed |
| Rounding | TRUNC(net,2) for bank | TRUNC(BO,2) | TRUNC | TRUNC |

Requirements this implies: type-coded roster templates per month generated from a yearly pattern table (incl. 6h boundary days and PH markers); 4-class daily split identical everywhere; per-site multiplier/paymodel matrix; per-employee overrides (flat day-rates, hardcoded insurance, manual OT); allowance proration on roster-day attendance; leave-balance ledgers with caps and bereavement credits; yearly advance ledgers with scheduled installments and channels; payment channels bank/cash/wallet with wallet-provider + phone; multi-contract duplicate rows per department with single-primary insurance; cross-site assignment rows.

---

## 10. Insurance-threshold evidence table (س37, July)

| File | Rule as written | Base | Notes |
|---|---|---|---|
| JPMC SALARY BK | `COUNT(F:AJ)>16` (≥17 days) | contract C ×7.5% | 12/27 rows blank (unregistered); 1 override charged at 14 days (نديم, 45) |
| Phosphate SALARY BJ | `COUNT>=8` | contract C ×7.5% | zero-filled cells → deducted with 0 работ hours (مجدي, net −59.62) |
| Cementra SALARY BK | none — literal 21.75 | 290 | 5/20 rows, primary contract only, charged at 16 days |
| Tadamon SALARY BK | `COUNT>=14` rows 27–58; `COUNT>=8` rows 59–62 | راتب الضمان (290/300/350/500/1000) | insurance salary can exceed real salary (معتز 1000>900) |

Combined with month-5's `>15/>16/>=16` variants: **there is no single company rule** — the customer must define threshold, base, and counting semantics (zero cells!). Company share 14.25% never appears in these files (payroll side only carries the 7.5% employee share).

---

## 11. Contradictions found (with both sides)

1. **Sick-leave pay rate**: JPMC BG `=BF/248×C/3` (one-third) vs Phosphate BF `=BE/240×C` (full, and /3 variant on its own spare rows 85–86) vs Tadamon BF `=BE/2/248×C` (half) vs Cementra `=.../3`. Four values of the same legal benefit across four sites, plus intra-file conflict at Phosphate.
2. **Insurance thresholds** — see §10; Tadamon even mixes `>=14` and `>=8` in one column (SALARY BK rows 27–58 vs 59–62).
3. **Insurance base**: contract salary (JPMC/Phosphate) vs fixed 290 (Cementra) vs declared راتب الضمان column (Tadamon).
4. **Column labels vs data**: JPMC SALARY AX="الاجازة الرسمية" pays Over-ph while AY="إضافي 1.5 العيد" pays Over_2; Phosphate maps AO="ساعات الاجازة الرسمية"←Over-ph and AQ="إضافي 1.5 العيد"←Over_2 — i.e., the same header names bind to different hour classes per file.
5. **JPMC continuity check fails by design** for its 7 monthly employees (unpaid Over_1) while الدوام's own totals balance — the file contradicts its own control column (AR=False rows 29,34,35,36,37,47,54).
6. **Cementra rate discrepancy**: 7_2026 source prices عتويل's second assignment and احمد الشافعي's غسيل work at 2.25/h; SALARY pays those same assignment rows at 1.25/h.
7. **Roster type labels**: JPMC Roster sheet AJ codes disagree with SALARY E for the same names (احمد حسن العلي M1 vs M); SALARY's stale bottom block assigns him M5.
8. **Tadamon SITE vs SALARY dailies**: SITE (real record: 270h incl Fridays) vs SALARY normalized 260h — two different "actuals" for the same person/month (بشير, معتز).
9. **Annual vs Sick balance usage** (Phosphate): SALARY reads Annual!AL (capped المحتسب) but Sick!AI (raw uncapped).
10. **Zero vs blank semantics** decide insurance deduction (Phosphate rows 53 vs 42) — an accidental rule.

---

## 12. Behaviors present in files but ABSENT from the customer-approved v3 doc

1. **Mobile-wallet payment channel (محفظة)** — Orange Money / Zain Cash with wallet phone numbers in the IBAN field (JPMC rows 94,98,99,101–103,106,108,113–116,118).
2. **The JPMC parallel flat-rate statements Sheet1/Sheet1(2)** with per-department hourly rates 1.129/1.169 and cosmetic 12h-vs-11h daily displays over identical totals (س48 generalizes beyond the 2.5/3.125 case).
3. **Monthly staff Over_1 dropped (unpaid) at JPMC** and hand-reclassification of Over_2→Over_1 for one employee.
4. **Flat OT of 1 JD/hour for يوميات** (JPMC, Phosphate) and personal flat day-rates (20 JD/11h — احمد غنيمه; 1.5 JD/h overrides — طه حسن, عبد العظيم).
5. **Six-hour boundary Sundays across the whole year** in a machine-readable yearly roster (403-day plan, per-pattern monthly المطلوب table) — including that fixed-evening patterns (A2/B2) never have 6h days.
6. **Leave-balance ledgers** with fractional accrual balances, cap-at-balance rule (المحتسب), and **bereavement credit "تم إضافة 24 بدل وفاه"**.
7. **Yearly advance ledgers** with 2025 carry-over, per-month repayment schedule typed ahead (future installments pre-filled), `=1000/3` style installment math, and a channel column.
8. **Multi-contract duplicate rows via name+"1"**, insurance charged on primary row only; multi-rate person (عتويل 2.25+1.25).
9. **Cross-site assignment rows** in Cementra 7_2026 for monthly employees of other sites (allowance computed locally, salary paid elsewhere).
10. **Mixed attendance sources inside one site** (Tadamon "يوجد بصمه" employees fingerprinting on the Phosphate BioTime devices while colleagues are on a manual SITE sheet).
11. **Hire dates embedded in name strings** (Tadamon SITE) — no structured hire-date field anywhere.
12. **AMCO's 3-row Regular/OT/OT-Holiday timesheet** and its 31 signed daily PDF sheets with JOB codes HK/SV, night-shift section, tenth-of-hour partial days, and mid-month headcount growth.
13. **Negative net salary** (Phosphate مجدي −59.62) caused by insurance on zero work.
14. **Deleted/broken deduction sources** silently zeroed by IFERROR (JPMC BN → #REF!; Cementra خصومات empty).
15. **Company-wide advances list** (165 people across all sites) living inside the JPMC workbook, keyed by job number.
16. **Bank-amount truncation** (TRUNC to 2 decimals, not rounding) before payment.
17. **BioTime export includes 1 Aug on purpose** and FILO is a 2-day daily report — concrete ingestion-window rules.

---

## 13. Open issues for customer confirmation

1. Is the JPMC "monthly employees get no 1.25 OT" behavior policy or error? (AR=False rows; قصي's manual reclassification.)
2. What is the intended sick-pay rate (1/3 vs 1/2 vs full) and annual-leave rate — per site or company-wide? Is Tadamon's exclusion of annual pay from gross a bug?
3. Single insurance rule: threshold value, whether zero-days cells count, base salary definition (contract vs 290 vs declared), charging below threshold (نديم), and who is "registered" at all.
4. Meaning/derivation of Sheet1's AG/AH hour totals and the two flat department rates 1.129/1.169; why 12h vs 11h cosmetic dailies; which reference-number chain (BE vs BY) the client reconciles against (س48).
5. The 1 JD/hour يوميات OT rate and the 1.5 flat overrides — contractual?
6. Cementra: which rate is right for the second assignment (2.25 source vs 1.25 paid), and how should multi-contract totals feed insurance/limits (с15)?
7. Phosphate A1 vs A2 asymmetry: why fixed-morning gets 6h boundary days and fixed-evening doesn't; expected treatment when an employee flips mid-block (с6 confirmation of the generator rule).
8. Friday-ratio denominators for partial weeks/new hires (values 6.6666/5.333 imply worked/available×8 — confirm the exact "available" definition, feeding с10).
9. What legal entity pays which channel (bank vs wallet vs cash lists) — feeding с31/с38; and confirmation that "محفظة" is an approved channel.
10. AMCO: what payroll/billing consumes the consolidated timesheet, and what rates attach to Regular/OT/OT-Holiday and to HK vs SV.
11. FILO: confirm merge rule for in-only/out-only rows and the treatment of the 00:00 one-minute pair; confirm badge↔employee master mapping ownership.
12. عماد سامي (MM, 2882 JD): mgmt salary inside a site payroll — in scope?

---
*All cell references are to the July files listed in §0. Scripts used are under the scratchpad `scripts/` directory (`inventory.py`, `dump.py`, `formula_patterns.py`, `biotime_analysis.py`).*
