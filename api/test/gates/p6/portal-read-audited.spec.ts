import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { clientSheetResponseSchema } from '@tajwal/contracts'
import { seedContractFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedAttendanceRecordFixture } from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { prepareAttendanceForApprovalFixture, seedRoutingWorld } from '../../workflow/approval-routing/fixtures.js'

/** Re-pinned by PD-650/PD-653: portal reads enumerate sheet instances and worker rows. */

const PERIOD = '2026-09'
const DATES = Array.from({ length: 5 }, (_, index) => `${PERIOD}-${String(index + 1).padStart(2, '0')}`)

async function auditRowsFor(departmentId: string): Promise<unknown[]> {
  const { rows } = await ownerPool().query(
    `SELECT id FROM audit_event WHERE entity_type = 'attendance_sheet' AND entity_id = $1 AND action = 'read'`,
    [departmentId],
  )
  return rows
}

describe('gates/p6 · client portal reads the daily-sheet path without writing read audit', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  it('daily and monthly reads return submitted sheets plus worker rows and write no read audit', async () => {
    const world = await seedRoutingWorld(app, DATES, { clientFinal: true })
    const recordIds = new Map(world.records.map((record) => [record.entryDate, [record.id]]))
    const addedContractIds: string[] = []

    for (let personNumber = 2; personNumber <= 12; personNumber += 1) {
      const person = await seedPersonFixture({ n: 98_000 + personNumber, nameAr: `موظف البوابة ${personNumber}` })
      const contract = await seedContractFixture({
        n: 98_000 + personNumber,
        personId: person.id,
        siteId: world.org.siteId,
        departmentId: world.org.openDepartmentId,
      })
      addedContractIds.push(contract.id)
      await seedRosterCoverFixture({ contractIds: [contract.id], period: PERIOD, hours: 8, restWeekdays: [] })
      for (const entryDate of DATES) {
        const record = await seedAttendanceRecordFixture({
          employmentContractId: contract.id,
          departmentId: world.org.openDepartmentId,
          entryDate,
          payableSeconds: 8 * 3_600,
          deviceSeconds: 8 * 3_600,
        })
        recordIds.get(entryDate)!.push(record.id)
      }
    }

    await prepareAttendanceForApprovalFixture({
      contractIds: [world.contract.id, ...addedContractIds],
      periods: [PERIOD],
      legalEntityId: world.org.legalEntityId,
    })

    for (const sheet of world.sheets) {
      const signed = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
        signed_by: null,
        note: null,
        route: [world.final.id],
      })
      expect(signed.status, signed.text).toBe(200)
    }

    const targetDate = DATES[2]!
    const dailyResponse = await world.approver.agent.get(
      `/api/portal/client/sheets/daily?department_id=${world.org.openDepartmentId}&date=${targetDate}`,
    )
    expect(dailyResponse.status, dailyResponse.text).toBe(200)
    const daily = clientSheetResponseSchema.parse(dailyResponse.body)
    expect(daily.rows.map((row) => row.attendance_record_id).toSorted()).toEqual(recordIds.get(targetDate)!.toSorted())
    expect(daily.sheets).toContainEqual(expect.objectContaining({ daily_sheet_id: world.sheets[2]!.id, at_client_station: true }))

    const monthlyResponse = await world.approver.agent.get(
      `/api/portal/client/sheets/monthly?department_id=${world.org.openDepartmentId}&period=${PERIOD}`,
    )
    expect(monthlyResponse.status, monthlyResponse.text).toBe(200)
    const monthly = clientSheetResponseSchema.parse(monthlyResponse.body)
    expect(monthly.rows).toHaveLength(60)
    expect(new Set(monthly.rows.map((row) => row.attendance_record_id))).toEqual(
      new Set([...recordIds.values()].flat()),
    )
    expect(monthly.sheets).toHaveLength(5)
    expect(monthly.pending_count).toBe(5)
    expect(await auditRowsFor(world.org.openDepartmentId)).toEqual([])
  })

  it('repeated client views of a sheet do not mutate its instance or actions', async () => {
    const world = await seedRoutingWorld(app, [DATES[0]!], { clientFinal: true })
    const sheet = world.sheets[0]!
    const signed = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null,
      note: null,
      route: [world.final.id],
    })
    expect(signed.status, signed.text).toBe(200)

    const readUrl = `/api/portal/client/sheets/daily?department_id=${world.org.openDepartmentId}&date=${sheet.entryDate}`
    const first = await world.approver.agent.get(readUrl)
    const second = await world.approver.agent.get(readUrl)
    expect(first.status).toBe(200)
    expect(second.status).toBe(200)
    const { rows: actions } = await ownerPool().query(
      `SELECT id FROM approval_action WHERE subject_kind = 'daily_sheet' AND subject_ref = $1`,
      [sheet.id],
    )
    expect(actions).toHaveLength(1)
    expect(await auditRowsFor(world.org.openDepartmentId)).toEqual([])
  })
})
