import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p2 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { gotoScreen } from '../../../../../../../tools/e2e/nav.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_cemo_202607' || config.apiPort !== 3590 || config.appPort !== 4763) {
  throw new HarnessError('CONFIGURATION', 'CEMO P-2 readiness requires the guarded working DB and 3590/4763 stack.')
}
const world = JSON.parse(readFileSync(path.join(config.runDir, 'system/world-wc.json'), 'utf8')) as {
  scope: { client: { id: string; name: string }; site: { id: string; name: string }; department: { id: string; name: string } }
}
const { client, site, department } = world.scope
const esc = (value: string) => value.replaceAll("'", "''")
const raw = readonlyQuery(`
  SELECT json_build_object(
    'database',current_database(),'client',c.name_ar,'site',s.name_ar,'siteId',s.id,
    'department',d.name_ar,'departmentId',d.id,'periodId',ap.id,'periodStatus',ap.status,
    'attendanceRecords',(SELECT count(*) FROM attendance_record ar WHERE ar.department_id=d.id AND ar.entry_date>=DATE '2026-07-01' AND ar.entry_date<DATE '2026-08-01' AND NOT ar.voided_by_reattribution),
    'dailySheets',(SELECT count(*) FROM daily_sheet ds WHERE ds.department_id=d.id AND ds.sheet_date>=DATE '2026-07-01' AND ds.sheet_date<DATE '2026-08-01'),
    'approvedSheets',(SELECT count(*) FROM daily_sheet ds WHERE ds.department_id=d.id AND ds.sheet_date>=DATE '2026-07-01' AND ds.sheet_date<DATE '2026-08-01' AND ds.status='supervisor_signed'),
    'completedApprovalInstances',(SELECT count(*) FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id WHERE ds.department_id=d.id AND ds.sheet_date>=DATE '2026-07-01' AND ds.sheet_date<DATE '2026-08-01' AND ai.state='completed'),
    'openSheets',(SELECT count(*) FROM daily_sheet ds WHERE ds.department_id=d.id AND ds.sheet_date>=DATE '2026-07-01' AND ds.sheet_date<DATE '2026-08-01' AND ds.status='open'),
    'payrollRuns',(SELECT count(*) FROM payroll_run r JOIN accounting_period x ON x.id=r.accounting_period_id WHERE x.department_id=d.id AND x.year_month='2026-07'),
    'payslips',(SELECT count(*) FROM payslip ps JOIN payroll_run r ON r.id=ps.payroll_run_id JOIN accounting_period x ON x.id=r.accounting_period_id WHERE x.department_id=d.id AND x.year_month='2026-07'),
    'julyTaxBrackets',(SELECT count(*) FROM income_tax_bracket itb WHERE itb.valid_from<=DATE '2026-07-31' AND (itb.valid_to IS NULL OR itb.valid_to>DATE '2026-07-01')),
    'ssWageBounds',(SELECT count(*) FROM ss_wage_bound b WHERE b.valid_from<=DATE '2026-07-31' AND (b.valid_to IS NULL OR b.valid_to>DATE '2026-07-01')),
    'advancePlans',(SELECT count(*) FROM advance a WHERE a.status IN ('active','approved'))
  )::text
  FROM department d JOIN site s ON s.id=d.site_id JOIN client c ON c.id=s.client_id
  LEFT JOIN accounting_period ap ON ap.department_id=d.id AND ap.year_month='2026-07'
  WHERE c.id='${esc(client.id)}' AND s.id='${esc(site.id)}' AND d.id='${esc(department.id)}'
`, { name: 'stage3-cemo-p2-sql-readiness-preflight', config })
const sqlState = JSON.parse(raw.result.trim()) as Record<string, string | number | null>
if (sqlState.database !== config.expectedDb || sqlState.client !== client.name || sqlState.site !== site.name || sqlState.department !== department.name
  || sqlState.dailySheets !== 31 || sqlState.payrollRuns !== 0 || sqlState.payslips !== 0) {
  throw new HarnessError('DATABASE_GUARD', `CEMO P-2 preflight scope/count mismatch: ${JSON.stringify(sqlState)}.`)
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
let ui: Record<string, unknown>
try {
  const page = await loginAs(context, 'U-104', config)
  await gotoScreen(page, 'P-2', {}, { config })
  const selected = await p2.selectPeriod(page, { month: '2026-07', scope: department.id }, {
    config, evidence: 'shot', evidenceKey: 'stage3-p2-cemo-readiness-july',
  })
  const blockers = await p2.readBlockers(page, {}, { config })
  const startEnabled = await page.getByTestId('p2-start-run').isEnabled()
  const mainText = (await page.locator('main').innerText().catch(() => '')).replace(/\s+/g, ' ').trim()
  ui = { actor: 'U-104 / payroll accountant', selected, startEnabled, blockers, mainText }
} finally {
  await closeContext(context)
  await browser.close()
}

const report = {
  database: config.expectedDb, period: '2026-07', scope: { client, site, department },
  sqlState, ui, source: 'Read-only SQL scope and count check plus P-2 readiness UI read by U-104 before the single audit-stage run attempt.',
  sqlEvidence: raw.path,
}
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/stage3-cemo-p2-preflight.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, sqlState, ui })}\n`)
