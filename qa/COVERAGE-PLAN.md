# Tajwal — Coverage Plan (what QA each domain will eventually need)

This is a plan of *kinds* of QA, not test cases. Domain keys as in `QA-MASTER.md`; pointers to the ground truth are in `SOURCE-MAP.md`. Every row names the evidence that would make the check *falsifiable* — where none exists, the row says so and the item goes to `OPEN-QUESTIONS.md`.

## 0. Test levels and the evidence each one can use

| Level | What it proves | Ground truth it can use | Tooling that already exists |
|---|---|---|---|
| **Corpus parallel run** (PRD §8.2) | The engine reproduces 12 customer months cell by cell, every difference bucketed (a)/(b)/(c)/(d) | The 13 workbooks + the units' exception ledgers + `expected-deltas.json` | `api/test/corpus/harness.ts`, `tools/corpus/extract*.py`, `api/test/gates/p5/corpus-*.spec.ts` |
| **Invariant suite** (PRD §8.1) | Each INV-1…22 violation is structurally impossible (or detected, for INV-4 cross-record and INV-9) | PRD §3.3 statements | `api/test/invariants/*` (INV-19 missing) |
| **Case bank** (PRD §8.3) | Named cases A1…L10 from `docs/requirements.md` §10 + authored Group M | Excel-derived cases with named people and amounts | `api/test/cases/{a..j,l}` (86 specs; no `k`, no `m`) |
| **API / integration** | Routes, permissions, error envelope, idempotency, state machines, blocking rules | Phase specs §2 behaviour, §4 API; CONVENTIONS §4 | `api/test/gates/p0..p5` (236 specs), `api/test/support/app.ts` |
| **Authorisation matrix** (PRD §8.5) | Every (role × permission) and (role × sensitive field) allowed/denied/masked; screen codes exist in the matrix | `api/test/authz/matrix.ts` | `matrix.spec.ts`, `permission-coverage.spec.ts`, `screen-permissions.spec.ts` |
| **UI component / page** | Screen renders its states, wires the right routes, honours DS-* rules | `docs/screens.md`, PRD §6, `app/AGENTS.md` | `app/test/pages/*` (Vitest + Testing Library, 79 files) |
| **Browser end-to-end** (future; explicitly *not* started) | Real user journeys across screens and roles, RTL/LTR layout, keyboard paths, offline | Screen specs + case bank | `browser-walk-mechanics` recipe in session memory (playwright-core + cached chromium); no Playwright suite exists |
| **Performance** | §7.1 budgets at 456 × 31 and payroll-run scale | PRD §7.1 table; `docs/ops/capacity.md` | `api/test/perf/*.perf.ts` (`pnpm perf`), P3-T20 dataset |
| **Manual / exploratory** | Gate `§3` checklists, runbooks, accessibility, bidi exports | `docs/phases/phase-N/gate.md` §3; `docs/ops/runbooks/*` | walked by orchestrators; evidence in `gate.md` §6 / STATUS |

## 1. Coverage matrix (summary)

Legend: ● needed and ground truth exists · ◐ needed, ground truth partial or authored · ○ needed, no ground truth yet · — not applicable. "Now" = domain built and stable enough to test today.

| Domain | UI behaviour | Business workflows | Calculations | Permissions | Imports | Reports / exports | Edge cases | Cross-module | Now? |
|---|---|---|---|---|---|---|---|---|---|
| D0 platform / rules | ● | ● (rule set lifecycle) | ● (resolution, dry run diff) | ● | — | ◐ (trace, completeness report) | ● | ● | yes |
| D1 org setup | ● | ● (dated versions) | ◐ (price-list preview) | ● | ◐ (declaration import is D3) | — | ● (dating) | ● | yes |
| D2 employees | ● | ● (lifecycle, merge, onboarding, mobilization) | ◐ (EOS) | ● (masking) | ● (mobilization sheet) | — | ● | ● | yes |
| D3 rostering | ● | ● (flip, slices) | ● (المطلوب, transition day) | ● | ● (client declaration) | ◐ (variance) | ● | ● | yes |
| D4 attendance | ● | ● (queues, sheets, sync) | ● (pairing, payable hours, rounding) | ● | ● (BioTime, FILO, CSV, paste) | ◐ (cleaning report, signed sheet) | ● | ● | yes* |
| D5 classification | ◐ (footers, queue payloads) | ● (midnight/PH decision) | ● | ● | — | ◐ (trace) | ● | ● | yes |
| D6 payroll | ● | ● (run → versions → close → payment) | ● | ● (SoD) | ◐ (opening leave balances) | ◐ (diff, reconciliation, payment file) | ● | ● | partly (P5 in progress) |
| D7 workflow | ◐ | ◐ (Group M authored) | — | ● | — | — | ◐ | ● | no |
| D8 portals | ◐ | ◐ | — | ● | — | — | ◐ | ● | no |
| D9 billing | ◐ | ◐ | ◐ (AMCO only) | ○ | ○ | ○ (invoice) | ○ | ● | no |
| D10 reporting | ○ | ○ | ● (totals with row counts) | ○ | — | ○ (templates awaited) | ○ (bidi) | ● | no |
| D11 migration | ○ | ○ | ○ | ○ | ○ | ○ (reconciliation) | ○ | ● | no |
| DX cross-cutting | ● (RTL, density, touch) | — | ● (Money/Hours) | ● | ● (idempotency) | ● (bidi) | ● (timezone, month boundary) | ● | yes |

