import type { Agent } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createClassificationRunner } from '../../../src/operations/classification/index.js'
import { drainRefreshQueue } from '../../../src/operations/rostering/projections/drain.js'
import { withTransaction } from '../../../src/platform/db/tx.js'
import { seedContractFixture, seedLookupsFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedHolidayFixture, seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedAttendanceRecordFixture, seedAttendanceRuleLayer } from '../../fixtures/p3/index.js'
import { seedAccountingPeriodFixture } from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

const OLD_DATE = '2026-05-29'
const NEW_DATE = '2026-06-05'
const CTX = {
  actorId: 'p4-holiday-move-refresh',
  actorRole: 'system',
  realm: 'staff' as const,
  requestId: 'p4-holiday-move-refresh',
}

type HolidayWorld = {
  agent: Agent
  calendarId: string
  contractId: string
  departmentId: string
  holidayId: string
  personId: string
  recordIds: string[]
}

let app: TestApp

beforeAll(async () => {
  app = await createTestApp()
})

afterAll(async () => {
  await app?.close()
})

beforeEach(async () => {
  await app.asStaff()
})

function nextDay(date: string): string {
  const next = new Date(`${date}T00:00:00Z`)
  next.setUTCDate(next.getUTCDate() + 1)
  return next.toISOString().slice(0, 10)
}

async function seedHolidayWorld(n: number): Promise<HolidayWorld> {
  const { agent } = await app.asStaff()
  const org = await seedOrgFixture()
  const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
  const person = await seedPersonFixture({ n })
  const contract = await seedContractFixture({
    n,
    personId: person.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    jobTitleId: lookups.jobTitleIds[0],
    gradeId: lookups.gradeIds[0],
  })

  await seedRosterCoverFixture({
    contractIds: [contract.id],
    period: '2026-05',
    hours: 8,
    restDates: [OLD_DATE],
  })
  await seedRosterCoverFixture({
    contractIds: [contract.id],
    period: '2026-06',
    hours: 8,
    restDates: [NEW_DATE],
  })

  const recordIds: string[] = []
  for (const entryDate of ['2026-05-28', OLD_DATE, '2026-06-04', NEW_DATE]) {
    const record = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: org.openDepartmentId,
      entryDate,
      deviceSeconds: 47400,
      payableSeconds: 47700,
      sourceFlag: 'يدوي',
      segments: [{ inAt: `${entryDate}T17:21:00+03:00`, outAt: `${nextDay(entryDate)}T06:31:00+03:00`, origin: 'supervisor_typed' }],
      ...(entryDate === OLD_DATE || entryDate === NEW_DATE ? { acceptOutOfRoster: true } : {}),
    })
    recordIds.push(record.id)
  }

  const holiday = await seedHolidayFixture({
    n,
    dates: [OLD_DATE],
    confirmed: true,
    recognitions: [{
      commercialContractId: org.commercialContractId,
      recognised: true,
      billingTreatment: 'as_holiday',
    }],
  })
  await seedAttendanceRuleLayer()

  // Consume fixture-time roster generations first. The move under test must be the only
  // source of later holiday_change runs and coverage must begin from a classified baseline.
  await withTransaction((tx) => drainRefreshQueue(tx, CTX))
  const classifier = createClassificationRunner()
  await classifier.run({ scope: 'person', ref: person.id, period: '2026-05' }, CTX)
  await classifier.run({ scope: 'person', ref: person.id, period: '2026-06' }, CTX)

  return {
    agent,
    calendarId: holiday.calendarId,
    contractId: contract.id,
    departmentId: org.openDepartmentId,
    holidayId: holiday.holidayIds[0]!,
    personId: person.id,
    recordIds,
  }
}

async function moveHoliday(world: HolidayWorld) {
  return world.agent.put(`/api/holidays/${world.holidayId}`).send({
    calendar_id: world.calendarId,
    date: NEW_DATE,
    name_ar: 'عطلة منقولة لاختبار التصنيف',
    block_id: null,
    length_days: 1,
    day_index: 1,
  })
}

