# Phase 3 — build specification

Types and naming follow `../CONVENTIONS.md` §3–§4. Everything marked `PLAN:` is an addition to the PRD text, with its reason. Durations are **integer seconds**; hours appear only as `Hours` at the edge. All dates are business dates in `Asia/Amman` (`platform/time.ts`).

## 1. Domain model

### 1.1 Ingestion (PRD §3.2.4, kept verbatim where quoted)

```
import_batch(id, legal_entity_id, source_kind, source_file_key, device_id NULL, site_id,
             imported_by, imported_at, window_start, window_end,
             row_count, quarantined_count, status, checksum UNIQUE,
             cleaning_report jsonb, job_id NULL, superseded_by_batch_id NULL)
    source_kind ∈ {biotime_export, biotime_pull, filo_xls, csv_upload, manual}
    status      ∈ {received, parsing, cleaning, completed, completed_with_warnings, failed}
    -- Idempotent: re-importing the same file is a no-op. Files retained in object storage
    -- as evidence (AD-3). BioTime exports carry NO site identity — the import attaches it (FR-ATT-1).
    -- PLAN: source_file_key → stored_object (phase 0). cleaning_report is the summary; the
    --       itemised actions are rows in cleaning_action (below). superseded_by_batch_id is the
    --       only reversal path: batches are reversed by a compensating batch, never deleted (§5.3.7).

punch_event(id, import_batch_id, device_serial, device_name, raw_badge,
            punched_at timestamptz, punch_state,     -- check_in | check_out
            work_code,                                -- FR-EMP-15 step 1: already in the export, unused today
            temperature, mask, data_source,
            person_id NULL, resolution_status,        -- resolved | quarantined | foreign_candidate
            foreign_evidence jsonb,                   -- what made us think so, verbatim
            NATURAL KEY (device_serial, raw_badge, punched_at, punch_state))
    PARTITION BY RANGE (punched_at)   -- monthly; PRD §7.4 (~80k/month ⇒ ~1M/year). Append-only grants.
    -- FR-ATT-2 (FILO) also lands here, synthesised from first-in/last-out rows;
    -- night shifts arrive as two one-sided rows (212/213 observed) and are re-paired.
    -- resolution_status='foreign_candidate': other contractors on the client device (C9).
    -- v1.1 CORRECTION — 'foreign' was a TERMINAL state reached by matching a client
    -- department STRING, which (a) violates PRD-INV-8 in spirit and (b) meant a Tajwal
    -- employee whose department was typed differently left payroll SILENTLY, because
    -- 'foreign' is not 'quarantined' and PRD-INV-18's queue never fired on it.
    -- The string is now EVIDENCE, not a verdict: a foreign_candidate whose badge does
    -- NOT resolve to a person is quarantined into review_queue(foreign_candidate) and
    -- cleared in bulk per device+period; one whose badge DOES resolve to a live Tajwal
    -- person is ALWAYS resolved and raises `department_string_mismatch` instead.
    -- Cleared candidates are retained, never deleted (PRD-INV-10).
    -- PLAN: + entry_date_provisional date (the §3.5 provisional entry day used for identity
    --       validity), + resolution_reason TEXT (unknown_badge | ambiguous_badge | …),
    --       + cleaning_state ∈ {kept, collapsed_duplicate, discarded_noise} — a punch is never
    --       deleted by cleaning; its state changes and a cleaning_action row explains it.
    --       Synthesised FILO events carry data_source = 'filo' and the client department string
    --       in foreign_evidence.department; the check-out clock is kept for phase 7 (C10).

cleaning_action(id, import_batch_id, rule, parameter_value, punch_event_ids bigint[],
                action, detail jsonb, at)
    rule   ∈ {same_state_duplicate, noise_pair, orphan, over_20h_span, roster_aware_pair,
              punch_state_breach, filo_night_repair, manual_pair}
    action ∈ {collapsed, discarded, queued, flagged, paired, monitored}
    -- PLAN (§5.3.3 "every action is itemised in a cleaning report"): the report IS this table.
    --       A test asserts that no punch_event.cleaning_state differs from 'kept' without a row here.

punch_pair(id, in_event_id, out_event_id NULL, entry_date date,
           duration_seconds int,                      -- EXACT. FR-ATT-14.
           pairing_method, origin, confidence, review_item_id NULL)
    pairing_method ∈ {state_machine, roster_window, filo_row, filo_night_repair, manual, suggested, offline}
    origin         ∈ {device, device_repaired, supervisor_typed, roster_suggestion_accepted}  -- PD-673 (PD-206)
    -- origin sits BESIDE pairing_method and is the TRUTH; `source_flag` is derived from it
    -- (FR-ATT-11, PD-673) and it is shown wherever the segment is shown.
    -- BR-5: entry_date = date of the first entry punch, in Asia/Amman, across month end.
    -- PD-673 (R1): BR-5 governs the FIRST segment of a day only. A later segment's entry_date is the
    -- roster day whose window (widened by grace_policy.shift_grouping_tolerance) holds its IN, else the
    -- previous segment's day when the IN is within grace_policy.split_break_max of its OUT, else the
    -- Amman date of the IN — the one shift-grouping rule, shared with pairing and T-6.
    -- Machine-validated at 99.6% (C3: ناجح 31-07 17:44 → 01-08 06:00 credits to 31 July).
    -- PLAN: + in_at timestamptz, out_at timestamptz NULL (denormalised for the grid, the
    --       midnight split in phase 4 and the geographic check); + crosses_midnight bool GENERATED;
    --       + person_id, + employment_contract_id NULL (set by attribution). A manual from-to
    --       entry (PD-12) creates a pair with in_event_id/out_event_id NULL and in_at/out_at set.
```

### 1.2 The record and its layers

