import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readDailySheetGridCell } from '../../../../../../../tools/e2e/actions/t2.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b1') throw new Error('G-31 T-2 readback requires the guarded QB1 clone.')
const cases = [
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
const context = await createContext(browser, { config, userId: 'U-140' })
const observations: Array<Record<string, unknown>> = []
try {
  const page = await loginAs(context, 'U-140', config)
  for (const item of cases) {
    try {
      const cell = await readDailySheetGridCell(page, {
        date: item.date,
        site: 'الفوسفات — الشيدية',
        department: 'الفوسفات',
        worker: `موظف اختبار ${item.alias}`,
      }, { config, evidence: 'none' })
      observations.push({
        alias: item.alias,
        date: item.date,
        outcome: 'observed',
        recordPresent: cell.recordPresent,
        hours: cell.hours,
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
    } catch (error) {
      const errorClass = error instanceof HarnessError
        ? `harness:${error.kind}`
        : error instanceof ProductError
          ? `product:${error.kind}`
          : error instanceof Error
            ? `error:${error.name}`
            : 'unknown'
      observations.push({ alias: item.alias, date: item.date, outcome: 'unavailable', class: errorClass })
    }
  }

  // Mask the globally rendered employee labels and numbers before retaining this crop.
  await page.addStyleTag({ content: `
    [data-testid="t2-readiness-blocker"] > div:first-child,
    [data-testid="t2-row"] > td:nth-child(2),
    [data-testid="t2-row"] > td:nth-child(3) {
      color: transparent !important;
      text-shadow: none !important;
      background: #111827 !important;
    }
    [data-testid="t2-row"] > td:nth-child(2) *,
    [data-testid="t2-row"] > td:nth-child(3) * { visibility: hidden !important; }
  ` })
  await page.screenshot({
    path: path.join(config.runDir, 'screenshots/gx-b1-g31-t2-readiness-masked.png'),
    clip: { x: 0, y: 65, width: 1190, height: 760 },
    animations: 'disabled',
  })
} finally {
  await closeContext(context)
  await browser.close()
}

const output = {
  database: config.expectedDb,
  actor: 'U-140 / project manager',
  action: 't2.readDailySheetGridCell',
  observations,
  interpretation: 'Read-only T-2 UI-backed cell observations. Preserve the visible punch-derived exact seconds and typed-source differences under PD-697; G-31 remains CLIENT-INPUT pending source evidence. This sample does not alter attendance inputs.',
  screenshot: 'screenshots/gx-b1-g31-t2-readiness-masked.png',
}
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/gx-b1-g31-t2-readback.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(output)}\n`)
