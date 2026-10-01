import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { BlockingItems, DomainError } from '@tajwal/contracts'
import { createAccountingPeriodService, createPayrollRunService } from '../../../src/money/payroll/index.js'
import { closeBlockers, overrideBlocker } from '../../../src/money/payroll/close/periods.service.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { seedRoles } from '../../../db/seed/access-control.js'
import { seedContractFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedAttendanceRecordFixture, seedAttendanceRuleLayer } from '../../fixtures/p3/index.js'
import { seedAccountingPeriodFixture, seedPayrollRunFixture } from '../../fixtures/p5/index.js'
import { ownerPool, truncateAll } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * PD-624 (answers Q-P6-1). The run still computes every classified day; what changes is the
 * close: a person-day whose `attendance_record.payroll_eligible` is false (0602 — the holding
 * stations up to payroll intake have not all approved; never the client, FR-WFL-4) is an
 * `unapproved_days` blocker with a count and the days themselves. It blocks propose/approve
 * and the payment run's freeze (409 BlockingItems), and it cannot be overridden.
 *
 * Golden not from the SUT: the record is seeded `captured` (0301's default) and approved by
 * an owner-pool UPDATE of `status` — `payroll_eligible` is 0602's generated column.
 */

const PERIOD = '2026-08'
const HOURS = 8 * 60 * 60

function ctxFor(actorId: string, legalEntityId: string): WriteContext & { legalEntityId: string } {
  return { actorId, actorRole: 'payroll_accountant', realm: 'staff', requestId: `pd624-${actorId}`, legalEntityId }
}

async function refusalOf(action: () => Promise<unknown>): Promise<unknown> {
  try {
    await action()
  } catch (error) {
    return error
  }
  return null
}

function unapprovedEntry(error: unknown): Record<string, unknown> | undefined {
  if (!(error instanceof BlockingItems)) throw error ?? new Error('expected a BlockingItems refusal, got success')
  const items = error.details['items'] as Array<Record<string, unknown>>
  return items.find((item) => item.kind === 'unapproved_days')
}

describe('PD-624 · unapproved person-days block the close and the payment freeze', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await truncateAll()
    await app?.close()
  })

  it('lists, blocks, refuses override and freeze until the day is approved', async () => {
    await seedRoles()
    await seedAttendanceRuleLayer()
    const org = await seedOrgFixture()
    const person = await seedPersonFixture({ n: 62401, nameAr: 'موظف بانتظار الاعتماد' })
    const contract = await seedContractFixture({
      n: 62401,
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      effectiveFrom: '2026-01-01',
    })
    const record = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: org.openDepartmentId,
      entryDate: `${PERIOD}-05`,
      deviceSeconds: HOURS,
      payableSeconds: HOURS,
      timesUnknown: true,
    })
    const period = await seedAccountingPeriodFixture({ departmentId: org.openDepartmentId, yearMonth: PERIOD })
    const run = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'payment', status: 'completed' })
    const staff = await app.asStaff()
    const ctx = ctxFor(staff.userAccountId, org.legalEntityId)

    // (a) the read lists the blocker with a count and the day.
    const listed = await closeBlockers(period.id, ctx)
    const entry = listed.items.find((item) => item.kind === 'unapproved_days')
    expect(entry).toMatchObject({
      day_count: 1,
      queue_item_id: `unapproved_days:${org.openDepartmentId}:${PERIOD}`,
      owner_role: 'payroll_accountant',
    })
    expect(entry?.days).toEqual([
      expect.objectContaining({
        attendance_record_id: record.id,
        entry_date: `${PERIOD}-05`,
        status: 'captured',
        person_name_ar: 'موظف بانتظار الاعتماد',
      }),
    ])

    // (b) propose refuses with it.
    const proposed = await refusalOf(() =>
      createAccountingPeriodService().proposeClose(period.id, { reason_code_id: null, note: null }, ctx),
    )
    expect(unapprovedEntry(proposed)).toMatchObject({ day_count: 1 })

    // never overridable.
    const overridden = await refusalOf(() =>
      overrideBlocker(period.id, { queue_item_id: `unapproved_days:${org.openDepartmentId}:${PERIOD}`, reason_code_id: null, note: 'x' }, ctx),
    )
    expect(overridden).toBeInstanceOf(DomainError)
    expect((overridden as DomainError).status).toBe(409)

    // (b) the payment run's freeze refuses with the same entry.
    const frozen = await refusalOf(() => createPayrollRunService().freeze(run.id, ctx))
    expect(unapprovedEntry(frozen)).toMatchObject({ day_count: 1 })

    // approval clears it — the gate is the column, nothing else.
    await ownerPool().query(`UPDATE attendance_record SET status = 'approved' WHERE id = $1`, [record.id])
    const after = await closeBlockers(period.id, ctx)
    expect(after.items.find((item) => item.kind === 'unapproved_days')).toBeUndefined()
    await expect(createPayrollRunService().freeze(run.id, ctx)).resolves.toMatchObject({ frozen: true })
  })
})
