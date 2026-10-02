# Tajwal — QA Master Map

**Phase:** discovery only (no tests written, no product code touched, application not exercised).
**Date:** 17 Sep 2026. **Repo state:** `main` at `500fff6` (P5-T17b) when discovery started, `085011b` (P5-T27-B1 / FIX-07 / docs) by the time it ended — a concurrent P5 session was committing; phase 5 in progress.
**Companion files:** `SOURCE-MAP.md` (where the truth for each domain lives) · `COVERAGE-PLAN.md` (what QA each domain will need) · `OPEN-QUESTIONS.md` (contradictions and unknowns, unresolved on purpose) · `STATE.md` (what was inspected, what remains, recommended order).

---

## 0. How to read this map

**Hierarchy of truth for *expected* behaviour** (highest first). When two disagree, record it in `OPEN-QUESTIONS.md`; never pick silently.

| Rank | Source | What it is authoritative for | Caveat |
|---|---|---|---|
| 1 | Customer workbooks `docs/files-sent-from-them/` (13 files) | The numbers the customer actually paid / billed in May & July 2026 | They contain ~200 hand-typed overrides, deleted formulas and stale blocks (`analysis/verification-analysis.md` §15). A file that computes correctly proves only what was typed, not what happened (`verification-scripts/07/README.md` §ما ثبت). |
| 2 | Verification scripts `verification-scripts/{05,07,08-filo}/` (13 units) | Cell-by-cell reproduction of every computed cell; the exception ledgers; the pairing rules for the two fingerprint exports | **Evidence extractors, not reference implementations** — they reproduce the files bug-for-bug (`docs/PRD.md` §8.2 caution, `docs/requirements.md` §11). |
| 3 | `docs/requirements.md` v1.1 (16 Aug 2026) | *What* the business needs: FR-*/BR-*/IR-* rules, case bank A–L, per-site parameter matrix, open questions | Confidence tags [C]/[O]/[I]/[D]/[Q] on every line — a [D] is an internal decision, not a customer confirmation. |
| 4 | `docs/PRD.md` v1.1 | *How* it is designed: aggregates, INV-1…22, rules engine, per-module functional design §5, screens §6, NFR §7, acceptance strategy §8 | `docs/PRD copy.md` is a near-identical snapshot lacking only the BR-5a reverse-orientation block (PD-349) — do not use it. |
| 5 | Customer meetings `docs/first-meeting/`, `second-meeting/`, `third-meeting/`, `fourth-meeting/`, `docs/answers/` | What the customer said, in their words; decisions that changed requirements | The Fathom auto-summary of meeting 2 has two design-breaking errors (PRD §10 R8) — never design from it. v2 docs and the written answer round are not in the repo (R7). |
| 6 | Phase folders `docs/phases/phase-N-*/{spec,gate,tasks}.md`, `DECISIONS.md` (PD-nnn), `STATUS.md` | What was actually built per phase, the gate evidence, recorded deviations from the PRD | 450–460 KB each for DECISIONS/STATUS; read by section. A phase marked "done" can still carry RED items forward (phase 3). |
| 7 | Code `api/src`, `app/src`, `packages/contracts`, `api/db/migrations` | What *exists* | Never treat as correct because it runs. |

**Running a walk with lanes** (full-lifecycle runs, retests, any Playwright QA lane): follow `docs/phases/ORCHESTRATION.md` §9. Tick its pre-walk checklist (§9.1) before the first lane. It covers:
- current expected wording with the rulings quoted;
- an isolated seeded DB for anything that consumes one-time state;
- independent scopes in parallel lanes;
- a report updated after every item;
- a fail-fast environment check;
- `gpt-6-luna`/`max` lanes;
- fixes at the source, not in the UI.

**Scale facts** (PRD §1.1, §7.1; `packages/seed-data/src/core.ts`): ~650 employees across 8 sites (Cementra, JPMC/Shidiya, Golden Triangle, GAS, Tadamon, AMCO, Attarat, Shutdown 456), four attendance types «شهري / شفتات / يوميات / مقطوع», 82 screens in 7 UI modules, T-1 grid budgeted at 456 × 31 = 14,136 cells.

---

## 1. Build state snapshot (as the sources state it, 17 Sep 2026)

