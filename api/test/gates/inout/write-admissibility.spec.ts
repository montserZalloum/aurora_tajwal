import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import {
  postDeviceImport,
  postManualSegment,
  readSegments,
  seedAttendanceRuleLayer,
  seedInoutWorld,
  type InoutWorld,
} from '../../fixtures/inout/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * `gates/inout/write-admissibility.spec.ts` — WS-C4b: write admissibility, mixed-origin
 * relaxation, the 24 h rules, and the acceptance stamps.
 *
 * ## What these witnesses are for
 *
 * **R7 / PD-256 amended — a from-to no longer supersedes device evidence.** A typed or accepted
 * segment that overlaps an EFFECTIVE DEVICE segment is refused 409 with «استخدم T-6», because
 * superseding device evidence is a T-6 act and only that act. The refusal is a DIFFERENT code
 * from the generic overlap on purpose: the repair screen has to know that «fix it in T-1» is
 * not an option, or a supervisor will keep trying. The device pair must also survive a refused
 * write completely untouched — a refusal that had already superseded something would be worse
 * than no refusal at all. (The from-to-over-a-device-day case itself is asserted at
 * `gates/p3/manual-write-rules.spec.ts`, where the day grain is already set up.)
 *
 * **§15.5 — mixed-origin days are LEGAL.** A typed morning beside a device afternoon is the
 * ordinary «the device failed for two hours» story, and both write paths used to refuse the
 * whole DAY because the other origin was present. The rule is now the non-overlap one, decided
 * from the person's own effective segments, so a non-overlapping pair of origins is accepted
 * and an OVERLAPPING one still is refused.
 *
 * **D2 — every typed or accepted write carries its acceptance audit.** `accepted_by` and
 * `accepted_at` answer «WHO pressed it and WHEN»; `suggested_in_at`/`suggested_out_at` answer
 * «WHAT the roster proposed». 1150's `punch_pair_acceptance_is_recorded` will demand the first
 * pair from the cut-over day on, so every writer sets it NOW rather than at the cut-over.
 */
