import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p2 } from '../../../../../../tools/e2e/actions/index.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
const mode = config.expectedDb.endsWith('_control') ? 'control' : config.expectedDb.endsWith('_amended') ? 'amended' : null
if (!mode || !config.expectedDb.startsWith('tajwal_qa_gfva_d1_g60_phosphate_imported_')) throw new HarnessError('CONFIGURATION', 'G-60 halt read requires an imported Phosphate pair clone.')
const browser = await launchBrowser(config)
const dept = readonlyQuery("SELECT id FROM department WHERE name_ar='الفوسفات' LIMIT 1", { name: `delta2-g60-p2-department-${mode}`, config })
const departmentId = dept.result.trim().split(/\r?\n/).map(value => value.trim()).filter(Boolean).at(-1)
if (!departmentId) throw new HarnessError('CONFIGURATION', 'P-2 Phosphate department id was not available.')
let summary: Record<string, unknown> = {}
let blockers: Array<Record<string, string>> = []
try {
  const context = await createContext(browser, { config, userId: 'U-104' })
  try {
    const page = await loginAs(context, 'U-104', config)
    summary = await p2.readExistingRunSummary(page, { month: '2026-07', scope: departmentId, versionKind: 'audit', sequence: 1 }, { config }) as unknown as Record<string, unknown>
    blockers = await p2.readBlockers(page, {}, { config })
  } finally { await closeContext(context) }
} finally { await browser.close() }
const output = { gap: 'G-60', mode, database: config.expectedDb, actor: 'U-104', summary, blockers }
const outputPath = path.join(config.runDir, 'data', `delta2-g60-halts-${mode}.json`)
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: output.database, summary: { runStatus: summary.statusText, visibleRows: summary.visibleRows }, blockers })}\n`)
