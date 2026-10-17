import { RULE_KINDS, type RuleKind } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import { createClassificationRunner } from '../../../src/operations/classification/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { completeDepartmentDaysFixture } from '../../fixtures/approval/complete-sheets.js'
import type { RuleSpec } from '../../fixtures/p0/index.js'
import { supersedeActiveSystemRuleSetFixture } from '../../fixtures/p3/index.js'
import {
  P5_PERIOD_MAY,
  payslipLines,
  seedAccountingPeriodFixture,
  seedContractAllowanceFixture,
  seedLeaveRequestFixture,
  seedLeaveTypesFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  seedTaxBracketsFixture,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

/**
 * P5-T05/T08/T09 review — the run CARRIES the leave-pay and allowance lines (spec §2.1
 * «evaluate(contract, period, inputs, rule_snapshot) — §2.3–§2.12»; PD-363: the run reads,
 * the calculators price, the run writes). T08 and T09 landed their calculators behind the
 * barrel factories; the lanes' runs never called them, so a slip priced by the run alone
 * carried neither line. This spec is the witness that the run does.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** Before the review's wiring the two lines were absent from
 *   every run-produced slip (the calculators were green in isolation only).
 * - **Reaches the writer.** The approved request, the `contract_allowance` row and the
 *   month are the SUBJECT; the two `payslip_line` rows and the slip totals are the run's
 *   OUTCOME.
 * - **Golden not from the SUT.** Leave: one 8 h day on a monthly 600 = `8 × 600/248 =
 *   19.3548` (PRD §5.5.4's table, PD-393). Personal allowance: never prorated (§2.8) —
 *   `150.0000`. Gross = Σ earning lines of the slip, so it includes both.
 * - **Negative control is reachable.** The sibling month without a request or an
 *   allowance row carries neither line type.
 * - **Pins sourced.** spec.md §2.1, §2.7, §2.8; PD-363, PD-393.
 * - **Tenancy probe: N/A.** In-process service, no route.
 */

const CTX: WriteContext = {
  actorId: 'p5-gate-run-extras',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-gate-run-appends-lines',
}

async function supersedePayrollRules(
  effectiveFrom: string,
  parameters: Partial<Record<RuleKind, Record<string, unknown>>>,
): Promise<string> {
  const { rows } = await ownerPool().query<{
    kind: RuleKind; targeting: RuleSpec['targeting']; priority: number;
    scope_level: RuleSpec['scopeLevel']; template_id: string; parameters: Record<string, unknown>
  }>(
    `SELECT r.kind, r.targeting, r.priority, r.scope_level, r.template_id, r.parameters
       FROM rule r JOIN rule_set s ON s.id = r.rule_set_id
      WHERE s.kind = 'system' AND s.status = 'active'`,
  )
  const byKind = new Map<RuleKind, (typeof rows)[number]>()
  for (const row of rows) {
    const held = byKind.get(row.kind)
    if (!held || row.priority < held.priority) byKind.set(row.kind, row)
  }
  const rules: RuleSpec[] = RULE_KINDS.map((kind, index) => {
    const row = byKind.get(kind)
    if (!row) throw new Error(`missing ${kind} rule`)
    return {
      id: `B14-NEW-${index}`, kind, targeting: row.targeting, priority: row.priority, scopeLevel: row.scope_level,
      templateId: row.template_id, parameters: { ...row.parameters, ...parameters[kind] },
    }
  })
  for (const [index, row] of rows.entries()) {
    if (byKind.get(row.kind) === row) continue
    rules.push({
      id: `B14-OLD-${index}`, kind: row.kind, targeting: row.targeting, priority: row.priority,
      scopeLevel: row.scope_level, templateId: row.template_id, parameters: row.parameters,
    })
  }
  return (await supersedeActiveSystemRuleSetFixture(rules, { effectiveFrom, version: 3 })).ruleSetId
}

describe('p5 gate · the run carries the leave-pay and allowance lines (PD-363)', () => {
  // PD-619: once per hour class and PD-562 rule window, with days left exact.
  it('BD-B14: prices the month sum once under per_month_total while daily evidence stays exact', async () => {
    await seedPayrollRuleLayer({ parameters: { rounding: {
      enabled: true, granularity: 'nearest_quarter', applied_at: 'per_month_total',
    } } })
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 12,
      workedDays: [2, 3],
      secondsByDay: { 2: 28_980, 3: 29_100 },
    })
    const { rows: days } = await ownerPool().query<{ payable_seconds: number }>(
      `SELECT payable_seconds FROM attendance_record WHERE employment_contract_id = $1 ORDER BY entry_date`,
      [month.contract.id],
    )
    expect(days.map((day) => day.payable_seconds)).toEqual([28_980, 29_100])

    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: P5_PERIOD_MAY })
    const run = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' }, CTX,
    )
    const { rows: basic } = await ownerPool().query<{ quantity_seconds: number; amount: string; steps: unknown }>(
      `SELECT l.quantity_seconds, l.amount::text AS amount, t.steps
         FROM payslip_line l
         JOIN payslip p ON p.id = l.payslip_id
         JOIN resolution_trace t ON t.id = l.trace_id
        WHERE p.payroll_run_id = $1 AND p.employment_contract_id = $2 AND l.line_type = 'basic'`,
      [run.run_id, month.contract.id],
    )
    // 28,980 + 29,100 = 58,080 exact; nearest quarter once is 58,500.
    expect(basic[0]?.quantity_seconds).toBe(58_500)
    expect(basic[0]?.amount).toBe('39.3145')
    expect(JSON.stringify(basic[0]?.steps)).toContain('per_month_total')
    expect(JSON.stringify(basic[0]?.steps)).toContain('58080')
  })

  it('BD-B14: rounds each class once in each dated rule window and prices OT at that window rate', async () => {
    const early = await seedPayrollRuleLayer({ parameters: {
      rounding: { enabled: true, granularity: 'nearest_quarter', applied_at: 'per_month_total' },
      ot_rule: { multiplier: '1.2500' },
    } })
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY, attendanceType: 'شهري', payRateKind: 'monthly',
      payRate: '2480.0000', hoursPerDay: 8, workedDays: [13, 14, 16, 17],
      secondsByDay: { 13: 28_320, 14: 28_800 + 480, 16: 28_800 + 960, 17: 27_840 },
      classify: false,
      approvalState: 'unsigned',
    })
    // PD-13 parallel-run mode prices the observed OT without needing separate grants.
    await ownerPool().query(
      `UPDATE legal_entity SET ot_authorization_gate_from = '2027-01-01'::date WHERE id = $1`,
      [month.org.legalEntityId],
    )
    const lateId = await supersedePayrollRules('2026-05-16', {
      rounding: { enabled: true, granularity: 'nearest_half', applied_at: 'per_month_total' },
      ot_rule: { multiplier: '1.5000' },
    })
    await createClassificationRunner().run(
      { scope: 'department', ref: month.department.id, period: P5_PERIOD_MAY }, CTX,
    )
    await completeDepartmentDaysFixture({ departmentId: month.department.id, yearMonth: P5_PERIOD_MAY })
    const { rows: classified } = await ownerPool().query<{
      rule_set_id: string; basic_seconds: string; overtime_seconds: string
    }>(
      `SELECT rule_set_id, SUM(basic_seconds)::text AS basic_seconds,
              SUM(overtime_seconds)::text AS overtime_seconds
         FROM day_classification WHERE employment_contract_id = $1
        GROUP BY rule_set_id`, [month.contract.id],
    )
    expect(classified.find((day) => day.rule_set_id === early.ruleSetId)).toMatchObject({
      basic_seconds: '57120', overtime_seconds: '480',
    })
    expect(classified.find((day) => day.rule_set_id === lateId)).toMatchObject({
      basic_seconds: '56640', overtime_seconds: '960',
    })
    const { rows: exactDays } = await ownerPool().query<{ payable_seconds: number }>(
      'SELECT payable_seconds FROM attendance_record WHERE employment_contract_id = $1 ORDER BY entry_date',
      [month.contract.id],
    )
    expect(exactDays.map((day) => day.payable_seconds)).toEqual([28_320, 29_280, 29_760, 27_840])
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: P5_PERIOD_MAY })
    const run = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' }, CTX,
    )
    const { rows: overtime } = await ownerPool().query<{
      rule_set_id: string; quantity_seconds: number; amount: string; steps: unknown
    }>(
      `SELECT l.rule_set_id, l.quantity_seconds, l.amount::text AS amount, t.steps
         FROM payslip_line l JOIN payslip p ON p.id = l.payslip_id
         JOIN resolution_trace t ON t.id = l.trace_id
        WHERE p.payroll_run_id = $1 AND p.employment_contract_id = $2
          AND l.line_type = 'overtime' ORDER BY l.rule_set_id`,
      [run.run_id, month.contract.id],
    )
    expect(overtime).toHaveLength(2)
    expect(overtime.find((line) => line.rule_set_id === early.ruleSetId)).toMatchObject({
      quantity_seconds: 900, amount: '3.1250',
    })
    expect(overtime.find((line) => line.rule_set_id === lateId)).toMatchObject({
      quantity_seconds: 1_800, amount: '7.5000',
    })
    const { rows: basic } = await ownerPool().query<{ quantity_seconds: number }>(
      `SELECT l.quantity_seconds FROM payslip_line l JOIN payslip p ON p.id = l.payslip_id
        WHERE p.payroll_run_id = $1 AND p.employment_contract_id = $2 AND l.line_type = 'basic'`,
      [run.run_id, month.contract.id],
    )
    // Early basic 57,120→56,700 and late basic 56,640→55,800: no OT delta is
    // transferred into basic, and no seconds move across the rule boundary.
    expect(basic[0]?.quantity_seconds).toBe(112_500)
    const trace = overtime[0]?.steps as Array<{ kind: string; label: string; from: string }>
    const rounded = trace.filter((step) => step.kind === 'rounding' && step.label.startsWith('per_month_total_'))
    expect(rounded).toHaveLength(12) // six independent hour classes in each of two dated windows
    const steps = JSON.stringify(trace)
    for (const pair of ['exact=57120s; rounded=56700s', 'exact=56640s; rounded=55800s',
      'exact=480s; rounded=900s', 'exact=960s; rounded=1800s']) {
      expect(steps).toContain(pair)
    }
  })

  it('a monthly slip with one approved leave day and a personal allowance carries both lines', async () => {
    await seedPayrollRuleLayer()
    await seedTaxBracketsFixture()
    const leaveTypes = await seedLeaveTypesFixture()
    const annual = leaveTypes.ANNUAL
    if (annual === undefined) throw new Error('seedLeaveTypesFixture returned no ANNUAL id')

    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      restWeekdays: [5],
      // Monday 4 May is the leave day: a work day with no record.
      workedDays: Array.from({ length: 31 }, (_, i) => i + 1).filter((day) => {
        const weekday = new Date(Date.UTC(2026, 4, day)).getUTCDay()
        return weekday !== 5 && day !== 4
      }),
    })
    await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId: month.contract.id,
      leaveTypeId: annual,
      from: '2026-05-04',
      to: '2026-05-04',
      days: '1.00',
      status: 'approved',
      countsTowardRestWeek: true,
    })
    await seedContractAllowanceFixture({
      contractId: month.contract.id,
      allowanceTypeId: month.lookups.allowanceTypeIds[0] ?? 'P5-ALLOWANCE-TYPE',
      scope: 'personal',
      amount: '150.0000',
      validFrom: '2026-01-01',
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: P5_PERIOD_MAY,
    })

    const run = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' },
      CTX,
    )
    const { rows: slips } = await ownerPool().query<{ id: string; status: string; gross: string }>(
      `SELECT id, status, gross::text AS gross FROM payslip WHERE payroll_run_id = $1 AND person_id = $2`,
      [run.run_id, month.person.id],
    )
    const slip = slips[0]
    if (!slip) throw new Error('the run produced no payslip for the subject')
    expect(slip.status).toBe('computed')

    const lines = await payslipLines(slip.id)
    const leave = lines.find((line) => line.line_type === 'leave_pay')
    const allowance = lines.find((line) => line.line_type === 'allowance_personal')
    expect(leave?.amount, 'the 8 h leave line receives the remainder after the basic line so 580.6451 + 19.3549 = 600.0000').toBe('19.3549')
    expect(leave?.quantity_seconds, 'one leave day = the day’s roster hours').toBe(8 * 3600)
    expect(allowance?.amount, 'spec §2.8: personal is never prorated').toBe('150.0000')

    // The slip totals include both: gross = Σ every earning line on the slip (INV-9),
    // summed in the database so no float touches a money figure.
    const { rows: gross } = await ownerPool().query<{ gross: string }>(
      `SELECT SUM(amount)::text AS gross FROM payslip_line
        WHERE payslip_id = $1 AND line_type NOT IN
          ('ss_employee', 'income_tax', 'advance_repayment', 'penalty', 'eos_accrual',
           'difference_negative', 'transfer_out', 'ss_employer_display')`,
      [slip.id],
    )
    expect(slip.gross).toBe(gross[0]?.gross)
  })

  it('a slip with no request and no allowance row carries neither line (negative control)', async () => {
    await seedPayrollRuleLayer()
    await seedTaxBracketsFixture()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      restWeekdays: [5],
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: P5_PERIOD_MAY,
    })
    const run = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' },
      CTX,
    )
    const { rows: slips } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM payslip WHERE payroll_run_id = $1 AND person_id = $2`,
      [run.run_id, month.person.id],
    )
    const lines = await payslipLines(slips[0]!.id)
    expect(lines.some((line) => line.line_type === 'leave_pay')).toBe(false)
    expect(lines.some((line) => String(line.line_type).startsWith('allowance_'))).toBe(false)
  })
})
