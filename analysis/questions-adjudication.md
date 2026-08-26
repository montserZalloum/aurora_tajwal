# Adjudication of the 13 Open Questions (left-questions.md) Against All Available Evidence

Adjudicator pass, 2026-08-16. Inputs: the four exhaustive findings files in this directory
(`docs-analysis.md` [DOCS], `excel-05-analysis.md` [X05], `excel-07-analysis.md` [X07],
`verification-analysis.md` [VER]), the authoritative question file
`/Users/montaser/projects/corex-customers/tajwal/docs/left-questions.md` (13 questions, 15 Aug 2026),
plus **new targeted primary-source checks** run for this adjudication (script:
`scratchpad/adjudication_checks.py` + two follow-up snippets; all against
`/Users/montaser/projects/corex-customers/tajwal/docs/files-sent-from-them/*.xlsx`).

**Bar applied:** a question is closed only if the evidence makes an answer safe to design against
*without* customer confirmation — i.e., DECISIVE (explicit statement / exhaustive uncontradicted
pattern) or STRONG (uniform pattern across independent sources, no counter-example, and the
customer-approved v3 doc structurally implies the same). Authority/policy questions ("who decides",
"what is the official rule") are kept open on principle and only *refined*. The team that wrote
left-questions.md had already seen these same files, so a question is closed only on evidence they
demonstrably lacked (the July forensics, the 12 verification units, and this pass's new checks all
post-date left-questions.md).

**Confidence tags:** CONFIRMED / OBSERVED / INFERRED / OPEN (as defined in the four source files).

---

## Verdict summary

| # | Question | Verdict | Confidence |
|---|---|---|---|
| س1 ★ | Midnight/PH-night exception | **OPEN** — refined (probe found no live instance; entry-day base rule machine-validated 99.6%) | — |
| س6 ★ | Roster flip | **OPEN** — heavily refined (transition-day mechanics + المطلوب effect now OBSERVED for Phosphate; who-decides/ad-hoc/mid-month remain) | — |
| س10 ★ | Approved leave vs Friday ratio | **OPEN** — refined with NEW contradictory live practice found this pass (Golden preserves, Cementra/Maint reduce) | — |
| س15 ★ | SS for multi-contract employees | **ANSWERED: one subscription per person** | STRONG |
| س37 ★ | SS attendance-day threshold | **OPEN** — refined into a confirm/choose question with the complete 8-file threshold table | — |
| س39 ★ | Shutdown cross-month cycle | **OPEN** — mechanics fully extracted; boundary determinant + SS interlock remain | — |
| س2 | Rounding & grace | **OPEN** — converted from "reveal your rule" to "choose a rule" (proof: no consistent rule exists) | — |
| س7 | Special months, other patterns | **OPEN** — refined (المطلوب auto-re-derivation tail is answered mechanically) | — |
| س25 | Close decision owner/timing | **OPEN** — unchanged (zero bearing evidence in any file) | — |
| س31 | Disbursing legal entity | **OPEN** — refined (all evidence consistent with a single entity; wallet channel adds a sub-question) | — |
| س38 | Payment channels | **OPEN** — refined (observed channel set now complete incl. NEW «محفظة»; lifecycle/authority remain) | — |
| س47 | Trainees | **OPEN** — refined into a one-line confirm (observed treatment documented; confounded by absence) | — |
| س48 | Parallel flat statement | **OPEN** — refined (it is THREE artifact families, not one) | — |

Net result: **1 of 13 closed (س15, STRONG)**; 12 remain open, all with materially sharper wording.
This is the expected outcome: 9 of the 13 are authority/policy questions by construction.

---

## س1 ★ — The midnight exception (استثناء منتصف الليل)

