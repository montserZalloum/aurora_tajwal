import { describe, expect, it } from 'vitest'
import { reportDefinitionSchema } from '@tajwal/contracts'
import { createReportQueryBuilder, createReportRunService, createReportTemplateService, createSemanticRegistry } from '../../../src/surfaces/reporting/index.js'
import { reportingContext, seedReportingWorld } from '../../fixtures/p8/reporting-world.js'

/**
 * Gate `docs/phases/phase-8-reporting-migration/gate.md:17`; spec §2.1 (165–169);
 * P8-RULINGS R-10 and A-15 row 17 (hidden absent / 422 at save, publish, preview /
 * dropped at run), A-17 (seed-only fields). Golden mask «•••» and preserved row_count
 * are the amended R-10 contract. Owed by P8-T03/P8-T04.
 */

describe('P8 semantic visibility', () => {
  it('omits hidden national_id from the fields returned for the person root', async () => {
    const world = await seedReportingWorld()
    try {
      const fields = await createSemanticRegistry().list(
        reportingContext(world.actorId, world.org.legalEntityId, undefined, 'hidden'),
        'person',
      )
      expect(fields.rows.map((field) => field.key)).toContain('name')
      expect(fields.rows.map((field) => field.key)).not.toContain('national_id')
      // W3-4: a masked field is still returned, marked, so RP-1 can refuse it in
      // filters/group/sort/totals while keeping it selectable as a column.
      const masked = await createSemanticRegistry().list(
        reportingContext(world.actorId, world.org.legalEntityId, undefined, 'masked'),
        'person',
      )
      expect(masked.rows.find((field) => field.key === 'national_id')?.visibility).toBe('masked')
      expect(masked.rows.find((field) => field.key === 'name')?.visibility).toBe('visible')
      const visible = await createSemanticRegistry().list(
        reportingContext(world.actorId, world.org.legalEntityId, undefined, 'visible'), 'person',
      )
      expect(visible.rows.map((field) => field.key)).toContain('national_id')
      expect(visible.rows.find((field) => field.key === 'national_id')?.visibility).toBe('visible')
    } finally {
      await world.cleanup()
    }
  })

  it('projects masked national_id as the mask in preview and totals while keeping row_count', async () => {
    const world = await seedReportingWorld()
    try {
      const definition = reportDefinitionSchema.parse({
        columns: ['name', 'national_id'],
        totals: [],
      })
      const preview = await createReportQueryBuilder().preview(
        { root: 'person', definition, params: {} },
        reportingContext(world.actorId, world.org.legalEntityId, undefined, 'masked'),
      )
      expect(preview.rows[0]).toMatchObject({ national_id: '•••', _masked: { national_id: true } })

      const moneyPreview = await createReportQueryBuilder().preview({
        root: 'person',
        definition: reportDefinitionSchema.parse({ columns: ['ss_registered_wage'], totals: ['ss_registered_wage'] }),
        params: {},
      }, reportingContext(world.actorId, world.org.legalEntityId, undefined, 'masked'))
      expect(moneyPreview.totals.ss_registered_wage).toEqual({ value: '•••', row_count: moneyPreview.total_row_count })
      expect(moneyPreview.total_row_count).toBeGreaterThan(0)
    } finally {
      await world.cleanup()
    }
  })

  it('rejects a hidden field at draft save with FieldNotFilterable / 422', async () => {
    const world = await seedReportingWorld()
    try {
      const definition = reportDefinitionSchema.parse({ columns: ['national_id'] })
      await expect(createReportTemplateService().create(
        { name_ar: 'تقرير مخفي', root: 'person', definition },
        reportingContext(world.actorId, world.org.legalEntityId, undefined, 'hidden'),
      )).rejects.toMatchObject({ code: 'FieldNotFilterable', status: 422 })
    } finally {
      await world.cleanup()
    }
  })

  it('rejects masked fields used in filter, group_by, or sort with FieldNotFilterable / 422', async () => {
    const world = await seedReportingWorld()
    try {
      const builder = createReportQueryBuilder()
      for (const [root, field] of [['person', 'ss_registered_wage'], ['person', 'national_id']] as const) {
        const ctx = reportingContext(world.actorId, world.org.legalEntityId, undefined, field === 'national_id' ? 'hidden' : 'masked')
        for (const definition of [
          { columns: [field], filters: { field, op: 'eq', value: root === 'person' && field === 'national_id' ? '8800000001' : '1000.0000' } },
          { columns: [field], group_by: [field] },
          { columns: [field], sort: [{ field, dir: 'asc' }] },
          // R-10: a HIDDEN field in totals is 422; a MASKED one is a masked total (asserted above), not a refusal.
          ...(field === 'national_id' ? [{ columns: ['name'], totals: [field] }] : []),
        ]) {
          await expect(builder.preview(
            { root, definition: reportDefinitionSchema.parse(definition), params: {} },
            ctx,
          )).rejects.toMatchObject({ code: 'FieldNotFilterable', status: 422 })
        }
      }
    } finally {
      await world.cleanup()
    }
  })

  it('rejects a hidden field at publish and preview, and removes it from run rows', async () => {
    const world = await seedReportingWorld()
    const ctx = reportingContext(world.actorId, world.org.legalEntityId, undefined, 'hidden')
    try {
      const templates = createReportTemplateService()
      const template = await templates.create(
        { name_ar: 'تقرير مخفي', root: 'person', definition: reportDefinitionSchema.parse({ columns: ['national_id'] }) },
        reportingContext(world.actorId, world.org.legalEntityId, undefined, 'visible'),
      )
      await expect(templates.publish(template.id, ctx)).rejects.toMatchObject({ code: 'FieldNotFilterable', status: 422 })
      await expect(createReportQueryBuilder().preview(
        { root: 'person', definition: reportDefinitionSchema.parse({ columns: ['national_id'] }), params: {} }, ctx,
      )).rejects.toMatchObject({ code: 'FieldNotFilterable', status: 422 })

      // The template and run are valid for a visible user. A hidden recipient reading that
      // run must see the field dropped from the stored projection.
      const visible = reportingContext(world.actorId, world.org.legalEntityId, undefined, 'visible')
      await templates.publish(template.id, visible)
      const runs = createReportRunService()
      const { run_id: runId } = await runs.enqueue({ template_id: template.id, params: {}, exports: [] }, visible)
      await runs.drainReportRuns()
      const page = await runs.rows(runId, 1, 20, ctx)
      expect(page.rows.length).toBeGreaterThan(0)
      expect(page.rows.every((row) => !Object.hasOwn(row, 'national_id'))).toBe(true)
    } finally {
      await world.cleanup()
    }
  })

  it('drops a hidden field from a successful run executed by a hidden-visibility user', async () => {
    const world = await seedReportingWorld()
    const visible = reportingContext(world.actorId, world.org.legalEntityId, undefined, 'visible')
    const hidden = reportingContext(world.actorId, world.org.legalEntityId, undefined, 'hidden')
    try {
      const templates = createReportTemplateService()
      const template = await templates.create({
        name_ar: 'تقرير هوية منشور', root: 'person',
        definition: reportDefinitionSchema.parse({ columns: ['name', 'national_id'] }),
      }, visible)
      await templates.publish(template.id, visible)
      const runs = createReportRunService()
      const { run_id: runId } = await runs.enqueue({ template_id: template.id, params: {}, exports: [] }, hidden)
      await runs.drainReportRuns()
      expect((await runs.get(runId, hidden)).status).toBe('succeeded')
      const page = await runs.rows(runId, 1, 20, hidden)
      expect(page.rows.length).toBeGreaterThan(0)
      expect(page.rows.every((row) => !Object.hasOwn(row, 'national_id'))).toBe(true)
    } finally {
      await world.cleanup()
    }
  })
})
