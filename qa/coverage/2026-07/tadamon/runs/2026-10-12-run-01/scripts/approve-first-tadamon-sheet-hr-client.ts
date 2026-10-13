import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { c1, t16 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_tadamon_202607' || config.apiPort !== 3570 || config.appPort !== 4743) {
  throw new HarnessError('CONFIGURATION', 'Tadamon HR/client approval requires the guarded working DB and 3570/4743 stack.')
}
const key = { date: '2026-07-01', client: 'شركة مناجم الفوسفات الأردنية', site: 'تضامن', department: 'تضامن' }
const browser = await launchBrowser(config)
let hrApproval: unknown
let clientRows: unknown
let clientApproval: unknown
try {
  const hrContext = await createContext(browser, { config, userId: 'U-133' })
  try {
    const hrPage = await loginAs(hrContext, 'U-133', config)
    hrApproval = await t16.approve(hrPage, { ...key, route: 'final' }, {
      config, evidence: 'shot', evidenceKey: 'stage1-t16-hr-approved-july-01',
    })
  } finally {
    await closeContext(hrContext)
  }

  const repLogin = 'qa-tadamon-clientrep'
  const repContext = await createContext(browser, { config, userId: repLogin })
  try {
    const originalPassword = process.env.SEED_DEFAULT_PASSWORD
    if (!originalPassword) throw new HarnessError('CONFIGURATION', 'Seeded QA password is unavailable for the synthetic client representative.')
    process.env.SEED_DEFAULT_PASSWORD = `${originalPassword}-TADAMON`
    let clientPage
    try {
      clientPage = await loginAs(repContext, repLogin, config, 'external')
    } finally {
      process.env.SEED_DEFAULT_PASSWORD = originalPassword
    }
    clientRows = await c1.readClientSheets(clientPage, { date: key.date, department: key.department }, { config })
    clientApproval = await c1.approveSheet(clientPage, { ...key, route: 'final' }, {
      config, evidence: 'shot', evidenceKey: 'stage1-c1-client-approved-july-01',
    })
  } finally {
    await closeContext(repContext)
  }
} finally {
  await browser.close()
}

const sql = readonlyQuery(`
  SELECT to_char(ds.sheet_date, 'YYYY-MM-DD'), ds.status, supervisor.login,
         ds.client_signed_at IS NOT NULL, client.login, ai.state,
         last_action.decision, last_action.actor
    FROM daily_sheet ds
    LEFT JOIN user_account supervisor ON supervisor.id = ds.supervisor_signed_by
    LEFT JOIN user_account client ON client.id = ds.client_signed_by
    LEFT JOIN approval_instance ai ON ai.daily_sheet_id = ds.id
    LEFT JOIN LATERAL (
      SELECT aa.decision, actor.login AS actor
        FROM approval_action aa
        LEFT JOIN user_account actor ON actor.id = aa.actor_id
       WHERE aa.subject_kind = 'daily_sheet' AND aa.subject_ref = ds.id
       ORDER BY aa.at DESC LIMIT 1
    ) last_action ON true
    JOIN department d ON d.id = ds.department_id
    JOIN site s ON s.id = d.site_id
    JOIN client c ON c.id = s.client_id
   WHERE c.name_ar = 'شركة مناجم الفوسفات الأردنية' AND s.name_ar = 'تضامن'
     AND d.name_ar = 'تضامن' AND ds.sheet_date = DATE '2026-07-01'
`, { name: 'stage1-client-final-first-sheet-readback', config })
const report = {
  database: config.expectedDb,
  hrActor: 'U-133/HR',
  clientActor: 'qa-tadamon-clientrep/client representative',
  hrApproval,
  clientRows,
  clientApproval,
  readback: sql.result,
  sqlEvidence: sql.path,
}
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/stage1-client-final-first-sheet.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(report)}\n`)
