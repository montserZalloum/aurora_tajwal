import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { e3 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

type MoneyField = { value?: string | null; source?: { cell?: string } }
type SourceContract = { contract_key: string; salary_row: number; salary_money_columns: Record<string, MoneyField> }
type Employee = { alias: string; contracts: SourceContract[] }
type SetupContract = { alias: string; contractKey: string; contractId: string; salaryRow: number; role: string; inputRate: string; payRate: string; effectiveFrom: string }
type RegisteredPerson = { alias: string; jobNumber: string }
type AllowanceInput = {
  alias: string; contractKey: string; contractId: string; salaryRow: number; jobNumber: string; amount: string; salaryCell: string
}

const config = loadConfig()
assertGuardedDatabase(config)
const expectedDb = 'tajwal_qa_cemo_202607'
if (config.expectedDb !== expectedDb || config.apiPort !== 3590 || config.appPort !== 4763) {
  throw new HarnessError('CONFIGURATION', 'CEMO allowance entry requires the guarded CEMO stack on 3590/4763.')
}
const runDir = config.runDir
const reference = JSON.parse(readFileSync(path.resolve(runDir, '../../reference/employees.json'), 'utf8')) as { employees: Employee[] }
const setup = JSON.parse(readFileSync(path.join(runDir, 'data/stage1-payroll-setup-readback.json'), 'utf8')) as { contractResults: SetupContract[] }
const registeredPeople = JSON.parse(readFileSync(path.join(runDir, 'data/registered-people.json'), 'utf8')) as RegisteredPerson[]
if (reference.employees.length !== 14 || setup.contractResults.length !== 19 || registeredPeople.length !== 14) {
  throw new HarnessError('CONFIGURATION', `CEMO allowance input expected 14 people / 19 accepted contracts; got ${reference.employees.length}/${setup.contractResults.length}/${registeredPeople.length}.`)
}
const contractByKey = new Map(setup.contractResults.map((contract) => [contract.contractKey, contract]))
const jobNumberByAlias = new Map(registeredPeople.map((person) => [person.alias, person.jobNumber]))
const contractInputs = reference.employees.flatMap((employee) => employee.contracts.map((contract) => ({ employee, contract })))
const allowances: AllowanceInput[] = []
const notApplied: Array<Record<string, unknown>> = []
for (const { employee, contract } of contractInputs) {
  const dValue = contract.salary_money_columns.D?.value
  const bbValue = contract.salary_money_columns.BB?.value
  const bcValue = contract.salary_money_columns.BC?.value
  if ((bbValue !== null && bbValue !== undefined && bbValue.trim() !== '' && Number(bbValue) !== 0)
    || (bcValue !== null && bcValue !== undefined && bcValue.trim() !== '' && Number(bcValue) !== 0)) {
    throw new HarnessError('CONFIGURATION', `Unexpected personal/bonus allowance in ${employee.alias} SALARY row ${contract.salary_row}; the ruling requires BB/BC blank.`)
  }
  if (dValue === null || dValue === undefined || dValue.trim() === '' || Number(dValue) <= 0) continue
  const key = `${employee.alias}-R${contract.salary_row}`
  const accepted = contractByKey.get(key)
  if (!accepted) {
    if (key !== 'C12-R47') throw new HarnessError('CONFIGURATION', `No created E-3 contract matches source allowance row ${key}.`)
    notApplied.push({
      alias: employee.alias, contractKey: key, salaryRow: contract.salary_row, salaryCell: contract.salary_money_columns.D?.source?.cell ?? `D${contract.salary_row}`,
      amount: dValue, reason: 'C12 S was refused by E-3 because person/site/department/title/period matched C12 P; no alternate path was named, so the user-ruling one-primary-contract fallback leaves no second contract to receive this input.',
    })
    continue
  }
  const jobNumber = jobNumberByAlias.get(employee.alias)
  if (!jobNumber) throw new HarnessError('CONFIGURATION', `No registered CEMO person exists for allowance ${key}.`)
  allowances.push({
    alias: employee.alias, contractKey: key, contractId: accepted.contractId,
    salaryRow: contract.salary_row, jobNumber, amount: Number(dValue).toFixed(4),
    salaryCell: contract.salary_money_columns.D?.source?.cell ?? `D${contract.salary_row}`,
  })
}
if (allowances.length !== 11 || notApplied.length !== 1 || notApplied[0]?.contractKey !== 'C12-R47') {
  throw new HarnessError('CONFIGURATION', `Expected 11 applicable D allowances and one C12-S fallback row; got ${allowances.length}/${notApplied.length}.`)
}

const contractIds = setup.contractResults.map((contract) => `'${contract.contractId.replaceAll("'", "''")}'`).join(',')
const readbackSql = `
  SELECT coalesce(json_agg(json_build_object(
    'contractId',ec.id,'personName',p.name_ar,'jobNumber',p.master_job_number,'alias',right(p.name_ar,3),
    'contractTitle',jt.name_ar,'scope',ca.scope,'amount',ca.amount::text,'validFrom',ca.valid_from::text,'validTo',ca.valid_to::text,'note',ca.note,'createdBy',ca.created_by
  ) ORDER BY p.master_job_number,ec.is_primary DESC,ec.created_at,ca.scope),'[]'::json)::text
  FROM employment_contract ec
  JOIN person p ON p.id=ec.person_id
  JOIN job_title jt ON jt.id=ec.job_title_id
  LEFT JOIN contract_allowance ca ON ca.employment_contract_id=ec.id
  WHERE ec.id IN (${contractIds})
`
const readRows = () => JSON.parse(readonlyQuery(readbackSql, { name: 'cemo-stage1-allowance-readback', config }).result.trim()) as Array<Record<string, unknown>>
const currentRows = readRows()
const existingByContract = new Map<string, Array<Record<string, unknown>>>()
for (const row of currentRows) {
  if (row.scope === null) continue
  const key = String(row.contractId)
  existingByContract.set(key, [...(existingByContract.get(key) ?? []), row])
}
const extraExisting = [...existingByContract.keys()].filter((contractId) => !allowances.some((item) => item.contractId === contractId))
if (extraExisting.length) throw new HarnessError('DATABASE_GUARD', `Unexpected allowance rows exist on CEMO contracts: ${extraExisting.join(',')}.`)
for (const item of allowances) {
  const existing = existingByContract.get(item.contractId) ?? []
  if (existing.length > 1) throw new HarnessError('DATABASE_GUARD', `More than one allowance row exists on ${item.contractKey}.`)
  if (existing.length === 1 && (existing[0]?.scope !== 'general' || Number(existing[0]?.amount) !== Number(item.amount) || existing[0]?.validFrom !== '2026-07-01')) {
    throw new HarnessError('DATABASE_GUARD', `Existing allowance for ${item.contractKey} differs from SALARY!${item.salaryCell}: ${JSON.stringify(existing[0])}.`)
  }
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-133' })
const outcomes: Array<Record<string, unknown>> = []
try {
  const hr = await loginAs(context, 'U-133', config)
  for (const [index, item] of allowances.entries()) {
    if (existingByContract.has(item.contractId)) {
      outcomes.push({ alias: item.alias, contractKey: item.contractKey, sourceCell: `SALARY!${item.salaryCell}`, scope: 'general', amount: item.amount, validFrom: '2026-07-01', status: 'already_saved' })
      continue
    }
    const result = await e3.addAllowance(hr, {
      person: item.jobNumber,
      contract: item.contractId,
      scope: 'general',
      amount: item.amount,
      validFrom: '2026-07-01',
      reason: `QA client input — SALARY!${item.salaryCell} (Cementra Other July 2026 coverage)`,
      note: `SALARY!${item.salaryCell}; general allowance per CEMO CONVENTION; source input, not a product adjustment.`,
    }, {
      config,
      ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1-e3-cemo-first-general-allowance' } : {}),
    }) as { status?: number; json?: unknown }
    if ((result.status ?? 0) < 200 || (result.status ?? 0) >= 300) {
      throw new ProductError('API_NON_2XX', `E-3 allowance creation returned HTTP ${result.status} for ${item.contractKey} SALARY!${item.salaryCell}.`, { status: result.status })
    }
    outcomes.push({ alias: item.alias, contractKey: item.contractKey, sourceCell: `SALARY!${item.salaryCell}`, scope: 'general', amount: item.amount, validFrom: '2026-07-01', status: result.status })
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const rows = readRows()
const actual = rows.filter((row) => row.scope !== null)
if (actual.length !== allowances.length) throw new HarnessError('DATABASE_GUARD', `CEMO allowance readback expected ${allowances.length} rows and found ${actual.length}.`)
for (const row of actual) {
  const input = allowances.find((item) => item.contractId === String(row.contractId))
  if (!input || row.scope !== 'general' || Number(row.amount) !== Number(input.amount) || row.validFrom !== '2026-07-01') {
    throw new HarnessError('DATABASE_GUARD', `E-3 allowance readback does not match CEMO contract money input: ${JSON.stringify(row)}.`)
  }
}
const contractMoneyInputs = setup.contractResults.map((contract) => {
  const employee = reference.employees.find((person) => person.alias === contract.alias)
  const sourceContract = employee?.contracts.find((row) => row.salary_row === contract.salaryRow)
  const allowance = actual.find((row) => row.contractId === contract.contractId)
  return {
    alias: contract.alias, contractKey: contract.contractKey, contractId: contract.contractId,
    role: contract.role, salaryRow: contract.salaryRow, payRateJodPerHour: contract.payRate,
    salaryRateCell: sourceContract?.salary_money_columns.C?.source?.cell ?? `C${contract.salaryRow}`,
    allowanceInputD: sourceContract?.salary_money_columns.D?.value ?? null,
    savedGeneralAllowanceJod: allowance?.amount ?? null,
    personalAllowanceBB: sourceContract?.salary_money_columns.BB?.value ?? null,
    bonusAllowanceBC: sourceContract?.salary_money_columns.BC?.value ?? null,
    effectiveFrom: contract.effectiveFrom,
  }
})
if (contractMoneyInputs.length !== 19 || contractMoneyInputs.some((item) => item.savedGeneralAllowanceJod !== null && Number(item.savedGeneralAllowanceJod) !== Number(item.allowanceInputD))) {
  throw new HarnessError('DATABASE_GUARD', 'Contract money-input readback does not match the 19 created E-3 contracts.')
}
const result = {
  database: expectedDb,
  actor: 'U-133 / HR owning role',
  path: 'E-3 contract → recurring allowances → add allowance',
  convention: 'D general allowance is 25 JOD only on each accepted contract whose SALARY D is 25; blank D means none. BB personal and BC bonus are blank and were not entered.',
  countBefore: currentRows.filter((row) => row.scope !== null).length,
  countAfter: actual.length,
  entered: outcomes,
  notApplied,
  contractMoneyInputs,
  readback: actual,
  sqlEvidence: 'CEMO contract-scoped SQL readback; full values are copied to world.json before the snapshot.',
}
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage1-cemo-allowances-readback.json'), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: result.database, actor: result.actor, countBefore: result.countBefore, countAfter: result.countAfter, entered: result.entered, notApplied: result.notApplied }, null, 2)}\n`)
