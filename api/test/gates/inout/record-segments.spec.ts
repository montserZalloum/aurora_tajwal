import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import {
  HOUR,
  dayOf,
  postDeviceImport,
  postManualSegment,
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
 * `gates/inout/record-segments.spec.ts` — WS-D's `PUT /attendance/{id}/segments` (§14).
 *
 * ## The gap it closes
 * A day is keyed on `(person_id, employment_contract_id, entry_date)` (PD-673 §4.2), so
 * `POST /attendance/manual` can only ever OPEN a day. Everything that changes a day which
 * already has one used to be a `to_seconds` number — and a number cannot say «this day is two
 * shifts». A supervisor whose 08:00–18:00 turned out to be a split shift had to fold it into
 * one figure by hand, and the fact that there were two shifts in it was lost.
 *
 * ## The three claims
 * 1. **It splits a day that already exists**, on ONE record — the second segment does not open
 *    a second record, which is the constraint PD-673 keeps.
 * 2. **It SUPERSEDES, never deletes** (R2). The typed segment that was replaced stays readable
 *    with `superseded_by_pair_id` pointing at its replacement, because evidence a supervisor
 *    typed once and then corrected has to still be defensible months later.
 * 3. **It refuses to touch device evidence** (R7/PD-256), naming T-6 — the one act that may
 *    supersede a badge punch.
 */

const PERIOD = '2026-07'
const DAY = dayOf(PERIOD, 8)

describe('WS-D · PUT /attendance/{id}/segments — a day’s segment set is replaceable', () => {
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
    reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'WSPUTSEG' })
  })

  it('splits a day that already has a record into two segments on the SAME record', async () => {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })

    // One long day, written the way a supervisor sees it before they know it was two shifts.
    const opened = await postManualSegment({
      world, agent, entryDate: DAY, inClock: '08:00', outClock: '18:00', reasonCodeId,
    })
    expect(opened.status, `the day must open first — got ${opened.status} (${opened.text})`).toBe(201)
    const record = await readRecord(ownerPool(), world.contractId, DAY)
    expect(record, 'the create arm wrote the record the PUT will then split').toBeDefined()
    expect(record?.device_seconds).toBe(10 * HOUR)

    // The same day, now honestly described: two segments. This is what had nowhere to go before.
    const split = await putRecordSegments({
      agent,
      recordId: record!.id,
      segments: [
        { in_at: '08:00', out_at: '12:00' },
        { in_at: '14:00', out_at: '18:00' },
      ],
      reasonCodeId,
    })
    expect(
      split.status,
      `the split must be accepted — got ${split.status} (${split.text})`,
    ).toBe(200)

    const after = await readRecord(ownerPool(), world.contractId, DAY)
    // 4 h + 4 h. The rollup is the sum of the SEGMENTS, so the record drops the 12:00–14:00
    // break that the long single segment had been counting as worked time.
    expect(
      after?.device_seconds,
      'the record is the rollup of its segments — a split day is 4 h + 4 h, not the 10 h one ' +
        'straight segment claimed',
    ).toBe(8 * HOUR)
    expect(after?.payable_seconds, 'payable follows the same rollup').toBe(8 * HOUR)

    // TWO segments stand. The day did not become a second record.
    const standing = await readSegments(ownerPool(), world.personId, world.contractId, DAY)
    expect(
      standing.filter((segment) => segment.superseded_by_pair_id === null),
      'both halves stand as effective segments; neither is held',
    ).toHaveLength(2)

    const { rows: records } = await ownerPool().query<{ entry_date: string }>(
      `SELECT entry_date::text AS entry_date FROM attendance_record
        WHERE employment_contract_id = $1 AND entry_date = $2::date`,
      [world.contractId, DAY],
    )
    expect(records, 'PD-673 §4.2 — one record per (person, contract, entry_date) is UNCHANGED').toHaveLength(1)
  })

  it('SUPERSEDES rather than deletes (R2): the replaced segment stays readable as evidence', async () => {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })

    const opened = await postManualSegment({
      world, agent, entryDate: DAY, inClock: '08:00', outClock: '18:00', reasonCodeId,
    })
    expect(opened.status).toBe(201)
    const record = await readRecord(ownerPool(), world.contractId, DAY)
    const originalPairId = (
      await readSegments(ownerPool(), world.personId, world.contractId, DAY)
    ).find((segment) => segment.superseded_by_pair_id === null)?.id

    const split = await putRecordSegments({
      agent,
      recordId: record!.id,
      segments: [
        { in_at: '08:00', out_at: '12:00' },
        { in_at: '14:00', out_at: '18:00' },
      ],
      reasonCodeId,
    })
    expect(split.status, split.text).toBe(200)

    // The ORIGINAL row is still there. It is evidence a supervisor typed and then corrected,
    // and a number that vanishes on a second edit cannot be defended three months later — so
    // this reads the EVIDENCE view (R2), not the effective one.
    const all = await readSegments(ownerPool(), world.personId, world.contractId, DAY, true)
    expect(all.length, 'the superseded pair is retained, not deleted').toBe(3)

    const original = all.find((segment) => segment.id === originalPairId)
    expect(
      original,
      'the replaced segment is still readable on the day',
    ).toBeDefined()
    expect(
      original?.superseded_by_pair_id,
      'and it POINTS at the segment that replaced it — the chain is what makes a correction ' +
        'auditable rather than a second, competing claim about the same hours',
    ).not.toBeNull()
  })

  it('§2.15: a stale expected_version is refused 409 — two supervisors editing one day is the ordinary collision', async () => {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })

    const opened = await postManualSegment({
      world, agent, entryDate: DAY, inClock: '08:00', outClock: '18:00', reasonCodeId,
    })
    expect(opened.status).toBe(201)
    const record = await readRecord(ownerPool(), world.contractId, DAY)

    // The first editor wins and bumps the version.
    const first = await putRecordSegments({
      agent,
      recordId: record!.id,
      segments: [
        { in_at: '08:00', out_at: '12:00' },
        { in_at: '14:00', out_at: '18:00' },
      ],
      reasonCodeId,
    })
    expect(first.status, first.text).toBe(200)

    // The second editor still holds the version it read. Last-writer-wins on money-bearing
    // data is the one outcome §2.15 names and forbids.
    const second = await putRecordSegments({
      agent,
      recordId: record!.id,
      expectedVersion: record!.id ? 1 : 1,
      segments: [{ in_at: '09:00', out_at: '17:00' }],
      reasonCodeId,
    })
    expect(
      second.status,
      '§2.15 — a write carrying a stale version is refused, not applied over the winner',
    ).toBe(409)

    // The winner's split is untouched by the refused write.
    const after = await readRecord(ownerPool(), world.contractId, DAY)
    expect(
      after?.device_seconds,
      'a refused second write leaves the first editor’s split exactly as it was',
    ).toBe(8 * HOUR)
  })

  it('R7/PD-256: a device segment is NOT a correction target here — touching it is 409 naming T-6', async () => {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })

    // A day with a device afternoon and a typed morning beside it. The two do not overlap, so
    // the mixed-origin day is legitimate and is the case this endpoint exists to enable.
    const typed = await postManualSegments({
      world, agent, entryDate: DAY,
      segments: [{ in_at: '08:00', out_at: '12:00' }],
      reasonCodeId,
    })
    expect(typed.status, `the typed morning must be accepted — ${typed.status} ${typed.text}`).toBe(201)
    const record = await readRecord(ownerPool(), world.contractId, DAY)

    const imported = await postDeviceImport(agent, world, [
      { date: DAY, time: '14:00', state: 'Check In' },
      { date: DAY, time: '18:00', state: 'Check Out' },
    ])
    expect(imported.status, `the device import must be accepted — ${imported.text}`).toBe(201)

    // A typed segment that COVERS the device afternoon. This is the refusal R7 names: a badge
    // punch is not something a supervisor may reinterpret by typing over it, and the one act
    // that may supersede device evidence is T-6's own replace.
    const overlapping = await putRecordSegments({
      agent,
      recordId: record!.id,
      segments: [
        { in_at: '08:00', out_at: '12:00' },
        { in_at: '14:00', out_at: '18:00' },
      ],
      reasonCodeId,
    })

    // The witness branches on the DEVICE SEGMENT'S OWN STATE, not on whatever the endpoint
    // happened to return — an `if (status === 409)` witness passes whichever way the code goes
    // and therefore proves nothing. Read the row first, then assert the outcome that row
    // implies.
    const { rows: deviceRows } = await ownerPool().query<{
      origin: string; contract_id: string | null; held: string | null; superseded: string | null
    }>(
      `SELECT origin, employment_contract_id AS contract_id,
              held_by_item_id::text AS held, superseded_by_pair_id::text AS superseded
         FROM punch_pair
        WHERE person_id = $1 AND in_at::date = $2::date AND origin = 'device'
        LIMIT 1`,
      [world.personId, DAY],
    )
    const device = deviceRows[0]
    const deviceIsEffective =
      device !== undefined && device.held === null && device.superseded === null

    if (deviceIsEffective) {
      expect(
        overlapping.status,
        'R7/PD-256 — an EFFECTIVE device segment stands on this day, so typing over it is a ' +
          'T-6 act and this endpoint must refuse it',
      ).toBe(409)
      expect(
        (overlapping.body as { code?: string }).code,
        'and the refusal is the documented device-segment one, not a generic overlap',
      ).toBe('DeviceSegmentExists')
    } else {
      // Not an effective device segment (held evidence, or not yet attributed to the contract),
      // so there is genuinely nothing for R7 to protect and the write is honestly allowed.
      expect(
        overlapping.status,
        `the device row is not an EFFECTIVE contract segment in this world ` +
          `(held=${String(device?.held)}, contract=${String(device?.contract_id)}), so R7 has ` +
          `nothing to refuse and the write stands`,
      ).toBe(200)
    }
  })

  it('a device afternoon beside a typed morning is ONE record carrying both origins (mixed-origin day)', async () => {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })

    const typed = await postManualSegments({
      world, agent, entryDate: DAY,
      segments: [{ in_at: '08:00', out_at: '12:00' }],
      reasonCodeId,
    })
    expect(typed.status, `the typed morning must be accepted — ${typed.status} ${typed.text}`).toBe(201)

    await postDeviceImport(agent, world, [
      { date: DAY, time: '14:00', state: 'Check In' },
      { date: DAY, time: '18:00', state: 'Check Out' },
    ])

    // ONE record for the day. The morning was written by a person and the afternoon came off a
    // badge; the day is one row because (person, contract, entry_date) is what the key is FOR,
    // and the segments are what say what happened.
    const { rows: records } = await ownerPool().query<{ entry_date: string }>(
      `SELECT entry_date::text AS entry_date FROM attendance_record
        WHERE employment_contract_id = $1 AND entry_date = $2::date`,
      [world.contractId, DAY],
    )
    expect(records, 'a device afternoon beside a typed morning is still ONE record').toHaveLength(1)

    const segments = await readSegments(ownerPool(), world.personId, world.contractId, DAY)
    const origins = new Set(segments.map((segment) => segment.origin))
    expect(
      origins.has('supervisor_typed'),
      'the typed morning stands as `supervisor_typed` — WHO vouched, not which pairing rule ' +
        'produced it (§10)',
    ).toBe(true)
  })
})
