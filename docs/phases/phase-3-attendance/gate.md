# Phase 3 — exit gate

## 1. PRD §9 gate, verbatim

> Case group **C** green; pairing ≥99% against `Transaction_July`; `INV-7`, `INV-18`, **`INV-21`** green; a week of offline capture **including a stale-reference day** syncs losslessly; **the T-1 performance budget met at 456 × 31**

Also required by PRD §9 for this phase's deliverables: the FILO importer has its verification unit (R11), and the T-1 grid is built per §6.4.1.

## 2. Automated — `pnpm gate:phase 3` (plus `pnpm gate` green)

### Case group C (`api/test/cases/c/`)

| Test file | Proves |
|---|---|
| `c1-cleaning-parameters.spec.ts` | importing `transaction-july.json` yields 798 check-ins and 762 check-outs; with defaults (3 min, 5 min) the cleaning report lists **49** same-state duplicates collapsed and **13** noise pairs discarded; **172** unpaired events under naive pairing are queued, not dropped; every action has a `cleaning_action` row |
| `c2-noise-pair.spec.ts` | TEJ465 `16:51 → 16:52` (FILO) becomes two `discarded_noise` events and no pair; the batch report itemises it |
| `c3-midnight-month-crossing.spec.ts` | **260** pairs cross midnight; **9** cross July→August; ناجح `31-07 17:44 → 01-08 06:00` is one pair with `entry_date = 2026-07-31`, exact `duration_seconds = 44160`, `crosses_midnight = true` |
| `c4-filo-night-split.spec.ts` | the 112 in-only and 100 out-only FILO rows re-pair across the day boundary into the pairs of `filo-aug.json`; TB140 Fri 19:34 in + Sat 07:51 out → one pair on Friday |
| `c5-24h-loops.spec.ts` | الزغول / البياري continuous loops produce `over_20h_span` items and a `over_24h_person_day` flag; no crediting rule is applied silently — the record stays at the exact seconds |
| `c6-same-state-same-outcome.spec.ts` | an in-with-no-out on day 1 and on day 30 both produce an `unpaired_punch` item with the roster's suggested out-time; neither is credited 12 h nor 0 h automatically |
| `c7-rounding-is-a-choice.spec.ts` | `11h22m` → `11.5` under `nearest_half` and `11.25` under `nearest_quarter`; `5h40m` → `5.75` under quarter; rounding is symmetric (`nearest`), `always_up` does not exist in the schema; `applied_at = per_day` rounds each day, `per_month_total` leaves the day exact |
| `c8-attendance-truth-hierarchy.spec.ts` | Tadamon: a punch-backed record wins over a template grid; 33 of 36 rows with zero punches produce **no** records (INV-7, blank ≠ 0); the three «يوجد بصمه» employees resolve through Phosphate's devices (`FR-ATT-13`) |
| `c9-foreign-contractors.spec.ts` | FILO badges under `Contractors - Tejwal Housekeeping` / `TOPKEY` / `BMD` that resolve to no person → `foreign_candidate` items, bulk-clearable per device + period, retained; a badge that resolves to a live person is **resolved** and raises `department_string_mismatch` (INV-8, INV-18) |
| `c10-checkout-time-kept.spec.ts` | AMCO-style rows keep the exact check-out clock on the pair for phase 7's `by_checkout_time` source; the tenth-of-hour paper notation (`6.3` meaning 15:30) is rejected by the CSV validator with a named error |

### Group L import validators (`api/test/cases/l/`)

| Test file | Proves |
|---|---|
| `l1-headers-lie.spec.ts` | the CSV upload validator binds columns by declared semantics, never by header text; a header/semantics mismatch is a batch error |
| `l2-filtered-totals.spec.ts` | a batch summary counts every row of the file, hidden/filtered rows included; `row_count` equals the physical row count |
| `l5-off-by-one-dates.spec.ts` | a day-31 column labelled `2026-05-01` is rejected; dates are validated against the batch window |
| `l8-parser-tolerance.spec.ts` | broken text dates (`19-4--2026`), NBSP pollution, a person's name inside a code column — parsed or rejected with a named error, never silently dropped |
| `l9-units-ambiguity.spec.ts` | a bare `24` in an hours column with no unit declaration is a validation error, not 24 hours |

