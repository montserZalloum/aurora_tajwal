# M5 — Classification (D5)

| | |
|---|---|
| **Baseline** | `QA-BASELINE-1` = `8010a27` (`qa/BASELINE.md`); HEAD `9182f11` at the time of writing — **no classification file drifted** (only `DECISIONS.md` +7 lines, PD-420…426, none classification's) |
| **Why now** | `qa/STATE.md` §6 step 5: one pass feeds both money domains; BR-1 is the ten-times-confirmed formula; M3 handed over the day-grain roster (M3-S-143) and M4 is held back by the phase-3 RED items |
| **Scope** | The BR-1 identity and its inputs (payable seconds, the day-grain cover, the PH conversion, absence vs no record, out-of-roster) · BR-20's standard day · BR-5a's midnight/PH second pass in both orientations, the mandatory choice, the decision lifecycle, the weighted delta · FR-ATT-6 / INV-21's authorised/unauthorised split (gate date, three policies, ceilings, pools, revocation, eligibility) · BR-2/BR-25 multipliers, the qualifying day, BR-3/INV-16 at configuration, tags · FR-EMP-16's person-day layer and concurrency · runs, triggers, idempotency, locks, halts, the PD-351 window · the three tables' invariants · the seven routes, the two permissions, tenancy · T-7/T-1/T-4/P-4's classification parts · the five corpus grids as the T1 oracle · every handover into D6/D9/D7/D4/D3/D0 |
| **Not in scope** | Pricing any bucket (M6/M7) · rounding, grace, pairing, acceptance, the authorisation entity and A-17 itself (M4) · المطلوب, `roster_hours`, the holiday calendar's roster half (M3) · `checkout_threshold` / `calendar` sources and AMCO (phase 7) · the close (M7) · the permission grid's lack of a customer source (`QA-90`, M1's) · the rules engine's own laws (M1) |
| **Files** | `RULES.md` — 166 rules in 14 sections (A inputs & identity … N perf/ops), each with evidence tier, enforcement point, existing coverage, oracle, notes; 19 minted `QA-113`…`QA-131`; a 21-row predicted-failing table · `SCENARIOS.md` — 141 scenarios (`M5-S-001`…`M5-S-144`), the twelve fields each, 31 carrying a *Predicted at baseline* that differs from the expectation · `SELF-REVIEW.md` — source-by-source coverage (re-verified, not copied), the repairs, thirteen evidence gaps, the contradictions, the predicted-failing list, the handover table |
| **Open items raised** | `qa/OPEN-QUESTIONS.md` §J: `QA-113`…`QA-131` (nineteen), plus `(update)` rows on `QA-15`/`QA-51`, `QA-67`, `QA-80`, `QA-92`, `QA-94` |

## Sources studied for this module (at the baseline commit)

The full table is `RULES.md` «Sources read»; the families in one line each:

| Family | Read in full | Read in part / grep-verified |
|---|---|---|
| Requirements | §4.4, §5 BR-1…25, §7, §8, §9.1, §10 C/D/E/L, the FR-EMP-11/15/16, FR-ATT-4/6/9/12/14, FR-FRI-4/7/11 rows | §4.6 for the D6 handover |
| PRD | §3.2.4, §3.2.5, §3.3 (INV-1/4/7/9/16/21/22), §4.3 (the seven kinds + rounding/grace/queue_sla/billing_ot/exempt), §5.3.4/5/8, §5.4 whole, §5.5.3, §8.2 | §5.5.2, §5.6, §7.1 by pointer |
| Customer voice | v3 ثالثاً/رابعاً + appendix; third meeting §1.2, §2.2, §3.1, §5.1; `docs/answers/2026-09-01-review-queues.md` L135–160 | the rest by heading |
| Build record | phase-4 README/spec/gate/tasks in full; DECISIONS PD-11, PD-13, PD-346…352 + 25 phase-3 PDs; STATUS phase-4 sections, blockers, CF-35/36/43, the phase-4→5 handoff; the three phase-4 handoffs in full | `references.md` skimmed |
| Evidence (T1) | X5 §0, X7 §1–§4/§11–§12, VA §10/§13/§19, the 05 README «ما ثبت», the Phosphate unit's proven rules, two `.py` classification loops, the **five corpus grids** (profiled and re-derived by script), the **five authored p4 fixtures** | no workbook opened |
| Code (direct) | the six engine files in full; the runner's critical regions; controller; contracts; the seven templates; migrations 0400–0406 (constraints/grants); the seeds' profile values; the matrix block; the three screens' classification parts; the coverage reader; the payable gate; payroll's rollup and holiday allowance; `platform/time.ts` | the rest of the runner, the trace builder, the summary/day queries, triggers, the refresh drain |
| Tests (as intent) | every `describe`/`it` title of `gates/p4` (36 files), `cases/d` (7), `operations/classification` (3), `inv-01`, `inv-16`, the perf file, the six app specs — 192 api `it`s | none run |

## How to use this module

1. Run the **predicted-failing** scenarios first (`SELF-REVIEW.md` §5), and **M5-S-032 before anything else**: if an ordinary timed night on a work cover comes back with a 6 h holiday bucket and a critical `midnight_ph_choice` item, every 24/7 site is mis-classified on every night (`QA-113`) — check the 15-Sep walk's August department first, since its «0 opened items» is the one observation that could refute it.
2. Then the **T1-grid** scenarios — this is the first module whose oracle is per-day, machine-extracted, workbook-formula output: S-120…S-124 (the five grids whole), S-001/002/003/005/007/008 (the shapes), S-046/S-050/S-123 (the JPMC eight), S-065/S-121 (D2), S-122/S-129 (GAS), S-130 (D7). A mismatch here is a defect against the customer's own formulas; the gate date must be AFTER the month (PD-13) or every OT cell also opens an item.
3. Then the **authored-fixture** scenarios (S-020/021/022/030 midnight; S-040…S-043 authorisation; S-014 standard day; S-066/S-068 person-day) — PRD arithmetic the build itself labels `authored`; a match confirms the design, not the customer.
4. Then the **measured** ones (S-045, S-075, S-102, S-112–S-114, S-141–S-144): the numbers are the close-out's, drift detectors not truths.
5. Then the **permission grid** (S-100, S-104) knowing the grid is build-authored (`QA-90`): S-104 is already a confirmed mismatch, not an unproven grid.
6. Log every refusal whose code no source names (the three `DatedRowStarted` 409s, the pre-window 500, the `RangeError`) under `QA-80` — record what is returned, never assert a code that does not exist.
7. Where a scenario is a **handover row** (S-131…S-139, S-089, S-009, S-063, S-041), it is a contract for the consumer module to falsify — `SELF-REVIEW.md` §6 lists all fifteen, consumer by consumer. M6/M7 must open with S-089/S-132: payroll prices whatever `day_classification` holds.