| Phase | Delivers | Status (`docs/phases/STATUS.md` phase table) | QA implication |
|---|---|---|---|
| P0 Foundation | IAM, audit, rules engine, tags, site profiles; A-9…A-12, A-16 | **done** (gate green 2 Sep, `c6c4d9e`) | Testable now |
| P1 Org, identity, access | Clients/contracts/sites/departments/packages/price lists/lookups; persons, contracts, ID mapping, merge, onboarding, mobilization; A-1…A-6, A-13, A-18 (half), E-1…E-8 | **done** (gate green 3 Sep) | Testable now |
| P2 Rostering | Shift types, cycles, patterns, assignments, flips, projections, holidays, special periods, declaration; A-8, R-1…R-11 | **done** (gate green 3 Sep; Q-P2-1 open) | Testable now |
| P3 Attendance | Imports, cleaning/pairing, grid, sheets, queues, adjustments, devices, OT auth, travel matrix, offline PWA; A-15, A-17, A-20, T-1…T-14 | **partial — gate RED, debt carried forward** (13 Sep: root `pnpm gate` fails on the A09 `ECONNRESET` baseline; offline sync cannot complete without tablet enrollment; §3 items 1, 4, 5 partial) | Testable, but the known RED items are pre-existing findings, not new defects |
| P4 Classification | BR-1 engine, per-contract + person-day layers, midnight/PH split, multipliers, OT split | **done** (gate GREEN 17 Sep, `c5bd8be`, under a phase-3-debt waiver) | Testable now |
| P5 Payroll | Pay models, rest entitlement, holiday allowance, leave, advances, SS, tax, EOS, settlements, disbursement, close, transfers; A-7, E-10, P-1…P-13 | **in progress** (T01–T26, T28, T29, FIX-01…07, T27-H, T17b, T27-B1/B2 landed; T27 burn-down and T30 gate outstanding). Exit criterion is corpus bucket (d) = 0 on all 12 units; last recorded distance Σ(d) 1,418 → 576 (`DECISIONS.md` PD-408), fingerprint unit 656 → 0 (PD-409). No close-out section in `phase-5-payroll/gate.md` yet | Moving target — a concurrent implementation session landed three commits and was rewriting corpus fixtures during this discovery (see `STATE.md`). Treat every corpus-derived number as provisional until a dated close-out like phase 4's `gate.md` §6a exists |
| P6 Workflow & portals | Approval chains, SLAs, delegation, notifications, two-step close; A-14, A-19, C-1, C-2, S-1, N-1 | **not started** (API stub `api/src/surfaces/workflow/index.ts`) | Screens exist only as seed-data prototypes |
| P7 Billing | Dual pricing, invoices, non-labor, credit notes, quotations, coverage commitment, profitability; B-1…B-6 | **not started**; area **not client-reviewed** (third meeting §7) | Prototype screens only; requirements themselves unconfirmed |
| P8 Reporting & migration | Report designer/runner, exceptions ledger, audit explorer, opening balances; E-9, RP-1…RP-4 | **not started**; report templates not yet received from the customer (PRD §11.3) | Prototype screens only |

### 1a. Corpus parallel-run gate — the phase-5 acceptance instrument (freshest `api/test/corpus/out/*.md` per unit, 17 Sep 2026 ~20:20)

| Unit | Input-truth tier (`docs/ops/attendance-evidence-ladder.md`) | (a) overrides | (b) expected deltas | (c) accepted | **(d) unexplained** | Payroll-bearing |
|---|---|---:|---:|---:|---:|---|
| 05/cementra-main | no source evidence — computation only | 1 | 13 | 0 | **159** | yes |
| 05/cementra-other | no source evidence | 1 | 1 | 0 | **8** | yes |
| 05/gas | internal secondary sources | 0 | 48 | 0 | **26** | yes |
| 05/golden | internal secondary sources | 10 | 13 | 0 | **50** | yes |
| 05/maint | internal secondary sources | 81 | 22 | 0 | **75** | yes |
| 05/shutdown | internal secondary sources | 0 | 361 | 0 | **2** | yes — but 361 rows sit on expected-delta row 7, itself "no figure was ever computed; bucket (c) until the owner confirms" |
| 07/cementra | no source evidence | 0 | 0 | 0 | **12** | yes |
| 07/jpmc-shadeeh | no source evidence | 2 | 3 | 0 | **44** | yes |
| 07/phosphate | machine-backed 99.6 % | 1 | 41 | 0 | **131** | yes |
| 07/tadamon | template-generated grid | 0 | 5 | 0 | **5** | yes |
| 07/amco-housekeeping | signed paper | 0 | 0 | 0 | 0 | **no — hours only**; 0/0/0/0 proves nothing was reconciled |
| 07/transaction-fingerprint | machine-backed | 0 | 0 | 0 | 0 | **no — classification only** |
| **Total** | | 96 | 507 | 0 | **512** | exit criterion: (d) = 0 on all 12 |

Counts read directly from the `## Bucket counts` block of each newest report (spot-checked: cementra-main 159, phosphate 131). The fixtures were being rewritten by the concurrent P5 session while this table was taken (`tools/corpus/units/*.py`, `api/test/corpus/units/*/inputs.json` modified in the working tree), so these numbers date the moment, not the phase.

---

## 2. Domain catalogue

Keys D0–D11, DX are used identically in `SOURCE-MAP.md`, `COVERAGE-PLAN.md` and `OPEN-QUESTIONS.md`.

