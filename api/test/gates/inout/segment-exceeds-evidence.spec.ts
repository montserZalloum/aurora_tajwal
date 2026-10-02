import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { DOMAIN_ERROR_CODES } from '@tajwal/contracts'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import {
  HOUR,
  dayOf,
  postDeviceImport,
  postManualSegments,
  putRecordSegments,
  readRecord,
  readSegments,
  seedAttendanceRuleLayer,
  seedInoutWorld,
} from '../../fixtures/inout/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * `gates/inout/segment-exceeds-evidence.spec.ts` — WS-E5 (b): R8's `SegmentExceedsEvidence`
 * on `PUT /attendance/{id}/segments`.
 *
 * ## THE SHAPE, AND WHY IT IS THIS SHAPE
 * `segment-write.service.ts` runs two refusals in a fixed order and the order is the substance:
 *
 *  1. `DeviceSegmentExists` (409) — a typed segment that OVERLAPS device evidence. R7/PD-256: a
 *     device segment is not a correction target here, and superseding one is the T-6 act.
 *  2. `SegmentExceedsEvidence` (422) — a typed set that LENGTHENS the day past the device seconds
 *     standing (BR-16, R8). The extra hours are a discretion, not a correction.
 *
 * Number 1 masks number 2 for any typed set that touches its own evidence, so the refusal R8
 * describes can only be witnessed on a typed set that does NOT overlap the device segment — which
 * is exactly what this file builds: an effective DEVICE afternoon 14:00→18:00 and a typed morning
 * that grows from 08:00→12:00 to 08:00→13:00, past the 4 h of evidence standing without touching
 * a minute of it. A witness that lengthened a segment ACROSS the device window would be measuring
 * refusal 1, and would pass even if refusal 2 had been deleted.
 */

const PERIOD = '2026-07'
const ENTRY_DATE = dayOf(PERIOD, 8)

