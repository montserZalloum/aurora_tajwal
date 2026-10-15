import { amendContractSchema, DOMAIN_ERROR_CODES, type AmendContractInput } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createContractService } from '../../../src/kernel/identity/index.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import { PERMISSIONS } from '../../authz/matrix.js'
import {
  P5_PERIOD_JULY,
  payslipLines,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

const FIRST_DAY = '2026-07-01'
const E3_AMENDMENT_DAY = '2026-07-02'
const WRONG_DAILY_RATE = '800.0000'
const CORRECT_DAILY_RATE = '25.0000'
const E3_SUCCESSOR_RATE = '810.0000'
const CORRECTION_REASON = 'تصحيح أجر يوميات أُدخل بقيمة الراتب الشهري في ورقة الأجور'
const MASKED_VALUE = '•••'

const PAYROLL_CTX: WriteContext = {
  actorId: 'N6-PAYROLL-ACTOR',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'n6-first-day-rate-payroll',
}

function actor(org: {
  legalEntityId: string
  clientId: string
  siteId: string
  openDepartmentId: string
  workPackageId: string
}, masked = false): ScopeContext {
  return {
    principal: {
      userAccountId: 'N6RATECORRECTIONACTOR00000000',
      realm: 'staff',
      roles: ['hr'],
      permissions: [...PERMISSIONS],
      legalEntityId: org.legalEntityId,
    },
    scopes: [
      { kind: 'legal_entity', ref: org.legalEntityId },
      { kind: 'client', ref: org.clientId },
      { kind: 'site', ref: org.siteId },
      { kind: 'department', ref: org.openDepartmentId },
      { kind: 'work_package', ref: org.workPackageId },
    ],
    asOf: FIRST_DAY,
    ...(masked ? { fieldVisibility: { employment_contract: { pay_rate: 'masked' as const } } } : {}),
  }
}

function correctionInput(
  changes: AmendContractInput['changes'] = { pay_rate: CORRECT_DAILY_RATE },
): AmendContractInput & { correction_from_start: true } {
  // This case calls the service directly; the separate schema assertion covers the HTTP body.
  return {
    effective_from: FIRST_DAY,
    changes,
    reason: CORRECTION_REASON,
    correction_from_start: true,
  } as unknown as AmendContractInput & { correction_from_start: true }
}

describe('N-6 · correct an erroneous rate from the contract first day', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  async function seedJuly(status?: 'open' | 'closed') {
    await seedPayrollRuleLayer({
      parameters: { pay_model: { rate_source: 'personal_flat_day', day_divisor: 8 } },
    })
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_JULY,
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: WRONG_DAILY_RATE,
      contractFrom: FIRST_DAY,
      workedDays: [1],
      secondsPerWorkedDay: 8 * 3600,
      ssEnrolled: false,
      primary: true,
    })
    const period = status
      ? await seedAccountingPeriodFixture({
          departmentId: month.department.id,
          yearMonth: P5_PERIOD_JULY,
          status,
        })
      : undefined
    return { month, period }
  }

  it('accepts only an explicit first-day correction of rate, work package, and grade', () => {
    const valid = amendContractSchema.safeParse({
      effective_from: FIRST_DAY,
      changes: { pay_rate: CORRECT_DAILY_RATE },
      reason: CORRECTION_REASON,
      correction_from_start: true,
    })
    expect(valid.success).toBe(true)

    const packageAndGrade = amendContractSchema.safeParse({
      effective_from: FIRST_DAY,
      changes: { work_package_id: 'WP-CORRECTED', grade_id: null },
      reason: CORRECTION_REASON,
      correction_from_start: true,
    })
    expect(packageAndGrade.success).toBe(true)

    const invalid = amendContractSchema.safeParse({
      effective_from: FIRST_DAY,
      changes: { job_title_id: 'JT-OTHER' },
      reason: CORRECTION_REASON,
      correction_from_start: true,
    })
    expect(invalid.success).toBe(false)
  })

  it('corrects the package and grade on the original row so first-day records enter billing scope', async () => {
    const { month } = await seedJuly()
    const correctedGrade = month.lookups.gradeIds[0]
    const result = await createContractService().correctRateFromStart(
      month.contract.id,
      correctionInput({ work_package_id: month.org.workPackageId, grade_id: correctedGrade }),
      actor(month.org),
    )

    expect(result).toHaveProperty('corrected')
    const { rows: contract } = await ownerPool().query<{
      work_package_id: string | null
      grade_id: string | null
    }>(
      'SELECT work_package_id, grade_id FROM employment_contract WHERE id = $1',
      [month.contract.id],
    )
    expect(contract[0]).toEqual({ work_package_id: month.org.workPackageId, grade_id: correctedGrade })

    // Billing's production precedence: a row-level work package wins; otherwise the
    // contract's corrected day-one package makes the attendance record billable.
    const { rows: scope } = await ownerPool().query<{ count: string }>(
      `SELECT count(*)::text AS count
         FROM attendance_record ar
         JOIN employment_contract ec ON ec.id = ar.employment_contract_id
        WHERE ar.employment_contract_id = $1 AND ar.entry_date = $2::date
          AND COALESCE(ar.work_package_id, ec.work_package_id) = $3`,
      [month.contract.id, FIRST_DAY, month.org.workPackageId],
    )
    expect(scope[0]?.count).toBe('1')

    const { rows: audit } = await ownerPool().query<{
      reason: string
      before_package: string | null
      after_package: string | null
      before_grade: string | null
      after_grade: string | null
    }>(
      `SELECT reason, before->>'work_package_id' AS before_package,
              after->>'work_package_id' AS after_package,
              before->>'grade_id' AS before_grade, after->>'grade_id' AS after_grade
         FROM audit_event
        WHERE entity_type = 'employment_contract' AND entity_id = $1
        ORDER BY at DESC LIMIT 1`,
      [month.contract.id],
    )
    expect(audit[0]).toMatchObject({
      before_package: null,
      after_package: month.org.workPackageId,
      before_grade: month.lookups.gradeIds[2],
      after_grade: correctedGrade,
    })
    expect(audit[0]?.reason).toContain(CORRECTION_REASON)
  })

  it('requires the explicit option when the effective date is the contract start', async () => {
    const { month } = await seedJuly()
    await expect(
      createContractService().amend(
        month.contract.id,
        {
          effective_from: FIRST_DAY,
          changes: { pay_rate: CORRECT_DAILY_RATE },
          reason: CORRECTION_REASON,
        },
        actor(month.org),
      ),
    ).rejects.toMatchObject({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      details: { fields: [expect.objectContaining({ code: 'first_day_correction_required' })] },
    })
    const stored = await ownerPool().query<{ pay_rate: string }>(
      'SELECT pay_rate::text AS pay_rate FROM employment_contract WHERE id = $1',
      [month.contract.id],
    )
    expect(stored.rows[0]?.pay_rate).toBe(WRONG_DAILY_RATE)
    const audit = await ownerPool().query(
      `SELECT 1 FROM audit_event
        WHERE entity_type = 'employment_contract' AND entity_id = $1`,
      [month.contract.id],
    )
    expect(audit.rows).toHaveLength(0)
  })

  it('fixes the 1 July row after an E-3 split on 2 July, audits it, and pays 1 July at the corrected rate', async () => {
    const { month, period } = await seedJuly('open')
    const e3Amendment = await createContractService().amend(
      month.contract.id,
      {
        effective_from: E3_AMENDMENT_DAY,
        changes: { pay_rate: E3_SUCCESSOR_RATE },
        reason: 'E-3 amendment could only start from 2 July',
      },
      actor(month.org),
    )
    const result = await createContractService().correctRateFromStart(
      month.contract.id,
      correctionInput(),
      actor(month.org, true),
    )

    expect(result).toHaveProperty('corrected')
    const corrected = (result as unknown as { corrected: { id: string; effective_from: string; pay_rate: string; _masked?: { pay_rate?: true } } }).corrected
    expect(corrected).toMatchObject({
      id: month.contract.id,
      effective_from: FIRST_DAY,
      pay_rate: MASKED_VALUE,
      _masked: { pay_rate: true },
    })

    const contracts = await ownerPool().query<{
      id: string
      pay_rate: string
      effective_from: string
      effective_to: string | null
    }>(
      `SELECT id, pay_rate::text AS pay_rate, effective_from::text AS effective_from,
              effective_to::text AS effective_to
         FROM employment_contract WHERE person_id = $1 ORDER BY effective_from`,
      [month.person.id],
    )
    expect(contracts.rows).toEqual([
      {
        id: month.contract.id,
        pay_rate: CORRECT_DAILY_RATE,
        effective_from: FIRST_DAY,
        effective_to: E3_AMENDMENT_DAY,
      },
      {
        id: e3Amendment.successor.id,
        pay_rate: E3_SUCCESSOR_RATE,
        effective_from: E3_AMENDMENT_DAY,
        effective_to: null,
      },
    ])
    const liveOnFirst = await ownerPool().query(
      `SELECT id FROM employment_contract
        WHERE person_id = $1 AND effective_from <= $2::date
          AND (effective_to IS NULL OR $2::date < effective_to)`,
      [month.person.id, FIRST_DAY],
    )
    expect(liveOnFirst.rows.map((row) => row.id)).toEqual([month.contract.id])
    const liveOnSecond = await ownerPool().query(
      `SELECT id FROM employment_contract
        WHERE person_id = $1 AND effective_from <= $2::date
          AND (effective_to IS NULL OR $2::date < effective_to)`,
      [month.person.id, E3_AMENDMENT_DAY],
    )
    expect(liveOnSecond.rows.map((row) => row.id)).toEqual([e3Amendment.successor.id])

    const audit = await ownerPool().query<{
      actor_id: string
      actor_role: string
      action: string
      audited_at: string
      reason: string
      old_rate: string
      new_rate: string
    }>(
      `SELECT actor_id, actor_role, action, at::text AS audited_at, reason,
              before->>'pay_rate' AS old_rate,
              after->>'pay_rate' AS new_rate
         FROM audit_event
        WHERE entity_type = 'employment_contract' AND entity_id = $1
        ORDER BY at DESC LIMIT 1`,
      [month.contract.id],
    )
    expect(audit.rows[0]).toMatchObject({
      actor_id: 'N6RATECORRECTIONACTOR00000000',
      actor_role: 'hr',
      action: 'update',
      old_rate: WRONG_DAILY_RATE,
      new_rate: CORRECT_DAILY_RATE,
    })
    expect(audit.rows[0]?.audited_at).toBeTruthy()
    expect(audit.rows[0]?.reason).toContain(CORRECTION_REASON)

    const classification = await ownerPool().query<{ trigger_kind: string; scope_ref: string; period: string }>(
      `SELECT trigger_kind, scope_ref, period
         FROM classification_run
        WHERE trigger_kind = 'contract_change' AND scope_kind = 'contract' AND scope_ref = $1
        ORDER BY started_at DESC, id DESC LIMIT 1`,
      [month.contract.id],
    )
    expect(classification.rows[0]).toMatchObject({
      trigger_kind: 'contract_change',
      scope_ref: month.contract.id,
      period: P5_PERIOD_JULY,
    })

    const started = await createPayrollRunService().start(
      { accounting_period_id: period!.id, version_kind: 'payment' },
      PAYROLL_CTX,
    )
    const slips = await ownerPool().query<{ id: string }>(
      `SELECT id FROM payslip WHERE payroll_run_id = $1 AND employment_contract_id = $2`,
      [started.run_id, month.contract.id],
    )
    expect(slips.rows).toHaveLength(1)
    const basic = (await payslipLines(slips.rows[0]!.id)).find((line) => line.line_type === 'basic')
    expect(basic?.amount).toBe(CORRECT_DAILY_RATE)
  })

  it('refuses the first-day correction after July closes and points to the differences workflow', async () => {
    const { month } = await seedJuly()
    await createContractService().amend(
      month.contract.id,
      {
        effective_from: E3_AMENDMENT_DAY,
        changes: { pay_rate: E3_SUCCESSOR_RATE },
        reason: 'E-3 amendment effective 2 July before close',
      },
      actor(month.org),
    )
    await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: P5_PERIOD_JULY,
      status: 'closed',
    })

    await expect(
      createContractService().correctRateFromStart(
        month.contract.id,
        correctionInput({ work_package_id: month.org.workPackageId }),
        actor(month.org),
      ),
    ).rejects.toMatchObject({
      code: DOMAIN_ERROR_CODES.PeriodClosed,
      messageAr: expect.stringContaining('الفروقات'),
    })

    const contract = await ownerPool().query<{ pay_rate: string; work_package_id: string | null }>(
      'SELECT pay_rate::text AS pay_rate, work_package_id FROM employment_contract WHERE id = $1',
      [month.contract.id],
    )
    expect(contract.rows[0]?.pay_rate).toBe(WRONG_DAILY_RATE)
    expect(contract.rows[0]?.work_package_id).toBeNull()
    const audit = await ownerPool().query(
      `SELECT 1 FROM audit_event
        WHERE entity_type = 'employment_contract' AND entity_id = $1
          AND reason LIKE 'تصحيح الأجر من بداية العقد:%'`,
      [month.contract.id],
    )
    expect(audit.rows).toHaveLength(0)
  })

  it('keeps the existing amend permission boundary for the correction option', async () => {
    const { month } = await seedJuly()
    const unauthorized = await app.asStaffWith([])
    const response = await unauthorized.agent
      .post(`/api/contracts/${month.contract.id}/amend`)
      .send({
        effective_from: FIRST_DAY,
        changes: { pay_rate: CORRECT_DAILY_RATE },
        reason: CORRECTION_REASON,
        correction_from_start: true,
      })

    expect(response.status).toBe(403)
    const contract = await ownerPool().query<{ pay_rate: string }>(
      'SELECT pay_rate::text AS pay_rate FROM employment_contract WHERE id = $1',
      [month.contract.id],
    )
    expect(contract.rows[0]?.pay_rate).toBe(WRONG_DAILY_RATE)
  })
})
