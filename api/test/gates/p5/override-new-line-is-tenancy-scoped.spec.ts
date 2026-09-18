import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { createPayrollOverrideService } from '../../../src/money/payroll/index.js'
import { ownerPool } from '../../setup.js'
import {
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  seedPayrollRunFixture,
  seedPayslipFixture,
} from '../../fixtures/p5/index.js'
import { seedSecondLegalEntity, type SecondLegalEntity } from '../../support/app.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'

type EntityCtx = WriteContext & { legalEntityId?: string }

/**
 * P5-FIX-25 (PD-442) — a `payslip_line_new` override names a slip the CALLER's entity owns.
 *
 * Before the fix `insertLineOverride` read the target slip's `legal_entity_id` straight off
 * the row and `propose` swallowed every compute error, so a proposer in entity B could file
 * an override against entity A's slip and, once approved, `apply` wrote a line onto A's
 * slip (and re-totalled A's payslip) — a cross-entity WRITE through a by-id subject
 * (ORCHESTRATION §2.5 A). Unknown and foreign are the same 404 (PD-191), at propose AND at
 * apply (an override proposed before the fix must not apply after it either). The service
 * throws the module's «does not exist» Error, which every payroll controller maps to 404.
 *
 * RED ON HEAD: `propose` from the second entity resolved (no 404) and `apply` inserted the
 * line — `expected 1 to be 0` on the foreign slip's line count.
 */
const PROPOSER: EntityCtx = { actorId: 'p5-fix25-proposer', actorRole: 'payroll_accountant', realm: 'staff', requestId: 'p5-fix25' }
const APPROVER: EntityCtx = { ...PROPOSER, actorId: 'p5-fix25-approver' }
/** The same actor acting from the SECOND entity (the service reads `legalEntityId` off the context). */
let foreignEntityId = ''
const foreign = (ctx: EntityCtx): WriteContext => ({ ...ctx, legalEntityId: foreignEntityId }) as WriteContext

describe('P5-FIX-25 · a payslip_line_new override cannot target another entity’s slip', () => {
  let second: SecondLegalEntity

  beforeAll(async () => {
    second = await seedSecondLegalEntity()
    foreignEntityId = second.id
  })

  /** `apply` writes `payslip_line.override_actor_id` (FK to `user_account`); PD-147 truncates between tests, so each test seeds its actors. */
  async function seedActors(): Promise<void> {
    for (const actor of [PROPOSER.actorId, APPROVER.actorId]) {
      await ownerPool().query(
        `INSERT INTO user_account (id, realm, login, display_name, status, created_by)
         VALUES ($1, 'staff', $1, $1, 'active', 'p5-fix25') ON CONFLICT (id) DO NOTHING`,
        [actor],
      )
    }
  }

  afterAll(async () => {
    await second?.cleanup()
  })

  it('propose from a second-entity session is 404 on a first-entity slip; the same slip proposes fine in its own entity', async () => {
    await seedPayrollRuleLayer()
    await seedActors()
    const org = await seedOrgFixture()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
      workedDays: [],
    })
    const period = await seedAccountingPeriodFixture({ departmentId: org.openDepartmentId, yearMonth: P5_PERIOD_MAY })
    const run = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'audit' })
    const slip = await seedPayslipFixture({
      payrollRunId: run.id,
      personId: month.person.id,
      contractId: month.contract.id,
      periodRef: P5_PERIOD_MAY,
      gross: '600.0000',
      deductions: '0.0000',
      net: '600.0000',
      lines: [{ lineType: 'basic', hourClass: 'basic', quantitySeconds: 208 * 3600, exactAmount: '600.00000000000000000000' }],
    })
    const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'FIX25-TENANCY' })
    const service = createPayrollOverrideService()
    const subject = { payslip_line_new: { payslip_id: slip.id, line_type: 'penalty' } }

    // The foreign proposer: the slip does not exist for it.
    await expect(
      service.propose(
        { subject, applied_value: '10.0000', reason_code_id: reasonCodeId, note: null },
        foreign(PROPOSER),
      ),
    ).rejects.toThrow(/does not exist/) // the controllers map «does not exist» to 404 (PD-191)

    const { rows: before } = await ownerPool().query<{ n: string }>(
      'SELECT COUNT(*)::text AS n FROM payslip_line WHERE payslip_id = $1',
      [slip.id],
    )
    expect(before[0]?.n, 'no line reached the foreign slip').toBe('1')

    // The control: the owning entity proposes, a second actor approves, apply writes the line.
    const proposed = await service.propose(
      { subject, applied_value: '10.0000', reason_code_id: reasonCodeId, note: null },
      PROPOSER,
    )
    await service.approve(proposed.id, APPROVER)
    await service.apply(proposed.id, APPROVER)
    const { rows: after } = await ownerPool().query<{ n: string }>(
      'SELECT COUNT(*)::text AS n FROM payslip_line WHERE payslip_id = $1',
      [slip.id],
    )
    expect(after[0]?.n, 'the owning entity’s override lands').toBe('2')
  })

  it('apply refuses a proposal whose slip is not the applier’s — the pre-fix proposal cannot land after it', async () => {
    await seedPayrollRuleLayer()
    await seedActors()
    const org = await seedOrgFixture()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
      workedDays: [],
    })
    const period = await seedAccountingPeriodFixture({ departmentId: org.openDepartmentId, yearMonth: P5_PERIOD_MAY })
    const run = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'audit' })
    const slip = await seedPayslipFixture({
      payrollRunId: run.id,
      personId: month.person.id,
      contractId: month.contract.id,
      periodRef: P5_PERIOD_MAY,
      gross: '600.0000',
      deductions: '0.0000',
      net: '600.0000',
      lines: [{ lineType: 'basic', hourClass: 'basic', quantitySeconds: 208 * 3600, exactAmount: '600.00000000000000000000' }],
    })
    const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'FIX25-APPLY' })
    const service = createPayrollOverrideService()
    // A proposal that names the FIRST entity's slip but is filed in the second entity's
    // override table (what a pre-fix propose left behind): its apply is a 404 on the slip.
    const proposed = await service.propose(
      { subject: { payslip_line_new: { payslip_id: slip.id, line_type: 'penalty' } }, applied_value: '10.0000', reason_code_id: reasonCodeId, note: null },
      PROPOSER,
    )
    await ownerPool().query('UPDATE "override" SET legal_entity_id = $2 WHERE id = $1', [proposed.id, second.id])
    await service.approve(proposed.id, foreign(APPROVER))
    await expect(service.apply(proposed.id, foreign(APPROVER))).rejects.toThrow(/does not exist/)
    const { rows } = await ownerPool().query<{ n: string }>(
      'SELECT COUNT(*)::text AS n FROM payslip_line WHERE payslip_id = $1',
      [slip.id],
    )
    expect(rows[0]?.n, 'apply wrote nothing onto the foreign slip').toBe('1')
    // Hand the row back to the default entity so the suite's second-entity cleanup can run.
    await ownerPool().query('UPDATE "override" SET legal_entity_id = default_legal_entity_id() WHERE id = $1', [proposed.id])
  })
})
