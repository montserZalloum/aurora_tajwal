import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { BlockingItems, DomainError } from '@tajwal/contracts'
import { createAccountingPeriodService, createPayrollRunService } from '../../../src/money/payroll/index.js'
import { closeBlockers, overrideBlocker } from '../../../src/money/payroll/close/periods.service.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { seedPermissions, seedRoles } from '../../../db/seed/access-control.js'
import { seedContractFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedAttendanceRecordFixture, seedAttendanceRuleLayer } from '../../fixtures/p3/index.js'
import { seedAccountingPeriodFixture, seedPayrollRunFixture } from '../../fixtures/p5/index.js'
import { completeDepartmentDaysFixture } from '../../fixtures/approval/complete-sheets.js'
import { seedChainFixture } from '../../fixtures/p6/chains.js'
import { ownerPool, truncateAll } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { capturePaymentRunApprovalBasisForTest, freezePaymentRunForTest } from '../../support/freeze-payroll-run.js'

/**
 * PD-656 (F-1): close and payment freeze are blocked until every attendance sheet in the
 * department-month has a current completed client-chain approval. The blocker is one row per
 * sheet-day, includes the reason and worker count, and cannot be overridden.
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
    await seedPermissions()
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
    })
    await seedChainFixture({
      n: 62401,
      scopeKind: 'client',
      scopeRef: org.clientId,
      clientApprovalEnabled: false,
      validFrom: '2026-01-01',
      stations: [
        { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor' },
        { sequence: 2, stationKind: 'custom', roleCode: 'department_head' },
      ],
    })
    await ownerPool().query(
      `INSERT INTO role_permission (role_id, permission_id)
       SELECT r.id, p.id FROM role r CROSS JOIN permission p
        WHERE r.code = 'site_supervisor' AND p.code = 'attendance.attendance_record.manage'
       ON CONFLICT DO NOTHING`,
    )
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
      reason_counts: { no_sheet: 1 },
    })
    expect(entry?.days).toEqual([
      expect.objectContaining({
        attendance_record_id: record.id,
        entry_date: `${PERIOD}-05`,
        status: 'no_sheet',
        daily_sheet_id: null,
        reason: 'no_sheet',
        worker_count: 1,
      }),
    ])

    // P-11 is downstream of the freeze. The same live blocker prevents that prerequisite
    // transition, so keep the blocker assertion on freeze rather than asking an unfrozen
    // period to reach propose-close.
    const freezeBlocked = await refusalOf(() => createPayrollRunService().freeze(
      run.id,
      { reason: 'اعتماد النسخة النهائية قبل التسوية' },
      ctx,
    ))
    expect(unapprovedEntry(freezeBlocked)).toMatchObject({ day_count: 1 })
    const closeRefusal = await refusalOf(() =>
      createAccountingPeriodService().proposeClose(period.id, { reason_code_id: null, note: null }, ctx),
    )
    expect(unapprovedEntry(closeRefusal)).toMatchObject({ day_count: 1 })

    // never overridable.
    const overridden = await refusalOf(() =>
      overrideBlocker(period.id, { queue_item_id: `unapproved_days:${org.openDepartmentId}:${PERIOD}`, reason_code_id: null, note: 'x' }, ctx),
    )
    expect(overridden).toBeInstanceOf(DomainError)
    expect((overridden as DomainError).status).toBe(409)

    // Approval clears it only after signing and completing the real client chain.
    await completeDepartmentDaysFixture({ departmentId: org.openDepartmentId, yearMonth: PERIOD })
    const after = await closeBlockers(period.id, ctx)
    expect(after.items.find((item) => item.kind === 'unapproved_days')).toBeUndefined()

    // The original run predates approval and must not be frozen against a newer sheet
    // snapshot. Produce the final version from the now-approved month, then freeze it.
    const finalRun = await seedPayrollRunFixture({
      accountingPeriodId: period.id,
      versionKind: 'payment',
      sequence: 2,
      status: 'completed',
    })
    await capturePaymentRunApprovalBasisForTest(finalRun.id)
    await freezePaymentRunForTest(finalRun.id, ctx)
    await expect(createAccountingPeriodService().proposeClose(
      period.id,
      { reason_code_id: null, note: null },
      ctx,
    )).resolves.toMatchObject({ status: 'proposed' })
  })
})
