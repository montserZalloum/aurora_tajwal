import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { e3 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

type ContractInput = { contractKey: string; alias: string; salaryRow: number; role: 'primary' | 'second'; jobTitle: string; attendanceType: string; payRateJodPerHour: string }
type Mapping = { people: Array<{ alias: string; contracts: ContractInput[] }> }
type RegisteredPerson = { alias: string; jobNumber: string; personId: string }
type ContractRow = { id: string; jobTitle: string; payRate: string; payRateKind: string; attendanceType: string; isPrimary: boolean; effectiveFrom: string }

const config = loadConfig()
assertGuardedDatabase(config)
const expectedDb = 'tajwal_qa_cemo_202607'
const site = 'سمنترا — الأقسام الأخرى'
const department = 'الراجحي-اقسام'
const start = '2026-07-01'
if (config.expectedDb !== expectedDb || config.apiPort !== 3590 || config.appPort !== 4763) throw new HarnessError('CONFIGURATION', 'CEMO concurrent-contract probe requires DB tajwal_qa_cemo_202607 and ports 3590/4763.')
const map = JSON.parse(readFileSync(path.join(config.runDir, 'data/cemo-setup-map.json'), 'utf8')) as Mapping
const people = JSON.parse(readFileSync(path.join(config.runDir, 'data/registered-people.json'), 'utf8')) as RegisteredPerson[]
const person = people.find((item) => item.alias === 'C01')
const c01 = map.people.find((item) => item.alias === 'C01')
const primary = c01?.contracts.find((item) => item.role === 'primary')
const second = c01?.contracts.find((item) => item.role === 'second')
if (!person?.jobNumber || !person.personId || !primary || !second) throw new HarnessError('CONFIGURATION', 'C01 registered identity or primary/second SALARY rows are missing.')
const esc = (value: string) => value.replaceAll("'", "''")
const query = (sql: string, name: string) => readonlyQuery(sql, { name: `cemo-concurrent-${name}`, config }).result.trim()
const readContracts = (): ContractRow[] => JSON.parse(query(`
  SELECT coalesce(json_agg(json_build_object('id',ec.id,'jobTitle',jt.name_ar,'payRate',ec.pay_rate::text,
    'payRateKind',ec.pay_rate_kind,'attendanceType',ec.attendance_type,'isPrimary',ec.is_primary,
    'effectiveFrom',ec.effective_from::text) ORDER BY ec.is_primary DESC,ec.created_at),'[]'::json)::text
  FROM employment_contract ec JOIN person p ON p.id=ec.person_id JOIN site s ON s.id=ec.site_id
  JOIN department d ON d.id=ec.department_id JOIN job_title jt ON jt.id=ec.job_title_id
  WHERE p.master_job_number='${esc(person.jobNumber)}' AND s.name_ar='${esc(site)}' AND d.name_ar='${esc(department)}'
    AND ec.effective_from=DATE '${start}' AND ec.status='active'
`, 'contracts')) as ContractRow[]
const find = (rows: ContractRow[], row: ContractInput): ContractRow | undefined => rows.find((contract) =>
  contract.jobTitle === row.jobTitle && Number(contract.payRate) === Number(row.payRateJodPerHour)
  && contract.attendanceType === row.attendanceType && contract.effectiveFrom === start
  && contract.isPrimary === (row.role === 'primary'))

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-133' })
let result: Record<string, unknown>
try {
  const hr = await loginAs(context, 'U-133', config)
  let contracts = readContracts()
  if (!find(contracts, primary)) {
    const created = await e3.createContract(hr, {
      person: person.jobNumber, personId: person.personId, site, department, jobTitle: primary.jobTitle,
      attendanceType: primary.attendanceType, payRate: primary.payRateJodPerHour,
      effectiveFrom: start, isPrimary: true,
    }, { config, evidence: 'shot', evidenceKey: 'stage1-e3-c01-primary-concurrent-probe' })
    if (created.status < 200 || created.status >= 300) throw new ProductError('API_NON_2XX', `E-3 C01 primary contract returned HTTP ${created.status}.`, { status: created.status, payload: created.json })
    contracts = readContracts()
  }
  const primarySaved = find(contracts, primary)
  if (!primarySaved) throw new HarnessError('DATABASE_GUARD', 'C01 primary contract did not read back from E-3.')

  const beforeSecond = find(contracts, second)
  let attempted: Record<string, unknown> | null = null
  let dialogText = ''
  let alerts: string[] = []
  if (!beforeSecond) {
    const response = await e3.createContract(hr, {
      person: person.jobNumber, personId: person.personId, site, department, jobTitle: second.jobTitle,
      attendanceType: second.attendanceType, payRate: second.payRateJodPerHour,
      effectiveFrom: start, isPrimary: false,
    }, { config, evidence: 'shot', evidenceKey: 'stage1-e3-c01-second-contract-probe' })
    attempted = { status: response.status, json: response.json }
    const dialog = hr.getByTestId('dialog-add-contract')
    if (await dialog.isVisible().catch(() => false)) dialogText = (await dialog.innerText()).replace(/\s+/g, ' ').trim()
    alerts = (await hr.locator('[role="alert"]').allInnerTexts()).map((text) => text.replace(/\s+/g, ' ').trim()).filter(Boolean)
    contracts = readContracts()
  }
  const secondSaved = find(contracts, second)
  const allowed = Boolean(secondSaved)
  const refusalMessage = allowed ? null : [dialogText, ...alerts].filter(Boolean).join(' | ')
  result = {
    database: expectedDb,
    actor: 'U-133 / HR owning role',
    path: 'E-3 / e3.createContract on the same person, site, department, attendance type, and effective date; distinct source job titles; second marked non-primary.',
    sourceRows: { primary: primary.salaryRow, second: second.salaryRow },
    savedPrimary: primarySaved,
    secondAttempt: attempted,
    secondSaved: secondSaved ?? null,
    allowed,
    refusal: allowed ? null : { exactVisibleMessage: refusalMessage, alertTexts: alerts, pathNamedBySystem: null, attemptedFollowUpPath: null },
    resolution: allowed
      ? 'Create all six source-designated secondary contracts and assign them to the evening KK pattern.'
      : 'Stop to inspect the returned refusal and follow any named E-3 path before deciding the ruled one-primary fallback.',
  }
} finally {
  await closeContext(context)
  await browser.close()
}
const outputPath = path.join(config.runDir, 'data/two-contract-probe.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