| Key | Domain | UI module / screens | API module (`api/src/…`) | Built? | Automated tests today (`api/test`, `app/test`) |
|---|---|---|---|---|---|
| **D0** | Platform: IAM (roles, scopes, field visibility), audit spine, rules engine (rule sets, templates, targeting, resolution trace, dry run, completeness), tags, site profiles | admin: A-9 A-10 A-11 A-12 A-13 A-16 | `kernel/{rules,audit,iam}` | yes (P0/P1) | `gates/p0` 25, `authz/` 3 (matrix 10 roles × 200 codes), `invariants/` (INV-5, 10, 11, 15) |
| **D1** | Org & commercial setup: clients, commercial contracts, sites, dated departments, work packages/POs, price lists, job titles/grades, lookups, holiday calendar | admin: A-1 A-2 A-3 A-4 A-5 A-6 A-8 | `kernel/{org,lookups}`; holidays in `operations/rostering` | yes (P1/P2) | `gates/p1` (shared 20), `gates/p2` holidays |
| **D2** | Employees & contracts: persons, employment contracts (4 attendance types, tags, OT-eligible flag), ID mapping (badge × device/site), duplicate merge, financial account, field onboarding, bulk mobilization, end of service | employee: E-1…E-8, E-10 | `kernel/identity`; EOS in `money/payroll/eos` | yes (P1; E-10 P5) | `gates/p1`, `cases/a` 10 |
| **D3** | Rostering & «المطلوب»: shift types, cycle generator with handover splits, patterns (scoped by site × period), 403-day yearly plan, dated open-ended assignment segments, flips + transition days, `required_hours` vs `roster_hours` projections, special periods, client roster declaration, variance | roster: R-1…R-11 | `operations/rostering` | yes (P2) | `gates/p2` 16, `cases/b` 9, INV-2/3/22 |
| **D4** | Attendance capture & ingestion: BioTime / FILO / CSV imports, cleaning + pairing state machine, attribution chain, payable-hours layer, monthly grid (T-1), daily/weekly sheets, manual from-to entry, paste diff, punch inspector, 20 review-queue kinds («إجراءات تحت التحقق»), adjustments/overrides, signed sheets, offline PWA + outbox sync, devices & alerts, OT authorisation, travel-time matrix, roster mismatch / roster-vs-actual | attendance: T-1…T-14; admin: A-15 A-17 A-20 | `operations/attendance`, `surfaces/sync` | partial (P3 RED items) | `gates/p3` 64, `cases/c` 9, `cases/l` 5, `pwa/` 2, INV-7/18/21 |
| **D5** | Hour classification engine: BR-1 buckets (basic / overtime / rest-day / holiday, integer seconds, continuity CHECK), midnight/PH split with `bucket_source` and mandatory choice, multiplier matrix, qualifying day, authorised/unauthorised OT split, per-contract **and** per-person-day layers, classification-source abstraction | none (feeds T-7 kinds, T-1/T-4 footers, P-4 trace) | `operations/classification` | yes (P4) | `gates/p4` 36, `cases/d` 7, `operations/classification` 3, INV-1 |
| **D6** | Payroll & disbursement: six pay-model templates, BR-6a rest entitlement, holiday allowance, leave (tiers, balances in days), allowances + proration, advances + recovery, SS (coverage, aggregation, allocation, wage bounds), income tax brackets, EOS, settlements/فروقات, versions + diff, two-step close, free-date (shutdown) cycle with month halves, internal transfers «نقل»/«على راتبه», channels, «موقف» holds + suspense, payment files, override → exceptions ledger | payroll: P-1…P-13; admin: A-7; employee: E-10 | `money/{payroll,disbursement}` | in progress (P5) | `gates/p5` 75, `cases/{e,f,g,h,i,j}` 46, `corpus/` 13 units, INV-4/6/12/13/14/16/17/20 |
| **D7** | Workflow & approvals: chains/stations per client/department, client approval on/off, rotating/dual approvers, rejection exactly one station, bulk approve-except-flagged, SLAs + escalation, delegation, external-user lifecycle, notifications, two-step close | admin: A-14 A-18 A-19; portal: N-1 | `surfaces/workflow` **stub**; delegations/external users already in `kernel/iam` | no (P6); A-18 half built | none for chains/SLA/notifications; `gates/p1` external-lifecycle |
| **D8** | Portals: client daily/monthly approval, employee self-service (responsive screens of the same app) | portal: C-1 C-2 S-1 | `surfaces/portals` **stub** | no (P6) | none (only `portals.person.read` in matrix) |
| **D9** | Billing & profitability: one record two prices (BR-15), billing lines, invoice aggregation + templates, non-labor catalog, billable flag + cost transfer, credit notes / INV-19, quotations, coverage-commitment gap, profitability, checkout-time & calendar classification sources (AMCO) | billing: B-1…B-6 (+ B-7 quotations and RP-5 coverage report specified in `phase-7-billing/spec.md`, absent from `screens.md`/registry) | `money/billing` **stub** | no (P7) | none; `cases/k` does not exist |
| **D10** | Reporting: semantic layer, report designer/runner, Excel/PDF bidi export, fixed reports, exceptions & overrides ledger (RP-3), audit explorer (RP-4) | portal: RP-1…RP-4 | `surfaces/reporting` **stub**; audit read API exists (`kernel/audit`) | no (P8) | none |
| **D11** | Migration & opening balances: plan-level opening balances (advances, suspense, leave with accrual anchor, SS pot, hire date), reconciliation vs control totals, override migration as flagged overrides | employee: E-9 | `surfaces/migration` **stub** | no (P8) | none |
| **DX** | Cross-cutting: effective dating / temporal model, `Money`/`Hours` types (no floats, TRUNC at two points), Asia/Amman time, RTL page with LTR day axis, density tokens, performance budgets, security/threat model, backup/DR, offline sync, idempotency, error envelope, pagination with row counts | shell (`app/src/shell`, `app/src/pwa`) | `platform/*` | yes | `invariants/` 26 files (INV-19 missing), `perf/` 11 scripts outside the runner, `lint:money` |

---

## 3. Domain cards

Each card: what it is · key rules and calculations (ids only — statements are in `SOURCE-MAP.md` pointers) · inputs/outputs · evidence available · risk.

