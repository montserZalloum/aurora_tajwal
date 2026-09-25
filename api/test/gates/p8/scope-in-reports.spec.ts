import { describe, expect, it } from 'vitest'
import { reportDefinitionSchema } from '@tajwal/contracts'
import { createReportQueryBuilder, createReportRunService } from '../../../src/surfaces/reporting/index.js'
import { buildScopeContextForUser } from '../../../src/kernel/iam/index.js'
import { reportingContext, seedReportingAuthoredPayslipTemplate, seedReportingWorld, setReportingSiteScope } from '../../fixtures/p8/reporting-world.js'
import { createTestApp } from '../../support/app.js'
import { ownerPool } from '../../setup.js'

/**
 * Gate `docs/phases/phase-8-reporting-migration/gate.md:17`; spec §2.1 (165–166);
 * ORCHESTRATION §2.5 A (tenancy probe);
 * P8-RULINGS R-10 and R-18. The report scope is the user's site scope; full-set totals
 * must equal SQL SUM for that site only, and current-scope reads cannot widen the run.
 * Owed by P8-T03/P8-T04/P8-T08.
 */

describe('P8 scope is applied to report rows and totals', () => {
  it('limits a site-scoped asStaffWith user and its totals to SQL rows at that site', async () => {
    const world = await seedReportingWorld({ payslipCount: 4 })
    const app = await createTestApp()
    try {
      const { userAccountId } = await app.asStaffWith([
        'reporting.report.run',
        'reporting.semantic_field.read',
        'payroll.payslip.read',
      ])
      await setReportingSiteScope(userAccountId, world.org.siteId)
      const { rows: sqlRows } = await ownerPool().query<{ total: string; count: string }>(
        `SELECT COALESCE(SUM(ps.net), 0)::text AS total, count(*)::text AS count
           FROM payslip ps JOIN employment_contract ec ON ec.id = ps.employment_contract_id
          WHERE ec.site_id = $1 AND ps.legal_entity_id = $2`,
        [world.org.siteId, world.org.legalEntityId],
      )
      const { rows: siteRows } = await ownerPool().query<{ name_ar: string }>(
        'SELECT name_ar FROM site WHERE id = $1', [world.org.siteId],
      )
      const ctx = await buildScopeContextForUser(userAccountId, '2026-09-25')
      const result = await createReportQueryBuilder().preview(
        { root: 'payslip', definition: reportDefinitionSchema.parse({ columns: ['name', 'net', 'site'], totals: ['net'] }), params: {} },
        ctx,
      )
      expect(result.total_row_count).toBe(Number(sqlRows[0]?.count))
      expect(result.totals.net).toEqual({ value: sqlRows[0]?.total, row_count: Number(sqlRows[0]?.count) })
      expect(result.rows.length).toBeGreaterThan(0)
      expect(result.rows.every((row) => row.site === siteRows[0]?.name_ar)).toBe(true)
    } finally {
      await app.close()
      await world.cleanup()
    }
  })

  it('keeps a report inside the caller’s legal entity when another entity has a matching person', async () => {
    const world = await seedReportingWorld()
    try {
      const { rows: sql } = await ownerPool().query<{ n: string }>(
        `SELECT count(*)::text AS n FROM person WHERE legal_entity_id = $1`, [world.org.legalEntityId],
      )
      const result = await createReportQueryBuilder().preview({
        root: 'person',
        definition: reportDefinitionSchema.parse({ columns: ['name', 'hire_date'] }),
        params: {},
      }, reportingContext(world.actorId, world.org.legalEntityId))
      expect(result.total_row_count).toBe(Number(sql[0]?.n))
      expect(result.rows.map((row) => row.name)).not.toContain('موظف من الكيان الثاني')
      expect(result.total_row_count).not.toBeGreaterThan(Number(sql[0]?.n))
    } finally {
      await world.cleanup()
    }
  })

  it('rehydrates a site snapshot, permits callers who cover it, and rejects a disjoint site scope', async () => {
    const world = await seedReportingWorld()
    const app = await createTestApp()
    try {
      const templateId = await seedReportingAuthoredPayslipTemplate()
      const service = createReportRunService()
      const grants = ['reporting.report.run', 'payroll.payslip.read']
      const requester = await app.asStaffWith(grants)
      await setReportingSiteScope(requester.userAccountId, world.org.siteId)
      const requesterContext = await buildScopeContextForUser(requester.userAccountId, '2026-09-25')
      const { rows: sqlRows } = await ownerPool().query<{ total: string; count: string }>(
        `SELECT COALESCE(SUM(ps.net), 0)::text AS total, count(*)::text AS count
           FROM payslip ps JOIN employment_contract ec ON ec.id = ps.employment_contract_id
          WHERE ec.site_id = $1 AND ps.legal_entity_id = $2`,
        [world.org.siteId, world.org.legalEntityId],
      )
      const { rows: otherSiteRows } = await ownerPool().query<{ n: string }>(
        `SELECT count(*)::text AS n FROM payslip ps JOIN employment_contract ec ON ec.id = ps.employment_contract_id
          WHERE ec.site_id = $1`, [world.secondOrg.siteId],
      )
      expect(Number(otherSiteRows[0]?.n)).toBeGreaterThan(0)
      const { run_id: runId } = await service.enqueue({ template_id: templateId, params: {}, exports: [] }, requesterContext)
      await service.drainReportRuns()
      const run = await service.get(runId, requesterContext)
      expect(run.scope_snapshot).toEqual(requesterContext)
      expect(run.row_count).toBe(Number(sqlRows[0]?.count))
      expect(run.totals?.net).toEqual({ value: sqlRows[0]?.total, row_count: Number(sqlRows[0]?.count) })

      await ownerPool().query(
        `UPDATE data_scope SET scope_kind = 'legal_entity', scope_ref = $2 WHERE user_account_id = $1`,
        [requester.userAccountId, world.org.legalEntityId],
      )
      const widerContext = await buildScopeContextForUser(requester.userAccountId, '2026-09-25')
      const widerPage = await service.rows(runId, 1, 50, widerContext)
      expect(widerPage.total_row_count).toBe(Number(sqlRows[0]?.count))

      const disjoint = await app.asStaffWith(grants)
      await setReportingSiteScope(disjoint.userAccountId, world.secondOrg.siteId)
      const disjointContext = await buildScopeContextForUser(disjoint.userAccountId, '2026-09-25')
      try {
        await service.rows(runId, 1, 50, disjointContext)
        expect.fail('a caller scoped only to the other site must receive 403')
      } catch (error) {
        expect(error).toMatchObject({ status: 403 })
        expect((error as { code?: string }).code).not.toBe('ExportVisibilityNarrower')
      }
    } finally {
      await app.close()
      await world.cleanup()
    }
  })
})
