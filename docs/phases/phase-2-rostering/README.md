# Phase 2 — Rostering and required-hours

## 1. Objective

At the end of this phase the system can describe every roster the corpus contains and derive المطلوب from it without ever storing it: shift types with handover moments, a cycle generator that produces the Phosphate 6-hour boundary Sundays as a side effect of its parameters, patterns scoped by site/department and period, dated assignment segments (open-ended, department-level) that cannot overlap, a flip that writes its transition day down and shows the cut-over before it is confirmed, and two projections — `required_hours` (المطلوب, PH-exclusive) and `roster_hours` (PH-inclusive) — that are `GET`-only by construction. Holidays are data with per-client recognition; special treatment is a dated window with a payroll face and a billing face; the client's coverage commitment is modelled beside the employment roster so the gap between them can be priced in phase 7.

This is the module where the previous vendor's engagement ended, and it ended on a storage decision: المطلوب was persisted while one Phosphate pattern ranges 168–204 across a year (`FR-ROS-3b`, PRD §5.2). `PRD-INV-2` is the whole point of this phase.

## 2. PRD mapping

PRD phase **P2** (`docs/PRD.md` §9). Module (§2.3): `rostering` in full — shift types · cycle generator · patterns · assignments · المطلوب · holidays · special periods. Depends on the kernels `identity` and `org` (phase 1) and `rules` (phase 0).

## 3. Prerequisites

- Phase 1 gate green (`docs/phases/phase-1-org-identity-access/gate.md`): `site`, `department`, `employment_contract`, `person`, `commercial_contract` exist; the `ContractCohortSource` feeds the completeness check; the authorisation matrix generator is in place.
- Phase 0's rules engine: the `transition_day` kind gets its implementation here; `special period` values are data, not rules (PRD §5.2.4).
- Decisions consumed (`DECISIONS.md`): **PD-9** `special_month_adjustment` → `special_period_adjustment` (dated window); **PD-15** no new screen ids in this phase. Open questions with shipped defaults: **س6** flip cut-over semantics → ship `split_at_handover` and show the cut-over point before confirm (third meeting §5.6); **س7** special periods for other patterns → seed only the two confirmed mappings (12 → 9, 8 → 6, i.e. ratio 0.75) and tag every other pattern's special-period value `unconfirmed`.
- Customer deliverables: none block the build. The Phosphate yearly Roster sheet (`Phosphate_Salary_7_2026.xlsx`, sheet `Roster`, 403 dated columns) is already in `docs/files-sent-from-them` and is the gate fixture; extracting it needs the Python venv with `openpyxl` (see `gate.md` §2 and the memory note "verification scripts need a venv"). The customer's annual holiday calendar («أنا ما حدّدت العطل بالسنة», third meeting §9) is not needed for the build — `HOLIDAYS_2026` from the seed data stands in, tagged `unconfirmed`.

## 4. Scope

**In**

- Tables of PRD §3.2.3 with the plan's additions (`spec.md` §1), the `required_hours` and `roster_hours` projections with the three-mechanism enforcement of `PRD-INV-2`, and the single permitted stored threshold (`all_or_prorate.threshold_hours`, validated at dry run).
- The generalized cycle generator (`FR-ROS-3a`): handover splits, monthly slices, the 403-day yearly plan, any shift length 8/10/12/16 and any cycle length.
- Pattern registry with `BR-14` identity, authored and generated patterns, the deduplication finder (`FR-ROS-9`).
- Dated assignment segments (`FR-ROS-3c`): `EXCLUDE` overlap (`PRD-INV-3`), **open-ended** (`valid_to NULL`) and **department-level** (third meeting §3.1), month-boundary re-assignment (`B5`), personal patterns (`B4`).
- Flip (`FR-ROS-6`, `6a`, `6b`): preview → confirm; transition rules `double_shift` / `enforced_rest` / `split_at_handover` writing `transition_day_override`; the cut-over point shown before confirm; forward-only; configurable authorising role; the optional compensation allowance hook (`FR-PAY-14`, off).
- Holidays as data (`BR-22`), blocks and lengths, per-client recognition (`FR-FRI-11`).
- Special periods (`FR-ROS-5a`, `BR-17`) as dated windows that may cross a month boundary, ratio-or-value, either direction, payroll face and billing face, المطلوب derived day by day from the window in force (third meeting §3.2).
- Client roster declaration and translation (`FR-ROS-8`, `BR-24`): import of D/N/OFF codes and duty strings, mapping to internal patterns, the variance in **hours and heads** (pricing is phase 7).
- Screens A-8, R-1…R-11 wired; seeds for all of the above.

