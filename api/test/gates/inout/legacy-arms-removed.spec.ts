import type { SyncCommandInput, SyncOutboxInput } from '@tajwal/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { ammanInstant } from '../../fixtures/corpus/index.js'
import {
  dayOf,
  postManualSegment,
  putRecordSegments,
  readRecord,
  seedAttendanceRuleLayer,
  seedInoutWorld,
} from '../../fixtures/inout/index.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { ensureSyncDeviceClientFixture, seedReferenceSliceFixture } from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * `gates/inout/legacy-arms-removed.spec.ts` — WS-F's enforcement witness: the hours-only
 * write arms are GONE, and what replaces each of them says so out loud.
 *
 * ## Why a refusal is a thing worth a test
 * R4 is «no API, screen, paste, import, offline command, seed or job creates or changes
 * attendance TIMES from an hour total». Deleting a branch proves the happy path moved; it does
 * NOT prove the branch is unreachable. An old client, a stale e2e action or a tablet on an old
 * build is exactly the caller that must be told «that is not a shape any more» in the clearest
 * available words, so each refusal is asserted on its STATUS and on the fact that nothing was
 * written — a 422 with a message that names the retired arm is the product decision; a 500, or
 * a silently-applied body, is not.
 *
 * ## The one thing that must NOT be refused
 * Study §23's risk row: a tablet holding a pre-cut-over `seconds` command must get a parked
 * `sync_conflict` — a per-command outcome a human resolves — and NEVER a batch-level 400. That
 * is the difference between «this command cannot be applied» and «this tablet lost Tuesday»,
 * so the batch below carries a SECOND, valid command and asserts it still applied. A park that
 * took the batch down with it would pass every other assertion in this file.
 */

const PERIOD = '2026-07'
const DAY = dayOf(PERIOD, 9)
const NEXT_DAY = dayOf(PERIOD, 10)

/** §2.15's optimistic concurrency number. `readRecord` is the attendance view and does not
 *  carry it, and an adjustment that cannot name the version would be refused for the wrong
 *  reason — which would make the refusal above prove nothing. */
async function currentVersion(recordId: string): Promise<number> {
  const { rows } = await ownerPool().query<{ version: number }>(
    'SELECT version FROM attendance_record WHERE id = $1',
    [recordId],
  )
  return rows[0]!.version
}

