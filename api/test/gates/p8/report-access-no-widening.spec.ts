import { describe, expect, it } from 'vitest'
import { createTestApp } from '../../support/app.js'
import { seedReportingAuthoredPayslipTemplate, seedReportingWorld } from '../../fixtures/p8/reporting-world.js'

/**
 * Gate `docs/phases/phase-8-reporting-migration/gate.md:17`; spec §2.1 (166) and §2.8 route list;
 * P8-RULINGS R-14/A-3 requires the root read in addition to report run/definition permissions.
 * Each denial has a positive control with the same request and root permission granted.
 * Owed by P8-T03/P8-T04. A 404 from an unregistered route is an allowed pre-implementation red.
 */

describe('P8 report permissions never widen a root read', () => {
  it('blocks run without payroll.payslip.read and accepts the same request with that root read', async () => {
    const app = await createTestApp()
    const world = await seedReportingWorld()
    try {
      const templateId = await seedReportingAuthoredPayslipTemplate()
      const noRoot = await app.asStaffWith(['reporting.report.run'])
      const denied = await noRoot.agent.post('/api/report-runs').send({
        template_id: templateId, params: {}, exports: [],
      })
      expect(denied.status).toBe(403)

      const withRoot = await app.asStaffWith(['reporting.report.run', 'payroll.payslip.read'])
      const allowed = await withRoot.agent.post('/api/report-runs').send({
        template_id: templateId, params: {}, exports: [],
      })
      expect(allowed.status).toBe(202)
    } finally {
      await app.close()
      await world.cleanup()
    }
  })

  it('blocks preview without payroll.payslip.read and accepts the same preview with that root read', async () => {
    const app = await createTestApp()
    const world = await seedReportingWorld()
    try {
      const noRoot = await app.asStaffWith(['reporting.report_definition.manage', 'reporting.semantic_field.read'])
      const denied = await noRoot.agent.post('/api/report-templates/preview').send({
        root: 'payslip', definition: { columns: ['name', 'net'], totals: [] }, params: {},
      })
      expect(denied.status).toBe(403)

      const withRoot = await app.asStaffWith([
        'reporting.report_definition.manage', 'reporting.semantic_field.read', 'payroll.payslip.read',
      ])
      const allowed = await withRoot.agent.post('/api/report-templates/preview').send({
        root: 'payslip', definition: { columns: ['name', 'net'], totals: [] }, params: {},
      })
      expect(allowed.status).toBe(200)
    } finally {
      await app.close()
      await world.cleanup()
    }
  })
})
