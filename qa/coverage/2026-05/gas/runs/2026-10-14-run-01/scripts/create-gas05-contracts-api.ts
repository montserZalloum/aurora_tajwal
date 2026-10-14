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
  personName: string
  employeeNumber: string
  jobTitle: string
  attendanceType: string
  payRate: string
  expectedPayRateKind: 'monthly' | 'daily'
  contractStart: string
  contractEnd: null
}
type SetupMap = { database: string; site: string; department: string; people: Array<Record<string, unknown>> }
type RegisteredPerson = { alias: string; personId: string; jobNumber: string; nameAr: string; employeeNumber: string }
type ContractReadback = {
  id: string
  personId: string
  alias: string
  jobTitle: string
  attendanceType: string
  payRate: string
  payRateKind: string
  isPrimary: boolean
  effectiveFrom: string
  effectiveTo: string | null
  workPackageId: string | null
  deviceWorkCode: string | null
}

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_gas05_202605'
const siteName = 'العطارات — مشروع الغاز'
const departmentName = 'GAS CYLINDER'
const startDate = '2026-05-01'
const hrLogin = 'QA-GAS05-HR'
if (config.expectedDb !== database || config.apiPort !== 3620 || config.appPort !== 4793) {
  throw new HarnessError('CONFIGURATION', 'GAS05 E-3 setup requires the guarded 3620/4793 stack.')
}
const setup = JSON.parse(readFileSync(path.join(config.runDir, 'data/gas05-setup-map.json'), 'utf8')) as SetupMap
const registered = JSON.parse(readFileSync(path.join(config.runDir, 'data/registered-people.json'), 'utf8')) as RegisteredPerson[]
if (setup.database !== database || setup.people.length !== 17 || registered.length !== 17) {
  throw new HarnessError('CONFIGURATION', 'GAS05 E-3 setup needs the validated 17-person input map and G-29 onboarding readback.')
}
const inputs = setup.people.map((source) => ({
  contractKey: String(source.contractKey),
  alias: String(source.alias),
  personName: String(source.personName),
  employeeNumber: String(source.employeeNumber),
  jobTitle: String(source.jobTitle),
  attendanceType: String(source.attendanceType),
  payRate: String(source.payRate),
  expectedPayRateKind: String(source.expectedPayRateKind) as 'monthly' | 'daily',
  contractStart: String(source.contractStart),
  contractEnd: source.contractEnd as null,
})) as ContractInput[]
if (inputs.length !== 17 || inputs.some((row) => row.contractStart !== startDate || row.contractEnd !== null || row.jobTitle !== 'عامل')
  || inputs.filter((row) => row.expectedPayRateKind === 'monthly').length !== 12
  || inputs.filter((row) => row.expectedPayRateKind === 'daily').length !== 5) {
  throw new HarnessError('CONFIGURATION', 'GAS05 contract rows must be 17 primary May 1 starts with no end dates: 12 monthly and 5 daily.')
}
const registeredByAlias = new Map(registered.map((person) => [person.alias, person]))
if (registeredByAlias.size !== 17 || inputs.some((row) => registeredByAlias.get(row.alias)?.nameAr !== row.personName)) {
  throw new HarnessError('CONFIGURATION', 'GAS05 identity map does not match the source employee names.')
}
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const query = (sql: string, key: string) => readonlyQuery(sql, { name: `gas05-contract-${key}`, config }).result.trim()
const siteIds = JSON.parse(query(`
  SELECT json_build_object('site',s.id,'department',d.id)::text
    FROM site s JOIN department d ON d.site_id=s.id JOIN client c ON c.id=s.client_id
   WHERE c.name_ar='شركة العطارات للتشغيل والصيانة (OMCO)' AND s.name_ar=${quote(siteName)} AND d.name_ar=${quote(departmentName)} AND d.closed_on IS NULL
`, 'site-department-ids')) as { site: string; department: string }
const readExpected = (personId: string, source: ContractInput): ContractReadback[] => JSON.parse(query(`
  SELECT coalesce(json_agg(json_build_object('id',ec.id,'personId',ec.person_id,'alias',p.name_ar,
    'jobTitle',jt.name_ar,'attendanceType',ec.attendance_type,'payRate',ec.pay_rate::text,'payRateKind',ec.pay_rate_kind,
    'isPrimary',ec.is_primary,'effectiveFrom',ec.effective_from::text,'effectiveTo',ec.effective_to::text,
    'workPackageId',ec.work_package_id,'deviceWorkCode',ec.device_work_code) ORDER BY ec.created_at),'[]'::json)::text
    FROM employment_contract ec JOIN person p ON p.id=ec.person_id JOIN job_title jt ON jt.id=ec.job_title_id
   WHERE ec.person_id=${quote(personId)} AND ec.site_id=${quote(siteIds.site)} AND ec.department_id=${quote(siteIds.department)}
     AND jt.name_ar=${quote(source.jobTitle)} AND ec.effective_from=DATE '${startDate}' AND ec.status='active'
`, `read-${source.contractKey}`)) as ContractReadback[]
const saveData = (name: string, value: unknown) => {
  const output = path.join(config.runDir, 'data', name)
  mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
  writeFileSync(output, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: hrLogin })
