# Lane L4 — Phase specs and gates (designed behaviour, invariants, what each gate proves)

Sources read in full: `docs/phases/README.md`; every `README.md`/`spec.md`/`gate.md` under `docs/phases/phase-0-foundation` … `phase-8-reporting-migration`; `docs/phases/CONVENTIONS.md`; `docs/ops/{attendance-evidence-ladder,capacity,threat-model,tablet-provisioning,a11y-tokens}.md`; the five `docs/ops/runbooks/*.md`; `docs/phases/DECISIONS.md` in full (711 lines — the DD/PD tables plus every phase-wave addendum, PD-1…PD-412). `tasks.md` and `references.md` were skipped per the lane brief. All line numbers below are from the files as read during this pass.

---

## 1. Phase → domain → status matrix

| Phase | Domains delivered | Screens | Status | Gate verdict & date |
|---|---|---|---|---|
| 0 Foundation | D0, DX | shell auth/nav, A‑9, A‑10, A‑11, A‑12, A‑16 | **Done.** `phase-0-foundation/gate.md` carries no appended execution/walk‑record section (only §1–§5, the checklist itself) — its completion is inferred from phase 1's walk record explicitly re‑running the phase‑0 gate as a precondition before proceeding (`phase-1…/gate.md` §6, "Walked against the real server … over a freshly reset, migrated and seeded `tajwal_dev`"). | No dated execution record in the phase's own file. |
| 1 Org/identity/access | D1, D2 | A‑1…A‑6, A‑13, A‑18 (reps half), E‑1…E‑8 | **Done.** | `phase-1…/gate.md` §6 "Walk record — 3 Sep 2026, `e9f8a6b`" |
| 2 Rostering | D3 | A‑8, R‑1…R‑11 | **Done**, with corrections tracked openly (see below). | `phase-2…/gate.md` §6 "Walk record — 3 Sep 2026 (P2‑T15)" |
| 3 Attendance | D4 (+ A‑15, A‑17, A‑20, T‑1…T‑14) | ditto | **Partial.** No close‑out/"GREEN" section exists in `phase-3…/gate.md` (unlike phases 2 and 4, which both carry one). | none dated in `gate.md` itself |
| 4 Classification | D5 | none new (T‑7 kinds, P‑4 trace) | **Done.** | `phase-4…/gate.md` §6a "Execution record — 16–17 Sep 2026 (close‑out)" — "**GREEN at `c5bd8be`**" |
| 5 Payroll | D6 | A‑7, E‑10, P‑1…P‑13 | **In progress** — the phase's own exit criterion (§8.2 corpus bucket (d) = 0 on all 12 units) is **not yet met**. | no close‑out section in `phase-5…/gate.md`; last recorded burn‑down state is `DECISIONS.md` PD‑408 |
| 6 Workflow/portals | D7, D8 | A‑14, A‑19, A‑18 (delegations half), C‑1, C‑2, S‑1, N‑1 | **Not started** — spec/gate exist as design only; no `DECISIONS.md` heading past "phase 5, wave 1" exists for it. | — |
| 7 Billing | D9 | B‑1…B‑7 | **Not started**, and flagged by its own README as the one area **not client‑reviewed** (`phase-7…/README.md` line 3). | — |
| 8 Reporting/migration | D10, D11 | RP‑1…RP‑5 (RP‑5 data only), E‑9 | **Not started.** | — |

### 1a. Phase 0 — what the gate covers, and its own risk list
Automated (`gate.md` §2, lines 9–34): `inv-05/-10/-15.spec.ts`; `resolution-three-scopes.spec.ts`, `tie-halts.spec.ts`, `completeness-gap-and-ambiguity.spec.ts`, `completeness-person-scope.spec.ts`, `completeness-denominator.spec.ts`, `dry-run-money-difference.spec.ts`, `monthly-golden-576-9230.spec.ts`, `template-version-snapshot.spec.ts`, `activation-guardrails.spec.ts`, `audit-spine.spec.ts`, `override-ledger.spec.ts`, `auth.spec.ts`, `scope-context.spec.ts`, `field-visibility.spec.ts`, `authz/matrix.spec.ts`, `idempotency.spec.ts`, `pagination-row-count.spec.ts`, `partitions.spec.ts`, `seed-idempotent.spec.ts`/`profiles-complete.spec.ts`, `money.spec.ts`. Manual (`gate.md` §3, lines 36–46): nine numbered steps on A‑9/A‑10/A‑12/A‑11/A‑16 plus `ops/backup.sh` → `ops/restore.sh` row‑count parity. Risks named by the phase itself (`README.md` §9, lines 78–83): parallel foundation drift; a completeness check that "passes" on a subset of attributes; a float creeping in past `lint:money`; the single‑VPS reality treated as a later problem when it is a P0 deliverable.

### 1b. Phase 1 — evidence from the walk (3 Sep 2026, `e9f8a6b`)
Automated coverage: Group A (A1–A10, 81 tests), `invariants/` (INV‑5 18, INV‑8 16, INV‑10 10, INV‑15 8 = 52), `authz/` (matrix 1,202 + coverage 4 = 1,206), `platform/` 8, `gates/p1` (20 files, 240 tests), `gates/p0` 283 (`gate.md` §5, lines 107–121). Manual walk (`gate.md` §6, lines 78–93): all twelve items green with concrete server evidence (E‑1 F3 job‑number search, E‑2 masking with 5 read‑audit events, E‑3 `DatedRowStarted` 409 vs. amber overlap warnings, E‑8 mobilization 19 new + 1 duplicate candidate, E‑7 onboarding 422/403/200 sequence, A‑2/A‑1 dated close/successor, A‑13 hidden‑field takes effect with no re‑login, A‑18 external invite/accept/suspend cascade, A‑11 profile‑apply refused twice for two distinct right reasons). `pnpm gate`: contracts 24/24, api 1,870/1,870 across 62 files, app 511/511 across 24 files. INV‑17 explicitly **not** claimed here — deferred to phase 5 (PD‑14).

