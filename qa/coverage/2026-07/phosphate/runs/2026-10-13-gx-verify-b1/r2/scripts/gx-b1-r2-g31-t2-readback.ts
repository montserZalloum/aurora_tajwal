import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig } from '../../../../../../../../tools/e2e/config.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../../../tools/e2e/auth.js'
import { readDailySheetGridCell } from '../../../../../../../../tools/e2e/actions/t2.js'
import { HarnessError } from '../../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b1r2') throw new HarnessError('CONFIGURATION', 'G-31 T-2 readback requires the guarded R2 QA database.')
const actor = process.env.TAJWAL_E2E_G31_ACTOR?.trim()
if (!actor || !/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(actor)) throw new HarnessError('CONFIGURATION', 'Set TAJWAL_E2E_G31_ACTOR to a verified owning role login.')

const observations = [
  { alias: 'E04', date: '2026-07-16' },
  { alias: 'E05', date: '2026-07-06' },
  { alias: 'E12', date: '2026-07-29' },
  { alias: 'E18', date: '2026-07-05' },
]
const asAmman = (value: string) => {
  const instant = new Date(value)
  return Number.isNaN(instant.valueOf())
    ? value.match(/T(\d{2}:\d{2})/)?.[1] ?? value
    : new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Amman', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(instant)
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
const cells: Array<Record<string, unknown>> = []
try {
  const page = await loginAs(context, actor, config)
  for (const item of observations) {
    const cell = await readDailySheetGridCell(page, {
      date: item.date,
      site: 'الفوسفات — الشيدية',
      department: 'الفوسفات',
      worker: `موظف اختبار ${item.alias}`,
    }, { config, evidence: 'none' })
    assert.ok(cell.segments.every((segment) => segment.origin === 'device' || segment.origin === 'device_repaired'),
      `G-31 sample ${item.alias} ${item.date} should retain the observed punch origin.`)
    cells.push({
      alias: item.alias,
      date: item.date,
      outcome: 'observed',
      recordPresent: cell.recordPresent,
      displayedHours: cell.hours,
      segmentCount: cell.segmentCount,
      segments: cell.segments.map((segment) => {
        const inAt = String(segment.in_at ?? '')
        const outAt = String(segment.out_at ?? '')
        const durationMs = new Date(outAt).valueOf() - new Date(inAt).valueOf()
        return {
          inAmman: asAmman(inAt),
          outAmman: asAmman(outAt),
          inAtUtc: Number.isNaN(new Date(inAt).valueOf()) ? null : new Date(inAt).toISOString(),
          outAtUtc: Number.isNaN(new Date(outAt).valueOf()) ? null : new Date(outAt).toISOString(),
          durationSeconds: Number.isFinite(durationMs) ? durationMs / 1000 : null,
          origin: segment.origin,
        }
      }),
    })
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const output = {
  database: config.expectedDb,
  actorRole: 'authorized-scoped-role',
  action: 't2.readDailySheetGridCell',
  observations: cells,
  interpretation: 'The UI shows punch-derived seconds/origins. The client-side typed-hour explanation remains unresolved under G-31; preserve the source inputs and do not use this readback to select a workbook authority.',
}
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/gx-b1-r2-g31-t2-readback.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS g31-t2-readback ${JSON.stringify({ rows: cells.length, aliases: cells.map((cell) => cell.alias) })}\n`)
