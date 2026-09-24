# Phase 2 — build specification

Types and naming follow `../CONVENTIONS.md` §3–§4: durations are **integer seconds** in the DB (the PRD writes `hours`; the domain exposes `Hours`), validity ranges are half-open `[valid_from, valid_to)` with `valid_to NULL` = open-ended, every scoped table carries `legal_entity_id`. Everything marked `PLAN:` is an addition to the PRD text with its reason. PRD comments are kept verbatim because they are the design rationale.

## 1. Domain model

### 1.1 Shift types and cycles (PRD §3.2.3)

```
shift_type(id, legal_entity_id, site_id NULL, code, name_ar,
           window_start time, window_end time, crosses_midnight bool,
           nominal_seconds int, handover_moment time NULL,
           retired_at NULL, UNIQUE (legal_entity_id, site_id, code))
    -- FR-ROS-3a. Phosphate morning 06:00–18:00 handover 12:00 ⇒ boundary split 6+6.
    --            Phosphate evening 18:00–06:00 handover 18:00 (edge) ⇒ whole transfer.
    --            A site declaring 10:00 generates 4+8 with no code change.
    -- PLAN: site_id NULL = catalog entry usable by every site (FR-ROS-1 "maximally configurable").
    --       handover_moment NULL = whole transfer always (an 8-hour office day has no handover).

cycle_definition(id, legal_entity_id, scope_site_id, scope_department_id NULL, code, name_ar,
                 cycle_length_days int, boundary_day int,
                 shift_sequence jsonb,     -- [{shift_type_id, days}], fixed or flipping
                 flipping bool,
                 transition_day_rule)      -- FR-ROS-6b: double_shift | enforced_rest | split_at_handover (default)
    transition_day_rule ∈ {double_shift, enforced_rest, split_at_handover}
    -- PLAN: the PRD's `scope_id` is split into site + optional department (BR-14 identity needs both).
    -- PD-503 (Q-28): scope_department_id NULL = SITE-WIDE («كل أقسام الموقع»), always a stated
    --       choice — the create/update body must carry the key; a department must be of the site;
    --       the scope is fixed once live patterns were generated; generated patterns inherit it.
    --       `flipping` = the sequence alternates shift types cycle by cycle (A3/A4/B3/B4);
    --       `shift_sequence` holds the base cycle; the generator derives the flipped cycle.
```

### 1.2 Patterns and pattern days

```
roster_pattern(id, legal_entity_id, scope_site_id, scope_department_id NULL, code, name_ar,
               period_kind,               -- monthly_slice | date_range | yearly_plan
               period_start date, period_end date,
               generated_from_cycle_id NULL, generator_version int NULL,
               authored bool GENERATED AS (generated_from_cycle_id IS NULL),
               person_id NULL,            -- PLAN: a personal pattern («KK/ناجح», «F/طاعي», B4)
               dedup_of_pattern_id NULL,  -- PLAN: FR-ROS-9 — set by the finder, never auto-merged
               UNIQUE (legal_entity_id, scope_site_id, scope_department_id, code, period_start))
    -- BR-14: pattern identity = (name, site/department, month). Cross-file joins on a
    -- bare pattern name are invalid: M = 200 h at GAS but 168 h at Cementra/Maint (B1);
    -- KK = 31d/248h in May and 26d/208h in July at the SAME site (B2).
    -- PD-503: scope_department_id NULL = SITE-WIDE. A department pattern serves that
    -- department only; a site-wide one every department of its site (R-5, R-6, R-9,
    -- `GET /patterns?department=`). The pattern's department is its SCOPE, never the
    -- worker's — the worker's is the segment's/contract's `department_id`.

pattern_day(roster_pattern_id, date, day_kind, seconds int NOT NULL,
            shift_type_id NULL, boundary_split bool DEFAULT false,
            PRIMARY KEY (roster_pattern_id, date))
    day_kind ∈ {work, rest, public_holiday}
    -- A public_holiday day CARRIES ITS HOURS (the hours the pattern would have
    -- demanded). Those hours are excluded from المطلوب (§5.2.3) but INCLUDED in
    -- `roster_hours` for BR-6a (§5.5.2). The two are DIFFERENT QUANTITIES and v1.0
    -- used one word for both — the defect corrected in v1.1. See PRD-INV-22.
    -- PLAN: `boundary_split` marks a generated half-day so R-4 can show it and so the
    --       generator's closure test can count "58/58 boundary Sundays" from data.
    --       A yearly_plan pattern holds all 403 pattern_day rows; a monthly_slice pattern
    --       is generated from it and holds one month. Both are patterns (BR-14 identity).
```

### 1.3 Assignments, transition days, flips

