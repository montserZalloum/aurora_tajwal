import type { Agent } from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ulid } from 'ulid'
import { seedReasonCode } from '../fixtures/p0/index.js'
import { seedContractFixture } from '../fixtures/p1/index.js'
import { JULY, dateOf, seedRosterCoverFixture } from '../fixtures/p2/index.js'
import { PERF_PERIOD, seedPerfCohort } from '../fixtures/p2/perf-shutdown-456.js'
import {
  seedAttendanceMonthFixture,
  seedAttendanceRecordFixture,
  seedAttendanceRuleLayer,
} from '../fixtures/p3/index.js'
import { ownerPool } from '../setup.js'
import { createTestApp, type TestApp } from '../support/app.js'

/**
 * `gate.md:167` (§4) — «Cell edit → persisted | any | < 300 ms | `perf/cell-edit.perf.ts`».
 * The row is gate.md's own reduction of `PRD.md:2240`'s «Grid cell edit → persisted +
 * reclassified | any | < 300 ms» — the phase-3 row drops «+ reclassified» and this file
 * follows gate.md, which is the document this task names as its target. **Reported, not
 * invented:** neither `spec.md` §2.11/§2.12 nor any contract in `packages/contracts` names
 * a synchronous «reclassify» step a single-cell write must complete (§2.11 says only that a
 * manual pair «feeds the same alerts», not that a `PUT` must wait for them to re-run), so
 * asserting one here would be a number/behaviour this file's own sources do not support
 * (CONVENTIONS §5). If the owner means a synchronous alert recompute inside the 300 ms
 * budget, that belongs in P3-T08/T11's brief, not invented in this file.
 *
 * ## Why this file's own trap is worse than most (PD-149, R-15)
 *
 * `api/vitest.config.ts` excludes `test/perf/**` from `pnpm gate` — at `:20` (`exclude:
 * ['test/perf/**']`), matching `DECISIONS.md`'s own PD-149 citation and `gate.md`'s §2a row
 * for this file, but NOT the T03a handoff's earlier R-15, which says `:22` — `:22` is
 * `testTimeout: 30_000` today, unrelated to the exclusion. A stale citation inside the
 * handoff itself, superseded by PD-149's own later, correct one; reported per this task's
 * brief regardless. Twice excluded, since the `include` glob is `*.spec.ts` and this file is
 * `*.perf.ts` (`:15`). So a file whose measured call 404s and whose only assertion is
 * `expect(elapsed).toBeLessThan(300)` passes in single-digit milliseconds, forever,
 * invisibly, and NOBODY runs it to notice — `pnpm gate` never collects it and `pnpm perf`
 * is not part of any commit's feedback. **Every `it()` below therefore asserts the response
 * first and the time second**, exactly as `matloob-recompute.perf.ts:85-95` does. **Corrected
 * from an earlier draft of this header:** the `:76-84` citation of the same file belongs to
 * the T03a handoff's R-15 (`handoff:999`), not to PD-149 — `DECISIONS.md`'s PD-149
 * (`:347`) already cites the correct `:85-95` and was never stale. `:76-84` is the elapsed
 * computation, a `console.log` and a comment, not the assertions themselves; `:85-95` is the
 * read-back-and-both-assertions block, and is the range actually being pointed at. R-15 is
 * stale on both of its own citations (`:22` above, and this one); PD-149 supersedes it
 * correctly on both, so nothing in `DECISIONS.md` needs correcting.
 *
 * ## «PERSISTED», not «responded» — why every `it()` re-reads the row
 *
 * A write endpoint that answers 200 before its transaction commits would meet a 300 ms
 * budget and lose the edit. So each measurement below covers the `PUT` **and** a read-back
 * issued straight at `attendance_record` through `ownerPool()` — a normal, sanctioned
 * read-back (this task's own brief), not a second fixture write — and the assertion is on
 * the NEW value the read-back returns, never on the response body alone.
 *
 * ## Which write path, and why (R-24 — the contract wins over `spec.md` §4's prose)
 *
 * `spec.md:359` and `record.ts:382-409`'s own doc comment agree: a numeric grid cell that
 * already has a record behind it is an ADJUSTMENT (`PUT /attendance/{id}`,
 * `adjustRecordSchema`'s `to_seconds` mode — record.ts:390, «What T-1's numeric cell edit
 * … produce[s]»), not a new entry (`POST /attendance/manual`, `manualEntrySchema`, the path
 * `manual-from-to.spec.ts`, this phase's wave 5, exercises for a BLANK cell). A month's grid
 * is populated by import/roster before anyone edits a cell, so «edit a cell» here means
 * «correct a cell that already carries a number» — `PUT`, `kind: 'correction'`
 * (`adjustmentKind.exclude(['grace'])`; `correction` needs no ceiling resolution and no
 * `note`, unlike `discretion`, which `grace-vs-discretion.spec.ts` already owns).
 * `reason_code_id` is required for every non-`grace` kind, by both the schema
 * (`record.ts:427`, no `.nullable()`) and the migration
 * (`attendance_adjustment_correction_has_reason`, `0301:196-197`) — seeded through
 * `seedReasonCode` (`p0/index.ts:373`), never inlined.
 *
 * PD-156 matters here specifically: `attendance_record_touch()`'s bump list
 * (`0301:320-326`) is `device_seconds, entry_date, employment_contract_id, manual_in_at,
 * manual_out_at, source_flag, status` — `payable_seconds` is deliberately absent
 * (`0301:315-319`'s own comment: a rounding rule activating must not bump every version and
 * turn every queued offline command into a `sync_conflict` about a change nobody made).
 * A `to_seconds` correction writes `attendance_adjustment` and the payable layer moves
 * `attendance_record.payable_seconds` — it does **not** touch any column in that list. So
 * the read-back below asserts `version` is **unchanged**, not bumped; asserting a bump
 * would be a claim PD-156 already rules false, on the response of a route that has not been
 * built yet.
 *
 * ## Two seconds, chosen the way `grace-vs-discretion.spec.ts` chose its own
 *
 * Every duration below (28 800 / 32 400 / 43 200 / 50 400 s) is an exact multiple of all
 * four `ROUNDING_STEP_SECONDS` (1, 900, 1800, 3600 — `rounding.ts:56-61`). OD-6's default
 * is exact seconds; the same fixtures also stay stable under every explicit granularity
 * `seedAttendanceRuleLayer()` can carry, so `payable_seconds` equals the requested
 * `to_seconds` exactly. Chosen to
 * cross no threshold this file has an opinion about — not a golden number (CONVENTIONS §5
 * governs numbers taken FROM something; these are test inputs picked to avoid disturbing an
 * unrelated rule, same distinction `person-day-alerts.spec.ts`'s own header draws).
 *
 * ## «ANY DATASET» — two scenarios, not a ratio
 *
 * The gate row's dataset column is «any», which this file reads as: the budget must hold
 * against an ordinary record AND against a record that lives inside a real, sizeable month
 * — not that a bare ratio between the two must be asserted. A ratio between two wall-clock
 * samples this small would be noise (connection warm-up, planner caching), and CONVENTIONS
 * §5 governs numbers taken from something, not a threshold invented to make a comparison
 * look meaningful. What IS asserted is the property the gate row is actually protecting
 * against — the write path issuing an `UPDATE … WHERE id = $1` (or an INSERT into
 * `attendance_adjustment` keyed the same way) rather than reading the grid — proved by
 * meeting the SAME 300 ms budget once against a single seeded record and once against a
 * record chosen out of a **1,620-row** month (60 of `seedPerfCohort()`'s 456 contracts × the
 * 27 workdays `perf-shutdown-456.ts:33-37`'s own `shutdownDays()` gives the shutdown
 * pattern), built through `seedAttendanceMonthFixture` (§A.2.11 of the T03a handoff) in
 * ONE statement, never a loop (`0301:299-304`'s own comment: a loop here would measure
 * 14,136 roster walks and report the result as this budget). **Deliberately not the full
 * 456 × 31 grid.perf.ts measures at** — that scale is `grid.perf.ts`'s own subject
 * (gate.md:165), and this file only needs a month large enough that a grid-scanning write
 * path would visibly cost more than a one-row write, which 1,620 rows already is. The
 * bulk-seeded count is asserted with `toBeGreaterThanOrEqual`, not `toBe`: `pnpm perf` runs
 * every perf file in one untruncated database (`test/perf-setup.ts` truncates ONCE, see
 * below), so a sibling file seeding the same cohort's other days first would make an exact
 * count wrong for a reason that has nothing to do with this file's subject — the fixture's
 * own doc comment says exactly this («a second call reports the same number rather than 0,
 * so a perf spec can compare it against … »).
 *
 * ## The harness (why `beforeAll` seeding is safe here and would not be under the ordinary one)
 *
 * `test/perf-setup.ts` migrates once, truncates ONCE in `beforeAll`, then leaves the
 * database alone — the opposite of `test/setup.ts`'s per-test truncation (PD-147), which is
 * why `matloob-recompute.perf.ts` seeds a shared cohort in `beforeAll` and still runs three
 * separate `it()`s against it without the fixture disappearing between them. This file does
 * the same: `createTestApp()` once in `beforeAll`, and each `it()` seeds its OWN rule layer
 * and contract(s), which is safe here (and would raise a `rule_set_one_active_system`
 * collision under the ordinary per-test-truncating harness, PD-138) because
 * `seedSystemRuleSet()` (`db/seed/system-rule-set.ts:69-72`) already checks `status =
 * 'active'` and returns — the seed pipeline's own idempotency, not a property this file
 * invents.
 *
 * ## Which tree these numbers came from (carried-forward 44)
 *
 * Measured at commit `648f8075cf58` (2026-09-05), against a database this file's own
 * `beforeAll`/`it()`s seed from empty (`test/perf-setup.ts`'s one `truncateAll()`) — no
 * corpus import, no other perf file's fixtures. `STATUS.md` item 44 records that phase 2's
 * own three budgets (673 / 59 / 21 ms) were measured against a database where
 * `rostering_day()` answered NULL for 208 of 286 contracts (a January-only roster on six
 * sites, fixed by P3-FIX-02 — the SAME root cause `gate.md` §2a's row on the seeded month
 * records as carried-forward item 40, a different consequence of the one bug); the sentence
 * that would have made 673 ms uncitable is this one.
 *
 * ## Where the red comes from
 *
 * `PUT /attendance/{id}` is P3-T11's route inside `AttendanceGridModule`
 * (`attendance-grid.module.ts:4`), registered with `controllers: []`
 * (`attendance-grid.module.ts:20`, `app.module.ts:119`), so both `it()`s below 404 in the
 * real error envelope today — `assertSanity` only rules out 403 (PD-164: `asStaff()` already
 * holds every attendance permission) and 500 (an empty module cannot throw), and the hard
 * `.toBe(200)` right after it is the sanctioned red. **The dataset is NOT missing**: this
 * task's own brief names `api/test/perf/seed-attendance.ts` (P3-T20) as the dataset source,
 * but the T03a handoff (§B.4) rules that file must NOT be statically imported — it does not
 * exist, and an unresolved import is an uncollectable suite, worse than a red one.
 * `seedAttendanceMonthFixture` is the handoff's own named bridge for exactly this file, so
 * the large-dataset `it()` below seeds real rows today rather than waiting on P3-T20.
 * **A genuinely stale reference, reported:** `tasks.md:105` assigns P3-T20 a migration named
 * `api/db/migrations/0306_attendance_indexes.sql`; migration number `0306` is already taken
 * by the landed `0306_partition_privileges.sql` (append-only-partition grants, unrelated to
 * attendance indexes — the attendance indexes themselves already shipped in `0301:122-133`).
 * P3-T20 will need a different number when it lands; CONVENTIONS §3 forbids renumbering a
 * merged migration to make room.
 *
 * ## Boundary — what this file does not re-prove
 *
 * `grace-vs-discretion.spec.ts` owns the `discretion` kind, the ceiling and the override
 * escape; `manual-from-to.spec.ts` owns `POST /attendance/manual`'s from-to and totals
 * shapes. Neither is exercised here. `grid.perf.ts` owns the 456 × 31 grid-paint budget and
 * its own two dataset sizes (gate.md:165-166); `paste.perf.ts` owns the paste-diff budget;
 * `import.perf.ts` owns the BioTime-import budget and P3-T20's real dataset — this file
 * borrows none of their fixtures beyond the shared `seedPerfCohort()`/
 * `seedAttendanceMonthFixture()` pair, and seeds a small, distinct slice (60 of the 456
 * contracts, 27 of the 31 days) precisely so it does not depend on what those files choose
 * to seed for the same cohort. No response field beyond `adjustment`/`payable`/`trace_id`
 * is asserted: there is no `AdjustRecordResponse` type anywhere in `packages/contracts` (the
 * response shape for `PUT /attendance/{id}` is unspecified by any contract — a finding, not
 * an oversight in this file), so the local type below matches the ONE other file asserting
 * against this exact endpoint (`grace-vs-discretion.spec.ts`) rather than inventing a third,
 * disagreeing shape. Three other landed specs also `PUT` a `kind: 'correction'` command —
 * `sync-conflict-never-lww.spec.ts:501`, `offline-week.spec.ts:323` and
 * `inv-09-grid-totals.spec.ts:286` — but each owns a different property of that same call
 * (optimistic-concurrency conflict, the offline outbox, and grid totals respectively) and
 * none of the three measures or budgets it, so nothing here re-proves them.
 *
 * ## Citations verified against this tree on 2026-09-05
 *
 * Every line reference above was opened, not carried over. The T03a handoff's R-15 is stale
 * TWICE over, and `DECISIONS.md`'s later PD-149 supersedes it correctly on both counts —
 * this is a correction to an earlier draft of this file, which had misattributed the second
 * one to PD-149 itself: `vitest.config.ts:20` (R-15 says `:22`, which is `testTimeout`
 * today) and `matloob-recompute.perf.ts:85-95` (R-15, `handoff:999`, says `:76-84`, which is
 * the elapsed computation and a comment, not the assertion block — `:85-95` is the read-back
 * query and both assertions). PD-149 (`DECISIONS.md:347`) already carries the correct
 * `:20` and the correct `:85-95`; neither of its own citations is stale, and nothing in
 * `DECISIONS.md` should be touched on the strength of this file's earlier draft. `record.ts:648-653`
 * (`PayableOutOfRosterGate`) matches `attendance-records.ts:193` and
 * `grace-vs-discretion.spec.ts`'s own citation, not `DECISIONS.md`'s PD-137, which still
 * says `record.ts:547-566`. `0301:320-326`, `0301:196-197`, `0301:122-133`, `0301:289-297`
 * and `record.ts:427` all matched on the first read; `record.ts:382-409` (the
 * `adjustRecordSchema` doc comment) is corrected above from an earlier `:410-508`, which is
 * the schema body that follows the comment, not the comment itself.
 */