const completed: Array<Record<string, unknown>> = []
const uiReadbacks: Record<string, unknown> = {}
try {
  const hr = await loginAs(context, hrLogin, config)
  for (const source of inputs) {
    const person = registeredByAlias.get(source.alias)
    if (!person?.personId || !person.jobNumber) throw new HarnessError('CONFIGURATION', `GAS05 identity is missing for ${source.alias}.`)
    let rows = readExpected(person.personId, source)
    if (rows.length > 1) throw new HarnessError('DATABASE', `Duplicate active GAS05 contract match for ${source.contractKey}.`)
    if (rows.length === 1) {
      const existing = rows[0]!
      if (existing.payRateKind !== source.expectedPayRateKind || Number(existing.payRate) !== Number(source.payRate)
        || existing.attendanceType !== source.attendanceType || existing.effectiveFrom !== startDate || existing.effectiveTo !== null
        || existing.workPackageId !== null || existing.deviceWorkCode !== null || existing.isPrimary !== true) {
        throw new HarnessError('DATABASE', `Existing GAS05 contract is not an exact P match; refusing amendment: ${JSON.stringify(existing)}.`)
      }
      completed.push({ ...existing, alias: source.alias, employeeNumber: source.employeeNumber, contractKey: source.contractKey, status: 'reused-exact-primary-row' })
    } else {
      const result = await e3.createContract(hr, {
        person: person.jobNumber,
        personId: person.personId,
        site: siteName,
        department: departmentName,
        jobTitle: source.jobTitle,
        attendanceType: source.attendanceType,
        payRate: source.payRate,
        effectiveFrom: source.contractStart,
        isPrimary: true,
      }, {
        config,
        ...(completed.length === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1-gas05-e3-first-monthly-primary' }
          : completed.length === 1 ? { evidence: 'shot' as const, evidenceKey: 'stage1-gas05-e3-first-daily-primary' } : {}),
      })
      if (result.status < 200 || result.status >= 300) {
        throw new ProductError('API_NON_2XX', `E-3 GAS05 primary contract returned HTTP ${result.status} for ${source.contractKey}.`, { status: result.status, payload: result.json })
      }
      rows = readExpected(person.personId, source)
      if (rows.length !== 1) throw new HarnessError('DATABASE', `E-3 readback did not return one row for ${source.contractKey}.`)
      const saved = rows[0]!
      if (saved.payRateKind !== source.expectedPayRateKind || Number(saved.payRate) !== Number(source.payRate)
        || saved.attendanceType !== source.attendanceType || saved.effectiveFrom !== startDate || saved.effectiveTo !== null
        || saved.workPackageId !== null || saved.deviceWorkCode !== null || saved.isPrimary !== true) {
        throw new HarnessError('DATABASE', `E-3 primary contract readback differs for ${source.contractKey}: ${JSON.stringify(saved)}.`)
      }
      completed.push({ ...saved, alias: source.alias, employeeNumber: source.employeeNumber, contractKey: source.contractKey, status: 'created-through-E3' })
      saveData('gas05-contract-create-readback.json', { database, actor: hrLogin, operation: 'E-3 contract form; one P contract per person; no amend or work-package entry.', contracts: completed })
      process.stdout.write(`PASS GAS05 E-3 ${source.contractKey} ${completed.length}/17 ${source.expectedPayRateKind}\n`)
    }
    if (source.alias === 'G01' || source.alias === 'G02') {
      uiReadbacks[source.alias] = await e3.readContracts(hr, {
        person: person.jobNumber, personId: person.personId, asOf: '2026-05-31',
      }, { config, evidence: 'shot', evidenceKey: source.alias === 'G01' ? 'stage1-gas05-e3-ui-monthly-contract-readback' : 'stage1-gas05-e3-ui-daily-contract-readback' })
    }
  }
} finally {
  await closeContext(context)
  await browser.close()
}

