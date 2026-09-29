/**
 * Gate: docs/phases/phase-8-reporting-migration/gate.md:12 (amended by A-15).
 * Ruling R-4 supersedes gate.md's old 90-month/÷12 arithmetic: PD-369/372/392;
 * spec §2.6 and DD-6. Owed by P8-T11, but this is an allowed green regression guard.
 */
import { describe, expect, it } from 'vitest'
import { Dec, type EosQuery } from '@tajwal/contracts'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { createEosService } from '../../../src/money/payroll/index.js'
import { defaultLegalEntityId } from '../../fixtures/p1/index.js'
import { seedPayrollRuleLayer } from '../../fixtures/p5/index.js'
import { seedMigrationWorld } from '../../fixtures/p8/migration-world.js'
import { ownerPool } from '../../setup.js'

const AS_OF = '2026-09-01'

async function readerContext(asOf: string): Promise<ScopeContext> {
  const legalEntityId = await defaultLegalEntityId()
  return {
    principal: {
      userAccountId: 'p8-gate-eos-reader',
      realm: 'staff',
      roles: ['payroll_accountant'],
      permissions: ['payroll.eos.read'],
      legalEntityId,
    },
    scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
    asOf,
  }
}

describe('gate p8 · eos-hand-calculation (R-4 / A-15)', () => {
  it('matches the written day arithmetic at 365.25 and keeps the default tagged unconfirmed', async () => {
    // R-4 hand calculation: 2019-03-01 → 2026-09-01 is 2,741 end-exclusive days.
    // 2,741 ÷ 365.25 × 480.0000 = 3,602.1355; 2,741 ÷ 365.25 = 7.504449 years.
    // 2019-03-01 → 2022-01-01 is 1,037 days, so the enrolled fixture at a 0.0000
    // post-enrollment share is 1,037 ÷ 365.25 × 480.0000 = 1,362.7926.
    const handNonEnrolled = new Dec('2741')
      .div(new Dec('365.25'))
      .mul(new Dec('480.0000'))
      .toDecimalPlaces(4, Dec.ROUND_DOWN)
      .toString()
    const handEnrolled = new Dec('1037')
      .div(new Dec('365.25'))
      .mul(new Dec('480.0000'))
      .toDecimalPlaces(4, Dec.ROUND_DOWN)
      .toString()
    const handServiceYears = new Dec('2741').div(new Dec('365.25')).toDecimalPlaces(6, Dec.ROUND_DOWN).toString()
    expect(handNonEnrolled).toBe('3602.1355')
    expect(handEnrolled).toBe('1362.7926')
    expect(handServiceYears).toBe('7.504449')

    const ruleLayer = await seedPayrollRuleLayer()
    const world = await seedMigrationWorld()
    const plain = world.eosSubjects.nonEnrolled
    const enrolled = world.eosSubjects.enrolled
    const context = await readerContext(AS_OF)
    const query: EosQuery = { as_of: AS_OF }

    const nonEnrolledAccrual = await createEosService().accrual(context, plain.person.id, query)
    const enrolledAccrual = await createEosService().accrual(context, enrolled.person.id, query)

    expect(nonEnrolledAccrual.service_days).toBe(2741)
    expect(nonEnrolledAccrual.service_years).toBe('7.504449')
    expect(nonEnrolledAccrual.accrued).toBe('3602.1355')
    expect(nonEnrolledAccrual.template_parameters.year_basis).toBe('365.2500')
    expect(nonEnrolledAccrual.template_parameters.enrolled_service_share).toBe('0.0000')
    expect(enrolledAccrual.service_days).toBe(2741)
    expect(enrolledAccrual.service_years).toBe('7.504449')
    expect(enrolledAccrual.accrued).toBe('1362.7926')
    expect(enrolledAccrual.template_parameters.year_basis).toBe('365.2500')
    expect(enrolledAccrual.template_parameters.enrolled_service_share).toBe('0.0000')
    expect(nonEnrolledAccrual.template_parameters.unconfirmed).toBe(true)
    expect(enrolledAccrual.template_parameters.unconfirmed).toBe(true)
    expect(nonEnrolledAccrual.confirmed).toBe(false)
    expect(enrolledAccrual.confirmed).toBe(false)

    const hireDateNullability = await ownerPool().query<{ is_nullable: string }>(
      `SELECT is_nullable FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'person' AND column_name = 'hire_date'`,
    )
    expect(hireDateNullability.rows).toEqual([{ is_nullable: 'NO' }])

    const eosRuleId = ruleLayer.ruleIds.eos
    const originalRule = await ownerPool().query<{ rule_set_id: string; parameters: Record<string, unknown> }>(
      'SELECT rule_set_id, parameters FROM rule WHERE id = $1', [eosRuleId],
    )
    const original = originalRule.rows[0]
    if (!original) throw new Error('synthetic active EOS rule is missing')
    const wrongParameters = { ...original.parameters, year_basis: '360.0000' }
    const setActiveRuleParameters = async (parameters: Record<string, unknown>): Promise<void> => {
      const client = await ownerPool().connect()
      try {
        await client.query('BEGIN')
        await client.query("UPDATE rule_set SET status = 'draft' WHERE id = $1 AND status = 'active'", [original.rule_set_id])
        await client.query('UPDATE rule SET parameters = $2::jsonb WHERE id = $1', [eosRuleId, JSON.stringify(parameters)])
        await client.query("UPDATE rule_set SET status = 'active' WHERE id = $1 AND status = 'draft'", [original.rule_set_id])
        await client.query('COMMIT')
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {})
        throw error
      } finally {
        client.release()
      }
    }
    try {
      await setActiveRuleParameters(wrongParameters)
      const sabotaged = await createEosService().accrual(context, plain.person.id, query)
      let redAssertion = ''
      try {
        expect(sabotaged.accrued).toBe('3602.1355')
      } catch (error) {
        redAssertion = error instanceof Error ? error.message : String(error)
      }
      expect(redAssertion).toMatch(/3654\.6666/)
      expect(redAssertion).toMatch(/3602\.1355/)
      expect(sabotaged.template_parameters.year_basis).toBe('360.0000')
      expect(sabotaged.accrued).toBe('3654.6666')
      console.info(`[EOS sabotage red captured] year_basis=360.0000 produced ${sabotaged.accrued}; expected-value assertion: ${redAssertion}`)
    } finally {
      await setActiveRuleParameters(original.parameters)
    }
    const restored = await createEosService().accrual(context, plain.person.id, query)
    expect(restored.template_parameters.year_basis).toBe('365.2500')
    expect(restored.accrued).toBe('3602.1355')
  })
})
