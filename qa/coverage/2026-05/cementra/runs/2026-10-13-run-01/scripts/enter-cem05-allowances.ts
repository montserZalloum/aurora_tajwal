import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { e3 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

type Cell = { value?: string | null; source?: { cell?: string } }
type SourcePerson = { alias: string; salary_row: number; salary_money_columns: Record<string, Cell> }
type Contract = { alias: string; contractId: string; salaryRow: number; contractStart: string; attendanceType: string; inputRate: string }
type RegisteredPerson = { alias: string; jobNumber: string }

const config = loadConfig(); assertGuardedDatabase(config)
const runDir = config.runDir
const db = 'tajwal_qa_cem05_202605'
if (config.expectedDb !== db || config.apiPort !== 3600 || config.appPort !== 4773) throw new HarnessError('CONFIGURATION', 'CEM05 E-3 allowances require the guarded May DB on 3600/4773.')
const source = JSON.parse(readFileSync(path.resolve(runDir, '../../reference/employees.json'), 'utf8')) as { employees: SourcePerson[] }
const payroll = JSON.parse(readFileSync(path.join(runDir, 'data/stage1-cementra-payroll-setup-readback.json'), 'utf8')) as { database: string; contractResults: Contract[] }
const registered = JSON.parse(readFileSync(path.join(runDir, 'data/registered-people.json'), 'utf8')) as RegisteredPerson[]
if (payroll.database !== db || payroll.contractResults.length !== 60 || registered.length !== 60) throw new HarnessError('DATABASE_GUARD', 'E-3 allowance setup requires the exact 60-contract Cementra payroll world.')
const sourceByAlias = new Map(source.employees.filter((person) => person.alias !== 'M61').map((person) => [person.alias, person]))
const contractByAlias = new Map(payroll.contractResults.map((contract) => [contract.alias, contract]))
const jobByAlias = new Map(registered.map((person) => [person.alias, person.jobNumber]))
const expectations = [
  ...['M12','M20','M25','M33','M34'].map((alias) => ({ alias, scope: 'general', column: 'D', expected: '25.0000' })),
  { alias: 'M03', scope: 'personal', column: 'BB', expected: '60.0000' },
  { alias: 'M47', scope: 'personal', column: 'BB', expected: '40.0000' },
  { alias: 'M56', scope: 'personal', column: 'BB', expected: '32.0000' },
] as const
const inputs = expectations.map((item) => {
  const sourcePerson = sourceByAlias.get(item.alias)
  const contract = contractByAlias.get(item.alias)
  const jobNumber = jobByAlias.get(item.alias)
  const cell = sourcePerson?.salary_money_columns[item.column]
  if (!sourcePerson || !contract || !jobNumber || !cell || Number(cell.value) !== Number(item.expected)) throw new HarnessError('CONFIGURATION', `CEM05 ${item.alias} SALARY!${item.column} and contract do not match the allowance ruling.`)
  return { ...item, amount: item.expected, sourceCell: cell.source?.cell ?? `${item.column}${sourcePerson.salary_row}`, salaryRow: sourcePerson.salary_row, contractId: contract.contractId, jobNumber, validFrom: contract.contractStart }
})
for (const alias of ['M17','M59']) {
  const cell = sourceByAlias.get(alias)?.salary_money_columns.D
  if (cell?.value !== null && cell?.value !== undefined && cell.value.trim() !== '') throw new HarnessError('CONFIGURATION', `${alias} SALARY D was expected blank under OR-10.`)
}

const ids = inputs.map((item) => `'${item.contractId.replaceAll("'", "''")}'`).join(',')
const readRows = () => JSON.parse(readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('contractId',ec.id,'jobNumber',p.master_job_number,'scope',ca.scope,'amount',ca.amount::text,
    'validFrom',ca.valid_from::text,'validTo',ca.valid_to::text,'note',ca.note,'createdBy',ca.created_by) ORDER BY p.master_job_number,ca.scope),'[]'::json)::text
  FROM employment_contract ec JOIN person p ON p.id=ec.person_id LEFT JOIN contract_allowance ca ON ca.employment_contract_id=ec.id
  WHERE ec.id IN (${ids})