### D0 — Platform, IAM, rules engine
- **Rules engine** is the PRD's "single architectural bet" (§1.3): three layers (targeting → resolution → parameterised templates, no free formulas), scope chain `system → client → commercial_contract → site → department → month → person → record`, ties **halt** (`AmbiguousRuleResolution`), effective-dated immutable versions (INV-15), blocking dry run with per-employee money diff, completeness check that names the cohort (INV-11), resolution trace («Why this number») on every money line. Four shipped site profiles.
- **IAM**: 10 roles, 200 permission codes (at `8010a27`; ~160 at discovery) `<module>.<entity>.<action>`, data scopes (legal_entity/client/site/department/work_package), field visibility (visible/masked/hidden) on 9 sensitive fields, two realms (staff/external), fail-closed permission guard (`api/src/platform/http/permission.guard.ts`), `SENSITIVE_PERMISSIONS` require a reason.
- **Audit**: append-only partitioned `audit_event`; override = action, `exception_ledger_entry` = immutable record (third meeting §5.2).
- **Risk: HIGH.** Every money number in D3–D9 resolves through this engine; a wrong resolution is silently wrong pay at every site. Segregation of duties (author ≠ activator, hold applier ≠ lifter) is a permission-matrix property. Known limitation: shared `createAuditWriter()` attribution (STATUS phase-4 close-out).

### D1 — Org & commercial setup
- Dated entities everywhere: department open/close dates, contract versions with successor, price lists effective-dated, holiday calendar with **per-client recognition** (BR-22, FR-FRI-11). Job-title rates are prefill defaults only — a gate test forbids any money-path read (`docs/phases/README.md` additions table).
- **Risk: MEDIUM.** Mostly CRUD, but effective-dating mistakes here change المطلوب (holidays), pay (contract rates live on the contract, not the title — R8) and billing (price lists).

### D2 — Employees & contracts
- Person vs contract is the core identity split: a **row in T-1 is a contract, not a person**; a person may hold two concurrent contracts (عتويل 496 h/month, the canonical case D2/FR-EMP-16). Four parallel ID chains; badge validity evaluated on the **entry date** (BR-5 clock). Merge never name-matched (INV-8). Attendance type is a mandatory contract field, never a tag (third meeting §5.4). `overtime_eligible` per contract (BR-21). Fingerprint-exempt is a rule, not a flag (FR-EMP-11). EOS from `hire_date` (FR-MIG-2).
- **Risk: HIGH.** Identity errors propagate into attendance attribution, SS aggregation (one subscription per person, BR-9c) and double payment. The corpus is full of name-keyed joins and ghost rows (L2 §5 D2).

### D3 — Rostering & «المطلوب»
- المطلوب is **never stored** (INV-2 — the failure that ended the previous vendor, PRD §10 R1); derived from the month's pattern slice, PH-exclusive; `roster_hours` (PH-inclusive) is a different branded type (INV-22). Cycle generator splits the boundary day at the handover moment (6 h + 6 h); Phosphate's 403-day plan must regenerate A1 = 168/174/186/192/198/204 exactly, 58/58 boundary Sundays. Assignments are dated non-overlapping segments (INV-3, EXCLUDE gist); flips write `transition_day_override` with rule {double_shift, enforced_rest, split_at_handover}. Special periods are dated windows with separate payroll and billing faces. Client roster declaration vs employee pattern is an **intentional gap** (BR-24) surfaced as variance.
- **Risk: HIGH.** Directly sets the shifts-model denominator, the BR-6a rest gap, and the D5 `R` per day. Pattern code meaning is month-scoped (`KK` = 248 h in May, 208 h in July).

### D4 — Attendance capture & ingestion
- Six entry methods with a source flag per cell (آلي/يدوي/مقترح/مرحّل). Exact device seconds preserved; **rounding only at pay time** (FR-ATT-14). Cleaning: ≤3 min same-state duplicates collapse, <5 min noise pairs discard, orphans queued never dropped, roster-aware pairing (oldest pending in ≤20 h), ≥99 % pairing gate vs `Transaction_July`. Entry-day attribution across midnight and month end (BR-5). FILO night re-pairing (out on D pairs with in on D−1 iff in-clock > out-clock). Unknown badges quarantined (INV-18). >16 h alert / >24 h hard flag on **person** totals across contracts. OT priced at premium only with a document-bearing authorisation (INV-21); `unauthorised_overtime` and `negative_rest_gap` block close. Offline PWA with reference-slice staleness and outbox replay. Manual entry is **from-to** in the same grid (third meeting §2.1). Paste from Excel is a confirmed diff, never applied silently.
- **Risk: CRITICAL.** "The heart of the product" (screens.md); the most-used screen; the only place where truth enters. Phase-3 gate is RED (offline sync unproven end-to-end; A09 baseline). Three sites have no machine evidence at all (R4).

### D5 — Classification
- BR-1: `R = PH ⇒ holiday = A; R = 0 ⇒ rest = A; else basic = MIN(A,R), OT = MAX(A−R,0)`; `basic + OT + rest + holiday = A` as a DB CHECK (INV-1). Confirmed ten times in the corpus — the only rule that never changed between files. Midnight/PH: date stays entry day, classification splits at local midnight, holiday hours drawn per `bucket_source` (overtime_first default), **mandatory per-occurrence priced choice** queued even when the default applies; the reverse orientation (entry day is the PH) has no ambiguity (PD-349). Multiplier matrix per attendance type; PH multiplier resolves to the person (BR-25); premium denominator ≤ basic denominator (INV-16 / BR-3). Classification always runs, even for the shutdown flat engine, against a declared standard day (BR-20). Person-day compliance layer (Art. 57/59).
- **Risk: CRITICAL.** One pass feeds payroll and billing as siblings (BR-15). Phase-4 gate is green but was closed under a phase-3-debt waiver.

