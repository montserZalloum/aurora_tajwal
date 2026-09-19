# Lane L1 — Requirements & PRD: QA-mapping report

**Sources read:** `docs/requirements.md` (799 lines, v1.1, 16 Aug 2026 — full); `docs/PRD.md` (2789 lines, v1.1): §1, §2.3, §3.2 (table names only), §3.3–3.5, §4, §5.0–5.11, §7–§11 (full); `docs/left-questions.md` (71 lines — full); `docs/مراجعة PRD v1.0 — 16 آب 2026.md` (284 lines — full); `analysis/docs-analysis.md` (495 lines — full); `docs/PRD copy.md` via diff only (§6.6).

**Posture:** both main documents are post-decision-round (16 Aug 2026). Confidence tags: [C] customer-confirmed, [O] observed, [I] inferred, [D] internally decided, [Q] open (req L14–19). Pointers: `req L###` = requirements.md; `PRD §x L###` = PRD.md; `rev §n` = مراجعة PRD; `DA §x` = analysis/docs-analysis.md; `LQ L##` = left-questions.md.

---

## 1. Domain → documentation map

| Key | requirements.md (lines) | PRD.md (lines) | Case groups (req §10) |
|---|---|---|---|
| **D0** Platform/IAM/rules/audit/tags/profiles | §4.9 users & audit (L263–265, prose, no FR ids) · §9.3 extensibility (L423–425) · §9.4 rule engine (L427–454) | §2.3 kernel (L179–186) · §3.2.8 rules aggregates (L788–868: `rule_set rule rule_template tag resolution_trace override reason_code audit_event approval_*`) · §3.2.9 IAM (L870–918: `user_account role permission data_scope field_visibility delegation …`) · §4 (L995–1189) · §5.8 (L1976–2004) | none corpus-derived; PRD §8.3 Group **M** authored (L2437) |
| **D1** Org & commercial setup | §3.1 entity model (L65–72) · FR-EMP-6 lookups (L114) · FR-FRI-11 (L204) · FR-BIL-2/3 (L254–255) | §3.2.1 (L297–318: `legal_entity client commercial_contract site department work_package price_list(_item)`) · §5.1 lookups (L1249) · §5.2.4 billing face (L1363–1373) | B7; K3 (part) |
| **D2** Employees & contracts | §4.1 FR-EMP-1…16 (L103–122) | §3.2.2 (L320–352: `person person_identifier employment_contract job_title grade person_merge`) · §3.5 identity resolution (L969–991) · §5.1 (L1221–1258) | **A1–A10** |
| **D3** Rostering & المطلوب | §4.2 FR-ROS-1…9/3a/3b/3c/5a/6a/6b (L124–142) · BR-4 L294 · BR-14 L317 · BR-17 L320 · BR-24 L330 | §3.2.3 (L353–425: `shift_type cycle_definition roster_pattern pattern_day pattern_assignment transition_day_override flip_event special_month_adjustment holiday* client_roster_declaration`) · §5.2 (L1261–1382) | **B1–B9**; E10 |
| **D4** Attendance capture & ingestion | §4.3 FR-ATT-1…14 (L144–163) · BR-5 L295 · §7 items 2,3,11,13,14 (L357–369) · §8 (L373–383) | §3.2.4 (L426–510: `import_batch punch_event punch_pair attendance_record overtime_authorization attendance_adjustment review_queue_item`) · §5.3 (L1385–1490) · §7.2 offline/sync (L2267–2293) | **C1–C10** |
| **D5** Classification engine | §4.4 (L165–188) · BR-1/2/3/5a/20/21/25 (L291–332) · FR-EMP-16 (L111) | §3.2.5 (L511–543: `day_classification person_day_classification`) · §5.4 (L1492–1592) | **D1–D7** |
| **D6** Payroll | §4.5 FR-FRI-1…13 (L190–206) · §4.6 FR-PAY-1…17 (L208–237) · BR-6/6a/7/8/9a–e/10a/10b/11/12/13/18/19/22/23 (L297–326) | §3.2.6 (L544–736: `pay_cycle accounting_period payroll_run payslip(_line) rest_entitlement leave_* advance* ss_assessment settlement payment_instruction internal_transfer suspense_balance bank`) · §5.5 (L1597–1857) | **E, F, G, H, I, J** |
| **D7** Workflow & approvals | §4.7 FR-WFL-1…5 (L239–247) · §6 (L338–340) | §3.2.8 approvals (L853–868) · §5.6 (L1861–1896) | PRD Group **M** (authored) |
| **D8** Portals | FR-EMP-12 (L120) · FR-WFL-2 (L244) | §5.10 (L2025–2029) · external identity §5.8 (L1984–1990) | — |
| **D9** Billing & profitability | §4.8 FR-BIL-1…9 (L249–261) · BR-15 L318 · BR-24 L330 | §3.2.7 (L737–787: `billing_line non_labor_item invoice(_line) credit_note(_line) profitability_snapshot`) · §5.7 (L1900–1972) | **K1–K6**; J2/J5 |
| **D10** Reporting/audit explorer | §4.11 (L279–285) | §5.9 (L2007–2021) | **L** (part, negative tests) |
| **D11** Migration & opening balances | §4.10 (L267–277) incl. FR-MIG-1/2 | §5.11 (L2033–2060) | **L1–L10** |
| **DX** Cross-cutting/NFR | §3.2 glossary (L73–97) · §7 validation (L354–369) · §9.1/9.2 (L390–421) · §11 verification (L622–632) | §3.4 temporal (L955–967) · §7 NFR (L2231–2360) · §8 validation (L2363–2461) · §9 delivery (L2465–2537) | — |

Judgment calls: FR-BIL-5 (كشف المباشرات) lives in req §4.8 but is operationally D2/D11 onboarding. The holiday calendar is D1 data (BR-22: «calendar entry, not a rule», req L328) consumed by D3/D5/D6.

---

## 2. Business rules & calculations index

### D0 — Platform / rules engine

| Rule | Statement | Source | Type | Parameters |
|---|---|---|---|---|
| Three-layer engine | 1 Targeting: conditions+AND/OR+tags over closed attribute set · 2 Resolution: priority+scope, exactly one winner · 3 Computation: parameterised templates, never free formulas | req §9.4 L433–441; PRD §4.1 L999–1007 | config | attrs: site, department, contract_type, attendance_type, job_title, grade, nationality, tag, date_range |
| Scope chain | system→client→commercial_contract→site→department→month→person→record; tie on (scope,priority) halts with `AmbiguousRuleResolution` (no rule_id fallthrough, v1.1) | req L425; PRD §4.2 L1011–1023 | validation | scope_level, priority |
| Guardrails 1–4 | every parameter ships a value · versions effective-dated never edited in place · **blocking dry run** w/ per-employee money diff · 4 site profiles (Phosphate/Maint/Golden/Shutdown) | req L447–450; PRD §4.4 L1075–1084 | validation | profile_id |
| Resolution trace | «Why this number» mandatory: rule matched/why, parameters + scope provenance, both truncation points | req L452; PRD §4.5 L1086–1144 | calculation | resolution_trace JSONB |
| Completeness check | activation-blocking: every cohort (from live contracts × all targeting attrs incl. person scope) has exactly one rule per kind; rejects gaps/overlaps; asserts: premium_denom ≤ basic_denom, leave-tier contiguity per condition_kind, ss_allocation uniqueness, correction_policy, queue_sla, ot_authorization coverage | PRD §4.6 L1146–1189 | validation | ~10³ cohorts |
| Tags first-class | «يوجد بصمه» «دائم» fingerprint-exempt «على راتبه» 1.25-PH «مصري الجنسيه» become targetable tags | req L443 | config | tag |
| Recomputation law (AD-2) | run stores rule_snapshot_id + input_snapshot_id; May 2026 re-run in 2027 reproduces numbers; Asia/Amman business dates | PRD §3.4 L955–967 | calculation | validity/decision/transaction time |

### D1 — Org & commercial setup

| Rule | Statement | Source | Type | Parameters |
|---|---|---|---|---|
| Dated departments | open/close with dates; out-of-base-contract depts carry special rates (Cementra التشدير/الشافطة/الغسيل) | req §3.1 L67; PRD L311 | state | opened_on/closed_on, price_list_override |
| Rates on contract | «ممكن ميكانيكي يكون فيه أربعة ريتات»; grades carry rates (LP welder 40/day, HP 80); effective-dated changes | req L108, L114 | validation | rate+grade+effective date |
| Two-level holidays | internal payroll effect binding + per-client billing recognition; length = calendar data | req FR-FRI-11 L204; BR-22 L328; PRD L408–410 | config | holiday_calendar, client_holiday_recognition |
| Work package/PO | billing keys on package, not cycle; one settlement spanned two client entities (OMCO 866 + AMCO 66) | req FR-BIL-9 L260; PRD §5.7.5 L1966–1968 | config | po_number |

### D2 — Employees & contracts