describe('WS-F · PD-673 R4 — the hours-only write arms are refused', () => {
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
    reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'WSFREFUSE' })
  })

  it('POST /attendance/manual refuses a `seconds` body and writes nothing', async () => {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })

    const res = await agent.post('/api/attendance/manual').send({
      contract_id: world.contractId,
      entry_date: DAY,
      seconds: { seconds: 8 * 3600 },
      accepted_suggestion: false,
      suggested_seconds: null,
      reason_code_id: reasonCodeId,
      note: null,
    })

    // 422, not 500 and not a silent 201: the field is gone from the contract, and a client
    // holding it is told which arms it may send instead.
    expect(res.status, res.text).toBe(422)
    const rendered = JSON.stringify(res.body)
    expect(rendered, 'the refusal must name the field the client sent').toContain('seconds')
    expect(rendered, 'the refusal must point at the arm that replaced it').toContain('segments')

    // NOTHING was written — a refused shape may not leave a record behind for the next reader.
    expect(await readRecord(ownerPool(), world.contractId, DAY)).toBeUndefined()
  })

  it('POST /attendance/manual still accepts the segment arm for the same day (the replacement works)', async () => {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })

    const res = await agent.post('/api/attendance/manual').send({
      contract_id: world.contractId,
      entry_date: DAY,
      segments: [{ in_at: '08:00', out_at: '17:00' }],
      accepted_suggestion: false,
      suggested_seconds: null,
      reason_code_id: reasonCodeId,
      note: null,
    })

    expect(res.status, res.text).toBeLessThan(300)
    const record = await readRecord(ownerPool(), world.contractId, DAY)
    expect(record, 'the segment arm is how a day is written now').toBeDefined()
    expect(record!.device_seconds).toBe(9 * 3600)
  })

  it('PUT /attendance/{id} refuses a `to_seconds` body and writes nothing', async () => {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })
    const created = await postManualSegment({
      agent,
      world,
      entryDate: DAY,
      inClock: '08:00',
      outClock: '17:00',
      reasonCodeId,
    })
    expect(created.status, created.text).toBeLessThan(300)
    const before = await readRecord(ownerPool(), world.contractId, DAY)
    const version = await currentVersion(before!.id)

    const res = await agent.put(`/api/attendance/${before!.id}`).send({
      kind: 'discretion',
      to_seconds: { seconds: 10 * 3600 },
      reason_code_id: reasonCodeId,
      note: 'legacy numeric target',
      override_id: null,
      expected_version: version,
    })

    expect(res.status, res.text).toBe(422)
    const after = await readRecord(ownerPool(), world.contractId, DAY)
    // The refusal changed no column: the same payable, and no adjustment row was appended.
    expect(after!.payable_seconds).toEqual(before!.payable_seconds)
    const { rows } = await ownerPool().query<{ n: string }>(
      'SELECT count(*)::text AS n FROM attendance_adjustment WHERE attendance_record_id = $1',
      [before!.id],
    )
    expect(rows[0]!.n, 'a refused adjustment must not write a fold row').toBe('0')
  })

  it("PUT /attendance/{id} refuses kind 'correction' — R8 retired it for new rows", async () => {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })
    const created = await postManualSegment({
      agent,
      world,
      entryDate: DAY,
      inClock: '08:00',
      outClock: '17:00',
      reasonCodeId,
    })
    expect(created.status, created.text).toBeLessThan(300)
    const before = await readRecord(ownerPool(), world.contractId, DAY)
    const beforeSegments = await ownerPool().query<{ id: string; in_at: string; out_at: string | null }>(
      `SELECT id, in_at::text AS in_at, out_at::text AS out_at
         FROM punch_pair
        WHERE employment_contract_id = $1 AND entry_date = $2::date
          AND superseded_by_pair_id IS NULL AND held_by_item_id IS NULL
        ORDER BY in_at`,
      [world.contractId, DAY],
    )
    const version = await currentVersion(before!.id)

    const res = await agent.put(`/api/attendance/${before!.id}`).send({
      kind: 'correction',
      in_at: '09:00',
      out_at: '18:00',
      reason_code_id: reasonCodeId,
      note: null,
      override_id: null,
      expected_version: version,
    })

    expect(res.status, res.text).toBe(422)
    const after = await readRecord(ownerPool(), world.contractId, DAY)
    expect(after!.device_seconds).toBe(before!.device_seconds)
    const afterSegments = await ownerPool().query<{ id: string; in_at: string; out_at: string | null }>(
      `SELECT id, in_at::text AS in_at, out_at::text AS out_at
         FROM punch_pair
        WHERE employment_contract_id = $1 AND entry_date = $2::date
          AND superseded_by_pair_id IS NULL AND held_by_item_id IS NULL
        ORDER BY in_at`,
      [world.contractId, DAY],
    )
    expect(afterSegments.rows).toEqual(beforeSegments.rows)
  })

  it('a segment edit records accepted_by and accepted_at — 1150 requires them after the cut-over', async () => {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })
    const created = await postManualSegment({
      agent,
      world,
      entryDate: DAY,
      inClock: '08:00',
      outClock: '17:00',
      reasonCodeId,
    })
    expect(created.status, created.text).toBeLessThan(300)
    const record = await readRecord(ownerPool(), world.contractId, DAY)

    const edited = await putRecordSegments({
      agent,
      recordId: record!.id,
      segments: [{ in_at: '09:00', out_at: '18:00' }],
      reasonCodeId,
    })
    expect(edited.status, edited.text).toBeLessThan(300)

    // The `supervisor_typed` replacement must name WHO accepted it. `segment-write.service.ts`
    // wrote both as NULL, which only passed while the cut-over gate was dormant — and R5 asks
    // for this independently of the trigger: «an accepted segment records accepted_by,
    // accepted_at».
    const { rows } = await ownerPool().query<{
      origin: string
      accepted_by: string | null
      accepted_at: Date | null
    }>(
      `SELECT origin, accepted_by, accepted_at
         FROM punch_pair
        WHERE employment_contract_id = $1 AND entry_date = $2::date
          AND superseded_by_pair_id IS NULL`,
      [world.contractId, DAY],
    )
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) {
      expect(row.origin).toBe('supervisor_typed')
      expect(row.accepted_by, 'a typed segment is an acceptance act — it names who').not.toBeNull()
      expect(row.accepted_at, 'and when').not.toBeNull()
    }
  })

  it('the cut-over trigger itself refuses a typed segment with no acceptance recorded', async () => {
    // This is the PROOF that the enforcement is real rather than dormant, and it is the same
    // enforcement `segment-write.service.ts` had to satisfy. Written as a raw INSERT on
    // purpose: it is a DB rule, so the only honest way to test it is to ask the DB.
    //
    // It also documents what F1's date flips on: with `segments_required_from` set, a
    // `supervisor_typed` row that names nobody is refused. Before the cut-over the very same
    // statement succeeds, which is exactly why a suite run against an unset gate proves
    // nothing about a typed segment writer.
    const world = await seedInoutWorld({ period: PERIOD })
    const { rows } = await ownerPool().query<{ legal_entity_id: string }>(
      'SELECT legal_entity_id FROM employment_contract WHERE id = $1',
      [world.contractId],
    )
    const legalEntityId = rows[0]!.legal_entity_id

    // A 23514 is the trigger's own ERRCODE (`1150_attendance_segments.sql:154-160`). A row that
    // lands instead means the gate is shut and every other assertion in this file is passing
    // for the wrong reason.
    let raised: string | null = null
    try {
      await ownerPool().query(
        `INSERT INTO punch_pair
           (id, legal_entity_id, in_at, out_at, entry_date, duration_seconds, pairing_method,
            origin, confidence, person_id, employment_contract_id, created_by,
            accepted_by, accepted_at)
         VALUES ($1, $2, $3::timestamptz, $4::timestamptz, $5::date, 3600, 'manual',
                 'supervisor_typed', 'manual', $6, $7, $8, NULL, NULL)`,
        [
          'wsf-trigger-probe-1',
          legalEntityId,
          `${DAY}T06:00:00+03:00`,
          `${DAY}T07:00:00+03:00`,
          DAY,
          world.personId,
          world.contractId,
          null,
        ],
      )
    } catch (error) {
      raised = (error as { code?: string }).code ?? String(error)
      // Leave nothing behind: this statement may succeed on a run with the gate shut.
      await ownerPool().query('DELETE FROM punch_pair WHERE id = $1', ['wsf-trigger-probe-1'])
    }

    expect(
      raised,
      'with the cut-over gate open, a supervisor_typed row must name accepted_by/accepted_at',
    ).toBe('23514')
  })

  it('a legacy offline `seconds` command PARKS as a sync_conflict and leaves the rest of the batch applied', async () => {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })
    const device = await ensureSyncDeviceClientFixture({
      siteId: world.siteId,
      departmentId: world.departmentId,
    })
    const slice = await seedReferenceSliceFixture({
      siteId: world.siteId,
      departmentId: world.departmentId,
      issuedTo: device.id,
      coversFrom: `${PERIOD}-01`,
      coversTo: `${PERIOD}-28`,
    })

    // TWO commands in ONE batch: the legacy total that must park, and a from-to capture that
    // must still apply. If the first could fail the batch, the second would never be written
    // and the tablet would lose a real day's work — which is the whole risk §23 names.
    const legacy: SyncCommandInput = {
      idempotency_key: `wsf-legacy-seconds-${world.contractId}`,
      kind: 'manual_entry',
      captured_at: ammanInstant(DAY, '19:00'),
      reference_slice_id: slice.id,
      payload: {
        contract_id: world.contractId,
        entry_date: DAY,
        seconds: { seconds: 8 * 3600 },
        accepted_suggestion: false,
        suggested_seconds: null,
        reason_code_id: reasonCodeId,
        note: null,
      },
    }
    const valid: SyncCommandInput = {
      idempotency_key: `wsf-valid-fromto-${world.contractId}`,
      kind: 'manual_entry',
      captured_at: ammanInstant(NEXT_DAY, '19:00'),
      reference_slice_id: slice.id,
      payload: {
        contract_id: world.contractId,
        entry_date: NEXT_DAY,
        in_at: '08:00',
        out_at: '17:00',
        accepted_suggestion: false,
        suggested_seconds: null,
        reason_code_id: reasonCodeId,
        note: null,
      },
    }
    const body: SyncOutboxInput = { device_client_id: device.id, commands: [legacy, valid] }

    const res = await agent.post('/api/sync/outbox').send(body)

    // NOT a 400. A batch-level refusal is precisely the failure mode this path exists to avoid.
    expect(res.status, res.text).toBeLessThan(300)
    const rows = res.body.rows as Array<{ idempotency_key: string; result: string }>
    expect(rows.find((r) => r.idempotency_key === legacy.idempotency_key)?.result).toBe('conflict_queued')
    expect(rows.find((r) => r.idempotency_key === valid.idempotency_key)?.result).toBe('applied')

    // The parked command WROTE NOTHING: no record for that day, because a total cannot say when.
    expect(await readRecord(ownerPool(), world.contractId, DAY)).toBeUndefined()
    // …and the valid one in the same batch did.
    expect(await readRecord(ownerPool(), world.contractId, NEXT_DAY)).toBeDefined()

    // A human can act on the parked item: it is an open `sync_conflict` naming the day, and
    // its evidence says why in words rather than only in a code.
    const { rows: items } = await ownerPool().query<{
      kind: string
      status: string
      evidence: Record<string, unknown>
    }>(
      `SELECT kind, status, evidence
         FROM review_queue_item
        WHERE kind = 'sync_conflict' AND person_id = $1`,
      [world.personId],
    )
    expect(items.length, 'the parked command is visible to T-11').toBe(1)
    expect(items[0]!.status).toBe('open')
    expect(items[0]!.evidence.parked_because).toBe('legacy_seconds_arm')
  })
})
