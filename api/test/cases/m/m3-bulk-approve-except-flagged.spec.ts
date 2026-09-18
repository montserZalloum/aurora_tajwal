import {
  approvalQueueResponseSchema,
  batchResponseSchema,
  type BatchResponse,
  type ErrorEnvelope,
} from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedUser } from '../../fixtures/p0/index.js'
import {
  seedChainWorld,
  seedShutdownBatchFixture,
  seedSubjectAtStation,
  type ShutdownBatchFixture,
} from '../../fixtures/p6/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, seedSecondLegalEntity, type SecondLegalEntity, type TestApp } from '../../support/app.js'

/**
 * `gate.md` §2 (`docs/phases/phase-6-workflow-portals/gate.md:17`), row
 * `m3-bulk-approve-except-flagged.spec.ts`:
 *
 *   > The 456 × 31 shutdown fixture at the supervisor station: `POST /batch` with
 *   > `expected_count = 14111` approves 14,111, excludes the 25 flagged with their
 *   > reasons, writes **one `approval_batch` and 14,111 `approval_action` rows with
 *   > that `batch_id`**, one per person-day; `expected_count = 14136` → 409
 *   > `CountMismatch {current_count: 14111, flagged_count: 25}`; without a
 *   > `station_view_receipt` → 409 `ExceptionsNotViewed`; an actor with
 *   > `workflow.approval.act` but not `.batch` → 403; the 25 stay at the station
 *   > with their own `current_station_since`; the response's `excluded[]` lists all
 *   > 25.
 *
 * PINS:
 *   · spec §2.5 steps 1-7 (the batch algorithm, verbatim in the route table); §7's
 *     budget (14,136 subjects, one transaction, < 10 s — the perf half lives in
 *     `perf/batch-14136.perf.ts`, this file proves the SHAPE, not the clock).
 *   · PD-457: the five actor-independent flags come from `approval_subject_flag`
 *     (0607); `edited_since_last_view` is ANDed in by the service.
 *   · CONVENTIONS §4: "no bulk change without a preview" — `excluded[]` states why.
 *   · AD-3: one `approval_action` row per subject, never a compressed batch-only
 *     record (PRD §5.6, `README.md`'s own reading of it).
 *   · PD-454: `workflow.approval.batch` (staff) OR `portals.client.batch`
 *     (external) is what the route accepts — the matrix's own OR, not this file's.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `WorkflowModule` is `@Module({})}` — every request
 *   below answers 404 in the envelope. Every assertion below states the FUTURE
 *   shape first (`toBe(409)`, `toBe(200)`, `toBe(403)`), so the file is red with
 *   `expected 4xx/2xx, got 404`, never `toBe(404)`.
 * - **Reaches the writer.** `seedShutdownBatchFixture` places every record
 *   `captured` → `in_chain` @ supervisor and writes the 25 flags' SUBJECT rows
 *   directly (`day_classification`, `person_day_classification`,
 *   `review_queue_item`, `station_view_receipt` + `audit_event`,
 *   `approval_action`) — the count (14,111 vs 14,136), the station move to HR, the
 *   `client_approval` rows and the `approval_batch`/`approval_action` rows under
 *   test are what the (nonexistent) `BatchService.batch` is supposed to produce,
 *   never fixture-written.
 * - **Golden not from the SUT.** 14,136 / 14,111 / 25 are spec §6's own numbers,
 *   reproduced by the fixture's own construction (five distinct records per flag,
 *   asserted in the fixture itself); the flag reasons come from
 *   `SUBJECT_FLAG_REASON_AR` (contracts), not from any service output.
 * - **Negative control is reachable.** The mismatch/no-receipt/no-permission cases
 *   each run BEFORE the real batch (case 2) mutates anything, so a service that
 *   refused everything would not accidentally look right — case 2's own success
 *   asserts the DB moved, which only happens once, on the right call.
 * - **Pins sourced.** See the PINS block above; `CountMismatch`/
 *   `ExceptionsNotViewed` — `packages/contracts/src/errors.ts:398-406`.
 * - **Tenancy probe.** Case 7, `asStaffOf(second)` against entity 1's station id.
 */