```
attendance_record(id, legal_entity_id, person_id, employment_contract_id, site_id, department_id,
                  work_package_id NULL, entry_date date,
                  device_seconds int,                 -- what the machine said
                  payable_seconds int,                -- exact punch seconds + adjustments by default; explicit rounding policy may apply (FR-ATT-12/14)
                  source_flag,                        -- FR-ATT-11: آلي | يدوي | مقترح | مرحّل
                  billable bool, cost_charged_to_department_id,   -- FR-BIL-4
                  out_of_roster bool GENERATED,       -- v1.1, FR-ATT-6: no pattern_day of
                                                      -- kind=work covers this date for this
                                                      -- contract (rest day, PH, or unassigned)
                  status, current_station_id,
                  UNIQUE (person_id, employment_contract_id, entry_date))
    -- FR-ATT-5: bound to four keys — employee, site, contract/title, entry date.
    -- Concurrency plausibility (FR-ATT-5, geographic adjacency) is evaluated against
    -- site.geo — see §5.4.5.
    -- PLAN: out_of_roster cannot be a Postgres GENERATED column (it reads other tables); it is a
    --       stored boolean maintained by a trigger on insert/update and refreshed by the rostering
    --       module's projection refresh (phase 2 emits an event on assignment/override/holiday
    --       change; this phase subscribes). A test asserts it is never stale after either change.
    -- PLAN: + punch_pair_id NULL (the machine or manual pair this record came from),
    --       + manual_in_at timestamptz NULL, manual_out_at timestamptz NULL   -- PD-12, third meeting §2.1
    --       + times_unknown bool DEFAULT false   -- LEGACY rows only: no product path sets it true
    --         after cut-over and a BEFORE INSERT/UPDATE trigger refuses it; the day-sum fallback
    --         and the legacy T-9 print read those rows until WS-G (PD-673 R4)
    --       + captured_at timestamptz, synced_at timestamptz NULL, captured_offline bool,
    --         reference_slice_id NULL, stale_reference bool DEFAULT false   -- §7.2
    --       + out_of_roster_accepted_by NULL, out_of_roster_accepted_at NULL   -- §5.3.8 (1): a
    --         positive supervisor decision; until set, the record is evidence, not payable hours
    --       + suggested_seconds int NULL   -- the SUM OF THE SUGGESTED SEGMENTS for the day, for the diff
    --         and the corner mark; the roster suggests SEGMENTS, not hours (PD-673 R5)
    --       + version int (optimistic concurrency for offline replay conflicts)
    status ∈ {captured, supervisor_signed, client_approved, hr_approved, payroll_intake, rejected}
    -- phase 3 uses captured and supervisor_signed; phase 6 owns the chain and current_station_id.
    -- PRD-INV-7: NO ROW = no record. A row with payable_seconds = 0 is a REDUCED day — segments exist and
    --   an adjustment took the payable to zero (PD-673 R10) — and it still counts where it counts today.
    --   Count predicates read row existence and day kind, never the numeric value.
    -- PD-673 (R10): absence, leave, rest, public holiday and exempt are DAY STATES. No record is created to
    --   express a state and no typed zero-hour record is attendance; every consumer of a zero-hour row
    --   reads the day state, the roster or the segments instead.

attendance_adjustment(id, attendance_record_id, from_seconds, to_seconds,
                      reason_code_id, note, actor_id, at, kind)
    kind ∈ {grace, discretion, approved_reduction, repair}   -- `correction` is RETIRED for new rows (PD-673 R8)
    -- FR-ATT-14: grace is AUTOMATIC and rule-based (default 15 min, adds no hours);
    -- discretion is a PM's reasoned override under BR-16 with a configurable ceiling.
    -- The current practice conflates them; the system must not.
    -- PLAN: + override_id NULL (a discretion above the ceiling is an override, phase 0 entity),
    --       + rule_id NULL, trace_id NULL (which grace_policy/rounding rule applied, §4.5),
    --       + approved_by NULL. payable_seconds = device_seconds → optional configured rounding → Σ adjustments,
    --       recomputed by the payable layer (§2.8), never edited directly. Default is exact seconds.

overtime_authorization(id, legal_entity_id, scope_kind, scope_ref, from_date, to_date,
                       hours_ceiling NUMERIC(10,2) NULL,
                       document_key NOT NULL,          -- object-storage key; the «مستند مساند»
                       reason_code_id, requested_by, authorised_by, authorised_at,
                       status, revoked_by, revoked_at)
    scope_kind ∈ {person_day, person_period, contract_period,
                  department_period, work_package}
    status     ∈ {authorised, revoked, expired}
    -- v1.1, FR-ATT-6 [C] — ABSENT FROM v1.0 ENTIRELY. "Out-of-roster attendance is not
    -- auto-counted; overtime is approved ONLY with an attached supporting document."
    -- Without it every overtime hour in the system is ungated. Corpus exposure at the
    -- observed rate: 2,586 h (Cementra) + 385.5 h (JPMC) in two months.
    -- document_key is NOT NULL BY SCHEMA: an authorisation without its document
    -- cannot exist. See PRD-INV-21 and §5.3.8.
    -- PLAN (third meeting §1.2): + department_id (the department the authorisation is
    --       recognised for; person-scoped authorisations still name one), + consumed_seconds int
    --       (ceiling accounting, written by phase 4's classify), + document_key FK stored_object.
    --       requested_by ≠ authorised_by (segregation, §7.3).

legal_entity + ot_authorization_gate_from date NULL     -- PD-13, third meeting §5.1
    -- NULL = gate off everywhere (pre-go-live); entry_date < gate_from ⇒ policy resolves to
    -- not_required for that day and the trace says why. Set at go-live, audited.
```

### 1.3 Queues, devices, sync

```
review_queue_item(id, legal_entity_id, kind, severity, subject_ref jsonb, site_id, department_id,
                  detected_at, aged_since, due_at, escalates_to_role_id,
                  escalated_at, assigned_to, resolution, resolved_by, resolved_at)
    kind ∈ {unpaired_punch, orphan_out, over_20h_span, over_16h_person_day,
            over_24h_person_day, attribution_ambiguous, unknown_badge,
            foreign_candidate, department_string_mismatch,
            roster_mismatch, midnight_ph_choice, punch_state_breach,
            cross_statement_duplicate, unauthorised_overtime,
            geographic_implausibility, negative_rest_gap, advance_recovery}
    -- v1.1: due_at + escalation are SCHEMA, not process. A queue with aging and no due
    -- date is a queue nobody clears; §1.6's ≤3-working-day close has no other mechanism
    -- behind it. Ageing policy per kind lives in the rules engine (kind=queue_sla).
    -- PLAN: + sync_conflict, ambiguous_badge, stale_reference_disagreement (three kinds §7.2
    --       and §3.5 need and the list lacks), + candidates jsonb NULL (priced computations,
    --       phase 4 fills for midnight_ph_choice), + evidence jsonb (the records side by side),
    --       + blocks_close bool (resolved from queue_sla at detection and re-resolved on rule
    --       activation), + status ∈ {open, deferred, escalated, resolved}, + deferred_until,
    --       defer_reason_code_id, + resolution_kind (kind-specific, e.g. paired | discarded |
    --       accepted_foreign | returned | assigned_contract | acknowledged), + resolution_ref jsonb,
    --       + UNIQUE (kind, subject_ref) WHERE status <> 'resolved' (one open item per subject).
    -- UI label: «إجراءات تحت التحقق» (third meeting §3). The table keeps its PRD name.

device(id, legal_entity_id, serial UNIQUE, name, model, site_id, location, badge_source,
       connection, ip, poll_minutes, enrolled_at, retired_at NULL, notes)
    badge_source ∈ {device, hr_system, manual_upload}      -- FR-ATT-10
    -- A-15. BioTime exports carry the serial; the import attaches site_id from here.
device_pull(id, device_id, started_at, finished_at NULL, status, punch_count, window_start,
            window_end, error, import_batch_id NULL)
    status ∈ {running, succeeded, failed, skipped_no_credentials}
    -- §2.5 / §7.7: every scheduled pull reports per device; silent_since = now − last succeeded.
device_alert_rule(id, legal_entity_id, silent_hours int, escalates_to_role_id, enabled)
device_alert(id, device_id, kind, raised_at, cleared_at NULL, notified_role_id)
    -- PLAN: phase 6 routes these into the notification centre; here they are rows + SSE.

travel_time_matrix(site_a_id, site_b_id, minimum_minutes int NOT NULL, source,
                   PRIMARY KEY (site_a_id, site_b_id), CHECK (site_a_id < site_b_id))
    -- A-20 / FR-ATT-5. Symmetric by construction (ordered pair). Sites absent from the
    -- matrix or without site.geo do not participate (§5.3.5). Seeded from site.geo as
    -- haversine × ROAD_FACTOR 1.35 ÷ AVG_ROAD_SPEED_KMH 65 (PD-123, PD-150), editable;
    -- source ∈ {computed, edited}. The ÷ 70 km/h great-circle form in 0304's COMMENT is the
    -- earlier one and is NOT what the estate carries: Shidiya↔Sahab is 270 min under the
    -- seeded formula, which is spec §6's own figure. No spec takes a number from this prose.

daily_sheet(id, legal_entity_id, site_id, department_id, sheet_date, template_id NULL, status,
            supervisor_signed_by NULL, supervisor_signed_at NULL,
            client_signed_by NULL, client_signed_at NULL, document_key NULL,
            UNIQUE (department_id, sheet_date))
    status ∈ {open, supervisor_signed, client_signed, locked}
    -- FR-ATT-7 (T-2, T-9). Client signature lands in phase 6 (portal). The print view is
    -- generated per client template; PDF rendering is phase 8.

sync_reference_slice(id, legal_entity_id, site_id, department_id, generated_at, payload_key,
                     roster_version_hash, employee_count)
    -- §7.2: the slice served to a tablet: employees in scope · contracts · today's roster slice ·
    -- suggested fill · reason codes · leave state. The response carries generated_at as its age.
sync_outbox_receipt(idempotency_key TEXT PRIMARY KEY, device_client_id, command_kind,
                    received_at, applied_at NULL, result, conflict_queue_item_id NULL,
                    attendance_record_id NULL, captured_at, reference_slice_id NULL)
    result ∈ {applied, duplicate, conflict_queued, rejected}
    -- Replay is idempotent per key; the receipt is what a tablet polls to clear its outbox.
```

## 2. Behaviour

### 2.1 The pipeline stations this phase owns (PRD §5.0)

```
A  punch / upload / suggested fill / manual entry     → punch_event (or a manual punch_pair)
B  clean & pair (EXACT seconds)                       → punch_pair.duration_seconds
C  attribute to (person, contract, entry day)         → attendance_record.device_seconds
D  exact punch seconds by default; apply configured rounding + adjustments → attendance_record.payable_seconds
```

Rounding, when explicitly configured, happens at **D, never at B** — exact device seconds are preserved because the records are potential court evidence (`FR-ATT-14`, AD-3). With no explicit rounding policy, `payable_seconds` starts from the exact punch-derived seconds. Classification (E) is phase 4 and reads `payable_seconds` plus the pair's `in_at`/`out_at`.

