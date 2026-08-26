# Tajwal Documentation Analysis — Exhaustive Findings

Analyst pass over ALL Markdown documentation in the Tajwal requirements-discovery corpus, 2026-08-16.

**Sources read in full (line by line, all Arabic):**

| # | File | Date | Nature |
|---|------|------|--------|
| D1 | `docs/first-meeting/01_وثيقة متطلبات.md` | 13 Aug 2026 | v1 requirements doc, customer copy (251 lines) |
| D2 | `docs/first-meeting/وثيقة_المتطلبات_المؤكدة_v1.0.md` | 12 Aug 2026 | Internal "confirmed requirements" v1.0 with requirement IDs EMP/ROS/ATT/CAL/FRI/PAY/WFL/BIL/ADM/NFR (305 lines) |
| D3 | `docs/first-meeting/أسئلة_استيضاح_المتطلبات_للعميل.md` | 12 Aug 2026 | Internal clarification-questions draft, **53 questions with 🔴🟡🟢 priorities** (244 lines) |
| D4 | `docs/first-meeting/ملف الأسئلة — نسخة العميل v1 (1).md` | 13 Aug 2026 | Questions file actually sent to customer, **35 questions with ★ markers — DIFFERENT NUMBERING from D3** (105 lines) |
| D5 | `docs/second-meeting/وثيقة المتطلبات — نسخة العميل v3.md` | 15 Aug 2026 | Requirements v3 — most authoritative, customer-reviewed (275 lines) |
| D6 | `docs/second-meeting/تحليل الاجتماع الثاني — 15 آب 2026.md` | 15 Aug 2026 | Internal deep analysis of 93-min second meeting transcript (149 lines) |
| D7 | `docs/second-meeting/تحليل ملفات أشهر 45 والبصمة — 15 آب 2026.md` | 15 Aug 2026 | Internal analysis of months 4–5 salary files + 2 fingerprint files; proposed new questions س36–س48 (139 lines) |
| D8 | `docs/left-questions.md` | 15/16 Aug 2026 | Current remaining questions, customer copy — the authoritative open list (13 questions) (43 lines) |
| D9 | `design-guidelines.md` (repo root) | 16 Aug 2026 | Tajwal-specific UI design guide adapted from nova-derma PRD §10 (119 lines) |

**Confidence tags:** CONFIRMED (explicit customer statement / multiple independent sources), OBSERVED (demonstrated in files or verification runs), INFERRED (generalized from examples, not customer-confirmed), OPEN (insufficient evidence).

---

## 0. Critical traceability note: THREE question-numbering systems exist

Anyone using these docs must know this or they will mis-cite questions:

1. **D3 (internal draft, 12 Aug):** س1–س53 with 🔴/🟡/🟢. Never sent to the customer as-is.
2. **D4 (customer copy v1, 13 Aug):** س1–س35 with ★. This is the numbering the second meeting walked through (D6 explicitly quotes question numbers 17, 20, 21, 24, 25, 28, 29, 35 from this system) and the numbering **continued** by D7 (which appended س36–س48) and used by D8 (left-questions) and by v3's cross-references.
3. **D7 additions (15 Aug):** س36–س48, appended to the D4 numbering after Excel-file analysis.

All references below use the D4/D7/D8 numbering unless explicitly labeled "D3-numbering". Several D3 questions were never carried into D4 and never answered — inventoried in §B.4.

Also: **a v2 of both documents existed and is gone.** v3's preamble states v2 was built from v1 + second meeting + May 2026 files + 2 fingerprint files, then the customer reviewed v2's accompanying question file *in writing* and answered; v3 absorbed those answers ("نقلنا في هذه النسخة كل جواب محسوم إلى موضعه"). This written round is why several items D6 lists as "open after the meeting" appear as settled rules in v3 (e.g., employee portal, mid-month rate change, income tax in scope). The v2 files are not in the repo; the written answers themselves are not in the repo either — the only evidence of them is the delta between D6/D7 and v3/D8.

---

## A. Complete requirements inventory from v3 (baseline)

v3 is customer-reviewed; its rules default to CONFIRMED unless v3 itself defers them. Section/item numbers refer to v3's own structure ("v3 §1.4" = section أولاً item 4).

### A.1 Employee file & contracts (أولاً: ملف الموظف والعقود)

