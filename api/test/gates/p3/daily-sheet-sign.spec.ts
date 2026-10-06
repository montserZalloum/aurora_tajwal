import {
  DOMAIN_ERROR_CODES,
  type DailySheetRow,
  type ErrorEnvelope,
  type FieldError,
  type GridResponse,
  type SyncCommandInput,
  type SyncOutboxInput,
  type SyncOutboxReplayResponse,
  type SyncOutboxResult,
} from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ammanInstant } from '../../fixtures/corpus/index.js'
import { seedReasonCode, seedUser } from '../../fixtures/p0/index.js'
import { seedContractFixture, seedOrgFixture } from '../../fixtures/p1/index.js'
import { JULY, dateOf, seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import {
  ensureSyncDeviceClientFixture,
  seedAttendanceRecordFixture,
  seedAttendanceRuleLayer,
  seedDailySheetFixture,
  seedReferenceSliceFixture,
} from '../../fixtures/p3/index.js'
import { seedChainFixture, seedStationActor, type StationActorFixture } from '../../fixtures/p6/index.js'
import { ownerPool } from '../../setup.js'
import { createClassificationRunner } from '../../../src/operations/classification/index.js'
import { drainRefreshQueue } from '../../../src/operations/rostering/index.js'
import { withTransaction } from '../../../src/platform/db/tx.js'
import {
  createTestApp,
  seedSecondLegalEntity,
  type SecondLegalEntity,
  type TestApp,
} from '../../support/app.js'

let app: TestApp

/**
 * P3-T27 — THE SUPERVISOR'S SIGNATURE, online and offline (FR-ATT-7; `0305_daily_sheet_sync.sql`;
 * PD-145). Re-pinned by PD-656: a sign without a valid attendance chain is refused with
 * `ApprovalChainMissing`, and the sheet remains open. The orchestrator's falsifier, written FIRST (PD-179; tasks.md P3-T27: «the
 * orchestrator writes it FIRST»). Two routes, one act:
 *
 *   · `POST /api/daily-sheets/{id}/sign` `{signed_by, note}` (`signSheetSchema`, sync.ts:415-424)
 *     — T-2's sign-off (`T02DailySheet.tsx:467-470`, `useSignSheet`, sheets.ts:160-181).
 *   · the `sheet_sign` command replayed through the LANDED `POST /api/sync/outbox`
 *     (sync.ts:518-535) — T-10's sign-off (`app/src/pwa/capture.ts:92-101`).
 *
 * ## Where the red comes from
 *
 * ONLINE: `SyncModule` registers `SyncController` only (`sync.module.ts`); `createDailySheetService()`
 * throws `owedBy('DailySheetService', 'P3-T26/T27')` (`sync.factories.ts`). Every online request
 * below answers Nest's router-miss 404 (`Cannot POST /api/daily-sheets/…/sign`) in the real
 * envelope today; every assertion states the FUTURE 200/409/422/404/403.
 *
 * OFFLINE: the route exists (P3-T13). Per PD-658, a domain refusal from the sheet-sign
 * transaction becomes a durable `rejected` receipt and later commands in the same outbox keep
 * processing; malformed slice/tenant claims still fail the batch without burning a key.
 *
 * ## What this file guards (the rulings it builds to)
 *
 *   1. **200 with the UPDATED `DailySheetRow`** (PD-326): the client has typed the answer as the
 *      row since P3-T15 (sheets.ts:160-168); the `DailySheetService.sign` interface was corrected
 *      from the print view to match. Exactly the row's 15 keys — no `trace_id` (a signature is not
 *      money-producing; CONVENTIONS §4 binds `totals.actual`, which the row does not carry).
 *   2. **`supervisor_signed_at` is the SERVER's `now()` online** (signSheetSchema's own doc:
 *      «online it is now(), offline it is the command's captured_at» — sync.ts:398-404), rendered
 *      as an ISO instant with an offset or `Z` (PD-321 §2, the `instantString` regex,
 *      `enums.ts:485-489`); **and EXACTLY `captured_at` offline** (sync.ts:530-534).
 *   3. **A signed sheet cannot be signed again** — 409 `DailySheetAlreadySigned`, `details
 *      {daily_sheet_id, status, supervisor_signed_by}` (PD-326; `errors.ts`), the row unchanged;
 *      offline the same condition is a `rejected` receipt whose reason names the status.
 *   4. **`signed_by` is a CLAIM the server resolves** (sync.ts:406-410): null → the session's own
 *      account; an id must name a `user_account` in the caller's legal entity, `realm 'staff'`,
 *      `status 'active'` — else 422 `ValidationFailed` on path `signed_by` (`validation.pipe.ts:
 *      25-41`'s `details.fields[]` shape). A foreign-entity account reads EXACTLY like a missing
 *      one — one message, no existence leak.
 *   5. **The lock comes from the server** (PD-244; T02DailySheet.tsx:459): after the sign, T-1's
 *      `GET /attendance/grid` reports the day's cells `locked: true` (`isLockedStatus`,
 *      grid-support.ts:189) and the neighbouring day's `false`.
 *   6. **One `audit_event`** `{entity_type 'daily_sheet', entity_id, action 'approve'}` per
 *      signature, online and offline (PD-326; `createAuditWriter()`, queue.service.ts:393-406's
 *      idiom; `'approve'` is in `0004_audit.sql:52-54`'s closed CHECK).
 *   7. **The offline act CREATES the row** by `(department_id, sheet_date)` when none exists —
 *      the contract's own premise (sync.ts:518-528: «the sheet the supervisor signed may not exist
 *      on the server at all») — PD-323 b; `site_id` copied from the department; the receipt
 *      carries `daily_sheet_id` and no `attendance_record_id` (`0305:201-206`'s CHECK).
 *   8. **The pre-scan names `attendance.attendance_record.manage` for `sheet_sign`** (PD-283's
 *      per-command AND; PD-322): an `adjustment.create`-only session is refused as a WHOLE with
 *      403 `PermissionDenied`, `details.required = ['attendance.attendance_record.manage']`, and NO
 *      receipt is written. Today `requiredPermissionCodeFor('sheet_sign')` is `null`
 *      (sync.service.ts:757-765), so that session reaches the dispatcher and is receipted —
 *      the 403 assertion is what turns red.
 *   9. **Guards** (PD-322; `permission.guard.ts:49-56`): the online sign is behind
 *      `attendance.attendance_record.manage` ALONE (T-2/T-10's code, screens.ts:102;
 *      `site_supervisor: A`, matrix.ts:1247); `attendance.signed_sheet.read` (T-9's code) reads
 *      and prints but never signs.
 *  10. **Tenancy** (ORCHESTRATION §2.5 A): by-id → 404 in the envelope for a second-entity
 *      session naming an entity-1 sheet, the row still `open`; offline, an entity-2 device naming
 *      an entity-1 department gets a `rejected` receipt («does not exist») and no entity-1 row.
 *
 * ## Pins, sourced
 *
 *   · `200` — PD-326 (the precedent PD-318 set for a POST that mutates an existing row: `pair`,
 *     `rerun`). `409` — `DOMAIN_ERROR_CODES.DailySheetAlreadySigned` (errors.ts). `422` —
 *     `validation.pipe.ts:33`, `strictObject` refuses an extra field; `noteText` is `nullable().
 *     default(null)` (sync.ts:69) and `signed_by` is `id.nullable().default(null)` (sync.ts:421), so
 *     an EMPTY body is a valid sign. `404` — the scoped read's own «does not exist»
 *     (`notFoundOn404`, sync-support.ts:57-62). `403` — `PermissionDenied` with
 *     `details.required` (`outbox-adjustment-permission.spec.ts:293-294`'s shape).
 *   · `201`/`200` on the outbox — PD-178 (a NEW receipt, whatever its result, is 201; an all-
 *     duplicate resend is 200).
 *   · The audit action `'approve'` — PD-326; the CHECK admits it (`0004_audit.sql:52-54`).
 *   · `daily_sheet_status_matches_signatures` (`0305:66-69`): a signed row carries a signer;
 *     `supervisor_signature_complete` (`0305:60-61`): `_by` and `_at` move together.
 *
 * ## Golden numbers — none
 *
 * Dates are this file's own inputs (JULY, days 14/15/16/17 — under `seedRosterCoverFixture`'s
 * whole-month cover, so the one manual entry in case 11 is in-roster, PD-137). No number is
 * taken from the SUT.
 *
 * ## Boundary (PD-152)
 *
 * `daily-sheet-list.spec.ts` owns the list and the materialising read (PD-323 a);
 * `daily-sheet-print.spec.ts` owns the print view; `sync-replay-idempotent`/`offline-week` own the
 * `manual_entry`/`adjustment` halves of the outbox. This file owns the SIGNATURE and nothing else.
 *
 * ## Seeding is per `it()` (PD-147, PD-173) — truncation runs per TEST; no session is minted
 * in `beforeAll`. The second `legal_entity` is the one row truncation keeps, so it is seeded
 * once and `cleanup()`ed in `afterAll` (`tenancy-probe.spec.ts:100-110`'s shape).
 */

const MANAGE = 'attendance.attendance_record.manage'
const SIGNED_SHEET_READ = 'attendance.signed_sheet.read'
const ADJUST = 'attendance.adjustment.create'

/** PD-321 §2 / `instantString` (`enums.ts:485-489`) — the wire form every instant must take. */
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?([.]\d+)?(Z|[+-]\d{2}:\d{2})$/

/** `DailySheetRow` (sync.ts:159-180), sorted — the EXACT key set the sign answers with. */
const DAILY_SHEET_ROW_KEYS = [
  'client_signed_at',
  'client_signed_by',
  'created_at',
  'department_id',
  'document_key',
  'id',
  'legal_entity_id',
  'note',
  'sheet_date',
  'site_id',
  'status',
  'supervisor_signed_at',
  'supervisor_signed_by',
  'template_id',
  'updated_at',
] as const

const SHEET_DATE = dateOf(JULY, 14)
const OFFLINE_DATE = dateOf(JULY, 15)
const BATCH_DATE = dateOf(JULY, 16)
const NEIGHBOUR_DAY = 17
const SHEET_DAY = 14

/** `sync-replay-idempotent.spec.ts:159-169`'s helper, replicated per file (R-21). `allowed` lists
 *  every status the request may legitimately answer, TODAY (the router-miss 404) or once T27
 *  lands; 500 is excluded unconditionally — a registered route that 500s is the `scoped()`+ORDER
 *  BY trap (tasks.md P3-T26 F4) or a constraint violation wearing a bug's clothes. */
function assertSanity(response: { status: number; text: string }, allowed: readonly number[]): void {
  expect(allowed, response.text).toContain(response.status)
  expect(
    response.status,
    'a registered route that 500s is the scoped()+ORDER BY trap or a CHECK violation (0305:60-72) — not this file\'s subject',
  ).not.toBe(500)
}

type SheetImage = {
  id: string
  legal_entity_id: string
  site_id: string
  department_id: string
  sheet_date: string
  status: string
  supervisor_signed_by: string | null
  supervisor_signed_at: Date | null
  note: string | null
  updated_at: Date
}

async function readSheet(id: string): Promise<SheetImage | undefined> {
  const { rows } = await ownerPool().query<SheetImage>(
    `SELECT id, legal_entity_id, site_id, department_id, sheet_date::text AS sheet_date, status,
            supervisor_signed_by, supervisor_signed_at, note, updated_at
       FROM daily_sheet WHERE id = $1`,
    [id],
  )
  return rows[0]
}

async function readSheetByKey(departmentId: string, sheetDate: string): Promise<SheetImage | undefined> {
  const { rows } = await ownerPool().query<SheetImage>(
    `SELECT id, legal_entity_id, site_id, department_id, sheet_date::text AS sheet_date, status,
            supervisor_signed_by, supervisor_signed_at, note, updated_at
       FROM daily_sheet WHERE department_id = $1 AND sheet_date = $2::date`,
    [departmentId, sheetDate],
  )
  return rows[0]
}

async function countSheets(): Promise<number> {
  const { rows } = await ownerPool().query<{ n: string }>('SELECT count(*)::text AS n FROM daily_sheet')
  return Number(rows[0]?.n ?? '0')
}

type AuditImage = { id: string; actor_id: string | null; action: string }

/** Read across the monthly partitions through the parent (`queue-actions.spec.ts:142-155`). */
async function auditEventsFor(sheetId: string): Promise<AuditImage[]> {
  const { rows } = await ownerPool().query<AuditImage>(
    `SELECT id, actor_id, action FROM audit_event
      WHERE entity_type = 'daily_sheet' AND entity_id = $1 ORDER BY at`,
    [sheetId],
  )
  return rows
}

type ReceiptImage = {
  result: string
  daily_sheet_id: string | null
  attendance_record_id: string | null
  rejection_reason: string | null
  rejection_details: unknown | null
  applied_at: Date | null
}

async function readReceipt(idempotencyKey: string): Promise<ReceiptImage | undefined> {
  const { rows } = await ownerPool().query<ReceiptImage>(
    `SELECT result, daily_sheet_id, attendance_record_id, rejection_reason, rejection_details, applied_at
       FROM sync_outbox_receipt WHERE idempotency_key = $1`,
    [idempotencyKey],
  )
  return rows[0]
}

function requireDepartmentId(contract: { departmentId: string | null }): string {
  if (contract.departmentId === null) {
    throw new Error('daily-sheet-sign fixture: seedContractFixture returned a NULL departmentId — a fixture error, not a red test')
  }
  return contract.departmentId
}

type World = {
  contractId: string
  personId: string
  departmentId: string
  siteId: string
  deviceId: string
  sliceId: string
  reasonCodeId: string
  route: string[]
  preparer: StationActorFixture
}

/** A covered contract in one department (`seedRosterCoverFixture` rosters every day of JULY as
 *  8 h work — PD-137, so case 11's manual entry is in-roster), the tablet, and the slice it was
 *  handed (`outbox-adjustment-permission.spec.ts:163-195`'s shape, minus the record). */
async function seedWorld(options: { chain?: boolean } = {}): Promise<World> {
  const org = await seedOrgFixture()
  const contract = await seedContractFixture({ siteId: org.siteId, departmentId: org.openDepartmentId })
  const departmentId = requireDepartmentId(contract)
  const preparer = await seedStationActor(app, {
    roleCode: 'site_supervisor',
    scopes: [
      { kind: 'department', ref: departmentId },
      { kind: 'legal_entity', ref: org.legalEntityId },
    ],
    permissions: ['attendance.attendance_record.manage', 'workflow.approval.act', 'workflow.approval.read'],
  })
  await seedRosterCoverFixture({ contractIds: [contract.id], period: JULY, hours: 8 })
  const activeRule = await ownerPool().query<{ id: string }>(
    `SELECT id FROM rule_set
      WHERE legal_entity_id = $1 AND kind = 'system' AND status = 'active'
        AND effective_from <= $2::date AND ($3::date < effective_to OR effective_to IS NULL)
      LIMIT 1`,
    [org.legalEntityId, SHEET_DATE, OFFLINE_DATE],
  )
  if (!activeRule.rows[0]) await seedAttendanceRuleLayer()
  // The positive sign cases begin with a clean department-day. The missing day in the
  // manual-entry case below is intentionally left empty so that command can resolve it.
  for (const entryDate of [SHEET_DATE, OFFLINE_DATE]) {
    await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId,
      entryDate,
      payableSeconds: 28_800,
      deviceSeconds: 28_800,
      segmentSeconds: 28_800,
    })
  }
  await createClassificationRunner().run(
    { scope: 'person', ref: contract.personId, period: JULY },
    {
      actorId: 'daily-sheet-sign-readiness-fixture',
      actorRole: 'system',
      realm: 'staff',
      requestId: 'daily-sheet-sign-readiness-fixture',
    },
  )
  await withTransaction((tx) => drainRefreshQueue(tx))
  const device = await ensureSyncDeviceClientFixture({ siteId: contract.siteId, departmentId })
  const slice = await seedReferenceSliceFixture({
    siteId: contract.siteId,
    departmentId,
    issuedTo: device.id,
    coversFrom: dateOf(JULY, 1),
    coversTo: dateOf(JULY, 31),
  })
  const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'T27MANUAL' })
  const chain = options.chain === false
    ? undefined
    : await seedChainFixture({
        scopeKind: 'client',
        scopeRef: org.clientId,
        clientApprovalEnabled: false,
        validFrom: '2026-01-01',
        stations: [
          { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor' },
          { sequence: 2, stationKind: 'custom', roleCode: 'department_head' },
        ],
      })
  return {
    contractId: contract.id,
    personId: contract.personId,
    departmentId,
    siteId: contract.siteId,
    deviceId: device.id,
    sliceId: slice.id,
    reasonCodeId,
    route: chain ? [chain.stations[1]!.id] : [],
    preparer,
  }
}