\* D4 is testable, but three phase-3 gate items are RED and must be treated as known findings, not discoveries (STATUS *P3-T22 gate run*).

## 2. Per-domain coverage needs

### D0 — Platform, IAM, rules engine

| Kind | What must be covered | Ground truth |
|---|---|---|
| UI behaviour | A-9 version list / diff / dry-run report / activate; A-10 three-layer editor incl. person include/exclude (third meeting §4.2), AND/OR + tags; A-11 clone-and-adjust; A-12 completeness report with **fix links** (third meeting §4.3), blocking state; A-13 role matrix, scopes, per-field visibility; A-16 tag membership dated | PRD §6.1, `docs/screens.md` §A, `app/test/pages/a09–a13,a16` |
| Workflows | Rule set draft → dry run (blocking, per-employee money diff) → activate (immutable, window closes predecessor — PD-351) → fork successor; template version change leaves activated snapshot unchanged; tag membership dating; user invite → accept → roles/scopes → deactivate; external invite → re-verify (90 d) → offboard | PRD §4.4, §5.8; `gates/p0/{activation-guardrails,dry-run-money-difference,template-version-snapshot}`; `gates/p1/external-lifecycle` |
| Calculations | Resolution across ≥3 scope levels incl. a person rule; tie **halts** naming both rules; completeness rejects a seeded gap and a seeded ambiguity with the cohort named; BR-3 denominator inversion rejected at configuration (INV-16); trace shows rule, why it won, parameter provenance | PRD §4.2, §4.5, §4.6; `gates/p0/{resolution-three-scopes,tie-halts,completeness*}` |
| Permissions | Full 10 × 200 grid (`8010a27`); 9 sensitive fields × 3 visibilities; SoD: rule author ≠ activator, override proposer ≠ approver, hold applier ≠ lifter (INV-14); `SENSITIVE_PERMISSIONS` demand a reason; fail-closed guard on undeclared routes (**`/api/events` SSE declares none** — verify) | `api/test/authz/matrix.ts`; `permission.guard.ts`; `platform/sse.ts` |
| Imports | — | |
| Reports | Completeness report, dry-run report, resolution trace as documents; audit event per money write | PRD §4.5–4.6 |
| Edge cases | Two rules same (scope, priority); rule with empty cohort; activation while a payroll run is open (window law); parameter schema change under an activated set; tag applied to a contract vs a person (tags live on the contract — third meeting §5.4) | DECISIONS PD-351; third meeting §5.4 |
| Cross-module | A parameter change → dry run diff on the last closed month → activation → next payroll run picks the new snapshot (`rule_snapshot_id`) while a re-run of May 2026 in 2027 reproduces May's numbers (AD-2) | PRD §3.4 |

### D1 — Org & commercial setup

| Kind | What must be covered | Ground truth |
|---|---|---|
| UI behaviour | Dated forms (valid_from/valid_to half-open), successor creation, archive (never delete), lookup kinds each with own list, bank as a lookup not free text, price-list preview → apply diff | `gates/p1/{org-crud-dated,price-list-preview-diff,lookups}`; PRD §3.2.1 |
| Workflows | Contract versioning with successor; department open/close; price-list clone; holiday calendar per year with per-client recognition and billing treatment | phase-1/2 specs |
| Calculations | Job-title default rates **never** read in the money path (gate test) | `gates/p1/title-rate-not-in-money-path` |
| Permissions | `org.*`, `lookups.*`, `rostering.holiday.*` per role | matrix |
| Imports | — (client roster declaration import belongs to D3) | |
| Edge cases | Department closed mid-month with active contracts; overlapping contract versions; a holiday recognised for one client and not another in the same month (Golden marks Eid as rest, Maint as PH — case B7); holiday block spanning a month boundary | req §10 B7, E10; BR-22 |
| Cross-module | Holiday row → المطلوب (D3) → PH bucket (D5) → holiday allowance (D6) → billing recognition (D9); price list → D9 rates | BR-4, BR-8, FR-BIL-3 |

### D2 — Employees & contracts