```
pattern_assignment(id, legal_entity_id, person_id, employment_contract_id, department_id,
                   roster_pattern_id, valid_from date, valid_to date NULL, reason,
                   flip_event_id NULL, created_by, created_at,
                   EXCLUDE USING gist (employment_contract_id WITH =,
                                       daterange(valid_from, valid_to, '[)') WITH &&))
    -- FR-ROS-3c: a DATED SEGMENT, never a (employee, month) field. This is the only
    -- model in which a mid-month flip for ONE employee is representable.
    -- PLAN (third meeting §3.1): valid_to NULL = "يضل ماشي عليه لحد ما أجي أغيّره" (open-ended;
    --       daterange(valid_from, NULL) is unbounded above, so the EXCLUDE still holds);
    --       department_id = the assignment is per department — the same person in two
    --       departments has two contracts, two segments, two rosters, two computations.
    --       The segment's department must equal the contract's department (CHECK via trigger).
    -- PD-503 (0311): the same trigger refuses a pattern of another site, and a department
    --       pattern of another department; a site-wide pattern fits every department of its site.

transition_day_override(id, legal_entity_id, employment_contract_id, date,
                        seconds int NOT NULL, day_kind, rule_applied,
                        outgoing_pattern_id, incoming_pattern_id,
                        outgoing_seconds int, incoming_seconds int,       -- PLAN: the 6 + 6, shown on R-11
                        flip_event_id NOT NULL,
                        UNIQUE (employment_contract_id, date),
                        CHECK (outgoing_seconds + incoming_seconds = seconds))
    -- v1.1, FR-ROS-6b. WITHOUT THIS THE TRANSITION DAY IS UNREPRESENTABLE: the
    -- EXCLUDE constraint above gives the date to exactly ONE segment, and §5.2.3
    -- reads pattern_day from that one segment — so a split_at_handover day (6 outgoing
    -- + 6 incoming) silently loses the outgoing 6 h from المطلوب at every flip, and a
    -- double_shift day (18 h) belongs to no pattern at all. §5.2.3 reads this table
    -- FIRST and falls back to the segment. Written by the flip, never by hand.
    -- PLAN: no INSERT/UPDATE grant for the application role outside the flip service's
    --       SECURITY DEFINER function; the API has no endpoint that writes it.

flip_event(id, legal_entity_id, actor_id, authorised_role, decided_at, effective_from date,
           scope_kind, scope_ref,                    -- site | department | person(contract)
           new_pattern_id, transition_day_rule_applied, reason,
           cutover_moment time NULL,                 -- PLAN: third meeting §5.6 — the moment shown before confirm
           preview_report jsonb,                     -- PLAN: what the actor saw when confirming
           affected_contract_ids uuid[],             -- PLAN
           compensation_allowance_rule_id NULL)      -- FR-ROS-6a; NULL = off (FR-PAY-14 default)
    scope_kind ∈ {site, department, contract}
```

### 1.4 Special periods (PD-9), holidays, client declaration

```
special_period_adjustment(id, legal_entity_id, scope_kind, scope_ref,
                          valid_from date, valid_to date,          -- PLAN: a dated WINDOW, not a month
                          roster_pattern_id NULL,                 -- NULL = every pattern in scope
                          -- PD-505: scope_kind 'department' matches the WORKER's department
                          -- (the contract's), never the pattern's scope_department_id
                          adjust_kind,            -- explicit_hours | ratio
                          adjust_value NUMERIC(10,4),  -- e.g. 0.75 (Ramadan default, NOT a rule)
                          billing_adjust_kind NULL, billing_adjust_value NULL,   -- PLAN: optional billing-face override
                          name_ar, reason, created_by,
                          EXCLUDE USING gist (scope_ref WITH =, COALESCE(roster_pattern_id, '00000000-…') WITH =,
                                              daterange(valid_from, valid_to, '[]') WITH &&))
    -- FR-ROS-5a: two independent faces. The payroll face is (adjust_kind, adjust_value).
    -- The billing face is resolved per commercial contract: commercial_contract.special_month_billing_face
    -- ∈ {accept_adjustment, bill_original} (phase 1 column, FR-ROS-5a(c)); the optional
    -- billing_* pair on the row overrides it for one window. The gap between the faces posts
    -- as its own profitability line in phase 7 (FR-ROS-5a(d)).
    -- PLAN (third meeting §3.2): "رمضان بيبلّش عندي في منتصف شهر وبينتهي في منتصف الذي يليه" —
    --       a calendar month may hold two regimes; المطلوب is derived DAY BY DAY from the
    --       window in force on that day. س7 residue: 12 → 9 and 8 → 6 are the only confirmed
    --       mappings (ratio 0.75); the seed tags other patterns' windows `unconfirmed`.

holiday_calendar(id, legal_entity_id, year, UNIQUE (legal_entity_id, year))
holiday(id, calendar_id, date, name_ar, block_id NULL, length_days int,
        UNIQUE (calendar_id, date))                             -- BR-22: data, not a rule
client_holiday_recognition(commercial_contract_id, holiday_id, recognised bool, billing_treatment,
                           PRIMARY KEY (commercial_contract_id, holiday_id))
    billing_treatment ∈ {as_worked, as_holiday, not_billed}
    -- FR-FRI-11: every holiday on two levels — internal payroll effect (binding) and per-client
    -- billing recognition (contract option). PLAN: a holiday with no recognition row for a
    -- contract resolves through the `billing_recognition` rule kind (phase 7, DD-8 default).

client_roster_declaration(id, legal_entity_id, commercial_contract_id, department_id, period,
                          declared_shift_code, duty_string NULL,   -- "12*2", "6*1"
                          declared_headcount int, raw_source jsonb,
                          mapped_pattern_id NULL,                  -- PLAN: FR-ROS-8 translation result
                          import_batch_ref NULL, imported_at, imported_by)
    -- BR-24. Maint's client declares 24/39 on 12×2 while payroll computes monthly 8h+OT.
    -- Both are correct: coverage commitment vs employment agreement. The gap is the margin.
```

