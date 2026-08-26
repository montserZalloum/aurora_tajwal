# Forensic Analysis — Tajwal Month 4-5/2026 Payroll Excel Files

Analyst: Claude (CoreX), 2026-08-16.
Scope: the six May-2026 payroll workbooks in
`/Users/montaser/projects/corex-customers/tajwal/docs/files-sent-from-them/`:
`GAS_Salary_5_2026.xlsx`, `Cementra Salary_5_2026.xlsx`, `Cementra Other Salary_5_2026.xlsx`,
`Golden Salry_5_2026.xlsx`, `Maint_Salary_5_2026.xlsx`, `Shutdown Salray 4_5 2026.xlsx`.
Method: openpyxl double-load (data_only=True/False), full formula-pattern clustering per column,
deviation (hand-override) detection, distinct-value dumps, numeric recomputation.

Confidence tags: **CONFIRMED** (multiple independent sources / explicit), **OBSERVED**
(demonstrated in files, recomputed), **INFERRED** (generalized, not customer-confirmed),
**OPEN** (insufficient evidence).

Calendar facts used throughout: May 2026 day 1 = Friday; Fridays = 1, 8, 15, 22, 29;
public holidays (PH, Eid al-Adha week) = **25–30 May** (6 days) — OBSERVED in every roster table.

---

## 0. The common workbook architecture (GAS / Cementra / Cementra-Other / Golden / Maint)

All five site files share one template ("the monthly engine"), with per-site parameter drift.
**OBSERVED** everywhere:

1. **SALARY sheet** — one row per employee.
   - Cols A..E: serial, name, راتب C (salary or daily/hourly rate — one column, three meanings),
     بدل D (allowance), Type E (roster code).
   - Cols F..AJ: 31 day columns holding **raw actual hours (decimal)** — pasted constants,
     no formulas (source: BioTime/client sheets, pre-processed outside).
   - Rows 2–26 are a merged header band; **hidden rows 4–26 hold the roster definition table**
     (code, scheduled-days count C, per-day hours or `PH` or blank=rest, required hours AK).
     Row 3 col A = days-in-month (31), used as `$A$3` in every rate formula.
   - Row 27 = second header line; data rows start at 28 (Golden: employee rows start 27).
   - Bottom: totals row `=SUBTOTAL(9, …)`, a check row (`AK=(AM+AN+AQ+AO)` etc.),
     cash total `=SUMIF(BV…, "نقدي", BP…)`, bank total = net − cash.
   - Template is padded to 60 employee rows; unused rows carry live formulas with
     `AU='شهري'` defaults (GAS: 43 phantom rows of 60).
2. **الدوام sheet** — the hour-classification engine. 7 blocks of 31 day columns:
   raw (D:AH, `=INDEX(SALARY…)` pull by name), then per-day **Basic**, **Over_1**,
   **Over_2**, **Over-ph**, **Roster**, and a trailer that mirrors the whole SALARY row
   (incl. `IB=الرقم المرجعي`, `IC=نظام العمل`, `ID=عدد أيام الدوام`).
3. **Friday sheet** — weekly Friday-ratio F1..F6 + Eid allowance column.
4. **سلف / Sick (+ Annual, خصومات)** — ledgers; GAS/Cementra/Maint paste one **shared
   company-wide ledger** (206 advance rows, 27 sick rows — mostly employees of *other*
   sites); Golden keeps its own per-site sheets.
5. **A parallel statement sheet** (`Sheet1` or `5_2026` or `May 2026 MHD Maint. MP (2)`) —
   see §8 (feeds س48).

### 0.1 The classification engine (identical formulas in all 5 site files — CONFIRMED)

For each day d, with R = roster value for the employee's Type and A = actual hours
(exact formulas extracted from GAS الدوام!AK2/BR2/CY2/EF2; byte-identical structure verified
in Cementra, Cementra Other, Golden, Maint):

| Block | Header total | Rule |
|---|---|---|
| Basic (AK:BO → BP) | دوام الشفت | `R="PH"→0; R=0→0; else MIN(A,R)` |
| Over_1 (BR:CV → CW) | الإضافي نسبة 1.25 | `R="PH"→0; R=0→0; else MAX(A−R,0)` |
| Over_2 (CY:EC → ED) | (mislabeled, see §9) | `R="PH"→0; R=0 AND A>0 → A; else 0` → **rest-day work, all hours** |
| Over-ph (EF:FJ → FK) | إضافي 1.5 العيد | `R="PH" → A; else 0` → **all hours worked on a PH day** |

Continuity check (SALARY!AR): `Basic + Over_1 + Over_2 + Over_ph = Σactual` — TRUE for
every employee row in every file (only structural rows fail, see §3.4). **OBSERVED**.

### 0.2 The salary formulas (SALARY!AV..AY) — per نوع الدوام (AU)

Dominant pattern (GAS wording; site variants below):

- **AV basic**:
  `شهري → (C/(8×31)) × (Basic + FridayTotal)`;
  `يوميات → site-specific (see §7)`;
  `else (شفتات) → Basic × (C / Required)` (GAS adds `+Friday!AX` inside the شفتات term — vestigial, always empty).
- **AW OT 1.25**: `شهري/شفتات → OT1 × (C/(8×31)) × 1.25`; `يوميات → site-specific (§7)`.
- **AX PH-day work**: `Over_ph × (C/(8×31)) × 1.5` — unconditional for all types
  (Golden real rows deviate: see §5).
  Note: for شفتات this uses the **monthly-style hourly base C/248**, not the shift base
  C/Required — two different hourly rates coexist for one shift employee. **OBSERVED** (GAS r28: 15.47h × (290/248) × 1.5 = 27.135 ✓).
