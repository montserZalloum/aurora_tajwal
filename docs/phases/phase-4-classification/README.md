# Phase 4 — Classification

## 1. Objective

At the end of this phase every attendance record that phase 3 captures is classified: for each contract-day the `BR-1` identity splits the actual hours into basic, overtime, rest-day and holiday buckets, the continuity invariant is a database `CHECK` (`PRD-INV-1`) rather than a spreadsheet column nobody reads, overtime is split into its authorised and unauthorised halves under the phase-3 authorisations, a night shift crossing a public-holiday boundary (into **or** out of a PH) is split at local midnight with the `bucket_source` recorded and the mandatory per-occurrence choice queued with both computations, and a second, person-per-day layer holds the statutory figure a labour inspector asks for. Nothing is priced yet; the multipliers are resolved and attached so that phase 5 (payroll) and phase 7 (billing) read one classification as siblings.

It is the smallest module in the system, and the one rule that survives unchanged across every payroll file in the corpus (PRD §5.4). Everything downstream inherits a defect made here.

## 2. PRD mapping

PRD phase **P4** (`docs/PRD.md` §9, line 2501). Module (§2.3): `classification`, under *Operations*, reading `attendance` (phase 3) and `rostering` (phase 2) and the `rules` kernel (phase 0). **Dependency law:** `classification` never imports `payroll`; `payroll` and `billing` are siblings reading this module's output (`BR-15`, AD-6). Pipeline stations E (per contract) and E2 (per person-day) of §5.0.

## 3. Prerequisites

- Phase 3 gate green: `attendance_record` with `payable_seconds`, `entry_date`, `out_of_roster` (generated), `overtime_authorization` with `document_key NOT NULL` and the `ot_authorization` rule kind incl. the per-department enablement (third meeting §1.2) and the gate-from date (`DECISIONS.md` PD-13); `review_queue_item` with the kinds list; the corpus grid fixtures under `api/test/fixtures/corpus/` (if phase 3 did not extract them, task P4-T01 does — needs a venv with `openpyxl`, no system python here has it).
- Phase 2 gate green: `pattern_day` per contract-day (kind `work | rest | public_holiday`, hours carried on PH days), `transition_day_override` read first, `client_holiday_recognition`.
- Phase 0: resolver, trace, completeness, `rest_day_multiplier` / `ph_multiplier` / `midnight_ph` / `ot_rule` / `qualifying_day` / `classification_source` schemas registered with defaults.
- Decisions consumed (shipped defaults, never blocking): **DD-17** `midnight_ph.bucket_source = overtime_first` plus the mandatory per-occurrence choice; **PD-11** classification source is a profile parameter, `roster_comparison` here, `checkout_threshold` and `calendar` in phase 7; **PD-13** the authorisation gate has an effective date and parallel-run months evaluate with it off; **DD-16** rounding is phase 3's (classification reads `payable_seconds`, already rounded per `rounding.applied_at`).
- No customer deliverable gates this phase. The corpus contains no PH-crossing night (PRD §5.4.3, requirements §4.4), so that gate case is **authored**, and the acceptance report says so.

## 4. Scope

**In**

- `day_classification` and `person_day_classification` (PRD §3.2.5) with the two `CHECK` constraints, `UNIQUE(attendance_record_id)`, `midnight_split_source`, and the plan's additions (`classification_source`, resolved multipliers, run and decision records).
- The `BR-1` engine as the `roster_comparison` implementation of a `ClassificationSource` interface, with the continuity guard common to every source.
- `BR-20`: a declared standard day so a population whose pay ignores the roster (the shutdown's 456 rows) is still classified.
- `BR-5a` midnight/PH second pass with `bucket_source`, the `midnight_ph_choice` queue item carrying **both computations**, the recorded decision with reason and audit. Both orientations are covered: a work day crossing **into** a PH redistributes the stored first pass in `bucket_source` order, while the entry-day-is-PH orientation classifies by physical segment against the entry PH day's carried `R` so both candidates coincide (PD-349).
- `FR-ATT-6` / `PRD-INV-21` overtime split into authorised and unauthorised halves against the phase-3 cover, `unauthorised_overtime` queue items, the department toggle and the gate-from date honoured.
- `FR-EMP-16` person-day layer computed in the same pass; the >16 h / >24 h person-day alerts reconciled against it; the concurrency check kind recorded (`time_overlap` vs `day_sum_only`, PRD §5.4.5).
- Multiplier matrix (`BR-2`) resolved per subject down to the person (`BR-25`, case D5) and attached to the classification for the trace and the priced previews; `ot_rule`'s bucket side; `qualifying_day` flag per day for phase 5's rest proration.
- The classification runner: scope × period jobs, single-record synchronous reclassification inside the phase-3 edit budget, triggers (attendance change, roster change, authorisation change, holiday change, midnight decision), idempotency by input hash, a period-lock hook phase 5 fills.
- API: `POST /classification/run`, `POST /classification/reclassify`, `GET /classification/day`, `GET /classification/person-day`, `GET /classification/summary` (server-side bucket totals with row counts for T-1), `POST /classification/midnight-ph/{item}/decide`; classification traces through phase 0's `GET /traces/{id}`.
- Frontend: no new screen. T-7 renders the two new kinds with both computations and the decide action; T-1's totals row and T-4's per-contract split read the summary endpoint; the trace adapter learns the classification step kinds so P-4 (phase 5) and the grid tooltips render them.
- Case group **D** (D1–D7) as tests on corpus fixtures; `INV-1` as a constraint-violation test.

**Out** (owned elsewhere)

- Pricing of any bucket, the premium denominator arithmetic, `INV-16`'s money assertion, the six pay models → phase 5. D6 lands here **only** as the configuration-time denominator check (phase 0's completeness) exercised with the shifts template's parameters.
- `checkout_threshold` and `calendar` classification sources, AMCO's Friday-as-holiday rule, `billing_ot` → phase 7. The interface is built here so phase 7 adds implementations, not branches.
- Rounding, grace, adjustments, the authorisation entity and screen A-17, geographic implausibility at pairing time, the queue SLA schema → phase 3.
- Rest entitlement, holiday allowance, `roster_hours` vs المطلوب arithmetic → phase 5 / phase 2 (classification reads `pattern_day` per day and never sums either projection).
- Close blocking by `unauthorised_overtime` (`queue_sla.blocks_close`) → phase 5's close.

