import { BlockingItems } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import { createClassificationRunner } from '../../../src/operations/classification/index.js'
import { readAttendanceDayApprovals } from '../../../src/surfaces/workflow/attendance-approval-predicate.js'
import { seedAccountingPeriodFixture, seedPayrollRuleLayer } from '../../fixtures/p5/index.js'
import { seedRoutingWorld } from '../../workflow/approval-routing/fixtures.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * PD-656 replaces M2's former intake-only payroll premise. A payment run waits for
 * the complete client approval chain, including an external final station. Audit and
 * post-audit runs remain available while that station is pending.
 */

const PERIOD = '2026-09'
let app: TestApp

beforeAll(async () => { app = await createTestApp() })
afterAll(async () => { await app?.close() })

describe('M2 · payment waits for the complete attendance approval chain (PD-656)', () => {
  it('blocks payment at an external final station and clears only after the client approves', async () => {
    await seedPayrollRuleLayer()
    const world = await seedRoutingWorld(app, [`${PERIOD}-05`], { clientFinal: true, n: 656 })
    const payrollUser = await app.asStaff()
    const payrollContext = {
      actorId: payrollUser.userAccountId,
      actorRole: 'payroll_accountant',
      realm: 'staff' as const,
      requestId: 'm2-pd656-payment-gate',
      legalEntityId: world.org.legalEntityId,
    }
    await createClassificationRunner().run(
      { scope: 'contract', ref: world.contract.id, period: PERIOD },
      payrollContext,
    )
    const sheet = world.sheets[0]!
    const signed = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null,
      note: null,
      route: [world.final.id],
    })
    expect(signed.status, signed.text).toBe(200)

    const period = await seedAccountingPeriodFixture({
      departmentId: world.org.openDepartmentId,
      yearMonth: PERIOD,
    })
    let refusal: unknown
    try {
      await createPayrollRunService().start(
        { accounting_period_id: period.id, version_kind: 'payment' },
        payrollContext,
      )
    } catch (error) {
      refusal = error
    }
    expect(refusal).toBeInstanceOf(BlockingItems)
    const blocker = (refusal as BlockingItems).details['items'] as Array<Record<string, unknown>>
    expect(blocker[0]).toMatchObject({
      kind: 'unapproved_days',
      day_count: 1,
      reason_counts: { in_chain: 1 },
      days: [expect.objectContaining({
        entry_date: `${PERIOD}-05`,
        daily_sheet_id: sheet.id,
        reason: 'in_chain',
        current_station_id: world.final.id,
      })],
    })

    const approved = await world.approver.agent.post(`/api/approvals/${world.final.id}/act`).send({
      subject_kind: 'daily_sheet',
      subject_ref: sheet.id,
      decision: 'approve',
      route: [],
    })
    expect(approved.status, approved.text).toBe(200)

    const predicate = await readAttendanceDayApprovals(ownerPool(), {
      legalEntityId: world.org.legalEntityId,
      fromDate: `${PERIOD}-01`,
      toDate: `${PERIOD}-30`,
      departmentId: world.org.openDepartmentId,
    })
    expect(predicate).toEqual([
      expect.objectContaining({ attendance_record_id: world.records[0]!.id, approved: true, reason: 'approved' }),
    ])
    await expect(createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' },
      payrollContext,
    )).resolves.toMatchObject({ run_id: expect.any(String) })
  })
})