### 1.5 The projections — no table, no write path (`PRD-INV-2`)

**`required_hours` (المطلوب) appears in no table.** It is a computed projection (§5.2.3). Enforcement is **three mechanisms, not one** (PRD §3.2.3 v1.1):

1. **No write path exists.** There is no `PUT`/`POST` on `/api/required-hours` and no service method that accepts it as an argument; the projection is refreshed only by its own refresh function. This is the load-bearing control.
2. **The refresh runs inside the payroll run's transaction** (phase 5), not asynchronously beside it. §7.1's < 2 s budget is for the *interactive* preview; a payroll run recomputes from `pattern_assignment` + `transition_day_override` within its own snapshot. A stale stored المطلوب can therefore never reach money.
3. **CI check** rejecting any column matching `required_hours|matloob|target_hours|mandatory_hours` outside the projection namespace — plus a review checklist item, since no pattern list is complete.

```
-- PLAN: the materialisation lives in the projection namespace and is the ONLY place the words
--       may appear (migration file 0201_rostering_projections.sql; code under
--       api/src/operations/rostering/projections/). It is a cache of a pure function, never a source.
rostering_projection(employment_contract_id, person_id, department_id, period char(7),
                     face,                                   -- payroll | billing
                     required_seconds int, roster_seconds int,
                     employed_days int,
                     breakdown jsonb,                        -- per date: {source: override|segment|none, pattern, kind, seconds, special: {...}}
                     inputs_hash text, computed_at timestamptz,
                     PRIMARY KEY (employment_contract_id, period, face))
    -- Written ONLY by refresh_rostering_projection(tx, scope) — a function that REQUIRES a
    -- transaction handle. No API endpoint, no service method and no repository method inserts,
    -- updates or deletes here except that function. DELETE is revoked (INV-10); rows are replaced.
```

⚠ **One stored required-hours number survives by design:** `all_or_prorate.threshold_hours` in `rule.parameters` (PRD §4.3). It is a *contractual threshold*, not a derived roster figure, and it is validated against the computed المطلوب at dry-run time with a warning on divergence — this phase adds that warning to the phase-0 dry run.

## 2. Behaviour

### 2.1 The generalized cycle generator (`FR-ROS-3a`, PRD §5.2.1)

A cycle is `(length, boundary_day, sequence of shift types across cycles: fixed or flipping)`. Each shift type carries a **time window** and a **handover moment**.

```
generate_boundary_day(outgoing_shift, incoming_shift, handover):
    w := incoming_shift.window                       # e.g. 06:00–18:00
    if handover strictly inside w:
        outgoing_seconds := handover − w.start       # proportional split
        incoming_seconds := w.end − handover
    else:                                            # handover on the window edge
        transfer the shift whole
```

| Shift | Window | Handover | Result |
|---|---|---|---|
| Morning | 06:00–18:00 | 12:00 — *inside* | **6 + 6** |
| Evening | 18:00–06:00 | 18:00 — *on the edge* | whole transfer, no split |
| Hypothetical site | 06:00–18:00 | 10:00 | 4 + 8, **no code change** |

**Arithmetic closure, from the 403-day plan** (case `B3`): morning block = `6 + (6 × 12) + 6 = 84 h` over 8 calendar days = `7 × 12`; evening block = `7 × 12 = 84 h` over 7 days. Then A1 = 84 × 2 = **168**, B1 = 48+6+6+72+6+6+60 = **204**, A2 = **168**, B2 = **204** for July 2026. Holds on 58/58 boundary Sundays for fixed-morning A1/B1 and 0/58 for fixed-evening A2/B2; flipping A3/A4/B3/B4 carry it exactly in their morning cycles (A3 30, A4 28, B3 29, B4 29 six-hour Sundays across the 403 days — `analysis/excel-07-analysis.md` §3.2).

**The 6-hour day is a property of the morning block boundary, not of the pattern.** It is *generated*, never stored as a rule — a site that changes its handover time needs a configuration change, not a data migration.

