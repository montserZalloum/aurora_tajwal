# L2 — Excel evidence & verification scripts (the customer's real numbers)

Scope: `verification-scripts/05|07|08-filo`, `analysis/excel-05-analysis.md` (X5), `analysis/excel-07-analysis.md` (X7), `analysis/verification-analysis.md` (VA), the workbooks in `docs/files-sent-from-them/`, and the corpus gate (`tools/corpus/`, `api/test/corpus/`). All Arabic terms verbatim. JOD = Jordanian dinar.

## 1. Workbook inventory

Byte-identity check (`cmp`, run this lane): **all six** files in `docs/first-meeting/first-meeting-docs/` are byte-identical to the `docs/files-sent-from-them/` copies — `AMCO Housekeeping 7-2026.pdf`, `AMCO Housekeeping 7-2026.xlsx`, `Cementra Other Salary_7_2026.xlsx`, `JPMC & Shadeeh Salary_7_2026.xlsx`, `Phosphate_Salary_7_2026.xlsx`, `Tadamon_Salary 7 2026.xlsx` (the lane brief said 5 duplicates; there are 6 including the PDF). Sheet names/dims below from read-only openpyxl/xlrd inspection this lane; "what it holds" cross-checked against the unit docs.

| File | Month/cycle | Site/client | Kind | Sheets (name → rows×cols, holds) | Pay models | Emp rows | Verification unit | Domains |
|---|---|---|---|---|---|---|---|---|
| `Cementra Other Salary_5_2026.xlsx` | 5/2026 | Cementra (other) | payroll sheet | `SALARY` 150×83 main grid; `الدوام` 61×238 classification mirror (6 blocks); `Friday` 87×50 نسبة الجمعة F1..F6+eid; `Sick` 28×3; `سلف` 207×3 advances ledger; `خصومات` 1×3 (empty); `5_2026` 24×40 daily field sheet | يوميات only (pattern KK 31d/248h, 0 rest days) | 12 (10 persons) | `05/cementra-other` | D2 D3 D4 D5 D6 D9 |
| `Cementra Salary_5_2026.xlsx` | 5/2026 | Cementra (main) | payroll sheet | `SALARY` 157×83; `الدوام` 62×238; `Friday` 87×50; `Sick` 28×3; `سلف` 207×4; `خصومات` 1×3; `Sheet1` 63×57 contradicting parallel sheet | 39 شهري (M 21d/168h) + 22 يوميات (K 31d) | 61 (60 persons) | `05/cementra-main` | D2 D3 D4 D5 D6 D9 |
| `GAS_Salary_5_2026.xlsx` | 5/2026 | GAS | payroll sheet | `SALARY` 150×79; `الدوام` 61×238; `Friday` 87×50 (dead); `Sick` 28×3; `سلف` 207×4; `خصومات` 5×4; `Sheet1` 18×57 parallel sheet | 12 شفتات (GAS1 156h / GAS2 144h) + 5 يوميات (K) | 17 | `05/gas` | D2 D3 D4 D5 D6 D9 |
| `Golden Salry_5_2026.xlsx` | 5/2026 | Golden (المثلث الذهبي) | payroll sheet | `SALARY` 151×80; `الدوام` 61×238; `سلف` 236×5 (empty); `Friday` 86×49; `Annual` 64×41; `SICK` 64×38; `الخصمات` 62×38 | 9 شهري (M 168h) + 2 شفتات (S1 256h / S2 240h, single-person 16h patterns) + 3 يوميات (K 27d×12=324h) | 14 | `05/golden` | D2 D3 D4 D5 D6 D9 |
| `Maint_Salary_5_2026.xlsx` | 5/2026 | Maint/MHD @ OMCO | payroll sheet | `SALARY` 145×79; `Friday` 87×50; `الدوام` 61×238; `Annual` 61×37 (empty); `Sick` 28×4; `سلف` 207×4; `خصومات` 5×4; `May 2026 MHD Maint. MP (2)` 96×38 **client roster** (D/N/OFF codes); `Sheet1` 44×57 parallel billing sheet | شهري only (21 patterns, 19 used) | 42 | `05/maint` | D2 D3 D4 D5 D6 D9 |
| `Shutdown Salray 4_5 2026.xlsx` | cycle 13/4→17/5 2026 | Shutdown (شتداون) @ OMCO/AMCO | payroll sheet (free-date cycle) | `المباشرات` 366×69 commencements source doc; `DATA` 941×68 raw hours (31 source sheets); `All (Salary)` 460×55 main; `السلف المصدر` 519×7 vouchers; `السلف تجميع` 334×5; `الدوام` 573×237 (dead mirror) | مقطوع-like flat: `(اليومية÷12)×Σhours`, 9 personal rates 17–80 JOD/day | 456 (452 real; 4 ghost rows) | `05/shutdown` | D2 D4 D6 D9 (D3/D5 absent — no roster) |
| `Cementra Other Salary_7_2026.xlsx` | 7/2026 | Cementra (other) | payroll sheet | same skeleton as May (`SALARY` 150×83, `الدوام`, `Friday`, `Sick` 1×3 empty, `سلف` 50×4, `خصومات`, `7_2026` 26×39 daily sheet) | يوميات only (M/KK 26d/208h) | 20 (14 persons) | `07/cementra` | D2 D3 D4 D5 D6 |
| `JPMC & Shadeeh Salary_7_2026.xlsx` | 7/2026 | JPMC & الشيدية | payroll sheet | `SALARY` 149×79; `الدوام`; `Friday` 92×50; `Sick` 10×3; `سلف` 165×4; `Roster` 41×50 (D/OFF per day); `Sheet1` + `Sheet1 (2)` 28×57 two stale snapshots; reference table rows 92–118 | 18 يوميات + 9 شهري (patterns M/K/M1..M5) | 27 | `07/jpmc-shadeeh` | D2 D3 D4 D5 D6 |
| `Phosphate_Salary_7_2026.xlsx` | 7/2026 | Phosphate | payroll sheet | `SALARY` 100×82; `الدوام` 61×237; `البدلات` 85×40 (broken); `Friday` 85×48; `Annual` 61×41; `Sick` 61×38; `السلف` 61×34 yearly ledger; `نقدي`/`بنك` 90×78 stale Dec-2025 snapshots; `Roster` 11×405 **yearly calendar 2026-01-01→2027-02-07** (the س6 file) | 32 شفتات (A1–A4 168h / B1–B4 204h crews + M/T/MM/KK/F) + 7 يوميات (dead branch) + 1 شهري | 40 | `07/phosphate` | D2 D3 D4 D5 D6 |
| `Tadamon_Salary 7 2026.xlsx` | 7/2026 | Tadamon (تضامن) | payroll sheet | `SALARY` 92×79; `الدوام`; `البدلات` 85×40 (broken); `Friday` 85×48 (locked); `Annual`; `Sick`; `السلف` 44×35 yearly ledger; `SITE` 86×45 frozen copy of a WhatsApp-received external file | no «نوع الدوام» branching — all-or-prorate (T 26d/260h, TT 31/310, BB 21/210; A 25/300 unused) | 36 | `07/tadamon` | D2 D3 D4 D5 D6 |
| `AMCO Housekeeping 7-2026.xlsx` | 7/2026 | AMCO housekeeping | hours sheet (no payroll) | `7-2026` 502×36: 51 employees × 3 rows (Regular/OT/OT Holiday), days E..AI, totals rows 162–165; 2,246 manual cells, zero grid formulas | none — hours only (REG 8,655.5 + OT 2,071 + OT-Holiday 1,759 = 12,485.5h) | 51 (HK 35 + Expact HK 15 + SV 1) | `07/amco-housekeeping` | D2 D4 D5 D9 |
| `AMCO Housekeeping 7-2026.pdf` | 7/2026 | AMCO | signed attendance sheets (scanned, 18.6 MB, 32 pages: 1 cover + 31 daily sheets, triple-signed) | — external source for the xlsx | — | 51/sheet | matched inside `07/amco-housekeeping` (1,581 cells) | D4 D9 |
| `Transaction_July_2026.xlsx` | 1/7→1/8 2026 | Phosphate site (devices «Restaurant» BRMC225360022, «Karaj» BRMC220860113) | BioTime fingerprint export | `20260804` 1708×10: 37 employee blocks; cols Date, Time, Punch State, Mask, Temperature, Work Code, Work Code Alias, Serial, Device, Data Sources; 1,560 punches (798 In / 762 Out), zero formulas | — | 37 employees (ميكانيك 16, سواقين 11, كهرباء 6, حدادين 4) | `07/transaction-fingerprint` | D2 D4 D5 D6 |
| `FILO_20260815-101013.xls` | 14–15/8/2026 (exported 10:10) | Attarat (عطارات) device | FILO fingerprint export (legacy BIFF; xlrd only) | `First In Last Out` 214×10: Employee ID, First Name, Last Name, Dept Code, Department, Date, Weekday, First Check In, Last Check Out, Total Time; 213 data rows, zero formulas | — | 120 distinct badges (`TEJ###` ×147 rows, `TB###` ×66) | `08-filo` | D4 D5 D11 |
| `old hr system.docx` | — | — | housekeeping | 45,862 bytes of `word/document.xml` with **no extractable text** — image/screenshot-only document (this lane, read-only zip inspection) | — | — | none | D? (unusable as evidence as-is) |

