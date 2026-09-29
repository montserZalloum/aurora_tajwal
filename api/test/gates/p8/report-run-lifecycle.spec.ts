import { describe, expect, it } from 'vitest'
import { EventsController } from '../../../src/platform/sse.js'
import { drainReportRuns, createReportRunService, sweepReportSchedules } from '../../../src/surfaces/reporting/index.js'
import { reportRunProgressEventSchema, reportRunRowSchema } from '@tajwal/contracts'
import { reportingContext, seedReportingAuthoredPayslipTemplate, seedReportingWorld } from '../../fixtures/p8/reporting-world.js'
import { ownerPool } from '../../setup.js'

/**
 * Gate `docs/phases/phase-8-reporting-migration/gate.md:25`; spec §§2.1/2.3 (166, 186–187);
 * P8-RULINGS R-2 (`REPORT_RUN_STALE_MINUTES = 30`) and A-15 row 25.
 * The run moves queued → running → succeeded after drain; scope_snapshot is retained,
 * progress recipients are the requester, stale running work is swept, and page totals
 * repeat. Owed by P8-T08.
 */

describe('P8 report run lifecycle', () => {
  it('drains queued work, scopes progress to requester, recovers stale running work, and repeats totals on pages', async () => {
    const world = await seedReportingWorld()
    const ctx = reportingContext(world.actorId, world.org.legalEntityId)
    const events: unknown[] = []
    const stream = new EventsController().stream({
      scopeContext: { principal: { userAccountId: world.actorId } },
    } as never)
    const subscription = stream.subscribe((event) => events.push((event as { data: unknown }).data))
    try {
      const templateId = await seedReportingAuthoredPayslipTemplate()
      const service = createReportRunService()
      const { run_id: runId } = await service.enqueue({ template_id: templateId, params: {}, exports: [] }, ctx)
      expect(reportRunRowSchema.parse(await service.get(runId, ctx)).status).toBe('queued')
      await drainReportRuns()
      const complete = reportRunRowSchema.parse(await service.get(runId, ctx))
      expect(complete.status).toBe('succeeded')
      expect(complete.scope_snapshot).toEqual(ctx)
      const progress = events
        .filter((event) => (event as { kind?: unknown }).kind === 'report_run_progress')
        .map((event) => reportRunProgressEventSchema.parse(event))
      expect(progress.length).toBeGreaterThan(0)
      expect(progress.every((event) => event.run_id === runId && event.recipient_user_id === world.actorId)).toBe(true)
      expect(progress.map((event) => event.status)).toContain('running')
      expect(progress.map((event) => event.status)).toContain('succeeded')
      const firstPage = await service.rows(runId, 1, 1, ctx)
      const thirdPage = await service.rows(runId, 3, 1, ctx)
      expect(firstPage.rows).toHaveLength(1)
      expect(thirdPage.rows).toHaveLength(1)
      expect(firstPage.totals).toEqual(thirdPage.totals)
      expect(firstPage.total_row_count).toBe(thirdPage.total_row_count)

      // Arrange earlier running outcomes through the API seam; no report_run is fixture-inserted.
      const staleRun = await service.enqueue({ template_id: templateId, params: {}, exports: [] }, ctx)
      const recentRun = await service.enqueue({ template_id: templateId, params: {}, exports: [] }, ctx)
      await ownerPool().query(
        `UPDATE report_run SET status = 'running', started_at = now() - interval '31 minutes', finished_at = NULL WHERE id = $1`,
        [staleRun.run_id],
      )
      await ownerPool().query(
        `UPDATE report_run SET status = 'running', started_at = now() - interval '29 minutes', finished_at = NULL WHERE id = $1`,
        [recentRun.run_id],
      )
      await sweepReportSchedules(new Date())
      await drainReportRuns()
      expect((await service.get(staleRun.run_id, ctx)).status).toBe('succeeded')
      expect((await service.get(recentRun.run_id, ctx)).status).toBe('running')
    } finally {
      subscription.unsubscribe()
      await world.cleanup()
    }
  })
})