| Ref | Rule (English) | Arabic key term | Confidence |
|---|---|---|---|
| v3 §1.1 | One employee file per person with a unique internal job number (الرقم الوظيفي) as the master identifier in all screens/reports. Reality: each employee has **multiple parallel IDs** — internal reference number, per-client-device badge (Hussam = 82308 internally, TB121 on the Attarat device), BioTime ID, and a per-statement serial. An explicit mapping table is required: (badge number × device/site) → unified job number. Badge numbers are NOT unified across sites; client-owned devices are enrolled by the client who assigns the number. | جدول ربط الأرقام | CONFIRMED |
| v3 §1.2 | Employee ↔ contracts is 1-to-many. Contract = (project/site + job title + pay rate + billing rate + attendance type). A dedicated linking screen shows all of an employee's contracts together. The system performs a **concurrency check**: rejects attendance for one person in two places at the same time; detects overlapping in/out across contracts. | العقد، فحص التزامن | CONFIRMED |
| v3 §1.3 | An employee may work multiple titles/rates **in the same day**; each period's hours attributed to its title and rate. Live cases: Atwil (عتويل) in May file = two employee rows (1.25 washing/lube, 2.25 tire-repair) → one person, two contracts in the new system; Zaid Al-Mashaqbeh (زيد المشاقبة): monthly in packing + daily-wage in the vacuum unit (الشافطة). | تعدد العقود في اليوم | CONFIRMED |
| v3 §1.4 | Attendance type is a mandatory contract field and决定s the salary formula. **Four types**: monthly (شهري), shifts (شفتات), daily-wage (يوميات), lump-sum (مقطوع). Lump-sum = open retainer ("this work whenever I ask, and you get 600 JOD"): no defined hours or duration, paid per the agreed deal (الديل), paid in full while the service stands, discretionary year-end bonus. Lump-sum workers may punch for documentation only — punches never enter their pay computation. | مقطوع | CONFIRMED |
| v3 §1.5 | Duplicate accounts (one person under two numbers) handled by a merge feature moving all historical transactions to the correct number without losing a single hour. | دمج | CONFIRMED |
| v3 §1.6 | Departments, nationalities, contract types, job titles are independent lookup tables managed from their own screens. A title can have **grades with different rates** (low-pressure welder 40 JOD/day, high-pressure 80) and a worker's title can change mid-cycle with an effective date ("تم تحويل مسماه إلى فني سقايل من 29-4") → the system adopts a **profession + grade + rate + effective-date** model. | مهنة بدرجة وريت وتاريخ سريان | CONFIRMED (grades/effective-date OBSERVED in shutdown file, absorbed by v3) |
| v3 §1.7 | Contract is linked to a department; selecting a department lists all its employees. Departments are entities that **open and close with dates**: Cementra has departments outside the base contract (التشدير tire-shedding?, الشافطة vacuum, الغسيل washing) with special rates; one activity lived 1.5 years, closed, and may return. | الأقسام كيانات بتواريخ | CONFIRMED |
| v3 §1.8 | Rate lives on the employee-contract, not the title ("ممكن ميكانيكي يكون فيه أربعة ريتات" — one mechanic title can carry four rates). Financial fields are **separated by contract type**: monthly salary vs daily rate vs hourly rate — the single "salary" column in their files carries all three meanings (600 = salary, 17 = daily rate, 1.25 = hourly rate) and the system must split them. | الريت على مستوى العقد | CONFIRMED |
| v3 §1.9 | Every employee has a running financial account (ledger): current-month advance, old carried advances, remaining balance. | حساب مالي جارٍ | CONFIRMED |
| v3 §1.10 | New-employee onboarding starts in the field: site engineer photographs documents under his permission → temporary file → later approval. The **approved mechanism is manual entry assisted by OCR** from the photo; if Civil Status data or an API becomes available (Abu Ghazi is following up), auto-fill becomes trusted. (v1's "reads the ID barcode and auto-fills" was corrected as technically inaccurate.) | التوثيق الميداني، OCR | CONFIRMED |
| v3 §1.11 | Employee file holds full disbursement data: pay method, IBAN, Swift, English name. Payment channels are wider than two — detailed in §6.6. | بيانات الصرف | CONFIRMED |
| v3 §1.12 | **Insurance salary (راتب الضمان) is fixed in the employee file**: social security contribution computed on a registered insurance salary that may differ from the computed salary (common basis 290 → 21.75 employee share), with exceptions stored as fixed values. Rates: **7.5% employee, 14.25% company**; the company share appears on the salary statement for accounting entries. | راتب الضمان | CONFIRMED |
| v3 §1.13 | Fingerprint-exempt category (project managers and peers) defined by a role/attribute on the file; paid a full fixed salary not tied to hours: **no overtime, no Friday ratio**, but allowances/bonuses may be granted. Suggested hours recorded for documentation only. | المعفيون من البصمة | CONFIRMED |
| v3 §1.14 | Employee self-service portal: the worker logs in to see his own data, attendance, salary slip (السلب), and advance balance — in addition to the client portal. | بوابة الموظف | CONFIRMED (was open at meeting time — closed in the written round) |

### A.2 Rosters & shifts (ثانياً: الروسترات والشفتات)

| Ref | Rule | Arabic key term | Confidence |
|---|---|---|---|
| v3 §2.1 | Shift types in production: morning with flexible entry, evening, **night crossing midnight** (codes D and N in the client's roster inside the Maintenance file), rotational 8/10/12 hours, and **16-hour shifts actually existing at Golden Triangle**. Shift definition remains maximally flexible from screens. | شفت ليلي، 16 ساعة | CONFIRMED |
| v3 §2.2 | Cycle patterns are freely composable, covering everything found live: 7×7, 4×4, 12×2, 6×1, 5×2, the **mirrored GAS1/GAS2 pair** (one's work days are the other's rest days), and daily-wage with a 12h×27-day roster. **One name means different things per site** (M = 168h in Maintenance, 200 in GAS; K = 8×31 here, 12×27 there) → pattern names are scoped to site/department with a unified registry preventing mix-ups. | نطاق أسماء الأنماط | CONFIRMED |
| v3 §2.3 | Annual (full-year) roster planning is **Phosphate only**; all other projects plan monthly because the client flips patterns at any time. | تخطيط سنوي/شهري | CONFIRMED |
| v3 §2.4 | "المطلوب" (required monthly hours) is derived automatically from the month's roster and is the reference for comparison and computation. **PH (public holiday) days do not count into المطلوب**: pattern M in May required 168, not 216, because six holiday days (25–30 May) left the count — so a holiday absentee never looks short of target. | المطلوب، PH خارج المطلوب | CONFIRMED |
| v3 §2.5 | Any month can be granted **special treatment** reducing/increasing basic shift hours; Ramadan is the example: 12h shift → 9 basic, 8h → 6. Two faces: **payroll** — attending the reduced hours counts as a full day, attending less counts actual; **billing** — actual hours billed if the client doesn't recognize the reduction. The system separates the special month's payroll effect from its billing effect per client. | الشهر ذو المعاملة الخاصة | CONFIRMED |
| v3 §2.6 | Roster modification allowed to three parties: project manager, HR (شؤون العاملين), payroll team. Applies **from the edit day forward only** (never retroactive); recalculation available immediately; if it touches approved days, only those days re-enter the approval cycle. | تعديل الروستر | CONFIRMED |
| v3 §2.7 | The roster carries **two dimensions: hours and days** — some entitlements bind to hours, others (allowances, bonuses) to count of attendance days. | ساعات وأيام | CONFIRMED |
| v3 §2.8 | Individual (per-person) rosters supported — a pattern may be created for a single named employee; found live in the Golden Triangle file (صابرين السودة). | روستر فردي | CONFIRMED/OBSERVED |

### A.3 Attendance recording (ثالثاً: تسجيل الحضور)

Preamble: "الأتيندنس بالنسبة إلنا مصاري" (attendance is money to us). Six entry methods: (1) automatic pull from connected devices; (2) Excel/CSV upload; (3) **suggested auto-fill** from each employee's roster hours (a 12h-shift worker is suggested 12, not 8), supervisor edits exceptions only; (4) manual single-employee whole-month screen; (5) manual department entry daily or weekly; (6) fingerprint correction under permission. All CONFIRMED.

| Ref | Rule | Confidence |
|---|---|---|
| v3 §3.1 | Two live fingerprint sources: **their own BioTime system** (Transaction report: raw punches with explicit Check In/Check Out state, from named devices like Karaj and Restaurant, exports CSV/Excel/PDF/Text) and **client-owned devices** (FILO daily report from Attarat). System ingests both formats. | CONFIRMED |
| v3 §3.2 | The client-device FILO report **splits night shifts**: Friday entry on one row, Saturday exit on another, Total never computed (212 of 213 sample rows missing one side). A **re-pairing engine across day boundaries** is the core of processing this source. | CONFIRMED/OBSERVED |
| v3 §3.3 | Missing and duplicated punches are a daily reality (July: 798 ins vs 762 outs; double punches 15 minutes apart; an in/out pair one minute apart). Handled by **declared cleaning rules + a permissioned processing screen — never silent correction**. | CONFIRMED/OBSERVED |
| v3 §3.4 | **Entry-day rule** fixed: a midnight-crossing shift attributes all hours to the date of the first entry punch, including across month end (seen live: July export deliberately extends to the morning of 1 Aug). **Exception agreed for public-holiday nights; final wording pending in questions file (س1).** | CONFIRMED, exception OPEN |
| v3 §3.5 | Every movement recorded bound to four things: employee, site, contract/title, entry date. System must anticipate geographically adjacent sites (القطرانة Qatrana) where punches could mix. | CONFIRMED |
| v3 §3.6 | Attendance outside the roster window is not counted automatically; **overtime is only approved when supported by an attached document**. | CONFIRMED |
| v3 §3.7 | System issues the daily attendance sheet signed by both parties, each party having its own template. | CONFIRMED |
| v3 §3.8 | Entry cadence: daily, at most weekly; monthly batching is out (650 employees can't be reconciled in one monthly pass). | CONFIRMED |
| v3 §3.9 | If an employee exceeds **16 hours in a day the system alerts but does not block** — the client may work him more (reality: 18h and 22h days at Ghuwarf per D6); the system's job is to notify, not stop. | CONFIRMED |
| v3 §3.10 | Device enrollment: their devices enrolled by them via BioTime; client devices enrolled by the client who assigns the number; the ID mapping table (§1.1) is the bridge. | CONFIRMED |

### A.4 Hour classification engine (رابعاً: تصنيف ساعات العمل)

Daily classification per employee per day, actual vs roster hours (extracted directly from their spreadsheet formulas — INDEX/MATCH blocks in the 238-column الدوام sheet):

- Day marked PH → all actual hours = holiday work.
- Rest day (0 roster hours) → all actual hours = rest-day work (العمل في يوم راحة).
- Normal work day → basic = MIN(actual, roster); excess = overtime.
- **Continuity constraint mandatory**: basic + OT + rest + holiday = total actual; exists as a TRUE/FALSE check column in every file; becomes a permanent system constraint. — All CONFIRMED.

Pay multiplier matrix (v3 §4 table):

| Hour class | Monthly | Shifts | Daily-wage |
|---|---|---|---|
| Within roster | 1.00 | 1.00 | hourly rate |
| Above roster (OT) | 1.25 | 1.25 | per site (see §6 formulas) |
| Rest-day work | **1.50** | **1.25** | plain rate, no multiplier |
| Public-holiday work | 1.50 | 1.50 | — (no holidays marked on their patterns) |
| Unworked-holiday allowance | 1.00 within basic | not entitled | not entitled |

All CONFIRMED (verified numerically in D7: monthly matched 42/42 in Maintenance).

Numbered notes:
1. v3 §4.n1 — PH marked on the roster pattern flows to everyone linked to it; **daily-wage patterns are never marked** → daily-wage workers are outside holidays both for entitlement and deduction. CONFIRMED.
2. v3 §4.n2 — **Shifts OT is computed on the calendar-month rate (salary ÷ 248), not the المطلوب rate used for their basic pay.** Extracted from formulas and deliberately kept as-is ("أثبتناه كما هو مستخرجاً من معادلاتكم"). OBSERVED, adopted; the "is this intended or an Excel habit?" question (D7 س40) was dropped, see §E.18. |
3. v3 §4.n3 — PH multiplier is 1.5 for everyone, but its definition is **configurable under permission** if a contract or season requires otherwise (e.g., Eid hours tracked for possibly more than 1.5). CONFIRMED (weakened from v1's "no exceptions ever", see §B). |

### A.5 Friday ratio & public holidays (خامساً: نسبة الجمعة والعطل الرسمية)

| Ref | Rule | Confidence |
|---|---|---|
| v3 §5.1 | Full entitlement 8 hours conditioned on completing six work days; formula: **actual work days ÷ available week days × 8**. Weekly computation (not monthly); weekly ratios summed at month end and added to basic at multiplier 1. | CONFIRMED |
| v3 §5.2 | Friday ratio is **monthly employees only** — not shifts, not daily-wage, not lump-sum. | CONFIRMED |
| v3 §5.3 | The ratio **adapts to the short week**: if a holiday falls mid-week and required days become five, the whole scale shifts — 5 days → 8h, 4 → 6.66, 2 (previously nothing) → 4. The denominator is the **available** week days, not a fixed 6. | CONFIRMED |
| v3 §5.4 | The qualifying-day threshold (minimum hours for a day to count) is **configurable in the system**; the system provides all options, the permission holder picks the running rule. Same threshold governs allowance proration. | CONFIRMED as configurability; the actual business value OPEN (see §E.5) |
| v3 §5.5 | **A new hire takes his first Friday as a full 8 hours** whatever his partial week, because he has no prior attendance ("وإلا ما بيكمل راتبه") — the single exception to the scale. | CONFIRMED |
| v3 §5.6 | Whoever works Friday itself AND completes his six days **collects both**: pay for actual Friday hours at their multiplier plus the full Friday ratio. (Reverses v1.0's FRI-005 — see §B.3.) | CONFIRMED |
| v3 §5.7 | **Public-holiday allowance (بدل العطلة) for monthly employees**: whoever was attending before the holiday and attended at least one day after it — even if late then regularized — earns 8 fixed hours per holiday day at multiplier 1 within basic (May: 48h for six days). Actual holiday work pays on top at 1.5 — **allowance and work stack** (Hussam: 48 allowance + 14 Eid hours × 1.5). Whoever broke off around the holiday loses the entire allowance. | CONFIRMED |
| v3 §5.8 | No double-dipping between allowances: a Friday inside the holiday span pays the holiday allowance and does not enter the Friday ratio (PH days already left the week count). | CONFIRMED |
| v3 §5.9 | Two-rest-day monthly (admin 5×2): system lets the permission holder define the case; the rule extracted from the files is a **16-hour weekly ratio with denominator 5** (Awni: 3-day week gave exactly 9.6) so he reaches full contractual salary. | CONFIRMED as configurable; the extracted rule OBSERVED (D7 asked in س44 whether general or personal privilege — dropped; see §B.4) |
| v3 §5.10 | Friday at month start whose week lies in the closed previous month: system computes automatically; **working assumption** = count from the previous month's week days (as the Attarat file does) unless directed otherwise. | INFERRED (explicitly an assumption; two contradictory practices exist — §E.4) |
| v3 §5.11 | A government-declared holiday may not be recognized by the client (the national-team match postponement dispute; Ramadan reduction rejected by some clients). Every holiday defined on **two levels**: payroll effect (internally binding) and per-client billing recognition (a contract option). | CONFIRMED |
| v3 §5.12 | Effect of approved annual/sick leave on the week count remains in the questions file (س10). | OPEN |

### A.6 Payroll (سادساً: احتساب الرواتب)

Displayed basic salary = shift-hours value + Friday ratio + holiday allowance, so an employee meeting المطلوب sees his full contractual salary. CONFIRMED.

Four basic formulas:
- **Monthly**: salary ÷ (8 × calendar days) × (basic hours + Friday ratio + holiday allowance). Verified case by case in the May file. CONFIRMED.
- **Shifts**: basic hours × (salary ÷ المطلوب from roster); denominator varies monthly; system shows the effective hourly rate each month. CONFIRMED.
- **Daily-wage, three site models**: Shidiya (hours ÷ 8 × daily rate [14 JOD]; OT flat 1 JOD/hour), Cementra (hours × daily 18 ÷ 16 = 1.125/h; OT at the same rate), Shutdown (hours × daily rate ÷ 12). The daily-wage model is parameterized per site with **two parameters: day-hours denominator + OT rule**. CONFIRMED. |
- **Lump-sum**: fixed amount paid in full while the service stands, outside hour/ratio computation. CONFIRMED.

| Ref | Rule | Confidence |
|---|---|---|
| v3 §6.1 | Division always by the actual month's days, each month on its own. | CONFIRMED |
| v3 §6.2 | General allowances prorated by attendance: allowance × (actual attendance days ÷ roster pattern days). Beside them: **fixed personal allowances** not tied to attendance (existing in Housekeeping and Cementra with owner-set values), purpose-named allowances (transport allowance in other Cementra statements), and a bonus item. Whether allowances enter the OT rate base, and the taxonomy of allowance types, are **left to flexible system configuration**. | CONFIRMED; OT-base question effectively unanswered (see §B.4/E) |
| v3 §6.3 | Sick and annual leave: system manages balances in hours (prior balance, taken, remaining — balances matching 14 days/year at Golden Triangle), request/approval cycle defined and configured inside the system. Leave-day value re-extracted from their formulas as instructed: **(leave hours ÷ denominator × salary ÷ 3)**, denominator being either 8×month-days or a fixed 240 across their files; system will unify the rule at design time while reproducing their numbers. | CONFIRMED (formula OBSERVED and customer-endorsed for extraction; the ÷3 policy origin never explained — see §C/§E.2) |
| v3 §6.4 | Deductions structure: social security + current advance + old advances + penalties/deductions (may be recorded day-by-day as at Golden Triangle). **SS deduction conditional on a minimum of attendance days in the month; correct threshold pending (س37).** | CONFIRMED structure; threshold OPEN |
| v3 §6.5 | Financial scope includes — by customer direction — **income tax, end-of-service indemnity, company SS share** (displayed on statement); brackets/rules detailed at design time. | CONFIRMED |
| v3 §6.6 | Disbursement outputs per their real channels: bank transfer sheet (IBAN/Swift/English name), cash sheet, **exchange-house transfer (العلاونة)** — shutdown statement: 346 Alawneh, 105 cash. Plus status **"موقوف"** (suspended payment) and **"على راتبه"** (shutdown dues merged into the main salary with double-payment prevention). Channel list and suspension lifecycle pending (س38). | CONFIRMED channels; lifecycle OPEN |
| v3 §6.7 | Bank net truncated (TRUNC) at two decimals, no rounding ("البنوك ما بترضى غير منزلتين"). | CONFIRMED |
| v3 §6.8 | Detailed salary slip (السلب) per employee: basic, Friday ratio, holiday allowance, OT by type, allowances, deductions with both SS shares, net, remaining advances. | CONFIRMED |
| v3 §6.9 | Salary-differences item stays as a documented settlement mechanism, supports **positive and negative values** (a −40 found in May), and the system builds **typed settlement categories** instead of a free number. | CONFIRMED |
| v3 §6.10 | Monthly close saves a full snapshot. Payroll passes through **three saved versions before payment — for audit, after audit, for payment — with a comparison function showing every difference between versions** (current fear: "أخاف حدا يعدل وما أعرف"). | CONFIRMED |
| v3 §6.11 | Full advance (سلفة) cycle in-system: request window opens → employee requests → review may adjust the amount (asked 50, granted 40) → approval & payment order → deduction usually same month, instalment scheduling rare. Advances ledger is **company-central**, tied to payment vouchers and statement numbers, allows **multiple advances per month**. | CONFIRMED |
| v3 §6.12 | Mid-month rate change (e.g., promotion): hours before the effective date at the old rate, after at the new. | CONFIRMED |
| v3 §6.13 | Pay cycle is not always monthly: the shutdown statement ran **13 April – 17 May** in one table. Engine supports free-date cycles beside monthly; the interlock with monthly closing and SS pending (س39). | CONFIRMED; interlock OPEN |

### A.7 Approval workflow (سابعاً: دورة الاعتماد)

| Ref | Rule | Confidence |
|---|---|---|
| v3 §7.1 | Stations: attendance created (punch/file/attendance monitor) → **supervisor** → client representative → **HR (شؤون العاملين)** → payroll computation — a **minimum, extendable and shapeable per client and department**. The department engineer is not necessarily the site manager in the cycle. | CONFIRMED |
| v3 §7.2 | Client portal: external user per client seeing only his site/department attendance, approves/rejects from his screen, views daily and monthly sheets by department with history browsing. | CONFIRMED |
| v3 §7.3 | Client approval optional/selectively enabled per department or project. The approving client representative **changes day to day** ("اليوم منتصر، بكرة جعفر") and a client may require **two approvers together** — portal supports multiple, changing approvers. | CONFIRMED |
| v3 §7.4 | Rejection targets one worker on one day, requires a reason note, doesn't block the rest of the sheet. **Rejection steps the record one station back and does not modify the number: modification is the record creator's right**, or HR with approval and full audit logging. | CONFIRMED |
| v3 §7.5 | **Payroll is fully separated from invoicing and pays on schedule** — no auto-approval mechanism waits on the client; client approval delay affects the invoice only. No emails/exchanged files needed; in-system notification suffices. | CONFIRMED |
| v3 §7.6 | After close, no modification except by the top permission with a mandatory reason and full logging. | CONFIRMED |
| v3 §7.7 | Monthly close is at **department level** (some clients have eight departments); the close decision owner and timing pending (س25). | CONFIRMED level; owner/timing OPEN |

### A.8 Billing (ثامناً: الفوترة والمطالبات)

| Ref | Rule | Confidence |
|---|---|---|
| v3 §8.1 | The same approved attendance produces both outputs: payroll at worker rate and invoices at sale rate — no double entry. Invoice is aggregated by job title without worker names ("بعتك 500 ساعة ميكانيك… ولا بكتب اسم محمد ولا حازم"), with classifications Regular / OT / OT Holiday, billing titles possibly differing from internal ones (Expact Housekeeping vs Housekeeping), a per-client template, prices from the annual commercial contract, and support for hourly and monthly-lump pricing. | CONFIRMED |
| v3 §8.2 | The invoice is **not hours only**: free line items for materials, consumables, rented tools, machinery (crane, dump truck), scaffolding, refractories — varying monthly, priced from the contract. (Opens part of the deferred contracting file.) | CONFIRMED |
| v3 §8.3 | Friday ratio and paid unworked holiday hours are **billable in principle**, configured per client contract: monthly workers' weekly rest is billed whatever its day; daily-wage has no weekly-rest billing; public holidays per each client's recognition. (Default when a contract is silent: not decided — see §B.4.) | CONFIRMED; default OPEN |
| v3 §8.4 | Paid-but-not-billed is a confirmed reality (folder "على حساب الشركة"): hours paid to workers, unrecognized by the client, borne by the company, surfacing as a margin difference. Every attendance record carries a **billable/non-billable flag**, plus a choice to charge the cost to the worker's home department or transfer it to the benefiting department (the permanent worker who joins a shutdown crew: paid, not billed). | CONFIRMED |
| v3 §8.5 | Full shutdown scenario as in the April/May statement (456 workers): a bulk mobilization sheet (كشف المباشرات) with name, national ID, ID/passport number, profession with grade, daily rate, start date, readiness status, notes — the model for the bulk-onboarding screen ("بينزلوا بيلاقوا بصمتهم جاهزة"). | CONFIRMED |
| v3 §8.6 | The signed daily sheet remains the invoice's basis, **continuing on paper in parallel** with the electronic approval log; system generates it in each party's template. | CONFIRMED |
| v3 §8.7 | Profitability report: client invoice vs the same workers' payroll cost for the period. **Quarterly reports: deferred item.** | CONFIRMED; quarterly DEFERRED |

### A.9 Users & permissions (تاسعاً)

| Ref | Rule | Confidence |
|---|---|---|
| v3 §9.1 | Base roles (8): Super Admin, project manager, site manager, site supervisor, **department head**, external client representative, **HR (شؤون العاملين)**, payroll accountant. Each user has a data scope he cannot see/approve beyond. | CONFIRMED |
| v3 §9.2 | Visibility extends to **field level**: some sensitive fields hidden from some roles even when the record is visible. | CONFIRMED |
| v3 §9.3 | User creation and permission granting central or delegated, grantable/revocable anytime. | CONFIRMED |
| v3 §9.4 | Employee self-service portal (see §1.14) scoped to the individual. | CONFIRMED |
| v3 §9.5 | Sensitive operations — reopening a closed month, edits, merges, roster changes, close overrides — top permission + full audit log (user, reason, time). | CONFIRMED |

### A.10 General design considerations (عاشراً)

- Scale: ~650 permanent employees; shutdown surges **exceeded 456 workers at once with ≈165,000 JOD net** in one statement → performance and bulk entry are design conditions. CONFIRMED.
- Remote sites, intermittent connectivity: design assumes disconnection from day one. Connectivity reality per site "قيد التفصيل في ملف الأسئلة" — **but no such question exists in left-questions** (see §E.10). CONFIRMED principle; detail OPEN-untracked.
- Records are potential court evidence: no hard delete, full change tracking, long retention — statutory duration deferred by agreement (س35; their records go back to ~2017). CONFIRMED; duration DEFERRED.
- Financial accuracy: continuity constraint mandatory; dual reconciliation payroll↔billing. CONFIRMED.
- Historical data quality is an independent concern: text-name joins with real name collisions, column titles contradicting formulas, inconsistent text dates, parallel ID chains → scope includes **migration tooling with explicit validation checks** that surface anomalies rather than inheriting them silently. CONFIRMED.
- Arabic-first RTL UI; a flexible report generator replaces Crystal Reports, exporting Excel/PDF; **its templates will be the NEW forms the customer will supply, not the current reports** ("انسَ القديم"). CONFIRMED.
- **A preliminary screen catalog will be annexed** naming every screen and its fields — chiefly: employee definition, employee-contract linking, titles & billing rates, client portal, employee portal; screens refined during implementation; this phase needs fields not layouts. Documentation deliverables ordered as numbered lists (records, instructions, numbered forms) per their quality-system practice (ISO 9001-style request). CONFIRMED as commitment — **the catalog does not exist yet in the repo**.

### A.11 v3 glossary (14 terms)

يوم الدخول (entry day), المطلوب (required hours — PH excluded), نسبة الجمعة (Friday ratio — days ÷ available week days × 8), بدل العطلة (holiday allowance — 8h/day ×1 within basic for the continuous monthly worker), الاستمرار (continuity check), المقترح (suggested fill from roster hours), الديل (start-of-month deal — the lump-sum's basis), السلب (salary slip), الشت داون (shutdown — cycle may cross months), PH (holiday mark on pattern; work ×1.5; excluded from المطلوب), the four attendance types, جدول ربط الأرقام (ID mapping table), قابل للفوترة (billable flag), العلاونة (exchange-house channel).

### A.12 v3 acceptance-case appendix

From July files: Ahmad Akram, Atwil, Phosphate shift-rate sensitivity. From April/May files: Hussam (MHD maintenance), Hussam II, Awni, Atwil (May), Abu Qdairi (shutdown), punch TEJ465. Full numbers in §G.

---

## B. Version evolution v1 → v3

### B.1 CHANGED / EXPANDED (both sides cited)

1. **Employment types 3 → 4.** D1 §أولاً-4 and D2 EMP-004: "شهري، شفتات، يوميات" (three). v3 §1.4: four, adding **مقطوع** (lump-sum retainer). Source: second meeting (D6 §ثالثاً-1).
2. **Fingerprint identity model.** D1 §أولاً-1: one file, "تُربط عليه بصمته أياً كان عدد أجهزة البصمة" (his fingerprint linked whatever the device count — implies one unified badge). v3 §1.1: badge numbers are NOT unified; per-device/per-client numbers; explicit mapping table required. Driven by FILO evidence (TB121 vs 82308, four parallel ID chains — D7 §رابعاً).
3. **Annual roster scope.** D1 §ثانياً-3 generalized year-long planning ("يُخطط لمدى سنة كاملة"); v3 §2.3 restricts it to Phosphate only, everything else monthly (D6 §ثالثاً-2).
4. **New-hire documentation.** D1 §أولاً-10: "النظام يقرأ باركود الهوية ويعبئ الحقول تلقائياً" (system reads the ID barcode and auto-fills). v3 §1.10: manual + OCR assist + possible Civil Status API (Abu Ghazi). D6 §ثالثاً-3 records both sides admitting the v1 wording was technically inaccurate.
5. **Cycle patterns list.** D2 ROS-002: 7×7, 4×4, **4×3×4**, 12×2, 5×2. v3 §2.2: 7×7, 4×4, 12×2, **6×1**, 5×2, GAS1/GAS2, 12h×27d — **4×3×4 disappeared** (see §B.4.2), 6×1/GAS pair/27-day model added from May files.
6. **Ramadan.** D1 §ثانياً-5: 12h→9h only. v3 §2.5: 12→9 AND 8→6, plus the payroll-vs-billing dual face and per-client recognition (from D6 §رابعاً "الشهر ذو المعاملة الخاصة بوجهين").
7. **Friday ratio denominator.** D1 §خامساً-1 and D2 FRI-001: fixed formula days ÷ **6** × 8. v3 §5.1/5.3: days ÷ **available week days** × 8 (adaptive scale when holidays shorten the week). Second-meeting answer that opened the previously deferred Friday×holiday intersection.
8. **Social security.** D2 PAY-004: `IF(days>16, contractual salary × 7.5%, 0)`. v3 §1.12+§6.4: basis = **registered insurance salary** (290 common → 21.75) fixed per employee with exceptions; 7.5% employee + **14.25% company** (company share displayed); threshold left OPEN (س37) after four contradictory thresholds surfaced. Both basis and company share are new vs v1.
9. **Sick/annual leave.** D2 PAY-006: hours ÷ (8×month days) × salary **÷ 3** flagged 🔍←س19(D3) as legally dubious. Second meeting said rate = salary ÷ 240 "ثابت حسب قانون العمل" **without any third** (D6 §رابعاً). May files reasserted ÷3 everywhere with mixed denominators (D7 §ثالثاً-1). v3 §6.3 adopts the files version (÷3, two denominators, unify later) plus full balance management (request/approval/balances in hours). The ÷240-vs-÷3 conflict was never explained by the customer — v3 simply absorbed the files' arithmetic (see §E.2).
10. **PH multiplier immutability.** D1 §رابعاً: 1.5 for everyone "بلا استثناء… لا مجال للاجتهاد فيها". v3 §4.n3: 1.5 default but **configurable under permission** per contract/season. Weakened deliberately after the client said Eid may pay more than 1.5.
11. **المطلوب definition.** D1/D2: derived from roster (no PH mention). v3 §2.4 + glossary: **PH days excluded from المطلوب** (M in May = 168 not 216). From D7 §ثانياً.
12. **Approval stations.** D1 §سابعاً: four stations (create → client rep → site manager resolves rejections → close). v3 §7.1: five minimum (create → supervisor → client rep → **HR** → payroll), **extendable per client/department**; multiple/rotating client approvers; rejection steps back without number modification; editing right = record creator. From D6 §ثالثاً-6.
13. **Payment channels.** D1 §سادساً-5 / D2 PAY-009: two outputs (bank, cash). v3 §6.6: three channels (+ العلاونة exchange house) + statuses موقوف and على راتبه. From shutdown file (D7 §ثالثاً-3).
14. **Roles.** D1 §تاسعاً-1 / D2 ADM-001: five roles. v3 §9.1: **eight** (added project manager, department head, HR) + field-level visibility (v3 §9.2). Client's literal correction: "لازم نضيف على الأدوار الأساسية رئيس قسم… فإذاً إحنا في عنا نقص".
15. **Roster modification ownership.** D1 §ثانياً-6: "متاح لصاحب الصلاحية" (generic). v3 §2.6: three named parties (project manager, HR, payroll team) + explicit prospectivity ("يسري من يوم التعديل فصاعداً").
16. **Payroll snapshot.** D2 PAY-012: one snapshot at close. v3 §6.10: snapshot + **three saved pre-payment versions with diff/comparison function** (audit / post-audit / payment).
17. **Advances.** D2 EMP-009/PAY-007: ledger + deduction fields. v3 §6.11: **full request/approval cycle**, amount adjustable at review, central company-level register with vouchers, multiple advances per period.
18. **Billing content.** D1 §ثامناً: hours-based aggregation only. v3 §8.2: free non-labor line items (materials, crane, scaffolding, refractories) — partial opening of the deferred contracting scope.
19. **Shift catalog.** D2 ROS-001 concrete times ("صباحي ثابت بدخول مرن 06:00–08:00، مسائي ثابت 18:00 أو 20:00"). v3 §2.1 drops the concrete times, adds night D/N and 16-hour shifts, and declares maximal configurability (times presumably become configuration; the documented 06:00–08:00 / 18:00/20:00 anchors survive only in v1 — keep them as seed data).
20. **Suggested-fill ambiguity resolved.** D4 س4 noted the meeting-1 transcript said "أوتوماتيكلي كلهم 8" while the doc said from-roster; v3 §ثالثاً intro states from-roster explicitly ("فصاحب شفت الـ12 يُقترح له 12 لا 8"). D6 marked س4 as still open after meeting 2, so this was fixed in the written round or editorially — treat as CONFIRMED-by-publication (customer reviewed v3's predecessor).
21. **OT prior approval.** D1 §ثالثاً-6 covered early arrival only. v3 §3.6 adds: OT approved **only with an attached supporting document** (meeting answer to D4-س3), and no OT cap — replaced by the 16h alert (v3 §3.9).

### B.2 REVERSED (contradiction between versions, resolved in v3's favor)

1. **Friday work + Friday ratio stacking.** D2 FRI-005: whoever works Friday gets rest-day classification **and loses that week's ratio** — "لا جمع بين الحقّين" (derived from the Atwil case, flagged 🔍←س5-D3). v3 §5.6: whoever works Friday and completes six days **collects both** the worked-hours pay and the full ratio. Root cause of the original error: Atwil is paid per hour (يوميات-type contract) and never had ratio entitlement in the first place; generalizing from him was invalid. This is the clearest documented reversal — any engineer implementing from v1.0 would build the wrong rule.
2. **Holiday allowance vs holiday work.** D6 (meeting) first understood "امداوم بأخذها، مش امداوم ما بأخذها" as work **replacing** the allowance. D7 §ثالثاً-5 corrected from the files: Hussam Al-Zoghbi worked 14 Eid hours ×1.5 AND kept the full 48h allowance — **work stacks on the allowance; only discontinuity around the holiday forfeits it**. v3 §5.7 carries the corrected rule.

### B.3 Rules only in v1 docs never carried into v3 (silent-loss inventory)

1. **⚠️ Attendance source flag (D2 ATT-002 / D1 §ثالثاً-2).** Every attendance record carries a source flag: آلي/يدوي/مقترح/مرحّل (automatic/manual/suggested/carried), shown at every review — customer quote "هذا الفلاج بيهمني أنا" (this flag matters to ME). **v3 §3 does not mention it at all.** Nothing contradicts it; it appears to be an editorial casualty. HIGH-VALUE restore candidate — it was one of the customer's few emphatic personal asks.
2. **4×3×4 cycle pattern** (D2 ROS-002) — absent from v3 §2.2's list. v3's "flexible composition" presumably covers it, but the explicitly verified pattern list lost a member.
3. **Concrete shift time anchors** (06:00–08:00 flexible morning window; 18:00/20:00 evening starts — D2 ROS-001) — dropped.
4. **Friday-deprivation rationale** (D2 FRI-003: absence forces a 1.5× replacement, hence the worker bears the ratio loss — documented "ليكون حاضراً عند أي نقاش مع الموظفين"). Dropped from v3; documentation-only loss but it was recorded deliberately for HR disputes.
5. **Monthly frequency for department bulk entry** (D1 §ثالثاً-1 method 5: "يومية أو أسبوعية أو شهرية") — v3 says daily/weekly only. Consistent with the max-weekly cadence rule, but v1 itself contained both; the contradiction was silently resolved toward weekly.
6. **"مرحّل" (carried-forward) as an attendance source category** — existed only inside the dropped source flag.
7. **Glossary out-of-scope note** on نظام الأرباع/الأسداس (quarters/sixths systems of other contractors — explicitly out of scope, D2 glossary) — dropped; harmless but the scope-exclusion statement is now nowhere.
8. **D2's status framework** (62 confirmed + 15 question-linked = 77 IDs, promise that v2.0 issues for signature when the 8 red questions close) — superseded by v3's prose format; the ID system (EMP-001…) was abandoned entirely. Traceability from v3 rules back to v1.0 IDs exists only via this analysis.

### B.4 Questions raised in v1-era docs that were never answered AND are no longer tracked anywhere

From D3 (internal 53-question draft; numbers are D3's) — these never entered D4, were never answered in any doc, and are not in left-questions:

1. **D3-س8 🔴 punch→title attribution mechanism** for multi-contract workers (pre-scheduled roster? worker selects on device? supervisor classifies? fixed time rule?). v3 §1.2 adds a concurrency *check* but the attribution rule is still undefined. This was marked CRITICAL in D3. **Biggest untracked functional gap found in this analysis.**
2. **D3-س3 week start day** (Saturday–Thursday?) for the Friday-ratio week count — never answered anywhere.
3. **D3-س6 rounding direction** for displayed ratios (6.66 vs 6.67; internal precision) — subsumed conceptually by open س2 (minute rounding) but the display-rounding half is not in س2's text.
4. **D3-س10 OT for multi-title days** (8+8=16h: is any part OT, and at which contract's rate?). Files show all-basic/no-OT (Atwil 248+248 with zero OT) → OBSERVED no-OT, never customer-confirmed.
5. **D3-س9 who supplies the list of deliberately split accounts** (≥5 cases in Cementra alone) to distinguish them from accidental duplicates at migration.
6. **D3-س24 allowance proration cap** — if attendance days exceed pattern days (ratio >100%), is the allowance capped at 100%? v3 §6.2 restates the formula without a cap answer.
7. **D3-س25 cash rounding** — bank TRUNC confirmed; whether cash salaries round to the nearest circulating denomination never answered.
8. **D3-س28 holiday calendar administration** — who enters public holidays and when (some announced a day before); v3 has the PH mechanism but not the calendar-management/ownership answer.
9. **D3-س40 invoice numbering, sales tax, currency** — never answered.
10. **D3-س41 profitability report dimensions** (month/project/department/title) and whether indirect costs (housing, transport, catering) load into it — never answered.
11. **D3-س44 historical migration scope** — how many years migrate; parallel-run period — never answered.
12. **D3-س50 notification channels** — partially superseded by v3 §7.5 (in-system suffices for approvals), but Email/SMS/WhatsApp for client reps was never explicitly declined.
13. **D3-س51 English UI for the client portal** (some client reps are foreign) — v3 says Arabic-first; portal language undecided.
14. **D3-س52 peak concurrent admin users** — never answered.
15. **D3-س47 data-audit counterpart** (المهندسة ريم?) for the #REF!-type anomalies — never answered; v3 has generic migration tooling.
16. **D3 attachments request (7 items)**: device CSV samples (partially received: Transaction + FILO), client invoice templates, sale-price tables per contract, deliberate-duplicates list, 2026 official holiday calendar, current paper attendance form, current salary-slip sample. **No doc records any of the other five arriving.**

From D4/D6/D7 numbering — raised, then dropped from tracking without a recorded answer:

17. **س13 (D4) multi-contract Friday ratio & المطلوب** — per contract or per person? Meeting reading (uncertain): per contract, paid on each. Files: Awni's ×2 model hints per-contract/doubling. **v3 states no rule; left-questions dropped it.**
18. **س16-tail: the possible 1.25-PH category.** D6 flagged an uncertain transcript reading of a worker category taking public holidays at 1.25 (contradicting the universal-1.5 rule) and said it "must be resolved". Not in left-questions; v3 §4.n3's configurability could express it but its existence was never resolved.
19. **س45 (D7) 16-hour patterns S1/S2 at Golden Triangle** — are they real 16h shifts or one person registered at two sites? And how do they square with the 16h alert threshold? v3 §2.1 asserts 16h shifts are real ("قائمة فعلاً في المثلث الذهبي") — implicitly answering half; the one-person-two-sites suspicion was never verified.
20. **س46 (D7) settlement categories taxonomy** — v3 §6.9 commits to typed categories but the observed patterns (21.75 = one month SS; 12.083 = one day of a 290 salary; −40) were never mapped to named categories by the customer.
21. **س36 (D7) origin of the ÷3 leave rule** and why 20+ workers received exactly 48/24 sick hours at once in May — v3 absorbed the formula; the policy origin and the mass-sick anomaly were never explained. (Legal-risk note from D3-س19: labor law grants full pay for certified sick leave — the concern was raised once and never resurfaced.)
22. **س28-tail (D4) billing default for the weekly holiday** when a client contract is silent — D6: "الديفولت لم يُحسم لفظاً"; not tracked.
23. **س30 (D4) detailed client/site/department mapping of the five July files** (Belt JPMC, "الراجحي-أقسام", العطارات+مناجم الفوسفات in one file…) — partially answered (tree shape + AMCO=Attarat + portfolio list), the file-by-file mapping never written.
24. **س34 (D4) full connectivity map per site** — v3 §10 says it's "قيد التفصيل في ملف الأسئلة" but left-questions contains no such question (see §E.10).
25. **س5-tail (D4)**: whether fingerprint-exempt staff can earn OT/Friday ratio was answered (v3 §1.13: no), but **who maintains the exempt list** (D3-س18) never was.

---

## C. Customer answers between v1 and v3 — and what v3 did NOT absorb

### C.1 Answer ledger (D4 numbering), per D6 §خامساً + D7 §خامساً + the written round implied by v3

Meeting outcome stats (D6): of 35 questions — 15 answered, 12 partially, 7 open, 1 deferred. Of the 12 starred: 5 answered, 4 partial, 3 open (س6, س10, س14 — called "حواجز تصميم"/design barriers).

| س (D4) | Topic | Answer & source | Absorbed in v3? |
|---|---|---|---|
| س1 ★ | Midnight exception | Partial (meeting): manual recalc tied to public-holiday nights (New Year's example) — hours after midnight take the new day's treatment; transcript garbled | v3 §3.4 records the exception exists, wording pending — correctly OPEN (in left-questions) |
| س2 | Rounding & grace | Partial: grace is discretionary, 0.5–1h by project manager (transport); different grace for first day back from leave; fractions stored decimally (0.8h ≈ 50 min) | Rule NOT in v3 (only referenced via left-questions س2). The discretionary-grace facts live only in D6/D8 |
| س3 | Post-shift OT | Answered: no auto count; approved only with attached document; no cap — alert >16h/day | v3 §3.6, §3.9 ✓ |
| س4 | Suggested fill | Open at meeting | v3 states from-roster (closed in written round / editorial) ✓ |
| س5 | Fingerprint-exempt | Partial: defined by role/attribute; entitlements unanswered at meeting | v3 §1.13 full rule (fixed salary, no OT/ratio, allowances OK) ✓ — list ownership still unanswered |
| س6 ★ | Roster flip | OPEN — mentioned in passing (appears via roster edit; a compensation bonus mentioned, uncertain reading); promised real example never given. The case that killed the previous vendor ("ما قدرت أعمل له روسترين… هاد بوكل هوا"); Phosphate roster shows 6h transition days (…12,12,6,rest…6,12,12…) | Correctly OPEN (left-questions ★) |
| س7 | Special months for other patterns | Partial: new example 8→6; reduced-hours attendance = full day for payroll, actual for billing if client refuses; 10h shifts, daily-wage, admin monthly unresolved; auto re-derivation of المطلوب unconfirmed | v3 §2.5 has the two-face rule ✓; remainder correctly OPEN (left-questions س7) |
| س8 ★ | Unworked holiday | ANSWERED: 8 fixed hours/day for continuous monthly workers; work pays ×1.5 on top (stacking per files); daily-wage excluded; المطلوب shrinks by PH. Live: 48h at AMCO month 5; an absentee's مطلوب dropped 168→160 | v3 §5.7, §2.4 ✓ fully |
| س9 | Qualifying day | Open at meeting; files show allowance formula counts any day >0h as full, but manual Friday values sometimes dropped a 7.5h day (week counted 4) | v3 §5.4 makes threshold configurable — **configurability substitutes for the unanswered business rule**; the contradictory evidence lives only in D7 |
| س10 ★ | Approved leave vs Friday ratio | OPEN — only the holiday effect was discussed | Correctly OPEN (left-questions ★); v3 §5.12 flags it |
| س11 | Broken week across months | Not answered in meeting; files show TWO contradictory practices (Attarat computes from previous month; Golden drops entirely) | v3 §5.10 adopts Attarat as declared assumption — INFERRED default, flagged "ما لم توجهونا لغيره" |
| س12 | Ratio scope | ANSWERED: monthly only, categorically; stacking sub-question closed in v3 §5.6 | ✓ |
| س13 | Multi-contract ratio | Partial, uncertain reading (per contract) | **NOT in v3, NOT in left-questions — silently dropped** (§B.4.17) |
| س14 ★ | Two-rest-day monthly | Open at meeting; files supplied the answer: Awni — 16h weekly ratio, denominator 5 (3-day week = 9.6 exactly) | v3 §5.9 absorbs as extracted+configurable; D7's request for explicit customer ratification ("يحتاج فقط إقراراً") was dissolved into configurability |
| س15 ★ | Insurance salary | ANSWERED: registered basis fixed per employee (Egyptians registered on a basis they don't actually earn), 290→21.75 confirmed; 7.5/14.25; company share displayed. Multi-contract part remains | v3 §1.12 ✓; multi-contract correctly OPEN (left-questions ★ س15) |
| س16 ★ | Daily-wage Friday/rest | Partial: daily-wage entirely outside Friday/holiday computation; the "official leave" column header in Cementra was incidental, not a convention. Tail: uncertain 1.25-PH category | v3 §4 table ✓; the 1.25 tail dropped from tracking (§B.4.18) |
| س17 ★ | Leave balances | Partial: balances exist for some categories (Ghuwarf named; sheets in Tadamon/Phosphate; Golden has full grids 96/112h = 12/14 days, 14 = statutory); pay rate salary÷240 stated at meeting (but see ÷3) | v3 §6.3: full balance management + request/approval in scope ✓ (scope question resolved in written round) |
| س18 | Allowances & OT base | Partial: two kinds — general prorated (incl. housing) and personal fixed (4 Housekeeping staff × 50 JOD desk-work allowance; 2–3 in Cementra at owner-set amounts); OT-base inclusion and bonus rule unanswered | v3 §6.2 absorbs the taxonomy; **OT base left to "flexible configuration" — unanswered business rule** |
| س19 | Advance cycle | ANSWERED: full cycle (window, request, amount adjustment 50→40, approval, voucher); same-month deduction; rare instalments; today all paper memos | v3 §6.11 ✓ |
| س20 | Mid-month rate change | Partial at meeting; files documented title change with effective date | v3 §6.12 old-rate-before/new-rate-after ✓ (closed in written round) |
| س21 | Financial scope | Partial/garbled at meeting (company SS share yes; tax/EOS unclear) | v3 §6.5: income tax + EOS + company share ALL in scope "بتوجيهكم" (closed in written round) |
| س22 | Employee access | OPEN at meeting (only current state: paper slips via mail merge) | v3 §1.14/§9.4 employee portal — closed in written round |
| س23 | Station order | ANSWERED: monitor → supervisor → client → HR → payroll, extendable; engineer≠site manager not explicitly matched | v3 §7.1 ✓ |
| س24 ★ | Client approval delay | ANSWERED: payroll fully independent, pays on schedule; delay hits invoice only; (auto-approve & external alert channels not detailed) | v3 §7.5 ✓ |
| س25 | Monthly close | ANSWERED: department level; 8 departments for some clients; owner/timing unanswered | v3 §7.7 ✓; remainder OPEN (left-questions س25) |
| س26 | Signed sheet standing | ANSWERED: paper continues in parallel, per-party templates, system generates | v3 §8.6 ✓ |
| س27 ★ | Paid-not-billed | ANSWERED with evidence: "على حساب الشركة" folder (2,7,10,8-hour entries); company absorbs; margin impact; + new requirement billable flag & cost-charging choice | v3 §8.4 ✓ |
| س28 ★ | Billing Friday/holidays | ANSWERED: monthly weekly-rest billable whatever the day; daily-wage not; official holidays contentious → per-contract setting; **default undecided** | v3 §8.3 ✓ minus the default (§B.4.22) |
| س29 | Lump-sum | ANSWERED: paid fully while service stands; may punch for tracking only | v3 §1.4 ✓ |
| س30 ★ | Client/site/dept map | Partial: tree = client → contract → site → department; full portfolio named; Cementra in/out-of-contract departments; AMCO = Attarat (D7); five-file mapping not written | v3 §1.7 absorbs departments-as-dated-entities; **portfolio list and tree NOT in v3** (§C.2) |
| س31 | Disbursing entity | Meeting: "الشركة" column = employing client; no multiple disbursing entities mentioned; D6 recommended pinning it in writing | Still OPEN in left-questions (correctly — never explicitly confirmed) |
| س32 | Fingerprint data flow | ANSWERED: BioLab/BioTime-managed devices exporting CSV/Excel/PDF/Text; client files (FILO); email; live samples sent during meeting | v3 §3.1 ✓ |
| س33 | Device enrollment | ANSWERED: own devices self-enrolled; client devices enrolled by client who assigns numbers → mapping table | v3 §3.10 ✓ |
| س34 | Connectivity reality | Partial: distance confirmed; adjacent-site punch-mixing risk (Qatrana); full map not provided | v3 §3.5 Qatrana ✓; map untracked (§E.10) |
| س35 | Retention period | DEFERRED by explicit agreement; records since ~2017 | v3 §10 notes deferral ✓ — but no live tracking anywhere (§D) |

### C.2 High-value material in D6/D7 that did NOT reach v3 (extraction for the next engineer)

**Business facts:**
1. **Client portfolio (named at the meeting, absent from v3):** أمكو (AMCO = العطارات/Attarat operations & maintenance — one identity, resolved by D7), سمنترا (Cementra), جوبترول/المصفاة (Jopetrol/refinery — monthly shutdown), الغوارف (Ghuwarf), التضامن (Tadamon — single project inside Phosphate), فيلا الدكتور عمر (a 4-year villa project run on internal cost accounting), فيلا البحيرة/خلدة, المثلث الذهبي (Golden Triangle), المثالية (Al-Mithaliya), تيتكو (Titco). Hierarchy: **client → contract → site → department**.
2. **Grace-period facts** (only in D6/left-questions): 0.5–1h discretionary by project manager for transport circumstances; a *different* first-day-after-leave grace. No written bounds yet (س2).
3. **Real overwork magnitudes**: 18h and 22h days at Ghuwarf (context behind the 16h alert rule).
4. **Shutdown cadence**: computed "mostly daily, rarely monthly; months 4 and 5 were computed together this year" — the operational reason behind free-date cycles.
5. **Eid credit tracking**: client wants PH work hours tracked separately as a credit because seasons may pay above 1.5 (motivates v3 §4.n3's configurability).
6. **Current-state operations**: salary slips produced today via Word mail-merge from the payroll file; advances all on paper memos; the weekly Friday sheet (F1–F6) values are **entered manually every month — no formulas** (the entire weekly ratio computation is human judgment today, D7 §ثانياً); devices likely ZKTeco managed by "BioLab" software (D6) vs "BioTime" (v3/D7) — same thing, naming must be reconciled.
7. **Waleed Mohammad Jum'a golden example** (live-verified at the meeting, NOT in v3's appendix): monthly, salary 600, month = 248h (8×31), actual+ratios 207.75h → 599 JOD, difference = minute fractions. Decimal convention: 0.8h ≈ 50 min.
8. **Allowance proration live example**: 150 ÷ 26 × 25 = 144 (as in the file).
9. **Pattern flip trigger example**: client converts 6×1 → 12×2 on demand (context for س6).
10. **Roster-flip compensation bonus** — uncertain transcript reading that a bonus compensates the flip; flagged for round 3, then vanished from tracking.
11. **Relationship/commercial context**: منتصر: "أنا خايف بصراحة… الكستمايز عالي جداً فيه"; client: "مشان هيك بقول لك كل شي، مشان ما أظلمك ولا تظلمني" — client discloses full complexity pre-commitment; do not lock scope/price before the picture completes. Agreed method: "خلينا نمشي بالقواعد العامة وبعدين نمشي بالشواذ" (generals first, exceptions parked in the questions file).
12. **Upcoming scope (near-certain)**: warehousing & logistics operations of Golden Triangle/Cementra — deliberately outside the current doc for privacy; their payroll files already arrived; they have an HR person hand-computing salaries; a meeting with أسامة/حسان الطهار/د. علاء planned.
13. **Follow-up commitments**: customer to send June files + Attarat/Phosphate months 5–6 regular files (June still missing as of D7/D8); BioLab credentials via WhatsApp from حسان الطهار/حمزة; urgent meeting with أبو غازي (Civil Status data/API; also asked about online operation and a domain).
14. **Fathom auto-summary of meeting 2 is unreliable** — two confirmed critical errors: it claims rates are set at title level (opposite of the truth) and that OCR is impossible (misquote). It also omitted: lump-sum type, department-level closing, three payroll versions with diff, conditional Eid allowance, adaptive Friday ratio, fixed insurance salary, non-unified badge numbers, billable flag. **Never design from the Fathom summary.**

**File-derived mechanics (D7) not in v3:**
15. Workbook architecture: pattern block at top of SALARY (rows 4–26; per-day hours 8/12/blank/PH; COUNT of required days, SUM of required hours); employee row (name, salary, allowance, pattern code, per-day actuals = post-manual-correction finals, results); الدوام sheet = 7 blocks × 31 columns with INDEX/MATCH daily classification (headers misleading — "ساعات الإجازة الرسمية" actually holds rest-day work Over_2; Over-ph holds real PH work); Friday sheet manual F1–F6 + عيد column (48 = 6×8); Sick/Annual as name-keyed lists (Attarat) vs full day-grids with balances (Golden); a single **207-row central advances list copy-pasted into every workbook** (= company-central register, v3 §6.11's evidence); shutdown workbook with المباشرات / DATA / All (Salary) / advances-source / advances-aggregated / الدوام.
16. Monthly verification: 42/42 exact matches for the monthly formula in Maintenance (numerical validation of v3's formula).
17. Cementra compound work-type values with "+" ("الراجحي التعبئه+الشافطة") for dual-activity workers — an input format the migration must parse.
18. MP sheet in Maintenance = the client's original roster (English/Arabic names, D/N/OFF codes, Duty strings "12*2", "6*1") which Tajwal translates into MHD1–MHD19 internal patterns — i.e., a **client-roster → internal-pattern translation layer** exists today and the system will need it.
19. **Sheet1 parallel flat statement** (Maintenance): all hours × single flat rate (2.5 or 3.125), different reference numbers — suspected client-reconciliation/billing sheet (open س48).
20. Data-quality specifics for migration validators: name-keyed joins with real collisions (حسام إبراهيم vs حسام عصمت), column headers contradicting formulas, day headers stale relative to their month in cloned sheets, broken text dates ("19-4--2026"), template-filled company fields on empty rows, ID chains up to four per person, #REF! to a deleted deductions sheet (Shidiya, D3).
21. Kayed (كايد): manual Friday values outside the rule — a human corrective override; the system must reproduce this as a **reasoned, logged override**, not silently.
22. May mass sick-leave anomaly: 20+ employees granted exactly 48 or 24 sick hours at once — systematic pattern, unexplained (was س36, dropped).
23. GAS file: 17 workers, first live "shifts" type in the batch (GAS1/GAS2 mirrored 12h, مطلوب 156/144), 5 daily-wage, all salaries 290–300. FILO department name for it: "Contractors - Gas - TEJ".
24. Golden Triangle: 13 workers (8 monthly, 2 × 16h-shift, 3 daily 12×27=324); warehouse-pure titles (loading, weighbridge clerk, gate security, forklift driver).
25. BioTime Transaction file: 36 employees, 1,560 July punches, mechanics/blacksmiths/electricians/drivers departments, stable night shift ~17:40 in / 06:00 out.
26. FILO: 6 departments including other contractors (Tejwal Housekeeping, Boiler & Aux) — the client device also logs non-Tajwal people; import must filter.

---

## D. Complete unresolved-items register (everything any doc treats as open)

### D.1 The 13 formally open questions (left-questions.md, authoritative)

★ Design-blocking:
1. **س1 midnight exception** — when exactly is the entry-day rule manually overridden (public-holiday nights, e.g., New Year's) so post-midnight hours take the new day's multiplier.
2. **س6 roster flip (قلب الروستر)** — killed the previous vendor; 6-hour transition days in Phosphate roster; who decides, how the transition day is recorded, the swapped rest day, المطلوب effect, does the 6h day count as a full day for Friday ratio/allowance proration. Needs a real computed example.
3. **س10 approved leave vs Friday ratio** — do approved sick/annual days count in the six?
4. **س15 insurance for multi-contract employees** — one subscription or per contract?
5. **س37 SS attendance-days threshold** — >15 / >16 / ≥16 / >8 all observed + intra-file contradictions (5 days deducted, 6 days not); legal rule or judgment?
6. **س39 shutdown cross-month cycle** — what bounds the cycle (13/4–17/5); interaction with department monthly closing and monthly SS.

Pre-development:
7. **س2 minute rounding & grace bounds** — 8:07→16:53 = how many hours; written bounds for the discretionary 0.5–1h and the first-day-back grace.
8. **س7 special-treatment months for remaining patterns** — 10h shifts, daily-wage, admin monthly; auto re-derivation of المطلوب.
9. **س25 close decision owner & fixed date.**
10. **س31 disbursing legal entity** — one company or multiple?
11. **س38 payment channels** — full final list; موقوف lifecycle (who sets/lifts); على راتبه double-payment prevention.
12. **س47 trainee treatment** — "تدريب التعبئة" work type in Cementra; special rate?
13. **س48 Sheet1 parallel flat statement** — reconciliation or billing? whose reference numbers?

### D.2 Deferred / pending by agreement (tracked but parked)

- **س35 statutory retention period** (records since ~2017) — explicitly deferred; referenced in v3 §10 but not present in left-questions → risk of falling off the radar.
- **Quarterly reports** (v3 §8.7) — deferred.
- **June 2026 files** — promised, never delivered (D7 opens with this; D8 closes with it). Plus regular Attarat/Phosphate files for months 5–6.
- **Contracting scope details** — deferred since meeting 1; partially opened by v3 §8.2 (invoice line items); warehousing/logistics module (Golden/Cementra) is a near-certain future scope awaiting its own meeting.
- **Screen catalog annex** — promised in v3 §10, not yet produced.
- **New report templates** — customer to supply ("انسَ القديم"); none received per the docs.
- **BioLab/BioTime portal credentials** — promised via WhatsApp; receipt not recorded.
- **Abu Ghazi track** — Civil Status API feasibility; online/domain question.

### D.3 Untracked-but-unresolved (found by this analysis; candidates to re-add)

Everything in §B.4 (25 items), most importantly: punch→contract attribution mechanism (D3-س8 🔴), multi-contract Friday ratio (س13), the possible 1.25-PH category (س16-tail), billing default for weekly rest (س28-tail), qualifying-day business value (س9 — configurability is not an answer), allowance-in-OT-base (س18), week start day, ÷3 leave-policy origin + May mass-sick anomaly (س36), settlement category taxonomy values (س46), S1/S2 16h verification (س45), connectivity map (س34), migration scope/parallel run, cash rounding, allowance cap >100%, invoice tax/numbering/currency, portal language, exempt-list ownership, holiday-calendar administration, five-file hierarchy mapping, and the six missing customer attachments.

---

## E. Contradictions (within/between docs)

1. **SS threshold (open س37):** four thresholds across files (>15, >16, ≥16, >8 in GAS) and an intra-file case where a 5-day worker was deducted and a 6-day worker was not (D7 §ثالثاً-2). v1.0 stated `>16` as if settled (PAY-004).
2. **Leave pay ÷3:** meeting: rate = salary ÷ 240 "fixed per labor law", no third mentioned (D6). Files: everything ÷ 3 (48h on a 600 salary paid 38.71, not 116.13), with the denominator itself inconsistent inside one column (48 rows use 8×month-days, 12 rows use 240) (D7). v3 sides with the files. Legal-risk flag from D3-س19 (labor law full pay for certified sickness) never resolved.
3. **Friday stacking:** v1.0 FRI-005 "no stacking, ratio zeroed" vs v3 §5.6 "stacks for monthly completing six days" — documented reversal (the v1 rule was generalized from a worker with no ratio entitlement).
4. **First Friday of the month:** Attarat computed it from the closed previous month's days (8 and 6.66 values entered); Golden Triangle dropped it entirely for everyone — two teams, two rules (D7 §ثالثاً-7). v3 §5.10 adopts Attarat as an assumption.
5. **Qualifying day:** allowance formula counts any >0h day as full (a 1-hour day = full day for allowances), while manual Friday entries sometimes discounted a 7.5h day (week counted as 4) — practice contradicts practice (D7 §ثالثاً-11).
6. **PH marking methodology:** Attarat marks PH on the pattern and pays work ×1.5; Golden made Eid days plain rest (no PH) and compensated via a manual allowance in the Friday sheet — inconsistent conventions that will corrupt naive historical migration (D7 §ثالثاً-12).
7. **Column labels vs formulas:** the column titled "ساعات الإجازة الرسمية" (official-holiday hours) actually stores **rest-day work** (Over_2); real PH work lives in Over-ph. Labels lie; formulas are the truth (D7 §ثانياً).
8. **Pattern-name collisions:** M = 168 (Maintenance) vs 200 (GAS) vs 168-with-Friday-rest-no-PH (Golden); K = 8×31 (Attarat/Shidiya) vs 12×27 (Golden). Resolved in v3 by scoping names, but any cross-file join on pattern name is unsafe.
9. **BioLab vs BioTime:** D6 says devices (likely ZKTeco) are managed by "BioLab"; D7 and v3 say "BioTime". One of the two names is a mishearing; credentials request said BioLab. Needs reconciliation before integration work.
10. **v3 ↔ left-questions dangling references:** v3 §10 sends the connectivity detail to "ملف الأسئلة" — no such question exists in left-questions. v3 §10 cites س35 (retention) — also absent from left-questions (deferred, but untracked). All other v3 cross-references (س1, س10, س15, س25, س37, س38, س39) resolve correctly.
11. **v1 internal tension on entry cadence:** D1/D2 method 5 allowed monthly department entry while ATT-008 forbade monthly batching; v3 silently dropped "monthly" from the method.
12. **Suggested-fill:** meeting-1 transcript "أوتوماتيكلي كلهم 8" vs v1 doc & v3 "from roster hours (12 for a 12h shift)" — v3's version stands.
13. **21.75 explanation drift:** D1's appendix glosses Ahmad Akram's 21.75 as "7.5% of the contractual salary" — actually 7.5% of the **registered 290 basis**, which v3 correctly states. The v1 gloss is wrong and was silently corrected.
14. **v1.0 CAL-003 vs v3 §4.n2 (shifts OT basis):** v1.0 presents shifts OT 1.25 with basic on salary÷المطلوب, implying one hourly rate; files show OT priced on salary÷248 while basic uses salary÷المطلوب — the same worker has **two different hourly rates in the same month**. v3 adopts it as-is; the "intended or Excel habit?" question (D7-س40) was dropped without an explicit customer verdict.
15. **Fathom summary vs transcript:** rate-at-title-level (inverted) and OCR-impossible (distorted) — D6 §سادساً; plus material omissions listed there.
16. **D6 open-list vs v3 assertions:** D6 marks س4 (suggested fill), س22 (employee portal), س20 (mid-month change), س21 (tax/EOS) as open/partial after the meeting, yet v3 states firm rules for all four — explained by the undocumented written answer round (v3 preamble). Not an error, but the evidence trail for those four rules is the thinnest in v3: **their only source is v3 itself**.
17. **Ratio-scale table denominator:** D1/D2 tables list 6→8.00, 5→6.66, 4→5.33, 3→4.00, ≤2→0; v3 §5.3's shifted example gives 4→6.66 under a 5-day week — same formula, different denominators; any hard-coded v1 table is wrong under v3.
18. **Method-5 department entry frequency** (dup of 11, kept for the checklist).

---

## F. Screens / UI / reporting / non-functional requirements

### F.1 From v3 & meeting docs

- **Screen catalog** (promised annex): employee definition; employee↔contracts linking; job titles with billing rates; client portal (daily/monthly sheets, history, approve/reject with mandatory note, multi-approver); employee self-service portal (data, attendance, slip, advance balance); bulk mobilization screen modeled on كشف المباشرات (name, national ID, ID/passport, profession+grade, daily rate, start date, readiness, notes); punch-cleaning/processing screen (permissioned, no silent fixes); manual settlement screen with typed categories; advance request/review/approve flow; lookup-table admin screens. Field lists required now, layouts later ("مطلوب هذه المرحلة الحقول لا الأشكال").
- **Documentation format**: ISO-9001-style numbered lists of records/instructions/forms with form numbers (client request via الدكتور; exact detail needs confirmation per D6 §ثالثاً-9).
- **Reporting**: replace Crystal Reports (previous vendor "ما عرف يعمل ريبورتينغ") with a flexible generator, Excel/PDF export; per-client statement & invoice templates ("كل مصنع عنده فورم"); daily signed attendance sheet in each party's template; profitability report (invoice vs same-workers payroll cost — replaces ~a week of manual work at contract renewals, answers "أغيّر الأوفر ولا لا"); payroll version-diff report; BioTime-like exports.
- **NFR**: ~650 permanent + 456+ surge; one shutdown statement ≈ 165,604 JOD net / 456 workers; offline-first (Shidiya 4.5h away, Attarat 2.25h, "ما فيها بث"); court-evidence handling (no hard delete, full audit chain, long retention, records back to ~2017, "بدك تحلف يمين" context); the continuity constraint as a permanent system invariant; dual payroll/billing reconciliation; migration validators for the D7 §ثامناً data-quality list; alert-not-block philosophy at the 16h/day threshold; in-system notifications (no email dependency) for approval flow.

### F.2 design-guidelines.md assessment (D9)

**Verdict: Tajwal-specific and relevant** — it is adapted from a generic guide (nova-derma PRD §10) but §7 is bespoke to this system: full RTL flip; numerals/amounts/hours kept LTR in `font-mono` (explicitly citing 207.75-style decimal hours, rates, JOD amounts, job numbers, badge numbers); Arabic fonts (IBM Plex Sans Arabic / Cairo); **site colors named for Cementra, Shidiya, Golden, GAS, JPMC, Tadamon** and **employment-type colors for the four types including مقطوع** (consistent with v3's 4-type model); density exception for touch (≥44px targets, larger type) for site supervisors/engineers on tablets; visible keyboard shortcuts (F2 = attendance entry, F3 = employee search by job number); the **monthly attendance grid (employee × day)** designated the most-used screen — sticky header, frozen employee column, mono compact cells, semantic cell tints (absence light red, approved leave light blue, PH light amber, Friday/rest light slate, manually-adjusted corner mark — the manual-adjustment mark is the UI echo of the dropped ATT-002 source flag!); typed settlement badges (negatives always red mono) matching v3 §6.9; locked-sheet visual state (disabled fields + "مقفل" badge) matching v3 §7.6. General system: desktop-app-in-browser ERP density (text-xs base, slate palette, blue-600 primary, no page scroll, status bar, connection indicator with pulse — pairs with offline-first). Stack: React 18 + TypeScript + Vite, Tailwind, Radix/shadcn, TanStack Table (density/pinning/virtualization) + Query, React Hook Form + Zod, Lucide, Recharts, i18next with full `dir` support.

Note: D9's DS-57 legend ("الإجازة المعتمدة", "العطلة الرسمية" cell colors) presumes the leave/holiday day-classification rules that are partly OPEN (س10) — UI is ahead of the rules in that one spot.

---

## G. Named examples & concrete numbers (acceptance-case bank)

### G.1 Persons (golden cases)

| Case | Facts | Proves | Source |
|---|---|---|---|
| **أحمد أكرم** (Ahmad Akram) — Shidiya, daily-wage, pattern K | 30 days, 336 actual h, مطلوب 248 (8×31); classified 240 basic + 96 OT (11–13h days); continuity 240+96=336 ✓; basic pay 420.00 = (240÷8)×14; OT 96.00 = 96×1 JOD; SS 21.75; **net 494.25** = 516−21.75 | Shidiya daily-wage model; flat-dinar OT; 290-basis SS | D1/D2 appendix, kept in v3 |
| **عتويل** (Atwil) — Cementra, two contracts | 16h/day (8+8) × 31 days; two rows: tire-repair 248h × 2.25 = 558.00, wash/lube 248h × 1.25 = 310.00; 5 Fridays = 40h rest-work per contract; prorated allowance 25 each; Friday ratio 0 (hourly type); currently entered as two employees ("عتويل علي سالم" / "عتويل علي سالم 1", ≥5 similar cases in the file) | Multi-contract same-day; merge target; no OT on 8+8; daily-wage outside Friday ratio | D1/D2/D3-س9, May recurrence in v3 |
| **Phosphate pattern A** rate sensitivity | مطلوب 168 → hourly = 1000÷168 ≈ 5.95 (not ÷248); one absent 12h day ≈ 71 JOD ("Very expensive") | Shifts rate variability; why one PH day is very valuable to them | D1/D2, kept in v3 |
| **وليد محمد جمعة** (Waleed) — monthly | Salary 600; month 248h (8×31); actual+ratios 207.75 → 599 (fraction = minutes); 0.8h ≈ 50 min | Monthly formula, live-verified at meeting | D6 — **not in v3 appendix** |
| **حسام (الزغبي)** — MHD maintenance, monthly 1000, pattern 160 | Worked 155h incl. 14 on Eid: basic 138, OT 3×1.25, Eid work 14×1.5, Friday+Eid allowance 85.333 (weekly ratios 37.333 + Eid allowance 48) | Holiday work stacks on allowance | v3 appendix, D7 |
| **حسام الثاني (الحمراني)** | Broke off before the holiday: ratios 13.33, Eid allowance 0 | Pre-holiday discontinuity forfeits allowance | v3 appendix, D7 |
| **عوني (نعوم)** — admin, two rest days, salary 2000, pattern MHD19 | Weekly ratio 16h denominator 5; 3-day week = 9.6 exactly; did not return after the holiday → Eid allowance 0; left mid-month | 5×2 solution; post-holiday return condition | v3 appendix, D7 |
| **أبو قديري** — shutdown | Worked April AND May in one statement (36 + 29h at daily-rate ÷ 12); took **two advances in eight days** with two payment vouchers | Cross-month cycle; multiple advances | v3 appendix, D7 |
| **TEJ465** — Attarat device | In 16:51, out 16:52 (one-minute punch); plus 36 unpaired July punches | Punch cleaning; re-pairing engine | v3 appendix, D7 |
| **حسام الزغبي ID chains** | 82308 (internal) = TB121 (Attarat device); up to four ID chains per person (statement serial, internal ref 82308/274571, client badge TB…, BioTime 8–68) | Mapping-table necessity | v3 §1.1, D7 |
| **زيد المشاقبة** (Zaid Al-Mashaqbeh) | Monthly in packing + daily-wage in الشافطة, in two different files simultaneously | Mixed attendance types per person | v3 §1.3, D7 |
| **صابرين السودة** (Sabreen) — Golden | Personal roster pattern under her own name inside the pattern block | Individual rosters are real | v3 §2.8, D7 |
| **معاذ المشاقبة** (Muath) | Salary difference of **−40** | Negative settlements | v3 §6.9, D7 |
| **كايد** (Kayed) | Manual Friday values outside the rule | Human override → must become a logged reasoned override | D7 §سابعاً |
| **The "موقف" worker** | 1 worker in shutdown statement with suspended payment | Suspension status | D7, س38 |
| **The 168→160 absentee** | One absent day in the holiday-adjacent period dropped his مطلوب from 168 to 160 (AMCO month 5) | PH/absence interaction with المطلوب | D6 §رابعاً |
| **Egyptians on fixed insurance basis** | Registered at SS on a salary "رغم أنه ما بيوخذ هذا الراتب" | Fixed insurance-salary overrides | D6 §رابعاً |

### G.2 Key figures

- المطلوب live values: 168, 204, 208, 248, 260, 264, 300, 310, 324 (July files); GAS1 156 / GAS2 144; Golden daily 12×27 = 324; Phosphate A1–A4 = 168, B1–B4 = 204 (morning/evening × fixed/rotating); Tadamon A = 12×2 at 12h, BB = 5×2 at 10h; MHD1–MHD19 pattern family; pattern M (May) = 168 after excluding 6 PH days (25–30 May: Independence Day + Eid al-Adha) instead of 216.
- Phosphate roster span: 1/1/2026 – 7/2/2027; flip-transition days of 6h inside rotating patterns (…12,12,6,rest… then 6,12,12…).
- Calendar-hour denominators: 31-day month 248, 30-day 240, Feb 224.
- Ramadan: 12→9, 8→6.
- Rates: Shidiya daily 14 JOD + 1 JOD/h OT; Cementra hourly 1.125 (=18/16), 1.25, 2.25; shutdown = daily ÷ 12; flat Sheet1 rates 2.5 / 3.125; welder LP 40 / HP 80 per day; scaffolder 40–45; lump-sum example 600 JOD.
- SS: basis 290 → employee 21.75 (7.5%), company 14.25%.
- Leave: salary÷240 (meeting) vs ÷3 formula (files: 48h @600 → 38.71); balances 96h/112h = 12/14 days (14 = statutory year entitlement); May anomaly: 20+ workers at exactly 48 or 24 sick hours.
- Shutdown 4–5/2026: 456 workers, 13 Apr–17 May, net 165,604 JOD; channels 346 العلاونة / 105 cash / 4 على راتبه / 1 موقف.
- Fingerprints: Transaction July = 36 employees, 1,560 punches, 798 in vs 762 out (36 orphans), devices Karaj & Restaurant, night shift ~17:40→06:00, export runs into 1 Aug on purpose; FILO = 213 rows/2 days, 212 missing a side, 6 departments (incl. other contractors), badge formats TB###/TEJ###.
- Advances register: 207 rows, replicated in every workbook; Abu Qdairi 2 advances/8 days.
- Headcounts: Maintenance 60 (all ≈ monthly), Cementra 61 (39 monthly M + 22 daily K), Cementra-Other 12 daily KK, GAS 17 (salaries 290–300), Golden 13; company ~650 permanent.
- Distances: Shidiya 4.5h, Attarat 2.25h drive.
- Settlement patterns: +21.75 (one month SS), +12.083 (one day of 290), −40.
- Allowance proration example: 150 ÷ 26 × 25 = 144; personal allowances: 4 × 50 JOD (Housekeeping desk work), 2–3 owner-set in Cementra; ratio slide example under 5-day week: 5→8, 4→6.66, 3→5.33, 2→4.

---

## Bottom line for the next engineer

1. **Implement from v3 + left-questions only**; treat v1/v1.0 as history — two of its rules (Friday stacking, barcode autofill) are known-wrong, and its 3-type model, fixed /6 denominator, 4-station workflow, 5-role model, 2-channel payments and `>16`-SS rule are all superseded.
2. **But raid v1.0 for the dropped source-flag (ATT-002)** and the concrete shift-time anchors, and raid D6/D7 for everything in §C.2 — the client portfolio, grace facts, workbook mechanics, and the Waleed example exist nowhere else.
3. **The untracked gaps in §B.4 are real risk** — especially punch→contract attribution (D3-س8), multi-contract Friday ratio (س13), and the 1.25-PH category; propose re-adding them to the customer question file.
4. **Never trust the Fathom meeting summary**, column headers in their workbooks, or pattern names across files.
5. The whole system's economics: a configurable **rules engine per client/contract** (D6 §تاسعاً-3) — every "answer" of the form "the system will make it configurable" (qualifying day, OT base, PH multiplier, 5×2 handling, holiday recognition) is a deferred business decision that will come back during configuration.