| Kind | What must be covered | Ground truth |
|---|---|---|
| UI behaviour | E-1 F3 job-number search; E-2 hire date, SS pot, fingerprint-exempt, tags, documents, masked fields per role; E-3 concurrent contracts side by side with overlap warnings; E-4 unresolved badges map/mark-foreign/dismiss; E-5 merge preview before execute with reason; E-7 Touch onboarding (photo → OCR assist → approve); E-8 Touch mobilization sheet (backdate ≤ 60 d); E-10 EOS as-of | `docs/screens.md` §E; contracts `onboarding.ts` `MAX_BACKDATE_DAYS` |
| Workflows | Draft person (cannot hold contracts/payments) → approve → active → suspension/settlement → archive; contract amend/close/set-primary; merge preserves history and redirects the merged id forever; badge sighting → quarantine → map | req §6 employee lifecycle; `gates/p1/{draft-person-guard,merge,identity-resolution}` |
| Calculations | EOS = f(hire_date, last wage, template) — **formula and SSC interplay undecided (DD-6)**; financial account aggregation (advances, suspense, leave balances) | PRD §5.5.6; E-6 endpoint "empty until phase 5" |
| Permissions | `identity.*`, masking of national_id/passport/birth_date/IBAN/wallet/SS pot per role (`FIELD_GRID`); external realm reads of person data audited | matrix; `gates/p1/audited-reads` |
| Imports | Bulk mobilization sheet (كشف المباشرات): name, national ID, profession + grade, daily rate, start date; preview → commit; dateless memos flagged (118 shutdown workers) | req FR-BIL-5, §8; `Shutdown…!المباشرات`; `gates/p1/mobilization-preview` |
| Edge cases | Two concurrent contracts for one person (عتويل); same badge on two devices/sites with validity periods; badge validity evaluated on **entry date** of a midnight-crossing shift; duplicate names requiring explicit disambiguation; ghost rows (space/letter variants); job-title change mid-month (effective day paid at **old** rate — DD-9); trainee as job title (FR-EMP-14); `TEJ###` vs `TB###` badges | req §7-5, case A1–A10; PRD §3.5; `05/shutdown` report [5], [7] |
| Cross-module | Person with two contracts → two T-1 rows under one header → per-contract classification + person-day layer → one SS deduction (INV-20) → one settlement (P-12) | FR-EMP-16, BR-9c, §5.5.8 |

### D3 — Rostering & «المطلوب»

| Kind | What must be covered | Ground truth |
|---|---|---|
| UI behaviour | R-4 403-day plan view with boundary splits visible; R-5 drag-to-split timeline, conflicts blocked; R-6 Touch flip with **cut-over preview** (المطلوب + pay impact + approved days that reopen) before confirm; R-7 read-only (no mutation), المطلوب and `roster_hours` side by side; R-9 D/N/OFF + "12*2" mapping; day axis LTR inside RTL | `docs/screens.md` §R; `app/test/pages/r07-has-no-mutations` |
| Workflows | Cycle definition → generate monthly slices → assign dated segment → flip (forward-only, PM authority) → `transition_day_override` written → touched approved days re-enter approval; special period as dated window; declaration import → mapping | PRD §5.2.1–5.2.5; `gates/p2/flip*` |
| Calculations | Phosphate A1 = 168/174/186/192/198/204 by month, B1 = 204, 58/58 boundary Sundays; handover inside window ⇒ 6 + 6, on edge ⇒ whole transfer; المطلوب PH-exclusive vs `roster_hours` PH-inclusive; absence reduces المطلوب (168 → 160); special-period ratio ×0.75; variance priced (BR-24); dedup finder (M ≡ MHD4) | phase-2 gate; `Phosphate…!Roster`; `Maint…!May 2026 MHD Maint. MP (2)`; case B1–B9 |
| Permissions | `rostering.*` incl. `flip.preview` vs `flip.confirm`; projections GET-only | matrix; CONVENTIONS §4 |
| Imports | Client roster declaration (D/N/OFF grid, "12*2"), tolerance to code variants; JPMC `Roster` sheet with rest positions | `JPMC…!Roster`; `05/maint` report [10] |
| Edge cases | Flip on the segment's own start date (**Q-P2-1 open — returned 500**); pattern code meaning differs by month (`KK` 248 vs 208); single-employee mid-month flip; 16-hour single-person patterns (Golden S1/S2); two duplicate patterns; month with PH block making a week un-completable (Maint F5); A2 fixed-evening with zero 6 h days all year; assignments across a month boundary; yearly plan crossing the year end (2027-02-07) | STATUS open blockers; X7 §3.1–3.2; case B3, B5 |
| Cross-module | Roster → suggested fill (D4) → `R` per day (D5) → shifts denominator and BR-6a gap (D6) → coverage-commitment gap (D9) | INV-22; BR-24 |

### D4 — Attendance capture & ingestion

