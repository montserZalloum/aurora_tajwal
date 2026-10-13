import { assembledPayslipResponseSchema } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'
import {
  P5_PERIOD_JULY,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  seedPayrollRunFixture,
  seedPayslipFixture,
} from '../../fixtures/p5/index.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * E2E-010 (Run-01 verification, 26 Sep): `GET /persons/{id}/payslip?period=` — P-4, P-12 and
 * the employee portal's S-01 — returned EVERY run version's slip. A month re-run after a halt
 * (sequence 1 audit/post_audit/payment halted, sequence 2 audit/post_audit/payment completed)
 * showed QA-E01 a net of 5126.8434 (3 × 1003.8228 + 3 × 705.1250) instead of 705.1250, with
 * the status `halted` and the stale sequence-1 halted slip opened by default.
 *
 * The assembled payslip is the CURRENT run's: the highest kind/sequence completed/halted/frozen run
 * of the period. A newer run still queued, running or failed is not the current one.
 */
describe('p5 gate · the assembled payslip reads the current run version only (E2E-010)', () => {
  let app: TestApp
  beforeAll(async () => {
    app = await createTestApp()
  })
  afterAll(async () => {
    await app?.close()
  })

  it('six run versions for one person-month assemble to the latest payment slip alone', async () => {
    await seedPayrollRuleLayer()
    const org = await seedOrgFixture()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_JULY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
      workedDays: [],
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: org.openDepartmentId,
      yearMonth: P5_PERIOD_JULY,
    })

    // Chronological order, pinned by started_at: 1-audit … 1-payment (halted), 2-audit …
    // 2-payment (the current one), then a 3rd audit still running (not current).
    const seeded = [
      { kind: 'audit', sequence: 1, runStatus: 'frozen', net: '1003.8228', halted: false },
      { kind: 'post_audit', sequence: 1, runStatus: 'frozen', net: '1003.8228', halted: false },
      { kind: 'payment', sequence: 1, runStatus: 'halted', net: '1003.8228', halted: true },
      { kind: 'audit', sequence: 2, runStatus: 'frozen', net: '705.1250', halted: false },
      { kind: 'post_audit', sequence: 2, runStatus: 'frozen', net: '705.1250', halted: false },
      { kind: 'payment', sequence: 2, runStatus: 'completed', net: '705.1250', halted: false },
    ] as const
    const slipIds: string[] = []
    for (const [index, version] of seeded.entries()) {
      const run = await seedPayrollRunFixture({
        accountingPeriodId: period.id,
        versionKind: version.kind,
        sequence: version.sequence,
        status: version.runStatus,
      })
      await ownerPool().query(
        `UPDATE payroll_run SET started_at = '2026-08-01T00:00:00Z'::timestamptz + make_interval(hours => $2)
          WHERE id = $1`,
        [run.id, index],
      )
      const slip = await seedPayslipFixture({
        payrollRunId: run.id,
        personId: month.person.id,
        contractId: month.contract.id,
        periodRef: P5_PERIOD_JULY,
        gross: version.net,
        deductions: '0.0000',
        net: version.net,
        isPrimary: true,
        ...(version.halted ? { status: 'halted' as const, haltReason: 'ss_pot_missing' } : {}),
      })
      slipIds.push(slip.id)
    }
    const running = await seedPayrollRunFixture({
      accountingPeriodId: period.id,
      versionKind: 'audit',
      sequence: 3,
      status: 'running',
    })
    await ownerPool().query(
      `UPDATE payroll_run SET started_at = '2026-08-02T00:00:00Z' WHERE id = $1`,
      [running.id],
    )
    await seedPayslipFixture({
      payrollRunId: running.id,
      personId: month.person.id,
      contractId: month.contract.id,
      periodRef: P5_PERIOD_JULY,
      gross: '1.0000',
      deductions: '0.0000',
      net: '1.0000',
      isPrimary: true,
    })

    const { agent } = await app.asStaff()
    const response = await agent.get(`/api/persons/${month.person.id}/payslip?period=${P5_PERIOD_JULY}`)
    expect(response.status, response.text).toBe(200)
    const assembled = assembledPayslipResponseSchema.parse(response.body)
    const currentSlipId = slipIds[5]
    expect(assembled.slips.map((slip) => slip.id), 'the sequence-2 payment slip only').toEqual([currentSlipId])
    expect(assembled.primary_payslip_id).toBe(currentSlipId)
    expect(assembled.summed_net, 'not 3 × 1003.8228 + 3 × 705.1250').toBe('705.1250')
    expect(assembled.status, 'a superseded halted slip does not halt the person').toBe('computed')
    expect(assembled.halves).toEqual([{ period_ref: P5_PERIOD_JULY, payslip_id: currentSlipId }])

    // History: every settled version, newest first; the running one is not a version yet.
    const versions = assembled.versions ?? []
    expect(versions.map((v) => `${v.version_kind}#${v.sequence}`)).toEqual([
      'payment#2', 'payment#1', 'post_audit#2', 'post_audit#1', 'audit#2', 'audit#1',
    ])
    expect(versions.map((v) => v.is_current)).toEqual([true, false, false, false, false, false])
    expect(versions[0]?.started_at, 'an ISO instant on the wire').toMatch(/^2026-08-01T05:00:00(\.000)?Z$/)
    expect(versions[1]).toMatchObject({ net: '1003.8228', halted: true, run_status: 'halted' })
    expect(assembled.run_id).toBe(versions[0]?.run_id)

    // An earlier version is reachable by run_id: its own slip, its own net and status.
    const oldRunId = versions[1]!.run_id
    const old = await agent.get(`/api/persons/${month.person.id}/payslip?period=${P5_PERIOD_JULY}&run_id=${oldRunId}`)
    expect(old.status, old.text).toBe(200)
    const oldAssembled = assembledPayslipResponseSchema.parse(old.body)
    expect(oldAssembled.slips.map((slip) => slip.id)).toEqual([slipIds[2]])
    expect(oldAssembled.summed_net).toBe('1003.8228')
    expect(oldAssembled.status).toBe('halted')
    expect(oldAssembled.run_id).toBe(oldRunId)

    // A run that holds none of this person's slips (here: the running one) is a 404.
    const foreign = await agent.get(`/api/persons/${month.person.id}/payslip?period=${P5_PERIOD_JULY}&run_id=${running.id}`)
    expect(foreign.status, foreign.text).toBe(404)
  })
})
