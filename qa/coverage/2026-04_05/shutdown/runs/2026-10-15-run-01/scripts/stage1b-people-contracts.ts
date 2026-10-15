import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a5, e3, e7 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

type StageInput = {
  alias: string
  contractStart: string
  contractEnd: string
  jobTitle: string
  openingDailyRate: number
  twin: { effectiveFrom: string; oldRate: number; newRate: number } | null
  sourceRows: number[]
}
type Registered = { alias: string; personId: string; jobNumber: string; nameAr: string; contractId: string }

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_shut0405_202605'
const clientName = 'شركة العطارات للتشغيل والصيانة (OMCO)'
const siteName = 'العطارات — شت داون 2026'
const departmentName = 'Shutdown'
const hrLogin = 'QA-SHUT0405-HR'
const supervisorLogin = 'QA-SHUT0405-SUPERVISOR'
const adminLogin = 'U-152'
const inputPath = path.join(config.runDir, 'data/stage1b-inputs.json')
const inputs = JSON.parse(readFileSync(inputPath, 'utf8')) as { checks: { people: number }; people: StageInput[] }
if (config.expectedDb !== database || config.apiPort !== 3650 || config.appPort !== 4823
  || inputs.checks.people !== 41 || inputs.people.length !== 41
  || new Set(inputs.people.map((person) => person.alias)).size !== 41) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 E-7/E-3 requires the guarded DB and the validated 41-alias input map.')
}

