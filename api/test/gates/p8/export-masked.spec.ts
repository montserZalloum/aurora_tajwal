import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ExcelJS from 'exceljs'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { describe, expect, it } from 'vitest'
import { createPdfExporter, createReportRunService, createReportTemplateService, createXlsxExporter } from '../../../src/surfaces/reporting/index.js'
import { createTestApp } from '../../support/app.js'
import { fixtureId, seedUser } from '../../fixtures/p0/index.js'
import { reportingContext, seedReportingWorld } from '../../fixtures/p8/reporting-world.js'
import { ownerPool } from '../../setup.js'

/**
 * Gate `docs/phases/phase-8-reporting-migration/gate.md:17`; spec §2.1 (167) and §2.3 (192–193); P8-RULINGS
 * R-10/R-13/R-18/A-8/A-15 row 17.
 * The source run is visible; recipient rows re-project to «•••», while an export whose
 * recipient visibility is narrower fails ExportVisibilityNarrower / 403 (R-18). A
 * disjoint site scope is a separate scope 403. Owed by P8-T08/P8-T09/P8-T10.
 */

async function createPersonRun(world: Awaited<ReturnType<typeof seedReportingWorld>>) {
  const templates = createReportTemplateService()
  const ctx = reportingContext(world.actorId, world.org.legalEntityId, undefined, 'visible')
  const template = await templates.create({
    name_ar: 'تقرير هوية محدود', root: 'person',
    definition: { columns: ['name', 'national_id', 'hire_date'], filters: null, group_by: [], totals: [], sort: [], params: [] },
  }, ctx)
  await templates.publish(template.id, ctx)
  const runs = createReportRunService()
  const { run_id: runId } = await runs.enqueue({ template_id: template.id, params: {}, exports: ['xlsx', 'pdf'] }, ctx)
  await runs.drainReportRuns()
  return { runs, runId, ctx }
}