### D6 — Payroll & disbursement
- **Pay models**: monthly `salary ÷ (8 × calendar days) × (basic + rest + holiday)`; shifts `basic × salary ÷ المطلوب` with premiums on the same denominator (BR-3); daily-wage in **six observed variants**; lump sum; all-or-prorate (Tadamon); flat cycle (shutdown `(rate ÷ 12) × hours`). **BR-6a** rest entitlement `MAX(0, 8 × employed days − roster_hours) × completion ratio` (weekly Sat–Thu weighted / monthly / none), monthly staff only — replaces «نسبة الجمعة» slot-filling and makes the 248 cap structural (BR-7). **Holiday allowance** = Σ PH days' own roster hours ×1 for continuous monthly staff, stacking with worked PH ×1.5, forfeited whole on discontinuity, denial cutoff parameter (BR-8, BR-22). **Leave**: balance in days, pay = day's roster hours × basic hourly rate × tier % (BR-10a/b), caps symmetric. **Allowances** prorated on days-with-basic ÷ pattern days (BR-11; DD-14 unresolved denominator). **Advances**: voucher-keyed ledger (INV-17), balance excludes future installments, recovery state machine. **SS**: coverage by employment type (16 days daily/hourly; monthly always), days aggregated `COUNT(DISTINCT entry_date)` per person across every statement (BR-9b, not configurable), one deduction per person-month (INV-20) via `ss_allocation`, wage bounds effective-dated (3,733 JOD 2026), negative net blocked (INV-12, BR-9e), zero never satisfies a count (INV-7). **Tax** brackets as parameters (not in the corpus, DD-5). **EOS** from hire date (DD-6). **TRUNC(net, 2)** at exactly two points (INV-6, BR-13). Versions 1→2→3 with diff; two-step close per department × month; free-date cycle with per-calendar-month halves (BR-19); «على راتبه»/«نقل» as `internal_transfer` (BR-18, INV-4 detector); «موقف» excluded from payment files with suspense (INV-13), applier ≠ lifter (INV-14); per-channel schemas (bank, cash, علاونة, محفظة).
- **Corpus gate** (PRD §8.2): 12 units × cell-level diff; every difference in bucket (a) documented override, (b) one of ten expected deltas (`api/test/corpus/expected-deltas.json`), (c) accepted configuration difference, or (d) **defect — blocks the phase**.
- **Risk: CRITICAL.** This is where the money leaves. Nine of the ten "unresolved" business decisions land here (DD-3…7, 9, 14, 15, 16). Phase in progress.

### D7 — Workflow & approvals
- Five-station minimum chain; rejection steps back exactly one station with a reason and never modifies the number; payroll proceeds with client approval outstanding (FR-WFL-4) — delay hits the invoice only; bulk approve-except-flagged at 14,136 person-days per station with per-day audit; SLA per queue kind (48 h default, escalates to department head); external users invited into a separate realm, re-verified every 90 days, contract expiry cascades; delegation is dated, never a shared login.
- **Risk: HIGH (unbuilt).** Case bank M is *authored*, not corpus-derived (PRD §8.3) — weakest evidence of any domain. Gate for D6's close depends on it.

### D8 — Portals
- Client rep sees only own site/department, approves/rejects with history; employee portal is read-only except leave/advance requests; in-system notifications are the only channel (no email).
- **Risk: MEDIUM (unbuilt).** Authorisation at portal scope (INV-14 re-asserted, Group M) is the sharp edge — a client rep reading another client's national IDs is a security failure (PRD §8.5).

### D9 — Billing & profitability
- One attendance record priced twice with zero double entry; invoice aggregated by billing title without names; issued invoice lines immutable (INV-19), corrections as new dated lines per contract `correction_policy`; AMCO's hours-only sheet uses a checkout-time OT rule and "Holiday" means Friday — declared via `billing_line.classification_source`; profitability includes the special-period gap and the roster variance (BR-24); quotations → contract → billing rate chain (third meeting §4.4).
- **Risk: HIGH (unbuilt, unreviewed).** The customer has **not reviewed** contracts, quotations, invoicing or profitability (third meeting §7); the parallel "Sheet1" families are the one surviving open question (س48) and may be a missing function.

### D10 — Reporting & audit
- Report designer reusing the Layer-1 targeting idiom; Excel/PDF bidi export; every total carries a row count (INV-9); RP-3 replaces ~200 invisible override cells; RP-4 entity timeline.
- **Risk: MEDIUM (unbuilt).** New report templates from the customer have not arrived («انسَ القديم», PRD §11.3, R10).

### D11 — Migration & opening balances
- Manual migration was the customer's ruling — opening balances are keyed by hand; the only check is the reconciliation report against customer-supplied control totals (FR-MIG-1, R3). Hire date is mandatory or EOS silently returns zero (FR-MIG-2). Historical overrides migrate as **flagged overrides, never facts** (R5).
- **Risk: HIGH (unbuilt).** No trace to diff against if a balance is mistyped; control totals not yet supplied.