| Kind | What must be covered | Ground truth |
|---|---|---|
| UI behaviour | T-1: row = contract, person header with day totals, four facts per cell (value, tint, corner mark, underline), **blank ≠ 0** (INV-7), F2/Enter/Tab/Esc/Ctrl+D keyboard path, paste = confirmed diff, server-side totals with row counts, virtualization at 14,136 cells, «مقفل» state; T-2/T-3 Touch sheets with suggested fill and sign-off; T-4 per-contract split; T-5 batch list + cleaning report + rerun; T-6 raw punches with exact seconds and repair actor; T-7 20 queue kinds, aging, due dates, escalation, assignable, priced candidates for midnight/PH; T-8 from-to + reason + ceiling; T-9 per-client template with both signature blocks; T-10 fully functional offline; T-11 outbox depth, cached slice age with staleness warning; T-12 silent-since alerts; T-13 three-way comparison with tolerance; T-14 two levels, deviation cells; A-15/A-17/A-20 residual seed panels | PRD §6.4 + T-1 detail; `docs/screens.md` §T; `app/test/pages/t01*` splits |
| Workflows | Import batch (checksum idempotent, rerun, compensating batch never delete) → cleaning actions → pairing → attribution (Work Code → roster window → single contract → queue) → payable layer → queue resolution kinds per `queue.ts` admissible resolutions → adjustment with reason → daily sheet sign → offline capture → outbox replay with conflict queue (`sync_conflict`, `stale_reference_disagreement`); OT authorisation create/revoke with document; device pull/retire/alert rules | PRD §5.3; `gates/p3/*`; `docs/answers/2026-09-01-review-queues.md` |
| Calculations | Pairing: oldest pending in ≤ 20 h, ≥ 99 % vs `Transaction_July` (Phosphate 1,050/1,054); ≤ 3 min duplicate collapse; < 5 min noise discard; FILO night re-pair (in-clock > out-clock ⇒ D−1); entry-day attribution across month end (9 Jul→Aug crossings); payable hours = device hours + logged adjustment; rounding at pay time only, quarter-hour symmetric default, `applied_at` per_day vs per_month_total (DD-16); grace adds no hours; >16 h / >24 h on person totals; geographic implausibility from travel matrix (Shidiya 4.5 h, Qatrana adjacent must not flag); OT authorised/unauthorised split, `consumed_seconds` against ceiling | `07/transaction-fingerprint` expected ledger `{706, 12, 56, 80}`; `08-filo` ledger `213 = 2×15+1+97+85`; FR-ATT-14; FR-ATT-5 |
| Permissions | 14 `attendance.*` codes; `attendance.attendance_record.manage` shared by T-1/T-2/T-3/T-10; adjustment create vs record manage; queue manage; sync status read; external rep must not reach any T screen | matrix; `screens.ts` |
| Imports | BioTime sectioned export (37 employee blocks, Work Code column, +1 day window, no site identity — attached from device registry); FILO BIFF8 (`TEJ`/`TB` badges, other contractors filtered, Last Name in 8/213 rows, `Total Time` empty); CSV upload; Excel paste by position; unknown badge → quarantine never auto-create (INV-18); foreign candidate = evidence not verdict; re-import no-op | FR-ATT-1/2; PRD §3.5; `gates/p3/imports*`, `filo-verification-unit` |
| Reports | Cleaning report per batch; signed daily sheet print; device health; metrics endpoint | PRD §5.9 fixed reports |
| Edge cases | Two ~24 h-loop badges credited 18 h/day by hand; 32 shifts > 16 h; export at 10:10 severing 97 shifts; device dark across a month boundary (runbook 02); stale reference slice on a tablet for a week; same person two sites same day (concurrency — unenforceable for Cementra totals-only); Cementra daily totals with no times; Tadamon template-generated grid (20 identical rows); manual entry > 24 h (`MANUAL_ENTRY_MAX_SECONDS`); zero vs blank; day 31 dropped by `COUNT(F:AI)` in the old sheets (must not be inherited) | VA §6, §16; `docs/ops/runbooks/02-*`; req §7-2/7-4 |
| Cross-module | Punch → pair → attribute → classify (D5) → queue kind blocks close (D6); roster flip reopens approved days (D3 → D4 → D7); offline sheet signed → client portal approval (D8) | PRD §5.0 |

### D5 — Hour classification

