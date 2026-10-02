# Phase 4 — exit gate

## 1. PRD §9 gate, verbatim

> Case group **D** green; `INV-1` green; عتويل's 496 h produces 0 contract-OT **and** the correct person-day statutory overtime; a PH-crossing night reproduces both `bucket_source` computations and records the choice

## 2. Automated — `pnpm gate:phase 4` (plus `pnpm gate` green)

| Test file | Proves |
|---|---|
| `api/test/invariants/inv-01.spec.ts` | a direct `INSERT`/`UPDATE` of a `day_classification` whose buckets do not sum to `actual_seconds` raises the `CHECK`; one whose authorised + unauthorised ≠ overtime raises; a second row for the same `attendance_record_id` raises `UNIQUE`; in code, a `ClassificationSource` returning non-summing buckets throws `ContinuityViolation` before any write (PRD §8.1: the violation is attempted, not merely absent) |
| `api/test/cases/d/d1-shidiya-daily-336h.spec.ts` | Ahmad Akram's July grid (pattern K, JPMC unit) classifies to Σ basic **240 h** and Σ overtime **96 h** with every day summing; the pay figures (516 / 494.25) are asserted in phase 5, not here |
| `api/test/cases/d/d2-multi-contract-496h.spec.ts` | النجار (Cementra-other May) and عتويل (two contracts): per-contract overtime **0** on each row; `person_day_classification.total = 16 h` per day, `statutory_overtime = 8 h` per day, **248 h** for the month, `concurrency_check_kind = day_sum_only` |
| `api/test/cases/d/d3-jpmc-deleted-ot-link.spec.ts` | the 7 monthly rows classify to **385.5 h** of overtime in total (the hours the file dropped); قصي's day grid yields 6 h overtime + 27 h rest-day and nothing in this module can produce the file's hand-typed 27/0; the corpus's `AR = FALSE` rows are unrepresentable |
| `api/test/cases/d/d4-personal-flat-day-rate.spec.ts` | احمد غنيمه resolves a person-scope `ot_rule` (`same_rate`) over the site's rule; `resolved_multipliers.ot.rule_id` is the person rule, the trace says `scope=person(…) > scope=site(…)`; his buckets are the ordinary identity |
| `api/test/cases/d/d5-personal-rest-multiplier.spec.ts` | طه حسن and عبد العظيم resolve `rest_day_multiplier = 1.5` at person scope over the shifts profile's 1.25; their colleagues on the same pattern resolve 1.25; the trace names the winner |
| `api/test/cases/d/d6-premium-denominator-inversion.spec.ts` | a shifts profile with `premium_denominator = 248` and basic on المطلوب (156 / 144) fails the completeness check with `denominator_inversion` naming the cohort; the plan default passes; the daily-wage flat 1 JD/h below basic 1.75 yields a warning requiring acknowledgement, and activation succeeds after it (`INV-16` as narrowed in PRD §3.3) |
| `api/test/cases/d/d7-type-semantics-per-site.spec.ts` | the same day grid classified under `attendance_type = شفتات` and `= يوميات` yields identical buckets; the Phosphate profile maps both types to the same rules — type semantics are configuration, not code |
| `api/test/gates/p4/identity-br1.spec.ts` | the four branches of §2.2 (work day, rest day, PH day worked, PH day unworked ⇒ `ph_allowance_seconds`), `A = 0` on a work day writes an all-zero row, an unassigned day with no standard day is rest-day work, `out_of_roster` records are classified and flagged, attendance type is never read |
| `api/test/gates/p4/standard-day-br20.spec.ts` | the 40-row shutdown slice with no assignments and `standard_day_hours = 12`: a 14 h day ⇒ basic 12 h, overtime 2 h, `standard_day_applied = true`; with the parameter null the same day is 14 h rest-day work; the profile's completeness warning fires for the مقطوع cohort without the parameter |
| `api/test/gates/p4/ph-crossing-night-bucket-source.spec.ts` | the authored night (A = 14 h, R = 12 h, 6 h inside the PH): stored first pass basic 12 / overtime 2; `overtime_first` ⇒ **8 / 0 / 6**, `basic_first` ⇒ **6 / 2 / 6**, both sum to 14; a `midnight_ph_choice` item carries both distributions and the weighted-hours delta; deciding `basic_first` with a reason writes `midnight_ph_decision`, reclassifies to 6 / 2 / 6, sets `midnight_split_source`, closes the item, and the audit event carries the decision; deciding without a reason is 422; the item is opened even when the decision equals the default; both orientations of the crossing — the entry-day-is-PH orientation carries `R = 12 h`, classifies by physical segment and gives **8 / 0 / 0 / 6** for both `bucket_source` candidates with a weighted-hours delta of **0** (PD-349), while the `midnight_ph_choice` item is still opened |
| `api/test/gates/p4/midnight-decision-audit.spec.ts` | `midnight_ph_decision` is append-only SUPERSESSION (PD-348): the application role gets `SELECT`, `INSERT` and a column-level `UPDATE` on `superseded_at`/`superseded_by` ONLY, and a decided-field `UPDATE` and `DELETE` are refused; a second decision on the same record inserts a new row (a new queue item) and stamps the previous current row superseded, so exactly one row is CURRENT (`superseded_at IS NULL`) and the old row stays as immutable evidence; a second current row raises `midnight_ph_decision_current` |
| `api/test/gates/p4/midnight-decision-lifecycle.spec.ts` | the same lifecycle at the schema: the partial unique index refuses a second CURRENT decision; the supersession stamp + new row commit in one transaction (the self-FK is deferred); the paired `superseded_at`/`superseded_by` CHECK holds; a decided field is not writable by the application role |
| `api/test/gates/p4/authorised-split.spec.ts` | no cover ⇒ authorised 0 / unauthorised = overtime and an `unauthorised_overtime` item; a department cover with a 10 h ceiling over three days of 4 h overtime ⇒ 4 / 4 / 2 authorised in entry-date order and the third day queued; revoking the cover reclassifies to 0 authorised; `not_required` on a department (the toggle) ⇒ all authorised and the choice listed in the run summary; the two halves always sum to overtime |
| `api/test/gates/p4/authorisation-gate-from.spec.ts` | a record dated before `ot_authorization_gate_from` is fully authorised with `policy_note = gate_off_before_effective_date`; the same record one day after the date needs cover (PD-13) |
| `api/test/gates/p4/atwil-496h.spec.ts` | the gate's named case end to end through the runner (not the pure function): two contracts, 31 days, 8 h each ⇒ 0 contract-OT on 62 rows **and** 31 person-day rows with 8 h statutory overtime each |
| `api/test/gates/p4/person-day-layer.spec.ts` | one CURRENT row per (entity, person, date) regardless of contract count (the compliance view filters `superseded_at IS NULL`, PD-347); `over_16h` false at exactly 16 h and true at 16 h 1 s; `over_24h` at 24 h 1 s; timed rows with an overlap ⇒ `time_overlap` and an `attribution_ambiguous` item; phase-3 `over_16h_person_day` items are closed when the total drops below 16 h and opened when it rises; a same-day duplicate-person merge combines a colliding pair into one current row and keeps both originals as superseded evidence |
| `api/test/gates/p4/classification-movers.spec.ts` | the two classification movers: `day_classification` takes the plain mover because its key is not person-keyed; `person_day_classification` repoints non-colliding days and COMBINES a same-day collision into one current sum, superseding both originals (`superseded_by` set), asserted through the real mover and the real `MergeService.execute` path |
| `api/test/gates/p4/classification-source-template-upgrade.spec.ts` | the `classification_source` template upgrades WITHOUT a reset: a pre-P4 v1 row is left unmutated, v2 is added beside it (`supersedes_template_id = v1`), the seed authors the profile rules against v2, and a re-seed is idempotent |
| `api/test/gates/p4/continuity-guard-all-sources.spec.ts` | a fake `ClassificationSource` registered under a phase-7 key returning non-summing buckets is rejected by the guard; a summing one passes through the second and third passes unchanged in shape; `day_classification.classification_source` records the key |
| `api/test/gates/p4/reclassify-triggers-idempotent.spec.ts` | re-running with unchanged inputs writes nothing and creates no trace (`input_hash`); an attendance adjustment, a flip touching the date, a holiday-recognition change, an authorisation revoke and a midnight decision each trigger exactly the affected records with the right `trigger_kind`; a `NeverLocked` → locked hook makes the run report `locked_skipped` without writing |
| `api/test/gates/p4/run-halts.spec.ts` | a seeded ambiguity for one cohort halts only that cohort's subjects; the run finishes with `halts[]` naming both rule ids; the API returns them in the phase-0 envelope |
| `api/test/gates/p4/multiplier-person-scope.spec.ts` | all four kinds resolve for every seeded cohort; a person-scope rule wins for its person only; `resolved_multipliers` carries `rule_id`, scope and `because` and never a JOD value |
| `api/test/gates/p4/trace-shape.spec.ts` | the classification trace has the step kinds of `spec.md` §2.10 in order; `from` strings name the source rows (`attendance_record#…`, `pattern_day` / `transition_day_override#…`, `overtime_authorization#…`); `GET /traces/{id}` returns it; the frontend adapter maps every kind onto a `TraceStep.layer` |
| `api/test/gates/p4/summary-row-count.spec.ts` | `/classification/summary` totals equal the sum over all rows of the scope regardless of pagination; `total_row_count` stated; authorised and unauthorised overtime reported separately (`INV-9`) |
| `api/test/gates/p4/roster-semantics.spec.ts` | **P4-FIX-01**: the installed `day_classification.roster_seconds` comment (0403, a metadata-only correction superseding 0400) states the roster-cover split — POSITIVE for work/PH, ZERO for a rest cover, NULL only for a date no pattern day covers — and names PD-349/PRD-INV-22; the superseded «(rest, PH, unassigned)» claim is gone |
| `api/test/gates/p4/api-decide.spec.ts` · `api-run.spec.ts` | decide: 422 without reason, 409 on a closed item, audited as sensitive; run: `Idempotency-Key` replay returns the same `run_id`; SSE progress events arrive; the summary lists halts, opened and closed items |
| `api/test/gates/p4/dependency-law.spec.ts` | the import rule fails on a test file importing `api/src/money/*` from the classification module; `packages/contracts/src/classification` exports no `Money` type |
| `app/test/pages/t07-classification-kinds.spec.tsx` · `t01-totals.spec.tsx` · `t04-split.spec.tsx` · `app/test/api/traces-classification.spec.ts` | the renderers, the totals binding, the split columns, the adapter — against msw with the OpenAPI examples |

