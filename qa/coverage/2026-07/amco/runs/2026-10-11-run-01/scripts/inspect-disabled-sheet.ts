import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t2 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607' || config.apiPort !== 3560 || config.appPort !== 4733) throw new Error('AMCO disabled-sheet inspection requires the guarded working DB and ports.')
const departmentCode = 'AMCO-D-SV'
const date = '2026-07-01'
const site = readonlyQuery(`SELECT name_ar FROM site WHERE code='AMCO-HK-SITE'`, { name: 'amco-disabled-sheet-site', config }).result.trim()
const department = readonlyQuery(`SELECT name_ar FROM department WHERE code='${departmentCode}'`, { name: 'amco-disabled-sheet-department', config }).result.trim()
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-121' })
let result: unknown
try {
  const page = await loginAs(context, 'U-121', config)
  result = await t2.readDailySheetReadiness(page, { date, site, department, departmentCode }, { config, evidence: 'shot', evidenceKey: 'stage2-disabled-sv-sheet-readiness' })
} finally {
  await closeContext(context)
  await browser.close()
}
const attendance = JSON.parse(readonlyQuery(`
  SELECT json_build_object('count',count(*),'payableSeconds',COALESCE(sum(payable_seconds),0),
    'outOfRoster',count(*) FILTER(WHERE out_of_roster),
    'unacceptedOutOfRoster',count(*) FILTER(WHERE out_of_roster AND out_of_roster_accepted_at IS NULL),
    'recordIds',COALESCE(json_agg(id ORDER BY id),'[]'::json))
    FROM attendance_record WHERE department_id=(SELECT id FROM department WHERE code='${departmentCode}') AND entry_date=DATE '${date}'
`, { name: 'amco-disabled-sv-sheet-attendance-readback', config }).result.trim())
const output = { actor: 'U-121/site supervisor', date, departmentCode, department, readiness: result, attendance }
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/disabled-sv-sheet-inspection.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(output)}\n`)
