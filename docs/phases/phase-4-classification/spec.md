# Phase 4 — build specification

Types and naming follow `../CONVENTIONS.md` §3–§4. Everything marked `PLAN:` is an addition to the PRD text, with its reason. Durations are **integer seconds** everywhere (CONVENTIONS §3); the PRD writes `_hours` and this spec keeps the PRD's names with a `_seconds` suffix — see §8.

## 1. Domain model

### 1.1 Per-contract classification (PRD §3.2.5, comments kept)

```
day_classification(id, legal_entity_id, attendance_record_id, employment_contract_id, person_id,
                   entry_date date,
                   roster_seconds int NULL,            -- the pattern_day's hours for this contract-day
                                                       --   (transition_day_override read FIRST, §5.2.3).
                                                       --   POSITIVE for a work or public_holiday cover (a PH
                                                       --   day is a WORK day converted to PH and CARRIES its
                                                       --   scheduled seconds — PRD-INV-22, PD-349); ZERO for a
                                                       --   rest cover; NULL only when NO pattern day covers the
                                                       --   date (unassigned). Corrected by 0403 (P4-FIX-01)
                   roster_day_kind,                    -- work | rest | public_holiday | unassigned
                   actual_seconds int,                 -- = attendance_record.payable_seconds (exact punch seconds by default; explicit rounding occurs at D)
                   basic_seconds int, overtime_seconds int, rest_day_seconds int, holiday_seconds int,
                   ph_allowance_seconds int,           -- the day's own pattern hours when it is an UNWORKED PH
                                                       --   (input to holiday_allowance, phase 5); 0 otherwise
                   authorised_overtime_seconds int, unauthorised_overtime_seconds int,   -- v1.1, FR-ATT-6
                   midnight_split_applied bool, midnight_split_source NULL,             -- v1.1, BR-5a
                   rule_version_id, trace_id,
                   CHECK (basic_seconds + overtime_seconds + rest_day_seconds + holiday_seconds = actual_seconds),
                   CHECK (authorised_overtime_seconds + unauthorised_overtime_seconds = overtime_seconds),
                   UNIQUE (attendance_record_id))
    -- BR-1 + the continuity invariant as a DATABASE CHECK CONSTRAINT. Violations are
    -- impossible to persist, not merely warned about. §7-1 promotes it to a hard block;
    -- in the corpus it existed as a column and was the only witness to 1,185 JOD (AD-3).
    -- v1.1: overtime is SPLIT at classification time by FR-ATT-6 authorisation cover.
    -- Both halves are classified (so BR-1 holds and the hours stay visible); only the
    -- authorised half is priced at a premium. Unauthorised OT is a queue item, never a
    -- silent zero and never a silent payment.
    -- midnight_split_source ∈ {overtime_first, basic_first} — WHICH BUCKET the PH hours
    -- are drawn from when a shift crosses into a holiday (§5.4.3). Recorded per record
    -- because it changes the money and v1.0 left it unstated.

    -- PLAN additions:
    classification_source,              -- roster_comparison | checkout_threshold | calendar
                                        --   (third meeting §2.2, PD-11): WHICH source produced this row.
                                        --   Only roster_comparison exists in this phase; the column and
                                        --   its CHECK list all three so phase 7 adds rows, not columns.
    standard_day_applied bool,          -- BR-20: TRUE when no pattern covered the day and the cohort's
                                        --   declared standard day stood in for the roster
    qualifies_as_worked_day bool,       -- the `qualifying_day` rule's verdict for this day (input to
                                        --   rest_proration and allowance_proration in phase 5)
    resolved_multipliers jsonb,         -- {ot: {rule_id, kind, value}, rest_day: {...}, ph: {...}}
                                        --   INFORMATIVE. Payroll re-resolves inside its own rule
                                        --   snapshot and re-runs classification in its transaction (§2.9);
                                        --   stored here for the trace and the T-7 priced preview.
    midnight_decision_id NULL,          -- the recorded per-occurrence choice (1.3)
    input_hash text,                    -- hash of every input (§2.10); same hash ⇒ no rewrite, no new trace
    computed_at timestamptz, computed_by_run_id
```

### 1.2 Per-person-day classification (PRD §3.2.5, comments kept)

```
person_day_classification(id, legal_entity_id, person_id, entry_date date,
                          total_actual_seconds int,
                          statutory_basic_seconds int, statutory_overtime_seconds int,
                          contract_count int, contributing_contract_ids uuid[],
                          trace_id,
                          superseded_at timestamptz NULL, superseded_by text NULL,
                          UNIQUE (legal_entity_id, person_id, entry_date)
                            WHERE superseded_at IS NULL)
    -- FR-EMP-16. عتويل: 248 + 248 = 496 h = 16 h/day for 31 days with ZERO overtime
    -- under per-contract measurement. Jordanian labour law bounds the PERSON's hours
    -- (Art. 57/59). Pay and bill per contract; retain this layer as the compliance view.
    -- Same single pass, and this is the figure a labour inspector asks for.
    --
    -- APPEND-ONLY SUPERSESSION (PD-347), not a composite primary key. Exactly one row per
    -- (legal_entity, person, date) is CURRENT (`superseded_at IS NULL`), guaranteed by the
    -- partial unique index; superseded rows stay as evidence. A same-day duplicate-person
    -- merge (FR-EMP-5) cannot delete two rows into one — INV-10 gives the application role
    -- no DELETE and no SECURITY DEFINER is allowed — so it supersedes the pair and inserts
    -- the combined row (`id` is the surrogate key; `superseded_by` names the replacement).
    -- Every read filters `superseded_at IS NULL`; the row's `id` is what history points at.

    -- PLAN additions:
    concurrency_check_kind,             -- time_overlap | day_sum_only  (PRD §5.4.5: where no times exist the
                                        --   check degrades explicitly and the UI says which one ran. PD-673:
                                        --   day_sum_only is LEGACY-ROW-only — effective segments are the input)
    over_16h bool, over_24h bool,       -- the FR-ATT-9 verdicts on the PERSON's total (reconciled with the
                                        --   phase-3 queue items, §2.7)
    statutory_day_seconds int,          -- the bound used (8 h × 3600 by default; a parameter, see §3)
    computed_at timestamptz
```

