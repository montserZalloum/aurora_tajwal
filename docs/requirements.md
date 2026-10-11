# Tajwal System Requirements

**Consolidated engineering requirements — reconstruction from all available evidence**
Version: 1.1 (companion to the Arabic customer document «وثيقة المتطلبات — نسخة العميل v3») — 16 Aug 2026

> **What changed in 1.1 — the internal decision round (16 Aug 2026).** Seven of the eight design-blocking questions were closed, six of them without needing the customer: **س1** (midnight/PH split), **س6** (roster flip), **س10** (leave vs. week count), **س37** (SS threshold), **س39** (shutdown cycle close), **س50** (leave pay), **س51** (Friday model / 248-completion). **س54 — punch→contract attribution — is now the only design-blocking question left.** The closures rest on three moves, recorded so a later reader can audit them:
> 1. **The customer's flexibility directive:** *the files are live examples, not law — the system must let the company author its own rules per site and department, including cases never seen in this corpus.* Any question whose answer is a **value inside a model** therefore stops being blocking; only questions that determine the **shape of the model** remain. §9.4 specifies the engine this implies.
> 2. **Deduction from the corpus** where the mechanism was recoverable: س6's 6-hour days, س50's four "rules" collapsing into one, س51's 248 cap being algebra rather than policy.
> 3. **Statutory research** where the matter is law rather than company policy: س37 (social security), س50 (sick leave), س54 (working hours and overtime). Sources in §17.
> 4. **The manual-migration ruling** — legacy data is keyed in by hand, so every question that existed only to migrate history correctly (س53, س56–س61) ceased to be ours. See §4.10 for what this creates as well as what it removes.
>
> **Net position: one open question remains** (§14), and it is not about how the system should work.
>
> **How to read this document.** Every requirement carries a confidence tag:
> - **[C] Confirmed** — explicitly stated by the customer (v3 is customer-reviewed) or supported by multiple independent sources.
> - **[O] Observed** — demonstrated in the customer's files and reproduced by our verification scripts, but not explicitly ratified by the customer.
> - **[I] Inferred** — generalized from examples; needs customer confirmation before being treated as law.
> - **[D] Decided** — closed in the internal decision round; the rationale is recorded inline and the decision, not the underlying evidence, is now authoritative.
> - **[Q] Open** — cannot be determined from available evidence; tracked in `left-questions.md`.
>
> Source shorthand: **v3** = `second-meeting/وثيقة المتطلبات — نسخة العميل v3.md` (most authoritative customer doc); **v1/v1.0** = first-meeting docs; **D6** = second-meeting analysis; **D7** = months-4/5 & fingerprint files analysis; **X05/X07** = the May and July Excel corpora; **VER** = `verification-scripts/` (12 units, all reproduced to 1e-9 tolerance); **LQ** = `left-questions.md`.
>
> ⚠ **Question-numbering warning:** three numbering systems exist in the repo. All «سN» references here use the customer-file numbering (D4 س1–س35, extended by D7 س36–س48, extended by this document س49–س64). The internal 53-question draft in `first-meeting/أسئلة_استيضاح_المتطلبات_للعميل.md` uses a *different* numbering — never cite it without the "D3-" prefix.

---

## 1. Purpose and Scope

Tajwal (تجوال / International Tejwal for Investment) is a Jordanian manpower contractor with **~650 permanent employees** plus shutdown surges that have exceeded **456 workers mobilized at once** (one settlement ≈ 165,604 JOD net). It supplies labor to industrial clients — Jordan Phosphate/JPMC (الفوسفات, sites Shidiya الشيدية and Al-Abyad الأبيض), OMCO/Attarat (العطارات), AMCO, Cementra (سمنترا), GAS, Golden Triangle (المثلث الذهبي), Tadamon (التضامن), Jopetrol/refinery, Ghuwarf (الغوارف), plus villa projects and others — under per-client commercial contracts.

The system to be built covers, end to end:

1. **Employee & contract management** — one person, many parallel IDs, many concurrent contracts.
2. **Rosters & shift patterns** — freely composable patterns, monthly and yearly planning, special months.
3. **Attendance capture** — own BioTime devices, client-owned devices (FILO), Excel/CSV upload, suggested auto-fill, manual entry, permissioned correction.
4. **Hour classification** — the daily basic/overtime/rest-day/holiday split with a mandatory continuity invariant.
5. **Payroll** — four employment types plus the shutdown flat engine, Friday ratio, holiday allowance, leave, allowances, social security, income tax, end-of-service, advances, deductions, settlements, multiple payment channels, monthly and free-date cycles.
6. **Approval workflow** — configurable multi-station chains including an external client portal.
7. **Billing** — the same approved attendance priced at sale rates, per-client templates, billable/non-billable, non-labor line items, profitability.
8. **Administration** — roles, field-level visibility, full audit; Arabic-first RTL UI; flexible report generator (replacing Crystal Reports); employee self-service portal.
9. **Migration tooling** — with explicit validation checks (the historical data is known-dirty; see §15).

**Explicitly deferred / future scope [C]:** statutory record-retention duration (س35, records go back to ~2017); quarterly reports; contracting-module details; a warehousing & logistics module for Golden Triangle/Cementra (near-certain future scope, deliberately excluded from current docs; its payroll files have already arrived — D6).

**Design posture [C]:** the customer discloses full complexity pre-commitment («مشان ما أظلمك ولا تظلمني»); agreed method is "generals first, exceptions parked in the questions file". The previous vendor failed on the roster-flip case (س6) and on reporting — both are first-class requirements here.

---

## 2. Current Understanding

**Evidence base.** Customer docs across two meetings (v1 → v3, with an intermediate v2 and a *written customer answer round* whose artifacts are not in the repo — the delta between the 15-Aug analyses and v3 is the only trace of it); 13 customer Excel/PDF files covering months 4–5 and 7 of 2026 plus two fingerprint exports; and 12 verification units that reproduced **every computed cell of every payroll file to 1e-9** and enumerated every manual override (~200 hand-typed exception cells corpus-wide).

**The central architectural insight.** Underneath enormous surface variety, the customer's payroll runs on **one portable engine plus a per-(site, month) parameter matrix plus per-person manual overrides**:

- The only rule that survives unchanged across *all* payroll files is the **daily classification identity** (§5 BR-1). Everything else — pay model, divisors, multipliers' bases, leave rates, insurance thresholds, allowance denominators, even what the word «يوميات» means — varies per site and sometimes per month or per person (at least **six concrete implementations of "daily-wage"** exist).
- Exceptions are implemented today by **hand-typing constants over formulas or deleting formula cells** — no audit trail. Each such cell is either a business rule in disguise or an error; the verification exception ledgers inventory all of them.
- Therefore the system must be a **configurable rules engine** (per client/contract/site/month parameters, per-employee overrides, all effective-dated), not a codification of any single file's formulas.

**Evidence hierarchy for "what really happened".** Machine-backed: Phosphate July (99.6% fingerprint match). Paper-backed: AMCO (31 signed daily sheets, faithfully transcribed — but the signed monthly total is arithmetically wrong by 0.6h). Template-generated: Tadamon (33/36 rows have zero machine backing; its grid is a normalized template, contradicted by both its own SITE sheet and the fingerprint). No source at all: Cementra (both months), JPMC. This hierarchy is why "the file computes correctly" must never be read as "the hours are true".

---

## 3. Domain Concepts

### 3.1 Entity model

