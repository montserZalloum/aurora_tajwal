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
 * (169 and preview/run/export routes). PD-620 supersedes R-12's read-audit rule:
 * preview, run rows and export do not write audit events, whatever the root grain.
 */

describe('PD-620 · report reads do not write audit events', () => {
  it('synchronous fixed reports and the legacy exceptions URL write no read audit', async () => {
    const world = await seedReportingWorld()
    const app = await createTestApp()
    try {
      const { agent, userAccountId } = await app.asStaff()
      await agent.get('/api/reports/exceptions-ledger/run').expect(200)
      await agent.get('/api/reports/exceptions-ledger').expect(200)
      const { rows } = await ownerPool().query<{ id: string }>(
        `SELECT id FROM audit_event WHERE actor_id = $1 AND action = 'read' AND entity_type = 'report_run'`,
        [userAccountId],
      )
      expect(rows).toHaveLength(0)
    } finally {
      await app.close()
      await world.cleanup()
    }
  })

  it('preview returns rows without a report_template or person read event', async () => {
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
      expect(auditRows).toHaveLength(0)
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

  it('drained authored run, rows-by-other and export write no read or export audit', async () => {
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
      expect(auditRows.filter((row) => row.action === 'read' || row.action === 'export')).toHaveLength(0)
      expect(world.personIds.length).toBeGreaterThan(1)
    } finally {
      await app.close()
      await world.cleanup()
    }
  })

  it('does not write a report_run read event for profitability', async () => {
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
