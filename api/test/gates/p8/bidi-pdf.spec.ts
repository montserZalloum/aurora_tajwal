import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import pixelmatch from 'pixelmatch'
import { PNG } from 'pngjs'
import { describe, expect, it } from 'vitest'
import { reportRunRowSchema } from '@tajwal/contracts'
import { createPdfExporter, createReportRunService } from '../../../src/surfaces/reporting/index.js'
import { reportingContext, seedReportingFixedTemplate, seedReportingWorld } from '../../fixtures/p8/reporting-world.js'

/**
 * Gate `docs/phases/phase-8-reporting-migration/gate.md:14`; spec §§2.3/7 (193, bidi);
 * P8-RULINGS R-13/A-15 row 14/A-25 requires logical text, day 1 leftmost, only IBM Plex
 * Sans Arabic + JetBrains Mono, and 100-dpi screenshots with threshold 0.1, includeAA=false,
 * ≤0.1% differing pixels. The statement and reconciliation T17 baselines do not exist yet.
 * Owed by P8-T08/P8-T10/P8-T17. Run IDs are blanked in both images; render timestamps use
 * fixed ReportRunRow values.
 */

const HERE = fileURLToPath(new URL('.', import.meta.url))
const BASELINES = resolve(HERE, '../../fixtures/p8/bidi-baselines')
const FIXED_PRINT_TIME = '2026-08-14T09:00:00.000Z'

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

function fontsFromPdf(pdfPath: string): string[] {
  const output = execFileSync('pdffonts', [pdfPath], { encoding: 'utf8' })
  return output.split('\n').slice(2).filter((line) => line.trim().length > 0)
    .map((line) => (line.trim().split(/\s+/)[0] ?? '').replace(/^[A-Z]{6}\+/, ''))
}

type WordBox = { xMin: number; yMin: number; xMax: number; yMax: number; text: string }

const AXIS_LABEL = 'اليوم'

function decodeXml(text: string): string {
  return text
    .replaceAll('&amp;', '&').replaceAll('&lt;', '<').replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"').replaceAll('&apos;', "'")
}

/** W2-23: poppler's `-bbox` word boxes are the gate's logical-text tool, not pdf.js's visual items. */
function parseWordBoxes(xml: string): WordBox[] {
  const words: WordBox[] = []
  const pattern = /<word xMin="([-\d.]+)" yMin="([-\d.]+)" xMax="([-\d.]+)" yMax="([-\d.]+)">([\s\S]*?)<\/word>/g
  for (const match of xml.matchAll(pattern)) {
    words.push({
      xMin: Number(match[1]), yMin: Number(match[2]), xMax: Number(match[3]), yMax: Number(match[4]),
      text: decodeXml(match[5] ?? '').normalize('NFKC').replaceAll(/[\u200e\u200f\u2066-\u2069\u202a-\u202e]/g, '').trim(),
    })
  }
  return words
}

function isAxisLabel(text: string): boolean {
  // Arabic words come out in visual order; a single word reversed equals its logical form.
  return text === AXIS_LABEL || [...text].reverse().join('') === AXIS_LABEL
}

