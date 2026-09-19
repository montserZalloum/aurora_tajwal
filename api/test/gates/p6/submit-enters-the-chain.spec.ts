import { submitResponseSchema, type ErrorEnvelope, type SubmitResponse } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedContractFixture, seedOrgFixture } from '../../fixtures/p1/index.js'
import { seedAttendanceRecordFixture, seedDailySheetFixture } from '../../fixtures/p3/index.js'
import { seedChainWorld, seedSubjectAtStation, type ChainFixture } from '../../fixtures/p6/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, seedSecondLegalEntity, type SecondLegalEntity, type TestApp } from '../../support/app.js'

/**
 * P6-FIX-03 — spec §2.2's `captured → submit → in_chain @ first station` had NO
 * production route and NO production producer: only the seed (`db/seed/p6/walk.ts`)
 * and the specs called `ApprovalService.submit()` directly. This file is the
 * orchestrator's falsifier for the two producers the fix adds:
 *
 *   (a) the supervisor's daily-sheet SIGN (`POST /api/daily-sheets/{id}/sign`,
 *       phase 3) now submits the sheet's own records — requirements.md §6: "the
 *       supervisor's signature of the daily sheet IS the sheet's submission to the
 *       chain". `sync`'s `dailySheetSignedHooks` (`surfaces/sync/sign-hooks.ts`) is
 *       the registry; `surfaces/workflow/subscriptions/sign.ts` is the subscriber.
 *   (b) the creator's own `POST /approvals/submit` (T-1), spec §2.2's "submit
 *       (creator, or automatic for آلي/مقترح)".
 *
 * `ApprovalService.submit` itself changed shape (P6-FIX-03): it no longer throws
 * `ChainNotResolved` for a `captured`/`reopened` record whose department has no
 * chain — it SKIPS the record (stays `captured`/`reopened`, untouched) and reports
 * it in the additive `{submitted, skipped}` return. `daily-sheet-sign.spec.ts`'s own
 * `DailySheetRow` (fifteen keys, PD-326) carries no additive field for this — the
 * skip is silent from the sign response's own point of view, asserted here only
 * against the record's OWN status afterwards, never against the sign response body.
 *
 * PINS: spec §2.2 (154-168, the state machine); requirements.md §6; PD-452
 * (`attendance_record.status`: captured · in_chain · approved · reopened); FR-ROS-6
 * (a `reopened` record re-enters the chain through this same `submit`); CONVENTIONS
 * §4 (mandatory `legal_entity_id` scope — M1 10a-c's 404-not-403 tenancy rule,
 * applied to `POST /approvals/submit` in `approval.controller.ts`).
 */

async function readRecordStatus(
  recordId: string,
): Promise<{ status: string; current_station_id: string | null; current_station_since: Date | null }> {
  const { rows } = await ownerPool().query<{
    status: string
    current_station_id: string | null
    current_station_since: Date | null
  }>(
    `SELECT status, current_station_id, current_station_since FROM attendance_record WHERE id = $1`,
    [recordId],
  )
  const row = rows[0]
  if (!row) throw new Error(`readRecordStatus: no attendance_record ${recordId}`)
  return row
}

async function approvalActionsFor(recordId: string): Promise<unknown[]> {
  const { rows } = await ownerPool().query(
    `SELECT id FROM approval_action WHERE subject_kind = 'attendance_record' AND subject_ref = $1`,
    [recordId],
  )
  return rows
}

function stationOf(chain: ChainFixture, kind: 'supervisor' | 'hr' | 'payroll_intake' | 'client_rep') {
  const station = chain.stations.find((s) => s.stationKind === kind)
  if (!station) throw new Error(`stationOf: chain ${chain.chainId} has no ${kind} station`)
  return station
}

function expectTenancy404(response: { status: number; body: unknown; text: string }): void {
  expect(response.status, `never 403 — a permission failure wearing 404's clothes — got ${response.status} (${response.text})`).not.toBe(403)
  expect(response.status, `a foreign-entity subject is a subject that does not exist — got ${response.status} (${response.text})`).toBe(404)
  const envelope = response.body as ErrorEnvelope
  expect(envelope.message_en, 'the scoped read\'s own "does not exist" text').toMatch(/does not exist/)
}