**Out** (owned elsewhere)

- Attendance, absences, approvals: the `ph_adjacent_absence_reduction` term of المطلوب (`FR-ROS-4`, case `E10`) reads absences that exist only from phase 3; this phase ships the hook, phase 5 asserts the number. The flip's "approved days that will re-open" list reads approvals that exist from phases 3 and 6; this phase ships the interface and the empty result.
- Money: the flip preview's **pay delta** is exact only once phase 5's pay models exist; this phase returns hours deltas always and an *indicative* money delta through phase 0's `DryRunEvaluator` where a template is implemented (`monthly` only). `rest_entitlement`'s consumption of `roster_hours` is phase 5.
- Pricing the roster variance (`B-4`, `R-10` priced column) and the coverage-commitment report → phase 7; this phase delivers the hours/heads variance and the data.
- Any screen id not in the list; `T-13` (roster/attendance mismatch) is phase 3.

## 5. Deliverables (checklist)

From PRD §9's P2 row, expanded:

- [ ] Shift types with window, crosses-midnight, nominal hours, **handover moment**
- [ ] **Cycle generator with handover splits** — 12:00 in 06:00–18:00 ⇒ 6 + 6; 18:00 on the edge of 18:00–06:00 ⇒ whole; 10:00 ⇒ 4 + 8, no code change
- [ ] Pattern registry, `BR-14` identity `(name, site/department, period)`, generated vs authored, dedup finder
- [ ] **Dated assignment segments**, open-ended and department-level, `EXCLUDE` overlap
- [ ] **`transition_day_override`** written by the flip, read first by the projections, never edited by hand
- [ ] Flips with transition rules, the optional compensation allowance, the cut-over preview, forward-only, touched-day re-open hook
- [ ] **المطلوب *and* `roster_hours` projections**, `GET`-only, refreshed on every plan/assignment/override/holiday/special-period change and inside a caller-supplied transaction
- [ ] Holidays, blocks, per-client recognition
- [ ] **Special periods as dated windows**, two faces (PD-9, third meeting §3.2)
- [ ] Client roster declaration, translation mapping, hours/heads variance
- [ ] `transition_day` rule kind implemented; completeness assertions for it
- [ ] Screens A-8, R-1…R-11 on real data; the day axis LTR inside the RTL page on R-4, R-5, R-11 (PRD §6.0(3)); R-6 as Touch approve/preview
- [ ] Seeds: shift types, cycles, the Phosphate yearly plan, patterns for every seed site, assignments for the seed population, `HOLIDAYS_2026` with recognition, the Ramadan special period, Maint's declaration

## 6. Screens