Coverage note (`05/README.md` §الحالة): **no month-6 file exists in the batch**, and the regular Attarat/Phosphate files for months 5 and 6 were never sent — requested from the customer.

## 2. Verification unit catalogue

Method (both READMEs): one script per sheet, rebuild the whole sheet from raw inputs and compare **cell-by-cell** (no sampling); openpyxl-only; **exit 0 = full match, 1 = any diff**; report `.txt` written beside the script. "Done" criteria (`05/README.md` §معايير, `07/README.md` §معايير): (1) recompute every computed cell, never copy the file's own result; (2) **mandatory sabotage test** — mutate a raw input inside the package XML directly (openpyxl save would drop formulas); (3) every off-formula cell listed explicitly with its dinar delta; (4) `تحقق برمجي.md` documents proven rules + problems + open questions; (5) if an external source exists it is the matching authority, not the file itself; (6, July) compare only what the evidence can bear (attendance days, not derived hours).

| Unit | Input file(s)+sheets | Recomputes | Cells matched (report) | Result | Sabotage test | Exceptions / hand overrides | Domains |
|---|---|---|---|---|---|---|---|
| `05/cementra-other` | `Cementra Other Salary_5_2026.xlsx`: SALARY, الدوام, Friday, Sick, خصومات, سلف, `5_2026` | full pay chain from day grid; totals 2,314h / net 2,545.35 | **2,766**, 0 diffs | ✅ exact | ✅ `اختبار التخريب.py` 6 edits (day hour G28, KK roster H5, rate C33, allowance D35, SSC BK35, Friday!AN27) → 136 cells caught | 3 allowance cells +12.48; SSC 21.75 manual ×N (once per person); عتويل rate conflict 248.00; report §[4] | D2 D3 D4 D5 D6 D9 |
| `05/cementra-main` | `Cementra Salary_5_2026.xlsx`: SALARY, الدوام, Friday, Sick, سلف, Sheet1 | full chain; 13,350h / net 16,174.02 | **18,295**, 0 diffs | ✅ exact | ✅ 8 edits → **808 cells** caught | SSC formula deleted 13 rows = 217.50 forgone; نسبة الجمعة deleted in all 22 يوميات rows (458.61h); advances +20/−100/+100; BE فروقات 10 rows +108.36 (incl. −40 clawback); row 88 live outside totals (50.00) | D2 D3 D4 D5 D6 D9 |
| `05/gas` | `GAS_Salary_5_2026.xlsx`: SALARY, الدوام, Friday, Sick, سلف, Sheet1 | first live شفتات; 1,586.35h / net 2,438.25 | **5,262**, 0 diffs | ✅ exact | ✅ 9 edits → 177 cells | advance formula deleted on exactly the 4 vouchered rows (200.00); sick SUMIF zeroed on the 1 matching row (18.71); SSC hardcoded 21.75 ×4 (2 below threshold = +43.50); dual-denominator defect 347.00 | D2 D3 D4 D5 D6 D9 |
| `05/golden` | `Golden Salry_5_2026.xlsx`: SALARY, الدوام, Friday, Annual, SICK, الخصمات, سلف | 3 pay rules in one file; 3,380.17h / net 7,795.78 | **12,688**, 0 diffs | ✅ exact | ✅ 7 edits → 163 cells | **22 deleted-formula cells**: money columns deleted rows 28–31 ⇒ **786.96 never paid** + continuity check AR deleted in same rows; BI40=274.78 manual (zero-hour gross); BM30=96.98 voucherless; SSC thresholds ≥16/≥12/≥8/deleted per row | D2 D3 D4 D5 D6 D9 |
| `05/maint` | `Maint_Salary_5_2026.xlsx`: SALARY, الدوام, Friday, Annual, Sick, سلف, خصومات + client roster `May 2026 MHD Maint. MP (2)` + Sheet1 | all-شهري sheet; 8,962.50h / net 27,433.17; roster grids derived from client D/N/OFF | **17,343**, 0 diffs; client roster match 39×31 days 0 diffs | ✅ exact | ✅ 8 edits → 263 cells | 9 out-of-formula cells: SSC manual copies from dead block (45/75, 22.5/96, **300/0**, 0/30); BN63=200 & BN66=12.90 voucherless deductions; **holiday paid twice 2,832.64** | D2 D3 D4 D5 D6 D9 |
| `05/shutdown` | `Shutdown Salray 4_5 2026.xlsx`: All (Salary), DATA, السلف المصدر, السلف تجميع, المباشرات, الدوام | single rule `AP=(rate÷12)×Σhours` + SUMIF-by-name hours; 74,850.50h / net 165,604.21 | **31,208**, 0 diffs | ✅ exact | ✅ 10 edits → 51 cells, 18 independent fingerprints | 17 hand-written rates net +1,041.54 (worst r418: 313.33 underpaid vs DATA & المباشرات); advances 6,470 «سلم لم توزع»; totals imbalance 581.08; DATA dual price layers 84,500.13; filter-hidden 42,368.42 | D2 D4 D6 D9 |
| `07/cementra` | `Cementra Other Salary_7_2026.xlsx`: SALARY, الدوام, Friday, سلف, `7_2026` | 3,026h / net 3,148.81 | **4,523**, 0 diffs | ✅ exact | ⚠️ documented (25 cells caught) but **script not saved** | SSC 21.75 manual ×5; advances 100/300/50 manual; old advances 100×2 | D2 D3 D4 D5 D6 |
| `07/jpmc-shadeeh` | `JPMC & Shadeeh Salary_7_2026.xlsx`: SALARY, الدوام, Friday, Sick, سلف, Roster | 7,885.5h / net 13,894.82 | **8,375**, 0 diffs | ✅ exact | ⚠️ documented (22 cells) **not saved** | **37 overrides**: AN deleted in 7 rows ⇒ 385.5 OT h ≈ 1,185.03 unpaid; SSC deleted 12 rows; احمد غنيمه special `AV=(20/11)×hours` (627.27 vs 434.00); 6 manual advances; 7 pattern codes hand-overwritten | D2 D3 D4 D5 D6 |
| `07/phosphate` | `Phosphate_Salary_7_2026.xlsx`: 10 sheets incl. yearly Roster | 7,977.5h / net 40,416.08; Roster calendar vs pattern block 8/8 patterns | **15,485**, 0 diffs | ✅ exact | ⚠️ documented (5 inputs → **138 cells**) **not saved** | 43 overrides: rows 38/42 يوميات branch hand-edited ×1.5; personal allowances BB ×9; BM=102; مجدي صبح negative net **−59.625** (zeros counted as days ⇒ SSC on zero hours) | D2 D3 D4 D5 D6 |
| `07/tadamon` | `Tadamon_Salary 7 2026.xlsx`: SALARY, الدوام, Friday, البدلات, Sick, Annual, السلف, SITE | all-or-prorate pay; net 18,633.50 (full) vs 12,812 (filtered) | **10,659**, 0 diffs on pristine file | ✅ exact — **but the report on disk is the sabotaged run** (129 diffs listed) | ✅ `اختبار التخريب.py` (6 edits, XML surgery) → 129 cells | 13 manual inputs; OT 162.00 paid to 4 people with zero computed OT; SSC dual thresholds ≥14/≥8 with manual base BJ (26 passed-threshold rows deducted 0); annual leave computed but excluded from gross | D2 D3 D4 D5 D6 |
| `07/amco-housekeeping` | `AMCO Housekeeping 7-2026.xlsx` `7-2026` + scanned PDF (transcribed inside the .py) | 281 computed cells + formula-text audit of 281 sum chains + 32 consistency checks; **1,581 cells matched vs signed PDF** | 281 + **1,581**, zero arithmetic diff; 3 notation diffs («6.3»/«4.3» = 6.5/4.5) | ✅ exact | ✅ 6 edits → 22 chain cells + 6 PDF diffs; re-runs pristine file to restore good report | signed total **12,484.9** vs computed **12,485.5** — the signed paper is arithmetically wrong (Δ0.6); day-12 sheet headcount prints 36 over 35 rows | D2 D4 D5 D9 |
| `07/transaction-fingerprint` | `Transaction_July_2026.xlsx` `20260804` + Phosphate + Tadamon workbooks | structure line-by-line + constants value-by-value; pairing reconstruction; attendance-day match vs both sheets | 1,560 punches verified; **1,108/1,147 attendance cells (96.6%)**: Phosphate 1,050/1,054 (**99.6%**), Tadamon 58/93 | ✅ (as evidence audit) | ✅ 6 punch edits → 9 faults in 4 sections | 148/1,560 punches (9.5%) outside any valid shift: 56 orphan outs, 12 orphan ins, 80 ignored duplicates; two ~24h-loop badges; Tadamon 33/36 rows unsupported (369.23 JOD) | D2 D4 D5 D6 |
| `08-filo` (13th unit, outside the "12") | `FILO_20260815-101013.xls` `First In Last Out` | structure value-by-value + night-pairing reconstruction (15 pairs) + ledger closure 213 = 2×15+1+97+85 | 213 rows; expected counts all match | ✅ exact | ✅ 6 SST byte-surgery edits, 6/6 caught by section name | 99.5% rows severed at one end (112 in-only, 100 out-only); 1 noise pair (60 s, device wrote 00:00); 97 ins cut by the 10:10 export | D4 D5 D11 |