### DX — Cross-cutting
- INV-5 (no floats), INV-6 (TRUNC twice), INV-10 (no hard delete), Asia/Amman via `platform/time.ts` only, instants on the wire as ISO, error envelope `{code, message_ar, message_en, details, trace_id}`, idempotency keys on writes, projections GET-only, preview-before-bulk, RTL page with **LTR day axis**, Arabic exempt from uppercase/tracking tokens, ≥44 px touch targets on Touch screens, `text-xs` density on Desktop, `«مقفل»` locked state, performance budgets (§7.1: T-1 at 14,136 cells, payroll run, profitability < 60 s), threat model, backup/restore scripts.
- **Risk: HIGH.** Float drift or a timezone slip is a cent-level, every-row defect.

---

## 4. Dependencies between domains

```mermaid
graph LR
  D0[D0 rules/IAM/audit] --> D3
  D0 --> D4
  D0 --> D5
  D0 --> D6
  D0 --> D9
  D1[D1 org/prices/holidays] --> D3
  D1 --> D6
  D1 --> D9
  D2[D2 persons/contracts] --> D3
  D2 --> D4
  D2 --> D6
  D3[D3 roster / المطلوب] --> D4
  D3 --> D5
  D3 --> D6
  D4[D4 attendance] --> D5
  D5[D5 classification] --> D6[D6 payroll]
  D5 --> D9[D9 billing]
  D7[D7 workflow] --> D4
  D7 --> D6
  D7 --> D9
  D8[D8 portals] --> D7
  D6 --> D10[D10 reporting]
  D9 --> D10
  D11[D11 migration] --> D6
  DX[DX platform] -.-> D0
```

| Producer → consumer | What flows | Why QA cares |
|---|---|---|
| D1 holidays → D3, D5, D6, D9 | PH days leave المطلوب; holiday bucket; allowance length; per-client billing recognition | One holiday row changes four domains' numbers |
| D2 contracts → D3, D4, D5, D6 | Pattern assignments are per (person, contract); attribution chain punch → contract; pay/bill per contract; SS per person | Multi-contract persons are the canonical hard case |
| D3 → D4 | Suggested fill from roster; roster-aware pairing window; T-13/T-14 comparisons | Wrong roster ⇒ wrong pairing ⇒ wrong hours |
| D3 → D5 | `R` per day, `transition_day_override` read before the segment | The 6-hour day |
| D3 → D6 | المطلوب as shifts denominator and all-or-prorate threshold; `roster_hours` as BR-6a gap input (INV-22 keeps them apart) | Conflation costs 3.2 % of salary per PH |
| D4 → D5 | Actual seconds; authorised/unauthorised OT split | Rounding happens here, never earlier |
| D5 → D6 **and** D9 | Buckets consumed by siblings; billing never imports payroll (BR-15 as module law) | Double-entry impossibility is structural |
| D4/D5 queues → D6 close | `unauthorised_overtime`, `negative_rest_gap` block close; midnight/PH choice must be recorded | Close blocked by open queue items with owners |
| D7 → D6, D9 | Two-step close; payroll proceeds without client approval, invoice waits | Decoupling is a stated rule, not a bug |
| D11 → D6 | Opening balances, hire date | EOS is zero without hire date |
| D0 → everything | Every parameter resolves through the scope chain with a trace | A targeting rule at person scope can override a site rule |

---

## 5. Where the calculations and business rules are

| Area | Rules (ids) | Domain | Evidence strength |
|---|---|---|---|
| Daily classification | BR-1, BR-2, BR-5, BR-5a, BR-20, BR-21, BR-25, INV-1, INV-16 | D5 | **Strongest** — identical formula blocks in 10 sheets; PD-349 reverse orientation is design-only |
| المطلوب / roster projection, transition days | BR-4, BR-14, BR-17, BR-24, FR-ROS-3a/3b/3c/5a/6a/6b, INV-2, INV-3, INV-22 | D3 | Phosphate 403-day plan verified 8/8 patterns for July; the generator rule itself is **inferred, never script-verified** (L2 §4.3) |
| Cleaning, pairing, attribution, rounding | FR-ATT-3/4/14, FR-EMP-15, INV-18 | D4 | BioTime pairing 99.6 % on Phosphate; FILO 15 night pairs; **no rounding rule exists in the corpus** |
| Pay models | §4.6 six variants, BR-3, BR-7 | D6 | Every site differs; six يوميات implementations; no real OT multiplier in any of them |
| Rest entitlement «نسبة الجمعة» | BR-6, BR-6a, BR-7, BR-23, FR-FRI-4/5/6/9/12 | D6 | Derived model is a [D] — the corpus shows slot-filling by hand (41 % reproducible at Maint) |
| Holiday allowance | BR-8, BR-22, FR-FRI-7/8 | D6 | 48 h paid twice at Cementra/Maint; Golden double-dip is a positive gate assertion |
| Leave | BR-10a/b, FR-PAY-15, DD-15 | D6 | ÷3 @248 / ÷240 / ÷2 / full — three of four are one rule; Tadamon ÷2 kept per customer |
| Social security | BR-9a…9e, INV-7, INV-12, INV-20, DD-7 | D6 | Seven thresholds, four bases in the corpus; statutory reading is a secondary source (R6) |
| Allowances | BR-11, DD-4, DD-14 | D6 | Live example does not evidence its own denominator |
| Advances & recovery | BR-12, INV-17 | D6 | 16/206 vouchers un-keyed; 6,470 «سلم لم توزع» |
| Truncation, channels, holds | BR-13, INV-6, INV-13, INV-14, FR-PAY-17 | D6 | TRUNC confirmed in 7 files; shutdown has zero IBANs |
| Free-date cycle, transfers | BR-18, BR-19, FR-PAY-16, INV-4 | D6 | One 456-row cycle; «نقل» periods never reconciled |
| Tax, EOS | FR-PAY-4, DD-5, DD-6 | D6 | **No evidence in any file** |
| Billing | BR-15, BR-24, FR-BIL-1…9, INV-19, DD-8, DD-18 | D9 | AMCO hours matched to signed paper; no invoice file exists |
| Approvals | FR-WFL-1…5, Group M | D7 | Authored cases only |