## 3. Manual — in the running app (seeded May 2026 Cementra main and July 2026 JPMC)

1. `POST /classification/run` for the Cementra main department, 2026-05 (via the T-1 toolbar action added in phase 3, or the API): progress on the status bar; the summary shows 0 halts and the count of `unauthorised_overtime` items opened (the 2,586 OT hours have no authorisations in history — with the gate-from date set after May 2026 they are all authorised and the summary says `gate_off_before_effective_date`; with it set before, they queue. Do both and record both counts).
2. T-1 for that department: the totals row shows actual · المطلوب · basic · OT (authorised / unauthorised) · rest · holiday with the row count in the footer; a night-shift cell shows the crossing marker; the cell tooltip opens the trace and every step renders through `WhyThisNumber` without a raw number in Arabic text (DS-11).
3. T-7: the authored PH-crossing night (seeded) appears under `midnight_ph_choice` with two columns, the default marked, the weighted-hours delta, and a note that JOD pricing arrives with payroll; decide `basic_first` with a reason; the item closes; the cell in T-1 now shows holiday 6 h and the audit endpoint lists the decision with actor and reason.
4. T-7: an `unauthorised_overtime` item shows the hours, the cover searched, and a link to A-17; grant a retroactive authorisation covering it there; the item closes on the next run and the split in T-1 moves to authorised.
5. T-4 for عتويل (seeded with two contracts): two contract rows with 0 overtime each and a person-day line with 8 h statutory overtime per day and "day-sum check only" for Cementra.
6. A-12 on a clone of the Shutdown profile with `standard_day_hours` cleared: the completeness report warns for the مقطوع cohort with a fix link to the parameter.
7. A-12 on a clone of the Phosphate profile with `premium_denominator = 248`: `denominator_inversion` error naming the shifts cohort (D6).
8. Change a rounding parameter in a draft and activate it: a whole-population run starts (`trigger_kind = rule_activation`) and the summary reports changed vs unchanged records.