| Rule | Statement | Source | Type | Parameters |
|---|---|---|---|---|
| FR-EMP-1 ID mapping | (badge × device/site) → master job number; 4 parallel ID chains; uniqueness only within (kind, scope, period); **validity on entry_date, not punched_at** (v1.1) | req L107, L70; PRD §3.5 L971–991 | import | kind, scope, daterange |
| FR-EMP-2 concurrency | reject simultaneous attendance / in-out overlap across contracts — needs time-stamped data; degrades to day-sum check (Σ≤24h) at totals-only sites (Cementra = the very population targeted) | req L108, §7-2 L357; PRD §5.4.5 L1585–1592 | validation | 3-way: overlap · day total · geographic |
| FR-EMP-15 attribution chain | punch→contract: (1) Work Code (BioTime carries it, unused) (2) unique roster window (3) single active contract (4) review queue — fallback offered, never silent; steps per-site switchable | req L110; PRD §5.1 L1227–1243 | state machine | — |
| FR-EMP-16 dual layers | pay & bill **per contract**; parallel **per-person-day** compliance layer (Art. 57: 8h/day, 48h/week; Art. 59/a: OT ≥125%); عتويل 496h/31d/0 OT canonical | req L111; PRD §5.4.4 L1574–1583 | calculation | — |
| FR-EMP-4 four types | شهري/شفتات/يوميات/مقطوع; lump-sum paid in full while service stands, punches documentary | req L112 | calculation | attendance_type |
| FR-EMP-5 merge | merge moves all history; merged ID resolvable forever (redirect row) | req L113; PRD §5.1 L1247 | state | — |
| FR-EMP-10 SS pot | person-level راتب الضمان, may diverge both directions; 7.5%/14.25%; one subscription per person (س15 closed) | req L118 | calculation | ss_registered_wage |
| FR-EMP-11 fingerprint-exempt | fixed salary, no OT, no rest entitlement, allowances OK; a `fingerprint_exempt_policy` rule (v1.1), not a bare flag | req L119; PRD §5.1 L1257, §4.3 L1065 | permission | fixed_salary_no_premiums |
| FR-EMP-14 no trainee | «تدريب التعبئة» = ordinary contract + job title; peculiarities explained by other rules | req L122; PRD §5.1 L1255 | validation | — |

### D3 — Rostering & المطلوب

| Rule | Statement | Source | Type | Parameters |
|---|---|---|---|---|
| BR-4/FR-ROS-3b المطلوب | sum of month's pattern slice over real calendar, PH excluded, recomputed on change, **never stored** (A1 ranges 168–204/yr — killed previous vendor) | req L132, L294; PRD §5.2.3 L1324–1361 | calculation | PH-exclusive; absence reduction FR-ROS-4 (168→160) |
| INV-22 two quantities | `required_hours` (المطلوب, PH-excl.) ≠ `roster_hours` (PH-incl., feeds BR-6a); conflation cost 3.2% of salary per PH | PRD §3.3 L947, §5.2.3 L1326–1331 | validation | — |
| FR-ROS-3a cycle generator | cycle=(length, boundary day, shift-type sequence fixed/flipping); handover inside window ⇒ proportional boundary split (12:00 in 06:00–18:00 ⇒ 6+6), on edge ⇒ whole transfer; 6h day generated never stored; verified A1=168/B1=204, 58/58 boundary Sundays | req L131; PRD §5.2.1 L1267–1293 | calculation | window, handover moment; shifts 8/10/12/16; cycles 7×7/4×4/4×3×4/12×2/6×1/5×2 |
| FR-ROS-3c dated segments | assignment = dated segment per (person, contract); month = Σ segments; enables single-employee mid-month flip; non-overlapping (INV-3) | req L133; PRD §5.2.2 L1295–1297 | state | daterange + EXCLUDE gist |
| FR-ROS-6/6a/6b flip | authority = project manager (configurable); forward-only; transition day per {double_shift 18h (raises >16h alert) · enforced_rest · split_at_handover [default]} written as `transition_day_override` **read before the segment** (v1.1); touched approved days re-enter approval; optional compensation allowance FR-PAY-14 (off) | req L137–139, L236; PRD §5.2.2 L1299–1322 | state | transition_day_override |
| FR-ROS-5a/BR-17 special months | any month, either direction, value **or** ratio (×0.75 = suggested Ramadan default); two independent faces payroll/billing («لا دخل لي، أنا أحاسبكم على العشر ساعات»); gap posts as profitability line | req L136, L320; PRD §5.2.4 L1363–1373 | calculation | billing face per client |
| FR-ROS-8/BR-24 client roster | client roster = coverage commitment vs employee ديل = employment agreement — two objects, intentional gap; variance report = profitability instrument (Maint: 24/39 on 12×2 vs all monthly 8h+OT) | req L141, L330; PRD §5.2.5 L1375–1379 | import/calc | client_roster_declaration |
| BR-14 pattern scoping | identity = (name, site/department, month); M=168 Maint / 200 GAS; KK=248 May / 208 July same site | req L317; cases B1/B2 | validation | scope |
| FR-ROS-9 dedup | M ≡ MHD4, MHD1 ≡ MHD12 cell-for-cell — dedup tooling | req L142 | validation | — |

### D4 — Attendance capture & ingestion

| Rule | Statement | Source | Type | Parameters |
|---|---|---|---|---|
| Six entry methods | device pull · Excel/CSV · suggested fill (المقترح: 12h worker → 12) · manual monthly · manual daily/weekly dept · permissioned correction; cadence daily, ≤weekly; monthly batching excluded | req L146, FR-ATT-8 L157; PRD §5.3 L1389–1398 | import | source_flag آلي/يدوي/مقترح/مرحّل (FR-ATT-11) |
| FR-ATT-1 BioTime | punch rows incl. **Work Code** (= attribution step 1); export window extends into next month; **no site identity in export** — import attaches from device registry | req L150; PRD §5.3.1 L1400–1404 | import | device_serial→site |
| FR-ATT-2 FILO | .xls BIFF; client dept encodes billing bucket, includes **other contractors** (filter, C9); night shifts split across rows — re-pair out-only D with in-only D−1 → entry day; **no verification unit yet — P3 deliverable** | req L151; PRD §5.3.2 L1406–1412 | import | 212/213 one-sided rows |
| FR-ATT-3 cleaning | declared rules + permissioned review, never silent: same-state dup ≤3min collapse (49) · in/out noise <5min discard (13, TEJ465) · orphans (~11%, 172) → queue w/ aging, never dropped · >20h flag · roster-aware pairing ≤20h (99.6% validated) · alternation monitor (1,318 vs 14) | req L152; PRD §5.3.3 L1414–1427 | import | 3min / 5min / 20h, configurable & itemised |
| BR-5/FR-ATT-4 entry day | midnight-crossing shift → all hours to first-entry date, across month end (99.6% validated; 260 crossings, 9 across Jul→Aug) | req L153, L295 | calculation | Asia/Amman midnight |
| FR-ATT-14 rounding | never round on capture, round at pay time; default nearest quarter-hour symmetric {exact/0.25/0.5/1.0}; applied_at {per_day [default], per_month_total} (±3.25h/26d, DD-16); grace (15min auto, adds nothing) ≠ discretion (PM 0.5–1h = reasoned override w/ ceiling); first-day-back = own reason code | req L162; PRD §5.3.4 L1429–1436, §4.3 L1054–1055 | calculation | rounding + grace_policy |
| FR-ATT-12 two layers | device hours ≠ payable hours; logged adjustment layer between (11h22m→11.5 beside 5h40m→6 proves no rule exists) | req L161; PRD L1438 | calculation | attendance_adjustment |
| FR-ATT-9 alerts | >16h/day alert-never-block · **>24h hard flag** · computed on person day-total **summed across contracts/statements** | req L158; PRD §5.3.5 L1440–1444 | validation | 16 / 24 |
| FR-ATT-5 geo check | two records at two sites vs travel-time matrix from site.geo (Shidiya 4.5h, Attarat 2.25h); queue alert, never auto-reject; Qatrana adjacency must NOT flag | req L154; PRD §5.3.5 L1445 | validation | matrix = data |
| FR-ATT-6/INV-21 OT authorisation | out-of-roster record captured+classified but not payable until accepted; OT premium only under covering authorisation with NOT NULL document_key; unauthorised half persisted, queued, **blocks close by default**; policy {required [default] · required_above_threshold · not_required (reported)} | req L155; PRD §5.3.8 L1455–1487, §3.3 L946 | state/validation | scope_kind, ceiling, retroactive w/ reason |
| FR-ATT-13 mixed sources | per-employee source assignment (Tadamon: manual SITE + 3 «يوجد بصمه» on Phosphate devices); Cementra device = deployment decision | req L163; PRD §5.3.6 L1447–1449 | config | — |
| Import idempotency | batch checksum; re-import no-op; source retained; reversal only by compensating batch | PRD §5.3.7 L1451–1453 | import | — |
| Badge quarantine | unknown → quarantine, never dropped/auto-created; ambiguous → quarantine; foreign_candidate = evidence not verdict — badge resolving to live person raises department_string_mismatch | req §7-13 L368; PRD §3.5 L985–991, INV-18 L943 | state | resolution_status |

### D5 — Classification engine

