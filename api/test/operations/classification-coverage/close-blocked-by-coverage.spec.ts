import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { BlockingItems } from '@tajwal/contracts'
import { createAccountingPeriodService } from '../../../src/money/payroll/index.js'
import { overrideBlocker } from '../../../src/money/payroll/close/periods.service.js'
import { reconcileClassificationCoverage } from '../../../src/operations/classification/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { seedContractFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedAttendanceRecordFixture, seedAttendanceRuleLayer } from '../../fixtures/p3/index.js'
import { seedRoles } from '../../../db/seed/access-control.js'
import { seedAccountingPeriodFixture } from '../../fixtures/p5/index.js'
import { ownerPool, truncateAll } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * PD-542 — close reads live 0408 coverage even if reconciliation was missed. The stable
 * synthetic id uses the same override lookup as a persisted queue id, and approval repeats
 * the blocker read after a period has been proposed.
 */

const PERIOD = '2026-08'
const HOURS = 8 * 60 * 60

async function seedGap(org: Awaited<ReturnType<typeof seedOrgFixture>>, n: number): Promise<void> {
  const person = await seedPersonFixture({ n, nameAr: `موظف إقفال ${n}` })
  const contract = await seedContractFixture({
    n,
    personId: person.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    effectiveFrom: '2026-01-01',
  })
  await seedRosterCoverFixture({ contractIds: [contract.id], period: PERIOD, hours: 8, restWeekdays: [] })
  await seedAttendanceRecordFixture({
    employmentContractId: contract.id,
    departmentId: org.openDepartmentId,
    entryDate: `${PERIOD}-05`,
    deviceSeconds: HOURS,
    payableSeconds: HOURS,
    timesUnknown: true,
  })
}

function actorContext(actorId: string, legalEntityId: string): WriteContext & { legalEntityId: string } {
  return {
    actorId,
    actorRole: 'payroll_accountant',
    realm: 'staff',
    requestId: `pd542-close-${actorId}`,
    legalEntityId,
  }
}

function blockerItems(error: unknown): Array<Record<string, unknown>> {
  if (!(error instanceof BlockingItems)) throw error
  return error.details['items'] as Array<Record<string, unknown>>
}

describe('payroll close blocks on live classification coverage (PD-542)', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await truncateAll()
    await app?.close()
  })

  it('propose-close blocks a synthetic item when no queue row exists', async () => {
    await seedRoles()
    await seedAttendanceRuleLayer()
    const org = await seedOrgFixture()
    await seedGap(org, 54301)
    const period = await seedAccountingPeriodFixture({ departmentId: org.openDepartmentId, yearMonth: PERIOD })
    const staff = await app.asStaff()

    let refusal: unknown
    try {
      await createAccountingPeriodService().proposeClose(
        period.id,
        { reason_code_id: null, note: null },
        actorContext(staff.userAccountId, org.legalEntityId),
      )
    } catch (error) {
      refusal = error
    }
    expect(refusal).toBeInstanceOf(BlockingItems)
    const items = blockerItems(refusal)
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      kind: 'classification_missing',
      owner_role: 'payroll_accountant',
      queue_item_id: `classification_missing:${org.openDepartmentId}:${PERIOD}`,
    })
  })

  it('does not double-count live coverage when its real queue item exists', async () => {
    await seedRoles()
    await seedAttendanceRuleLayer()
    const org = await seedOrgFixture()
    await seedGap(org, 54302)
    const period = await seedAccountingPeriodFixture({ departmentId: org.openDepartmentId, yearMonth: PERIOD })
    const staff = await app.asStaff()
    await reconcileClassificationCoverage(
      { legalEntityId: org.legalEntityId, departmentId: org.openDepartmentId, period: PERIOD },
      actorContext(staff.userAccountId, org.legalEntityId),
    )
    const { rows: queueItems } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM review_queue_item WHERE kind = 'classification_missing'
        AND department_id = $1 AND period = $2 AND status <> 'resolved'`,
      [org.openDepartmentId, PERIOD],
    )
    const realId = queueItems[0]?.id
    if (!realId) throw new Error('reconcile did not open the real queue item')

    let refusal: unknown
    try {
      await createAccountingPeriodService().proposeClose(
        period.id,
        { reason_code_id: null, note: null },
        actorContext(staff.userAccountId, org.legalEntityId),
      )
    } catch (error) {
      refusal = error
    }
    const items = blockerItems(refusal)
    expect(items.filter((item) => item.kind === 'classification_missing')).toHaveLength(1)
    expect(items[0]?.queue_item_id).toBe(realId)
  })

  it('approveClose re-checks coverage that became incomplete after proposal', async () => {
    await seedRoles()
    await seedAttendanceRuleLayer()
    const org = await seedOrgFixture()
    const period = await seedAccountingPeriodFixture({ departmentId: org.openDepartmentId, yearMonth: PERIOD })
    const staff = await app.asStaff()
    const ctx = actorContext(staff.userAccountId, org.legalEntityId)
    await expect(createAccountingPeriodService().proposeClose(period.id, { reason_code_id: null, note: null }, ctx)).resolves.toMatchObject({
      status: 'proposed',
    })
    await seedGap(org, 54303)

    let refusal: unknown
    try {
      await createAccountingPeriodService().approveClose(
        period.id,
        { reason_code_id: null, note: null },
        ctx,
      )
    } catch (error) {
      refusal = error
    }
    expect(refusal).toBeInstanceOf(BlockingItems)
    expect(blockerItems(refusal)).toContainEqual(
      expect.objectContaining({ kind: 'classification_missing', owner_role: 'payroll_accountant' }),
    )
  })

  it('overrideBlocker waives the deterministic synthetic id', async () => {
    await seedRoles()
    await seedAttendanceRuleLayer()
    const org = await seedOrgFixture()
    await seedGap(org, 54304)
    const period = await seedAccountingPeriodFixture({ departmentId: org.openDepartmentId, yearMonth: PERIOD })
    const staff = await app.asStaff()
    const ctx = actorContext(staff.userAccountId, org.legalEntityId)
    const syntheticId = `classification_missing:${org.openDepartmentId}:${PERIOD}`

    await expect(
      overrideBlocker(period.id, {
        queue_item_id: syntheticId,
        reason_code_id: null,
        note: 'تجاوز معتمد لتصنيف الشهر',
      }, ctx),
    ).resolves.toMatchObject({ period_id: period.id, queue_item_id: syntheticId })
    await expect(createAccountingPeriodService().proposeClose(period.id, { reason_code_id: null, note: null }, ctx)).resolves.toMatchObject({
      status: 'proposed',
    })
  })
})
