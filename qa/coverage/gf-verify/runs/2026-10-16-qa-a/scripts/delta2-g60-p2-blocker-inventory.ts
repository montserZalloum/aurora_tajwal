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
if (!['tajwal_qa_gfva_d1_g60_phosphate_imported_control', 'tajwal_qa_gfva_d1_g60_phosphate_imported_amended'].includes(config.expectedDb)) {
  throw new HarnessError('CONFIGURATION', 'Delta 2 G-60 readiness requires one of the imported Phosphate July pair clones.')
}
const scopeResult = readonlyQuery(`
  SELECT json_build_object('department',d.name_ar,'site',s.name_ar,'client',c.name_ar)::text
    FROM department d JOIN site s ON s.id=d.site_id JOIN client c ON c.id=s.client_id
   WHERE d.name_ar='الفوسفات' ORDER BY d.id LIMIT 1
`, { name: 'delta2-g60-phosphate-t2-scope', config })
const scope = JSON.parse(scopeResult.result.trim()) as { department: string; site: string; client: string }
if (!scope.department || !scope.site) throw new HarnessError('CONFIGURATION', 'Phosphate July T-2 scope is unavailable.')
const browser = await launchBrowser(config)
let run: Record<string, unknown>
try {
  const context = await createContext(browser, { config, userId: 'U-104' })
  try {
    const page = await loginAs(context, 'U-104', config)
    run = await p2.runPayroll(page, { month: '2026-07', scope: 'الفوسفات', stage: 'audit' }, { config, evidence: 'full', evidenceKey: 'delta2-g60-p2-blocker-inventory' })
  } finally { await closeContext(context) }
} finally { await browser.close() }
const output = { gap: 'G-60', database: config.expectedDb, actor: 'U-104', screen: 'P-2 blocker inventory', scope, run,
  scopeSql: path.relative(config.runDir, scopeResult.path).split(path.sep).join('/') }
const outputPath = path.join(config.runDir, 'data', `delta2-g60-p2-blockers-${config.expectedDb.endsWith('_control') ? 'control' : 'amended'}.json`)
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: output.database, scope, run })}\n`)
