import { describe, expect, it } from 'vitest'
import { fixtureId } from '../../fixtures/p0/index.js'
import { seedAdvanceFixture } from '../../fixtures/p5/index.js'
import { reportingContext, seedReportingWorld } from '../../fixtures/p8/reporting-world.js'
import { createFixedReportRegistry } from '../../../src/surfaces/reporting/index.js'
import { MASKED_VALUE } from '../../../src/kernel/iam/index.js'
import { ownerPool } from '../../setup.js'

describe('P8 fixed report runner data scope', () => {
  function sitePayrollAccountant(world: Awaited<ReturnType<typeof seedReportingWorld>>): ReturnType<typeof reportingContext> {
    const context = reportingContext(world.actorId, world.org.legalEntityId, [
      { kind: 'site', ref: world.org.siteId },
    ])
    return {
      ...context,
      principal: {
        ...context.principal,
        roles: ['payroll_accountant'],
        permissions: [
          'reporting.report.run',
          'payroll.advance.read',
          'payroll.run.read',
          'audit.audit_event.read',
        ],
      },
      fieldVisibility: {
        ...context.fieldVisibility,
        person: { ...context.fieldVisibility?.person, ss_registered_wage: 'visible' },
        employment_contract: { ...context.fieldVisibility?.employment_contract, pay_rate: 'visible' },
      },
    }
  }

  it('limits advances reconciliation and payroll version diff to the site persons', async () => {
    const world = await seedReportingWorld()
    const advanceA = await seedAdvanceFixture({
      personId: world.personIds[0]!,
      requestedAmount: '1000.0000',
      approvedAmount: '1000.0000',
      status: 'disbursed',
      voucherNo: 'P8-SCOPE-SITE-A',
      channel: 'bank',
      installments: [{ sequence: 1, duePeriod: '2026-08', amount: '1000.0000' }],
    })
    const advanceB = await seedAdvanceFixture({
      personId: world.personIds[1]!,
      requestedAmount: '1000.0000',
      approvedAmount: '1000.0000',
      status: 'disbursed',
      voucherNo: 'P8-SCOPE-SITE-B',
      channel: 'bank',
      installments: [{ sequence: 1, duePeriod: '2026-08', amount: '1000.0000' }],
    })
    try {
      await ownerPool().query(
        `INSERT INTO payslip_line (id, payslip_id, line_type, exact_amount, amount, sequence)
         VALUES ($1, $2, 'advance_repayment', '1100.0000', '1100.0000', 3),
                ($3, $4, 'advance_repayment', '800.0000', '800.0000', 3)`,
        [fixtureId('P8SCOPEADVLINE', 1), world.payslipIds[0], fixtureId('P8SCOPEADVLINE', 2), world.payslipIds[1]],
      )

      const { rows: queueBeforeRows } = await ownerPool().query<{ count: string }>(
        `SELECT count(*)::text AS count FROM review_queue_item
          WHERE legal_entity_id = $1 AND kind = 'advance_reconciliation_gap'`,
        [world.org.legalEntityId],
      )
      const registry = createFixedReportRegistry()
      const context = sitePayrollAccountant(world)
      const advances = await registry.run('advances_reconciliation', { cycle: '2026-08' }, context)
      expect(advances.rows.map((row) => row['person_id'])).toEqual([world.personIds[0]])
      const { rows: queueAfterRows } = await ownerPool().query<{ count: string }>(
        `SELECT count(*)::text AS count FROM review_queue_item
          WHERE legal_entity_id = $1 AND kind = 'advance_reconciliation_gap'`,
        [world.org.legalEntityId],
      )
      expect(queueAfterRows[0]?.count).toBe(queueBeforeRows[0]?.count)

      const diff = await registry.run('payroll_version_diff', {
        run_a: world.payrollRunId,
        run_b: world.secondPayrollRunId,
      }, context)
      const sitePeople = new Set([world.personIds[0], world.personIds[2]])
      expect(diff.rows.length).toBeGreaterThan(0)
      expect(diff.rows.every((row) => sitePeople.has(String(row['person_id'])))).toBe(true)
    } finally {
      await ownerPool().query('DELETE FROM payslip_line WHERE id = ANY($1::text[])', [
        [fixtureId('P8SCOPEADVLINE', 1), fixtureId('P8SCOPEADVLINE', 2)],
      ])
      await ownerPool().query('DELETE FROM advance_installment WHERE advance_id = ANY($1::text[])', [
        [advanceA.id, advanceB.id],
      ])
      await ownerPool().query('DELETE FROM advance WHERE id = ANY($1::text[])', [[advanceA.id, advanceB.id]])
      await world.cleanup()
    }
  })

  it('refuses an audit timeline to a site-scoped payroll accountant', async () => {
    const world = await seedReportingWorld()
    try {
      await expect(createFixedReportRegistry().run('audit_timeline', {}, sitePayrollAccountant(world)))
        .rejects.toMatchObject({ status: 403 })
    } finally {
      await world.cleanup()
    }
  })

  it('masks sensitive before and after values in person update events', async () => {
    const world = await seedReportingWorld()
    const eventId = fixtureId('P8SCOPEAUDIT', 1)
    await ownerPool().query(
      `INSERT INTO audit_event (id, at, actor_id, actor_role, realm, entity_type, entity_id, action,
                               before, after, legal_entity_id)
       VALUES ($1, TIMESTAMPTZ '2026-09-01 10:00:00+00', $2, 'project_manager', 'staff',
               'person', $3, 'update', $4::jsonb, $5::jsonb, $6)`,
      [
        eventId,
        world.actorId,
        world.personIds[0],
        JSON.stringify({ ss_registered_wage: '1000.0000' }),
        JSON.stringify({ ss_registered_wage: '1100.0000' }),
        world.org.legalEntityId,
      ],
    )
    try {
      const context = reportingContext(world.actorId, world.org.legalEntityId, undefined, 'masked')
      context.principal.roles = ['project_manager']
      const result = await createFixedReportRegistry().run('audit_timeline', {
        from: '2026-09-01',
        to: '2026-09-01',
        entity_type: 'person',
        entity_id: world.personIds[0]!,
      }, context)
      const event = result.rows.find((row) => row['id'] === eventId)
      expect(event).toBeDefined()
      expect(event?.['before']).toMatchObject({ ss_registered_wage: MASKED_VALUE })
      expect(event?.['after']).toMatchObject({ ss_registered_wage: MASKED_VALUE })
    } finally {
      await ownerPool().query('DELETE FROM audit_event WHERE id = $1', [eventId])
      await world.cleanup()
    }
  })
})