describe('WS-E5 (b) · R8 — typing a day LONGER than its evidence is refused, not paid', () => {
  let app: TestApp
  let reasonCodeId: string

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  beforeEach(async () => {
    await seedAttendanceRuleLayer()
    reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'WSE5B' })
  })

  /**
   * A device afternoon that stands as EVIDENCE, plus a typed morning that does not touch it. Both
   * origins coexist on one contract-day (WS-C2), which is what makes the day mixed and what puts a
   * device segment in the arithmetic at all.
   */
  async function dayWithDeviceEvidence(): Promise<{
    world: Awaited<ReturnType<typeof seedInoutWorld>>
    recordId: string
  }> {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })

    // The TYPED half first: 08:00→12:00, which ends two hours before the device segment starts, so
    // the two never overlap and both stay effective. Typed-first is the only order that works —
    // the device import CREATES the day's `attendance_record`, and a typed write after it is a 409
    // (`AttendanceRecordExists`), not a second segment.
    const typed = await postManualSegments({
      world,
      agent,
      entryDate: ENTRY_DATE,
      segments: [{ in_at: '08:00', out_at: '12:00' }],
      reasonCodeId,
    })
    expect(typed.status, `the typed morning must be admitted — got ${typed.status} (${typed.text})`).toBe(201)

    // The DEVICE half: 14:00 in, 18:00 out — 4 h of real machine's span standing on this day.
    const imported = await postDeviceImport(agent, world, [
      { date: ENTRY_DATE, time: '14:00', state: 'Check In' },
      { date: ENTRY_DATE, time: '18:00', state: 'Check Out' },
    ])
    expect(imported.status, `the device import must commit — got ${imported.status} (${imported.text})`).toBe(201)

    const record = await readRecord(ownerPool(), world.contractId, ENTRY_DATE)
    expect(record?.id, 'the day must carry a record before its segments can be replaced').toBeTruthy()

    // The precondition the refusal is judged against: device evidence is STANDING, and the typed
    // set does not overlap a minute of it. Without this the 422 could only be `DeviceSegmentExists`.
    const standing = await readSegments(ownerPool(), world.personId, world.contractId, ENTRY_DATE)
    const device = standing.filter((segment) => segment.origin === 'device')
    expect(device, 'the day must carry an effective DEVICE segment for R8 to have a ceiling').toHaveLength(1)
    expect(
      device[0]?.duration_seconds,
      'the evidence standing is 4 h — the number the refusal will name',
    ).toBe(4 * HOUR)

    return { world, recordId: record!.id! }
  }

  it('refuses a typed set lengthened past its own evidence, naming both sides of the arithmetic', async () => {
    const { agent } = await app.asStaff()
    const { world, recordId } = await dayWithDeviceEvidence()

    // One segment, one hour longer: 08:00→13:00 is 5 h against 4 h of device evidence, and 13:00 is
    // still an hour before the device IN at 14:00, so nothing here overlaps.
    const refused = await putRecordSegments({
      agent,
      recordId,
      segments: [{ in_at: '08:00', out_at: '13:00' }],
      reasonCodeId,
      note: 'ساعة إضافية',
    })
    expect(
      refused.status,
      'R8 — typing past the evidence is refused with the 422, not accepted and not a device 409: ' +
        `the typed set overlaps nothing, so the refusal under test is the LENGTH one (${refused.text})`,
    ).toBe(422)

    const envelope = refused.body as { code?: string; details?: Record<string, unknown> }
    expect(
      envelope.code,
      'the refusal must be the contracts\' SegmentExceedsEvidence — the same code the discretions ' +
        'path is told to use instead',
    ).toBe(DOMAIN_ERROR_CODES.SegmentExceedsEvidence)
    expect(
      (envelope.details?.['requested_seconds'] as { seconds?: number } | undefined)?.seconds,
      'the refusal NAMES the requested total, so a supervisor can see by how much they are over',
    ).toBe(5 * HOUR)
    expect(
      (envelope.details?.['evidence_seconds'] as { seconds?: number } | undefined)?.seconds,
      'and the evidence it is measured against, which is what makes the refusal actionable',
    ).toBe(4 * HOUR)
    expect(
      (envelope.details?.['excess_seconds'] as { seconds?: number } | undefined)?.seconds,
      'and the excess itself — the hours that belong on a discretion, not on a correction',
    ).toBe(1 * HOUR)

    // REFUSED MEANS REFUSED. The old typed segment is still the one standing, and the device pair is
    // untouched: a refusal that superseded the set it rejected would make the retry lose the day.
    // The instants are read as `timestamptz` (pg's own Date), because a `::text` cast renders them
    // in the session's zone and a witness that compares a formatted string to a formatted string
    // proves the formatter agreed with itself.
    const standing = await ownerPool().query<{ in_at: Date; out_at: Date; duration_seconds: number }>(
      `SELECT in_at::timestamptz AS in_at, out_at::timestamptz AS out_at, duration_seconds
         FROM punch_pair
        WHERE person_id = $1 AND entry_date = $2::date AND origin = 'supervisor_typed'`,
      [world.personId, ENTRY_DATE],
    )
    expect(standing.rows, 'the typed segment is still standing, once').toHaveLength(1)
    expect(
      standing.rows[0]?.in_at.getTime(),
      'a refused replacement writes nothing — the IN that was standing is still the IN',
    ).toBe(Date.parse(`${ENTRY_DATE}T08:00:00+03:00`))
    expect(
      standing.rows[0]?.out_at.getTime(),
      'and so is the OUT: the 13:00 from the refused request is nowhere on disk',
    ).toBe(Date.parse(`${ENTRY_DATE}T12:00:00+03:00`))
    expect(
      standing.rows[0]?.duration_seconds,
      'the standing typed segment is still the 4 h that was admitted',
    ).toBe(4 * HOUR)

    const after = await readSegments(ownerPool(), world.personId, world.contractId, ENTRY_DATE)
    expect(
      after.filter((segment) => segment.origin === 'device'),
      'device evidence is untouched by a refused typed write',
    ).toHaveLength(1)
    const superseded = await ownerPool().query<{ count: number }>(
      'SELECT count(*)::int AS count FROM punch_pair WHERE person_id = $1 AND superseded_by_pair_id IS NOT NULL',
      [world.personId],
    )
    expect(
      superseded.rows[0]?.count,
      'nothing was superseded by the refusal — the supersede step runs after the refusal',
    ).toBe(0)
  })

  it('a typed set that does NOT lengthen the day is admitted — the refusal is about the excess, not about device evidence', async () => {
    // The guard on the guard: a day that HAS device evidence is still editable, up to the evidence.
    // If this were refused too, R8 would be indistinguishable from «you may not correct a day that
    // a machine also saw», which is the opposite of what R7 says a device segment is for.
    const { agent } = await app.asStaff()
    const { world, recordId } = await dayWithDeviceEvidence()

    const accepted = await putRecordSegments({
      agent,
      recordId,
      segments: [{ in_at: '08:00', out_at: '12:00' }],
      reasonCodeId,
      note: 'تصحيح clocks',
    })
    expect(
      accepted.status,
      `a typed set of 4 h against 4 h of evidence must be admitted — got ${accepted.status} (${accepted.text})`,
    ).toBe(200)

    const after = await readSegments(ownerPool(), world.personId, world.contractId, ENTRY_DATE)
    expect(
      after.filter((segment) => segment.origin === 'supervisor_typed'),
      'exactly one typed segment is effective after the replacement',
    ).toHaveLength(1)
    expect(
      after.filter((segment) => segment.origin === 'device'),
      'and the device afternoon is still there — a typed replacement never touches device evidence',
    ).toHaveLength(1)
  })
})