### 2.2 BioTime export importer (`FR-ATT-1`)

Parses the exact schema observed in `Transaction_July_2026.xlsx` (analysis §7.1): row 1 `Transaction`, row 2 `From <date> To <date>` (the window), then per-employee **section header lines in column A** matching

```
Employee:\s*(.*?)\[(\d+)\]\s*Position:\s*\[(.*?)\]\s*Department:\s*(.*?)\[(\d+)\]
```

followed by a column header row and punch rows: `Date` (yyyy-mm-dd) · `Time` (HH:MM) · `Punch State` (`Check In`/`Check Out`) · `Mask` · `Temperature` · `Work Code` · `Work Code Alias` · `Serial Number` · `Device Name` · `Data Sources`. Punches are per employee in **descending** date order; the importer sorts. The BioTime ID in the header is `raw_badge` with `kind = biotime_id`; it is a separate space from job numbers (IDs 8–68 with gaps) and is resolved through `person_identifier` scoped to the device's site. **The export carries no site identity**: `device_serial` → `device.site_id` attaches it; an unknown serial fails the batch loudly (no silent import into no site).

- **Idempotency** (§5.3.7): `checksum = sha256(file)`; a second import of the same file returns the existing batch with `result = duplicate`. The file is stored under `imports/<batch>/<original name>` in the object store (evidence, AD-3).
- **Window**: `window_start`/`window_end` from row 2. The scheduled pull requests `[first of month − 1 day, first of next month + 2 days]` on a configurable cadence (`device.poll_minutes`) so month-crossing night shifts are never missed (§2.5); a re-pull is a second recorded `device_pull`; only the PUNCH INGEST is idempotent, on natural keys (PD-255).
- **`PunchSource` interface**: `listPunches(window) → PunchRow[]`. Implementations: `BioTimeExportFile` (this phase, gated), `BioTimeApi` (credentials pending — `device_pull.status = skipped_no_credentials`, alert raised, never a fake success), `FiloXlsFile`, `CsvUpload` (the manual-upload column contract is the BioTime one).
- Data-quality tolerance (L8): mangled Latin names (`ibahemalqwsme`), stray diacritics, text dates — parsed, never a reason to drop a punch; recorded as batch warnings.

### 2.3 FILO client-device importer (`FR-ATT-2`) and its verification unit

`.xls` (BIFF), sheet `First In Last Out`: `Employee ID` (badge) · `First Name` (full name) · `Last Name` (empty) · `Department Code` · `Department` · `Date` (text yyyy-mm-dd) · `Weekday` · `First Check In` (HH:MM) · `Last Check Out` (HH:MM) · `Total Time`. Each row becomes up to two synthesised `punch_event`s (`data_source = 'filo'`, `punch_state` from which side is present, `foreign_evidence = {department_code, department, name}`).

**Night-shift re-pairing** (analysis §8.2, 212 of 213 rows one-sided): group by badge; an **out-only row at date D joins the in-only row at D−1** when `in_clock > out_clock` (the shift crossed midnight); the pair's `entry_date = D−1` (BR-5); `pairing_method = filo_night_repair`; `cleaning_action(rule = filo_night_repair)`. A row with both sides is a same-day pair (`filo_row`); TEJ465's `16:51 → 16:52` is a noise pair under §2.5. Unjoined one-sided rows → `unpaired_punch` / `orphan_out` queue items, never dropped.

**Badge resolution**: `TB###` and `TEJ###` badges resolve through `person_identifier(kind = client_badge, scope = the Attarat device/site)`; the client-department string (`Contractors - Tejwal Housekeeping`, `ITI Contractors - MH Maintenance`, `BMD-HESSB…`, `TOPKEY…`) is **evidence**: a badge that does not resolve → `resolution_status = foreign_candidate` + `review_queue(foreign_candidate)`, clearable in bulk per device + period; a badge that resolves to a live person → **always resolved**, and a department string that disagrees with the contract's department → `department_string_mismatch` (INV-8, INV-18). The department string is also kept for phase 7's billing bucket.

**Verification unit (new, PRD R11)**: `verification-scripts/08-filo/filo_20260815.py` reconstructs, from the raw rows, the 112 in-only, 100 out-only and 1 both-sided rows, joins the night shifts, and reports per badge the reconstructed entry-day pairs; its JSON output is `api/test/fixtures/corpus/filo-aug.json` and the TypeScript importer must reproduce it pair for pair. The unit follows `verification-scripts/07/README.md`'s conventions (exit 0 on match, report beside the script).

### 2.4 Identity resolution (PRD §3.5) — on `entry_date`, never on `punched_at`

```
resolve(device_serial, raw_badge, punched_at):
    site       := device[device_serial].site
    entry_date := provisional_entry_date(device_serial, raw_badge, punched_at)
                  # BR-5: the day of the FIRST entry punch of the shift, in Asia/Amman.
                  # For an out-punch this is the pending in-punch's date; if no in-punch
                  # is pending, it is the punch's own local date.
    device_candidates := person_identifier WHERE kind IN (client_badge, biotime_id)
                                               AND value = raw_badge
                                               AND scope_device_serial = device_serial
                                               AND entry_date ∈ [valid_from, valid_to)
    candidates := device_candidates if any exist else
                  site-scoped matches for device[device_serial].site
    exactly one -> resolved
    none        -> quarantine(unknown_badge)        # NEVER auto-create (INV-18)
    many        -> quarantine(ambiguous_badge)      # never choose among collisions
```

`client_badge` mappings default to the site scope in E-4 and manual identifier entry (PD-686). An operator may explicitly create a device-specific exception; that live device row takes precedence over the site's default for that reader. `biotime_id` remains site-scoped. A collision means the same raw value has validity periods that overlap at the same effective specificity tier: one site-wide tier for the same site, or one device tier for the same reader, across resolver kinds (PD-687). Site and device tiers may coexist by design. Existing same-tier conflicts are quarantined as `ambiguous_badge` and shown in E-4 and T-7 until a person corrects the mapping.

Mapping a badge reprocesses its quarantined punches on every reader covered by that scope (PD-688). A site mapping covers all devices registered to the site; a device exception covers only its named reader. Punch pairing continues to group by raw badge, so an IN from one reader and an OUT from another can form one shift.

The two cases the v1.1 correction exists for are gate tests: a 06:00 out-punch whose badge validity expired at midnight is **paired**, not orphaned; a badge reassigned at month start does not attribute a month-crossing shift to its new holder.

### 2.5 Cleaning engine (`FR-ATT-3`, `FR-ATT-14`) — declared rules, never silent

Parameters resolve through the rules engine (`grace_policy` carries the windows; see §3) and default to the PRD table:

| Rule | Default | Observed (C1) | Behaviour | `cleaning_action` |
|---|---|---|---|---|
| Same-state duplicates within a window | 3 min | **48** in the file, of which **45** can be collapsed (PD-128) | later punch `cleaning_state = collapsed_duplicate` | `collapsed` |
| Sub-minute in/out noise pairs | 5 min | 13 (TEJ465 16:51→16:52, C2) | both `discarded_noise` | `discarded` |
| Orphan punches | — | **148** unpaired of 1,560 (~9.5 %) — 12 orphan-in + 56 orphan-out + 80 stray-in (PD-105) | **review queue with aging. Never dropped.** | `queued` |
| Over-long spans | > 20 h | **13 spans over 20 h, up to 25.87 h** — eleven of them biotime_id 32 (PD-136) | pair created, flagged; never auto-closed | `flagged` |
| Roster-aware pairing | oldest pending in ≤ 20 h | **99.05 %** cell-match gate (1,044/1,054); the separate device-vs-sheet presence comparison remains 99.62 % | auto-pair; residue queued | `paired` |
| Punch-state alternation | — | 1,318 correct vs 14 breaches | monitored, `punch_state_breach` item | `monitored` |

Every action is a row; a test asserts no punch leaves `kept` without one. C6 (علي ابو شوشة: In-no-Out credited 12 h on day 1, 0 on day 30) is why the same state must always produce the same outcome: an in-with-no-out is **always** an `unpaired_punch` item with the roster's expected out-time as the suggested repair, and the supervisor's repair is a `manual` pair with a reason code.

### 2.6 Pairing (exact seconds, entry day)