if (completed.length !== 17 || !uiReadbacks.G01 || !uiReadbacks.G02) {
  throw new HarnessError('DATABASE', 'GAS05 E-3 did not read back all 17 primary contracts and both pay units.')
}
const persons = registered.map((person) => quote(person.jobNumber)).join(',')
const counts = JSON.parse(query(`
  SELECT json_build_object('database',current_database(),
    'people',(SELECT count(*) FROM person WHERE master_job_number IN (${persons}) AND archived_at IS NULL),
    'contracts',(SELECT count(*) FROM employment_contract ec JOIN person p ON p.id=ec.person_id
      WHERE p.master_job_number IN (${persons}) AND ec.site_id=${quote(siteIds.site)} AND ec.department_id=${quote(siteIds.department)
      } AND ec.effective_from=DATE '${startDate}' AND ec.status='active'),
    'primaryContracts',(SELECT count(*) FROM employment_contract ec JOIN person p ON p.id=ec.person_id
      WHERE p.master_job_number IN (${persons}) AND ec.site_id=${quote(siteIds.site)} AND ec.department_id=${quote(siteIds.department)
      } AND ec.effective_from=DATE '${startDate}' AND ec.status='active' AND ec.is_primary),
    'workPackages',(SELECT count(*) FROM employment_contract ec JOIN person p ON p.id=ec.person_id
      WHERE p.master_job_number IN (${persons}) AND ec.site_id=${quote(siteIds.site)} AND ec.work_package_id IS NOT NULL),
    'extraActiveContracts',(SELECT count(*) FROM employment_contract ec JOIN person p ON p.id=ec.person_id
      WHERE p.master_job_number IN (${persons}) AND ec.status='active' AND ec.effective_from=DATE '${startDate}' AND ec.is_primary IS FALSE))::text
`, 'final-contract-counts')) as Record<string, number | string>
if (counts.database !== database || Number(counts.people) !== 17 || Number(counts.contracts) !== 17
  || Number(counts.primaryContracts) !== 17 || Number(counts.workPackages) !== 0 || Number(counts.extraActiveContracts) !== 0) {
  throw new HarnessError('DATABASE', `GAS05 contract count readback differs: ${JSON.stringify(counts)}.`)
}
const final = {
  database,
  actor: `${hrLogin} / scoped HR persona`,
  operation: 'E-3 contract form; exactly one P contract per GAS alias; payroll only; no work package.',
  contractStart: startDate,
  contractEnd: null,
  counts,
  contracts: completed,
  e3VisibleReadbacks: uiReadbacks,
  payRateUnits: {
    shifts: 'monthly JOD/month from E-3 attendance type شفتات; 290 JOD except G11 300 JOD.',
    daily: '14 JOD/day for 8 hours; 1.75 JOD/hour equivalent; the observed E-3 form label/options are recorded in e3-form-inspection.json.',
  },
  billing: { workPackageContracts: 0 },
}
saveData('gas05-contract-create-readback.json', final)
process.stdout.write(`PASS GAS05 E-3 primary contracts ${JSON.stringify({ database, ...counts, monthly: 12, daily: 5, uiReadbacks: ['G01', 'G02'] })}\n`)
