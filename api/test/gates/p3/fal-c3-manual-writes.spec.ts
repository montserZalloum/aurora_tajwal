import { gracePolicyParameters, roundingParameters } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedRuleTemplates, templateId } from '../../../db/seed/templates.js'
import { ammanInstant } from '../../fixtures/corpus/index.js'
import { activateSeededRuleSet, seedDraftRuleSet, seedReasonCode, target } from '../../fixtures/p0/index.js'
import { seedContractFixture } from '../../fixtures/p1/index.js'
import { JULY, dateOf, seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedAttendanceRecordFixture } from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * P3-FAL-C3, F1–F4 — the four assertions the C3a review proved nothing in the tree makes
 * (`tasks.md` row P3-FAL-C3; STATUS.md's sub-wave C record; ORCHESTRATION §2.5 A/B, PD-191).
 * Every case below is written against the THREE routes `manual-entry.controller.ts` registers
 * (`POST /api/attendance/manual`, `PUT /api/attendance/{id}`,
 * `POST /api/attendance/{id}/accept-out-of-roster`; spec.md §4, gate.md:56/:59/:62) and reads
 * its outcome back off `attendance_record` / `punch_pair` / `attendance_adjustment` through
 * `ownerPool()` — never off the response alone.
 *
 * ## F1 — the running base (PD-250)
 *
 * `manual-entry.service.ts` used to write a discretion's / correction's `from_seconds` off
 * `device_seconds`, and `payable.service.ts` folds `base := base − from + to` over a base
 * initialised to the ROUNDED figure — so on any day where rounding moved the base, the fold
 * re-injected the rounding delta: device 40,920 under `nearest_half` rounds to 41,400
 * (`c7-rounding-is-a-choice.spec.ts`'s own witness, biotime_id 58), a `PUT to_seconds 43,200`
 * then persisted 43,680, not 43,200. Every landed fixture was an exact multiple of all four
 * `ROUNDING_STEP_SECONDS`, which is why 100 % green proved nothing (PD-250's own words). The
 * ruling: `from_seconds` is the POST-ROUNDING RUNNING BASE, read from a `payable()` call
 * inside the same transaction — `adjustments.at(-1).running_seconds` if the chain is
 * non-empty, else `rounding.to`. Two cases: the rounding-step case (43,200 not 43,680), and
 * the chained case on an exact-multiple fixture (the second write's `payable_seconds` is ITS
 * `to_seconds`, never `to₁ − base + to₂`) — the second distinguishes the two readings even
 * where rounding is a no-op.
 *
 * PD-673 R8 moved both cases onto `POST /attendance/{id}/adjustments` as `kind: 'discretion'`,
 * because a raise over a day's own hours is an adjustment, not a correction of what happened —
 * the `PUT` arm now re-times a day and nothing else. The ruling is about the FOLD, and the
 * fold runs on both routes; what R8 changed is which route carries a payable target, and this
 * file follows it. The figures are read off `attendance_adjustment` / `attendance_record`
 * rather than off the response, for this file's own stated reason and because that route
 * answers raw second counts with no `payable` block.
 *
 * The 41,400 is THIS FILE'S OWN ARITHMETIC (round-half-up to the 1,800 s step, c7's
 * `roundToStepSymmetric`), never read from the trace under test.
 *
 * ## F2 — `409 AttendanceRecordExists` (PD-208, PD-263)
 *
 * A second `POST /manual` on the same `(contract, entry_date)` answers 409 with
 * `code: 'AttendanceRecordExists'` and `AttendanceRecordExistsDetails` (`record.ts:382-391`),
 * for BOTH arms PD-673 left standing (the deprecated single pair over a from-to row; a
 * `segments[]` day over a from-to row), and writes no row. PD-263's race arm: the pre-check is
 * SELECT-then-INSERT with no lockable row, so two concurrent POSTs can both pass it; the loser's
 * `23505` on `0301:99` must come back as the SAME 409, never a 500. The race case fires two
 * requests through two DIFFERENT agents (one supertest agent with `Promise.all` is
 * `a09-hand-rate-override`'s ECONNRESET flake) and asserts exactly one 201 and one 409 — whichever
 * arm answered the loser.
 *
 * ## F3 — a from-to PUT over a LEGACY totals record, and the pair UPDATE-in-place (PD-256 D5/D5b)
 *
 * A totals-only record (`times_unknown = true`, no pair) corrected with `in_at`/`out_at` used
 * to raise `attendance_record_times_unknown_has_no_times` (`0301:105-106`, 23514) as a 500. Now:
 * 200, `times_unknown = false`, a real `punch_pair_id`, `device_seconds` = the composed duration.
 * And the pair-UPDATE-in-place property (PD-256's D5): correcting only the OUT time a second time
 * leaves exactly ONE `punch_pair` for the (person, entry_date) — the same id — with
 * `SUM(duration_seconds)` the corrected figure once, not twice (`0300:370-372`'s
 * `punch_pair_one_manual_per_person_start` used to 23505 on the second correction, and before
 * that the first pair was orphaned and summed twice by `record-upsert.ts`'s Σ).
 *
 * PD-673 R1/R4 turned this one case into THREE, because the shape it was written against is no
 * longer reachable from the product: the `seconds` create that MADE the subject is refused at
 * the schema, and `attendance_record_refuses_times_unknown` (1150) refuses the INSERT for any
 * day the cut-over has reached. So (D5b) builds the legacy row the way study §19 prescribes — at
 * a day the gate has not reached, via `withLegacyGate` — and the correction is then an ordinary
 * post-cut-over write; (D5) creates the day as the segment it now is, because the property it
 * proves is about the pair and nothing about the totals shape; and the third case is the REFUSAL
 * of the retired arm, which is what keeps a new `times_unknown` row from existing to be
 * corrected.
 *
 * The 28,800 / 32,400 below are DIFFERENCES of two `ammanInstant()`s (`manual-from-to.spec.ts`'s
 * own idiom), never retyped.
 *
 * ## F4 — `accept-out-of-roster`'s three guards (PD-252)
 *
 * (a) a roster-covered record → `409 NotOutOfRoster`, neither acceptance column written (was a
 * 23514 → 500 with a constraint name on screen); (b) a re-accept by the SAME actor → 200, a
 * no-op, both columns byte-identical; (c) a re-accept by a DIFFERENT actor → `409
 * NotOutOfRoster` naming the standing approver in `details.out_of_roster_accepted_by`, both
 * columns untouched — `record.ts`'s own "there is deliberately no un-accept".
 *
 * ## The six §2.5 A checks
 *
 * Red for the right reason: none of these is red today — the C3a fixes landed in `b34eb71`;
 * this file is the falsifier those fixes shipped WITHOUT, and its proof is the kill run
 * (§2.5 B), recorded in the orchestrator's review note. Reaches the writer: every column
 * asserted (`from_seconds`, `payable_seconds`, `times_unknown`, `punch_pair_id`,
 * `duration_seconds`, `out_of_roster_accepted_by/at`) is written by the route under test;
 * the fixtures seed only the SUBJECT (a contract, a cover, a record with `device_seconds`).
 * Golden not from the SUT: 41,400 is computed here; the durations are instant differences.
 * Negative controls: F2's count stays 1, F3's pair count stays 1, F4's columns stay NULL /
 * unchanged — each is asserted off the table. Pins: 409/`AttendanceRecordExists` (PD-208),
 * 409/`NotOutOfRoster` (PD-252), 200 on the same-actor replay (PD-252), the 23505 race arm
 * (PD-263), the in-place UPDATE (PD-256). Tenancy: the two by-id routes are probed in
 * `tenancy-probe.spec.ts` already; `POST /manual` is body-scoped (the controller's own header)
 * — no probe is repeated here.
 *
 * PD-137/R-6 binds every record below: roster cover first, `outOfRoster` asserted, never
 * assumed — except F4's rest-day world, where the flag is the SUBJECT (`out-of-roster.spec.ts`'s
 * own shape, `restWeekdays: [FRIDAY]`, 3 Jul 2026 a Friday).
 */

const PERIOD = JULY
const ENTRY_DATE = dateOf(PERIOD, 6)
const SECOND_DATE = dateOf(PERIOD, 7)
/** July 2026: the 3rd is a Friday (`out-of-roster.spec.ts`'s own verified fact). */
const FRIDAY = 5
const REST_DAY = dateOf(PERIOD, 3)

/** biotime_id 58's real day, c7's witness: 19:08 → 06:30 = 40,920 s, NOT on any rounding step. */
const ROUNDING_STEP_DEVICE_SECONDS = 40_920
const NEAREST_HALF_STEP_SECONDS = 1_800
/** THIS FILE'S OWN arithmetic (c7's `roundToStepSymmetric`) — never read off the trace. */
function roundToStepSymmetric(deviceSeconds: number, stepSeconds: number): number {
  return Math.round(deviceSeconds / stepSeconds) * stepSeconds
}
/** 43,200 = exactly 12 h — the correction target PD-250 names. */
const F1_CORRECTION_TARGET_SECONDS = 43_200
/** 8 h exactly — a multiple of every rounding step, so rounding is a no-op (c7's boundary). */
const EXACT_SHIFT_SECONDS = 8 * 3_600
const F1_CHAIN_FIRST_TARGET_SECONDS = EXACT_SHIFT_SECONDS + 30 * 60
const F1_CHAIN_SECOND_TARGET_SECONDS = EXACT_SHIFT_SECONDS + 60 * 60

/**
 * PD-673 R8: a raise over the day's own hours is a `discretion` on
 * `POST /attendance/{id}/adjustments`, and BR-16 measures that raise against the resolved
 * `discretion_ceiling_hours`. F1's own raises are 2,280 s and 3,600 s over the segment base, so
 * the world this file activates DECLARES a 2 h ceiling rather than inheriting the 1 h default —
 * these cases are about `from_seconds`, not about the ceiling, and sitting on the default's
 * exact boundary would make a rounding change in an unrelated rule their verdict.
 */
const F1_DISCRETION_CEILING_HOURS = '2.0000'

const NOTE = 'تصحيح ساعات اليوم بعد مراجعة المشرف لسجل الجهاز'

type ErrorEnvelope = {
  code?: string
  message_ar?: string
  message_en?: string
  details?: Record<string, unknown>
  trace_id?: string
}

type WriteResultBody = {
  record?: {
    id?: string
    version?: number
    device_seconds?: { seconds?: number }
    payable_seconds?: { seconds?: number }
    times_unknown?: boolean
    punch_pair_id?: string | null
    manual_in_at?: string | null
    manual_out_at?: string | null
    out_of_roster?: boolean
    out_of_roster_accepted_by?: string | null
    out_of_roster_accepted_at?: string | null
  }
  adjustment?: { kind?: string; from_seconds?: { seconds?: number }; to_seconds?: { seconds?: number } } | null
  payable?: { payable_seconds?: { seconds?: number }; adjustments?: Array<{ running_seconds?: { seconds?: number } }> }
  /** PD-673 R8: `POST /attendance/{id}/adjustments` answers with RAW SECOND COUNTS, not
   *  `SecondsObject` — its own `PostAdjustmentResult` (`conflict-resolution.service.ts:1098`)
   *  types `from_seconds`/`to_seconds` as `number`, and there is no `payable` block on it. The
   *  file's own rule stands, so every figure below is read back off the tables rather than off
   *  this response. */
  code?: string
  message_ar?: string
  details?: unknown
}

/** `grace-vs-discretion.spec.ts`'s own `assertSanity`, replicated: 403 and 500 are never a
 *  legitimate answer here (PD-164 — `asStaff()` holds every attendance code). */
function assertSanity(response: { status: number; text: string }, allowed: readonly number[]): void {
  expect(allowed, response.text).toContain(response.status)
  expect(response.status, "not a permission failure wearing this outcome's clothes (PD-164)").not.toBe(403)
  expect(response.status, 'a controller that exists but throws is not this file\'s subject').not.toBe(500)
}

function assertEnvelopeShape(body: ErrorEnvelope): void {
  expect(Object.keys(body).toSorted(), 'CONVENTIONS §4 error envelope').toEqual([
    'code',
    'details',
    'message_ar',
    'message_en',
    'trace_id',
  ])
}

/** `manual-from-to.spec.ts:189`'s own idiom: the duration is the DIFFERENCE of two instants. */
function expectedDurationSeconds(inAt: string, outAt: string): number {
  return (new Date(outAt).getTime() - new Date(inAt).getTime()) / 1000
}

/** PD-138: a fresh system set carrying exactly the rule kinds `PayableService` resolves —
 *  `grace-vs-discretion.spec.ts`'s `activateGraceAndRounding`, with the granularity a
 *  parameter so F1 can put the base on a rounding step. */
async function activateRules(
  granularity: 'nearest_half' | 'nearest_quarter',
  discretionCeilingHours?: string,
): Promise<void> {
  await seedRuleTemplates()
  const { id } = await seedDraftRuleSet({
    rules: [
      {
        kind: 'rounding',
        targeting: target('legal_entity', 'eq', 'TAJWAL'),
        scopeLevel: 0,
        templateId: templateId('rounding'),
        parameters: roundingParameters.parse({ enabled: true, granularity, applied_at: 'per_day' }),
      },
      {
        kind: 'grace_policy',
        targeting: target('legal_entity', 'eq', 'TAJWAL'),
        scopeLevel: 0,
        templateId: templateId('grace_policy'),
        parameters: gracePolicyParameters.parse(
          discretionCeilingHours === undefined ? {} : { discretion_ceiling_hours: discretionCeilingHours },
        ),
      },
    ],
  })
  await activateSeededRuleSet(id)
}

/** PD-137/R-6: cover first, or the gate withholds every payable second. */
async function seedCoveredContract(): Promise<{ contractId: string; departmentId: string; personId: string }> {
  const contract = await seedContractFixture()
  if (contract.departmentId === null) {
    throw new Error('fal-c3 fixture: seedContractFixture returned a NULL departmentId — a fixture error, not a red test.')
  }
  await seedRosterCoverFixture({ contractIds: [contract.id], period: PERIOD })
  return { contractId: contract.id, departmentId: contract.departmentId, personId: contract.personId }
}

/** `out-of-roster.spec.ts`'s `seedRestDayWorld`: a roster resting Fridays, a record on one. */
async function seedRestDayRecord(): Promise<{ recordId: string }> {
  const contract = await seedContractFixture()
  if (contract.departmentId === null) {
    throw new Error('fal-c3 fixture: seedContractFixture returned a NULL departmentId — a fixture error, not a red test.')
  }
  await seedRosterCoverFixture({ contractIds: [contract.id], period: PERIOD, restWeekdays: [FRIDAY] })
  const record = await seedAttendanceRecordFixture({
    employmentContractId: contract.id,
    departmentId: contract.departmentId,
    entryDate: REST_DAY,
    deviceSeconds: EXACT_SHIFT_SECONDS,
    segmentSeconds: EXACT_SHIFT_SECONDS,
  })
  expect(record.outOfRoster, 'the rest-day record is the SUBJECT — it must have landed out of roster').toBe(true)
  return { recordId: record.id }
}

async function readPayableSeconds(recordId: string): Promise<number | null> {
  const { rows } = await ownerPool().query<{ payable_seconds: number }>(
    'SELECT payable_seconds FROM attendance_record WHERE id = $1',
    [recordId],
  )
  return rows[0]?.payable_seconds ?? null
}

/**
 * PD-673 R8: the adjustments route's answer carries no `version` and its `from_seconds` is a
 * raw count, so both figures this file's F1 asserts come off the TABLE, in fold order — the
 * file's own rule («never off the response alone»), which is also the only reading of
 * `from_seconds` that says anything about the fold.
 */
async function readFromSeconds(recordId: string, nth: number): Promise<number | null> {
  const { rows } = await ownerPool().query<{ from_seconds: number }>(
    `SELECT from_seconds FROM attendance_adjustment
      WHERE attendance_record_id = $1
      ORDER BY seq OFFSET $2 LIMIT 1`,
    [recordId, nth],
  )
  return rows[0]?.from_seconds ?? null
}

async function readVersion(recordId: string): Promise<number | null> {
  const { rows } = await ownerPool().query<{ version: number }>(
    'SELECT version FROM attendance_record WHERE id = $1',
    [recordId],
  )
  return rows[0]?.version ?? null
}

/**
 * PD-673 §19, the same `withCutover` idiom `gates/inout/segment-schema-wsb.spec.ts:43` uses: a
 * LEGACY `times_unknown` row is not a thing the ordinary fixture can build at an unknown
 * cut-over, it is a thing to build at a date the gate has not reached. The gate is ONE ROW of
 * data shared by every case in the suite, so it is restored in a `finally` — a leaked one would
 * silently disarm 1150's two triggers for whatever ran next.
 */
async function withLegacyGate<T>(day: string, run: () => Promise<T>): Promise<T> {
  const { rows } = await ownerPool().query<{ segments_required_from: string | null }>(
    'SELECT segments_required_from FROM attendance_segment_cutover WHERE id',
  )
  const previous = rows[0]?.segments_required_from ?? null
  await ownerPool().query(
    `INSERT INTO attendance_segment_cutover (id, segments_required_from) VALUES (true, $1::date)
     ON CONFLICT (id) DO UPDATE SET segments_required_from = EXCLUDED.segments_required_from`,
    [day],
  )
  try {
    return await run()
  } finally {
    await ownerPool().query(
      'UPDATE attendance_segment_cutover SET segments_required_from = $1::date WHERE id',
      [previous],
    )
  }
}

async function countRecordsForContractDay(contractId: string, entryDate: string): Promise<number> {
  const { rows } = await ownerPool().query<{ n: string }>(
    'SELECT count(*)::text AS n FROM attendance_record WHERE employment_contract_id = $1 AND entry_date = $2::date',
    [contractId, entryDate],
  )
  return Number(rows[0]?.n ?? '0')
}

async function readAcceptance(recordId: string): Promise<{ by: string | null; at: string | null }> {
  const { rows } = await ownerPool().query<{ by: string | null; at: string | null }>(
    `SELECT out_of_roster_accepted_by AS by, out_of_roster_accepted_at::text AS at
       FROM attendance_record WHERE id = $1`,
    [recordId],
  )
  return rows[0] ?? { by: null, at: null }
}

describe('fal-c3-manual-writes.spec.ts — P3-FAL-C3 F1–F4 (PD-250, PD-208/PD-263, PD-256, PD-252)', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  describe('F1 — from_seconds is the POST-ROUNDING running base, never device_seconds (PD-250)', () => {
    it('device 40,920 under nearest_half → base 41,400; a discretion to 43,200 persists 43,200, not 43,680 (PD-673 R8)', async () => {
      await activateRules('nearest_half', F1_DISCRETION_CEILING_HOURS)
      const { contractId, departmentId } = await seedCoveredContract()
      const record = await seedAttendanceRecordFixture({
        employmentContractId: contractId,
        departmentId,
        entryDate: ENTRY_DATE,
        deviceSeconds: ROUNDING_STEP_DEVICE_SECONDS,
        // R8/§11: the base every raise is measured against is the day's EFFECTIVE SEGMENT
        // SECONDS, so the fixture day carries a segment of exactly the device figure under
        // test. A record with hours and no segment is a legacy totals row, and a raise from
        // zero against one would be a different case from the one PD-250 names.
        segmentSeconds: ROUNDING_STEP_DEVICE_SECONDS,
      })
      expect(record.outOfRoster, 'PD-137 — a withheld day would make every number below a zero').toBe(false)

      const roundedBase = roundToStepSymmetric(ROUNDING_STEP_DEVICE_SECONDS, NEAREST_HALF_STEP_SECONDS)
      expect(roundedBase, 'this case only means something if rounding actually moves the base').not.toBe(
        ROUNDING_STEP_DEVICE_SECONDS,
      )
      // The number the SHIPPED reading used to persist: base − device + to = 41,400 − 40,920 + 43,200.
      const overpaidAnswer = roundedBase - ROUNDING_STEP_DEVICE_SECONDS + F1_CORRECTION_TARGET_SECONDS
      expect(overpaidAnswer, 'the two readings must differ or this case proves nothing').not.toBe(
        F1_CORRECTION_TARGET_SECONDS,
      )

      const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'FALC3F1' })
      const { agent } = await app.asStaff()
      // PD-673 R8: the payable-target write moved to `POST /attendance/{id}/adjustments`, and a
      // RAISE over the day's own hours is `kind: 'discretion'` there — a reduction would be
      // `approved_reduction`, and a change of what happened is a from-to on `PUT /{id}`. The
      // R8 ruling PD-250 asks for lives in the fold, and the fold runs on both routes.
      const response = await agent.post(`/api/attendance/${record.id}/adjustments`).send({
        kind: 'discretion',
        to_seconds: { seconds: F1_CORRECTION_TARGET_SECONDS },
        reason_code_id: reasonCodeId,
        note: NOTE,
        override_id: null,
        expected_version: record.version,
      })
      assertSanity(response, [200])

      const { rows: fold } = await ownerPool().query<{ from_seconds: number; to_seconds: number; kind: string }>(
        'SELECT from_seconds, to_seconds, kind FROM attendance_adjustment WHERE attendance_record_id = $1',
        [record.id],
      )
      expect(
        fold[0]?.from_seconds,
        'PD-250: from_seconds is rounding.to (41,400), never device_seconds (40,920)',
      ).toBe(roundedBase)
      expect(fold[0]?.to_seconds).toBe(F1_CORRECTION_TARGET_SECONDS)
      expect(fold[0]?.kind, 'R8: a raise is a discretion, not a correction of what happened').toBe('discretion')
      expect(
        await readPayableSeconds(record.id),
        `the fold must land on the requested target — ${overpaidAnswer} is the rounding delta re-injected`,
      ).toBe(F1_CORRECTION_TARGET_SECONDS)
    })

    it('two chained discretions on an exact-multiple day: the second persists ITS to_seconds, never to₁ − base + to₂', async () => {
      await activateRules('nearest_quarter', F1_DISCRETION_CEILING_HOURS)
      const { contractId, departmentId } = await seedCoveredContract()
      const record = await seedAttendanceRecordFixture({
        employmentContractId: contractId,
        departmentId,
        entryDate: ENTRY_DATE,
        deviceSeconds: EXACT_SHIFT_SECONDS,
        segmentSeconds: EXACT_SHIFT_SECONDS,
      })
      expect(record.outOfRoster).toBe(false)
      const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'FALC3F1B' })
      const { agent } = await app.asStaff()

      const first = await agent.post(`/api/attendance/${record.id}/adjustments`).send({
        kind: 'discretion',
        to_seconds: { seconds: F1_CHAIN_FIRST_TARGET_SECONDS },
        reason_code_id: reasonCodeId,
        note: NOTE,
        override_id: null,
        expected_version: record.version,
      })
      assertSanity(first, [200])
      expect(
        await readFromSeconds(record.id, 0),
        'first fold: from the rounded base = device (exact multiple)',
      ).toBe(EXACT_SHIFT_SECONDS)
      expect(await readPayableSeconds(record.id)).toBe(F1_CHAIN_FIRST_TARGET_SECONDS)
      // The adjustments route answers with `{id, device_seconds, payable_seconds}` and no
      // `version`, so the next call's `expected_version` is read off the record — the file's
      // own "never off the response alone" rule, applied to the optimistic lock.
      const versionAfterFirst = await readVersion(record.id)
      expect(typeof versionAfterFirst, 'the second call must send back the version the first left').toBe('number')

      const second = await agent.post(`/api/attendance/${record.id}/adjustments`).send({
        kind: 'discretion',
        to_seconds: { seconds: F1_CHAIN_SECOND_TARGET_SECONDS },
        reason_code_id: reasonCodeId,
        note: NOTE,
        override_id: null,
        expected_version: versionAfterFirst,
      })
      assertSanity(second, [200])
      // The shipped reading wrote from = device (28,800) again, folding 30,600 − 28,800 + 32,400 = 34,200.
      const reinjectedAnswer = F1_CHAIN_FIRST_TARGET_SECONDS - EXACT_SHIFT_SECONDS + F1_CHAIN_SECOND_TARGET_SECONDS
      expect(
        await readFromSeconds(record.id, 1),
        'PD-250: the second row\'s from_seconds is the FIRST row\'s running_seconds, not device_seconds',
      ).toBe(F1_CHAIN_FIRST_TARGET_SECONDS)
      expect(
        await readPayableSeconds(record.id),
        `the second correction lands on its own target — ${reinjectedAnswer} is Δ₁ re-injected`,
      ).toBe(F1_CHAIN_SECOND_TARGET_SECONDS)
    })
  })

  describe('F2 — a second POST /attendance/manual on the same (contract, day) is 409 AttendanceRecordExists (PD-208, PD-263)', () => {
    it('both remaining body arms over an existing from-to row: 409 with AttendanceRecordExistsDetails, and still exactly one row', async () => {
      const { contractId, personId } = await seedCoveredContract()
      const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'FALC3DUP' })
      const { agent } = await app.asStaff()

      const created = await agent.post('/api/attendance/manual').send({
        contract_id: contractId,
        entry_date: ENTRY_DATE,
        in_at: '07:00',
        out_at: '15:00',
        reason_code_id: reasonCodeId,
      })
      assertSanity(created, [201])
      const createdBody = created.body as WriteResultBody
      const recordId = createdBody.record?.id
      expect(typeof recordId).toBe('string')
      expect(await countRecordsForContractDay(contractId, ENTRY_DATE)).toBe(1)
      const persistedPayable = await readPayableSeconds(recordId ?? '')

      // PD-673 R1/D7: the two arms that REMAIN — the deprecated single pair, and the segment
      // list. The totals arm this used to pair with the first is refused by the schema before
      // it can reach a 409, so the case now proves the same thing about the two arms a rebuilt
      // client can actually send.
      const bodies = [
        { contract_id: contractId, entry_date: ENTRY_DATE, in_at: '08:00', out_at: '16:00', reason_code_id: reasonCodeId },
        { contract_id: contractId, entry_date: ENTRY_DATE, segments: [{ in_at: '16:00', out_at: '17:00' }, { in_at: '18:00', out_at: '19:00' }], reason_code_id: reasonCodeId },
      ]
      for (const body of bodies) {
        const response = await agent.post('/api/attendance/manual').send(body)
        assertSanity(response, [409])
        const envelope = response.body as ErrorEnvelope
        assertEnvelopeShape(envelope)
        expect(envelope.code, `PD-208: the code, not a bare 23505 — body ${JSON.stringify(body)}`).toBe(
          'AttendanceRecordExists',
        )
        // AttendanceRecordExistsDetails (record.ts:382-391): the caller's next move is PUT
        // /attendance/{id} with expected_version, so both must be in the body.
        expect(envelope.details).toEqual({
          attendance_record_id: recordId,
          person_id: personId,
          employment_contract_id: contractId,
          entry_date: ENTRY_DATE,
          version: createdBody.record?.version,
          payable_seconds: { seconds: persistedPayable },
        })
      }
      expect(await countRecordsForContractDay(contractId, ENTRY_DATE), 'no second row, under either shape').toBe(1)
      expect(await readPayableSeconds(recordId ?? ''), 'the standing row is untouched').toBe(persistedPayable)
    })

    it('PD-263\'s race arm: two concurrent POSTs answer exactly one 201 and one 409 AttendanceRecordExists — never a 500', async () => {
      const { contractId } = await seedCoveredContract()
      const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'FALC3RACE' })
      // Two agents, not one — a single supertest agent under Promise.all is a09's ECONNRESET flake.
      // Seeded SEQUENTIALLY: two concurrent asStaff() calls race each other on seedUser's
      // permission INSERT (permission_pkey) — a fixture collision, not the race under test.
      const { agent: agentA } = await app.asStaff()
      const { agent: agentB } = await app.asStaff()
      const body = { contract_id: contractId, entry_date: SECOND_DATE, in_at: '07:00', out_at: '15:00', reason_code_id: reasonCodeId }

      const [a, b] = await Promise.all([
        agentA.post('/api/attendance/manual').send(body),
        agentB.post('/api/attendance/manual').send(body),
      ])
      for (const response of [a, b]) assertSanity(response, [201, 409])
      expect([a.status, b.status].toSorted(), 'exactly one winner and one loser').toEqual([201, 409])

      const loser = a.status === 409 ? a : b
      const winner = a.status === 201 ? a : b
      const envelope = loser.body as ErrorEnvelope
      assertEnvelopeShape(envelope)
      expect(envelope.code, 'the loser of the race gets the SAME 409 as a plain pre-existing row').toBe(
        'AttendanceRecordExists',
      )
      expect((envelope.details as { attendance_record_id?: string }).attendance_record_id).toBe(
        (winner.body as WriteResultBody).record?.id,
      )
      expect(await countRecordsForContractDay(contractId, SECOND_DATE)).toBe(1)
    })
  })

  describe('F3 — a from-to PUT over a legacy totals record, and the pair UPDATE-in-place (PD-256 D5/D5b)', () => {
    it('(D5b) a LEGACY totals-only row corrected with in_at/out_at answers 200: times_unknown false, a real pair, the composed device_seconds', async () => {
      const { contractId, departmentId, personId } = await seedCoveredContract()
      const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'FALC3F3B' })
      const { agent } = await app.asStaff()

      // PD-673 R1/R4: the product no longer WRITES this row — `times_unknown` is never true on
      // a product path again, and `attendance_record_refuses_times_unknown` (1150:291-321)
      // refuses the INSERT outright for any day the cut-over has reached. So the SUBJECT of
      // D5b is built the way §19 says a legacy witness is built: at a day the gate has not
      // reached, which is the only shape in which «a record with hours and no clock behind
      // them» is a fact about the past rather than a request. The correction itself is a
      // post-cut-over write, and that is the whole point: this is the shape the backfill left
      // behind, being corrected by the product as it stands.
      const legacy = await withLegacyGate(dateOf(PERIOD, 9), () =>
        seedAttendanceRecordFixture({
          employmentContractId: contractId,
          departmentId,
          entryDate: ENTRY_DATE,
          deviceSeconds: EXACT_SHIFT_SECONDS,
          // The SUBJECT is the legacy shape, so it must be ASKED FOR. The fixture's post-cut-over
          // default is a segment-backed day, so omitting this built an ordinary record and the
          // very next assertion — «this row has no clock behind it» — was false. The gate opened
          // above is what makes the ask legal: `ENTRY_DATE` is 2026-07-06 and the gate is moved to
          // 2026-07-09, so the day is one the cut-over has NOT reached and 1150's trigger is
          // dormant for it. Naming the day here rather than opening the gate to `ENTRY_DATE`
          // itself is deliberate: the gate stays on for the CORRECTION that follows, which is the
          // part of this test that is about the product as it stands today.
          timesUnknown: true,
        }),
      )
      const { rows: before } = await ownerPool().query<{ times_unknown: boolean; punch_pair_id: string | null }>(
        'SELECT times_unknown, punch_pair_id FROM attendance_record WHERE id = $1',
        [legacy.id],
      )
      expect(before[0], 'the SUBJECT: a legacy totals-only record (PD-207), with no pair behind it').toEqual({
        times_unknown: true,
        punch_pair_id: null,
      })

      const inAt = ammanInstant(ENTRY_DATE, '07:00')
      const firstOutAt = ammanInstant(ENTRY_DATE, '15:00')
      const firstDuration = expectedDurationSeconds(inAt, firstOutAt)

      const first = await agent.put(`/api/attendance/${legacy.id}`).send({
        kind: 'repair',
        in_at: '07:00',
        out_at: '15:00',
        reason_code_id: reasonCodeId,
        note: NOTE,
        expected_version: legacy.version,
      })
      assertSanity(first, [200])
      expect(first.status, 'D5b: never a 23514 (attendance_record_times_unknown_has_no_times) wearing a 500').toBe(200)
      const firstBody = first.body as WriteResultBody
      expect(firstBody.record?.times_unknown, 'the record now has a clock — and can no longer be legacy').toBe(false)
      const pairId = firstBody.record?.punch_pair_id
      expect(typeof pairId, 'a from-to correction synthesises a real punch_pair (PD-108)').toBe('string')
      expect(firstBody.record?.device_seconds).toEqual({ seconds: firstDuration })
      expect(new Date(firstBody.record?.manual_in_at ?? '').getTime()).toBe(new Date(inAt).getTime())
      expect(new Date(firstBody.record?.manual_out_at ?? '').getTime()).toBe(new Date(firstOutAt).getTime())

      const { rows: pairsAfter } = await ownerPool().query<{ n: string; total: string | null }>(
        `SELECT count(*)::text AS n, sum(duration_seconds)::text AS total
           FROM punch_pair WHERE person_id = $1 AND entry_date = $2::date`,
        [personId, ENTRY_DATE],
      )
      expect(Number(pairsAfter[0]?.n), 'the correction left exactly ONE effective segment on the day').toBe(1)
      expect(Number(pairsAfter[0]?.total)).toBe(firstDuration)
    })

    it('(D5) correcting only the OUT time a second time keeps ONE pair — the same id, summed once', async () => {
      const { contractId, personId } = await seedCoveredContract()
      const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'FALC3F3D5' })
      const { agent } = await app.asStaff()

      // PD-673 R1/D7: the day is created as the SEGMENT it now is. The property under test is
      // the pair UPDATE-in-place and nothing about the totals shape, so the create arm does not
      // have to be the retired one to prove it.
      const created = await agent.post('/api/attendance/manual').send({
        contract_id: contractId,
        entry_date: ENTRY_DATE,
        segments: [{ in_at: '07:00', out_at: '15:00' }],
        reason_code_id: reasonCodeId,
      })
      assertSanity(created, [201])
      const createdBody = created.body as WriteResultBody
      const recordId = createdBody.record?.id ?? ''
      expect(createdBody.record?.times_unknown, 'PD-673 R4: a created day is never times_unknown').toBe(false)
      const pairId = createdBody.record?.punch_pair_id
      expect(typeof pairId, 'a created day has a real punch_pair (PD-108)').toBe('string')

      const inAt = ammanInstant(ENTRY_DATE, '07:00')
      const secondOutAt = ammanInstant(ENTRY_DATE, '16:00')
      const secondDuration = expectedDurationSeconds(inAt, secondOutAt)

      const second = await agent.put(`/api/attendance/${recordId}`).send({
        kind: 'repair',
        in_at: '07:00',
        out_at: '16:00',
        reason_code_id: reasonCodeId,
        note: NOTE,
        expected_version: createdBody.record?.version,
      })
      assertSanity(second, [200])
      expect(second.status, 'D5: never a 23505 on punch_pair_one_manual_per_person_start (0300:370-372)').toBe(200)
      const secondBody = second.body as WriteResultBody
      expect(secondBody.record?.punch_pair_id, 'UPDATE in place — the SAME pair id, not a fresh one').toBe(pairId)
      expect(secondBody.record?.device_seconds).toEqual({ seconds: secondDuration })

      const { rows } = await ownerPool().query<{ n: string; total: string | null; ids: string[] }>(
        `SELECT count(*)::text AS n, sum(duration_seconds)::text AS total, array_agg(id) AS ids
           FROM punch_pair WHERE person_id = $1 AND entry_date = $2::date`,
        [personId, ENTRY_DATE],
      )
      expect(Number(rows[0]?.n), 'exactly ONE punch_pair survives for the (person, entry_date)').toBe(1)
      expect(rows[0]?.ids).toEqual([pairId])
      expect(Number(rows[0]?.total), 'SUM(duration_seconds) is the corrected figure ONCE, never twice').toBe(
        secondDuration,
      )
      const { rows: recordRows } = await ownerPool().query<{ times_unknown: boolean; device_seconds: number }>(
        'SELECT times_unknown, device_seconds FROM attendance_record WHERE id = $1',
        [recordId],
      )
      expect(recordRows[0]).toEqual({ times_unknown: false, device_seconds: secondDuration })
    })

    it('the retired totals create is refused, so no new times_unknown row can exist to be corrected (PD-673 R1/R4)', async () => {
      const { contractId } = await seedCoveredContract()
      const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'FALC3F3LEGACY' })
      const { agent } = await app.asStaff()

      const created = await agent.post('/api/attendance/manual').send({
        contract_id: contractId,
        entry_date: ENTRY_DATE,
        seconds: { seconds: EXACT_SHIFT_SECONDS },
        reason_code_id: reasonCodeId,
      })
      assertSanity(created, [422])
      expect(created.status, 'the arm is not a request any more').toBe(422)
      expect((created.body as WriteResultBody).code).toBe('ValidationFailed')
      const { rows } = await ownerPool().query<{ n: string }>(
        'SELECT count(*)::text AS n FROM attendance_record WHERE employment_contract_id = $1 AND entry_date = $2::date',
        [contractId, ENTRY_DATE],
      )
      expect(rows[0]?.n, 'and the day is left blank — a 422 that wrote a totals row would be the old behaviour in new clothes').toBe('0')
    })
  })

  describe('F4 — accept-out-of-roster is a positive decision about a specific condition (PD-252)', () => {
    it('(a) a roster-covered record → 409 NotOutOfRoster, and neither acceptance column is written', async () => {
      const { contractId, departmentId } = await seedCoveredContract()
      const record = await seedAttendanceRecordFixture({
        employmentContractId: contractId,
        departmentId,
        entryDate: ENTRY_DATE,
        deviceSeconds: EXACT_SHIFT_SECONDS,
        segmentSeconds: EXACT_SHIFT_SECONDS,
      })
      expect(record.outOfRoster, 'the negative control needs an IN-roster record').toBe(false)
      const { agent } = await app.asStaff()

      const response = await agent
        .post(`/api/attendance/${record.id}/accept-out-of-roster`)
        .send({ reason_code_id: null, note: null })
      assertSanity(response, [409])
      expect(response.status, 'PD-252: never 0301:116-117\'s 23514 wearing a 500').toBe(409)
      const envelope = response.body as ErrorEnvelope
      assertEnvelopeShape(envelope)
      expect(envelope.code).toBe('NotOutOfRoster')
      expect(envelope.details).toEqual({ attendance_record_id: record.id, out_of_roster: false })
      expect(await readAcceptance(record.id)).toEqual({ by: null, at: null })
    })

    it('(b) a re-accept by the SAME actor is a 200 no-op: both columns byte-identical; (c) a DIFFERENT actor is 409 naming the standing approver', async () => {
      const { recordId } = await seedRestDayRecord()
      const { agent: approver, userAccountId: approverId } = await app.asStaff()
      const { agent: otherSupervisor } = await app.asStaff()

      const accepted = await approver
        .post(`/api/attendance/${recordId}/accept-out-of-roster`)
        .send({ reason_code_id: null, note: null })
      assertSanity(accepted, [200])
      const acceptedBody = accepted.body as WriteResultBody
      expect(acceptedBody.record?.out_of_roster_accepted_by, 'the positive decision names the session\'s actor').toBe(
        approverId,
      )
      const standing = await readAcceptance(recordId)
      expect(standing.by).toBe(approverId)
      expect(standing.at, 'accepted_at is set by the route').not.toBeNull()

      // (b) the same actor replays — no UPDATE, so `out_of_roster_accepted_at` cannot move.
      const replay = await approver
        .post(`/api/attendance/${recordId}/accept-out-of-roster`)
        .send({ reason_code_id: null, note: null })
      assertSanity(replay, [200])
      expect(replay.status, 'PD-252: idempotent for the actor who decided').toBe(200)
      expect((replay.body as WriteResultBody).record?.out_of_roster_accepted_by).toBe(approverId)
      expect(await readAcceptance(recordId), 'byte-identical: neither column moved on the replay').toEqual(standing)

      // (c) a different supervisor — "there is deliberately no un-accept" (record.ts).
      const overwrite = await otherSupervisor
        .post(`/api/attendance/${recordId}/accept-out-of-roster`)
        .send({ reason_code_id: null, note: null })
      assertSanity(overwrite, [409])
      const envelope = overwrite.body as ErrorEnvelope
      assertEnvelopeShape(envelope)
      expect(envelope.code).toBe('NotOutOfRoster')
      expect(envelope.details).toEqual({
        attendance_record_id: recordId,
        out_of_roster: true,
        out_of_roster_accepted_by: approverId,
      })
      expect(await readAcceptance(recordId), 'the standing approver survives a second supervisor').toEqual(standing)
    })
  })

  describe('F5 — a catalogue reason that requires a note is enforced by the adjustment writer', () => {
    it('rejects a trimmed-blank note with the approval service 422 shape and writes no adjustment', async () => {
      await activateRules('nearest_half')
      const { contractId, departmentId } = await seedCoveredContract()
      const record = await seedAttendanceRecordFixture({
        employmentContractId: contractId,
        departmentId,
        entryDate: ENTRY_DATE,
        deviceSeconds: EXACT_SHIFT_SECONDS,
        segmentSeconds: EXACT_SHIFT_SECONDS,
      })
      const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'FALC3REQNOTE', requiresNote: true })
      const { agent } = await app.asStaff()

      // PD-673 R8: the adjustment writer is now reached through the from-to arm, and the
      // subject here is the WRITER's note rule, not which arm carried the hours — so the
      // request re-times the day and still must be refused before a row is written.
      const response = await agent.put(`/api/attendance/${record.id}`).send({
        kind: 'repair',
        in_at: '07:00',
        out_at: '15:00',
        reason_code_id: reasonCodeId,
        note: '   ',
        expected_version: record.version,
      })
      assertSanity(response, [422])
      const envelope = response.body as ErrorEnvelope
      assertEnvelopeShape(envelope)
      expect(envelope.code).toBe('ReasonRequired')
      expect(envelope.message_ar).toBe('هذا السبب يتطلب كتابة توضيح')
      expect(envelope.details).toEqual({
        field_errors: [{
          path: ['note'],
          message_ar: 'هذا السبب يتطلب كتابة توضيح',
          message_en: 'this reason code requires a non-blank note',
        }],
      })
      const { rows } = await ownerPool().query<{ count: string }>(
        'SELECT count(*)::text AS count FROM attendance_adjustment WHERE attendance_record_id = $1',
        [record.id],
      )
      expect(rows[0]?.count).toBe('0')
    })
  })
})