const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const nextDate = (date: string) => {
  const value = new Date(`${date}T00:00:00.000Z`)
  value.setUTCDate(value.getUTCDate() + 1)
  return value.toISOString().slice(0, 10)
}
const query = (sql: string, key: string) => readonlyQuery(sql, { name: `shut0405-people-contracts-${key}`, config }).result.trim()
const save = (name: string, value: unknown) => {
  const output = path.join(config.runDir, 'data', name)
  mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
  writeFileSync(output, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
}
const siteRaw = query(`SELECT json_build_object('entityId',s.legal_entity_id,'clientId',c.id,'siteId',s.id,'departmentId',d.id)::text
  FROM site s JOIN client c ON c.id=s.client_id JOIN department d ON d.site_id=s.id
  WHERE c.name_ar=${quote(clientName)} AND s.name_ar=${quote(siteName)} AND d.name_ar=${quote(departmentName)} AND d.closed_on IS NULL`, 'scope')
if (!siteRaw) throw new HarnessError('DATABASE', 'SHUT0405 E-7/E-3 scope was not found in the org snapshot.')
const scope = JSON.parse(siteRaw) as { entityId: string; clientId: string; siteId: string; departmentId: string }

const expectedAccounts = JSON.parse(query(`SELECT coalesce(json_agg(json_build_object('login',u.login,'status',u.status,'realm',u.realm,
  'roles',(SELECT coalesce(json_agg(r.code ORDER BY r.code),'[]'::json) FROM user_role ur JOIN role r ON r.id=ur.role_id
    WHERE ur.user_account_id=u.id AND ur.withdrawn_at IS NULL AND (ur.valid_to IS NULL OR ur.valid_to>DATE '2026-04-13')),
  'scopes',(SELECT coalesce(json_agg(ds.scope_kind||'|'||ds.scope_ref ORDER BY ds.scope_kind,ds.scope_ref),'[]'::json) FROM data_scope ds
    WHERE ds.user_account_id=u.id AND ds.withdrawn_at IS NULL AND ds.valid_from<=DATE '2026-04-13' AND (ds.valid_to IS NULL OR ds.valid_to>DATE '2026-04-13')))
  ORDER BY u.login),'[]'::json)::text FROM user_account u WHERE u.login IN (${quote(hrLogin)},${quote(supervisorLogin)})`, 'scoped-accounts')) as Array<{ login: string; status: string; realm: string; roles: string[]; scopes: string[] }>
const accountByLogin = new Map(expectedAccounts.map((account) => [account.login, account]))
const hrAccount = accountByLogin.get(hrLogin)
const supervisorAccount = accountByLogin.get(supervisorLogin)
if (expectedAccounts.length !== 2 || hrAccount?.status !== 'active' || supervisorAccount?.status !== 'active'
  || !hrAccount.roles.includes('hr') || !hrAccount.scopes.includes(`legal_entity|${scope.entityId}`)
  || !supervisorAccount.roles.includes('site_supervisor') || !supervisorAccount.scopes.includes(`department|${scope.departmentId}`)) {
  throw new HarnessError('DATABASE', `SHUT0405 owning scoped E-7/E-3 accounts failed role/scope readback: ${JSON.stringify(expectedAccounts)}.`)
}

const titles = [...new Set(inputs.people.map((person) => person.jobTitle))].sort()
const titleRows = JSON.parse(query(`SELECT coalesce(json_agg(json_build_object('id',id,'name',name_ar,'billingEnabled',is_billing_title,
  'entityId',legal_entity_id) ORDER BY name_ar),'[]'::json)::text FROM job_title
  WHERE legal_entity_id=${quote(scope.entityId)} AND archived_at IS NULL AND name_ar IN (${titles.map(quote).join(',')})`, 'job-title-preflight')) as Array<{ id: string; name: string; billingEnabled: boolean; entityId: string }>
const titleByName = new Map(titleRows.map((row) => [row.name, row]))
if (titleRows.some((row) => row.billingEnabled)) {
  throw new HarnessError('DATABASE', `A-5 title preflight found a billing title in a payroll-only run: ${JSON.stringify(titleRows.filter((row) => row.billingEnabled))}.`)
}

const browser = await launchBrowser(config)
const adminContext = await createContext(browser, { config, userId: adminLogin })
const supervisorContext = await createContext(browser, { config, userId: supervisorLogin })
const hrContext = await createContext(browser, { config, userId: hrLogin })
const registered: Registered[] = []
let createdTitles = 0
try {
  const admin = await loginAs(adminContext, adminLogin, config)
  for (const [index, title] of titles.entries()) {
    if (titleByName.has(title)) continue
    const created = await a5.createJobTitle(admin, { nameAr: title, billing: false }, {
      config,
      ...(createdTitles === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1b-first-nonbilling-title-a5' } : {}),
    })
    if (created.status < 200 || created.status >= 300) {
      throw new ProductError('API_NON_2XX', `A-5 nonbilling title ${title} returned HTTP ${created.status}.`, { status: created.status, payload: created.json })
    }
    createdTitles += 1
    const after = query(`SELECT id FROM job_title WHERE legal_entity_id=${quote(scope.entityId)} AND name_ar=${quote(title)} AND archived_at IS NULL AND is_billing_title IS FALSE`, `title-${index}-readback`)
    if (!after) throw new HarnessError('DATABASE', `A-5 did not persist the nonbilling job title ${title}.`)
    titleByName.set(title, { id: after, name: title, billingEnabled: false, entityId: scope.entityId })
  }
  if (titleByName.size !== titles.length) throw new HarnessError('DATABASE', 'A-5 title catalogue did not cover every normalized job value.')

  const supervisor = await loginAs(supervisorContext, supervisorLogin, config)
  const hr = await loginAs(hrContext, hrLogin, config)
  for (const [index, source] of inputs.people.entries()) {
    const nameAr = `موظف اختبار ${source.alias}`
    const existingPersonRaw = query(`SELECT json_build_object('id',p.id,'jobNumber',p.master_job_number,'status',p.status)::text
      FROM person p WHERE p.name_ar=${quote(nameAr)} AND p.archived_at IS NULL ORDER BY p.created_at DESC LIMIT 1`, `person-${source.alias}-before`)
    let person: { id: string; jobNumber: string; status: string } | null = existingPersonRaw ? JSON.parse(existingPersonRaw) : null
    if (!person) {
      const draft = await e7.createDraft(supervisor, { alias: source.alias, nameAr, site: siteName, hireDate: source.contractStart }, {
        config, ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1b-first-person-e7' } : {}),
      })
      if (!draft.id) throw new HarnessError('AUTOMATION', `E-7 returned no draft id for ${source.alias}.`)
      const submitted = await e7.submit(supervisor, { draftId: draft.id, alias: source.alias, nameAr }, { config })
      if (submitted.status < 200 || submitted.status >= 300) throw new ProductError('API_NON_2XX', `E-7 submit failed for ${source.alias}: HTTP ${submitted.status}.`, { status: submitted.status, payload: submitted.json })
      const approved = await e7.approve(hr, { draftId: draft.id, alias: source.alias }, {
        config, ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1b-first-person-hr-approval-e7' } : {}),
      })
      if (approved.status < 200 || approved.status >= 300) throw new ProductError('API_NON_2XX', `E-7 approval failed for ${source.alias}: HTTP ${approved.status}.`, { status: approved.status, payload: approved.json })
      const response = approved.json as { personId?: string; masterJobNumber?: string }
      if (!response.personId || !response.masterJobNumber) throw new HarnessError('AUTOMATION', `E-7 approval returned no person/job number for ${source.alias}.`)
      person = { id: response.personId, jobNumber: response.masterJobNumber, status: 'active' }
    }
    if (!person.jobNumber || !['active', 'employed'].includes(person.status)) {
      throw new HarnessError('DATABASE', `E-7 ${source.alias} did not resolve to an active person with a job number: ${JSON.stringify(person)}.`)
    }
    const persistedPerson = query(`SELECT json_build_object('id',id,'jobNumber',master_job_number,'hireDate',hire_date::text,'status',status)::text
      FROM person WHERE id=${quote(person.id)} AND archived_at IS NULL`, `person-${source.alias}-after`)
    if (!persistedPerson) throw new HarnessError('DATABASE', `E-7 approved person ${source.alias} is missing from readback.`)
    const personRow = JSON.parse(persistedPerson) as { id: string; jobNumber: string; hireDate: string; status: string }
    if (personRow.id !== person.id || personRow.jobNumber !== person.jobNumber || personRow.hireDate !== source.contractStart) {
      throw new HarnessError('DATABASE', `E-7 person readback differs for ${source.alias}: ${JSON.stringify(personRow)}.`)
    }

    const contractRaw = query(`SELECT json_build_object('id',ec.id,'jobTitle',jt.name_ar,'attendanceType',ec.attendance_type,
      'payRate',ec.pay_rate::text,'payRateKind',ec.pay_rate_kind,'effectiveFrom',ec.effective_from::text,'effectiveTo',ec.effective_to::text,
      'primary',ec.is_primary,'workPackageId',ec.work_package_id,'siteId',ec.site_id,'departmentId',ec.department_id)::text
      FROM employment_contract ec JOIN job_title jt ON jt.id=ec.job_title_id
      WHERE ec.person_id=${quote(person.id)} AND ec.site_id=${quote(scope.siteId)} AND ec.department_id=${quote(scope.departmentId)}
        AND ec.effective_from=DATE '${source.contractStart}' AND ec.status='active' ORDER BY ec.created_at DESC LIMIT 1`, `contract-${source.alias}-before`)
    let contract = contractRaw ? JSON.parse(contractRaw) as { id: string; jobTitle: string; attendanceType: string; payRate: string; payRateKind: string; effectiveFrom: string; effectiveTo: string | null; primary: boolean; workPackageId: string | null; siteId: string; departmentId: string } : null
    if (!contract) {
      const created = await e3.createContract(hr, {
        person: person.jobNumber, personId: person.id, site: siteName, department: departmentName,
        jobTitle: source.jobTitle, attendanceType: 'يوميات', payRate: String(source.openingDailyRate),
        effectiveFrom: source.contractStart, effectiveTo: nextDate(source.contractEnd), isPrimary: true,
      }, { config, ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1b-first-daily-contract-e3' } : {}) })
      if (created.status < 200 || created.status >= 300) throw new ProductError('API_NON_2XX', `E-3 contract create failed for ${source.alias}: HTTP ${created.status}.`, { status: created.status, payload: created.json })
      const savedRaw = query(`SELECT json_build_object('id',ec.id,'jobTitle',jt.name_ar,'attendanceType',ec.attendance_type,
        'payRate',ec.pay_rate::text,'payRateKind',ec.pay_rate_kind,'effectiveFrom',ec.effective_from::text,'effectiveTo',ec.effective_to::text,
        'primary',ec.is_primary,'workPackageId',ec.work_package_id,'siteId',ec.site_id,'departmentId',ec.department_id)::text
        FROM employment_contract ec JOIN job_title jt ON jt.id=ec.job_title_id
        WHERE ec.person_id=${quote(person.id)} AND ec.site_id=${quote(scope.siteId)} AND ec.department_id=${quote(scope.departmentId)}
          AND ec.effective_from=DATE '${source.contractStart}' AND ec.status='active' ORDER BY ec.created_at DESC LIMIT 1`, `contract-${source.alias}-after`)
      if (!savedRaw) throw new HarnessError('DATABASE', `E-3 did not persist contract for ${source.alias}.`)
      contract = JSON.parse(savedRaw) as typeof contract
    }
    if (!contract || contract.jobTitle !== source.jobTitle || contract.attendanceType !== 'يوميات'
      || Number(contract.payRate) !== Number(source.openingDailyRate) || contract.payRateKind !== 'daily'
      || contract.effectiveFrom !== source.contractStart || contract.effectiveTo !== nextDate(source.contractEnd)
      || contract.primary !== true || contract.workPackageId !== null || contract.siteId !== scope.siteId || contract.departmentId !== scope.departmentId) {
      throw new HarnessError('DATABASE', `E-3 daily contract readback differs for ${source.alias}: ${JSON.stringify(contract)}.`)
    }
    registered.push({ alias: source.alias, personId: person.id, jobNumber: person.jobNumber, nameAr, contractId: contract.id })
    save('stage1b-registered-people-contracts.json', {
      database, actors: { titles: `${adminLogin} / A-5 catalogue owner`, people: `${supervisorLogin} submit → ${hrLogin} approve / scoped E-7 owners`, contracts: `${hrLogin} / entity-scoped E-3 owner` },
      scope, createdNonbillingTitles: createdTitles, titles, peopleAndBaseContracts: registered,
      contractEndConvention: 'The table end is the inclusive last workday 2026-05-17; E-3 effective_to is exclusive, so the UI receives 2026-05-18.',
      inputCount: inputs.people.length, completed: registered.length,
    })
    process.stdout.write(`PASS SHUT0405 E-7/E-3 ${source.alias} ${registered.length}/41\n`)
  }
} finally {
  for (const context of [hrContext, supervisorContext, adminContext]) await closeContext(context)
  await browser.close()
}

if (registered.length !== 41) throw new HarnessError('DATABASE', `SHUT0405 E-7/E-3 created ${registered.length} people/contracts, expected 41.`)
const reportAliases = ['S001', 'S014', 'S237']
const uiReadbacks: Record<string, unknown> = {}
const browser2 = await launchBrowser(config)
const hrReadContext = await createContext(browser2, { config, userId: hrLogin })
try {
  const hr = await loginAs(hrReadContext, hrLogin, config)
  for (const alias of reportAliases) {
    const person = registered.find((row) => row.alias === alias)
    if (!person) throw new HarnessError('CONFIGURATION', `E-3 sample alias ${alias} is missing.`)
    uiReadbacks[alias] = await e3.readContracts(hr, { person: person.jobNumber, personId: person.personId, asOf: '2026-05-17' }, {
      config, ...(alias === 'S001' ? { evidence: 'shot' as const, evidenceKey: 'stage1b-contract-ui-readback-s001' } : {}),
    })
  }
} finally {
  await closeContext(hrReadContext)
  await browser2.close()
}
const ids = registered.map((row) => quote(row.personId)).join(',')
const countReadbackRaw = query(`SELECT json_build_object('database',current_database(),
  'people',(SELECT count(*) FROM person WHERE id IN (${ids}) AND archived_at IS NULL),
  'baseContracts',(SELECT count(*) FROM employment_contract WHERE person_id IN (${ids}) AND site_id=${quote(scope.siteId)} AND department_id=${quote(scope.departmentId)
    } AND status='active' AND is_primary IS TRUE AND work_package_id IS NULL),
  'dailyContracts',(SELECT count(*) FROM employment_contract WHERE person_id IN (${ids}) AND site_id=${quote(scope.siteId)} AND department_id=${quote(scope.departmentId)
    } AND status='active' AND attendance_type='يوميات' AND pay_rate_kind='daily'),
  'ssEnrolled',(SELECT count(*) FROM person WHERE id IN (${ids}) AND ss_enrolled IS TRUE),
  'ssNotEnrolled',(SELECT count(*) FROM person WHERE id IN (${ids}) AND ss_enrolled IS NOT TRUE),
  'workPackageContracts',(SELECT count(*) FROM employment_contract WHERE person_id IN (${ids}) AND work_package_id IS NOT NULL))::text`, 'count-readback')
const counts = JSON.parse(countReadbackRaw) as { database: string; people: number; baseContracts: number; dailyContracts: number; ssEnrolled: number; ssNotEnrolled: number; workPackageContracts: number }
if (counts.database !== database || counts.people !== 41 || counts.baseContracts !== 41 || counts.dailyContracts !== 41
  || counts.ssEnrolled !== 0 || counts.ssNotEnrolled !== 41 || counts.workPackageContracts !== 0) {
  throw new HarnessError('DATABASE', `SHUT0405 people/contract/SS count readback differs: ${JSON.stringify(counts)}.`)
}
save('stage1b-registered-people-contracts.json', {
  database, actors: { titles: `${adminLogin} / A-5 catalogue owner`, people: `${supervisorLogin} submit → ${hrLogin} approve / scoped E-7 owners`, contracts: `${hrLogin} / entity-scoped E-3 owner` },
  scope, createdNonbillingTitles: createdTitles, titles, peopleAndBaseContracts: registered, uiContractReadbacks: uiReadbacks,
  contractEndConvention: 'The table end is the inclusive last workday 2026-05-17; E-3 effective_to is exclusive, so the UI receives 2026-05-18.',
  counts, note: 'Aliases only; no source names or identity fields beyond the QA alias were copied into the run.',
})
process.stdout.write(`PASS SHUT0405 E-7/E-3 ${JSON.stringify({ people: counts.people, dailyContracts: counts.dailyContracts, nonbillingTitles: titles.length, ssEnrolled: counts.ssEnrolled })}\n`)
