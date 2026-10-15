import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a14, e7 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

type SourcePerson = { alias: string; personName: string; employeeNumber: string }
type Registered = { alias: string; personId: string; jobNumber: string; nameAr: string; employeeNumber: string }
const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_maint05_202605'
const startDate = '2026-05-01'
const clientName = 'شركة العطارات للتشغيل والصيانة (OMCO)'
const siteName = 'MHD صيانة — العطارات'
const departmentName = 'Maintenance'
const supervisorLogin = 'QA-MAINT05-SUPERVISOR'
const hrLogin = 'QA-MAINT05-HR'
const clientLogin = 'QA-MAINT05-CLIENT'
const departmentHeadLogin = 'QA-MAINT05-DEPARTMENT-HEAD'
const setupMap = JSON.parse(readFileSync(path.join(config.runDir, 'data/maint05-setup-map.json'), 'utf8')) as { people: SourcePerson[] }
if (config.expectedDb !== database || config.apiPort !== 3640 || config.appPort !== 4813) {
  throw new HarnessError('CONFIGURATION', 'MAINT05 people setup requires the guarded 3640/4813 stack.')
}
if (setupMap.people.length !== 42 || setupMap.people.some((person, index) => person.alias !== `N${String(index + 1).padStart(2, '0')}` || !person.personName || !person.employeeNumber)) {
  throw new HarnessError('CONFIGURATION', 'MAINT05 setup map has no complete N01–N42 client-named roster.')
}

