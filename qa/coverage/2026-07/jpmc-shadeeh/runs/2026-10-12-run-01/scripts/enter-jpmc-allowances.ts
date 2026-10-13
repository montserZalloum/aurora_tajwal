import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { e3 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_jpmc_202607' || config.apiPort !== 3580 || config.appPort !== 4753) {
  throw new HarnessError('CONFIGURATION', 'JPMC allowance entry requires the guarded JPMC & Shadeeh stack.')
}

type MoneyField = { value?: string | null }
type Employee = {
  alias: string
  salary_row: number
  employee_number: { value: string }
  salary_money_columns: Record<string, MoneyField>
}
const source = JSON.parse(readFileSync(path.join(config.worktree, 'qa/coverage/2026-07/jpmc-shadeeh/reference/employees.json'), 'utf8')) as { employees: Employee[] }
const contractsReadback = JSON.parse(readFileSync(path.join(config.runDir, 'data/stage1-payroll-setup-readback.json'), 'utf8')) as {
  contractResults: Array<{ alias: string; contractId: string }>
}
const registeredPeople = JSON.parse(readFileSync(path.join(config.runDir, 'data/registered-people.json'), 'utf8')) as Array<{ alias: string; jobNumber: string }>
const contractByAlias = new Map(contractsReadback.contractResults.map((row) => [row.alias, row.contractId]))
const jobNumberByAlias = new Map(registeredPeople.map((row) => [row.alias, row.jobNumber]))
const aliasByJobNumber = new Map(registeredPeople.map((row) => [row.jobNumber, row.alias]))
const scopeByColumn: Record<string, string> = { D: 'general', BB: 'personal', BC: 'purpose' }
const allowances = source.employees.flatMap((employee) => ['D', 'BB', 'BC'].flatMap((column) => {
  const amount = employee.salary_money_columns[column]?.value
  if (!amount || Number(amount) <= 0) return []
  const scope = scopeByColumn[column]
  if (!scope) throw new HarnessError('CONFIGURATION', `No E-3 scope mapping for SALARY!${column}${employee.salary_row}.`)
  return [{ alias: employee.alias, salaryRow: employee.salary_row, column, scope, amount, salaryCell: `SALARY!${column}${employee.salary_row}` }]
}))
if (source.employees.length !== 27 || allowances.length !== 10) {
  throw new HarnessError('CONFIGURATION', `Expected 27 employees and ten nonzero allowance inputs; got ${source.employees.length} / ${allowances.length}.`)
}
for (const item of allowances) {
  if (!contractByAlias.get(item.alias) || !jobNumberByAlias.get(item.alias)) {
    throw new HarnessError('CONFIGURATION', `Missing E-3 contract or job number for ${item.alias}.`)
  }
}

const before = Number(readonlyQuery(`
  SELECT count(*) FROM contract_allowance ca
  JOIN employment_contract ec ON ec.id=ca.employment_contract_id
  JOIN person p ON p.id=ec.person_id
  WHERE p.master_job_number IN (${registeredPeople.map((row) => `'${row.jobNumber.replaceAll("'", "''")}'`).join(',')})
`, { name: 'jpmc-stage2-allowance-count-before', config }).result.trim())
if (before !== 0) throw new HarnessError('DATABASE_GUARD', `Expected no JPMC contract allowances before correction; found ${before}.`)

const browser = await launchBrowser(config)
const contexts: Array<Awaited<ReturnType<typeof createContext>>> = []
const outcomes: Array<Record<string, unknown>> = []
try {
  const originalPassword = process.env.SEED_DEFAULT_PASSWORD
  if (!originalPassword) throw new HarnessError('CONFIGURATION', 'Seeded QA password is unavailable for the HR contract actor.')
  process.env.SEED_DEFAULT_PASSWORD = `${originalPassword}-TADAMON`
  const context = await createContext(browser, { config, userId: 'qa-jpmc-contract-hr' })
  contexts.push(context)
  const hr = await loginAs(context, 'qa-jpmc-contract-hr', config)
  process.env.SEED_DEFAULT_PASSWORD = originalPassword

  for (const [index, item] of allowances.entries()) {
    const result = await e3.addAllowance(hr, {
      person: jobNumberByAlias.get(item.alias)!,
      contract: contractByAlias.get(item.alias)!,
      scope: item.scope,
      amount: item.amount,
      validFrom: '2026-07-01',
      reason: `QA client input — ${item.salaryCell} (JPMC July 2026 coverage)`,
      note: `${item.salaryCell}; source input, not a product adjustment.`,
    }, {
      config,
      ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage2-allowance-first-general' } : {}),
    }) as { status?: number; json?: unknown }
    if ((result.status ?? 0) < 200 || (result.status ?? 0) >= 300) {
      throw new ProductError('API_NON_2XX', `E-3 allowance creation returned HTTP ${result.status} for ${item.alias} ${item.salaryCell}.`, { status: result.status })
    }
    outcomes.push({ alias: item.alias, sourceCell: item.salaryCell, scope: item.scope, amount: item.amount, validFrom: '2026-07-01', status: result.status ?? null })
  }
} finally {
  for (const context of contexts.reverse()) await closeContext(context)
  await browser.close()
}

const readback = readonlyQuery(`
  SELECT coalesce(json_agg(json_build_object(
    'jobNumber', p.master_job_number,
    'contractId', ec.id, 'scope', ca.scope, 'amount', ca.amount::text,
    'validFrom', ca.valid_from::text, 'validTo', ca.valid_to::text,
    'note', ca.note, 'createdBy', ca.created_by
  ) ORDER BY p.master_job_number, ca.scope), '[]'::json)::text
  FROM contract_allowance ca
  JOIN employment_contract ec ON ec.id=ca.employment_contract_id
  JOIN person p ON p.id=ec.person_id
  WHERE p.master_job_number IN (${registeredPeople.map((row) => `'${row.jobNumber.replaceAll("'", "''")}'`).join(',')})
`, { name: 'jpmc-stage2-allowance-readback', config })
const rows = JSON.parse(readback.result.trim()) as Array<Record<string, unknown>>
if (rows.length !== allowances.length) throw new HarnessError('DATABASE_GUARD', `Allowance readback expected ${allowances.length} rows and found ${rows.length}.`)
for (const row of rows) {
  const alias = aliasByJobNumber.get(String(row.jobNumber))
  if (!alias) throw new HarnessError('DATABASE_GUARD', `Allowance readback returned an unrecognized job number.`)
  row.alias = alias
}
for (const item of allowances) {
  if (!rows.some((row) => row.alias === item.alias && row.scope === item.scope && Number(row.amount) === Number(item.amount) && row.validFrom === '2026-07-01')) {
    throw new HarnessError('DATABASE_GUARD', `E-3 allowance readback did not match ${item.salaryCell} for ${item.alias}.`)
  }
}
const result = {
  database: config.expectedDb,
  actor: 'qa-jpmc-contract-hr (HR, owning role)',
  path: 'E-3 contract → recurring allowances → add allowance',
  inputConvention: 'D general, BB personal, BC purpose if nonzero; valid from 2026-07-01; amounts copied from source cells.',
  entered: outcomes,
  countBefore: before,
  countAfter: rows.length,
  readback: rows,
  sqlEvidence: readback.path,
}
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/stage2-allowances-readback.json'), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: result.database, actor: result.actor, countBefore: result.countBefore, countAfter: result.countAfter, entered: result.entered, sqlEvidence: result.sqlEvidence }, null, 2)}\n`)
