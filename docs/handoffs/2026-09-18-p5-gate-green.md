# Phase 5 gate — GREEN (18 September 2026, the §8.2 line closed)

## Verdict: GREEN — every automated and manual line green, bucket (d) = 0 on all twelve units, and (b) now VERIFIED to the figure

The morning's handoff (`2026-09-18-p5-gate.md`) recorded AMBER: 95 (d) cells with owner questions. This
session took every question to the documents instead of the owner (the user's instruction) and every one
had an answer already written — `requirements.md`, the PRD, the verification analyses, the customer's own
manual-migration decision. Rulings **PD-427…PD-443** (DECISIONS.md, *the §8.2 residual*). Six engine fixes
(P5-FIX-20…25), each with a red-first witness; the harness verifies bucket (b) instead of tagging it.

| Scope | Result at the run |
|---|---|
| api full suite on a fresh clone (`tajwal_test_p5final`, 12:03–12:58, corpus specs INCLUDED) | **377 files: 376 passed / 1 failed — 4,438 passed / 1 failed / 1 expected fail / 1 skipped / 2 todo**; the one red is `cases/a/a09-hand-rate-override` «read ECONNRESET», the recorded baseline flake |
| `pnpm -C app test` | **80 files / 1,034 tests** green |
| `packages/contracts` | 162 / 162 |
| typecheck · lint · lint:money | clean (lint: pre-existing warnings only) |
| §8.2 corpus, twelve units (reports written by the full-suite run, 12:33–12:51) | **(d) = 0 on all twelve**; **(b) verified against derived figures**: gas 14, phosphate 28, jpmc 14, cementra-main 10, cementra-other 6, 07/cementra 6, tadamon 4 — every other (b) is a total explained by bucketed components (PD-408) |
| §3 manual checks | 12 of 12, unchanged from the morning's walk (no screen changed today except P-4's owed display of the leave type — see §4) |
| §4 performance | unchanged from the morning's record (the engine changes touch no hot path; not re-measured) |

## 1. The §8.2 line, unit by unit

| Unit | (a) | (b) | (b) verified | (c) | (d) | input-truth label |
|---|---:|---:|---:|---:|---:|---|
| 05/maint | 86 | 84 | 0 (all totals explained) | 7 | **0** | internal secondary sources |
| 05/gas | 0 | 36 | 14 (row 4, row 10) | 4 | **0** | internal secondary sources |
| 05/golden | 9 | 14 | 0 (totals) | 17 | **0** | internal secondary sources |
| 05/cementra-main | 1 | 55 | 10 (row 3) | 73 | **0** | no source evidence — computation only |
| 05/cementra-other | 3 | 12 | 6 (row 3) | 0 | **0** | no source evidence — computation only |
| 05/shutdown (`AU` net now compared: 456 rows) | 0 | 0 | 0 | 152 | **0** | internal secondary sources |
| 07/cementra | 6 | 12 | 6 (row 3) | 0 | **0** | no source evidence — computation only |
| 07/jpmc-shadeeh | 2 | 44 | 14 (row 1: Σ 385.5 h asserted) | 22 | **0** | no source evidence — computation only |
| 07/phosphate | 1 | 70 | 28 (row 6, row 10) | 11 | **0** | machine-backed 99.6 % |
| 07/tadamon | 0 | 4 | 4 (row 5, row 11) | 4 | **0** | template-generated grid — computation only |
| 07/amco-housekeeping (hours only) | — | — | — | — | **0** | signed paper |
| 07/transaction-fingerprint (presence) | — | — | — | — | **0** | machine-backed 99.6 % |

Every (c) carries a formula-level reason in its report (`api/test/corpus/out/<unit>-*.md`): the Friday
weekly ladder (PD-417), «deleted formula» rows with the ledger's rule value (PD-435), one-cent net cuts
(PD-434), GAS's negative-net halt (PD-440), golden's one-dinar rest hour (PD-438), phosphate's Annual-sheet
balance cap and typed partial-day hours (the extractor, تحقق برمجي §4), shutdown's undeducted vouchers
(PD-443) and the 151 uncut `AU` cents (PD-434). Row 7 (shutdown SS coverage) stays (c) «awaiting owner
confirmation» by the derivation's own note.

## 2. How the 95 closed — the answers were in the docs