const CELL_EDIT_BUDGET_MS = 300

/** The shutdown pattern's own coverage (`perf-shutdown-456.ts:33-37`): 12 h on the first 27
 *  days of `PERF_PERIOD`, nothing declared after. Editing a record dated outside this list
 *  would land `out_of_roster = true` and make the read-back assertion vacuous (PD-137). */
const SHUTDOWN_WORK_DAYS = Array.from({ length: 27 }, (_, index) => index + 1)
/** A slice of the 456-cohort, not all of it — see the file header's «ANY DATASET» section
 *  for why this file does not reach for `grid.perf.ts`'s own 456 × 31 scale. */
const LARGE_COHORT_SIZE = 60

/**
 * R8's endpoint answers with the adjustment and the recomputed record, and its
 * `to_seconds` / `payable_seconds` are plain numbers rather than the `SecondsObject` the
 * superseded `PUT` arm returned.
 */
type AdjustResponseBody = {
  adjustment?: { id?: string; kind?: string; to_seconds?: number }
  record?: { payable_seconds?: number }
  trace_id?: string
}

type PersistedAttendanceRecord = {
  id: string
  payable_seconds: number
  version: number
  out_of_roster: boolean
}

/** READ-BACK, not a fixture write (this task's own brief sanctions exactly this). Used to
 *  locate the one bulk-seeded row this file edits, and to confirm PD-137's precondition
 *  before spending a `PUT` on a row that would be withheld regardless of what this file
 *  asks for. */