### 1.3 Decisions and runs (PLAN)

```
midnight_ph_decision(id, legal_entity_id, day_classification_id, review_item_id,
                     first_pass jsonb,                 -- the §5.4.1 result the split was applied to
                     computed_overtime_first jsonb,    -- both distributions, seconds per bucket
                     computed_basic_first jsonb,
                     weighted_hours_delta jsonb,       -- (ph − ot multiplier) × moved hours, per source (§2.4)
                     priced_delta jsonb NULL,          -- JOD, attached by the payroll pricer once phase 5 exists
                     default_source,                   -- what the site/contract rule would have applied
                     chosen_source,                    -- overtime_first | basic_first  (may equal the default —
                                                       --   the case is surfaced even when the default applies)
                     decided_by, decided_at, reason_code_id, note,
                     superseded_at timestamptz NULL, superseded_by text NULL,
                     UNIQUE (day_classification_id) WHERE superseded_at IS NULL)
    -- PRD §5.4.3: "A choice is mandatory at every occurrence … recorded with a reason and enters
    -- the audit log." The audit_event is written by the repository base (phase 0); this row is the
    -- decision itself, so it can be reported and so the reclassification knows which source to apply.
    --
    -- APPEND-ONLY SUPERSESSION (PD-348). A later decision INSERTs a NEW row carrying a NEW queue
    -- item and stamps the previous current row's `superseded_at`/`superseded_by`; the old row stays
    -- as immutable evidence. Exactly one row per day_classification is CURRENT
    -- (`superseded_at IS NULL`), guaranteed by the partial unique index; `GET /classification/day`
    -- and `day_classification.midnight_decision_id` name the current row.

classification_run(id, legal_entity_id, scope_kind, scope_ref, period text,
                   trigger_kind,                      -- manual | attendance_change | roster_change |
                                                      --   authorisation_change | holiday_change |
                                                      --   midnight_decision | payroll_run | rule_activation
                   triggered_by, started_at, finished_at, status,
                   rule_set_id, record_count, changed_count, unchanged_count,
                   halted_count, halts jsonb,         -- AmbiguousRuleResolution / NoRuleResolves per subject
                   queue_items_opened int, queue_items_closed int)
```

Grants: the application role has no `DELETE` on any of these (`INV-10`); `midnight_ph_decision` has a column-level `UPDATE` on `superseded_at`/`superseded_by` alone — the supersession stamp — so a wrong decision is superseded by a new queue item and a new row, and every decided field on the old row stays as evidence (PD-348).

## 2. Behaviour

### 2.1 Inputs, per contract-day