| Rule | Statement | Source | Type | Parameters |
|---|---|---|---|---|
| BR-1 identity | R=PH ⇒ all A holiday · R=0 ⇒ all A rest-day · else basic=MIN(A,R), OT=MAX(A−R,0); **basic+OT+rest+holiday=A hard CHECK, violations block** (BR-21) | req §4.4 L167–172, L291, L327; PRD §5.4.1 L1498–1511 | calc+validation | R, A |
| BR-2 multiplier matrix | monthly 1.0/1.25/1.5/1.5 · shifts 1.0/1.25/1.25/1.5 · daily hourly/per-site/plain/none · unworked-PH monthly-only; **every cell a shipped default resolving to person** | req §4.4 L174–184; PRD §5.4.2 L1513–1527 | calculation | ph_multiplier 1.5 (BR-25), rest_day_multiplier 1.5/1.25/1.0 by type (v1.1), ot_rule |
| BR-3 premium denominator | defaults to basic denominator (kills GAS inversion PH 1.754 < basic 1.859–2.014); config check rejects denominator inversion; negotiated flat OT below basic (Shidiya 1.75 vs 1.00) = acknowledged **warning**, not rejection | req L293; PRD §5.4.2 L1529–1531, L953 | validation | (basic_denom, premium_denom) |
| BR-5a midnight/PH split | date stays entry day; classification splits at local midnight as **second pass** over BR-1 output; draw order bucket_source {overtime_first [default], basic_first}; **mandatory per-occurrence priced choice, logged, even when default applies**; reverse orientation (entry day = PH): no bucket ambiguity, PH day keeps carried R (PD-349) | req L186–188, L296; PRD §5.4.3 L1533–1572 | calc+state | delta = h×(ph−ot)×rate per crossing |
| BR-20 always classify | shutdown flat engine still classifies against declared standard day (12h) so BR-1 holds; surfaces plain-rate OT hours | req L332; PRD §4.3 L1040–1042 | calculation | standard_day_hours |
| BR-21 OT eligibility | overtime_eligible per contract, default true; off ⇒ hours classified, pay grants nothing; continuity promoted from column to hard block | req L327 | validation | — |

### D6 — Payroll

| Rule | Statement | Source | Type | Parameters |
|---|---|---|---|---|
| Displayed-basic identity | basic = shift-hours value + rest entitlement + holiday allowance; division by actual month days (nominal_day_hours × calendar_days; default 8; 8×31=248) | req §4.6 L210; PRD §5.5.1 L1601–1603 | calculation | nominal_day_hours |
| Pay model monthly | salary ÷ (8×cal days) × (basic+rest+holiday allowance); golden case Waleed 600→599 (E1) | req L214; PRD §4.3 L1035 | calculation | calendar_days |
| Pay model shifts | basic × (salary ÷ المطلوب); monthly-varying denominator; premiums on premium denominator (BR-3) | req L215; PRD §4.3 L1036 | calculation | المطلوب 168–204 |
| Pay model daily_wage ×6 | (day_divisor {8,12,16} · rate_source {fixed_site_rate, ratio, personal_hourly, salary_div_days, rate_div_12, personal_flat_day} · ot_rule): Shidiya/JPMC/GAS (basic÷8)×14 + OT flat 1 JD/h · Cementra main ×18/16 · Cementra Other personal 1.125/1.25/2.25 · Golden (basic÷12)×(salary÷27), OT on 290 · Shutdown hours×rate÷12 · Phosphate ≡ shifts | req L216; PRD §4.3 L1037 | calculation | 6 enumerated variants |
| lump_sum / all_or_prorate / flat_cycle | مقطوع fixed while service stands · Tadamon full salary if hours ≥ المطلوب else prorate · shutdown flat, no premiums, classification still runs (BR-20) | req L217, L394; PRD §4.3 L1038–1040 | calculation | threshold_hours, daily_rate, standard_day 12 |
| BR-6a rest entitlement | paid_rest = MAX(0, nominal × **employed_days** − roster_hours PH-incl.) × completion_ratio; monthly-staff only (4× confirmed); weekly = Σworked÷Σavailable **weighted**, week Sat–Thu (IR-2), **available = employee's own pattern days** (v1.1); min_qualifying_days floor (Cementra profile = 3, reproduces E5); monthly = worked÷pattern; none = 1; roster>nominal ⇒ roster_exceeds_nominal queue | req L298–299; PRD §5.5.2 L1605–1657, §4.3 L1048 | calculation | employed_days = contract live days |
| BR-7 248-completion | basic+rest+holiday = 8×cal days ⇒ exactly nominal salary — algebra not policy; cap structurally unbreakable under BR-6a | req L300; PRD L1140, L1648 | calculation | 248 = 8×31 |
| FR-FRI-4 qualifying day | shipped default: any day with basic>0 = full qualifying day (formula practice); overridable per site | req L197; PRD §4.3 L1056 | config | any_basic_hours / min_hours_threshold |
| FR-FRI-5/6 | new hire's first rest allowance full regardless of partial week · worked Friday + completed week ⇒ both actual Friday pay and full ratio (reverses v1.0 FRI-005) | req L198–199; PRD L1655 | calculation | — |
| FR-FRI-9 two-rest-day | falls out of BR-6a (Awni 3-day week = 9.6 exactly) | req L202; PRD L1650 | calculation | 16h/week ÷5 |
| BR-8/FR-FRI-7 holiday allowance | monthly + continuous around PH block + attended ≥ denial_cutoff ⇒ allowance = **Σ PH days' own roster hours** (v1.1, not flat 8) ×1 within basic; worked PH stacks ×1.5 (Hussam 48+14×1.5); discontinuity forfeits whole (Hussam II, Awni = 0) | req L200, L301; PRD §5.5.3 L1659–1698 | calculation | denial_cutoff default 0, Cementra 3; template roster_hours_of_day [default] |
| FR-FRI-8 no double-dip | Friday inside PH span pays via allowance, leaves week count; Golden violation (64h double, 8 people, E7) = positive gate assertion; guard = BR-6a for monthly, **INV-4 per-record uniqueness for everyone else** | req L201; PRD L1700–1702 | validation | — |
| FR-FRI-12 leave × week | parameter on (scope × leave type); shipped: annual ✓ sick ✓ bereavement ✓ **unpaid ✗**; historical rows migrate as-is, never retro-corrected | req L205; PRD L1657 | config | — |
| FR-PAY-15/BR-10a/b leave | balance in **days** (1 day = roster hours of day taken); pay = day's roster hours × basic hourly rate × tier %; tier table open-length with **condition_kind** (14 full / 14 full if hospitalised / 14 half by committee); accrual window per_contract_year (DD-15); carry-over annual yes / sick no (lapses by law); caps symmetric; bereavement = direct grant; reproduces ÷3@248-24h (=salary/31), ÷240 (=salary/30, overpays 3.33% in 31d months — probable defect), full-8h, ÷2 (Tadamon kept per customer decision) | req L222–223, L309–313; PRD §5.5.4 L1704–1731 | calculation | — |
| FR-PAY-1/BR-11 allowances | general = amount × (days basic>0 ÷ pattern days), PH days excluded, 6h transition day counts full; personal never prorated; purpose/bonus per grant; OT-base inclusion deferred (**DD-4**); ⚠ denominator unevidenced: 150÷26×25=144.23 ≠ live 144 = 150÷25×24 (**DD-14**) | req L221, L314; PRD §5.5.5 L1733–1747 | calculation | denominators 13/12/21/25/26/27/31 |
| BR-9a SS coverage | daily/hourly/piece: covered ≥16 days in calendar month; monthly-salaried: always except first month (16+); شفتات/مقطوع as monthly-salaried = **our inference (R6, DD-7)**; six corpus thresholds → six site configurations | req L303; PRD §5.5.6 L1753–1765; req §17 L780–785 | calculation | 16-day threshold; statutory defaults + logged overrides |
| BR-9b day aggregation | COUNT(**DISTINCT** entry_date) per person across every site/statement/cycle per calendar month; architecture, not configurable (عتويل = 31 not 62) | req L304; PRD L1755, L1778 | calculation | — |
| BR-9c/9d/9e SS details | one subscription per person (INV-20; posting slip via ss_allocation {primary_contract [default]/highest_pot/earliest_active}) · wage ceiling **3,733 JOD 2026** (3,668 2025, indexed) · pot-vs-pay divergence = warning requiring reason · **negative net blocked** → reasoned decision · zero never satisfies COUNT | req L305–307; PRD L1762–1786 | validation | 7.5% / 14.25% |
| FR-PAY-4 tax & EOS | income tax: effective-dated brackets **not in corpus — DD-5 blocks P5**; EOS = years_of_service × last_wage, needs hire date (FR-MIG-2); DD-6 (gratuity survival for SSC-enrolled) sets migration scope | req L225; PRD L1788–1792 | calculation | brackets TBD |
| FR-PAY-10/BR-12 advances | central voucher-keyed ledger (INV-17 NOT NULL person key — 16/206 numberless = 780 JOD lost); multi-advance; installments (=1000/3); balance excludes future installments (Tadamon 2,650 mirage); ledger↔withheld must balance (6,470 «سلم لم توزع»); review may adjust (50→40) | req L232, L315; PRD L1794–1798 | calc+validation | — |
| Advance recovery | no payslip for N periods (default 2) → in_recovery queue → detected→contacted→deduction_scheduled→escalated→legal→closed; re-entry auto-resumes; write-off = top permission + reason + **second approver** | PRD §5.5.6 L1800–1812 (v1.1) | state machine | N configurable |
| BR-13/FR-PAY-6/INV-6 truncation | TRUNC(net,2) cut-not-rounded (7 files); **exactly two truncation points**: payslip_line → NUMERIC(18,4); settlement.net_payable → TRUNC 2; lint bans round/toFixed on Money | req L228, L316; PRD §3.3 L931, §5.5.9 L1856 | calculation | — |
| FR-PAY-8 فروقات | typed settlement categories ±, free-text rejected; recurring: +21.75 (SS refund month), +12.083 (one M-day of 290), −40 clawback | req L230; PRD §5.5.7 L1816 | validation | typed categories |
| FR-PAY-11 mid-cycle change | hours before effective date old rate, after new; **effective day itself paid at OLD rate in both dated cases — shipped default, confirm (DD-9)** | req L233; PRD L1818 | calculation | — |
| FR-PAY-16/BR-19 free-date cycle | first-class entity: declared start; end planned-editable **or** open-closed-by-decision; work packages w/ own client+PO (not single-client); population; pay model; advance batch; **one settlement entity** carrying the only net_payable (TRUNC once); three "closings" separated: monthly accounting close per dept · settlement at cycle end · thresholds on calendar month; closed month blocks cycle posting w/o authorised reopen; late corrections via فروقات | req L234–235, L322–326; PRD §5.5.8 L1820–1836 | state machine | observed 13 Apr–17 May |
| BR-18/IR-8 routing | «على راتبه» and «نقل» = `internal_transfer` records: source stays visible, status transferred, zero payable; target typed line; double payment impossible by construction; duplicate detector reads the table | req L321; PRD L1836 | state machine | — |
| FR-PAY-9/FR-WFL-5 versions & close | compute → v1 audit → v2 post-audit → v3 payment → per-employee per-line diff («أخاف حدا يعدل وما أعرف») → close snapshot (dept × month) → payment; two-step close (accountant proposes, finance/HR approves); target day = alert not lock; post-close edit = top permission + reason + log | req L231, L247; PRD §5.5.9 L1838–1847 | state machine | — |
| FR-PAY-17 disbursement | channel ≠ status (structural); «موقف» actually holds: excluded from payment file, parked in visible suspense (INV-13 — today 568.33 sits in a disbursed total, I3); per-channel schemas: bank IBAN+Swift+lookup · wallet provider+phone · علاونة exchange house + recipient reference (today nothing against 141,220 JOD, I6) · cash voucher+signature; applier ≠ lifter (INV-14); wallet ships full channel; legal_entity dimension initialised to one | req L226–227; PRD §5.5.9 L1849–1857 | state+validation | channels {bank, cash, علاونة, محفظة} |
| FR-PAY-13 cross-statement | aggregate per person for SS thresholds; prevent double-paid day via detector + per-record uniqueness (not (person,day) constraint — v1.1 INV-4 restated) | req L237; PRD L1857, §3.3 L951 | validation | — |