Generation, concretely:

```
generate(cycle, from_date, to_date, crew_offset) -> pattern_day[]:
    for each date in [from_date, to_date]:
        slot := sequence position for (date, crew_offset, flipping)      # which shift, or rest
        if slot is rest: emit (date, rest, 0)
        else if date is a block boundary (the boundary_day of the cycle):
            (out_s, in_s) := generate_boundary_day(previous_block_shift, slot.shift, slot.shift.handover_moment)
            emit (date, work, out_s + in_s, boundary_split = out_s > 0 and in_s > 0)
        else: emit (date, work, slot.shift.nominal_seconds)
    apply holiday_calendar: a date that is a holiday becomes (date, public_holiday, the same seconds)  # carries its hours
    -- crew_offset: the B crew is the A crew shifted by half a cycle (mirrored halves)
```

- `generator_version` is stamped on every generated pattern; regenerating an unchanged cycle with the same version is a no-op (idempotent; the pattern rows are compared, not replaced).
- A **yearly plan** = one `roster_pattern(period_kind = yearly_plan)` over the whole range (403 days for Phosphate 2026); **monthly slices** are `roster_pattern(period_kind = monthly_slice, generated_from_cycle_id)` cut from it; both are patterns with `BR-14` identity, so "A1 in July" and "A1 in October" are different rows with different المطلوب.
- Applies to any shift length (8/10/12/16 — Golden's S1/S2 16-hour guard shifts are real, `B9`) and any cycle length (7×7, 4×4, 4×3×4, 12×2, 6×1, 5×2, mirrored pairs GAS1/GAS2, 12h×27d dailies).

### 2.2 Assignment as dated segments (`FR-ROS-3c`, PRD §5.2.2)

An employee's month = **the sum of his assignment segments**. Segments are non-overlapping per contract (`PRD-INV-3`); the `EXCLUDE` constraint is the enforcement and the API translates its error into `409 AssignmentOverlap` naming the conflicting segment. A segment is open-ended unless closed; closing a segment sets `valid_to` (exclusive) and never deletes it. `PUT /assignments` with a date inside an existing segment **splits** it (R-5's "drag to split"): the existing segment's `valid_to` becomes the split date and a new segment opens — one transaction, one `audit_event` per row.

Month-boundary re-assignment (`B5`, GAS1 → GAS2 between months) is two segments meeting at the 1st. Personal patterns (`B4`) are patterns with `person_id` set and the same identity rules.

### 2.3 Flip (`FR-ROS-6`, `6a`, `6b`, PRD §5.2.2 — verbatim in behaviour, with the cut-over made visible)

```
flip(scope, from_date, new_pattern, rule, actor, reason):
    require actor has role = flip authority          # project_manager by default — a CONFIGURED role, not hard-coded
    require from_date ≥ today                        # forward-only from the edit day (Asia/Amman)
    preview := for each contract in scope with a segment covering from_date:
        outgoing := that segment's pattern; incoming := new_pattern
        transition := resolve(rule or cycle default):
            double_shift      -> seconds = outgoing day + incoming day (18 h); day_kind = work; raises the >16 h alert (FR-ATT-9, phase 3) — does not block
            enforced_rest     -> seconds = 0; day_kind = rest
            split_at_handover -> per generate_boundary_day(outgoing shift, incoming shift, incoming handover)  [default]
        cutover_moment := the incoming shift's handover_moment (split) | 00:00 (enforced_rest, double_shift)
        Δrequired, Δroster := projections recomputed in a SAVEPOINT for every touched (contract, month), then rolled back
        reopen_days := ApprovalReopenSource.touched_approved_days(contract, from_date …)   # phases 3 & 6 fill this; empty now
        pay_delta := PayImpactEvaluator.indicative(contract, months, before, after)         # phase 0 DryRunEvaluator; exact in phase 5
    return preview                                    # R-6 shows ALL of it before the confirm button is enabled
confirm(preview_id, actor):
    in one transaction:
        close the current assignment segment at from_date (exclusive)
        open a new segment from from_date on new_pattern
        WRITE transition_day_override(contract, from_date, seconds, kind, rule, outgoing, incoming, out_s, in_s, flip_event)
        refresh_rostering_projection(tx, affected contracts × months)
        record flip_event(actor, role, reason, effective_from, scope, rule_applied, cutover_moment, preview_report, affected)
        every TOUCHED APPROVED DAY re-enters approval at its first station   # ApprovalReopenSource.reopen(...) — phase 6 implements; no-op now
        if flip_event.compensation_allowance_rule_id is set:                  # FR-PAY-14, off by default
            grant the configured allowance to the affected population         # phase 5 implements the grant; the hook exists
```