async function buckets(world: HolidayWorld): Promise<Map<string, number>> {
  const { rows } = await ownerPool().query<{ entry_date: string; holiday_seconds: number }>(
    `SELECT ar.entry_date::text AS entry_date, dc.holiday_seconds
       FROM attendance_record ar
       JOIN day_classification dc ON dc.attendance_record_id = ar.id
      WHERE ar.id = ANY($1::text[])
      ORDER BY ar.entry_date`,
    [world.recordIds],
  )
  return new Map(rows.map((row) => [row.entry_date, row.holiday_seconds]))
}

async function runIds(): Promise<Set<string>> {
  const { rows } = await ownerPool().query<{ id: string }>('SELECT id FROM classification_run')
  return new Set(rows.map((row) => row.id))
}

describe('holiday date moves · PD-621 recognition refresh and proposed-month governance', () => {
  it('removes both old rest-cover holiday buckets and adds both new buckets in the writer transaction', async () => {
    const world = await seedHolidayWorld(8501)
    const beforeBuckets = await buckets(world)
    expect(beforeBuckets.get('2026-05-28')).toBeGreaterThan(0)
    expect(beforeBuckets.get(OLD_DATE)).toBeGreaterThan(0)
    expect(beforeBuckets.get('2026-06-04')).toBe(0)
    expect(beforeBuckets.get(NEW_DATE)).toBe(0)
    const baselineRuns = await runIds()

    const response = await moveHoliday(world)
    expect(response.status).toBe(200)

    const afterBuckets = await buckets(world)
    expect(afterBuckets.get('2026-05-28')).toBe(0)
    expect(afterBuckets.get(OLD_DATE)).toBe(0)
    expect(afterBuckets.get('2026-06-04')).toBeGreaterThan(0)
    expect(afterBuckets.get(NEW_DATE)).toBeGreaterThan(0)

    const { rows: runs } = await ownerPool().query<{ trigger_kind: string; period: string }>(
      `SELECT trigger_kind, period FROM classification_run WHERE id <> ALL($1::text[])
        AND trigger_kind = 'holiday_change' AND period = ANY($2::text[])`,
      [[...baselineRuns], ['2026-05', '2026-06']],
    )
    expect(runs.some((run) => run.period === '2026-05')).toBe(true)
    expect(runs.some((run) => run.period === '2026-06')).toBe(true)

    for (const period of ['2026-05', '2026-06']) {
      const last = period === '2026-05' ? '2026-05-31' : '2026-06-30'
      const { rows: coverage } = await ownerPool().query<{
        records: number; classified: number; missing: number; stale: number; halted: number
      }>(
        `SELECT records, classified, missing, stale, halted
           FROM classification_coverage(ARRAY[$1]::text[], $2::date, $3::date)`,
        [world.contractId, `${period}-01`, last],
      )
      expect(coverage[0]).toMatchObject({ missing: 0, stale: 0, halted: 0 })
      const { rows: gaps } = await ownerPool().query(
        `SELECT attendance_record_id FROM classification_coverage_gaps(
           ARRAY[$1]::text[], $2::date, $3::date)`,
        [world.contractId, `${period}-01`, last],
      )
      expect(gaps).toHaveLength(0)
    }
  })

  it.each(['2026-05', '2026-06'])('refuses a move when the %s side touches a proposed month, without writing', async (period) => {
    const world = await seedHolidayWorld(period === '2026-05' ? 8502 : 8503)
    await seedAccountingPeriodFixture({
      departmentId: world.departmentId,
      yearMonth: period,
      status: 'proposed',
    })
    const beforeRuns = await runIds()
    const beforeBuckets = await buckets(world)

    const response = await moveHoliday(world)
    expect(response.status).toBe(409)
    expect(response.body.code).toBe('PeriodProposed')
    expect(response.body.details?.year_month).toBe(period)

    const { rows: holidayRows } = await ownerPool().query<{
      date: string; confirmed_at: string | null
    }>(
      `SELECT date::text AS date, confirmed_at::text AS confirmed_at FROM holiday WHERE id = $1`,
      [world.holidayId],
    )
    expect(holidayRows[0]?.date).toBe(OLD_DATE)
    expect(holidayRows[0]?.confirmed_at).not.toBeNull()
    expect(await runIds()).toEqual(beforeRuns)
    expect(await buckets(world)).toEqual(beforeBuckets)
  })
})