---

## 6. High-risk areas (ranked)

| # | Area | Why | Sources |
|---|---|---|---|
| 1 | **D6 payroll — SS, rest entitlement, holiday allowance, leave** | Largest money at stake; most site-to-site variation; six DD decisions still `unconfirmed` and shipped as defaults; two of the ten §8.2 expected deltas were never computed (456 uncovered shutdown workers; diverging pots) | `docs/requirements.md` §5, §9.1; `docs/PRD.md` §8.2, §11.2; STATUS resume block |
| 2 | **D4 attendance ingestion & the T-1 grid** | Phase-3 gate RED; offline sync unproven end-to-end; 9.5 % of BioTime punches and 99.5 % of FILO rows need repair; no rounding rule exists; three sites have no machine evidence | STATUS *P3-T22 gate run*; `verification-scripts/07/README.md`; PRD §10 R4, R11 |
| 3 | **D5 classification — midnight/PH split, multi-contract person-day** | One pass feeds both money domains; mandatory priced choice; the 496 h/0 OT case; gate closed under a debt waiver | PRD §5.4; STATUS *Phase 4 close-out* |
| 4 | **D3 المطلوب regeneration** | The previous vendor's fatal error; generator rule inferred not verified; pattern codes month-scoped | PRD §10 R1; L2 §4.3 |
| 5 | **D0 rules engine resolution & completeness** | Wrong winner = silently wrong pay everywhere; person-scope rules; tie halts | PRD §4 |
| 6 | **D2 identity — multi-contract, badge validity, merge** | Feeds attribution, SS aggregation and double-pay detection | PRD §3.5, INV-8 |
| 7 | **DX money/time primitives** | Float or timezone slips are every-row defects | CONVENTIONS §3 |
| 8 | **D9 billing** | Requirements unreviewed by the customer; س48 may be a missing function | third meeting §7; `docs/left-questions.md` |
| 9 | **D7 approvals / D8 portal authorisation** | Authored cases only; client rep scoping is a security boundary | PRD §8.3 Group M, §8.5 |
| 10 | **D11 opening balances** | Hand-keyed with no diff target until control totals arrive | PRD §10 R3 |
| 11 | **"Present, green and dead" controls** | The project's own named recurring failure class (hit ≥10 times): a permission guard called by nothing, a completeness check wired to a fixture, a screen posting to a route no controller serves (A-11 clone), a job module nothing schedules. **Verified 17 Sep: no `new PgBoss(` exists outside comments and no `register…Job` function is called from `main.ts`/`app.module.ts` — partition maintenance, external re-verification lapse, contract-expiry cascade, the classification-run job and the payroll-run job never fire in production** | `docs/reports-for-phases-1-to-3-implementation/AGENT-BRIEFING.md` §1; `api/src/platform/jobs/*.schedule.ts`; `2026-09-05-verified-findings.json` critic gaps[1] |
| 12 | **Offline sync production path (D4)** | Dead as of the phase-3 gate item 11, "the gate's decisive red": no `sync_device_client` enrollment route; `GET /sync/reference-data` writes `issued_to = NULL` while replay requires the device id; cold offline start lands on login. Specs are green because fixtures set `issued_to` explicitly | STATUS *P3-T22 gate run* |
| 13 | **Test infrastructure** | One vitest at a time across lanes *and sessions* (concurrent runs produce deadlocks and fake failures); the a09 `ECONNRESET` baseline keeps root `pnpm gate` red at every checkpoint; `b4-personal-patterns` stalls 1 run in 2–3; perf files run in neither CI nor `gate:phase`; CI never runs the FILO Python half (`it.skipIf(!HAS_VENV)`, no venv in `gate.yml`); `api/Dockerfile` does not exist so `docker-compose.prod.yml` cannot build | STATUS *One test database…*, carried-forward 45, 1; `AGENT-BRIEFING.md` §3 |

---

## 7. Known defect classes to regression-test (found and fixed during the build — `docs/phases/DECISIONS.md`)

These are not open bugs; they are the *shapes* of bugs this codebase has already produced once. Each is a template for a falsifier QA should own.