The transition day is **stored as a fact** (`transition_day_override`), read **first** by both projections, and never edited by hand. The cut-over shown before confirm answers س6 for the customer's example (6+1 → 12+2 mid-month): the first week computes on the first pattern, the second on the second, and the swapped rest day is shown explicitly as the row R-11 will hold.

### 2.4 المطلوب — computed, never stored (`FR-ROS-3b`, `BR-4`, PRD §5.2.3)

**Two quantities, two names, never interchanged (`PRD-INV-22`).**

| Quantity | Public holidays | Consumed by |
|---|---|---|
| **`required_hours`** (المطلوب) | **excluded** — a PH day demands nothing of the employee | attendance completion, `shifts` pay model, absence, `all_or_prorate` |
| **`roster_hours`** | **included at the day's pattern hours** | `BR-6a`'s gap (§5.5.2) |

```
required_hours(person, contract, period, face = payroll):     # المطلوب — PH-EXCLUSIVE
    total := 0
    for each date in period ∩ [contract.effective_from, contract.effective_to):
        ovr := transition_day_override(contract, date)          # v1.1 — read FIRST
        if ovr is not null:
            total += apply_special_period(ovr.seconds, date, ovr, face)
            continue
        seg := pattern_assignment covering (contract, date)     # dated segment, half-open
        if seg is null: continue
        day := pattern_day(seg.pattern, date)
        if day.kind = public_holiday: continue                  # PH days leave المطلوب
        if day.kind = rest:           continue
        h := day.seconds
        h := apply_special_period(h, date, seg.pattern, face)   # the window in force ON THAT DAY (third meeting §3.2)
        total += h
    total −= ph_adjacent_absence_reduction(person, period)       # FR-ROS-4 / case E10 — AbsenceSource; 0 until phase 3 data exists
    return total                                                 # 168 → 160 around the Eid block, so holiday absentees never look short

roster_hours(person, contract, period):                        # PH-INCLUSIVE — for BR-6a only
    same walk, but a public_holiday day contributes day.seconds instead of being skipped,
    and ph_adjacent_absence_reduction is NOT applied (it is an attendance-completion
    concession, not a change in what the pattern demanded).
    Restricted to the days the contract was actually live in the period — `employed_days` (§5.5.2).

apply_special_period(seconds, date, pattern, face):
    w := special_period_adjustment in force on `date` for (scope, pattern)   # EXCLUDE guarantees at most one
    if w is null: return seconds
    (kind, value) := face = payroll ? (w.adjust_kind, w.adjust_value)
                   : w.billing_* ?? (contract.special_month_billing_face = bill_original ? none : (w.adjust_kind, w.adjust_value))
    return kind = ratio ? seconds × value : value × 3600
```

- Exposed as the materialisation of §1.5, refreshed on any plan, assignment, transition-override, holiday, or special-period change (a Postgres trigger enqueues `refresh` for the affected contracts × months; the interactive path awaits it), and **recomputed inside the payroll run's own transaction** (phase 5 calls `refresh_rostering_projection(tx, …)` before reading).
- `breakdown` per date is what R-7 renders: `{date, source: override|segment|none, pattern_code, day_kind, seconds, special_period?: {name, kind, value, face}}` — the trace of المطلوب.
- The domain types `RequiredHours` and `RosterHours` are **distinct branded types** on `Hours`; `lint:money` gains a rule that forbids assigning one to the other (`PRD-INV-22`).
- The **billing face** uses `face = billing`, which may differ (`FR-ROS-5a`).

### 2.5 Special periods (`FR-ROS-5a`, `BR-17`, PRD §5.2.4 — as windows)