describe('P8 bidi PDF', () => {
  it('requires the statement and reconciliation screenshot baselines owned by P8-T17', () => {
    const baselinePaths = ['statement.png', 'reconciliation.png'].map((name) => join(BASELINES, name))
    expect(baselinePaths.map(existsSync), 'P8-T17 approved statement and reconciliation baselines').toEqual([true, true])
  })

  it('extracts logical text, locates the day axis, embeds approved fonts, and diffs the approved reports', async () => {
    const world = await seedReportingWorld()
    const directory = mkdtempSync(join(tmpdir(), 'p8-bidi-pdf-'))
    let keepDirectory = false
    try {
      await seedReportingFixedTemplate('payslip_statement')
      const ctx = reportingContext(world.actorId, world.org.legalEntityId)
      const runs = createReportRunService()
      const statementId = (await runs.enqueue({ key: 'payslip_statement', params: { period: '2026-08' }, exports: ['pdf'] }, ctx)).run_id
      const reconciliationId = (await runs.enqueue({ key: 'opening_balance_reconciliation', params: { period: '2026-08' }, exports: ['pdf'] }, ctx)).run_id
      const calendarId = (await runs.enqueue({ key: 'roster_variance', params: { period: '2026-08' }, exports: ['pdf'] }, ctx)).run_id
      await runs.drainReportRuns()
      const freezePrintClock = (row: ReturnType<typeof reportRunRowSchema.parse>) => ({
        ...row, queued_at: FIXED_PRINT_TIME, started_at: FIXED_PRINT_TIME, finished_at: FIXED_PRINT_TIME,
      })
      const statement = freezePrintClock(reportRunRowSchema.parse(await runs.get(statementId, ctx)))
      const reconciliation = freezePrintClock(reportRunRowSchema.parse(await runs.get(reconciliationId, ctx)))
      const calendar = freezePrintClock(reportRunRowSchema.parse(await runs.get(calendarId, ctx)))
      const exporter = createPdfExporter()
      const statementBytes = await exporter.export(statement, ctx)
      const reconciliationBytes = await exporter.export(reconciliation, ctx)
      const calendarBytes = await exporter.export(calendar, ctx)

      const statementPdf = await getDocument({ data: new Uint8Array(statementBytes) }).promise
      const statementPage = await statementPdf.getPage(1)
      const statementItems = (await statementPage.getTextContent()).items
        .filter((item) => 'str' in item) as unknown as TextItem[]
      expect(statementItems.length).toBeGreaterThan(0)
      // W2-23: Chromium maps shaped Arabic glyphs to presentation forms and pdf.js returns its
      // items in VISUAL order, so joining items can never read logically. Logical text is what a
      // reader copies out; poppler's layout extraction reconstructs it (and is the gate's toolchain).
      const statementDir = mkdtempSync(join(tmpdir(), 'p8-bidi-text-'))
      const statementPath = join(statementDir, 'statement.pdf')
      writeFileSync(statementPath, statementBytes)
      const statementText = execFileSync('pdftotext', ['-layout', '-enc', 'UTF-8', statementPath, '-'], { encoding: 'utf8' })
        .normalize('NFKC').replaceAll(/[\u200e\u200f\u2066-\u2069\u202a-\u202e]/g, '')
      rmSync(statementDir, { recursive: true, force: true })
      expect(statementText).toContain('عمر السكري')
      expect(statementText).toContain('82308')
      expect(statementText.indexOf('عمر السكري')).toBeLessThan(statementText.indexOf('82308'))

      // W2-23: pdf.js returns Arabic glyph runs in VISUAL order, so the day axis is read from
      // poppler's word boxes — the gate's own toolchain. Digits come out per word; the «اليوم»
      // label is matched in either direction, and only the digits' left-to-right order is asserted.
      const calendarDir = mkdtempSync(join(tmpdir(), 'p8-bidi-calendar-'))
      const calendarPath = join(calendarDir, 'calendar.pdf')
      writeFileSync(calendarPath, calendarBytes)
      const bboxXml = execFileSync('pdftotext', ['-bbox', calendarPath, '-'], { encoding: 'utf8' })
      rmSync(calendarDir, { recursive: true, force: true })
      const words = parseWordBoxes(bboxXml)
      const axis = words.find((word) => isAxisLabel(word.text))
      expect(axis, 'the calendar strip carries an «اليوم» day axis').toBeDefined()
      const axisCenter = (axis!.yMin + axis!.yMax) / 2
      const axisHeight = axis!.yMax - axis!.yMin
      const onAxis = words.filter((word) =>
        Math.abs((word.yMin + word.yMax) / 2 - axisCenter) <= Math.max(axisHeight, word.yMax - word.yMin))
      const day1 = onAxis.find((word) => word.text === '1')
      const day2 = onAxis.find((word) => word.text === '2')
      expect(day1, 'day 1 is on the day-axis line').toBeDefined()
      expect(day2, 'day 2 is on the day-axis line').toBeDefined()
      expect(day1!.xMin, 'PRD §6.0(3): day 1 leftmost, ascending rightwards').toBeLessThan(day2!.xMin)

      const pdfFiles = [
        { name: 'statement.pdf', bytes: statementBytes },
        { name: 'reconciliation.pdf', bytes: reconciliationBytes },
        { name: 'calendar.pdf', bytes: calendarBytes },
      ]
      for (const entry of pdfFiles) {
        const path = join(directory, entry.name)
        writeFileSync(path, entry.bytes)
        const postscriptNames = fontsFromPdf(path)
        const approvedName = /^(IBMPlexSansArabic|JetBrainsMono)(-\w+)?$/
        expect(postscriptNames.every((name) => approvedName.test(name))).toBe(true)
        expect(postscriptNames.some((name) => /^IBMPlexSansArabic(?:-\w+)?$/.test(name))).toBe(true)
        expect(postscriptNames.some((name) => /^JetBrainsMono(?:-\w+)?$/.test(name))).toBe(true)
      }

      const baselineFiles = [
        { name: 'statement.png', bytes: statementBytes, runId: statement.id },
        { name: 'reconciliation.png', bytes: reconciliationBytes, runId: reconciliation.id },
      ]
      const baselinePaths = baselineFiles.map(({ name }) => join(BASELINES, name))
      expect(baselinePaths.map(existsSync), 'P8-T17 approved statement and reconciliation baselines').toEqual([true, true])
      for (const [index, entry] of baselineFiles.entries()) {
        const baseline = baselinePaths[index] as string
        const pdfPath = join(directory, entry.name.replace('.png', '.pdf'))
        const prefix = join(directory, entry.name.replace('.png', ''))
        writeFileSync(pdfPath, entry.bytes)
        execFileSync('pdftoppm', ['-r', '100', '-f', '1', '-singlefile', '-png', pdfPath, prefix])
        const actual = PNG.sync.read(readFileSync(`${prefix}.png`))
        const expected = PNG.sync.read(readFileSync(baseline))
        expect(actual.width).toBe(expected.width)
        expect(actual.height).toBe(expected.height)
        const volatileRunId = await runIdBox(entry.bytes, entry.runId)
        if (volatileRunId) {
          eraseRegion(actual, volatileRunId)
          eraseRegion(expected, volatileRunId)
        }
        const diff = new PNG({ width: actual.width, height: actual.height })
        const diffPixels = pixelmatch(actual.data, expected.data, diff.data, actual.width, actual.height, {
          threshold: 0.1,
          includeAA: false,
        })
        const maximumDifferentPixels = Math.floor(actual.width * actual.height * 0.001)
        const diffPath = `${prefix}.diff.png`
        if (diffPixels > maximumDifferentPixels) {
          keepDirectory = true
          writeFileSync(diffPath, PNG.sync.write(diff))
        }
        expect(diffPixels, `${entry.name}: ${diffPixels}/${actual.width * actual.height} pixels differ; diff=${diffPath}`)
          .toBeLessThanOrEqual(maximumDifferentPixels)
      }
    } finally {
      if (!keepDirectory) rmSync(directory, { recursive: true, force: true })
      await world.cleanup()
    }
  })
})
