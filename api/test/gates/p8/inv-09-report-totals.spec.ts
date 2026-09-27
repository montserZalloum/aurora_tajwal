import { describe, expect, it } from 'vitest'
import { reportDefinitionSchema, reportRunRowSchema } from '@tajwal/contracts'
import { createFixedReportRegistry, createReportQueryBuilder, createReportRunService, createReportTemplateService } from '../../../src/surfaces/reporting/index.js'
import { reportingContext, seedReportingFixedTemplate, seedReportingWorld } from '../../fixtures/p8/reporting-world.js'
import { ownerPool } from '../../setup.js'

/**
 * Gate `docs/phases/phase-8-reporting-migration/gate.md:15`; spec §§2.1/2.2/2.4
 * (168, 180, 196–214); R-10/A-18 (ratio and non-summable fields fail at save,
 * publish, and run). The authored golden total is SQL SUM(payslip.net) over all
 * matching rows; fixed reports are re-summed in SQL from their full persisted result
 * sets; pages 1 and 3 repeat the same totals and row_count. Owed by P8-T04/T08/T11.
 */

const FIXED_KEYS = [
  'profitability', 'roster_variance', 'special_period_gap', 'exceptions_ledger',
  'ss_coverage_exceptions', 'advances_reconciliation', 'opening_balance_reconciliation',
  'cleaning_report', 'cross_statement_duplicates', 'payroll_version_diff',
  'coverage_commitment', 'hire_date_coverage', 'eos_accrual', 'payslip_statement',
  'audit_timeline', 'monthly_statement',
] as const

async function fixedSourceCount(key: string, legalEntityId: string): Promise<number> {
  const sqlByKey: Record<string, { sql: string; values: unknown[] }> = {
    exceptions_ledger: {
      sql: `SELECT count(*)::int AS n FROM exception_ledger_entry
             WHERE legal_entity_id = $1 AND at >= TIMESTAMPTZ '2026-08-01 00:00:00+00'
               AND at < TIMESTAMPTZ '2026-09-01 00:00:00+00'`, values: [legalEntityId],
    },
    hire_date_coverage: {
      sql: `SELECT count(*)::int AS n FROM person WHERE legal_entity_id = $1 AND status = 'active'`, values: [legalEntityId],
    },
    ss_coverage_exceptions: {
      sql: `SELECT count(*)::int AS n FROM ss_assessment WHERE legal_entity_id = $1 AND year_month = '2026-08'`, values: [legalEntityId],
    },
    cross_statement_duplicates: {
      sql: `SELECT count(*)::int AS n FROM review_queue_item
             WHERE legal_entity_id = $1 AND kind = 'cross_statement_duplicate'`, values: [legalEntityId],
    },
  }
  const source = sqlByKey[key]
  if (!source) throw new Error(`No source-table count query for fixed projection ${key}`)
  const { rows } = await ownerPool().query<{ n: number }>(source.sql, source.values)
  return rows[0]?.n ?? 0
}

