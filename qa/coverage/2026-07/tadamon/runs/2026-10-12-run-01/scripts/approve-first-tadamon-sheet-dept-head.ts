import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t16 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_tadamon_202607' || config.apiPort !== 3570 || config.appPort !== 4743) {
  throw new HarnessError('CONFIGURATION', 'Tadamon department-head approval requires the guarded working DB and 3570/4743 stack.')
}
const key = { date: '2026-07-01', client: 'شركة مناجم الفوسفات الأردنية', site: 'تضامن', department: 'تضامن' }
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-112' })
let approval: unknown
let nextInbox: unknown
try {
  const page = await loginAs(context, 'U-112', config)
  approval = await t16.approve(page, { ...key, route: 'final' }, { config, evidence: 'shot', evidenceKey: 'stage1-t16-dept-head-approved-july-01' })
} finally {
  await closeContext(context)
  await browser.close()
}

const nextBrowser = await launchBrowser(config)
const nextContext = await createContext(nextBrowser, { config, userId: 'U-133' })
try {
  const page = await loginAs(nextContext, 'U-133', config)
  nextInbox = await t16.readInbox(page, {
    site: key.site, department: key.department, from: key.date, to: key.date,
  }, { config })
} finally {
  await closeContext(nextContext)
  await nextBrowser.close()
}

const sql = readonlyQuery(`
  SELECT to_char(ds.sheet_date, 'YYYY-MM-DD'), ds.status, ai.state,
         station_role.name_ar, actor.login, aa.decision
    FROM daily_sheet ds
    LEFT JOIN approval_instance ai ON ai.daily_sheet_id = ds.id
    LEFT JOIN approval_station current_station ON current_station.id = ai.current_station_id
    LEFT JOIN role station_role ON station_role.id = current_station.role_id
    LEFT JOIN approval_action aa ON aa.subject_kind = 'daily_sheet' AND aa.subject_ref = ds.id
    LEFT JOIN user_account actor ON actor.id = aa.actor_id
    JOIN department d ON d.id = ds.department_id
    JOIN site s ON s.id = d.site_id
    JOIN client c ON c.id = s.client_id
   WHERE c.name_ar = 'شركة مناجم الفوسفات الأردنية' AND s.name_ar = 'تضامن'
     AND d.name_ar = 'تضامن' AND ds.sheet_date = DATE '2026-07-01'
   ORDER BY aa.at
`, { name: 'stage1-dept-head-first-sheet-readback', config })
const report = { database: config.expectedDb, actor: 'U-112/department head', nextOwner: 'U-133/HR', approval, nextInbox, readback: sql.result, sqlEvidence: sql.path }
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/stage1-dept-head-first-sheet-approval.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(report)}\n`)