### D7 — Workflow & approvals

| Rule | Statement | Source | Type | Parameters |
|---|---|---|---|---|
| FR-WFL-1 chain | created → supervisor → client rep → HR → payroll; 5-station minimum, extendable per client/dept; dept engineer ≠ site manager | req L243; PRD §5.6 L1865–1881 | state machine | station_sequence |
| FR-WFL-2 client portal | external user scoped to own site/dept; approve/reject; daily+monthly sheets w/ history; selective per dept; rotating + dual approvers | req L244; PRD L1882 | permission | client_approval_enabled |
| FR-WFL-3 rejection | one worker, one day, mandatory reason, non-blocking, steps back **exactly one station** (v1.1: HR rejection no longer discards client approval), never modifies the number | req L245; PRD L1883 | state machine | — |
| FR-WFL-4 decoupling | payroll pays on schedule; client delay hits **invoice only**; client-side aging escalated to commercial owner as days-of-revenue-pending | req L246; PRD L1884, L1896 | state machine | — |
| Bulk approval | approve-all-except-flagged primary action (456×31 = 14,136 person-days/station); per-person-day audit (approval_batch + approval_action); bulk separately permissioned; oversized batch requires viewing exceptions | PRD §5.6 L1887–1892 (v1.1) | permission/state | batch size threshold |
| SLAs/escalation | station turnaround_sla_hours + escalates_to_role; queue kinds: queue_sla (due_after_hours default 48h, escalates_to dept head, blocks_close); unauthorised_overtime + negative_rest_gap block close; serves ≤3-working-day close target | PRD §5.6 L1894, §4.3 L1067, §1.6 L96 | state machine | per-kind config |
| External identity | invitation-only external realm; re-verification default 90 days, silence suspends; contract expiry cascades; cover = dated delegation, never shared login; person-data reads audited | PRD §5.8 L1984–1990 (v1.1) | state/permission | 90 days |

### D8 — Portals

| Rule | Statement | Source | Type | Parameters |
|---|---|---|---|---|
| FR-EMP-12 employee portal | own data, attendance, slip (basic, rest, holiday allowance, OT by type, allowances, deductions w/ both SS shares, net, remaining advances), advance balance; read-only v1 except leave/advance requests | req L120; PRD §5.10 L2027 | permission | — |
| Portal language | Arabic-first; foreign client reps' language = DD-11 second-tier decision | req L708; PRD L2029, L2340 | config | — |

### D9 — Billing & profitability

| Rule | Statement | Source | Type | Parameters |
|---|---|---|---|---|
| BR-15/FR-BIL-1 dual pricing | one record → payroll at worker rate + invoice at sale rate, no double entry; invoice aggregated by title, no names; classes Regular/OT/OT-Holiday; billing titles may differ (Expact Housekeeping); prices from annual contract; hourly + monthly-lump; `classification_source` names the AMCO exception | req L253, L318; PRD §5.7.1 L1904–1908 | calculation | price_list_item(title, grade, hour_class, rate) |
| INV-19 corrections | issued invoice lines immutable; corrections = new dated lines w/ adjusts_billing_line_id, per contract's correction_policy {credit_note · next_period_adjustment [default] · client_choice}; posted against **period of the work**; credit note: own number, reason, second approver | PRD §5.7.1a L1910–1927, §3.3 L944 | state machine | correction_policy (DD-18) |
| FR-BIL-4 billable flag | per-record billable; «على حساب الشركة» paid-not-billed charged home dept or transferred to benefiting one; surfaces in profitability | req L256; PRD §5.7.2 L1929–1931 | validation | — |
| FR-BIL-2 non-labor | materials, consumables, rented tools, machinery (crane, dump truck), scaffolding, refractories — priced from contract | req L254; PRD §5.7.3 L1935 | calculation | non_labor_item |
| FR-BIL-3 recognition | Friday ratio + paid unworked PH billable in principle per client contract; **default-when-silent undecided (DD-8)** | req L255; PRD §4.3 L1063 | config | billing_recognition |
| FR-BIL-6/billing_ot AMCO | fifth system, hours-only: 3 rows/employee; **all Friday hours → OT-Holiday** ("Holiday" = Friday billing-side); standard day 10h = 8+2; OT by check-out time (19:00⇒2h, 20:00⇒3h; night 20:00→07:00/08:00⇒2/3); tenths-of-hour partials; hh:mm parsing (0.6h signed-total defect must not be inherited) | req L258; PRD §5.7.3 L1933–1955, §4.3 L1064 | calculation | standard_day_hours, checkout_bands, night_bands, weekday_as_holiday, partial_hour_unit 0.1 |
| FR-BIL-7 profitability | invoice vs same-workers payroll cost per period/contract/package; two new lines: special-month gap (FR-ROS-5a(d)) + roster variance (BR-24); <60s on seeded 3-year dataset | req L259; PRD §5.7.4 L1957–1964 | calculation | — |
| FR-BIL-8 parallel sheets | three flat-rate families unexplained (Maint 2.5/3.125 sale-rate · GAS/Cementra 248/260/280 wage-scale · JPMC dept rates 1.129/1.169) — **س48, the one surviving open question** | req L261; LQ L24–30 | import rule | — |

### D10 / D11 — Reporting & migration

| Rule | Statement | Source | Type | Parameters |
|---|---|---|---|---|
| Report generator | semantic layer (Arabic-labeled read models) + template designer (reuses Layer-1 targeting UI) + Excel/PDF export; totals w/ explicit row counts (INV-9); templates = **customer's new forms, not yet arrived («انسَ القديم») — largest external dependency (R10)** | req L282; PRD §5.9 L2011–2017 | — | — |
| Fixed reports | profitability per contract/package · roster variance · special-month gap · exceptions & overrides ledger (RP-3) · SS coverage/override exceptions · advances reconciliation · opening-balance reconciliation · cleaning report per batch · cross-statement duplicate surveillance · payroll version diff | PRD §5.9 L2019 | — | — |
| FR-MIG-1 opening balances | plan-level, not single numbers: advance plans w/ schedules · withheld-unvouchered suspense (6,470) · held-employee suspense (568.33) · leave balances **with accrual anchor** · registered insurance salary · hire date (+ enrolment date if DD-6) · in-flight internal_transfers & open review items; as-of date + reconciliation vs customer control totals | req L273; PRD §5.11 L2043–2054 | import | 650 employees ≈ 45–65 person-hours |
| FR-MIG-2 hire date | mandatory minimum history; without it EOS silently returns zero (records back to ~2017) | req L275; PRD L2056 | validation | hire_date NOT NULL |
| Overrides migrate flagged | historical deviations entered as flagged overrides, never facts | PRD §5.11 L2060; R5 | import | ~200 override cells |