| Kind | What must be covered | Ground truth |
|---|---|---|
| UI behaviour | T-7 `midnight_ph_choice` payload showing both priced computations; T-1/T-4 classification footers (basic / OT authorised / unauthorised / rest / holiday); P-4 trace steps `[مدخل, استهداف, أولوية, قالب, تجاوز, ناتج]` | `queue-payloads/MidnightPhChoice.tsx`; `packages/contracts/src/trace.ts` |
| Workflows | Run per (site, month) → halt on missing rule / locked period / continuity violation → reclassify after adjustment → midnight/PH decision recorded (even when default applies) → person-day layer computed in the same pass | PRD §5.4; `gates/p4/{runs,midnight,guards}*` |
| Calculations | BR-1 on every (R, A) combination incl. R = PH, R = 0, A > R, A = 0; `basic + OT + rest + holiday = A` as CHECK; multiplier matrix per attendance type; PH multiplier resolving to a person (1.25 deal); `rest_day_multiplier`; BR-5a forward (work day crossing into PH: `bucket_source` overtime_first vs basic_first, delta = hours × (ph − ot) × rate) and reverse (entry day is PH: carried `R`, both candidates identical — PD-349); shutdown flat engine with declared 12 h standard day still classifying (BR-20); `overtime_eligible = false` still records OT; premium denominator ≤ basic (BR-3); qualifying day = any basic > 0 (DD-3) | 10 «الدوام» formula blocks; case D1–D7; `07/phosphate` `.py:516,553-559`; PRD §5.4.3 worked examples (A = 14, R = 12, PH = 6) |
| Permissions | `classification.run.execute`, `classification.midnight_ph.decide` | matrix |
| Imports | — | |
| Reports | Resolution trace per bucket; classification run summary | `GET /classification/summary`, `/traces/:id` |
| Edge cases | Multi-contract person 248 + 248 = 496 h ⇒ 0 contract OT but person-day statutory OT; PH block 25–30 May where all patterns show PH; JPMC continuity check "false by design" on 7 rows (must be a hard block now — BR-21); header/content swaps in the old sheets (must not be inherited); night shift entirely inside a PH; leap into a month with no roster (unassigned day vs rest day = zero-second cover) | req §7-1; X7 §11.5; PRD §5.4.3 |
| Cross-module | Same classification output consumed by payroll and billing (BR-15 sibling law — CI-enforced import direction); classification queue kinds feed T-7 and block close | CONVENTIONS §1 |

### D6 — Payroll & disbursement

| Kind | What must be covered | Ground truth |
|---|---|---|
| UI behaviour | P-1 departments × months with close state and blocking counts; P-2 compute with error/blocked list (negative net, continuity, missing rule); P-3 v1↔v2↔v3 per employee per line with reasons; P-4 "Why this number" on every line, both SS shares, person-level assembly for multi-contract; P-5 cap-at-balance indicator and tier applied; P-6 request window, adjustable review, voucher, installments, reconciliation; P-7 typed categories ±; P-8 aggregated days, pot vs actual warning, overrides; P-9 declare start/end mode, packages + POs, halves; P-10 by channel, held list with suspense, per-channel required fields, file export; P-11 propose → approve, snapshot, reopen with reason, blocking items by kind with owners; P-12 halves + siblings assembled, TRUNC once; P-13 transfers with source/target/reason; A-7 tier table, accrual, carry-over, cap, documentation, direct grant; E-10 | `docs/screens.md` §P; `app/test/pages/p01–p13` |
| Workflows | Run → v1 → v2 → v3 with diffs → propose close → approve close (two-step, accountant ≠ approver) → snapshot → payment file → transmit/recall; reopen with top permission + reason; close blocked by `blocks_close` queue items; advance window → request → review → approve → voucher → disburse → installments → recovery stages → write-off (second approver, exceptions ledger); leave request → approve/reject/cancel with balance cap; free-date cycle create → participants (routing direct / «على راتبه») → halves close with their months → close-by-decision → one settlement; transfer preview → apply/void; override preview → propose → approve → apply → ledger entry; hold → release (different actor) | PRD §5.5.6–5.5.9; `gates/p5/{run lifecycle,close,advances,overrides,disbursement}*`; runbooks |
| Calculations | Every row of `QA-MASTER.md` §5: six pay models incl. six daily-wage variants; BR-6a with weekly weighted / monthly / none proration, `min_qualifying_days` 3 at Cementra, employed days vs calendar days, `roster_hours` gap; holiday allowance = Σ PH days' roster hours, stacking ×1.5, discontinuity forfeiture, denial cutoff; leave pay = roster hours × basic rate × tier %, balance in days, accrual window per contract year, carry-over/expiry; allowances × days-with-basic ÷ pattern days (DD-14 denominator), personal never prorated; SS coverage by type, 16-day rule, first-month rule, `COUNT(DISTINCT entry_date)` across statements, allocation to one slip, wage bounds 3,733, both shares 7.5 % / 14.25 %; tax brackets (DD-5); EOS; advances balance excludes future installments; TRUNC(net, 2) at two points only; mid-cycle rate change (effective day at old rate, DD-9); negative net blocked; zero never counts; **the ten expected deltas** (JPMC +385.5 h; Golden −64 h ≈ −142.74; Cementra +7.5 % per pot; GAS −43.50 / +200; Tadamon omitted leave; Phosphate ÷240 vs ÷248; 456 shutdown SS — **not yet computed**; diverging pots as warnings; نورالدين −313.33 override; GAS premium denominator delta) | 10 payroll workbooks via corpus; `expected-deltas.json`; case E1–J6; req §5 BR-6a…BR-19 |
| Permissions | `payroll.*` (run compute vs read, period propose vs approve, override propose vs approve, settlement_component write, transfer write, advance review/approve/voucher, ss override, tax manage, eos, cycle, settings), `disbursement.*` (hold vs release different actor, file generate/transmit/recall); SoD asserted by the matrix | matrix; INV-14 |
| Imports | Opening leave balances (`/leave-balances/opening`); tax brackets and SS wage bounds as effective-dated data; payment file export format per channel (bank IBAN + Swift; wallet provider + phone; علاونة exchange house + reference; cash voucher) | FR-PAY-17; `channels.ts` |
| Reports | Version diff; advances reconciliation (ledger ↔ withheld balance — the 6,470 case); SS coverage/override exceptions; payment file; payslip with trace; exceptions ledger entries from overrides | PRD §5.9 fixed reports |
| Edge cases | Month with 31 vs 30 vs 28 days (÷248 / ÷240 / ÷224); PH block spanning a month boundary; employee hired mid-month (first rest allowance full, first-month SS 16-day rule); terminated mid-month («موقف للمخالصة» → «تمت المخالصة»); a hold that must actually hold (568.33 suspense, case I3); wallet channel; advance holder absent from any cycle (recovery); shutdown cycle 13 Apr → 17 May across two months with a person also on monthly payroll («على راتبه»); person-day SS days 31 not 62 for two contracts; registered pot above and below salary; sick leave 14 days full then tiers; unpaid leave not counting toward rest week; special-period ratio month; the 248-cap reaching exactly 248; rounding `applied_at` divergence ±3.25 h over 26 days; runbooks: run dies at slip 400, wrong parameter after 300 payslips, reopen a closed month, payment file already transmitted | req §10 groups E–J; `docs/ops/runbooks/*`; PRD §11.2 |
| Cross-module | Corpus parallel run end to end (roster + punches + salaries + ledgers → payroll → cell diff); classification queue items blocking close; client approval outstanding does not block payroll (D7); opening balances feeding first payroll (D11); payroll cost vs invoice in profitability (D9) | PRD §8.2, §5.0 |

