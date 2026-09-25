import { describe, expect, it } from 'vitest'
import {
  reportPreviewResponseSchema, reportRowsPageResponseSchema, reportRunEnqueueResponseSchema,
} from '@tajwal/contracts'
import { drainReportRuns } from '../../../src/surfaces/reporting/index.js'
import { createTestApp } from '../../support/app.js'
import {
  seedReportingAuthoredPayslipTemplate, seedReportingFixedTemplate, seedReportingWorld,
} from '../../fixtures/p8/reporting-world.js'
import { ownerPool } from '../../setup.js'

/**
 * Gate `docs/phases/phase-8-reporting-migration/gate.md:24–25`; spec §§2.1/2.8
 * (169 and preview/run/export routes); P8-RULINGS R-12/A-15. R-12 requires one audit
 * event per request with the exact run/export payloads, no person fan-out, and no
 * run-read event for a profitability root without person_id. Owed by P8-T08/T04.
 * HTTP 404 is an acceptable red while the routes are unregistered (ORCHESTRATION §2.5 A).
 */

describe('P8 report reads are audited once per request', () => {
  it('audits preview once as a report_template read, without one event per person', async () => {
    const world = await seedReportingWorld()
    const app = await createTestApp()
    try {
      const { agent, userAccountId } = await app.asStaff()
      const response = await agent.post('/api/report-templates/preview').send({
        root: 'payslip', definition: { columns: ['name', 'net'], totals: ['net'] }, params: {},
      })
      expect([200, 201]).toContain(response.status)
      const preview = reportPreviewResponseSchema.parse(response.body)
      expect(preview.total_row_count).toBeGreaterThan(1)
      const { rows: auditRows } = await ownerPool().query<{ after: Record<string, unknown> | null }>(
        `SELECT after FROM audit_event
          WHERE actor_id = $1 AND action = 'read' AND entity_type = 'report_template'`, [userAccountId],
      )
      expect(auditRows).toHaveLength(1)
      expect(auditRows[0]?.after).toMatchObject({ row_count: preview.total_row_count, trigger: 'preview' })
      const { rows: fanout } = await ownerPool().query<{ n: string }>(
        `SELECT count(*)::text AS n FROM audit_event
          WHERE actor_id = $1 AND action = 'read' AND entity_type = 'person'`, [userAccountId],
      )
      expect(fanout[0]?.n).toBe('0')
      expect(world.personIds.length).toBeGreaterThan(1)
    } finally {
      await app.close()
      await world.cleanup()
    }
  })

  it('audits a drained authored payslip run, a rows-by-other read, and one export with exact after payloads', async () => {
    const world = await seedReportingWorld()
    const app = await createTestApp()
    try {
      const requester = await app.asStaff()
      const reader = await app.asStaff()
      const templateId = await seedReportingAuthoredPayslipTemplate()
      const runResponse = await requester.agent.post('/api/report-runs').send({
        template_id: templateId, params: {}, exports: ['xlsx'],
      })
      expect([200, 201, 202]).toContain(runResponse.status)
      const { run_id: runId } = reportRunEnqueueResponseSchema.parse(runResponse.body)
      await drainReportRuns()
      const page = await reader.agent.get(`/api/report-runs/${runId}/rows?page=1&size=20`).expect(200)
      reportRowsPageResponseSchema.parse(page.body)
      await requester.agent.get(`/api/report-runs/${runId}/export/xlsx`).expect(200)

      const { rows: auditRows } = await ownerPool().query<{
        action: string; actor_id: string; after: Record<string, unknown> | null
      }>(
        `SELECT action, actor_id, after FROM audit_event
          WHERE entity_type = 'report_run' AND entity_id = $1 ORDER BY action, actor_id`, [runId],
      )
      expect(auditRows).toEqual(expect.arrayContaining([
        { action: 'export', actor_id: requester.userAccountId, after: { format: 'xlsx' } },
        { action: 'read', actor_id: reader.userAccountId, after: expect.any(Object) },
        { action: 'read', actor_id: requester.userAccountId, after: {
          template_key: 'p8_authored_payslip', template_version: 1, row_count: 4,
          trigger: 'manual', schedule_id: null,
        } },
      ]))
      expect(auditRows).toHaveLength(3)
      expect(auditRows.filter((row) => row.actor_id === requester.userAccountId && row.action === 'read')).toHaveLength(1)
      expect(auditRows.filter((row) => row.actor_id === requester.userAccountId && row.action === 'export')).toHaveLength(1)
      expect(auditRows.filter((row) => row.actor_id === reader.userAccountId && row.action === 'read')).toHaveLength(1)
      expect(world.personIds.length).toBeGreaterThan(1)
    } finally {
      await app.close()
      await world.cleanup()
    }
  })

  it('does not write a report_run read event for profitability, whose root exposes no person_id', async () => {
    const world = await seedReportingWorld()
    const app = await createTestApp()
    try {
      const requester = await app.asStaff()
      const templateId = await seedReportingFixedTemplate('profitability')
      const response = await requester.agent.post('/api/report-runs').send({
        template_id: templateId, params: { period: '2026-08' }, exports: [],
      })
      expect([200, 201, 202]).toContain(response.status)
      const { run_id: runId } = reportRunEnqueueResponseSchema.parse(response.body)
      await drainReportRuns()
      const { rows } = await ownerPool().query<{ n: string }>(
        `SELECT count(*)::text AS n FROM audit_event
          WHERE actor_id = $1 AND action = 'read' AND entity_type = 'report_run' AND entity_id = $2`,
        [requester.userAccountId, runId],
      )
      expect(rows[0]?.n).toBe('0')
    } finally {
      await app.close()
      await world.cleanup()
    }
  })
})