async function attendanceRecordByContractAndDate(
  employmentContractId: string,
  entryDate: string,
): Promise<PersistedAttendanceRecord | undefined> {
  const { rows } = await ownerPool().query<PersistedAttendanceRecord>(
    `SELECT id, payable_seconds, version, out_of_roster
       FROM attendance_record
      WHERE employment_contract_id = $1 AND entry_date = $2::date`,
    [employmentContractId, entryDate],
  )
  return rows[0]
}

/** The read-back that proves PERSISTED — issued after the `PUT`, against the same row, by
 *  primary key. */
async function attendanceRecordById(
  id: string,
): Promise<Pick<PersistedAttendanceRecord, 'payable_seconds' | 'version'> | undefined> {
  const { rows } = await ownerPool().query<{ payable_seconds: number; version: number }>(
    'SELECT payable_seconds, version FROM attendance_record WHERE id = $1',
    [id],
  )
  return rows[0]
}

/**
 * `grace-vs-discretion.spec.ts`'s own `assertSanity`, replicated (no shared support file
 * per R-21/PD-147 — every gate/perf file stays standalone). `allowed` names every status
 * this request can legitimately answer with, TODAY or once P3-T11 lands. 403 and 500 are
 * excluded unconditionally: `asStaff()` already grants the thirteen attendance permission
 * codes (PD-164), so a permission failure cannot masquerade as either outcome, and
 * `AttendanceGridModule`'s empty `controllers: []` cannot 500.
 */
