# Manual attendance programme — design rulings (28 Sep 2026)

Owner request (after the client demo): manual attendance is a real, high-volume workflow, not an
emergency fallback. Strengthen what exists (T-1 / T-2 / T-3 / T-10 manual entry, T-6 pairing) and add a
bulk timesheet import. **No new product area, no second calculation pipeline, no approval engine.**

Investigation baseline (main `9f382e76`):

- `POST /attendance/manual` (`grid/manual-entry.service.ts` → `offline/offline-capture.ts#applyOfflineManualEntry`)
  writes `attendance_record(source_flag 'يدوي'|'مقترح')` + a synthetic `punch_pair(pairing_method 'manual')`,
  then `payable()` and `attendanceRecordWriteHooks` (synchronous reclassification). Its only checks: the
  contract exists in the caller's legal entity, one record per (contract, day) → 409, month open → 409.
  Reason optional on create.
- `PUT /attendance/{id}` (adjust) needs a reason; discretion above the ceiling needs an approved override.
- T-1 paste (`grid/paste.service.ts`) writes each `change` cell through `GridService.manualEntry`/`.adjust`.
- T-10 offline capture replays `manual_entry` commands through `surfaces/sync/sync.service.ts` →
  `applyOfflineManualEntry`.
- `POST /punches/pair` (`ingestion/punches.service.ts#manualPair`) writes a `punch_pair('manual_pair')` +
  `cleaning_action` and STOPS: no attribution, no record, no classification until an import rerun; no
  `audit_event`; no closed-period check; `cleaning_action` has no actor column. The API accepts a typed
  `out_at` (one real IN + typed OUT) but T-6 never exposes it, and there is no OUT-only repair at all
  (PD-135's carried gap: «a repair with ONE real event has no valid method»).
- `upsertAttributedRecord` (`records/record-upsert.ts`) sums EVERY pair of the (person, contract, day)
  into `device_seconds` and hard-codes `source_flag = 'آلي'` — including on the ON CONFLICT branch.
- Attendance reads and writes are scoped by legal entity ONLY; site/department `data_scope` grants exist
  (U-121 = site سمنترا, U-112 = JPMC, U-160 = GLD + AMCO) but only the grid's picker honours them.

## MA-1 — One write-admissibility rule for every manual path

Every path that creates or changes attendance by hand — `POST /attendance/manual`, `PUT /attendance/{id}`,
`POST /attendance/{id}/accept-out-of-roster`, paste apply, T-10 offline replay, the T-6 repair, and the
timesheet import — runs the SAME checks, from ONE module (Lane A owns it:
`api/src/operations/attendance/grid/manual-write-rules.ts`). It exposes a pure-ish, read-only
**`checkManualWrite(tx, scope, input) → ManualWriteVerdict`** (for previews: paste diff, timesheet preview)
and **`assertManualWrite(...)`** (throws the first refusal, for writes). Checks, in this order:

1. **Scope** — `assertContractInWriteScope` (`api/src/operations/attendance/write-scope.ts`, already on the
   branch): legal entity + `contractScopeClause` («estate unless narrowed, grants OR'ed»). Refusal = 404
   (PD-223), identical to a missing contract. Services must receive the request's `ScopeContext`
   (thread it from the controller; `WriteContext` alone carries no scopes).
2. **Contract effective on the date** — `effective_from <= entry_date` and
   (`effective_to IS NULL OR entry_date < effective_to`), and `status <> 'suspended'`. An `ended` contract is
   writable inside its own window (back-dated entry for a man who has since left is legitimate).
   Refusal 422 `ContractNotEffective` (new domain error code; details `{contract_id, entry_date,
   effective_from, effective_to, status}`).
3. **Month open** — existing `PeriodClosed` 409 (unchanged).
4. **One record per (contract, day)** — existing `AttendanceRecordExists` 409 on create (unchanged).
5. **No overlap across the person's contracts** — a from-to write's `[in, out)` (crossing midnight allowed)
   must not intersect any OTHER record/pair of the same person with known times (`manual_in_at/out_at`,
   or `punch_pair.in_at/out_at` of pairs attributed to another contract). Refusal 409 `AttendanceOverlap`
   (details: the other record id, contract id, interval). The person-day total across all contracts must stay
   ≤ 24 h → 422 `PersonDayOver24h`.
   **Amended by PD-673 (R1, R8, OD-3): every manual path writes one or more COMPLETE segments** — there is
   no hours-only body, and no payable IN-only record. A segment may cross midnight; the only spelling of a
   24 h segment is **equal clocks plus `ends_next_day = true`** (the equal-clock refusals in
   `packages/contracts/src/attendance/record.ts` and the T-1/paste/T-6 validators accept that form and nothing
   else). Effective segments of one person never overlap, across all their contracts, enforced by the
   `DEFERRABLE INITIALLY DEFERRED` exclusion constraint over attributed, non-superseded, non-held segments
   (`employment_contract_id IS NOT NULL`) — a colliding device segment is stored **held** and opens a critical
   `segment_conflict` item, never silently superseding the approved segment (R7; supersedes the from-to
   correction's supersession of device pairs — PD-256/PD-618/PD-619). A change that does not change what
   happened is an **adjustment** (`discretion` / `approved_reduction`, with reason and approver), never a
   times edit; `correction` is retired for new rows and corrections of what happened are segment changes.
6. **Time ordering / bounds** — keep the existing rules (out ≠ in; earlier out = crossed midnight;
   `MANUAL_ENTRY_MAX_SECONDS = 86_400`). Do not invent new ones.
7. **Reason** — see MA-2.

**Roster is NOT a hard gate** (intentional): the attendance model already admits out-of-roster days and flags
them (`out_of_roster`, not auto-counted, T-13 acceptance). A manual write on a day without a roster succeeds
and is flagged exactly as an imported one would be. Document this in the module's header comment.

## MA-2 — Reason is mandatory for manual attendance

- `reason_code_id` becomes **required** on every manual create whose stored `source_flag` is `'يدوي'`
  (and on every T-6 repair / timesheet row). It is optional ONLY when the write is an accepted roster
  suggestion against a fresh reference (`'مقترح'`) — confirming the plan is not a manual assertion.
  A stale «accepted suggestion» becomes `'يدوي'` (existing rule) and therefore needs a reason too.
- The reason must be a live (`retired_at IS NULL`) `reason_code` of domain `attendance_correction` in the
  caller's legal entity; when that code has `requires_note = true` a non-blank `note` is required.
  Refusal 422 `ReasonRequired` / `ValidationFailed` with the field path.
- Seed the catalogue (`api/db/seed/catalog.ts` and wherever `ReasonCode` rows live in `packages/seed-data`)
  with at least: «لم تُسجَّل بصمة» (no fingerprint captured), «عطل في جهاز البصمة» (device failure),
  «عمل خارج الموقع / مهمة خارجية» (off-site assignment), «تصحيح إداري» (administrative correction,
  `requires_note = true`). Check what already exists first; do not duplicate a code that already says it.
- Persist: `attendance_record` gains nothing new for the reason — the reason travels on the `audit_event`
  (`reason_code_id` + `reason`) and, for T-6, on `punch_pair.reason_code_id/note` (existing columns).
  A manual create's `audit_event` MUST carry the reason (today it can be null).
- **Offline (T-10)**: T-10 must collect one reason for the sheet's typed (non-accepted) rows before it
  queues them. A replayed `manual_entry` command that reaches the server without a reason and would be
  stored `'يدوي'` is refused through the sync path's EXISTING per-command conflict/refusal mechanism
  (surfaced in T-11), never dropped silently and never written without a reason.

## MA-3 — Source semantics

`attendance_record.source_flag` keeps being the record's ORIGIN; existing values stay valid and untouched:

| value | meaning |
|---|---|
| `'آلي'` | device/file evidence, machine-paired |
| `'مصلح'` **(new; stored without harakat, shown as «مُصلَح»)** | device evidence with a HUMAN pairing act: two real punches joined by hand (`manual_pair`) or one real punch completed with a typed side (`manual_completion`) |
| `'يدوي'` | fully manual (no device evidence) — T-1/T-2/T-3/T-10/paste/timesheet import |
| `'مقترح'` | roster suggestion accepted on a fresh reference |
| `'مرحّل'` | carried forward |

- "Corrected" is NOT a source: it is a derived fact — the record has ≥ 1 `attendance_adjustment` of kind
  `correction`/`repair`/`discretion`. Expose it on the record read contract as
  `corrected: boolean` (derived in SQL, no stored column) and render it in T-1/T-4 beside the source.
- When `upsertAttributedRecord` inserts OR updates a record and any contributing pair has
  `pairing_method IN ('manual_pair','manual_completion')`, the record's `source_flag` becomes `'مصلح'`
  (never downgraded back to `'آلي'` by a later machine pass). It never changes a `'يدوي'`/`'مقترح'`/`'مرحّل'`
  record — see MA-4 rule 5.
- New `punch_pair.pairing_method` value **`'manual_completion'`**: exactly ONE of `in_event_id` /
  `out_event_id` is a real punch, the other side is a typed instant (closes PD-135's gap). `'manual_pair'`
  keeps meaning «both sides are real punches». Existing rows with `pairing_method = 'manual_pair' AND
  out_event_id IS NULL` (written through the API's typed `out_at`) are migrated to `'manual_completion'`
  (the only data rewrite in this programme). New CHECKs: `manual_pair` ⇒ both event ids NOT NULL;
  `manual_completion` ⇒ exactly one NOT NULL.
- `cleaning_action` gains nullable `actor_id` (who performed a manual act); machine rows stay NULL.
- Migration **`0750_manual_attendance_sources.sql`** (Lane B) — add the enum values to the CHECKs, the
  new CHECKs, the data rewrite, `cleaning_action.actor_id`; update `SOURCE_FLAGS`, `PAIRING_METHODS`,
  `SOURCE_UNDERLINE` (`packages/seed-data/src/attendance.ts`: give `'مصلح'` its own distinct style), every
  serializer/UI label, and tests. Existing values keep rendering.

## MA-4 — T-6 repair actions (Lane B)

`POST /punches/pair` body becomes exactly one of three shapes (zod discriminated by presence):

1. **pair existing** — `in_event_id` + `out_event_id` → `pairing_method 'manual_pair'`.
2. **complete missing OUT** — `in_event_id` + `out_at` (ISO instant, > the IN punch) → `'manual_completion'`,
   `out_event_id NULL`.
3. **complete missing IN** — `out_event_id` + `in_at` (< the OUT punch) → `'manual_completion'`,
   `in_event_id NULL`.

All three: `reason_code_id` required (MA-2 rules), `note` optional unless the code requires it. Rules:

1. The real punch(es) must be resolved to a person, not already paired (existing 422 `already_paired`),
   and in scope (the person's contract that attribution picks must pass MA-1's scope check).
2. The typed side must produce a duration within `(0, max_span_hours]` of the cleaning parameters (the same
   ceiling `over_20h_span` uses) — a longer span is refused 422, not flagged.
3. **Closed period is refused BEFORE any write** (409 `PeriodClosed`): check the accounting period of the
   department(s) of the person's contract(s) effective on the pair's entry date; and run attribution inside
   the SAME transaction so an attribution `period_closed` outcome rolls the whole repair back.
4. **Immediate downstream, one transaction**: insert pair → `cleaning_action(rule 'manual_pair' or a new
   'manual_completion' rule value, actor_id)` → attribution (reuse `createAttributionService().attribute`
   / `upsertAttributedRecord`, made to run on the caller's `tx`) → `payable()` → `attendanceRecordWriteHooks.run`
   (reclassification) → the person-day alerts (MA-6) → resolve the open `unpaired_punch`/`orphan_out`
   review item(s) of the involved real punch(es) with `resolution_kind 'paired'`, `resolution_ref = pair id`,
   same actor/reason (reuse the queue service's resolve path, not a raw UPDATE). An `ambiguous` attribution
   outcome is NOT an error: the pair stays, the `attribution_ambiguous` item is raised as today, and the
   response says so. No import rerun is ever needed.
5. **Never merge into a manual record**: if the attributed (contract, day) already has a record whose
   `source_flag` is `'يدوي'`/`'مقترح'`/`'مرحّل'`, refuse 409 `ManualRecordExists` before writing (the operator
   corrects that record in T-8/T-1 instead). A device/`'مصلح'` record for the same day (split shift) is
   summed as today and becomes `'مصلح'`.
6. **Audit** — one `audit_event` per repair: `entity_type 'punch_pair'`, `action 'create'`, `reason_code_id`,
   `reason` (the note), `after` = `{pairing_method, person_id, employment_contract_id, attendance_record_id,
   in_event_id, out_event_id, typed_side: 'in'|'out'|null, typed_at, in_at, out_at, duration_seconds,
   attribution_outcome, resolved_review_item_ids}`, `before` = the record's `{device_seconds,
   payable_seconds, source_flag}` before the repair or `null` when the record is new. The record's own
   payable/classification audit rows are written by the reused services as usual.
7. Response: `{pair, cleaning_action, attribution: {outcome, record_id|null}, record|null,
   resolved_review_item_ids}`.

T-6 UI: three explicit actions — «اقتران بصمتين موجودتين», «إكمال الخروج المفقود», «إكمال الدخول المفقود».
Pickers list only unpaired real punches of the right state; the typed side is a time input on the punch's
day (crossing midnight allowed for the OUT). Every pair row shows which side is «من الجهاز» and which is
«مُدخل يدويًا», the method, actor, reason. Add `data-testid`s per CONVENTIONS (`t6-pair-existing`,
`t6-complete-out`, `t6-complete-in`, …).

## MA-5 — Bulk timesheet import (Lane C, after A lands)

A timesheet is NOT a punch file: rows are attendance DAYS keyed by employee identity, written through
Lane A's manual-write service (`GridService.manualEntry` / `.adjust` + `checkManualWrite`). No new
calculation path.

- Row fields: `employee_number` (the person's `person_identifier` of kind `internal_reference` —
  «الرقم الوظيفي الموحد» — valid on the date; fall back to `person.master_job_number` only if that is the
  same number space, verify in code), `date`, `in` + `out` (both required — **amended by PD-673 R11**), plus
  `out_date` or `ends_next_day` for a midnight-crossing or a 24 h segment, and optional `reason_code`
  (the code string) and `note`. **One row is one segment**; several rows for one employee-day are a split
  shift, so the duplicate key is `(employee, date, in)`. **Hours-only files are refused at mapping**, and a row
  that resolves to fewer than two clocks is rejected `invalid_time`, never written as an empty manual entry.
  A default reason (required) is chosen for the whole upload; a row's own reason overrides it.
- Files: csv / xlsx (reuse the xlsx/csv readers the import-template reader already uses). A mapping step
  maps the file's headers to the fields (auto-suggest by header name; no persisted templates needed).
- Tables (migration **`0751_timesheet_import.sql`**): `timesheet_import` (id, legal_entity_id, file
  checksum, file name, status `preview|confirming|confirmed|expired`, default reason, mapping jsonb,
  created_by/at, confirmed_by/at, counts) and `timesheet_import_row` (row_no, raw jsonb, resolved person /
  contract, entry_date, in/out/seconds, verdict, error codes, existing record id + source, result record id,
  applied_at). Append-only history; preview rows re-validated at confirm.
- **Verdicts** per row: `create` (no record) · `update` (existing `'يدوي'`/`'مقترح'` record with a different
  value → `PUT /attendance/{id}` path; a change of WHAT HAPPENED is a **segment change**, and a change of hours
  without it is an adjustment of kind `discretion` / `approved_reduction` — `correction` is retired for new rows
  (PD-673 R8) — needs `attendance.adjustment.create`,
  else rejected `adjust_permission`) · `unchanged` (same value) · `reject` with codes:
  `unknown_employee`, `ambiguous_employee`, `no_effective_contract`, `multiple_contracts` (v1 does not
  choose between two effective in-scope contracts), `out_of_scope`, `period_closed`, `invalid_date`,
  `invalid_time`, `invalid_hours`, `overlap`, `person_day_over_24h`, `adjust_permission` (an update row whose caller lacks `attendance.adjustment.create`), `duplicate_row` (same person + date + IN
  twice in the file — ALL copies rejected), `reason_invalid`, `device_attendance_exists`.
- **Device evidence is never overwritten**: an existing `'آلي'`/`'مصلح'`/`'مرحّل'` record → `reject
  device_attendance_exists` (the row tells the operator to correct it in T-8 with its own reason).
- Confirm: explicit, idempotent (claim `preview → confirming`), per-row transaction (partial success is
  the intended outcome), each row re-checked, results stored per row; returns counts
  created/updated/unchanged/rejected/failed. Row cap 5,000.
- Permissions: preview + confirm need `attendance.attendance_record.manage`; update rows additionally need
  `attendance.adjustment.create`. No new permission codes.
- Audit: the per-record audit rows come from the reused services (their `after` carries
  `channel: 'timesheet_import'` + import id/row no); plus one `audit_event` for the import confirm itself.
- UI: a new tab/mode inside **T-5 Import Console** («كشف دوام يدوي»), flow
  Upload → map → preview (resolved employee, date, proposed, existing + its source, verdict, errors;
  filters by verdict) → confirm → results. testids `t5-timesheet-*`.

## MA-6 — Alerts / validation parity

Reuse, after every manual write (create/adjust/repair/timesheet row), the person-day checks the import
path runs in `attributeAndPay` (`records/alerts.service.ts`): `over_16h_person_day`,
`over_24h_person_day` (still flags; MA-1.5 already refuses > 24 h for manual), `geographic_implausibility`
(two sites same day — sites come from the contracts). For from-to writes, the pair-level `over_20h_span`
item. Roster mismatch: the detector only judges finished months (PD-546); when a manual write lands in a
finished month, schedule the same detection the import path schedules. **Not applied to manual data**
(device-only, documented in code): same-state duplicate collapse, noise-pair discard, badge resolution,
device/geo of the punch itself.

## MA-7 — Closed period

Unchanged rule: direct mutation of a closed month is refused (409 `PeriodClosed`), history is corrected via
settlement components (فروقات). New: T-6 repair refuses before any write (MA-4.3); timesheet rows in a
closed month are `reject period_closed`.

## MA-8 — Approvals

No new approval workflow. Existing maker-checker stays (discretion above the ceiling → approved override;
OT authorisation segregation). Permission + scope + reason + audit is the governance of this programme.

## Lanes

- **Lane A** — MA-1, MA-2, MA-6 for the grid paths (manual entry, adjust, accept-out-of-roster, paste, T-10
  replay) + T-1/T-2/T-3/T-8/T-10 UI (reason required, precise errors, source + corrected rendering in T-1).
  Owns `grid/manual-write-rules.ts`.
- **Lane B** — MA-3 (migration 0750, enums, source rendering), MA-4, MA-6/MA-7 for T-6, T-6 UI.
  Uses Lane A's rules module once merged; until then calls `assertContractInWriteScope` and the reason check
  it needs through a small local function that the merge replaces (keep it private and tiny).
- **Lane C** — MA-5 (migration 0751), after A is merged into the integration branch.
