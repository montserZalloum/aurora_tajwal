import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t2 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607_r2') throw new Error('T-2 blocker capture requires guarded AMCO r2.')
const site = readonlyQuery(`SELECT name_ar FROM site WHERE code='AMCO-HK-SITE'`, { name: 'amco-r2-blocked-sheet-site', config }).result.trim()
const department = readonlyQuery(`SELECT name_ar FROM department WHERE code='AMCO-D-EXP'`, { name: 'amco-r2-blocked-sheet-department', config }).result.trim()
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-121' })
let readiness: Awaited<ReturnType<typeof t2.readDailySheetReadiness>>
try {
  const page = await loginAs(context, 'U-121', config)
  readiness = await t2.readDailySheetReadiness(page, {
    date: '2026-07-02', site, department, departmentCode: 'AMCO-D-EXP',
  }, { config, evidence: 'shot', evidenceKey: 'r2-t2-july02-expact-blocked' })
} finally {
  await closeContext(context)
  await browser.close()
}
const output = { database: config.expectedDb, actor: 'U-121/site_supervisor', date: '2026-07-02', departmentCode: 'AMCO-D-EXP', readiness }
const out = path.join(config.runDir, 'data/r2-sheet-readiness-blocker.json')
mkdirSync(path.dirname(out), { recursive: true, mode: 0o700 })
writeFileSync(out, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ date: output.date, departmentCode: output.departmentCode, ready: readiness!.ready, blockers: readiness!.blockers.length, kinds: [...new Set(readiness!.blockers.map(row => row.kind))] })}\n`)