| PD | Class | Domain | What a regression test needs |
|---|---|---|---|
| PD-92 | `boundarySplit()` mirror-image bug on a handover exactly at the window's start/end credited the 6-h day to the wrong crew; the 403-day closure test was insensitive to it | D3 | Positive control at both window edges, not just the arithmetic closure |
| PD-99 | `boundary_split` read off the rule's *name* instead of the stored halves — المطلوب numerically right, "why" wrong on R-4/R-7 | D3 | Assert the trace, not only the number |
| PD-250 | Discretion adjustment took `from_seconds` from device seconds instead of the post-rounding running base — over-pays by `roundedTo − device_seconds`; **invisible in every fixture because all fixtures rounded cleanly** | D4 | Device seconds that are *not* a multiple of the rounding granularity, chained adjustments |
| PD-249 | `roundSymmetric` tie direction is HALF-UP "stated rather than discovered"; no fixture sits on a half-step | D4 | A half-second tie case |
| PD-270 | Pasted cells all written as `correction`, so a pasted value above device seconds bypassed the discretion ceiling with no reason | D4 | Paste above device seconds ⇒ `discretion`, ceiling-checked |
| PD-226 | Wire rendering rounds HALF-UP to 1 dp while the engine truncates — display-only, must never be read back | D4/DX | Round-trip a displayed value; assert it never re-enters money |
| PD-53 | pg driver built a JS `Date` at local midnight for DATE columns, shifting a day | DX | Business dates across the Asia/Amman/UTC boundary |
| PD-97 | Idempotency `release()` did a `DELETE` the app role cannot perform ⇒ every domain refusal under an `Idempotency-Key` surfaced as a bare 500 | DX | Every 409/422 path with an idempotency key |
| PD-248 | `PUT /travel-matrix` and a queue helper scope on the user's *home* entity, not `data_scope` — invisible while the seed never splits the two | DX/D4 | Tenancy probe with `asStaffOf(entity2)` on every by-id route |
| PD-347/348 | Hard `UNIQUE` made a second midnight/PH decision on the same record impossible; moved to append-only supersession | D5 | Supersede a decision; both rows retained, one current |
| PD-351 | A record dated before a mid-month rule-set activation resolved *nothing*; a set now governs its whole half-open window | D0/D5/D6 | Activation mid-month, records on both sides |
| PD-380 | Rest entitlement pre-divided into a 40-digit decimal then multiplied ⇒ 499.9999 instead of 500.0000 | D6 | Rational arithmetic order; golden 500.0000 |
| PD-383 | `ot_rule.base_override` denominators are ratios to the model's basic denominator, not raw hours — priced an OT hour at 600 JOD | D6 | Base-override on each pay model |
| PD-386 | A worked PH day counted as available-but-unworked cut every PH month's entitlement (238.77 h vs golden 248) | D6 | PH inside a rest-proration week |
| PD-393 | A monthly contract's leave day priced on the pattern's المطلوب instead of the model's basic denominator | D6 | Leave day on each pay model |
| PD-397 | Four slip-totals copies with three conventions; one netted a transferred slip twice | D6 | One totals function; transferred slip nets once |
| PD-404 | `base_override` on a daily-wage contract returned the base whole ⇒ 39.5 h OT priced at 14,318.75 vs 57.7368 | D6 | Daily-wage OT with base override |
| PD-405 | `unit_rate` per-second on basic lines vs per-hour on premium lines ⇒ an hours override repriced 27 h at 235,161.29 vs 81.65 | D6 | Override reprice on every line kind; assert unit |
| PD-407 | Worked holiday/rest hours resolving no premium multiplier were priced at **zero** (GAS Eid rows) | D6 | Holiday work under a profile with no PH multiplier |
| PD-411 | Override value on a non-hour line treated as a quantity: 25 → 625 | D6 | Money override on an allowance line |
| PD-364/367 | Spec's own "golden" numbers were wrong (599 vs 599.3951; EOS example ÷12 twice) | D6 | Every golden number cited to a workbook cell, never to a spec |
| PD-292/376 | SSE promised, polling shipped (T-5 cleaning report every 2 s; `GET /payroll/runs/{id}`) | D4/D6 | Test scripts must poll, not wait on `/api/events` |

## 8. Proposed QA module split

Independent modules, each with its own fixtures and ground truth, ordered so that each module's inputs are already trusted when it starts:

| # | QA module | Domains | Ground truth | Can start now? |
|---|---|---|---|---|
| M1 | Platform & access | D0, DX | Authz matrix (`api/test/authz/matrix.ts`), INV suite, CONVENTIONS | yes |
| M2 | Org & identity setup | D1, D2 | Case group A; seed witnesses; corpus `person_map` | yes |
| M3 | Rostering & المطلوب | D3 | Phosphate `Roster` sheet + `07/phosphate` unit; Maint client roster; case group B | yes |
| M4 | Attendance ingestion & grid | D4 | `Transaction_July_2026.xlsx` + `07/transaction-fingerprint`; `FILO_*.xls` + `08-filo`; case groups C, L; AMCO signed sheets | yes (with RED items noted) |
| M5 | Classification | D5 | The 10 «الدوام» formula blocks; case group D; PD-349 | yes |
| M6 | Payroll core (pay models, rest, holiday, leave, allowances) | D6 | 10 payroll workbooks via the corpus gate; case groups E, F | when P5 T30 gate closes |
| M7 | Payroll money-out (SS, tax, EOS, advances, settlements, channels, holds, transfers, cycle, close) | D6 | case groups G, H, I, J; shutdown unit; `expected-deltas.json` | when P5 T30 gate closes |
| M8 | Workflow, portals, notifications | D7, D8 | Group M (authored — needs customer sign-off of the scenarios) | after P6 |
| M9 | Billing & profitability | D9 | AMCO unit; case group K; Sheet1 families (س48) | after P7 and client review |
| M10 | Reporting, exceptions ledger, audit explorer | D10 | Customer report templates (not yet received) | after P8 |
| M11 | Migration & opening balances | D11 | Control totals (not yet received); ~200 override ledger | after P8 |
| MX | Cross-module end-to-end (punch → close → payment file → invoice) | all | The §8.2 corpus parallel run | after M6/M7 |