Sabotage-presence caveat (VA §0; `07/README.md` criterion 2): 07/cementra, 07/jpmc-shadeeh, 07/phosphate document sabotage runs in their `تحقق برمجي.md` but no `اختبار التخريب.py` was archived — the repeatability expectation is unmet for those three. Tadamon's saved report is the sabotage run (VA §0).

**The corpus parallel-run gate (PRD §8.2)** — how the 12 units became automated fixtures (`tools/corpus/README.md`; `api/test/corpus/harness.ts:39-62`): `tools/corpus/units/<month>-<slug>.py` extract each workbook into five committed JSONs per unit (`inputs/expected/exceptions/profile/manifest.json` under `api/test/corpus/units/<slug>/`); `inputs` = formula-less cells, `expected` = cached formula values; names mapped once by hand (`person_map`, ghosts/twins explicit — never joined at run time, INV-8). The TS harness re-implements the same contract (a hand-written `_smoke` fixture proves parity), runs the real payroll engine (`createPayrollRunService().start` + settlements, `harness.ts:1193-1243`), replays documented manual overrides via two actors, and diffs `payslip_line.exact_amount`/`settlement.net_payable` with Decimal tolerance ≤1e-9 (`harness.ts:1447-1479`). Every difference must bucket into (a) documented override, (b) one of ten expected deltas (`expected-deltas.json`, five computed by `derive*` functions — "a gate that asserts a number nobody derived is the v1.0 failure repeated", `tools/corpus/README.md:97-99`), (c) declared `accepted_differences`, or (d) phase-blocking defect. The two no-money units use `hours-diff.ts` (AMCO REG/OT/OTH hours; fingerprint per-day presence). FILO is not one of the 12; its TS-side proof is `api/test/gates/p3/filo-verification-unit.spec.ts` over `filo-aug.json`. Known fixture defect under burn-down T27: July extractors wrote monthly hours into `hours_per_day`; `cover-hours.ts` snaps modal grid hours to legal 8/12/16 covers.

## 3. Formulas per site and pay model (the calculations QA must reproduce)

### 3.1 The one invariant — daily classification (D5)

Byte-identical formula blocks in every payroll sheet except shutdown: **Basic** = `R="PH"→0; R=0→0; else MIN(actual, roster)`; **Over_1** = `MAX(actual−roster, 0)`; **Over_2** (rest-day work) = `roster=0 AND actual>0 → actual`; **Over-ph** (عيد) = `R="PH"→actual`; continuity `Basic+OT1+OT2+OverPh = Σactual` checked per row (SALARY!AR). Pointers: X5 §0.1, X7 §1.1 (extracted from GAS `الدوام!AK2/BR2/CY2/EF2`), VA §13 invariant 1 — "confirmed 10×" (`05/README.md` §ما ثبت, `07/README.md` §ما ثبت). PH contributes 0 to «المطلوب» (X7 §1.1). **Shutdown has no classification at all** (all six «الدوام» grids empty — `05/shutdown/تحقق برمجي.md`; `05/README.md:66`).

### 3.2 Pay-model matrix (site × pay model)

