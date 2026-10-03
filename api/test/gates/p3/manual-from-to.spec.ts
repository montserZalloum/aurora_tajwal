import { Hours, manualEntrySchema } from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createAlertsService } from '../../../src/operations/attendance/index.js'
import { ammanInstant } from '../../fixtures/corpus/index.js'
import { fixtureId, seedReasonCode } from '../../fixtures/p0/index.js'
import { defaultLegalEntityId, seedContractFixture } from '../../fixtures/p1/index.js'
import { JULY, dateOf, seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedAttendanceRecordFixture, seedAttendanceRuleLayer } from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * `gate.md:59` — «`POST /attendance/manual` with `18:00 → 06:00` creates a manual pair
 * crossing midnight on the in-day with exact seconds and `source_flag = يدوي`; a totals-only
 * site stores `times_unknown` and the concurrency check reports day-sum mode».
 *
 * ## The correction this file is written against (PD-126, `gate.md:109`)
 *
 * The row's SECOND HALF describes a mode this phase does not have. **There is no
 * totals-only SITE mode.** `times_unknown` is a property of the RECORD
 * (`0301:74`/`154-155`, the CHECK at `0301:105-106`), and it is kept for records that
 * genuinely cannot supply a from-to — Cementra carries no `site_profile` to hold a
 * per-site flag on even if one were built (PD-126, `DECISIONS.md:289`). §2a's own words,
 * carried forward here rather than re-derived: *"a record with no times stores
 * `times_unknown` and the concurrency check reports day-sum mode **for that record**"*
 * (`gate.md:109`). The row's FIRST HALF is untouched and is walked here VERBATIM.
 *
 * PD-140 (`DECISIONS.md:328`) then settles PD-126's own internal disagreement in favour of
 * building the totals path rather than deleting the clause: `manualEntrySchema` gains an
 * optional `seconds` (`record.ts:278-367`) beside optional `in_at`/`out_at`, shaped exactly
 * as `adjustRecordSchema` (`record.ts:410-508`) already shapes «a total, or a clock, never
 * both» — the same file's own header says so at `record.ts:216-219`, and deliberately NOT a
 * discriminated union. **This is why the file below has two write shapes rather than one
 * with a flag**: `0301:105-106` forbids a `times_unknown` row a `punch_pair`, while §2.11
 * (`spec.md:359`) makes the synthesised pair MANDATORY for from-to — two genuinely different
 * write paths, both owed by P3-T11 (PD-140's own words: *"a totals-only record cannot carry
 * a `punch_pair`… so the totals path needs a second service write path that creates no
 * pair"*).
 *
 * ## What PD-673 changed in this file (R1/R4/R8, study §11/§19)
 *
 * Everything above describes the state BEFORE the IN/OUT model landed, and is kept as the
 * record's own history rather than rewritten. Three consequences run through the cases:
 *
 *  1. **The totals arm is gone from `POST /attendance/manual`.** `manualEntryBaseSchema` no
 *     longer has a `seconds` key, so the arm that PD-140 built this file's second half around
 *     is now an UNKNOWN KEY, refused at parse. The first schema block is a refusal witness for
 *     it; the totals write block is a 422-with-nothing-written witness for the same arm.
 *  2. **`times_unknown` is never `true` on a product path again (R4).** What the migrate
 *     level block and the alerts block still have to prove is what a LEGACY row means to the
 *     readers. Neither can be built any more — the owner ruled the cut-over immediate, so no
 *     environment holds an hours-only row — so both are re-aimed at the post-cut-over truth: the
 *     0301 CHECK is now witnessed as the SCHEMA fact it still is, and the alerts case builds a
 *     real 25 h day out of two non-overlapping segments, which is the only way an over-24h span
 *     can exist now. The day-sum degrade itself is legacy-only and stays in the product until
 *     WS-G; the case asserts it is UNREACHABLE rather than deleting the branch.
 *  3. **The second write arm is `segments[]` (R1/D7), not a total.** The "two shapes" case now
 *     pairs the deprecated single pair with two segments on one contract-day, which is the
 *     shape that could not be expressed before, and asserts their mutual exclusivity.
 *
 * ## How this file reads «assert the Zod refusal … and assert the SERVICE 422 separately»
 *
 * `record.ts:233-244`'s own doc comment on `manualEntrySchema` says the eligibility check —
 * *"is this DAY allowed to have no times"* — is a SERVICE-level 422 because a Zod schema
 * "can no more see [`times_unknown`] than it can see the database" (PD-140 says the same
 * in its own words). **The database is exactly what CAN see it, and already does**:
 * `attendance_record_times_unknown_has_no_times` (`0301:105-106`) refuses a `times_unknown`
 * row that also carries a clock or a pair, TODAY, at the migration level. So this file
 * asserts the Zod-level refusal (both-together / neither / half-entry — a request-shape
 * question a schema CAN answer) in one block and the CHECK-level refusal (a record-shape
 * question only the database can answer today) in a separate block right after it — which is
 * this file's reading of "assert the SERVICE 422 separately": the SERVICE, once P3-T11
 * writes it, will front-run this exact CHECK with a friendlier envelope; nothing about ITS
 * shape is asserted here, because nothing names one (see the finding below).
 *
 * ## A finding, reported rather than invented (CONVENTIONS §5)
 *
 * `record.ts:240` reads *"a `seconds` body for a SITE that is not totals-only is a
 * SERVICE-level 422"* — and `record.ts:154`, `record.ts:225` and `record.ts:754` all still
 * say *"a totals-only site (Cementra)"* / "on a totals-only site" too (`0301:72-73`'s own
 * inline comment on `CREATE TABLE attendance_record` says the same, and so does its
 * `COMMENT ON COLUMN` at `0301:154-155`). Every one of those is the SAME phrase PD-126
 * struck (`gate.md:109`: *"there is no totals-only site mode… What is corrected is the
 * site"*). T03a wrote `record.ts:154, 225, 240, 754` in the SAME commit that landed PD-140's
 * schema change, so the "site" framing was not a leftover from before PD-126 — it survived
 * the ruling that struck it. Migration text is frozen by CONVENTIONS §3 and is not this
 * finding; the four contracts doc-comment lines are. Consequence: nothing in the tree names
 * WHAT makes a `seconds`-only
 * day illegitimate now that eligibility is per-record and no new column exists to hold an
 * answer (PD-126: "nothing new is built"). Inventing a trigger condition (e.g. "refuse a
 * `seconds` body when `punch_event` rows already exist for the day") would be asserting a
 * number/rule this file's own citations do not support — the one thing CONVENTIONS §5
 * forbids — so this file does NOT construct an HTTP 422 case for it, and reports the
 * contradiction here instead of silently resolving it.
 *
 * ## An open question this file deliberately leaves open (not a golden number)
 *
 * For the totals-only write, nothing in `manualEntrySchema`'s doc comment, PD-126 or PD-140
 * says which of `device_seconds` / `payable_seconds` the request's `seconds` becomes — only
 * that BOTH exist on every row (`record.ts:119-121`) and that a totals-only row has no
 * `device_seconds` evidence of its own kind (no clock, no pair). This file therefore asserts
 * only what PD-126/§2a and the CHECK actually name for the totals path — `times_unknown`,
 * `manual_in_at`/`manual_out_at` NULL, `punch_pair_id` NULL, `source_flag = يدوي` — and does
 * NOT assert a `device_seconds` or `payable_seconds` number for it, so this file cannot go
 * red twice over for one implementation choice nobody has ruled on. (The from-to half has no
 * such gap: `device_seconds` there is `record.ts:119`'s own rule — "Σ of the entry day's
 * pairs" — applied to the ONE pair this write makes, so it is asserted below without
 * qualification.)
 *
 * ## Golden numbers
 *
 * The only number in this file is the from-to duration, and it is never retyped: both clock
 * times are composed with `ammanInstant()` (`corpus/index.ts:270` — `+03:00`, no DST) and the
 * duration is the DIFFERENCE of the two resulting instants, the same idiom
 * `resolution-entry-date.spec.ts:206-210` and `c7-rounding-is-a-choice.spec.ts:169` already
 * use. It happens to be 43,200 for 18:00 → 06:00; nothing below writes that literal.
 *
 * The 25 h person-day total in the last block is chosen, not measured — CONVENTIONS §5
 * governs numbers taken FROM something; a number this file picks to cross a named threshold
 * (`> 24 h`, `spec.md:351`) is a test input, not a golden number, the same distinction
 * `person-day-alerts.spec.ts`'s own header draws for its 8/9/12/13 h picks.
 *
 * ## Where the red comes from
 *
 * `POST /api/attendance/manual` is P3-T11's route (`attendance-grid.module.ts:4`, registered
 * with `controllers: []` at `app.module.ts:119`), so both HTTP blocks below 404 in the real
 * error envelope today. `createAlertsService()` throws `owedBy('AlertsService', 'P3-T08')`
 * (`records.factories.ts:14-16`) the instant it is called, before `personDay` is read — the
 * last block's sanctioned red. Every assertion below the seed lines in those three blocks is
 * written against the FUTURE response — the 201 with the real record, the alert with
 * `degraded_to_day_sum: true` — never against today's 404 or a bare `.rejects.toThrow()`. The
 * schema-level and migration-level blocks are GREEN today: `manualEntrySchema` and
 * `attendance_record_times_unknown_has_no_times` are both shipped.
 *
 * ## Boundary — what this file does not re-prove
 *
 * `suggested-fill-12h.spec.ts` (this wave) owns المقترح and the accept path
 * (`accepted_suggestion`/`suggested_seconds`) — no body below sets either. `paste-diff-
 * applies-nothing.spec.ts` (this wave) owns the bulk/paste path. `inv-07.spec.ts` (landed)
 * owns blank-vs-zero. `person-day-alerts.spec.ts` (landed) proves `over_16h`/`over_24h` on
 * ORDINARY (timed) records; neither `times_unknown` nor `degraded_to_day_sum` appears
 * anywhere in that file (its OWN boundary section draws the line elsewhere — c5's corpus
 * cases, `.geographic()`, `over_20h_span` and roster-day-grain) — this file's last block is
 * that missing half, and it reads `blocks_close` without re-proving
 * `queue-sla-per-kind.spec.ts`'s per-kind table (PD-152). `grace-vs-discretion.spec.ts` and
 * `c7-rounding-is-a-choice.spec.ts` own
 * rounding and grace/discretion; nothing here asserts a `payable_seconds` figure that could
 * be read as a claim about either (see the open question above). `PD-148`/`R-16`:
 * `withAttendanceSettings` does not bind this file — nothing below reads
 * `ot_authorization_gate_from` or `sync_staleness_window_days`.
 *
 * ## Every line reference above, re-verified against this tree on 2026-09-05
 *
 * This file's OWN citations — the ones backing claims made IN THIS FILE — are all current.
 * PD-140's OWN citations into this file's subject have moved, reported here rather than
 * silently reused: `record.ts:633` → `:734` (`PersonDayContribution.times_unknown`),
 * `record.ts:720` → `:821` (`PersonMonthDayCell.times_unknown`), and `record.ts:313-353` →
 * `:410-508` (`adjustRecordSchema`) — all three pushed down by T03a's own doc-comment
 * addition above `manualEntrySchema`, in the same commit that landed PD-140 itself. The
 * current numbers are used throughout this file; the first of PD-140's three citations,
 * `record.ts:155` (`AttendanceRecordRow.times_unknown`), is unchanged.
 */

const ENTRY_DATE = dateOf(JULY, 15)
const OUT_DATE = dateOf(JULY, 16)
const TOTALS_ENTRY_DATE = dateOf(JULY, 20)
const CHECK_ENTRY_DATE = dateOf(JULY, 1)
const ALERT_ENTRY_DATE = dateOf(JULY, 22)

/** Postgres SQLSTATE for a CHECK violation (`override-ledger.spec.ts`'s own constant, and
 *  `grace-vs-discretion.spec.ts`'s). */
const CHECK_VIOLATION = '23514'

type PgRefusal = { code?: string; column?: string; constraint?: string; message?: string }

/** `import-biotime-idempotent.spec.ts`'s own helper, replicated: throws — failing the case
 *  loudly — if the statement was accepted, so a fixed bug cannot leave this file silently
 *  green for the wrong reason. */
async function refusalOf(run: () => Promise<unknown>): Promise<PgRefusal> {
  try {
    await run()
  } catch (error) {
    return error as PgRefusal
  }
  throw new Error('the statement was accepted — the refusal this case tests for did not happen')
}

/**
 * `grace-vs-discretion.spec.ts`'s own helper, replicated (no shared support file per
 * R-21/PD-147 — every gate file stays standalone). `allowed` names every status this
 * request can legitimately answer with, TODAY or once P3-T11 lands. 403 and 500 are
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

/** Computed from the two instants this file itself chose — never retyped, and never the
 *  corpus's (CONVENTIONS §5). Same idiom as `resolution-entry-date.spec.ts:206-210` and
 *  `c7-rounding-is-a-choice.spec.ts:169`. */
function expectedDurationSeconds(inAt: string, outAt: string): number {
  return (new Date(outAt).getTime() - new Date(inAt).getTime()) / 1000
}

/** PD-137/R-6: roster cover first, or `0301:289-297`'s statement trigger lands the record
 *  `out_of_roster = true` and `PayableOutOfRosterGate` withholds it — `grace-vs-discretion
 *  .spec.ts`'s own `seedCoveredContract`, replicated. Not on PD-137's eight-file list by
 *  name, but this file calls `seedAttendanceRecordFixture` too and the precondition is the
 *  helper's own, not the ruling's — `attendance-records.ts:190-198`'s doc comment states it
 *  for every caller. */
async function seedCoveredContract(
  period: string,
  hours: 8 | 12,
): Promise<{ contractId: string; departmentId: string; personId: string }> {
  const contract = await seedContractFixture()
  if (contract.departmentId === null) {
    throw new Error(
      'manual-from-to fixture: seedContractFixture returned a NULL departmentId — ' +
        'seedOrgFixture always writes one, so this would be a fixture error, not a red test.',
    )
  }
  await seedRosterCoverFixture({ contractIds: [contract.id], period, hours })
  return { contractId: contract.id, departmentId: contract.departmentId, personId: contract.personId }
}

type ManualEntryPostBody = {
  record?: {
    id?: string
    entry_date?: string
    device_seconds?: { seconds?: number }
    source_flag?: string
    manual_in_at?: string | null
    manual_out_at?: string | null
    punch_pair_id?: string | null
    times_unknown?: boolean
    out_of_roster?: boolean
  }
  adjustment?: unknown
  trace_id?: string
}

type PunchPairReadBack = {
  id: string
  in_event_id: string | null
  out_event_id: string | null
  in_at: string
  out_at: string | null
  entry_date: string
  duration_seconds: number | null
  crosses_midnight: boolean
  pairing_method: string
}

describe('manual-from-to.spec.ts — gate.md:59; PD-12, PD-108, PD-126, PD-140', () => {
  describe('manualEntrySchema — the arms PD-673 left standing: "segments, or the deprecated single pair, never both, never neither"', () => {
    it('refuses the retired totals arm outright, with or without a clock beside it (PD-673 R1/R8)', () => {
      // PD-673: `seconds` is not a deprecated arm on this route any more — it is not a field.
      // `manualEntryBaseSchema` is a `strictObject` and the totals key is gone from it, so the
      // refusal is an UNKNOWN KEY rather than the old "two statements of one day" refinement.
      // Both bodies below are refused for the same reason, and that is the point: a client
      // built against PD-140's contract must not be able to smuggle a total through by
      // dressing it up as a from-to entry.
      const withClock = manualEntrySchema.safeParse({
        contract_id: fixtureId('MFTC', 1),
        entry_date: ENTRY_DATE,
        in_at: '18:00',
        out_at: '06:00',
        seconds: { seconds: 28_800 },
      })
      expect(withClock.success, 'PD-673: the totals arm is not a field on manualEntrySchema').toBe(false)
      if (!withClock.success) {
        expect(
          withClock.error.issues.some((issue) => issue.code === 'unrecognized_keys' && issue.keys.includes('seconds')),
          `the refusal must NAME the retired arm: ${JSON.stringify(withClock.error.issues)}`,
        ).toBe(true)
      }

      const totalAlone = manualEntrySchema.safeParse({
        contract_id: fixtureId('MFTC', 1),
        entry_date: ENTRY_DATE,
        seconds: { seconds: 28_800 },
        reason_code_id: fixtureId('MFTC', 2),
      })
      expect(totalAlone.success, 'a body whose only statement is a total states nothing about the day').toBe(false)
      if (!totalAlone.success) {
        expect(
          totalAlone.error.issues.some((issue) => issue.code === 'unrecognized_keys' && issue.keys.includes('seconds')),
        ).toBe(true)
      }
    })

    it('refuses neither segments nor in_at/out_at, and refuses a half from-to entry', () => {
      const nothing = manualEntrySchema.safeParse({
        contract_id: fixtureId('MFTC', 1),
        entry_date: ENTRY_DATE,
      })
      expect(nothing.success, 'PD-12 has no half-entry and no empty one').toBe(false)
      if (!nothing.success) {
        expect(nothing.error.issues.some((issue) => issue.path.includes('in_at'))).toBe(true)
      }

      const halfEntry = manualEntrySchema.safeParse({
        contract_id: fixtureId('MFTC', 1),
        entry_date: ENTRY_DATE,
        in_at: '18:00',
      })
      expect(halfEntry.success, 'in_at with no out_at is a half from-to entry').toBe(false)
      if (!halfEntry.success) {
        expect(halfEntry.error.issues.some((issue) => issue.path.includes('out_at'))).toBe(true)
      }
    })

    it('accepts a well-formed from-to body and a well-formed segment body — the two shapes that remain', () => {
      const fromTo = manualEntrySchema.safeParse({
        contract_id: fixtureId('MFTC', 1),
        entry_date: ENTRY_DATE,
        in_at: '18:00',
        out_at: '06:00',
        reason_code_id: fixtureId('MFTC', 2),
      })
      expect(fromTo.success, fromTo.success ? '' : JSON.stringify(fromTo.error.issues)).toBe(true)

      // PD-673 R1/D7: the arm that replaced the totals one. TWO segments on ONE contract-day is
      // the shape that could not be expressed before — a split shift — so this is the positive
      // that stands where the totals arm's positive used to, and it asserts the one thing the
      // totals arm never could: the day is made of statements of TIME.
      const segments = manualEntrySchema.safeParse({
        contract_id: fixtureId('MFTC', 1),
        entry_date: TOTALS_ENTRY_DATE,
        segments: [
          { in_at: '22:00', out_at: '02:00' },
          { in_at: '03:00', out_at: '07:00' },
        ],
        reason_code_id: fixtureId('MFTC', 2),
      })
      expect(segments.success, segments.success ? '' : JSON.stringify(segments.error.issues)).toBe(true)

      // …and the exclusivity that makes the pair of them one call: a segment beside the
      // deprecated single pair is two statements of one day (R1/D7, `record.ts:399-407`).
      const both = manualEntrySchema.safeParse({
        contract_id: fixtureId('MFTC', 1),
        entry_date: TOTALS_ENTRY_DATE,
        in_at: '22:00',
        out_at: '07:00',
        segments: [{ in_at: '22:00', out_at: '02:00' }],
        reason_code_id: fixtureId('MFTC', 2),
      })
      expect(both.success, 'the server must not choose between two statements of one day').toBe(false)
      if (!both.success) {
        expect(both.error.issues.some((issue) => issue.path.includes('segments'))).toBe(true)
      }
    })
  })

  describe('attendance_record_times_unknown_has_no_times (0301:105-106) — RETIRED as a product witness, kept as a schema fact (PD-673 cut-over)', () => {
    it('the CHECK is still in the schema, and the trigger in front of it is what now refuses the row', async () => {
      const contract = await seedContractFixture()
      if (contract.departmentId === null) {
        throw new Error(
          'manual-from-to fixture: seedContractFixture returned a NULL departmentId — a fixture error, not a red test.',
        )
      }
      const inAt = ammanInstant(CHECK_ENTRY_DATE, '18:00')
      const outAt = ammanInstant(CHECK_ENTRY_DATE, '19:00')

      // WHAT THIS CASE WAS, AND WHY IT IS RETIRED RATHER THAN REWRITTEN.
      //
      // It planted a `times_unknown = true` row that ALSO carried a manual clock pair, and
      // asserted 0301's `attendance_record_times_unknown_has_no_times` refused it. The row is
      // unreachable: the owner ruled the cut-over immediate (WS-F ruling 1), so every row in
      // every environment is segment-backed, and 1150's
      // `attendance_record_refuses_times_unknown` refuses a `true` on INSERT for every row. It
      // refuses FIRST, so 0301's CHECK is unreachable from any product write. The case used to
      // reach it by moving the cut-over date past the day under test, which is the manipulation
      // the ruling exists to end — and it cannot be converted, because the whole subject is a
      // row shape that no longer exists. There is no post-cut-over truth in which a record
      // claims it has no trusted times, so there is no honest replacement assertion.
      //
      // THE BUSINESS COVERAGE, AND WHERE IT WENT. Two claims were protected here, and both are
      // witnessed elsewhere, stronger than they were:
      //   · «a record may not claim it has no trusted times» → R4's refusal is witnessed in
      //     `gates/inout/segment-schema-wsb.spec.ts` (a `false → true` transition answers 23514)
      //     and a `true` on INSERT beside it, both against the LIVE gate.
      //   · «a record may not carry a clock while claiming no times» → 0301's CHECK is still in
      //     the catalogue, which is what this case now asserts. It is a backfill-era guard, and
      //     1150's trigger is the guard in front of it. The schema fact is worth keeping: if a
      //     future migration ever drops the CHECK on the grounds that the trigger makes it
      //     redundant, this is the witness that says the two were not the same thing.
      const { rows } = await ownerPool().query<{ conname: string; pg_get_constraintdef: string }>(
        `SELECT conname, pg_get_constraintdef(oid) AS pg_get_constraintdef
           FROM pg_constraint
          WHERE conrelid = 'attendance_record'::regclass
            AND conname = 'attendance_record_times_unknown_has_no_times'`,
      )
      expect(rows, '0301 must still carry the CHECK — it is the backfill-era guard, not a trigger').toHaveLength(1)
      const definition = rows[0]?.pg_get_constraintdef ?? ''
      // The CHECK's own shape, read rather than restated: a `times_unknown` row may carry
      // neither a manual instant nor a pair pointer. Naming the two columns it actually
      // constrains is the claim — an earlier draft of this case assumed `manual_out_at` was
      // one of them and was wrong, which is exactly why the catalogue is read here.
      expect(definition, 'the CHECK is about the CLOCKS: a times_unknown row carries no manual instant')
        .toMatch(/manual_in_at/)
      expect(definition, 'and no pair pointer either — the two are the pre-segment ways of naming a clock')
        .toMatch(/punch_pair_id/)
    })
  })

  describe('POST /api/attendance/manual — the from-to shape (gate.md:59 first half, stands verbatim — PD-108, spec.md:359)', () => {
    let app: TestApp

    beforeAll(async () => {
      app = await createTestApp()
    })

    afterAll(async () => {
      await app?.close()
    })

    it('18:00 → 06:00 creates ONE manual pair on the IN-DAY with exact seconds and source_flag = يدوي — RED until P3-T11 registers the controller', async () => {
      await seedAttendanceRuleLayer()
      const { contractId } = await seedCoveredContract(JULY, 12)
      const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'MANUALFROMTO' })

      const inAt = ammanInstant(ENTRY_DATE, '18:00')
      const outAt = ammanInstant(OUT_DATE, '06:00')
      const duration = expectedDurationSeconds(inAt, outAt)

      const agent: Agent = (await app.asStaff()).agent
      const response = await agent.post('/api/attendance/manual').send({
        contract_id: contractId,
        entry_date: ENTRY_DATE,
        in_at: '18:00',
        out_at: '06:00',
        reason_code_id: reasonCodeId,
      })
      assertSanity(response, [404, 201])
      expect(
        response.status,
        `POST /api/attendance/manual (18:00 → 06:00): got ${response.status}`,
      ).toBe(201)

      const body = response.body as ManualEntryPostBody
      // BR-5, and the assertion a naive implementation fails: the pair belongs to the
      // IN-day, never the out-day, even though `out_at` clock-wise is earlier than `in_at`.
      expect(body.record?.entry_date, 'BR-5: the entry day is the IN-day, not the out-day').toBe(
        ENTRY_DATE,
      )
      expect(
        body.record?.device_seconds,
        'record.ts:119 — Σ of the entry day\'s pairs; exact, never rounded on the way in (PD-108)',
      ).toEqual({ seconds: duration })
      expect(body.record?.source_flag, 'FR-ATT-11 / PD-12').toBe('يدوي')
      expect(body.record?.times_unknown, 'a from-to entry has a clock — the from-to path, not the totals one').toBe(
        false,
      )
      expect(
        new Date(body.record?.manual_in_at ?? '').getTime(),
        'the server composes the instant from the clock time and entry_date — spec.md:359',
      ).toBe(new Date(inAt).getTime())
      expect(new Date(body.record?.manual_out_at ?? '').getTime()).toBe(new Date(outAt).getTime())
      expect(
        body.record?.out_of_roster,
        'PD-137 — a roster cover was seeded; an out-of-roster record here would be a fixture error',
      ).toBe(false)
      expect(body.adjustment, 'create writes no adjustment (record.ts:706-711)').toBeNull()
      expect(typeof body.trace_id, 'CONVENTIONS §4: every money-producing response carries one').toBe(
        'string',
      )

      const punchPairId = body.record?.punch_pair_id
      // `typeof … === 'string'`, not `.not.toBeNull()`: vitest 4.1.11 passes
      // `expect(undefined).not.toBeNull()`, so an implementation that omits the key
      // entirely would satisfy a not-toBeNull guard and silently skip the whole read-back
      // below (NULL event ids, pairing_method, BR-5 on the pair, exact duration_seconds,
      // crosses_midnight) rather than failing on it.
      expect(
        typeof punchPairId,
        'PD-108: a manual from-to entry synthesises a real punch_pair (a string id)',
      ).toBe('string')
      if (typeof punchPairId !== 'string') return

      // READ-BACK, not a fixture write — the pair's own row is what §2.11 and PD-108
      // actually make claims about, and `punch_pair_id` alone does not say what it points at.
      const { rows } = await ownerPool().query<PunchPairReadBack>(
        `SELECT id, in_event_id, out_event_id, in_at, out_at, entry_date::text AS entry_date,
                duration_seconds, crosses_midnight, pairing_method
           FROM punch_pair WHERE id = $1`,
        [punchPairId],
      )
      const pair = rows[0]
      expect(pair, 'the record named a punch_pair_id that does not exist').toBeDefined()
      if (!pair) return
      expect(pair.in_event_id, 'PD-108: NULL event ids — the pair is the fact, no punches behind it').toBeNull()
      expect(pair.out_event_id).toBeNull()
      expect(
        pair.pairing_method,
        "PD-135: 'manual' binds punch_pair_manual_has_no_events (0300:354-355); 'manual_pair' is for joining two EXISTING events, which this is not",
      ).toBe('manual')
      expect(pair.entry_date, 'BR-5 on the pair itself, not only on the record').toBe(ENTRY_DATE)
      expect(pair.duration_seconds, '0300:343-346 — the writer supplies EXACT, never rounded').toBe(
        duration,
      )
      expect(pair.crosses_midnight, '0300:312-316 — generated from in_at/out_at alone').toBe(true)
    })
  })

  describe('POST /api/attendance/manual — the retired totals arm is REFUSED (PD-673 R1/R4; gate.md:59 second half, PD-126)', () => {
    let app: TestApp

    beforeAll(async () => {
      app = await createTestApp()
    })

    afterAll(async () => {
      await app?.close()
    })

    it('a seconds-only body is 422 and writes nothing: an attended day is segments, so a day sum alone is not a day', async () => {
      await seedAttendanceRuleLayer()
      const { contractId } = await seedCoveredContract(JULY, 8)
      const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'MANUALTOTALS' })

      const agent: Agent = (await app.asStaff()).agent
      const response = await agent.post('/api/attendance/manual').send({
        contract_id: contractId,
        entry_date: TOTALS_ENTRY_DATE,
        seconds: { seconds: 28_800 },
        reason_code_id: reasonCodeId,
      })
      assertSanity(response, [404, 422])
      expect(
        response.status,
        `POST /api/attendance/manual (seconds-only, retired totals arm): got ${response.status}`,
      ).toBe(422)

      // The refusal has to NAME the retired arm, or the supervisor who typed 8 h into a grid
      // cell is told their body is wrong and not what to type instead. The body's own message
      // is the only place that is said, so it is what is asserted.
      const envelope = response.body as {
        code?: string
        message_en?: string
        details?: { fields?: Array<{ path?: unknown }> }
      }
      expect(envelope.code, 'a retired arm is a validation refusal, not a domain conflict').toBe(
        'ValidationFailed',
      )
      expect(
        JSON.stringify(envelope.details?.fields ?? []),
        'the field error must name `seconds` — the arm that was sent',
      ).toContain('seconds')
      expect(
        JSON.stringify(envelope.details?.fields ?? []),
        'the field error must point at the arm that replaced it',
      ).toContain('segments')

      // NOTHING was written: the whole point of a 422 at the body is that the day is still
      // blank, so a 422 that left a totals row behind would be the old behaviour with a new
      // status code.
      const { rows } = await ownerPool().query<{ n: string }>(
        `SELECT count(*)::text AS n FROM attendance_record
          WHERE employment_contract_id = $1 AND entry_date = $2::date`,
        [contractId, TOTALS_ENTRY_DATE],
      )
      expect(rows[0]?.n, 'the refused body wrote no record').toBe('0')
      const { rows: pairs } = await ownerPool().query<{ n: string }>(
        'SELECT count(*)::text AS n FROM punch_pair WHERE employment_contract_id = $1 AND entry_date = $2::date',
        [contractId, TOTALS_ENTRY_DATE],
      )
      expect(pairs[0]?.n, 'and no segment either — a day sum is not a shift').toBe('0')
    })
  })

  describe('the concurrency check runs on real timestamps (PD-126, spec.md:351) — AlertsService, not GridService', () => {
    it('a 25 h person-day raises over_24h_person_day at critical, from two non-overlapping segments', async () => {
      await seedAttendanceRuleLayer()
      const { contractId, departmentId, personId } = await seedCoveredContract(JULY, 8)

      const TWENTY_FIVE_HOURS_SECONDS = 25 * 3_600
      // THE SUBJECT, AND WHY IT IS BUILT FROM SEGMENTS NOW.
      //
      // This case used to plant a `times_unknown` totals-only row so the alert would degrade to
      // a day-sum check. That subject is retired: the owner ruled the cut-over immediate
      // (WS-F ruling 1), so `times_unknown` is never true on any row in any environment, and
      // 1150 refuses the INSERT. The old shape was only reachable by moving the cut-over date
      // past the day under test, which is the manipulation the ruling exists to end.
      //
      // The business behaviour is untouched by that, and it is a real one: 25 h in one person-day
      // is an impossible span, and the alert that says so must still fire. So the day is built
      // the way a real 25 h day would be — R1 allows a segment up to 24 h, so 25 h is TWO
      // segments, and R7 is why they are placed end to end rather than overlapping: 06:00→18:00
      // then 18:00→07:00 the next day is 12 h + 13 h with no shared minute, which is the one
      // shape in which `punch_pair_effective_segments_do_not_overlap` (1151) stays quiet.
      const record = await seedAttendanceRecordFixture({
        employmentContractId: contractId,
        departmentId,
        entryDate: ALERT_ENTRY_DATE,
        sourceFlag: 'يدوي',
        // The two segments below total 25 h, and R3 makes `device_seconds` their Σ — so this
        // named payable AGREES with the evidence and is what the alert sums. (A caller that
        // named a different figure would be describing two different numbers, and the fixture
        // resolves that in favour of the Σ.)
        payableSeconds: TWENTY_FIVE_HOURS_SECONDS,
        segments: [
          { inAt: ammanInstant(ALERT_ENTRY_DATE, '06:00'), outAt: ammanInstant(ALERT_ENTRY_DATE, '18:00'), origin: 'device' },
          { inAt: ammanInstant(ALERT_ENTRY_DATE, '18:00'), outAt: ammanInstant(dateOf(JULY, 23), '07:00'), origin: 'device' },
        ],
      })
      // PD-137 — the precondition this whole file guards against everywhere else too: with
      // no roster cover the record would land out_of_roster = true and its payable seconds
      // would be withheld to 0 (PayableOutOfRosterGate), making the 25 h sum below vacuous.
      expect(record.outOfRoster, 'record fell out of roster — the sum below would be vacuous').toBe(
        false,
      )
      expect(record.payableSeconds).toBe(TWENTY_FIVE_HOURS_SECONDS)

      const alertsService = createAlertsService()
      const alerts = await alertsService.personDay(personId, ALERT_ENTRY_DATE, await defaultLegalEntityId())

      const alert = alerts.find((candidate) => candidate.kind === 'over_24h_person_day')
      expect(alert, 'no over_24h_person_day alert for a 25 h day').toBeDefined()
      if (!alert) throw new Error('unreachable — asserted defined above')

      expect(alert.person_id).toBe(personId)
      expect(alert.entry_date).toBe(ALERT_ENTRY_DATE)
      expect(alert.total_seconds).toEqual({ seconds: TWENTY_FIVE_HOURS_SECONDS })
      // record.ts:765-766: carried precisely so the client never hard-codes 57,600
      // (24 h in seconds) — a free, non-overlapping read alongside person-day-alerts
      // .spec.ts, which asserts the same field the same way for its own two thresholds.
      expect(alert.threshold_seconds).toEqual(Hours.fromDecimalHours('24').toJSON())
      expect(
        alert.severity,
        'gate.md:59 (via spec.md:351): > 24 h is the hard flag at severity critical',
      ).toBe('critical')
      // record.ts:753-756, verbatim: "Concurrency detection REQUIRES time-stamped
      // attendance; on a totals-only [row] the check falls back to Σ hours ≤ 24 and the UI
      // must say which check ran." That field is still on the alert and still says which check
      // ran — but the answer post-cut-over is ALWAYS «the timestamped one», because
      // `contributionsFor` reads its instants through `effectiveSegmentPredicateForDay` and
      // every record has a segment. The day-sum branch itself is legacy-only and stays in the
      // product until WS-G removes it (R7's ruling: dead code, not dead branches), so it is
      // asserted here as unreachable rather than deleted.
      expect(
        alert.degraded_to_day_sum,
        'the day has real IN/OUT segments, so the check that ran is the TIMESTAMPED one — the ' +
          'day-sum fallback is legacy-only (no times_unknown row exists after the cut-over) and ' +
          'is kept in the product until WS-G',
      ).toBe(false)
      // PD-152: reading blocks_close, never re-proving queue-sla-per-kind.spec.ts's table —
      // but record.ts:767-772 names the VALUE to read: both person-day kinds default it to
      // false (§5.3.8 reserves close-blocking for unauthorised_overtime/negative_rest_gap).
      expect(
        alert.blocks_close,
        'record.ts:767-772: both person-day kinds default blocks_close to false',
      ).toBe(false)

      expect(alert.contributions, 'exactly one record contributed to this day').toHaveLength(1)
      const contribution = alert.contributions[0]
      expect(contribution?.attendance_record_id).toBe(record.id)
      // The contribution names the instants the check actually used, so the UI can show them
      // rather than asking the supervisor to trust a number.
      expect(
        contribution?.times_unknown,
        'R4 — a segment-backed day is never times_unknown, which is the same fact as the ' +
          'degrade being false above',
      ).toBe(false)
      expect(
        new Date(contribution?.in_at ?? '').getTime(),
        'the first IN of the day, read from the effective segments',
      ).toBe(new Date(ammanInstant(ALERT_ENTRY_DATE, '06:00')).getTime())
      expect(
        new Date(contribution?.out_at ?? '').getTime(),
        'and the last OUT, which is the 07:00 on the NEXT day — the span the alert is about',
      ).toBe(new Date(ammanInstant(dateOf(JULY, 23), '07:00')).getTime())
      expect(contribution?.payable_seconds).toEqual({ seconds: TWENTY_FIVE_HOURS_SECONDS })
    })
  })
})