describe('P8 report exports keep visibility and current scope', () => {
  it('writes masked national_id as a mask in the Excel export', async () => {
    const world = await seedReportingWorld()
    try {
      const { runs, runId } = await createPersonRun(world)
      const bytes = await createXlsxExporter().export(
        await runs.get(runId, reportingContext(world.actorId, world.org.legalEntityId)),
        reportingContext(world.actorId, world.org.legalEntityId, undefined, 'masked'),
      )
      const workbook = new ExcelJS.Workbook()
      await workbook.xlsx.load(Buffer.from(bytes) as unknown as Parameters<typeof workbook.xlsx.load>[0])
      const values = workbook.worksheets.flatMap((sheet) => sheet.getSheetValues().flat()).map((value) => String(value ?? ''))
      expect(values).toContain('•••')
      expect(values.join('\n')).not.toContain('8800000001')
    } finally {
      await world.cleanup()
    }
  })

  it('writes the masked national_id as text in the PDF export', async () => {
    const world = await seedReportingWorld()
    try {
      const { runs, runId, ctx } = await createPersonRun(world)
      const run = await runs.get(runId, ctx)
      const bytes = await createPdfExporter().export(run, reportingContext(world.actorId, world.org.legalEntityId, undefined, 'masked'))
      const pdf = await getDocument({ data: bytes }).promise
      const page = await pdf.getPage(1)
      const text = (await page.getTextContent()).items
        .filter((item) => 'str' in item).map((item) => (item as { str: string }).str).join(' ')
      expect(text).toContain('•••')
      expect(text).not.toContain('8800000001')
    } finally {
      await world.cleanup()
    }
  })

  it('re-projects rows for a recipient who reads another user’s run', async () => {
    const world = await seedReportingWorld()
    try {
      const recipient = await seedUser({ id: fixtureId('P8RCP', 1) })
      const { runs, runId } = await createPersonRun(world)
      const page = await runs.rows(runId, 1, 50,
        reportingContext(recipient.id, world.org.legalEntityId, undefined, 'masked'))
      expect(page.rows[0]?.national_id).toBe('•••')
      expect(JSON.stringify(page.rows)).not.toContain('8800000001')
      expect(Reflect.get(page.rows[0] ?? {}, '_masked')).toMatchObject({ national_id: true })
    } finally {
      await world.cleanup()
    }
  })

  it('rejects visible stored export for a masked recipient with ExportVisibilityNarrower / 403', async () => {
    const world = await seedReportingWorld()
    try {
      const { runs, runId } = await createPersonRun(world)
      const run = await runs.get(runId, reportingContext(world.actorId, world.org.legalEntityId, undefined, 'visible'))
      await expect(createPdfExporter().export(
        run,
        reportingContext(fixtureId('P8MASKED', 1), world.org.legalEntityId, undefined, 'masked'),
      )).rejects.toMatchObject({ code: 'ExportVisibilityNarrower', status: 403 })
    } finally {
      await world.cleanup()
    }
  })

  it('prints the run id in a default PDF export and blanks it only for the baseline (A-25 is test-only)', async () => {
    const world = await seedReportingWorld()
    let kept: string | undefined
    try {
      const { runs, runId, ctx } = await createPersonRun(world)
      const run = await runs.get(runId, ctx)
      const directory = mkdtempSync(join(tmpdir(), 'p8-export-volatile-'))
      kept = directory
      const textOf = async (bytes: Uint8Array, name: string): Promise<string> => {
        const path = join(directory, name)
        writeFileSync(path, bytes)
        return execFileSync('pdftotext', ['-layout', '-enc', 'UTF-8', path, '-'], { encoding: 'utf8' })
      }
      const production = await textOf(await createPdfExporter().export(run, ctx), 'production.pdf')
      const baseline = await textOf(await createPdfExporter({ blankVolatile: true }).export(run, ctx), 'baseline.pdf')
      expect(production, 'a production PDF carries the run id').toContain(run.id)
      expect(baseline, 'only the rasterised baseline blanks the volatile band').not.toContain(run.id)
    } finally {
      if (kept) rmSync(kept, { recursive: true, force: true })
      await world.cleanup()
    }
  })

  it('rejects the HTTP export route for another user whose national_id visibility is masked', async () => {
    const world = await seedReportingWorld()
    const app = await createTestApp()
    try {
      const { runId } = await createPersonRun(world)
      const recipient = await app.asStaffWith(['reporting.report.run', 'identity.person.read'])
      const { rows: roles } = await ownerPool().query<{ role_id: string }>(
        'SELECT role_id FROM user_role WHERE user_account_id = $1 AND withdrawn_at IS NULL', [recipient.userAccountId],
      )
      await ownerPool().query(
        `INSERT INTO field_visibility (role_id, entity, field, visibility)
         VALUES ($1, 'person', 'national_id', 'masked')
         ON CONFLICT (role_id, entity, field) DO UPDATE SET visibility = EXCLUDED.visibility`,
        [roles[0]?.role_id],
      )
      const response = await recipient.agent.get(`/api/report-runs/${runId}/export/xlsx`)
      expect([403, 404]).toContain(response.status)
      if (response.status === 403) expect(response.body).toMatchObject({ code: 'ExportVisibilityNarrower' })
    } finally {
      await app.close()
      await world.cleanup()
    }
  })

  it('returns a scope 403 for a different user whose site cannot cover the run scope', async () => {
    const world = await seedReportingWorld()
    try {
      const { runs, runId } = await createPersonRun(world)
      const run = await runs.get(runId, reportingContext(world.actorId, world.org.legalEntityId, undefined, 'visible'))
      const otherSiteUser = await seedUser({ id: fixtureId('P8NARROW', 1) })
      await expect(createPdfExporter().export(
        run,
        reportingContext(otherSiteUser.id, world.org.legalEntityId, [{ kind: 'site', ref: world.secondOrg.siteId }], 'visible'),
      )).rejects.toMatchObject({ status: 403 })
    } finally {
      await world.cleanup()
    }
  })
})
