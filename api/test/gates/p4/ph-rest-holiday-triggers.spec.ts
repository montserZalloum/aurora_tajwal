import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Agent } from 'supertest'
import { seedContractFixture, seedLookupsFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedHolidayFixture, seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedAttendanceRecordFixture, seedAttendanceRuleLayer } from '../../fixtures/p3/index.js'
import { createClassificationRunner } from '../../../src/operations/classification/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

const PH_DATE = '2026-05-27'
const CTX = { actorId: 'qp1-091-trigger', actorRole: 'system', realm: 'staff' as const, requestId: 'qp1-091-trigger' }

let app: TestApp
beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-05-10T06:00:00Z'))
  app = await createTestApp()
})
afterAll(async () => {
  await app?.close()
  vi.useRealTimers()
})

async function world() {
  const { agent } = await app.asStaff()
  const org = await seedOrgFixture()
  const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
  const person = await seedPersonFixture({ n: 1 })
  const contract = await seedContractFixture({ n: 1, personId: person.id, siteId: org.siteId,
    departmentId: org.openDepartmentId, jobTitleId: lookups.jobTitleIds[0], gradeId: lookups.gradeIds[0] })
  await seedRosterCoverFixture({ contractIds: [contract.id], period: '2026-05', hours: 8,
    restDates: [PH_DATE] })
  const recordIds: string[] = []
  for (const entry of ['2026-05-26', PH_DATE]) {
    const next = entry === PH_DATE ? '2026-05-28' : PH_DATE
    const record = await seedAttendanceRecordFixture({
      employmentContractId: contract.id, departmentId: org.openDepartmentId, entryDate: entry,
      deviceSeconds: 47400, payableSeconds: 47700, sourceFlag: 'يدوي',
      segments: [{ inAt: `${entry}T17:21:00+03:00`, outAt: `${next}T06:31:00+03:00`, origin: 'supervisor_typed' }],
      ...(entry === PH_DATE ? { acceptOutOfRoster: true } : {}),
    })
    recordIds.push(record.id)
  }
  const calendar = await seedHolidayFixture({ dates: [] })
  await seedAttendanceRuleLayer()
  await createClassificationRunner().run({ scope: 'person', ref: person.id, period: '2026-05' }, CTX)
  const created = await agent.post('/api/holidays').send({ calendar_id: calendar.calendarId,
    date: PH_DATE, name_ar: 'عطلة راحة QP1-091', block_id: null, length_days: 1, day_index: 1 })
  expect(created.status).toBeLessThan(300)
  const holidayId = (created.body as { id: string }).id
  return { agent, holidayId, commercialContractId: org.commercialContractId, recordIds }
}

async function snapshot(recordIds: string[]) {
  const { rows } = await ownerPool().query<{
    attendance_record_id: string; trace_id: string; basic_seconds: number;
    rest_day_seconds: number; holiday_seconds: number; midnight_split_applied: boolean
  }>(`SELECT attendance_record_id, trace_id, basic_seconds, rest_day_seconds,
            holiday_seconds, midnight_split_applied FROM day_classification
       WHERE attendance_record_id = ANY($1::text[]) ORDER BY entry_date`, [recordIds])
  const { rows: choices } = await ownerPool().query<{ attendance_record_id: string; n: number }>(
    `SELECT subject_ref->>'attendance_record_id' AS attendance_record_id, count(*)::int AS n
       FROM review_queue_item WHERE kind = 'midnight_ph_choice' AND status <> 'resolved'
         AND subject_ref->>'attendance_record_id' = ANY($1::text[])
      GROUP BY subject_ref->>'attendance_record_id'`, [recordIds])
  return { rows, choiceCount: choices.reduce((sum, item) => sum + item.n, 0) }
}

async function expectTransition(recordIds: string[], previous: Awaited<ReturnType<typeof snapshot>>,
  expected: { crossingIn: [number, number]; crossingOut: [number, number]; choices: number }) {
  const current = await snapshot(recordIds)
  expect(current.rows).toHaveLength(2)
  for (const [index, [nonPh, holiday]] of [expected.crossingIn, expected.crossingOut].entries()) {
    const row = current.rows[index]!
    expect(row.trace_id).not.toBe(previous.rows[index]?.trace_id)
    expect(row.holiday_seconds).toBe(holiday)
    expect((index === 0 ? row.basic_seconds : row.rest_day_seconds)).toBe(nonPh)
    expect(row.midnight_split_applied).toBe(holiday > 0)
  }
  expect(current.choiceCount).toBe(expected.choices)
  const { rows: runs } = await ownerPool().query<{ record_count: number }>(
    `SELECT record_count FROM classification_run WHERE trigger_kind = 'holiday_change'
      ORDER BY started_at DESC, id DESC LIMIT 1`)
  expect(runs[0]?.record_count, 'the holiday trigger must select both crossing entry dates').toBe(2)
  return current
}

async function recognition(agent: Agent, holidayId: string, commercialContractId: string, recognised: boolean) {
  const response = await agent.put(`/api/holidays/${holidayId}/recognition`).send({
    recognitions: [{ commercial_contract_id: commercialContractId, recognised, billing_treatment: 'as_holiday' }],
  })
  expect(response.status).toBeLessThan(300)
}

describe('PD-621 · rest-day holiday lifecycle reclassifies both midnight orientations', () => {
  it('confirmation reclassifies the holiday entry and preceding entry, opening both choices', async () => {
    const w = await world()
    await recognition(w.agent, w.holidayId, w.commercialContractId, true)
    const before = await snapshot(w.recordIds)
    const response = await w.agent.post('/api/holidays/confirm').send({ holiday_ids: [w.holidayId] })
    expect(response.status).toBeLessThan(300)
    await expectTransition(w.recordIds, before, { crossingIn: [24240, 23460],
      crossingOut: [23760, 23940], choices: 2 })
  })

  it('recognition opens both choices; un-recognition and archival close them', async () => {
    const w = await world()
    const confirmed = await w.agent.post('/api/holidays/confirm').send({ holiday_ids: [w.holidayId] })
    expect(confirmed.status).toBeLessThan(300)
    let before = await snapshot(w.recordIds)
    await recognition(w.agent, w.holidayId, w.commercialContractId, true)
    before = await expectTransition(w.recordIds, before, { crossingIn: [24240, 23460],
      crossingOut: [23760, 23940], choices: 2 })
    await recognition(w.agent, w.holidayId, w.commercialContractId, false)
    before = await expectTransition(w.recordIds, before, { crossingIn: [28800, 0],
      crossingOut: [47700, 0], choices: 0 })
    await recognition(w.agent, w.holidayId, w.commercialContractId, true)
    before = await expectTransition(w.recordIds, before, { crossingIn: [24240, 23460],
      crossingOut: [23760, 23940], choices: 2 })
    const archived = await w.agent.post(`/api/holidays/${w.holidayId}/archive`).send({})
    expect(archived.status).toBeLessThan(300)
    await expectTransition(w.recordIds, before, { crossingIn: [28800, 0],
      crossingOut: [47700, 0], choices: 0 })
  })
})