## 5. Deliverables (checklist)

From PRD §9's P4 row, expanded, plus the third-meeting items the README matrix assigns here:

- [ ] `BR-1` engine as `ClassificationSource.roster_comparison`; continuity guard in code **and** `CHECK` in the schema (`INV-1`, §7-1 hard block)
- [ ] Per-contract **and** per-person-day layers, one pass, both retained (`FR-EMP-16`)
- [ ] Midnight/PH split with `bucket_source` and the mandatory choice (`BR-5a`, DD-17): detection, queue item with both computations, decision entity, reclassification on decision
- [ ] Multiplier matrix incl. `rest_day_multiplier`, resolved to the person (`BR-2`, `BR-25`, D5)
- [ ] Authorised/unauthorised OT split (`FR-ATT-6`, `INV-21`) with the department toggle and gate-from date; `unauthorised_overtime` queue items
- [ ] `BR-20` declared standard day
- [ ] Classification-source abstraction with `roster_comparison` (third meeting §2.2, PD-11); no client-named branch anywhere
- [ ] Runner, triggers, idempotency, single-record path, period-lock hook
- [ ] Endpoints and the summary totals with row counts (`INV-9`)
- [ ] T-7 payloads for the two kinds; T-1/T-4 totals; trace adapter
- [ ] Group D fixtures from the corpus units; the authored PH-crossing case
- [ ] Performance: single reclassification < 300 ms; a 456 × 31 department-month < 20 s

## 6. Screens

No new screen ships in this phase (`docs/screens.md`, build order: "P4 — No new screens (feeds T-7 queue kinds and P-4's trace)"). What changes in existing, already-wired screens:

| Screen | Device | Change | Prototype file |
|---|---|---|---|
| T-7 Review queues | Dual | kinds `midnight_ph_choice` (both computations side by side, weighted hours now, JOD once phase 5 registers its pricer; *decide* with reason) and `unauthorised_overtime` (hours, the cover searched, the department toggle state, link to A-17) | `app/src/pages/attendance/T07ReviewQueues.tsx` |
| T-1 Monthly grid | Dual | totals row per contract: actual · المطلوب · basic · OT (authorised / unauthorised) · rest · holiday from `/classification/summary`, server-side, with the row count; cell tooltip shows the day's buckets and the trace link | `app/src/pages/attendance/T01MonthlyGrid.tsx` (phase 3 wired it) |
| T-4 Per-employee month | Dual | per-contract bucket columns and the person-day statutory line | `app/src/pages/attendance/T04EmployeeMonth.tsx` |
| P-4 Payslip (phase 5) | Desktop | consumes the classification trace steps through the adapter this phase adds | `app/src/pages/payroll/P04Payslip.tsx`, `app/src/ui/Trace.tsx` |

## 7. Exit gate (PRD §9, verbatim)

> Case group **D** green; `INV-1` green; عتويل's 496 h produces 0 contract-OT **and** the correct person-day statutory overtime; a PH-crossing night reproduces both `bucket_source` computations and records the choice

Full checklist and commands: [`gate.md`](gate.md).

## 8. Handoff to phase 5 (and phase 7)

Phase 5 inherits: `day_classification` rows in **seconds** per bucket with `authorised_overtime_seconds` / `unauthorised_overtime_seconds`, `resolved_multipliers` (informative — payroll re-resolves inside its own rule snapshot and re-runs classification inside the run transaction, see `spec.md` §2.9), `qualifies_as_worked_day` per record for `rest_proration`, `person_day_classification` for the SS day count (`COUNT(DISTINCT entry_date)`, `BR-9b`) and `INV-12`'s person-level view, the `ClassificationPricer` interface to attach JOD to the midnight choice, the `PeriodLock` hook, the trace step kinds. Phase 7 inherits the `ClassificationSource` interface and `day_classification.classification_source`.

## 9. Risks

- **The second pass silently reorders the first.** The midnight split is a redistribution of an already-valid day; if an implementer folds it into the identity, `bucket_source` stops meaning anything and the two priced computations diverge from what is stored. The gate asserts both computations from one stored first-pass result. For the entry-day-is-PH orientation there is no reorder to hide in: `bucket_source` is degenerate (both candidates identical, delta 0) and the test pins the PH day's carried `R` (PD-349), so an implementation that treats a PH day as `R = null` fails the arithmetic.
- **Per-contract classification hides the person** (PRD §5.4.4). The 496 h test is the guard: 0 contract-OT is correct *and* insufficient; the person-day row must show 8 h × 31 of statutory overtime.
- **A rule that is not a kind is invisible to the completeness check** (PRD §3.2.8). `rest_day_multiplier` and `classification_source` are kinds precisely so that a site without them fails activation, not payroll. The gate seeds a profile missing one and asserts the check names it.
- **Money leaks into this module.** The dependency law is enforced by the import rule in CI (`CONVENTIONS.md` §1); the priced preview in T-7 goes through an interface the payroll module implements, never through an import.
