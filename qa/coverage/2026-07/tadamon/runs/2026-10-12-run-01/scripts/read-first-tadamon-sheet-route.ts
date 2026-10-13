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
  throw new HarnessError('CONFIGURATION', 'Tadamon approval readback requires the guarded working DB and 3570/4743 stack.')
}
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-112' })
let inbox: unknown
try {
  const page = await loginAs(context, 'U-112', config)
  inbox = await t16.readInbox(page, { site: 'تضامن', department: 'تضامن', from: '2026-07-01', to: '2026-07-01' }, { config })
} finally {
  await closeContext(context)
  await browser.close()
}

const sql = readonlyQuery(`
  SELECT to_char(ds.sheet_date, 'YYYY-MM-DD'), ds.status, signer.login, ai.state,
         current_station_role.name_ar, aa.decision, actor.login
    FROM daily_sheet ds
    LEFT JOIN user_account signer ON signer.id = ds.supervisor_signed_by
    LEFT JOIN approval_instance ai ON ai.daily_sheet_id = ds.id
    LEFT JOIN approval_station current_station ON current_station.id = ai.current_station_id
    LEFT JOIN role current_station_role ON current_station_role.id = current_station.role_id
    LEFT JOIN approval_action aa ON aa.subject_kind = 'daily_sheet' AND aa.subject_ref = ds.id
    LEFT JOIN user_account actor ON actor.id = aa.actor_id
    JOIN department d ON d.id = ds.department_id
    JOIN site s ON s.id = d.site_id
    JOIN client c ON c.id = s.client_id
   WHERE c.name_ar = 'شركة مناجم الفوسفات الأردنية' AND s.name_ar = 'تضامن'
     AND d.name_ar = 'تضامن' AND ds.sheet_date = DATE '2026-07-01'
   ORDER BY aa.at
`, { name: 'stage1-first-sheet-route-readback', config })
const report = { database: config.expectedDb, inbox, readback: sql.result, sqlEvidence: sql.path }
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/stage1-first-sheet-route-readback.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(report)}\n`)