| Site (unit) | Model | Basic | Overtime | Rest-day work | Holiday (PH) | Denominators | Pointers |
|---|---|---|---|---|---|---|---|
| Cementra Other 5+7 | يوميات | **all hours flat × per-person rate from col «راتب»** (1.125/1.25/2.25 JOD/h) | no premium (column deleted; 402 OT h @1.0 in May) | same flat | dormant ×(rate/248×1.5) | — | `05/cementra-other/تحقق برمجي.md` #4; `.py:362`; X5 §4; X7 §4.1 |
| Cementra main 5 | يوميات (22) | rate **hardcoded `18/16`=1.125**; col «راتب» (290) unread | same 18/16, no multiplier (2,586h = 2,909.25) | ×1.5-equiv n/a | ×1.5 | — | `05/cementra-main` md #1-2; `.py:66,411`; VA §8 |
| Cementra main 5 | شهري (39, M 168h) | `(راتب÷248)×(basic+نسبة الجمعة)` | ×1.25 | ×1.5 (104h=182.42) | ×1.5 (472h=827.90) | 248 = 8×31 | md #3; `.py:409-422` |
| GAS 5 | شفتات (12) | `basic × (راتب÷مطلوب النمط)` — GAS1 **156**, GAS2 **144** | ×(راتب÷**248**)×1.25 | ×(راتب÷248)×1.25 | ×(راتب÷248)×1.5 | **split: pattern for basic, 248 for premiums** ⇒ PH hour (1.754) cheaper than plain hour (1.859/2.014); 347.00 JOD live | `05/gas` md #1; `.py:407-421`; VA §9 |
| GAS 5 | يوميات (5) | `(basic÷8)×14` = 1.75/h | **`AW=AN` — hours as dinars, 1 JOD/h** (50.12 paid vs 109.64 due) | 1 JOD/h | 1 JOD/h | day=8h, day rate 14 | `.py:71,405/413`; md #3 |
| Golden 5 | شهري (9) | `(راتب÷248)×(basic+جمعة)` | ×1.25 | ×1.5 | ×1.25 in live formula (dormant; zero PH cells) | 248 | `05/golden` md #4; `.py:533-553`; X5 §5 |
| Golden 5 | شفتات (2, S1 256/S2 240) | `basic × (راتب÷نمط)` — full roster ⇒ exact salary | ×1.25 on 248 | **×1.25** | — | pattern vs 248 | `.py:533-553` |
| Golden 5 | يوميات (3, K 27d×12) | `(basic÷12)×(راتب÷27)` = 1.3889/h | on hardcoded **290** base ⇒ effective **1.05×** not 1.25× | **1 JOD/h flat** (حقّه 2.08) | — | 27, 248-on-290 | md; `.py:535,546,553`; VA §10 |
| Maint 5 | شهري (42, 21 patterns) | `(راتب÷248)×(basic + AP channel)` | ×1.25 | ×1.5 | **×1.5 hardcoded for all** (1,289h = 4,499.12) | 248 | `05/maint` md #1,#3; `.py:299,683-688` |
| Shutdown cycle | (no classes) | **`gross = (اليومية÷12) × Σhours`** — one rate, one hour price; day = **12h**; 9 rates 17/20/25/30/35/40/45/80 + 0 | none | none | none | ÷12 | `05/shutdown` md «قاعدة الأجر»; `.py:330`; X5 §10.1 |
| Cementra 7 | يوميات (20) | all hours × 1.125/1.25/2.25 | flat | flat | — | KK 26d/208h | `07/cementra` `.py:328-332`, doc rule 2 |
| JPMC 7 | يوميات (18) | `(basic÷8)×14` | 1 JOD/h (`AW=AN`) | 1 JOD/h | ×1.5 (dead, no PH in July) | — | `07/jpmc-shadeeh` `.py:471`, doc rule 2 |
| JPMC 7 | شهري (9) | `(راتب÷248)×(basic+جمعة)` | ×1.25 | ×1.5 | ×1.5 | 248 | `.py:469,503-506`, doc rule 3 |
| Phosphate 7 | شفتات (32) | `basic × (راتب÷مطلوب النمط)` (A-crew 168, B-crew 204 …) | ×(راتب÷248)×1.25 | ×(راتب÷248)×**1.25** | ×1.5 | pattern vs 248 | `07/phosphate` `.py:516,553-559`, doc rule 2 |
| Phosphate 7 | يوميات (7) | **dead branch**: `IF(AU="يوميات",(C/AL)*AM, AM*(C/AL))` = computed exactly as شفتات | 1 JOD/h | 1 JOD/h | — | — | doc §3; report §[4]:122-133; VA §3 |
| Tadamon 7 | (no dtype) | **`AV = IF(AK≥AL, C full, (AM+AQ)×(C÷AL))`** — full salary once pattern hours met, else prorate; 35/36 met exactly; guard compares AK but numerator is (AM+AQ) | manual AN, `AW=AN` no rate (162.00 to 4 people with zero OT) | AQ empty; `AX=AQ×10` dead | AO empty | patterns T 260 / TT 310 / BB 210; **base day 10h** (only site) | `07/tadamon` `.py:467-476`, doc rule 2, §8; VA §4 |
| AMCO 7 | (hours only) | calendar-pure: Friday ⇒ `OT Holiday`, all else Regular+OT; day = 8+2; OT = f(checkout) (19:00⇒2, 20:00⇒3, 17:00⇒0) | — | — | "Holiday" **means Friday**, not official PH | — | `07/amco-housekeeping` doc §1; report §[8]; X7 §6 |

يوميات count: **six structurally different implementations** across the corpus (VA §13 invariant 5, §17 item 2). Common thread (`05/README.md:49`): **no real OT multiplier in any of them** — in GAS/Golden OT is cheaper than the plain hour.

### 3.3 «نسبة الجمعة» and the 248-completion rule