| Screen | Device | Needs from the API | Prototype file |
|---|---|---|---|
| A-8 Holiday calendar | Desktop | calendars by year; holidays CRUD with block and length; per-client recognition matrix | `app/src/pages/admin/A08Holidays.tsx` |
| R-1 Shift types | Desktop | CRUD; validation of window/handover; usage count | `app/src/pages/roster/R01ShiftTypes.tsx` |
| R-2 Cycle definitions | Desktop | CRUD; sequence editor; transition-day rule; *generate* | `R02Cycles.tsx` |
| R-3 Pattern registry | Desktop | list scoped by site/department + period; generated vs authored; dedup candidates | `R03Patterns.tsx` |
| R-4 Yearly plan | Desktop | the 403-day plan per pattern with boundary splits; generate monthly slices; per-month المطلوب table; **day axis LTR** | `R04YearlyPlan.tsx` |
| R-5 Assignment timeline | Desktop | segments per employee; split (creates two segments); conflicts rejected with the 409 from `PRD-INV-3`; **day axis LTR** | `R05AssignmentTimeline.tsx` |
| R-6 Flip | **Touch** (approve/preview only) | preview: cut-over point, transition day, Δالمطلوب, Δ`roster_hours`, indicative pay delta, re-open list; confirm | `R06Flip.tsx` |
| R-7 المطلوب view | Desktop | per person/contract/month: المطلوب **and** `roster_hours` side by side with the segment/override/special-period breakdown; **no edit control exists** | `R07Matloub.tsx` |
| R-8 Special periods | Desktop | windows CRUD (from/to, pattern, ratio or value, faces); which months a window touches | `R08SpecialMonths.tsx` |
| R-9 Client roster declaration | Desktop | import; mapping editor code → pattern; unmapped codes | `R09ClientDeclaration.tsx` |
| R-10 Roster variance | Desktop | declared vs employed heads and hours per department/period (priced column arrives in phase 7) | `R10Variance.tsx` |
| R-11 Transition days | Desktop | the generated `transition_day_override` rows: date, outgoing/incoming pattern, 6 + 6, rule, flip; read-only; **day axis LTR** | `R11TransitionDays.tsx` |

## 7. Exit gate (PRD §9, verbatim)

> Case group **B** green; the Phosphate 403-day plan regenerates A1 = 168/174/186/192/198/204 across the year **exactly**; 58/58 boundary Sundays; `INV-2`, `INV-3`, **`INV-22`** green; a single-employee mid-month flip executes end to end (**G4**) **and the transition day's outgoing hours appear in المطلوب**

Full checklist and commands: [`gate.md`](gate.md).

## 8. Handoff to phase 3

Phase 3 inherits: `pattern_day` per contract and date (the roster the attendance grid pre-fills from — "suggested fill"); `required_hours`/`roster_hours` read models (`GET` only; the attendance grid's المطلوب column and `T-13`'s three-way comparison); `transition_day_override` (an 18-hour `double_shift` day must raise the >16 h alert of `FR-ATT-9` without blocking); `holiday` and `client_holiday_recognition` (PH classification in phase 4 reads `pattern_day.day_kind = public_holiday`); `special_period_adjustment` (hours credited as a full day for payroll, phase 5); `client_roster_declaration` (the third leg of `T-13`); the `AbsenceSource` and `ApprovalReopenSource` interfaces to implement; `flip_event.touched_days` semantics (every touched approved day re-enters approval at its first station — phase 6 executes it).

## 9. Risks

- **A stored المطلوب creeps back in** — as a cache, a denormalised column, a "target hours" field on the contract. Three mechanisms, each with its own test (`gate.md` §2), and a review checklist item on every PR of every later phase: *does this add a required-hours-like column or a write path to the projection?*
- **The transition day loses hours again.** The `EXCLUDE` constraint gives the flip date to one segment; without reading `transition_day_override` first, `split_at_handover` silently drops the outgoing 6 h (PRD §5.2.2 v1.1 note). The G4 test asserts the outgoing hours are in المطلوب, and the projection reads the override table before the segment — in that order, in code, with a test that would fail if the order were swapped.
- **The flip cut-over is left ambiguous** (س6, the question the customer asked and the prototype did not answer — third meeting §5.6). The preview shows the exact moment (date + handover time), what happens to the swapped rest day, and المطلوب before/after, and the confirm carries the preview it was based on (`flip_event.preview_report`). If the customer later answers س6 differently, it is a change of `transition_day_rule`, not a redesign.
- **Special periods crossing months** (Ramadan starts mid-month): the window model derives المطلوب day by day; a month may carry two hour regimes. The test seeds a window 2026-02-18 → 2026-03-19 and asserts both months.
