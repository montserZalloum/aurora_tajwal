import type {
  SyncCommandInput,
  SyncOutboxInput,
  SyncOutboxReplayResponse,
  SyncOutboxResult,
} from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { ammanInstant } from '../../fixtures/corpus/index.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedContractFixture } from '../../fixtures/p1/index.js'
import { JULY, dateOf, seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import {
  postDeviceImport,
  postManualSegment,
  queueItemsForPerson,
  seedAttendanceRuleLayer,
  seedInoutWorld,
} from '../../fixtures/inout/index.js'
import {
  ensureSyncDeviceClientFixture,
  seedAttendanceRecordFixture,
  seedReferenceSliceFixture,
} from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * PD-673 R11 / §14's Sync row on `POST /api/sync/outbox`: «`manual_entry` payload = the
 * segment shape … the slice carries suggested segments», plus the legacy arm — «the outbox
 * keeps a legacy parse arm that routes to a `sync_conflict`» (§14, `POST /attendance/manual`).
 *
 * ## What this file is for, and what it deliberately is NOT for
 *
 * `sync-replay-idempotent.spec.ts` owns idempotency, `sync-conflict-never-lww.spec.ts` owns
 * the version mismatch, and `stale-reference-revalidation.spec.ts` owns the age gate. This
 * file owns exactly two things R11 moved:
 *
 *   1. THE PAYLOAD A TABLET SENDS. Before R11 the outbox wrote a total (`seconds`) or a
 *      single pair; §14 now says the segment shape is what a queued capture carries, because a
 *      total cannot say WHEN (R11) and a split shift has nowhere to live in one pair (D7).
 *   2. THE LEGACY ARM. Tablets in the field still hold `seconds` captures in their outboxes.
 *      WS-F removes the online arm; until then the server has to do something honest with
 *      them, and the three possible somethings are NOT equivalent:
 *
 *      · A 400 fails the WHOLE batch. One tablet that queued a total on Monday would lose
 *        Tuesday's captures too — the per-command receipt table (PD-283, `0305:170-207`)
 *        exists precisely so one command cannot decide another's fate.
 *      · A totals write manufactures hours nobody can place on a timeline, which is the
 *        fabricated-hours failure the whole study exists to stop (R11's own reason).
 *      · A `sync_conflict` says what is true — this capture cannot be applied, a human has to
 *        look at it, the device may stop carrying it — and it is RESOLVABLE, which a rejection
 *        is not. So that is the arm, and the assertions below pin all three negatives with it.
 *
 * ## THE DAY-GATE ORDER IS PART OF THE CONTRACT, and this file pins it
 *
 * The park happens AFTER `checkManualWrite` and AFTER the item-1a existing-record conflict:
 * a closed month is still `rejected` (RE-012) and a day that already holds a record is still
 * the §2.15 conflict. Both are about the DAY rather than the payload, and a queue item for a
 * day nobody may write would be a task with no possible finish. The third `it()` below is the
 * existing-day case, asserted against §2.15's rule and NOT against a segments write: see the
 * note on that case for why `putRecordSegments` is not the answer a queued create can give.
 *
 * ## HELPERS — no fixture is written here
 *
 * `seedContractFixture` (p1) + `seedRosterCoverFixture` (p2) for a rostered 8 h day, so the
 * record is not `out_of_roster` and `PayableOutOfRosterGate` cannot withhold pay (PD-137's
 * mechanism, seeded defensively as `sync-replay-idempotent.spec.ts` does for the same reason);
 * `seedReasonCode` (p0) for the reason `manualEntryShapeSchema` demands; `ensureSyncDeviceClient
 * Fixture` + `seedReferenceSliceFixture` (p3) for the tablet and the slice it captured against.
 * R-21/PD-147: no shared support file for this wave's lanes.
 */
const PERIOD = JULY
/** A Wednesday, 8 h rostered — never a Friday (the walk's own `راحة` day) and never the
 *  boundary days `seedRosterCoverFixture` does not describe. */
const WORK_DAY = dateOf(JULY, 8)
const SECOND_WORK_DAY = dateOf(JULY, 9)
const LATER_WORK_DAY = dateOf(JULY, 10)
const HOUR = 3600

type World = { contractId: string; departmentId: string; siteId: string }

async function seedCoveredContract(hours: 8 | 12 = 8): Promise<World> {
  const contract = await seedContractFixture()
  if (contract.departmentId === null) {
    throw new Error(
      'sync-segments-replay fixture: seedContractFixture returned a NULL departmentId — ' +
        'seedOrgFixture always writes one, so this would be a fixture error, not a red test.',
    )
  }
  await seedRosterCoverFixture({ contractIds: [contract.id], period: PERIOD, hours })
  return { contractId: contract.id, departmentId: contract.departmentId, siteId: contract.siteId }
}

function rowFor(rows: readonly SyncOutboxResult[], key: string): SyncOutboxResult | undefined {
  return rows.find((row) => row.idempotency_key === key)
}

async function readPunchPairs(contractId: string, entryDate: string): Promise<
  { in_at: string; out_at: string; origin: string }[]
> {
  const { rows } = await ownerPool().query<{ in_at: string; out_at: string; origin: string }>(
    `SELECT in_at::text AS in_at, out_at::text AS out_at, origin
       FROM punch_pair
      WHERE employment_contract_id = $1 AND entry_date = $2::date
      ORDER BY in_at`,
    [contractId, entryDate],
  )
  return rows
}

async function readRecordsForDay(contractId: string, entryDate: string): Promise<
  { id: string; device_seconds: number; source_flag: string; version: number }[]
> {
  const { rows } = await ownerPool().query<{
    id: string
    device_seconds: number
    source_flag: string
    version: number
  }>(
    `SELECT id, device_seconds, source_flag, version
       FROM attendance_record
      WHERE employment_contract_id = $1 AND entry_date = $2::date`,
    [contractId, entryDate],
  )
  return rows
}

/**
 * The `HH:mm` a supervisor typed, read back in the civil time the record is filed in.
 *
 * `Date | string`, not `Date`: `pg` hands a `timestamptz` back as a `Date` when the driver is
 * asked for dates and as an ISO string when the row is typed otherwise, and `new Date(text)` is
 * the one conversion both spellings need. Formatting a string directly would throw
 * `RangeError: Invalid time value` on the day someone changes the row's type.
 */
function ammanClock(value: Date | string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Amman',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(value instanceof Date ? value : new Date(value))
}

async function queueItemFor(  idempotencyKey: string,
): Promise<{ id: string; kind: string; evidence: Record<string, unknown>; status: string } | undefined> {
  const { rows } = await ownerPool().query<{
    id: string
    kind: string
    evidence: Record<string, unknown>
    status: string
  }>(
    `SELECT id, kind, evidence, status
       FROM review_queue_item
      WHERE subject_ref ->> 'idempotency_key' = $1`,
    [idempotencyKey],
  )
  return rows[0]
}

async function queueItemForRecord(
  attendanceRecordId: string,
): Promise<{ id: string; kind: string; evidence: Record<string, unknown>; status: string } | undefined> {
  const { rows } = await ownerPool().query<{
    id: string
    kind: string
    evidence: Record<string, unknown>
    status: string
  }>(
    `SELECT id, kind, evidence, status
       FROM review_queue_item
      WHERE subject_ref ->> 'attendance_record_id' = $1
        AND kind = 'stale_reference_disagreement'`,
    [attendanceRecordId],
  )
  return rows[0]
}

describe('sync-segments-replay.spec.ts — PD-673 R11 §14: the outbox segment payload and the legacy seconds arm', () => {
  let reasonCodeId: string
  let app: TestApp
  let agent: Agent

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  // A FRESH SESSION PER TEST, and this is not tidiness. `sync-replay-idempotent.spec.ts` and
  // `offline-week.spec.ts` both mint their agent inside the test body rather than once in
  // `beforeAll`, and an agent held across the whole file answers 401 `SessionInvalid` on the
  // outbox route — the session row is revalidated per request, so a long-lived handle from
  // `beforeAll` is not the same thing as a live session by the time the fourth test runs.
  beforeEach(async () => {
    agent = (await app.asStaff()).agent
    reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'SYNCSEG' })
  })

  it(
    'a queued SEGMENT capture applies through the segment write: a split shift is two segments, ' +
      'one record, and the total is their sum — never a separately typed figure',
    async () => {
      const world = await seedCoveredContract(8)
      const device = await ensureSyncDeviceClientFixture({
        siteId: world.siteId,
        departmentId: world.departmentId,
      })
      const slice = await seedReferenceSliceFixture({
        siteId: world.siteId,
        departmentId: world.departmentId,
        issuedTo: device.id,
        coversFrom: dateOf(JULY, 1),
        coversTo: dateOf(JULY, 31),
      })

      const key = 'p3-sync-segments-replay-segment-key-1'
      const command: SyncCommandInput = {
        idempotency_key: key,
        kind: 'manual_entry',
        captured_at: ammanInstant(WORK_DAY, '18:30'),
        reference_slice_id: slice.id,
        payload: {
          contract_id: world.contractId,
          entry_date: WORK_DAY,
          // A SPLIT SHIFT (D7): the whole of the reason a queued capture cannot stay a single
          // pair. The single-pair arm has nowhere to put the second half.
          segments: [
            { in_at: '08:00', out_at: '12:00' },
            { in_at: '14:00', out_at: '18:00' },
          ],
          accepted_suggestion: false,
          suggested_seconds: null,
          reason_code_id: reasonCodeId,
          note: null,
        },
      }
      const response = await agent
        .post('/api/sync/outbox')
        .send({ device_client_id: device.id, commands: [command] } satisfies SyncOutboxInput)

      expect(
        response.status,
        `POST /api/sync/outbox (segment create): got ${response.status} — ${response.text}`,
      ).toBe(201)
      const body = response.body as SyncOutboxReplayResponse
      expect(body.rows).toHaveLength(1)
      const [row] = body.rows
      expect(row?.result).toBe('applied')

      // THE PROOF IT WAS A SEGMENT WRITE AND NOT A TOTALS WRITE: two `punch_pair` rows stand
      // for one record. A total leaves none — the very thing R11 removes.
      const pairs = await readPunchPairs(world.contractId, WORK_DAY)
      expect(pairs, 'a segment write leaves the segments it wrote').toHaveLength(2)
      // IN AMMAN, NOT UTC. `in_at` is a `timestamptz`, so `toISOString()` renders the typed
      // 08:00 as 05:00Z — the same instant three hours earlier, and a `.slice(11, 16)` on it
      // reads a clock the supervisor never typed. The day is filed in the Amman civil time.
      expect(pairs.map((p) => ammanClock(p.in_at))).toEqual(['08:00', '14:00'])
      expect(pairs.map((p) => ammanClock(p.out_at))).toEqual(['12:00', '18:00'])
      for (const pair of pairs) {
        expect(
          pair.origin,
          'a typed segment is `supervisor_typed` whatever the roster said (D2), never `device`',
        ).toBe('supervisor_typed')
      }

      const [record] = await readRecordsForDay(world.contractId, WORK_DAY)
      expect(record, 'the receipt named a record').toBeDefined()
      expect(
        record?.device_seconds,
        'D7: the record is the ROLLUP — 4 h + 4 h — never a separately typed total',
      ).toBe(8 * HOUR)
    },
  )

  it(
    'a LEGACY queued `seconds` capture is PARKED as sync_conflict: no record, no total, and the ' +
      'rest of the batch applies',
    async () => {
      const world = await seedCoveredContract(8)
      const device = await ensureSyncDeviceClientFixture({
        siteId: world.siteId,
        departmentId: world.departmentId,
      })
      const slice = await seedReferenceSliceFixture({
        siteId: world.siteId,
        departmentId: world.departmentId,
        issuedTo: device.id,
        coversFrom: dateOf(JULY, 1),
        coversTo: dateOf(JULY, 31),
      })

      const legacyKey = 'p3-sync-segments-replay-legacy-seconds-key-1'
      const segmentKey = 'p3-sync-segments-replay-after-legacy-key-2'
      const commands: SyncCommandInput[] = [
        {
          idempotency_key: legacyKey,
          kind: 'manual_entry',
          captured_at: ammanInstant(WORK_DAY, '17:00'),
          reference_slice_id: slice.id,
          // THE SHAPE A TABLET IN THE FIELD STILL HOLDS: a total, no clocks. The PWA has sent
          // exactly this since P3-T13 (`pwa/capture.ts:91`).
          payload: {
            contract_id: world.contractId,
            entry_date: WORK_DAY,
            seconds: { seconds: 8 * HOUR },
            accepted_suggestion: false,
            suggested_seconds: null,
            reason_code_id: reasonCodeId,
            note: null,
          },
        },
        {
          idempotency_key: segmentKey,
          kind: 'manual_entry',
          captured_at: ammanInstant(SECOND_WORK_DAY, '17:00'),
          reference_slice_id: slice.id,
          payload: {
            contract_id: world.contractId,
            entry_date: SECOND_WORK_DAY,
            segments: [{ in_at: '08:00', out_at: '16:00' }],
            accepted_suggestion: false,
            suggested_seconds: null,
            reason_code_id: reasonCodeId,
            note: null,
          },
        },
      ]

      const response = await agent
        .post('/api/sync/outbox')
        .send({ device_client_id: device.id, commands } satisfies SyncOutboxInput)

      // A 400 HERE IS THE DEFECT: it would fail the segment command too, and the tablet would
      // lose a day it captured correctly because of a day it captured the old way.
      expect(
        response.status,
        `a legacy seconds command must not fail the batch: got ${response.status} — ${response.text}`,
      ).toBe(201)

      const body = response.body as SyncOutboxReplayResponse
      const legacy = rowFor(body.rows, legacyKey)
      expect(legacy?.result, 'the legacy arm parks; it does not apply and it does not reject').toBe(
        'conflict_queued',
      )
      expect(
        legacy?.conflict_item_id,
        'a parked command names the item a supervisor resolves, `sync_outbox_receipt`' +
          "'s own `conflict_queue_item_id` (0305:189-193)",
      ).toBeTruthy()
      // A CONFLICT IS NOT A REJECTION. `rejection_reason` is left off the row entirely rather
      // than sent as `null`, so the assertion is on its absence — a parked command refused
      // nothing, and a client must not read the missing reason as an empty rejection.
      expect(
        legacy?.rejection_reason ?? null,
        'a conflict is not a rejection — nothing is refused',
      ).toBeNull()

      // NOTHING WAS WRITTEN for the parked day. A total-with-no-clocks record is the failure
      // R11 removes, so this is the assertion that matters most in the whole file.
      expect(
        await readRecordsForDay(world.contractId, WORK_DAY),
        'R11: a total cannot say WHEN — the parked day must hold no record at all',
      ).toEqual([])
      expect(await readPunchPairs(world.contractId, WORK_DAY)).toEqual([])

      const item = await queueItemFor(legacyKey)
      expect(item?.kind, '§14: the legacy parse arm routes to a `sync_conflict`').toBe('sync_conflict')
      const evidence = item?.evidence ?? {}
      expect(evidence['parked_because'], 'a reviewer must be able to see WHY it was parked').toBe(
        'legacy_seconds_arm',
      )
      expect(
        (evidence['server'] as Record<string, unknown> | undefined)?.['version'],
        'nothing was compared, because nothing existed to compare against',
      ).toBeNull()
      expect(evidence['entry_date'], 'PD-337: the day, so the daily-sheet card can name it').toBe(WORK_DAY)

      // THE BATCH SURVIVED. One bad-shaped command must not decide the fate of the next one.
      const applied = rowFor(body.rows, segmentKey)
      expect(applied?.result, 'the command after the parked one still applies').toBe('applied')
      expect(body.totals).toEqual({
        applied: 1,
        duplicate: 0,
        conflict_queued: 1,
        rejected: 0,
      })
      expect(await readRecordsForDay(world.contractId, SECOND_WORK_DAY)).toHaveLength(1)
    },
  )

  it(
    'a segment capture for a day that ALREADY holds a record is §2.15\'s conflict, applied nothing ' +
      '— and NOT a segments write over somebody else\'s central edit',
    async () => {
      const world = await seedCoveredContract(8)
      const device = await ensureSyncDeviceClientFixture({
        siteId: world.siteId,
        departmentId: world.departmentId,
      })
      const slice = await seedReferenceSliceFixture({
        siteId: world.siteId,
        departmentId: world.departmentId,
        issuedTo: device.id,
        coversFrom: dateOf(JULY, 1),
        coversTo: dateOf(JULY, 31),
      })

      const record = await seedAttendanceRecordFixture({
        employmentContractId: world.contractId,
        departmentId: world.departmentId,
        entryDate: LATER_WORK_DAY,
        deviceSeconds: 8 * HOUR,
        payableSeconds: 8 * HOUR,
        sourceFlag: 'يدوي',
      })
      const before = await readRecordsForDay(world.contractId, LATER_WORK_DAY)
      const beforePairs = await readPunchPairs(world.contractId, LATER_WORK_DAY)

      const key = 'p3-sync-segments-replay-existing-day-key-1'
      const commands: SyncCommandInput[] = [
        {
          idempotency_key: key,
          kind: 'manual_entry',
          captured_at: ammanInstant(LATER_WORK_DAY, '17:00'),
          reference_slice_id: slice.id,
          payload: {
            contract_id: world.contractId,
            entry_date: LATER_WORK_DAY,
            segments: [{ in_at: '08:00', out_at: '12:00' }],
            accepted_suggestion: false,
            suggested_seconds: null,
            reason_code_id: reasonCodeId,
            note: null,
          },
        },
      ]
      const response = await agent
        .post('/api/sync/outbox')
        .send({ device_client_id: device.id, commands } satisfies SyncOutboxInput)

      expect(response.status, response.text).toBe(201)
      const body = response.body as SyncOutboxReplayResponse
      const row = rowFor(body.rows, key)
      expect(
        row?.result,
        '§2.15: a create that lands on an existing person-day is queued, never applied over it',
      ).toBe('conflict_queued')

      const after = await readRecordsForDay(world.contractId, LATER_WORK_DAY)
      expect(after, 'the office\'s own record stands, byte for byte').toEqual(before)
      expect(after[0]?.id).toBe(record.id)
      expect(
        await readPunchPairs(world.contractId, LATER_WORK_DAY),
        'the queued segments were NOT written — and the reason is STRONGER than "no expected_version, ' +
          'so no write". The replay never reaches a segment write at all: `putRecordSegments` is not ' +
          'on this path. `checkManualWrite` in mode `create` answers `AttendanceRecordExists` ' +
          '(manual-write-rules.ts:136-151, sameContractDayRefusal) and `processManualEntry` raises the ' +
          'item-1a `sync_conflict` (sync.service.ts:705-741) BEFORE any write. So there is no version ' +
          'to choose and no last-writer-wins on money-bearing hours — the one outcome §2.15 forbids.',
      ).toEqual(beforePairs)
      // The office's own evidence is still standing, unchanged and un-superseded. Asserted
      // rather than assumed: a bare `[]` would ALSO have passed had the day's own segment been
      // lost, which is the opposite of what this file is guarding.
      expect(beforePairs.map((pair) => pair.origin), 'the day is segment-backed (PD-673 R1)').toEqual([
        'device',
      ])
    },
  )

  it('a tablet capture replayed on a re-attribution shell revives through the shared segment writer', async () => {
    await seedAttendanceRuleLayer()
    const contractA = await seedInoutWorld({ period: PERIOD, n: 7401 })
    const typed = await postManualSegment({
      world: contractA, agent, entryDate: WORK_DAY, inClock: '08:00', outClock: '16:00', reasonCodeId,
    })
    expect(typed.status, typed.text).toBe(201)
    const imported = await postDeviceImport(agent, contractA, [
      { date: WORK_DAY, time: '09:00', state: 'Check In' },
      { date: WORK_DAY, time: '17:00', state: 'Check Out' },
    ])
    expect(imported.status, imported.text).toBe(201)
    const item = (await queueItemsForPerson(ownerPool(), contractA.personId))
      .find((candidate) => candidate.kind === 'segment_conflict')
    expect(item).toBeDefined()

    const contractB = await seedInoutWorld({ period: PERIOD, n: 7402 })
    await ownerPool().query('UPDATE employment_contract SET person_id = $1 WHERE id = $2', [
      contractA.personId, contractB.contractId,
    ])
    await ownerPool().query('UPDATE punch_pair SET employment_contract_id = $2 WHERE held_by_item_id = $1', [
      item!.id, contractB.contractId,
    ])
    const adopted = await agent.post(`/api/punches/conflicts/${item!.id}/resolve`).send({
      resolution: 'adopt_device', reason_code_id: reasonCodeId, note: 'اعتماد البصمة للعقد الثاني',
    })
    expect(adopted.status, adopted.text).toBe(200)

    const shell = await ownerPool().query<{ id: string; voided_by_reattribution: boolean }>(
      `SELECT id, voided_by_reattribution FROM attendance_record
        WHERE employment_contract_id = $1 AND entry_date = $2::date`,
      [contractA.contractId, WORK_DAY],
    )
    expect(shell.rows[0]?.voided_by_reattribution, 'the source contract is a shell before replay').toBe(true)

    const device = await ensureSyncDeviceClientFixture({
      siteId: contractA.siteId,
      departmentId: contractA.departmentId,
    })
    const slice = await seedReferenceSliceFixture({
      siteId: contractA.siteId,
      departmentId: contractA.departmentId,
      issuedTo: device.id,
      coversFrom: dateOf(JULY, 1),
      coversTo: dateOf(JULY, 31),
    })
    const key = 'p3-sync-shell-revival-key-1'
    const command: SyncCommandInput = {
      idempotency_key: key,
      kind: 'manual_entry',
      captured_at: ammanInstant(WORK_DAY, '18:30'),
      reference_slice_id: slice.id,
      payload: {
        contract_id: contractA.contractId,
        entry_date: WORK_DAY,
        segments: [{ in_at: '18:00', out_at: '22:00' }],
        accepted_suggestion: false,
        suggested_seconds: null,
        reason_code_id: reasonCodeId,
        note: null,
      },
    }
    const response = await agent.post('/api/sync/outbox').send({
      device_client_id: device.id, commands: [command],
    } satisfies SyncOutboxInput)
    expect(response.status, `replay must not collide with the shell key — ${response.status}: ${response.text}`)
      .toBe(201)
    const body = response.body as SyncOutboxReplayResponse
    expect(rowFor(body.rows, key)?.result).toBe('applied')
    expect(body.totals).toEqual({ applied: 1, duplicate: 0, conflict_queued: 0, rejected: 0 })

    const revived = await ownerPool().query<{
      id: string; device_seconds: number; voided_by_reattribution: boolean
    }>(
      `SELECT id, device_seconds, voided_by_reattribution FROM attendance_record
        WHERE employment_contract_id = $1 AND entry_date = $2::date`,
      [contractA.contractId, WORK_DAY],
    )
    expect(revived.rows[0]).toEqual({
      id: shell.rows[0]!.id, device_seconds: 4 * 3600, voided_by_reattribution: false,
    })
    const audit = await ownerPool().query<{ action: string; before: Record<string, unknown>; after: Record<string, unknown> }>(
      `SELECT action, before, after FROM audit_event
        WHERE entity_type = 'attendance_record' AND entity_id = $1
          AND after ? 'segments'
        ORDER BY at DESC LIMIT 1`,
      [shell.rows[0]!.id],
    )
    expect(audit.rows[0]?.action, 'revival audits an update to the retained shell key').toBe('update')
    expect(audit.rows[0]?.before['voided_by_reattribution']).toBe(true)
    expect(audit.rows[0]?.after['voided_by_reattribution']).toBe(false)

    const replayed = await agent.post('/api/sync/outbox').send({
      device_client_id: device.id, commands: [command],
    } satisfies SyncOutboxInput)
    expect(replayed.status, replayed.text).toBe(200)
    expect((replayed.body as SyncOutboxReplayResponse).totals).toEqual({
      applied: 0, duplicate: 1, conflict_queued: 0, rejected: 0,
    })
  })

  it('a concurrent manual and sync revival leaves the sync loser parked as a conflict, not a 500', async () => {
    await seedAttendanceRuleLayer()
    const contractA = await seedInoutWorld({ period: PERIOD, n: 7411 })
    const typed = await postManualSegment({
      world: contractA, agent, entryDate: WORK_DAY, inClock: '08:00', outClock: '16:00', reasonCodeId,
    })
    expect(typed.status, typed.text).toBe(201)
    const imported = await postDeviceImport(agent, contractA, [
      { date: WORK_DAY, time: '09:00', state: 'Check In' },
      { date: WORK_DAY, time: '17:00', state: 'Check Out' },
    ])
    expect(imported.status, imported.text).toBe(201)
    const item = (await queueItemsForPerson(ownerPool(), contractA.personId))
      .find((candidate) => candidate.kind === 'segment_conflict')
    expect(item).toBeDefined()

    const contractB = await seedInoutWorld({ period: PERIOD, n: 7412 })
    await ownerPool().query('UPDATE employment_contract SET person_id = $1 WHERE id = $2', [
      contractA.personId, contractB.contractId,
    ])
    await ownerPool().query('UPDATE punch_pair SET employment_contract_id = $2 WHERE held_by_item_id = $1', [
      item!.id, contractB.contractId,
    ])
    const adopted = await agent.post(`/api/punches/conflicts/${item!.id}/resolve`).send({
      resolution: 'adopt_device', reason_code_id: reasonCodeId, note: 'اعتماد البصمة للعقد الثاني',
    })
    expect(adopted.status, adopted.text).toBe(200)
    const shell = await ownerPool().query<{ id: string; voided_by_reattribution: boolean }>(
      `SELECT id, voided_by_reattribution FROM attendance_record
        WHERE employment_contract_id = $1 AND entry_date = $2::date`,
      [contractA.contractId, WORK_DAY],
    )
    expect(shell.rows[0]?.voided_by_reattribution).toBe(true)

    const device = await ensureSyncDeviceClientFixture({
      siteId: contractA.siteId,
      departmentId: contractA.departmentId,
    })
    const slice = await seedReferenceSliceFixture({
      siteId: contractA.siteId,
      departmentId: contractA.departmentId,
      issuedTo: device.id,
      coversFrom: dateOf(JULY, 1),
      coversTo: dateOf(JULY, 31),
    })
    const key = 'p3-sync-shell-race-key-1'
    const command: SyncCommandInput = {
      idempotency_key: key,
      kind: 'manual_entry',
      captured_at: ammanInstant(WORK_DAY, '18:30'),
      reference_slice_id: slice.id,
      payload: {
        contract_id: contractA.contractId,
        entry_date: WORK_DAY,
        segments: [{ in_at: '18:00', out_at: '22:00' }],
        accepted_suggestion: false,
        suggested_seconds: null,
        reason_code_id: reasonCodeId,
        note: null,
      },
    }

    // Hold the existing shell row so the online revival queues first at applyOfflineManualEntry's
    // FOR UPDATE; the sync replay queues second and deterministically loses the re-check race.
    const lockClient = await ownerPool().connect()
    await lockClient.query('BEGIN')
    await lockClient.query('SELECT id FROM attendance_record WHERE id = $1 FOR UPDATE', [shell.rows[0]!.id])
    let transactionOpen = true
    let manualResult: { status: number; text: string; body: unknown } | undefined
    let syncResult: { status: number; text: string; body: unknown } | undefined
    let syncDone: Promise<void> | undefined
    let manualQueued = false
    let syncQueued = false
    const manualDone = agent.post('/api/attendance/manual').send({
      contract_id: contractA.contractId,
      entry_date: WORK_DAY,
      segments: [{ in_at: '18:00', out_at: '22:00' }],
      reason_code_id: reasonCodeId,
      accepted_suggestion: false,
      note: null,
    }).then((response) => { manualResult = response })
    const waitForShellWaiters = async (expected: number): Promise<boolean> => {
      const deadline = Date.now() + 5000
      while (Date.now() < deadline) {
        const waiting = await ownerPool().query<{ count: number }>(
          `SELECT count(*)::int AS count
             FROM pg_stat_activity
            WHERE datname = current_database() AND pid <> pg_backend_pid()
              AND wait_event_type = 'Lock' AND query ILIKE '%voided_by_reattribution%'`,
        )
        if ((waiting.rows[0]?.count ?? 0) >= expected) return true
        await new Promise((resolve) => setTimeout(resolve, 25))
      }
      return false
    }
    try {
      manualQueued = await waitForShellWaiters(1)
      syncDone = agent.post('/api/sync/outbox').send({
        device_client_id: device.id, commands: [command],
      } satisfies SyncOutboxInput).then((response) => { syncResult = response })
      syncQueued = await waitForShellWaiters(2)
      await lockClient.query('COMMIT')
      transactionOpen = false
    } finally {
      if (transactionOpen) await lockClient.query('ROLLBACK')
      lockClient.release()
    }
    await Promise.all([manualDone, syncDone])
    expect(manualQueued, 'the manual request reached the shell row first').toBe(true)
    expect(syncQueued, 'the sync replay reached the same shell row second').toBe(true)
    expect(manualResult?.status, manualResult?.text).toBe(201)
    expect(syncResult?.status, `sync loser must receive a receipt, got ${syncResult?.status}: ${syncResult?.text}`)
      .toBe(201)
    const body = syncResult!.body as SyncOutboxReplayResponse
    expect(rowFor(body.rows, key)?.result).toBe('conflict_queued')
    expect(body.totals).toEqual({ applied: 0, duplicate: 0, conflict_queued: 1, rejected: 0 })
    const finalRecord = await ownerPool().query<{ count: number }>(
      `SELECT count(*)::int AS count FROM attendance_record
        WHERE employment_contract_id = $1 AND entry_date = $2::date`,
      [contractA.contractId, WORK_DAY],
    )
    expect(finalRecord.rows[0]?.count, 'one retained contract-day key remains after both revivals').toBe(1)
  })

  it(
    'a capture against a slice written under the OLD hash rule is re-validated whatever its age, ' +
      'while the identical capture against a current slice is not',
    async () => {
      const world = await seedCoveredContract(12)
      const device = await ensureSyncDeviceClientFixture({
        siteId: world.siteId,
        departmentId: world.departmentId,
      })
      // BOTH SLICES ARE FRESH, so THE HASH VERSION IS THE ONLY DISCRIMINATOR. The gate is
      // `isStale(...) || !sliceHashIsCurrent(...)` — an OR, not an exclusive choice — so a control
      // that is merely «a different slice» proves nothing if it is stale for the ordinary reason.
      // Both captures are therefore captured BEFORE `generatedAt` (a negative age is not stale),
      // and the two rows differ in exactly one thing: the version their slice's hash carries.
      const generatedAt = ammanInstant(dateOf(JULY, 21), '18:00')
      const oldSlice = await seedReferenceSliceFixture({
        siteId: world.siteId,
        departmentId: world.departmentId,
        issuedTo: device.id,
        generatedAt,
        coversFrom: dateOf(JULY, 1),
        coversTo: dateOf(JULY, 31),
        // A bare digest: version 1, the shape a tablet provisioned before R11 holds.
        rosterVersionHash: 'b'.repeat(64),
      })
      const currentSlice = await seedReferenceSliceFixture({
        siteId: world.siteId,
        departmentId: world.departmentId,
        issuedTo: device.id,
        generatedAt,
        coversFrom: dateOf(JULY, 1),
        coversTo: dateOf(JULY, 31),
      })

      // The device was SHOWN eight hours; the roster says twelve. That is the disagreement
      // PD-182's walk exists to report, and it is reported only for the stale one.
      // THE DEVICE'S CACHED SUGGESTION MUST DISAGREE WITH THE ROSTER, or this test proves
      // nothing. PD-182 re-validates by COMPARING the figure the device carried against the
      // fresh one, and queues only when they differ — so a device whose cached number happens to
      // be right produces the same silence on both paths and the version gate is untested. Five
      // hours is chosen because `seedRosterCoverFixture` can only cover 8, 12 or 16, so this can
      // never accidentally equal the fresh suggestion.
      const CACHED_HOURS = 5
      const commandFor = (key: string, sliceId: string, entryDate: string): SyncCommandInput => ({
        idempotency_key: key,
        kind: 'manual_entry',
        captured_at: ammanInstant(entryDate, '17:00'),
        reference_slice_id: sliceId,
        payload: {
          contract_id: world.contractId,
          entry_date: entryDate,
          segments: [{ in_at: '08:00', out_at: '16:00' }],
          accepted_suggestion: false,
          suggested_seconds: { seconds: CACHED_HOURS * HOUR },
          reason_code_id: reasonCodeId,
          note: null,
        },
      })
      const staleKey = 'p3-sync-segments-replay-old-hash-version-key-1'
      const currentKey = 'p3-sync-segments-replay-current-hash-version-key-2'
      const response = await agent.post('/api/sync/outbox').send({
        device_client_id: device.id,
        commands: [
          commandFor(staleKey, oldSlice.id, dateOf(JULY, 20)),
          commandFor(currentKey, currentSlice.id, dateOf(JULY, 21)),
        ],
      } satisfies SyncOutboxInput)

      expect(response.status, response.text).toBe(201)
      const body = response.body as SyncOutboxReplayResponse
      // BOTH APPLY. A stale reference is re-validated, never refused — §2.15's «degrade, never
      // refuse» is the rule, and a device that cannot refresh must still be able to hand in
      // its week.
      expect(rowFor(body.rows, staleKey)?.result).toBe('applied')
      expect(rowFor(body.rows, currentKey)?.result).toBe('applied')

      // THE ITEM IS KEYED BY THE RECORD, NOT BY THE COMMAND. A `stale_reference_disagreement`
      // is a question ABOUT A DAY («was the roster wrong when this tablet was shown 5 h?»), so
      // its `subject_ref` names the `attendance_record_id` — the two parked-by-key items elsewhere
      // in this file are keyed by `idempotency_key` because they are questions about a COMMAND.
      // Looking this one up the other way finds nothing and reads as a missing re-validation.
      const staleRecord = rowFor(body.rows, staleKey)?.record_id
      expect(staleRecord, 'the stale capture was applied, so it has a record').toBeTruthy()
      const staleItem = await queueItemForRecord(staleRecord!)
      expect(
        staleItem,
        'an old-version slice is «must refresh», so its capture is re-validated against the ' +
          'authoritative roster and the disagreement is QUEUED, not absorbed',
      ).toBeDefined()
      const staleEvidence = staleItem?.evidence ?? {}
      // THE TWO NUMBERS A REVIEWER NEEDS, and the disagreement is the whole point: the tablet was
      // shown 5 h, the roster now says 12 h, and the item exists so a human decides which is
      // right rather than the replay silently adopting either.
      expect(staleEvidence['cached_suggested_seconds']).toBe(CACHED_HOURS * HOUR)
      expect(staleEvidence['fresh_suggested_seconds']).toBe(12 * HOUR)
      expect(
        staleEvidence['reference_slice_roster_version'],
        '`null` is the undated pre-version hash — the reason this capture was re-validated at all',
      ).toBeNull()
      const currentRecord = rowFor(body.rows, currentKey)?.record_id
      expect(currentRecord, 'the control capture was applied too').toBeTruthy()
      expect(
        await queueItemForRecord(currentRecord!),
        'the CONTROL: same age, same payload, current hash rule — nothing to re-validate, so ' +
          'nothing is queued. Without this the case above proves only that time passes.',
      ).toBeUndefined()
    },
  )
})