- Weekly tier rule (Cementra main, only file computing F by formula): over a 6-day Sat–Thu window, worked days ⇒ credit **6→8h, 5→6.66, 4→5.33, 3→4, else 0**; only 3 of 6 slots alive, 1 manual (Friday 1 May — week in April), F6 absorbed by the 48h eid lump (X5 §6; `05/cementra-main` md #7; `.py:132 week_credit`). Formula deleted in all 22 يوميات rows (458.61h).
- **Reinterpretation (Maint, the decisive file)**: «نسبة الجمعة» is **not a Friday ratio — it is the rest-day allowance**: filled slot count = rest days in the person's roster (37/42 rows; MHD8's rest days are 12/13/26/27, no Friday); **strict cap slots + roster hours + eid allowance ≤ 248** — zero violations in 42 rows, 10 exactly at cap; individual slot values are manual judgment (65/157 = 41% reproducible from attendance) (`05/maint/تحقق برمجي.md` «الاكتشاف الأهم»; VA §11; `05/README.md:43`).
- **248-completion**: M = 168 roster + 32 Friday + 48 eid = 248 = 8×31; leave hours plug absence gaps exactly (7/8 Golden monthlies at 248) — leave is computational filler here (`05/golden` md #1; VA §10, §18 item 2).
- «اليومي ما إله جمعة» — daily-wage workers get no Friday credit: confirmed in Cementra-Other, JPMC, Phosphate, Golden; Tadamon's Friday sheet locked (untestable) (`07/README.md:61`).
- Two-rest-day rule: 16h/week slot (Maint عوني نعوم F1–F3=16, F4=9.6=16×3/5 ⇒ denominator 5 available days; JPMC M1 rows 46–47=16) (X5 §6; X7 §1.3).

### 3.4 Holiday (عيد) allowance — 48h, paid twice

Manual flat **48h (= 6 days × 8)** entered in `Friday!AV`, flows to SALARY!AP at rate **1.0**, **plus** actually-worked PH hours paid again ×1.5 — the rule, not an exception:

| Unit | Lump paid | ×1.5 on worked PH | Double-paid | Pointers |
|---|---|---|---|---|
| Cementra main 5 | 36/38 monthlies × 48h; the 2 deprived (1–2 days attendance) got **zero** — manual cutoff, no proration | 472h = 827.90 | 8h per recipient (Friday 29 May inside F5) | `05/cementra-main` md #6; VA §8; `05/README.md:52` |
| Maint 5 | 39 × 48h = 1,872h = 4,227.10 | 1,289h = 4,499.12 | **1,219h ≈ 2,832.64 JOD** (38/39 got both; the 3 deprived = exactly the 3 terminated, written in the bank column) | `05/maint` md «أخطر» #1; report [13](أ)(ب); VA §11 |
| Golden 5 | 8 × 48h via AP @1.0 | rest ×1.5 on eid days for 4 workers (107.96–175.40 each) | 64h ≈ **142.74** (F5 already pays Friday 29) | `05/golden` md #2; report [10](ب)(ج); VA §10 |
| GAS 5 | none — single payment (×1.5 only) | 223.65h | — | `05/gas` md #7 |

PH branch ×1.25 defined but unused in Golden (`05/README.md:56`); in July the PH branch is dead everywhere (no official holiday — `07/README.md:49`).

### 3.5 Leave pay (sick/annual) — four rules

| Unit | Rule | Money evidence | Pointers |
|---|---|---|---|
| Cementra main 5, JPMC 7, Maint 5, Cementra 7 | `hours ÷ 248 × راتب ÷ 3` | Maint: 144 sick h paid **109.68 vs 329.03** (4 employees, e.g. (48÷248)×600÷3=38.71) — first live ÷3; JPMC row 32 deviant `/240` (29.00 vs 28.06) | `05/maint` md #4 `.py:693,708`; `07/jpmc` `.py:523-526`; X5 §7 |
| Phosphate 7 | `÷240 × راتب`, **no ÷3**; sick read raw (`Sick!AI`), annual balance-capped (`Annual!AL`) — asymmetry; spare rows hold a `/3/240` variant (intra-file contradiction) | leave hour 3.3% dearer than monthly hour | `07/phosphate` `.py:596-597`, doc §4; X7 §3.4 |
| Tadamon 7 | sick `÷2 ÷248`; annual ÷248 **computed but excluded from gross** (`BI=AV+AZ+BC+BD+BF`) | live bug | `07/tadamon` `.py:529-536`, doc §7 |
| Golden 5 | full rate, no division, balance-capped `IF(remaining>0, taken, prior)` | — | `05/golden` md #7 `.py:581-584` |
| GAS 5 | ÷3 formula present; suppressed by hand on the only live row (18.71) | BF41 manual 0 | `05/gas` md #2 |

Key identity (X5 §7): `h/(8×days)×C/3` with 24h-per-day encoding = one full day's salary per leave day — the ÷3 cancels the 24h encoding, not a pay cut. Stale hardcoded denominators in template rows: sick `/240` rows 76–88 and annual `/248` rows 75–88 in Cementra main (`05/README.md:89`).

### 3.6 Social security (الضمان) — one rate, seven thresholds, four bases

Employee share **7.5%** everywhere; company share 14.25% appears in no file (X7 §10). Canonical table: VA §14 (س37 evidence); `05/README.md:50,58`; `07/README.md` matrix row.

| Unit | Threshold (coded) | Base | Application reality | Pointers |
|---|---|---|---|---|
| 05 cementra-other | template `>16` disabled | 290 flat ⇒ 21.75 | manual list, once per person; 4 above threshold uncharged | md #6; report [5] |
| 05 cementra-main | `≥16` live | 290 | **deleted in 13 rows = 217.50 forgone** (12/13 يوميات; 10 same-profile يوميات charged) | md #9 `.py:456`; report [5] |
| 05 gas | `>8` rows 28–46 vs `>16` template rows 47–80 (split inside one column) | 290 | 4 hardcoded 21.75, 2 below threshold (+43.50) copied from stale block | md #6 `.py:452-456`; VA §9 |
| 05 golden | per-row `≥16`×7 / `≥12`×1 / `≥8`×3 / deleted×4 | **full salary** (500→37.5, 960→72) | manual list | report [10](د); md #6 |
| 05 maint | `>15` (row 87 `>=16`), single counter COUNT(F:AJ) | full salary | 4 manual copies from dead block: 45/75, 22.5/96, **300/0** (15% of 2,000, below threshold), 0/30 | md #5 `.py:696`; report [13](هـ) |
| 05 shutdown | — | — | **column empty in all 456 rows** | report [12] |
| 07 cementra | template `>16` disabled | 290 ⇒ 21.75 | manual ×5, once per person | doc rule 5 |
| 07 jpmc | `>16` (live 14 / deleted 12 / manual 1) | contract salary | external reference table F92:F118 governs (24 agree / 2 conflict) | `.py:538-552`, doc §3 |
| 07 phosphate | `≥8`, counter COUNT(F:AI) days 1–30 | full salary (2882→216.15) | zero-typed days counted ⇒ **negative net −59.625** (مجدي صبح); blanks ⇒ 0 | `.py:605`, doc §1; X7 §3.4 |
| 07 tadamon | `≥14` (32 rows) / `≥8` (4 rows) | **manual pot column BJ «راتب الضمان»** (290–1,000; one above salary) | 26 passed-threshold rows with empty pot deducted 0 | `.py:540-547`, doc §5 |

Coded thresholds observed: `>8 / ≥8 / ≥12 / >15 / ≥14 / >16 / ≥16`. Two day-counters in the same rows: `COUNT(F:AI)` (drops day 31) for SSC vs `COUNT(F:AJ)` for day count — differ in 22/40 Phosphate rows, 21/36 Tadamon rows (`07/phosphate` doc §7; `07/README.md:88`).

### 3.7 Allowances, advances, channels, rounding

- **Allowance proration**: `COUNTIF(basic-block,">0") ÷ roster-scheduled days × allowance` (X5 §0.2; GAS r28: 8/13×40=24.615 ✓). Live money in Maint: 2,938.28 across 42 rows. Friday rest-work doesn't raise the counter (two day counters, VA §1). Broken in Phosphate/Tadamon: column reads `البدلات!AL` which is entirely empty; Phosphate row 56 `#REF!` shift ⇒ 10 employees read the row above (VA §3; `07/README.md:84-85`).
- **Advances**: VLOOKUP by «الرقم المرجعي» into a company-wide سلف ledger (206 rows May shared across GAS/Cementra/Maint; 165 rows July; X5 §9.3, X7 §2.7). Ref number empty ⇒ formula dead ⇒ manual entries (Cementra-other all rows; Phosphate 40/40; Tadamon 36/36). **16 of 206 vouchers lack employee numbers (780 JOD) — structurally un-deductible** (VA §9). «باقي السلف» = `VLOOKUP(BY,سلف!A:C,4,0)` — 4th column of a 3-column range ⇒ `#REF!` ⇒ IFERROR ⇒ **0 forever** (VA §9; `07/README.md:87`). Shutdown: 517 vouchers 19,280 vs 25,750 deducted ⇒ **6,470 «سلم لم توزع»** (manual AR column; `05/shutdown` report [8]). Yearly ledgers (Phosphate/Tadamon): `AG = S − SUM(T:AE)` subtracts **future** instalments ⇒ debts shown settled that aren't (+2,650 on 4) (`07/tadamon` doc §6).
- **Channels**: free text, summary = SUMIF «نقدي» + rest-as-bank; `COUNTIF(…,"=BQ91")` literal-text counters ⇒ 0 in cementra/gas/maint; Maint's bank column holds **14 labels incl. «موقف للمخالصة»/«تمت المخالصة»** (EOS status written in the bank field); shutdown: 346 «علاونة» 141,219.79 with **IBAN/bank/transfer-name empty in 456/456** — a sheet no payment can be executed from (`05/README.md:85`; `05/shutdown` report [10]; س38 channel value set in X5 §11).
- **Rounding**: bank net = **TRUNC(net, 2)** — truncation, not rounding — confirmed in 7 files (VA §13 invariant 3; e.g. `.py:97-99` 07/cementra). Tadamon has no bank-net column; shutdown n/a.

## 4. Fingerprint / attendance evidence

### 4.1 BioTime — `Transaction_July_2026.xlsx` (unit `07/transaction-fingerprint`; X7 §7; VA §6, §16)

- Layout: single sheet `20260804` (export date), 1,708 lines × 10 cols, zero formulas; 1 title + 1 range + 37 employee headers + 37 column headers + **1,560 punches** (798 Check In / 762 Check Out) + 72 blanks; declared window 2026-07-01 → 2026-08-01 23:59 (deliberate +1 day; 40 punches on Aug-1 close Jul-31 night shifts). Devices: «Restaurant» BRMC225360022 = 1,404, «Karaj» BRMC220860113 = 156; 17 employees punch both. IDs 8–68 with **24 numbers missing**.
- **Pairing rule as verified** (`Transaction_July_2026.py:394-427 build_shifts`): at each Check Out take the **oldest pending Check In giving a plausible span ≤ MAX_SPAN = 20h**; else latest + anomaly listing; never delete/truncate; shift attributed to its **start day**. Strict-oldest produced 11 false phosphate diffs (a swallowed out-punch makes tomorrow look absent); strict-newest turns duplicated exits into 2-minute shifts. Expected ledger: `{shifts: 706, orphan_in: 12, orphan_out: 56, ignored: 80}` (`.py:138-144`).
- Pathologies: **148/1,560 (9.5%) outside any valid shift** (56 exits w/o entry, 12 entries w/o exit, 80 ignored duplicates); 49 duplicates ≤3min; 13 pairs ≤5min; **260 shifts cross midnight, 9 cross the Jul→Aug boundary**; max shift 20.7h; 32 shifts >16h (8 employees); **two badges in near-24h loops** — حذيفة الزغول (max 24.02h, 13 days >20) and محمد عمر البياري (24.05h, 12 days) — the sheet credits them a flat 18h/day, which neither badge (24h) nor their B1 pattern (12h) explains (report §[2]; VA §6).
- **Verified against the sheets (attendance days, per README criterion 6)**: Phosphate **1,050/1,054 cells = 99.6%** — 4 diffs listed by name/day; the 6 punch-less rows explained (2 zero-hour + 4 flat MM 248h). Tadamon **58/93 (62.4%)**; **33 of 36 rows have no fingerprint at all** — العمامره claimed 26 days vs 14 punched (≈161.54) and الطراونة 26 vs 14 (≈207.69) ⇒ **369.23 JOD unsupported**; Tadamon's «الدوام» grid is template-generated (4 daily patterns, 20 rows literally identical) and both men hit «المطلوب» exactly — exactly what the all-or-nothing rule pays full on. Total 1,108/1,147 (96.6%) (report §[3]-[4]; `07/README.md:24,68-73`).
- **Hours cannot be derived from punches**: fingerprint 7,579.6h vs sheet 6,985.5 (+594.1); 90 cells differ >2h; no single rounding rule (11h22m→11.5 nearest-half vs 5h40m→6 nearest-hour in the same file) ⇒ cells are fingerprint-guided manual entries (report §[5]; `07/README.md:76`).
- Sabotage: 6 punch edits (date, punch-state flip, time, temperature, device, employee-header rename) → 9 faults in 4 sections (doc line 12).

### 4.2 FILO — `FILO_20260815-101013.xls` (unit `08-filo`)

- Layout: BIFF (xlrd only), sheet `First In Last Out`, 214×10, all-text cells; 213 data rows over 2 days (14 Aug Fri = 100, 15 Aug Sat = 113); 120 badges (`TEJ###` 147 rows / `TB###` 66 — distinction unknown, open question); 6 hand-typed departments; `Last Name` filled in 8/213 rows (never split names); `Total Time` empty 212, `00:00` once. Columns: Employee ID, First Name, Last Name, Department Code, Department, Date, Weekday, First Check In, Last Check Out, Total Time (`filo_20260815.py:65-152`).
- **Pairing rule as verified**: pre-aggregated first-in/last-out per badge-day; out on day D pairs with in on D−1 **iff in-clock > out-clock** (crossed midnight); shift attributed to **start day (BR-5)** — a Friday-night shift is Friday work, flipping weekly-rest pricing (`filo_20260815.py:232-292 repair_nights`; `تحقق برمجي.md:61-64`). Result: **15 night shifts** reconstructed (all Fri→Sat, 9h03–12h28); 1 same-day pair TEJ465 16:51→16:52 = **60-second noise pair** (device itself wrote 00:00 — must be dropped); 85 orphan outs (in on Aug-13, outside window) + 97 unpaired ins (out after the 10:10 export) — **never deleted, queued as `unpaired_punch`/`orphan_out`** (182 rows ⇒ «إجراءات تحت التحقق», not a payslip). Ledger closes 213 = 2×15+1+97+85 (report lines 27-45).
- Pathologies: **99.5% of rows severed at one end** (112 in-only + 100 out-only + 1 both); mid-morning export cuts 97 day shifts; mixed contractors on one device. Risk **R11** (PRD §10): the only input path with **no counterpart document** — no payslip covers these 2 days (`تحقق برمجي.md:10-16`). No rounding rule exercised (minute-resolution text; durations exact seconds).
- Sabotage: 6 SST byte-surgery cases, 6/6 caught by section name; the test caught a real script bug (StopIteration on unknown dept) (`اختبار التخريب.py:45-59`; `تحقق برمجي.md:105-109`).
- vs BioTime: BioTime = raw punch events with explicit Punch State, oldest-pending ≤20h pairing, presence = any check-in that day; FILO = pre-aggregated severed rows, in>out cross-midnight test, severed rows are queue items not presence evidence (`08-filo` brief; `07-transaction-fingerprint.py:15-17,64`).

### 4.3 Phosphate yearly roster decode (س6) and transition days

`Roster` sheet: 405 columns, 2026-01-01 → 2027-02-07; 13 type codes: A1–A4 (crew A, «المطلوب» 168), B1–B4 (crew B, 204), M 208, T 324, MM 248, KK 264 (personal roster), F 228 (personal). Crews run **7 on / 7 off, 12h shifts, mirrored halves**. **Every 6h transition day falls on a block-boundary Sunday**: A1 fixed-morning gets 6h on all ~58 boundary Sundays/year; **A2 fixed-evening: zero 6h days all year**; A3/A4 flipping: 30/28 per year in alternate cycles; B1 all 58, B3/B4 29 each, B2 zero. «المطلوب» varies per pattern per month (A1: 168 Jan/Feb/Jun/Jul/Dec, 174 Nov, 186 Aug, 192 Apr/Sep, 198 Mar/May, 204 Oct; full 12-month tables extracted). The July slice matches the pattern block **exactly, 8/8 patterns day-by-day** (`07/phosphate` `.py:893-911`, doc rule 6) — but the generator rule (yearly table → monthly slice → template row → المطلوب) remains **INFERRED, not script-verified** (X7 §3.1-3.2; VA §3, §19). Similarly Maint proves the other direction: pattern grids derive literally from the client's D/N/OFF roster, 39×31 days zero diffs (`05/maint` report [10]) — while the same roster declares **24 of 39 workers on `12*2` shifts** and the sheet pays all 42 as شهري 8h + OT ×1.25 (VA §17 item 9).

### 4.4 Signed paper (AMCO)

31 triple-signed daily sheets transcribed from the scanned PDF and matched cell-by-cell: **1,581 cells, zero arithmetic diff**; the only 3 diffs are the paper's «6.3»/«4.3» hh:mm-as-decimal notation for 6.5/4.5 ⇒ **signed total 12,484.9 is wrong, Excel's 12,485.5 is right** (Δ0.6 = 3×0.2) (`07/amco-housekeeping` report §[6]-[7]; VA §5; contradiction #13). 111 employee-day zeros are inference (person absent from the day's sheet), not transcription; roster churn (5 late joiners, 1 early leaver) undocumented; **no biometric backing for any of the 51** — the fingerprint file's 37 employees share zero name tokens with AMCO (`07/amco-housekeeping` doc §5).

## 5. Data-quality catalogue (grouped by threatened domain)

**D2 — identity / person keys**
- Name-as-literal-key everywhere: 4 **ghost rows** in shutdown (space/letter/surname distortions; real headcount 452 not 456; `05/shutdown` report [5]); 11 hand-merged spelling pairs in السلف تجميع + 11 emptied twins (report [8]); broken-attribution rows repaired by handwriting all 35 day cells (r14, r457).
- Duplicate names break INDEX/MATCH: cementra-main row 88 (سامي العموش) inherits a colleague's 152+72+40 phantom hours and sits **outside every total** (net 50 invisible) (`05/cementra-main` md «أخطر»).
- «الرقم المرجعي» empty (Phosphate 40/40, Tadamon 36/36, Cementra-other all) ⇒ positional linking ⇒ 10 shifted rows in Phosphate, **112 shifted refs** in Tadamon, SALARY-vs-الدوام number differs 34/36 (`07/README.md:77`). XLOOKUP(0,…) hits the first empty cell (shutdown — returned OMCO by luck; `05/shutdown` report [12]).
- Job-title change via name+"1" twin rows: 6 twins, zero overlapping days, but **the effective day itself is paid at the old rate** in both dated cases; 2 memos with no effective date at all (`05/shutdown` report [7]).
- FILO: 24 missing employee IDs; 2 Latin-only headers; `TEJ###` vs `TB###` unexplained; names unsplittable (`08-filo`).

**D3 — rostering**
- Pattern codes are month-scoped: `K`/`KK` = 31d/248h zero-rest in May vs 26d/208h in July, same site, same people (VA §17.1; `05/README.md:48`).
- JPMC: assigned pattern vs Roster sheet rest positions differ for 2 employees; statement code vs reference table differ in 7 rows; codes M6/M7 exist only in a stale block (`07/jpmc` doc §4; VA §17.8).
- Maint: 2 duplicate pattern pairs (M=MHD4, MHD1=MHD12 ⇒ 19 effective not 21); second numeric roster copy missing **16 PH cells across 11 patterns** (`05/maint` report [10]).
- Shutdown: **no roster at all** — the only sheet without classification.

**D4 — attendance**
- Duplicated attendance copies drift on every axis: Friday grid vs SALARY (1 cell Golden, 3 Maint — incl. أيوب day 31); Sheet1 grids (GAS: own total ≠ own grid in 10/17 rows, +86.65h all upward in clean 4h multiples; Maint: 24h single-day entries ×2); daily sheet vs SALARY (عتويل rate 248.00) (`05/README.md:95`; VA §17.4).
- Tadamon: two contradictory records — SALARY vs SITE (WhatsApp file): hours differ 15–16/36, 3 paid full month with SITE=0, pattern T = 260 vs 310 (`07/tadamon` doc §4); and vs fingerprint (33/36 rows bare).
- SUMIF sums and never compares: 26 person-day cells filled from 2+ source rows (275.5h; 16h days; no >24h check anywhere) (`05/shutdown` report [5](د)).
- Punch pathologies: §4.1/4.2 (9.5% BioTime invalid; 99.5% FILO severed; 60s noise pair; 24h-loop badges).

**D5 — classification**
- Invariant holds in 10 sheets (§3.1) but: continuity guard column «الاستمرار» AR **deleted in exactly the 4 Golden rows where money columns were also deleted** (786.96 lost) (`05/golden` report [9]); header-vs-content swaps (JPMC AX labelled «الاجازة الرسمية» pays Over-ph, AY labelled «إضافي 1.5 العيد» pays Over_2; Phosphate maps differently again; X7 §2.2/§11.4).
- Shutdown: classification absent entirely.

**D6 — payroll**
- ~200 documented hand overrides corpus-wide (VA §15; counts: 37 JPMC, 43 Phosphate, 13 Tadamon, 9 Maint, 28 Golden, 41 Cementra-main, 48 Shutdown) — deleted formulas / manual values / special formulas; biggest items: JPMC 385.5 OT h ≈ 1,185.03 unpaid; Golden 786.96 deleted columns + 274.78 zero-hour gross; Maint 2,832.64 double eid + 355.40 voucherless deductions; GAS 347.00 denominator + 260 advance deletions + 43.50 SSC; shutdown 313.33 underpay (r418) + 6,470 voucherless advances + 581.08 totals imbalance + **84,500.13 dual price layers for identical hours** (DATA!AO 187,127 vs pasted AZ 102,626.87, 0/909 rows equal) + **42,368.42 hidden by a forgotten filter** (185 rows).
- Broken self-checks: cementra-main FALSE-always, GAS TRUE-always (false success), Golden BI88=FALSE flagging the real 274.78, Maint BJ89 FALSE; shutdown has **no self-check at all** (`05/README.md:86,92`).
- Stale blocks feeding live values: GAS rows 91–105 (pattern inverted GAS1⇄GAS2 in 10/15 names), Maint rows 92–134 (38/43 pattern mismatch), cementra-main rows 93–150 (XLOOKUP range misses last 11 names), golden rows 91–108 (row-shifted comparison) (`05/README.md:91`).
- Multiple formula generations in one column (template rows): any row copied from below computes under a different rule — golden AV/AX (14-rate, 1.5 vs 1.25), Maint Friday eid (`COUNTIF×2` not 48) and SSC (`>15`/`>=16`), GAS SSC (`>8`/`>16`) (`05/README.md:64,97`).
- Totals under active filters hiding live rows: JPMC 15/27 (visible 5,404.22 vs true 13,894.82), Tadamon 10/36 (**5,821.50 missing**, «بنك» shows 0.00), shutdown DATA 185 rows (42,368.42) (`07/README.md:87`; `05/shutdown` report [9]).
- Recurring dead/broken mechanics: `IFERROR(#DIV/0!, SUBTOTAL(…))` literal-error totals (all but shutdown); باقي السلف VLOOKUP 4-of-3-columns; `shifta`/`shiftb` `#REF!`; channel counters literal `"=BQ91"`; sick `/240` and annual `/248` hardcoded denominators; `البدلات!AL` empty (Phosphate, Tadamon) (`05/README.md:77-97`, `07/README.md:79-88`).

**D9 — billing-adjacent**
- AMCO: signed paper (12,484.9) vs Excel (12,485.5) — which number is invoiced? (open); file path inside the package: `Z:\Share Data\ATTART INVOICES\2026\7-2026\AMCO\amco\hk\` (`07/amco-housekeeping` doc line 9).
- Sheet1 taxonomy (س48): Maint billing rates 2.5/3.125 flat (Δ3,346.22 vs payroll); GAS legacy 260/248 flat (Δ491.46); Cementra legacy multi-base (Δ977) — three different animals named "Sheet1" (X5 §8; VA §17.4).
- Shutdown DATA!AZ pasted layer = monthly-statement pricing (1.13–2.33/h all professions) vs the sheet's per-profession pricing — the bridge to س48 (VA §17.4e).

**Methodological warning** (`07/README.md:75`; VA §0): perfect internal match proves the file computes what was typed, not that what was typed happened — Tadamon passed 10,659 cells exactly and its grid is template-generated.

## 6. Contradictions and open questions raised by the evidence

Not resolved here. Canonical ledgers: **VA §17 (15 numbered)**, X7 §11 (10), VA §20 (14 deduplicated customer questions), plus per-unit «أسئلة تُضاف» lists. Subset with pointers:

| Id | What disagrees | Pointers | Domain |
|---|---|---|---|
| س6 | Roster generator rule (yearly → monthly slice → المطلوب) inferred, never script-verified; 6h transition days asymmetric (A2/B2 zero/year) | X7 §3.1-3.2; VA §3, §19 | D3 |
| VA §17.1 | Pattern `KK`: 26d/208h (July) vs 31d/248h zero-rest (May), same site | X5/X7 Cementra units | D3 |
| VA §17.2 | «يوميات»: six implementations (§3.2) | VA §13; unit docs | D6 |
| VA §17.3 | SSC: thresholds `>8…≥16`, bases 290/contract/full/manual-pot, intra-file splits; shutdown zero | VA §14 (§3.6 above) | D6 |
| VA §17.4 | Five two-sources-in-one-file conflicts: عتويل Δ248; cementra Sheet1 Δ977 (59/60 rows); GAS Sheet1 Δ491.46 (17/17); Maint Sheet1 Δ3,346.22; **shutdown DATA Δ84,500.13 (0/909 equal)** | unit reports [9]-[11]; VA §17.4 | D6 D9 |
| VA §17.5 | عتويل's two contract rows swap rates May↔July (1.25/2.25 vs 2.25/1.25) | X5 §4; X7 §4.4 | D6 |
| VA §17.6 | Tadamon SALARY vs SITE: hours 15-16/36 differ; T=260 vs 310; 3 paid full with SITE=0 | `07/tadamon` doc §4 | D4 D6 |
| VA §17.7 | Tadamon vs fingerprint: 26 claimed vs 14 punched; 369.23 unbacked | `07/transaction-fingerprint` report §[4] | D4 D6 |
| VA §17.8 | JPMC assigned pattern vs Roster sheet (rest positions); statement vs reference table (7 rows) | `07/jpmc` doc §4 | D3 |
| VA §17.9 | Maint client roster declares 24 on `12*2` shifts; sheet pays all as شهري 8h | `05/maint` report [10] | D3 D6 |
| VA §17.10 | Eid: double-paid (cementra-main, maint), double-via-rest (golden), single (GAS); 5 vs 6 days; deprivation cutoff unwritten | §3.4 above | D6 |
| VA §17.11 | Leave pay: ÷3@248 vs ÷2 vs none@240 vs full-rate-capped; annual excluded from gross (Tadamon) | §3.5 above | D6 |
| VA §17.12 | AMCO "Holiday" = Friday vs payroll PH branch | `07/amco` doc §1 | D5 D9 |
| VA §17.13 | AMCO signed 12,484.9 vs computed 12,485.5 | `07/amco` report §[7] | D9 |
| VA §17.14 | Shutdown r418: 20 hand-written vs DATA 40 vs المباشرات 40 vs 13 peers 40 (313.33 underpaid) | `05/shutdown` report [3](أ) | D6 |
| VA §17.15 | Maint SSC manual copies vs own live rule (45/75, 22.5/96, 300/0, 0/30) | `05/maint` report [13](هـ) | D6 |
| X7 §11.5 | JPMC continuity check AR=False by design on 7 rows (29,34,35,36,37,47,54) | `07/jpmc` doc §2 | D5 |
| X7 §11.10 | Zero-vs-blank semantics: typed 0s counted as days ⇒ SSC on zero hours (−59.625); blanks ⇒ 0 | `07/phosphate` doc §1 | D6 |
| س15 | Multi-contract SSC (once per person; 290-split) — partially answered (07 cementra/jpmc), open elsewhere | VA §1, §7; X7 §4.2-4.3 | D2 D6 |
| س37 | Which SSC threshold/base is policy? (table §3.6) | VA §14; X5 §11 | D6 |
| س38/س31 | Channel value set (14 labels; «محفظة» wallet); which channels are real | X5 §11; X7 §13 | D6 |
| س39 | Cross-month (shutdown) cycle mechanics; SSC exemption intended?; 118 workers at undocumented rates; 6,470 «سلم لم توزع» source | `05/shutdown` md «أسئلة»; VA §12, §20 | D6 |
| س47 | Trainees تدريب التعبئة: paid monthly hourly rate, cash, no SSC | X5 §11 | D6 |
| س48 | Sheet1/Sheet1(2)/AZ parallel sheets — which figure was actually paid/invoiced? | X5 §8; VA §17.4; `07/jpmc` doc §6 | D9 |
| (shutdown) | Effective-day paid old rate; dateless memos (186h @40; طوبرجي→HK reversion 90.00); 581.08 totals imbalance — which figure is official? | `05/shutdown` report [4],[7] | D6 |
| (fingerprint) | 18h flat credit for 24h-loop badges; ابو شوشة day-30 (05:40 punch → 0) vs identical day-1 (→12h); the 24 missing IDs; can Cementra/JPMC get exports? | `07/transaction-fingerprint` doc «أسئلة» 1-8 | D4 |
| (FILO) | Daily export? (10:10 severs 97 shifts); TEJ vs TB badges; which departments are Tajwal's | `08-filo/تحقق برمجي.md:111-121` | D4 |
| (JPMC/Tadamon) | Paid on filtered or full totals? (5,404.22 vs 13,894.82; 12,812 vs 18,633.50) | unit docs §1; VA §20 | D6 |
| VA §19 | س1, س2, س6 (flip rule), س15 (beyond 2 sites), س25, س31 — **never exercised by any script** | VA §19 | D? |

## 7. What the evidence does NOT cover

- **Months**: no month-6 file at all (`05/README.md:20`); month 5 missing JPMC/Phosphate/Tadamon/AMCO/Attarat regular sheets; month 7 missing GAS/Golden/Maint/Shutdown; every site has at most 1–2 verified months. No year-end, no Ramadan, no month with a real PH in July (PH branch money-verified only in May, and only at Cementra-main/GAS/Maint).
- **Sites/clients never seen in any workbook**: Cementra *main* July; Golden/GAS any month but May; JPMC any month but July; no regular Attarat payroll (only the 2-day FILO export, R11); no JPMC/Shadeeh separate files; no client portal, no quotations.
- **Pay models**: «مقطوع» lump-sum proper (shutdown's flat ÷12 is the closest); Tadamon's unused A pattern (25d/300h); shift OT in money (GAS shift OT = 0h — rule defined, never paid); Phosphate يوميات branch is textually dead; شهري PH ×1.25 branch unused everywhere.
- **Payroll features with zero evidence**: income tax (appears in no file); SSC **company share 14.25%** (X7 §10); EOS/settlement computation (only EOS *statuses* leaking into channel fields); disbursement execution (shutdown has zero IBANs); payroll versions/diff/close/two-step close; transfers «نقل» rules (hours differ between the two Cementra sheets for the same people — periods never reconciled, `05/cementra-main` md).
- **Attendance features**: manual from-to entry, punch inspector UI, review queues (FILO's 182 queue rows are defined but no queue workflow is exercised), OT authorisation, travel-time matrix, signed-sheet *approval* workflow (sheets matched arithmetically, not procedurally), offline PWA capture, devices management; a rounding rule from punches to grid cells (**proven not to exist** — §4.1); FILO merge/dedup rule (X7 §13 open issue).
- **Rules engine / platform (D0)**: nothing — the Excel evidence shows per-file hardcoded rules, thresholds, and bases; no workbook expresses rule sets, targeting, or resolution traces.
- **Workflow & approvals (D7), portals (D8), billing documents (D9)**: no invoice, credit note, coverage commitment, or profitability file; AMCO's invoice basis is an open question, not evidence. No approval chains, SLAs, delegations, notifications anywhere in the batch.
- **Migration (D11)**: opening balances appear only as advance carry-overs («ترحيل 2025» in Phosphate/Tadamon yearly ledgers) and the future-instalment bug; hire-date capture only via المباشرات (April-only coverage, 118 workers undocumented).
- **Script-level gaps**: sabotage scripts unarchived for 3 July units (§2); Tadamon's saved report is the sabotage run; س1/س2/س6/س15/س25/س31 never exercised (VA §19); «الرقم المرجعي» semantics; the v3 glossary's نسبة الجمعة formula (6.66 vs 6.67 rounding chaos, X5 §9.8) unreconciled with the observed stepped rule.
