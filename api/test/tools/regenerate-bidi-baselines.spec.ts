import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { PNG } from 'pngjs'
import { describe, it } from 'vitest'
import { reportRunRowSchema } from '@tajwal/contracts'
import { createPdfExporter, createReportRunService } from '../../src/surfaces/reporting/index.js'
import { reportingContext, seedReportingFixedTemplate, seedReportingWorld } from '../fixtures/p8/reporting-world.js'

/**
 * P8-T17 — the ONE-OFF regeneration command for the approved bidi baselines.
 *
 * It is disabled by default so a normal `pnpm test` runs nothing; it is not a gate.
 * Run it explicitly (from the api workspace, with the lane's TEST_DATABASE_URL):
 *
 *   P8_REGEN_BIDI_BASELINES=1 pnpm -C api exec vitest run test/tools/regenerate-bidi-baselines.spec.ts
 *
 * It re-RENDERS through exactly the path `test/gates/p8/bidi-pdf.spec.ts` diffs against:
 * `seedReportingWorld` → `createReportRunService().enqueue/drainReportRuns()` →
 * `createPdfExporter().export()` → `pdftoppm -r 100 -f 1 -singlefile -png`, with A-25's
 * fixed print clock (`FIXED_PRINT_TIME`). The exporter blanks the `[data-volatile]` band
 * (run id + generation time) before rendering, so the layout carries no volatile cell and
 * two consecutive runs — on two different clocks — are byte-identical. `calendar.png` is
 * NOT written because the spec does not diff it (it reads the calendar PDF as text through
 * poppler, line 141-157).
 */

const HERE = fileURLToPath(new URL('.', import.meta.url))
const BASELINES = resolve(HERE, '../fixtures/p8/bidi-baselines')
const FIXED_PRINT_TIME = '2026-08-14T09:00:00.000Z'
const ENABLED = process.env.P8_REGEN_BIDI_BASELINES === '1'

type TextItem = { str: string; transform: number[]; width: number; height: number }

function eraseRegion(image: PNG, box: { x: number; y: number; width: number; height: number }): void {
  const left = Math.max(0, Math.floor(box.x))
  const top = Math.max(0, Math.floor(box.y))
  const right = Math.min(image.width, Math.ceil(box.x + box.width))
  const bottom = Math.min(image.height, Math.ceil(box.y + box.height))
  for (let y = top; y < bottom; y += 1) {
    for (let x = left; x < right; x += 1) {
      const offset = (y * image.width + x) * 4
      image.data[offset] = 255
      image.data[offset + 1] = 255
      image.data[offset + 2] = 255
      image.data[offset + 3] = 255
    }
  }
}

/** Same box the gate spec erases: the first text item containing the run id, at 100 dpi. */
async function runIdBox(pdfBytes: Uint8Array, runId: string): Promise<{ x: number; y: number; width: number; height: number } | undefined> {
  const document = await getDocument({ data: new Uint8Array(pdfBytes) }).promise
  const page = await document.getPage(1)
  const viewport = page.getViewport({ scale: 100 / 72 })
  const items = (await page.getTextContent()).items.filter((item) => 'str' in item) as unknown as TextItem[]
  const item = items.find((entry) => entry.str.includes(runId))
  if (!item) return undefined
  const [x, y] = viewport.convertToViewportPoint(item.transform[4] ?? 0, item.transform[5] ?? 0)
  const scale = 100 / 72
  return { x: x - 4, y: y - item.height * scale - 4, width: item.width * scale + 8, height: item.height * scale + 8 }
}

/** Rasterise page 1 with the gate's own tool, at its resolution. */
async function rasterise(pdfBytes: Uint8Array, directory: string, name: string): Promise<PNG> {
  const pdfPath = join(directory, `${name}.pdf`)
  const prefix = join(directory, name)
  writeFileSync(pdfPath, pdfBytes)
  execFileSync('pdftoppm', ['-r', '100', '-f', '1', '-singlefile', '-png', pdfPath, prefix])
  return PNG.sync.read(readFileSync(`${prefix}.png`))
}

describe.skipIf(!ENABLED)('P8 bidi baseline regeneration (one-off)', () => {
  it('rewrites statement.png and reconciliation.png deterministically', async () => {
    mkdirSync(BASELINES, { recursive: true })
    const world = await seedReportingWorld()
    const directory = mkdtempSync(join(tmpdir(), 'p8-bidi-regen-'))
    try {
      // One call seeds the whole fixed catalog (both keys below) and the seed users.
      await seedReportingFixedTemplate('payslip_statement')
      // Same run context the gate uses: visibility shows money, and the reconciliation report
      // reads the fixture's real synthetic opening-balance batch (A-25).
      const ctx = reportingContext(world.actorId, world.org.legalEntityId, undefined, 'visible')
      const runs = createReportRunService()
      const statementId = (await runs.enqueue({ key: 'payslip_statement', params: { period: '2026-08' }, exports: ['pdf'] }, ctx)).run_id
      const reconciliationId = (await runs.enqueue({
        key: 'opening_balance_reconciliation',
        params: { period: '2026-08', batch_id: world.openingBatchId },
        exports: ['pdf'],
      }, ctx)).run_id
      await runs.drainReportRuns()
      const freezePrintClock = (row: ReturnType<typeof reportRunRowSchema.parse>) => ({
        ...row, queued_at: FIXED_PRINT_TIME, started_at: FIXED_PRINT_TIME, finished_at: FIXED_PRINT_TIME,
      })
      const statement = freezePrintClock(reportRunRowSchema.parse(await runs.get(statementId, ctx)))
      const reconciliation = freezePrintClock(reportRunRowSchema.parse(await runs.get(reconciliationId, ctx)))
      const exporter = createPdfExporter({ blankVolatile: true })

      for (const entry of [
        { name: 'statement', bytes: await exporter.export(statement, ctx), runId: statement.id },
        { name: 'reconciliation', bytes: await exporter.export(reconciliation, ctx), runId: reconciliation.id },
      ]) {
        const image = await rasterise(entry.bytes, directory, entry.name)
        // A-25: the exporter blanks the `[data-volatile]` band (run id + generation time), so no
        // volatile cell remains to erase. The box is a no-op safety net if that ever regresses.
        const box = await runIdBox(entry.bytes, entry.runId)
        if (box) eraseRegion(image, box)
        writeFileSync(join(BASELINES, `${entry.name}.png`), PNG.sync.write(image))
      }
    } finally {
      rmSync(directory, { recursive: true, force: true })
      await world.cleanup()
    }
  })
})
