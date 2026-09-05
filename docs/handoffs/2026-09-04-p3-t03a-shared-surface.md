# P3-T03a — the shared surface, the rulings, and the wave plan

> **What this is.** The output of a thirteen-agent read-only analysis run on 4 Sep 2026 (six Sonnet
> surveyors, one per spec family; six Opus critics reading each survey back against the migrations,
> the contracts and the corpus; one Opus synthesiser). It exists because `P3-T03` — «write the ~45
> failing specs» — turned out to be blocked on rulings the plan documents contradict each other on.
>
> **Status: PROPOSED, not ruled.** Everything below is a recommendation with its evidence and its
> cost. The orchestrator has verified five of the load-bearing findings by hand (R-1, R-3, R-10,
> R-17, R-19 — see the session handoff beside this file); the rest carry the analysis's own
> `[VERIFIED HERE]` marks and should be re-checked before they are acted on, per `ORCHESTRATION.md`
> §2.4's first rule: a lane's report is a claim, not a fact.
>
> **File:line references are against commit `7ecfce5`** (the tree the analysis read). `50a8d52`
> landed P3-T04 afterwards and moved nothing this document cites.

---

# P3-T03a — THE SHARED SURFACE

**One orchestrator commit, before any P3-T03 spec-writing lane starts.** Three files of fixtures, one module barrel + nine factory stubs + six empty Nest modules, five corpus accessors, and eighteen rulings. Everything below was verified against the working tree at `7ecfce5` (read-only); where a survey lane's claim was re-checked and found wrong, the correction is marked **[VERIFIED HERE]**.

---

## 0. What T03a commits, and why it is not optional

`docs/phases/ORCHESTRATION.md` §2.3 (verified, lines quoted verbatim): *"The orchestrator writes the shared surface once, in its own commit, before the wave starts: the empty Nest modules registered in `app.module.ts`, one `*.factories.ts` per lane behind barrel re-export lines, the module's public `index.ts` with throwing bodies that name the task that owes them. Then no two lanes touch one file and no wave ends in a merge conflict nobody can review. This is what `P1-FIX-03` and `P2-T03b` exist for. Skipping it is the single most reliable way to lose a wave."*

`api/src/app.module.ts:60-79` says the same thing in its own comment, twice, for phases 1 and 2: *"The orchestrator registers every lane's module here once, before the wave starts — empty to begin with — and the lane owns only what is inside its own module file."*

**T03a's commit contains exactly:**

