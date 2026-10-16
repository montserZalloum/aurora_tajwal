import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t6 } from '../../../../../../tools/e2e/actions/index.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'

const config = loadConfig(); assertGuardedDatabase(config)
const mode = config.expectedDb.endsWith('_control') ? 'control' : config.expectedDb.endsWith('_amended') ? 'amended' : null
if (!mode || !config.expectedDb.startsWith('tajwal_qa_gfva_d1_g60_phosphate_imported_')) throw new HarnessError('CONFIGURATION', 'T-6 probe requires a Phosphate pair clone.')
const browser = await launchBrowser(config)
const inspections: Array<Record<string, unknown>> = []
try {
  const context = await createContext(browser, { config, userId: 'U-140' })
  try {
    const page = await loginAs(context, 'U-140', config)
    for (const date of ['2026-07-26', '2026-07-27']) {
      const result = await t6.readPunchesForPersonDay(page, { alias: '90000', date }, { config })
      const pairs = result.pairs as Array<{ crosses_midnight?: boolean; duration_seconds?: number; entry_date?: string }>
      inspections.push({ date, keptPunchCount: (result.rows as unknown[]).length, pairCount: pairs.length,
        crossesMidnight: pairs[0]?.crosses_midnight ?? false, durationSeconds: pairs[0]?.duration_seconds ?? null,
        entryDate: pairs[0]?.entry_date ?? null, unpairedCount: result.totals.unpaired ?? 0 })
    }
  } finally { await closeContext(context) }
} finally { await browser.close() }
const output = { gap: 'G-60', mode, database: config.expectedDb, actor: 'U-140', alias: 'E04', screen: 'T-6 readPunchesForPersonDay', inspections }
const outputPath = path.join(config.runDir, 'data', `delta2-g60-e04-t6-probe-${mode}.json`)
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 }); writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: output.database, inspections })}\n`)