function assertSanity(response: { status: number; text: string }, allowed: readonly number[]): void {
  expect(allowed, response.text).toContain(response.status)
  expect(response.status, "not a permission failure wearing this outcome's clothes (PD-164)").not.toBe(
    403,
  )
  expect(response.status, "a controller that exists but throws is not this file's subject (B.4)").not.toBe(
    500,
  )
}

/**
 * Gives ONE already-seeded day the `supervisor_typed` segment its `device_seconds` stands for.
 * PD-673 R8 (study §11) measures an adjustment's base above the day's EFFECTIVE SEGMENT SECONDS,
 * so a totals-only day has a base of 0 and every `to_seconds` target here would be refused.
 * `seedAttendanceMonthFixture` has no `segmentSeconds` arm (unlike
 * `seedAttendanceRecordFixture`, which the single-record case above uses), and the month is
 * seeded in ONE statement precisely so this file does not measure a bulk loop — so the single
 * row under edit is given its segment here, outside the measured window.
 */
async function seedShiftSegment(recordId: string, seconds: number): Promise<void> {
  const { rows } = await ownerPool().query<{
    legal_entity_id: string
    person_id: string
    employment_contract_id: string
    entry_date: string
  }>(
    `SELECT legal_entity_id, person_id, employment_contract_id, entry_date::text AS entry_date
       FROM attendance_record WHERE id = $1`,
    [recordId],
  )
  const record = rows[0]
  if (!record) throw new Error(`attendance_record ${recordId} does not exist`)
  // 1150's `punch_pair_acceptance_is_recorded`: a `supervisor_typed` pair must name a real
  // accepting user once the segment cut-over is on, so this is a row off `user_account`.
  const { rows: users } = await ownerPool().query<{ id: string }>(
    `SELECT id FROM user_account WHERE legal_entity_id = $1 AND realm = 'staff' ORDER BY created_at LIMIT 1`,
    [record.legal_entity_id],
  )
  const acceptedBy = users[0]?.id
  if (!acceptedBy) throw new Error(`no user_account in legal entity ${record.legal_entity_id}`)
  const outAt = new Date(`${record.entry_date}T20:00:00+03:00`)
  const inAt = new Date(outAt.getTime() - seconds * 1000)
  await ownerPool().query(
    `INSERT INTO punch_pair
       (id, legal_entity_id, in_event_id, in_event_punched_at, out_event_id, out_event_punched_at,
        in_at, out_at, entry_date, duration_seconds, pairing_method, origin, confidence,
        person_id, employment_contract_id, reason_code_id, note, created_by, accepted_by, accepted_at)
     VALUES ($1, $2, NULL, NULL, NULL, NULL, $3::timestamptz, $4::timestamptz, $5::date, $6,
             'manual', 'supervisor_typed', 'manual', $7, $8, NULL, $9, $9, $10, now())`,
    [
      ulid(), record.legal_entity_id, inAt.toISOString(), outAt.toISOString(),
      record.entry_date, seconds, record.person_id, record.employment_contract_id,
      'fixture', acceptedBy,
    ],
  )
}