- **Client (عميل)** → **Commercial contract** (annual price list, holiday-recognition options, invoice template) → **Site/Project (موقع/مشروع)** → **Department (قسم)**. Departments are dated entities that open and close (Cementra's التشدير/الشافطة/الغسيل are outside the base contract with special rates; one activity lived 1.5 years, closed, may return). [C]
- **Employee (person)** — one file, one master job number (الرقم الوظيفي), plus a ledger (advances, balances), a registered insurance salary, disbursement data, and role flags (fingerprint-exempt, etc.). [C]
- **Employee contract (عقد)** — the pay-bearing unit: (site/project, job title + grade + effective date, pay rate, billing rate, attendance type). One person ↔ many concurrent contracts. Rates live on the contract, **not** the title («ممكن ميكانيكي يكون فيه أربعة ريتات»). [C]
- **ID mapping table (جدول ربط الأرقام)** — (badge number × device/site) → master job number. One person can carry four parallel ID chains: internal reference, per-client-device badge (Hussam = 82308 internally, TB121 on the Attarat device), BioTime ID (8–68 with gaps), and a per-statement serial. Badge numbers are assigned by whoever owns the device. [C]
- **Roster pattern (نمط)** — named schedule of daily hours (8/10/12/16, 6h transition days, PH marks, blank = rest), **scoped to (site/department, month)**: the same code means different things per site (M = 168h Maintenance / 200h GAS; K = 8×31 Attarat / 12×27 Golden) *and per month* (KK = 31d/248h in May vs 26d/208h in July, same site, same people). Individual per-employee patterns exist (Sabreen at Golden; ناجح/«F» at Phosphate). [C/O]

### 3.2 Glossary

| Term | Meaning |
|---|---|
| يوم الدخول (entry day) | The date all hours of a midnight-crossing shift attribute to: the date of the first entry punch, including across month end. [C] |
| المطلوب (required) | Target monthly hours = sum of the month's roster-pattern row; **PH days excluded** (M in May = 168 not 216). [C] |
| نسبة الجمعة (Friday ratio) | **Legacy name for paid weekly rest.** Superseded by **BR-6a**: the entitlement is `(8 × calendar days − roster hours) × completion ratio`, and the weekly `worked ÷ available × 8` form is one of three configured prorations. At several sites the slots are a rest-day allowance and have nothing to do with Friday — hence the neutral term **بدل الراحة المدفوعة** is preferred in new material. |
| بدل العطلة (holiday allowance) | 8 fixed hours per PH day at 1× within basic for monthly staff continuous around the holiday. [C] |
| الاستمرار (continuity) | The invariant: basic + OT + rest-day + holiday hours = total actual hours. [C] |
| المقترح (suggested segments) | The roster's suggested **IN→OUT segments** for a contract-day: a 12h-shift worker is offered 12, not 8; the supervisor accepts them as attendance and edits exceptions only. **PD-673 D2/R5: an accepted suggestion is an attendance segment, never a device punch, and its origin stays visibly "roster suggestion accepted by supervisor"; it is a derivation of the roster windows, offered only on a work day.** [C] |
| الديل (the deal) | Start-of-cycle agreement with the employee on pattern/target — the lump-sum type's basis. [C] |
| السلب (slip) | The detailed salary slip delivered to the employee. [C] |
| الشت داون (shutdown) | Emergency mobilization of hundreds of workers for one client within hours; free-date pay cycle that may cross months (13 Apr – 17 May observed). [C] |
| PH | Public-holiday mark on a pattern day: work on it pays ×1.5; the day leaves المطلوب. [C] |
| شهري / شفتات / يوميات / مقطوع | The four attendance types governing the salary formula (monthly / shifts / daily-wage / lump-sum retainer). [C] |
| قابل للفوترة (billable) | Per-attendance-record flag deciding whether it enters the client invoice. [C] |
| العلاونة | Exchange-house payment channel (beside bank, cash — and mobile wallet, §4.6). [C] |
| محفظة (wallet) | Mobile-wallet channel: Orange Money / Zain Cash, identified by phone number. **[O — found in JPMC July, never mentioned by the customer; س38]** |
| موقف / موقف للمخالصة / تمت المخالصة | Payment-suspension and final-settlement states (today written free-text inside the bank column). [O] |
| على راتبه | "Onto his salary": shutdown dues merged into the person's monthly payroll (today implemented by manually blanking the rate). [O] |
| فروقات | Salary-differences settlement item, positive and negative; to become typed categories. [C] |
| المباشرات | Bulk mobilization/onboarding register (name, national ID, profession+grade, daily rate, start date, readiness, notes). [C] |
| نقل / لم ينقل | Free-text routing note: secondary-department hours transferred into the main payroll vs paid locally. [O] |
| الكشف الموازي (parallel sheet) | Flat-rate parallel statements found beside payroll (three distinct families — س48). [O] |
| راتب الضمان | Registered social-security salary, a person-level attribute that may differ from (even exceed) actual salary. [C/O] |

---

## 4. Functional Requirements

### 4.1 Employee master & contracts

| ID | Requirement | Evidence | Conf. |
|---|---|---|---|
| FR-EMP-1 | One employee file per person; master job number is the identifier everywhere; explicit ID-mapping table (badge × device/site → job number). | v3 §1.1; FILO/BioTime ID spaces disjoint | [C] |
| FR-EMP-2 | Multiple concurrent contracts per person, each a full (site, title+grade+effective-date, pay rate, billing rate, attendance type) tuple; a linking screen shows them together; the system rejects simultaneous attendance in two places and detects in/out overlap across contracts (operational enforcement: PD-661). | v3 §1.2–1.3; Atwil, Zaid cases | [C] |
| FR-EMP-3 | Same-day multi-title work: each period's hours attribute to its own title and rate. Attribution mechanism **closed by FR-EMP-15** (س54). | v3 §1.3; decision round | [C]+[D] |
| **FR-EMP-15** | **Punch→contract attribution is a resolution chain, not a single mechanism** (closes س54). **The decisive finding: no such mechanism exists today.** Every multi-contract person in the corpus — عتويل، زيد المشاقبة، سعيد جمعة، عطوه، الشافعي، صلاح الشبراوي، محمد عبدالعزيز، النجار — is at **Cementra**, and Cementra is one of the two sites with *no machine attendance evidence at all* (§2 evidence ladder). What happens today is **declaration at statement-row level** (one row per person per department, hours typed), not attribution. So the question could never have been answered by asking; it had to be designed. The chain, ordered and individually switchable per site: **(1)** an explicit work code on the punch — *the BioTime export already carries a `Work Code` field (FR-ATT-1); the capability exists in the hardware and is unused*; **(2)** non-overlapping roster windows, the punch falling inside exactly one active contract's window — *this is عطوه's real case, whose two departments are literally named «سلامة عامة صباحي» and «سلامة عامة مسائي»*; **(3)** only one contract active that day — the overwhelming majority; **(4)** otherwise a **review queue** where the supervisor classifies, with a configurable fallback (e.g. first N hours to the primary contract). Step 4 is a queue, never a silent default. Because the chain absorbs all four candidate answers, the engine can be frozen without waiting on the customer. | v3 §1.3; X07 §4.4; §2 evidence ladder; decision round | [D] |
| **FR-EMP-16** | **Classify per contract *and* per person-day; store both** (the semantic half of س54/س55, and the part that actually mattered). عتويل's May: two rows of 248 + 248 = **496 hours — 16h/day for 31 consecutive days — with zero overtime**, because each contract is measured against its own 248-hour roster. Jordanian labour law (Art. 57) sets normal hours at 8/day and 48/week and prices overtime at ≥125% (Art. 59/a), and **overtime is a worker-level concept — the statute bounds the person's hours, not the contract's**. Per-contract classification therefore erases eight overtime hours a day by construction. At Cementra this costs nothing today because the pay model is flat regardless (2,586 OT hours already paid without premium), **but classification is what feeds billing, compliance reporting and any future OT rule — a defect at the source is inherited by everything downstream**. Decision: **pay and bill per contract** (each has its own rate and client); **compute and retain a parallel person-per-day layer** as the compliance/exposure view. Both cost the same single pass, and one of them is the figure a labour inspector asks for. Neither is queryable today. | X07 §4.4; D2; §17 statute; decision round | [D] |
| FR-EMP-4 | Attendance type mandatory per contract; four types: شهري، شفتات، يوميات، مقطوع. Lump-sum: paid in full while service stands, punches (if any) are documentation-only, discretionary year-end bonus. | v3 §1.4 | [C] |
| FR-EMP-5 | Duplicate-account merge moving all history to the surviving number without losing an hour. (≥5 deliberate duplicates in Cementra alone; ghost spelling-variant rows in shutdown.) | v3 §1.5; X05 | [C] |
| FR-EMP-6 | Lookup tables (departments, nationalities, contract types, titles) managed from their own screens; titles carry grades with different rates (LP welder 40/day, HP 80) and effective-dated changes («تم تحويل مسماه إلى فني سقايل من 29-4»). | v3 §1.6; المباشرات notes | [C] |
| FR-EMP-7 | Running financial account per employee: current advance, old advances, balance. | v3 §1.9 | [C] |
| FR-EMP-8 | Field onboarding: site engineer photographs documents → temporary file → approval. Manual entry + OCR assist; Civil Status API if it materializes (Abu Ghazi track). | v3 §1.10 | [C] |
| FR-EMP-9 | Disbursement data in the file: channel, IBAN, Swift, English name — plus wallet provider + wallet phone number (new channel, §4.6). | v3 §1.11; X07 | [C]+[O] |
| FR-EMP-10 | Registered insurance salary (راتب الضمان) fixed per person with exceptions; 7.5% employee / 14.25% company; company share displayed on the slip. **One subscription per person regardless of contract count** (closed س15 — see §13 IR-1). | v3 §1.12; X05/X07/VER | [C]+[I-strong] |
| FR-EMP-11 | Fingerprint-exempt category (project managers etc.): role/attribute-driven; fixed full salary, no OT, no Friday ratio; allowances/bonuses allowed; suggested hours for documentation only. **PD-673 R9/OD-6: exempt is one dated, per-contract predicate — flagged exempt AND `pay_rate_kind = 'monthly'` AND the `fingerprint_exempt_policy` resolved on that date is `fixed_salary_no_premiums`. A passing contract has no IN/OUT requirement: nothing is created to compensate a missing punch and missing punches raise no exception; punches they do make are kept as evidence. Billing follows the commercial contract's terms (`lump_sum`, person-level monthly `fixed_staff`, or hourly `roster_required` from المطلوب × the hourly rate) — attendance is optional evidence, never the quantity source (R13, OD-1). A flagged person on daily/hourly pay or a non-fixed policy is a data/configuration conflict: attendance-based until corrected, refused at write time, listed by the data-quality check.** (Who maintains the exempt list: unasked, minor.) | v3 §1.13 | [C] |
| FR-EMP-12 | Employee self-service portal: own data, attendance, slip, advance balance. | v3 §1.14/§9.4 (closed in the written round) | [C] |
| FR-EMP-13 | Structured hire/transfer dates. (Today they are appended inside name strings — Tadamon SITE: «رجب عبد الحميد سليمان\ 10-6-2026».) | X07 §5.2 | [O→requirement] |
| FR-EMP-14 | **No trainee entity is needed — س47 dissolves.** «تدريب التعبئة» is a **job title on an ordinary contract**, with the usual per-contract flags. The two observed trainees (سامر, 8h over 1 day; علاء فواز, 16h over 2 days) are n=2 and, as the adjudication already noted, trainee status **cannot be isolated from new-hire circumstance** at that sample size. Every peculiarity is now explained by rules confirmed elsewhere: **no SS** ⇐ a first month requires 16+ days (BR-9a); **no allowances** ⇐ proration over one day ≈ 0 (BR-11); **no Eid allowance** ⇐ the discontinuity forfeiture (FR-FRI-7); **no reference number** ⇐ the signature of an unregistered new hire. There may well be no trainee rule at Tajwal at all. | X05 §3.4; adjudication س47; decision round | [D] |

### 4.2 Rosters & patterns

| ID | Requirement | Evidence | Conf. |
|---|---|---|---|
| FR-ROS-1 | Shift catalog maximally configurable: flexible-entry morning, evening, midnight-crossing night (D/N), rotational 8/10/12h, real 16h shifts (Golden S1/S2). v1's concrete anchors (morning entry window 06:00–08:00; evening starts 18:00/20:00) survive as seed data. | v3 §2.1; v1.0 ROS-001 | [C] |
| FR-ROS-2 | Freely composable cycle patterns: 7×7, 4×4, 4×3×4 (v1 list), 12×2, 6×1, 5×2, mirrored pairs (GAS1/GAS2), 12h×27d dailies, per-person patterns. Pattern names **scoped to site/department and month** with a unified registry. | v3 §2.2; X05/X07 pattern tables | [C] |
| FR-ROS-3 | Yearly planning for Phosphate (machine-readable 403-day plan observed, 2026-01-01→2027-02-07); monthly planning everywhere else (clients flip patterns at will). A **pattern generator** must produce the monthly template slice from the yearly pattern definition. | v3 §2.3; X07 §3 | [C]/[O] |
| **FR-ROS-3a** | **Generalized cycle generator — the 6-hour day is generated, never stored.** A cycle is defined by (length, boundary day, sequence of shift types across cycles: fixed or flipping). Each shift type carries a **time window** and a **handover moment**. If the handover moment falls *inside* the window, the generator splits the boundary day between outgoing and incoming crew in proportion to the moment's position in the window; if it falls on the window's edge, the shift transfers whole. **Phosphate is one instance of the parameter space, not a special case**: handover 12:00 inside the 06:00–18:00 morning window ⇒ 6+6; handover 18:00 on the edge of the 18:00–06:00 evening window ⇒ no split. A site declaring 10:00 would generate 4+8 with no code change. Applies to any shift length (8/10/12/16) and any cycle length (7×7, 4×4, 4×3×4, 12×2 …). **Derivation (س6, decoded from the 403-day plan, then arithmetically closed 4/4):** morning block = 6 + (6×12) + 6 = 84h over 8 calendar days = 7×12; evening block = 7×12 = 84h over 7 days. A1 = 84×2 = 168 ✓, B1 = 48+6+6+72+6+6+60 = 204 ✓, A2 = 168 ✓, B2 = 204 ✓. Holds 58/58 boundary Sundays for fixed-morning A1/B1 and 0/58 for fixed-evening A2/B2; flipping A3/A4/B3/B4 carry it exactly in their morning cycles. **The 6-hour day is a property of the morning block boundary, not of the pattern.** | X07 §3.2; decision round | [D] |
| **FR-ROS-3b** | **المطلوب is never stored.** It is always computed from the (employee → pattern) assignment over the real calendar, and recomputes on any plan change. This is the anti-regression rule: at Phosphate a single pattern's المطلوب ranges **168–204 across the months of one year** (A1: 168 Jan/Feb/Jun/Jul/Dec, 174 Nov, 186 Aug, 192 Apr/Sep, 198 Mar/May, 204 Oct). Any system that stores "the employee's required hours" fails in its first month — this is the failure that ended the previous vendor's engagement, and it was a storage decision, not a rostering one. | X07 §3.2; §15 risk | [D] |
| **FR-ROS-3c** | **Pattern assignment is a dated segment per employee, not a monthly field.** An employee's month = the sum of his assignment segments. This is what makes a **mid-month flip for a single employee** representable at all; a `(employee, month) → pattern` model cannot express it retrofit. Customer-confirmed: a flip may target one individual, and the system must absorb it. | Decision round | [D] |
| FR-ROS-4 | المطلوب auto-derived = sum of the month's pattern slice; PH days excluded; absence in a PH-adjacent stretch reduces المطلوب (168→160 case) so holiday absentees never look short. | v3 §2.4; X07 §1.2 | [C] |
| FR-ROS-5 | Special-treatment months (e.g., Ramadan 12→9, 8→6): payroll counts reduced hours as a full day (less ⇒ actual); billing may bill actual if the client refuses the reduction — per-client setting. **Generalized by FR-ROS-5a** (closes س7). | v3 §2.5 | [C] |
| **FR-ROS-5a** | **Special-month adjustment — any month, either direction, two independent faces.** (a) **Any month** can carry an adjustment, not only Ramadan. (b) Per pattern, defined as an explicit hours value **or** a ratio of the pattern's normal hours, and it may **increase as well as decrease**. The ×0.75 that reproduces both observed reductions (8→6, 12→9, so 10→7.5) is a **suggested value for Ramadan, not a rule** — it is offered as a default and freely overwritten. (c) **Two independent faces**: the payroll face (what the employee is credited) and the billing face (what the client is invoiced), the latter a setting on each client's contract — a client may refuse the reduction and insist on being billed the original full hours («لا دخل لي، أنا أحاسبكم على العشر ساعات»). (d) **The gap between the two faces posts as its own line in the profitability report**, so the cost or gain of a special month is visible per contract instead of buried. *A ratio-or-value covers every case described; no formula language is needed here, and none is introduced (§9.4 layer 3).* | v3 §2.5; decision round | [D] |
| FR-ROS-6 | Roster edits by project manager / HR / payroll team; forward-only from the edit day; instant recalculation offered; touched approved days re-enter approval. | v3 §2.6 | [C] |
| **FR-ROS-6a** | **Flip authority = the project manager** (a configurable role, not a hard-coded one). Every flip is a dated, reasoned event; touched approved days re-enter approval per FR-ROS-6. | Decision round | [D] |
| **FR-ROS-6b** | **Transition-day rule is configured, never improvised.** When a flip moves an employee between shift types mid-cycle, the transition day resolves by one of three shipped options: **(a) paid double shift** (the 18h case — raises the >16h alert of FR-ATT-9), **(b) enforced rest**, **(c) split by the handover moment** per FR-ROS-3a. Working default: (c), for consistency with the generator. Without this rule the flip silently produces either an 18-hour day or an unearned المطلوب shortfall — the two ways the swapped rest day leaks money. | Decision round; س6 residue | [D] |
| FR-ROS-7 | Roster carries hours AND days dimensions (allowances/bonuses bind to day counts). | v3 §2.7 | [C] |
| FR-ROS-8 | **Client-roster translation layer**: the client's plan (D/N/OFF codes, duty strings "12*2"/"6*1") is translated into internal patterns (MHD1–MHD19). The translation is a **mapping with an intentional gap**, not a reconciliation — see **BR-24** (closes س62): Maint's client declares 24/39 on 12×2 while payroll computes all as monthly-8h+OT, and both are correct because they describe different objects. Both rosters are modelled, and a variance report exposes the difference as a profitability figure. | X05 §1; VER §11; decision round | [O]+[D] |
| FR-ROS-9 | Pattern deduplication tooling (M ≡ MHD4, MHD1 ≡ MHD12 cell-for-cell today). | VER §11 | [O] |

### 4.3 Attendance capture & ingestion

Six entry methods [C, v3 §3]: device auto-pull; Excel/CSV upload; suggested segments from roster; manual per-employee month screen; manual per-department daily/weekly; permissioned fingerprint correction. «الأتيندنس بالنسبة إلنا مصاري».

**PD-673 — all six capture IN→OUT, never hours.** An attendance-based employee's day is one or more **complete `IN → OUT` segments**; paid hours are **derived** from the segments plus rules, and no user types a total in place of clocks (R1, R3, R4). Evidence is immutable — no path deletes a punch or changes a punch's instant (R2). An IN-only or OUT-only punch is evidence plus an incomplete-day exception, never paid and never an open segment (R6). Absent, leave, rest, public holiday and exempt are **day states**, not zero-hour attendance records (R10, D5).

| ID | Requirement | Evidence | Conf. |
|---|---|---|---|
| FR-ATT-1 | **BioTime ingestion interface**: per-employee section headers (`Employee: <latin> <arabic> [<id>] Department: <dept>[<id>]`), punch rows (Date, Time, Punch State Check In/Out, Mask, Temperature, Work Code, device Serial + Name, Data Source), export window deliberately extends into the next month to capture month-crossing night shifts. Exports carry **no site/company identity** — the import must attach it. | X07 §7 | [O] |
| FR-ATT-2 | **Client-device (FILO) ingestion interface**: badge, name, client department (encodes the billing bucket and includes *other contractors' people* — import must filter), date, first-in, last-out, total. **Night shifts split across two rows** (212/213 sample rows one-sided, total blank): a re-pairing engine joins the out-only row at date D to the in-only row at D−1 and attributes to the entry day. `.xls` (BIFF) format. | v3 §3.1–3.2; X07 §8 | [C]/[O] |
| FR-ATT-3 | **Punch-cleaning engine** with declared rules + permissioned review screen, never silent correction: same-state duplicates within a window (49 within ≤3 min observed), sub-5-minute in/out noise pairs (13; TEJ465 16:51→16:52), orphan punches (~11% of events: 798 in vs 762 out, 172 unpaired), >20h shifts, roster-aware pairing (oldest-pending-in ≤ 20h validated at 99.6% against Phosphate). Unpairable events go to a review queue, never dropped. | v3 §3.3; X07 §7.2; VER §6/§16 | [C]/[O] |
| FR-ATT-4 | **Entry-day rule**: midnight-crossing shift attributes all hours to the first-entry date, across month end (machine-validated 99.6%). The public-holiday exception is **closed — see BR-5a** (س1). | v3 §3.4; VER §6; decision round | [C]+[D] |
| FR-ATT-5 | Every record bound to four keys: employee, site, contract/title, entry date; geographic-adjacency awareness (Qatrana). | v3 §3.5 | [C] |
| FR-ATT-6 | Out-of-roster attendance not auto-counted; OT approved only with an attached supporting document. | v3 §3.6 | [C] |
| FR-ATT-7 | Daily attendance sheet signed by both parties, each in its own template, generated by the system (paper continues in parallel). | v3 §3.7/§8.6 | [C] |
| FR-ATT-8 | Entry cadence daily, at most weekly; monthly batching excluded. | v3 §3.8 | [C] |
| FR-ATT-9 | >16h/day alert-not-block (client reality includes 18h/22h days; two badges show ~24h loops). **Add a >24h/day hard flag** — today nothing catches physically impossible entries (two 24h cells in Maint; SUMIF merges reaching 16h from two sheets). **The alert must run on the person's day-total summed across contracts and statements, not on the row** [D]: عتويل's 16h days never trip it, because no single row exceeds 8. Extends validation §7-3 from cross-statement to cross-contract. | v3 §3.9; VER §11/§12; FR-EMP-16 | [C]+[D] |
| FR-ATT-10 | Device enrollment: own devices via BioTime; client devices enrolled by the client who assigns badge numbers; mapping table is the bridge. Product name **settled: BioTime** (the exports say so; "BioLab" was a slip). What remains under س64 is not a question but a **delivery**: fingerprint exports for Cementra / JPMC / AMCO, now a design dependency via §7-2. | v3 §3.10; D6; decision round | [C]+[D] |
| FR-ATT-11 | **Attendance source flag** on every record: آلي / يدوي / مقترح / مرحّل (automatic/manual/suggested/carried), visible at every review. Restored from v1.0 ATT-002 — customer quote «هذا الفلاج بيهمني أنا»; dropped from v3 editorially, nothing contradicts it; design-guidelines' manual-adjustment corner mark presumes it. | v1.0 ATT-002; D9 | [C-restored] |
| FR-ATT-12 | Device hours and payable hours are **separate layers**: no rounding rule reproduces the payroll grid from punches (11h22m→11.5 beside 5h40m→6 in one file); a human-adjustment layer with logging sits between. Rounding policy **closed by FR-ATT-14** (س2). | VER §6/§16 | [O]+[D] |
| **FR-ATT-14** | **Never round on capture; do not round by default.** Preserve the exact punch-derived duration as an integer number of seconds through attendance, classification, payroll and billing calculations. `exact_minutes` is the compatibility name for the no-rounding mode: one-second resolution, not minute truncation. A customer/site/profile may explicitly configure symmetric rounding (`nearest_quarter`, `nearest_half`, `nearest_hour`) per day or on a payroll month total; no always-up/down mode exists. Rounding never changes `device_seconds` or closed-period results. **Grace and discretion are separate**: grace is automatic and rule-based (default 15 min of lateness not penalised, adding no hours), while a project manager's 0.5–1h is discretion, a reasoned override under BR-16 with a configurable ceiling; first-day-back allowance has its own reason code. **Noise windows** remain configurable and itemised in the cleaning report. The corpus shows no single rounding rule reproduces its mixed hand-entered cells (11h22m→11.5 beside 5h40m→6); these are not a universal payable-hours policy. | VER §6/§16; C1/C2/C7; PD-697 (OD-6) | [D] |
| FR-ATT-13 | Mixed sources within one site are real (Tadamon: manual SITE sheet + three «يوجد بصمه» employees punching on Phosphate's devices); the model must allow per-employee source assignment. | X07 §5.2 | [O] |

### 4.4 Hour classification engine (the invariant core)

For every employee × day, with R = roster hours (or PH, or 0/blank = rest) and A = actual hours [C — identical formulas in all payroll files; verified 10×]:

- R = PH → all A = **holiday work**.
- R = 0 (rest day) and A > 0 → all A = **rest-day work**.
- Workday → **basic = MIN(A, R)**; **overtime = MAX(A − R, 0)**.
- **Continuity invariant (hard):** basic + OT + rest + holiday = ΣA. Present as a check column in every file; becomes a permanent system constraint (violations block, not warn).

Pay multiplier matrix [C, v3 §4; verified live for monthly (42/42 Maint)]:

| Hour class | Monthly | Shifts | Daily-wage |
|---|---|---|---|
| Within roster | 1.00 | 1.00 | hourly rate |
| Above roster | 1.25 | 1.25 | per site (§4.6) |
| Rest-day work | 1.50 | 1.25 | plain rate (no multiplier) |
| PH work | 1.50 | 1.50 | — (their patterns carry no PH) |
| Unworked-PH allowance | 1.00 within basic | not entitled | not entitled |

Notes: PH marked on the pattern flows to everyone on it; daily-wage patterns are never marked [C]. PH multiplier 1.5 default but **definition configurable under permission** (Eid may pay more; client wants PH-hours tracked as a separate credit) [C]. **Shifts OT/PH/rest premiums are priced on salary÷(8×calendar-days) while shifts basic uses salary÷المطلوب** — the same worker carries two hourly rates in one month, and at GAS this makes a premium hour *cheaper* than a basic hour; judged an Excel accident and **closed by BR-3** (س63): the premium denominator defaults to the basic denominator, and a configuration-time check rejects any setting where a premium hour prices below a basic hour. A worker category taking PH at 1.25 was heard uncertainly in meeting 2 and matches Golden's dormant real-row formula; the multiplier already resolves down to the person (BR-25), so nothing remains to build — only the migration fact of whether anyone currently holds it (س60).

**Midnight crossing onto a public holiday — BR-5a [D] (closes س1).** Attribution and classification are separated: the **date** stays the entry day (so المطلوب, absence and roster matching are untouched), but **classification splits at midnight** — hours falling calendar-wise inside the PH are classified as holiday work, the remainder keeps the entry day's classification. The continuity invariant survives unchanged, because the day's buckets still sum to that day's actual hours; only the distribution across buckets changes. **A choice is mandatory at every occurrence:** the system detects each crossing that touches a holiday and presents it to an authorized user before close, offering both computations (split at midnight / uniform by entry day); the choice is recorded with a reason and enters the audit log (BR-16). A site/contract default exists, and the case is still surfaced for confirmation even when the default applies. **The reverse orientation is direction-blind no longer:** when the *entry day* is the PH and the shift crosses out of it, the segment physically inside the PH is holiday work and the non-PH segment is classified as ordinary work against the entry PH day's carried pattern hours — a recognised PH day is converted from a work day and keeps those hours (PRD-INV-22), so both `bucket_source` candidates coincide and no next-day roster is invented (PD-349).

*Why this needed deciding rather than discovering:* the corpus contains no instance (our probe of the May PH-eve found none), so no amount of further analysis would have produced it. But the case is guaranteed to recur — at any 24/7 site (Phosphate, GAS, Golden) a mirrored A/B crew hits it every public holiday, and under a literal entry-day reading the evening crew working the PH eve earns **zero** holiday premium for 6 real holiday hours while the crew starting on the holiday earns 12 hours at ×1.5 for the same 6. That asymmetry, not a missing fact, is what the customer meant when he agreed "in principle" that an exception exists.

### 4.5 Friday ratio & public holidays

| ID | Requirement | Evidence | Conf. |
|---|---|---|---|
| FR-FRI-1 | Weekly Friday ratio for **monthly staff only** (confirmed 4× live: shifts/daily/lump-sum get none): worked days ÷ available week days × 8; summed monthly; added into basic at ×1. | v3 §5.1–5.2 | [C] |
| FR-FRI-2 | **Qualifying week = Saturday–Thursday**, the Friday being the following day (extracted from the only formula-computed Friday sheet, Cementra May; JPMC manual fractions consistent). | X05 §6; adjudication | [O] |
| FR-FRI-3 | Adaptive denominator: holidays shrink "available days" and the whole scale slides (5 days→8h, 4→6.66, 3→5.33 under a 5-day week). Any hard-coded /6 table (v1) is wrong. | v3 §5.3 | [C] |
| FR-FRI-4 | Qualifying-day threshold (minimum hours for a day to count) is a configurable parameter; the same threshold governs allowance proration. Observed practice conflicts (the formula counts any day with basic>0 as full; a manual entry once discounted a 7.5h day). **Shipped default: any day with basic > 0 counts as a full qualifying day** — the formula practice, since it is the one that is consistent across every file, while the manual discount appears once. Overridable per site. | v3 §5.4; D7; decision round | [C]+[D] |
| FR-FRI-5 | New hire's first Friday = full 8h regardless of partial week («وإلا ما بيكمل راتبه») — the single exception to the scale. | v3 §5.5 | [C] |
| FR-FRI-6 | Working Friday + completing six days ⇒ **both** actual Friday-hours pay and the full ratio. (Reverses v1.0 FRI-005, which was invalidly generalized from an hourly worker.) | v3 §5.6 | [C] |
| FR-FRI-7 | Holiday allowance: monthly worker attending before the PH block and ≥1 day after (even late-then-regularized) earns 8h × PH-days at ×1 within basic (48h for the 6-day May Eid); actual PH work stacks on top at ×1.5 (Hussam: 48 + 14×1.5); discontinuity around the block forfeits the whole allowance (Hussam II: 0; Awni didn't return: 0). Denial observed at 1–2 attended days (Cementra); the unwritten cutoff becomes a parameter — **BR-22**. | v3 §5.7; X05 §6; decision round | [C]+[D] |
| FR-FRI-8 | No double-dip: a Friday inside the PH span pays via the holiday allowance and leaves the week count. **Golden May violated this** (48h lump includes Friday 29 + slot F5 also paid → 64h double for 8 people) — **س52** asks which governs. | v3 §5.8; VER §10 | [C] rule, [O] violation |
| FR-FRI-9 | Two-rest-day monthly staff: 16h weekly ratio over a 5-day denominator (Awni: 3-day week = 9.6 exactly; JPMC M1 staff at 16/week) — configurable case. | v3 §5.9; X07 §1.3 | [C]/[O] |
| FR-FRI-10 | Month-boundary Friday (week straddling the closed previous month) — **dissolved by BR-6a**. Under the derived model no weeks are counted across the boundary at all: the month's paid rest is the month's own hour gap, so the Attarat-computes / Golden-drops contradiction has no surface to appear on. Retained here only so the reversal is traceable; **IR-3 is withdrawn**. | v3 §5.10; D7; decision round | [D] |
| FR-FRI-11 | Every holiday defined on two levels: internal payroll effect (binding) and per-client billing recognition (contract option) — covers the national-team-match and Ramadan-recognition disputes. | v3 §5.11 | [C] |
| FR-FRI-12 | **Approved leave's effect on the week count is a parameter, not a rule** (closes س10). Axis = **(scope × leave type)**, resolved by the scope chain — because the live practice genuinely differs by site (Golden preserves a leave-covered day; the Cementra formula and Maint's manual slots reduce it), and neither is "wrong". Shipped starting values: annual ✓ counts, sick ✓, bereavement ✓, **unpaid leave ✗**. The paid/unpaid boundary is ours, not theirs: no file in the corpus distinguishes it, yet it is the only line that holds — unpaid leave is an interruption by mutual agreement, while paid leave is authorized absence inside a continuing relationship, and reducing rest pay for it penalises the worker twice for one event (balance consumed *and* rest pay lost). Historical Cementra/Maint rows migrate as-is, tagged "computed against the current parameter", never retro-corrected. | adjudication CHECKs B–D; decision round | [D] |
| FR-FRI-13 | **The two "competing" models are one concept** (closes س51). Both the weekly ratio (Cementra) and the rest-day allowance (Maint) compute the same quantity — **paid rest hours** — and differ only in how they prorate a short period. Superseded by **BR-6a**, which derives the quantity instead of filling it. | VER §10–11, §13-inv-4; decision round | [D] |

### 4.6 Payroll computation

**Displayed basic = shift-hours value + Friday ratio + holiday allowance**, so an employee meeting المطلوب sees the full contractual salary [C]. Division always by the actual month's days [C].

**The four base formulas [C, v3 §6; all verified]:**

- **Monthly:** salary ÷ (8 × calendar days) × (basic + Friday ratio + holiday allowance).
- **Shifts:** basic × (salary ÷ المطلوب); denominator changes monthly; the effective hourly rate is displayed. (Premiums on ÷248 — see §4.4 note/س63.)
- **Daily-wage — parameterized per site** (observed models): Shidiya/JPMC/GAS: (basic÷8) × 14 JD, OT flat 1 JD/h; Cementra main: hours × 18/16 (OT same rate = no premium); Cementra Other: all hours × personal hourly rate (1.125/1.25/2.25, flat); Golden: (basic÷12) × (salary÷27), OT on a hardcoded 290 base; Shutdown: hours × daily-rate ÷ 12, no premiums at all; Phosphate: identical to shifts. **Model = (day-hours divisor, rate source, OT rule) per site/contract.**
- **Lump-sum:** fixed amount while service stands, outside hour math.

| ID | Requirement | Evidence | Conf. |
|---|---|---|---|
| FR-PAY-1 | Allowances: general allowances prorated by attendance days ÷ pattern days (formula counts days with basic>0; PH days don't count; 150÷26×25=144 live example); fixed personal allowances (4 × 50 JD Housekeeping; owner-set at Cementra; 250/485/100/`=50+90` at JPMC/Phosphate); purpose-named allowances (transport); bonus item (13 rows 50–100 at Maint). Whether allowances enter the OT base: deferred to configuration (unanswered business rule). | v3 §6.2; X05/X07 | [C] |
| FR-PAY-2 | Leave: request/approval cycle in-system, **pay capped at available balance** (Phosphate `المحتسب`), credit adjustments (24h bereavement «بدل وفاه»). Balances, units and pay rate are **closed by BR-10a/BR-10b** (س50); leave *type* becomes a configured entity — see FR-PAY-15. | v3 §6.3; X05 §7; VER §13; decision round | [C]+[D] |
| **FR-PAY-15** | **Leave type is a configured entity; the engine is one formula.** Per-type attributes: annual entitlement · accrual · **carry-over and expiry** (annual: yes; **sick: no — it lapses with the contract year by law**, and the corpus wrongly carries an opening sick balance like an annual one) · **tier schedule** as an open-length table of `(from day, to day, percentage)` rows — three rows shipped per statute (14 full / 14 full if hospitalised / 14 half by medical committee), extensible · balance cap · required documentation · whether it counts toward the rest-week (FR-FRI-12) · direct grant with no accrual (bereavement). **No file in the corpus models more than one sick-pay tier** — every site knows a single percentage, so this is a capability gap rather than a disagreement. | Decision round; §17 statute | [D] |
| FR-PAY-3 | Deductions: SS + current advance + old advances + penalties (day-by-day capable, Golden). SS threshold/base/counter are **open configuration** with statutory shipped defaults and logged overrides — **closed by BR-9a–BR-9e** (س37); the six coded variants of §10 group G become six site configurations, not six rules. | v3 §6.4; decision round | [C]+[D] |
| FR-PAY-4 | Financial scope includes income tax, end-of-service indemnity, company SS share displayed (brackets at design time). **EOS depends on service history, which manual migration does not supply — see FR-MIG-2 (§4.10).** | v3 §6.5 | [C]+[D] |
| FR-PAY-5 | Payment channels: bank (11+ named banks observed; free-text today), cash, exchange-house العلاونة (346/456 in shutdown), **mobile wallet (Orange Money/Zain Cash, phone number as address)** [O — new]. Statuses: موقف (net computed and held — but today the tag stops nothing), موقف للمخالصة, تمت المخالصة, على راتبه (merge into monthly payroll with double-payment prevention — today purely manual rate-blanking). **Closed by FR-PAY-17** (س38, س31). | v3 §6.6; X05 §6.2/§10.2; X07 §2.5 | [C]+[O] |
| **FR-PAY-17** | **Channel and status are separate fields; status must move money; every channel carries its own schema.** (a) **Separation** — today both live in one column (12 bank spellings alongside «موقف للمخالصة» and «تمت المخالصة», with «موقف للمخالصة» also appearing in the IBAN column). Two orthogonal fields, structural not configurable. (b) **«موقف» must actually hold**: the net is computed, **excluded from the payment file**, and parked in a visible suspense balance on the employee's account. Today it is a tag inside the totals — 568.33 JOD sitting in a total that gets disbursed. (c) **Per-channel required fields**: bank ⇒ IBAN + Swift + bank **from a lookup, not free text**; wallet ⇒ provider + phone; **علاونة ⇒ exchange house + recipient reference** (today literally nothing, against 141,220 JOD); cash ⇒ voucher + signature. (d) **Segregation of duties**: whoever applies a hold may not lift it. (e) Channels are extensible by design (§9.3), so the wallet ships as a full channel and any site that does not use it simply disables it — no ratification needed. (f) **Legal-entity dimension** exists in the model from the start and is initialised to a single entity: all evidence is consistent with one («الشركة» is the *client*, the advances ledger is central, no second disburser anywhere), and building the dimension anyway costs nothing while hard-coding one entity would be structural. | v3 §6.6; X05 §6.2/§10.2; X07 §2.5; decision round | [D] |
| FR-PAY-6 | Bank net = **TRUNC to 2 decimals** (cut, not rounded) — confirmed in 7 files. | v3 §6.7; VER inv-3 | [C] |
| FR-PAY-7 | Detailed slip (السلب): basic, Friday ratio, holiday allowance, OT by type, allowances, deductions with both SS shares, net, remaining advances. | v3 §6.8 | [C] |
| FR-PAY-8 | Salary differences (فروقات) as typed settlement categories, positive and negative (−40 clawback observed; recurring patterns: +21.75 = one month's SS refund; +12.083 = one M-day of a 290 salary — April retro). | v3 §6.9; X05 §3.2 | [C] |
| FR-PAY-9 | Close snapshot + **three saved pre-payment versions (audit / post-audit / payment) with a diff function** («أخاف حدا يعدل وما أعرف»). | v3 §6.10 | [C] |
| FR-PAY-10 | Advances: request window → request → review (amount adjustable 50→40) → approval + payment voucher → same-month deduction usually, scheduled installments rarely (`=1000/3`; future months pre-scheduled at Tadamon). Central company-wide ledger tied to vouchers and statement numbers; multiple advances per period (2 in 8 days; up to 3 in shutdown). **Add reconciliation requirements**: ledger vs withheld must balance (shutdown withheld 6,470 above vouchers, self-labeled «سلم لم توزع»); every voucher must carry the employee key (16/206 numberless = permanently un-deductible); remaining-balance computation must exclude future scheduled installments. | v3 §6.11; X05 §10.3; VER §12/§18-9 | [C]+[O→req] |
| FR-PAY-11 | Mid-cycle rate/title change: hours before the effective date at the old rate, after at the new (today: twin rows with a "1" name suffix; the effective day itself was paid at the OLD rate in both dated cases — convention to confirm). | v3 §6.12; VER §12 | [C], edge [O] |
| FR-PAY-12 | Free-date pay cycles beside monthly (shutdown 13 Apr–17 May): per-calendar-month bookkeeping halves united by person into one settlement paid at cycle end; cycle-scoped advance batches. **Closed by FR-PAY-16 / BR-19** (س39). | v3 §6.13; X05 §10; decision round | [C]+[D] |
| **FR-PAY-16** | **Free-date cycle is a first-class entity** with: declared start; **an end date that may be either planned-and-editable or open, closed by decision** (both modes are real per the customer); an opening/closing authority (same role family as the monthly close, §4.7); work packages with their own client + PO (a cycle is **not** scoped to one client — OMCO 866 and AMCO 66 were paid in one settlement); a population; a pay model; an advance batch; one settlement. Attendance recorded outside the declared window raises an alert instead of being absorbed silently. | X05 §10; J1–J2; decision round | [D] |
| **FR-PAY-14** | **Roster-flip compensation allowance**: an optional allowance type triggered by a flip event, **off by default**. Heard once, unconfirmed, in meeting 2; modelled rather than asked, so a "yes" later costs a configuration flag and not a redesign. | Decision round | [D] |
| FR-PAY-13 | Same-person multi-statement months are real (GAS + shutdown; «نقل» transfers): the system must aggregate per person across statements for SS thresholds (observed manual practice) and **prevent double-counting a day across statements** (nothing does today). | X05 §2/§4; VER §12 | [O→req] |

### 4.7 Approval workflow

> **تاريخ القرار:** the per-record subject was replaced by the daily-sheet subject (PD-650); full-chain payroll gating and the remaining routing decisions are recorded in PD-651…PD-660.

| ID | Requirement | Evidence | Conf. |
|---|---|---|---|
| FR-WFL-1 | The approval subject is one signed daily sheet for a department and date. Each department's sheet follows one valid, ordered, dated chain: its own department chain, else its site's, else its client's (PD-720). A more specific chain replaces the inherited one completely; an invalid chain never falls back. The chain starts at a required preparer and ends at a required final station; intermediate stations may be skippable. At a hand-off, the sender chooses one allowed forward destination; other required stations cannot be skipped. The instance pins the chain version and stores the actual route. Roles, dual/rotating approvers, delegation, SLA and escalation are configured as data. | F-2, F-4, F-9; PD-650–PD-653, PD-720 | [D] |
| FR-WFL-2 | The client portal is scoped to the client’s own sheets. At the client station the representative can approve or return the whole sheet with a mandatory reason, see the route and history, and cannot edit attendance. A chain may include a client station or be internal-only; every active department still resolves to a valid chain. | F-6, F-9; PD-651, PD-654, PD-720 | [D] |
| FR-WFL-3 | A station rejection requires a reason and returns the sheet to the immediately preceding active group on its actual path. The preparer cannot reject. Returned internal holders receive temporary, additive edit authority until they send the sheet onward; normal operational edit rights remain in force. External/client stations never edit. Same-user carry-through satisfies consecutive eligible stations with one approval. Changes in flight keep the sheet at its station and show a before/after diff; a meaningful change after completion supersedes that cycle and restarts at the preparer. | F-5–F-7, F-10, F-11; PD-653–PD-655, PD-658 | [D] |
| FR-WFL-4 | Payroll calculations, audit/post-audit runs and previews may run before approval completes. Close, payment-run start and freeze require every attendance sheet in scope to have a current, completed chain; settlement uses only a frozen payment-version run. Billing-run lines, invoice preview and issue also require full-chain completion. No permission or override bypasses the billing gate. Missing or invalid chains block signing and never count as approval. In-system notifications are the workflow channel. | F-1, F-8, F-9, F-12; PD-656–PD-658 | [D] |
| FR-WFL-5 | Post-close edits only by top permission with mandatory reason + full logging. Close is at **department level**. **Owner and timing are configured in the system** (closes س25): the payroll accountant proposes the close and finance/HR approves it, with a target day-of-month that raises an alert, not a lock. The same role family opens and closes a free-date cycle (FR-PAY-16), notifying the project manager who requested it. Approval blockers are listed with their owning sheets and stations. | v3 §7.6–7.7; decision round; PD-656 | [C]+[D] |

### 4.8 Billing & invoicing

| ID | Requirement | Evidence | Conf. |
|---|---|---|---|
| FR-BIL-1 | Same approved attendance → payroll at worker rate AND invoice at sale rate; no double entry. Invoice aggregated by title (no names), classes Regular / OT / OT Holiday, billing titles may differ from internal (Expact Housekeeping), per-client template, prices from the annual commercial contract, hourly and monthly-lump pricing. | v3 §8.1 | [C] |
| FR-BIL-2 | Non-labor invoice lines: materials, consumables, rented tools, machinery (crane, dump truck), scaffolding, refractories — free items priced from the contract. | v3 §8.2 | [C] |
| FR-BIL-3 | Friday ratio and paid unworked holidays billable in principle, per client contract (monthly weekly-rest billed whatever its day; daily-wage none; PH per client recognition). Default-when-silent: undecided (minor, settle at contract setup). | v3 §8.3 | [C] |
| FR-BIL-4 | Paid-but-not-billed («على حساب الشركة»): billable/non-billable flag per record; cost charged to home department or transferred to the benefiting one (permanent worker joining a shutdown: paid, not billed); surfaces in profitability. | v3 §8.4 | [C] |
| FR-BIL-5 | Bulk mobilization (كشف المباشرات) screen: name, national ID, ID/passport, profession+grade, daily rate, start date, readiness, notes («بينزلوا بيلاقوا بصمتهم جاهزة»). 364-row live example incl. effective-dated title changes and «مصري الجنسيه»/«دائم» flags. | v3 §8.5; X05 §10.4 | [C] |
| FR-BIL-6 | **AMCO billing-side model** (a fifth system, hours-only): 3 rows per employee (Regular/OT/OT-Holiday); classification purely calendrical (all Friday hours → OT-Holiday — "Holiday" means *Friday* on the billing side); standard day 10h = 8+2; **OT determined by check-out time** (19:00⇒2h, 20:00⇒3h; night shift 20:00→07:00/08:00 ⇒ 2/3); pipeline = 31 signed daily sheets (client-countersigned, HK/SV job codes, night section, tenth-of-hour partials) → monthly consolidation → invoice. Signed-total vs computed discrepancy (12,484.9 vs 12,485.5, an hh:mm-as-decimal paper defect): invoice basis to confirm (**س61**). | X07 §6; VER §5 | [O] |
| FR-BIL-7 | Profitability report: invoice vs same-workers payroll cost per period (replaces ~a week of manual work at contract renewals). Quarterly reports deferred. | v3 §8.7 | [C] |
| **FR-BIL-9** | **Work package / PO as a first-class dimension on the attendance record.** The shutdown ran 9 work packages carrying the client's own PO numbers («mhd p.o :om106252»), and one settlement spanned **two client entities**. Billing therefore keys on the package, not the cycle, and profitability (FR-BIL-7) becomes available per package. The monthly model has no equivalent dimension today; without it a multi-client cycle cannot be invoiced correctly at all. | X05 §10; J2; decision round | [D] |
| FR-BIL-8 | The parallel flat-rate statements (three families — Maint 2.5/3.125 sale-rate sheet incl. one billed-person absent from payroll; legacy 248/260/280 wage-scale recalcs; JPMC department-rate snapshots 1.129/1.169) must be explainable by the system's billing/versioning model once the customer names them (**س48**). | X05 §8; X07 §2.8; VER §17-4 | [O]/[Q] |

### 4.9 Users, permissions, audit

Eight base roles (Super Admin, project manager, site manager, site supervisor, department head, external client rep, HR, payroll accountant); data scopes; **field-level visibility**; central-or-delegated user administration; sensitive operations (reopen closed month, merges, roster changes, close overrides) gated by top permission with full audit (user, reason, time). All [C], v3 §9.

### 4.10 Migration & data-quality tooling

> **Scope change — historical data will be migrated by hand [D, customer decision 16 Aug].** The customer has ruled that legacy data is entered manually, not imported: *"the old data will be migrated manually — what isn't implemented doesn't concern me; what matters is that the system is flexible."* This has three consequences, and it is important that all three are deliberate rather than discovered after go-live.
>
> **(1) The catalog below served two purposes; only one dies.** It was simultaneously *a list of checks to run against imported data* and *a list of failure modes the new system must make impossible*. Manual entry retires the first purpose. **The second survives intact** — no name-keyed joins, no silent zeros, no filter-blind totals, an unambiguous zero-vs-blank, no live row escaping a total — because those describe the new system's own behaviour, not the import. Read everything below through that lens: as negative requirements, not as an import pipeline.
>
> **(2) Opening balances become a first-class function — FR-MIG-1.** With no import to derive them, the system needs a dedicated **opening-balance entry screen with an as-of date**, covering at minimum: advance balance, leave balances per type, registered insurance salary, and **hire date**. Manual entry for 650+ employees carries its own error rate, so it must be followed by a **reconciliation report** comparing entered totals against control figures the customer supplies (total outstanding advances, total leave liability). Flexibility does not protect against a mistyped balance; a reconciliation report does.
>
> **(3) ⚠ End-of-service cannot be computed without service history — FR-MIG-2.** FR-PAY-4 includes end-of-service indemnity, which under Jordanian practice is calculated on **years of service × last wage**. If service history is not entered, the system cannot produce an EOS figure for any existing employee, and the customer's records run back to roughly 2017. **The minimum that must be keyed in for every current employee is the hire date**; anything richer (salary history) only improves accuracy. This is flagged as a requirement rather than a question because it is not optional — it is the difference between EOS working and silently returning zero.

Explicit validators that surface (not silently inherit) [C, v3 §10; catalog O]: name-keyed joins with real collisions (حسام إبراهيم vs حسام عصمت; the duplicate-name row that corrupted الدوام); headers contradicting formulas (the «ساعات الإجازة الرسمية» column that actually holds rest-day work); inconsistent text dates («19-4--2026»); parallel ID chains; #REF!-dead sources silently zeroed by IFERROR; filtered/SUBTOTAL-amputated totals (three live cases: 8,490.59 / 5,821.50 / 42,368.42 hidden); live rows outside total ranges; stale template blocks used as live sources; zero-vs-blank ambiguity; compound work-type values («التعبئه+الشافطة»); hidden rows/sheets carrying real data; spelling-variant ghost rows; pattern-name collisions across files.

### 4.11 Reporting, UI, non-functional

- Arabic-first RTL; numerals/amounts/hours/IDs LTR mono; site colors and employment-type colors already specified; the monthly employee×day attendance grid is the most-used screen (sticky header, frozen name column, semantic cell tints, manual-adjustment corner mark); touch mode ≥44px for site tablets; visible shortcuts (F2 attendance, F3 employee search). Source: `design-guidelines.md` (Tajwal-specific). [C]
- Flexible report generator replacing Crystal Reports; Excel/PDF export; templates = the **new** forms the customer will supply («انسَ القديم»), not current reports. Per-client statement & invoice templates. [C]
- Deliverables documentation as numbered records/instructions/forms per the customer's quality system (ISO-9001-style). [C]
- A preliminary **screen catalog** is a promised annex (employee definition, contract linking, titles & billing rates, client portal, employee portal, bulk mobilization, punch-processing, settlements, advances, lookups) — fields now, layouts later. Not yet produced. [C-commitment]
- Scale/performance: 650 permanent + 456+ surges; bulk entry first-class. Offline-first for remote sites (Shidiya 4.5h, Attarat 2.25h drive; «ما فيها بث»). Records are potential court evidence: no hard delete, full tracking, long retention (duration deferred, س35). Continuity invariant + dual payroll↔billing reconciliation. In-system notifications (no email dependency). [C]

---

## 5. Business Rules (generalized)

- **BR-1 Classification identity** [C]: basic = MIN(actual, roster); OT = excess on workdays; rest-day work when roster empty; holiday work when PH; **basic+OT+rest+PH = actual** always. The single rule confirmed in every payroll unit.
- **BR-2 Multiplier matrix** [C]: §4.4 table; PH multiplier configurable; daily-wage outside PH marking entirely.
- **BR-3 Premium denominator** [D] (closes س63): the observed split — shifts basic on `salary ÷ المطلوب` while every premium runs on `salary ÷ 248` — is judged an **Excel accident, not a contract**, on three grounds: (a) a premium hour costing *less* than a basic hour is economically incoherent and nobody negotiates it (GAS: PH 1.754 against basic 1.859–2.014); (b) it arises naturally from copying the monthly formula's ÷248 into the premium columns while the basic column kept its own divisor; (c) it **drifts with المطلوب**, so the same worker's premium ratio changes month to month with no contractual event — no contract behaves that way. **Rule: the premium denominator is a parameter defaulting to the same denominator as basic**, so a premium is ≥ basic by construction. **New configuration-time validation:** any setting that yields a premium hourly rate *below* the basic rate is rejected or loudly warned — that inversion must never pass silently again.
- **BR-4 المطلوب derivation** [C]: sum of month's pattern slice; PH excluded; recomputes automatically on any template change (closes the س7 tail).
- **BR-5 Entry-day attribution** [C]: all hours of a midnight-crossing shift → first-entry date, across month ends.
- **BR-5a Midnight/PH classification split** [D]: date stays the entry day; classification splits at midnight when the crossing touches a PH; per-occurrence choice mandatory and logged; continuity invariant unaffected. Full rationale in §4.4.
- **BR-6 Rest-pay entitlement** [C + BR-6a]: paid weekly rest is a **monthly-staff-only** entitlement (confirmed 4× live: shifts / daily / lump-sum receive none); new-hire full first rest allowance; stacking with a worked Friday; PH days leave the qualifying period.
- **BR-6a Derived rest allowance — the unified model** [D] (closes س51): **paid rest hours = (8 × calendar days − month's roster hours) × completion ratio**, where the completion ratio is a configured proration function: **weekly** (Sat–Thu, worked ÷ available — the Cementra practice), **monthly** (worked days ÷ pattern days — Maint's practice implied by its cap), or **none**. Four consequences: (1) the 248 cap becomes **structurally unbreakable**, since the allowance is derived from the gap rather than added to it; (2) the month-boundary Friday contradiction disappears (FR-FRI-10); (3) the two-rest-day 16/÷5 case falls out automatically, because such an employee's gap is simply larger; (4) nobody "fills slots" any more — human generosity beyond the rule survives only as a reasoned, reportable override (BR-16), which turns "what is your unwritten rule?" into "how often did you override the rule, and why?" — a question a report answers.
  - ⚠ **Latent trap this rule removes.** The Maint observation *"filled slot count = the pattern's rest-day count"* is true by coincidence and false as a rule. For a monthly employee on 12h shifts with المطلوب = 168: the rest-day reading gives (31 − 14) × 8 = **136h**, the gap reading gives 248 − 168 = **80h**. Only 80 is right, because 168 + 80 = 248 = full salary; 136 would pay **1.22 salaries**. Maint's staff are all on 8h patterns, so the two readings coincide there — and would diverge silently the first time the heuristic reached a 12h site.
- **BR-7 248-completion is algebra, not a discovered design** [D]: given the confirmed monthly formula `salary ÷ (8 × calendar days) × (basic + rest + holiday)`, setting `basic + rest + holiday = 8 × calendar days` returns exactly the nominal salary. "Completion to 248" is therefore **the algebraic condition for being paid in full**, already stated in v3 §6, and the cap `slots + roster + Eid ≤ 248` literally means *do not pay more than the whole salary*. The verification's "0 violations in 42 rows / 10 exact hits / 7-of-8 at Golden" is not remarkable discipline — it is the footprint of a gap being computed rather than a slot being filled. **No customer ratification needed.**
- **BR-8 Holiday allowance** [C]: 8h/PH-day ×1 for continuous monthly staff; stacks with worked PH ×1.5; forfeited whole on discontinuity; unwritten denial cutoff (س52); no Friday double-dip (violated once at Golden — س52).
- **BR-9 Social security** [C/D]: person-level subscription (one per person — closed س15); registered pot may differ from salary in either direction; 7.5% employee / 14.25% company. **Customer decision (16 Aug): SS and deductions are open configuration and the company is free to set them.** The statutory position below is therefore shipped as **default values with logged overrides**, not as a lock — it costs the customer no flexibility and records that the system was delivered configured to the law.
  - **BR-9a Coverage keys on employment type, not on a threshold** [D, statutory]: daily / hourly / piece workers ⇒ covered at **16 days or more in one calendar month**; anyone on a **monthly salary is covered regardless of days worked**, except the first month, which requires 16+ days. The customer's own `نوع الدوام` field already carries this distinction — the corpus's six threshold variants apply a day-count indiscriminately to every type, which is why they never agreed with each other. Consequence: شفتات and مقطوع are monthly-salaried and thus covered always (our reading, flagged in §17); the ≥8 thresholds at Phosphate/GAS are more generous than the statute (cost, not exposure), while applying any threshold to شهري **under-covers**, which is the direction that generates claims.
  - **BR-9b Day aggregation is architecture, not a parameter** [D]: attendance days are summed **per person across every site, statement and cycle in the calendar month** before any threshold is evaluated. This cannot be configured off. It also resolves the corpus's "five days deducted, six not" puzzle: the five-day man had seven shutdown days that month.
  - **BR-9c** One subscription per person regardless of contract count (س15, closed earlier; zero counter-examples corpus-wide).
  - **BR-9d Statutory wage bounds are effective-dated parameters that change annually** [D]: insured-wage ceiling **3,733 JOD for 2026** (3,668 in 2025, indexed to inflation). The registered pot is validated against the bounds, and divergence from actual pay raises a warning requiring a reason — the corpus holds both directions (عمر السكري 300 of 1,280; معتز 1,000 of 900).
  - **BR-9e Negative net is blocked, never computed** [D]: a deduction may be legally due and still exceed the employee's entitlement. The system halts and routes to a reasoned decision (carry forward / employer absorbs / documented suspension). The question as originally posed — *"a fully absent employee is not deducted, correct?"* — was mis-framed: a monthly employee may remain covered while absent. Separately, **zero must never decide money**: the −59.62 case arose purely because absent cells were typed as zeros rather than left blank, satisfying a COUNT (validation §7-4).
  - Shutdown casuals carrying no SS at all is now computable rather than assumable: they are يوميات, the cycle spanned two calendar months, and the system can finally report **how many of the 456 crossed 16 days in a single month** — a number nobody holds today.
- **BR-10 Leave value** [C mechanics + D rate]: request/approval in-system; cap at balance for **all** types symmetrically (Phosphate caps annual but not sick — an asymmetry, not a policy); types extensible.
  - **BR-10a Balance is held in days, not hours** [D] (closes س50). One leave day = **the roster hours of the day actually taken**, for that employee. The entire four-rule confusion was born of storing leave in hours under inconsistent day-units.
  - **BR-10b Leave pay = that day's roster hours × the employee's own basic hourly rate × the tier percentage** [D]. This single formula reproduces every site: monthly 8h ⇒ `8 × salary/248 = salary/31`; shifts 12h with المطلوب 168 ⇒ `12 × salary/168 = salary/14` (he works 14 days, so one working day); a Golden 16h guard at 256 ⇒ `salary/16`; daily-wage ⇒ hours × rate. It also makes Golden's "leave plugs the salary gap" behaviour (صابرين 160+8=168 ⇒ 500) an automatic correct result instead of a manual patch, because leave hours equal exactly the roster hours that went missing.
  - **The four "rules" were three encodings of one rule** [D]: `÷248 ÷3` with **24h** units ⇒ `24/3 = 8` ⇒ `8 × salary/248 = salary/31` = **a full day**; Golden's full rate with **8h** units ⇒ the same `salary/31`; Phosphate's `÷240` with 8h units ⇒ `salary/30`, which **overpays by 3.3% in a 31-day month** and contradicts the customer's own confirmed "always divide by the actual month's days" — a probable defect. Only Tadamon's `÷2` genuinely differs. Statutorily, sick leave is **14 days at full pay** (half pay exists only in the third tranche, treated outside hospital by medical-committee report), so ÷2 sits below the floor for the first 14 days. **Customer decision: keep each site as it operates today** — Tadamon's profile is configured at half, while the shipped default for any new site remains full pay per statute, with the override logged.
  - Known defects, not rules: Tadamon computes annual leave and then **omits it from gross** (money calculated and dropped); GAS zeroed لؤي's 48 ledger hours by hand (⇒ reasoned override under BR-16); May's simultaneous grant of exactly 48 or 24 sick hours to 20+ workers stays a migration flag.
- **BR-11 Allowance proration** [C]: allowance × (days with basic>0 ÷ pattern days); a worked 6h transition day counts as a full day by the live formula; personal allowances never prorated.
- **BR-12 Advances** [C]: central ledger, voucher-keyed, multi-advance, installments; balance = total − posted repayments (never future-scheduled ones); every voucher must carry the person key.
- **BR-13 Bank truncation** [C]: TRUNC(net, 2), never rounding.
- **BR-14 Pattern scoping** [C/O]: pattern identity = (name, site/department, month). Cross-file joins on bare pattern names are invalid.
- **BR-15 Payroll/billing separation** [C]: one attendance record, two prices (worker rate / sale rate), billable flag, per-record cost-charging choice.
- **BR-16 Manual override doctrine** [O→req]: every exception observed in the files is a hand-typed cell. In the system, any deviation from a computed value must be a **first-class reasoned, logged override** (who/why/when), reproducible in reports (the Kayed rule).
- **BR-17 Special months** [C]: reduced-hours attendance counts as a full day for payroll; billing may bill actual per client recognition; other patterns' policy open (س7).
- **BR-18 «على راتبه» is routing, not rate-blanking** [D]: today the merge is performed by manually wiping the day-rate, so the only guard against double payment is an employee's attention. Instead it becomes a **routing attribute** on the person's cycle-participation record: the amount transfers as a typed settlement line into the target monthly payroll, while the source row stays visible with status "transferred" and a payable of zero. Double payment then becomes **impossible by construction** rather than forbidden by discipline. Combined with BR-19's halves, the April portion routes to April's payroll and the May portion to May's, with no ambiguity.
- **BR-19 Free-date cycle vs. monthly close — separate three things the corpus calls "closing"** [D] (closes س39). The per-calendar-month bookkeeping halves the customer already invented are not an Excel artifact: **they are the mechanism** that reconciles a free-date cycle with a monthly close. Formalised:
  1. **Accounting close** — always per calendar month, per department. The cycle's half for that month closes with the month, as any other input would.
  2. **Settlement and disbursement** — at cycle end, possibly spanning months.
  3. **Thresholds and aggregations** (SS, advances) — on the calendar month, reading the closed halves.
  Therefore **nothing waits**: the monthly close proceeds on schedule and only *payment* waits for the cycle to end. Constraint: once a calendar month is closed, the cycle cannot post hours into it without an authorised reopen; late corrections flow through **فروقات** (FR-PAY-8), which is both their existing practice and the cleaner path.
- **BR-21 Overtime entitlement is a per-contract flag** [D] (closes the rule half of س49). Default `overtime_eligible = true`. If a site genuinely does not pay monthly OT, the flag is switched off and **classification still records the hours** so that billing and compliance can see them, while pay grants nothing. *Our reading of the JPMC case is that it was an error, not a policy — a deliberate rule is implemented once in the column, not by deleting seven individual cells while the file's own continuity check flags the error* — but the design is identical either way, which is why the rule half needed no customer answer. **Consequence: the continuity check becomes a hard block (validation §7-1), not a column.** It was the only witness and nobody was looking at it.
- **BR-22 Eid length is a calendar entry, the denial cutoff is a parameter** [D] (closes the rule half of س52). Public-holiday length is entered per year in the holiday calendar with per-client recognition (FR-FRI-11) — data, not a rule. The unwritten denial cutoff becomes a **minimum-attended-days threshold**, default 0 so the confirmed continuity rule alone governs (attended before the block and ≥1 day after); Cementra's site profile sets it to 3 to reproduce its observed practice of denying the whole 48h at 1–2 attended days.
- **BR-23 Multi-contract rest pay and المطلوب are per contract** [D] (closes س55) — and BR-6a settles it arithmetically rather than by preference. Test it on عتويل's two 248-hour contracts: **per contract** ⇒ `(248 − 248) × ratio = 0` each, which is right, since a person whose contracts fill the month has no rest gap; **per person** ⇒ `(248 − 496)`, a negative allowance, which is meaningless. The derived model limits itself, and it matches the unconfirmed reading from meeting 2. The person-level total remains visible through FR-EMP-16's compliance layer.
- **BR-24 Client roster and employee roster are two objects, and the gap between them is the margin** [D] (closes the rule half of س62). Maint's client declares 24 of 39 workers on 12×2 shifts while payroll computes all of them as monthly 8h + 1.25 OT. **Both are correct and they describe different things**: the client roster is a *coverage commitment* (we will staff this post 12×2), the employee's ديل is an *employment agreement* (you are monthly on 8h). In manpower contracting they will diverge **structurally**, because the client buys coverage while the contractor employs people. So the translation layer (FR-ROS-8) is not a reconciliation but a **mapping with an intentional gap**; both objects are modelled explicitly and a **variance report** exposes where they differ. That report is a profitability instrument, not an audit one: it shows where 12-hour posts are being covered with 8h+OT labour, and at which rates that wins or loses.
- **BR-25 The PH multiplier resolves down to the person** [D] (closes the rule half of س60). Already a parameter (§9.1) and already person-overridable (§9.2); default 1.5. Golden's dormant formula branch paying PH at 1.25 shows the category once existed. Nothing remains to build — only the migration fact of whether any living employee holds that deal.
- **BR-20 Classification requires a roster — even where pay ignores it** [D]. The shutdown engine pays `(rate ÷ 12) × hours` with no classification at all, but BR-1 says an empty roster makes every hour rest-day work — so the one universal rule collapses across 456 rows. Fix: give the cycle a **declared standard day** (12h as observed) so classification still runs and the invariant holds, then let the pay model decline to grant any premium. The gain is not cosmetic: they would see, for the first time, **how many overtime hours they pay at plain rate** — a figure that is invisible today and directly useful in pricing and negotiation.

---

## 6. Workflows and State Transitions

**Attendance approval:** one department/day sheet is signed by the preparer and routed through the chain that governs its department on that date (department, site or client level; PD-720), pinned on the instance. The sender selects one permitted next station; the actual path determines where a rejection returns. A returned internal holder may edit temporarily; a client station is read-only. Full-chain completion gates payroll close/payment progression and billing. Meaningful changes after completion start a new approval cycle at the preparer. [D: F-1…F-12]

**Monthly close (per department):** compute → version 1 (audit) → version 2 (post-audit) → version 3 (payment) with diffs between versions → close snapshot → payment. Post-close: locked; reopen = top permission + reason + audit. Close decision owner/timing: س25 (now also covering who opens and closes a free-date cycle). **Per BR-19, a free-date cycle's half for this calendar month closes with the month like any other input — the monthly close never waits on an open cycle; only disbursement does.** [C/D/Q]

**Advance:** window opens → employee request → review (amount adjustable) → approve → payment voucher (channel recorded) → deduction same month / scheduled installments → balance updates. [C]

**Payment status:** normal → موقف (held; the held amount must actually stop) → release; termination path: موقف للمخالصة → تمت المخالصة (final settlement). «على راتبه»: dues rerouted to primary payroll with guard. Lifecycle authority: س38. [O/Q]

**Employee lifecycle:** field-captured temporary file → approved file → (possible trainee phase — س47) → active (contracts attach/detach with effective dates; title/rate changes effective-dated) → suspension/settlement states → archive (no hard delete). Duplicate merge preserves full history. [C]

**Shutdown cycle:** client request → bulk mobilization (المباشرات; badges pre-provisioned «بيلاقوا بصمتهم جاهزة») → daily statements per work package/PO → per-calendar-month bookkeeping halves → SUMIF-by-person consolidation → single settlement at cycle end → cycle-scoped advance batches → bridge rows (دائم staff) via the «على راتبه» **routing transfer** (BR-18). Cycle bounds, close interlock and casual SS: **closed — FR-PAY-16, BR-19, BR-9a/b**. Each calendar-month half closes with its month; only the settlement waits for cycle end; late corrections flow through فروقات rather than a reopen. [C/O/Q]

**Roster planning:** cycle definitions (length, boundary day, shift-type sequence, handover moment) → monthly slices auto-generated, boundary-day splits included → المطلوب computed, never stored. Monthly-planned sites re-assign people between mirrored patterns at month boundaries (GAS1⇄GAS2 June block); **mid-month flips — including for a single employee — are first-class**, authorised by the project manager, recorded as a dated assignment segment, with the transition day resolved by the configured rule (FR-ROS-3a/3b/3c, FR-ROS-6a/6b). [C/D]

---

## 7. Validation Rules

1. **Continuity invariant** — hard block on violation. [C]
2. **Concurrency** — reject same-person overlapping attendance across sites/contracts. [C] **⚠ Currently unenforceable on the only population it targets** [D]: Cementra records daily hour totals with no times at all, so overlap cannot be evaluated for the very people who hold two contracts. Two consequences — concurrency detection **requires time-stamped attendance**, degrading to a day-sum check on totals-only sites; and getting a device onto Cementra (س64) is therefore a **design dependency**, not an audit nicety, because it gates a rule the customer has already confirmed he wants. **PD-673 R7/R6: on new attendance the check reads segments — a person's effective segments never overlap (a DEFERRABLE exclusion constraint), an overlapping device segment is stored held and opens a `segment_conflict` for review, and there are no open segments: an IN-only or OUT-only punch is evidence plus an incomplete-day exception. The day-sum check is the fallback for legacy rows only.**
3. **Day-hours alerts** — >16h alert (never block); **>24h hard flag**; cross-statement day-sum surveillance (the SUMIF-merge 16h cells). [C/O]
4. **Zero-vs-blank unification** — "absent" must be one representation; a zero cell must never satisfy a COUNT threshold (the −59.62 negative-net case). [O→req]
5. **Identity** — no name-keyed joins anywhere; stable person/contract IDs; spelling variants surfaced at entry (the shutdown ghost rows); duplicate-name entry requires explicit disambiguation. [O→req]
6. **Totals integrity** — aggregates must be filter-proof and range-proof (no live row can escape totals; the row-88 and hidden-rows cases). [O→req]
7. **Payment data completeness** — per-channel required fields (IBAN+Swift for bank; wallet provider+phone for محفظة; the العلاونة coordinates gap); free-text bank names replaced by a bank lookup. [O→req]
8. **Voucher key** — advances/deductions must reference a person ID and voucher; unkeyed vouchers impossible. [O→req]
9. **Cross-statement dedup** — one person-day may be paid once; «نقل» transfers must move, not copy. [O→req]
10. **Threshold parameters** — SS threshold/base/counter must be explicit configuration, never per-row formulas; per-person overrides logged with reason. [O→req]
11. **Roster/attendance mismatch surfacing** — assigned pattern vs client roster vs punches discrepancies queued for review (JPMC rest-day shifts; Tadamon 260-vs-310). [O→req]
12. **Balance caps** — leave pay capped at balance for all leave kinds symmetrically (Phosphate caps annual but not sick). [O→req]
13. **Import filters** — client-device files include other contractors' staff; unknown badges quarantined, not dropped or auto-created. [O] |
14. **Punch-state sanity** — device Check In/Out alternation monitored (1,318 correct vs 14 breaches observed); noise windows configurable. [O]

---

## 8. Error and Exception Handling

- **Reasoned overrides everywhere** (BR-16): sick-pay denial, SS forces, advance skips, personal flat rates, reclassifications — all observed as silent constants today; all become logged decisions with mandatory reason. [O→req]
- **Unpairable punches** → review queue with aging; never silently dropped (~11% of events need repair; one-sided days once produced opposite outcomes for identical states — the علي ابو شوشة case). [O]
- **Broken references fail loudly** — the corpus is full of IFERROR-masked dead lookups (#REF! deductions at JPMC, dead «باقي السلف» everywhere, shifted-row reads at Phosphate/Tadamon where employees read a *neighbor's* data). The system must make silent-zero impossible. [O→req]
- **Negative net** — blocked pending review (SS on zero attendance must not produce −59.62). [O→req]
- **Advance without payroll presence** — an advance holder absent from any pay cycle (السبايله) triggers a recovery workflow. [O→req]
- **Rejected records** — always one worker-day, reasoned, non-blocking for the rest of the sheet. [C]
- **Missing source documents** — mobilization memos lacking dates or missing for a period (118 shutdown workers without April memos) flagged at rate-assignment time. [O]
- **Template drift** — new rows/entities always instantiate from current configuration, never from copied stale rows (three formula generations coexist in single columns today). [O→req]

---

## 9. Configuration and Flexibility Requirements

**This section is the heart of the system.** Every parameter below has ≥2 observed live values; hardcoding any of them reproduces the Excel chaos.

### 9.1 Per site / contract / month parameters (observed value sets)

| Parameter | Observed values |
|---|---|
| Pay model per attendance type | monthly (÷8×calendar); shifts (÷المطلوب, premiums ÷248); daily-wage ×6 variants (§4.6); Tadamon's all-or-prorate («full salary if hours ≥ المطلوب else prorate»); shutdown flat ÷12; lump-sum |
| Daily-wage day divisor | 8, 12, 16 |
| Daily-wage rate source | fixed site rate (14), hardcoded ratio (18/16), personal hourly column, salary÷27, rate÷12, personal flat day-rates (20/11h) |
| OT rule | ×1.25 on ÷248; flat 1 JD/h; same-rate (no premium); manual JD amounts; ×1.5 personal deals; **dropped entirely for monthly staff at JPMC (س49)** |
| Rest-day / PH multipliers | 1.5/1.5 monthly; 1.25/1.5 shifts; 1/— daily; 1.25-PH dormant variant (س60); PH definition configurable |
| Rest-pay proration (BR-6a) | weekly (Sat–Thu, worked ÷ available) · monthly (worked ÷ pattern days) · none. *Replaces the old "Friday model" row: the quantity is now derived, only the proration varies.* |
| Leave counts toward the rest week (FR-FRI-12) | per **(scope × leave type)**; shipped: annual ✓, sick ✓, bereavement ✓, unpaid ✗ |
| Eid lump | 48h @1×; none; via-Friday-channel vs via-PH-branch |
| Leave pay (BR-10a/b) | tier-percentage table per leave type, open length (shipped 14 full / 14 full / 14 half); balance in **days**; day value = that day's roster hours. *The old ÷3 / ÷2 / ÷240 / ÷248 and 8h-vs-24h rows are gone — they were encodings, not parameters.* |
| Leave type attributes (FR-PAY-15) | accrual · carry-over & expiry (annual yes / sick no) · cap · documentation · direct grant |
| SS threshold / base / counter | statutory defaults per BR-9a (16 days for daily/hourly/piece; monthly-salaried always) with logged overrides; base 290 / full salary / manual pot; counter 30-day vs 31-day ranges. **Day aggregation across statements is not a parameter (BR-9b).** |
| SS wage bounds (BR-9d) | effective-dated, annually indexed; ceiling 3,733 JOD for 2026 |
| Shift handover moment (FR-ROS-3a) | per shift type; inside the window ⇒ boundary-day split (12:00 in a 06:00–18:00 window ⇒ 6+6); on the edge ⇒ whole transfer |
| Transition-day rule on a flip (FR-ROS-6b) | paid double shift · enforced rest · split by handover moment (default) |
| Free-date cycle end (FR-PAY-16) | planned-and-editable **or** open, closed by decision |
| Midnight/PH crossing (BR-5a) | site default + mandatory per-occurrence choice, logged |
| Allowance proration denominator | pattern days (13/12/21/25/26/27/31) |
| Rounding / truncation | TRUNC(net,2) for money as observed; attendance uses exact punch-derived integer seconds by default. Rounding, if needed, is an explicit customer/site/profile policy under FR-ATT-14 (OD-6 / PD-697). |
| Payment channels | bank / cash / علاونة / محفظة (+ per-channel data schema) |
| Approval chain | Dated ordered chains set per client (the default), per site or per department; the most specific valid one governs each department-day and replaces the inherited one completely; required/skippable stations, one selected next destination, dual/rotating approvers; every active department needs a valid chain (PD-720) |
| Special months | per-month hour adjustments per pattern; payroll vs billing faces per client |
| Billing | sale rates per title/grade from annual contract; billing titles mapping; holiday/Friday recognition per client; billable defaults |
| Qualifying-day threshold | any-hours (formula practice) vs judgment (manual practice) — configurable value |
| Grace periods | 0.5–1h discretionary (PM), distinct first-day-back grace — bounds to be written (س2) |

### 9.2 Per-employee overrides (all observed live)

Registered insurance pot (may exceed salary), SS enrollment flag and threshold override, personal roster patterns, personal flat rates and deals, personal fixed allowances, fingerprint exemption, channel + coordinates, leave balances/credits, «على راتبه» routing, suspension states.

### 9.3 Extensibility points

New clients/sites/departments (dated), new patterns and shift types, new leave types (bereavement precedent), new settlement categories, new payment channels and statuses, new approval stations, new allowance types, new billing line-item types, new holiday calendars (two-level recognition), new report templates — **all without code change**. Rules-engine posture: parameters resolved by scope chain (system → client → contract → site/department → month → person → record), everything effective-dated, every resolution auditable. When a rule is "left to configuration" (qualifying day, OT base for allowances, PH multiplier), the configuration decision itself must be loggable and reportable, because each is a deferred business decision (§15).

### 9.4 Rule-engine architecture (decided 16 Aug 2026) [D]

**Scope of the mandate.** The customer's directive is explicit: *the thirteen files are live examples of how these particular clients work, not the universe of cases. The company must be able to author its own rules per site and department, including situations this corpus never contained.* That raises the flexibility bar above "cover the observed variance" to "cover the plausible variance". Everything below serves that, plus its inverse — a configuration surface that no one can operate correctly is its own failure mode.

**The failure to design against is not only rigidity.** The previous vendor failed on rigidity (see FR-ROS-3b). The opposite failure is more common in payroll systems: configuration becomes a programming language, no one inside the company can set up a new site without the vendor, and wrong rules produce silently wrong pay. Today the company hand-types constants over formulas; an unbounded condition builder is the *same* failure mode with wider reach.

**Three layers, deliberately different in kind.** The customer proposed an Azure-DevOps-style query builder (conditions, AND/OR, tags). That model is exactly right for one layer and unsafe for the other two, because an ADO query is a **selector** — it answers "which items match?" and returns a *set*. Payroll must also *resolve* and *compute*.

| Layer | Mechanism | Query-builder model? |
|---|---|---|
| **1 — Targeting** | Conditions + AND/OR + **tags**, over a **published, closed attribute set** (site, department, contract type, attendance type, title, grade, nationality, tag, date range). Output is a set of employees/records — identical in kind to an ADO query. | **Yes, as proposed** |
| **2 — Resolution** | Each rule carries an explicit **priority / specificity**; the resolver returns exactly one. Plus a **completeness check at configuration time** that proves every case has exactly one rule of each kind and rejects both gaps and overlaps *before* payroll runs. | No — precedence ladder |
| **3 — Computation** | **Parameterised templates**, never free formulas: choose a pay model from an enumerated list, then fill its named parameters. | No — templates |

Rationale for layer 2: AND/OR carries no notion of precedence, so two matching rules (PH ×1.5 vs. a category's ×1.25) yield non-determinism — and non-determinism in payroll means pay that changes between runs for no visible reason. Rationale for layer 3: verification proved "daily-wage" has **six** implementations, not unlimited ones — the space is small and enumerable, so a `(day divisor, rate source, OT rule)` template covers all six and their successors while staying testable; whereas `salary ÷ (8 × calendar days) × (basic + rest + holiday)` cannot be expressed in AND/OR at all.

**Tags are adopted as a first-class concept.** The corpus is full of categories the entity model cannot hold, currently living as free text inside name and bank columns: «يوجد بصمه», «دائم», fingerprint-exempt, «على راتبه», the 1.25-PH category (س60), «مصري الجنسيه». These become tags that rules can target.

**Four guardrails, none of which cost flexibility:**

1. **Every parameter ships with a value.** "Not a fixed rule" never means "empty field" — an empty parameter resolving to zero is precisely the −59.62 disease. Where a statute exists it supplies the shipped value (BR-9a, BR-10b), overridable at any scope with the override logged; this preserves the customer's freedom while recording that the system was delivered configured to the law.
2. **Rules are versioned and effective-dated; never edited in place.** Recomputing May 2026 in 2027 must use May's rules. In-place editing silently rewrites history — the customer's stated fear («أخاف حدا يعدل وما أعرف»).
3. **Dry run before activation.** Apply the new rule version to the last closed month and show the **per-employee money difference** before it is committed. This is what turns configuration from a gamble into a decision.
4. **Site profiles.** Phosphate, Maint, Golden and the shutdown become four ready-made profiles. A new site is configured by picking the nearest and adjusting, not by filling forty fields from blank.

**"Why this number" is mandatory, not a nicety.** For any computed amount: the chain of parameters that produced it and the scope each was inherited from (system → client → site → month → person), plus which rule matched and why. A forty-parameter engine without this is neither operable nor auditable.

**Compliance-flavoured parameters.** Statutory items (SS rates, wage ceiling, the 16-day rule, coverage by type, leave tiers) are configurable per the customer's decision, but are marked as statutory, default to the legal value, and record every override with its author and reason, surfaced in a periodic exceptions report. Per-person overrides remain legitimate — genuinely covered elsewhere, exempt by decision — but as reasoned records, not as a blank field someone fills.

---

## 10. Excel-Derived Cases

Case IDs are stable references for acceptance tests. Sources: file (sheet). All verified cell-exactly unless noted.

### Group A — Identity & contracts

| ID | Case | Behavior it proves | Source |
|---|---|---|---|
| A1 | Hussam Al-Zoghby = 82308 internally = TB121 on Attarat device; BioTime IDs 8–68 ≠ job numbers | four parallel ID chains ⇒ mapping table | Maint, FILO, Transaction |
| A2 | Atwil (عتويل علي سالم): two rows via name+"1", rates 1.25+2.25; **rates swap between May and July; source sheet says 2.25/2.25** | multi-contract person; rate-authority conflict (س53) | Cementra Other 5&7 |
| A3 | Zaid Al-Mashaqbeh: monthly in packing + daily in الشافطة, in two files simultaneously | mixed types per person; cross-file presence | Cementra 5 |
| A4 | Cementra July: 4 «M» persons in the source sheet absent from this payroll (paid elsewhere), allowance computed locally | cross-site assignment; billed-here-paid-there | Cementra Other 7 (7_2026) |
| A5 | سامي العموش duplicated **without** the "1" suffix: second row invisible to totals AND الدوام reads the wrong man's hours | name-keyed joins break; live row outside totals | Cementra 5 r88 |
| A6 | Shutdown ghost rows: 4 spelling-variant duplicates (452 true vs 456 rows); 11 hand-merged spelling pairs in the advances aggregation | identity hygiene at bulk scale | Shutdown |
| A7 | Trainees سامر/علاء فواز: «تدريب التعبئة», normal monthly hourly rate, cash, no SS/allowances/ref numbers; gone by July | trainee treatment (س47) | Cementra 5 |
| A8 | Effective-dated title changes in memos («فني سقايل من 29-4»); twin rows split cleanly (0 overlapping days) but effective day paid at OLD rate; one memo undated → never split; one title reverts | rate-change mechanics + edge cases | Shutdown المباشرات/DATA |
| A9 | نورالدين احمد (r418): hand rate 20 vs DATA=40=memo=13 peers ⇒ −313.33 | override vs all sources (س59) | Shutdown |
| A10 | Tadamon hire dates inside name strings; «يوجد بصمه» annotations | structured hire dates; per-person source assignment | Tadamon SITE |

### Group B — Rosters & patterns

| ID | Case | Behavior | Source |
|---|---|---|---|
| B1 | Same code, different meanings: M=200 (GAS) / 168 (Cementra/Maint); K=8×31 / 12×27 (Golden) | pattern scoping by site | X05 roster tables |
| B2 | **KK = 31d/248h in May vs 26d/208h in July** — same site & people | pattern scoping by month | Cementra Other 5 vs 7 |
| B3 | Phosphate yearly roster (403 days): A/B crews 7-on/7-off 12h mirrored; **every 6h day = a block-boundary Sunday**; fixed-morning A1/B1 all ~58 boundary Sundays; flipping A3/A4/B3/B4 alternate cycles; fixed-evening A2/B2 never; المطلوب varies per pattern per month (A1: 168–204) | the س6 transition-day mechanics, fully decoded | Phosphate Roster |
| B4 | Personal patterns: «KK/ناجح» and «F/طاعي» named after individuals; Sabreen's personal roster at Golden; عودة الذنيبات (blasting expert) BB=10h×21 custom | individual rosters | Phosphate, Golden, Tadamon |
| B5 | GAS June block: ابراهيم ابو قديري GAS1→GAS2 between months | month-boundary pattern re-assignment | GAS rows 91–105 |
| B6 | Maint client roster D/N/OFF + "12*2"/"6*1" translated to MHD1–19; **client declares 24/39 on shifts, payroll computes all as monthly** | translation layer is a policy (س62) | Maint MP sheet |
| B7 | Golden Eid days = plain rest (no PH) vs Maint/Cementra PH-marked — same holiday, different conventions | PH-marking inconsistency; migration hazard | Golden vs Maint 5 |
| B8 | JPMC M1 = Fri+Sat off (176h); M2–M5 = single non-Friday rest days (216h); K = no rest at all (248h) | rest-day diversity | JPMC helper |
| B9 | 16h shifts real: Golden S1/S2 guards (256/240h) paid full salary at pattern completion | 16h shifts + shift completion | Golden |

### Group C — Attendance & punches

| ID | Case | Behavior | Source |
|---|---|---|---|
| C1 | 798 Check-In vs 762 Check-Out; 172 unpaired; 49 same-state duplicates ≤3min; 13 in/out pairs ≤5min | cleaning engine parameters | Transaction |
| C2 | TEJ465: in 16:51 out 16:52, device totals 00:00 | one-minute noise pair | FILO |
| C3 | 260 midnight-crossing pairs; 9 cross July→August (ناجح 31-07 17:44 → 01-08 06:00) credited to 31 July | entry-day rule, machine-validated | Transaction |
| C4 | FILO: 212/213 rows one-sided (night shift split across day rows), total blank | re-pairing across day boundary | FILO |
| C5 | الزغول & البياري: ~24h continuous punch loops; statement credits flat 18h/day (unexplained) | device pathology + unnamed crediting rule | Transaction/Phosphate |
| C6 | علي ابو شوشة: In-no-Out credited 12h on day 1, credited 0 on day 30 — same state, opposite outcomes | inconsistent manual repair ⇒ needs rules | Transaction/Phosphate |
| C7 | 11h22m→11.5 but 5h40m→6 in one statement | no single rounding rule explains both cells; OD-6 sets no rounding by default and leaves explicit customer/site/profile policy available | Transaction vs Phosphate |
| C8 | Tadamon: 33/36 rows zero punches; grid is a normalized template; 2 employees claimed 26 days vs 14 punched (369.23 unbacked); SITE vs SALARY differ in 16/36; pattern T 260 vs 310 between sheets | attendance truth hierarchy (س57) | Tadamon + Transaction |
| C9 | FILO includes other contractors (Tejwal Housekeeping, TOPKEY, BMD…) via client department strings | import filtering + billing bucket | FILO |
| C10 | AMCO: OT = f(check-out time) (19:00⇒2, 20:00⇒3; night 20:00→07/08⇒2/3); tenth-of-hour partial days (6.3=15:30 defect) | billing-side OT rule; paper notation hazard | AMCO PDF/xlsx |

### Group D — Classification & OT

| ID | Case | Behavior | Source |
|---|---|---|---|
| D1 | Ahmad Akram (Shidiya daily K): 336h → 240 basic + 96 OT; pay (240÷8)×14 + 96×1 = 516; SS 21.75 → net 494.25 | daily-wage flat-dinar OT model | v3 appendix; JPMC unit |
| D2 | 8+8=16h double-shift days (Atwil 248+248, النجار 496h) produce **zero OT** — each contract judged against its own roster | multi-contract OT semantics (never customer-confirmed) | Cementra Other |
| D3 | JPMC July: all 7 monthly rows' OT link deleted ⇒ 385.5 OT hours (~1,185 JOD) unpaid; قصي's rest hours manually reclassified to 1.25 | policy-or-error (س49); continuity flag was the only witness | JPMC |
| D4 | احمد غنيمه: AV = (20/11) × all hours — personal flat day-rate inside a standard site | per-person pay deal | JPMC r31 |
| D5 | طه حسن & عبد العظيم (Type T): OT/rest hand-changed to ×1.5 flat | personal multiplier deals | Phosphate |
| D6 | GAS shifts: basic 1.859–2.014/h vs OT/rest 1.462, PH 1.754 — premium hour cheaper than basic | two-denominator effect (س63) | GAS |
| D7 | Phosphate «يوميات» branch textually identical to shifts | a dead branch ⇒ type semantics are per-site | Phosphate |

### Group E — Friday ratio & holidays

| ID | Case | Behavior | Source |
|---|---|---|---|
| E1 | Waleed (monthly 600): 207.75h+ratios → 599 — live-verified at meeting 2 | monthly formula golden case | D6 |
| E2 | Hussam Al-Zoghby: 48h Eid lump + 14 Eid hours ×1.5 + weekly ratios 37.333 | allowance-and-work stacking | Maint; v3 appendix |
| E3 | Hussam II: broke off pre-Eid ⇒ allowance 0 (ratios 13.33) | discontinuity forfeits | Maint |
| E4 | Awni (2000, MHD19): 16h/week ÷5 (3-day week = 9.6); didn't return post-Eid ⇒ 0; «تمت المخالصة» in bank column | two-rest-day model + return condition + status-in-wrong-column | Maint |
| E5 | Cementra stepped formula: 6⇒8, 5⇒6.66, 4⇒5.33, 3⇒4, else 0; windows Sat–Thu; F2 (Friday 1 May) manual from April's week; F6 (Eid Friday) empty | the only computed Friday sheet; week definition; cross-month Friday; no-double-dip | Cementra 5 |
| E6 | Golden: 6 people granted full 8 for the Eid-emptied week (impossible to complete); السعادنة granted 8 with zero attended days; net +93.51 vs rule | manual generosity; qualifying-day chaos | Golden |
| E7 | Golden Friday-29-inside-Eid paid twice (48h lump + F5) — 64h/8 people | double-dip violation (س52) | Golden |
| E8 | عصمت (Cementra): sick-covered week stepped down to F3=4 — leave NOT counted; صابرين (Golden): leave-covered day preserved full 8 | the س10 contradiction, pinned to cells | Cementra/Golden 5 |
| E9 | Maint: slot count = pattern rest-day count (37/42); cap slots+roster+eid ≤ 248 never violated, 10 exact hits | rest-day-allowance model + 248 design (س51) | Maint |
| E10 | Absentee's مطلوب 168→160 around the Eid block | PH/absence interaction | AMCO 5 (D6) |
| E11 | Cementra denied the whole 48h lump at 1–2 attended days (no proration) | unwritten denial cutoff (س52) | Cementra 5 |
| E12 | GAS: no Eid lump at all — **rule-conformant** (site has zero monthly staff) | resolved internally; lump is monthly-only | GAS; adjudication |

### Group F — Leave

| ID | Case | Behavior | Source |
|---|---|---|---|
| F1 | Maint: 4×144 sick hours paid 109.68 (÷3 @248, 24h-units) — ÷3 = exactly one day's salary per leave day under 24h encoding | the ÷3 identity | Maint; VER |
| F2 | Phosphate: sick/annual at **full** rate ÷240; annual capped at balance, sick NOT; «تم إضافة 24 بدل وفاه» bereavement credit | full-rate site; cap asymmetry; leave-type extensibility | Phosphate |
| F3 | Tadamon: sick ÷2; annual computed but **excluded from gross** | third rate + latent bug (س50) | Tadamon |
| F4 | Golden: leave at full rate, 8h units, balance grids (96/112h = 12/14 days); leave hours plug salary gaps exactly (صابرين 160+8=168→500) | leave-as-filler design | Golden |
| F5 | GAS: لؤي's 48 ledger hours manually zeroed in payroll — sick pay denied by hand | silent denial ⇒ must become reasoned override | GAS |
| F6 | May anomaly: 20+ workers granted exactly 48 or 24 sick hours at once | unexplained mass grant (migration flag) | central Sick ledger |

### Group G — Social security (س37 corpus)

| ID | Case | Behavior | Source |
|---|---|---|---|
| G1 | Thresholds as coded: GAS >8 (live) with >16/≥16 template rows in the same column; Cementra ≥16; Maint >15; JPMC >16; Phosphate ≥8; Tadamon ≥14 AND ≥8 in one column; Golden ≥16/≥12/≥8 per row | no single rule exists | all files |
| G2 | صالح البزايعه deducted at 5 GAS days (has 7 shutdown days same month); يوسف at 7 (2 April shutdown days) | cross-statement day aggregation, manual | GAS+Shutdown |
| G3 | قصي الخوالده: 16 days, unenrolled ⇒ 0; 12–13 Egyptian daily workers never enrolled; نديم charged 45 at 14 days (below threshold, matches external list) | enrollment-list-over-formula | Cementra/JPMC |
| G4 | مجدي صبح: 0 worked hours typed as zeros ⇒ COUNT≥8 satisfied ⇒ SS 59.62 ⇒ **net −59.62**; identically-absent عبد العظيم (blank cells) pays 0 | zero-vs-blank decides money | Phosphate |
| G5 | Registered pots ≠ salary in both directions: Hussam 600-of-1000; عمر السكري 300-of-1280; معتز 1000-of-900; Golden = full salary; Cementra = fixed 290 | person-level pot | Maint/Tadamon/Golden |
| G6 | Insurance charged once per person across duplicate contract rows (both Cementra months, zero counter-examples corpus-wide) | **closed س15**: one subscription per person | Cementra 5&7; VER |
| G7 | Shutdown: no SS at all across 456 rows | casual-labor SS policy (س39) | Shutdown |
| G8 | Golden/Phosphate day counters exclude day 31 (F:AI) beside 31-day counters — divergent in 22/40 rows | counter-range parameter | Phosphate/Golden |

### Group H — Advances

| ID | Case | Behavior | Source |
|---|---|---|---|
| H1 | Abu Qdairi: GAS May payroll (bank) + 65 shutdown hours (cash) in one month — two payouts, two channels, linked only by ref number | cross-cycle person aggregation | GAS+Shutdown |
| H2 | ابراهيم السبايله: two advances in 8 days (2 vouchers), **no earnings row anywhere** | multi-advance + recovery risk | Shutdown |
| H3 | Ledger 19,280 (517 vouchers) vs withheld 25,750; −6,470 hand-labeled «سلم لم توزع» | reconciliation requirement | Shutdown |
| H4 | 16/206 vouchers without employee numbers (780 JOD) — permanently un-deductible | voucher key validation | central سلف |
| H5 | GAS: advance formula deleted from exactly the 4 vouchered rows (200 not deducted) | policy-by-deletion (س58 area) | GAS |
| H6 | Tadamon: future installments pre-scheduled and wrongly subtracted from "remaining" (2,650 mirage); Phosphate yearly ledger with carry-over, `=1000/3` installments — matches SALARY ✓ | installment model + balance rule | Tadamon/Phosphate |
| H7 | Cementra: one documented advance manually cancelled (−100 for سعيد جمعة) | reasoned-override case | Cementra 5 |

### Group I — Channels & statuses

| ID | Case | Behavior | Source |
|---|---|---|---|
| I1 | Shutdown channel split: علاونة 346 / نقدي 105 / على راتبه 4 / موقف 1 | channel set + statuses at scale | Shutdown |
| I2 | «على راتبه» implemented by blanking the rate: hours kept, gross 0, money surfaces in Maint payroll (the billed-vs-paid seam for خالد عيد/محمود اسحاق) | merge mechanics + guard requirement | Shutdown/Maint |
| I3 | «موقف» (عمر ابو هويدي): net 568.33 computed, tagged — but sits inside totals; nothing stops it | suspension must actually hold funds | Shutdown |
| I4 | JPMC wallet rows: اورنج مني/زين كاش in the English-name column, phone in the IBAN column | محفظة channel + schema requirements | JPMC |
| I5 | Maint bank column holds 12 bank spellings + «موقف للمخالصة» + «تمت المخالصة»; «موقف للمخالصة» also in the IBAN column | status/channel separation | Maint |
| I6 | علاونة statement carries zero payment coordinates (141,220 JOD) | channel data completeness | Shutdown |
| I7 | Whole-site channel flip May (all cash) → July (all bank) at Cementra Other | channel volatility | Cementra Other |

### Group J — Shutdown cycle

| ID | Case | Behavior | Source |
|---|---|---|---|
| J1 | One cycle 13 Apr–17 May: 32 source statements × per-month halves → SUMIF-by-name consolidation → 456 rows, one settlement (74,850.5h; net 165,604.21) | free-date cycle mechanics | Shutdown |
| J2 | 9 work packages with client PO numbers («mhd p.o :om106252»); two client entities in one payout (OMCO 866 / AMCO 66) | package/PO dimension; «الشركة»=client | Shutdown DATA |
| J3 | Pay = (rate÷12)×hours, no classification at all; 24 zero-hour onboarded rows; rate personal not occupational (17 deviants) | shutdown engine simplicity + personal rates | Shutdown |
| J4 | فارس الخطيب etc.: يومية typed 4 in May halves vs 40 in consolidation (silent correction or overpay) | source-vs-consolidation authority | Shutdown |
| J5 | DATA two price layers: AO (occupation rates) 187,127 vs AZ (ordinary worker pricing) 102,627 — identical hours, Δ84,500, 0/909 rows equal | the payroll-vs-billing two-layer phenomenon (س48) | Shutdown |
| J6 | 69 «دائم» permanent staff inside the shutdown; their days feed home-file SS thresholds manually | permanent-staff bridging | Shutdown/GAS |

### Group K — Billing & parallel sheets

| ID | Case | Behavior | Source |
|---|---|---|---|
| K1 | Maint Sheet1: same 43 workers/refs, flat 2.50 (Helper) / 3.125 (Technician), no deductions; 5 billed≠paid hour gaps; **ايهاب البايض billed but not on payroll** | family (أ): sale-rate statement | Maint |
| K2 | GAS/Cementra Sheet1: flat 1.000/1.048/1.129 = salary scales 248/260/280 on ÷248; nets differ from payroll in ~all rows | family (ب): legacy wage-scale recalc | GAS/Cementra 5 |
| K3 | JPMC Sheet1/Sheet1(2): dept rates 1.129 (الشيديه)/1.169 (القشاط); cosmetic 12h-vs-11h dailies over identical totals; AG/AH series not derivable from SALARY; partially different ref chain | family (ج): unknown producer | JPMC |
| K4 | AMCO xlsx = consolidation of 31 signed daily sheets; totals reconcile day-by-day; signed monthly total wrong by 0.6h (hh:mm-as-decimal) | billing evidence chain + invoice basis (س61) | AMCO |
| K5 | عبدالعال سالم works SV on the supervisor's 5 OFF days — not represented in the consolidation | SV substitution billing (س61) | AMCO PDF |
| K6 | «على حساب الشركة» folder: 2/7/10/8-hour entries paid, not billed | billable flag origin | D6/س27 |

### Group L — Data quality & overrides (migration validators)

| ID | Case | Behavior | Source |
|---|---|---|---|
| L1 | Column headers lie: «ساعات الاجازة الرسمية» holds rest-day work; JPMC vs Phosphate bind the same two headers to opposite hour classes; Golden renamed them correctly | header ≠ semantics | X05 §9; X07 §11-4 |
| L2 | Filtered totals: JPMC shows 5,404.22 (real 13,894.82); Tadamon 12,812 (real 18,633.50, bank block claims 0.00 for 10 bank rows); shutdown DATA hides 42,368.42 | which number was paid? (س56) | VER |
| L3 | Phosphate/Tadamon shifted-row references: employees read neighbors' allowance/leave/advance rows (10 and 112 instances) — latent because sources are empty | position-based linking hazard | VER §3/§4 |
| L4 | Stale blocks used live: GAS insurance constants copied from a mirrored-shift June block; Maint from an old month (300 = 15% of 2000 for a below-threshold man); JPMC bottom remittance block stale with wallet data | template rot as data source | VER §9/§11 |
| L5 | Golden day-31 excluded from SS counters; day-31 header labeled "2026-05-01" | off-by-one date bugs | Golden |
| L6 | «حسن غريب المطري»: zero attendance, gross hand-typed 274.78, bank | fully manual payment row (unexplained) | Golden |
| L7 | Kayed: manual Friday values outside the rule | human corrective override → logged override | Maint (D7) |
| L8 | Broken text dates («19-4--2026»), 2026-07-24 voucher inside an April/May ledger, compound work types («التعبئه+الشافطة»), NBSP-polluted Swift codes, «قصي ابو رياش» (a person) inside a job-type column | parser tolerance + validators | X05 §9 |
| L9 | Maint deduction «24» read as 24h ⇒ hand-converted to 12.90 = one day of 400 | deduction units ambiguity | Maint |
| L10 | Maint unexplained external anchors BO89=28,599.65 / BQ94=27,527.55 (residuals −1,166.48/−94.38) | unexplained reconciliation inputs | Maint |

---

## 11. Verification Findings

**Method.** 12 units (6 May, 6 July), one per customer file: each script rebuilds the entire statement from raw inputs only and compares **cell-by-cell at 1e-9 — no tolerance**. Every deviation from a column's dominant formula (manual constant, deleted cell, special formula) is enumerated, not swallowed. All 12 units reached **zero unexplained differences** (135,000+ cells total). Sabotage tests (deliberate XML-level corruption of raw inputs in copies) confirmed each verifier actually detects errors through the full chain (e.g., 808 cells from 8 mutations at Cementra-main); three July sabotage scripts (cementra, jpmc, phosphate) were run but not archived.

**What is proven vs not.** Perfect internal reproduction proves the files compute what was typed — **not that what was typed happened**. Evidence ladder: Phosphate July is machine-backed (99.6% of 1,054 attendance cells match punch-derived days); AMCO is a faithful transcription of signed paper (the paper's own total is wrong by 0.6h); Tadamon's grid is a generated template (33/36 rows have zero punches; 369.23 JOD rests on machine-untraceable days); Cementra and JPMC have no source evidence at all. FILO night-split ingestion has **no verification script yet** (file arrived 15 Aug, outside the July scope).

**Invariants confirmed across the corpus:** (1) the daily classification identity — 10×; (2) non-monthly staff get no Friday ratio — 4× live; (3) bank net = TRUNC(,2) — 7 files; (4) the 248-completion design — twice via two different mechanisms.

**The exception ledgers are the business-rule gold:** ~200 hand-override cells inventoried with rule-value and delta. Consolidated money-at-stake highlights: JPMC 1,185 unpaid OT; Maint 2,832.64 Eid double-leg + 355.40 over-withheld; Golden 786.96 silently-deleted OT/rest (with the continuity tripwire deleted on exactly those rows) + 142.74 Friday-in-Eid double; shutdown −313.33 underpay (r418) + 6,470 unvouchered withholding + 42,368 filter-hidden; Cementra 217.50 SS skipped + 2,586 OT hours paid flat; GAS 43.50 wrongful SS + 200 undeducted advances + 347.00 denominator loss; Tadamon 1,243.50 paid on zero-recorded attendance.

**Caution for reuse:** the verification scripts reproduce the files bug-for-bug (broken self-checks, filtered totals). They are evidence extractors, **not** reference implementations of payroll rules.

---

## 12. Confirmed Requirements (safe to implement now)

The [C] set in §4 in full; headline list:

1. Entity model: client→contract→site→department (dated); person + multi-contract; rates on contracts; ID mapping table; merge; grades with effective dates.
2. Four attendance types incl. lump-sum semantics.
3. Pattern registry scoped (site/department, month); المطلوب auto-derived, PH-excluded; yearly generator for Phosphate; forward-only roster edits with re-approval of touched days; special months with payroll/billing dual face.
4. Six attendance entry methods; BioTime + client-device ingestion; re-pairing engine; declared cleaning + permissioned correction (no silent fixes); entry-day rule; 4-key record binding; OT-with-document; 16h alert-not-block; daily/weekly cadence; source flag (آلي/يدوي/مقترح/مرحّل — restored).
5. Classification engine + continuity invariant + multiplier matrix (with configurable PH definition).
6. Friday ratio framework (monthly-only, Sat–Thu week, adaptive denominator, new-hire exception, stacking, two-rest-day case, no-double-dip) and holiday allowance with stacking/forfeiture.
7. Payroll: four base formulas; parameterized daily-wage; allowance taxonomy with proration; leave balances/cycle/caps; deduction structure; income tax + EOS + company-SS display; channels {bank, cash, علاونة, محفظة} with statuses; TRUNC(,2); typed settlements ± values; snapshot + 3 versions with diff; advances cycle with central ledger; mid-cycle rate change; free-date cycles.
8. Workflow: one dated chain per signed daily sheet, resolved department → site → client (PD-720); selected forward routing and actual-path returns; mandatory rejection reasons; temporary additive edit authority for returned internal stations; client read-only actions; same-user carry-through; change detection and restart; full-chain payroll and billing gates; department-level close and post-close lockdown.
9. Billing: dual pricing from one record; aggregated invoices; billable flag + cost transfer; non-labor lines; per-client templates/recognition; bulk mobilization screen; signed daily sheet generation; profitability.
10. Roles/permissions/field-level visibility/audit; employee portal; Arabic RTL UI per design-guidelines; report generator (new templates); migration validators; offline-first; no-hard-delete evidence handling; performance at 650+456 scale.
11. **From the manual-migration ruling [D]:** opening-balance entry as a first-class function with an as-of date and a post-entry reconciliation report (FR-MIG-1); hire date as the mandatory minimum history so end-of-service can be computed at all (FR-MIG-2); and §4.10's catalog re-read as negative requirements on the new system rather than as an import pipeline.
12. **From the 16 Aug decision round, second pass [D]:** punch→contract resolution chain (FR-EMP-15) and dual per-contract / per-person-day classification (FR-EMP-16); no trainee entity (FR-EMP-14); special-month adjustment in any month, either direction, with independent payroll and billing faces (FR-ROS-5a); preserve exact punch seconds and do not round by default (OD-6 / PD-697 supersedes the earlier “round only at pay time” wording in FR-ATT-14); grace separated from discretion (FR-ATT-14); >16h alert on the person's cross-contract day total (FR-ATT-9); channel separated from status, holds that actually hold, per-channel schemas, legal-entity dimension (FR-PAY-17); OT eligibility as a contract flag with the continuity check promoted to a hard block (BR-21); Eid length as calendar data with a parameterised denial cutoff (BR-22); multi-contract rest pay per contract (BR-23); client roster and employee roster as two objects with a variance report (BR-24); PH multiplier resolving to the person (BR-25); premium denominator defaulting to the basic denominator plus an inversion check (BR-3).
13. **From the first pass [D]:** the generalized cycle generator with a configurable handover moment (FR-ROS-3a); المطلوب never stored (FR-ROS-3b); dated per-employee pattern segments supporting single-employee mid-month flips (FR-ROS-3c); flip authority = project manager with a configured transition-day rule (FR-ROS-6a/6b); the midnight/PH classification split with a mandatory logged per-occurrence choice (BR-5a); the derived rest allowance replacing both Friday models (BR-6a); leave held in days with a per-type tier table (BR-10a/b, FR-PAY-15); SS coverage keyed on employment type with cross-statement day aggregation and blocked negative nets (BR-9a–e); the free-date cycle entity and the three-way separation of close / settlement / aggregation (FR-PAY-16, BR-19); «على راتبه» as routing rather than rate-blanking (BR-18); classification always running even where pay ignores it (BR-20); work package / PO as a billing dimension (FR-BIL-9); and the three-layer rule engine with its four guardrails (§9.4).

## 13. Inferred Requirements (need customer sign-off; safe as working assumptions)

- **IR-1 (س15 closure, STRONG):** SS is one subscription per person — person-level pot, charged once monthly regardless of contract count. (v3 §1.12 structure + uniform practice both months + zero counter-examples; residual — cross-statement day aggregation for the threshold — now closed as **BR-9b**, architecture rather than parameter.)
- **IR-2:** Qualifying week = Saturday–Thursday (formula-observed; noted, not re-asked).
- ~~**IR-3:** Month-boundary Friday from the previous month's week.~~ **Withdrawn** — BR-6a removes the surface on which the question existed (FR-FRI-10).
- ~~**IR-4:** 248-completion as intended design.~~ **Promoted to confirmed** — BR-7 shows it is algebra implied by the customer's own confirmed formula, needing no ratification.
- **IR-5:** Insurance eligibility as an explicit per-person list with parameterized threshold + logged overrides (the only model that reproduces the files) — now framed by BR-9a–e: type-keyed coverage with statutory defaults, the per-person list surviving as reasoned overrides.
- ~~**IR-6:** Multi-contract same-day hours produce no OT while each contract stays within its own roster.~~ **Superseded by FR-EMP-16** — retained as the *pay* treatment, but no longer accepted as the whole answer: the person-day layer is computed alongside it precisely because the statute measures overtime on the worker.
- **IR-7:** Maint Sheet1 = client-billing statement (family أ of س48); GAS/Cementra Sheet1 = legacy wage-scale recalcs (family ب).
- **IR-8:** The «نقل» routing (secondary-department hours merged into main payroll vs paid locally) is a per-case decision the system must model as an explicit transfer transaction.
- ~~**IR-9:** thresholds judged per person across files — aggregation rule to confirm in س37.~~ **Promoted to confirmed** — BR-9b makes cross-statement aggregation architecture rather than a parameter.
- **IR-10:** Trainee = ordinary contract with a training title and no benefits until confirmation (س47 one-liner pending).

## 14. Open Questions

Authoritative list = `left-questions.md` (rev. 16 Aug 2026, post-decision-round): **one question.**

**The customer's manual-migration ruling closed the rest.** Seven of the eight remaining questions existed only to migrate historical data correctly — which figure was disbursed, which rate was authoritative, which attendance sheet was real, what the correct opening balances were. With legacy data keyed in by hand, whoever enters it decides, and the contradictions in the old files stop being ours to resolve: **س53 · س56 · س57 · س58 · س59 · س60 · س61 all drop.** The request for fingerprint exports drops with them — it existed to verify history — leaving only a deployment-planning item: whether Cementra gets a device or stays on manual entry, which FR-ATT-13 already supports either way.

**The one that survives, reframed and widened.** س48 alone is not about historical numbers but about a **function we may be missing**: one of the parallel sheets beside the payroll tabs may be a document they still produce (the JPMC family's hours derive from no source we can identify). Since it is now the only question, the useful form is broader and points at the present rather than the past:

> **Is there any statement, report or document you produce regularly today — for yourselves or for a client — that did not appear in the thirteen files you sent us?**

Cheap to ask, expensive to miss: **a missing parameter is a setting; a missing function is a rebuild.**

**Six financial findings are recorded, not asked.** We surfaced them and they need no answer from us; what the customer does about them is their affair, but the record must show they were raised: JPMC's 1,185 JOD of unpaid overtime across seven monthly employees · Golden's Friday-inside-Eid paid twice (64 hours, eight people) · 456 shutdown workers with no social security at all · registered insurance salaries diverging from actual pay in both directions · Tadamon's annual-leave allowance computed then dropped from gross · Phosphate's ÷240 leave denominator overpaying ~3.3% in 31-day months.

---

*Historical note — the shape of the earlier list, retained so the reduction is auditable:*

**The governing rule of the second pass**, set by the customer: *any question we have found the answer to but merely wanted confirmed counts as answered — do not keep it as a question.* Applied honestly, this eliminated the entire "confirm our default" category, because every one of those is a parameter the company can change itself at no cost.

**Closed across both passes (20):** س1 · س2 · س6 · س7 · س10 · س25 · س31 · س37 · س38 · س39 · س47 · س50 · س51 · س54 · س55 · س62 · س63, plus the rule halves of س49 · س52 · س60. Each is now a rule in §4/§5 with its reasoning recorded inline, so the closure can be audited instead of trusted. **س47 and س55 vanished entirely** — the first because every observed trainee peculiarity turned out to be explained by other confirmed rules, the second because BR-6a answers it arithmetically.

**Reclassified:** **س64** is no longer a question but a **delivery request that has become a design dependency** — the product name is settled (the exports say BioTime), while the missing fingerprint coverage for Cementra gates the concurrency validation the customer already confirmed (§7-2).

**What remains — every item is about the past, not about the system:**

| Questions (facts only they hold) | |
|---|---|
| س48 | What are the three parallel-statement families and who produces their numbers? *(the only one that could still reveal a missing function)* |
| س53 | عتويل's rate: 2.25 in the source sheet or 1.25 in payroll? |
| س56 | Which of the contradicting totals was actually disbursed, in each of the three files? |
| س57 | Which source governs Tadamon's attendance, and what does «يوجد بصمه» mean operationally? |
| س58 | The 6,470 gap and the correct opening advance balances |
| س59 | Shutdown rate conflicts (نورالدين; the 17→20 raises; daily rate 4 vs 40) |
| س60 | Does any current employee actually hold the 1.25-PH deal? |
| س61 | AMCO's invoice basis, and the SV-substitution rate |

**Decisions only they can take** (money and legal exposure on closed periods): JPMC's 1,185 JOD unpaid OT · Golden's Friday-inside-Eid double payment · the shutdown SS exposure across 456 workers · registered insurance pots diverging from actual pay · Tadamon's annual-leave allowance computed and dropped from gross · Phosphate's ÷240 leave denominator.

**Consequence for the customer letter.** It is no longer a questionnaire at all: one forward-looking question, six findings reported for the record, and a standing list of deliverables still awaited. **The design is fully unblocked.**

**Parked (tracked here so they don't fall off the radar):** س35 retention duration; quarterly reports; June 2026 files + Attarat/Phosphate months 5–6 regulars (promised, not delivered); screen-catalog annex; new report templates; BioLab/BioTime credentials; Abu Ghazi Civil Status API track; warehousing module meeting. **Second-tier design-time decisions** (settle during configuration, no customer letter needed now): qualifying-day value; allowances-in-OT-base; billing default when a contract is silent; cash rounding to denominations; allowance cap >100%; holiday-calendar administration; portal language for foreign client reps; exempt-list ownership; invoice numbering/tax/currency; migration depth & parallel-run.

## 15. Contradictions / Risks / Ambiguities

**Resolved in the decision round (kept visible so the resolution is traceable, not so it is re-argued):**

| Was | Now |
|---|---|
| SS thresholds/bases/counters — six variants (س37) | Six **site configurations**, not six rules. Coverage keys on employment type (BR-9a); statutory defaults, logged overrides. |
| Leave pay — ÷3 vs ÷2 vs full, @248 vs @240, 8h vs 24h (س50) | **Three of the four were one rule in three encodings** (BR-10a/b). Only Tadamon's ÷2 differed; kept as configured per customer decision. |
| Friday model — weekly ratio vs rest-day allowance + 248 cap (س51) | **One concept, two prorations** — superseded by the derived allowance (BR-6a). |
| Leave vs week count — Golden preserves, Cementra/Maint reduce (س10) | A parameter on **(scope × leave type)**; the real boundary is paid vs unpaid leave (FR-FRI-12). |
| Month-boundary Friday — Attarat computes, Golden drops (IR-3) | **Dissolved**; BR-6a counts no weeks across the boundary. |

| Client roster 12×2 vs payroll monthly at Maint (س62) | **Both correct, describing different objects** — coverage commitment vs employment agreement; the gap is the margin and is now reported (BR-24). |
| Shift premium denominator (س63) | Judged an Excel accident; premium denominator defaults to the basic one, with an inversion check (BR-3). |
| Multi-contract OT semantics (IR-6/س55) | Pay per contract, **plus** a person-day compliance layer, because the statute measures overtime on the worker (FR-EMP-16). |

**Unresolved contradictions (both sides documented; do not silently pick):**

1. Eid — marked PH (Maint/Cementra) vs plain-rest (Golden); double-pay legs; Friday-inside-Eid paid twice at Golden vs v3's no-double-dip (س52 migration half).
2. عتويل's rates — source vs payroll vs month-swap (س53).
3. Tadamon attendance — SITE vs SALARY vs fingerprint; pattern T 260 vs 310 (س57).
4. Shutdown DATA two price layers Δ84,500; consolidation silently "fixing" rate-4 (س48/س59).
5. JPMC monthly OT dropped vs its own continuity column — the money half of س49 (the rule is settled by BR-21).
6. Filtered/partial totals vs real sums in three files — which was paid (س56).
7. Header names bound to opposite hour classes across files (L1).
8. v1.0 FRI-005 reversed by v3 §5.6 — never implement from v1 (documented reversal).

**Risks:**
- **The v2 docs and the written customer answers are not in the repo** — four v3 rules (employee portal, mid-month rate change, tax/EOS scope, suggested-fill) have v3 itself as their only evidence trail.
- **The Fathom auto-summary of meeting 2 contains two design-breaking errors** (rates-at-title-level inverted; OCR misquoted) — never design from it.
- Three sites (Cementra, JPMC/Shadeeh, AMCO housekeeping) have **no machine attendance evidence at all**; Tadamon's is template-generated — migration and go-live baselines must not assume file truth (س56/س57/س64).
- Roster flip (س6) killed the previous vendor. Mechanics are now decoded **and** the design is safe to freeze (FR-ROS-3a/3b/3c) — but note *why* the previous vendor failed: not the 6-hour days, but storing المطلوب as a number when a single Phosphate pattern ranges 168–204 across one year. Any regression toward a stored required-hours field reopens the same wound.
- ~200 manual-override cells constitute live money decisions with no audit trail; migration must import them as flagged overrides, not facts.
- The silent failure modes catalog (§7 items 4–6, L2–L5) is a negative-requirements list: the new system must make each observed failure **impossible**, not merely unlikely.
- Every "configurable" answer (qualifying day, OT base, PH multiplier, rest-pay proration) is a deferred business decision that WILL return during configuration — schedule them.
- **The flexibility mandate carries its own risk.** Broadening the target from "cover the observed variance" to "cover the plausible variance" (§9.4) raises the odds of the opposite failure: a configuration surface no one at Tajwal can operate without us. The four guardrails in §9.4 — shipped defaults, versioned effective-dated rules, dry-run diffs, site profiles — are not polish; drop any of them and unbounded configuration becomes a faster route to the same silently-wrong pay the Excel corpus produces today.
- **Manual migration trades one risk for another.** It removes the import-corruption risk that §4.10 was built for, and replaces it with hand-keying error across 650+ employees' opening balances. The mitigation moves accordingly: from validators-on-import to **FR-MIG-1's reconciliation report against customer-supplied control totals**. Without that report there is no check at all — and unlike a bad import, a mistyped opening balance leaves no trace to diff against.
- **Pre-go-live history will not exist in the system.** Any report spanning the boundary — profitability comparisons, year-over-year, service-based entitlements — will only work forward from cutover. End-of-service is the sharp edge (FR-MIG-2); the rest should be stated to the customer before they ask a system that has no 2017 data to report on 2017.
- **The statutory readings in §17 are secondary sources, not the law text.** BR-9a's treatment of شفتات and مقطوع as monthly-salaried is our inference and is not something we found stated explicitly; confirm with the customer's SSC account manager or counsel before it is coded.
- June files absent ⇒ cross-month continuity (balances, advances, «نقل») unverified.
- Untracked v1-era gaps beyond the 16 new questions (documented in `analysis/docs-analysis.md` §B.4) — notably invoice tax/numbering and profitability dimensions — surface them at design reviews.

## 16. Traceability

| Requirement area | Customer doc | Excel evidence | Verification unit |
|---|---|---|---|
| Employee/contracts/IDs (§4.1) | v3 §1 | Atwil, Zaid, name+"1" rows, FILO badges, المباشرات | 05/cementra-other, 07/cementra, 05/shutdown |
| Rosters/patterns (§4.2) | v3 §2 | pattern helper blocks all files; Phosphate yearly Roster; Maint MP | 07/phosphate, 05/maint |
| Attendance (§4.3) | v3 §3; v1.0 ATT-002 | Transaction_July, FILO, Tadamon SITE | 07/transaction-fingerprint |
| Classification (§4.4) | v3 §4 | الدوام sheets (identical engine ×10) | all payroll units |
| Friday/holidays (§4.5) | v3 §5 | Friday sheets; Cementra formula; Maint slots; Golden lumps | 05/cementra-main, 05/maint, 05/golden |
| Payroll (§4.6) | v3 §6 | SALARY sheets; سلف ledgers; channels columns | all units |
| Workflow (§4.7) | v3 §7; D6 | — (no workflow artifacts in files) | — |
| Billing (§4.8) | v3 §8 | AMCO xlsx+PDF; Maint Sheet1; JPMC Sheet1; shutdown DATA-AZ | 07/amco-housekeeping, 05/maint |
| Permissions (§4.9) | v3 §9 | — | — |
| Migration (§4.10) | v3 §10 | data-quality catalog (Group L) | all units' exception ledgers |
| UI/NFR (§4.11) | v3 §10; design-guidelines.md | — | — |

Primary sources index: `docs/second-meeting/وثيقة المتطلبات — نسخة العميل v3.md` (authoritative customer doc) · `docs/left-questions.md` (open questions) · `docs/first-meeting/*` (history; superseded — see §15 risk on v1) · `docs/second-meeting/تحليل *.md` (meeting/file analyses — high-value context not in v3) · `docs/files-sent-from-them/*` (13 evidence files) · `verification-scripts/05|07/*` (12 verification units: script, sabotage test, run report, manifest each) · `design-guidelines.md` (UI).

Cell-level evidence behind this document: **`analysis/`** — five findings files (docs, month-5 Excel, month-7 Excel + fingerprint, verification synthesis, question adjudication) with per-claim file/sheet/cell references, plus the forensic scripts. See `analysis/README.md`.

---

## 17. Statutory References (added in 1.1)

Two of the closed questions turned on Jordanian law rather than company policy. The findings below are the basis for the shipped defaults in BR-9 and BR-10; they are **secondary sources — official press statements and law-firm summaries, not the statute text** — and must be confirmed with the customer's SSC account manager or legal counsel before being coded.

**Social security (BR-9).**

- Coverage conditions: a registered or licensed establishment, a wage, work under the establishment's direction and supervision, and a regular employment relationship.
- **Daily / hourly / piece workers:** covered at **16 days or more in one calendar month**.
- **Monthly-salaried workers:** covered **regardless of the number of days worked**, except the first month, which requires 16+ days.
- Insured-wage ceiling: **3,733 JOD for 2026** (3,668 in 2025), indexed to inflation and revised annually. The floor tracks the statutory minimum wage and needs separate confirmation.
- Employee share 7.5%, employer share 14.25% — matching the corpus.
- *Our inference, not found stated:* شفتات and مقطوع are monthly-salaried and therefore covered regardless of days. Flagged in §15.

**Leave (BR-10, FR-PAY-15).**

- **Sick leave: 14 days per year at full pay** on an approved medical report; extendable by 14 further days at **full** pay if hospitalised, or 14 at **half** pay if treated outside hospital on an approved medical committee's report. Half pay therefore exists only in the third tranche — Tadamon's blanket ÷2 sits below the floor for the first 14 days.
- **Sick leave does not carry over**; it lapses with the contract year. The corpus keeps an opening sick balance as if it were annual leave.
- Annual leave: 14 days per year (already [C] from the customer).

Sources consulted 16 Aug 2026:

- [«الضمان» توضّح شروط شمول العامل بالضمان الاجتماعي — Petra (Jordan News Agency)](https://petra.gov.jo/Include/InnerPage.jsp?ID=2250665&lang=ar&name=archived_news)
- [الضمان: رفع الحد الأعلى للأجر الخاضع للاقتطاع في 2026](https://shaabjo.com/news/14/05/2026/342463/)
- [الضمان: العامل المؤمن عليه يتحمل 7.5% من أجره الشهري فقط — Petra](https://www.petra.gov.jo/Include/InnerPage.jsp?ID=73657&lang=ar&name=news)
- [دليل الإجازات المرضية في الأردن 2026 — Orient Law Firm](https://orient-lawfirm.com/ar/%D8%A7%D9%84%D8%A7%D8%AC%D8%A7%D8%B2%D8%A7%D8%AA-%D8%A7%D9%84%D9%85%D8%B1%D8%B6%D9%8A%D8%A9-%D9%81%D9%8A-%D8%A7%D9%84%D8%A7%D8%B1%D8%AF%D9%86/)
- [الإجازة المرضية في قانون العمل الأردني (المادة 65) — حماة الحق للمحاماة](https://jordan-lawyer.com/2022/02/16/sick-leave-in-the-jordanian-labor-law/)
