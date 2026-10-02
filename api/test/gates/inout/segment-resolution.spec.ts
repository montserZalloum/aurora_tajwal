import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import {
  HOUR,
  dayOf,
  postDeviceImport,
  postManualSegment,
  queueItemsForPerson,
  readRecord,
  readSegments,
  seedAttendanceRuleLayer,
  seedInoutWorld,
} from '../../fixtures/inout/index.js'
import { ownerPool } from '../../setup.js'
import { createOverrideService } from '../../../src/kernel/audit/index.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * `gates/inout/segment-resolution.spec.ts` — PD-673 WS-C4a: the three audited acts, the
 * T-6 replace-pair, and R8's adjustments.
 *
 * WHAT IS PROVED HERE, and would not be by re-asserting `segment-arrival.spec.ts`:
 *
 *  1. `adopt_device` makes the DEVICE evidence effective and SUPERSEDES the approved side —
 *     never deletes it (R2) — and re-derives the day's numbers from the Σ that is left.
 *  2. `keep_approved` changes NOTHING and leaves the held pair VISIBLE (R7: evidence stays
 *     readable), which is the row that would rot if the act quietly adopted the device.
 *  3. `edited` supersedes BOTH sides, and R8 refuses a replacement that LENGTHENS the day
 *     past the device span — the refusal naming the spans, so it is actionable.
 *  4. The T-6 replace keeps ≥1 real punch as `device_repaired` and demands a note when it
 *     keeps none (`supervisor_typed`), because that origin is a person vouching (§14 rev 5).
 *  5. R8's adjustments: the ceiling is measured above the EFFECTIVE SEGMENT SECONDS on EVERY
 *     origin (this is what supersedes PD-615), an open `segment_conflict` refuses the post
 *     (409), and a resolution that would push an approved discretion over the ceiling is
 *     refused naming the adjustment.
 *
 * EVERY WITNESS BUILDS ITS CONFLICT THROUGH THE REAL INGESTION PATH — a device CSV import
 * meeting a typed segment — because §17 calls cross-file pairing «inferred rather than
 * observed» and a hand-written `punch_pair` row would prove nothing about the hold. The
 * arrival matrix itself is `segment-arrival.spec.ts`'s; what follows is what happens AFTER
 * the item exists.
 */

const PERIOD = '2026-07'
const ENTRY_DATE = dayOf(PERIOD, 8)

type StaffAgent = Awaited<ReturnType<TestApp['asStaff']>>['agent']

/** `POST /api/punches/conflicts/{item_id}/resolve` (§15.3) — one call per witness. */
function resolveConflict(agent: StaffAgent, itemId: string, body: Record<string, unknown>) {
  return agent.post(`/api/punches/conflicts/${itemId}/resolve`).send(body)
}

