import { describe, expect, it } from 'vitest'
import { DOMAIN_ERROR_CODES } from '@tajwal/contracts'
import { createReportTemplateService } from '../../../src/surfaces/reporting/index.js'
import { reportingContext, seedReportingWorld } from '../../fixtures/p8/reporting-world.js'

/**
 * Gate `docs/phases/phase-8-reporting-migration/gate.md:28` (RP-1 save/publish/fork);
 * spec §2.8 template routes;
 * P8-RULINGS A-12 unique version and one published template per key. Draft PUT succeeds,
 * published PUT returns 409, fork increments version into draft, publish keeps one
 * published version, and retire closes the lifecycle. Owed by P8-T04.
 */

describe('P8 report template lifecycle', () => {
  it('updates drafts, rejects published edits, forks version+1, keeps one published per key, and retires', async () => {
    const world = await seedReportingWorld()
    try {
      const service = createReportTemplateService()
      const ctx = reportingContext(world.actorId, world.org.legalEntityId)
      const first = await service.create({
        name_ar: 'تقرير عمر', root: 'payslip', definition: { columns: ['net'], filters: null, group_by: [], totals: ['net'], sort: [], params: [] },
      }, ctx)
      const updated = await service.update(first.id, {
        name_ar: 'تقرير عمر المحدّث', root: 'payslip', definition: { columns: ['net'], filters: null, group_by: [], totals: ['net'], sort: [], params: [] },
      }, ctx)
      expect(updated.status).toBe('draft')
      await service.publish(first.id, ctx)
      await expect(service.update(first.id, {
        name_ar: 'تعديل منشور', root: 'payslip', definition: { columns: ['net'], filters: null, group_by: [], totals: ['net'], sort: [], params: [] },
      }, ctx)).rejects.toMatchObject({ status: 409 })
      const second = await service.fork(first.id, ctx)
      expect(second).toMatchObject({ version: first.version + 1, status: 'draft' })
      await service.publish(second.id, ctx)
      expect(await service.get(first.id, ctx)).toMatchObject({ superseded_by: second.id })
      const published = (await service.list(ctx)).rows.filter((row) => row.key === first.key && row.status === 'published')
      expect(published).toHaveLength(1)
      await expect(service.publish(first.id, ctx)).rejects.toMatchObject({
        status: 409, code: DOMAIN_ERROR_CODES.ValidationFailed,
      })
      await expect(service.publish(second.id, ctx)).rejects.toMatchObject({
        status: 409, code: DOMAIN_ERROR_CODES.ValidationFailed,
      })
      await service.retire(second.id, { reason: 'استبدال النسخة' }, ctx)
      expect((await service.get(second.id, ctx)).status).toBe('retired')
    } finally {
      await world.cleanup()
    }
  })
})
