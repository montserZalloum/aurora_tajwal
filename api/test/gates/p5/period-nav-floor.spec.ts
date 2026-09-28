import { payrollPeriodsResponseSchema } from '@tajwal/contracts'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { seedContractFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedAttendanceRecordFixture } from '../../fixtures/p3/index.js'
import {
  resetPayrollSettingsFixture,
  seedAccountingPeriodFixture,
  seedPayrollSettingsFixture,
} from '../../fixtures/p5/index.js'
import { today } from '../../../src/platform/time.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * R02-008 (E2E-R02-008) — `GET /payroll/periods` carries the floor the client's month
 * navigation reaches: `earliest_year_month`.
 *
 * The defect: P-1/P-2 only offered the current month and the two before it, and the
 * matrix synthesized synthetic `open` rows for any requested month, so a month with no
 * payroll data looked real and an older catch-up month was unreachable.
 *
 * The floor is the EARLIER of the entity's first `accounting_period` and the month of its
 * first `attendance_record.entry_date` — the earliest month holding payroll-relevant
 * data. It is deliberately NOT `legal_entity.ot_authorization_gate_from`: PD-13 puts that
 * gate at go-live, and months before it are parallel-run months processed with the gate
 * off (`docs/phases/DECISIONS.md:50`), so using it would hide the catch-up months. The
 * matrix drops any requested month before the floor. With neither source the floor is
 * the current month − 2.
 *
 * The May catch-up case is the own-witness here: attendance in May with NO
 * `accounting_period` row must still be offered, even with a gate date later than May.
 */

describe('R02-008 · /payroll/periods floors at the entity’s earliest payroll-data month', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  afterEach(async () => {
    await resetPayrollSettingsFixture()
  })

  it('offers a May catch-up month with attendance but no accounting_period, even with a later gate date', async () => {
    // PD-13: the gate is the go-live moment, AFTER the parallel-run months. It must not
    // become the navigation floor.
    await seedPayrollSettingsFixture({ otAuthorizationGateFrom: '2026-09-01' })
    const org = await seedOrgFixture()
    const person = await seedPersonFixture({ n: 8111 })
    const contract = await seedContractFixture({
      n: 8111,
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
    })
    await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: org.openDepartmentId,
      entryDate: '2026-05-14',
      deviceSeconds: 8 * 3600,
      payableSeconds: 8 * 3600,
    })

    const { agent } = await app.asStaff()
    const response = await agent
      .get('/api/payroll/periods')
      .query({ from: '2026-04', to: '2026-05' })
    expect(response.status, `the matrix answers 200 — got ${response.status} (${response.text})`).toBe(200)

    const parsed = payrollPeriodsResponseSchema.parse(response.body)
    expect(parsed.earliest_year_month, 'attendance in May floors the navigation there').toBe('2026-05')
    expect(
      parsed.rows.some((row) => row.year_month === '2026-05'),
      'the May catch-up month is offered — a run there is the thing that creates its period row',
    ).toBe(true)
    expect(
      parsed.rows.some((row) => row.year_month === '2026-04'),
      'April has no payroll data and must not be offered',
    ).toBe(false)
  })

  it('takes the earlier of the first accounting period and the first attendance month', async () => {
    await seedPayrollSettingsFixture({ otAuthorizationGateFrom: null })
    const org = await seedOrgFixture()
    await seedAccountingPeriodFixture({ departmentId: org.openDepartmentId, yearMonth: '2026-06' })
    const person = await seedPersonFixture({ n: 8112 })
    const contract = await seedContractFixture({
      n: 8112,
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
    })
    await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: org.openDepartmentId,
      entryDate: '2026-04-15',
      deviceSeconds: 8 * 3600,
      payableSeconds: 8 * 3600,
    })

    const { agent } = await app.asStaff()
    const response = await agent
      .get('/api/payroll/periods')
      .query({ from: '2026-04', to: '2026-06' })
    expect(response.status, `the matrix answers 200 — got ${response.status} (${response.text})`).toBe(200)

    const parsed = payrollPeriodsResponseSchema.parse(response.body)
    expect(parsed.earliest_year_month, 'April attendance is earlier than the June period').toBe('2026-04')
    expect(parsed.rows.some((row) => row.year_month === '2026-04')).toBe(true)
  })

  it('falls back to the current month − 2 when the entity has no payroll data', async () => {
    await seedPayrollSettingsFixture({ otAuthorizationGateFrom: null })
    await seedOrgFixture()

    const { agent } = await app.asStaff()
    const response = await agent.get('/api/payroll/periods').query({ from: '2020-01', to: '2026-12' })
    expect(response.status, `the matrix answers 200 — got ${response.status} (${response.text})`).toBe(200)

    const parsed = payrollPeriodsResponseSchema.parse(response.body)
    const [year, month] = today().slice(0, 7).split('-').map(Number)
    const index = year! * 12 + (month! - 1) - 2
    const expected = `${Math.floor(index / 12)}-${String(((index % 12) + 12) % 12 + 1).padStart(2, '0')}`
    expect(parsed.earliest_year_month).toBe(expected)
  })
})
