import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { e3 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

type MoneyCell = { value: string | null; source?: { cell?: string }; formula?: string; header?: string }
type Employee = { alias: string; salary_row: number; money_inputs: Record<string, MoneyCell>; sick_records?: unknown[]; annual_leave_records?: unknown[] }
type Contract = { id: string; alias: string; contractKey: string; attendanceType: string; payRate: string; payRateKind: string; isPrimary: boolean; effectiveFrom: string; effectiveTo: string | null }
type RegisteredPerson = { alias: string; jobNumber: string; personId: string }
type AllowanceInput = { alias: string; contractKey: string; contractId: string; salaryRow: number; jobNumber: string; amount: string; sourceCell: string }
type AllowanceRow = { id: string; scope: string; amount: string; validFrom: string; validTo: string | null; note: string | null; createdBy: string }
type ContractReadback = { contractId: string; alias: string; personId: string; jobNumber: string; jobTitle: string; attendanceType: string; payRate: string; payRateKind: string; isPrimary: boolean; effectiveFrom: string; effectiveTo: string | null; allowances: AllowanceRow[] }

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_gas05_202605'
const startDate = '2026-05-01'
const hrLogin = 'QA-GAS05-HR'
if (config.expectedDb !== database || config.apiPort !== 3620 || config.appPort !== 4793) {
  throw new HarnessError('CONFIGURATION', 'GAS05 allowance entry requires the guarded database and 3620/4793 stack.')
}

const reference = JSON.parse(readFileSync(path.resolve(config.runDir, '../../reference/employees.json'), 'utf8')) as { employees: Employee[] }
const contractOutput = JSON.parse(readFileSync(path.join(config.runDir, 'data/gas05-contract-create-readback.json'), 'utf8')) as { database: string; contracts: Contract[] }
const registered = JSON.parse(readFileSync(path.join(config.runDir, 'data/registered-people.json'), 'utf8')) as RegisteredPerson[]
if (reference.employees.length !== 17 || contractOutput.database !== database || contractOutput.contracts.length !== 17 || registered.length !== 17) {
  throw new HarnessError('CONFIGURATION', 'GAS05 allowance entry requires seventeen reference people, seventeen created contracts and seventeen registered people.')
}

const expectedAmounts = new Map<string, number>([
  ['G01', 40], ['G03', 40], ['G04', 40], ['G07', 40], ['G08', 40], ['G09', 40],
  ['G10', 40], ['G11', 50], ['G14', 40], ['G15', 40], ['G16', 40], ['G17', 40],
])
const ssAliases = new Set(['G01', 'G03', 'G04', 'G07', 'G08', 'G09', 'G10', 'G15', 'G16', 'G17'])
const advanceAmounts = new Map<string, number>([['G01', 100], ['G04', 70], ['G07', 50], ['G08', 200], ['G09', 50], ['G15', 50], ['G17', 50]])
const contractByKey = new Map(contractOutput.contracts.map((contract) => [contract.contractKey, contract]))
const personByAlias = new Map(registered.map((person) => [person.alias, person]))
const employeesByAlias = new Map(reference.employees.map((employee) => [employee.alias, employee]))
if (employeesByAlias.size !== 17) throw new HarnessError('CONFIGURATION', `GAS05 source has ${employeesByAlias.size} unique SALARY people, expected 17.`)

const blankOrZero = (value: string | null | undefined) => value === null || value === undefined || value.trim() === '' || Number(value) === 0
const moneyInputs: Array<Record<string, unknown>> = []
const allowanceInputs: AllowanceInput[] = []
for (const employee of reference.employees) {
  const key = `${employee.alias}-P`
  const contract = contractByKey.get(key)
  const person = personByAlias.get(employee.alias)
  if (!contract || !person) throw new HarnessError('CONFIGURATION', `GAS05 contract/person readback is missing ${key}.`)
  const cells = employee.money_inputs
  const cents = (column: string) => cells[column]?.value ?? null
  const d = cents('D')
  const expectedAllowance = expectedAmounts.get(employee.alias)
  if (expectedAllowance === undefined ? !blankOrZero(d) : Number(d) !== expectedAllowance) {
    throw new HarnessError('CONFIGURATION', `SALARY D${employee.salary_row} for ${employee.alias} is ${String(d)}; expected ${expectedAllowance === undefined ? 'blank or zero' : expectedAllowance}.`)
  }
  for (const column of ['BB', 'BC', 'BE'] as const) {
    if (!blankOrZero(cents(column))) throw new HarnessError('CONFIGURATION', `SALARY ${column}${employee.salary_row} for ${employee.alias} must be blank/zero by the ruling.`)
  }
  for (const column of ['BF', 'BG', 'BH', 'BI', 'BN'] as const) {
    if (!blankOrZero(cents(column))) throw new HarnessError('CONFIGURATION', `SALARY ${column}${employee.salary_row} for ${employee.alias} must be blank/zero by the ruling.`)
  }
  const expectedSs = ssAliases.has(employee.alias) ? 21.75 : 0
  if (Number(cents('BK') || 0) !== expectedSs) throw new HarnessError('CONFIGURATION', `SALARY BK${employee.salary_row} for ${employee.alias} differs from the SS-BK convention.`)
  const expectedAdvance = advanceAmounts.get(employee.alias)
  if (expectedAdvance === undefined ? !blankOrZero(cents('BL')) : Number(cents('BL')) !== expectedAdvance) {
    throw new HarnessError('CONFIGURATION', `SALARY BL${employee.salary_row} for ${employee.alias} differs from CONVENTION ADV-BL.`)
  }
  const rate = cents('C')
  const expectedMonthlySource = employee.alias === 'G11' ? 300 : 290
  const expectedContractRate = contract.attendanceType === 'يوميات' ? 14 : expectedMonthlySource
  if (!rate || Number(rate) !== expectedMonthlySource) {
    throw new HarnessError('DATABASE', `SALARY C${employee.salary_row} differs from the monthly source amount for ${employee.alias}.`)
  }
  if (contract.payRateKind !== (contract.attendanceType === 'يوميات' ? 'daily' : 'monthly')
    || Number(contract.payRate) !== expectedContractRate) {
    throw new HarnessError('DATABASE', `E-3 contract pay rate for ${employee.alias} does not match its attendance/pay model convention.`)
  }
  const keyCells = Object.fromEntries(Object.keys(cells).map((column) => [column, {
    value: cents(column),
    sourceCell: cells[column]?.source?.cell ?? `SALARY!${column}${employee.salary_row}`,
    formula: cells[column]?.formula ?? null,
    header: cells[column]?.header ?? null,
  }]))
  moneyInputs.push({ alias: employee.alias, contractKey: key, contractId: contract.id, isPrimary: contract.isPrimary,
    attendanceType: contract.attendanceType, payRate: contract.payRate, payRateKind: contract.payRateKind,
    salaryRow: employee.salary_row, sourceMoneyInputs: keyCells,
    start: contract.effectiveFrom, end: contract.effectiveTo,
    sickRecordsFromInput: employee.sick_records ?? [], annualLeaveRecordsFromInput: employee.annual_leave_records ?? [] })
  if (expectedAllowance !== undefined) {
    if (contract.attendanceType !== 'شفتات') throw new HarnessError('CONFIGURATION', `GAS05 daily-wage contract ${employee.alias} must not receive general allowance.`)
    allowanceInputs.push({ alias: employee.alias, contractKey: key, contractId: contract.id, salaryRow: employee.salary_row,
      jobNumber: person.jobNumber, amount: Number(expectedAllowance).toFixed(4), sourceCell: cells.D?.source?.cell ?? `SALARY!D${employee.salary_row}` })
  }
}
if (allowanceInputs.length !== 12 || [...expectedAmounts.keys()].some((alias) => !contractByKey.has(`${alias}-P`))) {
  throw new HarnessError('CONFIGURATION', `GAS05 expects exactly twelve general allowances on the shift contracts; found ${allowanceInputs.length}.`)
}

const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const query = (sql: string, key: string) => readonlyQuery(sql, { name: `gas05-allowances-${key}`, config }).result.trim()
const contractIds = contractOutput.contracts.map((contract) => quote(contract.id)).join(',')
const readbackSql = `
  SELECT coalesce(json_agg(json_build_object(
    'contractId',ec.id,'alias',right(p.name_ar,3),'personId',p.id,'jobNumber',p.master_job_number,
    'jobTitle',jt.name_ar,'attendanceType',ec.attendance_type,'payRate',ec.pay_rate::text,'payRateKind',ec.pay_rate_kind,'isPrimary',ec.is_primary,
    'effectiveFrom',ec.effective_from::text,'effectiveTo',ec.effective_to::text,
    'allowances',coalesce((SELECT json_agg(json_build_object('id',ca.id,'scope',ca.scope,'amount',ca.amount::text,
      'validFrom',ca.valid_from::text,'validTo',ca.valid_to::text,'note',ca.note,'createdBy',ca.created_by)
      ORDER BY ca.scope,ca.valid_from,ca.id) FROM contract_allowance ca WHERE ca.employment_contract_id=ec.id),'[]'::json)
  ) ORDER BY p.master_job_number,ec.created_at,ec.id),'[]'::json)::text
  FROM employment_contract ec JOIN person p ON p.id=ec.person_id JOIN job_title jt ON jt.id=ec.job_title_id
  WHERE ec.id IN (${contractIds})
`
const readRows = () => JSON.parse(query(readbackSql, 'contract-money-and-allowance-readback')) as ContractReadback[]
const before = readRows()
if (before.length !== 17) throw new HarnessError('DATABASE', `Allowance SQL readback returned ${before.length} contracts, expected 17.`)
const existing = before.flatMap((contract) => contract.allowances.map((allowance) => ({ contractId: contract.contractId, ...allowance })))
const expectedByContract = new Map(allowanceInputs.map((item) => [item.contractId, item]))
if (existing.some((row) => !expectedByContract.has(row.contractId)) || existing.length > allowanceInputs.length) {
  throw new HarnessError('DATABASE', `Unexpected pre-existing allowance on a GAS05 contract: ${JSON.stringify(existing)}.`)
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
      reason: `QA client input — SALARY!${item.sourceCell} (Attarat GAS May 2026 coverage)`,
      note: `SALARY!${item.sourceCell}; CONVENTION general allowance on the contract; prorate under the active GAS05 profile.`,
    }, { config, ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1-gas05-e3-first-general-allowance' } : {}) })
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
if (after.length !== 17) throw new HarnessError('DATABASE', `Final GAS05 allowance readback returned ${after.length} contracts.`)
const contractMoneyInputs = moneyInputs.map((item) => {
  const contract = after.find((row) => row.contractId === item.contractId)
  if (!contract) throw new HarnessError('DATABASE', `Final contract money input row is missing for ${String(item.contractKey)}.`)
  const rows = contract.allowances
  const expected = expectedByContract.get(contract.contractId)
  if (contract.isPrimary !== true || contract.effectiveFrom !== startDate || contract.effectiveTo !== null
    || contract.attendanceType !== item.attendanceType || contract.payRateKind !== item.payRateKind
    || Number(contract.payRate) !== Number(item.payRate)) {
    throw new HarnessError('DATABASE', `E-3 money-input contract readback differs for ${String(item.alias)}: ${JSON.stringify(contract)}.`)
  }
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
  convention: 'Only the D general allowance is entered on the twelve شفتات contracts: G01/G03/G04/G07/G08/G09/G10/G14/G15/G16/G17 = 40 JOD; G11 = 50 JOD. Daily-wage contracts receive no allowance. No personal allowance, bonus, salary differences, deductions, sick or annual leave is entered. G14 sick sheet has 48 hours without dates; it remains unentered.',
  date: { validFrom: startDate, validTo: null, proration: 'active site rule closest supported is worked_days ÷ pattern_days; GAS1 denominator 13 and GAS2 denominator 12. User requested positive-basic days; no such numerator is offered.' },
  countBefore: existing.length,
  countAfter: after.reduce((count, contract) => count + contract.allowances.length, 0),
  entered: outcomes,
  contractMoneyInputs,
  readback: after.map((contract) => ({ contractId: contract.contractId, alias: contract.alias, jobNumber: contract.jobNumber,
    attendanceType: contract.attendanceType, payRate: contract.payRate, payRateKind: contract.payRateKind, allowances: contract.allowances })),
  sqlEvidence: 'One aggregate preflight and one aggregate final per-contract SQL readback; included in system/world.json.',
}
const outputPath = path.join(config.runDir, 'data/stage1-gas05-allowances-readback.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS GAS05 E-3 allowances ${JSON.stringify({ database, contracts: contractMoneyInputs.length, allowanceRows: result.countAfter, actor: result.actor, output: 'data/stage1-gas05-allowances-readback.json' })}\n`)