### Invariants PRD-INV-1…22 (PRD §3.3 L920–953 — «none of them is configurable»)

| ID | Invariant | Domain | Enforcement |
|---|---|---|---|
| INV-1 | basic+OT+rest+holiday = actual, every classified day | D5 | CHECK on day_classification |
| INV-2 | المطلوب never persisted | D3 | no write path; projection refreshed inside payroll transaction; CI grep incl. synonyms (v1.1) |
| INV-3 | no overlapping pattern assignments per contract | D3 | EXCLUDE gist; transition day via transition_day_override |
| INV-4 | same work never paid twice | D6 | UNIQUE(attendance_record_id) on payable lines (preventive) + cross-statement **detector** reading internal_transfer (detective — §8.1 L2373) |
| INV-5 | no IEEE-754 float on money/hours | DX | int seconds; NUMERIC(18,4); value types + lint |
| INV-6 | truncate only, at two declared points | D6 | one truncation fn; lint bans round/toFixed |
| INV-7 | absence one representation; zero never satisfies a count | D6/D4 | NULL vs 0; counts read existence/day_kind (G4: −59.62) |
| INV-8 | no name-keyed joins; no free-text terminal verdict on a person | D2/D4 | person_id joins; foreign_candidate = evidence (A5, C9) |
| INV-9 | aggregates filter-proof and range-proof | D10 | server totals w/ row counts (L2: 42,368 hidden) |
| INV-10 | nothing hard-deleted | DX | DELETE revoked; archival = status |
| INV-11 | every parameter resolves to a value | D0 | §4.6 completeness check blocks activation |
| INV-12 | negative net never persisted; evaluated on summed net across sibling slips | D6 | run halts slip into decision queue (BR-9e) |
| INV-13 | held (موقف) amount never enters a payment file | D6 | payment file reads status=normal; suspense_balance (I3: 568.33) |
| INV-14 | hold applier cannot lift it | D7/D6 | held_by ≠ released_by |
| INV-15 | activated rule version never edited | D0 | UPDATE blocked; fork successor |
| INV-16 | premium denominator never above basic denominator | D5/D6 | config-time validation; rate-below-basic = acknowledged warning (Shidiya 1.75/1.00) |
| INV-17 | every advance voucher carries a person key | D6 | NOT NULL + FK (H4: 780 JOD) |
| INV-18 | unknown badges quarantined, never dropped/auto-created | D4 | resolution_status=quarantined + queue (C9) |
| INV-19 | issued invoice's billing lines immutable | D9 | UPDATE/DELETE blocked; corrections = new dated lines (v1.1) |
| INV-20 | one SS deduction + one tax line per person-month | D6 | person_month_deduction UNIQUE(person, year_month, line_type); posting via ss_allocation (v1.1) |
| INV-21 | no OT priced at premium without authorisation carrying a document | D4/D5 | document_key NOT NULL; authorised/unauthorised CHECK (v1.1) |
| INV-22 | roster_hours (PH-incl.) ≠ required_hours (المطلوب, PH-excl.) | D3/D6 | distinct types + lint (v1.1; conflation = 3.2%/PH) |

---

## 3. Workflows and state machines

| Entity | States / transitions | Triggered by | Domain | Pointer |
|---|---|---|---|---|
| Attendance record | captured (source-flagged) → suggested/edited → supervisor → [client rep, optional per dept, 1–2 rotating] → HR → payroll intake; rejection = one worker-day one station back, reasoned, never modifies number; roster edits re-open only touched approved days | creator / supervisor / client rep / HR | D4/D7 | req §6 L338; PRD §5.6 L1865–1883 |
| Review queue item | kinds: attribution_ambiguous · unpairable punches (aging) · unauthorised_overtime (**blocks_close**) · negative_rest_gap (**blocks_close**) · roster_exceeds_nominal · negative-net decision · midnight_ph_choice · geographic_implausibility · quarantined badge · advance_recovery · department_string_mismatch; per kind: due_after_hours (48h), escalates_to (dept head), blocks_close | cleaning, attribution, classification, payroll run | D4/D5/D6/D7 | PRD §4.3 L1067, §5.6 L1894, §5.3.8 L1478 |
| Monthly close (dept) | compute → v1 audit → v2 post-audit → v3 payment → diffs → close snapshot → payment file; post-close locked; reopen = top permission+reason+audit; two-step: accountant proposes, finance/HR approves; target day = alert not lock | payroll accountant → finance/HR | D6/D7 | req §6 L340; FR-WFL-5 L247; PRD §5.5.9 L1840–1847 |
| Free-date (shutdown) cycle | client request → bulk mobilization (badges pre-provisioned) → daily statements per package/PO → per-calendar-month halves (each closes with its month) → consolidation → **one settlement at cycle end**; end planned-editable or open-closed-by-decision; out-of-window attendance alerts; late corrections via فروقات | cycle authority (monthly-close role family) | D6 | req §6 L348; FR-PAY-16 L235; BR-19 L322–326 |
| Advance | window → request → review (50→40) → approve → voucher (channel recorded) → same-month deduction / installments → balance (excludes future installments) | employee / payroll | D6 | req §6 L342; FR-PAY-10 L232 |
| Advance recovery | detected (no payslip N periods, default 2) → contacted → deduction_scheduled → escalated → legal → closed/recovered (auto on reappearance); write-off = top permission + reason + second approver → exceptions ledger | system detector | D6 | PRD §5.5.6 L1800–1812 |
| Payment status | normal → موقف (excluded from payment file, suspense) → release; termination: موقف للمخالصة → تمت المخالصة; «على راتبه» = internal_transfer routing | holder (applier ≠ lifter, INV-14) | D6 | req §6 L344; FR-PAY-17 L227; BR-18 L321 |
| Employee lifecycle | field-captured draft (cannot hold contracts/payments) → HR approval → active (effective-dated contracts/title/rate changes) → suspension/settlement → archive (no hard delete); merge preserves history + redirect | site engineer, HR | D2 | req §6 L346; PRD §5.1 L1251 |
| Leave request | request → in-system approval → pay capped at balance (all types symmetric); balances in days, accrual window per contract year | employee (portal), approver | D6/D7 | req FR-PAY-2 L222; PRD §5.5.4 |
| Roster plan | cycle defs → generated monthly slices (boundary splits included) → dated assignment segments → المطلوب computed never stored; flip: PM authority, forward-only, transition_day_override written, touched days re-approve, optional compensation allowance (off) | PM (FR-ROS-6a), HR, payroll | D3 | req §6 L350; PRD §5.2.2 L1299–1318 |
| Rule set | draft → blocking dry run (per-employee money diff) → activated (immutable; edit forks successor) → superseded; author ≠ activator | rule author / activator | D0 | PRD §4.4 L1079–1084, §7.3 L2300; INV-15 |
| Invoice | draft → issued (lines immutable, INV-19) → corrections: credit note (own number, reason, second approver) or next-period adjustment, posted to period of work; credited/superseded visible on face | billing/finance | D9 | PRD §5.7.1a L1914–1927 |
| External user | invited (external realm) → active → re-verification 90d (silence ⇒ suspended) → offboarded / contract-expiry cascade; cover via dated delegation | commercial owner / client admin | D0/D7/D8 | PRD §5.8 L1984–1990 |
| Import batch | checksum-stored; re-import no-op; reversal only by compensating batch | ingestion | D4 | PRD §5.3.7 L1451–1453 |

---

## 4. Cross-domain dependencies

| Producer → Consumer | What flows | Pointer |
|---|---|---|
| D1 → D9 | sale rates per title/grade/hour-class; invoice templates; holiday recognition; correction_policy | req FR-BIL-1 L253; PRD §3.2.1 L305–317 |
| D1 holiday calendar → D3/D5/D6 | PH days leave المطلوب (BR-4); holiday classification; allowance length = calendar data (BR-22) | req L204, L328; PRD L408–410 |
| D2 → D3 | assignments per (person, contract); rates on contract | req FR-EMP-2 L108; PRD §3.2.3 L381 |
| D2 → D4 | punch→contract attribution chain (FR-EMP-15); per-employee source assignment (FR-ATT-13) | req L110, L163 |
| D2 → D5/D6 | FR-EMP-16 dual layers; pay/bill per contract; SS one subscription per person (BR-9c/INV-20) | req L111, L305 |
| D3 → D4 | suggested fill from roster; roster-aware pairing ≤20h | req FR-ATT-3 L152; glossary «المقترح» L82 |
| D3 → D5 | R per day drives BR-1; transition_day_override read before segment | PRD §5.4.1 L1500, §5.2.3 L1337 |
| D3 → D6 | المطلوب = shifts denominator + all_or_prorate threshold; roster_hours (PH-incl.) = BR-6a gap input; INV-22 keeps them apart | req L215, L298; PRD §5.5.2 L1618, §3.3 L947 |
| D4 → D5 | actual hours A (exact minutes; rounded only at pay time); authorised/unauthorised OT split | req FR-ATT-14 L162; PRD §5.3.8 L1466 |
| D4/D5 queues → D6 close | unauthorised_overtime & negative_rest_gap block close; others age/escalate | PRD §4.3 L1067, §5.6 L1894 |
| D5 → D6 **and** D5 → D9 | classification computed once; payroll and billing are **siblings** (BR-15 as module boundary; classification never imports payroll) | PRD §2.3 L229, §5.0 L1217 |
| D9 AMCO exception | AMCO billing hours derive from billing_ot (checkout-time), not day_classification — declared via classification_source | PRD §5.7.1 L1908, §5.7.3 L1939 |
| D7 → D6 | two-step close approval (FR-WFL-5); payroll decoupled from client approval (FR-WFL-4) | req L246–247 |
| D7 → D9 | client approval delay blocks the **invoice** only; aged as days-of-revenue-pending | req L246; PRD §5.6 L1896 |
| D6 + D9 → D9 | invoice vs payroll cost per period/contract/package; roster-variance (BR-24) & special-month-gap (FR-ROS-5a) lines | req FR-BIL-7 L259; PRD §5.7.4 |
| D11 → D6 | opening balances seed advances/leave/SS pot; hire date gates EOS (FR-MIG-2) | req L273–275; PRD §5.11 |
| D0 → D3/D4/D5/D6/D9 | all parameters resolve through scope chain with trace; rules also drive attendance policies (rounding, grace, ot_authorization) | PRD §4.2 L1011; module map L208–226 |
| D0 audit → all money modules | append-only audit; reasoned overrides (BR-16) reproducible in reports (exceptions ledger RP-3) | req L319; PRD §5.8 L1992 |
| D8 ← D4/D6 | client portal approves daily/monthly sheets; employee portal reads slip/advance balance | req FR-WFL-2 L244, FR-EMP-12 L120 |