describe('cell-edit.perf.ts — gate.md:167 (§4); PD-149, R-15, PD-156, R-24', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  it(
    `a numeric correction on an ordinary single record is persisted inside ${CELL_EDIT_BUDGET_MS} ms — RED until P3-T11 registers the controller`,
    async () => {
      await seedAttendanceRuleLayer()
      const contract = await seedContractFixture()
      if (contract.departmentId === null) {
        throw new Error(
          'cell-edit.perf fixture: seedContractFixture returned a NULL departmentId — ' +
            'seedOrgFixture always writes one, so this would be a fixture error, not a red test.',
        )
      }
      // PD-137, and it must run BEFORE the record: `0301:289-297`'s trigger fires on
      // attendance_record's own statement, so seeding the roster cover afterwards would not
      // retroactively fix a row already flagged out_of_roster — attendance-records.ts:198's
      // own instruction ("call seedRosterCoverFixture … first") is an ordering requirement,
      // not a suggestion.
      const entryDate = dateOf(JULY, 6)
      await seedRosterCoverFixture({ contractIds: [contract.id], period: JULY })
      const DEVICE_SECONDS = 8 * 3_600
      const record = await seedAttendanceRecordFixture({
        employmentContractId: contract.id,
        departmentId: contract.departmentId,
        entryDate,
        deviceSeconds: DEVICE_SECONDS,
        // PD-673 R8: the base an adjustment is measured against is the day's EFFECTIVE SEGMENT
        // SECONDS, not the stored `device_seconds`, so the day has to CARRY the shift. Without
        // this the base is 0 and the reduction below is refused as one that reduces nothing.
        segmentSeconds: DEVICE_SECONDS,
      })
      expect(
        record.outOfRoster,
        'PD-137 — roster cover was seeded first; an out-of-roster record here would withhold ' +
          'the corrected value regardless of what this file asks for and make the read-back ' +
          'assertion below vacuous',
      ).toBe(false)

      // A CUT of the 8 h day. PD-673 R8 retired `kind: 'correction'` as a payable target, so
      // the surviving `to_seconds` endpoint is `POST /attendance/{id}/adjustments`, and the
      // surviving kind for «less is payable» is `approved_reduction` — a raise would instead
      // be a `discretion`, which carries BR-16's resolved ceiling, and this file measures
      // LATENCY, not a rule (its own header: «chosen to cross no threshold this file has an
      // opinion about»), so it must not take a ceiling-dependent target as an input.
      const CORRECTED_SECONDS = 7 * 3_600
      const reasonCodeId = await seedReasonCode({ domain: 'attendance', code: 'CELL_EDIT' })

      const agent: Agent = (await app.asStaff()).agent

      const started = performance.now()
      const response = await agent.post(`/api/attendance/${record.id}/adjustments`).send({
        kind: 'approved_reduction',
        to_seconds: { seconds: CORRECTED_SECONDS },
        reason_code_id: reasonCodeId,
        note: 'خصم متفق عليه',
        override_id: null,
        expected_version: record.version,
      })
      const persisted = await attendanceRecordById(record.id)
      const elapsed = performance.now() - started

      console.log(`cell edit -> persisted (single record): ${elapsed.toFixed(1)} ms`)

      assertSanity(response, [404, 200])
      expect(
        response.status,
        `POST /api/attendance/{id}/adjustments (approved_reduction, single record): got ${response.status}`,
      ).toBe(200)

      const body = response.body as AdjustResponseBody
      expect(body.adjustment?.kind).toBe('approved_reduction')
      expect(body.adjustment?.to_seconds).toBe(CORRECTED_SECONDS)
      expect(
        body.record?.payable_seconds,
        'CORRECTED_SECONDS is an exact multiple of every ROUNDING_STEP_SECONDS — rounding is a ' +
          'no-op here, so payable_seconds equals to_seconds exactly (grace-vs-discretion.spec.ts\'s ' +
          'own idiom for the same reason)',
      ).toBe(CORRECTED_SECONDS)
      // CONVENTIONS §4 wants every money-producing response to carry a handle. R8's endpoint
      // names the money-bearing ROW (`attendance_adjustment.id`) rather than repeating a
      // `trace_id`; reported, not worked around — the audit row still carries the request id.
      expect(typeof body.adjustment?.id, 'CONVENTIONS §4: every money-producing response carries one').toBe(
        'string',
      )

      // PERSISTED, not merely returned — the property this file's own header is about.
      expect(persisted, 'the record was gone on read-back after the PUT').toBeDefined()
      if (!persisted) return
      expect(
        persisted.payable_seconds,
        'READ-BACK, not the response body: the corrected value actually committed',
      ).toBe(CORRECTED_SECONDS)
      expect(
        persisted.version,
        "PD-156: to_seconds does not touch any column in attendance_record_touch()'s bump " +
          'list (0301:320-326) — the version must NOT move on this write',
      ).toBe(record.version)

      expect(
        elapsed,
        'a single-row primary-key write against one seeded record must not cost more than ' +
          'gate.md:167 budgets — this is the single-record half of the "any dataset" pair the ' +
          'large-month it() below repeats the same budget against',
      ).toBeLessThan(CELL_EDIT_BUDGET_MS)
    },
    300_000,
  )

  it(
    `the same budget holds for a record chosen out of a real ${LARGE_COHORT_SIZE * SHUTDOWN_WORK_DAYS.length}-row month — "any dataset" means the write path must not read the grid`,
    async () => {
      await seedAttendanceRuleLayer()
      const cohort = await seedPerfCohort()
      const contractIds = cohort.contractIds.slice(0, LARGE_COHORT_SIZE)
      const LARGE_DEVICE_SECONDS = 12 * 3_600 // the shutdown pattern's own shift length

      const { recordCount } = await seedAttendanceMonthFixture({
        contractIds,
        period: PERF_PERIOD,
        secondsPerDay: LARGE_DEVICE_SECONDS,
        days: SHUTDOWN_WORK_DAYS,
      })
      // `toBeGreaterThanOrEqual`, not `toBe`: `pnpm perf` runs every perf file in one
      // untruncated database (test/perf-setup.ts), so a sibling file seeding the same
      // cohort's other days first can only make this count LARGER, never smaller — see the
      // file header's "ANY DATASET" section.
      expect(
        recordCount,
        'seedAttendanceMonthFixture: expected at least one row per contract per work day',
      ).toBeGreaterThanOrEqual(contractIds.length * SHUTDOWN_WORK_DAYS.length)

      const targetContractId = contractIds[0]
      if (targetContractId === undefined) throw new Error('unreachable — LARGE_COHORT_SIZE > 0')
      const targetEntryDate = dateOf(PERF_PERIOD, SHUTDOWN_WORK_DAYS[9] ?? 10)

      const before = await attendanceRecordByContractAndDate(targetContractId, targetEntryDate)
      expect(
        before,
        'seedAttendanceMonthFixture did not write the row this test asked it to',
      ).toBeDefined()
      if (!before) return
      expect(
        before.out_of_roster,
        'PD-137 — the shutdown pattern covers this day as a 12 h work day; an out-of-roster ' +
          'row here would withhold payable_seconds regardless of the correction below and make ' +
          'the read-back vacuous',
      ).toBe(false)

      // R8 measures an adjustment against the day's EFFECTIVE SEGMENT SECONDS, and
      // `seedAttendanceMonthFixture` seeds the legacy totals-only shape with no `punch_pair` —
      // so the ONE row this file edits gets the 12 h segment its day stands for. Written here
      // rather than for all 1,620 rows because this file's subject is the single-row write:
      // seeding 1,620 segments would be measuring a bulk fixture, which is `grid.perf.ts`'s own
      // subject. It is the same row `seedAttendanceRecordFixture({ segmentSeconds })` writes.
      await seedShiftSegment(before.id, LARGE_DEVICE_SECONDS)

      const LARGE_CORRECTED_SECONDS = 11 * 3_600 // a CUT of the shutdown pattern's 12 h day
      const reasonCodeId = await seedReasonCode({ domain: 'attendance', code: 'CELL_EDIT_LARGE' })

      const agent: Agent = (await app.asStaff()).agent

      const started = performance.now()
      const response = await agent.post(`/api/attendance/${before.id}/adjustments`).send({
        kind: 'approved_reduction',
        to_seconds: { seconds: LARGE_CORRECTED_SECONDS },
        reason_code_id: reasonCodeId,
        note: 'خصم متفق عليه',
        override_id: null,
        expected_version: before.version,
      })
      const after = await attendanceRecordById(before.id)
      const elapsed = performance.now() - started

      console.log(
        `cell edit -> persisted (${recordCount}-row month, editing 1 of ${contractIds.length} contracts): ${elapsed.toFixed(1)} ms`,
      )

      assertSanity(response, [404, 200])
      expect(
        response.status,
        `POST /api/attendance/{id}/adjustments (approved_reduction, ${recordCount}-row month): got ${response.status}`,
      ).toBe(200)

      const body = response.body as AdjustResponseBody
      expect(body.adjustment?.kind).toBe('approved_reduction')
      expect(body.adjustment?.to_seconds).toBe(LARGE_CORRECTED_SECONDS)
      expect(
        body.record?.payable_seconds,
        'LARGE_CORRECTED_SECONDS is an exact multiple of every ROUNDING_STEP_SECONDS — rounding ' +
          'is a no-op here, same reasoning as the single-record case above',
      ).toBe(LARGE_CORRECTED_SECONDS)

      // PERSISTED, not merely returned.
      expect(after, 'the record was gone on read-back after the PUT').toBeDefined()
      if (!after) return
      expect(after.payable_seconds, 'READ-BACK: the corrected value actually committed').toBe(
        LARGE_CORRECTED_SECONDS,
      )
      expect(
        after.version,
        'PD-156: the version must NOT move on a to_seconds correction, in a large month exactly ' +
          'as in a small one',
      ).toBe(before.version)

      expect(
        elapsed,
        'a single-row primary-key write must not cost more against a real month than against ' +
          'one seeded record — a budget that only holds on an empty table would mean the write ' +
          'path is reading the grid',
      ).toBeLessThan(CELL_EDIT_BUDGET_MS)
    },
    300_000,
  )
})