> Superseded by PD-673 (2 Oct 2026): `day_sum_only` is legacy-row-only — no product path creates a `times_unknown` record after cut-over, and effective segments of one person never overlap (a DB exclusion constraint, not a check).

## 3a. Corrections to §3, found by walking it (P4-T14, 16 Sep 2026)

Phase 2's `gate.md` §3a did this for its own manual checklist: a row is left as it was written so
the change is visible, and beside it stands what the running system does and why. Every «measured»
value below came out of an HTTP response or a read-only `SELECT` against a freshly seeded
`tajwal_dev`, never out of a test.

| §3 item | What it says | What the running system does, and why |
|---|---|---|
| **6** (A-12, Shutdown clone) | «the completeness report warns for the مقطوع cohort with a fix link to the parameter» | The report answers **201 with 281 cohorts and no مقطوع warning**. `spec.md` §3 (the `classification_source` row, and the paragraph under it) rules that `standard_day_hours` is nullable **by design** (BR-20): its template default is JSON `null`, three of the four seeded profiles store that null, and an explicitly present null is a FILLED value for profile completeness when the parameter's schema admits null and declares `default: null` — **PD-346**, which narrowly supersedes PD-121 for this case. The same paragraph assigns the مقطوع-without-a-day warning to **phase 5's cross-kind assertion**, «not this gate». The row was written before PD-346 and asks phase 4 to show a warning phase 4 deliberately does not raise. What phase 4 owns of item 6 is walked and passes: the fork, the site-targeted `classification_source` rule with `standard_day_hours: null`, and A-12's bodyless `POST /rule-sets/{id}/completeness-check` (P4-FIX-10 closed its 500). Phase 5's gate inherits the warning and the fix link. |
| **8** (rounding activation) | «a whole-population run starts» | It does — but only for records dated on or after the new set's `effective_from`, which `activate()` stamps as `today()`. On the dev seed the first activation opened **no run** (`classification_run_ids: []`) because September's only record was dated the 10th; a record dated the activation day made the second activation open one run (1 record / 1 changed). And after the activation, every record dated BEFORE `effective_from` resolved no set at all — `POST /classification/run` for 2026-09 answered 500 — because every as-of resolver read `status = 'active'` beside the window. That is **Q-P4-2**, ruled by **PD-351** from AD-2 and phase-0 spec §1.2 (a superseded set governs its closed window) and repaired by P4-FIX-14. A walker of item 8 should expect the run to cover the activation day onward and the earlier days of the month to keep resolving the superseded set. |