`, { name: 'cem05-e3-allowance-readback', config }).result.trim()) as Array<Record<string, unknown>>
const existing = readRows().filter((row) => row.scope !== null)
for (const row of existing) {
  const expected = inputs.find((item) => item.contractId === row.contractId && item.scope === row.scope)
  if (!expected || Number(row.amount) !== Number(expected.amount) || row.validFrom !== expected.validFrom) throw new HarnessError('DATABASE_GUARD', `Existing CEM05 allowance does not match the ruling: ${JSON.stringify(row)}.`)
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-133' })
const outcomes: Array<Record<string, unknown>> = []
try {
  const hr = await loginAs(context, 'U-133', config)
  for (const [index, item] of inputs.entries()) {
    if (existing.some((row) => row.contractId === item.contractId && row.scope === item.scope)) {
      outcomes.push({ ...item, status: 'already_saved' }); continue
    }
    const result = await e3.addAllowance(hr, {
      person: item.jobNumber, contract: item.contractId, scope: item.scope, amount: item.amount, validFrom: item.validFrom,
      reason: `QA client input — SALARY!${item.sourceCell} (${item.scope} allowance, Cementra May 2026 coverage)`,
      note: `CONVENTION: SALARY!${item.sourceCell}; ${item.scope} allowance. Amount copied from Cementra May 2026 input.`,
    }, { config, ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1-e3-cem05-first-allowance' } : {}) }) as { status?: number }
    if ((result.status ?? 0) < 200 || (result.status ?? 0) >= 300) throw new ProductError('API_NON_2XX', `E-3 allowance creation returned HTTP ${result.status} for ${item.alias} SALARY!${item.sourceCell}.`, { status: result.status })
    outcomes.push({ ...item, status: result.status })
  }
} finally { await closeContext(context); await browser.close() }

const readback = readRows().filter((row) => row.scope !== null)
if (readback.length !== inputs.length) throw new HarnessError('DATABASE_GUARD', `CEM05 allowance readback expected ${inputs.length} rows; found ${readback.length}.`)
for (const item of inputs) if (!readback.some((row) => row.contractId === item.contractId && row.scope === item.scope && Number(row.amount) === Number(item.amount) && row.validFrom === item.validFrom)) throw new HarnessError('DATABASE_GUARD', `CEM05 allowance readback does not match SALARY!${item.sourceCell}.`)
const result = {
  database: db, actor: 'U-133 / HR owning role', path: 'E-3 contract → recurring allowances → add allowance',
  convention: 'CONVENTION: general D=25 for M12/M20/M25/M33/M34; personal BB=60/40/32 for M03/M47/M56; M17/M59 D blank despite manual BA so no general allowance; no bonus. Valid from each contract start. A-10 applies the recorded closest available proration.',
  countBefore: existing.length, countAfter: readback.length, entered: outcomes,
  notEntered: [{ alias: 'M17', salaryCell: 'D44', reason: 'Blank D; BA is a manual workbook cell and OR-10 rules no allowance entry.' }, { alias: 'M59', salaryCell: 'D86', reason: 'Blank D; BA is a manual workbook cell and OR-10 rules no allowance entry.' }],
  moneyInputs: inputs, readback,
}
const out = path.join(runDir, 'data/stage1-cem05-allowances-readback.json')
mkdirSync(path.dirname(out), { recursive: true, mode: 0o700 }); writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS CEM05 E-3 allowances ${JSON.stringify({ database: db, actor: result.actor, countBefore: result.countBefore, countAfter: result.countAfter, allowances: inputs.length, output: 'data/stage1-cem05-allowances-readback.json' })}\n`)