---

## 5. Per-site parameter matrix (req §9.1 L390–417 — what QA fixtures must vary)

Every parameter has ≥2 observed live values; hardcoding any reproduces the Excel chaos (req L388).

| Parameter | Observed value sets | Pointer |
|---|---|---|
| Pay model per attendance type | monthly (÷8×cal) · shifts (÷المطلوب, premiums ÷248) · daily-wage ×6 · Tadamon all-or-prorate · shutdown flat ÷12 · lump-sum | req L394 |
| Daily-wage day divisor | 8, 12, 16 | req L395 |
| Daily-wage rate source | fixed site rate (14) · ratio (18/16) · personal hourly column · salary÷27 · rate÷12 · personal flat day-rates (20/11h) | req L396 |
| OT rule | ×1.25 on ÷248 · flat 1 JD/h · same-rate (no premium) · manual JD amounts · ×1.5 personal deals · dropped for monthly at JPMC (س49 → BR-21) | req L397 |
| Rest-day/PH multipliers | 1.5/1.5 monthly · 1.25/1.5 shifts · 1/— daily · 1.25-PH dormant variant (BR-25); PH definition configurable | req L398 |
| Rest-pay proration (BR-6a) | weekly (Sat–Thu, worked÷available, weighted, min_qualifying_days) · monthly (worked÷pattern) · none | req L399; PRD §4.3 L1048 |
| Leave counts toward rest week | per (scope × leave type); shipped: annual ✓ sick ✓ bereavement ✓ unpaid ✗ (FR-FRI-12) | req L400 |
| Eid lump | 48h @1× · none · via-Friday-channel vs via-PH-branch | req L401 |
| Leave pay (BR-10a/b) | tier table per type, open length (shipped 14 full / 14 full if hospitalised / 14 half by committee); balance in days; day value = that day's roster hours | req L402 |
| Leave-type attributes (FR-PAY-15) | accrual · carry-over & expiry (annual yes / sick no) · cap · documentation · direct grant | req L403 |
| SS threshold/base/counter | statutory defaults per BR-9a w/ logged overrides; base 290 / full salary / manual pot; counter 30-day vs 31-day (G8); **day aggregation across statements not a parameter (BR-9b)** | req L404 |
| SS wage bounds (BR-9d) | effective-dated, annually indexed; ceiling 3,733 JOD (2026) | req L405 |
| Shift handover moment (FR-ROS-3a) | per shift type; inside window ⇒ split (12:00 in 06:00–18:00 ⇒ 6+6); edge ⇒ whole transfer | req L406 |
| Transition-day rule on flip (FR-ROS-6b) | double_shift · enforced_rest · split_at_handover [default] | req L407 |
| Free-date cycle end (FR-PAY-16) | planned-and-editable **or** open, closed by decision | req L408 |
| Midnight/PH crossing (BR-5a) | site default + mandatory per-occurrence logged choice; bucket_source {overtime_first [default], basic_first} | req L409; PRD §4.3 L1062 |
| Allowance proration denominator | pattern days (13/12/21/25/26/27/31); ⚠ DD-14: live 144 fits 150÷25×24, not 150÷26×25 | req L410; PRD §5.5.5 L1736–1741 |
| Rounding / truncation | TRUNC(net,2) everywhere; minute-rounding nearest-quarter symmetric default; applied_at {per_day [default], per_month_total} (DD-16) | req L411; PRD §4.3 L1054 |
| Payment channels | bank / cash / علاونة / محفظة, each with own data schema (FR-PAY-17) | req L412 |
| Approval chain | 5-station minimum, extendable; client approval on/off per dept; 1–2 rotating client approvers | req L413 |
| Special months | per-month per-pattern hour adjustments, either direction; payroll vs billing faces per client | req L414 |
| Billing | sale rates per title/grade from annual contract; billing-title mapping; holiday/Friday recognition per client; billable defaults | req L415 |
| Qualifying-day threshold | any-hours (formula practice, shipped default) vs judgment (manual practice) | req L416 |
| Grace periods | 0.5–1h discretionary (PM) vs distinct first-day-back grace; ceilings per FR-ATT-14 | req L417 |

**Per-employee overrides, all observed live (req §9.2 L419–421):** registered insurance pot (may exceed salary) · SS enrollment flag & threshold override · personal roster patterns · personal flat rates & deals · personal fixed allowances · fingerprint exemption · channel + coordinates · leave balances/credits · «على راتبه» routing · suspension states.

**Site evidence anchors for fixtures** (req §10 groups; §4.6 L216): **Phosphate** — 403-day plan, A1 168/B1 204, machine-backed 99.6%, shifts model · **Maint** — monthly 8h+1.25 OT, client roster 12×2 (BR-24 gap), slot-based rest practice · **Golden** — daily_wage, 16h guards S1/S2 (256/240h), Eid as plain rest (B7), double-dip violation (E7) · **Cementra** — no machine evidence, multi-contract population, stepped Friday scale floor 3 (E5), denial_cutoff 3 · **GAS** — mirrored GAS1/GAS2, premium-denominator inversion (D6) · **JPMC** — M1 176h / M2–M5 216h / K 248h (B8), deleted-OT rows (D3), wallet channel (I4) · **Shutdown** — flat ÷12, 9 packages, 2 client entities, 456 rows, no SS (G7) · **Tadamon** — all-or-prorate, template grid (C8), ÷2 sick (F3) · **AMCO** — billing_ot by checkout time, 31 signed daily sheets (FR-BIL-6).

---

## 6. Contradictions, open questions, ambiguities

### 6.1 The surviving open question (req §14 L667–677; LQ L20–32; PRD §11.1 L2574–2578)

| Id | Question | Sources | Domain | Status |
|---|---|---|---|---|
| س48 (reframed) | «Is there any statement, report or document you produce regularly today that did not appear in the thirteen files?» — the parallel-statement families (K1–K3) may be a **missing function**; JPMC family's hours derive from no known source | req L673–677; LQ L22–30; PRD L2574–2578 | D9/D10 | **OPEN — the only one; not about how the system should work** |

### 6.2 Dropped by the manual-migration ruling (req §14 L671, L693–702)

All about the past, not the system — "whoever enters it decides": **س53** (عتويل rate authority) · **س56** (which filtered total was disbursed) · **س57** (Tadamon source authority / «يوجد بصمه») · **س58** (6,470 gap, opening advance balances) · **س59** (shutdown rate conflicts) · **س60** (1.25-PH deal holders — survives only as a migration fact; rule half closed by BR-25) · **س61** (AMCO invoice basis & SV-substitution rate). **س64** reclassified: not a question but a **delivery + design dependency** (BioTime settled; Cementra device gates concurrency validation §7-2). Status: dropped/reclassified (req L689).

### 6.3 Closed in the decision rounds (status: decided — QA tests the *decision*, not the old question)

**Closed (20):** س1 → BR-5a · س2 → FR-ATT-14 · س6 → FR-ROS-3a/3c/6a/6b · س7 → FR-ROS-5a · س10 → FR-FRI-12 · س25 → FR-WFL-5 · س31 → FR-PAY-17(f) legal-entity dimension · س37 → BR-9a–e · س38 → FR-PAY-17 · س39 → FR-PAY-16/BR-19 · س47 → FR-EMP-14 (dissolved) · س50 → BR-10a/b + FR-PAY-15 · س51 → BR-6a · س54 → FR-EMP-15/16 · س55 → BR-23 (dissolved arithmetically) · س62 → BR-24 · س63 → BR-3 · rule halves of س49 (BR-21), س52 (BR-22), س60 (BR-25). Pointer: req §14 L687; rule texts in req §4/§5.

### 6.4 Unresolved contradictions — both sides documented; do not silently pick (req §15 L726–735)