describe('submit-enters-the-chain.spec.ts — P6-FIX-03: the two producers of spec §2.2\'s captured → submit → in_chain', () => {
  let app: TestApp
  let second: SecondLegalEntity

  beforeAll(async () => {
    app = await createTestApp()
    second = await seedSecondLegalEntity()
  })

  afterAll(async () => {
    await second?.cleanup()
    await app?.close()
  })

  describe('(a) the supervisor signature submits the sheet\'s records', () => {
    it('moves every captured record of a signed sheet to the first station, leaves an already in_chain one untouched, and writes no approval_action', async () => {
      const world = await seedChainWorld(app, { clientApprovalEnabled: false, records: 1, period: '2026-05' })
      const sheetDate = world.records[0]!.entryDate
      const supervisorStation = stationOf(world.chain, 'supervisor')
      const hrStation = stationOf(world.chain, 'hr')

      // A second record, same department/date, already in_chain at HR before the
      // sign — proves `submit()`'s "never called on a record already in_chain"
      // case actually leaves it alone rather than moving it again.
      const contract2 = await seedContractFixture({
        n: 2,
        siteId: world.org.siteId,
        departmentId: world.org.openDepartmentId,
      })
      const record2 = await seedAttendanceRecordFixture({
        employmentContractId: contract2.id,
        departmentId: world.org.openDepartmentId,
        entryDate: sheetDate,
        payableSeconds: 0,
        deviceSeconds: 0,
        status: 'captured',
      })
      await seedSubjectAtStation({
        recordId: record2.id,
        stationId: hrStation.id,
        since: `${sheetDate}T09:00:00+03:00`,
      })

      const sheet = await seedDailySheetFixture({
        departmentId: world.org.openDepartmentId,
        siteId: world.org.siteId,
        sheetDate,
      })

      // `daily-sheet.service.ts`'s `sign()` scopes the sheet read by `ScopeContext`'s
      // OWN `legal_entity`-kind rows (`scopedByLegalEntity`, `kernel/iam`'s `scoped()`
      // — it does not walk department → legal_entity ancestry), so the DEPARTMENT-
      // scoped station actor cannot read this route at all; `app.asStaff()` is the
      // SAME broad session `daily-sheet-sign.spec.ts` itself signs with (P3-T27).
      const { agent: signerAgent } = await app.asStaff()
      const lowerBound = Date.now() - 2_000
      const response = await signerAgent
        .post(`/api/daily-sheets/${sheet.id}/sign`)
        .send({ signed_by: null, note: null })
      expect(response.status, response.text).toBe(200)

      // The captured record the sheet's date/department names: submitted.
      const after1 = await readRecordStatus(world.records[0]!.id)
      expect(after1.status).toBe('in_chain')
      expect(after1.current_station_id).toBe(supervisorStation.id)
      expect(after1.current_station_since).not.toBeNull()
      expect(after1.current_station_since!.getTime()).toBeGreaterThanOrEqual(lowerBound)

      // submit() writes no approval_action — the first action is the supervisor's
      // OWN subsequent approve, not the submission itself.
      expect(await approvalActionsFor(world.records[0]!.id)).toEqual([])

      // The record already in_chain at HR: untouched.
      const after2 = await readRecordStatus(record2.id)
      expect(after2.status).toBe('in_chain')
      expect(after2.current_station_id).toBe(hrStation.id)
    })

    it('a department with no configured chain still signs, and its captured records stay captured', async () => {
      const org = await seedOrgFixture()
      const contract = await seedContractFixture({ siteId: org.siteId, departmentId: org.openDepartmentId })
      const entryDate = '2026-06-05'
      const record = await seedAttendanceRecordFixture({
        employmentContractId: contract.id,
        departmentId: org.openDepartmentId,
        entryDate,
        payableSeconds: 0,
        deviceSeconds: 0,
        status: 'captured',
      })
      const sheet = await seedDailySheetFixture({
        departmentId: org.openDepartmentId,
        siteId: org.siteId,
        sheetDate: entryDate,
      })

      const { agent } = await app.asStaff()
      const response = await agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({ signed_by: null, note: null })
      expect(response.status, response.text).toBe(200)
      expect((response.body as { status: string }).status).toBe('supervisor_signed')

      const after = await readRecordStatus(record.id)
      expect(after.status, 'no approval_chain covers this department — submit() skips it, never throws').toBe('captured')
      expect(after.current_station_id).toBeNull()
    })
  })

  describe('(b) POST /approvals/submit — the creator\'s own submission', () => {
    it('submits a captured record and a reopened one, skips an approved one as not_captured, and reports the counts', async () => {
      const world = await seedChainWorld(app, { clientApprovalEnabled: false, records: 1, period: '2026-05' })
      const supervisorStation = stationOf(world.chain, 'supervisor')

      const reopenedRecord = await seedAttendanceRecordFixture({
        employmentContractId: world.employmentContractId,
        departmentId: world.org.openDepartmentId,
        entryDate: '2026-05-10',
        payableSeconds: 0,
        deviceSeconds: 0,
        status: 'reopened',
      })
      const approvedRecord = await seedAttendanceRecordFixture({
        employmentContractId: world.employmentContractId,
        departmentId: world.org.openDepartmentId,
        entryDate: '2026-05-11',
        payableSeconds: 0,
        deviceSeconds: 0,
        status: 'approved',
      })

      const response = await world.actors.supervisor.agent
        .post('/api/approvals/submit')
        .send({
          subject_kind: 'attendance_record',
          subject_refs: [world.records[0]!.id, reopenedRecord.id, approvedRecord.id],
        })
      expect(response.status, response.text).toBe(200)
      const body: SubmitResponse = submitResponseSchema.parse(response.body)
      expect(body.submitted).toBe(2)
      expect(body.skipped).toEqual([{ attendance_record_id: approvedRecord.id, reason: 'not_captured' }])

      const captured = await readRecordStatus(world.records[0]!.id)
      expect(captured.status).toBe('in_chain')
      expect(captured.current_station_id).toBe(supervisorStation.id)

      const reopened = await readRecordStatus(reopenedRecord.id)
      expect(reopened.status, 'FR-ROS-6: a reopened record re-enters the chain through submit() too').toBe('in_chain')
      expect(reopened.current_station_id).toBe(supervisorStation.id)

      const approved = await readRecordStatus(approvedRecord.id)
      expect(approved.status, 'already approved — skipped, never moved').toBe('approved')
      expect(approved.current_station_id).toBeNull()
    })

    it('a subject_ref from another legal entity reads as 404, never 403', async () => {
      const world = await seedChainWorld(app, { clientApprovalEnabled: false, records: 1, period: '2026-05' })
      const { agent } = await app.asStaffOf(second.id)

      const response = await agent
        .post('/api/approvals/submit')
        .send({ subject_kind: 'attendance_record', subject_refs: [world.records[0]!.id] })
      expectTenancy404(response)

      // Nothing moved — the default entity's own record is exactly where it started.
      const untouched = await readRecordStatus(world.records[0]!.id)
      expect(untouched.status).toBe('captured')
    })
  })
})