describe('PD-673 WS-C4a · conflict resolution, the T-6 replace, and R8 adjustments', () => {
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
    reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'WSC4A' })
  })

  /** Typed 08:00→12:00 then a genuinely overlapping device 09:00→13:00: one open conflict. */
  async function conflictedWorld(agent: Awaited<ReturnType<TestApp['asStaff']>>['agent']) {
    const world = await seedInoutWorld({ period: PERIOD })
    const typed = await postManualSegment({
      world, agent, entryDate: ENTRY_DATE, inClock: '08:00', outClock: '12:00', reasonCodeId,
    })
    expect(typed.status, `the typed segment must exist first — got ${typed.status} (${typed.text})`).toBe(201)
    const imported = await postDeviceImport(agent, world, [
      { date: ENTRY_DATE, time: '09:00', state: 'Check In' },
      { date: ENTRY_DATE, time: '13:00', state: 'Check Out' },
    ])
    expect(imported.status, `the device import must be accepted — got ${imported.status} (${imported.text})`).toBe(201)
    const items = await queueItemsForPerson(ownerPool(), world.personId)
    const conflict = items.find((item) => item.kind === 'segment_conflict')
    expect(conflict, 'R7/L-1 — the overlap opens a review item').toBeDefined()
    return { world, item: conflict!, typed }
  }

  // ───────────────────────────────────────────────────── adopt_device (§15.3)

  it('adopt_device makes the device pair effective, SUPERSEDES the approved side, and re-derives the day', async () => {
    const { agent } = await app.asStaff()
    const { world, item } = await conflictedWorld(agent)

    const response = await resolveConflict(agent, item.id, {
      resolution: 'adopt_device', reason_code_id: reasonCodeId, note: 'البصمة هي الأدق',
    })
    expect(response.status, `adopt_device must succeed — got ${response.status} (${response.text})`).toBe(200)
    const body = response.body as {
      resolution: string
      hour_delta_seconds: number
      record: { id: string; device_seconds: number; source_flag: string }
      segment: { punch_pair_id: string; origin: string }
    }

    // 09:00→13:00 is 4 h where the day was 4 h (08:00→12:00), so the DELTA is zero and only
    // the SURVIVOR differs. Asserting the delta alone would pass for a no-op.
    const segments = await readSegments(ownerPool(), world.personId, world.contractId, ENTRY_DATE)
    expect(
      segments.map((segment) => segment.origin),
      'the DEVICE pair is the one that stays effective, and the approved side is superseded, not deleted',
    ).toEqual(['device'])
    expect(segments[0]?.held_by_item_id, 'the hold is CLEARED — this pair is now attendance').toBeNull()
    expect(body.segment.origin, 'R1 — adopting the device does not relabel it, it vouches as آلي').toBe('device')
    expect(body.record.source_flag, 'R3 — source_flag is re-derived from the segments, so it is آلي').toBe('آلي')
    expect(body.record.device_seconds, 'device_seconds is the Σ of the segments that are left').toBe(4 * HOUR)
    expect(body.hour_delta_seconds, '09:00→13:00 against 08:00→12:00 is the same length').toBe(0)

    // The superseded side is STILL THERE — R2's «never delete», and the whole reason a
    // `keep_approved` two weeks later is still answerable.
    const all = await ownerPool().query<{ count: number }>(
      `SELECT count(*)::int AS count FROM punch_pair
        WHERE person_id = $1 AND entry_date = $2::date AND superseded_by_pair_id IS NOT NULL`,
      [world.personId, ENTRY_DATE],
    )
    expect(all.rows[0]?.count, 'R2 — the superseded segment is stored, not deleted').toBe(1)

    // The item is resolved with the kind the CONTRACTS name for this queue kind, and its
    // ref carries the before/after the audit needs.
    const resolved = await ownerPool().query<{ status: string; resolution_kind: string; resolution_ref: Record<string, unknown> }>(
      'SELECT status, resolution_kind, resolution_ref FROM review_queue_item WHERE id = $1',
      [item.id],
    )
    expect(resolved.rows[0]?.status, 'the conflict is settled').toBe('resolved')
    expect(resolved.rows[0]?.resolution_kind, '§15.3 — RESOLUTION_KINDS_BY_QUEUE_KIND.segment_conflict').toBe('adopt_device')
    expect(resolved.rows[0]?.resolution_ref, 'the ref carries the segments it displaced').toHaveProperty('superseded_pair_id')
  })

  it('adopt_device CONVERTS a record whose approved side was a legacy total with no clocks', async () => {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })

    // A record carrying a PRE-PD-673 approved total: hours, no clocks the reader can trust,
    // and `times_unknown = true` — the shape §18.3's legacy reads call «بلا أوقات» and WS-C1
    // calls `approved_total_without_clocks`. (`punch_pair.in_at` is NOT NULL, so a legacy
    // total is a RECORD that has not been converted to segment-derived, not a clockless
    // pair — which is precisely why R4's answer is that saving segments CONVERTS the row.)
    const legacy = await postManualSegment({
      world, agent, entryDate: ENTRY_DATE, inClock: '08:00', outClock: '12:00', reasonCodeId,
    })
    expect(legacy.status, `the legacy day must exist — got ${legacy.status} (${legacy.text})`).toBe(201)
    const record = await readRecord(ownerPool(), world.contractId, ENTRY_DATE)
    expect(record, 'the legacy record must exist').toBeDefined()
    // `attendance_record_times_unknown_has_no_times` is the database holding the same line the
    // model does: a record may not claim it has no trusted times while carrying a
    // `manual_in_at`/`manual_out_at` pair. The legacy total is therefore written by CLEARING
    // those — which is exactly what pre-PD-673 data looked like, hours on the row and no
    // instants anybody can defend.
    await ownerPool().query(
      `UPDATE attendance_record
          SET times_unknown = true, device_seconds = $2,
              manual_in_at = NULL, manual_out_at = NULL, punch_pair_id = NULL
        WHERE id = $1`,
      [record!.id, 4 * HOUR],
    )
    const beforeRow = await readRecord(ownerPool(), world.contractId, ENTRY_DATE)
    expect(beforeRow?.times_unknown, 'the day starts as a legacy total with no trusted clocks').toBe(true)

    // A device pair on the same day now conflicts with it, and adopting it CONVERTS the row:
    // R4's answer to «a legacy total that gains segments». Without the conversion the record
    // would keep `times_unknown = true` over device evidence it now has, and §18.3's legacy
    // readers would keep rendering «بلا أوقات» for a day whose instants are known.
    const imported = await postDeviceImport(agent, world, [
      { date: ENTRY_DATE, time: '09:00', state: 'Check In' },
      { date: ENTRY_DATE, time: '13:00', state: 'Check Out' },
    ])
    expect(imported.status, `the device import must be accepted — got ${imported.status}`).toBe(201)
    const items = await queueItemsForPerson(ownerPool(), world.personId)
    const conflict = items.find((entry) => entry.kind === 'segment_conflict')

    const response = await resolveConflict(agent, conflict!.id, {
      resolution: 'adopt_device', reason_code_id: reasonCodeId, note: 'اعتماد البصمة',
    })
    expect(response.status, `adopt_device must succeed — got ${response.status} (${response.text})`).toBe(200)

    const after = await readRecord(ownerPool(), world.contractId, ENTRY_DATE)
    expect(after?.times_unknown, 'R4 — saving segments CONVERTS the record to segment-derived').toBe(false)
    expect(
      after?.device_seconds,
      'the Σ of the effective segments becomes device_seconds — 09:00→13:00 is 4 h',
    ).toBe(4 * HOUR)
  })

  // ───────────────────────────────────────────────────── keep_approved (§15.3)

  it('keep_approved needs a written reason, changes nothing, and LEAVES the held pair visible', async () => {
    const { agent } = await app.asStaff()
    const { world, item } = await conflictedWorld(agent)

    const refused = await resolveConflict(agent, item.id, {
      resolution: 'keep_approved', reason_code_id: reasonCodeId, note: null,
    })
    expect(
      refused.status,
      '§15.3 — «the reason is mandatory» is a service refusal, not a schema default',
    ).toBe(422)

    const response = await resolveConflict(agent, item.id, {
      resolution: 'keep_approved', reason_code_id: reasonCodeId,
      note: 'المراجعة المؤسّسة تحتفظ بالأسبقية — البصمة ناقصة',
    })
    expect(response.status, `keep_approved must succeed — got ${response.status} (${response.text})`).toBe(200)
    const body = response.body as { superseded_pair_id: string | null; hour_delta_seconds: number }

    expect(body.superseded_pair_id, 'nothing is superseded — the approved side stands').toBeNull()
    expect(body.hour_delta_seconds, 'the day does not move at all').toBe(0)

    // R7: «the device pair stays HELD and remains visible». It must still be stored AND still
    // held — a `keep_approved` that silently dropped the evidence would destroy the only
    // record that the device said something different.
    const held = await ownerPool().query<{ held_by_item_id: string | null; superseded_by_pair_id: string | null }>(
      'SELECT held_by_item_id::text, superseded_by_pair_id::text FROM punch_pair WHERE person_id = $1 AND entry_date = $2::date AND origin = $3',
      [world.personId, ENTRY_DATE, 'device'],
    )
    expect(held.rows[0]?.held_by_item_id, 'the device pair STAYS held — the evidence is inert, not absent').toBe(item.id)
    expect(held.rows[0]?.superseded_by_pair_id, 'and it is not superseded either').toBeNull()

    // `readSegments` is the EVIDENCE view (R2) and returns held rows too, so the effective
    // set is the one with no hold on it — the held device pair is stored and still there.
    const effective = (await readSegments(ownerPool(), world.personId, world.contractId, ENTRY_DATE))
      .filter((segment) => segment.held_by_item_id === null)
    expect(
      effective.map((segment) => segment.origin),
      'the approved side is still the only EFFECTIVE one',
    ).toEqual(['supervisor_typed'])
  })

  // ─────────────────────────────────────────────────────────── edited (R8, §15.3)

  it('edited supersedes BOTH sides with one typed segment', async () => {
    const { agent } = await app.asStaff()
    const { world, item } = await conflictedWorld(agent)

    const response = await resolveConflict(agent, item.id, {
      resolution: 'edited', segments: [{ in_at: '10:00', out_at: '12:00' }],
      reason_code_id: reasonCodeId, note: 'تصحيح بعد المراجعة',
    })
    expect(response.status, `edited must succeed — got ${response.status} (${response.text})`).toBe(200)
    const body = response.body as {
      segment: { origin: string }
      record: { device_seconds: number; source_flag: string }
      hour_delta_seconds: number
    }

    const segments = await readSegments(ownerPool(), world.personId, world.contractId, ENTRY_DATE)
    expect(segments, 'exactly one effective segment is left').toHaveLength(1)
    expect(segments[0]?.origin, 'the replacement is supervisor_typed — a person vouched for it').toBe('supervisor_typed')
    expect(segments[0]?.duration_seconds, '10:00→12:00 is 2 h').toBe(2 * HOUR)
    expect(body.record.device_seconds, 'the day is now 2 h').toBe(2 * HOUR)
    expect(body.record.source_flag, 'R3 — a typed-only day is يدوي').toBe('يدوي')
    expect(body.hour_delta_seconds, '2 h against the 4 h it was').toBe(-2 * HOUR)

    const superseded = await ownerPool().query<{ count: number }>(
      `SELECT count(*)::int AS count FROM punch_pair
        WHERE person_id = $1 AND entry_date = $2::date AND superseded_by_pair_id IS NOT NULL`,
      [world.personId, ENTRY_DATE],
    )
    expect(
      superseded.rows[0]?.count,
      'R2 — the edited act supersedes BOTH the typed and the device side, and keeps both',
    ).toBe(2)
  })

  it('R8 refuses an `edited` that LENGTHENS the day past the device evidence, and names the spans', async () => {
    const { agent } = await app.asStaff()
    const { world, item } = await conflictedWorld(agent)

    // The device span is 09:00→13:00 = 4 h. 10:00→15:00 is 5 h: one hour PAST what the
    // machine recorded, which is a number somebody decided rather than a correction of what
    // happened — and R8 says it must be a `discretion`.
    const response = await resolveConflict(agent, item.id, {
      resolution: 'edited', segments: [{ in_at: '10:00', out_at: '15:00' }],
      reason_code_id: reasonCodeId, note: 'محاولة تمديد',
    })
    expect(response.status, `the lengthening edit must be refused — got ${response.status} (${response.text})`).toBe(422)
    const body = response.body as {
      code?: string; details?: Record<string, { seconds?: number }>
    }
    expect(body.code, 'R8 — a segment past its evidence is `SegmentExceedsEvidence`').toBe('SegmentExceedsEvidence')
    expect(
      body.details?.excess_seconds?.seconds,
      'the refusal names HOW MUCH past the evidence — 5 h against 4 h',
    ).toBe(HOUR)

    // Nothing moved: the refusal is before any write, so the day is still the conflict it was.
    const segments = await readSegments(ownerPool(), world.personId, world.contractId, ENTRY_DATE)
    expect(
      segments.some((segment) => segment.held_by_item_id !== null),
      'the conflict is untouched — the refusal is a check, not a partial write',
    ).toBe(true)
  })

  // ────────────────────────────────────── the T-6 replace (§14 rev 5, R7)

  it('replace keeps a real punch as device_repaired, and demands a note when it keeps none', async () => {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })

    // A non-overlapping device pair, so there is no conflict and the pair is ordinary.
    const imported = await postDeviceImport(agent, world, [
      { date: ENTRY_DATE, time: '09:00', state: 'Check In' },
      { date: ENTRY_DATE, time: '13:00', state: 'Check Out' },
    ])
    expect(imported.status, `the import must be accepted — got ${imported.status} (${imported.text})`).toBe(201)
    const segments = await readSegments(ownerPool(), world.personId, world.contractId, ENTRY_DATE)
    const pair = segments[0]!
    const { rows: versionRows } = await ownerPool().query<{ version: number }>(
      'SELECT version FROM punch_pair WHERE id = $1',
      [pair.id],
    )

    // The OUT is mistyped. Re-typing 09:00→15:00 would LENGTHEN the day past the evidence,
    // so R8 refuses it — which is the row that proves the replace is not a free-form edit.
    const lengthening = await agent.post(`/api/punches/pairs/${pair.id}/replace`).send({
      segments: [{ in_at: '09:00', out_at: '15:00' }],
      reason_code_id: reasonCodeId, note: null, expected_version: versionRows[0]!.version,
    })
    expect(lengthening.status, `R8 — a replace past the device span is refused — got ${lengthening.status}`).toBe(422)
    expect((lengthening.body as { code?: string }).code).toBe('SegmentExceedsEvidence')

    // SHORTENING it, keeping the device IN at 09:00, keeps a real punch — so it is
    // `device_repaired` and a reason code alone is enough.
    const shortened = await agent.post(`/api/punches/pairs/${pair.id}/replace`).send({
      segments: [{ in_at: '09:00', out_at: '12:00' }],
      reason_code_id: reasonCodeId, note: 'تصحيح وقت الخروج', expected_version: versionRows[0]!.version,
    })
    expect(shortened.status, `a shortened replace must succeed — got ${shortened.status} (${shortened.text})`).toBe(200)
    const body = shortened.body as {
      replacement: { origin: string; punch_pair_id: string }
      replaced: { punch_pair_id: string }
      record: { device_seconds: number }
    }
    expect(body.replacement.origin, 'R6 — keeping the real device IN makes it device_repaired').toBe('device_repaired')
    expect(body.record.device_seconds, 'the day is 3 h after the replace').toBe(3 * HOUR)
    expect(body.replaced.punch_pair_id, 'the wrong pair is named as the one replaced').toBe(pair.id)

    // The wrong pair is SUPERSEDED, never deleted, and its events stay as evidence (R2).
    const original = await ownerPool().query<{ superseded_by_pair_id: string | null; in_event_id: string | null }>(
      'SELECT superseded_by_pair_id::text, in_event_id::text FROM punch_pair WHERE id = $1',
      [pair.id],
    )
    expect(original.rows[0]?.superseded_by_pair_id, 'R2 — the wrong pair is superseded, not deleted').toBe(body.replacement.punch_pair_id)
    expect(original.rows[0]?.in_event_id, 'and its punch events are still there as evidence').not.toBeNull()

    // A second replace of the SAME version is refused (§2.15): the version moved with the
    // first write, so two supervisors cannot overwrite each other.
    const stale = await agent.post(`/api/punches/pairs/${pair.id}/replace`).send({
      segments: [{ in_at: '09:00', out_at: '11:00' }],
      reason_code_id: reasonCodeId, note: 'محاولة متأخرة', expected_version: versionRows[0]!.version,
    })
    expect(stale.status, '§2.15 — a stale expected_version is refused, not applied').toBe(409)
  })

  it('replace that keeps NO real punch is supervisor_typed and needs a written reason', async () => {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })
    const imported = await postDeviceImport(agent, world, [
      { date: ENTRY_DATE, time: '09:00', state: 'Check In' },
      { date: ENTRY_DATE, time: '13:00', state: 'Check Out' },
    ])
    expect(imported.status).toBe(201)
    const pair = (await readSegments(ownerPool(), world.personId, world.contractId, ENTRY_DATE))[0]!
    const { rows } = await ownerPool().query<{ version: number }>('SELECT version FROM punch_pair WHERE id = $1', [pair.id])

    // 10:00→12:00 shares NO instant with 09:00→13:00, so no real punch is kept and the
    // origin is `supervisor_typed` — a person vouching, which is why the reason is mandatory.
    const refused = await agent.post(`/api/punches/pairs/${pair.id}/replace`).send({
      segments: [{ in_at: '10:00', out_at: '12:00' }],
      reason_code_id: reasonCodeId, note: null, expected_version: rows[0]!.version,
    })
    expect(refused.status, 'a replacement keeping no real punch needs a written reason').toBe(422)

    const accepted = await agent.post(`/api/punches/pairs/${pair.id}/replace`).send({
      segments: [{ in_at: '10:00', out_at: '12:00' }],
      reason_code_id: reasonCodeId, note: 'المشرف أكّد 시간이 آخر', expected_version: rows[0]!.version,
    })
    expect(accepted.status, `with the reason it must succeed — got ${accepted.status} (${accepted.text})`).toBe(200)
    expect(
      (accepted.body as { replacement: { origin: string } }).replacement.origin,
      '§14 rev 5 — no kept punch means supervisor_typed, decided by the server',
    ).toBe('supervisor_typed')
  })

  // ───────────────────────────────────── R8 adjustments + the 409 + re-check

  it('R8 refuses an adjustment while a segment_conflict is open, and names the item', async () => {
    const { agent } = await app.asStaff()
    const { world, item } = await conflictedWorld(agent)
    const record = await readRecord(ownerPool(), world.contractId, ENTRY_DATE)

    const response = await agent.post(`/api/attendance/${record!.id}/adjustments`).send({
      kind: 'discretion', to_seconds: { seconds: 6 * HOUR },
      reason_code_id: reasonCodeId, note: 'ساعات إضافية', override_id: null,
      expected_version: (await ownerPool().query<{ version: number }>('SELECT version FROM attendance_record WHERE id = $1', [record!.id])).rows[0]!.version,
    })
    expect(response.status, `an adjustment on an open conflict is refused — got ${response.status} (${response.text})`).toBe(409)
    const body = response.body as { code?: string; details?: { queue_item_id?: string } }
    expect(body.code, 'R8 — the code is `SegmentConflictOpen`').toBe('SegmentConflictOpen')
    expect(
      body.details?.queue_item_id,
      'the refusal NAMES the item — the operator’s next move is to settle it on T-6',
    ).toBe(item.id)
  })

  it('R8 measures the ceiling above the EFFECTIVE SEGMENT SECONDS on a TYPED origin, where PD-615 let a correction through', async () => {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })
    // A supervisor-typed 8 h day. PD-615/PD-270 would have let a numeric raise on يدوي stay a
    // `correction` with no ceiling at all; R8 makes it a `discretion` on EVERY origin.
    const typed = await postManualSegment({
      world, agent, entryDate: ENTRY_DATE, inClock: '08:00', outClock: '16:00', reasonCodeId,
    })
    expect(typed.status, `the typed segment must exist — got ${typed.status} (${typed.text})`).toBe(201)
    const record = await readRecord(ownerPool(), world.contractId, ENTRY_DATE)
    const { rows: v } = await ownerPool().query<{ version: number }>(
      'SELECT version FROM attendance_record WHERE id = $1', [record!.id],
    )
    const recordId = record!.id

    // 12 h on a 8 h day is +4 h, over BR-16's 2 h default ceiling, with no override.
    const refused = await agent.post(`/api/attendance/${recordId}/adjustments`).send({
      kind: 'discretion', to_seconds: { seconds: 12 * HOUR },
      reason_code_id: reasonCodeId, note: 'تقدير', override_id: null, expected_version: v[0]!.version,
    })
    expect(
      refused.status,
      `R8 supersedes PD-615: a raise on a typed origin is a discretion and is ceiling-checked — got ${refused.status} (${refused.text})`,
    ).toBe(422)
    const refusedBody = refused.body as { code?: string; details?: Record<string, { seconds?: number }> }
    expect(refusedBody.code).toBe('DiscretionCeilingExceeded')
    expect(
      refusedBody.details?.excess_seconds?.seconds,
      'the excess is measured above the 8 h of effective segments, not above the stored column',
    ).toBe(4 * HOUR)

    // +1 h is under the ceiling, so it lands — and it lands as a `discretion`, never a
    // `correction`, which is the second half of the supersession.
    const accepted = await agent.post(`/api/attendance/${recordId}/adjustments`).send({
      kind: 'discretion', to_seconds: { seconds: 9 * HOUR },
      reason_code_id: reasonCodeId, note: 'ساعة تقديرية واحدة', override_id: null, expected_version: v[0]!.version,
    })
    expect(accepted.status, `an under-ceiling raise must succeed — got ${accepted.status} (${accepted.text})`).toBe(200)
    expect(
      (accepted.body as { adjustment: { kind: string } }).adjustment.kind,
      'R8 — a raise is a discretion on every origin, never a correction',
    ).toBe('discretion')
  })

  it('R8 lets an above-ceiling discretion through when an approved BR-16 override is attached', async () => {
    // Regression (orchestrator review): the adjustments endpoint checked `negative_net_override`
    // instead of the BR-16 `override` that attendance_adjustment.override_id references.
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })
    const typed = await postManualSegment({
      world, agent, entryDate: ENTRY_DATE, inClock: '08:00', outClock: '16:00', reasonCodeId,
    })
    expect(typed.status).toBe(201)
    const record = (await readRecord(ownerPool(), world.contractId, ENTRY_DATE))!
    const { rows: v } = await ownerPool().query<{ version: number }>(
      'SELECT version FROM attendance_record WHERE id = $1', [record.id],
    )
    const overrides = createOverrideService()
    const proposed = await overrides.propose({
      subjectRef: { entity: 'attendance_record', id: record.id, field: 'payable_seconds' },
      computedValue: { to_seconds: 8 * HOUR },
      appliedValue: { to_seconds: 12 * HOUR },
      moneyEffect: null,
      reasonCodeId: await seedReasonCode({ domain: 'attendance_correction', code: 'IO_CEIL_OVR' }),
      note: 'اعتماد تجاوز سقف السماح بموجب BR-16',
      proposedBy: 'fixture-proposer',
    })
    const approved = await overrides.approve(proposed.id, 'fixture-approver', 'BR-16 — مراجعة')
    expect(approved.status).toBe('approved')

    const allowed = await agent.post(`/api/attendance/${record.id}/adjustments`).send({
      kind: 'discretion', to_seconds: { seconds: 12 * HOUR },
      reason_code_id: reasonCodeId, note: 'تقدير معتمد', override_id: approved.id,
      expected_version: v[0]!.version,
    })
    expect(allowed.status, `an approved override admits the raise — got ${allowed.status} (${allowed.text})`).toBe(200)
    const adjustmentId = (allowed.body as { adjustment: { id: string } }).adjustment.id
    const { rows: stored } = await ownerPool().query<{ override_id: string | null; kind: string }>(
      'SELECT override_id, kind FROM attendance_adjustment WHERE id = $1', [adjustmentId],
    )
    expect(stored[0]).toEqual({ override_id: approved.id, kind: 'discretion' })
  })

  it('R8 refuses a resolution that would push an approved discretion over the ceiling, naming the adjustment', async () => {
    const { agent } = await app.asStaff()
    const { world, item } = await conflictedWorld(agent)
    const record = await readRecord(ownerPool(), world.contractId, ENTRY_DATE)
    const recordId = record!.id
    const { rows: v } = await ownerPool().query<{ version: number }>(
      'SELECT version FROM attendance_record WHERE id = $1', [recordId],
    )

    // Stand a +2 h discretion in place directly: posting one over HTTP is refused while the
    // conflict is open, which is R8's first rule, so the row is written as a stand-in for a
    // discretion a supervisor approved BEFORE the conflict existed.
    await ownerPool().query(
      `INSERT INTO attendance_adjustment
         (id, attendance_record_id, kind, from_seconds, to_seconds, reason_code_id, note, actor_id)
       VALUES ('wsc4a-recheck', $1, 'discretion', $2, $3, $4, 'تقدير معتمد سابقاً', 'wsc4a-actor')`,
      [recordId, 4 * HOUR, 6 * HOUR, reasonCodeId],
    )
    void v

    // Adopting the device 09:00→13:00 does not shorten the day, so to make the RE-CHECK bite
    // the day must get SHORTER. `edited` to a 1 h segment leaves the +2 h discretion needing a
    // base of −1 h: the same raise that was legal on a 4 h day is now 1 h over the ceiling.
    const response = await resolveConflict(agent, item.id, {
      resolution: 'edited', segments: [{ in_at: '10:00', out_at: '11:00' }],
      reason_code_id: reasonCodeId, note: 'تصحيح',
    })
    expect(
      response.status,
      `R8 — a resolution that pushes an approved discretion over the ceiling is refused — got ${response.status} (${response.text})`,
    ).toBe(409)
    const body = response.body as { code?: string; details?: { attendance_adjustment_id?: string } }
    expect(
      body.code,
      'R8 — the re-check has its OWN code: «this raise you already approved would now be too large»',
    ).toBe('DiscretionCeilingExceededOnResolution')
    expect(
      body.details?.attendance_adjustment_id,
      'the refusal NAMES the adjustment to revise — «revise the discretion» is the instruction',
    ).toBe('wsc4a-recheck')
  })

  it('a closed month refuses every one of the three acts (PD-565)', async () => {
    const { agent } = await app.asStaff()
    const { world, item } = await conflictedWorld(agent)
    const segments = await readSegments(ownerPool(), world.personId, world.contractId, ENTRY_DATE)
    const held = segments.find((segment) => segment.held_by_item_id !== null)!
    const { rows: pv } = await ownerPool().query<{ version: number }>('SELECT version FROM punch_pair WHERE id = $1', [held.id])

    // Close the department-month the conflict sits in. `accounting_period_closed_is_attributed`
    // forbids a closed period without an approver and a close instant, and
    // `accounting_period_approved_by_fkey` makes the approver a REAL user — a close is
    // somebody's decision, and the fixture has to be one too rather than a magic string.
    const { rows: approver } = await ownerPool().query<{ id: string }>(
      'SELECT id FROM user_account ORDER BY id LIMIT 1',
    )
    await ownerPool().query(
      `INSERT INTO accounting_period (id, legal_entity_id, department_id, year_month, status, approved_by, closed_at)
       VALUES ('wsc4a-closed', default_legal_entity_id(), $1, $2, 'closed', $3, now())`,
      [world.departmentId, PERIOD, approver[0]!.id],
    )

    const byResolution = await resolveConflict(agent, item.id, {
      resolution: 'keep_approved', reason_code_id: reasonCodeId, note: 'سبب',
    })
    expect(
      byResolution.status,
      `PD-565 — a closed month refuses the resolution — got ${byResolution.status} (${byResolution.text})`,
    ).toBe(409)
    expect((byResolution.body as { code?: string }).code).toBe('PeriodClosed')

    const byReplace = await agent.post(`/api/punches/pairs/${held.id}/replace`).send({
      segments: [{ in_at: '10:00', out_at: '12:00' }],
      reason_code_id: reasonCodeId, note: 'تصحيح', expected_version: pv[0]!.version,
    })
    expect(
      byReplace.status,
      `PD-565 — a closed month refuses the T-6 replace — got ${byReplace.status} (${byReplace.text})`,
    ).toBe(409)
    expect((byReplace.body as { code?: string }).code).toBe('PeriodClosed')
  })
})
