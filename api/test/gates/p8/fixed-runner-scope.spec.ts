import { describe, expect, it } from 'vitest'
import { fixtureId } from '../../fixtures/p0/index.js'
import { seedIdentifierFixture } from '../../fixtures/p1/index.js'
import { seedImportBatchFixture, seedPunchEventsFixture } from '../../fixtures/p3/index.js'
import { seedAdvanceFixture } from '../../fixtures/p5/index.js'
import { reportingContext, seedReportingWorld } from '../../fixtures/p8/reporting-world.js'
import { createFixedReportRegistry } from '../../../src/surfaces/reporting/index.js'
import { MASKED_VALUE } from '../../../src/kernel/iam/index.js'
import { ownerPool } from '../../setup.js'
import { NotFoundException } from '@nestjs/common'

describe('P8 fixed report runner data scope', () => {
  function payrollAccountant(
    world: Awaited<ReturnType<typeof seedReportingWorld>>,
    scopes: ReturnType<typeof reportingContext>['scopes'],
  ): ReturnType<typeof reportingContext> {
    const context = reportingContext(world.actorId, world.org.legalEntityId, scopes)
    return {
      ...context,
      principal: {
        ...context.principal,
        roles: ['payroll_accountant'],
        permissions: [
          'reporting.report.run',
          'identity.person.read',
          'payroll.advance.read',
          'payroll.run.read',
          'audit.audit_event.read',
          'attendance.import.run',
          'billing.profitability.read',
          'billing.coverage.read',
          'payroll.payslip.read',
          'payroll.ss.read',
          'payroll.eos.read',
          'rostering.variance.read',
        ],
      },
      fieldVisibility: {
        ...context.fieldVisibility,
        person: { ...context.fieldVisibility?.person, ss_registered_wage: 'visible' },
        employment_contract: { ...context.fieldVisibility?.employment_contract, pay_rate: 'visible' },
      },
    }
  }

  function sitePayrollAccountant(world: Awaited<ReturnType<typeof seedReportingWorld>>): ReturnType<typeof reportingContext> {
    return payrollAccountant(world, [{ kind: 'site', ref: world.org.siteId }])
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
        .rejects.toMatchObject({
          code: 'PermissionDenied',
          status: 403,
          message: 'this audit timeline requires a legal-entity-wide data scope',
        })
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

  it('returns empty fixed profitability, gap, and coverage rows for an explicit other-site request', async () => {
    const world = await seedReportingWorld()
    const profitId = fixtureId('P8SCOPEPROFIT', 1)
    const coverageId = fixtureId('P8SCOPECOVER', 1)
    await ownerPool().query(
      `INSERT INTO profitability_snapshot
         (id, scope_kind, scope_ref, period, revenue, labour_cost, special_month_gap, row_counts)
       VALUES ($1, 'site', $2, '2026-08', '1200.0000', '300.0000', '17.0000', '{"special_month_gap":1}')`,
      [profitId, world.secondOrg.siteId],
    )
    await ownerPool().query(
      `INSERT INTO coverage_commitment_snapshot
         (id, commercial_contract_id, department_id, period, declared_posts, declared_seconds,
          employed_heads, employed_roster_seconds, delivered_seconds, ot_covered_seconds,
          coverage_pct, gap_seconds, gap_value, ot_cover_margin)
       VALUES ($1, $2, $3, '2026-08', 1, 28800, 1, 28800, 28000, 0, 97.2222, 800, 12.0000, 1.0000)`,
      [coverageId, world.secondOrg.commercialContractId, world.secondOrg.openDepartmentId],
    )

    try {
      const context = sitePayrollAccountant(world)
      const registry = createFixedReportRegistry()
      const scopeRequest = {
        scope_kind: 'site',
        scope_ref: world.secondOrg.siteId,
        from: '2026-08',
        to: '2026-08',
      }
      const profitability = await registry.run('profitability', scopeRequest, context)
      const gap = await registry.run('special_period_gap', scopeRequest, context)
      const coverage = await registry.run('coverage_commitment', {
        commercial_contract_id: world.secondOrg.commercialContractId,
        period: '2026-08',
      }, context)
      const inScopeProfitability = await registry.run('profitability', { period: '2026-08' }, context)

      expect(profitability.rows).toEqual([])
      expect(gap.rows).toEqual([])
      expect(coverage.rows).toEqual([])
      expect(inScopeProfitability.rows.length).toBeGreaterThan(0)
      expect(inScopeProfitability.rows.every((row) => !Object.hasOwn(row, 'componentTraceIds'))).toBe(true)
    } finally {
      await ownerPool().query('DELETE FROM profitability_snapshot WHERE id = $1', [profitId])
      await ownerPool().query('DELETE FROM coverage_commitment_snapshot WHERE id = $1', [coverageId])
      await world.cleanup()
    }
  })

  it('scopes unfiltered cleaning batches and candidate people before returning rows', async () => {
    const world = await seedReportingWorld()
    const siteABatch = await seedImportBatchFixture({ siteId: world.org.siteId, quarantinedCount: 1 })
    const siteBBatch = await seedImportBatchFixture({ siteId: world.secondOrg.siteId, quarantinedCount: 1 })
    await ownerPool().query(
      `UPDATE import_batch SET imported_at = TIMESTAMPTZ '2026-09-25 12:00:00+03'
        WHERE id = ANY($1::text[])`,
      [[siteABatch.id, siteBBatch.id]],
    )
    const deviceSerial = 'P8-T11-SCOPE-A-DEVICE'
    const siteBDeviceSerial = 'P8-T11-SCOPE-B-DEVICE'
    const siteAIdentifier = await seedIdentifierFixture({
      id: fixtureId('P8SCOPEDID', 1),
      personId: world.personIds[0]!,
      kind: 'client_badge',
      value: 'P8-SCOPE-AMBIGUOUS',
      scopeDeviceSerial: deviceSerial,
      scopeSiteId: world.org.siteId,
    })
    const outOfScopeIdentifier = await seedIdentifierFixture({
      id: fixtureId('P8SCOPEDID', 2),
      personId: world.personIds[1]!,
      kind: 'biotime_id',
      value: 'P8-SCOPE-AMBIGUOUS',
      scopeDeviceSerial: deviceSerial,
      scopeSiteId: world.org.siteId,
    })
    const siteAEvents = await seedPunchEventsFixture(siteABatch.id, [{
      deviceSerial,
      rawBadge: 'P8-SCOPE-AMBIGUOUS',
      punchedAt: '2026-09-25T08:00:00.000Z',
      punchState: 'check_in',
      resolutionStatus: 'quarantined',
      resolutionReason: 'ambiguous_badge',
      entryDateProvisional: '2026-09-25',
    }], { deviceSiteId: world.org.siteId })
    const siteBEvents = await seedPunchEventsFixture(siteBBatch.id, [{
      deviceSerial: siteBDeviceSerial,
      rawBadge: 'P8-SCOPE-UNKNOWN',
      punchedAt: '2026-09-25T09:00:00.000Z',
      punchState: 'check_in',
      resolutionStatus: 'quarantined',
      resolutionReason: 'unknown_badge',
      entryDateProvisional: '2026-09-25',
    }], { deviceSiteId: world.secondOrg.siteId })

    try {
      const result = await createFixedReportRegistry().run('cleaning_report', {
        period: '2026-09',
      }, sitePayrollAccountant(world))
      expect(result.rows.length).toBeGreaterThan(0)
      expect(result.rows.every((row) => row['import_batch_id'] === siteABatch.id)).toBe(true)
      const quarantined = result.rows.find((row) => row['row_kind'] === 'quarantined')
      expect(quarantined?.['candidate_person_ids']).toEqual([world.personIds[0]])
      expect(quarantined?.['candidate_person_ids']).not.toContain(world.personIds[1])
    } finally {
      await ownerPool().query('DELETE FROM punch_event WHERE id = ANY($1::text[])', [[
        ...siteAEvents.events.map((event) => event.id),
        ...siteBEvents.events.map((event) => event.id),
      ]])
      await ownerPool().query('DELETE FROM person_identifier WHERE id = ANY($1::text[])', [[
        siteAIdentifier.id,
        outOfScopeIdentifier.id,
      ]])
      await ownerPool().query('DELETE FROM import_batch WHERE id = ANY($1::text[])', [[siteABatch.id, siteBBatch.id]])
      await world.cleanup()
    }
  })

  it('fails closed for an unmapped department scope and returns a typed 404 for a missing batch', async () => {
    const world = await seedReportingWorld()
    const batch = await seedImportBatchFixture({ siteId: world.org.siteId })
    try {
      const departmentContext = payrollAccountant(world, [
        { kind: 'department', ref: world.org.openDepartmentId },
      ])
      await expect(createFixedReportRegistry().run('cleaning_report', { batch_id: batch.id }, departmentContext))
        .rejects.toMatchObject({ code: 'PermissionDenied', status: 403 })

      const entityContext = payrollAccountant(world, [
        { kind: 'legal_entity', ref: world.org.legalEntityId },
      ])
      await expect(createFixedReportRegistry().run('cleaning_report', { batch_id: 'P8-T11-MISSING-BATCH' }, entityContext))
        .rejects.toBeInstanceOf(NotFoundException)
    } finally {
      await ownerPool().query('DELETE FROM import_batch WHERE id = $1', [batch.id])
      await world.cleanup()
    }
  })

  it('scopes hire-date coverage, payslip statements, and stored EOS rows to the site', async () => {
    const world = await seedReportingWorld()
    const eosIds = [fixtureId('P8SCOPEEOS', 1), fixtureId('P8SCOPEEOS', 2)]
    const sitePersonIds = new Set([world.personIds[0]!, world.personIds[2]!, world.eosGatePersonId])
    await ownerPool().query(
      `INSERT INTO eos_accrual
         (id, legal_entity_id, person_id, as_of, hire_date, service_days, service_years,
          last_basic_wage, template_code, enrolled_service_share, accrued, confirmed)
       VALUES
         ($1, $3, $4, DATE '2026-09-01', DATE '2026-01-01', 243, 0.665, 1000, 'default', 0, 665, false),
         ($2, $3, $5, DATE '2026-09-01', DATE '2026-01-01', 243, 0.665, 1000, 'default', 0, 665, false)`,
      [eosIds[0], eosIds[1], world.org.legalEntityId, world.personIds[0], world.personIds[1]],
    )
    try {
      const registry = createFixedReportRegistry()
      const context = sitePayrollAccountant(world)
      const hireDate = await registry.run('hire_date_coverage', {}, context)
      const payslips = await registry.run('payslip_statement', { period: '2026-08' }, context)
      const eos = await registry.run('eos_accrual', { as_of: '2026-09-01' }, context)

      expect(hireDate.rows.length).toBeGreaterThan(0)
      expect(hireDate.rows.every((row) => sitePersonIds.has(String(row['person_id'])))).toBe(true)
      expect(payslips.rows.length).toBeGreaterThan(0)
      expect(payslips.rows.every((row) => sitePersonIds.has(String(row['person_id'])))).toBe(true)
      expect(eos.rows.map((row) => row['person_id'])).toContain(world.personIds[0])
      expect(eos.rows.map((row) => row['person_id'])).not.toContain(world.personIds[1])
      expect(eos.rows.every((row) => !Object.hasOwn(row, 'legal_entity_id'))).toBe(true)
    } finally {
      await ownerPool().query('DELETE FROM eos_accrual WHERE id = ANY($1::text[])', [eosIds])
      await world.cleanup()
    }
  })

  it('filters roster variance rows by the caller site department set', async () => {
    const world = await seedReportingWorld()
    try {
      const result = await createFixedReportRegistry().run('roster_variance', {
        period: '2026-08',
      }, sitePayrollAccountant(world))

      expect(result.rows.length).toBeGreaterThan(0)
      expect(result.rows.every((row) => row['department_id'] === world.org.openDepartmentId)).toBe(true)
      expect(result.rows.some((row) => row['department_id'] === world.secondOrg.openDepartmentId)).toBe(false)
    } finally {
      await world.cleanup()
    }
  })
})
