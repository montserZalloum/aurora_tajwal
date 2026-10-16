import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p11 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfvb_amco_g43' || config.apiPort !== 3742 || config.appPort !== 4942) {
  throw new Error('G-43 close readiness requires the guarded AMCO delta-1 clone on ports 3742/4942.')
}

const worktreeRoot = path.resolve(config.runDir, '../../../../../')
const originalRun = path.join(worktreeRoot, 'qa/coverage/2026-07/amco/runs/2026-10-11-run-01/data/contracts.json')
const contractId = ((JSON.parse(readFileSync(originalRun, 'utf8')) as { rows: Array<{ alias: string; contract_id: string }> }).rows)
  .find((row) => row.alias === 'A01')?.contract_id
if (!contractId) throw new Error('The run-01 A01 contract id was not found.')
const q = (value: string) => `'${value.replaceAll("'", "''")}'`
const fixture = JSON.parse(readonlyQuery(`
  SELECT json_build_object('alias', 'A01',
    'contractId', ec.id, 'departmentId', d.id, 'departmentName', d.name_ar,
    'accountingPeriodStatus', ap.status
  )::text
  FROM employment_contract ec
  JOIN department d ON d.id = ec.department_id
  JOIN accounting_period ap ON ap.department_id = d.id AND trim(ap.year_month::text) = '2026-07'
  WHERE ec.id = ${q(contractId)}
`, { name: 'g43-amco-p11-july-close-readiness-preflight', config }).result.trim()) as {
  alias: string; contractId: string; departmentId: string; departmentName: string; accountingPeriodStatus: string
}
const payrollPeriods = JSON.parse(readonlyQuery(`
  SELECT coalesce(json_agg(json_build_object('periodId', ap.id, 'departmentName', d.name_ar,
    'status', ap.status) ORDER BY d.name_ar), '[]'::json)::text
  FROM accounting_period ap JOIN department d ON d.id = ap.department_id
  WHERE trim(ap.year_month::text) = '2026-07'
`, { name: 'g43-amco-all-july-payroll-periods', config }).result.trim()) as Array<{ periodId: string; departmentName: string; status: string }>
if (!fixture.departmentName || !fixture.accountingPeriodStatus || !payrollPeriods.length) {
  throw new Error('AMCO July P-11 department period was not present.')
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
try {
  const page = await loginAs(context, 'U-104', config)
  const readiness = await p11.readReadiness(page, { month: '2026-07', scope: fixture.departmentName }, {
    config, evidence: 'shot', evidenceKey: 'g43-p11-amco-a01-july-close-readiness',
  })
  const result = { database: config.expectedDb, actor: 'U-104 / payroll accountant', fixture, payrollPeriods, readiness }
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, 'data/g43-amco-p11-close-readiness.json'), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