const SCOPE_DATE_FROM = '2026-05-01'
const SCOPE_DATE_TO = '2026-05-31'

function scopeQuery(departmentId: string): string {
  return `department_id=${departmentId}&date_from=${SCOPE_DATE_FROM}&date_to=${SCOPE_DATE_TO}`
}

let app: TestApp
let second: SecondLegalEntity

beforeAll(async () => {
  app = await createTestApp()
  second = await seedSecondLegalEntity()
  // WORKAROUND (found in review, not in our file list to fix at the source):
  // `fixtures/p1/index.ts`'s `seedExternalRepFixture` derives its user_account id from
  // a LOCAL `n` that defaults to 1 (`fixtureId('XREP', 1)`) independently of
  // `fixtures/p0/index.ts`'s module-level `seededUsers` counter every staff
  // `seedUser()` call shares. `seedSession`'s own id is `fixtureId('SESS' +
  // userAccountId.slice(-4), 1)` — when the FIRST staff account this file ever seeds
  // (`seededUsers` going 0 → 1) and the external client rep `seedChainWorld` seeds
  // right after it (tail "0001" either way) land in the SAME test, their two DIFFERENT
  // user_account ids still produce the SAME derived session id, and the second
  // `INSERT INTO session` raises `session_pkey` — a fixture error, not a red-for-the-
  // right-reason failure. One throwaway `seedUser()` here bumps the counter past 1
  // for the rest of this FILE's run (module state survives `truncateAll()`, only the
  // row itself is truncated), so every later staff account's tail differs from the
  // external rep's fixed "0001".
  await seedUser()
})

afterAll(async () => {
  await second?.cleanup()
  await app?.close()
})