| Input | Source (phase) | Notes |
|---|---|---|
| `attendance_record` | 3 | `payable_seconds` (exact punch-derived seconds plus adjustments by default; an explicitly configured rounding policy may apply at D), `entry_date` (`BR-5`, Asia/Amman), `out_of_roster` (generated), `source_flag` (derived from the segments' `origin`), `status` |
| **effective segments of the day** | 3 | the classification input (PD-673 R1/R3): attributed, `superseded_by_pair_id IS NULL`, `held_by_item_id IS NULL` — `punch_pair.in_at` / `out_at` for device evidence, the typed clocks for `supervisor_typed` / `roster_suggestion_accepted` / `device_repaired`, each carrying its `origin`. A day may hold **several** segments (a split shift), and **each** segment is split at midnight by §2.3. A legacy `times_unknown` record has none and is classified on its day-sum (PD-673 R4) |
| roster for the contract-day | 2 | `transition_day_override` first, else the `pattern_day` of the dated `pattern_assignment` covering `entry_date`; gives `day_kind` and `hours`; `client_holiday_recognition` decides whether a PH is a PH **for this contract** (`FR-FRI-11`) |
| overtime cover | 3 | `overtime_authorization` rows covering `(person \| contract \| department \| package, entry_date)` with `status = authorised` and remaining ceiling |
| rules | 0 | `classification_source`, `midnight_ph`, `ot_authorization`, `ot_rule`, `rest_day_multiplier`, `ph_multiplier`, `qualifying_day` resolved for the subject on `entry_date` |
| gate-from date | 3 (PD-13) | `ot_authorization_gate_from` per legal entity |

Classification **never** reads `required_hours` or `roster_hours` (`INV-2`, `INV-22`): it reads the one day's pattern hours. The import rule and the `INV-2` column grep both apply to this module.

### 2.2 The identity — `ClassificationSource.roster_comparison` (`BR-1`, PRD §5.4.1)

```
classify_first_pass(A: seconds, roster: {kind, seconds} | null, std_day: seconds | null) -> Buckets:
    if roster = null:                                   # no assignment covers the day
        if std_day != null:                             # BR-20 declared standard day
            basic    := MIN(A, std_day); overtime := MAX(A − std_day, 0); standard_day_applied := true
        else:
            rest_day := A                               # BR-1: empty roster ⇒ rest-day work (and BR-20 says
                                                        #   why a whole population must not land here)
    elif roster.kind = public_holiday:  holiday  := A ;  ph_allowance := (unworked PH day ? roster.seconds : 0)
                                        #   PD-673 (R10, study §12.4b): «unworked» is read from the DAY STATE
                                        #   and the roster, never from a typed zero-hour record; a typed zero
                                        #   stops existing, so the allowance must not depend on one.
    elif roster.kind = rest:            rest_day := A
    else:                               basic := MIN(A, roster.seconds); overtime := MAX(A − roster.seconds, 0)
    assert basic + overtime + rest_day + holiday = A     # the continuity guard, in code; the CHECK is the last line
```

- `A = 0` on a work day is an **absence — a day state, not a record** (PD-673 R10): no attendance record is created to express it, so no `day_classification` row is written for it, and the pre-cut-over rows that do exist keep today's counting until the cut-over. A record whose segments exist but whose payable an adjustment reduces to 0 is a **reduced day**, classified as above (`INV-7`: the record's existence and `day_kind` carry the meaning, never the numeric value). No `attendance_record` ⇒ no `day_classification` row.
- `out_of_roster = true` records (rest/PH/unassigned day with hours) are classified exactly as above; they become *payable* only after a station accepts them (phase 3/6). Classification does not suppress them (PRD §5.3.8 property 1).
- Attendance type plays **no role** in the identity (D7: Phosphate's «يوميات» branch is textually identical to shifts — type semantics live in the rules, not here).
- A recognised PH pattern day is a **work day converted to PH and carries its scheduled seconds**, so `roster.seconds` is always present on a PH day (PRD-INV-22, PD-349). The first pass still classifies the whole day `holiday := A`; §2.3's reverse orientation reads the carried `roster.seconds` as `R`. A PH day is never `roster = null` and never a zero cover: a **rest** cover carries zero seconds, and only a date no pattern day covers is `roster = null` (the phase-2 `pattern_day_rest_is_empty` split, 0200).

The `ClassificationSource` interface (`api/src/operations/classification/sources/`):

```ts
interface ClassificationSource {
  key: 'roster_comparison' | 'checkout_threshold' | 'calendar'
  firstPass(input: DayInput, params: SourceParams): Buckets   // pure; no DB access
}
// DayInput = { actualSeconds, roster, standardDaySeconds, entryDate, weekday, inAt?, outAt?, calendarFlags }
// Buckets  = { basic, overtime, restDay, holiday, phAllowance } in seconds
```

`ContinuityGuard.check(input, buckets)` runs after **every** source and before persist; it throws `ContinuityViolation` (never persisted, always a defect). Phase 7 registers the other two sources; the second and third passes below apply to all three unchanged. The source is chosen by resolving the `classification_source` rule for the subject; the winning key is stored on the row.

### 2.3 Second pass — midnight crossing onto a public holiday (`BR-5a`, PRD §5.4.3)

Applies per **effective segment** (PD-673 R1): a day of several segments splits **each** one that crosses local midnight (its `out_at` on a later local date than its `in_at`), and the split seconds are summed into the day's buckets; a legacy `times_unknown` record carries no segment and never reaches this pass. A split applies where one side of local midnight is a recognised PH for this contract — either the next-day-is-PH orientation (a work day crosses *into* a PH) or the entry-day-is-PH orientation (the crossing leaves it).

**Precondition (both orientations).** A recognised PH on a work pattern day converts its roster kind to `public_holiday` and carries scheduled seconds (PRD-INV-22, PD-349). A PH on a rest day leaves `roster.kind = rest` and zero scheduled seconds; the confirmed holiday and client recognition must therefore be checked separately (PD-621). Only an unassigned date has no cover. The second pass reads the entry day's own pattern day and never invents next-day roster attribution. A crossing with a PH on both sides retains the existing no-split behavior.

```
second_pass(buckets, roster_kind, roster_seconds, ph_seconds, non_ph_seconds, bucket_source) -> buckets':
    # ph_seconds     = the seconds falling calendar-wise INSIDE the PH (Asia/Amman midnight)
    # non_ph_seconds = the shift's other physical segment
    if roster_kind = rest:                           # either orientation, PH on a rest day (PD-621)
        holiday  := ph_seconds
        rest_day := non_ph_seconds                   # move from rest; never stack both premiums
        basic    := 0; overtime := 0
        # both bucket_source candidates coincide ⇒ weighted-hours delta between them = 0
    else if roster_kind = public_holiday:            # entry day IS the PH — crossing OUT (PD-349)
        holiday  := ph_seconds                       # only the physically in-PH segment is holiday work
        basic    := MIN(non_ph_seconds, roster_seconds)    # the non-PH segment against the CARRIED R
        overtime := MAX(non_ph_seconds − roster_seconds, 0)
        rest_day := 0
        # overtime_first and basic_first are identical here ⇒ weighted-hours delta = 0
    else:                                            # entry day is a work day — crossing INTO the PH
        move := ph_seconds
        if bucket_source = overtime_first:      # default (DD-17)
            take := MIN(move, overtime); overtime −= take; move −= take
            basic −= move                        # the remainder from basic
        else:                                    # basic_first
            take := MIN(move, basic);   basic −= take;   move −= take
            overtime −= move
        holiday += ph_seconds
    assert continuity                        # 8+0+6 = 6+2+6 = 14 in the PRD's forward example
```

Worked example (PRD §5.4.3, a gate test): `A = 14 h, R = 12 h` ⇒ first pass basic 12, overtime 2; 6 h inside the PH ⇒ `overtime_first` gives **basic 8 · overtime 0 · holiday 6**, `basic_first` gives **basic 6 · overtime 2 · holiday 6**. **Reverse orientation (PD-349):** the entry day is the PH with carried `R = 12 h`; of `A = 14 h`, 6 h fall inside the PH and 8 h after midnight ⇒ **both** `overtime_first` and `basic_first` give **basic 8 · overtime 0 · rest 0 · holiday 6**, the weighted-hours delta is **0**, and the `midnight_ph_choice` item is still opened recording the two identical distributions.

**Rest-day example (PD-621, QP1-091).** The shift is 17 Jun 17:21 → 18 Jun 06:31: 23,940 s before midnight and 23,460 s after, **47,400 s physical**. With the configured quarter-hour rounding, payable `A = 47,700 s`; the extra 300 s belongs to the non-PH remainder. If 17 Jun is the recognised PH and entry rest day, the split is **holiday 23,940 s · rest 23,760 s**, weighted at PH ×2.00 and rest ×1.25 = **21.55 weighted hours**. If 18 Jun is the recognised PH/rest day and the entry day is rest, the split is **holiday 23,460 s · rest 24,240 s**, giving **21.45 weighted hours**. Each sum is 47,700 s; both source candidates coincide and their weighted-hours delta is zero. The choice opens in both orientations.

**The choice is mandatory at every occurrence.** On detection the runner:

1. applies the resolved default (`midnight_ph.bucket_source`) so the row is valid and visible, sets `midnight_split_applied = true`, `midnight_split_source = <default>`;
2. opens `review_queue_item(kind = midnight_ph_choice)` carrying both distributions and their **weighted-hours delta** — `(ph_multiplier − ot_multiplier) × moved_hours` per source for workday redistribution, and zero between the identical candidates for a rest-day physical split — computed from `resolved_multipliers`. Phase 5 registers a `ClassificationPricer` that attaches JOD to the item and to `midnight_ph_decision.priced_delta`; until then T-7 shows weighted hours and says so;
3. on `POST /classification/midnight-ph/{item}/decide` INSERTS a new current `midnight_ph_decision` (reason mandatory) and stamps the previous current row `superseded_at`/`superseded_by` (PD-348 — exactly one current decision per day_classification, the old row immutable evidence), reclassifies the record with `chosen_source`, repoints `day_classification.midnight_decision_id` at the new decision, closes the item, and the audit event carries the decision. **The case is surfaced even when the default applies** (PRD §5.4.3); phase 5's close treats an undecided item as `blocks_close` per the `queue_sla` rule.

### 2.4 Third pass — authorised and unauthorised overtime (`FR-ATT-6`, `INV-21`, PRD §5.3.8)

```
classify_overtime(record, buckets):
    ot := buckets.overtime
    if record.entry_date < ot_authorization_gate_from:          # PD-13: history and parallel-run months
        authorised := ot; policy_note := 'gate_off_before_effective_date'
    else:
        policy := resolve(ot_authorization, subject = record, date = record.entry_date)
                  # per-department toggle (third meeting §1.2) = a department-scope rule with `not_required`
        if policy = not_required:
            authorised := ot                                    # legacy sites; the CHOICE is reported
        elif policy = required_above_threshold:
            free := remaining_of(threshold_hours_per_period, subject, period)
            authorised := MIN(ot, free) + covered_part(ot − MIN(ot, free))
        else:                                                   # required (default)
            cover := overtime_authorization covering (person | contract | department | package,
                                                      entry_date, status = authorised) with remaining ceiling
            authorised := MIN(ot, cover.remaining_seconds)      # 0 if no cover
    unauthorised := ot − authorised
    persist both                                                # CHECK: they sum to overtime_seconds
    if unauthorised > 0: open review_queue_item(unauthorised_overtime)  # blocks_close per queue_sla (phase 5 enforces)
```

Ceiling consumption is **per authorisation, in entry-date order, idempotent**: re-running the month re-derives consumption from scratch inside the run so a re-classification never double-counts a cover. Revoking an authorisation triggers a re-classification of the covered scope (`trigger_kind = authorisation_change`). The hours never disappear; only the premium is gated (PRD §5.3.8 property 1).

**Threshold subject and reader seam (PD-350).** `threshold_hours_per_period` is a free pool per employment contract and entry-date calendar month. The pass tracks prior period overtime, passes the whole record to phase 3's read-only `cover()` for policy and authorisation discovery, and spends a finite authorisation ceiling only on the excess above the remaining pool. If a later record is individually at/below the full threshold but the accumulated month crosses it, one bounded second reader call uses synthetic overtime `threshold + excess` solely to force the unchanged reader's normal authorisation search; the response must resolve the same policy and threshold, and only its id/remaining capacity are consumed. One service instance is sequential and single-flight; a new run instance starts from scratch plus the DB-derived `remaining`.

### 2.5 `BR-20` — the declared standard day

A cohort whose pay ignores the roster (the shutdown's flat cycle) still needs a roster or the identity collapses: an empty roster makes all 74,850 hours rest-day work. The plan keeps the parameter on the classification side to respect the dependency law: `classification_source.roster_comparison.standard_day_hours` (default `null`; the **Shutdown profile sets 12**). When no `pattern_day` covers a contract-day and the parameter is set, §2.2 uses it and marks `standard_day_applied`. Phase 5's `flat_cycle` pay model reads the same value through the rules engine and declines any premium; the completeness check (phase 5 adds the cross-kind assertion) rejects a cohort whose pay model is `flat_cycle` without a standard day. The gain the PRD names — how many overtime hours are paid at plain rate — becomes `SUM(overtime_seconds)` over that cohort.

### 2.6 Multipliers and the qualifying-day flag (`BR-2`, `BR-25`, D4, D5)

For each subject on `entry_date` the runner resolves `ot_rule`, `rest_day_multiplier`, `ph_multiplier` and `qualifying_day` and stores the winners in `resolved_multipliers` / `qualifies_as_worked_day`, each with `rule_id`, scope level and the `because` string (`scope=person(…) > scope=site(…)`). Person-scope deals are ordinary rules at `scope_level = person` (phase 0): طه حسن's rest at ×1.5 beats the shifts profile's 1.25 (D5); احمد غنيمه's `ot_rule = same_rate` at person scope beats the site's flat 1 JD/h (D4). Nothing is priced here: `ot_rule.flat_per_hour`'s dinar value, `manual_amount`, and every denominator are phase 5's; this phase records **which** rule won so payroll and billing price the same resolution and the trace can say why.

`qualifying_day`: `any_basic_hours` (default) ⇒ `qualifies_as_worked_day = basic_seconds > 0`; `min_hours_threshold` ⇒ `basic_seconds ≥ threshold`. A worked 6-hour transition day counts as a full day under the default (`BR-11`'s live formula).

### 2.7 Person-day layer and concurrency (`FR-EMP-16`, `FR-ATT-9`, PRD §5.4.4–5.4.5)

Same pass, after every contract of the person for the day is classified:

```
person_day(person, entry_date):
    rows := day_classification WHERE person_id = person AND entry_date = date      # across contracts, sites, statements
    total := Σ rows.actual_seconds                                                  # one row per contract; never COUNT-summed
    statutory_basic    := MIN(total, statutory_day_seconds)                        # Art. 57: 8 h/day
    statutory_overtime := MAX(total − statutory_day_seconds, 0)                     # Art. 59/a prices it ≥ 125 % (phase 8 reports)
    contract_count := |rows|; contributing_contract_ids := rows.contract_id
    over_16h := total > 16 h; over_24h := total > 24 h                              # on the PERSON's total (FR-ATT-9)
    concurrency_check_kind := any row is a legacy day-sum record ? day_sum_only : time_overlap   # PD-673 R4
    if time_overlap: overlap is already a DB exclusion over effective segments, so this pass
                     asserts the person-day total and REPORTS a violation as evidence — a device
                     segment that overlapped is stored held and opens phase 3's `segment_conflict`,
                     never counted twice and never silently re-attributed (PD-673 R7)
```

- **Reconciliation with phase 3's alerts:** phase 3 raises `over_16h_person_day` / `over_24h_person_day` at record-write time from `attendance_record` sums; this pass is the authoritative re-evaluation — it opens a missing item and closes an open one whose condition no longer holds, keyed on `subject_ref = (person, date)` so the two never duplicate. Geographic implausibility stays in phase 3 (it needs punch times at pairing); its open items are referenced in the trace, not recomputed.
- `person_day_classification` is the source for `COUNT(DISTINCT entry_date)` in phase 5's SS assessment (`BR-9b`) — one CURRENT row per person-day regardless of contract count is what makes the count a count (`superseded_at IS NULL`; superseded rows are evidence, PD-347). A same-day duplicate-person merge combines the two current rows when they share a `statutory_day_seconds` and refuses (409) when they differ, because the bound is a compliance parameter, not a merge decision; the combined row's `concurrency_check_kind` is `day_sum_only`, since summing two aggregates is not a re-evaluation of punch intervals.
- عتويل / النجار (D2): two contracts × 8 h × 31 days ⇒ per-contract overtime **0** on both rows; person-day `total = 16 h`, `statutory_overtime = 8 h` × 31 = **248 h**; `over_16h = false` (16 h is not > 16 h), `concurrency_check_kind = day_sum_only` (Cementra has no times).

### 2.8 Concurrency plausibility (PRD §5.4.5, §7-2)

Three legs where times exist — same-instant overlap (this phase, §2.7), impossible person-day total (this phase), geographic implausibility (phase 3, travel matrix A-20) — and **one** where they do not: the day-sum check, with `concurrency_check_kind` telling the UI which ran. Never a rejection; always a queue item with the records side by side. **PD-673 (R4, R7): the day-sum leg is LEGACY-ROW-only** — no product path creates a `times_unknown` record after cut-over — and **effective segments of one person never overlap**, because overlap is a database exclusion constraint rather than a query run here; a device segment that overlaps is stored held and raises `segment_conflict` in phase 3, not an `attribution_ambiguous` here.

### 2.9 Recomputation, triggers, idempotency, locks

**PD-621 holiday boundary:** confirmation, client recognition changes, un-recognition and archival of a holiday on a roster rest day can change midnight classification without changing `pattern_day`. The holiday trigger therefore selects the holiday date and the preceding entry date, including across a month boundary. A recognition edit stays restricted to that commercial contract's client; confirmation and archival select the affected date across clients. Each selected record is rechecked for an actual recognised PH crossing before its buckets or choice item change. Work-day PH conversion also reaches the preceding date through the roster refresh consumer's contract-period run.

- **Triggers** (each opens a `classification_run` with its `trigger_kind`): attendance record write or adjustment (single record, synchronous, § 7 budget); pattern assignment / transition day / flip affecting a contract-date range; holiday calendar or client recognition change (the affected contracts × dates); overtime authorisation create/revoke (its scope × period); midnight decision (one record); rule-set activation (a whole-population run so the next payroll finds nothing stale — reported, not silent; **PD-563, 26 Sep 2026**: the SAME activation transaction now re-pays `attendance_record.payable_seconds` — rounding/grace, per record by its own `entry_date` — for every open-period record the window reaches, BEFORE this classification pass, so an activated `rounding`/`grace_policy` change is no longer silently inert on already-imported attendance); payroll run (phase 5 calls the runner **inside its transaction**, resolving each record by its OWN `entry_date` — **PD-562, 26 Sep 2026, supersedes "with its rule snapshot" here**: the snapshot is retained on the run row as period-level provenance, not as the set every record resolves from — mirroring `INV-2`'s projection refresh). **P4-FIX-04** makes the five event subscriptions a typed, CLOSED `ClassificationTrigger` union dispatched through the `ClassificationTriggerDispatcher` seam T09's `triggers.ts` calls; `dispatch` returns the strict `ClassificationTriggerDispatchResult` (`runs` + `reclassified` arrays), so a roster/holiday/authorisation range that crosses months opens one run per affected scope × period while a single-record trigger is a one-element array. `authorisation_change` carries the real `OtScopeKind` scope and exact `fromDate`/`toDate`; `midnight_decision` names the `attendanceRecordId`. It is not a repository-wide event bus; `manual`, `payroll_run` and `rule_activation` stay runner entry points, and no phase-2/3 writer is edited to emit a trigger.
- **Idempotency:** `input_hash` covers every §2.1 input plus the resolved rule ids, and it is **segment-based**: the effective segments' `in_at`/`out_at`/`origin` are hashed, not `manual_in_at`/`manual_out_at` (PD-631). Equal hash ⇒ no write, no new trace, counted as `unchanged`. Changed ⇒ the row is updated in place (`UNIQUE(attendance_record_id)`), the repository base writes the `audit_event` before/after, a **new** `resolution_trace` row is written and the old one retained (append-only). The hash change at cut-over re-classifies **open periods once**; closed and proposed periods stay frozen and the before/after diff is reported (PD-631).
- **Halts:** `AmbiguousRuleResolution` / `NoRuleResolves` for a subject halt that subject (recorded in `classification_run.halts`), never the run; the API returns them with both rule ids (phase 0 envelope). A payroll run treats any halt as its own halt (phase 5).
- **Period lock:** `PeriodLock.isLocked(contract, entry_date)` — an interface with a `NeverLocked` default in this phase; phase 5 implements it over `accounting_period`. A locked contract-day is not reclassified; the run reports `locked_skipped` and phase 5 routes the change through فروقات. **P4-FIX-05 (in progress, NOT landed) adds `classification_run.locked_skipped` — migration `0404`, `INTEGER NOT NULL DEFAULT 0` with the named `classification_run_locked_skipped_nonnegative` CHECK — and the matching `classificationRunRowSchema` field, because 0402's table and the row contract omitted the counter §2.9/§4 require.** **P4-T09 increments and persists the counter** as the runner skips each locked contract-day (`NeverLocked` skips none); **P4-T10 publishes it** in the SSE progress and on the read summary. `RunClassificationResponse` stays the strict `{run_id}`: `POST /classification/run` is asynchronous and returns only the run handle.
- **The stored multipliers are informative, the payroll snapshot is authoritative:** payroll re-runs classification inside its transaction with `rule_snapshot_id`; a difference between the stored row and the in-run result is reported as `classification_stale` on the run and the in-run result is what is priced. Recomputing May 2026 in 2027 therefore resolves May's rules (AD-2).

### 2.10 Trace (PRD §4.5 shape, classification step kinds)

`resolution_trace.steps` for a `day_classification`:

| kind | content |
|---|---|
| `input` | `actual_seconds` (from `attendance_record#…`, `source_flag`), `roster` (from `pattern_day` / `transition_day_override#…`, kind, seconds, PH recognised for `commercial_contract#…`), `standard_day` when applied |
| `rule` | one per resolved kind: `classification_source`, `midnight_ph`, `ot_authorization`, `ot_rule`, `rest_day_multiplier`, `ph_multiplier`, `qualifying_day` — `matched`, `won`, `because`, `rule_set_version` |
| `formula` | `basic = MIN(A, R)`, `overtime = MAX(A − R, 0)` with the numbers, or the rest/PH/standard-day branch taken |
| `split` | first-pass buckets → second-pass buckets, `bucket_source`, `ph_seconds`, `default` vs `chosen`, `decision#…` |
| `authorisation` | policy, cover found (`overtime_authorization#…`, remaining before/after), authorised / unauthorised |
| `output` | the five buckets in seconds and hours (`Hours.toDecimalHours()` as a string), `qualifies_as_worked_day`, `concurrency_check_kind` |

The frontend adapter (`app/src/api/traces.ts`) maps these onto `TraceStep.layer`: `input → مدخل`, `rule → استهداف/أولوية` (two steps when `matched` has more than one rule), `formula/split/authorisation → قالب`, a decision that overrode the default → `تجاوز`, `output → ناتج`. The file was **not** created in phase 0 — phase 0's rule-trace adapter is `app/src/api/rules.ts` (via contracts' `toDisplayTrace`); P4-FIX-02 lands `app/src/api/traces.ts` as a throwing seam and P4-T12 implements the classification mapping. `app/src/ui/Trace.tsx` is not edited.

**P4-FIX-03 makes the step a kind-discriminated union so this §2.10 audit contract is enforced by construction.** `ClassificationTraceStep` (`packages/contracts/src/classification/trace-steps.ts`) REQUIRES, on a `rule` step, a nonempty `matched` candidate list — each entry a `MatchedRule` `{rule_id, scope, priority, because, won}` using the existing `scopeName` vocabulary — and a `ruleId` equal to the one winner (`ruleSetVersion` stays optional as the trace contract has it); it REQUIRES, on a `split` step, both `defaultSource` and `chosenSource` (`midnightSplitSource`); every other kind carries neither, and its strict member shape refuses them. The union's `superRefine` refuses a `matched` list that does not name exactly one winner or a `ruleId` that disagrees with it. The adapter's second استهداف/أولوية pair and its تجاوز override are therefore expressible. As FIX-03 initially landed it, `ClassificationTraceInput` (`api/src/operations/classification/index.ts`) additionally REQUIRED the source references a `DayClassificationRow` does not store — `attendanceRecordId`, `rosterSource` (`pattern_day` \| `transition_day_override`, null only for an unassigned date — PD-349) and `overtimeAuthorizationId` (null when no cover applied) — and the `qualifying_day` `ResolvedRule`; `MultiplierResolution` exposed `qualifyingDay` (§2.6). Those were contract/surface additions only: no resolver, builder or adapter behaviour was implemented. **P4-FIX-04 replaced the standalone `qualifyingDay` with the complete seven-kind `rules` evidence and the four-kind multiplier `evidence` (below), and added the candidate `priority` `MatchedRule`/`RuleMatchEvidence` now require.**

**P4-FIX-04 closes the surface gaps the T03 red-suite review reported; it too is contract/surface only, and it does not move resolution behaviour.** The resolver gains an ADDITIVE explainable surface in `api/src/kernel/rules` — `RuleMatchEvidence` (`ruleId`, `scope` in the `scopeName` vocabulary, the candidate's integer `priority`, a nonempty `because`, `won`), `ExplainableResolution` (`Resolution` plus the ordered `matched` candidate list) and `ExplainableResolver` (a covariant `resolve` subtype) — returned by `createPgResolver`/`createResolver` while the base `Resolver` interface, winner selection, ambiguity/no-rule errors, merged parameters, effective-date logic and the legacy trace step stay unchanged. `ClassificationTraceInput` now REQUIRES `rules`, the complete seven-kind `ClassificationRuleEvidence` (`classification_source`, `midnight_ph`, `ot_authorization`, `ot_rule`, `rest_day_multiplier`, `ph_multiplier`, `qualifying_day`); each entry carries the winning `ResolvedRule`, the `MatchedRule` candidates (each with `rule_id`, `scope`, `priority`, `because`, `won`, exactly one winner) and the `ruleSetVersion`. `MultiplierResolution` exposes the four kinds T07 resolves through `evidence`, replacing the standalone `qualifyingDay`. `createClassificationRunner(deps: ClassificationRunnerDependencies = {})` accepts `periodLock?: PeriodLock` and the implementation MUST select `deps.periodLock ?? new NeverLocked()`. `ClassificationTriggerDispatcher` is the typed subscription seam T09's `triggers.ts` calls — a closed union of `attendance_change`, `roster_change`, `holiday_change`, `authorisation_change` and `midnight_decision`, whose `authorisation_change` carries the REAL `OtScopeKind` vocabulary and the exact `fromDate`/`toDate`, and whose `midnight_decision` names the affected `attendanceRecordId` — returning the strict `ClassificationTriggerDispatchResult` (`runs`/`reclassified` arrays) so a month-crossing range can open more than one run. It is deliberately NOT a repository-wide event bus, and no phase-2/3 writer is edited here. No classification behaviour, controller, SSE producer, money or migration is added.

## 3. Rules engine touch points

| Kind | Parameters (defaults) | Implemented here | Completeness must assert |
|---|---|---|---|
| `classification_source` *(PD-11)* | `source ∈ {roster_comparison, checkout_threshold, calendar}` (`roster_comparison`) · `standard_day_hours` (`null`; Shutdown profile `12`) · phase-7 parameters reserved in the schema (`checkout_bands[]`, `weekday_as_holiday[]`) | `roster_comparison` | resolves for every cohort; **warning** when `standard_day_hours` is null for a cohort with `attendance_type = مقطوع`; error when `source ≠ roster_comparison` before phase 7 registers it |
| `midnight_ph` | `mode ∈ {split_at_midnight, uniform_by_entry_day}` (`split_at_midnight`) · `bucket_source ∈ {overtime_first, basic_first}` (`overtime_first`, DD-17) | both modes; `uniform_by_entry_day` skips §2.3 and still queues the choice | resolves for every cohort; `bucket_source` set |
| `ot_authorization` | `required` · `required_above_threshold(threshold_hours_per_period)` · `not_required` (`required`) — **implemented in phase 3**; consumed here | the split (§2.4) | every cohort with `overtime_eligible = true` resolves one (phase 0 already asserts); `not_required` cohorts are **listed** in the report (a reported configuration decision, PRD §5.3.8) |
| `ot_rule` | `multiplier(1.25)` · `flat_per_hour` · `same_rate` · `manual_amount` · `none` | resolution and storage only (the bucket side); pricing phase 5 | resolves for every cohort |
| `rest_day_multiplier` *(v1.1)* | `multiplier` (`1.5` monthly · `1.25` shifts · `1.0` daily-wage — per attendance type in each profile, person-resolvable) | resolution and storage | resolves for every cohort; each profile carries a value per attendance type |
| `ph_multiplier` | `multiplier` (`1.5`, person-resolvable, `BR-25`) | resolution and storage | resolves for every cohort |
| `qualifying_day` | `any_basic_hours` (default) · `min_hours_threshold(threshold_hours)` (DD-3) | the flag (§2.6) | resolves for every cohort |
| `fingerprint_exempt_policy` | phase 5 | — | classification runs unchanged for the exempt cohort; the policy declines premiums downstream |

`standard_day_hours` is nullable **by design** (BR-20): its template `default` is JSON `null`, and three of the four seeded profiles store that null — only Shutdown declares `12`. For profile completeness an explicitly present null is a **filled** value when, and only when, the parameter's own schema admits `null` and declares `default: null` (PD-346, which narrowly supersedes PD-121's blanket «a null counts as unfilled» for this case alone); a missing key is still unfilled, and null remains unfilled everywhere else. The completeness warning for a مقطوع cohort without a declared day is phase 5's cross-kind assertion, not this gate.

`INV-16` (D6) is exercised here as a **configuration** test through phase 0's completeness: a shifts profile whose `pay_model.shifts.premium_denominator = 248` while the basic denominator is المطلوب (156 / 144 at GAS) must be rejected with `denominator_inversion`; the plan default (premium = basic denominator) passes; the daily-wage flat 1 JD/h below basic 1.75 raises the acknowledgement warning. The template schema exists since phase 0; the arithmetic that consumes it is phase 5's.

## 4. API

Envelope, idempotency, trace ids, pagination as `CONVENTIONS.md` §4. All under `/api`.

| Method & path | Body → response | Notes |
|---|---|---|
| `POST /classification/run?scope=department\|site\|person\|contract&ref=&period=YYYY-MM` | → `{run_id}`; progress and the summary on `/events` | PRD §12.1. pg-boss job; `Idempotency-Key`; permission `classification.run.execute`. Summary: `record_count`, `changed`, `unchanged`, `halts[]` (subject + both rule ids), `queue_items_opened/closed`, `locked_skipped` (0404, P4-FIX-05 — T09 persists it, T10 publishes it in the SSE/read summary; the POST response itself stays `{run_id}`) |
| `POST /classification/reclassify` | `{attendance_record_id}` → `day_classification` + `trace_id` | synchronous, the path phase 3's `PUT /attendance/{id}` calls in-process; < 300 ms |
| `GET /classification/day?record=` | → row + `resolved_multipliers` + open queue item refs + `trace_id` | field visibility applies to nothing here (hours are not sensitive) but the scope predicate does |
| `GET /classification/person-day?person=&date=` · `?person=&period=` | → `person_day_classification` row(s) with `total_row_count`; CURRENT rows (`superseded_at IS NULL`) unless `include_superseded=true` | PRD §12.1; PD-347 |
| `GET /classification/summary?department=&period=` (also `?contract=`, `?site=`) | → per contract `{actual, basic, overtime_authorised, overtime_unauthorised, rest_day, holiday, ph_allowance, qualifying_days}` as `Hours` strings **and** seconds, plus `totals` and `total_row_count` | computed server-side over the full set (`INV-9`); T-1's totals row and T-4 read this |
| `POST /classification/midnight-ph/{queue_item_id}/decide` | `{chosen_source, reason_code_id, note}` → decision + reclassified row | 422 without reason; 409 if the item is closed or the period locked; audited as sensitive |
| `GET /classification/runs?scope=&period=` · `GET /classification/runs/{id}` | → runs with halts | |
| `GET /traces/{id}` | phase 0 | classification traces share the table and the endpoint |

Errors: `ContinuityViolation` is a 500 with the run halted and the record left at its previous classification (it is a defect, never data). `AmbiguousRuleResolution` / `NoRuleResolves` are 409 with `details.rules` and `details.subject`.

## 5. Frontend wiring

- `app/src/api/classification.ts`: `useRunClassification()`, `useReclassify()`, `useDayClassification(recordId)`, `usePersonDay(person, dateOrPeriod)`, `useClassificationSummary(scope)`, `useDecideMidnightPh()`; all money-free, hours as strings through `<Num kind="hours">`.
- **T-7** (`T07ReviewQueues.tsx`, wired in phase 3 with a generic kind list from the API): add payload renderers under `app/src/pages/attendance/queue-payloads/`: `MidnightPhChoice` (two columns — `overtime_first` / `basic_first` — with the five buckets, the weighted-hours delta, the JOD delta when present, the default marked, a reason code select and *decide* → `useDecideMidnightPh`), `UnauthorisedOvertime` (hours, the cover searched, `not_required`/gate-off note when applicable, link to A-17 to grant retroactively). Locked periods render DS-59.
- **T-1** (`T01MonthlyGrid.tsx`): the totals row's basic / OT (authorised / unauthorised) / rest / holiday columns bind to `useClassificationSummary`; the footer states `total_row_count`; a cell tooltip shows the day's buckets and a "Why this number?" trigger opening the classification trace through the existing `WhyThisNumber` with the adapter. The crossing marker (`BR-5`) gains the split tooltip.
- **T-4** (`T04EmployeeMonth.tsx`): per-contract bucket columns from the summary filtered by contract; a person-day line showing `statutory_overtime` and `concurrency_check_kind` ("day-sum check only — no punch times at this site").
- `app/src/api/traces.ts`: extend the step-kind → layer mapping (§2.10). No change to `src/ui/`.
- No page reads `packages/seed-data` for classification after this phase; the prototype's `buildGridRows` kinds remain only as msw examples.

## 6. Seeds and fixtures

- **Corpus fixtures** (`api/test/fixtures/corpus/<unit>/grid.json`, extracted by the phase-3 extractor from the verification scripts' outputs; created in P4-T01 if absent — python venv with `openpyxl`): per row `{person, contract, attendance_type, pattern, days: [{date, roster_kind, roster_hours, actual_hours}]}` plus the file's own bucket columns as the expected values. Units: `07/jpmc-shadeeh` (D1, D3, D4), `05/cementra-other` (D2 — النجار 496 h; عتويل's two rows), `07/phosphate` (D5, D7), `05/gas` (D6 parameters), `05/cementra-main` (2,586 OT hours, a volume check).
- **Authored fixtures** (`api/test/fixtures/p4/`): the PH-crossing night (A = 14 h, R = 12 h, 6 h inside the PH; both the entry-day-is-PH and the next-day-is-PH orientations); the standard-day cohort (a 40-row slice of the shutdown seed population with no assignments and `standard_day_hours = 12`); the authorisation cases (no cover, partial cover with a ceiling, department `not_required`, a date before the gate); a totals-only site day for `day_sum_only`; two overlapping timed records for `time_overlap`.
- **Profiles**: no new profile; the Shutdown profile gains `classification_source.standard_day_hours = 12`, the Phosphate profile gains the two person-scope D5 rules as seed examples (tagged `example`, not `unconfirmed`).
- **Seed population**: May 2026 for Cementra main and July 2026 for JPMC from `packages/seed-data` grids, so the manual checks in `gate.md` run on data the client recognises.

## 7. Non-functional

| Target | Dataset | Budget | Why |
|---|---|---|---|
| Grid cell edit → persisted + reclassified | any | **< 300 ms** (PRD §7.1) | the synchronous single-record path; no job, no queue round-trip |
| Department-month classification run | 456 × 31 = 14,136 records | **< 20 s** (plan) | so the in-transaction re-run fits inside phase 5's 30 s payroll budget |
| Person-day pass | same | included above | one query per (person, date) group, batched |
| Trace volume | ~20k–34k rows/month | partitioned `resolution_trace` (phase 0) | one trace per classified record per change |

Security: `classification.run.execute` and `classification.midnight_ph.decide` are permissions; decide is `is_sensitive` (reason mandatory, audited). Scope predicates apply to every read. The module's `index.ts` exports only the runner, the summary query and the interfaces; the dependency-cruiser rule forbids any import from `money/*`.

## 8. Deviations from the PRD text

| Where | PRD says | This spec | Why |
|---|---|---|---|
| §3.2.5 columns | `*_hours` | `*_seconds` integers, hours derived at the edge | `CONVENTIONS.md` §3 / `INV-5`: integer arithmetic makes the `CHECK` exact |
| §4.3 `flat_cycle.standard_day_hours` | the declared standard day lives on the pay model | mirrored as `classification_source.standard_day_hours`; phase 5's completeness asserts the two agree | the dependency law: classification cannot read a pay-model parameter without importing payroll's kind semantics; the value is data in the rules engine either way |
| §3.2.8 `rule.kind` | no `classification_source` kind | added (PD-11) | third meeting §2.2: the source is a profile parameter, and only kinds are visible to the completeness check |
| §5.4.3 "both computations, priced" | priced | priced in multiplier-weighted hours by this module; JOD attached through `ClassificationPricer`, registered by phase 5 | the dependency law again; the queue item's shape is fixed now |
| §5.4.2 multipliers | resolved at run time | also **stored** on the row as `resolved_multipliers`, informative only; payroll re-resolves in its snapshot | the trace and the T-7 preview need them before any payroll exists; AD-2 recomputation stays with the snapshot |
| §5.3.5 alerts | attendance module | raised by phase 3, **reconciled** here on the person-day pass | the person-day pass is the only place that sees every contract of the person |
| §3.2.5 | no decision or run entity | `midnight_ph_decision`, `classification_run` | the mandatory choice needs a record; halts need a home |
| §5.4.5 | prose | `concurrency_check_kind` column | "the UI says which check is running" needs a stored fact |