### D7 — Workflow & approvals (not built)

| Kind | What must be covered | Ground truth |
|---|---|---|
| UI behaviour | A-14 stations per client/department, client-approval toggle, dual/rotating approvers; A-19 SLA per queue kind, escalation role, `blocks_close`; A-18 delegations half; N-1 assignments, escalations, rejections, close-state changes, device-silent alerts | `docs/screens.md`; PRD §6.1/§6.7 |
| Workflows | created → supervisor → [client rep] → HR → payroll intake; rejection one worker-day, one station back, reason mandatory, number untouched; bulk approve-except-flagged with count stated and per-day audit; oversized batch requires viewing exceptions; SLA breach → notification → P-1; delegation dated; external re-verification lapse suspends; contract expiry cascades | PRD §5.6; phase-6 gate; **Group M (authored)** |
| Calculations | Days-of-revenue-pending aging (FR-WFL-4) | PRD §5.6 |
| Permissions | Bulk actions separately permissioned; `workflow.*` codes (**not yet in the matrix**); `external_client_admin`, `employee_self_service` roles | phase-6 spec |
| Edge cases | Payroll closes with client approval outstanding; HR rejection must not discard client approval (v1.1 fix); two rotating approvers both absent; 14,136 person-days in one batch | PRD §5.6 |
| Cross-module | Approval state gating billing (D9) but not payroll (D6); roster flip reopening approved days (D3/D4) | FR-WFL-4 |

### D8 — Portals (not built)

| Kind | What must be covered | Ground truth |
|---|---|---|
| UI behaviour | C-1/C-2 Touch, scoped, approve/reject with reason and history, approve-all-except-flagged; S-1 own data, attendance, slip, advance balance, leave request; responsive screens of the same app (third meeting §2.3); language for foreign reps (DD-11) | PRD §5.10, §6.7 |
| Permissions | External realm isolation: a client rep never reads another client's data or any national ID beyond field visibility; every external session scoped; person-data reads audited; pen-test scope | PRD §7.3, §8.5; `gates/p1/scoped-external-rep` |
| Edge cases | Rep whose contract expired; delegated cover; portal used offline? (not stated — open) | PRD §5.8 |
| Cross-module | Portal approval → D7 chain → D9 invoice | |

### D9 — Billing & profitability (not built; requirements not client-reviewed)

| Kind | What must be covered | Ground truth |
|---|---|---|
| UI behaviour | B-1 lines with billable flag and cost-charged-to; B-2 per client/package/period, aggregated by title, non-labor lines, template preview; B-3 catalog; B-4 revenue vs cost incl. special-period gap and roster variance; B-5 generic billing sheet by classification source (3 rows per employee); B-6 credit notes with second approver; quotations screen (new, unbuilt); coverage-commitment report | `docs/screens.md` §B; phase-7 README |
| Workflows | Classification → billing lines (dual price) → invoice draft → issue (lines immutable) → correction per `correction_policy` → credit note / next-period adjustment; quotation → contract → rates | PRD §5.7.1a; INV-19 |
| Calculations | One record priced twice with zero double entry; AMCO checkout-time OT (19:00 ⇒ 2 h, 20:00 ⇒ 3 h), Friday ⇒ OT-Holiday, hh:mm parsing («6.3» = 6.5), signed total 12,484.9 vs computed 12,485.5; sale rates × hour class; profitability < 60 s | `07/amco-housekeeping`; case K1–K6; phase-7 gate |
| Permissions | `billing.*` (**not in the matrix**) | |
| Imports | Non-labor usage; client templates (not received) | |
| Reports | Invoice, credit note, profitability, coverage commitment, roster variance | |
| Edge cases | Billed-not-paid person (ايهاب البايض); «على حساب الشركة» paid-not-billed; SV substitution rate; department outside base contract with price override; billing default when contract silent (DD-8); invoice numbering/tax/currency (DD-10) | req §10 K; `docs/left-questions.md` |
| Cross-module | Payroll and billing read the same classification; correction after issuance when attendance is adjusted (D4 → D9) | BR-15 |