const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const query = (sql: string, name: string) => readonlyQuery(sql, { name: `maint05-world-${name}`, config }).result.trim()
const saveData = (name: string, value: unknown) => {
  const output = path.join(config.runDir, 'data', name)
  mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
  writeFileSync(output, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
}

const accountRows = JSON.parse(query(`
  SELECT coalesce(json_agg(json_build_object('login',u.login,'status',u.status,'realm',u.realm,'clientId',u.client_id,'roles',(
    SELECT coalesce(json_agg(r.code ORDER BY r.code),'[]'::json)
      FROM user_role ur JOIN role r ON r.id=ur.role_id
     WHERE ur.user_account_id=u.id AND ur.valid_from<=DATE '${startDate}' AND (ur.valid_to IS NULL OR ur.valid_to>DATE '${startDate}') AND ur.withdrawn_at IS NULL
  ),'scopes',(
    SELECT coalesce(json_agg(json_build_object('kind',ds.scope_kind,'ref',ds.scope_ref,'validFrom',ds.valid_from::text,'validTo',ds.valid_to::text)
      ORDER BY ds.scope_kind,ds.scope_ref),'[]'::json)
    FROM data_scope ds WHERE ds.user_account_id=u.id AND ds.valid_from<=DATE '${startDate}'
      AND (ds.valid_to IS NULL OR ds.valid_to>DATE '${startDate}') AND ds.withdrawn_at IS NULL
  ),'externalLink',(SELECT json_build_object('clientId',eul.client_id,'verifiedAt',eul.verified_at::text)
    FROM external_user_link eul WHERE eul.user_account_id=u.id)) ORDER BY u.login),'[]'::json)::text
  FROM user_account u WHERE u.login IN (${[hrLogin, 'QA-MAINT05-PAYROLL', supervisorLogin, clientLogin, departmentHeadLogin].map(quote).join(',')})
`, 'qa-accounts-readback')) as Array<{ login: string; status: string; realm: string; clientId: string | null; roles: string[];
  scopes: Array<{ kind: string; ref: string; validFrom: string; validTo: string | null }>;
  externalLink: { clientId: string; verifiedAt: string } | null }>
if (accountRows.length !== 5 || accountRows.some((row) => row.status !== 'active')) {
  throw new HarnessError('DATABASE', `G-29 QA seed did not create five active MAINT05 personas (four standard and one department-head station owner): ${JSON.stringify(accountRows)}`)
}
const accountLogins = new Set(accountRows.map((row) => row.login))
if (![hrLogin, 'QA-MAINT05-PAYROLL', supervisorLogin, clientLogin, departmentHeadLogin].every((login) => accountLogins.has(login))) {
  throw new HarnessError('DATABASE', 'G-29 QA seed returned an unexpected MAINT05 login set.')
}
const qaOrg = JSON.parse(readFileSync(path.join(config.runDir, 'qa-org.json'), 'utf8')) as {
  legalEntityId: string; clientId: string; departmentId: string
}
const expectedQaRoles: Record<string, string[]> = {
  [hrLogin]: ['hr'], 'QA-MAINT05-PAYROLL': ['payroll_accountant'], [supervisorLogin]: ['site_supervisor'],
  [clientLogin]: ['external_client_rep'], [departmentHeadLogin]: ['department_head'],
}
const expectedQaScopes: Record<string, string[]> = {
  [hrLogin]: [`legal_entity|${qaOrg.legalEntityId}`], 'QA-MAINT05-PAYROLL': [`legal_entity|${qaOrg.legalEntityId}`],
  [supervisorLogin]: [`department|${qaOrg.departmentId}`, `legal_entity|${qaOrg.legalEntityId}`],
  [clientLogin]: [`client|${qaOrg.clientId}`], [departmentHeadLogin]: [`department|${qaOrg.departmentId}`],
}
for (const account of accountRows) {
  const scopeKeys = account.scopes.map((scope) => `${scope.kind}|${scope.ref}`).sort()
  if (account.realm !== (account.login === clientLogin ? 'external' : 'staff')
    || JSON.stringify(account.roles) !== JSON.stringify(expectedQaRoles[account.login])
    || JSON.stringify(scopeKeys) !== JSON.stringify(expectedQaScopes[account.login]!.sort())
    || (account.login === clientLogin && (account.clientId !== qaOrg.clientId || !account.externalLink?.verifiedAt || account.externalLink?.clientId !== qaOrg.clientId))) {
    throw new HarnessError('DATABASE', `MAINT05 G-29 role or data scope differs for ${account.login}: ${JSON.stringify(account)}.`)
  }
}
saveData('maint05-qa-accounts-readback.json', {
  database,
  seedCommand: 'pnpm -C api db:seed:qa <absolute-path>/qa-org.json',
  prefix: 'QA-MAINT05',
  roles: {
    [hrLogin]: 'hr; legal entity scope',
    'QA-MAINT05-PAYROLL': 'payroll_accountant; legal entity scope',
    [supervisorLogin]: 'site_supervisor; legal entity and selected department scope',
    [clientLogin]: 'external_client_rep; selected client link and scope',
    [departmentHeadLogin]: 'department_head; selected department scope, for the department-head approval station',
  },
  accounts: accountRows,
})

const browser = await launchBrowser(config)
const projectManagerLogin = 'U-140'
const projectManagerContext = await createContext(browser, { config, userId: projectManagerLogin })
const supervisorContext = await createContext(browser, { config, userId: supervisorLogin })
const hrContext = await createContext(browser, { config, userId: hrLogin })
const contexts = [projectManagerContext, supervisorContext, hrContext]
const registered: Registered[] = []
let chainReadback: { chainCount: number; stations: Array<{ roleName: string; roleCode: string; kind: string; required: boolean }> }
try {
  const projectManager = await loginAs(projectManagerContext, projectManagerLogin, config)
  const dailySheetsBefore = Number(query('SELECT count(*) FROM daily_sheet', 'daily-sheets-before-chain'))
  if (dailySheetsBefore !== 0) throw new HarnessError('DATABASE', 'MAINT05 approval chain must be created before any daily sheet exists.')
  const chainCountBefore = Number(query(`
    SELECT count(*) FROM approval_chain ac JOIN client c ON c.id=ac.scope_ref
    WHERE c.name_ar=${quote(clientName)} AND ac.scope_kind='client' AND ac.valid_from=DATE '${startDate}'
  `, 'chain-before'))
  if (chainCountBefore > 1) throw new HarnessError('DATABASE', 'Duplicate MAINT05 client approval chain for 2026-05-01.')
  if (chainCountBefore === 0) {
    const created = await a14.createChainVersion(projectManager, {
      client: clientName,
      valid_from: startDate,
      name: 'Golden May 2026 daily-sheet approval chain',
      stations: [
        { role: 'مشرف الموقع', kind: 'preparer', required: true, mode: 'single', sla: null },
        { role: 'رئيس القسم', kind: 'supervisor', required: true, mode: 'single', sla: 24 },
        { role: 'الموارد البشرية', kind: 'hr', required: true, mode: 'single', sla: 24 },
        { role: 'ممثل العميل', kind: 'client_rep', required: true, mode: 'single', sla: 24 },
      ],
    }, { config, evidence: 'shot', evidenceKey: 'stage1-maint05-approval-chain-a14' })
    if (created.status < 200 || created.status >= 300) throw new ProductError('API_NON_2XX', `A-14 approval chain returned HTTP ${created.status}.`)
  }
  chainReadback = JSON.parse(query(`
    SELECT json_build_object('chainCount',count(DISTINCT ac.id),'stations',coalesce(json_agg(
      json_build_object('roleName',r.name_ar,'roleCode',r.code,'kind',ast.station_kind,'required',ast.required) ORDER BY ast.sequence
    ) FILTER (WHERE ast.id IS NOT NULL),'[]'::json))::text
    FROM approval_chain ac LEFT JOIN approval_station ast ON ast.chain_id=ac.id LEFT JOIN role r ON r.id=ast.role_id
    JOIN client c ON c.id=ac.scope_ref
    WHERE c.name_ar=${quote(clientName)} AND ac.scope_kind='client' AND ac.valid_from=DATE '${startDate}'
  `, 'chain-readback')) as typeof chainReadback
  if (chainReadback.chainCount !== 1 || chainReadback.stations.length !== 4
    || chainReadback.stations.some((station) => station.required !== true)
    || chainReadback.stations.some((station) => station.roleCode === 'super_admin')) {
    throw new HarnessError('DATABASE', `MAINT05 chain does not have four required owner-role stations: ${JSON.stringify(chainReadback)}`)
  }

  const supervisor = await loginAs(supervisorContext, supervisorLogin, config)
  const hr = await loginAs(hrContext, hrLogin, config)
  for (const [index, sourcePerson] of setupMap.people.entries()) {
    const nameAr = sourcePerson.personName
    const beforeRaw = query(`
      SELECT json_build_object('draftId',od.id,'status',od.status,'personId',p.id,'jobNumber',p.master_job_number)::text
      FROM onboarding_draft od JOIN person p ON p.id=od.person_id
      WHERE p.name_ar=${quote(nameAr)} ORDER BY od.created_at DESC LIMIT 1
    `, `onboarding-before-${sourcePerson.alias}`)
    let state = beforeRaw ? JSON.parse(beforeRaw) as { draftId: string; status: string; personId: string; jobNumber: string } : null
    if (!state) {
      const draft = await e7.createDraft(supervisor, { alias: sourcePerson.alias, nameAr, site: siteName, hireDate: startDate }, {
        config,
        ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1-maint05-first-onboarding-e7' } : {}),
      })
      if (!draft.id) throw new HarnessError('AUTOMATION', `E-7 did not return a draft for ${sourcePerson.alias}.`)
      state = { draftId: draft.id, status: 'draft', personId: '', jobNumber: '' }
    }
    if (state.status === 'draft') {
      const submitted = await e7.submit(supervisor, { draftId: state.draftId, alias: sourcePerson.alias, nameAr }, { config })
      if (submitted.status < 200 || submitted.status >= 300) throw new ProductError('API_NON_2XX', `E-7 submit failed for ${sourcePerson.alias}: HTTP ${submitted.status}.`)
      state.status = 'submitted'
    }
    if (state.status === 'submitted') {
      const approved = await e7.approve(hr, { draftId: state.draftId, alias: sourcePerson.alias }, {
        config,
        ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1-maint05-first-hr-approval-e7' } : {}),
      })
      if (approved.status < 200 || approved.status >= 300) throw new ProductError('API_NON_2XX', `E-7 approval failed for ${sourcePerson.alias}: HTTP ${approved.status}.`)
      const body = approved.json as { personId?: string; masterJobNumber?: string }
      if (!body.personId || !body.masterJobNumber) throw new HarnessError('AUTOMATION', `E-7 approval returned no person/job number for ${sourcePerson.alias}.`)
      state.personId = body.personId
      state.jobNumber = body.masterJobNumber
      state.status = 'approved'
    }
    if (state.status !== 'approved') throw new HarnessError('DATABASE', `${sourcePerson.alias} onboarding stopped in ${state.status}.`)
    const finalRaw = query(`
      SELECT json_build_object('personId',id,'jobNumber',master_job_number)::text
      FROM person WHERE name_ar=${quote(nameAr)} AND archived_at IS NULL
    `, `person-after-${sourcePerson.alias}`)
    if (!finalRaw) throw new HarnessError('DATABASE', `Approved person ${sourcePerson.alias} was not persisted.`)
    const finalPerson = JSON.parse(finalRaw) as { personId: string; jobNumber: string }
    if (!finalPerson.jobNumber || (state.personId && state.personId !== finalPerson.personId)) {
      throw new HarnessError('DATABASE', `Person readback differs for ${sourcePerson.alias}.`)
    }
    registered.push({ alias: sourcePerson.alias, nameAr, personId: finalPerson.personId, jobNumber: finalPerson.jobNumber, employeeNumber: sourcePerson.employeeNumber })
    saveData('registered-people.json', registered)
    process.stdout.write(`PASS MAINT05 E-7 ${sourcePerson.alias} ${registered.length}/42\n`)
  }
} finally {
  for (const context of contexts.reverse()) await closeContext(context)
  await browser.close()
}

const worldReadback = JSON.parse(query(`
  SELECT json_build_object('database',current_database(),
    'clientCount',(SELECT count(*) FROM client WHERE name_ar=${quote(clientName)} AND archived_at IS NULL),
    'siteCount',(SELECT count(*) FROM site s JOIN client c ON c.id=s.client_id WHERE c.name_ar=${quote(clientName)} AND s.name_ar=${quote(siteName)} AND s.archived_at IS NULL),
    'departmentCount',(SELECT count(*) FROM department d JOIN site s ON s.id=d.site_id JOIN client c ON c.id=s.client_id WHERE c.name_ar=${quote(clientName)} AND s.name_ar=${quote(siteName)} AND d.name_ar=${quote(departmentName)} AND d.closed_on IS NULL),
    'peopleCount',(SELECT count(*) FROM person WHERE master_job_number IN (${registered.map((person) => quote(person.jobNumber)).join(',')})),
    'dailySheets',(SELECT count(*) FROM daily_sheet))::text
`, 'org-and-people-readback')) as { database: string; clientCount: number; siteCount: number; departmentCount: number; peopleCount: number; dailySheets: number }
if (worldReadback.database !== database || worldReadback.clientCount !== 1 || worldReadback.siteCount !== 1
  || worldReadback.departmentCount !== 1 || worldReadback.peopleCount !== 42 || worldReadback.dailySheets !== 0) {
  throw new HarnessError('DATABASE', `MAINT05 world organization/people readback differs: ${JSON.stringify(worldReadback)}`)
}
const output = {
  database,
  actors: {
    organizationAndTitles: 'U-152 / administrator via A-1, A-2 and A-5',
    scopedAccounts: 'QA-MAINT05-HR, QA-MAINT05-PAYROLL, QA-MAINT05-SUPERVISOR and QA-MAINT05-CLIENT seeded via G-29',
    approvalChainConfiguration: 'U-140 / project manager via A-14 (the permission matrix gives chain updates to project_manager or super_admin); stations are scoped site supervisor, department head, HR and client representative roles, with no super-admin station',
    onboardingDraftAndSubmission: `${supervisorLogin} / scoped site supervisor via E-7`,
    onboardingApproval: `${hrLogin} / scoped HR via E-7`,
  },
  organization: { client: clientName, site: siteName, department: departmentName },
  approvalChain: { createdBeforeAnyDailySheet: true, dailySheetsBefore: 0, stations: chainReadback.stations },
  scopedAccounts: accountRows,
  people: registered,
  readback: worldReadback,
  billing: { workPackages: 0, priceLists: 0, billedContracts: 0, invoices: 0, billingRuns: 0 },
}
saveData('maint05-world-setup-readback.json', output)
process.stdout.write(`PASS MAINT05 world setup ${JSON.stringify({ database, people: registered.length, chainStations: chainReadback.stations.length, dailySheets: worldReadback.dailySheets })}\n`)