describe('M3 (authored) — bulk approve-except-flagged, 14,136-row shutdown batch (spec §2.5)', () => {
  it(
    'the 456×31 fixture (< 5 s), then in order: CountMismatch, ExceptionsNotViewed, the queue read, ' +
      'the real 14,111/25 batch and its DB shape, batch_completed (spec §2.5 steps 1-7; RED: route unregistered)',
    async () => {
      const startedAt = Date.now()
      const world: ShutdownBatchFixture = await seedShutdownBatchFixture(app)
      expect(
        Date.now() - startedAt,
        'the 14,136-row fixture must build in under 5 s — a pinned fact of this test, ' +
          'never of the fixture itself (a few multi-row INSERTs, never 14,136 single ones)',
      ).toBeLessThan(5000)
      expect(world.allRecordIds, 'the fixture builds exactly the shutdown scale').toHaveLength(14136)
      expect(world.flaggedIds, 'exactly 25 flagged, five per kind').toHaveLength(25)
      expect(world.unflaggedIds).toHaveLength(14111)

      const stationId = world.station.id
      const supervisorAgent = world.actors.supervisor.agent

      // The 25 flagged records' ORIGINAL current_station_since, read BEFORE any batch call —
      // case 2's own negative control that they never moved (spec §2.5: "flagged days stay
      // at the station with their own aging").
      const { rows: beforeRows } = await ownerPool().query<{ id: string; current_station_since: string }>(
        `SELECT id, current_station_since::text FROM attendance_record WHERE id = ANY($1::text[])`,
        [world.flaggedIds],
      )
      expect(beforeRows).toHaveLength(25)
      const sinceBefore = new Map(beforeRows.map((r) => [r.id, r.current_station_since]))

      // ── case 3: expected_count = 14136 (wrong — includes the 25 flagged) → 409 CountMismatch ──
      const mismatch = await supervisorAgent
        .post(`/api/approvals/${stationId}/batch`)
        .set('Idempotency-Key', 'm3-3-mismatch')
        .send({
          scope: { department_id: world.departmentId, date_from: SCOPE_DATE_FROM, date_to: SCOPE_DATE_TO },
          filter: { exclude_flagged: true },
          expected_count: world.allRecordIds.length,
          reason: 'دفعة اختبار — عدد غير مطابق (M3.3)',
        })
      expect(
        mismatch.status,
        `expected_count 14,136 must disagree with the server's 14,111 — got ${mismatch.status} (${mismatch.text})`,
      ).toBe(409)
      const mismatchEnvelope = mismatch.body as ErrorEnvelope
      expect(mismatchEnvelope.code, 'errors.ts:392-398').toBe('CountMismatch')
      const mismatchDetails = mismatchEnvelope.details as { current_count?: number; flagged_count?: number }
      expect(mismatchDetails.current_count, 'the button\'s number must be true (spec §2.5)').toBe(14111)
      expect(mismatchDetails.flagged_count).toBe(25)

      // Nothing written by a REFUSED batch.
      const { rows: batchCountAfterMismatch } = await ownerPool().query<{ n: string }>(
        'SELECT count(*)::text AS n FROM approval_batch',
      )
      expect(batchCountAfterMismatch[0]?.n, 'a refused batch writes nothing').toBe('0')

      // ── case 4a: no view_receipt_id, default threshold (200) << 14,111 → 409 ExceptionsNotViewed ──
      const noReceipt = await supervisorAgent
        .post(`/api/approvals/${stationId}/batch`)
        .set('Idempotency-Key', 'm3-4a-no-receipt')
        .send({
          scope: { department_id: world.departmentId, date_from: SCOPE_DATE_FROM, date_to: SCOPE_DATE_TO },
          filter: { exclude_flagged: true },
          expected_count: 14111,
          reason: 'دفعة اختبار — دون عرض الاستثناءات (M3.4a)',
        })
      expect(noReceipt.status, `no receipt over threshold — got ${noReceipt.status} (${noReceipt.text})`).toBe(409)
      expect((noReceipt.body as ErrorEnvelope).code, 'errors.ts:399-406').toBe('ExceptionsNotViewed')

      // ── case 1: GET queue?with_receipt=true — total_row_count/flagged_count, and a receipt id ──
      const queueRes = await supervisorAgent.get(
        `/api/approvals/${stationId}/queue?${scopeQuery(world.departmentId)}&with_receipt=true`,
      )
      expect(queueRes.status, `the queue read — got ${queueRes.status} (${queueRes.text})`).toBe(200)
      const queueBody = approvalQueueResponseSchema.parse(queueRes.body)
      expect(queueBody.total_row_count, 'spec §2.5 step 2 — the FULL set, server-side').toBe(14136)
      expect(queueBody.flagged_count).toBe(25)
      expect(queueBody.view_receipt_id, 'with_receipt=true writes a station_view_receipt').toBeTruthy()
      const flaggedRows = queueBody.rows.filter((row) => world.flaggedIds.includes(row.attendance_record_id))
      for (const row of flaggedRows) {
        expect(row.flags.length, `${row.attendance_record_id} must name at least one flag`).toBeGreaterThan(0)
        for (const flag of row.flags) {
          expect(flag.reason_ar, `${row.attendance_record_id}'s ${flag.flag} needs an Arabic reason`).toBeTruthy()
        }
      }
      const freshReceiptId = queueBody.view_receipt_id as string

      // ── case 4b: a receipt OLDER than view_receipt_ttl_minutes (30) → the same 409 ──
      await ownerPool().query(
        `UPDATE station_view_receipt SET viewed_at = viewed_at - interval '31 minutes' WHERE id = $1`,
        [freshReceiptId],
      )
      const staleReceipt = await supervisorAgent
        .post(`/api/approvals/${stationId}/batch`)
        .set('Idempotency-Key', 'm3-4b-stale-receipt')
        .send({
          scope: { department_id: world.departmentId, date_from: SCOPE_DATE_FROM, date_to: SCOPE_DATE_TO },
          filter: { exclude_flagged: true },
          expected_count: 14111,
          view_receipt_id: freshReceiptId,
          reason: 'دفعة اختبار — عرض قديم (M3.4b)',
        })
      expect(staleReceipt.status, `a receipt past its TTL — got ${staleReceipt.status} (${staleReceipt.text})`).toBe(
        409,
      )
      expect((staleReceipt.body as ErrorEnvelope).code).toBe('ExceptionsNotViewed')

      // A fresh receipt for the REAL batch below (case 4b must not poison case 2's own call).
      const secondQueueRes = await supervisorAgent.get(
        `/api/approvals/${stationId}/queue?${scopeQuery(world.departmentId)}&with_receipt=true`,
      )
      expect(secondQueueRes.status).toBe(200)
      const secondReceiptId = (approvalQueueResponseSchema.parse(secondQueueRes.body).view_receipt_id) as string

      // ── case 2: the REAL batch — 200, 14,111 approved, 25 excluded with reasons ──
      const idempotencyKey = 'm3-2-real-batch'
      const batch = await supervisorAgent
        .post(`/api/approvals/${stationId}/batch`)
        .set('Idempotency-Key', idempotencyKey)
        .send({
          scope: { department_id: world.departmentId, date_from: SCOPE_DATE_FROM, date_to: SCOPE_DATE_TO },
          filter: { exclude_flagged: true },
          expected_count: 14111,
          view_receipt_id: secondReceiptId,
          reason: 'اعتماد جماعي — دفعة الشت داون (M3.2)',
        })
      expect(batch.status, `the real batch must succeed — got ${batch.status} (${batch.text})`).toBe(200)
      const batchBody: BatchResponse = batchResponseSchema.parse(batch.body)
      expect(batchBody.approved_count).toBe(14111)
      expect(batchBody.excluded, 'CONVENTIONS §4: a bulk endpoint states its exclusions').toHaveLength(25)
      const excludedIds = new Set(batchBody.excluded.map((row) => row.attendance_record_id))
      for (const id of world.flaggedIds) expect(excludedIds.has(id), `${id} is in excluded[]`).toBe(true)
      for (const row of batchBody.excluded) {
        expect(row.flags.length, `${row.attendance_record_id} names why it stayed behind`).toBeGreaterThan(0)
      }

      // DB: ONE approval_batch, subject_count 14111, excluded_flagged_count 25, the receipt.
      const { rows: batchRows } = await ownerPool().query<{
        id: string
        subject_count: number
        excluded_flagged_count: number
        view_receipt_id: string | null
      }>('SELECT id, subject_count, excluded_flagged_count, view_receipt_id FROM approval_batch')
      expect(batchRows, 'exactly one approval_batch row (AD-3)').toHaveLength(1)
      const batchRow = batchRows[0]!
      expect(Number(batchRow.subject_count)).toBe(14111)
      expect(Number(batchRow.excluded_flagged_count)).toBe(25)
      expect(batchRow.view_receipt_id).toBe(secondReceiptId)

      // DB: 14,111 approval_action rows with THAT batch_id, one per subject (AD-3 — never a
      // compressed batch-only record).
      const { rows: actionRows } = await ownerPool().query<{ n: string; distinct_subjects: string }>(
        `SELECT count(*)::text AS n, count(DISTINCT subject_ref)::text AS distinct_subjects
           FROM approval_action WHERE batch_id = $1`,
        [batchRow.id],
      )
      expect(actionRows[0]?.n, '14,111 approval_action rows, one per person-day').toBe('14111')
      expect(actionRows[0]?.distinct_subjects).toBe('14111')

      // DB: the 14,111 moved on. Client approval is ON (seedChainWorld default) — the client
      // station opened a pending client_approval item and the record itself sits at HR.
      const hrStation = world.chain.stations.find((s) => s.stationKind === 'hr')
      if (!hrStation) throw new Error('m3: the fixture chain has no hr station')
      const { rows: hrRows } = await ownerPool().query<{ n: string }>(
        'SELECT count(*)::text AS n FROM attendance_record WHERE current_station_id = $1 AND id = ANY($2::text[])',
        [hrStation.id, world.unflaggedIds],
      )
      expect(hrRows[0]?.n, 'the 14,111 approved records reach HR (spec §2.4)').toBe('14111')

      const { rows: clientApprovalRows } = await ownerPool().query<{ n: string }>(
        `SELECT count(*)::text AS n FROM client_approval
          WHERE attendance_record_id = ANY($1::text[]) AND state = 'pending'`,
        [world.unflaggedIds],
      )
      expect(clientApprovalRows[0]?.n, '14,111 pending client_approval items opened').toBe('14111')

      // DB: the 25 flagged records are UNMOVED — still at the supervisor, ORIGINAL
      // current_station_since (compare to what the fixture — never this call — seeded).
      const { rows: afterRows } = await ownerPool().query<{
        id: string
        current_station_id: string
        current_station_since: string
      }>(
        `SELECT id, current_station_id, current_station_since::text
           FROM attendance_record WHERE id = ANY($1::text[])`,
        [world.flaggedIds],
      )
      expect(afterRows).toHaveLength(25)
      for (const row of afterRows) {
        expect(row.current_station_id, `${row.id} stays at the supervisor`).toBe(stationId)
        expect(
          row.current_station_since,
          `${row.id} keeps its ORIGINAL current_station_since — the batch never touched it`,
        ).toBe(sinceBefore.get(row.id))
      }

      // ── case 6: batch_completed notification to the actor ──
      const { rows: notificationRows } = await ownerPool().query<{ n: string }>(
        `SELECT count(*)::text AS n FROM notification
          WHERE kind = 'batch_completed' AND recipient_user_id = $1`,
        [world.supervisor.userAccountId],
      )
      expect(
        Number(notificationRows[0]?.n),
        'a batch_completed notification to the actor (spec §2.11) — P6-T08 owes the router',
      ).toBeGreaterThanOrEqual(1)

      // ── the idempotency replay: the SAME key, the SAME body → the SAME batch_id, no second write ──
      const replay = await supervisorAgent
        .post(`/api/approvals/${stationId}/batch`)
        .set('Idempotency-Key', idempotencyKey)
        .send({
          scope: { department_id: world.departmentId, date_from: SCOPE_DATE_FROM, date_to: SCOPE_DATE_TO },
          filter: { exclude_flagged: true },
          expected_count: 14111,
          view_receipt_id: secondReceiptId,
          reason: 'اعتماد جماعي — دفعة الشت داون (M3.2)',
        })
      expect(replay.status).toBe(200)
      expect((replay.body as BatchResponse).batch_id).toBe(batchBody.batch_id)
      const { rows: batchCountAfterReplay } = await ownerPool().query<{ n: string }>(
        'SELECT count(*)::text AS n FROM approval_batch',
      )
      expect(batchCountAfterReplay[0]?.n, 'CONVENTIONS §4: a replay produces ONE side effect').toBe('1')
    },
    900_000,
  )

  it('case 5a — an actor holding workflow.approval.act but not .batch → 403 (small world; RED: route unregistered)', async () => {
    const world = await seedChainWorld(app, { clientApprovalEnabled: false, records: 3 })
    const supervisorStation = world.chain.stations[0]!
    for (const record of world.records) {
      await seedSubjectAtStation({ recordId: record.id, stationId: supervisorStation.id })
    }
    const actWithoutBatch = await app.asStaffWith(['workflow.approval.act'])

    const res = await actWithoutBatch.agent
      .post(`/api/approvals/${supervisorStation.id}/batch`)
      .set('Idempotency-Key', 'm3-5a')
      .send({
        scope: { department_id: world.org.openDepartmentId, date_from: '2026-05-01', date_to: '2026-05-03' },
        filter: { exclude_flagged: true },
        expected_count: 3,
        reason: 'دفعة اختبار — صلاحية ناقصة (M3.5a)',
      })
    expect(
      res.status,
      `.act without .batch must be refused by name — got ${res.status} (${res.text})`,
    ).toBe(403)
    expect((res.body as ErrorEnvelope).code).toBe('PermissionDenied')
  })

  it(
    'case 5b — an external_client_rep at the client station holds portals.client.batch (PD-454 OR) ' +
      '— never a permission refusal (small world; RED: route unregistered, never 403)',
    async () => {
      const world = await seedChainWorld(app, { clientApprovalEnabled: true, records: 2 })
      const clientRep = world.actors.clientRep
      if (!clientRep) throw new Error('m3-5b: seedChainWorld with clientApprovalEnabled must return a client rep')
      const clientStation = world.chain.stations.find((s) => s.stationKind === 'client_rep')
      if (!clientStation) throw new Error('m3-5b: the fixture chain has no client_rep station')

      const res = await clientRep.agent
        .post(`/api/approvals/${clientStation.id}/batch`)
        .set('Idempotency-Key', 'm3-5b')
        .send({
          scope: { department_id: world.org.openDepartmentId, date_from: '2026-05-01', date_to: '2026-05-02' },
          filter: { exclude_flagged: true },
          expected_count: 0,
          reason: 'دفعة اختبار — ممثل العميل (M3.5b)',
        })
      // OPEN POINT (report it, do not decide it further): the client_rep station never HOLDS
      // an attendance_record (holds_subject = false, spec §2.4), so what a "batch at the
      // client station" iterates over — client_approval items, presumably — is P6-T05's own
      // design question, not landed anywhere today. The one thing this case CAN pin from the
      // matrix alone (PD-454: `portals.client.batch: A` for `external_client_rep`) is that the
      // permission layer must never be the reason this call fails — asserted as "never 403",
      // the same idiom `close-blocked-by-unauthorised-ot.spec.ts` and `assertRouteSanity` use
      // for "a route gap is not a permission failure wearing its clothes".
      expect(res.status, 'never 403 — the OR-ed portals.client.batch code must satisfy the guard').not.toBe(403)
    },
  )

  it('case 7 — tenancy: the batch route as asStaffOf(second) → 404 (small world)', async () => {
    const world = await seedChainWorld(app, { clientApprovalEnabled: false, records: 2 })
    const supervisorStation = world.chain.stations[0]!
    for (const record of world.records) {
      await seedSubjectAtStation({ recordId: record.id, stationId: supervisorStation.id })
    }

    const control = await app.asStaff()
    const controlResponse = await control.agent
      .post(`/api/approvals/${supervisorStation.id}/batch`)
      .send({
        scope: { department_id: world.org.openDepartmentId, date_from: '2026-05-01', date_to: '2026-05-02' },
        filter: { exclude_flagged: true },
        expected_count: 2,
        reason: 'دفعة اختبار — تحكم (M3.7)',
      })
    expect(
      controlResponse.status,
      'route not registered yet — red for the right reason until P6-T05 lands',
    ).not.toBe(404)

    const { agent } = await app.asStaffOf(second.id)
    const response = await agent
      .post(`/api/approvals/${supervisorStation.id}/batch`)
      .send({
        scope: { department_id: world.org.openDepartmentId, date_from: '2026-05-01', date_to: '2026-05-02' },
        filter: { exclude_flagged: true },
        expected_count: 2,
        reason: 'دفعة اختبار — كيان آخر (M3.7)',
      })
    expect(response.status, 'never 403 — a foreign station is a station that does not exist').not.toBe(403)
    expect(response.status, 'a foreign-entity station is 404 in the envelope (PD-191)').toBe(404)
    const { rows } = await ownerPool().query<{ n: string }>(
      'SELECT count(*)::text AS n FROM approval_batch WHERE station_id = $1',
      [supervisorStation.id],
    )
    expect(rows[0]?.n, 'nothing written across the tenancy boundary').toBe('0')
  })
})