### 1c. Phase 2 — evidence from the walk, and the two correction ledgers
`gate.md` §2a (lines 71–87) records **nine** clauses of its own automated table that turned out not to describe this repository or corpus, found by writing thirty specs before implementation existed (each row left as written, correction beside it — see §4/§7 below for specifics: 48 vs 49 collapsed duplicates was actually a phase‑3 finding reused for cross‑reference, the phase‑2‑specific ones are the six‑hour‑block dating, `PreviewStale` naming, the Eid block being one six‑day run not "2026‑05‑27 block of 4", three PH recognition conventions not two, `M3`'s alternating‑Friday rest, the non‑existent "Sabreen's personal roster", the undated GAS2 re‑assignment, and the G4 outgoing‑vs‑full‑difference arithmetic). `gate.md` §3a (lines 103–125) does the same for the manual checklist after walking it live on 3 Sep 2026: four more corrected items (R‑6 pay‑delta branch, A‑8 recognition not moving either face, R‑10's 24‑vs‑39 being a property of the isolated `b6` fixture and not the demo DB, and the Maint sample's `"12*2"` being a duty string the API validator itself rejects while the seed bypassed it via raw SQL). §6 records an adversarial audit alongside the walk: "12 findings raised, 6 confirmed, 6 refuted, none `blocks-gate`" with survivors filed as `STATUS.md` → *Carried forward* items 21–26 (not read in this lane; pointer only). PRD gate line reproduced exactly: A1 = 168/174/186/192/198/204 across the year, 58/58 boundary Sundays, INV‑2/3/22 green, G4 end‑to‑end.

### 1d. Phase 3 — why "partial"
No close‑out section exists in `phase-3-attendance/gate.md` (contrast phase 2's §6 and phase 4's §6a). `gate.md` §2a's own framing (lines 89–97) says a thirteen‑agent read‑only analysis produced a 44‑finding contradiction ledger that a further eighteen agents re‑verified, "**not one finding was overturned — thirteen were upheld and thirty‑one amended in detail**" — i.e. substantial rework was still being reconciled into the documents at gate‑writing time. `DECISIONS.md`'s phase‑3 entries run to PD‑343 and several explicitly name work still pending: PD‑337 (line 623) — "`P3-T33` is an explicit entity‑scoped job surface … **with no HTTP route or scheduler this phase**"; PD‑312 (line 598) — the roster‑mismatch detector itself is "a dated row, P3‑T33, with its falsifier first … **still open**"; PD‑340/341 (lines 628–629) — the FILO reader ships falsifier‑first with **production upload wiring deliberately deferred to "P3‑T34"**; PD‑338 (line 625) names a measured regression ("cell edits 971/958 ms versus 31/16 ms with session JIT off") still being tuned. The evidence‑ladder itself (`docs/ops/attendance-evidence-ladder.md`, §5 "evidence to record") is a *design* requirement, not a completion signal, but the gate's own §5 (line 176) still asks for it to be recorded, which had not yet happened as a dated entry in what this lane read.

### 1e. Phase 4 — the close‑out, verbatim
`gate.md` §6a (lines 77–87): "**GREEN at `c5bd8be`** — automated: api full suite `228 files · 3,541 passed / 1 failed / 1 todo` (a09 the recorded baseline only)". Read exactly: of the suite, one failed test and one todo both belong to the pre‑existing case‑A9 (phase‑1 hand‑rate‑override) fixture and are called out as an accepted, recorded baseline divergence rather than a new defect — QA should still confirm this against `STATUS.md`'s own phase‑4 evidence line rather than take the parenthetical at face value. App: 64 files / 934 tests; contracts 5/83. §3 items 1–8 walked (1,4,6,7,8 through the API 16 Sep; 2,3,5 in a browser 16–17 Sep, "with the three UI defects the walk found fixed first: P4‑FIX‑16, P4‑FIX‑17"). §4 perf on a quiet machine: single‑record 20.0 ms, `PUT /attendance/{id}` 43.3 ms, department‑month 14,136 records **4,500 ms** (budget < 20 s), summary 21 ms. Q‑P4‑2 closed by PD‑351/P4‑FIX‑14 (see §7).

### 1f. Phase 5 — the state the exit gate is actually in
No close‑out section exists in `phase-5-payroll/gate.md`. The most recent dated evidence in `DECISIONS.md` is the phase‑5 wave‑1 burn‑down (PD‑353…PD‑412), whose own PD‑408 (line 707) states the harness's second‑pass result explicitly: "**Σ(d) 1418 → 576**; every rule is a reading of the file, none a silent re‑bucketing." The phase's own exit line (`gate.md` §1, line 5) requires **bucket (d) = 0 on all twelve units** — 576 is the last recorded distance from that line, not the result. PD‑412 (line 711) additionally records one item as "**Recorded, not fixed**": a `leave_pay` line carries no leave‑type discriminator, so a unit that seeds both sick and annual leave for one person "cannot be split" in the corpus diff — "the fix is a schema change owed to the close‑out list, not this burn‑down." QA should treat every corpus‑derived number in this phase as provisional until a dated close‑out equivalent to phase 4's §6a appears.

---

## 2. Designed business rules and calculations index (by domain)

Enum alternatives inside table cells below are written with `/` rather than the source's `|` to keep the tables parseable; the source files use `|`.

### D0 — Platform (rules engine core, IAM, audit)

| Rule / engine | Statement as specified | Pointer | Rule kind / key | Parameters | Gate case / invariant |
|---|---|---|---|---|---|
| Targeting (Layer 1) | Closed attribute set (`legal_entity, client, commercial_contract, site, department, contract_type, attendance_type, job_title, grade, nationality, tag, date_range, person`); `person` `in`/`not_in` forces `scope_level = person`; compiler emits both a `matches()` predicate and a SQL fragment, proven to agree by a 1,000‑subject property test | `phase-0…/spec.md` §2.1 (168–186) | targeting compiler | — | property test in §2.1's own text |
| Resolution (Layer 2) | `order cands by (scope_level DESC, priority DESC)`; zero → `NoRuleResolves`; a tie on `(scope_level, priority)` → `AmbiguousRuleResolution`, **no id tiebreak, ever** | §2.2 (188–202) | resolver | — | `resolution-three-scopes.spec.ts`, `tie-halts.spec.ts` |
| Trace | `resolution_trace.steps` shape: `pay_model/parameter/input/formula/rounding/override`; `GET /traces/{id}` < 200 ms at 100k rows | §2.3 (204–206) | — | — | perf test named in gate §4 |
| Completeness check | Iterates every registered `rule_kind` × every cohort; gap/ambiguous/missing‑default are errors; `premium_denominator ≤ basic_denominator` (INV‑16), leave‑tier contiguity per `condition_kind`, every `queue_item` kind has an SLA, `ss_allocation` resolves to exactly one contract, every `overtime_eligible=true` cohort resolves an `ot_authorization` | §2.4 (208–234) | — | — | INV‑11; `completeness-gap-and-ambiguity.spec.ts`, `completeness-denominator.spec.ts` |
| Versions/fork/activate/dry‑run | `fork` copies rules to new ids at `version+1`; `activate` needs a clean completeness report **and** a dry‑run report for the *same* `version_hash`, `activated_by ≠ created_by` when >1 staff account exists | §2.5 (236–247) | — | — | `activation-guardrails.spec.ts`, `template-version-snapshot.spec.ts` |
| `pay_model.monthly` (P0's only implemented template) | `salary ÷ (8 × calendar_days) × (basic + rest_entitlement + holiday_allowance)`, full precision then truncated 4 dp, `net_payable` truncated 2 dp | §2.6 (243–263) | `pay_model.monthly` | `nominal_day_hours=8` | `monthly-golden-576-9230.spec.ts` — line 576.9230, net 576.92, perfect‑attendance 600.0000 |
| Money/Hours types | `Money` (decimal.js, 4 dp, **no `toNumber()`**), `Hours` (integer seconds), `truncate(value, 4\|2)` the **single** truncation function | §2.9 (279–286) | — | — | `packages/contracts/test/money.spec.ts` |
| IAM | Realm precedes role check; `ScopeContext`/`scoped()`; `project()` field visibility; segregation of duties (`activated_by ≠ created_by`) | §2.8 (271–277) | — | — | `auth.spec.ts`, `field-visibility.spec.ts` |

### D1 — Org & commercial setup (phase 1)

| Rule / engine | Statement | Pointer | Rule kind | Parameters | Gate case |
|---|---|---|---|---|---|
| Commercial‑contract successor rows | Never edited once `valid_from` has passed; a change is a new dated row | `phase-1…/spec.md` §1.1 (12–26) | — | — | `org-crud-dated.spec.ts` |
| Department dated open/close | `EXCLUDE` on `(site_id, code, daterange)`; reopening = new row, same code | §1.1 (31–34) | — | — | case A6 (mobilization at scale) |
| Price list effective dating | `price_list_item` keyed `(price_list_id, billing_title_id, grade_id, hour_class)`; active lists immutable, clone to change | §1.1 (39–44) | — | — | `price-list-preview-diff.spec.ts` |
| Title/grade default rates | `job_title_grade_rate` read by **exactly one** code path (contract‑form prefill); never a payroll‑facing read | §2.2 (252) | — | — | `title-rate-not-in-money-path.spec.ts` |
| Effective‑dated rate change, DD‑9 | `effective_from` = first day at the **new** rate (old‑rate‑on‑the‑effective‑day convention); memo date + 1 in the UI | §2.2 (251) | — | DD‑9 | case A8 |
| `site_profile.apply(profile, site)` | Copies profile rules into a successor draft targeted at the real site by the `$PROFILE` token (PD‑32), normal fork→dry‑run→activate path follows | §2.7 (309) | — | — | `site-profile-apply.spec.ts` |

### D2 — Employees & contracts (phase 1)

| Rule / engine | Statement | Pointer | Rule kind | Parameters | Gate case |
|---|---|---|---|---|---|
| Identity resolution | Validity evaluated on **`entry_date`**, never `punched_at`; one match → resolved; zero → `quarantine(unknown_badge)`; many → `quarantine(ambiguous_badge)`, **never auto‑create** | `phase-1…/spec.md` §2.1 (221–245) | — | — | `identity-resolution.spec.ts`; INV‑18 |
| Master job number | Assigned on draft→promotion, never reused/edited; `person_identifier(internal_reference)` written same transaction | §2.2 (249) | — | — | case A10 |
| Merge scoring | `score = Σ weights` over `national_id 0.6, passport_no 0.5, identifier_value 0.4, birth_date+phone 0.3`; **name similarity never enters the score** (display only) | §2.3 (258–271) | — | — | `merge.spec.ts`; INV‑8 |
| Field onboarding | Drafts cannot hold contracts (DB trigger); no master job number until HR approval | §2.4 (277) | — | — | `draft-person-guard.spec.ts` |
| Bulk mobilization | Preview computes four outcomes (`new_person/matched_existing/duplicate_candidate/invalid`); commit applies **exactly** the previewed outcomes, preview hash mismatch → 409 | §2.4 (278) | — | — | case A6; `mobilization-preview.spec.ts` |
| External‑user lifecycle | `reverify_due_at` default 90 d, per‑contract override; "**silence deactivates; it does not extend**"; commercial‑contract expiry cascades in the same transaction | §2.5 (280–286) | — | — | `external-lifecycle.spec.ts` |

### D3 — Rostering & «المطلوب» (phase 2) — exhaustive

| Rule / engine | Statement as specified | Pointer | Rule kind / implementation_key | Parameters | Gate case / invariant |
|---|---|---|---|---|---|
| Handover split (cycle generator) | `generate_boundary_day`: handover strictly inside the incoming window → proportional split; on the edge → whole transfer | `phase-2…/spec.md` §2.1 (176–189) | `transition_day` touches this indirectly | shift `window_start/end`, `handover_moment` | `generator-handover-split.spec.ts` |
| 403‑day plan arithmetic closure | Morning block `6+(6×12)+6=84h`/8 days; evening `7×12=84h`/7 days; A1=84×2=168 for July | §2.1 (191–193) | — | `boundary_day` (ISO weekday, PD‑59), `anchor_date` (PD‑58) | `b3-phosphate-403-day-plan.spec.ts` — A1 monthly vector 168/168/198/192/198/168/168/186/192/204/174/168; 58/58 boundary Sundays |
| Pattern identity (BR‑14) | Identity = `(name, site/department, month)`; a yearly plan and its monthly slices are BOTH patterns (PD‑84 makes the identity index admit both) | §1.2 (34–44) | — | — | cases B1, B2 |
| Assignment as dated segment | `EXCLUDE` on `employment_contract_id × daterange`; `valid_to NULL` = open‑ended; `PUT` on a date inside a segment **splits** it | §2.2 (214–218) | — | — | INV‑3; `assignment-split-and-open-ended.spec.ts` |
| Transition‑day override | Stored fact, read **first** by both projections, never hand‑edited; only writer is the flip's SECURITY‑DEFINER‑free trigger‑guarded path | §1.3 (76–90) | `transition_day` | `double_shift`/`enforced_rest`/`split_at_handover` (default) | `transition-rules.spec.ts`; `projection-reads-override-first.spec.ts` |
| Flip preview/confirm | Preview shows cut‑over moment, transition seconds, Δ المطلوب, Δ `roster_hours`, indicative pay delta, re‑open list; confirm writes segment close/open + override + `flip_event` in one transaction | §2.3 (220–249) | `transition_day` | flip‑event `cutover_moment`, `preview_report` | G4 gate: `g4-single-employee-midmonth-flip.spec.ts` |
| المطلوب (`required_hours`) | PH‑**exclusive**; reads override first, else `pattern_day`; skips `rest`/`public_holiday`; subtracts `ph_adjacent_absence_reduction` (0 until phase 3 data exists) | §2.4 (261–277) | — | — | INV‑2 (three mechanisms), INV‑22 |
| `roster_hours` | PH‑**inclusive**; same walk but a PH day contributes its seconds; no absence reduction; scoped to `employed_days` | §2.4 (279–283) | — | — | `projection-ph-difference.spec.ts` |
| Special periods | Dated window `[valid_from, valid_to)` (PD‑64), day‑by‑day derivation, ratio‑or‑value, payroll face vs billing face, may increase or decrease | §2.5 (298–306) | — | window `adjust_kind/adjust_value`; billing override optional | `special-period-window.spec.ts` |
| `all_or_prorate.threshold_hours` | The **one** stored required‑hours number; validated against computed المطلوب at dry‑run with a `threshold_diverges` warning | §1.5 (167) | `pay_model.all_or_prorate` (phase 5 impl.) | `threshold_hours` | dry‑run warning added by this phase |
| Holidays | Calendar entry per legal entity/year with block id and length; converts a `work` pattern day only — **never a `rest` day** (PD‑66) | §2.6 (307–309) | — | — | case B7 |
| Client roster translation/variance | D/N/OFF + duty strings mapped to patterns; "a mapping with an intentional gap, not a reconciliation"; variance = declared vs employed heads/seconds | §2.7 (311–316) | — | — | case B6; `roster-variance-hours.spec.ts` |
| Pattern dedup finder | Cell‑for‑cell identical patterns in one scope+period flagged, never auto‑merged | §2.7 (315) | — | — | `dedup-finder.spec.ts` |

Rules‑engine touch points table (`spec.md` §3, 317–325): only `transition_day` is *implemented* in phase 2; `holiday_allowance`/`rest_proration`/`qualifying_day` remain unimplemented (phase 5) but this phase adds `roster_hours` to the dry‑run's inputs.

**Corrections found while building D3 (money/hours‑relevant, `DECISIONS.md`):** PD‑69/70/71 (flip arithmetic corrected against the literal spec text — the outgoing shift's own handover, not the incoming's; `double_shift` reads each pattern's own day; G4's "outgoing hours" clause understates the loss — the **full** difference is 43,200 s, not 21,600); PD‑76 (`BreakdownEntry` must carry **both** `required_seconds` and `roster_seconds`, superseding a single `seconds` field, because one entry must say a PH day is 0 to the employee and 43,200 to the pattern); PD‑83 (at‑most‑one‑special‑period‑per‑day is a **trigger**, not the `EXCLUDE`, because the `COALESCE` construction does not make an all‑patterns window collide with a per‑pattern one); PD‑92 (`boundarySplit()`'s two window edges were **mirror‑image bugged** — a handover on the window's own start/end could credit the transition day to the wrong crew; found by a positive control, not by the 403‑day closure, which is insensitive to the bug); PD‑99 (`boundary_split` must be read off the stored halves `outgoing_seconds>0 AND incoming_seconds>0`, never off the rule's name, or a genuinely split day loses its "why" on R‑4/R‑7 while المطلوب itself stays numerically correct); PD‑102 (the seed **does not warm** the projection — every read refreshes on demand, which is INV‑2's mechanism 2 read forwards); PD‑103/117/118 (the refresh queue gains a per‑consumer dimension so classification and attendance can each drain independently without hiding a dirtied pair from the other; `rostering_day()` is the one day‑grain walk every other reader — suggested fill, `out_of_roster`, pairing, T‑13/14 — calls, so there is no fourth reimplementation of the override‑first precedence to drift).

### D4 — Attendance capture & ingestion (phase 3) — exhaustive

| Rule / engine | Statement as specified | Pointer | Rule kind / key | Parameters | Gate case / invariant |
|---|---|---|---|---|---|
| BioTime importer | Exact `Transaction_July_2026.xlsx` schema; site attached from `device.site_id`, **never from the request**; checksum idempotency; unknown serial fails the whole batch loudly | `phase-3…/spec.md` §2.2 (217–230) | — | — | `import-biotime-idempotent.spec.ts` |
| FILO importer + night re‑pairing | `.xls` BIFF; out‑only row at D joins in‑only row at D‑1 when `in_clock > out_clock`; `entry_date = D‑1` (BR‑5); its own verification unit reproduces the reconstruction pair‑for‑pair | §2.3 (232–240) | — | — | `filo-verification-unit.spec.ts`; case C4 |
| Identity resolution | Same §3.5 rule as D2, exercised at import scale; badge validity on `entry_date` | §2.4 (242–260) | — | — | INV‑18; `resolution-entry-date.spec.ts` |
| Cleaning engine | Declared, itemised, never silent — a table row (`cleaning_action`) for every state change | §2.5 (262–275) | `rounding`, `grace_policy` | duplicate window 3 min, noise 5 min, pairing window 20 h | `no-silent-cleaning.spec.ts` |
| Pairing algorithm | `pending` is a **list**, not one slot; closes against the **oldest** plausible check‑in inside the 20 h window; displaced candidates are queued, never dropped | §2.6 (277–330) | — | — | `pairing-rate.spec.ts` (≥ 99 %) |
| Attribution | Work code → contract; roster window → contract; single active contract → contract; else `attribution_ambiguous`, fallback **offered, never applied** | §2.7 (332–344) | — | — | `attribution-chain.spec.ts` |
| Payable layer | `payable = round(rounding) → grace (auto) → Σ adjustments`; rounding happens at station **D, never at B** (exact seconds are court evidence) | §2.8 (346–364) | `rounding`, `grace_policy` | `granularity` default `nearest_quarter`; `applied_at=per_day` (DD‑16); `lateness_grace_minutes=15`; `discretion_ceiling_hours=1.0` | `grace-vs-discretion.spec.ts` |
| Person‑day alerts | `Σ payable_seconds` across **all contracts**; > 16 h alert, > 24 h hard flag; geographic implausibility via `travel_time_matrix` | §2.9 (366–368) | — | — | `person-day-alerts.spec.ts`, `geographic-implausibility.spec.ts` |
| Suggested fill / `out_of_roster` | `suggest()` = the phase‑2 walk; a 12 h shift suggests 12; a record on a non‑work day is captured but payable only after a **positive** supervisor acceptance | §2.10 (370–372) | — | — | `suggested-fill-12h.spec.ts`, `out-of-roster.spec.ts` |
| Manual from‑to entry | From‑to like BioTime, **not** total hours (customer correction, PD‑12); creates a real `punch_pair` with exact `duration_seconds` | §2.11 (374–376) | — | — | `manual-from-to.spec.ts` |
| T‑1 grid contract | A cell carries value/tint/corner‑mark/underline; **blank = no record, `0` = a recorded zero** (INV‑7); totals computed server‑side (INV‑9) | §2.12 (378–385) | — | — | `inv-09-grid-totals.spec.ts` |
| Review queues | 17 PRD kinds + `sync_conflict`, `ambiguous_badge`, `stale_reference_disagreement`; `due_at`/escalation from `queue_sla` | §2.13 (387–404) | `queue_sla` | `due_after_hours=48`; `blocks_close` true only for `unauthorised_overtime`, `negative_rest_gap` | `queue-sla-escalation.spec.ts` |
| Overtime authorisation | `document_key NOT NULL` at the schema (INV‑21); per‑department `required`/`required_above_threshold`/`not_required`; gate‑from date (PD‑13) exempts pre‑go‑live history | §2.14 (406–412) | `ot_authorization` | `mode`, `threshold_hours_per_period` | INV‑21; `authorisation-document-required.spec.ts`, `gate-from-date.spec.ts` |
| Offline capture/sync | Outbox written first, synced first; cache disposable; conflicts queued, **never last‑writer‑wins on money‑bearing data**; staleness degrades, never refuses | §2.15 (414–421) | — | staleness window default 7 d | `offline-week.spec.ts`, `sync-conflict-never-lww.spec.ts` |
| Mismatch / roster‑vs‑actual | T‑13 three‑way (pattern vs declaration vs actual) at a configurable tolerance; T‑14 two‑level comparison, day‑axis LTR | §2.17 (427–430) | — | tolerance `unconfirmed` (PD‑311: `DEFAULT_MISMATCH_TOLERANCE_SECONDS = 14400`, 4 h) | T‑13/T‑14 case rows |

**Money‑relevant defects found and recorded during phase 3 (all in `DECISIONS.md`, all QA‑testable):**
- **PD‑250** (line 529) — "the money defect" the reviewers named directly: a discretion adjustment's `from_seconds` must be the **post‑rounding running base** read from a `payable()` call made *before* the adjustment insert, not `device_seconds`; the shipped reading over‑pays by exactly `roundedTo − device_seconds` on every chained adjustment and "was green in every landed fixture because every fixture is an exact multiple of all four rounding steps" — i.e. the defect is invisible to any test whose numbers happen to round cleanly. QA should specifically test a discretion on a record whose device seconds are **not** an exact multiple of the rounding granularity.
- **PD‑270** (line 556) — pasted cells were all written as `correction`, so a pasted number **above** what the device recorded silently bypassed BR‑16's discretion ceiling with no reason code and no override; corrected to derive the adjustment kind per cell (numeric raise above device seconds ⇒ `discretion`, ceiling‑checked; anything else ⇒ `correction`).
- **PD‑226** (line 498) — hours rendered on the wire are at most 1 dp, rounded **HALF‑UP**, via one shared helper; the arithmetic engine itself stays `ROUND_DOWN` (truncation) throughout — this is a **display‑only** rounding mode and must never be read back into money.
- **PD‑249** (line 521) — `roundSymmetric`'s tie direction is `Math.round`'s HALF‑UP, "stated rather than discovered": no fixture in `c7-rounding-is-a-choice.spec.ts` sits on a half‑step, so a half‑second tie is untested by the corpus and QA should add a case that does.
- **PD‑311** (line 597) — the T‑13/T‑14 mismatch tolerance (4 h) is an unsourced constant, `unconfirmed`, with no rule kind or column behind it; QA should treat any mismatch finding near that boundary as provisional.

### D5 — Hour classification engine (phase 4) — exhaustive

| Rule / engine | Statement as specified | Pointer | Rule kind / key | Parameters | Gate case / invariant |
|---|---|---|---|---|---|
| BR‑1 identity | `roster=null & std_day≠null` → BR‑20 split; `roster=null & std_day=null` → whole day is rest‑day work; PH cover → `holiday:=A`; rest cover → `rest_day:=A`; else `basic=MIN(A,R), overtime=MAX(A−R,0)` | `phase-4…/spec.md` §2.2 (147–163) | `classification_source.roster_comparison` | — | INV‑1; `identity-br1.spec.ts` |
| Continuity guard | `basic+overtime+rest_day+holiday = actual_seconds` enforced **both** in code (`ContinuityGuard`, throws before any write) and as a DB `CHECK` | §1.1 (27–39), §2.2 (176) | — | — | INV‑1 (`day_classification` CHECK) |
| BR‑5a midnight/PH second pass | Forward orientation (work day → PH): `bucket_source` draws the in‑PH tail from overtime‑first (default, DD‑17) or basic‑first, both computed and stored, mandatory per‑occurrence choice queued even when the default applies | §2.3 (178–212) | `midnight_ph` | `mode=split_at_midnight`; `bucket_source=overtime_first` (DD‑17) | worked example: A=14h,R=12h,6h in PH → basic 8/OT 0/holiday 6 (overtime_first) vs 6/2/6 (basic_first) |
| BR‑5a reverse orientation (PD‑349) | Entry day **is** the PH crossing **out**: classify by physical local‑midnight segment against the entry day's **carried** `R`, never a redistribution; both `bucket_source` candidates are then identical (delta = 0) but the choice item is still opened | §2.3 (180–182) | `midnight_ph` | same | `ph-crossing-night-bucket-source.spec.ts` — both orientations |
| Third pass — OT split | `entry_date < gate_from` → all authorised, `policy_note='gate_off_before_effective_date'`; else per‑department `required`/`required_above_threshold`/`not_required`; ceiling consumption is per‑authorisation, entry‑date order, idempotent on re‑run | §2.4 (214–241) | `ot_authorization` (consumed) | `threshold_hours_per_period` | INV‑21; `authorised-split.spec.ts`; `authorisation-gate-from.spec.ts` |
| BR‑20 standard day | A cohort with no roster (shutdown flat cycle) still classifies against a **declared** standard‑day parameter, never falls into rest‑day‑work by default | §2.5 (242–245) | `classification_source.roster_comparison.standard_day_hours` | default `null`; Shutdown profile `12` | `standard-day-br20.spec.ts` |
| Multipliers/qualifying day | `ot_rule`, `rest_day_multiplier`, `ph_multiplier`, `qualifying_day` resolved **down to the person** and stored as `resolved_multipliers` (informative only — payroll re‑resolves in its own snapshot) | §2.6 (246–251) | `ot_rule`, `rest_day_multiplier`, `ph_multiplier`, `qualifying_day` | `rest_day_multiplier`: 1.5 monthly / 1.25 shifts / 1.0 daily‑wage; `ph_multiplier`: 1.5 | cases D4 (person‑scope `ot_rule`), D5 (person‑scope `rest_day_multiplier`) |
| Person‑day layer | Same pass, across **every** contract/site/statement; `statutory_basic=MIN(total,8h)`, `statutory_overtime=MAX(total−8h,0)`; `over_16h`/`over_24h` reconciled against phase‑3's alerts | §2.7 (252–271) | — | `statutory_day_seconds` default 8h×3600 | case D2 — عتويل/النجار 496h → 0 contract‑OT, 248h statutory OT |
| Concurrency plausibility | Three legs where times exist (overlap, impossible total, geographic — phase 3); one where they don't (day‑sum, `concurrency_check_kind` told to the UI) | §2.8 (272–275) | — | — | `person-day-layer.spec.ts` |
| Recomputation/idempotency | `input_hash` covers every input + resolved rule ids; equal hash ⇒ no write, no new trace; halts recorded per subject, never abort the run | §2.9 (276–283) | — | — | `reclassify-triggers-idempotent.spec.ts`, `run-halts.spec.ts` |

Rule‑kind completeness assertions (§3, 303–319): `classification_source` warns when `standard_day_hours` is null for a `مقطوع` cohort **unless** the null is the declared schema default (PD‑346 narrowly overrides PD‑121's blanket "null = unfilled" for exactly this case); `midnight_ph` must set `bucket_source`; `ot_authorization` cohorts with `overtime_eligible=true` must resolve one; `INV-16` exercised here as a **configuration**‑time check only (the money arithmetic is phase 5's).

**Defects found and corrected in this domain (`DECISIONS.md`):** PD‑347/348 (both `person_day_classification` and `midnight_ph_decision` moved from a hard `UNIQUE` to **append‑only supersession** with a partial unique index on the current row, because the original schema made a second decision on the same record — required by `gate.md`'s own `midnight-decision-audit.spec.ts` — structurally impossible while remaining immutable evidence); PD‑349 (the reverse‑crossing orientation, above — resolves "Q‑P4‑1"); PD‑350 (threshold‑subject reader seam — `required_above_threshold` is a free pool per contract‑month; a bounded synthetic‑overtime discovery call resolves the same authorisation without spending against the wrong ceiling); PD‑351 (resolved "Q‑P4‑2" live on 16 Sep 2026 — a rule set governs its **whole** half‑open window even after being superseded, so a record dated before a mid‑month activation still resolves the *old* set rather than finding nothing; this was found live during the phase‑4 close‑out walk, item 8 in §3a).

### D6 — Payroll (phase 5) — exhaustive

**The six pay‑model templates** (`spec.md` §2.3, 417–428):

| Template | Formula (basic value) | Parameters | Corpus witness |
|---|---|---|---|
| `monthly` | `salary ÷ (nominal × calendar_days) × (basic + rest_entitlement + holiday_allowance)` — **one** full‑precision division, `basic`/`rest_entitlement`/`holiday_allowance` recorded as `exact_amount 0` explanatory lines (PD‑364) | `nominal_day_hours=8` | E1 Waleed 599.3951 (PD‑367, corrected from the mis‑transcribed "599"); §4.5 golden 576.9230 |
| `shifts` | `basic × (salary ÷ المطلوب)`; premiums on the premium denominator | `premium_denominator` default = basic denominator (BR‑3) | GAS (156/144), Phosphate (168–204) |
| `daily_wage` | `(basic ÷ day_divisor) × rate` + OT per `ot_rule` | `day_divisor ∈ {8,12,16}`; `rate_source ∈ {fixed_site_rate, ratio, personal_hourly, salary_div_days, rate_div_12, personal_flat_day}` | six site variants (§6.5 table) |
| `lump_sum` («مقطوع») | fixed while service stands; punches documentary only | `amount`, `year_end_bonus_discretionary` | FR‑EMP‑4 |
| `all_or_prorate` | full salary if `hours ≥ threshold` else `(basic+friday) × salary ÷ المطلوب` | `threshold_hours` | Tadamon T 260 / TT 310 |
| `flat_cycle` | `hours × rate ÷ standard_day` — **no premiums**, but classification still ran (BR‑20) | `daily_rate`, `standard_day_hours` default 12 | Shutdown, 456 rows |

| Rule / engine | Statement | Pointer | Rule kind | Parameters | Gate case / invariant |
|---|---|---|---|---|---|
| Premium lines | `overtime := authorised_overtime × basic_hourly_on(premium_denominator) × ot_rule`; **unauthorised overtime is never priced**, only listed at 0 | §2.4 (430–445) | `ot_rule` | `multiplier(1.25)`, `flat_per_hour`, `same_rate`, `manual_amount`, `none` | INV‑16 at run time (a resolved inversion halts the run) |
| Rest entitlement (BR‑6a) | Scoped to `attendance_type=monthly` only; `employed_days` = calendar days the **contract** was live; `gap=MAX(0, nominal×employed_days − roster_hours)`; completion ratio **weekly weighted**, `Σworked÷Σavailable` per Sat–Thu week | §2.5 (447–475) | `rest_proration` | `min_qualifying_days`, `nominal_day_hours=8`, `partial_week_handling` | 576.9230 golden; `rest-weighted-may-2026.spec.ts` |
| Holiday allowance | `MAX(R, N·C)` on every pattern length at full attendance; requires continuity before/after the PH block and `attended_days ≥ denial_cutoff` | §2.6 (477–489) | `holiday_allowance` | `roster_hours_of_day` default; `denial_cutoff=0` (Cementra 3); `requires_continuity=true` | E2/E3/E4/E11 |
| Leave (BR‑10a/b) | Balance in **days**; `leave_pay = roster_hours_of_that_day × basic_hourly × tier_pct`; tiers conditional per `condition_kind`, contiguity asserted **within** each condition | §2.7 (491–498) | `leave_policy` | statutory tiers; `accrual_window=per_contract_year` (DD‑15) | F1–F6 |
| Allowances (BR‑11) | `general = amount × (days_with_basic>0 ÷ pattern_days)`; personal never prorated; cap 100 % with reasoned override above (DD‑10) | §2.8 (500–510) | `allowance_proration` | denominator/numerator pair **unconfirmed** (DD‑14); `144` case is `xfail` | — |
| Social security (BR‑9a–e) | `days = COUNT(DISTINCT entry_date)` across **every** site/statement/cycle in the calendar month, **not configurable off**; exactly **one** subscription per person regardless of contract count | §2.9 (512–539) | `ss_policy`, `ss_allocation` | `by_employment_type` statutory default; ceiling 3,733 JOD (2026) | G1–G8; INV‑20 |
| Income tax | Brackets as effective‑dated parameters; **empty bracket set halts the tax line into a queue**, never posts untaxed | §2.10 (541–543) | `income_tax` | `applies=true`, base definition, `method=annualised_monthly` | `tax-brackets-empty-halts.spec.ts` |
| End of service | `service_years × last_basic_wage × months_per_year ÷ 12` — **not** an additional `÷12`; `enrolled_service_share` applies only to post‑enrolment service | §2.11 (545–547) | `eos` | `months_per_year=1`, `year_basis=365.25`, `enrolled_service_share=0`, all `unconfirmed` | `eos-from-hire-date.spec.ts` |
| Advances + recovery | `balance = approved − Σ POSTED installments` (never scheduled ones); detection = an open advance with no payslip for N periods (default 2) → `in_recovery`; write‑off needs top permission + reason + **second** approver | §2.12 (549–566) | — | — | H1–H7; INV‑17 |
| Settlements | Aggregates **halves and sibling contracts**; `TRUNC(net,2)` applied **once**, here and nowhere else | §1.7 (281–300) | — | — | J1 (74,850.5h / 165,604.21 net) |
| Disbursement | Channel ≠ status as separate columns; `موقف` excluded from every payment file **by the file's own query**, never by convention; hold/release actors must differ | §2.16 (587–592) | — | — | INV‑13, INV‑14; I1–I7 |
| Versions/diff/close | `audit → post_audit → payment`; propose/approve segregation; unauthorised OT and negative rest gap block close **by default**; wrong‑parameter recovery is fork→dry‑run→activate→new run→diff→فروقات, never an edit | §2.17 (594–612) | — | — | runbooks 1/3/4/5 |
| Override → payroll | `money_effect` computed and shown **before** approval; `apply()` blocked with 409 `PeriodClosed` after close | §2.18 (614–616) | — | — | `override-money-effect-before-approval.spec.ts` |
| `INV-4` detector | Same `attendance_record_id` on two payable lines without a matching `internal_transfer` → `cross_statement_duplicate` (detective, named as such) | §2.20 (622–624) | — | — | `inv-04-cross-record-detector.spec.ts` |

**Real defects found and fixed while implementing D6 — every one is a QA‑testable historical bug class, not merely a design note (`DECISIONS.md`):**
- **PD‑369** (line 669) — spec's own EOS worked example divided by an extra 12; the shipped formula does not (confirmed against DD‑6's stated intent).
- **PD‑380** (line 679) — rest entitlement must reach the pricer as a **rational** (`gap × worked ÷ available`), not pre‑divided into a 40‑digit decimal then multiplied; the pre‑division path produced **499.9999** instead of the golden **500.0000** — "BR‑7's defect in a new coat."
- **PD‑381** (line 680) — `roster_exceeds_nominal` and `negative_rest_gap` are **one arithmetic fact with two consequences** (a halt and a blocking queue item), not two independent conditions; a lane had read them as two and asked.
- **PD‑383** (line 682) — `ot_rule.base_override`'s denominators are **ratios relative to the pay model's own basic denominator**, not raw hours; a first draft divided a 600 JOD salary by `1.0000` and priced an overtime hour at **600 JOD**.
- **PD‑386** (line 685) — a worked public‑holiday day must **leave** the rest‑proration week count (neither worked nor available); the first implementation counted it as available‑but‑unworked and cut every PH month's entitlement by the PH days (E9: 238.77 h instead of the golden 248).
- **PD‑392** (line 691) — `eos_accrual.accrued` is cut once by the line builder itself, not a second TypeScript‑side truncation, "PRD‑INV‑6 — there is no third."
- **PD‑393** (line 692) — a monthly contract's leave day is priced on the **pay model's basic denominator** (`salary/31` on an 8h May), never on the pattern's own المطلوب; a first draft mapped attendance types to codes and read the active rule set with no targeting, so the day had no reproducible price.
- **PD‑397** (line 696) — **one** slip‑totals function (`gross/deductions/net`) for every writer; four earlier copies used three different conventions and one of them would have netted a transferred slip down **twice**.
- **PD‑404** (line 703) — `ot_rule.base_override` on a **daily‑wage** contract must price on the statutory 8‑hour day over calendar days, never as an hourly rate; the shipped daily‑wage branch returned the base whole, pricing Golden's 39.5 h overtime at **14,318.75** against the file's **57.7368**.
- **PD‑405** (line 704) — `payslip_line.unit_rate` must be **per hour** on every hour‑class line; the five basic pricers stored a per‑second rate while premium lines stored per‑hour, so `reprice()` on an hours override multiplied the per‑hour rate by the new **seconds** — a JPMC 27h overtime override priced at **235,161.29** against the file's **81.65**.
- **PD‑407** (line 706) — worked holiday/rest‑day hours that resolve **no** premium multiplier must fold into **basic** hours for pricing, never go unpaid; GAS's Eid hours were classified `holiday_work`, met no multiplier, and priced at **zero** on three rows.
- **PD‑411** (line 710) — an override's applied value is stated in the line's **displayed unit** (hours for an hour‑class line, money otherwise); `reprice()` had treated an hours value on a non‑hour line as a new quantity, turning a manual allowance override of `25` into `625`.

### D7 — Workflow & approvals (phase 6, design only)

| Rule / engine | Statement | Pointer | Notes |
|---|---|---|---|
| Chain resolution | Most‑specific dated chain wins (`department > work_package > site > client > legal_entity`); two chains of equal specificity overlapping in time is a save‑time `EXCLUDE` error | `phase-6…/spec.md` §2.1 (139–150) | — |
| Subject state machine | `captured → in_chain → approved`; reject moves **exactly one station back**, `payable_seconds` untouched, proved by a stored `subject_hours_snapshot` | §2.2 (154–169) | M1 |
| Client station is a **parallel** gate, not a holding one (PD‑18) | The one design decision this phase makes on its own: `holds_subject=false`, subject advances to the next *holding* station in the **same transaction** the client item opens; `payroll_eligible`'s generated expression never references `client_approval` | §2.4 (174–182) | M2; resolves the PRD's own §5.6 vs. `FR‑WFL‑4` contradiction |
| Bulk approve‑except‑flagged | Server‑computed flag set; one `approval_batch` + one `approval_action` **per subject** (never a batch‑level‑only audit); count on the button must equal the server's | §2.5 (183–199) | M3 — 14,111 approved / 25 excluded on the 456×31 fixture |
| SLA/escalation | Station SLA and queue‑kind SLA on the same 15‑minute job; `blocks_close` kinds feed `workflow.closeBlockers(period)` | §2.6 (201–207) | M9 |
| Two‑step close | `propose ≠ approve` (different actor, CHECK); target day **alerts, never locks** | §2.7 (208–214) | M8 |
| Delegation | Same realm only; dual‑station second approval must be a distinct `coalesce(acting_for, actor)` — cannot be satisfied twice through delegation | §2.8 (215–221) | M4 |

### D8 — Portals (phase 6, design only)

| Rule | Statement | Pointer |
|---|---|---|
| Client portal | Scoped by mandatory predicate; **one** audit event per sheet **view**, naming every record id (not per cell) | `phase-6…/spec.md` §2.10 (245); §8 deviation row |
| Employee portal | `employee_self_service`, scope `person_id=me`; read‑only except leave/advance requests; responsive touch screens of the **same** SPA, no third device class | §2.10 (246) | M12 |

### D9 — Billing & profitability (phase 7, design only) — exhaustive

| Rule / engine | Statement as specified | Pointer | Rule kind / key | Parameters | Gate case |
|---|---|---|---|---|---|
| Billing run — one record, two prices | `bc := src.classify(r, {face:'billing'})`; a re‑run after a change supersedes **draft** lines only — an already‑invoiced line is a **correction**, never a rewrite | `phase-7…/spec.md` §2.1 (206–232) | — | — | `priced-twice-zero-double-entry.spec.ts` |
| Sale‑rate precedence chain | Five ordered steps: person‑specific quote → `employment_contract.billing_rate` → department override → contract price list → **fail loudly** (`hold_reason=no_rate`), never a zero | §2.2 (234–248) | — | K3 (department override), K5 (per‑record title override) | `rate-precedence.spec.ts`, `no-rate-fails-loudly.spec.ts` |
| Buckets → hour classes | Default mapping table `regular/overtime/overtime_holiday/rest_pay/holiday_unworked`; under `roster_comparison`, PH work the contract does **not** recognise bills as plain `overtime` | §2.3 (250–262) | — | — | K4 |
| Classification sources | `checkout_threshold` (bands by checkout time, `weekday_as_holiday`, `time_parsing=hh:mm` — the 0.6h "6.3" decimal‑notation defect is explicitly guarded against); `calendar` (weekday/date overrides put **all** hours in the declared class) | §2.4 (264–297) | `classification_source`, `billing_ot` | `checkout_bands[]`, `night_bands[]`, `partial_hour_unit=0.1` | K4 (AMCO, no client name in code) |
| Billable flag / cost transfer | Non‑billable records still price (foregone revenue visible); cost posts to `cost_charged_to_department_id` in `unbilled_cost` | §2.5 (299–301) | — | — | K6 |
| Invoice assembly/issuance | Preview applies nothing; issue is one transaction: sequence‑assigned number, stamp every source line `invoiced`, compute `tax`/`grand_total` via the **same** `truncate()`; blocked by any held line, open `midnight_ph_choice`/`unauthorised_overtime`, or outstanding client approval (unless a specific override permission) | §2.6 (303–309) | — | — | `invoice-issue-freezes.spec.ts` |
| Corrections after issuance (INV‑19) | Detector runs inside every billing run and on re‑opening events; the original line **never changes** (trigger‑enforced); a new dated adjustment line routes via `correction_policy` (credit note / next‑period / client choice) | §2.7 (311–330) | `correction_policy` | default `next_period_adjustment` (DD‑18) | `correction-credit-note.spec.ts`, `correction-next-period.spec.ts` |
| Holiday recognition / special faces | `recognised`/`not_recognised`/`special` per contract per holiday; special‑period **gap line** = `Σ(billing_face_regular − payroll_face_credited) × sale rate`, signed | §2.8 (332–335) | `billing_recognition` | default: recognised when in the calendar (DD‑8) | `special-period-gap-both-faces.spec.ts` |
| Roster variance (BR‑24) | `roster_variance = Σ over OT‑covered hours of (sale OT rate − cost OT rate) × hours` — "the money made or lost by covering 12‑hour posts with 8h+OT labour" | §2.9 (337–350) | — | — | `roster-variance-maint.spec.ts` |
| Coverage commitment | `coverage_pct = delivered ÷ declared`; `gap_value = gap_hours × regular sale rate`; answers "هل غطّوا اللي مطلوب في الروستر" then "أثر الفجوة على الأرباح" in that order | §2.10 (352–354) | — | — | `coverage-commitment-maint.spec.ts` |
| Quotations | `draft→sent→accepted/rejected/expired/superseded`; **accept** requires evidence and a preview of every `price_list_item` row it will create, before any write | §2.11 (356–358) | — | — | `quotation-accept-preview.spec.ts` |
| Profitability | `margin = revenue − labour_cost − non_labour_cost`; revenue attributed to `period_of_work`, never the invoice date; `cost_basis` (`gross`/`gross_plus_employer_ss`) is a parameter | §2.12 (360–362) | — | — | `profitability-decomposition.spec.ts` — < 60 s budget |
| Reconciliation classifier (K1–K3) | A **tool**, never a product feature; classifies an external statement against system billing/payroll by rate signature (`sale_rate_statement`/`payroll_rate_recalc`/`department_rate_snapshot`/`unknown`); never writes billing lines | §2.13 (364–375) | — | — | K1/K2/K3 |

### D10 — Reporting, audit explorer (phase 8, design only)

| Rule | Statement | Pointer |
|---|---|---|
| Semantic layer | Only `semantic_field` rows are queryable; a **hidden** field cannot be selected at query‑build time at all (not merely masked at render) | `phase-8…/spec.md` §2.1 (163–169) |
| Filter idiom | Phase‑0 targeting grammar extended with measure operators; a filter on a hidden field is rejected at save time | §2.2 (171–180) |
| Runner | Preview synchronous ≤ 200 rows; totals over the **full filtered set** in the same statement as the paged rows; Excel numeric cells are real numbers with an explicit `numFmt`, never `Number(money.toString())` | §2.3 (182–194) |
| Fixed reports catalog | 14 keys incl. `exceptions_ledger` (RP‑3), `coverage_commitment` (RP‑5), `payslip_statement` (`awaiting_customer_layout` until templates land) | §2.4 (196–214) |
| Audit explorer (RP‑4) | Six named entity kinds + `rule_set`; diff panel computed **server‑side** from before/after JSONB so a masked field cannot leak through a client‑side diff | §2.7 (244–249) |
| Group L (negative tests) | L1–L10 each attempt a specific import‑hygiene failure on the paste path or the system's own totals and assert it is impossible or visibly flagged (headers‑lie, filtered totals, shifted rows by name, stale blocks, off‑by‑one dates, fully‑manual rows, an override mis‑pasted as a balance, broken text dates, unit ambiguity, unexplained control‑total anchors) | §2.9 (256–271) |

### D11 — Migration & opening balances (phase 8, design only)

| Rule | Statement | Pointer |
|---|---|---|
| Opening‑balance batch lifecycle | `open→enter/paste→verify(4‑eyes)→supply controls→reconcile(zero tolerance)→explain→post`; post recomputes from the **live tables** after writing and both values must agree or the post rolls back | `phase-8…/spec.md` §2.5 (216–236) |
| Post‑close guard | A plan for a person in a department with a **closed** accounting period at/after `as_of_date` is rejected; the pointer is explicitly to a فروقات line or an override, never a silent edit | §2.5 (234) |
| Hire dates / EOS | `hire_date` verification is the `FR‑MIG‑2` minimum; EOS is hand‑confirmed in the gate against arithmetic written into the test itself | §2.6 (238–242) |
| Standing‑override migration | Only overrides **still binding a current person** at the as‑of date migrate; historical cell overrides of closed months never enter (DD‑12) | §2.8 (250–254) |

### DX — Cross‑cutting (see §6 for the full convention table)
Money/hours representation, effective dating, RTL/day‑axis, permission naming and the error envelope are all defined once in `CONVENTIONS.md` and referenced, never re‑stated, by every phase spec above.

---

## 3. Invariants and CHECK constraints

| # | Statement | Phase | Domain | Gate that asserts it |
|---|---|---|---|---|
| INV‑1 | `day_classification` buckets sum to `actual_seconds`; authorised+unauthorised OT sum to `overtime_seconds` — a DB `CHECK`, not merely a code assertion | 4 | D5 | `phase-4…/gate.md` `inv-01.spec.ts` |
| INV‑2 | No write path to `required_hours`/`roster_hours`; three independent mechanisms (no endpoint, refresh runs inside the payroll transaction, CI grep for forbidden column names) | 2 | D3 | `phase-2…/gate.md` `inv-02-*.spec.ts` (three files) |
| INV‑3 | `pattern_assignment` segments cannot overlap for one contract | 2 | D3 | `inv-03.spec.ts` |
| INV‑4 | One payable line per `(attendance_record_id, hour_class)`; a cross‑statement duplicate without a matching `internal_transfer` is flagged (detective, named as such in the test) | 5 (billing half: 7) | D6/D9 | `inv-04-*.spec.ts` |
| INV‑5 | No floats near money/hours anywhere — `Money`/`Hours` types, `lint:money`, no `double precision`/`real`/`float` in any migration | 0 | DX | `inv-05.spec.ts` |
| INV‑6 | Exactly two truncation call‑sites in payroll (`payslip_line.amount` 4dp, `settlement.net_payable` 2dp) — plus billing's own two under the same `truncate()` (PD‑17: `billing_line.amount` 4dp, invoice `grand_total` 3dp) | 5, 7 | D6, D9 | `inv-06.spec.ts` |
| INV‑7 | No row = no record; a recorded zero is a row with `payable_seconds=0`; count predicates read existence and `day_kind`, never the numeric value | 3 | D4 | `inv-07.spec.ts` |
| INV‑8 | No name‑keyed join, no free‑text verdict; a static scan of query text and `merge_candidate.matched_on`'s own `CHECK` forbid a `name` value | 1 | D2 | `inv-08.spec.ts` |
| INV‑9 | Every list/total response states `total_row_count`; totals computed server‑side over the full filtered set, never a page | 3 (grid), 8 (reports) | D4, D10 | `inv-09-grid-totals.spec.ts`, `inv-09-report-totals.spec.ts` |
| INV‑10 | No hard delete anywhere — the application role has no `DELETE` grant on any business table | 0 | DX | `inv-10.spec.ts` |
| INV‑11 | Completeness rejects a seeded gap and a seeded ambiguity, cohort named; also exercised over every money‑bearing kind in phase 5 (`ss_policy`, `leave_policy`, `income_tax`…) | 0, 5 | D0, D6 | `completeness-gap-and-ambiguity.spec.ts`; `inv-11.spec.ts` (phase 5) |
| INV‑12 | Negative net evaluated on the **person's summed net across sibling slips**, not the primary slip alone | 5 | D6 | `inv-12.spec.ts` |
| INV‑13 | A held (`موقف`) amount can never enter a payment file — the file's own query reads `status=normal` only | 5 | D6 | `inv-13.spec.ts` |
| INV‑14 | Hold/release segregation — `held_by ≠ released_by`, CHECK + guard; re‑asserted at portal scope for delegation | 5, 6 | D6, D7 | `inv-14.spec.ts`; `inv-14-portal.spec.ts` |
| INV‑15 | An activated rule set is immutable — trigger rejects `UPDATE` on `rule_set`/`rule` once `status ∈ {active, superseded, retired}`, fork is the only edit path | 0 | D0 | `inv-15.spec.ts` |
| INV‑16 | A resolved `premium_denominator` may never exceed the basic denominator — configuration‑time (completeness) *and* run‑time (payroll halt) | 0 (config), 4 (config check), 5 (run‑time) | D0/D5/D6 | `completeness-denominator.spec.ts`; `inv-16.spec.ts` |
| INV‑17 | Every advance voucher carries a person key — `person_id NOT NULL` FK, `voucher_no NOT NULL AND <> ''` | 5 (per PD‑14, not phase 1) | D6 | `inv-17.spec.ts` |
| INV‑18 | An unknown/ambiguous badge is quarantined and **never** auto‑creates a person; quarantined events retained after clearing | 3 | D4 | `inv-18.spec.ts` |
| INV‑19 | An issued `billing_line`/`invoice_line` is immutable at the trigger level; corrections are new rows only | 7 | D9 | `inv-19.spec.ts` |
| INV‑20 | Exactly one SS/tax/advance/EOS deduction per person per month — `person_month_deduction(person_id, year_month, line_type)` `UNIQUE` ledger | 5 | D6 | `inv-20.spec.ts` |
| INV‑21 | `overtime_authorization.document_key NOT NULL` at the schema — an authorisation without its document cannot exist | 3 | D4 | `inv-21.spec.ts` |
| INV‑22 | `RequiredHours` and `RosterHours` are distinct branded types; assigning one to the other fails typecheck and `lint:money` | 2 | D3 | `inv-22.spec.ts` |

**Named DB CHECK/uniqueness constraints beyond the numbered invariants** (not exhaustive — DECISIONS.md names many more migration‑local CHECKs; these are the ones the specs themselves call out as load‑bearing QA targets):

| Constraint | Statement | Pointer |
|---|---|---|
| `rule_set_freeze` / `rule_freeze` | Trigger rejects any `UPDATE` on a non‑draft rule set/rule (the actual mechanism behind INV‑15) | `phase-0…/spec.md` §1.2 (38–40); `DECISIONS.md` PD‑65 |
| `transition_day_override_halves_sum` | `outgoing_seconds + incoming_seconds = seconds` | `phase-2…/spec.md` §1.3 (82) |
| `day_classification` two CHECKs | bucket sum = actual; authorised+unauthorised = overtime | `phase-4…/spec.md` §1.1 (27–28) |
| `person_day_classification` partial unique | `(legal_entity_id, person_id, entry_date) WHERE superseded_at IS NULL` | `phase-4…/spec.md` §1.2 (68–69); PD‑347 |
| `midnight_ph_decision` partial unique | `(day_classification_id) WHERE superseded_at IS NULL` | `phase-4…/spec.md` §1.3 (106); PD‑348 |
| `billing_line_one_price` | Partial unique on `(attendance_record_id, hour_class, source_kind) WHERE … status <> 'void'` — the billing half of INV‑4 | `phase-7…/spec.md` §1.1 (56–60) |
| `payment_instruction_hold_release_segregated` | `CHECK (held_by IS DISTINCT FROM released_by)` — INV‑14's mechanism | `phase-5…/spec.md` §1.7 (313); `docs/ops/runbooks/payment-file-transmitted.md` |
| `payment_instruction_filed_is_normal` | A `موقف` instruction cannot be inside a payment file — INV‑13's mechanism | `phase-5…/spec.md` §2.16 (591) |
| `accounting_period` proposer/approver CHECK | `CHECK (proposed_by IS DISTINCT FROM approved_by)` | `phase-5…/spec.md` §1.1 (42) |
| `advance` INV‑17 CHECKs | `voucher_no <> ''`, `person_id NOT NULL` FK | `phase-5…/spec.md` §1.5 (208–209) |
| `settlement` UNIQUE | `(pay_cycle_id, person_id, period_ref)` | `phase-5…/spec.md` §1.7 (288) |
| `review_queue_item` partial unique | `(kind, subject_key) WHERE status <> 'resolved'` — one open item per subject; later widened to `(legal_entity_id, kind, subject_key)` per PD‑282 | `phase-3…/spec.md` §1.3 (161); `DECISIONS.md` PD‑113, PD‑282 |
| `travel_time_matrix` ordered‑pair CHECK | `CHECK (site_a_id < site_b_id)` — symmetry as a property of the key | `phase-3…/spec.md` §1.3 (177); PD‑114 |
| `credit_note` second‑approver CHECK | `CHECK (approved_by IS NULL OR approved_by <> prepared_by)` | `phase-7…/spec.md` §1.2 (118) |
| `frozen payroll run immutable` | Any `UPDATE` of a `payslip_line` under a `frozen` run, or a money/identity `UPDATE` of its `payslip`, raises SQLSTATE `P5004` | `docs/ops/runbooks/payroll-run-dies-at-400.md` §6; `docs/ops/runbooks/reopen-closed-month.md` §3; `DECISIONS.md` PD‑374 |
| `rule_set_one_active_system` + EXCLUDE | One current system rule set; a superseded set's window is closed exactly at its successor's `effective_from` | `DECISIONS.md` PD‑351 |

---

## 4. Deviations from the PRD recorded by the specs

Each phase's `spec.md` §8 table, compiled with its PD number and domain.

| # | Phase | PRD says | This spec instead | PD | Domain |
|---|---|---|---|---|---|
| 1 | 0 | Node 22, Redis, MinIO | Node 24; no Redis; local‑volume object store | PD‑1/2 | DX |
| 2 | 0 | Cohorts from live `employment_contract` | `CohortSource` interface, seed‑backed in P0 | — | D0 |
| 3 | 0 | Dry run over the last closed month | `DryRunEvaluator` interface, `MonthlyEvaluator` over fixture inputs | — | D0/D6 |
| 4 | 0 | `override` one entity | `override` + `exception_ledger_entry` | PD‑8 | D0 |
| 5 | 0 | `tag.applies_to` = person/contract/record/department | same + `contract` first‑class, dated membership | PD‑10 | D0 |
| 6 | 0 | `rule.kind` list ending "…" | adds `income_tax`, `eos`, `classification_source` | — | D0 |
| 7 | 0 | Targeting closed without `person` | `person` with `in`/`not_in` | — | D0 |
| 8 | 0 | Profiles "ready‑made" | profiles are rule sets of kind `site_profile`; apply lands in phase 1 | PD‑32 | D0 |
| 9 | 1 | `INV-17` green in P1 | asserted in phase 5 (`advance` doesn't exist yet) | PD‑14 | D2/D6 |
| 10 | 1 | Tags on the person | Tags on the **contract** | PD‑10 | D2 |
| 11 | 1 | "Rates live here, never on the title" | unchanged for pay; `job_title_grade_rate` is a *prefill default only*, guarded by a code‑path scan | — | D1/D2 |
| 12 | 1 | `person_identifier.scope_device_id` FK | `scope_device_serial TEXT` until phase 3 creates `device` | — | D2 |
| 13 | 1 | No disbursement entity | `person_disbursement_profile` (dated) | — | D2 |
| 14 | 1 | E‑6 financial account in P1 | wired to a real endpoint, empty ledgers until phase 5 | — | D2 |
| 15 | 1 | Unresolved badges | table created/seeded here, **written** by phase 3 | — | D2/D4 |
| 16 | 1 | `delegation` mechanism | table + CRUD only; consulted in phase 6 | — | D2/D7 |
| 17 | 1 | Eight base roles | + `internal_auditor`, `data_entry` | PD‑36 | D0 |
| 18 | 1 | `commercial_contract` one row | successor rows; `quotation_id`/`external_reverify_days` reserved | — | D1 |
| 19 | 2 | `special_month_adjustment(month)` | `special_period_adjustment(valid_from, valid_to)`, day‑by‑day | PD‑9, PD‑64 | D3 |
| 20 | 2 | `pattern_assignment` closed range | open‑ended `valid_to NULL`, `department_id` on the segment | — | D3 |
| 21 | 2 | `cycle_definition(scope_id)` one scope | `scope_site_id` + `scope_department_id NULL` | — | D3 |
| 22 | 2 | `transition_day_override(hours)` total only | + `outgoing_seconds`/`incoming_seconds`, CHECK on the sum | — | D3 |
| 23 | 2 | Flip preview = المطلوب + pay impact | + `cutover_moment`, `preview_report` stored | — | D3 |
| 24 | 2 | "Instant recalculation of pay impact" | **indicative** until phase 5's real evaluator exists | — | D3/D6 |
| 25 | 2 | `ph_adjacent_absence_reduction` part of المطلوب | an `AbsenceSource` hook returning 0 until phase 3 has data | PD‑103 | D3 |
| 26 | 2 | "Touched days re‑enter approval" | `ApprovalReopenSource` interface, no‑op until phase 6 | — | D3/D7 |
| 27 | 2 | Variance "priced" | heads/hours now; pricing in phase 7 | — | D3/D9 |
| 28 | 2 | `hours` columns | `seconds` integers, `Hours` at the edge | — | DX |
| 29 | 3 | `attendance_record` seconds only | + `manual_in_at`/`manual_out_at`, a manual `punch_pair` | PD‑12 | D4 |
| 30 | 3 | `out_of_roster … GENERATED` | trigger‑maintained stored boolean (Postgres GENERATED can't read other tables) | PD‑109 | D4 |
| 31 | 3 | 17 queue kinds | + `sync_conflict`, `ambiguous_badge`, `stale_reference_disagreement` | — | D4 |
| 32 | 3 | Unspecified out‑of‑roster mechanism | `out_of_roster_accepted_by/at` columns, not a new queue kind | — | D4 |
| 33 | 3 | From‑to always | `times_unknown` totals‑only mode is a property of the **record**, never a site/profile | PD‑126, PD‑207 | D4 |
| 34 | 3 | `overtime_authorization` no department column | + `department_id`, `consumed_seconds` | — | D4 |
| 35 | 3 | Live scheduled BioTime pull | `PunchSource` stub reports `skipped_no_credentials`, never a fake success | — | D4 |
| 36 | 3 | T‑9 generated per client template | print‑ready HTML now; PDF is phase 8's | — | D4/D10 |
| 37 | 3 | 13 screens | + T‑14 roster‑vs‑actual | PD‑15 | D4 |
| 38 | 4 | `*_hours` columns | `*_seconds` integers | — | DX |
| 39 | 4 | Standard day lives on the pay model | mirrored as `classification_source.standard_day_hours`; phase 5 asserts agreement | — | D5/D6 |
| 40 | 4 | No `classification_source` kind | added (PD‑11) | PD‑11 | D5 |
| 41 | 4 | "Both computations, priced" | priced in **weighted hours** here; JOD attached by phase 5's `ClassificationPricer` | — | D5 |
| 42 | 4 | Multipliers resolved at run time only | also **stored** on the row, informative | — | D5 |
| 43 | 4 | Alerts owned by attendance | raised by phase 3, **reconciled** by phase 4's person‑day pass | — | D4/D5 |
| 44 | 4 | No decision/run entity | `midnight_ph_decision`, `classification_run` | — | D5 |
| 45 | 5 | `DD-4…7,9,14,15` answered before the phase opens | opens on shipped defaults, tagged `unconfirmed` | — | D6 |
| 46 | 5 | Tax "cannot be built before brackets land" | mechanism built now; statutory seed is `unconfirmed` | — | D6 |
| 47 | 5 | `payslip_line.amount` only | + `exact_amount` full precision (corpus diff at 1e‑9) | PD‑20 | D6 |
| 48 | 5 | `override` one entity | override (action) + ledger (record), payroll write path permission‑gated | — | D6 |
| 49 | 5 | Unauthorised OT blocks close | + `ot_authorization_gate_from`; corpus months run with the gate **off** | PD‑13 | D6 |
| 50 | 5 | `advance.voucher_no NOT NULL` | + `CHECK(voucher_no<>'')`, `person_id NOT NULL` FK — `INV‑17` asserted **here** | PD‑14 | D6 |
| 51 | 5 | "على راتبه" no table named | `pay_cycle_participation.routing` + the transfer that executes it | — | D6 |
| 52 | 5 | `income_tax`/`eos` not rule kinds | registered as kinds (completeness iterates kinds) | — | D6 |
| 53 | 5 | §8.2 row 7 "bucket (c) until then" | computed and reported by the harness every run | — | D6 |
| 54 | 6 | Serial chain with the client station holding the record | client station is a **parallel gate** (`holds_subject=false`) | PD‑18 | D7 |
| 55 | 6 | "HR→ClientRep: reject, one station back" | action records `to_station_id`=client station; subject moves to the previous **holding** station; client item re‑opened, never discarded | — | D7 |
| 56 | 6 | `approval_chain.station_sequence jsonb` | station rows only — one source of truth | — | D7 |
| 57 | 6 | No notification/close‑policy/view‑receipt/invitation/client‑approval entity | `notification`, `close_policy`, `station_view_receipt`, `invitation_token`, `client_approval` | — | D7/D8 |
| 58 | 6 | Eight base roles | + `external_client_admin`, `employee_self_service` | — | D0/D8 |
| 59 | 6 | SLA units unstated | calendar hours; `working_hours_only` reserved, ships `false` | — | D7 |
| 60 | 7 | AMCO "the one declared exception", enum of two sources | no client‑named branch; `classification_source` is a resolvable rule kind, three sources | PD‑11 | D9 |
| 61 | 7 | Billing reads `day_classification` | billing reads `billing_classification`, the resolved source's own output | — | D9 |
| 62 | 7 | No quotation entity | `quotation`, `quotation_line`, `price_list_item.person_id` | — | D9 |
| 63 | 7 | Two variance lines | + `coverage_gap` / coverage‑commitment snapshot | — | D9 |
| 64 | 7 | INV‑6 "there is no third" | billing declares its **own** two truncation points through the same `truncate()` | PD‑17 | D9 |
| 65 | 7 | "AMCO‑style billing sheet" screen | generic "billing sheet by classification source" | PD‑15 | D9 |
| 66 | 7 | `non_labor_item` catalog only | + `non_labor_usage`, `cost_rate NULL`, kinds as a lookup | — | D9 |
| 67 | 7 | `invoice_template_id` referenced, no table | `invoice_template` created here | — | D9 |
| 68 | 7 | INV‑21 (unauthorised OT) silent in billing | `held_overtime_seconds`, priced nowhere until resolved, class stays visible | — | D9 |
| 69 | 8 | Reconciliation tolerance ±0.5 JOD/±0.5 day (prototype) | **zero tolerance**; differences explained, not tolerated | PD‑21 | D11 |
| 70 | 8 | Opening balances as a function, no entity | `opening_balance_batch` + plan + installment + control total | — | D11 |
| 71 | 8 | Grid paste for attendance only | paste‑from‑Excel extended into E‑9 with confirm‑diff | — | D11 |
| 72 | 8 | RP‑4 prototype: six kinds, no `user` | the customer's six (incl. `user`) + `rule_set` | — | D10 |
| 73 | 8 | RP‑3 prototype rows editable | read‑only over the immutable ledger; corrections are new overrides | — | D10 |
| 74 | 8 | `override` no provenance column | `override.source_ref` | — | D11 |
| 75 | 8 | `person` no enrolment date | `person.ss_enrolled_on` | — | D6/D11 |
| 76 | 8 | No report budgets | the `PLAN` budgets of spec §7 | — | D10 |

---

## 5. Operational scenarios from docs/ops

| Doc | Scenario | Domains | Expected system behaviour | What QA must reproduce |
|---|---|---|---|---|
| `attendance-evidence-ladder.md` | Distinguishing "what the source proves" from "what was typed", per site | D4, D11 | Five evidence tiers named explicitly: Phosphate/BioTime (99.6 % cell match, hours *reconciled not judged*); Attarat/FILO (import + night re‑pairing only, not payable‑hours proof); AMCO (signed paper, exact copy, but the **paper's own total is wrong by 0.6 h**); Tadamon (template‑generated grid, 3 of 36 rows have any punch at all); Cementra & JPMC/Shidiya (**no evidence whatsoever**). §"ما لا يجوز أن يُقال" (lines 21–37) forbids averaging tiers into one "accuracy" number, forbids reading "no punch" as "no work" (لا بصمة لا تعني لا عمل), and forbids treating `source_flag` on the *new* record as upgrading the *historical* file's evidence tier | QA must tag every corpus‑derived assertion with its tier and never compute or accept a blended accuracy figure across sites; must not treat template‑generated or paper‑only units as machine‑verified in any acceptance statement |
| `capacity.md` | The 320 GB HDD fills under indefinite retention (DD‑13) | DX, D0 (audit), D4 (`punch_event`), D9 (billing tables) | `resolution_trace` measured at 2,367 B/row all‑in; `audit_event` growth depends on an **undecided** implementation choice (per‑request vs per‑row PII‑read logging — a 1–2 order‑of‑magnitude swing); attachments (OT‑authorisation scans) are "the single largest and least certain line," entirely estimated, with the customer's own warning that this is where the disk actually goes; base‑case fill ≈ 2042, pessimistic ≈ 2033 — the **gap itself**, not either date, is the finding | Load/volume tests should specifically measure real `audit_event` row‑per‑request‑vs‑per‑row behaviour once phase 1's reads are wired, and attachment volume once OT authorisations are live, rather than trusting either projected date |
| `threat-model.md` | Perimeter/session/secrets state as of 2 Sep 2026 | DX (security) | Realm separation and field masking are **mitigated and tested as bypass attempts** (`kernel/iam/index.ts`, `auth.spec.ts`, `field-visibility.spec.ts`). **Not mitigated, as of this document**: the session‑signing secret silently defaults to a hardcoded string with no `NODE_ENV` guard (§6.1); no login controller/cookie‑setting code existed yet, so `Secure`/`SameSite` were undecided (§6.2); TLS does not exist in `ops/nginx.conf`, so `Secure` cannot even be turned on yet (§6.3); "managed secret store" is unmet — secrets live in a plaintext `.env.production` (§7); PRD's RPO ≤ 15 min is **not achievable** on this hardware without WAL‑archiving nobody built (§8); no general rate limiting/WAF (§10); data residency (Jordanian PII hosted in Germany) is an open legal question (§11) | Before go‑live, QA/security must re‑verify each "NOT MITIGATED" row against the *current* code rather than this snapshot — this document is dated 2 Sep 2026 and several gaps (session secret enforcement, cookie attributes, TLS) are exactly the kind that get closed silently in a later phase without a document update |
| `tablet-provisioning.md` | Field supervisor provisioning and using the offline PWA (T‑10/T‑11) | D4 | Install as a home‑screen PWA (not a browser tab); `navigator.storage.persist()` is silent/best‑effort; "site of this device" set once while online; **"sync before you head out"** pulls a reference slice always requesting **7 days** of coverage from request day, regardless of any on‑screen setting; staleness window (server‑set, default 7 d) surfaces its amber warning **while still connected**, deliberately, since a warning discovered after losing coverage helps nobody; sync results distinguish applied/duplicate/**rejected** (do not resend — read the reason) /**conflict** (nothing applied, resolved centrally, never last‑writer‑wins); **never** clear site data or reset the app — the outbox is the only copy of the day's work until synced | QA's offline test matrix must include: a trip longer than 7 days (day 8 has no suggestion, capture still works); a rejected command (must not silently resend); a genuine central‑edit conflict (both versions must appear side by side, decision must be audited); an app restart mid‑outbox (must not lose the queue) |
| `a11y-tokens.md` | WCAG 2.1 AA contrast audit of the shipped design tokens (report‑only, **nothing was fixed**) | DX (UI) | `text-slate-400` on white/slate‑50 **fails AA** (2.45–2.56:1 vs 4.5:1 required) and is the single most‑used secondary‑text token in the system (`RefTag`, `DataTable` sub‑labels, `Trace.tsx`, grid footers); the worst single finding is `text-[9px] slate-300` on white in **`T09SignedSheet.tsx`'s printed/signed document footer** (1.48:1) — on a document meant to be client‑signed and retained as a record; `T04EmployeeMonth.tsx:233`'s day‑of‑week label renders at `text-[7px]` on desktop, below both WCAG legibility guidance and the design system's own 12px floor; the disabled/read‑only field background (`slate-100` + `slate-500` text, DS‑33 — the exact mechanism "closed statements read as closed at a glance" relies on) fails AA marginally (4.34:1) | QA should verify, before any accessibility sign‑off, whether the "recommended next step" (moving the secondary‑text token off slate‑400) was ever acted on; if not, every screen using `RefTag`/`DataTable` sub‑labels/`WhyThisNumber` trace unit labels is a contrast defect against the project's own WCAG 2.1 AA bar |
| `runbooks/02-device-dark-across-month-boundary.md` | A biometric device goes silent 5 days across a month boundary | D4 | **Read this first**: T‑12's "سحب الآن" button **records** a real pull attempt and derives the correct overlapping window but **does not retrieve a single punch** in this phase — `BioTimeApi` is a permanent stub (`skipped_no_credentials`/`failed`, "never a fake success"); the only real recovery path is obtaining the device's own export file and importing it via T‑5/`POST /imports`; the import window must overlap `[first silent day − 1, last silent day + 2]` because a month boundary may need two files; the natural‑key idempotency makes double‑importing overlapping windows safe by construction; manual fallback entry must be **from‑to**, never a bare total, and must never be tagged `آلي` | QA reproducing this runbook must confirm the pull button's *honest* failure messaging (never a false "success"), verify overlapping re‑imports don't duplicate punches, and check that manually‑entered gap‑fill days carry the correct `source_flag` |
| `runbooks/payroll-run-dies-at-400.md` | A payroll run for 456 contracts stops at contract 400 | D6 | Three distinct states, not one: `halted` (finished, reasoned, every computed slip kept), `failed` (the whole transaction rolled back, **no partial slips**), and a `running` row stuck with no exception (the guard does **not** protect a `running` row from a duplicate worker — the safe path is always a **new** run, never touching the stuck row). Seven halt reasons each have a real fix path (rule fork, tax brackets, SS pot, roster review, negative‑net decision, continuity fix, denominator correction) — **none is fixable by hand‑editing a slip**. Re‑run always inserts a **new** `payroll_run` row (`resumed_from_run_id` set only when the prior row was `failed`/`halted`); the failed/stuck row is retained as evidence forever | QA must specifically test: a genuine `failed` mid‑run (transaction rollback, zero partial slips survive); attempting to resume a `running` (not `failed`/`halted`) row (must be refused/ignored, a fresh run created instead); every one of the seven halt reasons resolving to its stated fix path and no other |
| `runbooks/wrong-parameter-after-300-payslips.md` | A wrong rule parameter is discovered after payslips have already been computed | D0, D6 | First judgment: **has it been disbursed?** Not yet ⇒ fork → edit → completeness (zero errors, current `version_hash`) → dry‑run (same hash) → activate (segregation of duties: activator ≠ author when a second staff account exists) → new payroll run → diff (filtered on `rule_set_change`) → done. Already disbursed ⇒ **فروقات only** — a typed `settlement_component` on P‑7, targeted period, A‑6 category, signed amount — because the payment run is `frozen` and immutable at the schema (`P5004`). No "edit the run" path exists in either branch | QA must verify the activation guardrails actually block activation on a stale `version_hash` or a same‑actor author/activator pair, and that a فروقات line posted against a closed period is refused (`409 PeriodClosed`) forcing the *next* open period instead |
| `runbooks/payment-file-transmitted.md` | A payment file has already reached the bank and an error is found | D6 | **Recall does not write فروقات.** It only: marks the file `recalled` (keeping `instruction_count`/`total` as evidence of what was sent), opens one `suspense_balance` per affected instruction, and flips each instruction to `موقف` in the same update (a `موقف` instruction inside a file is schema‑forbidden, so both must happen together). What happens to the money next — re‑pay this cycle (requires a **different** actor to release than the one who held it, `SameActor` 409 otherwise) or write a فروقات line — is a **separate, human** decision on P‑7/P‑10. The runbook itself flags a **known gap**: if the فروقات path is chosen without an explicit `release`, the `suspense_balance` row is never cleared and stays open on P‑10 indefinitely | QA should specifically test the documented gap: choose the فروقات‑without‑release path and confirm the suspense balance is indeed left open (not silently cleared) — and separately confirm the `SameActor` 409 on a same‑person hold+release attempt |
| `runbooks/reopen-closed-month.md` | Reopening a closed accounting period | D6 | Reopen does **not** unfreeze the payment run (`frozen` stays `frozen`, its lines stay `P5004`‑immutable forever); it supersedes **every** settlement of that month, bumps `reopened_count`, writes a `phase_7_correction_event` flag for billing to *notice* (never writes the correction itself — INV‑19), and starts a fresh run sequence on the now‑`reopened` period. **Known, documented defect in the runbook itself**: re‑assembling a settlement for the same person/period after a reopen **collides with the settlement's own uniqueness constraint** (`23505`) because `superseded_by_settlement_id` is never written by any code path — the runbook explicitly warns "do not rely on the service comment's sentence before checking with the development team," and names فروقات as the only currently‑safe correction path post‑reopen | This is a concrete, already‑documented defect QA should retest directly: reopen a month, attempt to re‑assemble the same person's settlement, and confirm whether the `23505` collision still reproduces or has since been fixed |

---

## 6. Cross‑cutting conventions QA must assert

All from `docs/phases/CONVENTIONS.md`.

| Rule | Statement | Pointer | Known deviation/gap to verify |
|---|---|---|---|
| Money representation | `NUMERIC(18,4)`; `settlement.net_payable NUMERIC(18,2)`; **no** `double precision`/`real`/`float` anywhere, enforced by a migration lint | §3 (line 57) | — |
| Hours representation | `INTEGER` seconds in the DB; `Hours` value type only at the edge | §3 (line 58) | — |
| Three time kinds | Validity time (`valid_from`/`valid_to` or `daterange`, `EXCLUDE USING gist`); decision time (rule‑set version snapshotted on the run); transaction time (`timestamptz` on append‑only tables) | §3 (line 59) | — |
| Business dates | All computed in `Asia/Amman`; DB session is UTC; conversion happens in **one** helper, never ad hoc | §3 (line 60) | PD‑53 found the pg driver itself building a JS `Date` at local midnight for DATE columns, silently shifting a day — the driver's own type parser is overridden as a second belt |
| No hard delete | Application role has no `DELETE` grant on business tables (INV‑10) | §3 (line 61) | — |
| Append‑only tables | `audit_event`, `exception_ledger_entry`, `resolution_trace`, `punch_event` — no `UPDATE`/`DELETE` grant | §3 (line 62) | `punch_event` gets a narrow **column‑level** UPDATE grant on six named columns only (PD‑107) — a deliberate, documented exception, not a violation |
| Activated rule sets immutable | INV‑15's trigger | §3 (line 63) | — |
| Partitioning at creation | `punch_event`, `resolution_trace`, `audit_event` — monthly | §3 (line 64) | — |
| `legal_entity_id` everywhere | Every scoped table, defaulting to the single seeded row | §3 (line 65) | PD‑248 records a **tree‑wide divergence, not changed**: `PUT /travel-matrix` and one queue‑support helper scope on the user's **home** entity rather than `data_scope`, invisible to today's tenancy probes because the seed never splits the two |
| Naming | `snake_case`; enum‑like columns are `TEXT` + `CHECK`, never a Postgres enum | §3 (line 66) | — |
| Migration numbering | `0PNN_<slug>.sql`, never edited once merged; a fix is a new migration in the same phase range | §3 (line 67) | — |
| Forbidden column names | `required_hours\|matloob\|target_hours\|mandatory_hours` outside the projection namespace (INV‑2) | §3 (line 68) | — |
| Idempotency‑Key | Every mutating endpoint accepts one; stored with the response hash, replay returns the same response | §4 (line 73) | PD‑97 found the error‑branch `release()` doing a `DELETE` the app role cannot perform, so **every** domain refusal under an `Idempotency-Key` was reaching the caller as a bare 500 with the real cause hidden |
| `trace_id` on money responses | Every money‑producing response carries one | §4 (line 74) | — |
| No write path to a projection | `required_hours`, `roster_hours`, `transition_days` are GET‑only | §4 (line 75) | — |
| No bulk change without preview | Paste returns a diff, batch approval returns exclusions, a flip returns المطلوب/pay delta | §4 (line 76) | — |
| Server‑side aggregates with row counts (INV‑9) | Every list/total response is `{rows, total_row_count, totals}` | §4 (line 77) | — |
| One error envelope | `{code, message_ar, message_en, details, trace_id}`; domain halts are 409 with both rule ids | §4 (line 78) | — |
| Data scope is a **mandatory** predicate | Applied in the repository layer for every operations/money query; a query without scope context throws in tests | §4 (line 79) | **The convention itself flags a live gap**: "As of 6 Sep 2026 this is a claim, not a fact — `WriteContext` carries no legal entity, `repository.ts:62` describes a `scoped()` call `writeAudited` never makes, and three attendance modules each wrote their own `scopedByLegalEntity`." Until closed, tenancy probes are the *only* thing enforcing this line — QA should run the tenancy‑probe pattern (a session in entity 2 against entity 1's id → 404) on every by‑id route, not assume the repository layer enforces it uniformly |
| Field visibility | Projection filtering server‑side; the UI reflects it, never implements it | §4 (line 80) | — |
| Audited reads | Any read of person‑identifying data emits `audit_event(action='read')` | §4 (line 81) | Whether this logs once per **request** or once per **row** is explicitly an undecided implementation choice per `docs/ops/capacity.md` §3 — QA should confirm which, since it changes both the audit promise's truth and disk growth by orders of magnitude |
| SSE for job progress/notifications | `/api/events` | §4 (line 82) | **Not what shipped in practice**: phase 3's T‑5 import console uses **polling** of `GET /imports/{id}/cleaning-report` every 2 s, "No `EventSource` in `app/src`" (`DECISIONS.md` PD‑292); phase 5's `POST /payroll/runs` is likewise "asynchronous in shape, synchronous in this phase" with progress read by **polling** `GET /payroll/runs/{id}` (PD‑376). QA test scripts that wait for an SSE event on these two flows will hang; they must poll instead |
| Invariant tests attempt the violation | Not merely absence — a constraint error, permission error, or halt; INV‑4/INV‑9 are explicitly detective and say so in the test name | §5 (line 86) | — |
| Golden numbers come from the corpus, never the implementation | A test asserting a number the implementer computed is not a test | §5 (line 88) | This is precisely the failure mode `DECISIONS.md`'s phase‑5 burn‑down (PD‑364…PD‑412) repeatedly found and fixed — several "golden" numbers in `spec.md`/`gate.md` were themselves wrong (E1's 599 vs. 599.3951, DD‑6's own worked example, GAS's premium‑denominator reading) and had to be re‑derived from the file before a spec could assert them |
| Tenancy probe on every by‑id route | A session in a second legal entity against the first entity's id must get 404 | §5 (line 91) | `asStaff()` alone cannot exercise this — `asStaffOf(legalEntityId)` is required (per the convention's own text, and per PD‑248 above) |
| A pin without a source is a defect waiting to happen | Every status code/operator/boundary/count a spec asserts must cite the PD, spec line, or fixture it comes from | §5 (line 92) | Numerous PDs in `DECISIONS.md` exist precisely because this rule was violated and later caught (PD‑129 mismatch corrected, PD‑311 tolerance flagged `unconfirmed`, PD‑367 599 vs 599.3951) |
| RTL/day‑axis | Day 1 is leftmost, days ascend rightwards, **inside** an otherwise-RTL page; applies to T‑1, T‑3, T‑4, T‑13, T‑14, R‑4, R‑5, R‑11 | phase specs' own screen tables (e.g. `phase-3…/README.md` line 73) | Explicitly one of the five claims phase 2's own gate walk could **not** verify by automation ("this repository has no browser automation" — `phase-2…/gate.md` §6, "What the walk could NOT settle") — a manual/visual check is still owed |
| Permission naming | `<module>.<entity>.<action>`, `is_sensitive` flags a reason‑mandatory action | `phase-0…/spec.md` §1.3 (128) | — |

---

## 7. Open questions, deferred items and risks the specs/gates admit

One row each, pointer and domain, **not resolved here**.

| Item | Statement | Pointer | Domain |
|---|---|---|---|
| DD‑3 | Qualifying‑day value per site — open; ships `any_basic_hours` | `DECISIONS.md` line 13 | D5/D6 |
| DD‑4 | Do allowances enter the OT base? — open, **never answered**; ships `false`, `unconfirmed` | `DECISIONS.md` line 14 | D6 |
| DD‑5 | Income‑tax brackets/exemptions — **not in the corpus**; statutory seed `unconfirmed`, halt‑into‑queue if empty | `DECISIONS.md` line 15 | D6 |
| DD‑6 | EOS formula / SSC‑enrolled share — open; both parameters `unconfirmed` | `DECISIONS.md` line 16 | D6 |
| DD‑7 | SS treatment of شفتات/مقطوع — inference only (`R6`) | `DECISIONS.md` line 17 | D6 |
| DD‑8 | Billing default when a contract is silent on Friday/PH — open | `DECISIONS.md` line 18 | D9 |
| DD‑9 | Mid‑cycle rate‑change convention — open; ships old‑rate‑on‑effective‑day | `DECISIONS.md` line 19 | D1/D6 |
| DD‑10 | Cash rounding / allowance cap / invoice numbering‑tax‑currency — open, several sub‑questions | `DECISIONS.md` line 20 | D6/D9 |
| DD‑11 | Portal language for foreign client reps — open | `DECISIONS.md` line 21 | D8 |
| DD‑12 | Migration depth / parallel‑run duration — open | `DECISIONS.md` line 22 | D11 |
| DD‑13 | Record‑retention duration (س35) — **deferred**; ships indefinite | `DECISIONS.md` line 23 | DX |
| DD‑14 | General‑allowance denominator — **not evidenced**; corpus‑cell test `144` is `xfail` pending confirmation | `DECISIONS.md` line 24 | D6 |
| DD‑15 | Leave‑tier accrual window — open | `DECISIONS.md` line 25 | D6 |
| DD‑16 | Rounding granularity — open | `DECISIONS.md` line 26 | D4 |
| DD‑17 | Midnight/PH `bucket_source` default — open | `DECISIONS.md` line 27 | D5 |
| DD‑18 | Invoice correction policy per contract — open | `DECISIONS.md` line 28 | D9 |
| Left‑questions.md pointer | "The single question about statements the customer produces today that were not in the 13 files" — gates phase 8's report templates only | `DECISIONS.md` line 30 (pointer only, file not in this lane's scope) | D10 |
| س6 | Flip cut‑over semantics — phase 2 ships `split_at_handover` with the moment shown before confirm | `DECISIONS.md` line 32; `phase-2…/spec.md` §2.3 | D3 |
| س7 | Special periods for patterns other than 12h/8h — only the two confirmed ratios (0.75) are seeded; every other pattern's window is tagged `unconfirmed` | `DECISIONS.md` line 32; `phase-2…/spec.md` §1.4 (119–122) | D3 |
| س31 | Companies (multi‑entity) — deferred, dimension reserved (`legal_entity`) | `DECISIONS.md` line 32 | D0 |
| س48 | The three parallel‑statement families — handled as a **reconciliation tool** (K1–K3 classifier), not adjudicated | `phase-7…/spec.md` §2.13 (364–375); `gate.md` §6 item 9 | D9 |
| س56/س57/س61/س64 | AMCO invoice basis (signed vs. computed total) and the SV substitution rate — both `unconfirmed`; migration baselines explicitly "do not assume the file's truth" | `phase-7…/gate.md` §6 items 8; `docs/ops/attendance-evidence-ladder.md` §"النتيجة التشغيلية" item 2 | D9/D4 |
| Q‑P2‑1 | `PUT /assignments` on a date equal to the standing segment's own `valid_from` — 409 rather than a split; left open because the owner may prefer replace‑in‑place | `DECISIONS.md` PD‑90 (line 197) | D3 |
| Q‑P4‑2 | Which rule‑set window a mid‑month activation resolves for earlier dates — **resolved during the build** by PD‑351, found live during the phase‑4 close‑out walk | `phase-4…/gate.md` §3a item 8; `DECISIONS.md` PD‑351 | D0/D5/D6 |
| Carried forward, phase 2 | STATUS.md items 21–26, survivors of a 12‑finding adversarial audit alongside the P2‑T15 walk (6 confirmed, 6 refuted) — **not read in this lane; pointer only** | `phase-2…/gate.md` §6, "Audit alongside the walk" | D3 |
| Carried forward, phase 2/3 | Items 22, 30, 40, 44 named explicitly inside `DECISIONS.md`'s own PD entries (drift risk of a fourth roster‑precedence copy; the out‑of‑roster staleness bug; the seed's one‑month roster coverage gap; the pre‑correction perf baseline being invalid) | `DECISIONS.md` PD‑103, PD‑117, line 108 ("carried‑forward 40, closed"), `phase-2…/gate.md` §4 ("carried‑forward item 44") | D3/D4 |
| Deferred to a later phase | `AbsenceSource`/`ApprovalReopenSource` interfaces ship as no‑ops in phase 2, filled by phases 3/5/6 | `phase-2…/spec.md` §8 deviation rows | D3/D6/D7 |
| Deferred to a later phase | The FILO importer's **production upload wiring** (as opposed to its falsifier‑first reader) is explicitly deferred past what this lane's DECISIONS.md coverage names as "P3‑T34" | `DECISIONS.md` PD‑340/341 | D4 |
| Deferred to a later phase | The roster‑mismatch **detector** (as opposed to the read‑only comparison GETs) ships as a job surface with no scheduler and no HTTP route this phase | `DECISIONS.md` PD‑312, PD‑337 | D4 |
| Deferred to a later phase | RP‑3/RP‑4 (exceptions ledger, audit explorer) report‑side rendering; PDF rendering of every document (T‑9, invoices, statements) — phase 8 | `phase-3…/spec.md` §8; `phase-7…/spec.md` §8 | D9/D10 |
| Not client‑reviewed | The **entire billing/profitability/contracts/quotations area** — the client has reviewed the cost side only | `phase-7…/README.md` (line 3); `gate.md` §6 (14‑item client‑review checklist) | D9 |
| Not client‑reviewed | Golden Triangle logistics module — out of scope entirely; `invoice_line.service_ref` and `non_labor_kind` are deliberately left extensible so nothing here precludes it | `phase-7…/README.md` §"Out" (line 41); `README.md` (project‑wide) line 29 | D9 |
| Known limitation | `created_by`/`activated_by`/`proposed_by` are untyped `TEXT` accepting a real `user_account.id` **or** one of two reserved literal actors, `'seed'`/`'system'` — a deliberate widening of attribution to let migrations/seeds write rule sets before any account exists | `DECISIONS.md` PD‑28 (line 65) | D0 |
| Known limitation | `person_month_deduction`'s three writers (SS/tax/advance/EOS services, the run, and a version without the primary slip) rely on one `ON CONFLICT` rule to avoid a double deduction; the ledger is INV‑20's *entire* mechanism | `DECISIONS.md` PD‑388 (line 687) | D6 |
| Known limitation | Data‑scope enforcement is "a claim, not a fact" as of the convention's own text (see §6 table above) — repeated here because it is the single broadest QA risk this lane found | `CONVENTIONS.md` §4 (line 79) | DX |
| Known limitation | The `audit_event` per‑request‑vs‑per‑row logging granularity is undecided, which is simultaneously a capacity question and a security/audit‑completeness question | `docs/ops/capacity.md` §3; `docs/ops/threat-model.md` §9 | DX |
| Known limitation | Accessibility contrast failures named in `a11y-tokens.md` are **reported only, not fixed**, and the report itself says so on its first line | `docs/ops/a11y-tokens.md` line 4 | DX |
| Known limitation | `reopen-closed-month.md`'s own §4 documents a live settlement‑reassembly collision after a reopen (`23505`) that its author explicitly could not confirm was fixed — "do not rely on the service comment's sentence … before checking with the development team" | `docs/ops/runbooks/reopen-closed-month.md` §4 | D6 |