### D10 — Reporting (not built)

| Kind | What must be covered | Ground truth |
|---|---|---|
| UI behaviour | RP-1 designer (semantic fields, Layer-1 filters, grouping, totals with row counts); RP-2 run/schedule/Excel/PDF; RP-3 every deviation with actor/reason/delta; RP-4 entity timeline before/after | PRD §5.9 |
| Calculations | Totals filter-proof and range-proof with row counts (INV-9); every fixed report's total re-derivable | PRD §3.3 |
| Reports | The fixed list: profitability, roster variance, special-month gap, exceptions ledger, SS exceptions, advances reconciliation, opening-balance reconciliation, cleaning report, cross-statement duplicates, payroll version diff; bidi PDF/Excel with embedded LTR numerics | PRD §5.9, §7.5 |
| Edge cases | Hidden/filtered rows never escape totals (42,368 case); IFERROR-masked totals never reproduced; Arabic + Latin mixed cells in Excel export | req §7-6; case L2 |
| Imports | Customer report templates («انسَ القديم») — **not received** | PRD §11.3 |

### D11 — Migration & opening balances (not built)

| Kind | What must be covered | Ground truth |
|---|---|---|
| UI behaviour | E-9 as-of date; advance plans with posted/unposted installments; withheld-but-unvouchered; suspense; leave per type with contract-year anchor; SS pot; hire date; plan-level reconciliation | PRD §5.11 |
| Calculations | Reconciliation vs control totals (**not received**); EOS from migrated hire date confirmed by a hand calculation | phase-8 gate |
| Imports | Manual keying only (customer ruling); overrides entered as flagged overrides never facts | req §14; PRD §5.11 |
| Edge cases | Balance mistyped (no diff target); advance plan with future installments (2,650 mirage); un-keyed vouchers (780 JOD); 6,470 «سلم لم توزع»; leave balance in hours from old files vs days in the new system (BR-10a) | VA §9; `07/tadamon` doc §6 |
| Cross-module | First payroll after cutover uses opening balances; reports spanning cutover only work forward | req §15 |

### DX — Cross-cutting

| Kind | What must be covered | Ground truth |
|---|---|---|
| UI behaviour | RTL page with LTR day axis on every calendar strip; Arabic exempt from uppercase/tracking; `text-xs` desktop density vs ≥ 44 px touch targets; no page scroll; `<Num>`/`<Code>` mono LTR numerics; empty / loading / error / locked / offline states on every screen; sidebar filtered by `me.permissions` (fail-open UI, API is the boundary); accessibility contrast/focus (`docs/ops/a11y-tokens.md`) | PRD §6.0, §7.5; `app/AGENTS.md` |
| Calculations | No IEEE float anywhere near money/hours (`lint:money`, INV-5); TRUNC only at two points (INV-6); integer seconds; `NUMERIC(18,4)`; Asia/Amman via `platform/time.ts` only; instants on the wire as ISO | CONVENTIONS §3; `tools/lint-money.ts` |
| Permissions | Fail-closed guard; session TTL; login lockout (`LOGIN_MAX_FAILURES`); two realms | `.env.example`; `gates/p0/{auth,session-secret}` |
| Imports | Idempotency keys on every write; re-import no-op | CONVENTIONS §4 |
| Reports | Pagination carries row counts; error envelope `{code, message_ar, message_en, details, trace_id}` | `gates/p0/{pagination-row-count,envelope}` |
| Edge cases | Month boundary at Asia/Amman midnight vs UTC; DST (Jordan has none since 2022 — confirm assumption); partition creation for a new month; backup/restore round-trip with row-count manifest; RTO ≤ 4 h measured; no hard delete (INV-10) | PRD §7.6; `ops/*.sh`; `gates/p0/partitions` |
| Performance | §7.1 budgets: T-1 grid, paste, cell edit, import, classification, المطلوب recompute, payroll run 456 / all, trace retrieval, settlement assembly 456; perf numbers under concurrent load are worthless (memory note) | `api/test/perf/*` |

## 4. Operational scenarios from `docs/ops` (each is a manual/E2E scenario with a documented expected behaviour)