- **Any period** can carry an adjustment, not only Ramadan; a window may start and end mid-month and cross a month boundary.
- Per pattern (or every pattern in scope), as an **explicit hours value or a ratio**, and it may **increase as well as decrease**.
- The `×0.75` that reproduces both observed reductions (8 → 6, 12 → 9, therefore 10 → 7.5) is a **suggested Ramadan default, not a rule** — offered and freely overwritten (R-8 pre-fills it; the row records what was chosen).
- **Payroll face** (the employee is credited: reduced hours count as a full day — phase 5's pay models read `pattern_day` through the projection) and **billing face** (a client may refuse the reduction: «لا دخل لي، أنا أحاسبكم على العشر ساعات»).
- **The gap between the two faces posts as its own line in the profitability report** (phase 7); this phase exposes both faces on `GET /required-hours?face=`.
- No formula language is introduced (`§9.4` layer 3).

### 2.6 Holidays (`BR-22`, `FR-FRI-11`, `B7`)

A holiday is a calendar entry per legal entity and year, with a block id and length (the 4-day Eid blocks). The internal payroll effect is binding (`pattern_day.day_kind = public_holiday` on generation and on holiday change → regeneration of the affected slices' day kinds only, never their seconds); the per-client billing recognition is a contract option. `B7` (Golden treats Eid as plain rest, Maint/Cementra mark PH) is **two recognition conventions on one calendar**, not two calendars — the migration hazard is that a site's historical files disagree with the calendar, which is a phase-8 flag, not a rule.

### 2.7 Client roster translation and variance (`FR-ROS-8`, `BR-24`, `FR-ROS-9`, PRD §5.2.5)

The client's plan (D/N/OFF codes, duty strings `"12*2"` / `"6*1"`) is imported per (contract, department, period) and **mapped** to internal patterns. This is a **mapping with an intentional gap, not a reconciliation**: Maint's client declares 24 of 39 workers on 12×2 while payroll computes all of them as monthly 8h + 1.25 OT, and both are correct — a coverage commitment and an employment agreement. The variance per department and period is `declared_heads`, `employed_heads` (contracts with a segment in the period), `declared_seconds` (heads × duty × days) and `roster_seconds` (Σ projections); the **priced** column and the coverage-commitment report are phase 7 (`B-4`, third meeting §4.5).

**Deduplication finder** (`FR-ROS-9`): two patterns in the same scope and period whose `pattern_day` rows are identical cell for cell (M ≡ MHD4, MHD1 ≡ MHD12) are listed on R-3 with a *mark as duplicate of* action that sets `dedup_of_pattern_id`. Nothing is merged automatically; assignments are not rewritten.

## 3. Rules engine touch points

| Kind | Implemented here | Parameters and defaults (PRD §4.3) | Completeness assertions |
|---|---|---|---|
| `transition_day` | **yes** | `double_shift` · `enforced_rest` · `split_at_handover` (default) — all three write a `transition_day_override` | every cohort with a cycle resolves exactly one rule; the flip's per-event choice overrides the resolved default and records it |
| `holiday_allowance`, `rest_proration`, `qualifying_day` | no (phase 5) | — | the check already passes vacuously from phase 0's registry; this phase adds `roster_hours` to the dry run's inputs so phase 5's templates can read it |
| `all_or_prorate` (a `pay_model` variant, phase 5) | no | `threshold_hours` — the one stored required-hours number | **this phase adds the dry-run warning**: `threshold_hours` diverging from the computed المطلوب for any subject in the population is reported as `warning threshold_diverges` with both numbers |

Special-period values, holiday recognition and the flip authority role are **data and configuration, not rules** (PRD §5.2.4: "no formula language is introduced here").

## 4. API

Envelope, idempotency, trace ids, pagination as `CONVENTIONS.md` §4. All under `/api`. From PRD §12.1 (Rostering block) plus the CRUD the screens need.

| Method & path | Body → response | Notes |
|---|---|---|
| `GET/POST/PUT /shift-types[/{id}]` · `POST …/retire` | shift type | window/handover validated (handover inside or on the edge of the window) |
| `GET/POST/PUT /cycles[/{id}]` | cycle definition | sequence validated against shift types; `transition_day_rule` |
| **`POST /cycles/{id}/generate`** | `{from, to, period_kind: yearly_plan \| monthly_slice, crew_offsets?}` → patterns + **boundary-day splits** | idempotent per `(cycle, range, generator_version)`; returns the `pattern_day` summary per month (المطلوب preview per pattern) |
| `POST /patterns/{id}/slices` | `{months[]}` → monthly slices from a yearly plan | |
| **`GET /patterns?site=&department=&period=`** | list with `authored`, `generated_from`, `dedup_of`, per-period totals | `BR-14`: `period` is mandatory in the query; `department` = the department's own patterns **and** its site's site-wide ones (PD-503) |
| `GET/POST/PUT /patterns[/{id}]` · `GET /patterns/{id}/days?from=&to=` · `PUT /patterns/{id}/days` (authored only) | | a generated pattern's days are read-only (409 `GeneratedPattern`) |
| `GET /patterns/duplicates?site=&period=` · `POST /patterns/{id}/mark-duplicate-of/{other}` | | `FR-ROS-9` |
| **`PUT /assignments`** | `{contract_id, department_id, pattern_id, valid_from, valid_to?, reason}` → segment(s) | **dated segment; overlap rejected** with `409 AssignmentOverlap {conflicting_segment}`; a date inside an existing segment splits it and returns both |
| `GET /assignments?contract=&person=&department=&period=` · `POST /assignments/{id}/close` | | never deletes |
| **`POST /flips?preview=true`** | `{scope_kind, scope_ref, effective_from, new_pattern_id, transition_day_rule?, reason}` → `preview` (§2.3) | **returns المطلوب + pay delta**, the cut-over moment, the transition day per contract, the re-open list; nothing is written; `preview_id` valid for 30 min |
| **`POST /flips`** | `{preview_id, reason}` → `flip_event` | 409 if the preview is stale (inputs hash changed) or backdated; permission `rostering.flip.confirm` (sensitive, audited) |
| `GET /flips?scope=&period=` · `GET /flips/{id}` | | |
| **`GET /required-hours?person=&contract=&period=&face=`** | `{contract, period, face, required: Hours, employed_days, breakdown[]}` | **PROJECTION — read-only, no PUT exists** |
| **`GET /roster-hours?person=&contract=&period=`** | `{contract, period, roster: Hours, employed_days, breakdown[]}` | **v1.1 — PH-inclusive, ALSO read-only** |
| **`GET /transition-days?contract=&department=&period=`** | override rows | **v1.1 — generated, read-only** |
| `GET/POST/PUT /special-periods[/{id}]` | window (§1.4) | 409 on overlapping windows for the same scope + pattern |
| `GET /holiday-calendars?year=` · `POST /holiday-calendars` · `GET/POST/PUT /holidays[/{id}]` · `PUT /holidays/{id}/recognition` | | recognition is a `{contract_id, recognised, billing_treatment}[]` |
| `POST /client-roster-declarations/import` (multipart) · `GET /client-roster-declarations?contract=&department=&period=` · `PUT /client-roster-declarations/{id}/mapping` | | import returns the parsed rows **and the unmapped codes** before anything is written (the preview-before-bulk law); a second call with `confirm=true` writes |
| **`GET /roster-variance?contract=&department=&period=`** | heads and seconds, declared vs employed | the priced column is phase 7 |

Two API-level laws restated (PRD §12.1): **there is no write path to a projection**, and **no endpoint applies a bulk change without returning what it will do first** — generate returns its summary, the flip returns its preview, the declaration import returns its diff.

## 5. Frontend wiring

Hooks live in `app/src/api/rostering.ts` (`useShiftTypes`, `useCycles`, `useGenerate`, `usePatterns`, `usePatternDays`, `useDuplicates`, `useAssignments`, `usePutAssignment`, `useFlipPreview`, `useConfirmFlip`, `useRequiredHours`, `useRosterHours`, `useTransitionDays`, `useSpecialPeriods`, `useHolidays`, `useDeclarations`, `useVariance`). Money and hours arrive as strings / `{seconds}` and render through `<Num kind="hours">`.

| Screen | Wiring |
|---|---|
| **A-8** | calendar per year; holiday rows with block and length; the recognition matrix (contracts × holidays) as checkboxes posting `PUT /holidays/{id}/recognition`; `billing_treatment` select per cell; locked when the year has a closed accounting period (phase 5 — until then never locked) |
| **R-1** | CRUD; the handover moment field validates against the window and shows the resulting split ("06:00–18:00 @ 12:00 ⇒ 6 + 6") live |
| **R-2** | sequence editor (shift × days), `flipping` toggle, transition-day rule; *generate* opens a dialog with range and period kind and shows the returned per-month المطلوب summary before closing |
| **R-3** | list scoped by site/department **and period** (the period control is mandatory); generated vs authored badge; the duplicates drawer with *mark as duplicate of* |
| **R-4** | the 403-day plan per pattern: day 1 leftmost, months ascending rightwards, name column on the right (PRD §6.0(3)); boundary splits rendered as half-cells with `6`; the per-month المطلوب strip from `/patterns?period=` totals; *generate slices* |
| **R-5** | per-employee calendar strip of segments (site colour on the row-group header, DS-53); dragging a boundary calls `PUT /assignments` with the split date; an overlap shows the 409's conflicting segment inline, nothing moves |
| **R-6** (Touch) | scope, effective date (today or later), new pattern, rule (pre-filled from the cycle), reason → *preview*: cut-over moment, the transition-day row per contract (outgoing/incoming, 6 + 6 / 18 / 0), Δالمطلوب and Δ`roster_hours` per month, indicative pay delta (labelled «تقديري» until phase 5), the re-open list (empty until phases 3/6, and it says so); *confirm* is enabled only after a preview and posts its id |
| **R-7** | person + period → المطلوب and `roster_hours` **side by side**, each with the breakdown rendered through `<WhyThisNumber>`; a `face` switch (payroll / billing); **no edit control exists on this screen** — a test greps the page for mutation hooks |
| **R-8** | windows with from/to, scope, pattern (or all), ratio-or-value, faces; the month strip shows which months a window touches; the Ramadan pre-fill 0.75 |
| **R-9** | import (file → parsed rows + unmapped codes) → mapping editor (code → pattern) → confirm |
| **R-10** | declared vs employed heads and hours per department; the priced column disabled with a phase-7 hint |
| **R-11** | the override rows (date, outgoing, incoming, `outgoing + incoming`, rule, flip link); day axis LTR; read-only |

`app/AGENTS.md` is not rewritten in this phase; the wiring rules of `CONVENTIONS.md` §6 apply.

## 6. Seeds and fixtures

- **Shift types**: from `packages/seed-data/roster.ts` `SHIFT_TYPES`, corrected so Phosphate's morning is `06:00–18:00 @ 12:00` and evening `18:00–06:00 @ 18:00` (the prototype's `SH-D12` carries `handover: '06:00'`, which would never split — fix the seed, not the generator).
- **Cycles**: Phosphate A/B crews as one 14-day cycle (`7 on / 7 off`, boundary Sunday, morning fixed / evening fixed / flipping variants A1…B4 as crew offsets and shift sequences); Cementra 6×1; Shutdown 7×0 with a declared 12-hour day (`BR-20`, phase 4 reads it); GAS1/GAS2 mirrored 13×12 / 12×12 (`B5`); Golden S1/S2 16-hour guards (`B9`); JPMC M, K, M1 (Fri+Sat off), M2–M5 single non-Friday rest days (`B8`).
- **Patterns**: the Phosphate **yearly plan 2026-01-01 → 2027-02-07** generated from the cycle, plus monthly slices for 2026; authored patterns for every seed site's departments; the `A3 ≡ A1` duplicate pair from the prototype for the finder; personal patterns `KK/ناجح` and `F/طاعي` (`B4`).
- **Assignments**: every seed contract gets an open-ended segment from its hire date; ~30 % get a second segment from 2026-06-16 (the prototype's `ASSIGNMENTS` shape) created **through the flip service** so `transition_day_override` rows and `flip_event`s exist for R-11.
- **Holidays**: `HOLIDAYS_2026` with `recognisedBy` → `client_holiday_recognition`; tagged `unconfirmed` (the customer has not delivered the annual calendar).
- **Special periods**: Ramadan 2026 window (2026-02-18 → 2026-03-19, ratio 0.75) for the 12-hour and 8-hour patterns; the prototype's three `SPECIAL_MONTHS` re-expressed as windows; every value for patterns other than 12 h/8 h tagged `unconfirmed` (س7).
- **Declarations**: Maint-style D/N/OFF + `"12*2"` for one Cementra department (24 declared on 12×2 against 39 employed).
- **Gate fixture** `api/test/fixtures/p2/phosphate-roster-2026.json`: extracted once from the Roster sheet by `api/test/fixtures/p2/extract_roster.py` (venv + openpyxl): per pattern code A1…B4 the 403-day seconds vector and the per-month totals table; the extraction script and its checksum are committed, the workbook is not.
- **Perf fixture**: 456 contracts on the shutdown cycle for one month (the `@perf` recompute).

## 7. Non-functional

- **المطلوب recomputation after a flip: 456-person cohort, one month, < 2 s** (PRD §7.1) — measured on the perf fixture; the refresh computes per (contract, month) in one set-oriented SQL pass over `pattern_day` ∪ `transition_day_override` with the special-period join, not row by row in TypeScript.
- Generation of the 403-day plan for eight crews: < 3 s; slices for a year: < 1 s (sanity budgets, this plan's).
- Every mutation here is audited (phase 0 spine); the flip is `is_sensitive` and requires a reason; `transition_day_override` has no application-role write grant outside the flip function.
- The projections' `breakdown` JSON is bounded (≤ 31 entries per row); no partitioning needed.

## 8. Deviations from the PRD text

| Where | PRD says | This spec | Why |
|---|---|---|---|
| §3.2.3 `special_month_adjustment(month)` | keyed to a month | `special_period_adjustment(valid_from, valid_to)`; day-by-day derivation | third meeting §3.2; PD-9 |
| §3.2.3 `pattern_assignment(valid_from, valid_to)` | closed range | `valid_to NULL` open-ended, half-open `[)`; `department_id` on the segment | third meeting §3.1; CONVENTIONS §3 |
| §3.2.3 `cycle_definition(scope_id)` | one scope id | `scope_site_id` + `scope_department_id NULL` | `BR-14` identity |
| §3.2.3 `transition_day_override(hours)` | total only | + `outgoing_seconds`, `incoming_seconds`, `CHECK` sum | R-11 shows the 6 + 6; the G4 gate asserts the outgoing half |
| §5.2.2 flip | preview of المطلوب and pay impact | + `cutover_moment` and `preview_report` stored on the event | third meeting §5.6 (س6) |
| §5.2.2 "instant recalculation of pay impact" | exact | **indicative** through the phase-0 `DryRunEvaluator` until phase 5; hours deltas exact now | pay models arrive in phase 5 |
| §5.2.3 `ph_adjacent_absence_reduction` | part of المطلوب | an `AbsenceSource` hook returning 0 until phase 3 data exists; asserted by `E10` in phase 5 | absences do not exist yet |
| §5.2.2 "touched approved days re-enter approval" | part of the flip | `ApprovalReopenSource` interface; no-op until phase 6 | approvals do not exist yet |
| §5.2.5 variance "priced" | priced | heads and hours now; pricing and the coverage report in phase 7 | price lists and rates are phase 7's read model |
| §3.2.3 `hours` columns | hours | `seconds` integers, `Hours` in the domain | CONVENTIONS §3 (`PRD-INV-5`) |