**Question:** the entry-day rule is fixed; the customer mentioned cases where the computation is
manually redone so post-midnight hours take the new day's treatment. When exactly? Is it the
PH-eve night case (New Year's)? Wanted as a written rule.

### Evidence collected

| Source | Finding | Ref |
|---|---|---|
| DOCS | v3 §3.4: entry-day rule CONFIRMED; "exception agreed for public-holiday nights; final wording pending (س1)"; meeting transcript garbled at the decisive sentence | DOCS §A.3, §C.1 س1 |
| VER | Entry-day rule machine-validated: attributing midnight-crossing shifts to the entry date reproduces Phosphate July attendance **99.6% (1,050/1,054 cells)**; 9 shifts crossing 31 Jul → 1 Aug all credited to 31 Jul. **No PH day exists in July**, so the exception is untested by any script | VER §6, §16 |
| X07 | BioTime export window deliberately includes 1 Aug to capture month-crossing night shifts — operationally the entry-day rule governs even across month end | X07 §7.2 |
| **NEW CHECK A (this pass)** | May HAS PH days (25–30). Probed the PH-eve boundary night 24→25 May in `GAS_Salary_5_2026.xlsx` SALARY rows 28–44 (GAS1 roster: 12h on 22–24, PH 25–30). Result: **no midnight-split signature.** GAS1 crew day-25 cells are full or near-full holiday shifts (انس المعيش 12; يوسف ذهيبات 12; صفوان 12; حمزه الحجايا 10.62), i.e., genuine PH-day attendance classified Over-ph, not post-midnight tails. The one small value (ابراهيم ابو قديري d24=11.8, d25=3.47) does not decompose as a clean midnight split of any 12h shift (11.8+3.47=15.27h) — it reads as a short voluntary holiday attendance | `adjudication_checks.py` CHECK A output |

### Adjudication — OPEN

The base rule is now the single best-validated rule in the corpus (99.6% machine reproduction).
The *exception* has **zero live instances anywhere in the delivered data**: July has no PH days;
May's PH-adjacent night boundary shows ordinary holiday attendance, not splitting. The exception
exists only as a garbled meeting statement. Only the customer can state the trigger and the split
rule; the data can neither confirm nor refute it. OPEN — but the question can now demand a named
example, and can state that our own probe found none.

### Refined wording (Arabic)

> **س1 ★ استثناء منتصف الليل.** قاعدة «يوم الدخول» مثبتة وتحققنا منها آلياً على بصمة تموز (مطابقة 99.6% مع كشف الفوسفات، وشفتات ليلة 31 تموز نُسبت كلها ليوم 31). بحثنا عن الاستثناء في ليالي عطلة أيار (ليلة 24→25) فلم نجد أثراً للتقسيم — خلايا يوم العطلة عندكم حضور فعلي كامل لا ذيول ما بعد منتصف الليل. فبقي السؤال كما هو: متى بالضبط تُعاد الحسبة يدوياً؟ هل هي حصراً ليلة الدخول قبل عطلة رسمية (كرأس السنة) فتأخذ الساعات الواقعة بعد منتصف الليل مضاعف العطلة وتبقى البقية على يوم الدخول؟ ونطلب مثالاً حقيقياً واحداً (اسم وتاريخ وساعات) من ملفاتكم طُبّق فيه.

---

## س6 ★ — Roster flip (قلب الروستر)

**Question:** the previous-vendor killer. Who decides the flip and when? How is the transition day
recorded? What happens to the swapped rest day? Does المطلوب change? Does the 6-hour day count as a
full work day for the Friday ratio and allowance proration? A real computed example was promised.

### Evidence collected

| Source | Finding | Ref |
|---|---|---|
| X07 | **The transition-day mechanics are now fully decoded** from Phosphate's machine-readable yearly Roster sheet (403 dated columns, 2026-01-01 → 2027-02-07, 8 crew patterns A1–A4/B1–B4, 7-on/7-off 12h mirrored): every 6h day falls on a **block-boundary Sunday**; fixed-morning (A1/B1) carry 6h on **all ~58** boundary Sundays; flipping patterns (A3/A4/B3/B4) only on **alternate flip cycles** (28–30/yr); fixed-evening (A2/B2) **never**. | X07 §3.1–3.2 |
| X07 | **المطلوب changes: OBSERVED, mechanically automatic.** المطلوب = SUM of the month's template row (`SALARY!AL = VLOOKUP(..., 33)`), so it varies per pattern per month: A1 = 168 (Jan/Feb/Jun/Jul/Dec), 174 (Nov), 186 (Aug), 192 (Apr/Sep), 198 (Mar/May), 204 (Oct); B1 mirrors. July slice matches the SALARY helper exactly | X07 §1.2, §3.2 |
| X07/X05 | Allowance proration formula counts **any day with Basic > 0 as a full day** (`COUNTIF(basic-block,">0")/type-days × D`) → a worked 6h day counts as a full day for proration *by formula* (Phosphate's own البدلات uses hand-picked COUNT ranges and was 0 in July — untested there) | X07 §2.2, X05 §0.2 |
| VER | Friday-ratio half of the sub-question is **moot for the Phosphate crews**: "non-monthly gets no Friday ratio" is confirmed 4× live, and every 6h day in the yearly plan sits inside shift patterns (A/B crews = شفتات). A 6h day could only touch the ratio if a *monthly* employee ever receives one — no instance exists in the data | VER §13 invariant 2; X07 §1.3 |
| X05 | Evidence of inter-month flip handling for individuals: GAS SALARY rows 91–105 hold the **June roster-assignment block** — same crew with changed codes (e.g., ابراهيم ابو قديري GAS1→GAS2) → monthly-planned sites re-assign the person to the mirrored pattern between months | X05 §2 |
| VER | Contradiction feeding the flip question: Maint's client roster declares **24 of 39 workers on `12*2` shifts** (and 15 on `6*1`) while the payroll computes **all 42 as monthly 8h** with excess as OT ×1.25 — the client-roster→internal-pattern translation is itself a policy nobody has stated | VER §11 |
| DOCS | Meeting: flip "appears via roster edit"; an uncertain transcript reading of a **compensation bonus** for the flipped worker; the promised real example never delivered; v3 §2.6 fixes prospectivity (edits apply forward only) | DOCS §C.1 س6, §C.2-10 |

### Adjudication — OPEN (but the question shrinks by half)

Three of the original five sub-questions are now answered at data level for the annual-planned case:
- *How is the transition day recorded?* — as a literal 6h cell in the monthly template slice (OBSERVED).
- *Does المطلوب change?* — yes, automatically; it is the sum of the slice (OBSERVED, decisive within the files).
- *Does the 6h day count as a full day in allowance proration?* — by the live formula, yes (any day with Basic>0) (OBSERVED); and the Friday-ratio half is moot while 6h days exist only in shift patterns.

What no file can answer (authority + ad-hoc case): who decides a flip at the monthly-planned sites,
how a **mid-month individual flip** is recorded (the June block shows only month-boundary
re-assignment), what happens to the swapped rest day inside a month, whether the rumored
compensation bonus exists, and why fixed-morning carries the 6h day while fixed-evening never does
(the physical shift-handover logic). The promised real example is still owed. OPEN.

### Refined wording (Arabic)

> **س6 ★ قلب الروستر.** فككنا روستر الفوسفات السنوي (403 أيام): كل أيام الست ساعات تقع أحدَ حدودِ البلوكات؛ الصباحي الثابت (A1/B1) يحملها في كل أحدٍ حدودي (~58 في السنة)، والمتقلب (A3/A4/B3/B4) في دورات متناوبة، والمسائي الثابت (A2/B2) لا يحملها أبداً؛ و«المطلوب» يتغيّر تلقائياً مع شريحة الشهر (A1 بين 168 و204)، ومعادلة تقسيط البدلات عندكم تعدّ يوم الست ساعات يومَ عملٍ كاملاً (كل يوم فيه دوام > 0). بقي ما لا تظهره الملفات: (1) لماذا يحمل الصباحي نصفَ الشفت على يوم الحد والمسائي لا — وهل هذا منطق تسليم الورديات نعتمده قاعدةً للمولّد؟ (2) في المواقع الشهرية، من يقرّر القلب، وكيف يُسجّل لموظف واحد **منتصف** الشهر (رأينا فقط إعادة إسناد بين الشهور: GAS1→GAS2 في بلوك حزيران)؟ وماذا يحدث ليوم الراحة المتبادل؟ (3) هل توجد مكافأة تعويض للقلب (وردت في الاجتماع بقراءة غير مؤكدة)؟ وما زلنا ننتظر المثال الحقيقي المحسوب الموعود.

---

## س10 ★ — Approved leave and the Friday ratio

**Question:** does an approved annual/sick leave day count within the week's six days (full Friday),
or does the ratio drop as if absent?

### Evidence collected

| Source | Finding | Ref |
|---|---|---|
| DOCS | OPEN after meeting 2; only the PH effect was settled (v3 §5.3/§5.12) | DOCS §C.1 س10 |
| VER | Golden slot values are manual and net **+93.51 more generous** than the stepped rule; Maint slots are manual under the 248 cap with discretionary distribution — practice, not rule | VER §10, §11 |
| **NEW CHECK B (this pass)** | **Cementra May (the only formula-computed Friday sheet): sick leave did NOT preserve the ratio.** عصمت عبدالرحمن المشاقبه (SALARY row 60, type M, 72 sick hours = 3 days at the 24h encoding, paid 28.06): absent days include the consecutive block **4,5,6 May**; his Friday F3 (week window days 2–7) = **4** — the stepped value for 3 attended days — with **no manual override**; F4=6.66 (missed day 14), F5=6.66 (missed day 20). Full-attendance colleague الملوح shows 8s. The formula counts recorded hours only; nobody restored the sick week | CHECK B output |
| **NEW CHECK C (this pass)** | **Maint May (manual slots): same direction.** All 4 live sick rows step down where they were absent: الداوديه (48h sick) slots 8/8/5.333/4 matching 4 and 3 attended days in the affected windows; سليم ذياب (48h) 5.33/5.333 only; بهاء الزغبي and ابو عليا match the **adaptive-denominator scale** (available-days shrink where MHD rest days fall inside the window; e.g. 4-of-5 → 6.666) — no forgiveness pattern attributable to the sick day | CHECK C output |
| **NEW CHECK D (this pass)** | **Golden May: the OPPOSITE practice, now pinned to the day.** صابرين السودة missed exactly one workday — **day 2 May** — and her 8 annual-leave hours sit exactly on day 2 in the Annual grid (`Annual` row 4, day-2 column = 8). Her Friday F2 (the week containing day 2) = **full 8**, where the stepped rule for 5-of-6 attendance says 6.66. The leave-covered day preserved the full ratio | CHECK D + follow-up output |
| X05/VER | Golden's leave-as-filler design (top-up to exactly the contractual salary / 248) is the systemic context for the Golden practice | X05 §5; VER §10 |

### Adjudication — OPEN (the customer must arbitrate their own two practices)

This pass produced the strongest evidence yet — and it is **contradictory by site**:
- Cementra (formula, 1 live case) and Maint (manual, 4 live cases): leave-covered absence **reduces** the ratio.
- Golden (manual, 1 precisely-pinned case): an annual-leave-covered day **preserves** the full ratio (consistent with Golden's 248-completion design).

A rule cannot be extracted; the sites disagree. The question stands, but it can now be posed as a
binary arbitration over named, verifiable cases from the customer's own files — much easier to
answer than the abstract original. (Note: at Cementra the sick *days* are INFERRED to be 4–6 May —
the sick ledger is hour-only; the 3-consecutive-day absence block is the natural reading. At Golden
the leave day is OBSERVED exactly.)

### Refined wording (Arabic)

> **س10 ★ الإجازة المعتمدة ونسبة الجمعة.** وجدنا في ملفاتكم الممارستين معاً: في سمنترا أيار نزلت نسبة عصمت المشاقبه إلى 4 ساعات في أسبوع غيابه المغطى بإجازة مرضية (المعادلة لا تعدّ يوم الإجازة حضوراً ولم يصحّحها أحد)، وفي الصيانة كذلك تنقص الخانات اليدوية بقدر الغياب؛ بينما في المثلث الذهبي أخذت صابرين السودة جمعتها كاملة (8) عن أسبوع غابت فيه يوماً واحداً غُطّي بإجازة سنوية على يوم 2 أيار نفسه. أيّ الممارستين هي القاعدة: يوم الإجازة المعتمدة يُحسب ضمن الستة أم لا؟ وهل يختلف الحكم بين السنوية والمرضية؟

---

## س15 ★ — Social security for the multi-contract employee — **ANSWERED (STRONG)**

**Question:** the registered insurance salary and rates are fixed. One remaining line: does a
two-contract employee carry **one SS subscription or one per contract**?

### Evidence collected

| Source | Finding | Ref |
|---|---|---|
| v3 (customer-approved) | §1.12: **the insurance salary (راتب الضمان) is fixed in the EMPLOYEE FILE** — a person-level attribute, not a contract-level one; contribution computed on that single registered basis (290 → 21.75), exceptions stored as fixed values per employee | DOCS §A.1 v3 §1.12 |
| X07 | Cementra July: **6 multi-contract duplicate rows** (name+"1", one row per department, different rates) — insurance 21.75 charged **on the primary row only**, never on the duplicate row | X07 §4.2 |
| VER | Same at Cementra May: manual 21.75 **once per person** across two-row people (عتويل, سعيد جمعة, النجار); explicitly noted "insurance deducted only from the first row of a two-row person — per-person" — observed at one site in **two independent months** | VER §1, §7, §14 note |
| X05 | GAS May: manual insurance forces for صالح البزايعه (5 GAS days) and يوسف ذهيبات (7 GAS days) explainable only by adding their **shutdown-file days in the same month** — the practice treats the *person's* month across statements, not any single contract, as the insured unit | X05 §2 ضمان table |
| X05 | Golden loaders: cash pay split CA=290 tranche + CB remainder — the person-level 290 registered basis is carved out of whatever the contracts pay | X05 §5 |
| All files | **Zero counter-examples anywhere**: no person in any of the 11 payroll statements (May + July) is deducted twice in one month, including every duplicate-row person (عتويل, سعيد جمعة, عطوه, الشافعي, صلاح الشبراوي, محمد عبدالعزيز, النجار) and every cross-file person (ابو قديري GAS+shutdown) | X05/X07/VER passim |

### Adjudication — ANSWERED, confidence STRONG

**Answer: one subscription per person.** The design-safe model: social security is a
**person-level** construct — one enrollment flag, one registered insurance salary (راتب الضمان) on
the employee file, one monthly 7.5% employee / 14.25% company contribution computed on that
registered basis, charged once per month (in their files: attached to the primary contract row)
regardless of how many concurrent contracts/rows the person holds. Support: (a) the
customer-approved v3 §1.12 already places the insurance salary on the employee file, which
structurally excludes per-contract subscriptions; (b) uniform observed practice across both months
at the only site with live multi-contract rows, with zero counter-examples corpus-wide; (c) the
manual GAS forces show even the *attendance-day threshold* being judged on the person's cross-file
month. This also matches how the Jordanian SSC insures individuals (one insured person per
employer), though the file evidence alone carries the verdict.

Not DECISIVE only because no explicit customer sentence says "one subscription" — the closure rests
on v3's structure + exhaustive uncontradicted observation. It is safe to design against.

**Residual (fold into س37, do not keep س15 open for it):** whether the attendance-day threshold
formally counts the person's days summed across sites/cycles (GAS evidence says yes, manually).

---

## س37 ★ — The SS attendance-day threshold

**Question:** which threshold is correct (>15 / >16 / ≥16 / >8 were known when the question was
written), and is it a legal rule (e.g., 16 days)?

### Evidence collected (now the complete corpus-wide table)

| File (month) | Coded rule in real rows | Counter range | Base | In-file anomalies |
|---|---|---|---|---|
| GAS (5) | `>8` | F:AJ (31d) | full salary | template rows `>16`/`>=16` in the same column; 2 rows FORCED below threshold (5d, 7d — cross-file shutdown days explain) |
| Cementra main (5) | `>=16` | day row | 290 | formula deleted in 13 rows (217.50 skipped) while 10 same-profile يوميات deducted |
| Cementra other (5,7) | none — manual 21.75 once/person | — | 290 | people at 16–26 days with zero deduction |
| Golden (5) | `>=16` ×7 / `>=12` ×1 / `>=8` ×3 / deleted ×4 — per row | F:AI (30d) vs BZ F:AJ | **full salary** | day-31 never counts; effectively a manual list |
| Maint (5) | `>15` | **F:AJ (31d, single counter)** | full salary | 4 manual overrides copied verbatim from a stale block (45 vs 75, 22.5 vs 96, **300 vs 0**, 0 vs 30) |
| Shutdown (4–5) | **no insurance at all** (456 rows empty) | — | — | while 3 same-month statements run live formulas |
| JPMC (7) | `>16` — live 14 rows, deleted 12, manual 1 | template 30d | full salary | **external reference table governs** (24 agree / 2 conflict); نديم charged at 14 days |
| Phosphate (7) | `>=8` | F:AI (30d) | full salary (2882→216.15) | zero-vs-blank cells decide: مجدي صبح net **−59.62** at 0 worked hours; identically-absent عبد العظيم pays nothing |
| Tadamon (7) | `>=14` (32 rows) AND `>=8` (4 rows) in ONE column | F:AI (30d) | manual **راتب الضمان pot** (9/36 filled; one pot > salary: معتز 1000 > 900) | 26 above-threshold rows with empty pot ⇒ 0 |

(Sources: X05 §2/§3.1/§5/§6.1, X07 §10, VER §14 — three independent extraction passes agree.)

### Adjudication — OPEN (the data proves there is no single number; only the customer can set one)

The question asks "what is the correct adopted number" — an authority question. The corpus now
proves decisively (OBSERVED) that **no single rule is in force**: six coded variants
(`>16 / ≥16 / >15 / ≥14 / >8 / ≥8`), three bases (290 / full salary / manual pot), two counter
ranges (30 vs 31 days), intra-file splits in three files, and — most importantly — in at least
three files the *effective* decision is an external/manual eligibility list, not the formula.
What the evidence CAN contribute:

1. A **candidate answer to hand the customer for one-line confirmation**: `>15` and `>=16` — the
   two variants at the sites with the cleanest single rules (Maint, Cementra-main) — are the same
   rule, **"16 days or more"**, which is also the classic Jordanian SSC month-counting convention
   for intermittent labour; `>16` (=≥17) looks like an off-by-one Excel habit of the same rule.
   The `≥8 / >8 / ≥12 / ≥14` variants are the ones needing explanation. (INFERRED — must not be
   designed against without the customer's word, which is exactly why the question stays open.)
2. Three sub-questions the original wording lacked: cross-site day aggregation (GAS forces),
   zero-vs-blank counting semantics (negative-net case), and enrollment-list-overrides-formula.
3. The intra-file "5 days deducted / 6 days not" puzzle cited in the original question is now
   **explained** (OBSERVED): the 5-day man (صالح البزايعه) has 7 additional same-month shutdown
   days; the deduction was a manual person-level judgment across files — evidence for aggregation,
   not randomness. This should be stated in the refined question so the customer confirms the
   aggregation rule rather than re-investigating the anomaly.

### Refined wording (Arabic)

> **س37 ★ عتبة أيام الضمان.** جمعنا كل الصيغ من ملفاتكم: أكثر من 15 (الصيانة)، و16 فأكثر (سمنترا)، وأكثر من 16 (JPMC)، و14 فأكثر و8 فأكثر معاً في العمود الواحد (التضامن)، و8 فأكثر (الفوسفات)، وأكثر من 8 (الغاز)، وبلا معادلة أصلاً (سمنترا-أقسام: قيم يدوية)، وبلا ضمان إطلاقاً (الشت داون) — والحاسم فعلاً في ثلاثة ملفات قائمةٌ يدوية لا المعادلة. ولغز «خمسة أيام تُقتطع وستة لا» انحل: صاحب الخمسة له سبعة أيام شت داون في الشهر نفسه، فالحكم كان على مجموع أيام الشخص عبر الملفات. أسئلتنا الثلاثة: (1) هل القاعدة المعتمدة «16 يوماً فأكثر» (توافق أكثر من 15 و16 فأكثر) وبقية الصيغ اجتهاد ننسخه؟ وهل هي قاعدة قانونية للضمان؟ (2) هل يُحسب اليومُ من مجموع مواقع الشخص ودوراته كلها في الشهر؟ (3) الغائب غياباً كاملاً: لا اقتطاع — صحيح؟ (خرج عندكم صافٍ سالب −59.62 لموظف لم يداوم لأن خلاياه كُتبت أصفاراً لا فراغات.)

---

## س39 ★ — The cross-month shutdown cycle

**Question:** the last shutdown was computed 13 Apr – 17 May in one table. What bounds a cycle's
start and end? How does it intersect with the permanent departments' monthly closing and the
monthly SS subscription of people appearing in it?

### Evidence collected

| Source | Finding | Ref |
|---|---|---|
| X05 | **Mechanics fully extracted**: 32 source statements each split into a `…4-2026` and `…5-2026` half (per calendar month — bookkeeping only, no pay difference at the flat rate), grouped into 9 work packages, 2 client companies (OMCO 866 rows / AMCO 66), consolidated by SUMIF-on-name into 456 rows (true headcount 452 — 4 ghost spelling rows), one settlement at cycle end; advances batched inside the cycle (7 dated batches 16 Apr–15 May) | X05 §10.1–10.3; VER §12 |
| X05/VER | **SS interaction, half answered**: the shutdown file carries **no insurance at all** (456 empty cells) — OBSERVED; and permanent staff's shutdown days DO feed their home-file monthly threshold manually (GAS forces) — OBSERVED practice | X05 §10.1, §2; VER §12, §14 |
| X05 | Permanent staff bridge: «على راتبه» (rate blanked; hours kept; merged by hand into the monthly payroll — the Maint billed-vs-paid hour gaps for خالد عيد/محمود اسحاق are the visible seam) | X05 §10.2 |
| X05 | Cycle start anchored in المباشرات (first mobilization 19 Apr, bulk 24–26 Apr; day columns start 13 Apr); nothing in the file states WHAT fixed 13 Apr and 17 May — no client PO date field, no closing marker | X05 §10.4 |
| DOCS | Meeting: shutdown computed "mostly daily, rarely monthly; months 4 and 5 were computed together this year" — the cadence is ad-hoc/operational; v3 §6.13 keeps the interlock OPEN and points here | DOCS §C.2-4, §A.6 v3 §6.13 |
| VER | «نقل» dedup hazard: the same person's periods split across the shutdown and site files with different hours and nothing preventing one day counted twice | VER §12, §18-12 |

### Adjudication — OPEN

Everything mechanical is extracted and safe to design against (free-date cycle, per-month halves as
bookkeeping views, SUMIF consolidation, one payment at end, cycle-scoped advances). The three
things only the customer can state — and which the original question already asks — remain: what
*determines* the boundary dates (client work order? last demobilization? finance decision), whether
shutdown workers are *by policy* outside SS (or just unregistered casuals), and where an open cycle
stands when the permanent departments close their month. The question stays; it should absorb the
extracted mechanics so the customer answers only the three deltas.

### Refined wording (Arabic)

> **س39 ★ دورة الشت داون العابرة للشهور.** استخرجنا الميكانيكية كاملة: 32 كشف مصدر ينشطر كلٌّ منها نصفين شهريين دفترياً، ثم تُجمع بالاسم في تسوية واحدة (13 نيسان–17 أيار) تُدفع مرة واحدة، وسلفها في دفعات داخل الدورة، وعمالها بلا أي ضمان، ودائموكم فيها يُجسَّرون عبر «على راتبه». بقي ثلاثة أسطر: (1) ما الذي حدّد 13 نيسان و17 أيار — أمر العميل من أول مباشرة إلى آخر يوم، أم قراركم المالي؟ (2) هل عامل الشت داون غير الدائم خارج الضمان **سياسةً**؟ وأيام الدائم فيها تُضم لعتبة ضمان شهره (كما توحي القسائم اليدوية في ملف الغاز)؟ (3) وعند إقفال أقسام الشهر الدائمة والدورةُ ما تزال مفتوحة، ماذا يُقفل وماذا ينتظر؟

---

## س2 — Minute rounding and grace periods

**Question:** files carry free decimals (207.75). What is the minute-rounding rule (8:07 in,
16:53 out → how many hours)? Written bounds for the discretionary 0.5–1h grace and the different
first-day-back grace.

### Evidence collected

| Source | Finding | Ref |
|---|---|---|
| VER | **DECISIVE negative finding: no consistent rounding rule exists.** In the same statement, 11h22m of punches → 11.5 recorded (nearest half hour) while 5h40m → 6 (nearest hour). No rule reproduces the الدوام cells from the punches; the grid is manually entered *guided by* the fingerprint, not derived from it. "Punches prove presence, not hours" | VER §6, §16 |
| X05 | Day cells arrive pre-rounded to 2 decimals of hours; TRUNC(,2) applies to bank nets only — no minute-level rounding is visible in payroll | X05 §11 س2 |
| DOCS | Grace facts exist only as meeting statements: 0.5–1h discretionary by project manager (transport), different first-day-back grace; 0.8h ≈ 50min decimal convention | DOCS §C.1 س2, §C.2-2 |
| X07 | 13 in/out pairs ≤5 min and 49 same-state duplicates ≤3 min in one month — noise-window parameters also need fixing | X07 §7.2 |

### Adjudication — OPEN (but the question changes character)

The verification proves the customer *cannot* answer "what is your rule" — there is none; today the
number is a clerk's judgment call per cell. The question must be converted from discovery to
**decision**: the customer chooses the system's rounding rule and writes the grace bounds. This is
still customer-only (a policy choice), so OPEN.

### Refined wording (Arabic)

> **س2 التقريب وفترات السماح.** أثبت التحقق أن لا قاعدة تقريب موحّدة عندكم اليوم: في الملف الواحد قُرّبت 11:22 إلى 11.5 وقُرّبت 5:40 إلى 6، وشبكة الدوام تُدخَل يدوياً بالاسترشاد بالبصمة لا اشتقاقاً منها. فسؤالنا لم يعد «ما قاعدتكم» بل «ماذا تختارون للنظام»: من بصم 8:07 و16:53 — نسجّل الدقائق كما هي، أم نقرّب لأقرب ربع، أم نصف، أم ساعة؟ ومعه الحدود المكتوبة لسماحية مدير المشروع (نصف ساعة إلى ساعة) وسماحية أول يوم بعد الإجازة، وحدُّ «البصمة المزدوجة» المهملة (رأينا ثنائيات دخول/خروج في دقيقة واحدة).

---

## س7 — Special-treatment months for the remaining patterns

**Question:** Ramadan reduces the 12h shift to 9 and the 8h to 6. What happens in the special month
to 10h shifts, daily-wage, and admin monthly? Is المطلوب automatically re-derived at the adjusted
hours?

### Evidence collected

| Source | Finding | Ref |
|---|---|---|
| X07 | **The re-derivation tail is answered mechanically**: المطلوب is literally `SUM` of the month's template row in every file — any hour adjustment in the template flows into المطلوب automatically (this is also v3 §2.4's confirmed rule) | X07 §1.2 |
| X05/X07 | No special-treatment month exists in the delivered data (May and July 2026 are not Ramadan; no reduced-hour template observed anywhere) — the policy half is untestable | corpus-wide |
| X07 | Tadamon is the site with 10h shifts (T/TT/BB patterns) — the concrete population the question is about | X07 §5.1 |
| DOCS | v3 §2.5: the two-face rule (payroll counts reduced hours as full day; billing may bill actual) is CONFIRMED for the known cases | DOCS §A.2 v3 §2.5 |

### Adjudication — OPEN (minus the answered tail)

Pure policy for the untested populations; nothing in the files bears on it. Drop the
"is المطلوب re-derived automatically" tail from the question (answered: yes, by construction —
OBSERVED + v3 §2.4), keep the policy core.

### Refined wording (Arabic)

> **س7 الشهور ذات المعاملة الخاصة.** «المطلوب» عندكم يُشتق آلياً من مجموع سطر النمط الشهري، فأي ساعات معدّلة تنساب إليه تلقائياً — هذا الشق أُغلق. بقي: في الشهر المخصّص، ماذا يحدث لشفتات الـ10 ساعات (التضامن)، ولليوميات، وللشهري الإداري؟

---

## س25 — Monthly close: decision owner and timing

### Evidence collected

Exhaustive search across all four analyses: **nothing bears on this.** The files carry no closing
timestamps, no approver identity, no close markers (the nearest artifacts — the three saved payroll
versions of v3 §6.10 and the stale payment blocks — say nothing about who closes or when).
Department-level closing itself is confirmed (v3 §7.7). VER §19 lists س25 among the questions "not
exercised by any script".

### Adjudication — OPEN, wording unchanged

Pure authority question; the original wording is already minimal ("من يملك قرار الإقفال؟ وهل له
موعد ثابت؟"). No refinement possible or needed.

---

## س31 — The disbursing legal entity

**Question:** confirm that the «الشركة» column means the client (work destination) and that all
salaries issue from Tajwal's single legal entity — or are there multiple disbursing entities the
system must separate?

### Evidence collected

| Source | Finding | Ref |
|---|---|---|
| X05 | Shutdown company column: OMCO 866 / AMCO 66 — client entities, matching the meeting reading («الشركة» = client). Tadamon's company column says الفوسفات while القسم says تضامن — again employment destination, not payer | X05 §10.1; VER §4 |
| X05/X07 | **Everything payment-side is company-central and single**: one 207-row advance ledger cloned into every workbook (May), one 165-person job-number-keyed advances list spanning ALL sites inside the JPMC workbook (July) — a single treasury view | X05 §0; X07 §2.7 |
| X07 | No legal-entity field exists in any payment block; bank/cash/wallet lists are produced per site file with no issuer identity | X07 §2.5–2.6 |
| DOCS | Meeting: "الشركة" = employing client; **no multiple disbursing entities were ever mentioned**; D6 recommended pinning it in writing — that never happened | DOCS §C.1 س31 |
| X07 | NEW sub-question: mobile-wallet transfers (Orange Money/Zain Cash) — which entity contracts the wallet payouts? | X07 §2.5 |

### Adjudication — OPEN (confirm-only; evidence is one-sided but absence-of-evidence)

Every artifact is consistent with a single disbursing entity, and nothing suggests plurality. But
the question is precisely the kind ("صحيح؟") that must be answered in writing — a second Tajwal
entity could exist entirely outside these files. Keep open as a one-line confirmation, enriched
with the wallet sub-question.

### Refined wording (Arabic)

> **س31 الكيان الصارف.** كل ما في الملفات يوافق فهمنا: عمود «الشركة» = جهة العمل (OMCO/AMCO/سمنترا/الفوسفات)، ودفتر السلف مركزي واحد لكل المواقع، ولا أثر لأي كيان صارف ثانٍ. يبقى تأكيدكم بسطر: الرواتب كلها تصدر من كيانكم القانوني الواحد؟ ومن أي كيان تصدر تحويلات المحافظ (اورنج مني/زين كاش) التي وجدناها في ملف JPMC؟

---

## س38 — Payment channels, «موقف» lifecycle, «على راتبه» double-payment prevention

### Evidence collected (the observed universe is now complete)

| Item | Evidence | Ref |
|---|---|---|
| Channels observed | **بنك** (11+ named banks, free-text with duplicate spellings, NBSP-polluted SWIFTs), **نقدي**, **علاونة** (346/456 shutdown rows), **محفظة — NEW**: Orange Money / Zain Cash, wallet phone number stored in the IBAN column (JPMC rows 94–118) | X05 §6.2, §10.2; X07 §2.5; VER §18-10 |
| States observed | **موقف** (net computed and held — عمر ابو هويدي 568.33 — but the tag stops nothing: the amount sits inside totals), **موقف للمخالصة**, **تمت المخالصة** (Maint — written INSIDE the bank/IBAN columns), **على راتبه** (4 shutdown rows: rate manually blanked → gross 0, hours kept, merged by hand into monthly payroll; the merge surfaces as Maint billed-vs-paid hour gaps for خالد عيد/محمود اسحاق) | X05 §6.2, §10.2; VER §12, §18-10 |
| Execution gap | The علاونة statement (141,219.79 JOD) carries **zero payment coordinates** — no IBAN/bank/transfer name in 456/456 rows; payout cannot be executed from the file | VER §12 |
| Negative finding | No موقف or على راتبه appears in any July file — lifecycle events are rare and shutdown-linked | X07 §2.5 |

### Adjudication — OPEN (authority parts), refined

The "complete list" half is as answered as data can make it — the observed superset is closed and
includes a channel (محفظة) the customer never mentioned. The lifecycle halves (who sets/lifts
موقف; what formally prevents double payment for على راتبه) are pure authority questions with a
demonstrated manual-only current state. Refine to present the observed set for confirmation and ask
the three authority deltas plus the علاونة-coordinates discovery.

### Refined wording (Arabic)

> **س38 طرق الصرف.** اكتملت الصورة من ملفاتكم: **بنك** (11+ مصرفاً بأسماء حرة)، و**نقدي**، و**علاونة**، و**محفظة** (اورنج مني/زين كاش في ملف JPMC — لم تُذكر لنا من قبل)، مع حالات {موقف، موقف للمخالصة، تمت المخالصة، على راتبه}. أسئلتنا: (1) أكّدوا هذه القائمة أو أكملوها — وهل «المحفظة» قناة معتمدة رسمياً؟ (2) «موقف» لا يوقف شيئاً حسابياً عندكم (صافي 568.33 محسوب وداخل المجاميع) — من يضع الحالة، ومن يرفعها، وأين يقف المبلغ الموقوف؟ (3) «على راتبه» يُنفَّذ بتصفير اليومية يدوياً — ما الضابط الذي يمنع الصرف مرتين، لنبنيه قيداً آلياً؟ (4) وكشف العلاونة (346 اسماً / 141,220 ديناراً) بلا أي إحداثيات دفع — أين تُحفظ بيانات صرف العلاونة اليوم؟

---

## س47 — Trainees (تدريب التعبئة)

### Evidence collected

| Source | Finding | Ref |
|---|---|---|
| X05 | The only trainee population ever observed: Cementra May rows 46 (سامر المشاقبه, 8h/1 day → 9.3548 = 8×290/248) and 63 (علاء فواز, 16h/2 days → 18.7097): AT=«تدريب التعبئة», paid the **normal monthly hourly rate** (290 basis), cash, **no ضمان formula, no allowances, no Friday/Eid, no reference number** | X05 §3.4 |
| X07 | July: **no trainee rows exist at all** — the population vanished (likely converted or left) | X07 §4.4 |
| Confounder | Both trainees were near-full-month absentees → the missing Eid allowance is explained by the forfeiture rule (v3 §5.7), and missing ضمان/reference numbers are also the signature of an unregistered new hire — **trainee status cannot be isolated from new-hire circumstance on n=2** | X05 §3.4, §6 |

### Adjudication — OPEN (one-line confirm)

Observed treatment: trainees are just a work-type label paid at the normal rate with no
benefits — but every "no benefit" has an alternative explanation. Design-wise the employee-contract
rate model (v3 §1.8) absorbs any answer, so the risk is low; still, the customer should confirm in
one line. Refine into a confirm question quoting the observed treatment.

### Refined wording (Arabic)

> **س47 التدريب.** وجدنا متدرّبَي «تدريب التعبئة» في سمنترا أيار مدفوعَين بساعة الشهري العادية (على أساس 290) نقداً، بلا ضمان وبلا بدلات وبلا رقم مرجعي — وفي تموز لا متدربين أصلاً. أكّدوا بسطر: هل هذه هي القاعدة (التدريب مسمى عمل بريتٍ عادي، ولا ضمان ولا بدلات حتى التثبيت)، أم للمتدرّب ريت خاص أو مدة تدريب محددة؟

---

## س48 — The parallel flat-rate statement (Sheet1)

### Evidence collected — it is THREE artifact families, not one

| Family | Members | Mechanics | Verdict from data |
|---|---|---|---|
| **(أ) Sale-rate statement** | Maint May `Sheet1` | Same 43 workers + same reference numbers as payroll, flat **2.50 JD/h (Helper) / 3.125 (Technician)**, no deductions; 5 workers billed ≠ paid hours; **1 person billed but absent from payroll** (ايهاب البايض 8h/20 JOD); Δ vs payroll net 3,346.22 | Strongly suggests **client billing** (rates sit above worker hourly costs; no deductions; ref chain = payroll BY) — INFERRED, not confirmable from data |
| **(ب) Legacy wage-scale recalculations** | GAS May `Sheet1` (flat 1.048387 = 260/248 on salary 260), Cementra May `Sheet1` (mixed 1.000 / 1.0484 / 1.1290 = bases 248/260/280 per employee; same 13,350 hours, net differs 59/60 rows, Δ977) | Effective bases 248/260/280 = pre-290-minimum-wage salary scales; GAS Sheet1's own totals column exceeds its own grid by +86.65h | Looks like **old-scale parallel computation / فروقات source** — INFERRED |
| **(ج) Department-rate snapshots** | JPMC July `Sheet1` + `Sheet1 (2)` | All literals; money = (total+OT hours) × **1.129 (الشيديه) / 1.169 (صيانة القشاط)**; daily cells cosmetically 12h vs 11h with identical totals; AG/AH hour series not derivable from SALARY; reference chain BE partially ≠ SALARY BY | Producer system unknown — OPEN |
| Related | Shutdown `DATA` col AZ vs AO: identical hours, two price layers, **Δ84,500.13, 0/909 rows equal** (AZ ≈ ordinary worker-rate pricing; AO = the statement's occupation rates) | VER §12 | The same two-layer phenomenon at its largest |

(Sources: X05 §8; X07 §2.8; VER §17-4, §18.)

### Adjudication — OPEN (only the customer can name the artifacts), refined into three parts

The original question treats "Sheet1" as one thing with one rate pair (2.5/3.125). The evidence
shows three distinct families plus the shutdown two-layer case; each needs its own one-line answer
(what it is, who produces its numbers, which number was authoritative when they differed). The
reference-number half: Maint's refs equal payroll BY (same chain); JPMC's BE chain partially
differs — so "whose numbers are they" is live only for family (ج).

### Refined wording (Arabic)

> **س48 الكشوف الموازية.** تبيّن أنها ثلاث عائلات لا واحدة: **(أ)** شيت الصيانة بريت مسطّح 2.5 (مساعد) / 3.125 (فني) — نرجّح أنه كشف فوترة العميل (نفس الأرقام المرجعية، بلا خصومات؛ وفيه 5 فروق ساعات عن الرواتب وشخصٌ مفوتَر لا وجود له في الرواتب: ايهاب البايض)؛ **(ب)** شيتات الغاز وسمنترا بأسعار 1.000 / 1.048 / 1.129 = رواتب 248/260/280 على 248 — تبدو حسبة سلّم رواتب قديم؛ **(ج)** شيتا JPMC بريت قسم (1.129 الشيديه / 1.169 القشاط) وعرض أيام 12/11 ساعة شكلي وأرقام ساعات لا تُشتق من كشف الرواتب. أخبرونا عن كل عائلة بسطر: ما هي، ومن يُنتج أرقامها، وأيُّ رقم كان المعتمد عند الاختلاف؟ (ومثلها طبقتا التسعير في DATA الشت داون: الساعات نفسها بفرقِ 84,500 دينار بين العمودين.)

---

## Adjacent items resolved internally during adjudication (no customer question needed)

1. **"Why does GAS pay no Eid lump?" (raised by VER §17-10) — resolved.** GAS May has **zero
   monthly (شهري) employees** (12 شفتات + 5 يوميات; X05 §2). v3 §5.7 grants the holiday allowance
   to monthly employees only. No lump at GAS is rule-conformant, not a third treatment. The real
   Eid questions that remain for the customer are the Friday-inside-Eid double at Golden and the
   denial cutoff (new questions list, item 4).
2. **Week start for the Friday-ratio week — answered by evidence (OBSERVED).** The only
   formula-computed Friday sheet (Cementra May) uses windows days 2–7, 9–14, 16–21 with 1 May a
   Friday → the qualifying week is **Saturday–Thursday**, the Friday being the following day
   (X05 §6). JPMC's manual fractions (8×5/6 etc.) are consistent with the same convention. Closes
   D3-س3 (untracked) at OBSERVED level; note it in the requirements rather than asking again.
3. **المطلوب auto-re-derivation (س7's tail)** — answered mechanically: المطلوب = SUM of the month's
   template row everywhere (X07 §1.2; v3 §2.4). Removed from the refined س7.
4. **The س37 "5-days-deducted / 6-days-not" intra-file puzzle** — explained by cross-file day
   aggregation (X05 §2); folded into the refined س37 as a confirmation, not a mystery.
5. **The 6h-day-in-Friday-ratio sub-question of س6** — moot in the observed data: 6h days exist
   only in shift patterns, and shifts have no Friday-ratio entitlement (confirmed 4×, VER §13).
   Kept out of the refined س6; the allowance-proration half is answered by the live formula
   (any day with Basic>0 counts — OBSERVED) and folded into the refined س6 as a confirmation.

---

## NEW customer questions surfaced by the four analyses (not in left-questions.md)

Selection criterion: genuinely needs the customer (policy/authority/unknown provenance), material
design or money impact, not already expressible as configuration. Ordered by impact. (Arabic
one-liners in the structured digest; fuller context here.)

1. **JPMC monthly OT unpaid — policy or error?** All 7 monthly employees' Over_1 links deleted →
   385.5 OT hours ≈ 1,185 JOD unpaid in July; the sheet's own continuity column shows False; one
   employee manually reclassified rest→OT instead (X07 §2.4; VER §2).
2. **Leave-pay rate: four rules in one company.** Sick = ⅓ (JPMC/Cementra/Maint — live money:
   109.68 paid vs 329.03 undivided), ½ (Tadamon), full at /240 (Phosphate, with a /3 variant on its
   own spare rows); annual similar spread + Tadamon computes annual pay but excludes it from gross
   (latent bug?) (X07 §11-1; VER §13). v3 §6.3 absorbed only the ÷3-with-mixed-denominators form —
   July broke that model.
3. **نسبة الجمعة as a rest-day allowance + the 248-completion design.** Maint: filled slot count =
   roster rest-day count (37/42), values manual under a hard cap slots+roster+eid ≤ 248 (0
   violations, 10 exact hits); Golden completes to 248 with leave-hours filler (7/8 exact). Is
   "complete the monthly salary to 8×calendar-days" the intended design rule, and who fills the
   slots by what written rule? (VER §10, §11, §13 invariant 4) — this corrects v3's weekly-ratio
   model and must be settled before the payroll engine is designed.
4. **Eid-week Friday double pay at Golden.** v3 §5.8 says a Friday inside the holiday span enters
   the holiday allowance and NOT the Friday ratio; Golden May paid both (48h lump includes Friday
   29 + slot F5 paid) → 64h ≈ 142.74 double for 8 people. Which rule governs? Plus: is the Eid 5 or
   6 days, and what is the allowance-denial cutoff (Cementra denied the whole 48 at 1–2 attended
   days — unwritten threshold)? (VER §10, §8)
5. **Cementra secondary-assignment rates.** Source sheet 7_2026 prices عتويل's second assignment
   and الشافعي's غسيل at 2.25/h; SALARY pays 1.25; عتويل's two rates swap between May and July
   (Δ248 JOD). Which source governs? (X07 §4.2, §11-6; VER §17-5)
6. **Punch→contract attribution for multi-contract workers** (untracked since D3-س8, marked
   critical): pre-scheduled? supervisor classifies? fixed time rule? v3 has only the concurrency
   check (DOCS §B.4-1).
7. **Multi-contract Friday ratio & المطلوب** (untracked since D4-س13): per contract or per person?
   (DOCS §B.4-17) — now the only multi-contract question left open after س15's closure.
8. **Filtered totals: which numbers were actually disbursed?** JPMC July totals row shows 5,404.22
   vs real 13,894.82; Tadamon shows 12,812.00 vs 18,633.50 with its channel block claiming bank=0
   while 10 employees carry bank names (VER §2, §4, §20-1). Determines migration-validation truth.
9. **Tadamon's attendance truth.** SITE (WhatsApp) contradicts SALARY in 15–16/36 rows; 3 employees
   paid a full month with SITE=0 («يوجد بصمه») while the device recorded 14 days not 26 (369.23
   unbacked); pattern T = 260 (SALARY) vs 310 (SITE) — flips the all-or-prorate rule for 14 people
   (VER §4, §6). Which source is authoritative?
10. **Shutdown advance reconciliation.** 6,470 withheld above the ledger, self-labeled
    «سلم لم توزع»; 16 of 206 vouchers lack the employee-number key (780 JOD permanently
    un-deductible); "remaining balance" columns dead everywhere (VER §12, §18-9).
11. **Shutdown rate conflicts.** r418 نورالدين (WELDER LP) hand-paid at 20 vs DATA=40 =
    المباشرات=40 = 13 peers (−313.33); 3 rows raised 17→20 with no source; two 24h/day raw entries
    (VER §12; X05 §10.5 — also the rate-4 rows فارس الخطيب etc., ±450 each).
12. **The 1.25-PH category.** Uncertain meeting reading of a worker category taking public holidays
    at 1.25 (DOCS §B.4-18) — now corroborated by Golden's dormant real-row formula paying PH at
    ×1.25 for شهري/شفتات (X05 §5). Does this category exist?
13. **Negative net / zero-vs-blank.** Was مجدي صبح's −59.62 actually withheld? And should full
    absence categorically block SS deduction? (X07 §3.4; VER §3) — folded as sub-item (3) of the
    refined س37, listed here for completeness.
14. **AMCO invoice basis + SV rate.** The customer-signed monthly total (12,484.9) is arithmetically
    wrong vs the correct 12,485.5 (hh:mm written as decimals "6.3"); which is the invoice basis?
    And does an SV (supervisor-substitution) day bill differently from HK? (VER §5)
15. **Maint declared shifts paid as monthly.** The client roster declares 24/39 workers on `12*2`
    (15 on `6*1`) while payroll computes all 42 as monthly-8h + OT 1.25 — intended translation
    (worker deal ≠ client roster) or wrong branch? (VER §11) — also feeds س6.
16. **Shift premium denominator (revived D7-س40).** Premiums on salary/248 while basic is on
    salary/المطلوب makes a premium hour *cheaper* than a basic hour (GAS: eid 1.754/h vs basic
    1.859–2.014/h; 347.00 JOD this month). v3 §4.n2 adopted it as-extracted — confirm it is
    contractual intent, not an Excel habit (X05 §0.2; VER §9).
17. **BioTime vs BioLab + missing machine evidence.** Which name is right (credentials were promised
    for "BioLab", v3 says BioTime)? And can exports be provided covering Cementra, JPMC/Shadeeh and
    AMCO housekeeping — currently those sites have **no machine evidence at all** (DOCS §E.9;
    VER §19, §20-13)?

---

## Method appendix — primary-source checks run in this pass

Script: `analysis/scripts/adjudication_checks.py` (+ 2 inline follow-ups), venv python with openpyxl 3.1.5, `data_only=True`.

| Check | File / cells | Result |
|---|---|---|
| A (س1) | GAS_Salary_5_2026.xlsx SALARY rows 4–7 (roster templates) + 28–44, day cols AC/AD (24/25 May) | GAS1 template: 12h on 22–24, PH 25–30. Day-25 employee cells: انس 12, يوسف 12, صفوان 12, حمزه 10.62, ابو قديري 3.47 — full/partial holiday attendance; **no midnight-split signature** |
| B (س10) | Cementra Salary_5_2026.xlsx SALARY row 60 (عصمت, BG=28.0645) + Friday row 59 | Sick 72h (3 days, 24h encoding); absent 4,5,6 (+8,14,20,25–29,31); Friday F2=8, **F3=4** (window days 2–7, 3 attended), F4=6.66, F5=6.66 — formula stepped down, no override |
| C (س10) | Maint_Salary_5_2026.xlsx — 4 rows with BF>0 (الداوديه 48h, بهاء 24h, سليم 48h, ابو عليا 24h) + Friday rows | All manual slots consistent with days-attended under the adaptive available-days scale; sick-covered absences not forgiven |
| D (س10) | Golden Salry_5_2026.xlsx SALARY row 27 (صابرين) + Friday row 26 + Annual row 4 (day columns C=day1) | Only missed workday = 2 May; **Annual grid shows the 8 leave hours exactly on day 2**; Friday F2 (week of day 2) = **8** (stepped rule would give 6.66) — leave preserved the full ratio |

All other evidence is cited from the four findings files, which carry their own cell-level references.