### Invariants

| Test file | Proves |
|---|---|
| `api/test/invariants/inv-07.spec.ts` | no record = no row; a recorded zero is a row with `payable_seconds = 0`; the grid renders blank vs `0` distinctly; a count predicate over `entry_date` existence ignores the numeric value |
| `api/test/invariants/inv-18.spec.ts` | an unknown badge is quarantined with a queue item and never auto-creates a person; an ambiguous badge likewise; quarantined events are retained after clearing |
| `api/test/invariants/inv-21.spec.ts` | `INSERT overtime_authorization` without `document_key` raises; the API returns 422 without a file; the object exists before the row within one transaction (a failed store leaves no row) |
| `api/test/invariants/inv-09-grid-totals.spec.ts` | every grid total is computed over the full department regardless of page or filter and states `total_row_count`; a filtered request returns the same column totals with the filter's row count stated |

### Gate scenarios (`api/test/gates/p3/`)

| Test file | Proves |
|---|---|
| `refresh-queue-consumers.spec.ts` | **(new, P3-T00a)** the assignment enqueue trigger fills the queue and BOTH consumers see all of it; a projection drain leaves the attendance consumer everything it had (the case that could not pass before `0298`); each consumer's mark is its own and a second mark does not move the first `consumed_at`; an unregistered consumer name is refused by the foreign key; a rolled-back drain leaves its pairs outstanding; `0205`'s `consumed_at` column is gone |
| `roster-day-grain.spec.ts` | **(new, P3-T00b)** `rostering_day()` returns one row per employed date; a work day carries its seconds and a rest day says which it is; a date the segment covers but the pattern does not carries a NULL `day_kind`, and a date outside employment yields NO ROW; `out_of_roster` is true on rest, on a public holiday, and outside employment; suggested fill is the shift's own hours and **NULL** on rest and PH; the transition-day override is read FIRST; **and the conformance case — every field of every day equals `/required-hours`' own breakdown, which is what makes «it is the walk, not a fourth copy of the precedence» checkable rather than asserted** |
| `pairing-rate.spec.ts` | **≥ 99 %**: importing `transaction-july.json` with the Phosphate July roster (phase 2 fixtures) and roster-aware pairing, the person-days derived from pairs match `phosphate-july-cells.json` in ≥ 99 % of the cells matched by the verification unit (99.6 % observed); the auto-pair rate without human review is recorded |
| `filo-verification-unit.spec.ts` | the TypeScript importer reproduces `filo-aug.json` pair for pair (the unit's output), and the unit script exits 0 against the raw `.xls` |
| `resolution-entry-date.spec.ts` | a 06:00 out-punch whose badge validity ended at midnight pairs with its 17:44 in-punch; a badge reassigned on the 1st does not attribute a 31st→1st shift to the new holder |
| `no-silent-cleaning.spec.ts` | no `punch_event` leaves `cleaning_state = kept` without a `cleaning_action` row naming it |
| `attribution-chain.spec.ts` | work code → contract; roster window («سلامة عامة صباحي» vs «مسائي») → contract; single active contract → contract; otherwise `attribution_ambiguous` with the fallback **offered**, not applied |
| `grace-vs-discretion.spec.ts` | 14 min late → grace adjustment, no lateness flag, `payable_seconds = device_seconds`; a 45 min discretion needs a reason code; 1 h 30 above the 1.0 h ceiling → 422 unless attached to an approved override |
| `person-day-alerts.spec.ts` | two contracts 8 h + 9 h on one day → `over_16h_person_day`; 12 h + 13 h → `over_24h_person_day` critical; no row-level alert fires on either 8 h row |
| `geographic-implausibility.spec.ts` | Shidiya then Attarat 41 min apart with a 148 min minimum → item with both records; Qatrana adjacency inside the minimum → no item; a site without geo → not evaluated |
| `manual-from-to.spec.ts` | `POST /attendance/manual` with `18:00 → 06:00` creates a manual pair crossing midnight on the in-day with exact seconds and `source_flag = يدوي`; a totals-only site stores `times_unknown` and the concurrency check reports day-sum mode |
| `paste-diff-applies-nothing.spec.ts` | a 456 × 31 paste returns a diff with `same / change / locked_conflict / invalid` rows and **zero writes**; applying writes only the `change` rows, each with an adjustment carrying the paste reason |
| `suggested-fill-12h.spec.ts` | a 12 h shift contract suggests 12, an 8 h one 8, a rest day nothing; accepting writes `source_flag = مقترح` and `suggested_seconds` |
| `out-of-roster.spec.ts` | a record on a rest day is `out_of_roster = true`, captured, visible, not accepted until a supervisor accepts it; a roster change flips the flag without a manual refresh |
| `queue-sla-escalation.spec.ts` | an item created at T gets `due_at = T + 48 h` and the role from `queue_sla`; the hourly job escalates it at T + 48 h + 1; `blocks_close` is true for `unauthorised_overtime`, false for `unpaired_punch` by default |
| `queue-actions.spec.ts` | assign/defer/escalate/resolve are audited; resolving with the wrong `resolution_kind` for the kind → 422; one open item per subject |
| `authorisation-document-required.spec.ts` · `per-department-policy.spec.ts` · `gate-from-date.spec.ts` | (see INV-21); department A `required`, B `required_above_threshold(2 h)`, C `not_required` resolve as configured and `not_required` appears on the completeness report; with `ot_authorization_gate_from = 2026-09-01`, a July record resolves `not_required` with trace reason `pre_gate_date`, a September one `required` |
| `import-biotime-idempotent.spec.ts` | the same file twice → one batch; an overlapping re-pull inserts only new natural keys; an unknown device serial fails the batch loudly; the source file is in the object store |
| `device-pull-and-silence.spec.ts` | a pull with no credentials records `skipped_no_credentials` and raises a device alert after `silent_hours`; a successful pull clears it |
| `travel-matrix-symmetric.spec.ts` | `PUT` on (A,B) is readable as (B,A); computed defaults from `site.geo`; audited |
| `sync-replay-idempotent.spec.ts` · `sync-conflict-never-lww.spec.ts` · `stale-reference-revalidation.spec.ts` · `offline-week.spec.ts` | replaying a command twice applies once; a central edit after the slice → the command is queued as `sync_conflict`, not applied; a record captured against a stale slice is re-validated and disagreements queued; **the seven-day script** (restart on day 4, stale day 5 with degraded suggestions and `source_flag = يدوي`, conflict on day 6) syncs with every capture accounted for in receipts — zero lost, zero silently overwritten |
| `queue-sla-per-kind.spec.ts` | **(new, P3-T04)** ONE resolved `queue_sla` rule answers all twenty kinds: `blocks_close` is true for exactly `unauthorised_overtime` and `negative_rest_gap` and false for the other eighteen; a kind `by_kind` does not name falls back to the rule's own scalars rather than to «no SLA»; `resolveQueueSla()` is the only place the fallback is applied, so the rail, the detector and the escalation job cannot disagree; and **`review_queue_kind` is not a targeting attribute** — a rule whose targeting names one is refused at save time, which is what makes «the kind is a parameter» checkable rather than asserted (PD-122) |
| `seed-idempotent.spec.ts` | **(new, P3-T04)** `pnpm db:seed` twice → identical counts AND identical ids across every phase-3 table, and an EMPTY database seeded twice produces the same ids (the case that proves nothing here calls `ulid()` or reads the clock); every phase-3 table holds rows at all; the eight sites carry coordinates and the travel matrix is 28 computed rows; the four widened rule kinds carry a value for every parameter in all five rule sets |

### Frontend (`app/test/`)

`pages/t01…t14`, `a15`, `a17`, `a20` against msw with OpenAPI examples; `pwa/outbox-survives-restart`, `pwa/degrade-not-refuse`.

## 2a. Corrections to §2, found by writing the fixtures (P3-T01) and the seeds (P3-T04)

Phase 2 grew a `§2a` because thirty specs were written against `§2` before any implementation
existed and nine of its clauses did not describe this repository. The same convention applies
here: **the rows above are left as they were written, and the correction sits beside them, so
the change is visible rather than silent.** This section grows as the phase proceeds — the
first five rows are P3-T01's, from reading the corpus; the next four are P3-T04's, from seeding
against the schema and finding that two of §2's own numbers could not both be true; the last is
the owner's decision on `times_unknown` (PD-126), which is a correction of a different kind — not
a number that turned out wrong, but a clause describing a mode this phase will not have.

| §2 row | What it says | What is asserted instead, and why |
|---|---|---|
| `c1-cleaning-parameters`, and `requirements.md` §10's C1 row, which carries the same three numbers | «the cleaning report lists **49** same-state duplicates collapsed» | **48.** `analysis/excel-07-analysis.md` §7.2's three pathology counts all come from `analysis/scripts/biotime_analysis.py`, whose section-header regex requires `Position: [`. Row 140 writes `Position: Position[1]` — employee **[13]** طه حسن المصري — so the match fails, `cur` keeps employee [12], and [13]'s punches are appended to [12]'s stream. Two people's shifts interleaved manufacture same-state adjacencies that do not exist. PD-105 |
| `c1-cleaning-parameters` | «**172** unpaired events under naive pairing are queued» | **148**, and it is not merely the other script's answer: it is **12 orphan-in + 56 orphan-out + 80 stray-in**, the decomposition the AUDITED unit `verification-scripts/07/transaction-fingerprint/` pins as `EXPECTED_PAIRING` and reports as «9.5% من بصمات الشهر خارج أي مناوبة سليمة». A parse that matches all 37 headers reproduces that unit's four numbers exactly, and its 706 shifts and 32 over-16-hour spans besides. PD-105 |
| `c3-midnight-month-crossing` | «**260** pairs cross midnight» | **263** under the naive state machine and **265** under spec §2.6's rule (close against the OLDEST pending check-in within the 20 h window). The two disagree because a forgotten check-out leaves an in-punch pending across a day boundary, and which in-punch the next check-out consumes decides which DAY the shift lands on — which is BR-5, and BR-5 is money. `transaction-july.json` carries both counts under named rules and **every assertion names its rule**; one that did not would be asserting nothing. PD-119 |
| `c3`, and §6's fixture note | «the **36** BioTime employees» | **37.** The export has 37 section headers and 37 distinct BioTime ids — 34 Phosphate rows plus the three «يوجد بصمه» employees settled on Tadamon's sheet (ids 8, 65, 68). The audited unit already pins `EXP_BLOCKS = 37`; the PRD and the analysis document both say 36. FR-ATT-13 is the reason the three exist: the source is per EMPLOYEE, not per site |
| `c1` | «importing `transaction-july.json` yields 798 check-ins and 762 check-outs» | **Stands, verified.** So do the 13 noise pairs ≤ 5 min and the 9 July→August crossings, under both pairing rules. The four counts that reproduce and the three that do not are separated here on purpose: the file is not untrustworthy, one parser was |
| `travel-matrix-symmetric` («computed defaults from `site.geo`») and `geographic-implausibility` («a **148 min** minimum» for Shidiya↔Attarat) | that the matrix is computed from the sites' coordinates, and that Shidiya↔Attarat is 148 minutes | **Both rows could be read, and only one of them could be true.** `site.geo_lat`/`geo_lng` have existed since `0101` and **had never been filled** — so «computed from `site.geo`» had no coordinates to compute from, and `geographic-implausibility`'s own «a site without geo → not evaluated» branch was the ONLY one the seeded estate could reach, on all eight sites. P3-T04 fills them with the real published coordinates and computes the 28-pair matrix as haversine × 1.35 ÷ 65 km/h. That reproduces spec §6's other stated figure **exactly** — Shidiya↔Sahab = **270 min** — and gives Shidiya↔Attarat **184**, not 148. The two cannot both hold: the straight-line legs are 216.5 km and 147.5 km, a ratio of 1.47, while 270 : 148 is a ratio of 1.82, so no distance-proportional formula produces both. 270 is the one that survives, and 148 stays valid as the value `geographic-implausibility.spec.ts` **sets** for its own fixture — the case is «41 minutes apart», which is implausible under either minimum. PD-123 |
| §6's «`travel_time_matrix` computed from `site.geo` … Shidiya ≈ 270 min from Amman-side sites, **Attarat ≈ 135**» | that Attarat is ≈ 135 min from the Amman-side sites | **99 min** from Sahab (التضامن), the only Amman-side SITE, and 114 min from Amman city centre — which is not a site. The 135 is a road-time estimate for a route the great-circle formula under-counts. Recorded rather than tuned away: the matrix is a **floor**, its two constants are named assumptions (`ROAD_FACTOR`, `AVG_ROAD_SPEED_KMH`), and A-20 lets an operator overwrite any cell with `source = 'edited'` — which is the mechanism the customer's own knowledge of the roads is supposed to enter through |
| §6's «a generated month of punches and records for **every seed contract**» | that the seeded month covers the estate | **It covers every contract the roster covers — 251 contracts, 6,067 records — and it did not until P3-FIX-02.** The first run reached 96, because in آب 2026 `rostering_day()` answered NULL for 208 of 286 contracts: the six non-Phosphate site patterns were January-2026 monthly slices while their assignments were open-ended, so six of the eight sites had no roster in the month the application opens on. `p2/assignments.ts`'s header states the one-month fact outright; nobody had followed it through to the demo month, and phase 2's gate could not — its cases target the Phosphate plans and the January window. Carried-forward 40, closed. `seed-idempotent.spec.ts` asserts the invariant that is this task's rather than a count: **every `EMPLOYEES` PRIMARY contract the roster gives a work day gets a month**, all 240 of them, as an equality. Two narrowings, both deliberate: `p1/witnesses.ts`'s twelve case-study contracts are excluded (each is built around specific facts a random month would muddy), and a SECONDARY contract is seeded only on days its holder's primary is not working — otherwise the generator would seed one person a full shift at two sites on one date, manufacturing the `geographic_implausibility` the detector exists to find |
| `gate-from-date.spec.ts` | «with `ot_authorization_gate_from = **2026-09-01**`, a July record resolves `not_required` with trace reason `pre_gate_date`, a September one `required`» | **`2026-08-01`.** The row's own two examples both still hold — July is still before the gate and September still after it — and the date it names does not. `CURRENT_PERIOD` is آب 2026: the seeded month, every punch, every pair and every record live there, and T-1 opens on it. A gate on 1 September makes **every day the demo has data pre-gate**, so FR-ATT-6 is switched off precisely where it would be seen, and the eight seeded authorisations demonstrate a control that is inert for all of them. Moving the gate one month back is the smallest change that leaves the gate row's assertions true and makes the control live where the data is. Found by the adversarial pass over the authorisations seed, which noticed that step 1 of `seedPhase3()` disables what step 9 seeds |
| `manual-from-to.spec.ts` | «a **totals-only site** stores `times_unknown` and the concurrency check reports day-sum mode» | **There is no totals-only site mode, and the clause could not have been built as written.** The row's first half stands verbatim — `POST /attendance/manual` with `18:00 → 06:00` still creates a manual pair crossing midnight on the in-day with exact seconds and `source_flag = يدوي`. What is corrected is the site: `times_unknown` is a property of the **record**, not of the site, and `0301` already models it that way (`attendance_record.times_unknown` with the CHECK `NOT times_unknown OR (manual_in_at IS NULL AND punch_pair_id IS NULL)`). The mode this clause assumes traces to spec §8's deviation row, «totals-only mode per site profile (Cementra today)» — and **Cementra carries no `site_profile`**: five of the eight sites carry none, and one of the four profiles has no sites, so the one site the mode exists for has nowhere to hold the flag. From-to is this phase's normal and preferred representation; `times_unknown` is kept for records that genuinely cannot supply one. The spec asserted instead: a record with no times stores `times_unknown` and the concurrency check reports day-sum mode **for that record**, which is strictly more precise — a timed record at Cementra still gets the three-way check. PD-126 |


## 3. Manual — in the running app (`pnpm db:up && pnpm db:migrate && pnpm db:seed && pnpm dev`)

1. T-5: upload `Transaction_July_2026.xlsx` against the seeded Phosphate devices; progress arrives over SSE; the cleaning report shows 49 duplicates, 13 noise pairs, the quarantine tab; upload it again → «مكرّر», no new batch.
2. T-5: upload `FILO_20260815-101013.xls`; the report shows the re-paired night shifts; T-7 shows `foreign_candidate` items for the Tejwal Housekeeping badges with bulk clear.
3. T-6: open ناجح 2026-07-31; the LTR 24 h timeline shows in 17:44 → out 06:00 next day, exact seconds, one pair on 31 July.
4. T-1, shutdown department, current month (456 rows): first paint under budget; F2 on a cell → from-to editor; `Enter` moves down, `Tab` along the day axis, `Esc` reverts; `Ctrl+D` fills the suggested value down; the corner mark and the dashed underline appear after an adjustment; a blank cell and a `0` cell are visibly different; totals footer states the row count; a night shift shows its crossing marker once.
5. T-1: paste a 3 × 5 block copied from Excel → the diff dialog lists `تغيير`/`مطابق`/`تعارض — مقفل`; cancel → nothing changed; confirm → only the changed cells.
6. T-2 on a tablet width: suggested fill pre-loaded; an out-of-roster row is violet and needs the supervisor's positive acceptance; sign the sheet → DS-59 lock; T-9 prints with both signature blocks (client pending).
7. T-7 «إجراءات تحت التحقق»: the kind rail counts match the API; an overdue item shows its due date and escalation role; assign, defer with reason, resolve.
8. A-17: create an authorisation without a document → the form refuses; with a PDF → row created; revoke; the outstanding list is empty for a department set to `not_required` in A-10.
9. A-20: edit Shidiya↔Attarat minutes; the mirrored cell updates; T-7 shows a `geographic_implausibility` item for the seeded pair.
10. T-12: the GAS device is silent; the alert shows silent-since; a manual pull on a device without credentials reports it honestly.
11. T-10/T-11 on a tablet (or DevTools offline): capture a day offline, kill and reopen the app → the outbox still holds it; force the reference age past 7 days → suggestions grey out with their age, capture still works; go online → sync; T-11 shows zero outbox depth and the conflict (if any) in the queue.
12. T-13 and T-14: JPMC rest-day shifts and Tadamon 260 vs 310 appear as reference mismatches; T-14 department mode shows roster vs actual rows with the day axis LTR; employee mode shows two facing rows per contract.

## 4. Performance (PRD §7.1, `pnpm perf` on the seeded dataset)

| Target | Dataset | Budget | Test |
|---|---|---|---|
| Monthly grid first paint | 456 × 31 = 14,136 cells | < 1.5 s | `api/test/perf/grid.perf.ts` + Playwright T-1 timing |
| Monthly grid first paint | 40 × 31 | < 600 ms | same |
| Cell edit → persisted | any | < 300 ms | `perf/cell-edit.perf.ts` |
| Paste 456 × 31 → confirm-diff | validated | < 3 s | `perf/paste.perf.ts` |
| Import one BioTime month | ~80k punches incl. cleaning and pairing | < 3 min | `perf/import.perf.ts` |

## 5. Evidence to record in `STATUS.md`

Test counts per group (C, L, invariants, gates, app); the pairing rate and the auto-pair rate from `pairing-rate.spec.ts`; the FILO unit's report path; the five timings of §4 with the dataset sizes; the offline-week receipt summary (captured / applied / conflicts); the **evidence ladder** (which sites have machine evidence: Phosphate and Attarat yes; Cementra, JPMC/Shadeeh, AMCO none; Tadamon template-generated); the commit hash of the gate run; any `unconfirmed` parameter (rounding granularity DD-16 stays `unconfirmed` until the customer confirms).