describe('WS-C4b attendance write admissibility', () => {
  let app: TestApp | null = null
  const PERIOD = '2026-08'
  const DAY = '2026-08-12'
  let reasonCodeId: string

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  beforeEach(async () => {
    await seedAttendanceRuleLayer()
    reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'WSC4B' })
  })

  it('refuses a typed segment that overlaps an effective DEVICE segment, naming T-6, and leaves the device pair intact', async () => {
    const world: InoutWorld = await seedInoutWorld({ period: PERIOD })
    const { agent } = await app!.asStaff()
    // A device day, 08:00 → 18:00.
    const imported = await postDeviceImport(agent, world, [
      { date: DAY, time: '08:00', state: 'Check In' },
      { date: DAY, time: '18:00', state: 'Check Out' },
    ])
    expect(imported.status, imported.text).toBe(201)

    const before = await readSegments(ownerPool(), world.personId, world.contractId, DAY)
    const devicePair = before.find((s) => s.origin === 'device' || s.origin === 'device_repaired')
    expect(devicePair, 'the import must have produced a device segment to collide with').toBeTruthy()

    // A typed segment OVERLAPPING it: the R7 refusal.
    const refused = await postManualSegment({ world, agent, entryDate: DAY, inClock: '09:00', outClock: '12:00', reasonCodeId })
    expect(refused.status, refused.text).toBe(409)
    expect((refused.body.error?.code) ?? (refused.body as unknown as { code?: string }).code)
      .toBe('DeviceSegmentExists')

    // The device pair is exactly as it was: same clocks, still effective, nothing minted.
    const after = await readSegments(ownerPool(), world.personId, world.contractId, DAY)
    const stillThere = after.find((s) => s.id === devicePair?.id)
    expect(stillThere).toBeTruthy()
    expect(stillThere?.superseded_by_pair_id).toBeNull()
    expect(stillThere?.in_at).toBe(devicePair?.in_at)
    expect(stillThere?.out_at).toBe(devicePair?.out_at)
    expect(after.filter((s) => s.superseded_by_pair_id === null && s.held_by_item_id === null)).toHaveLength(1)
  })

  it('refuses a second create on a contract-day the device already recorded, without touching the device pair', async () => {
    const world: InoutWorld = await seedInoutWorld({ period: PERIOD })
    const { agent } = await app!.asStaff()
    // The device only saw the afternoon: 14:00 → 18:00.
    const imported = await postDeviceImport(agent, world, [
      { date: DAY, time: '14:00', state: 'Check In' },
      { date: DAY, time: '18:00', state: 'Check Out' },
    ])
    expect(imported.status, imported.text).toBe(201)
    const device = await readSegments(ownerPool(), world.personId, world.contractId, DAY)
    expect(device.some((s) => s.origin === 'device' || s.origin === 'device_repaired')).toBe(true)

    // A typed morning on the same CONTRACT-DAY. §15.5 relaxes the ORIGIN rule here — this is
    // no longer «a day that has the other origin» but the narrower structural fact that
    // `attendance_record` is keyed one row per (contract, entry_date), and the device day
    // already owns that key. A mixed-origin day needs the segment-SET endpoint (a record that
    // can hold two segments), which is WS-C/WS-D's split-shift work, not this create path.
    // `gates/inout/split-shift.spec.ts` is the witness for that, and it is still `it.fails`.
    const typed = await postManualSegment({ world, agent, entryDate: DAY, inClock: '08:00', outClock: '12:00', reasonCodeId })
    expect(typed.status, typed.text).toBe(409)
    expect((typed.body as unknown as { code?: string }).code).toBe('AttendanceRecordExists')

    // Whatever the refusal was, it moved nothing: the device segment is untouched.
    const after = await readSegments(ownerPool(), world.personId, world.contractId, DAY)
    expect(after.filter((s) => s.superseded_by_pair_id === null && s.held_by_item_id === null)).toHaveLength(1)
    expect(after[0]?.origin).toMatch(/^device/)
  })

  it('a from-to repair cannot replace an explicitly linked device segment behind the R7 gate', async () => {
    const world = await seedInoutWorld({ period: PERIOD })
    const { agent } = await app!.asStaff()
    const imported = await postDeviceImport(agent, world, [
      { date: DAY, time: '09:00', state: 'Check In' },
      { date: DAY, time: '13:00', state: 'Check Out' },
    ])
    expect(imported.status, imported.text).toBe(201)
    const beforeSegments = await readSegments(ownerPool(), world.personId, world.contractId, DAY)
    const devicePair = beforeSegments.find((segment) => segment.origin === 'device')
    expect(devicePair).toBeDefined()
    const record = await ownerPool().query<{ id: string; version: number; source_flag: string }>(
      `SELECT id, version, source_flag FROM attendance_record
        WHERE employment_contract_id = $1 AND entry_date = $2::date`, [world.contractId, DAY],
    )
    expect(record.rows[0]?.source_flag).toBe('آلي')
    // Device imports normally leave this pointer NULL. Link the pair here to exercise the
    // otherwise-reachable `applyOfflineAdjustment` new-pair branch: if that branch runs, it
    // would relabel the device evidence as supervisor-typed and change the source badge.
    await ownerPool().query('UPDATE attendance_record SET punch_pair_id = $2 WHERE id = $1', [
      record.rows[0]!.id, devicePair!.id,
    ])
    const linkedVersion = await ownerPool().query<{ version: number }>(
      'SELECT version FROM attendance_record WHERE id = $1', [record.rows[0]!.id],
    )

    const corrected = await agent.put(`/api/attendance/${record.rows[0]!.id}`).send({
      kind: 'repair', in_at: '10:00', out_at: '14:00', reason_code_id: reasonCodeId,
      note: 'تصحيح وقت البصمة من T-1', expected_version: linkedVersion.rows[0]!.version,
    })
    expect(corrected.status, corrected.text).toBe(409)
    expect((corrected.body as { code?: string }).code).toBe('DeviceSegmentExists')
    const afterSegments = await readSegments(ownerPool(), world.personId, world.contractId, DAY)
    expect(afterSegments.filter((segment) => segment.superseded_by_pair_id === null && segment.held_by_item_id === null)
      .map((segment) => segment.origin)).toEqual(['device'])
    const afterRecord = await ownerPool().query<{ device_seconds: number; source_flag: string }>(
      'SELECT device_seconds, source_flag FROM attendance_record WHERE id = $1', [record.rows[0]!.id],
    )
    expect(afterRecord.rows[0]).toEqual({ device_seconds: 4 * 3600, source_flag: 'آلي' })
    const deviceAfter = await ownerPool().query<{ superseded_by_pair_id: string | null }>(
      'SELECT superseded_by_pair_id FROM punch_pair WHERE id = $1', [devicePair!.id],
    )
    expect(deviceAfter.rows[0]?.superseded_by_pair_id).toBeNull()
  })

  it('stamps accepted_by/accepted_at on a typed write and leaves the proposed clocks NULL', async () => {
    const world: InoutWorld = await seedInoutWorld({ period: PERIOD })
    const { agent, userAccountId } = await app!.asStaff()

    const created = await postManualSegment({
      world, agent, entryDate: DAY, inClock: '08:00', outClock: '17:00', reasonCodeId,
    })
    expect(created.status, created.text).toBe(201)

    const segments = await readSegments(ownerPool(), world.personId, world.contractId, DAY)
    const typed = segments.find((s) => s.origin === 'supervisor_typed')
    expect(typed, 'a from-to write must land a supervisor_typed segment').toBeTruthy()

    const { rows } = await ownerPool().query<{
      accepted_by: string | null
      accepted_at: Date | null
      suggested_in_at: Date | null
      suggested_out_at: Date | null
    }>('SELECT accepted_by, accepted_at, suggested_in_at, suggested_out_at FROM punch_pair WHERE id = $1', [typed?.id])
    // D2: WHO and WHEN. 1150's trigger refuses a typed origin without both.
    expect(rows[0]?.accepted_by).toBe(userAccountId)
    expect(rows[0]?.accepted_at).not.toBeNull()
    // Nothing was ever proposed here, so the roster's proposal stays NULL rather than
    // claiming the typed times came from the roster.
    expect(rows[0]?.suggested_in_at).toBeNull()
    expect(rows[0]?.suggested_out_at).toBeNull()
  })

  it('re-stamps the reused pair in place on a second from-to, keeping it supervisor_typed', async () => {
    const world: InoutWorld = await seedInoutWorld({ period: PERIOD })
    const { agent, userAccountId } = await app!.asStaff()

    const first = await postManualSegment({ world, agent, entryDate: DAY, inClock: '08:00', outClock: '17:00', reasonCodeId })
    expect(first.status, first.text).toBe(201)
    const recordId = first.body.record?.id
    if (!recordId) throw new Error('the first write returned no record id')

    const { rows: before } = await ownerPool().query<{ version: number }>(
      'SELECT version FROM attendance_record WHERE id = $1', [recordId],
    )
    const second = await agent.put(`/api/attendance/${recordId}`).send({
      // PD-673 R8: `kind: 'correction'` is retired for new rows. Re-stamping the times of an
      // existing day is not a correction of what happened — nothing new happened, the record of
      // it is being amended — and R8 makes that `repair`. The from-to arm itself is unchanged,
      // so this test's subject (the pair is re-stamped IN PLACE, keeping its acceptance audit)
      // is untouched by the rename.
      kind: 'repair', in_at: '08:30', out_at: '17:30', reason_code_id: reasonCodeId,
      note: null, override_id: null, expected_version: before[0]?.version,
    })
    expect(second.status, second.text).toBe(200)

    // The standing MANUAL pair is UPDATED IN PLACE (no orphan, no second row), and the update
    // carries the same acceptance audit the insert did.
    const segments = await readSegments(ownerPool(), world.personId, world.contractId, DAY)
    const typed = segments.filter((s) => s.origin === 'supervisor_typed')
    expect(typed).toHaveLength(1)
    expect(typed[0]?.in_at).toContain('05:30') // 08:30 Amman

    const { rows } = await ownerPool().query<{ accepted_by: string | null; accepted_at: Date | null; suggested_in_at: Date | null }>(
      'SELECT accepted_by, accepted_at, suggested_in_at FROM punch_pair WHERE id = $1', [typed[0]?.id],
    )
    expect(rows[0]?.accepted_by).toBe(userAccountId)
    expect(rows[0]?.accepted_at).not.toBeNull()
    expect(rows[0]?.suggested_in_at).toBeNull()
  })

  // §16's 24-hour-shift case is NOT witnessed here. `seedRosterCoverFixture` accepts only 8,
  // 12 and 16 hours (`test/fixtures/p2/index.ts:811-813`) and refuses to write a pattern day
  // under a shift type whose nominal seconds do not match, so a 24-hour window can only come
  // from an APPROVED `roster_coverage_exception` — a fixture this lane does not build. The
  // behaviour itself (over_20h_span and over_16h_person_day suppressed on a 24 h window) is
  // implemented in `hasFullDayWindowFor` (`segments/entry-date.ts`); the coverage belongs
  // beside the existing roster-coverage-exception specs, which already have the fixture.
})
