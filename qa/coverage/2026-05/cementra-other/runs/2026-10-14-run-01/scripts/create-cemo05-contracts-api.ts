import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { e3 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

type ContractInput = {
  contractKey: string
  alias: string
  salaryRow: number
  role: 'primary' | 'second'
  rawJobTitle: string
  jobTitle: string
  attendanceType: string
  payRateJodPerHour: string
  allowanceGeneralJod: string | null
  deviceWorkCode: 'CEMO-P' | 'CEMO-S'
  contractStart: string
  contractEnd: null
}
type SetupMap = { database: string; people: Array<{ alias: string; contracts: ContractInput[] }> }
type RegisteredPerson = { alias: string; personId: string; jobNumber: string }
type ContractReadback = {
  id: string
  personId: string
  alias: string
  contractKey: string
  contractRole: string
  jobTitle: string
  attendanceType: string
  payRate: string
  payRateKind: string
  isPrimary: boolean
  effectiveFrom: string
  effectiveTo: string | null
  workPackageId: string | null
  deviceWorkCode: string | null
  supersedesContractId: string | null
}

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_cemo05_202605'
const siteName = 'سمنترا — الأقسام الأخرى'
const departmentName = 'الراجحي-اقسام'
const hrLogin = 'QA-CEMO05-HR'
const startDate = '2026-05-01'
if (config.expectedDb !== database || config.apiPort !== 3610 || config.appPort !== 4783) {
  throw new HarnessError('CONFIGURATION', 'CEMO05 create-time work-code setup requires the guarded 3610/4783 stack.')
}
const setup = JSON.parse(readFileSync(path.join(config.runDir, 'data/cemo05-setup-map.json'), 'utf8')) as SetupMap
const registered = JSON.parse(readFileSync(path.join(config.runDir, 'data/registered-people.json'), 'utf8')) as RegisteredPerson[]
if (setup.database !== database || setup.people.length !== 10 || registered.length !== 10) {
  throw new HarnessError('CONFIGURATION', 'CEMO05 create-time work-code setup needs the ten-person setup map and G-29 onboarding readback.')
}
const inputs = setup.people.flatMap((person) => person.contracts)
if (inputs.length !== 12 || inputs.some((row) => row.contractStart !== startDate || row.contractEnd !== null
  || row.deviceWorkCode !== (row.role === 'primary' ? 'CEMO-P' : 'CEMO-S'))) {
  throw new HarnessError('CONFIGURATION', 'CEMO05 contract rows must have 12 May 1 starts, no ends and create-time P/S work codes.')
}
const registeredByAlias = new Map(registered.map((person) => [person.alias, person]))
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const query = (sql: string, key: string) => readonlyQuery(sql, { name: `cemo05-contract-create-${key}`, config }).result.trim()
const siteIds = JSON.parse(query(`
  SELECT json_build_object('site',s.id,'department',d.id)::text
  FROM site s JOIN department d ON d.site_id=s.id JOIN client c ON c.id=s.client_id
  WHERE c.name_ar='شركة سمنترا (Cementra)' AND s.name_ar=${quote(siteName)} AND d.name_ar=${quote(departmentName)}
`, 'site-department-ids')) as { site: string; department: string }
const readExpected = (personId: string, source: ContractInput): ContractReadback[] => JSON.parse(query(`
  SELECT coalesce(json_agg(json_build_object('id',ec.id,'personId',ec.person_id,'alias',p.name_ar,
    'contractKey','${source.contractKey}','contractRole','${source.role}','jobTitle',jt.name_ar,
    'attendanceType',ec.attendance_type,'payRate',ec.pay_rate::text,'payRateKind',ec.pay_rate_kind,
    'isPrimary',ec.is_primary,'effectiveFrom',ec.effective_from::text,'effectiveTo',ec.effective_to::text,
    'workPackageId',ec.work_package_id,'deviceWorkCode',ec.device_work_code,
    'supersedesContractId',ec.supersedes_contract_id) ORDER BY ec.created_at),'[]'::json)::text
  FROM employment_contract ec JOIN person p ON p.id=ec.person_id JOIN job_title jt ON jt.id=ec.job_title_id
  WHERE ec.person_id=${quote(personId)} AND ec.site_id=${quote(siteIds.site)} AND ec.department_id=${quote(siteIds.department)}
    AND jt.name_ar=${quote(source.jobTitle)} AND ec.effective_from=DATE '${startDate}' AND ec.status='active'
`, `contract-readback-${source.contractKey}`)) as ContractReadback[]
const saveData = (name: string, value: unknown) => {
  const output = path.join(config.runDir, 'data', name)
  mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
  writeFileSync(output, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: hrLogin })
const completed: Array<Record<string, unknown>> = []
let e3VisibleReadback: unknown = null
try {
  const hr = await loginAs(context, hrLogin, config)
  for (const source of inputs) {
    const person = registeredByAlias.get(source.alias)
    if (!person?.personId || !person.jobNumber) throw new HarnessError('CONFIGURATION', `CEMO05 identity is missing for ${source.alias}.`)
    let rows = readExpected(person.personId, source)
    let result: Record<string, unknown> | null = null
    if (rows.length > 1) throw new HarnessError('DATABASE', `Duplicate active CEMO05 contract match for ${source.contractKey}.`)
    if (rows.length === 1) {
      const existing = rows[0]!
      if (existing.deviceWorkCode !== source.deviceWorkCode || Number(existing.payRate) !== Number(source.payRateJodPerHour)
        || existing.payRateKind !== 'daily' || existing.attendanceType !== 'يوميات' || existing.effectiveFrom !== startDate
        || existing.effectiveTo !== null || existing.workPackageId !== null || existing.supersedesContractId !== null
        || existing.isPrimary !== (source.role === 'primary')) {
        throw new HarnessError('DATABASE', `Existing CEMO05 contract is not an exact create-time match; refusing amend: ${JSON.stringify(existing)}.`)
      }
      completed.push({ ...existing, alias: source.alias, status: 'reused-exact-create-row' })
    } else {
      result = await e3.createContractWithDeviceWorkCode(hr, {
        person: person.jobNumber,
        personId: person.personId,
        site: siteName,
        department: departmentName,
        jobTitle: source.jobTitle,
        attendanceType: source.attendanceType,
        payRate: source.payRateJodPerHour,
        effectiveFrom: source.contractStart,
        isPrimary: source.role === 'primary',
        deviceWorkCode: source.deviceWorkCode,
      }, {
        config,
        ...(completed.length === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1-cemo05-e3-create-p-contract' }
          : completed.length === 1 ? { evidence: 'shot' as const, evidenceKey: 'stage1-cemo05-e3-create-s-contract' } : {}),
      }) as unknown as Record<string, unknown>
      if (typeof result.status !== 'number' || result.status < 200 || result.status >= 300) {
        throw new ProductError('API_NON_2XX', `E-3 create-time ${source.deviceWorkCode} returned HTTP ${String(result.status)} for ${source.contractKey}.`, { status: Number(result.status), payload: result.json })
      }
      rows = readExpected(person.personId, source)
      if (rows.length !== 1) throw new HarnessError('DATABASE', `E-3 create-time readback did not return one row for ${source.contractKey}.`)
      const saved = rows[0]!
      if (saved.deviceWorkCode !== source.deviceWorkCode || Number(saved.payRate) !== Number(source.payRateJodPerHour)
        || saved.payRateKind !== 'daily' || saved.attendanceType !== 'يوميات' || saved.effectiveFrom !== startDate
        || saved.effectiveTo !== null || saved.workPackageId !== null || saved.supersedesContractId !== null
        || saved.isPrimary !== (source.role === 'primary')) {
        throw new HarnessError('DATABASE', `E-3 create-time work-code readback differs for ${source.contractKey}: ${JSON.stringify(saved)}.`)
      }
      completed.push({ ...saved, alias: source.alias, result: result.json, status: 'created-with-work-code-in-POST' })
      saveData('cemo05-contract-create-readback.json', { database, actor: hrLogin, path: 'E-3 form plus E-3 POST create request', contracts: completed })
      process.stdout.write(`PASS CEMO05 E-3 ${source.contractKey} ${completed.length}/12 ${source.deviceWorkCode}\n`)
    }
    if (source.alias === 'O01') {
      e3VisibleReadback = await e3.readContracts(hr, {
        person: person.jobNumber, personId: person.personId, asOf: '2026-05-31',
      }, { config, evidence: 'shot', evidenceKey: 'stage1-cemo05-e3-ui-contract-readback' })
    }
  }
} finally {
  await closeContext(context)
  await browser.close()
}

if (completed.length !== 12 || !e3VisibleReadback) throw new HarnessError('DATABASE', 'CEMO05 E-3 contract creation or UI readback did not cover all 12 source rows.')
const final = {
  database,
  actor: `${hrLogin} / scoped HR persona`,
  operation: 'E-3 contract form with the create-time device-work-code field added to E-3’s POST request body; no amend call was made.',
  endpoint: 'POST /api/persons/:id/contracts',
  codes: { primary: 'CEMO-P', second: 'CEMO-S' },
  contractCount: completed.length,
  contractReadback: completed,
  e3VisibleReadback,
  sourceMap: inputs.map((source) => ({ contractKey: source.contractKey, alias: source.alias, role: source.role,
    sourceTitleRaw: source.rawJobTitle, titleUsed: source.jobTitle, salaryRow: source.salaryRow,
    payRateJodPerHour: source.payRateJodPerHour, deviceWorkCode: source.deviceWorkCode,
    effectiveFrom: source.contractStart, effectiveTo: source.contractEnd })),
  noAmendment: true,
}
saveData('cemo05-contract-create-readback.json', final)
process.stdout.write(`PASS CEMO05 create-time work codes ${JSON.stringify({ database, actor: hrLogin, contracts: completed.length, endpoint: final.endpoint, uiReadback: true })}\n`)
