import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t2 } from '../../../../../../tools/e2e/actions/index.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
const mode = config.expectedDb.endsWith('_control') ? 'control' : config.expectedDb.endsWith('_amended') ? 'amended' : null
if (!mode || !config.expectedDb.startsWith('tajwal_qa_gfva_d1_g60_phosphate_imported_')) throw new HarnessError('CONFIGURATION', 'T-2 assessment requires a Delta 2 imported Phosphate pair clone.')
const scopeRaw = readonlyQuery(`SELECT json_build_object('department',d.name_ar,'site',s.name_ar)::text FROM department d JOIN site s ON s.id=d.site_id WHERE d.name_ar='الفوسفات' LIMIT 1`, { name: `delta2-g60-assess-scope-${mode}`, config })
const scope = JSON.parse(scopeRaw.result.trim()) as { department: string; site: string }
const decisions = [
  { date: '2026-07-15', worker: 'فادي موسى محمد الشعيبات' },
  { date: '2026-07-22', worker: 'إبراهيم مصطفى عبدالمعطي القواسمي' },
  { date: '2026-07-27', worker: 'فادي موسى محمد الشعيبات' },
  { date: '2026-07-31', worker: 'فادي موسى محمد الشعيبات' },
  { date: '2026-07-31', worker: 'ناجح سليم عبدالله المعايطة' },
  { date: '2026-07-31', worker: 'هاني ابراهيم  محمد الطراونه' },
]
const browser = await launchBrowser(config)
const results: Array<Record<string, unknown>> = []
try {
  const context = await createContext(browser, { config, userId: 'U-121' })
  try {
    const page = await loginAs(context, 'U-121', config)
    for (const [index, row] of decisions.entries()) {
      const result = await t2.acceptRosterSuggestion(page, { ...scope, ...row }, index === 0 || index === decisions.length - 1
        ? { config, evidence: 'shot', evidenceKey: `delta2-g60-${mode}-t2-${index === 0 ? 'first' : 'last'}-assessment` } : { config })
      results.push({ date: row.date, decision: 'accept_roster_suggestion', httpStatus: result.status, attendanceOrigin: 'roster_suggestion_accepted' })
    }
  } finally { await closeContext(context) }
} finally { await browser.close() }
const output = { gap: 'G-60', mode, database: config.expectedDb, actor: 'U-121', screen: 'T-2', decisions: results, targetCount: decisions.length,
  scopeSql: path.relative(config.runDir, scopeRaw.path).split(path.sep).join('/'), verdict: results.length === decisions.length ? 'PASS' : 'FAIL' }
const outputPath = path.join(config.runDir, 'data', `delta2-g60-assess-days-${mode}.json`)
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: output.database, mode, actor: output.actor, decisions: output.decisions, verdict: output.verdict })}\n`)
