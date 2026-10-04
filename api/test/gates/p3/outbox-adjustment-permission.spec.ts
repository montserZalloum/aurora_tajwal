import type {
  ErrorEnvelope,
  SyncCommandInput,
  SyncOutboxInput,
  SyncOutboxReplayResponse,
  SyncOutboxResult,
} from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ammanInstant } from '../../fixtures/corpus/index.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedContractFixture } from '../../fixtures/p1/index.js'
import { JULY, dateOf, seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import {
  ensureSyncDeviceClientFixture,
  seedAttendanceRecordFixture,
  seedReferenceSliceFixture,
  withAttendanceSettings,
} from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * P3-FIX-07's falsifier (PD-211, `DECISIONS.md:470`; `tasks.md` row P3-FIX-07) — written
 * FIRST, before the lane, in PD-179's shape: red today for the right reason, green once the
 * per-command re-check lands. ORCHESTRATION §2.5 A's six checks, one line each, at the end.
 *
 * ## The hole
 *
 * `sync.controller.ts:31` guards `POST /api/sync/outbox` with
 * `attendance.attendance_record.manage` ALONE (its header at `:20-23` cites PD-187 for the
 * choice of an existing code). But the route's command vocabulary carries `kind:
 * 'adjustment'`, whose payload IS `adjustRecordSchema` and whose own doc calls it *"the URL
 * of `PUT /attendance/{id}`"* (`sync.ts:481-508`) — and `PUT /attendance/{id}` requires
 * `attendance.adjustment.create` (PD-210, `DECISIONS.md:469`). So a `site_supervisor`
 * holding only `manage` — the capture code — moves a man's recorded clock, offline, through
 * a route the online matrix would refuse him. PD-211 refused to let T11 be stricter than a
 * landed route by silence and opened this row instead.
 *
 * ## What the fix must look like — ONE refusal shape, the 403 BEFORE ANY WRITE (PD-283)
 *
 * PD-266's paste precedent (`paste.controller.ts`): declare BOTH codes on the route so an
 * actor holding either reaches the handler (`permission.guard.ts:137` — `codes.some(...)`,
 * OR-ed, only ever widens), then re-check PER ROW-CLASS by hand, before any write, and 403
 * naming the missing code (`PermissionDenied` with `details.required`). An outbox differs
 * from a paste in one respect that the lane, not this file, decides: it is a batch of
 * INDEPENDENT commands, each with its own write-once receipt (`0305:172-206`; `sync.ts:583-
 * 601`: *"ALL FOUR CLEAR THE OUTBOX ROW"*), and the module already has a per-command
 * deterministic-refusal channel (`SyncCommandRejected` → a `rejected` receipt with a
 * `rejection_reason`, `sync_outbox_receipt_rejected_has_reason` 0305:194-195). A 403 for
 * the whole request leaves every other command in the batch unreceipted and resent
 * forever; a `rejected` receipt names the code beside the command on T-11. This file first
 * admitted either shape and asked the lane to choose (PD-179's shape). The lane chose the
 * receipt; two adversarial reviewers refuted it on the module's own charter, and PD-283
 * now rules the OTHER shape: a receipt is write-once under a client-chosen, actor-
 * independent key (0305:171, no DELETE grant), so a receipted permission refusal BURNS the
 * key — the permitted manager resending the identical command from the same tablet gets
 * `duplicate`, and `sync.ts:583-601` («ALL FOUR CLEAR THE OUTBOX ROW») makes the tablet
 * drop the correction for good. `sync.service.ts:723-742` restricts `SyncCommandRejected`
 * to refusals «decidable from the command's own already-validated shape»; a grant is not
 * one. So this file pins: the batch is PRE-SCANNED, and if any command needs a code the
 * session lacks the WHOLE request is `403 PermissionDenied` with `details.required`
 * naming the code, no receipt is written for ANY command, nothing is applied, and the same
 * key applies later under a permitted session (case 6 — the burned-key proof).
 *
 * ## The load-bearing assertion is the READ-BACK, never the status
 *
 * The outbox's from-to correction (`applyOfflineAdjustment`, `offline-capture.ts:486-
 * 600`) writes NO `attendance_adjustment` row (PD-257 — the from-to correction lands on
 * `manual_in_at`/`manual_out_at`/`device_seconds`, two of PD-156's seven version-bumping
 * columns, and INSERTs or reuses a `punch_pair`). So "not applied" is asserted where that
 * write would show: `attendance_record.version` and `device_seconds` unchanged, no
 * `punch_pair` for the person, and no receipt with `result = 'applied'` under the
 * command's key. A `to_seconds` adjustment is NOT used here on purpose: `sync.service.ts:
 * 667-675` rejects every `to_seconds` command deterministically BEFORE any permission
 * question could arise, so it would come back `rejected` today and the case would be green
 * for a reason unrelated to permissions (§2.5 A's "red for the right reason").
 *
 * ## The controls
 *
 * The fix must not over-tighten capture: a `manage`-only session's `manual_entry` still
 * applies (case 2). The mirror: an `adjustment.create`-only session's `adjustment` applies
 * and its `manual_entry` is refused (case 3) — today that session is refused AT THE DOOR
 * by the route's single code, so case 3's refusal half is green for the WRONG reason
 * (recorded in its own `it()` title) and its apply half is red. A session holding both
 * codes applies a mixed batch (case 4) — the control that the flip pattern is an OR at the
 * door and an AND per command.
 *
 * ## Sources
 *
 * PD-210 `DECISIONS.md:469` · PD-211 `:470` · PD-266 `:552` · PD-187 `:412` (no new codes:
 * both exist at `api/test/authz/matrix.ts:282-284`) · PD-178 `:403` (201 iff a NEW receipt
 * row was written, whatever its result) · PD-257 · `sync.ts:481-508`, `:583-601` ·
 * `sync.controller.ts:20-33` · `sync.service.ts:40-60`, `:616-700`, `:723-760` ·
 * `permission.guard.ts:137` · `0305:172-206` · `offline-capture.ts:486-600`.
 *
 * ## ORCHESTRATION §2.5 A, one line each
 *
 *   · Red for the right reason: case 1 reads an `applied` receipt and a bumped `version`
 *     off a `manage`-only session — the permission hole, not a 404 and not a fixture error.
 *   · Reaches the writer: every row asserted (`sync_outbox_receipt`, `attendance_record`,
 *     `punch_pair`) is written by `replayOutbox` → `applyOfflineAdjustment`; the fixtures
 *     seed the record, the tablet, the slice and the reason code — the SUBJECT, never a
 *     receipt or a pair.
 *   · Golden not from the SUT: 28,800 s is a test input; the version sequence is the
 *     trigger's own counter (`0301:91`, `:320-326`); the codes are `matrix.ts:282-284`'s.
 *   · Negative control reachable: cases 2 and 4 prove the same command shapes DO apply for
 *     a permitted session, so a refusal cannot be a broken fixture.
 *   · Pins sourced: 201/200 per PD-178; `PermissionDenied`/`details.required` per
 *     `permission.guard.ts:150` and `fal-c3b-paste-money.spec.ts:267-272`'s landed
 *     assertion; `rejected`+`rejection_reason` per `0305:194-195`.
 *   · Tenancy probe: none added — the route registers nothing new, and `tenancy-probe.
 *     spec.ts` already probes `POST /api/sync/outbox` from a second entity.
 *
 * `asStaffWith(codes)` (`api/test/support/app.ts`, added with P3-FAL-C3b-04) mints a
 * session holding exactly the listed codes on the default entity; `asStaff()` holds all
 * thirteen (PD-164) and could not see any of this.
 */

const MANAGE = 'attendance.attendance_record.manage'
const ADJUST = 'attendance.adjustment.create'

const RECORD_DATE = dateOf(JULY, 15)
const MANUAL_DATE = dateOf(JULY, 16)
const SECOND_MANUAL_DATE = dateOf(JULY, 17)
const SEEDED_DEVICE_SECONDS = 28_800

type World = {
  contractId: string
  departmentId: string
  siteId: string
  personId: string
  recordId: string
  deviceId: string
  sliceId: string
  reasonCodeId: string
}

type RecordImage = {
  version: number
  device_seconds: number
}

type ReceiptImage = {
  result: string
  applied_at: string | null
  rejection_reason: string | null
}

function requireDepartmentId(contract: { departmentId: string | null }): string {
  if (contract.departmentId === null) {
    throw new Error('outbox-adjustment-permission: seedContractFixture returned a NULL departmentId (fixture error)')
  }
  return contract.departmentId
}

/** PD-137: roster cover, or the record lands out_of_roster and every read-back compares
 *  withheld zeroes. One record on RECORD_DATE (the adjustment's target), no record on the
 *  two manual-entry dates (a manual_entry over an existing record would 409 for a reason
 *  unrelated to permissions). */
async function seedWorld(): Promise<World> {
  const contract = await seedContractFixture()
  const departmentId = requireDepartmentId(contract)
  await seedRosterCoverFixture({ contractIds: [contract.id], period: JULY, hours: 8 })
  const record = await seedAttendanceRecordFixture({
    employmentContractId: contract.id,
    departmentId,
    entryDate: RECORD_DATE,
    deviceSeconds: SEEDED_DEVICE_SECONDS,
    payableSeconds: SEEDED_DEVICE_SECONDS,
    sourceFlag: 'يدوي',
    // PD-673 R7 amends PD-256/PD-618/PD-619: a from-to correction no longer supersedes DEVICE
    // segments — it is refused 409 «استخدم T-6» and superseding device evidence became a T-6 act.
    // The outbox's only adjustment today IS a from-to correction, so the route that still carries
    // this file's subject (who may apply it, and what the re-check then does) is a TYPED day: a
    // correction replaces a typed segment by superseding it, which is the normal path.
    // `a from-to over a DEVICE day is refused and names T-6` below pins the new refusal so the
    // old premise cannot come back silently.
    segments: [
      {
        inAt: `${RECORD_DATE}T12:00:00+03:00`,
        outAt: `${RECORD_DATE}T20:00:00+03:00`,
        origin: 'supervisor_typed',
      },
    ],
  })
  expect(record.version, 'INSERT starts at 1 (0301:91)').toBe(1)
  expect(record.outOfRoster, 'PD-137 — the cover above must make the record in-roster').toBe(false)
  const device = await ensureSyncDeviceClientFixture({ siteId: contract.siteId, departmentId })
  const slice = await seedReferenceSliceFixture({
    siteId: contract.siteId,
    departmentId,
    issuedTo: device.id,
    coversFrom: dateOf(JULY, 1),
    coversTo: dateOf(JULY, 31),
  })
  const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'FIX07_OUTBOX' })
  return {
    contractId: contract.id,
    departmentId,
    siteId: contract.siteId,
    personId: record.personId,
    recordId: record.id,
    deviceId: device.id,
    sliceId: slice.id,
    reasonCodeId,
  }
}

/** The ONE adjustment shape the outbox can apply today: a from-to correction (sync.service.ts:
 *  667-675 rejects every `to_seconds` command before permissions could matter). 07:00→16:00
 *  is a 32,400 s day, deliberately ≠ the seeded 28,800 so "not applied" is a comparison. */
function adjustmentCommand(world: World, key: string, expectedVersion: number): SyncCommandInput {
  return {
    idempotency_key: key,
    kind: 'adjustment',
    captured_at: ammanInstant(RECORD_DATE, '19:00'),
    reference_slice_id: world.sliceId,
    attendance_record_id: world.recordId,
    payload: {
      // PD-673 R8 retires `kind: 'correction'` for new rows — a correction of WHAT HAPPENED is a
      // segment change — and sync.service.ts refuses that spelling per command with its own
      // receipt (never a batch 400). The re-timing arm this route still carries is `repair`: the
      // T-6 shape, `in_at`/`out_at` on the day. `a retired correction is refused per command`
      // below pins the refusal so the old premise cannot come back silently.
      kind: 'repair',
      in_at: '07:00',
      out_at: '16:00',
      reason_code_id: world.reasonCodeId,
      note: null,
      override_id: null,
      expected_version: expectedVersion,
    },
  }
}

function manualEntryCommand(world: World, key: string, entryDate: string, withReason = true): SyncCommandInput {
  return {
    idempotency_key: key,
    kind: 'manual_entry',
    captured_at: ammanInstant(entryDate, '17:00'),
    reference_slice_id: world.sliceId,
    payload: {
      contract_id: world.contractId,
      entry_date: entryDate,
      in_at: '08:00',
      out_at: '16:00',
      accepted_suggestion: false,
      suggested_seconds: null,
      reason_code_id: withReason ? world.reasonCodeId : null,
      note: null,
    },
  }
}

async function readRecord(id: string): Promise<RecordImage> {
  const { rows } = await ownerPool().query<RecordImage>(
    `SELECT version, device_seconds
       FROM attendance_record WHERE id = $1`,
    [id],
  )
  const row = rows[0]
  if (!row) throw new Error(`outbox-adjustment-permission: no attendance_record ${id}`)
  return row
}

async function countPairs(personId: string): Promise<number> {
  const { rows } = await ownerPool().query<{ n: string }>(
    'SELECT count(*)::text AS n FROM punch_pair WHERE person_id = $1',
    [personId],
  )
  return Number(rows[0]?.n ?? '0')
}

async function countRecordsOn(contractId: string, entryDate: string): Promise<number> {
  const { rows } = await ownerPool().query<{ n: string }>(
    'SELECT count(*)::text AS n FROM attendance_record WHERE employment_contract_id = $1 AND entry_date = $2::date',
    [contractId, entryDate],
  )
  return Number(rows[0]?.n ?? '0')
}

async function readReceipt(key: string): Promise<ReceiptImage | undefined> {
  const { rows } = await ownerPool().query<ReceiptImage>(
    'SELECT result, applied_at::text AS applied_at, rejection_reason FROM sync_outbox_receipt WHERE idempotency_key = $1',
    [key],
  )
  return rows[0]
}

type HttpResponse = { status: number; body: unknown; text: string }

function rowFor(response: HttpResponse, key: string): SyncOutboxResult | undefined {
  const body = response.body as Partial<SyncOutboxReplayResponse>
  return body.rows?.find((row) => row.idempotency_key === key)
}

/**
 * The two admitted refusal shapes (see the header). Fails on: a 500; a 403 naming the
 * WRONG code; a 2xx whose row for `key` is `applied`, `duplicate` or `conflict_queued`;
 * a `rejected` row whose reason does not name the code. Then the durable half: no
 * `applied` receipt exists under the key.
 */
async function expectRefusedNaming(response: HttpResponse, key: string, code: string): Promise<void> {
  // PD-283: the whole request is refused BEFORE any write — a 403 naming the code, and NO
  // receipt under the command's key (a receipt is write-once and would burn the key).
  expect(response.status, `a permission refusal is a 403 before any write, never ${response.status}: ${response.text}`).toBe(403)
  const envelope = response.body as ErrorEnvelope
  expect(envelope.code, response.text).toBe('PermissionDenied')
  expect(envelope.details?.['required'], `the 403 must name ${code}`).toEqual([code])
  const receipt = await readReceipt(key)
  expect(receipt, 'no receipt of ANY result may exist for a refused command — the key must stay usable (PD-283)').toBeUndefined()
}

function expectAppliedRow(response: HttpResponse, key: string): SyncOutboxResult {
  expect(response.status, response.text).toBe(201)
  const row = rowFor(response, key)
  expect(row, `a receipt row for ${key} must come back`).toBeDefined()
  if (!row) throw new Error('unreachable')
  expect(row.result, `expected applied, got ${JSON.stringify(row)}`).toBe('applied')
  expect(typeof row.record_id, 'record_id is present on applied').toBe('string')
  return row
}

const SETTINGS = { otAuthorizationGateFrom: null, syncStalenessWindowDays: 7 } as const

describe('outbox-adjustment-permission.spec.ts — P3-FIX-07 / PD-211: the outbox re-checks attendance.adjustment.create per command', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  it('case 1 — a manage-only session posting a from-to adjustment is REFUSED naming adjustment.create; the record, its version and the pair table are untouched', async () => {
    await withAttendanceSettings(SETTINGS, async () => {
      const world = await seedWorld()
      const before = await readRecord(world.recordId)
      expect(before.version).toBe(1)
      // PD-673 R1: the record is segment-backed, so it starts with its own typed segment. The
      // refusal must leave THAT one alone and add nothing — which is what the pair count and the
      // image below together prove.
      expect(await countPairs(world.personId), 'the seeded record carries its own segment (R1)').toBe(1)

      const key = 'p3-fix07-manage-only-adjustment-key-1'
      const agent: Agent = (await app.asStaffWith([MANAGE])).agent
      const body: SyncOutboxInput = { device_client_id: world.deviceId, commands: [adjustmentCommand(world, key, 1)] }
      const response = await agent.post('/api/sync/outbox').send(body)

      await expectRefusedNaming(response, key, ADJUST)

      const after = await readRecord(world.recordId)
      expect(after.version, 'a refused correction bumps nothing (0301:320-326)').toBe(before.version)
      expect(after.device_seconds, 'the seeded clock stands').toBe(SEEDED_DEVICE_SECONDS)
      // R1: the record already carries its own typed segment, so "nothing was written" is the
      // count standing still — the refusal must add no pair of its own.
      expect(await countPairs(world.personId), 'the refusal inserted no punch_pair of its own').toBe(1)
    })
  })

  it('case 2 (control) — a manage-only session posting a manual_entry still APPLIES: the fix must not over-tighten capture', async () => {
    await withAttendanceSettings(SETTINGS, async () => {
      const world = await seedWorld()
      const key = 'p3-fix07-manage-only-manual-entry-key-1'
      const agent: Agent = (await app.asStaffWith([MANAGE])).agent
      const body: SyncOutboxInput = {
        device_client_id: world.deviceId,
        commands: [manualEntryCommand(world, key, MANUAL_DATE)],
      }
      const response = await agent.post('/api/sync/outbox').send(body)
      expectAppliedRow(response, key)
      expect(await countRecordsOn(world.contractId, MANUAL_DATE), 'the capture landed').toBe(1)
      const receipt = await readReceipt(key)
      expect(receipt?.result).toBe('applied')
      expect(receipt?.applied_at).not.toBeNull()
    })
  })

  it('case 2b — a manual_entry without a reason is receipted as rejected, remains visible to T-11, and writes no record (MA-2)', async () => {
    await withAttendanceSettings(SETTINGS, async () => {
      const world = await seedWorld()
      const key = 'p3-maa-offline-manual-no-reason'
      const agent = (await app.asStaff()).agent
      const response = await agent.post('/api/sync/outbox').send({
        device_client_id: world.deviceId,
        commands: [manualEntryCommand(world, key, '2026-07-18', false)],
      } satisfies SyncOutboxInput)

      expect(response.status, response.text).toBe(201)
      const row = rowFor(response, key)
      expect(row?.result).toBe('rejected')
      expect(row?.rejection_reason).toContain('ReasonRequired')
      expect(await countRecordsOn(world.contractId, '2026-07-18')).toBe(0)

      const receipt = await readReceipt(key)
      expect(receipt?.result).toBe('rejected')
      expect(receipt?.rejection_reason).toContain('ReasonRequired')
      const status = await agent.get(`/api/sync/status?device_client_id=${world.deviceId}`)
      expect(status.status, status.text).toBe(200)
      const statusRow = (status.body as { rows: Array<{ idempotency_key: string; rejection_reason: string | null }> }).rows
        .find((candidate) => candidate.idempotency_key === key)
      expect(statusRow?.rejection_reason).toContain('ReasonRequired')
    })
  })

  it('case 3a — an adjustment.create-only session posting the same from-to adjustment APPLIES (today: refused at the door by the single route code — red)', async () => {
    await withAttendanceSettings(SETTINGS, async () => {
      const world = await seedWorld()
      const key = 'p3-fix07-adjust-only-adjustment-key-1'
      const agent: Agent = (await app.asStaffWith([ADJUST])).agent
      const body: SyncOutboxInput = { device_client_id: world.deviceId, commands: [adjustmentCommand(world, key, 1)] }
      const response = await agent.post('/api/sync/outbox').send(body)

      const row = expectAppliedRow(response, key)
      expect(row.record_id).toBe(world.recordId)
      const after = await readRecord(world.recordId)
      expect(after.version, 'ONE bump for the segment retiming and device duration update').toBe(2)
      expect(after.device_seconds, '07:00→16:00 composed by the writer, never retyped here').toBe(
        (Date.parse(ammanInstant(RECORD_DATE, '16:00')) - Date.parse(ammanInstant(RECORD_DATE, '07:00'))) / 1000,
      )
      const activePair = await ownerPool().query<{ in_at: Date; out_at: Date }>(
        `SELECT pp.in_at, pp.out_at
           FROM punch_pair pp
          WHERE pp.employment_contract_id = $1 AND pp.entry_date = $2::date
            AND pp.superseded_by_pair_id IS NULL AND pp.held_by_item_id IS NULL
            AND pp.out_at IS NOT NULL
          ORDER BY pp.in_at`,
        [world.contractId, RECORD_DATE],
      )
      expect(activePair.rows).toHaveLength(1)
      expect(activePair.rows[0]?.in_at.getTime()).toBe(new Date(ammanInstant(RECORD_DATE, '07:00')).getTime())
      expect(activePair.rows[0]?.out_at.getTime()).toBe(new Date(ammanInstant(RECORD_DATE, '16:00')).getTime())
      // R8 + R2: the repair INSERTS its replacement segment and the earlier one stays readable as
      // evidence (superseded, never deleted), so the pair count is the original typed segment
      // plus the new one.
      expect(await countPairs(world.personId), 'the repair INSERTed its pair beside the original').toBe(2)
    })
  })

  it('case 3b — an adjustment.create-only session posting a manual_entry is REFUSED naming manage — a 403 with NO receipt (today: also a 403, but naming manage from the single route code — the details.required assertion is what turns red)', async () => {
    await withAttendanceSettings(SETTINGS, async () => {
      const world = await seedWorld()
      const key = 'p3-fix07-adjust-only-manual-entry-key-1'
      const agent: Agent = (await app.asStaffWith([ADJUST])).agent
      const body: SyncOutboxInput = {
        device_client_id: world.deviceId,
        commands: [manualEntryCommand(world, key, MANUAL_DATE)],
      }
      const response = await agent.post('/api/sync/outbox').send(body)
      await expectRefusedNaming(response, key, MANAGE)
      expect(await countRecordsOn(world.contractId, MANUAL_DATE), 'no capture landed').toBe(0)
    })
  })

  it('case 4 (control) — a session holding BOTH codes applies a mixed outbox: one manual_entry and one adjustment, both receipted applied', async () => {
    await withAttendanceSettings(SETTINGS, async () => {
      const world = await seedWorld()
      const manualKey = 'p3-fix07-both-codes-manual-entry-key-1'
      const adjustKey = 'p3-fix07-both-codes-adjustment-key-1'
      const agent: Agent = (await app.asStaffWith([MANAGE, ADJUST])).agent
      const body: SyncOutboxInput = {
        device_client_id: world.deviceId,
        commands: [manualEntryCommand(world, manualKey, SECOND_MANUAL_DATE), adjustmentCommand(world, adjustKey, 1)],
      }
      const response = await agent.post('/api/sync/outbox').send(body)
      expectAppliedRow(response, manualKey)
      expectAppliedRow(response, adjustKey)
      const replay = response.body as SyncOutboxReplayResponse
      expect(replay.total_row_count, 'INV-9 — two commands, two rows').toBe(2)
      expect(replay.totals.applied).toBe(2)
      expect(await countRecordsOn(world.contractId, SECOND_MANUAL_DATE)).toBe(1)
      expect((await readRecord(world.recordId)).version).toBe(2)
    })
  })

  it('case 5 — a manage-only session posting a MIXED batch (manual_entry + adjustment) is refused WHOLE, before any write: 403 naming adjustment.create, no receipt under EITHER key, the manual_entry not captured (PD-283 pre-scan)', async () => {
    await withAttendanceSettings(SETTINGS, async () => {
      const world = await seedWorld()
      const manualKey = 'p3-fix07-mixed-manage-only-manual-entry-key-1'
      const adjustKey = 'p3-fix07-mixed-manage-only-adjustment-key-1'
      const agent: Agent = (await app.asStaffWith([MANAGE])).agent
      const body: SyncOutboxInput = {
        device_client_id: world.deviceId,
        // manual_entry FIRST: a per-command loop without a pre-scan would apply it before
        // reaching the adjustment — that ordering is what makes «before any write» falsifiable.
        commands: [manualEntryCommand(world, manualKey, SECOND_MANUAL_DATE), adjustmentCommand(world, adjustKey, 1)],
      }
      const response = await agent.post('/api/sync/outbox').send(body)
      await expectRefusedNaming(response, adjustKey, ADJUST)
      expect(await readReceipt(manualKey), 'the entitled command in the same batch is NOT receipted either — nothing was written').toBeUndefined()
      expect(await countRecordsOn(world.contractId, SECOND_MANUAL_DATE), 'the manual_entry was not captured').toBe(0)
      expect((await readRecord(world.recordId)).version, 'the adjustment moved nothing').toBe(1)
    })
  })

  it('case 6 — the burned-key proof: the key a manage-only session was refused on is still usable — the SAME command under a both-codes session then APPLIES (PD-283, sync.ts:583-601)', async () => {
    await withAttendanceSettings(SETTINGS, async () => {
      const world = await seedWorld()
      const key = 'p3-fix07-burned-key-adjustment-key-1'
      const denied: Agent = (await app.asStaffWith([MANAGE])).agent
      const first = await denied.post('/api/sync/outbox').send({ device_client_id: world.deviceId, commands: [adjustmentCommand(world, key, 1)] } satisfies SyncOutboxInput)
      await expectRefusedNaming(first, key, ADJUST)

      const permitted: Agent = (await app.asStaffWith([MANAGE, ADJUST])).agent
      const second = await permitted.post('/api/sync/outbox').send({ device_client_id: world.deviceId, commands: [adjustmentCommand(world, key, 1)] } satisfies SyncOutboxInput)
      expectAppliedRow(second, key)
      expect((await readRecord(world.recordId)).version, 'the correction landed under the ORIGINAL key').toBe(2)
      const receipt = await readReceipt(key)
      expect(receipt?.result, 'the one receipt under the key is the applied one').toBe('applied')
    })
  })
})
