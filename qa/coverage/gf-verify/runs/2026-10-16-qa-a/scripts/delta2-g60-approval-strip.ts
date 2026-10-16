import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t2 } from '../../../../../../tools/e2e/actions/index.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

const config = loadConfig(); assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfva_d1_g60_phosphate_imported_control') throw new HarnessError('CONFIGURATION', 'Approval-strip read requires the Phosphate control clone.')
const scopeRaw = readonlyQuery("SELECT json_build_object('department',d.name_ar,'site',s.name_ar)::text FROM department d JOIN site s ON s.id=d.site_id WHERE d.name_ar='الفوسفات' LIMIT 1", { name: 'delta2-g60-control-approval-scope', config })
const scope = JSON.parse(scopeRaw.result.trim()) as { department: string; site: string }
const browser = await launchBrowser(config)
const rows: Array<Record<string, unknown>> = []
try {
  const context = await createContext(browser, { config, userId: 'U-121' })
  try {
    const page = await loginAs(context, 'U-121', config)
    for (const date of ['2026-07-15','2026-07-22','2026-07-27','2026-07-31']) {
      rows.push({ date, ...(await t2.readApprovalStrip(page, { date, ...scope }, { config })) })
    }
  } finally { await closeContext(context) }
} finally { await browser.close() }
const output = { gap: 'G-60', mode: 'control', database: config.expectedDb, actor: 'U-121', rows }
const outPath = path.join(config.runDir, 'data/delta2-g60-approval-strip-control.json')
mkdirSync(path.dirname(outPath), { recursive: true, mode: 0o700 }); writeFileSync(outPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(output)}\n`)