describe('P8 INV-09 report totals', () => {
  it('matches SQL sums for every fixed builder report and the authored payslip report', async () => {
    const world = await seedReportingWorld()
    try {
      // INV-09 compares totals with source sums, so every bound value must be readable.
      const ctx = reportingContext(world.actorId, world.org.legalEntityId, undefined, 'visible')
      const fixed = createFixedReportRegistry()
      const runs = createReportRunService()
      await seedReportingFixedTemplate('profitability')
      const registered = new Set(fixed.keys())
      for (const key of FIXED_KEYS) expect(registered.has(key), `${key} is a fixed runner`).toBe(true)
      for (const key of FIXED_KEYS) {
        const output = await fixed.run(key, { period: '2026-08' }, ctx)
        if (['profitability', 'coverage_commitment', 'exceptions_ledger', 'hire_date_coverage', 'payslip_statement'].includes(key)) {
          expect(output.total_row_count, `${key} has source rows`).toBeGreaterThan(0)
          // W2-15: the ledger's delta mixes units across domains, so it sums nothing.
          if (key !== 'exceptions_ledger') expect(Object.keys(output.totals), `${key} has full-set totals`).not.toHaveLength(0)
        }
        for (const total of Object.values(output.totals)) {
          expect(total.row_count, `${key} total row_count is the full filtered set`).toBe(output.total_row_count)
        }

        if (['exceptions_ledger', 'hire_date_coverage', 'ss_coverage_exceptions', 'cross_statement_duplicates'].includes(key)) {
          expect(output.total_row_count, `${key} projection count comes from its source table`)
            .toBe(await fixedSourceCount(key, world.org.legalEntityId))
        }
        const sourceMeasure: Record<string, { field: string; sql: string; values: unknown[] }> = {
          profitability: {
            field: 'margin',
            sql: `SELECT COALESCE(SUM(margin), 0)::text AS value, count(*)::int AS row_count FROM profitability_snapshot
                   WHERE scope_kind = 'site' AND scope_ref = $1 AND period = '2026-08'`,
            values: [world.org.siteId],
          },
          coverage_commitment: {
            field: 'gap_value',
            sql: `SELECT COALESCE(SUM(gap_value), 0)::text AS value, count(*)::int AS row_count FROM coverage_commitment_snapshot
                   WHERE department_id = $1 AND period = '2026-08'`,
            values: [world.org.openDepartmentId],
          },
          // exceptions_ledger: no summed measure (W2-15 — delta mixes units across domains).
          // A-18: the statement is at payslip-LINE grain, so the header net repeats per line and is not
          // summable; the additive measure is line_amount over the current version's lines.
          payslip_statement: {
            field: 'line_amount',
            sql: `SELECT COALESCE(SUM(line_amount), 0)::text AS value, count(*)::int AS row_count
                    FROM rm_fixed_payslip_statement
                   WHERE legal_entity_id = $1 AND period_ref = '2026-08'`,
            values: [world.org.legalEntityId],
          },
        }
        const measure = sourceMeasure[key]
        if (measure) {
          const { rows: sourceValue } = await ownerPool().query<{ value: string; row_count: number }>(measure.sql, measure.values)
          expect(output.totals[measure.field], `${key}.${measure.field} is summed directly from its source table`)
            .toEqual({ value: sourceValue[0]?.value, row_count: sourceValue[0]?.row_count })
        }

        const { run_id: runId } = await runs.enqueue({ key, params: { period: '2026-08' }, exports: [] }, ctx)
        await runs.drainReportRuns()
        const run = reportRunRowSchema.parse(await runs.get(runId, ctx))
        expect(run.status, `${key} completes through the run pipeline`).toBe('succeeded')
        expect(run.totals).toEqual(output.totals)
        const { rows: storedSet } = await ownerPool().query<{ row_count: number }>(
          'SELECT count(*)::int AS row_count FROM report_run_row WHERE run_id = $1', [runId],
        )
        expect(storedSet[0]?.row_count).toBe(output.total_row_count)
      }

      const { rows: sql } = await ownerPool().query<{ value: string; row_count: string }>(
        `SELECT COALESCE(SUM(ps.net), 0)::text AS value, count(*)::text AS row_count
           FROM payslip ps WHERE ps.legal_entity_id = $1 AND ps.period_ref = '2026-08'`,
        [world.org.legalEntityId],
      )
      const definition = reportDefinitionSchema.parse({ columns: ['name', 'net'], totals: ['net'] })
      const builder = createReportQueryBuilder()
      const preview = await builder.preview({ root: 'payslip', definition, params: {} }, ctx)
      expect(preview.total_row_count).toBe(Number(sql[0]?.row_count))
      expect(preview.totals.net).toEqual({ value: sql[0]?.value, row_count: Number(sql[0]?.row_count) })
    } finally {
      await world.cleanup()
    }
  })

  it('keeps page 1 and page 3 totals identical, and changes row_count and totals together when filtered', async () => {
    const world = await seedReportingWorld({ payslipCount: 4 })
    try {
      const { rows: sql } = await ownerPool().query<{ value: string; row_count: string }>(
        `SELECT COALESCE(SUM(net), 0)::text AS value, count(*)::text AS row_count
           FROM payslip WHERE legal_entity_id = $1 AND period_ref = '2026-08'`,
        [world.org.legalEntityId],
      )
      const definition = reportDefinitionSchema.parse({ columns: ['net'], totals: ['net'] })
      // INV-09 compares totals with source sums, so every bound value must be readable.
      const ctx = reportingContext(world.actorId, world.org.legalEntityId, undefined, 'visible')
      const templates = createReportTemplateService()
      const unfilteredTemplate = await templates.create({ name_ar: 'صفحات الرواتب', root: 'payslip', definition }, ctx)
      await templates.publish(unfilteredTemplate.id, ctx)
      const service = createReportRunService()
      const { run_id: runId } = await service.enqueue({ template_id: unfilteredTemplate.id, params: {}, exports: [] }, ctx)
      await service.drainReportRuns()
      const { rows: storedScale } = await ownerPool().query<{ value: string; cell_type: string }>(
        `SELECT data->>'net' AS value, jsonb_typeof(data->'net') AS cell_type
         FROM report_run_row
          WHERE run_id = $1 AND data->>'net' LIKE '1000%'
          ORDER BY seq LIMIT 1`,
        [runId],
      )
      expect(storedScale).toEqual([{ value: '1000.0000', cell_type: 'string' }])
      const { rows: storedPrecision } = await ownerPool().query<{ value: string; cell_type: string }>(
        `SELECT data->>'net' AS value, jsonb_typeof(data->'net') AS cell_type
         FROM report_run_row
          WHERE run_id = $1 AND data->>'net' LIKE '1234567890%'`,
        [runId],
      )
      expect(storedPrecision).toEqual([{ value: '12345678901234.6789', cell_type: 'string' }])
      reportRunRowSchema.parse(await service.get(runId, ctx))
      const page1 = await service.rows(runId, 1, 1, ctx)
      const page3 = await service.rows(runId, 3, 1, ctx)
      expect(page1.total_row_count).toBe(Number(sql[0]?.row_count))
      expect(page3.total_row_count).toBe(page1.total_row_count)
      expect(page1.totals).toEqual(page3.totals)
      expect(page1.totals.net).toEqual({ value: sql[0]?.value, row_count: Number(sql[0]?.row_count) })

      const filtered = reportDefinitionSchema.parse({
        ...definition,
        filters: { field: 'net', op: 'gt', value: '1000' },
      })
      const filteredTemplate = await templates.create({ name_ar: 'صفحات الرواتب المصفّاة', root: 'payslip', definition: filtered }, ctx)
      await templates.publish(filteredTemplate.id, ctx)
      const { run_id: filteredRunId } = await service.enqueue({ template_id: filteredTemplate.id, params: {}, exports: [] }, ctx)
      await service.drainReportRuns()
      reportRunRowSchema.parse(await service.get(filteredRunId, ctx))
      const filteredPage = await service.rows(filteredRunId, 1, 1, ctx)
      const { rows: filteredSql } = await ownerPool().query<{ value: string; row_count: string }>(
        `SELECT COALESCE(SUM(net), 0)::text AS value, count(*)::text AS row_count
           FROM payslip WHERE legal_entity_id = $1 AND period_ref = '2026-08' AND net > '1000'::numeric`,
        [world.org.legalEntityId],
      )
      expect(filteredPage.total_row_count).toBe(Number(filteredSql[0]?.row_count))
      expect(filteredPage.totals.net).toEqual({ value: filteredSql[0]?.value, row_count: Number(filteredSql[0]?.row_count) })
      expect(filteredPage.total_row_count).not.toBe(page1.total_row_count)
      expect(filteredPage.totals.net?.value).not.toBe(page1.totals.net?.value)
    } finally {
      await world.cleanup()
    }
  })

  it('stores instant cells in the same ISO wire shape as preview', async () => {
    const world = await seedReportingWorld()
    try {
      // INV-09 compares totals with source sums, so every bound value must be readable.
      const ctx = reportingContext(world.actorId, world.org.legalEntityId, undefined, 'visible')
      const definition = reportDefinitionSchema.parse({ columns: ['at'], sort: [{ field: 'at', dir: 'asc' }] })
      const templates = createReportTemplateService()
      const template = await templates.create({ name_ar: 'أوقات القيود', root: 'exception_ledger', definition }, ctx)
      await templates.publish(template.id, ctx)
      const builder = createReportQueryBuilder()
      const preview = await builder.preview({ root: 'exception_ledger', definition, params: {} }, ctx)
      expect(preview.rows.length).toBeGreaterThan(0)

      const runs = createReportRunService()
      const { run_id: runId } = await runs.enqueue({ template_id: template.id, params: {}, exports: [] }, ctx)
      await runs.drainReportRuns()
      const { rows: stored } = await ownerPool().query<{ value: string; cell_type: string }>(
        `SELECT data->>'at' AS value, jsonb_typeof(data->'at') AS cell_type
           FROM report_run_row WHERE run_id = $1 ORDER BY seq`,
        [runId],
      )

      expect(stored.map((row) => row.value)).toEqual(preview.rows.map((row) => row.at))
      expect(stored.every((row) => row.cell_type === 'string')).toBe(true)
      expect(stored.every((row) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(row.value))).toBe(true)
    } finally {
      await world.cleanup()
    }
  })

  it('stores grouped int totals as decimal strings matching preview', async () => {
    const world = await seedReportingWorld()
    try {
      // INV-09 compares totals with source sums, so every bound value must be readable.
      const ctx = reportingContext(world.actorId, world.org.legalEntityId, undefined, 'visible')
      const definition = reportDefinitionSchema.parse({
        columns: ['department_id', 'declared_posts'],
        group_by: ['department_id'],
        totals: ['declared_posts'],
        sort: [{ field: 'department_id', dir: 'asc' }],
      })
      const templates = createReportTemplateService()
      const template = await templates.create({ name_ar: 'المناوبات المعلنة', root: 'coverage_commitment', definition }, ctx)
      await templates.publish(template.id, ctx)
      const builder = createReportQueryBuilder()
      const preview = await builder.preview({ root: 'coverage_commitment', definition, params: {} }, ctx)
      expect(preview.rows.length).toBeGreaterThan(0)

      const runs = createReportRunService()
      const { run_id: runId } = await runs.enqueue({ template_id: template.id, params: {}, exports: [] }, ctx)
      await runs.drainReportRuns()
      const { rows: stored } = await ownerPool().query<{ value: string; cell_type: string }>(
        `SELECT data->>'declared_posts' AS value, jsonb_typeof(data->'declared_posts') AS cell_type
           FROM report_run_row WHERE run_id = $1 ORDER BY seq`,
        [runId],
      )
      const completed = await runs.get(runId, ctx)

      expect(stored.map((row) => row.value)).toEqual(preview.rows.map((row) => row.declared_posts))
      expect(stored.every((row) => row.cell_type === 'string')).toBe(true)
      expect(completed.totals?.declared_posts).toEqual(preview.totals.declared_posts)
    } finally {
      await world.cleanup()
    }
  })

  it('rejects a ratio in totals at draft save with FieldNotFilterable / 422', async () => {
    const world = await seedReportingWorld()
    const ctx = reportingContext(world.actorId, world.org.legalEntityId)
    try {
      const definition = reportDefinitionSchema.parse({ columns: ['net', 'overtime_pay_percent'], totals: ['overtime_pay_percent'] })
      await expect(createReportTemplateService().create({ name_ar: 'نسبة إضافي', root: 'payslip', definition }, ctx))
        .rejects.toMatchObject({ code: 'FieldNotFilterable', status: 422 })
    } finally {
      await world.cleanup()
    }
  })

  it('rejects a ratio in totals at publish with FieldNotFilterable / 422', async () => {
    const world = await seedReportingWorld()
    const ctx = reportingContext(world.actorId, world.org.legalEntityId)
    try {
      const templates = createReportTemplateService()
      const draft = await templates.create({ name_ar: 'نسبة إضافي', root: 'payslip', definition: reportDefinitionSchema.parse({ columns: ['net'], totals: ['net'] }) }, ctx)
      const invalid = reportDefinitionSchema.parse({ columns: ['net', 'overtime_pay_percent'], totals: ['overtime_pay_percent'] })
      await ownerPool().query('UPDATE report_template SET definition = $2::jsonb WHERE id = $1', [draft.id, JSON.stringify(invalid)])
      await expect(templates.publish(draft.id, ctx)).rejects.toMatchObject({ code: 'FieldNotFilterable', status: 422 })
    } finally {
      await world.cleanup()
    }
  })

  it('rejects a ratio in totals at run with FieldNotFilterable / 422', async () => {
    const world = await seedReportingWorld()
    const ctx = reportingContext(world.actorId, world.org.legalEntityId)
    try {
      const templates = createReportTemplateService()
      const draft = await templates.create({ name_ar: 'نسبة إضافي', root: 'payslip', definition: reportDefinitionSchema.parse({ columns: ['net'], totals: ['net'] }) }, ctx)
      await templates.publish(draft.id, ctx)
      const invalid = reportDefinitionSchema.parse({ columns: ['net', 'overtime_pay_percent'], totals: ['overtime_pay_percent'] })
      await ownerPool().query('UPDATE report_template SET definition = $2::jsonb WHERE id = $1', [draft.id, JSON.stringify(invalid)])
      await expect(createReportRunService().enqueue({ template_id: draft.id, params: {}, exports: [] }, ctx))
        .rejects.toMatchObject({ code: 'FieldNotFilterable', status: 422 })
    } finally {
      await world.cleanup()
    }
  })
})