| Handoff question | Answer | Ruling / fix |
|---|---|---|
| Phosphate shifts rest 1.25 vs «statutory 1.5» | `requirements.md:180` / `PRD.md:1052`: 1.25 IS the shifts value, per attendance type in the site profile | PD-428 (GAS's shifts had silently carried 1.5 too) |
| Row 10 beyond GAS? | BR-3 rules the ÷248 premium denominator an Excel accident wherever it appears | PD-429 (`units[]`) |
| Golden / maint / cementra-main manual cells | every residual was one hand-typed cell the harness declined to reproduce; BR-16 says a hand-typed cell IS a reasoned override | PD-430 (`يدوية` → `payslip_line_new`; `BL+BM` Σ row; explicit `line_type`; hand rows seeded, their day cells the input) |
| Shutdown / golden hand rows | the analysis (r14 reordered in DATA, r457 hand-typed), requirements §L6, the manual-migration decision | PD-430 (4) |
| Phosphate مجدي −59.62 | `spec.md:539` names the number as the defect never to reproduce | PD-431 |
| Tadamon BB 210 vs one threshold | the file's `AV = IF(AK ≥ AL, …)` uses the pattern's own AL | PD-432 → **P5-FIX-20** `threshold_source = 'pattern'` + the harness aligns every pattern's day hours |
| Golden both-type leave | PD-412's owed schema change | PD-433 → **P5-FIX-21** `payslip_line.leave_type_id` (0519) |
| Golden 3 × −0.01 | the 4-dp line cuts crossing a cent | PD-434 |

## 3. What verifying bucket (b) surfaced — none of it in the morning's handoff

The tag-only (b) (any difference on a line type an expected row named) had hidden four things:

- **363 shutdown `basic` rows, one 12-h day short each** — tagged «row 9» at the morning gate. The
  harness clipped each cycle half's contract at the half's INCLUSIVE last day while `effective_to` is
  PD-39's first-not-live day, 30 Apr / 17 May went `unassigned`, and `flat_cycle` priced `basicSeconds`
  alone. → **P5-FIX-22** (the payroll run reads `effective_to` as `[from, to)` in five places, PD-436) and
  **P5-FIX-23** (`flat_cycle` prices every worked second at the plain rate — BR-20's «no premiums» never
  meant unpaid hours, PD-437).
- **JPMC row 1 was never produced**: the ledger's `محذوفة AN29 (file 0, rule_value 78)` had been APPLIED as
  an override to zero on the run's 78 h. → PD-435 (`محذوفة` never overridden; row 1 derived from the
  ledger's `rule_value`, Σ 385.5 h asserted in `expected-deltas-derived.spec.ts`).
- **Phosphate's transition days** (basic 12 / OT 0 against a 6 h pattern day) were the harness classifying
  BEFORE aligning the pattern — PD-417's «file rule» withdrawn (PD-439); phase 4 is not at fault.
- **335 of shutdown's 456 ledger overrides landed nowhere**: `supersedeSettlement` matched the slip's month,
  so an override on a cycle's first-half slip never superseded the cycle settlement. → **P5-FIX-24**
  (PD-441) + shutdown's `AU` mapped to `net_payable` (456 cycle nets had never been compared). Reviewing
  that path exposed **P5-FIX-25** (PD-442): a `payslip_line_new` override could write a line onto another
  entity's slip — a cross-entity write, witness red on HEAD.

## 4. Recorded, not built (carry forward)

- **P-4 shows the leave type on a `leave_pay` line** (PD-433's screen half): `GET /payslips/{id}` now returns
  `leave_type_id`; the app is untouched. Spec §1.2's `payslip_line` column list gains `leave_type_id`.
- **Reopening a cycle's FIRST-half accounting period** has PD-441's gap one level up
  (`close/periods.service.ts:183` matches settlements by the reopened month) — a policy question first:
  may a non-final half of a free-date cycle be reopened at all?
- **Opening leave balances as a fixture subject** (phosphate `Annual!AJ`): the file caps annual pay at the
  sheet's balance; the fixture carries no balances, so those cells are (c) with the formula. The customer
  migrates opening balances by hand (left-questions §الأرصدة الافتتاحية); a T24-style extractor pass could
  carry them.
- From the morning: `GET /pay-cycles/{id}/participants`; the second-entity bracket case; P-11's closed
  departments' names; the seed's shutdown workers carry no `name_ar`.
- `ORCHESTRATION.md` §7's template still shows `pnpm -C api test -- <path>`, which under vitest 4 runs the
  WHOLE suite — briefs must say `pnpm -C api exec vitest run <path>`.

## 5. The `P5-FIX-nn` commits of this session

| Fix | What | Witness |
|---|---|---|
| FIX-20 | `all_or_prorate.threshold_source = 'pattern'` (PD-432) | `all-or-prorate-threshold-source.spec.ts` |
| FIX-21 | `payslip_line.leave_type_id` (0519), the leave calculator writes it, `payslip_line_new` of `leave_pay` needs a type (PD-433) | `leave-line-carries-type.spec.ts` |
| FIX-22 | the run reads `effective_to` as `[from, to)` (PD-436) | `contract-window-is-half-open.spec.ts` |
| FIX-23 | `flat_cycle` prices every worked second (PD-437) | `flat-cycle-prices-every-hour.spec.ts` |
| FIX-24 | an override supersedes the settlement that contains its slip (PD-441) | `override-on-cycle-half-supersedes-cycle-settlement.spec.ts` |
| FIX-25 | `payslip_line_new` resolves its slip through the caller's entity (PD-442) | `override-new-line-is-tenancy-scoped.spec.ts` |

## 6. Parameters left `unconfirmed` in the seed

Unchanged from the morning: DD-3, DD-4, DD-5, DD-6, DD-7 (row 7), DD-14, DD-15,
`ss_wage_bound.confirmed = false`.
