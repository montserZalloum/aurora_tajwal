import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { e3 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

type MoneyCell = { value: string | null; source?: { cell?: string }; formula?: string }
type SourceRow = { salary_row: number; contract_code: string; salary_money_columns: Record<string, MoneyCell> }
type Employee = { alias: string; source_rows: SourceRow[]; sick_records?: unknown[]; annual_leave_records?: unknown[] }
type Contract = { id: string; alias: string; contractKey: string; contractRole: string; payRate: string; effectiveFrom: string; effectiveTo: string | null }
type RegisteredPerson = { alias: string; jobNumber: string; personId: string }
type AllowanceInput = { alias: string; contractKey: string; contractId: string; salaryRow: number; jobNumber: string; amount: string; sourceCell: string }
type AllowanceRow = { id: string; scope: string; amount: string; validFrom: string; validTo: string | null; note: string | null; createdBy: string }
type ContractReadback = { contractId: string; alias: string; contractKey: string; personId: string; jobNumber: string; jobTitle: string; effectiveFrom: string; effectiveTo: string | null; allowances: AllowanceRow[] }

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_cemo05_202605'
const startDate = '2026-05-01'
const endDate = '2026-05-31'
const hrLogin = 'QA-CEMO05-HR'
if (config.expectedDb !== database || config.apiPort !== 3610 || config.appPort !== 4783) {
  throw new HarnessError('CONFIGURATION', 'CEMO05 allowance entry requires the guarded database and 3610/4783 stack.')
}

const reference = JSON.parse(readFileSync(path.resolve(config.runDir, '../../reference/employees.json'), 'utf8')) as { employees: Employee[] }
const contractOutput = JSON.parse(readFileSync(path.join(config.runDir, 'data/cemo05-contract-create-readback.json'), 'utf8')) as { database: string; contractReadback: Contract[] }
const registered = JSON.parse(readFileSync(path.join(config.runDir, 'data/registered-people.json'), 'utf8')) as RegisteredPerson[]
if (reference.employees.length !== 10 || contractOutput.database !== database || contractOutput.contractReadback.length !== 12 || registered.length !== 10) {
  throw new HarnessError('CONFIGURATION', 'CEMO05 allowance entry requires ten reference people, twelve created contracts and ten registered people.')
}

const expectedAmounts = new Map<string, number>([
  ['O02-R29', 25], ['O02-R30', 25], ['O03-R31', 25], ['O04-R32', 25], ['O04-R33', 25],
  ['O06-R35', 50], ['O08-R37', 25], ['O09-R38', 25],
])
const contractByKey = new Map(contractOutput.contractReadback.map((contract) => [contract.contractKey, contract]))
const personByAlias = new Map(registered.map((person) => [person.alias, person]))
const sourceRows = reference.employees.flatMap((employee) => employee.source_rows.map((row) => ({ employee, row })))
if (sourceRows.length !== 12) throw new HarnessError('CONFIGURATION', `CEMO05 source has ${sourceRows.length} SALARY rows, expected 12.`)

const blankOrZero = (value: string | null | undefined) => value === null || value === undefined || value.trim() === '' || Number(value) === 0
const moneyColumns = ['C', 'D', 'BA', 'BB', 'BC', 'BE', 'BF', 'BG', 'BH', 'BI', 'BK', 'BL', 'BM', 'BN', 'BQ'] as const
const moneyInputs: Array<Record<string, unknown>> = []
const allowanceInputs: AllowanceInput[] = []
for (const { employee, row } of sourceRows) {
  const key = `${employee.alias}-R${row.salary_row}`
  const contract = contractByKey.get(key)
  const person = personByAlias.get(employee.alias)
  if (!contract || !person) throw new HarnessError('CONFIGURATION', `CEMO05 contract/person readback is missing ${key}.`)
  const cells = row.salary_money_columns
  const cents = (column: string) => cells[column]?.value ?? null
  const d = cents('D')
  const expected = expectedAmounts.get(key)
  if (expected === undefined ? !blankOrZero(d) : Number(d) !== expected) {
    throw new HarnessError('CONFIGURATION', `SALARY D for ${key} is ${String(d)}; expected ${expected === undefined ? 'blank or zero' : expected}.`)
  }
  for (const column of ['BB', 'BC', 'BE'] as const) {
    if (!blankOrZero(cents(column))) throw new HarnessError('CONFIGURATION', `SALARY ${column}${row.salary_row} for ${key} must be blank/zero by the ruling.`)
  }
  for (const column of ['BF', 'BG', 'BH', 'BI', 'BN'] as const) {
    if (!blankOrZero(cents(column))) throw new HarnessError('CONFIGURATION', `SALARY ${column}${row.salary_row} for ${key} must be blank/zero by the ruling.`)
  }
  const rate = cents('C')
  if (!rate || Number(rate) !== Number(contract.payRate)) throw new HarnessError('DATABASE', `SALARY C${row.salary_row} differs from the E-3 personal hourly rate for ${key}.`)
  const keyCells = Object.fromEntries(moneyColumns.map((column) => [column, {
    value: cents(column),
    sourceCell: cells[column]?.source?.cell ?? `SALARY!${column}${row.salary_row}`,
    formula: cells[column]?.formula ?? null,
  }]))
  moneyInputs.push({ alias: employee.alias, contractKey: key, contractId: contract.id, contractRole: contract.contractRole,
    salaryRow: row.salary_row, payRateJodPerHour: contract.payRate, start: contract.effectiveFrom, end: contract.effectiveTo,
    salaryMoneyColumns: keyCells, sickRecordsForPerson: employee.sick_records ?? [], annualLeaveRecordsForPerson: employee.annual_leave_records ?? [] })
  if (expected !== undefined) {
    allowanceInputs.push({ alias: employee.alias, contractKey: key, contractId: contract.id, salaryRow: row.salary_row,
      jobNumber: person.jobNumber, amount: Number(expected).toFixed(4), sourceCell: cells.D?.source?.cell ?? `SALARY!D${row.salary_row}` })
  }
}
if (allowanceInputs.length !== 8 || [...expectedAmounts.keys()].some((key) => !contractByKey.has(key))) {
  throw new HarnessError('CONFIGURATION', `CEMO05 expects exactly eight general allowances on the ruled contract rows; found ${allowanceInputs.length}.`)
}

const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const query = (sql: string, key: string) => readonlyQuery(sql, { name: `cemo05-allowances-${key}`, config }).result.trim()
const contractIds = contractOutput.contractReadback.map((contract) => quote(contract.id)).join(',')
const readbackSql = `
  SELECT coalesce(json_agg(json_build_object(
    'contractId',ec.id,'alias',right(p.name_ar,3),'personId',p.id,'jobNumber',p.master_job_number,
    'jobTitle',jt.name_ar,'effectiveFrom',ec.effective_from::text,'effectiveTo',ec.effective_to::text,
    'allowances',coalesce((SELECT json_agg(json_build_object('id',ca.id,'scope',ca.scope,'amount',ca.amount::text,
      'validFrom',ca.valid_from::text,'validTo',ca.valid_to::text,'note',ca.note,'createdBy',ca.created_by)
      ORDER BY ca.scope,ca.valid_from,ca.id) FROM contract_allowance ca WHERE ca.employment_contract_id=ec.id),'[]'::json)
  ) ORDER BY p.master_job_number,ec.created_at,ec.id),'[]'::json)::text
  FROM employment_contract ec JOIN person p ON p.id=ec.person_id JOIN job_title jt ON jt.id=ec.job_title_id
  WHERE ec.id IN (${contractIds})
`
const readRows = () => JSON.parse(query(readbackSql, 'contract-money-and-allowance-readback')) as ContractReadback[]
const before = readRows()
if (before.length !== 12) throw new HarnessError('DATABASE', `Allowance SQL readback returned ${before.length} contracts, expected 12.`)
const existing = before.flatMap((contract) => contract.allowances.map((allowance) => ({ contractId: contract.contractId, ...allowance })))
const expectedByContract = new Map(allowanceInputs.map((item) => [item.contractId, item]))
if (existing.some((row) => !expectedByContract.has(row.contractId)) || existing.length > allowanceInputs.length) {
  throw new HarnessError('DATABASE', `Unexpected pre-existing allowance on a CEMO05 contract: ${JSON.stringify(existing)}.`)
}
for (const row of existing) {
  const item = expectedByContract.get(row.contractId)!
  if (row.scope !== 'general' || Number(row.amount) !== Number(item.amount) || row.validFrom !== startDate || row.validTo !== null) {
    throw new HarnessError('DATABASE', `Existing allowance for ${item.contractKey} is not an exact match: ${JSON.stringify(row)}.`)
  }
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: hrLogin })
const outcomes: Array<Record<string, unknown>> = []
try {
  const hr = await loginAs(context, hrLogin, config)
  for (const [index, item] of allowanceInputs.entries()) {
    if (existing.some((row) => row.contractId === item.contractId)) {
      outcomes.push({ ...item, scope: 'general', validFrom: startDate, status: 'reused-exact-existing' })
      continue
    }
    const result = await e3.addAllowance(hr, {
      person: item.jobNumber,
      contract: item.contractId,
      scope: 'general',
      amount: item.amount,
      validFrom: startDate,
      reason: `QA client input — SALARY!${item.sourceCell} (Cementra Other May 2026 coverage)`,
      note: `SALARY!${item.sourceCell}; CONVENTION general allowance on the contract; prorate under the active CEMO05 profile.`,
    }, { config, ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1-cemo05-e3-first-general-allowance' } : {}) })
    if (result.status < 200 || result.status >= 300) {
      throw new ProductError('API_NON_2XX', `E-3 allowance create returned HTTP ${result.status} for ${item.contractKey}.`, { status: result.status, payload: result.json })
    }
    outcomes.push({ ...item, scope: 'general', validFrom: startDate, status: result.status })
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const after = readRows()
if (after.length !== 12) throw new HarnessError('DATABASE', `Final CEMO05 allowance readback returned ${after.length} contracts.`)
const contractMoneyInputs = moneyInputs.map((item) => {
  const contract = after.find((row) => row.contractId === item.contractId)
  if (!contract) throw new HarnessError('DATABASE', `Final contract money input row is missing for ${String(item.contractKey)}.`)
  const rows = contract.allowances
  const expected = expectedByContract.get(contract.contractId)
  if (expected) {
    if (rows.length !== 1 || rows[0]?.scope !== 'general' || Number(rows[0]?.amount) !== Number(expected.amount)
      || rows[0]?.validFrom !== startDate || rows[0]?.validTo !== null) {
      throw new HarnessError('DATABASE', `E-3 allowance readback differs for ${expected.contractKey}: ${JSON.stringify(rows)}.`)
    }
  } else if (rows.length !== 0) {
    throw new HarnessError('DATABASE', `Unexpected allowance readback on ${String(item.contractKey)}: ${JSON.stringify(rows)}.`)
  }
  return { ...item, personId: contract.personId, jobNumber: contract.jobNumber, jobTitle: contract.jobTitle,
    persistedAllowances: rows, effectiveFrom: contract.effectiveFrom, effectiveTo: contract.effectiveTo }
})
const result = {
  database,
  actor: `${hrLogin} / scoped HR owning role`,
  path: 'E-3 contract → recurring allowances → add allowance',
  convention: 'Only D general allowance is entered: O02 P/S 25 each, O03 25, O04 P/S 25 each, O06 50, O08 25, O09 25. Personal/bonus/differences/deductions/sick/annual inputs remain blank or zero.',
  date: { validFrom: startDate, validTo: null, proration: 'active site rule closest supported is worked_days ÷ pattern_days; KK pattern denominator is 31' },
  countBefore: existing.length,
  countAfter: after.reduce((count, contract) => count + contract.allowances.length, 0),
  entered: outcomes,
  contractMoneyInputs,
  readback: after.map((contract) => ({ contractId: contract.contractId, alias: contract.alias, jobNumber: contract.jobNumber, allowances: contract.allowances })),
  sqlEvidence: 'One aggregate preflight and one aggregate final per-contract SQL readback; included in system/world.json.',
}
const outputPath = path.join(config.runDir, 'data/stage1-cemo05-allowances-readback.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS CEMO05 E-3 allowances ${JSON.stringify({ database, contracts: contractMoneyInputs.length, allowanceRows: result.countAfter, actor: result.actor, output: 'data/stage1-cemo05-allowances-readback.json' })}\n`)
