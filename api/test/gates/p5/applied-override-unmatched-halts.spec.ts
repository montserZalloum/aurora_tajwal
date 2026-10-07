import type { ErrorEnvelope } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createClassificationRunner } from '../../../src/operations/classification/index.js'
import { createPayrollOverrideService, createPayrollRunService } from '../../../src/money/payroll/index.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedPayrollMonthFixture, seedAccountingPeriodFixture, seedPayrollRuleLayer, P5_PERIOD_MAY } from '../../fixtures/p5/index.js'
import { reapproveCompletedSheetFixture } from '../../fixtures/approval/complete-sheets.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

const CTX = {
  actorId: 'p5-override-unmatched-runner',
  actorRole: 'system',
  realm: 'staff' as const,
  requestId: 'p5-override-unmatched',
}

describe('p5 gate · an applied override with no matching rerun line halts the person', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  it('a vanished line becomes override_unmatched and blocks close', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      publicHolidays: ['2026-05-25'],
      workedDays: [25],
      ssEnrolled: false,
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: P5_PERIOD_MAY,
    })
    const runs = createPayrollRunService()
    const first = await runs.start(
      { accounting_period_id: period.id, version_kind: 'payment' },
      CTX,
    )
    const { rows: holidayLines } = await ownerPool().query<{ id: string }>(
      `SELECT l.id FROM payslip_line l JOIN payslip p ON p.id = l.payslip_id
        WHERE p.payroll_run_id = $1 AND p.employment_contract_id = $2 AND l.line_type = 'holiday_work'`,
      [first.run_id, month.contract.id],
    )
    expect(holidayLines, 'the first version has a worked public-holiday line').toHaveLength(1)

    const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'UNMATCHED-OVR' })
    const overrides = createPayrollOverrideService()
    const proposed = await overrides.propose(
      {
        subject: { payslip_line: holidayLines[0]!.id },
        applied_value: '9.0000',
        reason_code_id: reasonCodeId,
        note: 'مراجعة بند العطلة',
      },
      CTX,
    )
    await overrides.approve(proposed.id, { ...CTX, actorId: 'p5-override-unmatched-approver' })
    await overrides.apply(proposed.id, CTX)

    const { rows: patternDays } = await ownerPool().query<{ roster_pattern_id: string }>(
      `SELECT pd.roster_pattern_id FROM pattern_day pd
         JOIN pattern_assignment pa ON pa.roster_pattern_id = pd.roster_pattern_id
        WHERE pa.employment_contract_id = $1 AND pd.date = '2026-05-25'`,
      [month.contract.id],
    )
    expect(patternDays, 'the assigned roster carries the public-holiday day').toHaveLength(1)
    await ownerPool().query(
      `UPDATE pattern_day SET day_kind = 'work'
        WHERE roster_pattern_id = $1 AND date = '2026-05-25'`,
      [patternDays[0]!.roster_pattern_id],
    )
    await ownerPool().query(
      `UPDATE holiday SET archived_at = now()
        WHERE date = '2026-05-25' AND archived_at IS NULL`,
    )

    // Reclassify after the roster/calendar edits, then refresh the completed approval with
    // the canonical TypeScript fingerprint. The P2 engine has no resubmit operation for a
    // completed sheet; this keeps this override-unmatched spec on its intended invariant.
    await createClassificationRunner().run(
      { scope: 'contract', ref: month.contract.id, period: P5_PERIOD_MAY },
      CTX,
    )
    const { rows: sheetRows } = await ownerPool().query<{ id: string }>(
      'SELECT id FROM daily_sheet WHERE department_id = $1 AND sheet_date = $2::date',
      [month.department.id, '2026-05-25'],
    )
    const sheetId = sheetRows[0]?.id
    if (!sheetId) throw new Error('override-unmatched fixture has no daily sheet')
    await reapproveCompletedSheetFixture(sheetId)

    const rerun = await runs.start(
      { accounting_period_id: period.id, version_kind: 'payment' },
      CTX,
    )
    const { rows: rerunHolidayLines } = await ownerPool().query<{ id: string }>(
      `SELECT l.id FROM payslip_line l JOIN payslip p ON p.id = l.payslip_id
        WHERE p.payroll_run_id = $1 AND p.employment_contract_id = $2 AND l.line_type = 'holiday_work'`,
      [rerun.run_id, month.contract.id],
    )
    expect(rerunHolidayLines, 'the changed roster/calendar inputs remove the old line key').toHaveLength(0)
    const { rows: runRows } = await ownerPool().query<{ status: string; halt_reasons: Array<Record<string, unknown>> }>(
      `SELECT status, halt_reasons FROM payroll_run WHERE id = $1`,
      [rerun.run_id],
    )
    expect(runRows[0]?.status, 'an applied decision with no matching line halts the run').toBe('halted')
    expect(runRows[0]?.halt_reasons).toContainEqual(
      expect.objectContaining({ person_id: month.person.id, reason: 'override_unmatched' }),
    )
    const { rows: haltedSlips } = await ownerPool().query<{ status: string; halt_reason: string | null }>(
      `SELECT status, halt_reason FROM payslip
        WHERE payroll_run_id = $1 AND person_id = $2`,
      [rerun.run_id, month.person.id],
    )
    expect(haltedSlips).toEqual([{ status: 'halted', halt_reason: 'override_unmatched' }])

    const { agent } = await app.asStaff()
    // This is the intentional halted-run exception to the normal freeze-before-close path:
    // the unmatched override halts the latest version, so P-2 cannot freeze it. Keep that
    // refusal explicit before proving the independent close blocker below.
    await expect(runs.freeze(rerun.run_id, { reason: 'اعتماد النسخة النهائية قبل التسوية' }, CTX))
      .rejects.toMatchObject({ status: 409, details: { status: 'halted' } })
    const close = await agent
      .post(`/api/payroll/periods/${period.id}/propose-close`)
      .set('Idempotency-Key', 'p5-override-unmatched-close')
      .send({})
    expect(close.status, close.text).toBe(409)
    const envelope = close.body as ErrorEnvelope
    expect(envelope.code).toBe('BlockingItems')
    const blockers = (envelope.details as { items?: Array<Record<string, unknown>> }).items ?? []
    expect(blockers).toContainEqual(
      expect.objectContaining({ kind: 'negative_net', halt_reason: 'override_unmatched' }),
    )
  })
})