| # | Contradiction | Sources | Domain | Status per source |
|---|---|---|---|---|
| 1 | Eid marked PH (Maint/Cementra) vs plain rest (Golden); Friday-inside-Eid paid twice at Golden vs v3 no-double-dip | req L728; cases B7/E7; DA §E.6 | D3/D6 | migration half of س52 dropped; rule settled (BR-8/FR-FRI-8); Golden money = gate assertion (PRD §8.2 row 2) |
| 2 | عتويل's rates: source 2.25/2.25 vs payroll 1.25+2.25 vs month-swap | req L729; case A2 | D2/D6 | dropped (س53) — manual migration decides |
| 3 | Tadamon attendance: SITE vs SALARY vs fingerprint; pattern T 260 vs 310 | req L730; case C8 | D4 | dropped (س57) |
| 4 | Shutdown DATA two price layers Δ84,500; consolidation silently "fixing" rate-4 | req L731; cases J4/J5 | D9 | dropped (س48/س59) except the function question |
| 5 | JPMC monthly OT deleted vs its own continuity column (385.5h ≈ 1,185 JOD) | req L732; case D3 | D6 | rule settled (BR-21); money half = gate assertion row 1 |
| 6 | Filtered/partial totals vs real sums in three files — which was paid | req L733; case L2 | D10 | dropped (س56) |
| 7 | Column headers bound to opposite hour classes («ساعات الإجازة الرسمية» holds rest-day work) | req L734; case L1; DA §E.7 | D10/D11 | standing negative requirement |
| 8 | v1.0 FRI-005 (no Friday stacking) reversed by v3 §5.6 — **never implement from v1** | req L735; DA §B.2.1 | D6 | resolved in v3's favour |

### 6.5 Deferred business decisions (PRD §11.2 L2584–2603 — eighteen, owned, phase-gated; each changes somebody's pay)

| Id | Decision | Needed by | Domain |
|---|---|---|---|
| DD-1 | Backend stack (NestJS vs .NET; team depth, not decimal) | PM (input to P0) | DX |
| DD-2 | Hosting on-prem vs Jordan cloud (8–12wk procurement) | PM | DX |
| DD-3 | Qualifying-day value per site (ships any_basic_hours) | P5 config | D6 |
| DD-4 | Do allowances enter the OT base? (never answered) | **before P5 opens** | D6 |
| DD-5 | Income-tax brackets/exemptions — **absent from corpus; tax cannot be built without them** | **before P5 opens** | D6 |
| DD-6 | EOS formula + gratuity survival for SSC-enrolled staff (sets migration scope) | **before P5 opens** | D6/D11 |
| DD-7 | SS treatment of شفتات/مقطوع (our inference, R6) | **before P5 opens** | D6 |
| DD-8 | Billing default when contract silent on Friday/PH recognition | P7 | D9 |
| DD-9 | Mid-cycle rate change: effective day at OLD rate intended? | **before P5 opens** | D6 |
| DD-10 | Cash rounding · allowance cap >100% · holiday-calendar admin · exempt-list ownership · invoice numbering/tax/currency | P5–P7 | D6/D9 |
| DD-11 | Portal language for foreign client reps | P6 | D8 |
| DD-12 | Migration depth & parallel-run duration | P8 | D11 |
| DD-13 | Record-retention duration (س35, customer-deferred) | before go-live | DX |
| DD-14 | Allowance proration (denominator, numerator) — live example doesn't evidence its formula (144 = 150÷25×24, not 150÷26×25) | **before P5 opens** | D6 |
| DD-15 | Leave-tier accrual window (per_request allows tier reset; ships per_contract_year) | **before P5 opens** | D6 |
| DD-16 | Rounding applied_at: per day vs month total (±3.25h/26d) | P5 config | D4/D6 |
| DD-17 | midnight_ph bucket_source (ships overtime_first) | P5 config | D5 |
| DD-18 | Invoice correction policy per contract (INV-19) | P7 | D9 |