- **AY rest-day work**: `شهري → ×1.5; شفتات → ×1.25; يوميات → ×1.0 (flat 1 JD/hour — the raw hours pass through)`.
- **AZ** = AW+AY+AX. **BJ gross** = AV+AZ+BD(allowances)+BE(فروقات)+BG(sick)+BI(annual).
- **BA allowance proration**: `COUNTIF(الدوام!Basic-block,">0") / roster-scheduled-days × D`
  — i.e., بدل prorated by days-with-basic-work over the roster's scheduled days
  (PH days yield Basic=0 so they don't count). **OBSERVED** (GAS r28: 8/13×40=24.615 ✓).
- **BP net** = BJ − (BK ضمان + BL سلف + BM سلف قديمة + BN خصومات); **BU bank net = TRUNC(BP,2)**
  (truncation, not rounding — fractional fils dropped).

Verified end-to-end recomputations:
- GAS r28 ابراهيم ابو قديري (GAS1, 290+40): days {14,15,16:12, 17:8.77, 22,23:12, 24:11.8, 25:3.47, 30:12, 31:12};
  AK=108.04, Basic=92.57, Over-ph=15.47 (day25 3.47 + day30 12 — both PH), AV=92.57×290/156=172.085 ✓,
  AX=27.135 ✓, BA=24.615 ✓, BJ=223.8355 ✓, ضمان 21.75, سلفة 100, net 102.0855 ✓.
- GAS r29 الحسين قودس (K يوميات): 70.82h → Basic 48 (6×min(A,8)), OT 22.82;
  AV=(48/8)×14=84, AW=22.82×**1.0**=22.82, net 106.82 ✓.
- Cementra r47 سامي العموش (M, 290): Basic 152 + Friday 69.33 → AV=258.813 ✓; OT 72×1.16935×1.25=105.24 ✓;
  PH work 40h ×1.75=70.16 ✓.

---

## 1. Roster tables per file (hidden rows 4–26 of SALARY) — all OBSERVED

| File | Code | Days | Hours/day | Required | Notes |
|---|---|---|---|---|---|
| GAS | M | 25 | 8 | 200 | rest: none; PH 25–30 |
| GAS | K | 31 | 8 | 248 | **no PH, no rest** (يوميات continuous) |
| GAS | GAS1 | 13 | 12 | 156 | 4×4 mirrored days 1,6–9,14–17,22–24,31; PH 25–30 |
| GAS | GAS2 | 12 | 12 | 144 | mirror of GAS1 (days 2–5,10–13,18–21); PH 25–30 |
| Cementra (both) | M | 21 | 8 | 168 | rest Fridays 1,8,15,22; PH 25–30 |
| Cementra | K / KK | 31 | 8 | 248 | no PH, no rest |
| Golden | M | 21 | 8 | 168 | rest Fridays; **Eid days 25–30 are BLANK (rest), NOT PH** |
| Golden | K | 27 | 12 | 324 | يوميات 12h×27days; no PH |
| Golden | S1 | 16 | **16** | 256 | 16-hour guard shifts, 7×7-ish; no PH |
| Golden | S2 | 15 | **16** | 240 | mirror of S1 |
| Maint | M,K + **MHD1..MHD19** | 17–31 | 8 | 136–248 | 19 per-employee variants; rest days staggered per group (some biweekly 2-day rests); **MHD19 = two rest days every week (Fri+Sat: 1,2/8,9/15,16/22,23) → 136h** ; PH 25–30 on all MHDn and M; K none |

- CONFIRMED (matches v3): same code means different things per site (M=200 at GAS vs 168 at Cementra/Maint; K=8×31 vs Golden K=12×27).
- **OBSERVED — new**: Golden does **not** mark PH at all; Eid days are plain rest days, so Eid
  work classifies as Over_2 (rest-day ×1.5 for شهري) instead of Over-ph — same 1.5 money for
  monthly staff, but a structurally different path (and شفتات would get 1.25 instead of 1.5).
- **OBSERVED**: Maint roster source = client plan sheet `May 2026 MHD Maint. MP (2)`:
  English/Arabic names, client serials, per-day D/N/OFF codes, DUTY patterns `12*2` and `6*1`,
  Working-days count, and the MHDn code assigned per employee. Client plan counts 26–27 working
  days (it treats 25–30 as workdays); Tajwal's payroll roster marks them PH and counts 20–23.
  Night-shift workers (e.g., احمد القوابعة, all-N, `6*1`) map to the same MHDn day-hour roster.

---

## 2. GAS_Salary_5_2026.xlsx — 17 real employees (rows 28–44), دائرة GAS CYLINDER, company view BX = «شركة العطارات للتشغيل والصيانة (OMCO)»

- Mix: 12 شفتات (GAS1×5, GAS2×7), 5 يوميات (K). No real شهري (the 43 phantom rows are template).
  AT (نوع العمل/job title) column **empty** for all — GAS file carries no job titles. OBSERVED.
- Salaries: C=290 for 16, C=300 for 1 (عبدالمجيد المعيش). Allowance D=40 (12 of 17), 50 (one), 0 for يوميات.
- **يوميات pay (GAS/"الشيدية" model)**: AV=(Basic/8)×14 → **14 JD per 8h day**; OT paid at
  **flat 1 JD/hour** (AW=AN×1). PH work would pay ×1.5 on 290/248 base (AX unconditional). CONFIRMED (v3 145 "بدينار مقطوع").
- **Payment channels BV**: بنك×11, نقدي×4, plus explicit bank names «بنك الإسكان للتجارة والتمويل», «البنك الاسلامي الاردني». Totals: net 2438.2456; cash 553.9096 (row 90 SUMIF), bank 1884.336 (row 91). OBSERVED.
- **BY = الرقم الوظيفي/المرجعي** (1361…274768) — advances VLOOKUP key (سلف!A). BQ باقي السلف all 0.
- **Rows 91–105 = a second name block** (15 names, no serials): the **next-cycle roster
  assignment list** — same people ± joiners/leavers with NEW Type values (e.g., ابراهيم ابو قديري
  GAS1→GAS2; drops الحسين، حمدي، عبدالمجيد، فرحات; adds عبدالرحمن رمضان، موفق البشابشه). INFERRED (structure suggests June planning).
- **Sick-pay override**: لؤي بلال ابوقديري has 48h in the shared Sick ledger but SALARY!BF41 was
  hand-overwritten to constant 0 → sick pay denied manually. OBSERVED (deviation scan).
- **ضمان (BK) — the س37 table for GAS** (rate 21.75 = 290×7.5%):

| Row | Employee | Attendance days (CA) | Cell rule | Deducted? |
|---|---|---|---|---|
| 28 | ابراهيم ابو قديري | 10 | formula `>8` | 21.75 |
| 29 | الحسين قودس | 6 | `>8` | 0 |
| 30 | انس المعيش | 15 | `>8` | 21.75 |
| 31 | بلال الزواهره | 14 | `>8` | 21.75 |
| 32 | حماده محمد | 2 | `>8` | 0 |
| 33 | حمدي علي | 4 | `>8` | 0 |
| 34 | حمزه الحجايا | 16 | `>8` | 21.75 |
| 35 | شافي الصرايره | 10 | **hand constant** | **21.75** |
| 36 | صالح البزايعه | **5** | **hand constant** | **21.75 forced** |
| 37 | صفوان المجالي | 10 | **hand constant** | **21.75** |
| 38 | عبدالمجيد المعيش | 1 | `>8` (C=300→22.5 if hit) | 0 |
| 39 | عمرو جمال | 3 | `>8` | 0 |
| 40 | فرحات فرحات | 1 | `>8` | 0 |
| 41 | لؤي ابوقديري | 3 | `>8` | 0 |
| 42 | نبيل الزواهره | 14 | `>8` | 21.75 |
| 43 | يوسف ذهيبات | **7** | **hand constant** | **21.75 forced** |
| 44 | يونس العصيات | 17 | `>8` | 21.75 |

  Template rows use `>16` (rows 45–80) and `>=16` (81–87) — three thresholds inside ONE column.
  **Cross-site explanation for the forced rows** (OBSERVED): شافي also has 5 May-days in the
  Shutdown file (10+5=15), صالح has 7 May shutdown days (5+7=12), يوسف has 2 April shutdown days;
  صفوان none. So overrides ≈ "employee is enrolled; deduct regardless of this file's day count" —
  the day threshold is evaluated (manually) across files/cycles. INFERRED; feeds س37/س15.

---

## 3. Cementra Salary_5_2026.xlsx — 61 rows (28–88), القسم «الراجحي», BX = «شركة سمنترا (Cementra)»

- 39 شهري (Jordanian المشاقبه/الخوالده cluster) + 22 يوميات (Egyptian names). Salaries all C=290.
- **نوع العمل (AT) distinct**: الراجحي التعبئه ×53, الراجحي التعبئه+التشدير ×3,
  الراجحي التعبئه+الشافطة ×2, **تدريب التعبئة ×2**, التشدير+التعبئة ×1. OBSERVED.
- **يوميات pay (Cementra model)**: AV = Basic × **18/16** (18 JD per 16-hour day = 1.125/h);
  OT AW = OT1 × 18/16 (same rate, no premium). CONFIRMED (matches v3 145).
- **Payment channels**: نقدي ×40 (majority cash), بنك ×16, البنك الاسلامي الاردني ×5.
- **Friday sheet is the live Friday-ratio engine** (see §6).

### 3.1 ضمان (س37) at Cementra
- All formula rows use **`>=16`** days ⇒ 21.75. 48 rows carry the formula.
- **15 employees have NO ضمان formula at all** (empty BK → never deducted): 13 يوميات
  (Egyptian daily workers: احمد سمير جاد، السيد منصور، سعد موسى، سعيد حسنين، صلاح الشبراوي،
  علي عوض، عيسى العربي، كيرلس جريس، متولي ابراهيم، محمد شعبان، محمد عبدالرحمن فرج، هاني الهادي…)
  **plus** شهري قصي عقله الخوالده (16 days!) — unenrolled despite meeting the threshold.
  INFERRED: expat daily labour is not registered in social security; قصي likely a new hire not yet registered
  (he also has no reference number? — his BY exists; OPEN).
- Correlates with المباشرات notes «مصري الجنسيه» in the shutdown register (§10). INFERRED.

### 3.2 فروقات رواتب (BE) — 10 hand-entered values, OBSERVED:
- 21.75 ×2 (عبدالله ارديسات — 15 days, BK=0 this month; متولي الهادي — يوميات, unenrolled):
  amounts exactly equal one month's ضمان ⇒ **refunds of a prior-month wrong deduction**. INFERRED.
- 12.0833 ×3 (عصام الخوالده، محمد نصار الخوالده، محمود يوسف المشاقبه) = 290/24 — one April
  M-roster day (April required 192h = 24 days → day = 12.083). INFERRED: April retro missed-day pay.
- 24.1667 ×2 (شاكر المنصور، قيس البدارين) = two April days. INFERRED.
- 11.27375 ×1 (محمد عبدالله البدارين), 9 ×1 (علي عوض), **−40 ×1 (معاذ المشاقبه — negative clawback)**. OBSERVED; rules OPEN.

### 3.3 The two-row employee & off-books totals — OBSERVED
- **سامي علي فاضي العموش** appears twice: r47 (full payroll row: gross 456.84, ضمان 21.75, net 435.09, **بنك**)
  and r88 (extra row: all rates zeroed, only BB البدلات الشخصية = **50**, net 50, **نقدي**).
  The r88 hour cells mirror his stats but AK=0 so the continuity check reads FALSE (structural).
- **Totals rows 89–92 use `SUBTOTAL(9, …28:87)` — row 88 is excluded from every total**,
  including the cash SUMIF. The 50 JD cash payment is invisible in the sheet totals. 
- **AK90 = constant 416** and `AK91=SUM(AK89:AK90)` → hours total inflated 13,350→13,766 by a
  bare hand constant. Purpose OPEN (suspected reconciliation to client-billed hours).
- BJ check row (90) = **False** for the gross identity (row-88 anomaly).

### 3.4 Other Cementra exceptions — OBSERVED
- BA hand overrides: زيد مقبول المشاقبه = constant 25 (allowance earned in the *Other* file's
  الشافطة work, manually carried over — see §4); هايل زياد = hand formula `=25/21`.
- BL سلف hand constants: بشار المشاقبه، سعيد حسنين، عصام الخوالده (their BY refs missing/failing).
- BM سلف قديمة: 3×100. BQ باقي السلف: one = 225.
- **Missing reference numbers (BY)**: زيد المشاقبه، سامر المشاقبه، عصام الخوالده، علاء فواز مشاقبه،
  سامي العموش(r88) — VLOOKUP-driven advances break for them (hence hand constants).
- **Trainees (س47)**: سامر المشاقبه r46 (8h/1day → 9.3548 = 8×290/248, نقدي) and علاء فواز r63
  (16h/2days → 18.7097, نقدي): AT=«تدريب التعبئة», paid **normal monthly hourly rate**, **no ضمان
  formula, no Friday/Eid allowance (were absent otherwise), no reference numbers**. OBSERVED.

---

## 4. Cementra Other Salary_5_2026.xlsx — 12 real rows (28–39), القسم «الراجحي-اقسام»

Secondary-department **hourly piece-rate** payroll (التشدير tarping/الشافطه suction/صيانة الآليات
غسيل-تشحيم-بناشر/سلامه عامه), all AU=يوميات, roster KK=8×31:
- C is an **hourly rate**: 1.125 (=18/16) ×9, 1.25 ×2, 2.25 ×1. AV = **AK × C** (all hours, incl.
  OT hours, at flat rate — Basic/Over classification computed but priced identically). OBSERVED.
- **عتويل علي سالم — the canonical two-contract case** (v3 §17): row 32 «عتويل علي سالم» C=1.25
  (غسيل تشحيم) 248h → 310; row 33 «عتويل علي سالم **1**» C=2.25 (غسيل بناشر) 248h → 558.
  Suffix "1" on the name creates the second identity. **CONTRADICTION**: the source sheet
  `5_2026` shows AJ(راتب)=**2.25 for BOTH** rows while SALARY prices row 32 at 1.25.
  (v3 already states 1.25+2.25; the 5_2026 cell looks stale.) OBSERVED.
- Same trick: «سعيد جمعة ابوالوفا حسنين» + «سعيد جمعة ابوالوفا حسنين 1» (الشافطه + التشدير).
- **محمد احمد النجار (سلامه عامه)**: 16h × all 31 days = 496h → 558 (=496×1.125); Basic 248 + OT 248,
  no OT premium. OBSERVED.
- ضمان: hand constants **21.75** for سعيد، عتويل، النجار (7.5% of the *registered* 290 — their C
  is an hourly rate, so the formula would be meaningless). Total 65.25. CONFIRMED (v3 §12 "راتب الضمان مثبّت").
- All 27 payments **نقدي**; a **channel-count legend** at rows 90–92 counts {نقدي=27, بنك=0,
  **علاونه=0**} — the علاونة channel is a first-class value even in site files. OBSERVED (feeds س38).
- BQ holds remaining-advance numbers (سعيد 325, عتويل 650; totals row 650/1300) and BL89 stray
  constant 1540 — column semantics degraded (see §9 data-quality).
- **The `5_2026` source sheet** (from site supervisor): day hours incl. 16h entries, راتب/بدل/Type/
  قيمة البدل and a notes column: **«نقل»** = hours transferred to the main Cementra payroll
  (زيد المشاقبه 176h + بدل 25, عصام الخوالده 120h, يونس المشاقبه 8h, محمد وليد الزيود…), and
  **«لم ينقل مداوم 16 ساعة»** (NOT transferred — the man already works 16h) for محمد وليد الزيود.
  قيمة البدل prorated = بدل × attendance-days/31 (e.g., طلعت 25×1/31=0.8065; سعيد 25×21/31=16.9355).
  So secondary-department attendance is either **merged into the main payroll** (نقل) or **paid
  in the Other file** — a routing decision recorded only as a text note. OBSERVED; rules OPEN.
- Employees overlapping the main Cementra file (paid in BOTH files same month): احمد متولي،
  سعيد جمعة، طلعت عبده، علي عوض، محمد شعبان، محمد عبدالرحمن فرج، محمد عبدالعزيز، هاني الهادي. OBSERVED.

---

## 5. Golden Salry_5_2026.xlsx — 14 real rows (27–40), «شركة المثلث الذهبي»

White-collar + security + loaders. Salaries 350–960 (+ حسن غريب 500). Layout drifts from the
common template (no مكافأة column; BQ=«راتب الدوام»=AV copy; renamed headers:
AX=«الاجازة العيد 1.5», AY=«إضافي الاجازة خارج الروستر» — the *correct* names for Over-ph/Over_2).

- **Job titles (AT)**: سكرتيرة، مدير تكنولوجيا معلومات ونائب مدير الموقع، سائق جك ×2، امن بوابة ×2،
  موظف عمليات ×2، عامل تحميل وتنزيل ×4، مأمور قبان. OBSERVED.
- **Formula variants live in the real rows** (template rows 41+ hold the GAS-style formulas):
  - يوميات AV = (Basic/12) × (C/27) — **daily rate = monthly C ÷ 27 roster days; 12h day**. OBSERVED.
  - يوميات AW = OT1 × (**290**/(8×31)) × 1.25 — OT priced on a hardcoded 290 base regardless of C. OBSERVED.
  - Real-row AX = `شهري→×1.25; شفتات→×1.25; يوميات→×1.5` — **contradicts the 1.5 standard**
    (dormant: AO=0 for everyone since Golden marks no PH). OBSERVED/CONTRADICTION.
- **Top-up to contractual salary via leave** (OBSERVED pattern):
  - صابرين السودة (سكرتيرة 500): worked 160/168h; AV 483.87 + 8h annual leave (16.13) = **exactly 500**.
  - الجوارنة (IT manager 840): AV 812.90 + 8h annual 27.10 = 840.
  - محمد حمد السعادنة (960): AV 898.06 + 16h sick 61.94 = 960.
  INFERRED rule: white-collar shortfall against roster is papered with leave hours to protect the
  contractual salary.
- **Security guards** on 16h rosters (S1/S2) paid flat C when hours = required (غاصب 240h→430;
  محمود السوالقة 256h→450 + فروقات 64.17). شفتات AV=Basic×C/Required. OBSERVED.
- **Loaders (يوميات, C=450, K=12×27)**: احمد حمدي 371.5h → AV 450 + OT 39.5h×1.4617×… = 57.74 +
  rest-day 8h×**1.0**=8 → gross 515.74, **paid نقدي**, and split into **CA=290 / CB=225.74**;
  محمد إبراهيم (132 Basic) → AV 183.33, CA=`(290/450)×BI`=144.66, CB=79.81.
  INFERRED: cash pay split into a "290" tranche (= registered/insurance-salary portion) and the
  remainder — evidence for س15/س31 (declared vs actual pay).
- **ضمان**: charged at 7.5% of **full actual salary** (500→37.5, 840→63, 960→72, 430→32.25,
  450→33.75) — Golden's registered ضمان salary = full salary (contrast Maint §6.1). Thresholds are
  **per-employee**: template `>=16`; غاصب/محمود السوالقة/يوسف ابو نوير `>=8`; محمد حمد السعادنة
  **`>=12`** (a fourth variant!). The three cash loaders + حسن غريب have **no ضمان formula**. OBSERVED.
  **Bug**: Golden's count range is `COUNT(F:AI)` = days 1–30 only — day-31 attendance never counts
  toward the threshold (the day-31 column AJ is also mislabeled «2026-05-01»). OBSERVED.
- **حسن غريب المطري (r40)**: zero attendance, AV=0, **BI gross hand-entered = 274.78**, بنك.
  A fully manual payment with no hours — candidate «مقطوع»/settlement row. OBSERVED; semantics OPEN.
- **Leave subsystem** (unique to Golden): Annual & SICK sheets are per-day hour grids with
  opening balance (رصيد بداية الشهر, fractional hours e.g. 71.2966, 197.3333, 407.3333),
  month usage, closing balance. Sick/annual paid at **full rate** `hours × C/(8×31)` (units are
  8h-days here, unlike the 24h-unit ledgers of GAS/Cementra/Maint — see §9.3). خصومات (الخصمات)
  sheet supports **per-day deduction entries** + OLD column (غاصب 96.98 hand value in SALARY). OBSERVED.
- **سلف sheet exists but is EMPTY** (columns اقتطاع سلف/باقي السلفه/مجموع السلف) — no advances at Golden in May. OBSERVED.
- Totals: gross 8290.64; ضمان 397.875; net 7795.78; cash 1255.21 (3 loaders), bank 6540.57 (11).
  Gross-identity check row = **False** (حسن غريب hand row breaks it). OBSERVED.

---

## 6. The Friday/Eid engine (نسبة الجمعة + بدل العطلة) — feeds س10 and the PH-allowance rules

Layout (all files): columns AN..AS = F1..F6 (May Fridays; F1 belongs to Friday 1 May whose
qualifying week lies in April), AT=ΣF, **AV = بدل الاجازة الرسمية (Eid allowance hours)**,
**AU = ΣF + AV → SALARY!AP**, injected into AV-basic at **1.0×** for شهري only.

- **Cementra is the only file computing F by formula** (OBSERVED, e.g. Friday!AP30):
  `count = COUNT(week-window of 6 days Sat..Thu);`
  `6→8h, 5→6.66h, 4→5.33h, 3→4h, else 0.`
  A **stepped table**, approximating 8×(present/6) with hard floor at 3 days — NOT the exact
  proportional formula in the v3 glossary («الأيام ÷ أيام الأسبوع المتاحة × 8»). CONTRADICTION (rounding: 6.66 vs 6.67).
  Windows: F3←days2–7, F4←days9–14, F5←days16–21. F2 (Friday 1 May) is a hand constant from
  April's last week (6.666666 with varying decimal lengths). **F6 (Friday 29, inside Eid) is left
  empty for everyone** — the Eid-week Friday is absorbed by the 48h allowance (CONFIRMED = v3 127 no-double-dip).
- **Eid allowance AV = hand-entered 48** (6 days × 8h) for شهري; **empty for يوميات/شفتات** and for
  the two zero-attendance trainees (سامر، علاء فواز — full-month absentees get nothing → forfeiture
  consistent with v3 125). Cementra: 36×48, 25×none. OBSERVED.
- **GAS**: whole sheet empty (no شهري on site). Golden: **all hand constants** — F2..F5=8 each for
  monthly (F1 skipped entirely), + AV=48; partial-month ابو بكر got 8+8 only. Maint: hand constants
  with stepped values (8, 6.6666, 5.333, 4) + AV=48.
- **Two-rest-day employee (Maint, عوني نعوم, MHD19)**: F1=F2=F3=**16**, F4=**9.6**, AV **empty** →
  AP=57.6. 16h/week CONFIRMS the v3 two-rest-day rule; **9.6 = 16 × 3/5** shows the denominator
  is **5 available days** for such staff. He received **no 48h Eid allowance** (he is in final
  settlement «تمت المخالصة»; whether MHD19 staff generally get it is OPEN). OBSERVED.
- Maint examples: حسام الزغبي AP=85.333 (37.333+48) — matches v3's worked example verbatim.
- Rounding chaos: 6.66 / 6.6667 / 6.6666 / 6.66666666 / 5.33 / 5.333 coexist. OBSERVED.

### 6.1 Maint ضمان specifics (س37 + registered-salary evidence)
- Real rows use **`>15`**; template rows `>16` and `>=16` — third intra-file mix. OBSERVED.
- Hand constants exposing **registered insurance salaries ≠ actual**:
  حسام الزغبي BK=**45** (=7.5%×600, actual C=1000); عمر السكري BK=**22.5** (=7.5%×300, actual C=1280);
  عوني نعوم BK=**300** (C=2000; 300 = 2000×15% or 2×150 — OPEN). OBSERVED.
- سردام راغافان (Indian, C=710, نقدي): normal formula 53.25 — cash-paid expat WITH ضمان. OBSERVED.

### 6.2 Maint payment-channel / lifecycle values (س38)
BV distinct: بنك×17, نقدي×9, بنك الاتحاد×3, Jordan Ahli Bank PLC×2, البنك الإسلامي الاردني×2/×1,
Jordan Islamic Bank×2, Arab Bank PLC.×1, Bank al Etihad×1, البنك الأهلي×1, البنك الاهلي الاردني×1,
Capital Bank of Jordan×1, **«موقف للمخالصة»×1** and **«تمت المخالصة»×1** — suspension/settlement
states stored *inside the bank column* (and «موقف للمخالصة» also sits in the IBAN column BS).
OBSERVED: the موقف lifecycle has at least the states {موقف/موقف للمخالصة → تمت المخالصة}.
- Deduction ledger unit ambiguity: خصومات sheet says معتز جعفر «24»; SALARY BN hand-overridden to
  **12.9032 = 400/31 = exactly one day's salary** → the 24 was read as 24h=1 day, not 24 JD. OBSERVED.
- Other Maint specials: 13 مكافأة rows (50–100); BB personal allowance 100×1; فروقات 12.5/18.75/33.85;
  محمد صالح العايد BN=200 hand deduction; stray float 1207.638 in Swift-code column BR. OBSERVED.

---

## 7. Unified rule set (the generalization) — per-site parameter matrix

**The one engine** (CONFIRMED): per-day classification (Basic=min(A,R); OT=A−R on workdays;
rest-day=all hours when R=0; PH-day=all hours when R=PH) → priced by نوع الدوام:

| Parameter | GAS | Cementra main | Cementra Other | Golden | Maint | Shutdown |
|---|---|---|---|---|---|---|
| Monthly hourly base | C/(8×31) | same | same | same | same | — |
| Monthly OT | ×1.25 | ×1.25 | ×1.25 | ×1.25 | ×1.25 | — |
| Monthly rest-day | ×1.5 | ×1.5 | ×1.5 | ×1.5 | ×1.5 | — |
| Monthly PH work | ×1.5 | ×1.5 | ×1.5 | **×1.25 (real-row formula, dormant)** | ×1.5 | — |
| PH allowance | (48h @1× — no monthly staff) | 48h @1× | none | 48h @1× (hand) | 48h @1× (hand; none for MHD19 case) | none |
| Friday ratio | — | stepped 8/6.66/5.33/4/0 by 6-day window | — | hand 8h/wk | hand stepped; two-rest = 16h/wk ÷5 | none |
| شفتات basic | Basic×C/Required (+vestigial Friday!AX) | Basic×C/Req | — | Basic×C/Req | — | — |
| شفتات OT / rest / PH | 1.25 on C/248 / 1.25 / 1.5 | same | — | 1.25/1.25/1.25(real-row) | — | — |
| يوميات basic | **(Basic/8)×14** (14 JD/8h-day) | **Basic×18/16** (18 JD/16h-day) | **AllHours×C** (C=1.125/1.25/2.25 per hour) | **(Basic/12)×(C/27)** | n/a (all شهري) | **(Hours/12)×يومية** (17/20/25/30/35/40/45/80 JD per 12h-day) |
| يوميات OT rule | flat 1 JD/h | same rate 18/16 | same rate (no premium) | 290-based ×1.25 | n/a | none (flat all hours) |
| يوميات rest-day/PH | ×1 / ×1.5-on-290 | ×1 / ×1.5 | flat | ×1 / ×1.5(real-row) | n/a | none |
| Sick/annual units | 24h-days, ÷3 formula | same (+ stale /240,/248 hardcodes) | same | **8h units, full rate, balance ledger** | 24h-days ÷3 | none |
| Allowance proration divisor | roster days (13/12/31/25) | roster days (21/31) | 31 (KK) | — (D=0/absent) | roster days | none |
| ضمان threshold in cells | real `>8`; template `>16`,`>=16`; 4 forced consts | `>=16`; 15 unenrolled | consts 21.75 ×3 | `>=16`/`>=12`/`>=8` per employee; on FULL salary | real `>15`; consts vs registered salary | none at all |
| Payment channels seen | بنك/نقدي/named banks | نقدي/بنك/الاسلامي | نقدي only (legend lists علاونه) | بنك/نقدي | 12 bank names + نقدي + موقف للمخالصة/تمت المخالصة | علاونة/نقدي/على راتبه/موقف |
| Net rounding | TRUNC(net,2) | same | same | (n/a — no TRUNC col obs.; BU absent) | TRUNC | none |

**Dimension of variation** (INFERRED): the pricing parameters vary by **site/contract**
(داير الدفع = the client contract), the roster by **site + group/individual** (MHDn per person),
the ضمان basis/threshold by **individual employee** (registered salary + manual judgment),
and the sick/annual convention by **site bookkeeping style** (identical money outcome).

Key identity (OBSERVED): sick/annual pay `hours/(8×DaysInMonth)×C/3` with hours logged in
**24h-per-day units** equals exactly `days × C/DaysInMonth` = one full day's salary per leave
day. The `/3` is NOT a pay cut — it cancels the 24h encoding. Golden reaches the same result
with 8h units at full rate. The stale `/240`,`/248` hardcodes in template rows (all files)
would silently mis-pay in other months.

---

## 8. The parallel statements (س48)

Three different animals were found under the "Sheet1" name:

1. **Maint `Sheet1` = the client-billing statement (this is the 2.5/3.125 sheet)** — OBSERVED:
   same 43 workers + same reference numbers (BE = payroll BY), same day-hour grid, priced at
   **flat 2.50 JD/h (Helpers) or 3.125 JD/h (Technicians)**, net = gross (no deductions, ضمان empty).
   - **Hour mismatches vs payroll** (billed≠paid): ايوب ابو شيخه 214.5 vs 222.5; خالد عيد 249.83 vs
     236.5; عدي هويمل 288.66 vs 258; محمود اسحاق 200.5 vs 232.5; هشام اسماعيل 277.08 vs 251.75.
   - **One billed person absent from payroll**: ايهاب حسن رضوان البايض (8h → 20 JD, ref 92806).
   - **OT priced inconsistently** in the billing sheet itself: خالد عيد OT at 1.0483 (=260/248 —
     a *worker* rate pasted into billing), عدي at 1.1290 (=280/248), هشام at 2.50 (billing rate).
2. **GAS `Sheet1`** — same 17 employees, same total hours (±0.01), all constants, priced at flat
   **1.048387 JD/h = 260/248** for basic AND for the separate «الاضافي» column; net=gross; no
   deductions; reference numbers = payroll BY. The «الاضافي» hour figures do not equal payroll OT
   (derivation unknown). INFERRED: a legacy/old-wage-scale (base 260) parallel calculation;
   purpose OPEN.
3. **Cementra `Sheet1`** — 62 rows, constants: OT rate mostly 1.0484 (=260/248), some rows
   1.1290 (=280/248) and 1.13; several employees priced at flat **1.000 JD/h** (=248/248);
   some rows have hours but **no pay at all** (زيد، سامر، عصام، علاء فواز). Effective bases
   248/260/280 per employee. INFERRED: previous salary-scale statement (پre-290 minimum wage),
   likely the source for فروقات comparisons; OPEN — ask customer (س48).
4. **Cementra Other `5_2026`** — not a rate sheet but the *source attendance* statement with
   the نقل/لم-ينقل routing notes (§4).

---

## 9. Data-quality catalogue (system must tolerate / clean these)

1. **Header ≠ content**: SALARY!AQ «ساعات الاجازة الرسمية» actually holds REST-DAY hours (Over_2);
   AO «إضافي 1.5 العيد» holds PH-day hours. Golden's renamed headers prove the customer knows.
   OBSERVED.
2. Golden day-31 column labeled «2026-05-01» in SALARY, Annual, SICK; ضمان COUNT ranges exclude
   day 31. OBSERVED.
3. Shared ledgers pasted per file (سلف 206 rows, Sick 27 rows) contain mostly other sites'
   people; 2 سلف rows lack employee numbers (احمد غنيمه السيد، اكرم خليل الطوره) → VLOOKUP misses.
   Advances keyed by employee number; deductions keyed by NAME (`VLOOKUP(B, خصومات!B:C)`) —
   two different join keys in one sheet. OBSERVED.
4. Hand-override pattern: constants replacing formulas mark every exception (ضمان forces, sick
   denial, advances, allowances) — no audit trail. OBSERVED (deviation scans above).
5. Stray values in wrong columns: 1207.638 in Maint Swift col; «موقف للمخالصة» in IBAN; a person's
   name («قصي يوسف سعود ابو رياش») inside Shutdown نوع الوظيفة; numbers and names mixed in
   السلف تجميع «تم الترحيل» column. OBSERVED.
6. Spelling drift: التشدير/تشدير, المشاقبه/المشاقبة/المشافبه; text dates with typos
   («19-4--2026»); one advance dated **2026-07-24** inside the April/May ledger. OBSERVED.
7. SUBTOTAL vs SUM traps: Cementra row 88 excluded from all totals; hidden rows everywhere
   (Shutdown DATA hides 185 rows that *contain real hours*). OBSERVED.
8. Rounding: bank net = TRUNC(x,2); Friday steps 6.66 vs 6.6667; per-file decimal styles. OBSERVED.

---

## 10. Shutdown Salray 4_5 2026.xlsx — the cross-month cycle (س39) and channels (س38)

### 10.1 Cycle & consolidation architecture — OBSERVED
- Day columns run **13 Apr … 30 Apr then 1 … 17 May** (35 days) in both DATA and All (Salary):
  the single 13 Apr–17 May statement window (v3 174 confirmed in-data).
- **DATA** (932 rows) = a union of **32 source statements** («File» column), each split into a
  `…4-2026` and `…5-2026` half (per calendar month!), grouped («Groupe») into 9 work packages:
  MHD 222, u2 boiler auxiliaries 217, u2 boiler proper 142, iti scaffolding 119, DROPPING CHUTES
  INSULATION 71, amco shutdown 66, EMD 47, IMD 24, Rigging 24. «القسم» carries client PO numbers
  (`mhd p.o :om106252`, `bmd night shift om106240`) and foreman/engineer group labels.
  Company column: **OMCO 866, AMCO 66** — two client entities in one payout file (س31 relevant).
- **All (Salary)** (456 rows) consolidates by **name**: every day cell is
  `=SUMIF(DATA!$B:$B, $B, DATA!day)` — cross-month totals per person; gross
  `AP=(يومية/12)×Σhours` — **flat 12-hour-day divisor, no OT/PH premiums at all**;
  net = gross − سلف − خصومات. **No ضمان anywhere** (column exists, always empty).
- Name-collision management: homonyms get a "1" suffix (**فايز عبدالرحيم علي المرايات** ref? and
  **فايز…المرايات1**, 144h/204 vs 24h/34 — two individuals, both علاونة). OBSERVED.
- Totals: **74,850.5 hours; gross 191,278.125; advances deducted 25,750; net 165,604.2083**
  (matches v3's "≈165 ألف دينار"). OBSERVED.

### 10.2 Payment channels & the على راتبه mechanism (س38) — OBSERVED
- نوع التحويل: **علاونة 346, نقدي 105, على راتبه 4, موقف 1**. نوع الوظيفة: دائم 69 (permanent
  Tajwal staff working the shutdown), blank 385.
- **«على راتبه» is implemented by deleting اليومية (rate D)** so `AP=(blank/12)×hours = 0`: the
  4 rows keep their hours (22 / 6 / 12 / 34h) but gross=net=0 here, and the money moves through
  the person's monthly payroll: خالد علي عوض الله عيد and محمود اسحق فرهود عيد are Maint payroll
  employees (and exactly these two show billed-vs-paid hour gaps in Maint — the merge is the
  likely cause); كايد ابو ارقيبه (HK) and محمد احمد عساف likewise دائم.
  **Double-payment prevention is purely manual** (blank the rate). OBSERVED; formal rule OPEN.
- **«موقف»**: عمر احمد ابو هويدي (fabricator, 200.5h, gross 668.33, سلفة 100, net 568.33) —
  net computed and *held*; both BA and BB = موقف. OBSERVED.
- **أبو قديري case**: ابراهيم جميل ابو قديري (ref 143363, دائم) worked GAS May roster (108.04h,
  paid via GAS file, بنك الإسكان) **and** 65 shutdown hours (27–29 Apr + 4–6 May) paid **نقدي 92.08**
  in this file — two payouts, two channels, one month, no linkage except the shared ref number.
  OBSERVED. Relatives محمد مطلق ابو قديري (48h/68, علاونة) and يزيد ابوقديري (48h/80−20 سلفة, علاونة).
- **السبايله case**: وسام بلال السبايله 168h → 280, سلفة 70, علاونة; **ابراهيم ايمن السبايله took 2
  advances (20+20 JD, 16 & 24 Apr, vouchers 20277/21122, كشف 1652/1) but has NO earnings row in
  All (Salary)** — an advance-holder who never appeared on payroll (recovery risk). OBSERVED.
- 24 visible zero-hour rows in DATA (onboarded, never worked). OBSERVED.

### 10.3 Advances subsystem — OBSERVED
- **السلف المصدر**: 517 individual advance payments, total **19,280 JD**, fields: serial, name,
  amount, **رقم سند الصرف (voucher), رقم الكشف (batch statement 1–7, 1652, 1655), date** —
  batch dates 16/24/27 Apr, 1/9/14/15 May (9 May alone = 255 payments), plus one 2026-07-24 outlier.
  Up to **3 advances per person** (dozens of cases).
- **السلف تجميع**: `SUMIF` aggregation by name (332 people); «تم الترحيل» posting column is
  polluted (names + numbers).
- **Reconciliation break**: All (Salary) deducts **25,750** in سلف vs ledger total **19,280**;
  the sheet itself carries the difference **−6,470** as a bare constant under the advances total
  (row 460). OPEN — where did the extra 6,470 in deductions come from (prior cycle? unrecorded
  batches?).

### 10.4 المباشرات onboarding register — OBSERVED
- Title: «كشوفات التشفيت اومكو / شهر 4». 364 rows, all الحالة=«جاهز». Fields: name, status, Job,
  الرقم الوطني, رقم الهويه, تاريخ المباشره (TEXT dates 19 Apr–5 May; bulk 24–26 Apr = 171 people),
  **الراتب اليومي** {17×74, 20×126, 25×5, 30×4, 35×1, 40×135, 45×4, 80×15}, ملاحظات.
- Trades: Helper 125, HK 74, SCAFFOLDER 37, Mechanical technician 37, insulation 36, WELDER LP 16,
  WELDER HP 14, fabricater 10, HSE 4, PIPE FITTER 3, Mechanical ELECTRIC 2, RIGGER, gass cuter,
  builder, ADMIN, SUPER BMD, SUPER WELDER HP.
- Notes: «مصري الجنسيه» ×34, «دائم» ×17, «وثيقة جواز سفر» ×2, and **four mid-cycle job-title
  changes with effective dates** («تم تحويل مسماه الوظيفي الى فني سقايل من 29-4», «…مساعد من 28-4»,
  «…فني سقايل من 24-4-2026», «…من 30-4-2026», «…طوبرجي») — the تحويل مسمى / rate-change-with-
  effective-date requirement in the wild. OBSERVED.

### 10.5 The rate-4 contradiction — OBSERVED, resolution OPEN
Three workers (فارس الخطيب، محمد ابورياش، وليد عبدالرزاق) appear in the May half-statements with
**يومية = 4** (e.g., 148h → 49.33), having 40 in the April half. **All (Salary) prices their whole
cycle at 40** (فارس: 216h → 720 vs DATA-computed 276). Either the source files mistyped 40→4 and
the consolidation silently corrected it, or the consolidation overpays. Also generally: DATA's
pasted AT/AU (basic/OT from source statements, e.g. أبو قديري 46.67+3.5=50.17) disagree with
its own `AO=(AN/12)×D` (=51) — source statements applied some basic/OT split that the flat
consolidation discards. OPEN.

### 10.6 Shutdown الدوام sheet
A stub: 512 name rows pulling `='All (Salary)'!…` with day-1 = 13 April; classification blocks
empty (no roster logic for shutdown). Confirms: **shutdown pay bypasses the classification
engine entirely** — flat hours × rate/12. OBSERVED.

---

## 11. Answers-in-evidence for the open questions (what these files contribute)

- **س37 (ضمان threshold)**: now documented as *five* cell variants (`>8`, `>=12`, `>15`, `>16`,
  `>=16`) plus per-employee manual forces (deducted at 5 and 7 days in GAS; unenrolled at 16 days
  in Cementra) and per-employee registered salaries (Maint 600/300 vs actual 1000/1280; Golden =
  full salary; flat 21.75 for hourly-rate people). The threshold is not a single number anywhere;
  cross-site day totals appear to drive the manual forces. Recommendation: model as
  (enrollment flag, registered salary, threshold parameter, manual override with reason).
- **س38 (channels/موقف/على راتبه)**: channel value set observed = {بنك (+11 named banks), نقدي,
  علاونة, موقف, موقف للمخالصة, تمت المخالصة, على راتبه}. على راتبه = blank-the-rate manual merge;
  موقف keeps computed net pending; مخالصة states appear only at Maint. Double-payment prevention
  is manual and partially reconstructable (billed-hours gaps at Maint for the merged pair).
- **س39 (cross-month cycle)**: mechanism = per-month half-statements united by SUMIF-by-name into
  one settlement (13 Apr–17 May); one payment at cycle end; advances batched inside the cycle
  (7 batches); NO ضمان interaction at all for shutdown workers; permanent staff bridge to monthly
  payroll via على راتبه. Boundary rules for the 4-2026/5-2026 split are bookkeeping-only (no pay
  difference — flat rate).
- **س47 (trainees)**: تدريب التعبئة paid at normal monthly hourly rate for hours attended (8h→9.35),
  cash, no ضمان, no allowances, no reference number yet.
- **س48 (Sheet1)**: the 2.5/3.125 sheet is Maint's **client-billing statement** (same refs, flat
  sale rates, no deductions) with 5 hour-discrepancies + 1 billed-not-on-payroll person; GAS and
  Cementra Sheet1s are a *different* thing (260/280/248-based legacy recalculations) — still OPEN.
- **س15 (multi-contract ضمان)**: Golden's CA/CB 290-split of cash pay and Maint's registered-vs-
  actual constants supply the evidence base; forced GAS deductions tie to cross-file day counts.
- **س2 (rounding)**: TRUNC(,2) for bank nets; stepped Friday values; no minute-level rounding
  visible in these files (day cells arrive pre-rounded to 2 decimals of hours).

---

## 12. File/sheet inventory (reference)

| File | Sheets (state) | Real data extents |
|---|---|---|
| GAS_Salary_5_2026.xlsx | SALARY (27 hidden cols; rows 3–26 hidden), الدوام (238 cols), Friday, Sick, سلف, خصومات(empty), Sheet1 | 17 employees rows 28–44; totals 88–90; June block 91–105 |
| Cementra Salary_5_2026.xlsx | SALARY, الدوام, Friday (46 hidden rows, col M hidden), Sick, سلف (199 hidden rows), خصومات(empty), Sheet1 | 61 rows 28–88 (r88 = سامي extra row); totals 89–92 |
| Cementra Other Salary_5_2026.xlsx | SALARY (70 hidden rows), الدوام, Friday(empty), Sick, سلف, خصومات(empty), 5_2026 (source, 5 hidden rows) | 12 rows 28–39; totals 88; channel legend 90–92 |
| Golden Salry_5_2026.xlsx | SALARY (24 hidden cols, 65 hidden rows), الدوام, سلف(empty), Friday (75 hidden rows), Annual, SICK, الخصمات | 14 rows 27–40; totals 87–91 |
| Maint_Salary_5_2026.xlsx | SALARY, Friday, الدوام, Annual, Sick, سلف, خصومات, May 2026 MHD Maint. MP (2) (client plan; cols B,D hidden), Sheet1 (billing) | 43 rows 28–70; roster table rows 4–24 (M,K,MHD1–19) |
| Shutdown Salray 4_5 2026.xlsx | المباشرات (361 hidden rows), DATA (185 hidden rows WITH data; cols AN–AQ hidden), All (Salary), السلف المصدر, السلف تجميع, الدوام (stub) | 364 onboardings; 932 DATA rows; 456 consolidated; 517 advances |

All numbers in this document were read or recomputed directly from the workbooks; cell
references are 1-based openpyxl coordinates on the named sheets.