## 4. Performance (PRD §7.1, plan budgets)

| Target | Dataset | Budget | How |
|---|---|---|---|
| Single-record reclassification (the grid edit path) | any seeded department | < 300 ms end to end, measured at the phase-3 `PUT /attendance/{id}` | `api/test/perf/classification.perf.ts` (`@perf`) |
| Department-month run | shutdown department 456 × 31 = 14,136 records | < 20 s | same file |
| Person-day pass | same | included | same file |
| Summary query | same | < 600 ms | same file |

## 5. Evidence to record in `STATUS.md`

Test counts per group (`cases/d`, `gates/p4`, invariants, app), the four perf lines with the dataset, the two run summaries from manual check 1 (gate-from before and after May 2026), the commit hash of the gate run, the statement that the PH-crossing case is **authored** (no corpus instance) and D6 is a configuration-time assertion (pricing arithmetic lands in phase 5), and any `unconfirmed` parameter touched (none expected; DD-17 ships `overtime_first`).

## 6a. Execution record — 16–17 Sep 2026 (close-out)

**GREEN at `c5bd8be`** — automated: api full suite `228 files · 3,541 passed / 1 failed / 1 todo` (a09 the recorded baseline
only), app 64 files / 934 tests, contracts 5 / 83, `gate:phase 4` incl. the five red-first specs of
this close-out (`rule-set-window-resolution` 15, `run-statement-count` 3, `person-month-buckets` 4,
`t01-t04-month-picker` 4 on the app side); §3 items 1–8 walked — 1, 4, 6, 7, 8 through the API on
16 Sep (`../../handoffs/2026-09-16-p4-t14-gate-rerun.md`), **2, 3 and 5 in a browser** on 16–17 Sep
(`../../handoffs/2026-09-16-p4-close-out.md`, with the three UI defects the walk found fixed first:
P4-FIX-16, P4-FIX-17); §4 on a quiet machine: single-record 20.0 ms, `PUT /attendance/{id}` 43.3 ms,
**department-month 14,136 records 4,500 ms**, summary 21 ms. Q-P4-2 closed by PD-351 / P4-FIX-14.
Items 6 and 8 as corrected in §3a.

## 6. Execution record — 15 Sep 2026

**RED at gate base `9c4972e` (code `0956ac6`); no Phase-5 handoff.**
The orchestrator reviewed OpenCode DeepSeek V4.1 Flash/high evidence, exercised
the running UI and independently re-ran checks. The existing acceptance criteria
above remain unchanged. See [P4-T14 gate review](../../handoffs/2026-09-15-p4-t14-gate.md)
for counts, manual item verdicts, service-performance measurements, root-gate
limitations, configuration restoration and the concrete repair scopes.