**Deliverables awaited (PRD §11.3 L2605–2614; LQ L51–59):** new report templates («انسَ القديم» — most urgent, gates P8) · BioTime credentials (P3) · Cementra device decision (P3 config + concurrency gate) · reconciliation control totals (P8) · June 2026 files + Attarat/Phosphate months 5–6 (P5 gate) · warehousing-module meeting (future scope).
**Findings for the record (PRD §11.4 L2616–2620; req L679; LQ L36–47):** the six financial findings, each doubling as a §8.2 bucket-(b) positive assertion; two of six had no delta computed (456-worker SS figure must be computed before P5's gate; diverging pots asserted as warnings).

### 6.6 `docs/PRD copy.md` diff result

Raw `diff` = **18 lines total**: the copy is a near-current v1.1 snapshot (already contains "685 calendar days", bucket_source, 191 "v1.1" markers vs 192 in PRD.md) — **not** the v1.0 original its name suggests. Sole difference: PRD.md adds the **BR-5a reverse-orientation block** (entry day = PH crossing out; `PD-349`, resolves `P4-Q1`; §5.4.3 L1557–1568) and rewords the forward-orientation sentence (L1538) to reference it. Nothing else differs.

### 6.7 PRD review (مراجعة PRD v1.0) — findings and their fate in current PRD.md

The review audited PRD **v1.0**; current PRD.md (v1.1) is largely its fix list implemented. QA should treat each finding as a regression-test target:

| Review item | Finding (v1.0 defect) | Fixed in v1.1? |
|---|---|---|
| §1.1 | INV-4 unique (person, entry_date) forbids the two-contract person half the design rests on | **Yes** — per-record uniqueness + detector (§3.3 L951) |
| §1.2 | flat 8h holiday allowance breaks the 248 cap (256 = 103.2%) | **Yes** — allowance = day's own roster hours (§5.5.3 L1666–1694) |
| §1.3 | BR-6a gap could go negative (Golden 256 roster) | **Yes** — MAX(0,·) + roster_exceeds_nominal queue (§5.5.2 L1638) |
| §1.4 | unweighted weekly ratio: absence cost 1.33h vs 4h by calendar position; 0/0 on May 2026 | **Yes** — weighted by available days (§4.3 L1069) |
| §1.5 | Cementra 3-day floor missing from weekly template | **Yes** — min_qualifying_days (§4.3 L1048) |
| §1.6 | SS day aggregation counted days twice (62 in a 31-day month) | **Yes** — COUNT(DISTINCT entry_date) (§5.5.6 L1755) |
| §1.7 | no rule deciding which slip carries the SS deduction (double deduction 75 JOD) | **Yes** — ss_allocation + INV-20 (§5.5.6 L1767–1780) |
| §2.1 | INV-16 as written rejects Shidiya/JPMC/GAS configs the §8.2 gate must reproduce | **Yes** — narrowed to denominator inversion (§3.3 L953) |
| §2.2 | transition day unrepresentable under INV-3 (6h lost per flip) | **Yes** — transition_day_override (§5.2.2 L1320) |
| §2.3 | completeness check blind to person-scope rules; §4.2 tie fell through to rule_id | **Yes** — cohorts derived from data; ties halt (§4.2 L1023, §4.6) |
| §2.4 | INV-2 holes: stale materialized projection; threshold_hours in jsonb; grep beatable | **Yes** — three mechanisms incl. in-transaction refresh (§3.3 L927) |
| §2.5 | badge validity tested on punched_at, not entry day | **Yes** — entry_date (§3.5 L989) |
| §2.6 | midnight split didn't say which bucket holiday hours come from | **Yes** — bucket_source (§5.4.3 L1541) |
| §2.7 | INV-8 contradicted by foreign-candidate mechanism (hours leave payroll silently) | **Yes** — foreign_candidate = evidence, never terminal (§3.5 L991) |
| §3 (8 rows) | confirmed [C] requirements with zero design: FR-ATT-6 · rest_day_multiplier · IR-8 «نقل» · FR-EMP-11 · FR-PAY-14 · FR-ATT-5 geo · FR-BIL-6 AMCO template · advance-recovery states | **All yes** — §5.3.8/INV-21 · §4.3 rest_day_multiplier · internal_transfer · fingerprint_exempt_policy · flip allowance · §5.3.5 · billing_ot · §5.5.6 recovery |
| §4 | product gaps: no IAM entities · no bulk-approve ergonomics (14,136 person-days/station) · no SLA/escalation · no post-issuance invoice correction · opening balances as single number · partitioning not in P0 · no rule-template versioning policy · no perf/security/accessibility testing | **All addressed** — §3.2.9 · §5.6 · queue_sla · §5.7.1a+INV-19 · §5.11 plan-level · §7.4 + P0 gate · §8.5 Layer 5 |
| §5 | plan: P9 arithmetically impossible; zero float; DD-1/DD-2 circular in P0; P6 no case bank; FE/QA capacity off by a factor; corpus staleness at go-live | **Yes** — PM phase, P9=165d, P8b/P10, 15% contingency, Group M, 3FE/2QA, statutory revalidation §8.4 (PRD §9 L2469–2505) |
| §6 | screens: catalog too thin; T-1 unbuildable from one line; 4 encodings compete per cell; DS-54 vs DS-56 irreconcilable; RTL day-axis undecided; DS-12/21/41 uppercase breaks Arabic | **Partially** — §6.0 decisions + T-1 detailed (PRD §6.0/§6.4.1, another lane); screen depth stays thin by design |
| §7 (13 editorial) | H1–H10 vs H1–H7 · D-id collision (engines vs cases) · phantom FR ids §4.9 · FR-ATT-1 mis-cited for suggested fill · "64h × 8 people" misreading · 144 vs 144.23 (→DD-14) · 577.42 rounding vs INV-6 · impossible 5×6-week May matrix · 3.3% vs 3.23% · ÷240 critique self-contradiction · six-findings/seven-rows · +217.50 combined-share · 1.22 vs 1.226 | **All corrected** in current PRD.md (marked v1.1 inline) |
| §9 untouchables | BR-6a gap derivation · المطلوب projection ban · parallel-run gate with positive assertions · invariant table · payroll/billing sibling law · resolution trace · three-layer reading · يوميات as template value | QA: these are load-bearing; regression tests should protect them |

### 6.8 docs-analysis.md — untracked/unresolved register (DA §B.4 L255–286; §D L368–402; §E L406–425)

DA predates the 16 Aug decision round; most items are **now closed or re-homed** — closure target cited so QA verifies the rule exists rather than re-asking:

- **Closed by the decision round:** punch→title attribution (D3-س8 🔴 → FR-EMP-15) · week start Sat–Thu (D3-س3 → IR-2/FR-FRI-2) · multi-contract OT (D3-س10 → FR-EMP-16) · multi-contract Friday ratio/المطلوب (س13 → BR-23) · 1.25-PH category (س16-tail → BR-25, migration fact only) · S1/S2 16h (س45 → FR-ROS-1) · settlement taxonomy (س46 → FR-PAY-8) · ÷3 origin & May mass-sick anomaly (س36 → BR-10b + migration flag F6) · billing default weekly rest (س28-tail → DD-8) · qualifying-day value (س9 → DD-3) · allowances-in-OT-base (س18 → DD-4).
- **Parked/second-tier (req L708):** cash rounding (D3-س25 → DD-10) · allowance cap >100% (D3-س24 → DD-10) · holiday-calendar administration (D3-س28 → DD-10) · invoice numbering/tax/currency (D3-س40 → DD-10) · profitability dimensions incl. indirect-cost loading (D3-س41 — **partially unanswered**: PRD §5.7.4 defines per contract/package/period; indirect costs unaddressed) · migration depth/parallel-run (D3-س44 → DD-12) · portal language (D3-س51 → DD-11) · exempt-list ownership (D3-س18 → DD-10) · connectivity map per site (س34 — **untracked dangling reference**: v3 §10 points at a questions-file entry that doesn't exist, DA §E.10) · five-file hierarchy mapping (س30 — partially answered only) · peak concurrent admins (D3-س52 — unanswered; PRD §7.1 sizes ~30/~60 from §4.11) · data-audit counterpart (D3-س47) · display-rounding half of D3-س6 (subsumed by FR-ATT-14; display precision = NUMERIC(18,4) per INV-6) · deliberate-duplicates list (D3-س9 — customer deliverable, not recorded received).
- **Never-delivered attachments (DA §B.4.16):** client invoice templates · sale-price tables per contract · deliberate-duplicates list · 2026 official holiday calendar · current paper attendance form · salary-slip sample — none recorded as arrived (device CSVs partially received: Transaction + FILO).
- **DA §E noteworthy survivors:** §E.9 BioLab vs BioTime naming (settled: BioTime, req FR-ATT-10 L159) · §E.10 dangling v3↔left-questions references (connectivity detail, س35 retention — parked but untracked) · §E.16 four v3 rules whose only evidence is v3 itself (employee portal, mid-month rate change, tax/EOS scope, suggested fill — see §7.3).

---

## 7. High-risk areas as the documents flag them

### 7.1 PRD §10 risks R1–R18 (L2541–2564), condensed

| # | Risk | Mitigation committed |
|---|---|---|
| R1 | Regression toward a **stored المطلوب** — killed the previous vendor | INV-2 CI check + P2 gate regenerating 168–204 |
| R2 | Flexibility mandate's inverse: configuration nobody at Tajwal can operate | four guardrails phase-gated; G3 release blocker |
| R3 | Manual migration → hand-keying error on 650+ opening balances, no trace to diff | FR-MIG-1 reconciliation vs customer control totals |
| R4 | Cementra/JPMC/AMCO **no machine attendance evidence**; Tadamon template-generated | evidence ladder in acceptance report; degraded concurrency check; Cementra device = design dependency |
| R5 | ~200 manual-override cells are live money decisions with no audit trail | migrate as flagged overrides, never facts |
| R6 | Statutory readings are **secondary sources** (شفتات/مقطوع SS treatment = our inference) | confirm with SSC/counsel before coding; logged-override defaults |
| R7 | **v2 docs + written customer answers not in repo** — four v3 rules have v3 as only evidence trail | flag at design review; re-confirm at configuration |
| R8 | Fathom auto-summary has **two design-breaking errors** (rates-at-title inverted; OCR misquoted) | never design from it; rates live on contract |
| R9 | Every "configurable" answer is a deferred business decision | §11.2 schedule with owners/phases |
| R10 | New report templates not arrived, gate P8 | build against fixed reports first; escalate now |
| R11 | FILO night-split ingestion has **no verification unit** | P3 deliverable, gated |
| R12 | June 2026 files absent ⇒ cross-month continuity unverified | request files; synthetic month-boundary cases May→July |
| R13 | Float arithmetic on money/hours | INV-5 value types + lint (not a stack argument) |
| R14 | Untracked v1-era gaps (invoice tax/numbering, profitability dimensions — DA §B.4) | surface at design reviews |
| R15 | Corpus is May/July **2026**; at go-live evidence ~20 months old — engine green, parameters stale | statutory revalidation in §8.4 before cutover |
| R16 | P5's seven input decisions (DD-4…7, 9, 14, 15) were due "during P5" | moved to "before P5 opens"; P5 cannot open without them |
| R17 | "One open question" + eighteen decisions mis-paired | §11.1 reframed honestly |
| R18 | Parallel run **doubles customer payroll workload ~2 months**, unbudgeted | named customer owners in PM; P9 sized 165d |

### 7.2 requirements §15 additional risks (L737–750)

Adds explicitly beyond R1–R18: **the flexibility mandate's own risk** — guardrails are load-bearing, drop any and unbounded configuration becomes a faster route to silently-wrong pay (L745) · **manual migration trades import-corruption for untraceable mistyped balances** — without FR-MIG-1's reconciliation report there is no check at all (L746) · **pre-go-live history will not exist** — cross-cutover reports work forward only; EOS is the sharp edge (L747) · §17 statutory readings are secondary sources, confirm before coding (L748) · untracked v1-era gaps surface at design reviews (L750).

### 7.3 Items marked assumed / inferred / not client-reviewed

- **req §13 inferred requirements (L654–665):** IR-1 (SS one subscription — STRONG; now BR-9c) · IR-2 (Sat–Thu week) · IR-3 **withdrawn** (BR-6a) · IR-4 **promoted to confirmed** (BR-7) · IR-5 (enrollment-list model, reframed by BR-9a–e) · IR-6 **superseded** by FR-EMP-16 · IR-7 (parallel-sheet family readings أ/ب) · IR-8 («نقل» explicit transfer — now internal_transfer) · IR-9 **promoted** (BR-9b) · IR-10 (trainee = ordinary contract — now FR-EMP-14 [D]).
- **Evidence ladder (req §2 L59, §11 L626):** machine-backed only Phosphate July (99.6%); paper-backed AMCO (signed monthly total wrong by 0.6h); template-generated Tadamon (33/36 rows zero machine backing; 369.23 JOD unbacked); **no source at all: Cementra (both months), JPMC**. "The file computes correctly" ≠ "the hours are true".
- **Verification-scripts caution (req §11 L632):** the 12 units reproduce the files **bug-for-bug** — evidence extractors, not reference implementations; the §8.2 gate compares against customer files, using the scripts' exception ledgers as explanation source.
- **Four v3-only-evidence rules** (DA §E.16; req §15 L738): employee portal · mid-month rate change · tax/EOS scope · suggested fill — v3 is their only artifact; v2 docs and the written answer round are not in the repo.
- **Money-at-stake ledger (req §11 L630), for QA prioritisation:** JPMC 1,185 unpaid OT · Maint 2,832.64 Eid double-leg + 355.40 over-withheld · Golden 786.96 deleted OT/rest + 142.74 Friday-in-Eid double · shutdown −313.33 underpay + 6,470 unvouchered + 42,368 filter-hidden · Cementra 217.50 SS skipped + 2,586 OT hours flat · GAS 43.50 wrongful SS + 200 undeducted advances + 347.00 denominator loss · Tadamon 1,243.50 paid on zero-recorded attendance.
- **Acceptance architecture (PRD §8 L2363–2461), five layers:** invariant suite (INV-1…22; INV-4 cross-record & INV-9 halves are **detective, not preventive** — the acceptance report must say so) · §8.2 corpus parallel-run gate (12 units; bucket (d) empty blocks phase; ten-row expected-delta table incl. deliberate differences) · §8.3 case bank (Groups A–L corpus-derived; **M authored — weaker evidence, stated**) · §8.4 pilot/UAT (Phosphate pilot — only machine-backed site; ≥2-month parallel run; configuration UAT G3 = release blocker; statutory revalidation) · §8.5 performance/security/access (seeded 3-year dataset; authorisation-matrix suite; pen test before P9; measured DR).

*End of report.*