```
pair(person, punches sorted by punched_at, roster):
    pending := []                      # a LIST, not one slot — see PD-134
    for p in punches (cleaning_state = kept):
        if p.state = check_in:
            pending.append(p)          # never overwrite: §2.5 says a punch is never dropped
        else:  # check_out
            if pending is empty: queue(orphan_out); continue
            ok := [q in pending where (p.punched_at − q.punched_at) ≤ 20h]
            if ok is empty:            # every candidate is too old to close
                pair(in = pending[0], out = p, …) + flag(over_20h_span)
                displaced := pending[1:]
            else:
                pair(in = ok[0], out = p, entry_date = amman_date(ok[0].punched_at),
                     duration_seconds = exact difference, method = state_machine | roster_window)
                displaced := every q in pending EXCEPT ok[0]        # PD-174, see below
            for q in displaced: queue(unpaired_punch, suggested_out = roster window end)   # PD-673 R6: no `stray_in` kind
            pending := []
    for q in pending: queue(unpaired_punch)
```

> **PD-174 — the same defect, one level down, found by implementing the block.** Until 6 Sep 2026
> the `else` branch read `displaced := every q in pending strictly before ok[0]`, and the line
> below it clears `pending` entirely. `pending` is ascending and `ok` is the suffix within the
> window, so «strictly before `ok[0]`» is exactly the candidates that are TOO OLD — and every
> candidate AFTER `ok[0]`, all of them inside the window and all still open, was cleared by
> `pending := []` **without ever being queued**. That is PD-134's own silent drop, surviving
> inside the block PD-134 rewrote to remove it, and §2.5's «never dropped» forbids it in the same
> document. It bites whenever more than one candidate qualifies, which the July corpus does
> repeatedly (id 32's three consecutive check-ins). Correcting it moves **no pinned number** — 706
> shifts, 265 oldest-plausible and 263 naive crossings, 45 collapsed, 13 discarded all hold — it
> only splits the residue correctly, which is why every count-based test was green on both
> readings. Found by the P3-T07 lane, which implemented the literal block, saw what it dropped,
> and reported the deviation rather than applying it silently.

**This block was rewritten under PD-134 and the reason is worth keeping.** It previously held a
single `pending` slot overwritten unconditionally on every new check-in, which contradicted §2.5's
«never dropped» in the same document — and not theoretically: on the July corpus that branch
**deletes nine specific punches** regardless of roster (id 11 row 68, id 12 row 129, id 19 row 327,
id 24 rows 356/384/409, id 32 row 652, id 34 row 734, id 65 row 1556). §2.5's own table above
already said «oldest pending in ≤ 20 h», which is what `extract.py:372-395` implements and what the
block now says; only the code was wrong. Two consequences for anyone asserting against it: the
**shift count is invariant** between a one-slot and a list machine — both give 706, because a
check-out pairs iff at least one unconsumed check-in precedes it — so the two rules can only ever
disagree about **which day** a shift lands on (263 naive vs 265 oldest-plausible) and how the 148
residue **decomposes** (12 + 56 + 80 under this rule; a one-slot machine has no concept of a stray).

`roster_window` is used when Punch State alone is untrustworthy (analysis §7.2 inference 2): the pending-in's expected shift window from phase 2's `pattern_day` and `shift_type` decides whether a same-state punch is a duplicate or a new shift. Under PD-342 the kept-only loop above remains the plain-machine baseline, while `oldest_plausible` may reconsider one adjacent `discarded_noise` IN→OUT pair when the chosen pending-in has one unambiguous roster window and no later kept OUT can still close it within the pairing window. The generic `noise_pair` / `discarded` action remains evidence; a successful override adds `roster_aware_pair` / `paired` and persists `pairing_method = roster_window`, `confidence = roster_assisted`. Distinct concurrent shift windows mean no assistance. A shift crossing midnight is one pair on its entry day (**263 in July under the naive machine and 265 under the rule above**, as the paragraph three lines up already says and as `TRANSACTION_JULY.expected` carries under both names; 9 across July→August under either, e.g. ناجح 31-07 17:44 → 01-08 06:00 → 31 July). `confidence` ∈ {machine, roster_assisted, manual}.

On the real import path, resolution is staged to avoid a circular dependency: kept punches are dated by the plain machine first (PD-284); each discarded-noise punch is identity-resolved on its own local day; then the roster-aware machine runs with those verdict identities and any punch whose formed shift has a different entry day is resolved again through `ResolutionService` on that final day. Identity is never copied from an adjacent punch, so a badge reassignment at midnight remains date-correct. Collapsed duplicates are never pairing candidates and remain outside this bootstrap.

> **The «260» this sentence carried until P3-T03b wave 2 was the last survivor of the pre-correction set** (PD-119, `gate.md` §2a). R-27 corrected `spec.md:265`, `:267` and `:293`; this line and §6's fixture note were missed, which left the document contradicting itself two lines apart — 263/265 in the paragraph above, 260 in the paragraph below. Found by the `c1` lane, which had been told to quote counts from `TRANSACTION_JULY.expected` and never from prose, and reported it rather than using it.

### 2.7 Attribution (`FR-EMP-15`) → `attendance_record`

```
attribute(pair, person, entry_date):
    1. pair.in_event.work_code maps to a contract            # switchable per site
    2. exactly one active contract whose roster window contains in_at
    3. exactly one contract active on entry_date               # the overwhelming majority
    4. -> review_queue(attribution_ambiguous)                  # supervisor classifies; the
                                                               # configurable fallback is OFFERED
                                                               # in the queue, never applied
```

On resolution the record is upserted on `(person_id, employment_contract_id, entry_date)`: `device_seconds = Σ pairs' duration_seconds` for that key (two pairs on one entry day sum), `source_flag = آلي`, `site_id/department_id` from the contract, `billable` from the contract's default. A pair whose contract changes on re-attribution moves; the old record's seconds are recomputed, never left behind. `out_of_roster` is set by the trigger (§1.2).

### 2.8 The payable layer (`FR-ATT-12`, `FR-ATT-14`)

`payable_seconds` is a function, recomputed whenever an input changes and recorded with a trace:

```
payable(record):
    r     := resolve(rounding, record, entry_date)       # explicit policy; absent/superseded legacy default = exact_minutes/per_day
    base  := r.enabled AND r.applied_at = per_day ? round_symmetric(device_seconds, r) : device_seconds
             # per_month_total: the month rollup (phase 5) rounds the sum; the day stays exact
    grace := resolve(grace_policy, record, entry_date)
    for adj in adjustments ordered by at:  base := base − adj.from_seconds + adj.to_seconds
    return base
```

- **Grace** is automatic: when the day's **first IN** ≤ `shift_window_start + lateness_grace_minutes`, the day carries no lateness flag and no lateness deduction from its basic hours (PD-673: lateness is the first IN against the shift start, early leave the last OUT); it **adds no hours** to `payable_seconds` beyond `device_seconds`. It is written as an `attendance_adjustment(kind = grace, from = to)` so the trace shows it applied.
- **§2.11 has ONE write path, and it writes segments (PD-673, 2 Oct 2026 — supersedes the two-write-path clause of 6 Sep 2026, PD-206, PD-207, PD-215).** Manual entry is always **one or more complete segments** `[in_at, out_at)`; a `seconds` body no longer exists online (PD-209: body shapes are segments), and `times_unknown` is never set `true` by any product path after cut-over — a BEFORE INSERT/UPDATE trigger refuses it (PD-673 R4), so a totals-only record is a **legacy row** read on the day-sum fallback until WS-G. Each segment gets an `origin`; `source_flag` is **derived** from it (FR-ATT-11, PD-673) and never typed by the caller. `accepted_suggestion` decides only the origin: a submission equal to the server's fresh suggestion is `roster_suggestion_accepted`, any difference is `supervisor_typed` with a mandatory reason (PD-586 as amended). Both channels, with one body shape, run through the one composition in `operations/attendance/offline/offline-capture.ts` (PD-180), which is why both channels write `pairing_method = 'manual'` (PD-206): the channel is carried by `captured_offline`, `reference_slice_id` and `stale_reference`, never by the pairing method; the offline outbox keeps a legacy parse arm that routes to `sync_conflict`. An existing record on `(person_id, employment_contract_id, entry_date)` is a `409 AttendanceRecordExists` online for any body shape (PD-208) and a `conflict_queued` receipt offline.
- **Discretion** is a human act (`kind = discretion`): reason code and note mandatory; `to_seconds − device_seconds ≤ discretion_ceiling_hours`, measured above the day's effective segment seconds, **on every origin — `آلي`, `مصلح`, `يدوي` and `مقترح` alike** (PD-673 R8, PD-270 as amended); above the ceiling the adjustment is refused unless it is attached to an approved `override` (phase 0 entity, BR-16). A **raise is no longer a `correction`** on any source, and a segment edit that lengthens time beyond its evidence is refused and must be written as a discretion. `first_day_back_allowance` is its own reason code. `approved_reduction` is the other new kind: reason and approver.
- **Correction is retired for new rows** (PD-673 R8, superseding PD-615): a correction of what happened is a **segment** change, and superseding device evidence is a T-6 act only. **Repair** records a manual pairing; both carry reason codes.
- The corner mark on T-1 renders when any adjustment of kind ≠ grace exists.

### 2.9 Alerts on the person's day (`FR-ATT-9`, §5.3.5, §5.4.5)

Computed on `Σ payable_seconds` over **all contracts and statements** of the person on `entry_date` (عتويل's 16 h days never trip a row-level alert): `> 16 h` → `over_16h_person_day` (alert, never block); `> 24 h` → `over_24h_person_day` (hard flag, `severity = critical`). `over_20h_span` is per pair. Concurrency (`FR-EMP-2`) is three-way where times exist: same-instant overlap across contracts → `attribution_ambiguous`; impossible day total → the 24 h flag; **geographic implausibility** → two records of one person at two sites whose `in_at` separation is shorter than `travel_time_matrix.minimum_minutes` → `geographic_implausibility` with both records in `evidence`, never an automatic rejection (a badge-sharing or clock-drift explanation exists and only a human has it). On a **legacy `times_unknown` record** the check degrades to the day-sum and the UI says so (PD-673: the day-sum fallback is legacy rows only — R4; and effective segments of one person never overlap, because overlap is a DB exclusion constraint, not a query — PD-585, R7).

### 2.10 Suggested fill («المقترح») and out-of-roster

`suggest(contract, date)` = **suggested segments**, from one dated derivation over phase 2's existing window resolution (`rostering_shift_windows()`), never a second implementation of the override-first precedence (PD-118) — and only on a contract-day whose `rostering_day().day_kind` is `work`, the same gate `rostering_suggested_seconds()` applies: rest, public holiday, `not_rostered` and `not_employed` get no suggestion, and a coverage-exception day uses its own window (24 h included). A 12 h shift suggests 12 h as one segment, not 8. Where no window resolves (a work day with no shift type, a boundary half with no handover, windows that disagree across the person's contracts) the suggestion is **null with a reason** and the day needs typed segments; the WS-A derivation spike fixes the exact list, double-shift transition days included (PD-673 R5). T-2/T-3/T-10 pre-load it; T-1's `Ctrl+D` fills it down; accepting it requires the submitted segments to **equal the server's fresh suggestion at submit time** — equality gives origin `roster_suggestion_accepted` (`source_flag = مقترح`, `suggested_seconds` recorded) and any difference gives `supervisor_typed` with a mandatory reason (PD-586 as amended). A suggestion is never device evidence. A record on a date with no `work` pattern day is `out_of_roster`; it is captured and (in phase 4) classified — evidence, never suppressed — but it becomes payable hours only when a supervisor sets `out_of_roster_accepted_by` (a positive decision on T-2/T-1, rendered violet-200).

### 2.11 Manual from-to entry (third meeting §2.1, PD-12)

The customer's correction is binding: manual entry is **from-to like BioTime**, not total hours. `POST /attendance/manual {contract_id, entry_date, segments: [{in_at, out_at, ends_next_day?}], accepted_suggestion, reason_code_id, note}` creates one `punch_pair(method = manual, in_at, out_at, duration = exact, origin)` per segment — several segments on one day are a split shift, not two entries — and the record, whose `source_flag` is derived from the segment origins. `out_at < in_at` clock-wise means the shift crossed midnight and the entry day stays the in-day; `out_at = in_at` is **only** spelled `out_at = in_at` plus `ends_next_day = true` and means 24 h (PD-673 R1: a segment may cross midnight and may last up to 24 h, and the equal-clock refusals in the input validators are amended to accept that one form and nothing else). The segments feed the same alerts and the phase-4 midnight split. **F2 on T-1 is the segment editor and the hours mode is removed** (PD-673): the cell opens the day's segments — from and to per segment, plus a new-segment row for a split — and reason and note ride on the adjustment when the record already exists, which is an adjustment, not a new entry. Name search-as-you-type, `Enter` down, `Tab` along the day axis, `Esc` revert, immediate re-sort.

### 2.12 The T-1 grid contract (PRD §6.4.1)

- **A row is a contract**; rows of one person group under a name header carrying the person's day totals and the >16 h / >24 h alerts.
- **A cell carries four facts** with precedence: value (payable hours, `font-mono`, LTR, 1 dp; **blank = no record, `0` = a recorded zero** — INV-7) · background tint (absence red-200 · approved leave sky-200 · PH amber-200 · rest slate-200 · out-of-roster violet-200 — owner, 27 Sep 2026) · corner mark (adjustment/override) · underline (source: solid آلي · dashed يدوي · dotted مقترح · double مرحّل). Site colour is on the group header. Locked cells (closed period, phase 5) use DS-59 and a «مقفل» column state.
- **Totals are part of the payload**, computed server-side over the full set with `total_row_count`: per row actual · المطلوب · basic · OT authorised / unauthorised · rest · holiday (basic/OT/rest/holiday come from phase 4 and are `null` until it lands — rendered as «—», never as 0); per column department day total and headcount present.
- **A night shift renders once on its entry day** with a crossing marker; the BR-5a split (phase 4) appears in the tooltip and the trace.
- **Paste from Excel**: `POST /attendance/paste {department, period, anchor: {contract_id, day}, block: string[][]}` matches by position, validates cell by cell (a `06:00-18:00` cell is a **segment cell** and creates segments; a **numeric** cell is refused on a blank day and, on an existing record, means an explicit `discretion` / `approved_reduction` with its own reason — never a typed attendance time, PD-673 R4/R8), and returns a **diff** `{diff_id, rows: [{contract, day, before, after, status ∈ {same, change, locked_conflict, invalid}}], total_row_count}` and **applies nothing**; `POST /attendance/paste/{diff_id}/apply` applies the `change` rows only, each as a manual segment entry or an adjustment with the paste as its reason.
- **Scale**: 456 × 31 = 14,136 cells; row virtualization; sticky name column and day header; the §7.1 budget is measured at this size.

### 2.13 Review queues («إجراءات تحت التحقق»)

Detection rules by kind (this phase's eleven):

| Kind | Detector |
|---|---|
| `unpaired_punch` / `orphan_out` | §2.6 residue |
| `over_20h_span` | pair duration > 20 h |
| `over_16h_person_day` / `over_24h_person_day` | §2.9 |
| `attribution_ambiguous` | §2.7 step 4 |
| `unknown_badge` / `ambiguous_badge` | §2.4 |
| `foreign_candidate` / `department_string_mismatch` | §2.3 |
| `roster_mismatch` | three-way comparison (§2.17) beyond tolerance — finished months only, after each import and on an hourly sweep; band from `grace_policy` (PD-546) |
| `punch_state_breach` | two consecutive same-state punches not collapsed |
| `geographic_implausibility` | §2.9 |
| `sync_conflict` / `stale_reference_disagreement` | §2.15 |

`midnight_ph_choice`, `unauthorised_overtime`, `cross_statement_duplicate` (phase 4), `negative_rest_gap`, `advance_recovery` (phase 5) reuse the table. On creation: `due_at = detected_at + queue_sla.due_after_hours`, `escalates_to_role_id`, `blocks_close` from the resolved `queue_sla` rule; an hourly pg-boss job escalates overdue items (`escalated_at`, `status = escalated`, a `device_alert`-style row + SSE now, the notification centre in phase 6). Actions: assign, defer (reason code + until), escalate, resolve with a kind-specific `resolution_kind`; every action is audited. Candidates, when present, render side by side **priced** (phase 4 supplies the amounts).

### 2.14 Overtime authorisation (`FR-ATT-6`, §5.3.8, third meeting §1.2)

- **Creation**: multipart `POST /overtime-authorizations` with the document; the object is stored first, the row second, in one transaction — a row without `document_key` is impossible (INV-21). Fields: person / department / contract / period / work package (the `scope_kind`), `from_date`–`to_date`, `hours_ceiling`, `reason_code_id`, `requested_by` (≠ `authorised_by`). Retroactive person-day authorisations use the same entity.
- **Per-department enablement**: the `ot_authorization` rule kind targets departments: `required` (default) · `required_above_threshold` (`threshold_hours_per_period`) · `not_required` (legacy; the choice is reported on the completeness report). «أي واحد بطلع نص ساعة زيادة بصير بده إضافة» is `required_above_threshold`.
- **Recognition eligibility** per employee and department: a contract with `overtime_eligible = false` (BR-21) records the hours and grants nothing; a department resolved to `not_required` prices without cover.
- **Gate-from** (PD-13): `resolvePolicy(record)` returns `not_required` with trace reason `pre_gate_date` when `entry_date < legal_entity.ot_authorization_gate_from`; NULL = off. The parallel-run months therefore evaluate with the gate off.
- **Coverage** (called by phase 4): `cover(record, date) → {policy, remaining_hours, authorization_id}` over authorisations whose scope contains the record and whose period contains `date`, status `authorised`, ceiling minus `consumed_seconds`. The outstanding list (`GET /overtime/unauthorised`) is the queue kind filtered to the caller's scope.

### 2.15 Offline capture and sync (§7.2)

- **Reference data** `GET /sync/reference-data?site=&department=&as_of=` → the slice (employees in scope · contracts · the day's roster slice and suggested fill · reason codes · leave state) with `generated_at`; the tablet stores it in an IndexedDB **cache** store (disposable) and shows its age on T-11.
- **Outbox**: every offline command (`manual_entry`, `adjustment`, `sheet_sign`) is written to a separate IndexedDB **outbox** store first, with a client-generated idempotency key, `captured_at`, and the `reference_slice_id` it was captured against; the app renders from the outbox + cache so a restart loses nothing. **Outbox written first, synced first; cache disposable** (iPadOS eviction).
- **Replay**: `POST /sync/outbox {device_client_id, commands[]}` applies in order; each command is idempotent by key (`sync_outbox_receipt`); the server is authoritative. **Conflict** (the same person-day edited centrally since the slice's `generated_at`, detected by `attendance_record.version`) → the command is **not** applied; a `sync_conflict` item holds both versions; never last-writer-wins on money-bearing data.
- **Staleness — degrade, never refuse**: when the slice is older than `staleness_window_days` (default 7), capture still works; suggested fill is shown greyed with its age and not pre-applied; records carry `stale_reference = true` and `source_flag = يدوي`; on sync they are re-validated against the authoritative roster and any disagreement → `stale_reference_disagreement`. T-11 warns as the age approaches the window **while a connection exists** and offers a one-tap refresh.
- Records created offline keep `source_flag` and carry both `captured_at` and `synced_at`; the audit event records both.
- Tablet provisioning guide (`docs/ops/tablet-provisioning.md`): install as PWA, storage persistence request, sync-before-you-drive, what T-11's numbers mean.

### 2.16 Devices, pulls, health (§2.5, §7.7)

A pg-boss cron per device (`poll_minutes`) runs `PunchSource.listPunches` for the overlap window, records a `device_pull`, and imports through §2.2. `GET /devices/health` returns per device: last successful pull, punches in the last 24 h, consecutive failures, `silent_since`; a device silent longer than `device_alert_rule.silent_hours` raises a `device_alert` (a silent device is indistinguishable from a site with no attendance). `GET /metrics/attendance` returns §7.7's business metrics: open items by kind and age, quarantined badges, unpaired rate (target ≥ 99 % paired), import durations.

### 2.17 Mismatch and roster-vs-actual (T-13, T-14; validation §7-11; third meeting §4.1)

- **T-13** three-way per contract-month: assigned pattern hours (phase 2 projection) · client-declared coverage (`client_roster_declaration`, phase 2) · actual (Σ `payable_seconds`); a configurable tolerance; beyond it a `roster_mismatch` item. Reference cases: JPMC rest-day shifts, Tadamon 260 vs 310.
- **T-14** roster vs actual, two levels: **department** (every contract: roster hours by day vs actual by day, deviation cells highlighted) and **employee** (one month, two facing rows per contract). A comparison and deviation view, independent of the entry grid though similar in shape; day axis LTR; totals with row counts.

## 3. Rules engine touch points

| Kind | Parameters (defaults) | Implemented here | Completeness assertions |
|---|---|---|---|
| `rounding` | `granularity ∈ {exact_minutes, nearest_quarter, nearest_half, nearest_hour}` (`exact_minutes`, one-second resolution), `applied_at ∈ {per_day, per_month_total}` (`per_day`); **symmetric only** — no `always_up`/`always_down` value exists. Non-exact modes require an explicit policy. | §2.8 | every cohort resolves one |
| `grace_policy` | `lateness_grace_minutes` (15), `discretion_ceiling_hours` (1.0), `first_day_back_allowance_reason_code`, `duplicate_window_minutes` (3), `noise_pair_minutes` (5), `max_span_hours` (20), `pairing_window_hours` (20), `roster_mismatch_tolerance_hours` (24, PD-546) | §2.5, §2.8, §2.17 | every cohort resolves one; ceiling ≥ 0 |
| `ot_authorization` | `mode ∈ {required, required_above_threshold, not_required}` (`required`), `threshold_hours_per_period` | §2.14 (policy + cover; classification in phase 4) | every cohort with `overtime_eligible = true` resolves one; `not_required` is listed as a reported choice |
| `queue_sla` | per kind: `due_after_hours` (48), `escalates_to_role` (department head), `blocks_close` (false except `unauthorised_overtime`, `negative_rest_gap` → true) | §2.13 defaults; UI in phase 6 | every queue kind has one |
| `classification_source` | registered in phase 0; read in phase 4/7 | — | — |

Site profiles (phase 0) already carry values for these kinds; this phase makes them resolve for real and adds the gate fixtures.

## 4. API

Envelope, idempotency, trace ids, pagination as `CONVENTIONS.md` §4. All under `/api`. Every list carries `total_row_count`; every bulk write returns a preview first.

| Method & path | Body → response | Notes |
|---|---|---|
| `POST /imports` | multipart `{file, source_kind, device_id?, site_id?}` → `import_batch` + `job_id` | checksum duplicate → 200 with `result: duplicate`; cleaning runs inline after `ingest()` commits (P3-T24) and T-5 POLLS the cleaning report — the SSE progress here is superseded by PD-292 |
| `GET /imports?site=&device=&status=&source_kind=&from=&to=&page=` · `GET /imports/{id}` · `GET /imports/{id}/cleaning-report` · `POST /imports/{id}/rerun` | `listImportsQuerySchema` is the shape (PD-159); PD-317: ordered `imported_at DESC, id DESC`, paged at 50, `from`/`to` inclusive Asia/Amman dates on `imported_at`, totals over the full filtered set. The rerun answers 200 `{batch, job_id, reparsed}` and runs PD-318's steps 0–5 over the batch's existing stations; a `superseded` or in-flight batch is 409 `ImportBatchNotRerunnable`; `reparse` on a batch with no stored file, or a `filo_xls` one, is 422 (P3-T32) | the report = `cleaning_action` rows grouped by rule + quarantined punches |
| `GET /punches?person=&date=&include_cleaned=` (PD-319: `date` is the ENTRY day, BR-5; `include_cleaned` narrows `rows` only; `pairs` travel with the rows; P3-T32) · `GET /punches/unresolved?device=&period=` · `POST /punches/pair` | `{in_event_id, out_event_id, reason_code_id, note}` → `pairing_method = 'manual_pair'` (PD-135; `'manual'` is refused by `punch_pair_manual_has_no_events` when either event id is present) | T-6 repair keeps the real punch and types the missing instant within `max_span_hours` (24 h where the roster window is 24 h); the completed segment's `origin = 'device_repaired'` (PD-673 R6, PD-587/PD-622) and it is refused in a closed or proposed month (PD-565). No punch is deleted or re-timed; the pair supersedes, and the superseded segment stays readable (R2) |
| `GET /attendance/grid?department=&period=` | → `{groups: [{person, alerts, totals, rows: [{contract, cells: [{day, hours, kind, source, adjusted, crosses_midnight, locked, out_of_roster, record_id}], totals}]}], column_totals, total_row_count, locked_days}` | the T-1 payload; hours are strings with 1 dp or `null` |
| `POST /attendance/manual` | `{contract_id, entry_date, segments: [{in_at, out_at, ends_next_day?}] (1..n), accepted_suggestion, reason_code_id, note}` → record | PD-12 + PD-673 (the `seconds` arm is **removed**; the offline outbox keeps a legacy parse arm that routes to `sync_conflict`); 409 if a record exists (use `PUT …/segments`) |
| `PUT /attendance/{id}/segments` (replaces the from-to arm of `PUT /attendance/{id}`) | `{segments, reason_code_id, note, expected_version}` → record | refuses a segment that overlaps an effective device segment (409, «استخدم T-6») or lengthens past its evidence (R7, R8) |
| `POST /attendance/{id}/adjustments` (replaces the `to_seconds` arm) | `{kind: discretion \| approved_reduction, to_seconds, reason_code_id, note, override_id, expected_version}` → record + adjustment | reason required; BR-16 ceiling on EVERY origin; 422 above ceiling without an override; 409 while a `segment_conflict` is open (PD-673 R8) |
| `POST /attendance/paste` · `POST /attendance/paste/{diff_id}/apply` | block → diff; apply → applied rows | **applies nothing** on the first call; segment cells create segments, numeric cells are discretions |
| `POST /attendance/suggest?department=&date=` | → `[{contract, segments, suggested_seconds, kind, reason?}]` | no write; `segments` is null with a `reason` where the roster cannot express one (PD-673 R5) |
| `POST /attendance/{id}/accept-out-of-roster` | `{reason_code_id?}` | supervisor permission |
| `GET /attendance/person-month?person=&period=` | → per-contract strips + person-day totals + alerts | T-4 |
| `GET /attendance/roster-vs-actual?department=&period=` · `?person=&period=` | → T-14 payload | |
| `GET /api/attendance/mismatch?period=&site=&department=&person=&contract=&tolerance_seconds=&mismatch_only=` | → T-13 rows | **Take the shape from `mismatchQuerySchema` (`grid.ts:684-700`), never from this row's earlier prose: it is a `strictObject` with no `scope` and no `tolerance`, and `tolerance_seconds` is integer SECONDS while T-13's slider is in hours. PD-159** |
| `GET /api/overtime-authorizations/policy-report?period=` | → `OtPolicyReportResponse` (`authorisation.ts:649-685`) | Added under PD-145 — the type was fully declared and no row returned it, so `per-department-policy`'s «`not_required` appears on the completeness report» was unwritable as HTTP |
| `GET /api/attendance/{id}` | → `attendanceRecordDetailSchema`: record id/version/date/device and payable seconds, persisted adjustments in `(at, seq, id)` order, `trace_id` | PD-145 / BD-A29. Scoped by legal entity; each successful read writes one `attendance_record` read audit event. The history exposes stored `from_seconds`/`to_seconds`, reason, note and actor under field visibility. No historical ceiling is inferred from today's rule because migration 0301 stores no ceiling snapshot. |
| `GET /review-queue?kind=&age=&overdue=&assigned=&site=&department=` · `GET /review-queue/{id}` | → items with `evidence`, `candidates`, `due_at`, `blocks_close` | |
| `POST /review-queue/{id}/assign` · `/defer` · `/escalate` · `/resolve` | `{assignee}` · `{until, reason_code_id, note?}` · `{}` · `{resolution_kind, resolution_ref, reason_code_id?, note?}` | audited; discard requires a trimmed reason of at least three characters, stored as `resolution_note` and audit reason; defer note is stored as `defer_note`; resolve validates `resolution_kind` per kind |
| `POST /overtime-authorizations` | multipart `{document, scope_kind, scope_ref, department_id, from_date, to_date, hours_ceiling?, reason_code_id, requested_by}` → row | **document REQUIRED** (422 without it, and the schema would reject it anyway) |
| `GET /overtime-authorizations?scope=&period=` · `POST /overtime-authorizations/{id}/revoke` · `GET /overtime/unauthorised?scope=&period=` | | |
| `GET /devices?site=&connection=&include_retired=` (P3-T32, PD-320: ordered `site_name_ar, site_id, name, id`; totals over the registry narrowed by site/connection and NEVER by `include_retired`; behind `attendance.device.manage` OR `attendance.import.run`, PD-316) · `GET /devices/health` · `POST /devices/{id}/pull` (P3-T12) · `POST /devices` (201) · `PUT /devices/{id}` · `POST /devices/{id}/retire` · `GET/PUT /devices/alert-rules` (**Landed P3-T31, PD-328…PD-330** — declared before `PUT :id`; a retired device is 409 `DeviceRetired`; an omitted rule is disabled, never deleted) · `GET /metrics/attendance?period=&site=` (**Landed P3-T31, PD-333**, behind `attendance.metrics.read`) | | pull → `device_pull`; no credentials → `skipped_no_credentials`; the `silent` raiser is `reconcileDeviceSilence(tx, asOf)` through the barrel, no cron (PD-332/PD-278) |
| `GET /travel-matrix?site=` (**Landed P3-T31, PD-331**: rows scoped on both sites, `?site=` a pure filter, totals entity-wide over LIVE sites) · `PUT /travel-matrix` | `[{site_a, site_b, minimum_minutes}]` → matrix | symmetric; audited |
| `GET /api/daily-sheets?department=&site=&date=|from_date=&to_date=&status=` · `GET /api/daily-sheets/{id}/print` · `POST /api/daily-sheets/{id}/sign` | → `ListDailySheetsResponse` · `DailySheetPrintView` · the updated `DailySheetRow` (200) | **Landed P3-T27 (PD-322…PD-326).** The single-department, single-day read MATERIALISES the sheet (PD-323); the sign is 409 `DailySheetAlreadySigned` on a signed sheet; supervisor signature here; client in phase 6. **Assigned to P3-T13 with `SyncModule` under PD-145** — the three routes were in no task's file list, and `0305` is one migration. Note the verbs: printing is a GET, signing is a **POST** |
| `GET /sync/reference-data?site=&department=&as_of=` | → slice + `generated_at` | returns its own age |
| `POST /sync/outbox` | `{device_client_id, commands: [{idempotency_key, kind, payload, captured_at, reference_slice_id}]}` → `[{idempotency_key, result, record_id?, conflict_item_id?}]` | idempotent per key; conflicts queued |
| `GET /sync/status?device_client_id=&since=&limit=` | → `SyncStatusResponse` (receipts newest first, whole-history totals, `open_conflicts`, `last_synced_at`, `latest_reference_slice`) | **Landed P3-T27 (PD-327).** Guard `attendance.sync_status.read`; a device outside the caller's scope is 404 |
| `GET /metrics/attendance` | → §7.7 metrics | |

## 5. Frontend wiring

Hooks live in `app/src/api/attendance.ts`, `devices.ts`, `authorisations.ts`, `sync.ts`. Device classes per §6.0; touch screens pass `touch` to the primitives (DS-54); T-1 keeps DS-56 on desktop.

- **T-1**: `useGrid(department, period)` replaces `buildGridRows`; the existing windowed rendering becomes real row virtualization (TanStack Table + virtualizer); the F2 editor is the **segment editor** — it posts segments (`useManualEntry`) or an adjustment (`useAdjust`), and the **hours mode is removed** (PD-673; the default of today, hours with a from-to drawer behind it, is gone); `Ctrl+D` uses `useSuggest`; paste → `usePasteDiff` → the existing diff table → `useApplyPaste`; totals from the payload only (delete the client-side re-derivation); locked columns from `locked_days`; the `overrides` local map is removed.
- **T-2 / T-3**: `useDailySheet` / week; suggested fill pre-loaded from the payload; exceptions (out-of-roster, alerts) marked; **segment rows, not hours** (PD-673; study §20): each row shows the suggested segment as IN/OUT and Enter accepts it; editing opens a segment sheet (two ≥ 44 px time inputs per segment, add-segment); exempt rows are greyed with nothing to fill; device or mixed days are read-only with a link to T-6; the hours shown are derived. Today both screens are hours-only (the study §8 disagreement this closes); sign-off → `useSignSheet`; after signing the sheet is DS-59 locked.
- **T-4**: `usePersonMonth`; per-contract strips; conflict marks from the person-day layer.
- **T-5**: `useImports`, upload → job progress via `/events`; cleaning report tabs (quarantine, repaired, duplicates) from the report endpoint; re-run.
- **T-6**: `usePunches(person, date)`; the 24 h timeline stays LTR; manual pairing posts `usePair`; repair history from the audit endpoint.
- **T-7**: title and sidebar label «إجراءات تحت التحقق»; kind rail counts from `useQueueKinds`; items from `useQueue(filters)`; actions assign/defer/escalate/resolve; the foreign-candidate accept/return maps to `resolution_kind`; candidates render when present (priced in phase 4).
- **T-8**: adjustment form → `useAdjust` with ceiling feedback from the 422 details; recent adjustments from `GET /attendance/{id}` history.
- **T-9**: print view from `/daily-sheets/{id}/print` in a new tab; supervisor signature block live, client block rendered pending.
- **T-10 / T-11**: the PWA (`app/src/pwa/`: service worker registration, Dexie stores `cache` and `outbox`, `sync.ts` replay loop, online/offline detection); T-10 renders from local stores; T-11 shows outbox depth, reference age vs window, last sync, conflicts (`useQueue({kind: 'sync_conflict'})`), one-tap refresh.
- **T-12**: `useDeviceHealth`; alert rules editor; manual pull button.
- **T-13**: `useMismatch(scope, period, tolerance)`. **T-14** (new file `T14RosterVsActual.tsx`): department and employee modes (`Segmented`), day axis LTR, two facing rows per contract, deviation tint, `RowCount` footer; registry row added.
- **A-15**: device CRUD; unresolved badges per device with "assign to person" → phase 1's identifier endpoint. **A-17**: list, create with the multipart document (RHF + Zod; the document field is required in the schema), revoke, outstanding list. **A-20**: matrix editor with symmetric update, resulting detections from the queue.
- `app/src/nav/screens.ts`: T-14 row; T-7 title; permissions `attendance.*`, `devices.*`, `authorisations.*`.

## 6. Seeds and fixtures

- **Corpus fixtures** (extracted once by Python in the venv, committed as JSON under `api/test/fixtures/corpus/`): `transaction-july.json` (every punch row of `Transaction_July_2026.xlsx` with the section-header employee id, department, device serial; plus the expected pathology counts: **798/762, 148 unpaired, 48 same-state adjacencies of which 45 are collapsible, 13 noise pairs, 263 naive / 265 oldest-plausible midnight crossings, 9 month crossings** — read them from `TRANSACTION_JULY.expected`, never from this sentence); `filo-aug.json` (the 213 FILO rows and the reconstructed night pairs from the new unit); `phosphate-july-cells.json` (the daily attendance cells of `Phosphate_Salary_7_2026.xlsx` — the export carries **37** distinct BioTime ids, of which this file maps **34** to Phosphate salary rows, from `verification-scripts/07/transaction-fingerprint/`); `tadamon-site-vs-salary.json` (C8). The extraction script lives in `verification-scripts/08-filo/` and `api/test/fixtures/corpus/extract.py`; the JSON is the test input, the xlsx never is (CI has no openpyxl).
- **Corpus identities** for the gate: the tests create their own `person` + `person_identifier(kind = biotime_id, scope = **site**)` rows (PD-133; PD-686 — both Phosphate readers are one installation at one site, and 17 of the 37 ids punch on both) for the **37** BioTime IDs (PD-131; `gate.md:93` — 34 of them map to Phosphate salary rows, which is a different count) and the 120 FILO badges from the fixtures (the seed population is fictional and must not be linked to real names); the Attarat device and the two Phosphate devices are created by the test with their real serials.
- **Seed additions** (`packages/seed-data` → `api/db/seed`): `device` from `DEVICES` (ten devices with sites, models, poll minutes), `device_alert_rule` (silent 6 h → operations), `travel_time_matrix` computed from `site.geo` for the eight seed sites (Shidiya ≈ 270 min from Amman-side sites, Attarat ≈ 135), `import_batch` history from `IMPORT_BATCHES`, `queue_sla` values aligned to PRD §4.3 (48 h, department head; `blocks_close` true only for `unauthorised_overtime` and `negative_rest_gap` — the prototype's other `true`s are dropped), a generated month of punches and records for every seed contract (deterministic, `seeded()`), a few authorisations with a placeholder PDF document, ten open items per queue kind.
- **Performance dataset**: `api/test/perf/seed-attendance.ts` generates the shutdown department at 456 contracts × 31 days (≈ 14,136 records, ≈ 30k punches) plus a three-year `punch_event` history (~2.9M rows) for the partition and import budgets; not committed.
- **Offline fixtures**: a recorded reference slice, a seven-day outbox script (day 4 = app restart, day 5 = stale slice past the window, day 6 = a central edit that conflicts).

## 7. Non-functional

| Target | Dataset | Budget | Where |
|---|---|---|---|
| Monthly grid first paint | 456 × 31 = 14,136 cells | < 1.5 s | `api/test/perf/grid.perf.ts` + a Playwright timing of T-1 |
| Monthly grid first paint | 40 × 31 | < 600 ms | same |
| Cell edit → persisted (+ reclassified, phase 4) | any | < 300 ms | `perf/cell-edit.perf.ts` |
| Paste 456 × 31 block → confirm-diff | validated | < 3 s | `perf/paste.perf.ts` |
| Import one BioTime month incl. cleaning and pairing | ~80k punches | < 3 min | `perf/import.perf.ts` |

- `punch_event` partitions created ± 12 months by migration; the phase-0 partition job extends to cover it.
- Raw punches and import files are immutable evidence (§7.4); `cleaning_state` changes are the only writes on `punch_event` after insert, and they are audited.
- PWA: outbox and cache in separate IndexedDB databases; `navigator.storage.persist()` requested; outbox survives restart (gate); service worker caches the app shell and the touch screens only.
- Security: `POST /sync/outbox` requires a staff session (supervisor role) and applies the actor's data scope; documents are served through a signed short-lived URL, never a public path; all reads of person-identifying grid data are audited at the request level (one event per grid load, not per cell).
- Observability: import and pairing durations, unpaired rate, open items by kind and age, device pull outcomes — exported by `GET /metrics/attendance` and logged with `trace_id`.

## 8. Deviations from the PRD text

| Where | PRD says | This spec | Why |
|---|---|---|---|
| §3.2.4 `attendance_record` | seconds only | + `manual_in_at`/`manual_out_at`, a manual `punch_pair` | third meeting §2.1, PD-12 — from-to is the entry unit |
| §3.2.4 `out_of_roster … GENERATED` | a generated column | trigger-maintained stored boolean refreshed on roster events | Postgres generated columns cannot read other tables |
| §3.2.4 queue kinds | seventeen | + `sync_conflict`, `ambiguous_badge`, `stale_reference_disagreement` | §7.2 and §3.5 name the situations and the list lacked the kinds |
| §5.3.8 out-of-roster "goes to the supervisor as a positive decision" | unspecified mechanism | `out_of_roster_accepted_by/at` on the record, surfaced on T-2/T-1 — not a new queue kind | keeps the kind list close to the PRD; the decision is per record |
| §5.4.5 / third meeting §2.1 | from-to always | **from-to still always** — attendance is complete IN→OUT segments and the `seconds` / totals-only write path is **removed**; `times_unknown` survives on LEGACY rows only, read on the day-sum fallback («بلا أوقات») and the legacy T-9 print until WS-G, and no product path sets it `true` after cut-over (PD-673 R4, superseding PD-126/PD-207/PD-140; «per site profile (Cementra today)» struck 6 Sep 2026) | the owner ruled it on 2 Oct 2026: hours are derived, typed totals are not attendance; concurrency still degrades to the day-sum **for a legacy row**, and the UI says which check ran |
| §3.2.4 `overtime_authorization` | no department column | + `department_id`, + `consumed_seconds` | third meeting §1.2 recognition per department; ceiling accounting |
| §2.5 scheduled BioTime pull | live | `PunchSource` with an API stub that reports `skipped_no_credentials` | credentials pending (§11.3); no fake success |
| §6.4 T-9 | generated per client template | print-ready HTML with both signature blocks; PDF in phase 8 | Playwright rendering is a phase-8 deliverable |
| §7.7 alerts | notifications | `device_alert` rows + SSE now; notification centre routes them in phase 6 | the `notification` table is phase 6's |
| §6.4 screens | thirteen | + T-14 roster vs actual | third meeting §4.1, PD-15 |
| §6.4 T-7 name | review queues | UI label «إجراءات تحت التحقق»; table name unchanged | third meeting §3 |