| Runbook / doc | Scenario | Domains | Expected behaviour to assert | Known gap to retest |
|---|---|---|---|---|
| `runbooks/02-device-dark-across-month-boundary.md` | Device silent 5 days across a month boundary | D4 | T-12 «سحب الآن» records an honest failed/skipped pull (never a fake success); recovery = device export file via T-5 with a window overlapping `[first silent − 1, last silent + 2]`; overlapping re-imports are idempotent; manual gap-fill is from-to and never tagged `آلي` | `BioTimeApi` is a permanent stub (QA-50) |
| `runbooks/payroll-run-dies-at-400.md` | Run stops at contract 400 of 456 | D6 | Three states: `halted` (reasoned, slips kept), `failed` (whole transaction rolled back, zero partial slips), stuck `running` (never resumed — a **new** run is created; `resumed_from_run_id` only from `failed`/`halted`); seven halt reasons each resolve through their own fix path, none by editing a slip | — |
| `runbooks/wrong-parameter-after-300-payslips.md` | Wrong rule parameter found after slips exist | D0 / D6 | Not disbursed ⇒ fork → completeness (zero errors, current `version_hash`) → dry run (same hash) → activate (activator ≠ author) → new run → diff filtered on `rule_set_change`; disbursed ⇒ فروقات only (`P5004` frozen run); a فروقات against a closed period is refused `409 PeriodClosed` | — |
| `runbooks/payment-file-transmitted.md` | Error found after the bank has the file | D6 | Recall marks the file `recalled` keeping counts/total, opens one `suspense_balance` per instruction and flips each to «موقف» in one update; re-pay requires a different releasing actor (`SameActor` 409); فروقات path is a separate human decision | Suspense stays open forever if فروقات is chosen without `release` (QA-49) |
| `runbooks/reopen-closed-month.md` | Reopen a closed accounting period | D6 / D9 | Reopen never unfreezes the payment run; supersedes every settlement of the month; bumps `reopened_count`; writes a `phase_7_correction_event` flag for billing (never the correction itself, INV-19); new run sequence on the `reopened` period | Settlement re-assembly collides `23505` (QA-48) |
| `tablet-provisioning.md` | Field supervisor offline week | D4 | Home-screen PWA; site set once online; "sync before you head out" pulls a 7-day slice regardless of UI setting; staleness amber warning shows **while still connected**; sync results distinguish applied / duplicate / rejected (do not resend) / conflict (nothing applied, resolved centrally, never last-writer-wins); never clear site data | Tablet enrollment seam 404s (QA-29); test matrix: trip > 7 days, rejected command, central-edit conflict, app restart mid-outbox |
| `attendance-evidence-ladder.md` | Stating what each site's evidence proves | D4 / D11 | Five tiers (Phosphate machine 99.6 %; Attarat FILO import-only; AMCO signed paper with a wrong total; Tadamon template grid; Cementra/JPMC none); «لا بصمة لا تعني لا عمل»; never blend tiers into one accuracy number; a new record's `source_flag` never upgrades a historical file's tier | Every corpus-derived assertion in a QA report must carry its tier |
| `capacity.md` | Disk fill under indefinite retention | DX | `resolution_trace` ≈ 2,367 B/row; `audit_event` growth depends on per-request vs per-row read logging; attachments the least certain line | Measure real growth once P1 reads and OT attachments are live (QA-45) |
| `threat-model.md` | Security posture snapshot (2 Sep) | DX | Realm separation and field masking tested as bypass attempts; the "not mitigated" rows must be re-verified against current code before any security sign-off | QA-46 |
| `a11y-tokens.md` | WCAG 2.1 AA contrast | DX | Report-only; `text-slate-400`, `text-[9px] slate-300` on T-9 footer, `text-[7px]` on T-4 fail | QA-47 |

## 5. Historical defect classes (regression templates)

See `QA-MASTER.md` §7 — twenty-two PD entries from `docs/phases/DECISIONS.md` that describe bugs this codebase already produced (rounding-clean fixtures hiding an over-pay, per-second vs per-hour unit rates, mirror-image boundary splits, entity-scope by home entity, pre-divided rationals, worked PH counted as unworked, …). Each should become a named falsifier in the module that owns it.

## 6. Evidence gaps that block coverage (summary — details in `OPEN-QUESTIONS.md`)

- No ground truth at all for: income tax, EOS, SS employer share in a file, disbursement execution, payroll versions/diff/close, approvals, portals, invoices/credit notes/quotations, report templates, opening-balance control totals, June 2026 (cross-month continuity).
- Machine attendance evidence exists only for Phosphate (July) and Attarat (two August days); AMCO is paper-backed; Tadamon template-generated; Cementra and JPMC have none.
- The roster generator rule (yearly plan → monthly slice → المطلوب) is inferred from one July slice, never script-verified.
- Two of the ten §8.2 expected deltas are not computed (456 shutdown SS; diverging pots as warnings).
- Group M (workflow/access) is authored, not corpus-derived.
