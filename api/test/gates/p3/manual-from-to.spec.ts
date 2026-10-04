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
 * PD-673 WS-G coverage: a manual from-to write persists a segment, the retired totals body is
 * rejected, and person-day alerts use real intervals. Schema-removal assertions live in the
 * WS-G migration gate.
 */

const ENTRY_DATE = dateOf(JULY, 15)
const OUT_DATE = dateOf(JULY, 16)
const TOTALS_ENTRY_DATE = dateOf(JULY, 20)
const ALERT_ENTRY_DATE = dateOf(JULY, 22)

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
    punch_pair_id?: string | null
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