function sheetSignCommand(
  world: Pick<World, 'departmentId' | 'sliceId'> & Partial<Pick<World, 'route'>>,
  key: string,
  sheetDate: string,
  payload: { signed_by: string | null; route?: string[]; note: string | null } = { signed_by: null, note: null },
): SyncCommandInput {
  return {
    idempotency_key: key,
    kind: 'sheet_sign',
    captured_at: ammanInstant(sheetDate, '18:30'),
    reference_slice_id: world.sliceId,
    department_id: world.departmentId,
    sheet_date: sheetDate,
    payload: { ...payload, route: payload.route ?? world.route ?? [] },
  }
}

function manualEntryCommand(world: World, key: string, entryDate: string): SyncCommandInput {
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
      reason_code_id: world.reasonCodeId,
      note: null,
    },
  }
}

function rowFor(response: { body: unknown }, key: string): SyncOutboxResult | undefined {
  const body = response.body as SyncOutboxReplayResponse
  return body.rows?.find((row) => row.idempotency_key === key)
}

function fieldErrors(response: { body: unknown }): FieldError[] {
  const envelope = response.body as ErrorEnvelope
  const fields = envelope.details?.['fields']
  return Array.isArray(fields) ? (fields as FieldError[]) : []
}

describe('daily-sheet-sign.spec.ts — P3-T27: POST /api/daily-sheets/{id}/sign and the sheet_sign command (PD-322, PD-323 b, PD-326)', () => {
  let second: SecondLegalEntity

  beforeAll(async () => {
    app = await createTestApp()
    second = await seedSecondLegalEntity()
  })

  afterAll(async () => {
    await second?.cleanup()
    await app?.close()
  })

  function expectTenancy404(response: { status: number; body: unknown; text: string }, where: string): void {
    expect(response.status, `${where}: never 403 — a permission failure wearing 404's clothes (PD-164) — got ${response.status} (${response.text})`).not.toBe(403)
    expect(response.status, `${where}: a foreign-entity row is a row that does not exist — got ${response.status} (${response.text})`).toBe(404)
    const envelope = response.body as ErrorEnvelope
    expect(Object.keys(envelope).toSorted(), `${where}: the one error envelope, five keys`).toEqual([
      'code',
      'details',
      'message_ar',
      'message_en',
      'trace_id',
    ])
    expect(envelope.code, `${where}: error-envelope.filter.ts:53`).toBe('NotFoundException')
    // Distinguishes a genuine scoped miss from Nest's router-miss 404 («Cannot POST …»).
    expect(
      envelope.message_en,
      `${where}: expected the scoped read's own "… does not exist" text, not a router miss — got ${JSON.stringify(envelope.message_en)}`,
    ).toMatch(/does not exist/)
    expect(envelope.trace_id, `${where}: a failure with no trace id cannot be looked up later`).toBeTruthy()
  }

  describe('ONLINE — POST /api/daily-sheets/{id}/sign (RED on the router-miss 404 until T27 registers the controller)', () => {
    it('case 1 — an open sheet signed with {signed_by: null, note} → 200, the updated DailySheetRow, the server\'s own instant, one audit event, and the grid\'s cell lock the next read', async () => {
      const world = await seedWorld()
      const sheet = await seedDailySheetFixture({
        departmentId: world.departmentId,
        siteId: world.siteId,
        sheetDate: SHEET_DATE,
      })
      const before = await readSheet(sheet.id)
      expect(before, 'the fixture wrote the SUBJECT').toBeDefined()
      if (!before) return
      // Reaches the writer: the fixture leaves every outcome column empty (attendance-records.ts:
      // 1568-1585 — `open` ⇒ no signer, no instant), and no audit row exists yet.
      expect(before.status).toBe('open')
      expect(before.supervisor_signed_by).toBeNull()
      expect(before.supervisor_signed_at).toBeNull()
      expect(before.note).toBeNull()
      expect(await auditEventsFor(sheet.id)).toEqual([])

      const { agent, userAccountId } = world.preparer
      const lowerBound = Date.now() - 1_000
      const response = await agent
        .post(`/api/daily-sheets/${sheet.id}/sign`)
        .send({ signed_by: null, note: 'اعتمدت الكشف بعد المراجعة', route: world.route })
      const upperBound = Date.now() + 1_000
      assertSanity(response, [404, 200])
      expect(response.status, `expected 200 — got ${response.status} (${response.text})`).toBe(200)

      const body = response.body as DailySheetRow
      expect(Object.keys(body).toSorted(), 'PD-326: EXACTLY DailySheetRow\'s fifteen keys — no trace_id, no counts').toEqual([...DAILY_SHEET_ROW_KEYS])
      expect(body.id).toBe(sheet.id)
      expect(body.status).toBe('supervisor_signed')
      expect(body.supervisor_signed_by, 'signed_by null ⇒ the session\'s own account (PD-326 step 3)').toBe(userAccountId)
      expect(body.supervisor_signed_at, 'PD-321 §2: an ISO instant with an offset or Z').toMatch(INSTANT)
      const signedAt = Date.parse(body.supervisor_signed_at ?? '')
      expect(signedAt, 'online the instant is the SERVER\'s now() (sync.ts:398-400)').toBeGreaterThanOrEqual(lowerBound)
      expect(signedAt).toBeLessThanOrEqual(upperBound)
      expect(body.note).toBe('اعتمدت الكشف بعد المراجعة')
      expect(body.client_signed_by, 'phase 6\'s block stays pending').toBeNull()
      expect(body.client_signed_at).toBeNull()
      expect(body.sheet_date).toBe(SHEET_DATE)
      expect(body.department_id).toBe(world.departmentId)
      expect(body.site_id).toBe(world.siteId)
      expect(body.template_id, 'no daily_sheet_template table in any phase (carried-forward 39)').toBeNull()
      expect(body.created_at).toMatch(INSTANT)
      expect(body.updated_at, 'daily_sheet_touch (0305:238-248) moves updated_at on the signing UPDATE').toMatch(INSTANT)
      expect(Date.parse(body.updated_at)).toBeGreaterThanOrEqual(before.updated_at.getTime())

      // The database agrees with the wire — and it is the database the print reads.
      const after = await readSheet(sheet.id)
      expect(after?.status).toBe('supervisor_signed')
      expect(after?.supervisor_signed_by).toBe(userAccountId)
      expect(after?.supervisor_signed_at?.toISOString()).toBe(new Date(signedAt).toISOString())
      expect(after?.note).toBe('اعتمدت الكشف بعد المراجعة')

      // ONE audit event, by the session's actor, action 'approve' (PD-326 step 5).
      const audit = await auditEventsFor(sheet.id)
      expect(audit, 'exactly one audit_event for the signature').toHaveLength(1)
      expect(audit[0]?.action).toBe('approve')
      expect(audit[0]?.actor_id).toBe(userAccountId)

      // PD-244: the lock comes from the server — T-1's grid reads the signed sheet on THIS day
      // and not on the neighbouring one.
      const grid = await agent.get('/api/attendance/grid').query({ department: world.departmentId, period: JULY })
      expect(grid.status, grid.text).toBe(200)
      const gridBody = grid.body as GridResponse
      const rows = gridBody.groups.flatMap((group) => group.rows)
      expect(rows.length, 'the covered contract renders one grid row').toBeGreaterThanOrEqual(1)
      for (const row of rows) {
        expect(row.cells[SHEET_DAY - 1]?.locked, `day ${SHEET_DAY}: locked by the signed sheet (isLockedStatus, grid-support.ts:189)`).toBe(true)
        expect(row.cells[NEIGHBOUR_DAY - 1]?.locked, `day ${NEIGHBOUR_DAY}: no sheet, no lock`).toBe(false)
      }
      expect(gridBody.locked_days, 'the COLUMN lock has no phase-3 source (PD-143/PD-244)').toEqual([])
    })

    it('case 2 — a second signature is refused: 409 DailySheetAlreadySigned with {daily_sheet_id, status, supervisor_signed_by}, the row byte-for-byte unchanged; a fixture-signed sheet answers the same', async () => {
      const world = await seedWorld()
      const sheet = await seedDailySheetFixture({
        departmentId: world.departmentId,
        siteId: world.siteId,
        sheetDate: SHEET_DATE,
      })
      const { agent, userAccountId } = world.preparer
      const first = await agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({ signed_by: null, note: null, route: world.route })
      assertSanity(first, [404, 200])
      expect(first.status, `control: expected 200 — got ${first.status} (${first.text})`).toBe(200)
      const imageAfterFirst = await readSheet(sheet.id)
      expect(imageAfterFirst?.status).toBe('supervisor_signed')

      const secondSign = await agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({ signed_by: null, note: 'again' })
      assertSanity(secondSign, [404, 409])
      expect(secondSign.status, `expected 409 — got ${secondSign.status} (${secondSign.text})`).toBe(409)
      const envelope = secondSign.body as ErrorEnvelope
      expect(envelope.code).toBe(DOMAIN_ERROR_CODES.DailySheetAlreadySigned)
      expect(envelope.details).toEqual({
        daily_sheet_id: sheet.id,
        status: 'supervisor_signed',
        supervisor_signed_by: userAccountId,
      })
      expect(envelope.message_ar, 'a domain refusal carries Arabic (PD-251\'s rule)').toBeTruthy()
      // Byte-for-byte: the instant, the signer, the note and updated_at all stand.
      expect(await readSheet(sheet.id)).toEqual(imageAfterFirst)
      expect(await auditEventsFor(sheet.id), 'a refusal is not audited as an approval').toHaveLength(1)

      // The fixture's own signed sheet (status matches signatures, 0305:66-69) — same refusal.
      const signedByFixture = await seedDailySheetFixture({
        departmentId: world.departmentId,
        siteId: world.siteId,
        sheetDate: OFFLINE_DATE,
        status: 'supervisor_signed',
      })
      const onFixture = await agent.post(`/api/daily-sheets/${signedByFixture.id}/sign`).send({})
      assertSanity(onFixture, [404, 409])
      expect(onFixture.status, `expected 409 — got ${onFixture.status} (${onFixture.text})`).toBe(409)
      expect((onFixture.body as ErrorEnvelope).code).toBe(DOMAIN_ERROR_CODES.DailySheetAlreadySigned)
      expect(((onFixture.body as ErrorEnvelope).details ?? {})['supervisor_signed_by']).toBe(signedByFixture.supervisorSignedBy)
    })

    it('case 3 — signed_by is a resolved claim: another active staff account in the entity is recorded; a second-entity account, an unknown id and an extra field are 422 on `signed_by`/the field, the row untouched; an empty body signs as the session', async () => {
      const world = await seedWorld()
      const sheet = await seedDailySheetFixture({
        departmentId: world.departmentId,
        siteId: world.siteId,
        sheetDate: SHEET_DATE,
      })
      const { agent } = world.preparer
      const before = await readSheet(sheet.id)

      // A foreign-entity account — active, staff, and NOT ours (asStaffOf moves the row's
      // legal_entity_id, support/app.ts:213-224).
      const foreign = await app.asStaffOf(second.id)
      const foreignAttempt = await agent
        .post(`/api/daily-sheets/${sheet.id}/sign`)
        .send({ signed_by: foreign.userAccountId, note: null })
      assertSanity(foreignAttempt, [404, 422])
      expect(foreignAttempt.status, `foreign account: expected 422 — got ${foreignAttempt.status} (${foreignAttempt.text})`).toBe(422)
      expect((foreignAttempt.body as ErrorEnvelope).code).toBe(DOMAIN_ERROR_CODES.ValidationFailed)
      const foreignFields = fieldErrors(foreignAttempt)
      expect(foreignFields.map((f) => f.path), 'the refusal names the field (validation.pipe.ts:25-41\'s shape)').toContain('signed_by')

      const unknownAttempt = await agent
        .post(`/api/daily-sheets/${sheet.id}/sign`)
        .send({ signed_by: 'no-such-account', note: null })
      assertSanity(unknownAttempt, [404, 422])
      expect(unknownAttempt.status, `unknown account: expected 422 — got ${unknownAttempt.status} (${unknownAttempt.text})`).toBe(422)
      expect((unknownAttempt.body as ErrorEnvelope).code).toBe(DOMAIN_ERROR_CODES.ValidationFailed)
      const unknownFields = fieldErrors(unknownAttempt)
      expect(unknownFields.map((f) => f.path)).toContain('signed_by')
      // No existence leak: the foreign and the unknown account read the SAME way.
      expect(
        foreignFields.find((f) => f.path === 'signed_by')?.message_en,
        'a foreign account must read exactly like a missing one',
      ).toBe(unknownFields.find((f) => f.path === 'signed_by')?.message_en)

      const extraField = await agent
        .post(`/api/daily-sheets/${sheet.id}/sign`)
        .send({ signed_by: null, note: null, signed_at: '2026-07-14T15:00:00+03:00' })
      assertSanity(extraField, [404, 422])
      expect(extraField.status, 'strictObject: a THIRD instant the client chose is refused (sync.ts:404-405)').toBe(422)

      expect(await readSheet(sheet.id), 'three refusals wrote nothing').toEqual(before)
      expect(await auditEventsFor(sheet.id)).toEqual([])

      // A named, active, staff account in OUR entity is recorded as the signer.
      const signer = await seedUser({ login: 't27-signer-on-site', status: 'active', realm: 'staff' })
      const named = await agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({ signed_by: signer.id, note: null, route: world.route })
      assertSanity(named, [404, 200])
      expect(named.status, `named signer: expected 200 — got ${named.status} (${named.text})`).toBe(200)
      expect((named.body as DailySheetRow).supervisor_signed_by).toBe(signer.id)
      expect((await readSheet(sheet.id))?.supervisor_signed_by).toBe(signer.id)
      const audit = await auditEventsFor(sheet.id)
      expect(audit).toHaveLength(1)

      // An EMPTY body is a valid sign (both fields default to null — sync.ts:69, :421), as the
      // session's own account.
      const other = await seedDailySheetFixture({
        departmentId: world.departmentId,
        siteId: world.siteId,
        sheetDate: OFFLINE_DATE,
      })
      const session = world.preparer
      const empty = await session.agent.post(`/api/daily-sheets/${other.id}/sign`).send({ route: world.route })
      assertSanity(empty, [404, 200])
      expect(empty.status, `empty body: expected 200 — got ${empty.status} (${empty.text})`).toBe(200)
      expect((empty.body as DailySheetRow).supervisor_signed_by).toBe(session.userAccountId)
      expect((empty.body as DailySheetRow).note).toBeNull()
    })

    it('case 4 — an unknown id is 404; a second-entity session naming an entity-1 sheet is 404 in the envelope and the sheet stays open (positive control first)', async () => {
      const world = await seedWorld()
      const control = await seedDailySheetFixture({
        departmentId: world.departmentId,
        siteId: world.siteId,
        sheetDate: SHEET_DATE,
      })
      const probed = await seedDailySheetFixture({
        departmentId: world.departmentId,
        siteId: world.siteId,
        sheetDate: OFFLINE_DATE,
      })
      const { agent } = world.preparer

      const missing = await agent.post('/api/daily-sheets/DS-T27-DOES-NOT-EXIST/sign').send({})
      assertSanity(missing, [404])
      expect(missing.status).toBe(404)
      expect((missing.body as ErrorEnvelope).message_en, 'the scoped read\'s own text, not a router miss').toMatch(/does not exist/)

      // POSITIVE CONTROL: the same body, an entity-1 session, another sheet — 200.
      const controlResponse = await agent.post(`/api/daily-sheets/${control.id}/sign`).send({ route: world.route })
      assertSanity(controlResponse, [404, 200])
      expect(controlResponse.status, `control: expected 200 — got ${controlResponse.status} (${controlResponse.text})`).toBe(200)

      const foreign = await app.asStaffOf(second.id)
      const probe = await foreign.agent.post(`/api/daily-sheets/${probed.id}/sign`).send({})
      expectTenancy404(probe, 'POST /api/daily-sheets/{id}/sign')
      const after = await readSheetByKey(world.departmentId, OFFLINE_DATE)
      expect(after?.status, 'a foreign session signed nothing').toBe('open')
      expect(after?.supervisor_signed_by).toBeNull()
      expect(await auditEventsFor(probed.id)).toEqual([])
    })

    it('case 5 — signing requires both attendance permission and eligibility at the preparer station', async () => {
      const world = await seedWorld()
      const sheet = await seedDailySheetFixture({
        departmentId: world.departmentId,
        siteId: world.siteId,
        sheetDate: SHEET_DATE,
      })
      const reader: Agent = (await app.asStaffWith([SIGNED_SHEET_READ])).agent
      const refused = await reader.post(`/api/daily-sheets/${sheet.id}/sign`).send({})
      expect([403, 404], refused.text).toContain(refused.status)
      expect(refused.status, `T-9's read code must not sign — expected 403, got ${refused.status} (${refused.text})`).toBe(403)
      expect((refused.body as ErrorEnvelope).code).toBe('PermissionDenied')
      expect((await readSheet(sheet.id))?.status).toBe('open')

      const manager = await app.asStaffWith([MANAGE])
      const roleRefused = await manager.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({ route: world.route })
      expect(roleRefused.status, roleRefused.text).toBe(403)
      expect((roleRefused.body as ErrorEnvelope).code).toBe('StationRoleMismatch')
      expect((await readSheet(sheet.id))?.status).toBe('open')
      const allowed = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({ route: world.route })
      expect(allowed.status, allowed.text).toBe(200)
      expect((allowed.body as DailySheetRow).supervisor_signed_by).toBe(world.preparer.userAccountId)
    })

    it('case 13 — a note already on the sheet is KEPT when the body carries none (PD-326: «note when given»); a given note replaces it', async () => {
      const world = await seedWorld()
      const sheet = await seedDailySheetFixture({
        departmentId: world.departmentId,
        siteId: world.siteId,
        sheetDate: SHEET_DATE,
      })
      // The SUBJECT: a note written before the signature (the fixture has no option; the
      // column is the sheet's own, 0305:53).
      await ownerPool().query('UPDATE daily_sheet SET note = $2 WHERE id = $1', [sheet.id, 'ملاحظة سابقة'])
      const { agent } = world.preparer
      const response = await agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({ route: world.route })
      assertSanity(response, [404, 200])
      expect(response.status, `expected 200 — got ${response.status} (${response.text})`).toBe(200)
      expect((response.body as DailySheetRow).note, 'a null body note is «none given», not «erase»').toBe('ملاحظة سابقة')
      expect((await readSheet(sheet.id))?.note).toBe('ملاحظة سابقة')

      const other = await seedDailySheetFixture({
        departmentId: world.departmentId,
        siteId: world.siteId,
        sheetDate: OFFLINE_DATE,
      })
      await ownerPool().query('UPDATE daily_sheet SET note = $2 WHERE id = $1', [other.id, 'ملاحظة سابقة'])
      const replaced = await agent.post(`/api/daily-sheets/${other.id}/sign`).send({ signed_by: null, note: 'ملاحظة التوقيع', route: world.route })
      assertSanity(replaced, [404, 200])
      expect(replaced.status, replaced.text).toBe(200)
      expect((replaced.body as DailySheetRow).note).toBe('ملاحظة التوقيع')
    })

    it('case 14 — signed_by must be STAFF and ACTIVE: an external-realm account and a suspended staff account in the entity are 422 on `signed_by`, the row untouched', async () => {
      const world = await seedWorld()
      const sheet = await seedDailySheetFixture({
        departmentId: world.departmentId,
        siteId: world.siteId,
        sheetDate: SHEET_DATE,
      })
      const before = await readSheet(sheet.id)
      const { agent } = world.preparer

      const external = await seedUser({ login: 't27-external-rep', realm: 'external', status: 'active' })
      const externalAttempt = await agent
        .post(`/api/daily-sheets/${sheet.id}/sign`)
        .send({ signed_by: external.id, note: null })
      assertSanity(externalAttempt, [404, 422])
      expect(externalAttempt.status, `external realm: expected 422 — got ${externalAttempt.status} (${externalAttempt.text})`).toBe(422)
      expect((externalAttempt.body as ErrorEnvelope).code).toBe(DOMAIN_ERROR_CODES.ValidationFailed)
      expect(fieldErrors(externalAttempt).map((f) => f.path)).toContain('signed_by')

      const suspended = await seedUser({ login: 't27-suspended-staff', realm: 'staff', status: 'suspended' })
      const suspendedAttempt = await agent
        .post(`/api/daily-sheets/${sheet.id}/sign`)
        .send({ signed_by: suspended.id, note: null })
      assertSanity(suspendedAttempt, [404, 422])
      expect(suspendedAttempt.status, `suspended staff: expected 422 — got ${suspendedAttempt.status} (${suspendedAttempt.text})`).toBe(422)
      expect((suspendedAttempt.body as ErrorEnvelope).code).toBe(DOMAIN_ERROR_CODES.ValidationFailed)
      expect(fieldErrors(suspendedAttempt).map((f) => f.path)).toContain('signed_by')

      expect(await readSheet(sheet.id), 'two refusals wrote nothing').toEqual(before)
      expect(await auditEventsFor(sheet.id)).toEqual([])
    })

    it('case 15 — every non-open status refuses: a client_signed sheet and a locked sheet are 409 DailySheetAlreadySigned, rows unchanged', async () => {
      const world = await seedWorld()
      const { agent } = world.preparer
      for (const [status, day] of [
        ['client_signed', SHEET_DATE],
        ['locked', OFFLINE_DATE],
      ] as const) {
        const sheet = await seedDailySheetFixture({
          departmentId: world.departmentId,
          siteId: world.siteId,
          sheetDate: day,
          status,
        })
        const before = await readSheet(sheet.id)
        expect(before?.status, 'the fixture wrote the status it was asked for (0305:66-72)').toBe(status)
        const response = await agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({})
        assertSanity(response, [404, 409])
        expect(response.status, `${status}: expected 409 — got ${response.status} (${response.text})`).toBe(409)
        const envelope = response.body as ErrorEnvelope
        expect(envelope.code).toBe(DOMAIN_ERROR_CODES.DailySheetAlreadySigned)
        expect((envelope.details ?? {})['status'], 'the refusal names the ACTUAL status, not a guessed one').toBe(status)
        expect(await readSheet(sheet.id)).toEqual(before)
        expect(await auditEventsFor(sheet.id)).toEqual([])
      }
    })

    it('case 16 — the audit event carries the row images: `before.status` open, `after.status` supervisor_signed with the signer', async () => {
      const world = await seedWorld()
      const sheet = await seedDailySheetFixture({
        departmentId: world.departmentId,
        siteId: world.siteId,
        sheetDate: SHEET_DATE,
      })
      const { agent, userAccountId } = world.preparer
      const response = await agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({ route: world.route })
      assertSanity(response, [404, 200])
      expect(response.status, response.text).toBe(200)
      const { rows } = await ownerPool().query<{ before: Record<string, unknown> | null; after: Record<string, unknown> | null }>(
        `SELECT before, after FROM audit_event WHERE entity_type = 'daily_sheet' AND entity_id = $1`,
        [sheet.id],
      )
      expect(rows).toHaveLength(1)
      expect(rows[0]?.before?.['status'], 'the image BEFORE the signature (0004_audit.sql:55)').toBe('open')
      expect(rows[0]?.before?.['supervisor_signed_by']).toBeNull()
      expect(rows[0]?.after?.['status']).toBe('supervisor_signed')
      expect(rows[0]?.after?.['supervisor_signed_by']).toBe(userAccountId)
      expect(rows[0]?.after?.['id']).toBe(sheet.id)
    })
  })

  describe('OFFLINE — the sheet_sign command through POST /api/sync/outbox (RED on today\'s «not implemented» rejection)', () => {
    it('case 6 — a sheet_sign for a (department, date) with NO sheet creates and signs it: 201, applied with daily_sheet_id, supervisor_signed_at EXACTLY captured_at, site from the department, receipt targets the sheet, one audit event', async () => {
      const world = await seedWorld()
      expect(await readSheetByKey(world.departmentId, OFFLINE_DATE), 'the SUBJECT does not exist yet — the writer must create it (PD-323 b)').toBeUndefined()
      const key = 'p3-t27-sheet-sign-creates-key-1'
      const command = sheetSignCommand(world, key, OFFLINE_DATE)
      const { agent, userAccountId } = world.preparer

      const response = await agent
        .post('/api/sync/outbox')
        .send({ device_client_id: world.deviceId, commands: [command] } satisfies SyncOutboxInput)
      assertSanity(response, [201])
      expect(response.status, `PD-178: a new receipt is 201 — got ${response.status} (${response.text})`).toBe(201)
      const row = rowFor(response, key)
      expect(row).toBeDefined()
      if (!row) return
      expect(row.result, `expected applied — got ${JSON.stringify(row)}`).toBe('applied')
      expect(typeof row.daily_sheet_id, 'an applied sheet_sign names the sheet (sync.ts:607-610)').toBe('string')
      expect(row.record_id, 'a sheet is not a record').toBeUndefined()
      expect(row.rejection_reason).toBeUndefined()

      const sheet = await readSheetByKey(world.departmentId, OFFLINE_DATE)
      expect(sheet, 'the row now EXISTS').toBeDefined()
      if (!sheet) return
      expect(sheet.id).toBe(row.daily_sheet_id)
      expect(sheet.status).toBe('supervisor_signed')
      expect(sheet.supervisor_signed_by).toBe(userAccountId)
      expect(
        sheet.supervisor_signed_at?.getTime(),
        'sync.ts:530-534 — the instant the supervisor signed, never the replay time',
      ).toBe(Date.parse(command.captured_at))
      expect(sheet.site_id, 'site_id copied from the department (PD-323)').toBe(world.siteId)
      expect(sheet.note).toBeNull()

      const receipt = await readReceipt(key)
      expect(receipt?.result).toBe('applied')
      expect(receipt?.daily_sheet_id).toBe(sheet.id)
      expect(receipt?.attendance_record_id, '0305:201-206 — a sheet_sign receipt carries no record id').toBeNull()
      expect(receipt?.applied_at, '0305:189-190 — applied has a time').not.toBeNull()

      const audit = await auditEventsFor(sheet.id)
      expect(audit).toHaveLength(1)
      expect(audit[0]?.action).toBe('approve')
      expect(audit[0]?.actor_id).toBe(userAccountId)
    })

    it('case 7 — resending the key answers the FIRST receipt as duplicate with the same daily_sheet_id, and the instant does not move (PD-178; replyFromReceipt)', async () => {
      const world = await seedWorld()
      const key = 'p3-t27-sheet-sign-duplicate-key-1'
      const command = sheetSignCommand(world, key, OFFLINE_DATE)
      const { agent } = world.preparer
      const body: SyncOutboxInput = { device_client_id: world.deviceId, commands: [command] }

      const first = await agent.post('/api/sync/outbox').send(body)
      expect(first.status, first.text).toBe(201)
      const firstRow = rowFor(first, key)
      expect(firstRow?.result, `expected applied — got ${JSON.stringify(firstRow)}`).toBe('applied')
      const signedAt = (await readSheetByKey(world.departmentId, OFFLINE_DATE))?.supervisor_signed_at?.getTime()

      const resend = await agent.post('/api/sync/outbox').send(body)
      assertSanity(resend, [200])
      expect(resend.status, 'an all-duplicate resend is 200 (PD-178)').toBe(200)
      const secondRow = rowFor(resend, key)
      expect(secondRow).toEqual({ ...firstRow, result: 'duplicate' })
      expect(secondRow?.daily_sheet_id).toBe(firstRow?.daily_sheet_id)
      expect((await readSheetByKey(world.departmentId, OFFLINE_DATE))?.supervisor_signed_at?.getTime()).toBe(signedAt)
      expect(await countSheets(), 'one row for the pair — 0305:59 UNIQUE').toBe(1)
    })

    it('case 8 — a sheet_sign on an already-signed sheet is a NEW receipt (201) rejected for THAT reason — the reason names the status, never «not implemented» — and the row stands', async () => {
      const world = await seedWorld()
      const signed = await seedDailySheetFixture({
        departmentId: world.departmentId,
        siteId: world.siteId,
        sheetDate: OFFLINE_DATE,
        status: 'supervisor_signed',
      })
      const before = await readSheet(signed.id)
      const key = 'p3-t27-sheet-sign-already-signed-key-1'
      const { agent } = world.preparer
      const response = await agent
        .post('/api/sync/outbox')
        .send({ device_client_id: world.deviceId, commands: [sheetSignCommand(world, key, OFFLINE_DATE)] })
      assertSanity(response, [201])
      expect(response.status).toBe(201)
      const row = rowFor(response, key)
      expect(row?.result).toBe('rejected')
      expect(row?.rejection_reason, 'the tablet must be able to read WHY (sync.ts:611-615)').toBeTruthy()
      expect(row?.rejection_reason, 'PD-326: refused because the sheet is signed — not because nothing is implemented').toMatch(/supervisor_signed/)
      expect(row?.rejection_reason).not.toMatch(/not implemented/)
      expect(row?.daily_sheet_id, 'a rejection applies nothing and names no sheet').toBeUndefined()
      expect(await readSheet(signed.id)).toEqual(before)
      expect((await readReceipt(key))?.result).toBe('rejected')
    })

    it('case 8a — an unready offline sheet_sign returns structured blockers and its receipt replays them', async () => {
      const world = await seedWorld()
      const { rows: records } = await ownerPool().query<{ id: string }>(
        `SELECT id FROM attendance_record
          WHERE employment_contract_id = $1 AND entry_date = $2::date
            AND NOT voided_by_reattribution`,
        [world.contractId, OFFLINE_DATE],
      )
      expect(records).toHaveLength(1)
      await ownerPool().query('DELETE FROM day_classification WHERE attendance_record_id = $1', [records[0]!.id])

      const key = 'p3-t27-sheet-sign-readiness-receipt-key-1'
      const command = sheetSignCommand(world, key, OFFLINE_DATE)
      const body: SyncOutboxInput = { device_client_id: world.deviceId, commands: [command] }
      const first = await world.preparer.agent.post('/api/sync/outbox').send(body)
      expect(first.status, first.text).toBe(201)
      const firstRow = rowFor(first, key)
      expect(firstRow).toMatchObject({
        result: 'rejected',
        rejection_details: {
          code: 'DailySheetNotReady',
          details: {
            department_id: world.departmentId,
            date: OFFLINE_DATE,
            blockers: [expect.objectContaining({
              kind: 'classification_missing',
              employee: expect.objectContaining({ id: world.personId }),
              day: OFFLINE_DATE,
            })],
          },
        },
      })
      expect((await readReceipt(key))?.rejection_details).toEqual(firstRow?.rejection_details)

      const replay = await world.preparer.agent.post('/api/sync/outbox').send(body)
      expect(replay.status, replay.text).toBe(200)
      expect(rowFor(replay, key)).toEqual({ ...firstRow, result: 'duplicate' })

      const status = await world.preparer.agent.get('/api/sync/status').query({ device_client_id: world.deviceId })
      expect(status.status, status.text).toBe(200)
      expect(status.body.rows).toContainEqual(expect.objectContaining({
        idempotency_key: key,
        rejection_details: firstRow?.rejection_details,
      }))
    })

    it('case 9 — a sheet_sign naming a department that does not exist is rejected («does not exist») and creates NO sheet', async () => {
      const world = await seedWorld()
      const sheetsBefore = await countSheets()
      const key = 'p3-t27-sheet-sign-no-department-key-1'
      const { agent } = world.preparer
      const response = await agent.post('/api/sync/outbox').send({
        device_client_id: world.deviceId,
        commands: [sheetSignCommand({ departmentId: 'DEPT-T27-DOES-NOT-EXIST', sliceId: world.sliceId }, key, OFFLINE_DATE)],
      })
      assertSanity(response, [201])
      expect(response.status).toBe(201)
      const row = rowFor(response, key)
      expect(row?.result).toBe('rejected')
      expect(row?.rejection_reason, 'the department is the refusal, not the implementation').toMatch(/does not exist/)
      expect(row?.rejection_reason).not.toMatch(/not implemented/)
      expect(await countSheets(), 'nothing was created (PD-323: no sheet for a department the caller cannot see)').toBe(sheetsBefore)
    })

    it('case 10 — PD-283/PD-322: an adjustment.create-only session sending a sheet_sign is refused as a WHOLE — 403 PermissionDenied naming attendance_record.manage, no receipt, no sheet', async () => {
      const world = await seedWorld()
      const key = 'p3-t27-sheet-sign-adjust-only-key-1'
      const agent: Agent = (await app.asStaffWith([ADJUST])).agent
      const response = await agent
        .post('/api/sync/outbox')
        .send({ device_client_id: world.deviceId, commands: [sheetSignCommand(world, key, OFFLINE_DATE)] })
      expect([403, 201], response.text).toContain(response.status)
      expect(response.status, `expected 403 — got ${response.status} (${response.text})`).toBe(403)
      const envelope = response.body as ErrorEnvelope
      expect(envelope.code).toBe('PermissionDenied')
      expect(envelope.details?.['required'], 'the 403 names the code the online sign demands').toEqual([MANAGE])
      expect(await readReceipt(key), 'a permission refusal is NEVER a receipted rejected row (PD-283)').toBeUndefined()
      expect(await readSheetByKey(world.departmentId, OFFLINE_DATE)).toBeUndefined()

      // The preparer with station eligibility applies the same command.
      const allowed = await world.preparer.agent
        .post('/api/sync/outbox')
        .send({ device_client_id: world.deviceId, commands: [sheetSignCommand(world, key, OFFLINE_DATE)] })
      expect(allowed.status, allowed.text).toBe(201)
      expect(rowFor(allowed, key)?.result, `preparer: expected applied — got ${JSON.stringify(rowFor(allowed, key))}`).toBe('applied')
    })

    it('case 11 — PD-658: a missing-chain sheet_sign gets a rejected receipt while the earlier manual entry stays applied', async () => {
      const world = await seedWorld({ chain: false })
      const existing = await seedDailySheetFixture({
        departmentId: world.departmentId,
        siteId: world.siteId,
        sheetDate: BATCH_DATE,
      })
      const entryKey = 'p3-t27-batch-manual-entry-key-1'
      const signKey = 'p3-t27-batch-sheet-sign-key-1'
      const { agent } = world.preparer
      const response = await agent.post('/api/sync/outbox').send({
        device_client_id: world.deviceId,
        commands: [manualEntryCommand(world, entryKey, BATCH_DATE), sheetSignCommand(world, signKey, BATCH_DATE)],
      })
      expect(response.status, response.text).toBe(201)
      expect(response.body.rows.map((row: SyncOutboxResult) => row.result)).toEqual(['applied', 'rejected'])
      expect(rowFor(response, signKey)?.rejection_reason).toContain('ApprovalChainMissing')
      expect((await readReceipt(entryKey))?.result, 'the earlier command committed before the refused sign').toBe('applied')
      expect((await readReceipt(signKey))?.result, 'a domain refusal becomes a clean receipt').toBe('rejected')

      const sheet = await readSheet(existing.id)
      expect(sheet?.status).toBe('open')
      expect(sheet?.supervisor_signed_by).toBeNull()
      expect(sheet?.supervisor_signed_at).toBeNull()
      const { rows: instances } = await ownerPool().query<{ id: string }>(
        'SELECT id FROM approval_instance WHERE daily_sheet_id = $1',
        [existing.id],
      )
      expect(instances, 'the refused sign creates no approval instance').toHaveLength(0)
      const { rows: records } = await ownerPool().query<{ n: string }>(
        'SELECT count(*)::text AS n FROM attendance_record WHERE employment_contract_id = $1 AND entry_date = $2::date',
        [world.contractId, BATCH_DATE],
      )
      expect(Number(records[0]?.n), 'the entry under the signed sheet exists').toBe(1)
    })

    it('case 12 — tenancy: an entity-2 session on an entity-2 tablet naming an entity-1 department is rejected («does not exist») and no entity-1 sheet appears', async () => {
      const world = await seedWorld()
      const sheetsBefore = await countSheets()
      // `ensureSyncDeviceClientFixture` writes `legal_entity_id` by DEFAULT (sync.ts fixture:
      // `default_legal_entity_id()`), so the tablet is moved to the second entity the way
      // `asStaffOf` moves its account (support/app.ts:213-224). Its site stays entity 1's —
      // `site_id` carries no entity check (0305:109), and the point of the probe is the
      // DEPARTMENT the command names, resolved under the DEVICE's entity (PD-323 b, PD-326).
      const org = await seedOrgFixture({ n: 7 })
      const tablet = await ensureSyncDeviceClientFixture({ siteId: org.siteId, n: 907, label: 'entity-2 tablet' })
      const moved = await ownerPool().query('UPDATE sync_device_client SET legal_entity_id = $2 WHERE id = $1', [
        tablet.id,
        second.id,
      ])
      expect(moved.rowCount).toBe(1)
      const slice = await seedReferenceSliceFixture({
        siteId: org.siteId,
        coversFrom: dateOf(JULY, 1),
        coversTo: dateOf(JULY, 31),
      })
      await ownerPool().query('UPDATE sync_reference_slice SET legal_entity_id = $2, issued_to = $3 WHERE id = $1', [
        slice.id,
        second.id,
        tablet.id,
      ])

      const key = 'p3-t27-sheet-sign-foreign-department-key-1'
      try {
        const foreign = await app.asStaffOf(second.id)
        const response = await foreign.agent.post('/api/sync/outbox').send({
          device_client_id: tablet.id,
          commands: [sheetSignCommand({ departmentId: world.departmentId, sliceId: slice.id }, key, OFFLINE_DATE)],
        })
        expect([201, 404], response.text).toContain(response.status)
        expect(response.status, 'the device resolves under the entity-2 session; the command is receipted').toBe(201)
        const row = rowFor(response, key)
        expect(row?.result).toBe('rejected')
        expect(row?.rejection_reason, 'a foreign department reads exactly like a missing one').toMatch(/does not exist/)
        expect(row?.rejection_reason).not.toMatch(/not implemented/)
        expect(await readSheetByKey(world.departmentId, OFFLINE_DATE), 'no entity-1 row for the pair').toBeUndefined()
        expect(await countSheets()).toBe(sheetsBefore)
      } finally {
        // Moved BACK before `afterAll`'s `second.cleanup()`: `sync_device_client` and
        // `sync_reference_slice` both carry `legal_entity_id REFERENCES legal_entity(id)` with
        // no ON DELETE action and are not in `cleanup()`'s or setup.ts's sweep, so a tablet
        // left in entity 2 makes the entity row undeletable — and `legal_entity` is the one
        // table truncation never empties, so the leak reaches EVERY file that runs after this
        // one (the first serial run of the T27 falsifiers skipped two whole files on it).
        await ownerPool().query(
          'UPDATE sync_reference_slice SET legal_entity_id = default_legal_entity_id(), issued_to = NULL WHERE id = $1',
          [slice.id],
        )
        await ownerPool().query(
          'UPDATE sync_device_client SET legal_entity_id = default_legal_entity_id() WHERE id = $1',
          [tablet.id],
        )
      }
    })

    it('case 17 — the slice is a CLAIM the server checks the SAME way for every command kind (selectSliceGeneratedAt, sync.service.ts:283-300): an unknown reference_slice_id, or a slice issued to ANOTHER device, is the batch-level 404 a manual_entry gets today — never a 500 on the FK, never an applied sign — and nothing is written: no receipt, no sheet', async () => {
      // THE RULE IS THE SIBLINGS' (orchestrator's ruling on the fork's question): `processManualEntry`
      // and `processAdjustment` answer a slice that is not this device's with `NotFoundException`
      // from `selectSliceGeneratedAt`, which the envelope renders as a 404 for the WHOLE batch
      // (the tablet keeps its outbox; the key is not burnt). One condition, one answer across
      // the three kinds — a `sheet_sign` that receipted the same miss as `rejected` would burn
      // a key its sibling preserves.
      const world = await seedWorld()
      const sheetsBefore = await countSheets()
      const { agent } = world.preparer

      // (a) a slice id that names nothing — today a 500 on sync_outbox_receipt_reference_slice_id_fkey.
      const unknownKey = 'p3-t27-sheet-sign-unknown-slice-key-1'
      const unknown = await agent.post('/api/sync/outbox').send({
        device_client_id: world.deviceId,
        commands: [sheetSignCommand({ departmentId: world.departmentId, sliceId: 'SLICE-T27-DOES-NOT-EXIST' }, unknownKey, OFFLINE_DATE)],
      })
      expect(unknown.status, `a decidable refusal is never a 500 — got ${unknown.status} (${unknown.text})`).not.toBe(500)
      expect(unknown.status, `the siblings' own answer for a slice that is not this device's — got ${unknown.status} (${unknown.text})`).toBe(404)
      expect((unknown.body as ErrorEnvelope).code).toBe('NotFoundException')
      expect((unknown.body as ErrorEnvelope).message_en).toMatch(/does not exist/)
      expect(await readReceipt(unknownKey), 'a 404 batch writes NO receipt — the key is not burnt').toBeUndefined()
      expect(await readSheetByKey(world.departmentId, OFFLINE_DATE), 'nothing created').toBeUndefined()

      // (b) a REAL slice, issued to a DIFFERENT tablet in the same entity — «the client does not
      // get to assert its own freshness by naming a slice it was never given».
      const otherDevice = await ensureSyncDeviceClientFixture({ siteId: world.siteId, departmentId: world.departmentId, n: 917, label: 'the other tablet' })
      const foreignSlice = await seedReferenceSliceFixture({
        siteId: world.siteId,
        departmentId: world.departmentId,
        issuedTo: otherDevice.id,
        coversFrom: dateOf(JULY, 1),
        coversTo: dateOf(JULY, 31),
      })
      const foreignKey = 'p3-t27-sheet-sign-foreign-slice-key-1'
      const foreign = await agent.post('/api/sync/outbox').send({
        device_client_id: world.deviceId,
        commands: [sheetSignCommand({ departmentId: world.departmentId, sliceId: foreignSlice.id }, foreignKey, OFFLINE_DATE)],
      })
      expect(foreign.status, `another device's slice: expected 404 — got ${foreign.status} (${foreign.text})`).toBe(404)
      expect((foreign.body as ErrorEnvelope).code).toBe('NotFoundException')
      expect(await readReceipt(foreignKey), 'no receipt on the foreign slice either').toBeUndefined()
      expect(await readSheetByKey(world.departmentId, OFFLINE_DATE), 'nothing created on the foreign slice either').toBeUndefined()
      expect(await countSheets()).toBe(sheetsBefore)

      // POSITIVE CONTROL last: the device's OWN slice still signs.
      const ownKey = 'p3-t27-sheet-sign-own-slice-key-1'
      const own = await agent.post('/api/sync/outbox').send({
        device_client_id: world.deviceId,
        commands: [sheetSignCommand(world, ownKey, OFFLINE_DATE)],
      })
      expect(own.status, own.text).toBe(201)
      expect(rowFor(own, ownKey)?.result, `control: ${JSON.stringify(rowFor(own, ownKey))}`).toBe('applied')
    })

    it('case 18 — offline signed_by is resolved the same way as online: another active staff account is recorded; an unknown id is a rejected receipt (never a 500) and, its transaction rolled back, no sheet row exists', async () => {
      const world = await seedWorld()
      const { agent } = world.preparer

      const signer = await seedUser({ login: 't27-offline-named-signer', status: 'active', realm: 'staff' })
      const namedKey = 'p3-t27-sheet-sign-named-signer-key-1'
      const named = await agent.post('/api/sync/outbox').send({
        device_client_id: world.deviceId,
        commands: [sheetSignCommand(world, namedKey, OFFLINE_DATE, { signed_by: signer.id, note: 'وقّع نيابةً' })],
      })
      assertSanity(named, [201])
      expect(named.status, named.text).toBe(201)
      const namedRow = rowFor(named, namedKey)
      expect(namedRow?.result, `named signer: ${JSON.stringify(namedRow)}`).toBe('applied')
      const signed = await readSheetByKey(world.departmentId, OFFLINE_DATE)
      expect(signed?.supervisor_signed_by, 'the CLAIM resolved to the named account').toBe(signer.id)
      expect(signed?.note).toBe('وقّع نيابةً')

      const sheetsBefore = await countSheets()
      const badKey = 'p3-t27-sheet-sign-unknown-signer-key-1'
      const bad = await agent.post('/api/sync/outbox').send({
        device_client_id: world.deviceId,
        commands: [sheetSignCommand(world, badKey, BATCH_DATE, { signed_by: 'no-such-account', note: null })],
      })
      expect(bad.status, `a decidable refusal is a receipt — got ${bad.status} (${bad.text})`).not.toBe(500)
      expect([201], bad.text).toContain(bad.status)
      const badRow = rowFor(bad, badKey)
      expect(badRow?.result, `unknown signer: ${JSON.stringify(badRow)}`).toBe('rejected')
      expect(badRow?.rejection_reason).not.toMatch(/not implemented/)
      expect(badRow?.rejection_reason, 'the signer is the refusal').toMatch(/signed_by/)
      expect(await readSheetByKey(world.departmentId, BATCH_DATE), 'the create-or-find rolled back with the rejected command').toBeUndefined()
      expect(await countSheets()).toBe(sheetsBefore)
      expect(await auditEventsFor('never')).toEqual([])
    })
  })
})