| # | Path | New/edit | Owner after |
|---|---|---|---|
| 1 | `api/test/fixtures/p3/index.ts` | edit (grows from 78 lines to the full set in §A) | orchestrator, frozen for the wave |
| 2 | `api/test/fixtures/p3/attendance-records.ts` | new (the payable-guard writers; split so §A's biggest helper is reviewable) | orchestrator |
| 3 | `api/test/fixtures/p3/sync.ts` | new (sync_device_client, sync_reference_slice, legal_entity settings) | orchestrator |
| 4 | `api/test/fixtures/p0/index.ts` | edit — `seedStoredObjectFixture` (§A.3) | orchestrator |
| 5 | `api/test/fixtures/p1/index.ts` | edit — `seedSiteGeoFixture` (§A.3) | orchestrator |
| 6 | `api/test/fixtures/p2/index.ts` | edit — `seedRosterCoverFixture` (§A.3) | orchestrator |
| 7 | `api/test/fixtures/corpus/index.ts` | edit — five accessors (§A.5) | orchestrator |
| 8 | `api/src/operations/attendance/index.ts` | rewrite (one comment line → the barrel of §B.1) | orchestrator, frozen |
| 9 | `api/src/operations/attendance/not-implemented.ts` | new (`owedBy`) | orchestrator, frozen |
| 10 | `api/src/operations/attendance/*.factories.ts` × 9 | new, each throwing | **one wave-1 lane each** |
| 11 | `api/src/surfaces/sync/*` (module + factories) | new, empty/throwing | P3-T13 |
| 12 | `api/src/app.module.ts` | edit — six empty modules registered | orchestrator, frozen |
| 13 | `app/test/support/fetch.ts` | **NOT written** — see §A.6 ruling | — |
| 14 | `docs/phases/phase-3-attendance/gate.md` | edit — §2a gains six rows, §3a is created | orchestrator |
| 15 | `docs/phases/DECISIONS.md` | edit — PD-127…PD-144 | orchestrator |
| 16 | `packages/contracts/src/attendance/{punch,device}.ts` + `rules/templates/index.ts` | edit — three stale doc comments, one missing re-export (§C-4, §C-19) | orchestrator |
| 17 | `api/test/authz/{matrix.ts,screen-permissions.spec.ts}` | edit — the 13 attendance codes (§B.5) | orchestrator |

Nothing in that list is a spec file. Every one of the 62 spec files in §D is then written by a lane that touches **exactly one file**.

---

# A. THE FIXTURE MODULE

## A.0 Placement rules (binding on every helper below)

1. **A helper lives in the phase whose migration created its table.** `stored_object` is `0008` → p0. `site` is `0101` → p1. `roster_pattern` is `0202` → p2. Everything `0300`–`0305` → p3.
2. **Every write goes through `ownerPool()`** (`api/test/setup.ts:29`). The app role has no INSERT grant on append-only tables and no `TRUNCATE`. Every existing p0/p1/p2 fixture does this; do not deviate.
3. **No helper may accept a value a trigger owns.** Two exist in phase 3: `attendance_record.out_of_roster` (`0301:235-297`, an AFTER INSERT/UPDATE **statement** trigger) and `attendance_record.version` (`0301:308-336`). Both are **returned**, never accepted.
4. **A helper that can raise a CHECK must own the CHECK.** Phase 3 ships 27 of them across `0300`–`0305`. A fixture error is the one failure mode P3-T03 is forbidden to produce, so each helper below names the constraints it satisfies.
5. **`legal_entity` is never inserted and never left mutated.** `setup.ts:52` — `PRESERVED = new Set(['legal_entity', 'rostering_refresh_consumer'])`. `setup.ts:76-89`'s `ensureReferenceData()` inserts `ON CONFLICT DO NOTHING` and therefore never *restores* a column. Two phase-3 columns hang off it (`ot_authorization_gate_from`, `sync_staleness_window_days`) and `api/db/seed/p3/estate.ts:505-511` writes both. See helper A.2.16.

## A.1 The helper set, ordered by dependency

```
p0:  seedStoredObjectFixture ─────────────────┐
p1:  seedSiteGeoFixture                       │
p2:  seedRosterCoverFixture                   │
                                              │
p3:  ensureDeviceFixture (EXISTS)             │
      └─ ensureCorpusDevicesFixture           │
p3:  seedAttendanceRuleLayer                  │
      └─ supersedeActiveSystemRuleSetFixture  │
p3:  withAttendanceSettings                   │
p3:  seedImportBatchFixture ◄─────────────────┘
      ├─ seedPunchEventsFixture
      │    ├─ seedCorpusPunchesFixture   (BioTimePunch[])
      │    └─ seedFiloPunchesFixture     (FiloRow[])
      └─ seedCleaningActionFixture
p3:  seedCorpusIdentitiesFixture   (needs devices; wraps p1)
p3:  seedPunchPairFixture          (needs punch events, or none)
p3:  seedAttendanceRecordFixture   (needs contract + department + roster)
      ├─ seedAttendanceMonthFixture      (bulk, one statement)
      └─ seedAttendanceAdjustmentFixture
p3:  seedReviewQueueItemFixture    (needs the rule layer for SLA resolution)
p3:  seedOvertimeAuthorizationFixture  (needs stored_object + reason_code)
p3:  seedDailySheetFixture         (conditional — see R-14)
p3:  ensureSyncDeviceClientFixture
      └─ seedReferenceSliceFixture
corpus: tadamonSiteCell · presenceDifferences · filoPairsBy · corpusNaturalKeyCollisions · ammanInstant (EXISTS)
```

## A.2 Signatures, guarantees, callers

### A.2.1 `ensureCorpusDevicesFixture`

```ts
export async function ensureCorpusDevicesFixture(options?: {
  siteId?: string
  attaratSiteId?: string
}): Promise<{
  karaj:      { id: string; serial: 'BRMC220860113' }
  restaurant: { id: string; serial: 'BRMC225360022' }
  attarat:    { id: string; serial: 'ATR-DEV-01' }
}>
```

**Guarantees.** Three `device` rows, idempotent on serial, via the existing `ensureDeviceFixture` (`p3/index.ts:60`) — **not** new SQL. Phosphate's two serials are the real ones (`TRANSACTION_JULY.devices`, verified: `{BRMC220860113:'Karaj', BRMC225360022:'Restaurant'}`, 156 and 1,404 punches respectively). Attarat's is `'ATR-DEV-01'` with `connection: 'client_device'`, matching `packages/seed-data/src/attendance.ts:289` and `api/db/seed/p3/{devices.ts:90,queue.ts:797,834}`.

**Why the Attarat serial is fictional and that is correct.** `spec.md:457` instructs the test to create the devices "with their real serials". For Attarat that instruction cannot be followed: `0300:100-103` records that the FILO sheet carries no device identity in any of its ten columns — I read all ten (`row, badge, first_name, last_name, dept_code, dept, date, weekday, in, out, total, side`), and there is no serial. A lane that invents one puts `c9`'s `subject_ref.device_serial` out of step with the seed's own `foreign_candidate` rows.

**Callers.** c1, c2, c3, c4, c5, c6, c8, c9, l1, l5, l8, l9, pairing-rate, filo-verification-unit, no-silent-cleaning, resolution-entry-date, attribution-chain, import-biotime-idempotent, device-pull-and-silence, inv-18.

**Merged from:** Case-C's `ensurePhosphateDevicesFixture`/`ensureAttaratDeviceFixture`, gates-ingestion's implicit device asks, L's `ensureDeviceFixture` reuse.

---

### A.2.2 `seedAttendanceRuleLayer`

```ts
export async function seedAttendanceRuleLayer(): Promise<void>
```

**Guarantees.** Calls, in order, `seedRuleTemplates()` (`api/db/seed/templates.ts:61`), `seedSiteProfiles()`, `seedSystemRuleSet()` (`api/db/seed/system-rule-set.ts:69`). Nothing more. Every `RULE_KINDS` entry is authored from `TEMPLATE_PARAMETER_SCHEMAS[kind].parse({})` (`api/db/seed/rule-parameters.ts:125`) and activated through the real activation service, so `grace_policy` arrives with `duplicate_window_minutes = 3` / `noise_pair_minutes = 5` / `lateness_grace_minutes = 15` / `discretion_ceiling_hours = '1.0000'`, `rounding` with its granularity and `applied_at`, and `queue_sla` with its 48 h and its `blocks_close` table.

**This is a three-line wrapper, not a new activation path.** Two lanes proposed writing one (`seedActiveAttendanceRuleSet`, `seedRealTemplatesAndActivate`) and a third proposed building it on p0's `seedDraftRuleSet` + `activateSeededRuleSet`. **p0's path cannot carry phase-3 parameters:** `api/test/fixtures/p0/index.ts:80`'s `defaultSchemaFor(kind)` has branches for six rule kinds only and `grace_policy`, `rounding`, `queue_sla` and `ot_authorization` fall to `default: break`, receiving `{enabled}` with `additionalProperties: false`. p0's own header (lines 75-79) says a spec storing a parameter no schema knows about *"should break here instead"* — and it would, in every payable and queue spec at once. The precedent that already shipped is `api/test/gates/p3/queue-sla-per-kind.spec.ts:10-12`, which imports these three functions directly. **Follow it.**

**Callers.** c1, c2, c5, c6, c7, grace-vs-discretion, person-day-alerts, queue-sla-escalation, queue-actions, per-department-policy, gate-from-date, no-silent-cleaning, inv-18, l-family (indirectly, for cleaning defaults).

---

### A.2.3 `supersedeActiveSystemRuleSetFixture`

```ts
export async function supersedeActiveSystemRuleSetFixture(
  rules: readonly RuleSpec[],
  options?: { effectiveFrom?: string; version?: number },
): Promise<{ ruleSetId: string; ruleIds: string[]; supersededId: string | null }>
```

**Guarantees.** Marks the incumbent `kind='system'` set `superseded` (setting `superseded_by` and satisfying `rule_set_active_is_dated` / `activated_is_attributed` / `activation_needs_dry_run`, `0006:66-73`) **before** activating the replacement.

**Why it exists and why the obvious alternative raises.** `api/db/migrations/0006_rules.sql:77-78`: `CREATE UNIQUE INDEX rule_set_one_active_system ON rule_set (legal_entity_id) WHERE status = 'active' AND kind = 'system'` — a partial unique with **no date predicate**. Two survey lanes independently proposed "two effective-date windows" and "a NEW draft activated on top of system-v1"; both raise `23505` at the second activation. `0006:144`'s freeze trigger (INV-15) additionally means a parameter override must be injected *before* activation, never after.

**Callers.** c7 (four rounding granularities × two `applied_at`), per-department-policy (three department-scoped `ot_authorization` rules), grace-vs-discretion (a non-default `discretion_ceiling_hours`).

**Cheaper escape a lane must be told about:** a `kind='site_profile'` set carries no such uniqueness. Ruling **R-7** below chooses.

---

### A.2.4 `seedImportBatchFixture`

```ts
export async function seedImportBatchFixture(options?: {
  id?: string
  sourceKind?: ImportSourceKind          // default 'biotime_export'
  deviceId?: string | null
  siteId?: string | null
  status?: ImportStatus                   // default 'completed'
  checksum?: string | null                // default: a per-call unique sha256
  rowCount?: number
  insertedCount?: number
  quarantinedCount?: number
  windowStart?: string
  windowEnd?: string
  error?: string | null
  warnings?: readonly ImportWarning[]
  withStoredObject?: boolean              // default false; true → seedStoredObjectFixture first
}): Promise<{ id: string; checksum: string | null; objectKey: string | null }>
```

**Guarantees — the five ways a hand-written INSERT fails, all owned here:**
- `import_batch_file_has_checksum` (`0300:98`) — NULL checksum only for `biotime_pull`. Default is a **unique** sha256 per call, because…
- `import_batch_checksum_per_entity` (`0300:110-112`) is a partial UNIQUE on `(legal_entity_id, checksum)`; two fixtures sharing a literal default collide with `23505`.
- `import_batch_filo_names_a_device` (`0300:104`) — `device_id` NOT NULL for `filo_xls`.
- `import_batch_failed_has_reason` (`0300:95`) — `status='failed'` demands a non-null `error` (this is exactly what l1's assertion lands on).
- `source_file_key REFERENCES stored_object(key)` (`0300:49`) — writes the ledger row first when `withStoredObject`.
- Writes `inserted_count` (`0300:64`, NOT NULL DEFAULT 0) — the column `ImportBatchRow` does not expose and the console headlines.

**Callers.** Every spec that needs a `punch_event`: `punch_event.import_batch_id` is NOT NULL REFERENCES `import_batch(id)` (`0300:147`). c1–c10, l1–l9, inv-18, no-silent-cleaning, resolution-entry-date, filo-verification-unit, pairing-rate, import-biotime-idempotent, attribution-chain.

**Merged from:** three lanes each proposed this; one folded it into an optional `importBatchId?` with no owner for the fallback.

---

### A.2.5 `seedPunchEventsFixture` (the low-level bulk writer)

```ts
export async function seedPunchEventsFixture(
  importBatchId: string,
  rows: readonly {
    deviceSerial: string
    deviceName?: string | null
    rawBadge: string
    punchedAt: string                    // full ISO instant, UTC
    punchState: PunchState
    sourceRowNo?: number | null
    workCode?: string | null
    workCodeAlias?: string | null
    dataSource?: string | null
    personId?: string | null
    resolutionStatus?: ResolutionStatus
    resolutionReason?: ResolutionReason | null
    foreignEvidence?: Record<string, unknown> | null
    entryDateProvisional?: string | null
    cleaningState?: CleaningState
  }[],
  options?: { onNaturalKeyConflict?: 'skip' | 'throw' },   // default 'skip'
): Promise<{
  events: ReadonlyArray<{ id: string; punchedAt: string; deviceSerial: string; rawBadge: string }>
  inserted: number
  alreadyPresent: number
}>
```

**Guarantees.**
- **Creates every distinct device first** via `ensureDeviceFixture`. `0304:85-86` added `punch_event_device_serial_fk FOREIGN KEY (device_serial) REFERENCES device(serial)`. A survey lane's original signature took a *single* `deviceSerial`; the corpus carries two and **[VERIFIED HERE]** 17 of the 37 BioTime ids punch on both (`8,9,12,13,14,16,17,29,31,46,49,50,54,55,58,61,64`), 156 punches on `BRMC220860113`. A one-serial helper kills 156 rows with a foreign-key error in six specs at once.
- **`ON CONFLICT ON CONSTRAINT punch_event_natural_key DO NOTHING`** and returns `inserted`/`alreadyPresent`. `0300:192-193` makes `(device_serial, raw_badge, punched_at, punch_state)` UNIQUE, and **[VERIFIED HERE]** the July corpus contains exactly **three** byte-identical collisions — rows 202/203 (`BRMC220860113`, id 13, 2026-07-03 05:57, Check In), 1470/1471 (id 61, 06:47, Check Out), 1662/1663 (id 8, 05:57, Check In). Without `ON CONFLICT` the c1 fixture raises `23505`. See **R-3**.
- **Returns `{id, punchedAt}` together, always.** The primary key is `(id, punched_at)` (`0300:186`, PD-106) and `punch_pair`'s two FKs are composite (`0300:356-357`). A helper returning bare ids makes `seedPunchPairFixture` uncallable.
- Partitioning is a non-issue: `0300:205` ran `ensure_month_partitions('punch_event', 12, 12)` **and** `0300:206` created `punch_event_default`. A stray date lands in the default rather than raising. Two lanes flagged this as a risk; it is not one.
- Sets `entry_date_provisional` when given — `0300:177-179` says identity validity is checked against **this**, and `spec.md:239` titles the whole section *"on `entry_date`, never on `punched_at`"*. A resolution fixture that leaves it NULL tests resolution against the wrong date.

---

### A.2.6 `seedCorpusPunchesFixture` (BioTime adapter)

```ts
export async function seedCorpusPunchesFixture(
  rows: readonly BioTimePunch[],
  options?: {
    importBatchId?: string
    sourceKind?: ImportSourceKind        // default 'biotime_export'
    siteId?: string
    personBy?: (biotimeId: string) => string | null
  },
): Promise<{ importBatchId: string; events: …; inserted: number; alreadyPresent: number }>
```

**Guarantees.** Reads **each row's own `serial`** field. Converts `date` + `time` through `ammanInstant()` (`corpus/index.ts:251`) — the corpus carries a wall clock with no offset and the DB session is UTC (CONVENTIONS §3), so a bare literal lands on the wrong day and silently changes `crosses_midnight`. Creates the batch if none given.

**Closure the caller can assert:** `rows.length === inserted + alreadyPresent`, and for `TRANSACTION_JULY.punches` that is `1560 = 1557 + 3`, which is exactly `CleaningSummary`'s own identity (`punch.ts:592-594`).

**Callers.** c1, c3, c5, c6, no-silent-cleaning, resolution-entry-date, pairing-rate, attribution-chain, l2, l8, inv-18.

---

### A.2.7 `seedFiloPunchesFixture` (FILO adapter)

```ts
export async function seedFiloPunchesFixture(
  rows: readonly FiloRow[],
  options?: { deviceSerial?: string; importBatchId?: string; siteId?: string },
): Promise<{ importBatchId: string; events: …; synthesised: number }>
```

**Guarantees.** Separate from A.2.6 because the shapes genuinely differ: a `side='both'` row synthesises **two** events from one row (`punch.ts:596-599` states `213 rows → 214 punches`), the sheet carries no serial so the helper stamps the batch's device onto every event (`0300:100-105`), and `import_batch_filo_names_a_device` makes `device_id` NOT NULL. `punched_at` is **minute-resolution** (carried-forward 39), so two same-minute rows for one badge collapse under the natural key — the helper returns `synthesised` so a spec can assert the count it actually landed rather than assuming 214.

**Callers.** c2, c4, c9, filo-verification-unit, inv-08-adjacent, inv-18.

---

### A.2.8 `seedCorpusIdentitiesFixture`

```ts
export async function seedCorpusIdentitiesFixture(options: {
  kind: 'biotime_id' | 'client_badge'
  values: readonly string[]
  scope: { deviceSerial: string } | { siteId: string }      // EXPLICIT, never defaulted
  siteId: string
  validFrom?: string
  validTo?: string | null
  withContract?: boolean                                     // default true
  departmentId?: string
}): Promise<Map<string, { personId: string; contractId: string | null; identifierId: string }>>
```

**Guarantees.** Builds on the existing p1 helpers — `seedPersonFixture` (`p1:627`), `seedContractFixture` (`p1:742`), `seedIdentifierFixture` (`p1:852`) — never new SQL. Names are **fictional** (`spec.md:457`); the corpus's real names are customer data and never enter a fixture.

**The trap this closes.** `seedIdentifierFixture` defaults `scopeDeviceSerial` to `SIGHTING_DEVICE_SERIAL` (`'JPM-DEV-02'`, `p1:150`) when the option is **`undefined`**, and only accepts an explicit `null` to mean site scope. A caller that omits the field silently scopes 37 BioTime badges to a JPMC device. The `scope` discriminator above makes omission impossible.

**BLOCKED on ruling R-1** — see §C-1. The scope is `device` or `site`, the repository says both, and 156 punches turn on it.

**Callers.** c1, c3, c5, c6, c8, c9, pairing-rate, resolution-entry-date, attribution-chain, filo-verification-unit, l8, inv-18.

---

### A.2.9 `seedPunchPairFixture`

```ts
export async function seedPunchPairFixture(options: {
  inEventId?: string | null;  inEventPunchedAt?: string | null
  outEventId?: string | null; outEventPunchedAt?: string | null
  inAt: string
  outAt?: string | null
  entryDate: string
  personId?: string | null
  employmentContractId?: string | null
  pairingMethod?: PairingMethod            // default 'state_machine'
  confidence?: PairConfidence
  importBatchId?: string | null
}): Promise<PunchPairRow>
```

**Guarantees.** Owns six constraints a hand-written INSERT trips:
- `punch_pair_in_event_complete` / `punch_pair_out_event_complete` (`0300:350-353`) — id and instant together or neither. A survey lane's signature omitted the two `*_punched_at` columns entirely.
- `punch_pair_duration_is_exact` (`0300:343-349`) — the helper **computes** `duration_seconds` from `out_at - in_at`; it never accepts one.
- `punch_pair_order` (`0300:340`).
- `punch_pair_manual_has_no_events` (`0300:354-355`) — binds `pairing_method = 'manual'` only, **not** `'manual_pair'`. **[VERIFIED HERE]** `PAIRING_METHODS` (`enums.ts:129-138`) has eight values including both.
- The two one-pair-per-event UNIQUE indexes (`0300:362-365`).

**Callers.** c3, c4, c5, c6, c10, geographic-implausibility, person-day-alerts, t06-adjacent.

---

### A.2.10 `seedAttendanceRecordFixture` — **the most-shared helper in the phase**

All six survey lanes asked for this, with six incompatible signatures. The merged one:

```ts
export async function seedAttendanceRecordFixture(options: {
  personId?: string
  employmentContractId?: string
  siteId?: string
  departmentId: string                     // REQUIRED and non-nullable — see below
  entryDate: string
  deviceSeconds?: number                   // default 0
  payableSeconds?: number                  // default 0
  sourceFlag?: SourceFlag                  // default 'آلي'  (NOT NULL, no DB default)
  suggestedSeconds?: number | null
  punchPairId?: string | null
  manualInAt?: string | null
  manualOutAt?: string | null
  timesUnknown?: boolean
  status?: AttendanceStatus
  billable?: boolean
  capturedAt?: string
  acceptOutOfRoster?: boolean              // sets BOTH acceptance columns, after the trigger runs
}): Promise<{
  id: string
  personId: string
  employmentContractId: string
  siteId: string
  departmentId: string
  entryDate: string
  version: number                          // read back; the trigger owns it
  outOfRoster: boolean                     // read back; the trigger owns it
  payableSeconds: number
}>
```

**Guarantee 1 — the payable guard, done the only way that works.** `0301:353-379`'s `attendance_payable_only_by_layer()` is a **BEFORE INSERT OR UPDATE FOR EACH ROW** trigger whose only escape is `current_setting('tajwal.payable_recompute', true) = 'on'` (`0301:356`). It is **not role-gated** — one survey lane said the helper "must write through `ownerPool()` … never `appRolePool()`"; the owner is refused too. And two separate `ownerPool().query()` calls land on two pooled connections, so the GUC never reaches the INSERT. The working pattern is `api/db/seed/p3/month.ts:592-623` **[VERIFIED HERE]**: take one client off the pool, `BEGIN`, `SELECT set_config('tajwal.payable_recompute','on',true)`, `INSERT`, `COMMIT`.

**Guarantee 2 — the flag is set only when `payableSeconds !== 0`.** `0301:359` fires only `IF TG_OP = 'INSERT' AND NEW.payable_seconds <> 0`; `0301:383-385` says outright *"A record may be inserted with `payable_seconds = 0` outside the layer"*; `month.ts:568-570` repeats it. A helper that sets the flag unconditionally makes **inv-07's central fixture — the recorded zero — untestable**, because it would still pass with the guard dropped from the schema. Three cases must be expressible: zero **without** the flag (succeeds), non-zero **without** (raises `restrict_violation`), non-zero **with** (succeeds).

**Guarantee 3 — `out_of_roster` is returned, never accepted.** `0301:289-297` fires `attendance_set_out_of_roster()` (an AFTER INSERT **and** AFTER UPDATE *statement* trigger) which walks `0299`'s `rostering_day()` over every contract the statement wrote and overwrites the column; `0301:56` says *"Maintained by the triggers below; never written by a service"*. Two lanes proposed an `outOfRoster?: boolean` parameter. It cannot be honoured. `acceptOutOfRoster` sets `out_of_roster_accepted_by` **and** `_at` together in a follow-up UPDATE (`0301:107-108` requires both; `0301:116-117` requires `out_of_roster` true first).

**Guarantee 4 — `departmentId` is required.** `0301:39` makes it nullable while `attendance_record_grid` indexes `(department_id, entry_date, person_id)` (`0301:122-123`). Carried-forward 39: a NULL-department record **disappears from the grid rather than failing**, so inv-09's totals and its `total_row_count` agree about a set that silently omits the row. Making it optional in the helper is a green test over a hole.

**Guarantee 5 — `source_flag` is always supplied.** `0301:50-51` is `TEXT NOT NULL CHECK (source_flag IN ('آلي','يدوي','مقترح','مرحّل'))` with no DEFAULT.

**Guarantee 6 — a `timesUnknown` record carries no times.** `0301:105-106`.

**PRE-CONDITION the helper must document loudly:** without a phase-2 roster covering `entryDate`, the trigger returns `out_of_roster = true`, and under `PayableOutOfRosterGate` (`record.ts:547-566`) an unaccepted out-of-roster day has its seconds **withheld**. See **R-6** and helper A.3.3.

**Callers.** c5, c7, c8, inv-07, inv-09-grid-totals, grace-vs-discretion, person-day-alerts, geographic-implausibility, out-of-roster, manual-from-to, paste-diff-applies-nothing, suggested-fill-12h, cell-edit.perf, sync-conflict-never-lww, offline-week, stale-reference-revalidation, per-department-policy, gate-from-date.

---

### A.2.11 `seedAttendanceMonthFixture` (bulk, for perf only)

```ts
export async function seedAttendanceMonthFixture(options: {
  contractIds: readonly string[]
  period: string                      // 'YYYY-MM'
  secondsPerDay?: number              // default 28_800
  days?: readonly number[]            // default: every day of the month
  payable?: boolean                   // default true
}): Promise<{ recordCount: number }>
```

**Guarantees.** **One statement over `unnest`**, inside one `BEGIN`/`set_config`/`COMMIT`. `0301:299-304`'s own COMMENT: *"the perf dataset inserts 14,136 records in one statement and a row-by-row call would run 14,136 monthly walks."* A loop here does not measure the loop; it measures 14,136 `rostering_day()` walks and reports the result as the grid budget.

**Does NOT build the cohort.** `api/test/fixtures/p2/perf-shutdown-456.ts` **[VERIFIED HERE — exists, 4.5 K]** already exports `seedPerfCohort()`, `PERF_HEADCOUNT = 456`, `PERF_PERIOD = '2026-08'`, `PERF_FROM`. One survey lane proposed "a loop over `seedContractFixture`"; that file's own header says *"A loop of 456 inserts measures the loop."*

**Callers.** grid.perf.ts, paste.perf.ts (contracts only — `PasteDiffRow.before` is legally null, `grid.ts:480-481`), and P3-T20, which should subsume it into `api/test/perf/seed-attendance.ts`.

---

### A.2.12 `seedAttendanceAdjustmentFixture`

```ts
export async function seedAttendanceAdjustmentFixture(options: {
  attendanceRecordId: string
  kind: 'grace' | 'correction' | 'discretion'
  fromSeconds: number
  toSeconds: number
  reasonCodeId?: string
  note?: string
  ruleId?: string | null
}): Promise<{ id: string }>
```

**Guarantees.** `attendance_adjustment_discretion_has_reason` (`0301:194-195`) requires **both** `reason_code_id` and `note`; `correction` requires `reason_code_id` (`0301:196-197`); `grace` requires `from_seconds = to_seconds` (`0301:191-192`); `attendance_adjustment_one_grace_per_rule` (`0301:206`) is a UNIQUE index.

**Why it is on the list.** inv-09-grid-totals must build its `exceptions_only` row on `GridCell.adjusted`, **not** on `out_of_roster` — an unaccepted out-of-roster row's seconds are withheld to zero, so "the totals are identical across both requests" passes **vacuously** against the very defect the file exists to catch (see §C-6). No lane named this helper; without it inv-09 has no legal way to make an excepted row that still carries hours.

**Callers.** inv-09-grid-totals, grace-vs-discretion, t01, t08, paste-diff-applies-nothing.

---

### A.2.13 `seedReviewQueueItemFixture`

```ts
export async function seedReviewQueueItemFixture<K extends QueueKind>(options: {
  kind: K
  subjectRef: SubjectRefByQueueKind[K]         // generic in K — NOT `SubjectRefByQueueKind[typeof kind]`
  severity?: QueueSeverity
  status?: QueueStatus
  siteId?: string | null
  departmentId?: string | null
  personId?: string | null
  importBatchId?: string | null
  period?: string | null                        // its own CHAR(7) column (0302:78)
  detectedAt?: string                           // FIXED literal, never now() — see below
  dueAt?: string | null
  escalatesToRole?: string                      // a role CODE; the helper maps it to role.id
  blocksClose?: boolean
  queueSlaRuleId?: string | null
  resolutionKind?: string; resolvedBy?: string; resolvedAt?: string
  deferredUntil?: string; deferReasonCodeId?: string
  escalatedAt?: string
  assignedTo?: string; assignedAt?: string
}): Promise<{ id: string; subjectKey: string; dueAt: string | null; escalatesToRoleId: string | null }>
```

**Guarantees.**
- **Emits `subject_ref` keys in `SUBJECT_REF_KEYS[kind]` order** (`queue.ts:174-197`) and validates the key set against `subjectRefKeysFor(kind)` (`queue.ts:200`) before writing. `0302:61` makes `subject_key` `GENERATED ALWAYS AS (md5(subject_ref::text)) STORED`, so **key order changes the digest**: a fixture writing `{device_serial, raw_badge, period}` and a detector writing `{raw_badge, device_serial, period}` produce two different `subject_key`s and `review_queue_item_one_open_per_subject` (`0302:133-135`) does not fire. This is the strongest reason the helper is generic in `K`: with `kind: QueueKind` the type widens to the union of all twenty shapes and a caller can pass an `unpaired_punch` ref for a `roster_mismatch` item.
- **Maps a role CODE to `role.id`.** `resolveQueueSla` returns `escalates_to_role` as a code (`queue_sla.ts:120,138`); `review_queue_item.escalates_to_role_id` is `TEXT REFERENCES role(id)` (`0302:85`).
- **Honours the four state CHECKs** (`0302:112-128`): `resolved` needs kind+by+at; non-resolved needs all three NULL (`unresolved_is_clean`); `deferred` needs `deferred_until` **and** `defer_reason_code_id`; `escalated` needs `escalated_at`; `assigned_to`/`assigned_at` are all-or-nothing.
- **Defaults `detectedAt` to a fixed literal**, mirroring `api/db/seed/p3/queue.ts:116-127`, so "overdue" does not drift with the calendar.
- **Reads `due_at`/`blocks_close` off the resolved rule** when not given — never a `48` literal — per PD-122's *"`resolveQueueSla()` is the ONE place the fallback is applied."*

**Callers.** c5, c6, c9, inv-18, queue-sla-escalation, queue-actions, geographic-implausibility, person-day-alerts, attribution-chain, sync-conflict-never-lww, t07.

---

### A.2.14 `seedOvertimeAuthorizationFixture`

```ts
export async function seedOvertimeAuthorizationFixture(options: {
  scopeKind?: OtScopeKind                  // default 'department_period'
  scopeRef?: string                        // DEFAULTED FROM scopeKind, not taken blind
  departmentId: string
  fromDate: string
  toDate: string
  documentKey?: string                     // default: seedStoredObjectFixture() first
  hoursCeiling?: string | null             // a DECIMAL STRING
  consumedSeconds?: number                 // default 0
  reasonCodeId?: string                    // default: seedReasonCode()
  requestedBy?: string
  authorisedBy?: string                    // MUST differ from requestedBy
  authorisedAt?: string
  status?: OtAuthorizationStatus
  revokedBy?: string; revokedAt?: string; revokeReasonCodeId?: string
}): Promise<{ id: string; documentKey: string; departmentId: string; scopeKind: OtScopeKind; scopeRef: string }>
```

**Guarantees.** Six constraints, all verified in `0303`:
- `document_key TEXT NOT NULL REFERENCES stored_object(key)` (`0303:61`) — **the single most likely fixture error in the phase**, and the most embarrassing place for one. Two survey lanes listed no `stored_object` row at all.
- `reason_code_id TEXT NOT NULL REFERENCES reason_code(id)` (`0303:63`).
- `overtime_authorization_segregation CHECK (requested_by <> authorised_by)` (`0303:80`) — both are bare `TEXT NOT NULL` with **no FK**, so two distinct literals satisfy the schema half.
- `revoked_is_complete` / `live_is_clean` (`0303:81-90`) — all three revocation columns together, or all three NULL.
- `department_scope_agrees` (`0303:95-96`) and `person_day_is_one_day` (`0303:99-100`) — hence `scopeRef` is **derived** from `scopeKind`, not taken blind.
- `ceiling_not_exceeded CHECK (consumed_seconds <= (hours_ceiling*3600)::int)` (`0303:101-102`) — carried-forward 35: A-17's own prototype numbers (71/60, 340/300) are **unrepresentable**, so a fixture copying them raises `23514`.

**Callers.** inv-21 (positive control), authorisation-document-required, per-department-policy, gate-from-date, a17.

---

### A.2.15 `seedDailySheetFixture` — **conditional on ruling R-14**

```ts
export async function seedDailySheetFixture(options: {
  departmentId: string
  siteId: string
  sheetDate: string
  status?: 'open' | 'supervisor_signed' | 'client_signed' | 'locked'
  supervisorSignedBy?: string; supervisorSignedAt?: string
  clientSignedBy?: string;     clientSignedAt?: string
}): Promise<{ id: string }>
```

Owns `daily_sheet_supervisor_signature_complete`, `_client_signature_complete`, `_status_matches_signatures`, `_client_signed_needs_supervisor` (`0305:60-72`). **Leave `template_id` NULL** — carried-forward 39: it is a bare `TEXT` with no FK naming a `daily_sheet_template` table that exists in no phase.

**Written only if R-14 rules that `locked_conflict` comes from a signed sheet.** Callers: paste-diff-applies-nothing, t02, t09, t01.

---

### A.2.16 `withAttendanceSettings` / `setAttendanceSettings`

```ts
export async function setAttendanceSettings(settings: {
  otAuthorizationGateFrom?: string | null
  syncStalenessWindowDays?: number
}): Promise<{ otAuthorizationGateFrom: string | null; syncStalenessWindowDays: number }>   // the PREVIOUS values

export async function withAttendanceSettings<T>(
  settings: { otAuthorizationGateFrom?: string | null; syncStalenessWindowDays?: number },
  fn: () => Promise<T>,
): Promise<T>
```

**Guarantees.** Sets, runs, restores. This is **not a convenience — it is a live cross-file state leak** and it is already flowing:

`setup.ts:52` preserves `legal_entity` from truncation. `setup.ts:76-89` re-inserts it `ON CONFLICT (code) DO NOTHING` and therefore **never restores a column**. `0303:27-28` gives `ot_authorization_gate_from` **no DEFAULT** (NULL until something writes it); `0305:87-89` gives `sync_staleness_window_days` `NOT NULL DEFAULT 7`. `api/db/seed/p3/estate.ts:505-511` `UPDATE`s both, and `api/db/seed/p3/index.ts:64`'s `loadAttendanceSettings()` runs inside `seedAll()`, which `api/test/gates/p3/seed-idempotent.spec.ts` calls **per case**. Once that landed file has run in a vitest process, every later file in the same process sees the gate on at `2026-08-01`.

So `gate-from-date.spec.ts`'s "NULL = the gate is off everywhere" case is **nondeterministic on vitest file order today**, and `per-department-policy.spec.ts`'s three-mode split silently short-circuits to `pre_gate_date` for every July record.

**Callers.** inv-21, gate-from-date, per-department-policy, authorisation-document-required, stale-reference-revalidation, offline-week, sync-conflict-never-lww.

**Merged from:** two lanes proposed a set-only `setOtAuthorizationGateFixture` and a set-only `setStalenessWindowFixture`. Set-only leaks in the other direction.

---

### A.2.17 `ensureSyncDeviceClientFixture`

```ts
export async function ensureSyncDeviceClientFixture(options?: {
  id?: string; siteId?: string; departmentId?: string
  label?: string; enrolledAt?: string; retiredAt?: string | null
}): Promise<{ id: string; label: string; siteId: string }>
```

**Guarantees.** Idempotent on id; honours `sync_device_client_retired_after_enrolled` (`0305:116`); can produce a **retired** client, because INV-10 keeps a retired tablet's receipts attributable.

**Why it is not `ensureDeviceFixture`.** `sync_device_client` (`0305:106`) is a different table from `device`. `sync_outbox_receipt.device_client_id` (`0305:172`) and `sync_reference_slice.issued_to` (`0305:151`) both REFERENCE it, while `sync.ts:65`'s `deviceClientId` is a bare `z.string().min(8).max(128)` with no row behind it — `0305:99-104` records that the table exists precisely because the id *"named nothing"* before.

**Callers.** sync-replay-idempotent, sync-conflict-never-lww, stale-reference-revalidation, offline-week.

---

### A.2.18 `seedReferenceSliceFixture`

```ts
export async function seedReferenceSliceFixture(options: {
  siteId: string
  departmentId?: string | null
  issuedTo?: string
  generatedAt?: string
  rosterVersionHash?: string
  coversFrom: string
  coversTo: string
  employeeCount?: number
  withPayloadObject?: boolean          // default false → payload_key NULL
}): Promise<{ id: string; generatedAt: string; rosterVersionHash: string }>
```

**Guarantees.** Honours `sync_reference_slice_covers CHECK (covers_from <= covers_to)` (`0305:152`), leaves `payload_key` NULL unless asked (it REFERENCES `stored_object(key)`, `0305:140`).

**Correction to one survey lane's plan.** It said the row must be inserted "in the exact shape `SyncReferenceSliceResponse` would have returned". **[VERIFIED HERE]** `0305:131-153` stores only `id, legal_entity_id, site_id, department_id, generated_at, payload_key, roster_version_hash, employee_count, covers_from, covers_to, issued_to`. The five collections (`employees`, `contracts`, `roster_days`, `reason_codes`, `leave_days`) and every derived field (`age`, `age_days`, `stale`, `staleness_window_days`, `warning_at_days`, `server_time`, `counts`) are computed or live in the object store. There is no "exact shape" to insert.

---

### A.2.19 `seedCleaningActionFixture`

```ts
export async function seedCleaningActionFixture(options: {
  importBatchId: string
  rule: CleaningRule                    // one of the EIGHT (enums.ts:91-101 / 0300:263-269)
  action: CleaningActionKind            // one of the SIX
  runNo?: number                        // default 1 — NOT optional in the assertion
  punchEventIds?: readonly string[]
  punchPairId?: string | null
  detail?: Record<string, unknown>
}): Promise<{ id: string; runNo: number }>
```

**Guarantee that matters most.** `run_no` (`0300:255-261`) exists **because of** `no-silent-cleaning.spec.ts` — its own DDL comment: *"`POST /imports/{id}/rerun` re-runs resolve, clean and pair over the same punches, and without this both passes' rows sit in one batch indistinguishable — so the itemised report doubles and `no-silent-cleaning.spec.ts`'s «one action per moved punch» sees two."* An `EXISTS` predicate that ignores `run_no` stays green forever.

**Hard limit the helper enforces:** there is **no rule value and no action value that can represent a rejected or skipped ROW.** The eight rules are `same_state_duplicate, noise_pair, orphan, over_20h_span, roster_aware_pair, punch_state_breach, filo_night_repair, manual_pair`; the six actions are `collapsed, discarded, queued, flagged, paired, monitored`. One survey lane listed "cleaning_action (to justify any excluded row)" in l2's `db_rows_needed`; such an INSERT is a `23514`.

---

## A.3 Helpers that must live in p0/, p1/ or p2/ — not p3/

### A.3.1 `seedStoredObjectFixture` → **`api/test/fixtures/p0/index.ts`**

```ts
export async function seedStoredObjectFixture(options?: {
  key?: string; bucket?: string; contentType?: string
  originalName?: string | null; uploadedBy?: string; sizeBytes?: number
}): Promise<{ key: string; bucket: string; sha256: string; sizeBytes: number }>
```

`stored_object` is migration `0008` — phase 0's. Columns per `0008:43-53`. **Flag: duplicated by inline SQL today** at `api/test/fixtures/p1/index.ts:1004-1017` inside `seedDocumentFixture`, which cannot be reused because it also inserts a `person_document` and therefore a `person`; and again at `api/test/gates/p1/onboarding.spec.ts:143`. T03a extracts it and refactors `seedDocumentFixture` to call it. Use `api/db/seed/p3/placeholders.ts`'s `placeholderSha256`/`placeholderSizeBytes` rather than inventing a third digest scheme.

**Callers.** inv-21, authorisation-document-required, per-department-policy, gate-from-date, import-biotime-idempotent, l1, l2, l5, l8, l9 (any seeded batch naming a file), offline-week.

### A.3.2 `seedSiteGeoFixture` → **`api/test/fixtures/p1/index.ts`**

```ts
export async function seedSiteGeoFixture(options: {
  code: string; clientId?: string; nameAr?: string
  lat?: number | null; lng?: number | null
}): Promise<{ id: string }>
```

`site.geo_lat`/`geo_lng` have existed since `0101:113-114`; `seedOrgFixture`'s site INSERT (`p1:279-291`) lists `(id, legal_entity_id, client_id, code, name_ar, name_en, created_by)` and **no geo columns** — **[VERIFIED, the gap is real]**. `site` is phase 1's table, so the helper belongs beside `seedOrgFixture`, not in p3.

**Callers.** geographic-implausibility (three sites: implausible pair, plausible pair, one with geo NULL), travel-matrix-symmetric, a20.

### A.3.3 `seedRosterCoverFixture` → **`api/test/fixtures/p2/index.ts`**

```ts
export async function seedRosterCoverFixture(options: {
  contractIds: readonly string[]
  period: string
  hours?: number                       // default 8; 12 for the suggested-fill case
  restWeekdays?: readonly number[]
  siteId?: string
}): Promise<{ shiftTypeId: string; patternId: string; assignmentIds: string[] }>
```

Composes the five phase-2 builders that already exist — `seedShiftTypesFixture` (`p2:336`), `seedCycleFixture` (`p2:409`), `seedPatternFixture` (`p2:517`), `seedPatternDays` (`p2:570`), `seedAssignmentFixture` (`p2:637`) — so that **fourteen phase-3 specs stop each rediscovering that `attendance_record` needs a roster before it means anything.**

**Correction two survey lanes need:** there is no `hours` option on `seedPatternFixture`. **[VERIFIED HERE]** `SeedPatternOptions` (`p2:488-506`) takes `days?: readonly DaySpec[]`, and the hours come from `weekdayMonth(period, {hours})` (`p2:239`). The table is `roster_pattern`, not `pattern`.

**Callers.** c6, c7, c8, inv-07, inv-09-grid-totals, grace-vs-discretion, person-day-alerts, out-of-roster, suggested-fill-12h, geographic-implausibility, manual-from-to, pairing-rate, stale-reference-revalidation, offline-week, cell-edit.perf.

---

## A.4 Duplicates by name — do not write these

| Proposed by a lane | Already exists at | Ruling |
|---|---|---|
| `ensureDeviceFixture` | `api/test/fixtures/p3/index.ts:60` | **Exists.** Wrap it (A.2.1); never redefine. |
| `seedIdentifierFixture` | `api/test/fixtures/p1/index.ts:852` — and it already calls `ensureDeviceFixture` itself (`p1:869-877`) | **Exists.** `seedCorpusIdentitiesFixture` loops over it. Do not call `ensureDeviceFixture` too. |
| `seedActiveAttendanceRuleSet` / `seedRealTemplatesAndActivate` / `seedActiveRuleSetFixture` | `seedRuleTemplates()` `api/db/seed/templates.ts:61`; `seedSystemRuleSet()` `api/db/seed/system-rule-set.ts:69`; already imported by `gates/p3/queue-sla-per-kind.spec.ts:10-12` | **Three names, one thing.** Collapse to `seedAttendanceRuleLayer` (A.2.2). |
| `authorAndActivateDraftRuleFixture` | `seedDraftRuleSet` (`p0:181`), `activateSeededRuleSet` (`p0:225`), `target`/`condition` (`p0:250`/`254`) | **Exists**, and as specified it raises `23505`. Replace with `supersedeActiveSystemRuleSetFixture` (A.2.3). |
| `seedAttendanceMonthFixture` building 456 contracts | `seedPerfCohort()` `api/test/fixtures/p2/perf-shutdown-456.ts:39` | **Exists.** The new helper adds records only. |
| a FormData/multipart assertion helper for a17/t05 | `formBody(init)` `app/test/pages/e07.spec.tsx:556-557`; `e02.spec.tsx:1222` | **Exists** (privately, per the house self-contained-spec rule). Copy it in-file; do not extract. |
| `seedReasonCode` | `api/test/fixtures/p0/index.ts:372` | **Exists.** |
| `seedDepartmentFixture` | `api/test/fixtures/p2/index.ts:1023` | **Exists.** |
| `runFiloVerificationScript` "the first TS spec to shell out" | `inv-05.spec.ts:1,25`, `inv-22.spec.ts:1`, `inv-02-ci-grep.spec.ts:1` all use `promisify(execFile)` | **Pattern exists** three times. Copy `inv-05.spec.ts`'s `REPO`-from-`import.meta.url` shape. The dependency is **xlrd 2.0.2**, not openpyxl (`filo_20260815.py:62`). |
| `owedBy` | `api/src/operations/rostering/not-implemented.ts:11` | **Pattern exists.** Phase 3 gets its own file, same shape (§B.2). |

---

## A.5 Corpus accessors that must grow (`api/test/fixtures/corpus/index.ts`)

### A.5.1 `tadamonSiteCell` — **without it inv-07's blank half cannot be written**

```ts
export function tadamonSiteCell(row: number, day: number): number | null | undefined
```

**[VERIFIED HERE by census over the committed JSON]:**

| array | nulls | zeros | numbers |
|---|---|---|---|
| `PHOSPHATE_JULY_CELLS.rows[].days` | **0** | 516 | 724 |
| `TADAMON_SITE_VS_SALARY.rows[].days` | **0** | 111 | 1005 |
| `TADAMON_SITE_VS_SALARY.site_employees[].days` | **142** | **0** | 912 |

`salaryCell()` (`corpus/index.ts:280-291`) reads `sheet.rows` and its `?? null` fires only past index 30 — every `days` array is exactly 31 long. So for both sheets it returns `undefined` (no row) or a number, **never `null`**. The 142 genuinely blank cells live in `site_employees`, which no accessor reaches. Without this helper, inv-07's blank half is either invented (violating CONVENTIONS §5) or dropped — and dropped leaves only the zero half, which was never in dispute.

*Delicious inversion worth putting in inv-07's header:* the sheet with the zeros has no blanks, and the sheet-view with the blanks has no zeros. The pair is genuinely cross-view.

### A.5.2 `presenceDifferences()` — computed, not the stale constant

```ts
export function presenceDifferences(): ReadonlyArray<{ biotime_id: number; day: number; kind: 'D' | 'B' }>
```

**[VERIFIED HERE — this is a real corpus defect.]** `PHOSPHATE_JULY_CELLS.presence_differences` is a **hand-written constant** at `extract.py:146-159` (`PRESENCE_DIFFS`), copied from `verification-scripts/07` and never checked against the data the same script writes. `fixtures.spec.ts:197` asserts only `toHaveLength(4)`.

Recomputing the comparison from the fixture's **own two arrays** — `TRANSACTION_JULY.presence_by_biotime_day` against `DowamRow.days` over the 34 ids in `biotime_id_to_row`, joining through **`row.index`** (not array position — `salaryCell` gets this right, a naive spec would not):

| committed | recomputed |
|---|---|
| `{19, 15, D}` | — *(device HAS day 15, sheet cell is 12 → they AGREE)* |
| `{24, 30, B}` | `{24, 30, B}` ✓ |
| — | **`{25, 26, B}`** *(device HAS day 26, sheet cell is 0 → a real difference, unrecorded)* |
| `{32, 27, D}` | `{32, 27, D}` ✓ |
| `{35, 26, D}` | `{35, 26, D}` ✓ |

The count 4 is coincidentally right; **two of four entries are wrong.** A `pairing-rate.spec.ts` written to the house standard — asserting *which* cells differ, so a pair of cancelling errors cannot pass — gets a red that is the fixture's fault. One that instead trusts the constant would have the implementer tune the pairing engine to a stale comment. **BLOCKS-FANOUT, R-5.**

### A.5.3 `filoPairsBy`

```ts
export function filoPairsBy(method: 'filo_night_repair' | 'filo_row'): readonly FiloPair[]
```

**[VERIFIED HERE]** `FILO_AUG.pairs` has 16 entries: **15 `filo_night_repair` + 1 `filo_row`**, and the single `filo_row` pair **is TEJ465** (`entry_date 2026-08-14`, in 16:51, out 16:52, `duration_seconds 60`, rows `[207]`). c4 must assert `filoPairsBy('filo_night_repair').length === 15` and never "16 pairs", which would silently claim c2's noise pair as a night repair. See **R-4**.

### A.5.4 `corpusNaturalKeyCollisions`

```ts
export const TRANSACTION_JULY_NATURAL_KEY_COLLISIONS = [
  { rows: [202, 203],   serial: 'BRMC220860113', biotime_id: '13', at: '2026-07-03 05:57', state: 'Check In'  },
  { rows: [1470, 1471], serial: 'BRMC220860113', biotime_id: '61', at: '2026-07-03 06:47', state: 'Check Out' },
  { rows: [1662, 1663], serial: 'BRMC220860113', biotime_id: '8',  at: '2026-07-03 05:57', state: 'Check In'  },
] as const
```

**[VERIFIED HERE, exactly three.]** A fourth near-miss exists and is *not* a collision: rows 650/651, badge 32, 2026-07-21 17:15, one Check In and one Check Out — a **zero-second pair**, which is c2's noise shape sitting in the BioTime corpus and is worth naming in c1's header.

### A.5.5 `TB140_NIGHT` has no `duration_seconds`

**[VERIFIED HERE]** `corpus/index.ts:313-320` carries `badge, in_date, in, out_date, out, entry_date` and **no duration**. The 44,220 lives on the `FILO_AUG.pairs` entry. `NAJEH_MONTH_CROSSING` (`:303-309`) **does** carry `duration_seconds: 44_160`. A spec writing `TB140_NIGHT.duration_seconds` does not compile; one hard-coding 44220 has written a golden number that came from arithmetic. **T03a adds `duration_seconds: 44_220` to `TB140_NIGHT`, sourced from the pairs entry**, so the two constants are symmetric.

---

## A.6 The app-side ruling (§A's last item, and it is a "do not write")

**RULED: no `app/test/support/fetch.ts`. Every screen spec builds its own `vi.stubGlobal('fetch', …)` in-file.**

The precedent is deliberate and stated: `app/test/pages/a08.spec.tsx:72` — *"`fetch` is stubbed with `vi.stubGlobal`, not msw — msw is not installed and the twenty-odd page specs already share this pattern"* — and the same sentence at `r01.spec.tsx:112`. `app/test/` holds no support directory; thirty-three landed page specs each build their own stub, and a08's header calls each spec a standalone specification. **[VERIFIED: `app/test/pages/` holds 33 files; `app/test/` holds only `api-client.spec.ts`, `auth-boundary.spec.tsx`, `r07-has-no-mutations.spec.ts`, `render.test.tsx`, `pages/`.]**

Two binding rules go in **all sixteen screen briefs verbatim**:
1. **msw is not a dependency.** `gate.md:75` says "against msw with OpenAPI examples". `app/package.json` devDependencies are `@testing-library/jest-dom, @testing-library/react, @types/node, @types/react, @types/react-dom, @vitejs/plugin-react, autoprefixer, jsdom, oxlint, postcss, tailwindcss, typescript, vite, vitest` — no msw. Use `vi.stubGlobal`.
2. **Import the PAGE, never `app/src/api/attendance.ts`.** `a08.spec.tsx:77-79`: *"No `app/src/api/rostering.ts` is imported. It does not exist yet — the wiring lane creates it — and importing it would break `pnpm typecheck`, which is part of the gate."* `app/src/api/` holds `auth, client, identity, lookups, onboarding, org, rostering, rules, tags, users` and an `AuthBoundary` — no attendance.

---

# B. THE MODULE SURFACE

## B.0 The governing principle

**The cheapest correct surface is the best one, and a 404 from an unregistered route is a perfectly good red.** The *only* argument for declaring a symbol now is: **a named spec file would fail to compile without it.** An unresolved import is not a red test — it is an uncollectable suite, strictly worse than the fixture error T03 forbids, because the file never runs at all.

Verified starting point: `api/src/operations/attendance/index.ts` is **one comment line, 103 bytes, zero exports**. `api/src/app.module.ts` registers seventeen modules across phases 0–2 and no attendance or sync module. `createTestApp()` (`api/test/support/app.ts:118`) builds the real `AppModule` through the real `configureApp` chain, so every phase-3 route 404s in the real error envelope today.

**Registering an EMPTY module changes nothing about that.** An empty `@Module({})` registers no controllers and therefore no routes; the 404 survives. This is the crucial property that makes §B.3 safe.

## B.1 `api/src/operations/attendance/index.ts` — the barrel

Nine symbols. Each one's justification is a named spec file that does not compile without it.

| # | Declaration | Spec files that FAIL TO COMPILE without it | Owed by |
|---|---|---|---|
| 1 | `export interface PunchSourceRunner { ingest(rows: readonly PunchRow[], ctx: IngestContext): Promise<ImportResult> }`<br>`export function createPunchSourceRunner(): PunchSourceRunner` | `c1`, `c3`, `c5`, `c6`, `no-silent-cleaning`, `pairing-rate` — six files build on `TRANSACTION_JULY.punches`, which is **already-parsed JSON**, and there is no HTTP path for it: `createImportSchema` (`punch.ts:82-134`) is `strictObject({source_kind, device_id?, site_id?})` with the file as a multipart part, and `spec.md:456` says the JSON is the test input and the xlsx never is. `PunchSource`/`PunchRow` exist as contracts (`punch.ts:355`/`310`); nothing implements the port. | P3-T05 |
| 2 | `export interface FiloParser { parse(buffer: Buffer): PunchSourceResult }`<br>`export interface FiloRepairer { repair(events: readonly PunchEventRow[]): FiloRepairResult }`<br>+ two `create*` factories | `filo-verification-unit` must import the parser directly to compare its output against `FILO_AUG.pairs` pair for pair. A 404 cannot express that assertion. | P3-T06 |
| 3 | `export interface ResolutionService { resolve(event, on: string): Promise<Resolution> }` + factory | `resolution-entry-date` (no HTTP surface in spec §4 for identity resolution) | P3-T07 |
| 4 | `export interface CleaningEngine { clean(batchId: string, runNo?: number): Promise<CleaningSummary> }` + factory | `no-silent-cleaning`, `c1` | P3-T07 |
| 5 | `export interface PairingService { pair(batchId: string, rule: 'naive' \| 'oldest_plausible'): Promise<PairingSummary> }` + factory | `c3` — PD-119 requires **every assertion to name its rule**, so the service must expose which rule it ran; a service producing one number makes 263-vs-265 untestable. Also `c4`, `c5`, `pairing-rate`. | P3-T07 |
| 6 | `export interface AttributionService { attribute(pairId: string): Promise<AttributionOutcome> }` + factory | `attribution-chain` | P3-T08 |
| 7 | `export interface PayableService { payable(recordId: string): Promise<PayableTrace> }` + factory | `c7` — its entire assertion is this function's output (the rounding step, the `applied_at` branch, and `record.ts:547`'s out-of-roster gate step). It is also the only thing permitted to move `payable_seconds` past `0301`'s trigger. | P3-T08 |
| 8 | `export function createOvertimeCoverageReader(): OvertimeCoverageReader` | `per-department-policy` and `gate-from-date` both assert `resolvePolicy(record)` directly and **no route in spec §4's complete table returns it**. `OvertimeCoverageReader` already exists fully typed at `authorisation.ts:607-610`, and its own doc says it is *"Implemented in the attendance module and exposed through its `index.ts`"* — which is a comment line. Also `inv-21`'s write-order clause needs `createOvertimeAuthorization`. | P3-T10 |
| 9 | `export async function escalateOverdueQueueItems(tx: Tx, asOf: string): Promise<number>` | `queue-sla-escalation` — "the hourly job escalates it at T + 48 h + 1" (`gate.md:63`) and there is no HTTP route for a pg-boss cron (`spec.md:366`). **`asOf` is a parameter, not `now()`**, because the seed pins `detected_at` to fixed August-2026 literals (`api/db/seed/p3/queue.ts:116-127`) precisely so "overdue" does not drift with the calendar. | P3-T09 |

Every factory body is `owedBy('<name>', 'P3-Tnn')`.

## B.2 `api/src/operations/attendance/not-implemented.ts` and the nine `*.factories.ts`

Copy `api/src/operations/rostering/not-implemented.ts` verbatim (it is 693 B and its doc comment states the rule: *"a factory that returned a plausible empty object would let a controller answer `200 []` for a service nobody has written, which is how a control comes to be present, green and dead"*).

Nine files, **one per wave-1 lane**, each ~300 B, mirroring `assignment.factories.ts` (299 B, verified):

```
ingestion.factories.ts        P3-T05   createPunchSourceRunner
filo.factories.ts             P3-T06   createFiloParser · createFiloRepairer
cleaning.factories.ts         P3-T07   createResolutionService · createCleaningEngine · createPairingService
records.factories.ts          P3-T08   createAttributionService · createPayableService · createAlertsService
queues.factories.ts           P3-T09   createQueueService · escalateOverdueQueueItems
authorisation.factories.ts    P3-T10   createOvertimeAuthorizationService · createOvertimeCoverageReader
grid.factories.ts             P3-T11   createGridService · createPasteService · createSuggestService
devices.factories.ts          P3-T12   createDeviceService · createTravelMatrixService
```
plus `api/src/surfaces/sync/sync.factories.ts` — P3-T13.

## B.3 `api/src/app.module.ts` — six empty modules

```ts
import { AttendanceImportModule }      from './operations/attendance/attendance-import.module.js'      // P3-T05
import { AttendanceQueueModule }       from './operations/attendance/attendance-queue.module.js'       // P3-T09
import { AttendanceAuthorisationModule } from './operations/attendance/attendance-authorisation.module.js' // P3-T10
import { AttendanceGridModule }        from './operations/attendance/attendance-grid.module.js'        // P3-T11
import { AttendanceDeviceModule }      from './operations/attendance/attendance-device.module.js'      // P3-T12
import { SyncModule }                  from './surfaces/sync/sync.module.js'                           // P3-T13
```

Each is `@Module({ controllers: [] })` with the header `rostering-assignment.module.ts` already uses (verified verbatim): *"`app.module.ts` registered this module EMPTY before the wave started … it is the one file every lane would otherwise edit, and several lanes editing one file in one working tree is how a wave loses work."*

Six, not nine: T06/T07/T08 own no HTTP surface of their own. `daily_sheet`'s routes (`GET /api/daily-sheets`, `/{id}/sign`, `/{id}/print`) are unowned in `tasks.md` — see **R-25**; provisionally they go in `SyncModule` (`0305` is one migration).

## B.4 What does NOT need to exist — be strict

| Not built | Because |
|---|---|
| **Any controller, route handler, or DTO** | 404 is the correct red for 51 of the 62 files. Registering a controller that throws turns every one of them from 404 into **500**, which changes what they prove. STATUS.md line 72 records phase 2's "nineteen T09 projection 404s" as the correct shape. |
| **Any service implementation** | A throwing factory is the whole surface. |
| **`api/test/perf/seed-attendance.ts`** | P3-T20's file. `seedAttendanceMonthFixture` (A.2.11) is the bridge; a *static import* of a file that does not exist is an uncollectable suite. |
| **`app/src/api/attendance.ts` / `sheets.ts` / `devices.ts` / `authorisations.ts`** | P3-T14/T15/T18's files; importing them breaks `pnpm typecheck` (a08.spec.tsx:77-79). Screen specs import the **page**. |
| **`app/src/pages/attendance/T14RosterVsActual.tsx`** | P3-T17's file (`tasks.md:50`). Its absence is why `t14.spec.tsx` **cannot be written in T03** — see R-17. |
| **msw, exceljs, xlsx, any BIFF reader, Dexie** | None is a dependency. Adding one is a wave-0 stack decision (CONVENTIONS §2 puts ExcelJS in phase 8; `tasks.md:34` leaves the xls reader to P3-T06's brief). See **R-12**. |
| **A CSV parser / `CsvUpload`** | `punch.ts:354`'s doc comment names it; no exported symbol, no task's file list. See **R-13**. |
| **A `daily_sheet_template` table** | Referenced by `0305:39`'s bare `TEXT` and existing in no phase. `DailySheetPrintView.template` is asserted **null**. |
| **`ROUNDING_GRANULARITIES` / `ROUNDING_APPLIED_AT` re-exports** | …actually these **must** be added. See R-19 — it is a one-line contract edit, not a module surface. |

## B.5 The permission catalogue — **RULED: land it in T03a**

**[VERIFIED HERE, in full.]**
- `api/test/authz/matrix.ts:98` — `PERMISSIONS` holds **135 codes** across `audit, employment_contract, iam, identity, lookups, org, payment_instruction, person, person_disbursement_profile, portals, rostering, rules, tags`. **Zero `attendance.*`.** (`grep -c "attendance\." matrix.ts` → 0.)
- `api/test/support/app.ts:153` — `asStaff()` grants `[...PERMISSIONS]`.
- `api/src/app.module.ts:129` — `PermissionGuard` is a global `APP_GUARD`, and its own header says **FAIL CLOSED**: *"An endpoint that declares no permission and is not `@Public()` is refused, loudly."*
- `api/test/authz/screen-permissions.spec.ts:61-75` — the **thirteen** phase-3 codes sit in `KNOWN_UNBACKED`, asserted by **exact equality** at line 178, with the reverse direction at 182: *"a code that the matrix now grants is not 'unbacked' — remove it from the list."*
- `api/test/authz/matrix.spec.ts:225` — `PERMISSION_MATRIX` must have exactly `ROLES.length * PERMISSIONS.length` rows; `ROLES.length` is **10**; line 275 requires at least one role allowed per code.

**The phase-2 disaster this repeats.** STATUS.md:85: *"TEN OF THE TWELVE PHASE-2 SCREENS WERE GATED ON A PERMISSION THAT EXISTS NOWHERE … found independently by six different spec authors, none of whom could fix it from a test file."*

**Why T03 alone does not need it, and why that is not a reason to defer.** Today a 404 precedes any permission check, so every P3 spec is red for the right reason. The day P3-T05 registers `ImportsController` with `@RequirePermission('attendance.import.run')`, every L and C spec flips to **403** — a wrong-reason red that reads as an authorisation defect. A lane cannot fix it: `matrix.ts`, `matrix.spec.ts` and `screen-permissions.spec.ts` are shared files, and three lanes editing them concurrently is exactly what §2.3 exists to prevent.

**The ruling, with its cost stated.** T03a lands, in one commit:
1. The thirteen codes appended to `PERMISSIONS` (135 → 148).
2. **130 new `PERMISSION_MATRIX` rows** (13 codes × 10 roles), each a real allow/deny decision — the only genuinely expensive part, and it is orchestrator work by definition.
3. The phase-3 block removed from `KNOWN_UNBACKED` (`screen-permissions.spec.ts:62-75`).
4. `'P3'` added to `LANDED_PHASES` (`screen-permissions.spec.ts:52`).

Line 155's `expect(landed.length, 'the three landed phases own 32 of the 81 screens').toBe(32)` must move to four phases and the T-attendance count; **[VERIFIED]** `app/src/pages/attendance/` holds thirteen files and `screens.ts:100`'s section header reads `── T — Attendance (13) ──`.

**What T03a must NOT do here:** add a T-14 row to `screens.ts`. That would break `screen-permissions.spec.ts:140` (`toBe(81)`), `:146`, and `app/test/auth-boundary.spec.tsx:116`/`:124` — three landed assertions in two workspaces. It is P3-T17's, with `T14RosterVsActual.tsx`. See R-17.

---

# C. THE CONTRADICTION LEDGER

Ranked by money at risk, then by spec files at risk. **BF** = BLOCKS-FANOUT (a spec cannot be written correctly until the orchestrator rules). **RO** = RECORD-ONLY.

---

### R-1 · **BF** · `person_identifier` scope for `biotime_id`: device or site? — 10 spec files, and the PRD §9 headline metric

**Disagrees:** `spec.md:222` ("resolved through `person_identifier` scoped to the device's **SITE**") vs `spec.md:457` ("`person_identifier(kind = biotime_id, scope = device)`") vs `spec.md:250` (hedges: "scope matches (device **or** site)") vs `queue.ts:105-108` ("a badge is only unique within a device's own numbering (`person_identifier(kind = biotime_id, scope = device)`, phase 1)").

**Fact [VERIFIED HERE]:** 1,404 punches on `BRMC225360022`, **156** on `BRMC220860113`, and **17 of the 37 ids punch on both** (`8,9,12,13,14,16,17,29,31,46,49,50,54,55,58,61,64`).

**What a spec author who did not notice writes:** `seedCorpusIdentitiesFixture({scope:{deviceSerial:'BRMC225360022'}})` for all 37, per `spec.md:457`. 156 punches — **10 % of the month** — quarantine as `unknown_badge`, and `pairing-rate.spec.ts` cannot reach 99 % no matter how correct the pairing engine is, for a reason that has nothing to do with pairing. The lane then debugs the pipeline.

**Recommended resolution:** **SITE scope for `biotime_id`; DEVICE scope for `client_badge`.** BioTime numbering is per-installation (both Phosphate readers are one installation, one site); a FILO badge is per-reader. Amend `spec.md:457` and `queue.ts:105-108`; leave `spec.md:250`'s `device or site` predicate, which already admits both. `queue.ts`'s `unknown_badge` subject_ref keeps `device_serial` — it identifies *where the sighting happened*, not the identifier's scope, and that distinction goes in the amended comment.

**Cost:** one `spec.md` line, one contracts doc comment, one `gate.md` §2a row, one PD. **Zero code.**

---

### R-2 · **BF** · Every golden pairing number is computed over **uncleaned** punches; the spec pairs over **cleaned** ones — 4 files, and BR-5 is money

**Disagrees:** `extract.py:305-345` (`scan_pathologies` iterates the raw `punches` list, counting duplicates and running the state machine in **one pass with no filtering**) and `extract.py:369-395` (`scan_oldest_plausible` likewise) vs `spec.md:278` (`for p in punches (cleaning_state = kept)`).

**Consequence:** in the naive machine, a check-in arriving while another is pending is +1 unpaired. Collapse the 48 same-state duplicates first — as stations A→B require — and most of those +1s disappear. **An importer that cleans then pairs cannot produce 148 or 263.** `gate.md` gives no guidance, and the difference is between a gate that measures the implementation and one that measures a Python script.

**What a spec author writes:** `expect(summary.unpaired_punches_queued).toBe(148)` after a full clean-then-pair import, and it is red forever against a correct implementation.

**Recommended resolution:** **the corpus numbers describe a PRE-cleaning scan of the file; the system's post-cleaning residue is a different number and the gate does not fix it.** `c1` and `c3` assert the pre-cleaning scan against `TRANSACTION_JULY.expected` by running the pairing service in a `preCleaning: true` mode (symbol #5 in §B.1 already takes a rule name; it takes this too), and assert *separately* that the post-cleaning residue is **≤** the pre-cleaning one with every difference carrying a `cleaning_action`. New `gate.md` §2a row. **Cost:** one parameter on `PairingService`, two `gate.md` rows, one PD.

---

### R-3 · **BF** · Three of the 1,560 corpus punches share a natural key — 1,560 rows cannot exist, and 48 collapses cannot happen

**Disagrees:** `0300:192-193` (`punch_event_natural_key` UNIQUE on `(device_serial, raw_badge, punched_at, punch_state)`) vs `gate.md:15`/`gate.md:90`'s corrected **48**.

**Fact [VERIFIED HERE]:** exactly three byte-identical pairs — rows 202/203, 1470/1471, 1662/1663 (§A.5.4). All three have a **zero-second** gap, so `extract.py`'s 3-minute scan counts them among the 48 while the database refuses the second of each. **At most 45 `same_state_duplicate` cleaning actions can ever be written.**

**What a spec author writes:** a fixture inserting 1,560 rows (`23505`, a fixture error), or `expect(summary.duplicates_collapsed).toBe(48)` (red forever).

**Recommended resolution:** the importer reports a natural-key rejection as `punch_events_already_present`, not as a collapse. `c1` asserts the **closed identity** `1560 = 1557 + 3 + 0` (`punch.ts:592-594`), `duplicates_collapsed === 45`, and `TRANSACTION_JULY.expected.duplicates_within_3min === 48` as the *file's* count with the 3 named. `gate.md` §2a row. **Cost:** one §2a row, one PD, §A.5.4's constant.

---

### R-4 · **BF** · `c2` and `c4` make opposite claims about TEJ465, and the committed corpus sides with `c4` — plus a landed spec is already green on it

**Disagrees:** `gate.md:16` ("TEJ465 16:51 → 16:52 becomes two `discarded_noise` events and **no pair**") vs `gate.md:18` (c4 re-pairs "into the pairs of `filo-aug.json`") vs the corpus.

**Fact [VERIFIED HERE]:** the **one** `filo_row` pair in `FILO_AUG.pairs` **is TEJ465** — `{entry_date:'2026-08-14', in:'16:51', out:'16:52', duration_seconds:60, rows:[207]}` — and `fixtures.spec.ts:147` (`expect(sameDay).toHaveLength(1)`) and `:177-178` (`duration_seconds === 60`) are **green today**. Also: TEJ465 has a **second** row (208, 2026-08-15, in 07:55, `side:'in'`), so the badge yields **three** synthesised events, not two.

**What a spec author writes:** whichever of c2/c4 runs second discovers the other's assertion is false.

**Recommended resolution:** **the importer forms the row-pair; cleaning then discards it as noise.** c2 asserts: the `filo_row` pair is created, then a `cleaning_action(rule='noise_pair', action='discarded')` names both events, both events move to `discarded_noise`, and the pair is **excluded from the shift count** (it may remain as a row). c4 asserts `filoPairsBy('filo_night_repair').length === 15` and names the `filo_row` pair as c2's. Both cite `fixtures.spec.ts:150`'s closed identity `2×15 + 1 + 97 + 85 = 213`. **Cost:** two `gate.md` §2a rows, one PD.

---

### R-5 · **BF** · `presence_differences` is wrong in two of four entries — and it is the input to the PRD §9 headline number

Full evidence in §A.5.2. `extract.py:146-159` is hand-written; `fixtures.spec.ts:197` asserts only the length.

**Recommended resolution:** **the accessor computes it (§A.5.2); the constant is corrected in the same commit and `fixtures.spec.ts:197` grows a `toEqual`.** Additionally, **pin the denominator**: `gate.md:51`'s "99.6 % observed" is `4 / (34 × 31 = 1054) = 99.62 %`; the union of presence days (602) gives 99.34 %. `pairing-rate.spec.ts` must name which. **Cost:** one `extract.py` edit + regenerated JSON (P3-FIX-03), one corpus accessor, one `fixtures.spec.ts` line, one `gate.md` §2a row.

---

### R-6 · **BF** · The out-of-roster gate zeroes payable for a reason that has nothing to do with the case — 6 spec files

**Disagrees:** `record.ts:547-566` (`PayableOutOfRosterGate.withheld_seconds` — *"is zero unless `out_of_roster && accepted_by === null`"*) and `record.ts:567-585` (step 4 of `PayableTrace`) vs `0301:289-297` (the AFTER INSERT **statement** trigger that sets `out_of_roster` from `rostering_day()` for every row a statement writes) vs `spec.md` §2.8's `payable()` pseudocode, which never reads acceptance. STATUS.md carried-forward 38.

**What a spec author writes:** `c7` seeds two records with `device_seconds` 40,920 and 20,400 and no roster; both land `out_of_roster = true, accepted_by NULL`; a correct payable layer withholds the whole day and `payable_seconds` is **0**, not 41,400. The likeliest "fix" is to assert 0 — which quietly deletes the case. `grace-vs-discretion`'s `payable_seconds = device_seconds` fails the same way; `person-day-alerts`' 8+9 and 12+13 totals fail; `geographic-implausibility`'s two records at two sites are out-of-roster twice over; `inv-09-grid-totals`' exception row contributes **zero to the totals**, making its central assertion pass **vacuously**.

**Recommended resolution:** **`seedRosterCoverFixture` (§A.3.3) is mandatory in every one of those six fixtures**, and `seedAttendanceRecordFixture` returns `outOfRoster` so the caller asserts rather than assumes. `inv-09` builds its exception on `GridCell.adjusted` (§A.2.12), **never** on `out_of_roster`. **Cost:** one p2 helper; the rulings text goes in six briefs.

---

### R-7 · **BF** · `rule_set_one_active_system` forbids the escape three lanes proposed — 3 spec files

`0006:77-78` is a partial UNIQUE on `(legal_entity_id)` WHERE `status='active' AND kind='system'` with **no date predicate**; `0006:144` freezes an activated set (INV-15). "Two effective-date windows", "a NEW draft on top of system-v1" and "author-and-activate" all raise `23505` — a **fixture error**, the forbidden mode.

**Recommended resolution:** `supersedeActiveSystemRuleSetFixture` (§A.2.3) — supersede the incumbent, then activate. `c7`, `grace-vs-discretion` and `per-department-policy` all use it; no lane writes a second author-then-activate path. **Cost:** one helper (~40 lines).

---

### R-8 · **BF** · `spec.md` §2.6's pseudocode cannot produce the number `gate.md` §2a attributes to it

`spec.md:277-291` keeps a **single** `pending` variable, overwritten unconditionally on a new check-in, and has a **silent-drop branch** that violates §2.5's "never dropped". `extract.py:350-405` keeps `pending: list[dict]`, selects `ok[0]`, and counts the rest as `stray_in`. PD-119 (`gate.md:92`) says 265 comes from "spec §2.6's rule".

**Consequence:** an implementer following §2.6 literally cannot reach 265, 706, or 12+56+80; a `c3` author asserting 265 "because that's spec §2.6's rule" is asserting a number only `extract.py` produces.

**Recommended resolution:** rewrite `spec.md` §2.6's pseudocode to `extract.py:350-405`'s algorithm verbatim, and delete the silent-drop branch. **Resolve before P3-T07 is briefed.** **Cost:** ~15 lines of `spec.md`, one PD.

---

### R-9 · **BF** · `manual` vs `manual_pair`: spec §4 writes a value the DDL refuses, and the contracts comment tells the reader to invent a third

**Disagrees:** `spec.md:414` ("manual pairing → `pairing_method = manual`") vs `0300:354-355` (`punch_pair_manual_has_no_events CHECK (pairing_method <> 'manual' OR (in_event_id IS NULL AND out_event_id IS NULL))`) and `0300:325-329` (the CHECK list **does** include `manual_pair`) vs `punch.ts:742-753` (*"BLOCKING … `PAIRING_METHODS` has no value for 'a human paired two existing events', so the fix is a new value in `enums.ts` and its migration (`manual_repair`)"*) — **which is stale: [VERIFIED HERE] `enums.ts:129-138` already has eight values including `manual_pair`.**

**What a spec author writes:** `c6` and `t06` assert a successful two-event repair with `pairing_method:'manual'` → the INSERT is refused; or they follow `punch.ts:742` and specify `manual_repair`, which does not exist.

**Recommended resolution:** **`manual_pair` is the value.** Amend `spec.md:414` and `spec.md` §1.1's list; correct `punch.ts:742-753`'s BLOCKING comment in T03a (it ties this mechanism to C6's entire rationale, so a c6 author reads it first). **Cost:** two doc edits, one `gate.md` §2a row.

---

### R-10 · **BF** · `gate.md:19`'s `over_20h_span` half is not reproducible from the two employees it names

**Disagrees:** `gate.md:19` ("الزغول / البياري continuous loops produce `over_20h_span` items **and** a `over_24h_person_day` flag") vs the corpus. Pairing every punch of biotime_id 49 (79 punches) and 50 (70 punches) under **both** rules gives 35 and 33 spans, **maximum span 12.42 h**, and **zero** spans over 20 h.

What the corpus *does* show: 49 on 2026-07-29 = 43,140 + 43,320 = **86,460 s**; 50 on 2026-07-29 = **86,580 s** and on 2026-07-04 = **86,460 s** — three person-days over 24 h.

**What a spec author writes:** a synthetic long span (inventing a number, forbidden by CONVENTIONS §5), or an assertion that can only ever be red.

**Recommended resolution:** **strike `over_20h_span` from the c5 row.** The case's real shape is stronger and is exactly why `spec.md` §2.9 makes the alert a PERSON-day one: two individually-innocent 12-hour spans summing past 24 h on one entry day. `gate.md` §2a row. **Cost:** one §2a row, one PD.

---

### R-11 · **BF** · `gate.md:31` and `CleaningSummary`'s own identity cannot both hold on the corpus file

**Disagrees:** `gate.md:31` ("`row_count` equals the physical row count") and `0300:63` ("Rows PARSED") vs `punch.ts:586-590`'s identity `parsed_rows = punch_events_inserted + punch_events_already_present + rows_rejected` and `punch.ts:601` ("Mirrors `import_batch.row_count`").

**Fact [VERIFIED]:** `TRANSACTION_JULY.expected.rows = 1708` (ws.max_row, asserted at `extract.py:96`/`:274`) against `expected.punches = 1560`. The 148-row gap is 1 title + 1 window line + 37 section headers + 37 column-header rows + 72 blanks.

**The trap inside the trap:** 148 is **also** `expected.unpaired_naive` — `gate.md` §2a's corrected C1 number. An author who lands on `rows_rejected === 148` finds a number that looks corroborated and means something else entirely.

**Recommended resolution:** add a **third field** — `physical_rows` on `ImportBatchRow`/`CleaningSummary` — so `row_count` (= `parsed_rows` = 1560) keeps the identity and `physical_rows` (1708) satisfies `gate.md:31`. `extract.py:290-291` already computes `header_rows` and `blank_rows` and does not write them; T03a's `extract.py` edit writes both. **Cost:** two contract fields, one migration column (defer to P3-T05's brief or a `0307`), one §2a row. **This also fixes l2's golden number, which is otherwise unwritable.**

---

### R-12 · **BF** · No spreadsheet reader or writer exists in the workspace — the L family's file format is unruled

**Fact [VERIFIED]:** `api/package.json` has no `exceljs`, `xlsx` or BIFF dependency; CONVENTIONS §2 puts ExcelJS in **phase 8**; `tasks.md:34` leaves the xls reader to P3-T06's brief. One survey lane proposed `buildImportFileFixture(kind: 'biotime_export'|'filo_xls'|'csv_upload')` returning a Buffer — **two of three kinds are unbuildable in T03**, and every spec on them is red at the *fixture*.

**Recommended resolution:** **every L fixture is a text `csv_upload`.** `gate.md:30` says "the CSV upload validator" in its own words, and `spec.md:229` says csv_upload's column contract **is** the BioTime one (the ten `TX_COLS` at `extract.py:66-67`) — so a CSV can carry a lying header (l1), extra physical rows (l2), a row-2 declared window (l5), NBSP/broken-date/name-in-code-column corruption (l8) and an undeclared numeric column (l9), all buildable today with a heredoc. `l8`'s BioTime half additionally asserts against the parser entry point behind `owedBy('BioTimeExportFile','P3-T05')`. **Cost:** one builder helper (`buildCsvUploadFixture`, below), one `gate.md` §2a row. **No dependency.**

```ts
export function buildCsvUploadFixture(rows: readonly Partial<BioTimePunch>[], options?: {
  header?: readonly string[]                       // default: TX_COLS verbatim
  declaredWindow?: { start: string; end: string }  // written as row 2
  corrupt?: 'nbsp' | 'broken_date' | 'name_in_code_column' | 'bare_duration_column'
  extraPhysicalRows?: number
}): { buffer: Buffer; filename: string; physicalRowCount: number }
```
Callers: l1, l2, l5, l8, l9, c10 (if R-13 keeps it), import-biotime-idempotent (two byte-identical buffers).

---

### R-13 · **BF** · `c10` and four of five L files are orphaned: no corpus, no CSV parser, no owning task

**Fact [VERIFIED]:** `api/test/fixtures/corpus/` holds exactly `extract.py`, `fixtures.spec.ts`, `index.ts` and the four JSON files `spec.md:456` names — **no `amco-*.json`**, no AMCO accessor. `README.md:45` assigns *"AMCO's check-out-time classification source"* to **phase 7** explicitly. `tasks.md:33-42`'s "Tests to make green" columns name **`l8` and no other L file**, and name `c10` nowhere. No document states the decoding rule for `6.3` meaning 15:30 (a decimal-hours reading gives 6h18m).

**Recommended resolution (two parts):**
- **`c10`: DEFER.** Add a `gate.md` §2a row saying phase 3 will not have it, the way PD-126 did for manual-from-to's totals-only site, and move it to phase 7 beside `by_checkout_time`. Writing it now produces a vacuous test or invented numbers. *(Alternative, more expensive: commission a fifth extraction from the committed AMCO workbook, mirroring P3-T01 — ~3 h of orchestrator work for one spec file. Not recommended.)*
- **`l1`, `l2`, `l5`, `l9`: assign to P3-T05.** `CsvUpload` is one of `punch.ts:355`'s four `PunchSource` implementations and `spec.md:229` gives it BioTime's column contract; add `ingestion/csv-upload.parser.ts` to T05's file list and the four files to its "Tests to make green" column. Otherwise four specs are written red with **no lane obliged to make them green**, and they stay red past the phase's "done".

**Cost:** one `gate.md` §2a row, one `tasks.md` edit, one PD. **Removes 1 file from the T03 list (61 → after t14, 62 total writable).**

---

### R-14 · **BF** · `locked_conflict` has no agreed source in phase 3 — one quarter of `paste-diff-applies-nothing`, plus t01

**Disagrees:** STATUS.md:887-888 (*"`GridCell.locked` and `locked_days` have no source in phase 3 at all"*) vs `grid.ts:172-179` (*"TWO SOURCES, AND THEY ARE NOT THE SAME LOCK: the column is locked when the period is closed (`GridResponse.locked_days`), and a single cell is locked when its own sheet has been signed … or its record has left `captured`"*) vs `0305:31-42` (`daily_sheet` **does** land in this phase) and `0301:85-88` (`attendance_record.status`).

**Recommended resolution:** **the CELL lock is a signed `daily_sheet` (`0305`) — in phase 3. The COLUMN lock (`locked_days`) has no phase-3 source and is asserted as `[]`.** `seedDailySheetFixture` (§A.2.15) is written. t01 may render a locked column from a *stubbed* payload but must not assert any server computes `locked_days`. **Cost:** one helper, one `gate.md` §2a row, one line in t01's and paste's briefs.

---

### R-15 · **BF** · The four perf specs go **GREEN** on a 404 — and `pnpm gate` never runs them

**Fact [VERIFIED]:** `api/vitest.config.ts:22` excludes `test/perf/**`. A file whose measured call 404s and whose only assertion is `expect(elapsed).toBeLessThan(1500)` passes in single-digit milliseconds, forever, invisibly.

**Recommended resolution, in all four briefs verbatim:** **assert the response first, time second** — status 200 *and* a payload whose shape and `total_row_count` match the seeded dataset — exactly as `api/test/perf/matloob-recompute.perf.ts:76-84` asserts `written` beside its elapsed. Plus: `import.perf.ts` cannot be measured against the ~1,560-punch corpus (two orders of magnitude below 80 k); it is written to **fail loudly** with an explicit `throw` naming P3-T20 until the input exists — never as a permanently-green placeholder. Plus: every header records **which tree its numbers came from**, because carried-forward 44 records that phase 2's three budgets in this same run were measured against a database where `rostering_day()` returned NULL for 208 of 286 contracts, and the omission of exactly that sentence is what made 673 ms uncitable.

---

### R-16 · **BF** · `legal_entity` survives every truncation and a landed spec already leaks two attendance settings

Full evidence in §A.2.16. **Recommended resolution:** `withAttendanceSettings` (§A.2.16), mandatory in six briefs; never assume NULL, never assume 2026-08-01. **Cost:** one helper.

---

### R-17 · **BF** · `t14.spec.tsx` cannot be written in T03 — strike it from `tasks.md:22`

**Fact [VERIFIED]:** `app/src/pages/attendance/` holds exactly thirteen files, `T01`…`T13`. There is **no `T14RosterVsActual.tsx`**. Every landed page spec imports its component directly (`r01.spec.tsx:6`), and `a08.spec.tsx:77-79` makes importing a not-yet-created file a `pnpm typecheck` break — part of the gate. **There is no way to write a compiling red spec.**

Secondary (and the survey led with it): adding a T-14 row to `screens.ts` breaks `screen-permissions.spec.ts:140` (`toBe(81)`), `:146`, `app/test/auth-boundary.spec.tsx:116` and `:124`, and contradicts `screens.ts:100`'s own `── T — Attendance (13) ──`.

**Recommended resolution:** strike `t14` from `tasks.md:22`; record it against **P3-T17** (`tasks.md:50`), which already owns the component, the `screens.ts` row and the T-7 title. Its contracts already exist (`rosterVsActualQuerySchema` `grid.ts:803`, `RosterVsActualResponse` `grid.ts:875`), so nothing else blocks T17. **Cost:** one `tasks.md` edit. **Removes 1 file (→ 62 writable).**

---

### R-18 · **BF** · PD-126 grants `manualEntrySchema` a totals path that does not exist, and PD-126 disagrees with itself

**Disagrees:** `DECISIONS.md:289`'s headline (*"`manual_entry` stays from-to as PD-12 says"*) vs its own second consequence and STATUS.md:836-837 (*"`manualEntrySchema` GAINS a totals path gated on the RECORD's own `times_unknown`"*) vs the landed schema: `record.ts:245-258` declares `in_at: timeString` and `out_at: timeString`, both **required**, inside a `z.strictObject` whose only `superRefine` refuses `out_at === in_at`. Grepping `packages/contracts` finds `times_unknown` only as a **read** field (`record.ts:155, 633, 720`; `grid.ts:229`).

**What a spec author writes:** `manual-from-to`'s second half against a raw `ownerPool` INSERT (proving `0301:105-106`'s CHECK and nothing about the endpoint), or `t10` against a totals command that **does not compile**.

**Recommended resolution:** **settle PD-126's internal disagreement in favour of the totals path, and land the schema change in T03a** — `manualEntrySchema` gains a discriminated `{ seconds }` variant, refused unless the target record is `times_unknown`. Without it, `manual-from-to`'s corrected half, `paste`'s numeric-cell-on-blank-day create path and `t10`'s CaptureRow all have no expressible shape. **Cost:** ~15 lines of `record.ts`, one PD amendment. *(If the orchestrator declines: all three halves are written as untyped request bodies whose red is a schema refusal, and that must be said in three briefs.)*

---

### R-19 · **BF** · `c7` would not compile: `ROUNDING_GRANULARITIES` is not re-exported

**Fact [VERIFIED]:** `rounding.ts:36` and `:44` define `ROUNDING_GRANULARITIES` and `ROUNDING_APPLIED_AT`; `rules/templates/index.ts:85-86` forwards **only** `roundingParameters, ROUNDING_STEP_SECONDS` and the type `RoundingGranularity`; `contracts/src/index.ts:88-89` forwards exactly those. A `c7` importing `ROUNDING_GRANULARITIES` from `@tajwal/contracts` does not compile — a spec that never runs, not a red one.

**Recommended resolution:** T03a adds both value constants to `rules/templates/index.ts` and `contracts/src/index.ts`. **Cost:** two lines. *(Also note `record.ts:466-468`'s comment "rounding.ts admits one granularity and one applied_at today" is stale — the template was widened in P3-T04.)*

---

### R-20 · **BF** · The `attendance_out_of_roster` refresh consumer has no drain — `out-of-roster.spec.ts`'s second clause has no mechanism, even in principle

**Fact [VERIFIED]:** `0298:47` registers the consumer; `setup.ts:78-83` re-registers it every run; `drainRefreshQueue()` (`drain.ts:158-177`) reads and marks **only** `REFRESH_CONSUMERS.rosteringProjection` (`drain.ts:159, 174`); a grep across `api/src` and `packages` returns `attendanceOutOfRoster` at exactly two places — its definition (`drain.ts:20`) and its re-export (`rostering/index.ts:324`) — **with no caller**. `0301`'s triggers fire only on writes to `attendance_record` itself, while a roster change writes `pattern_assignment`.

**Recommended resolution:** **T03a declares `drainAttendanceOutOfRoster(tx)` in the attendance barrel** (a tenth symbol, `owedBy(…, 'P3-T11')`), and `out-of-roster.spec.ts` asserts against it. This is carried-forward 30's second dependency; PD-117/PD-118 answered only the DB-schema half. **Cost:** one barrel line; the implementation is P3-T11's. *(Without it, the clause is unwritable and must be struck via §2a.)*

---

### R-21 · **BF** · The truncation grain: per **test**, not per **file** — and it decides how six heavy specs are structured

**Disagrees:** `api/test/setup.ts:123-126` (`beforeEach(async () => { … await truncateAll() })`) vs CONVENTIONS §2 (*"tables truncated per file"*) and `api/test/fixtures/p3/index.ts:11-13` (*"`test/setup.ts` truncates every business table before each file"*).

**Consequence:** `pairing-rate` wants to import 1,560 punches once and assert several things; `no-silent-cleaning` wants the same batch across its rules; `c1` likewise. `beforeAll` runs *before* the first `beforeEach`, so the data is truncated out from under the first `it()`. The escapes are one giant `it()`, a per-test re-import, or `VITEST_PERF=1` (which belongs to the perf suite).

**Recommended resolution:** **one `it()` per heavy corpus import, with the header saying why**, for `c1`, `c3`, `no-silent-cleaning`, `pairing-rate`, `c5`, `c6`. Correct `CONVENTIONS.md` §2's row and `p3/index.ts:11-13`'s comment to say "before each test". **Cost:** two doc lines; the ruling goes in six briefs.

---

### R-22 · **BF** · Device alerts: one condition, one alert, or two? — `device-pull-and-silence`

**Disagrees:** `device.ts:291-296` (*"Raising `silent` on top of `no_credentials` would be two alerts for one condition, and the one that gets fixed is the one that names the fix"*) vs `api/db/seed/p3/estate.ts:262-272`, which pushes **both** kinds for every polled device in one loop, and `estate.ts:212-222` + STATUS.md carried-forward 42(b), which call it a known unfixed gap (*"T-12 shows two alerts for one fact on every device in the estate"*) vs `0304:173-174`'s `UNIQUE (device_id, kind) WHERE cleared_at IS NULL`, which permits either.

**Recommended resolution:** **`awaiting_credentials` suppresses `silent`** — one alert. The seed's duplication becomes a P3-T12 fix, and `device-pull-and-silence` asserts the single alert. Also: the spec must positively assert `DeviceSilence.state === 'not_polled'` for `ATR-DEV-01` (a `client_device` that will never write a `device_pull`, so `silent_since` grows from enrolment forever) — `gate.md:67` does not name that state and it is the branch the estate actually exercises. And it must **not** assert over the whole `device_alert` kind vocabulary: `clock_drift` (`0304:156-157`) has no detector anywhere. **Cost:** one §2a row, one PD, one seed fix in T12's brief.

---

### R-23 · **BF** · `suggested-fill-12h`'s accept half has no endpoint, and `'مقترح'` is unreachable online

**Disagrees:** `spec.md:334`/`gate.md:61` ("accepting writes `source_flag = مقترح`") vs `grid.ts:594` (*"IT WRITES NOTHING"*) and `grid.ts:602-608` (a query with no body) vs `record.ts:245-258` (`manualEntrySchema` has no field producing it) — the **only** `accepted_suggestion` in the package is `sync.ts:480`, on the **offline** outbox's `manual_entry` variant.

T-1 is a desktop screen; `/sync/outbox` is the PWA's surface. A spec author either routes a desktop test through the offline endpoint (architecturally backwards) or discovers mid-write that `manualEntrySchema` needs a new field.

**Recommended resolution:** folded into **R-18** — the same `manualEntrySchema` amendment adds `accepted_suggestion` + `suggested_seconds` to the online create path. Then `suggested-fill-12h` asserts both halves through `POST /api/attendance/suggest` (read) and `POST /api/attendance/manual` (accept). **Cost:** included in R-18. *Note: `suggested-fill-12h` must NOT re-prove the walk — `roster-day-grain.spec.ts` has landed and owns it (its fixture at `:74-82` uses `weekdayMonth(JULY,{hours:8})`, its suggested-fill block at `:158-179`). This file's distinct job is the HTTP wrapper, the INV-9 envelope, and a NEW 12 h pattern.*

---

### R-24 · **BF** · `t13`'s query shape: spec §4's prose vs the landed `strictObject`

`spec.md:423` says `?scope=&period=&tolerance=`; `mismatchQuerySchema` (`grid.ts:684-700`) is `z.strictObject({ period, site?, department?, person?, contract?, tolerance_seconds?, mismatch_only })` — **no `scope`, no `tolerance`**, and `tolerance_seconds` is integer **seconds** while T-13's slider is in hours (`grid.ts:692-695`). A `strictObject` refuses both spec-§4 names.

Same class of slip in three sibling places, all **[VERIFIED]**: `PUT /travel-matrix`'s body is `{pairs, preview}` (`device.ts:558-611`), not §4's bare array; `POST /sync/outbox` answers a `SyncOutboxReplayResponse` object (`sync.ts:623-642`), not §4's bare array; and **every endpoint in every survey lane's list omitted the `/api` prefix** (CONVENTIONS §4, `spec.md:408`, `support/app.ts:125`) — a 404 for the wrong reason, indistinguishable from the right one until the controller lands.

**Recommended resolution:** **the contract wins; spec §4's table is corrected in T03a.** One line in every brief: *"take the request shape from the Zod schema, never from spec §4's prose, and every path starts `/api`."* **Cost:** four `spec.md` rows.

---

### R-25 · **BF** · Two contract types have no producer, and one endpoint has no contract

- `OtPolicyReportResponse` / `OtPolicyNotRequiredFinding` (`authorisation.ts:649-685`) — fully typed, cited to `spec.md:371` and `gate.md` §8, and **no row in spec §4's complete table returns it** (I read `spec.md:410-434` row by row). `per-department-policy`'s "`not_required` appears on the completeness report" is unwritable as HTTP.
- `GET /attendance/{id}` — named at `spec.md:446` (T-8's history) and in **no** §4 row; grepping `record.ts` finds it only in prose (`:239, :286, :596-597`). No query schema, no response type, no history type. `t08` cannot assert a shape.
- `GET /api/daily-sheets*` — three routes in §4, owned by no task's file list.

**Recommended resolution:** add three rows to spec §4 (`GET /api/overtime-authorizations/policy-report?period=`, `GET /api/attendance/{id}`, and assign the daily-sheet routes to P3-T13 with `SyncModule`); declare `otPolicyReport()` as barrel symbol #11. Where the shape is still open (`GET /attendance/{id}`'s history), **the spec names the missing endpoint in its header** the way `queue.ts:663-665` names its own, rather than inventing a shape a wiring lane must then guess at. **Cost:** three `spec.md` rows, one barrel line, one `tasks.md` edit.

---

### R-26 · **BF** · `t07`'s kind rail has no endpoint, and three files give three counts

**Disagrees [ALL VERIFIED]:** `app/src/nav/screens.ts:107` renders «ستة عشر نوع طابور» (**16**); `T07ReviewQueues.tsx:197` renders «عبر 17 نوع طابور مراجعة» and its rail comment says 17; `enums.ts:198-219` declares **twenty**; `enums.ts:223-230` names T-7's «17» KPI as *"quoting one of the wrong ones"*; `queue.ts:668-671` says *"THE RAIL IS COUNTED ACROSS ALL TWENTY KINDS"*. And STATUS.md:893-894 + `queue.ts:663-665`: `useQueueKinds` **has no endpoint in §4**; the rail is embedded on the list response as `kinds` so T-7 renders in one round-trip.

**Recommended resolution:** twenty is the number; the rail is asserted as the `kinds` **field on `GET /api/review-queue`**, never as a second fetch. `screens.ts:107`'s label and the component's «17» are P3-T17's to fix, so `t07` asserts the corrected text and is red on it. Additionally `t07`'s defer case must **not** assert that deferring clears the overdue badge — carried-forward 34: `review_queue_item_overdue` (`0302:140-142`) indexes `status IN ('open','deferred')` and a deferral never moves `due_at`, so that is the open defect, not the behaviour. **Cost:** one line in t07's brief, one in queue-sla-escalation's.

---

### R-27 · **RO (but fix in T03a)** · The contracts package contradicts itself on the corpus numbers, in the doc comment directly above the type `c1` asserts against

**[VERIFIED]** `punch.ts:580-582` — *"the corpus numbers (**49, 13, 172**, 1,318 vs 14) are what these fields should EQUAL in the gate's replay"* — sitting directly above `CleaningSummary`. Also `punch.ts:26`, `punch.ts:732-733` ("172 unpaired of 1,560"), `device.ts:763-770` (`PAIRED_RATE_TARGET`'s own comment: "798 in, 762 out, **172** unpaired"). One file away, `enums.ts:122` says **148**. `spec.md:265`/`:267`/`:293` still say 49 / 172 / 260, and `spec.md:456` restates the whole pre-correction set as the fixture's own expected counts **and** calls the Phosphate population 36 when `biotime_id_to_row` has **34** keys.

**Recommended resolution:** T03a corrects `punch.ts:26, 580-582, 732-733` and `device.ts:768` to the §2a numbers, and corrects `spec.md:265, 267, 293, 456`. Binding rule in every C/L brief: **quote cleaning counts from `TRANSACTION_JULY.expected`, never from a doc comment.** **Cost:** six line edits.

---

### R-28 · **RO (but fix in T03a)** · `gate.md` contradicts itself: §2a corrects c1 to 48 while §3's manual checklist still walks the operator to 49

`gate.md:90` (**48**) vs `gate.md:104` (*"the cleaning report shows **49 duplicates**"*). Phase 2 grew a **§3a** precisely because the manual checklist needed the treatment §2a gave the automated table (PD-104, STATUS.md:92). Phase 3 has a §2a and no §3a, so the manual gate walk will report a mismatch against its own corrected automated gate, and the operator's likeliest conclusion is that the implementation is wrong.

**Recommended resolution:** create `gate.md` §3a in T03a. Cheap, and it also carries R-3's 45-vs-48 distinction to the operator. **Cost:** ~10 lines.

---

### R-29 · **RO** · Three travel-time formulas, and the seed loader names the wrong pair

`0304:199-201`'s `COMMENT ON TABLE` and `spec.md:180` both say *great-circle ÷ 70 km/h* (≈186 for Shidiya↔Sahab) vs `api/db/seed/p3/estate.ts:330,334` (`ROAD_FACTOR 1.35`, `AVG_ROAD_SPEED_KMH 65` → exactly 270, `gate.md:95`). Carried-forward 43. **And** `estate.ts:324-326` says *"this exact pair reproduces spec §6's 270-minute **Sahab↔Attarat** figure"* — Attarat↔Sahab is **99** (`gate.md:96`); Shidiya↔Sahab is 270. The one prose sentence a test author would open for a golden number names the wrong pair, off by nearly 3×, and nothing asserts it.

**Recommended resolution:** `travel-matrix-symmetric.spec.ts` and `a20.spec.tsx` assert **write mechanics only** — an arbitrary value written on (A,B), read back on (B,A) — and **take no number from `0304`'s prose or `estate.ts`'s header.** `geographic-implausibility` sets 148 itself with `source='edited'`. `seed-idempotent.spec.ts:234-267` already owns the seeded matrix (28 rows, zero unordered, `travel_minimum_minutes(CEM,SHD) ≤ 15`); do not duplicate it. Fix `estate.ts:324`'s sentence and correct `spec.md:180`; `0304`'s comment cannot be edited (CONVENTIONS §3) and needs a `COMMENT ON` in a later migration.

Also for the same two files: `putTravelMatrixSchema`'s `superRefine` (`device.ts:579-609`) **refuses both directions of one pair in one body** — the most likely wrong implementation of "symmetric update" is exactly that, so it is the assertion worth writing; `travelMatrixQuerySchema` has only a `site` filter, so the readback uses `travel_minimum_minutes(a,b)` (`0304:208-213`, which resolves LEAST/GREATEST and returns NULL for an absent pair — the "not evaluated" answer); and carried-forward 39 says a pair can never be **removed** (no DELETE, no status, and 0 is not "not evaluated"), so no spec asserts that clearing a cell removes a pair.

---

### R-30 · **RO** · `2F004` is neither live nor correctly named

`inv-15.spec.ts:22` declares `const RESTRICT_VIOLATION = '2F004'` and `:218` re-exports it *"so a reader can see which error class the trigger raises"* — it is **never compared to anything**. `2F004` is `modifying_sql_data_not_permitted`; `0301:364`/`:371` and `0006:138`/`:157` raise `restrict_violation`, which is **`23001`**. The live house precedent is `inv-02-no-write-path.spec.ts:224` (`'23001'`) and `assignment-support.ts:53`.

**Consequence:** an author who takes inv-15 as the model asserts 2F004, fails against a correct database, and "fixes" it by loosening to `rejects.toThrow()` — which passes on a fixture error too. **Recommended resolution:** cite `inv-02-no-write-path.spec.ts:224` in inv-07's brief; fix inv-15's dead constant in T03a (one line).

---

### R-31 · **RO** · `createImportSchema` for `csv_upload` requires **at least one**, not exactly one

`punch.ts:127-132` raises only when **both** `device_id` and `site_id` are absent — a request carrying both is **accepted**. (Contrast `manualPairSchema` at `punch.ts:850-869`, which *does* enforce exactly-one and says so.) A spec asserting 422 for a csv_upload naming both fails against a correct implementation. The at-least-one reading also matters to l1: an author who believes both are forbidden never exercises the branch where a named device and a named site **disagree**, which is where site attribution actually goes wrong (`0300:117-120`).

---

### R-32 · **RO** · `PunchEventRow` and `ImportBatchRow` are incomplete, and one stale sentence will be read as licence

- `PunchEventRow` (`punch.ts:365-404`) declares itself *"Every column of `punch_event` (0300)"* and omits **`legal_entity_id`** (NOT NULL, `0300:145-146`) and **`source_row_no`** (`0300:149-150`, added *"so an L8 parse warning can point at the punch it made"*). So l8's warning→punch link — the half that makes "recorded, never dropped" checkable — cannot be asserted through the response shape.
- `punch.ts:475-479` states as fact that *"`punch_event` carries neither `site_id` nor `legal_entity_id`"* — **false since `0300:145`**, and the T05 lane will read it as licence to skip CONVENTIONS §4's mandatory scope predicate.
- `ImportBatchRow` (`punch.ts:206-211`) omits `inserted_count` (`0300:64`, the number *"the console headlines"*) and declares `checksum: string` where the DDL makes it nullable and unique **per legal entity** (`0300:110-112`), not globally — which matters directly to `import-biotime-idempotent.spec.ts`.

**Recommended resolution:** T03a adds the three fields and corrects `punch.ts:477`. **Cost:** four lines.

---

### R-33 · **RO** · `l5`'s window is INCLUSIVE at both ends, and 40 real punches sit on the far bound

`punch.ts:335-345`: *"BOTH BOUNDS ARE INCLUSIVE, which is the one range in this codebase that is not half-open."* `TRANSACTION_JULY.window = {start:'2026-07-01', end:'2026-08-01'}` and **[VERIFIED HERE] 40 punches are dated 2026-08-01** — including ناجح's 06:00 out-punch, the phase's signature pair. The first synthetic case an l5 author reaches for — "a July file containing an August punch" — is a case the corpus proves must be **ACCEPTED**. An out-of-window fixture must be dated 2026-08-02 or later, and the 1-August punches are the negative control.

Related, and it settles l5's source: `punch.ts:349` says `declared_window` is *"null for FILO and CSV, which declare nothing"* — but **`FILO_AUG` carries `{from:'2026-08-14', to:'2026-08-15'}`** (verified), derived from its rows, which `punch.ts:198-204` says must **never** be the comparison basis. Under R-12, l5 is a `csv_upload` whose **row 2** declares a window (spec.md:229 gives csv_upload the BioTime contract, whose declaration is row 2) — buildable today, no contract change, no library. Note also `TRANSACTION_JULY.window` is `{start,end}` while `PunchSourceWindow` is `{from,to}`: map, never spread.

---

### R-34 · **RO** · `one open item per subject` is really `one unresolved item`

`0302:133-135`'s predicate is `WHERE status <> 'resolved'`, not `WHERE status = 'open'`. A `queue-actions` test written to `gate.md:64`'s wording would miss that a **deferred or escalated** item also occupies the slot. Also: `assigned_to` and `resolved_by` are bare `TEXT` with **no FK** (`0302:95, 103`), so the audit assertion must read the `audit_event` row rather than trust a join that does not exist. And the sub-case is **already true today** with a raw two-INSERT test — the spec author must decide whether it belongs here as a documented-but-passing invariant.

---

### R-35 · **RO** · Every SLA column is nullable, so a detector that resolves no SLA is invisible to the escalation job

Carried-forward 39: `due_at`, `escalates_to_role_id` and `queue_sla_rule_id` are all nullable (`0302:84-91`) while `spec.md:401` says every kind resolves a rule — and `review_queue_item_overdue`'s `AND due_at IS NOT NULL` predicate (`0302:142`) hides such a row from the job **forever**. Without a NOT-NULL assertion, `queue-sla-escalation` is satisfied by a detector that resolves no SLA at all. The file must therefore carry **three** cases `gate.md:63` never asked for: the open-item escalation, a deferred item **not** escalated inside its window, and a created item whose `due_at` **is not null**.

---

### R-36 · **RO** · c8's «36» is not the «36» §2a corrects to 37 — do not apply the correction

**[VERIFIED HERE]** `TADAMON_SITE_VS_SALARY.rows` has exactly **36** entries (sheet rows 2–37), `site_fingerprint_markers` has **3**, and the fixture's own `note` says *"Three of 36 rows have machine evidence … The other 33 have none."* `gate.md:93`'s 36→37 is the **BioTime export's** employee/section-header count (`expected.blocks = 37`). Applying §2a here breaks a true count.

The real trap is that `rows` (36) and `site_employees` (34, sheet rows 27–60, generated from the three day templates at rows 4/5/6) are **different sections of the same workbook**, the markers live in the SITE section, and `biotime_id_to_row` (`{'8':26,'65':10,'68':12}`) indexes the الدوام one — and it indexes `row.index`, **not array position** (`salaryCell` gets this right; a hand-written spec would not).

Second c8 trap: `GridCell.hours` is `payable_seconds` rendered (`grid.ts:130-133`), not `device_seconds` — so with no payable layer a punch-backed row reads `'0.0'` and a template-only row reads `null`. INV-7 still holds, but "punch-backed wins" proves nothing until P3-T08 lands. c8's header must say which half is provable in T03.

---

### R-37 · **RO** · `c7`'s corpus rounds 5h40m to **6**, and `gate.md:21` asserts **5.75**

`gate.md:21` («`5h40m` → `5.75` under quarter») vs `requirements.md:161-162, :501`, `PRD.md:1436`, `analysis/verification-analysis.md:167` and `rounding.ts:11-13`, all recording *"11h22m→11.5 beside 5h40m→6 in one file"* — 6 is `nearest_hour`. Both are true and answer different questions: the corpus records what the **workbook** did; the gate states what the **system** must do under a **named** rule. CONVENTIONS §5 says golden numbers come from the corpus, and the only corpus number for 5h40m is 6.

**Recommended resolution:** c7's header states the distinction explicitly — *it is the case's whole point, that no rule exists and this is therefore a choice* — and every assertion names its granularity. Arithmetic verified against `ROUNDING_STEP_SECONDS` (`rounding.ts:56-61`) under round-half-up: 40920/1800→41400; 40920/900→40500; 20400/900→20700. c7 is the one Case-C file with **no corpus JSON behind its numbers**; say so in the header.

---

### R-38 · **RO** · Customer workbooks are tracked, and the corpus loader asserts the opposite as a fact

CONVENTIONS §7:104 forbids committing files from `docs/files-sent-from-them`; `git ls-files docs/files-sent-from-them/` returns 15 tracked files including `Transaction_July_2026.xlsx`, `FILO_20260815-101013.xls` and the AMCO workbook. And `api/test/fixtures/corpus/index.ts:18` states *"`extract.py` … produce these files from `docs/files-sent-from-them/`, **which is not committed**"* — false in this checkout, in the header every Case-C spec imports.

**Consequence:** an author who checks the filesystem finds the workbook, writes a real multipart integration test that passes today, and has built a spec on a file the project's own convention says will be deleted.

**Recommended resolution:** correct `corpus/index.ts:18` to say the workbooks are tracked today and will be removed; **binding rule in every C/L brief: the JSON is the input, the workbook never is** (`spec.md:456`). The one exception is `filo-verification-unit.spec.ts`'s Python half, which `gate.md:52` requires against the raw `.xls` — runnable here today (`.venv/bin/python3` is 3.14.6 with **xlrd 2.0.2**, the script's actual dependency per `filo_20260815.py:62`, and openpyxl 3.1.5). T03a rules that the spec **skips** with a named message when `.venv` is absent rather than failing.

---

### R-39 · **RO** · Two contracts-package doc blocks describe a world this database cannot hold

- `authorisation.ts:619` — *"TAJWAL's is NULL, the corpus legal entity's is `2026-08-01` so the parallel-run months evaluate with the gate **off**"*. Wrong twice: `estate.ts:499-500` says migration 0003 created the one row and *"a second is structurally impossible"*, and `estate.ts:505-512` sets **TAJWAL's own** to 2026-08-01 — which switches the gate **ON** for August, the entire point of PD-125. This is the doc block a `gate-from-date` author reads first, because it is attached to `OtAuthorizationGateConfig`.
- `queue.ts` / `0302:154-159` — the COMMENT still says *"Eleven detectors land in phase 3"* while `0302:19-26` renounces it and `enums.ts:232-248`'s `PHASE_3_QUEUE_KINDS` lists **fifteen**; `spec.md:351` says eleven over a table of fifteen.

**Recommended resolution:** correct `authorisation.ts:619` in T03a; the `0302` comment cannot be edited (CONVENTIONS §3) — record it and correct `spec.md:351`.

---

### R-40 · **RO** · Boundaries against already-landed specs — three files must not re-prove what is green

- **`inv-21` vs `seed-idempotent.spec.ts:411-418`**, which already asserts *"every seeded authorisation has its document — INV-21, in the data as well as the schema"*, and `:389-408`, which already asserts the gate-date invariant (PD-125). inv-21's territory is exactly: the schema refusal (`23502` on a missing `document_key`; `23503` on a key naming no `stored_object`), the 422 without a multipart part, and the write **order** through the barrel symbol. Row counting over seeded authorisations belongs to `seed-idempotent`.
- **`inv-18` vs `inv-08.spec.ts:723-750`**, which already proves `unresolved_badge_sighting` has no terminal `foreign` status and **cites INV-18 by name** in its header (`inv-08.spec.ts:30-33`). inv-18 owns `punch_event` + `review_queue_item(kind IN ('unknown_badge','ambiguous_badge'))` and asserts that `QuarantinedPunch` (`punch.ts:566-576`) carries **both** `review_item_id` and `sighting_id` where phase 1's sighting exists — the two-id shape is what stops the two counts from disagreeing. It must not re-prove inv-08's assertion.
- **`suggested-fill-12h` vs `roster-day-grain.spec.ts`** — see R-23's note.
- **`travel-matrix-symmetric` vs `seed-idempotent.spec.ts:234-267`** — see R-29.
- **`person-day-alerts` vs `queue-sla-per-kind.spec.ts`** — the latter has shipped and owns the per-kind `blocks_close` table; person-day-alerts **reads** `blocks_close`, never re-proves it (and `record.ts:666-671` says both person-day kinds default to **false**, so asserting `true` for the critical flag contradicts the contract).

**Cheapest ambiguous-badge fixture, for inv-18** (worth stating because two constructions were proposed and one needs site plumbing): `0103:119-126`'s EXCLUDE key carries **`kind WITH =`**, so two `person_identifier` rows with the **same value, same scope, overlapping dates** but **different `kind`** — one `client_badge`, one `biotime_id` — are fully legal *and* both satisfy `spec.md:248`'s `kind IN (client_badge, biotime_id) AND value = raw_badge` predicate for one punch. Two rows, one scope, no site match required.

---

### R-41 · **RO** · `GridResponse` is CONVENTIONS §4's one shaped exception, and `exceptions_only` names five predicates of which two have no phase-3 source

- CONVENTIONS §4:77 mandates `{ rows, total_row_count, totals }`; `GridResponse` (`grid.ts:385-411`) has `groups`, not `rows` — deliberate (a row is a contract, grouped under a person, `spec.md:342`), and the module's five other INV-9 surfaces (`grid.ts:519, 584, 653, 777, 885`) do carry the plain shape. inv-09's header says the grid is the one exception and why.
- `exceptions_only` (`grid.ts:94-96`) names **five** predicates — out-of-roster days, absences, adjustments, unauthorised overtime, and person-day alerts — of which `ot_unauthorised` is phase 4's (`grid.ts:290-291`, `string | null`) and `GridPersonAlert` is a detector output. inv-09 and t01 state which are in scope for phase 3 and which are declared-but-empty.
- The pairing inv-09 must get right: `total_row_count`/`total_person_count`/`groups_with_alerts` **narrow** with the filter (`grid.ts:401-403`, "over the whole filtered set") while `totals` and `column_totals` **do not** (`grid.ts:97-98`, "it never narrows the totals"). A spec that gets the pairing backwards passes against an implementation that filters the totals query too.
- INV-7's fourth clause is genuinely ambiguous and inv-07 must resolve it in the file: `PersonMonthTotals.recorded_days` (`record.ts:751`) and `PersonDayTotal.record_count` (`:799`) count **rows** (a zero counts); `GridColumnTotal.headcount` (`grid.ts:368-369`, *"a recorded zero IS NOT A HEAD, which is the second half of INV-7"*) and `PersonDayTotal.claimant_contract_count` (`record.ts:797-798`) count **presence** (a zero does not). `gate.md:40` names only the first kind. Assert all four and label each.
- `payable_seconds = 0` has **three** meanings — a recorded zero; an unaccepted out-of-roster day whose seconds `record.ts:547-552` withholds; a `مقترح` row `month.ts:568` seeds at zero. inv-07's zero row must be deliberately **not** out-of-roster and **not** `مقترح`, and `PersonMonthTotals` reports `zero_days` and `unaccepted_out_of_roster_days` as **separate** numbers (`record.ts:753-758`), which is the schema saying they are different facts.

---

### R-42 · **RO** · Directory collision: phase 3's `l1…l9` and phase 8's `l01…l10` both land in `api/test/cases/l/`

`requirements.md:605-617`'s Group L catalogue is claimed by `gate.md:26-34` (five files, the live import pipeline) and by `phase-8/spec.md:256-271` (ten files, the migration paste tool). Phase 8 **has** partially disclaimed the import half (§2.9: *"The catalog's first purpose (import checks) died with manual migration; the second survives"*), so phase 3 owns it cleanly — but the directory hazard is real, and `requirements.md`'s own L1/L5/L9 examples (leave_balance mapping, the day-31 SS-counter column, the bare «24» deduction) are **payroll** cases claimed literally by phase 8. **Recommended resolution:** a two-line pointer in each `gate.md` at the other, and one line in each L brief: *do not reuse `requirements.md`'s examples; they belong to `POST /attendance/paste` and to tables phase 3 has no schema for.*

---

### R-43 · **RO** · `sync-conflict-never-lww`'s "central edit" is narrower than it reads, and PD-109 describes a guard the migration does not have

- `attendance_record_touch()` (`0301:308-336`) bumps `version` **only** for `device_seconds, entry_date, employment_contract_id, manual_in_at, manual_out_at, source_flag, status` — and `0301:315` says in those words *"`payable_seconds` is deliberately NOT in this list."* A "central edit" outside those seven does not bump, `expected_version` still matches, and **the conflict silently does not fire — a false green.** `out_of_roster` is not among the seven either, so a roster change is not a central edit. And the bump is on UPDATE only (INSERT starts at 1), so a fixture wanting version 2 must issue a real UPDATE.
- PD-109 (`DECISIONS.md:265`) says the trigger is `AFTER UPDATE OF (employment_contract_id, entry_date)`; `0301:227-233` explains that Postgres refuses a column list on a trigger carrying a transition table and `0301:289-297` creates two **bare** triggers with a transaction-local flag guard instead. A fixture author trusting PD-109 believes a small UPDATE does not re-fire the roster walk; **every** UPDATE statement fires it.

---

### R-44 · **RO** · `gate.md:66`'s "overlapping re-pull" cannot happen in this phase, and its two halves are two different mechanisms

`BioTimeApi` is a permanent stub that is *"never a fake success"* (`spec.md:229`) and `api/db/seed/p3/devices.ts:20` says `has_credentials` is **false for every seeded device, deliberately**. Calling `POST /devices/{id}/pull` twice returns `skipped_no_credentials` twice and proves nothing about natural-key idempotency. Exercise it through the **file** path. And note: `0300:110-112`'s checksum UNIQUE makes the **same** file the duplicate case while an **overlapping** file has a different checksum — the two halves of the row are two mechanisms and must not be conflated. "Unknown device serial" means a punch **row's** embedded Serial Number caught by `punch_event_device_serial_fk` (`0304:84-86`, whose COMMENT says *"the foreign key is what makes «loudly» unavoidable"*), **not** the request's `device_id` — `createImportSchema` requires `device_id` for `biotime_export`. `import_batch_failed_has_reason` (`0300:95`) gives the spec something loud to assert on.

---

# D. FINAL FILE LIST AND WAVES

**62 spec files written in P3-T03. 2 deferred (`c10` → phase 7 per R-13; `t14` → P3-T17 per R-17). 2 excluded (`app/test/pwa/*` — `tasks.md:19` gives them to P3-T19, not T03).**

Because T03a writes **all** fixtures up front, **no spec-writing lane touches any fixture file.** The wave boundaries below are therefore about review-queue capacity and ruling dependencies, not file conflicts. ORCHESTRATION §2.2 caps parallelism at **3 lanes**; each wave of ≤7 is dispatched as 3-at-a-time.

**Waves 1–4 require rulings R-1…R-11 landed. Waves 5–8 additionally require R-12…R-16, R-18…R-23. Waves 9–12 additionally require R-24…R-26.**

### Wave 1 — schema truth (4 files) · no ruling beyond R-6, R-16, R-30, R-40, R-41
```
api/test/invariants/inv-07.spec.ts
api/test/invariants/inv-18.spec.ts
api/test/invariants/inv-21.spec.ts
api/test/invariants/inv-09-grid-totals.spec.ts
```

### Wave 2 — BioTime ingestion and cleaning (6 files) · R-1, R-2, R-3, R-5, R-21, R-27
```
api/test/cases/c/c1-cleaning-parameters.spec.ts
api/test/cases/c/c3-midnight-month-crossing.spec.ts
api/test/gates/p3/no-silent-cleaning.spec.ts
api/test/gates/p3/resolution-entry-date.spec.ts
api/test/gates/p3/import-biotime-idempotent.spec.ts
api/test/gates/p3/pairing-rate.spec.ts
```

### Wave 3 — FILO (4 files) · R-4, R-38
```
api/test/gates/p3/filo-verification-unit.spec.ts
api/test/cases/c/c2-noise-pair.spec.ts
api/test/cases/c/c4-filo-night-split.spec.ts
api/test/cases/c/c9-foreign-contractors.spec.ts
```

### Wave 4 — attribution, alerts, person-day (5 files) · R-10, R-6, R-29
```
api/test/cases/c/c5-24h-loops.spec.ts
api/test/cases/c/c6-same-state-same-outcome.spec.ts
api/test/gates/p3/attribution-chain.spec.ts
api/test/gates/p3/person-day-alerts.spec.ts
api/test/gates/p3/geographic-implausibility.spec.ts
```

### Wave 5 — records, payable, grid writes (7 files) · R-6, R-7, R-14, R-18, R-19, R-23, R-37
```
api/test/cases/c/c7-rounding-is-a-choice.spec.ts
api/test/cases/c/c8-attendance-truth-hierarchy.spec.ts
api/test/gates/p3/grace-vs-discretion.spec.ts
api/test/gates/p3/out-of-roster.spec.ts
api/test/gates/p3/manual-from-to.spec.ts
api/test/gates/p3/paste-diff-applies-nothing.spec.ts
api/test/gates/p3/suggested-fill-12h.spec.ts
```

### Wave 6 — queue and authorisation (5 files) · R-7, R-16, R-25, R-34, R-35, R-40
```
api/test/gates/p3/queue-sla-escalation.spec.ts
api/test/gates/p3/queue-actions.spec.ts
api/test/gates/p3/authorisation-document-required.spec.ts
api/test/gates/p3/per-department-policy.spec.ts
api/test/gates/p3/gate-from-date.spec.ts
```

### Wave 7 — devices, travel, sync (6 files) · R-16, R-22, R-29, R-43, R-44
```
api/test/gates/p3/device-pull-and-silence.spec.ts
api/test/gates/p3/travel-matrix-symmetric.spec.ts
api/test/gates/p3/sync-replay-idempotent.spec.ts
api/test/gates/p3/sync-conflict-never-lww.spec.ts
api/test/gates/p3/stale-reference-revalidation.spec.ts
api/test/gates/p3/offline-week.spec.ts
```

### Wave 8 — import validators (5 files) · R-11, R-12, R-13, R-31, R-32, R-33, R-42
```
api/test/cases/l/l1-headers-lie.spec.ts
api/test/cases/l/l2-filtered-totals.spec.ts
api/test/cases/l/l5-off-by-one-dates.spec.ts
api/test/cases/l/l8-parser-tolerance.spec.ts
api/test/cases/l/l9-units-ambiguity.spec.ts
```

### Wave 9 — performance budgets (4 files) · R-15
```
api/test/perf/grid.perf.ts
api/test/perf/cell-edit.perf.ts
api/test/perf/paste.perf.ts
api/test/perf/import.perf.ts
```

### Wave 10 — screens, attendance capture (6 files) · A.6, R-14, R-18, R-24
```
app/test/pages/t01.spec.tsx
app/test/pages/t02.spec.tsx
app/test/pages/t03.spec.tsx
app/test/pages/t04.spec.tsx
app/test/pages/t05.spec.tsx
app/test/pages/t06.spec.tsx
```

### Wave 11 — screens, queues and offline (6 files) · A.6, R-9, R-25, R-26
```
app/test/pages/t07.spec.tsx
app/test/pages/t08.spec.tsx
app/test/pages/t09.spec.tsx
app/test/pages/t10.spec.tsx
app/test/pages/t11.spec.tsx
app/test/pages/t12.spec.tsx
```

### Wave 12 — screens, admin (4 files) · A.6, R-24, R-29
```
app/test/pages/t13.spec.tsx
app/test/pages/a15.spec.tsx
app/test/pages/a17.spec.tsx
app/test/pages/a20.spec.tsx
```

**Total: 4 + 6 + 4 + 5 + 7 + 5 + 6 + 5 + 4 + 6 + 6 + 4 = 62.**

### Deferred, with the `tasks.md` edits T03a must make
| File | Moves to | Ruling |
|---|---|---|
| `api/test/cases/c/c10-checkout-time-kept.spec.ts` | phase 7 (`README.md:45` already assigns the subject there); `gate.md` §2a row saying phase 3 will not have it | R-13 |
| `app/test/pages/t14.spec.tsx` | **P3-T17** (`tasks.md:50`), which already owns `T14RosterVsActual.tsx`, the `screens.ts` row and the T-7 title | R-17 |
| `app/test/pwa/outbox-survives-restart.spec.ts`, `app/test/pwa/degrade-not-refuse.spec.ts` | already **P3-T19** (`tasks.md:19`) — named in `gate.md:75` but not in T03's file list; recorded so nobody adds them | — |

### Also in T03a's `tasks.md` edit
- **P3-T05** gains `ingestion/csv-upload.parser.ts` and `l1`, `l2`, `l5`, `l9` in its "Tests to make green" column (R-13).
- **`pairing-rate.spec.ts` gains an owner.** It is required by `gate.md:51` and named again in §5's evidence list, and appears in **no** task's "Tests to make green" column — because it plausibly spans T05 + T06 + T07 + T08's combined output. Assign it to **P3-T08** (the last of the four) explicitly, or the phase's own headline number never gets measured.