import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a1, a2, a5, a13, a14, a18, e7 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

type Money = { value: string | null; source?: { cell?: string } }
type SourceRow = {
  salary_row: number
  employee_number: { value: string }
  job_title: { value: string | null }
  attendance_type: { value: string }
  pattern_code: { value: string }
  salary_money_columns: Record<string, Money>
  contractStart: string
}
type SourceEmployee = { alias: string; source_rows: SourceRow[] }
const config = loadConfig()
assertGuardedDatabase(config)
const expectedDb = 'tajwal_qa_cem05_202605'
const apiPort = 3600
const appPort = 4773
if (config.expectedDb !== expectedDb || config.apiPort !== apiPort || config.appPort !== appPort) {
  throw new HarnessError('CONFIGURATION', 'Cementra May 2026 world setup requires the guarded 3600/4773 stack.')
}

const startDate = '2026-05-01'
const clientName = 'شركة سمنترا (Cementra)'
const siteName = 'سمنترا — الراجحي'
const departmentName = 'الراجحي'
const repLogin = 'qa-cem05-clientrep'
const repEmail = repLogin + '@example.test'
const inputPath = path.resolve(config.runDir, '../../reference/employees.json')
const input = JSON.parse(readFileSync(inputPath, 'utf8')) as { employees: Array<{
  alias: string; salary_row: number; employee_number: { value: string }; job_title: { value: string | null }
  attendance_type: { value: string }; pattern_code: { value: string }; salary_money_columns: Record<string, Money>
}> }
const sourceEmployees = input.employees.filter((person) => /^M(?:0[1-9]|[1-5][0-9]|60)$/.test(person.alias))
if (sourceEmployees.length !== 60 || input.employees.length !== 61 || !input.employees.some((person) => person.alias === 'M61')) {
  throw new HarnessError('CONFIGURATION', 'Cementra input must contain M01–M60 plus the excluded M61 row.')
}
const joinDates: Record<string, string> = {
  M06: '2026-05-18', M09: '2026-05-11', M11: '2026-05-11', M15: '2026-05-18', M19: '2026-05-19',
  M28: '2026-05-18', M36: '2026-05-18', M42: '2026-05-10', M51: '2026-05-12',
}
const records = sourceEmployees.map((person) => ({
  alias: person.alias,
  rows: [{
    contractKey: person.alias,
    alias: person.alias,
    salaryRow: person.salary_row,
    employeeNumber: person.employee_number.value,
    role: 'primary' as const,
    rawJobTitle: person.job_title.value ?? '',
    jobTitle: (person.job_title.value ?? '').trim(),
    attendanceType: person.attendance_type.value,
    patternCode: person.pattern_code.value,
    payRateJodPerHour: person.attendance_type.value === 'شهري' ? '290.0000' : '9.0000',
    payRateSource: person.attendance_type.value === 'شهري' ? 'CONVENTION CEM05 monthly salary' : 'CONVENTION CEM05 daily wage 9 JOD / 8 hours',
    allowanceGeneralJod: person.salary_money_columns.D?.value && Number(person.salary_money_columns.D.value) > 0
      ? String(Number(person.salary_money_columns.D.value)) : null,
    allowanceSource: person.salary_money_columns.D?.source?.cell ?? ('D' + person.salary_row),
    contractStart: joinDates[person.alias] ?? startDate,
  }],
}))
const contractRows = records.flatMap((person) => person.rows)
const aliasSet = new Set(records.map((person) => person.alias))
if (aliasSet.size !== 60 || contractRows.length !== 60 || records.some((person) => person.rows.length !== 1)) {
  throw new HarnessError('CONFIGURATION', 'Cementra setup must preserve exactly 60 people and one contract per person.')
}
const exact = (value: string) => value.replaceAll("'", "''")
const query = (sql: string, name: string) => readonlyQuery(sql, { name: 'cem05-world-' + name, config }).result.trim()
const count = (sql: string, name: string) => Number(query(sql, name))
const save = (name: string, value: unknown) => {
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, 'data', name), JSON.stringify(value, null, 2) + '\n', { mode: 0o600 })
}
save('setup-map.json', {
  database: expectedDb,
  conventions: {
    client: clientName, site: siteName, department: departmentName,
    billing: 'Payroll only; no work package, sale rate, price list, invoice, or B-1 billing input.',
    peopleAndContracts: '60 aliases / 60 SALARY rows; one contract per person. M61 excluded under OR-01.',
    payRate: 'M contracts are 290 JOD/month; K contracts are 9 JOD/day = 1.125 JOD/hour. SALARY C=290 is not the K pay rate.',
    allowance: 'Only the ruled D/general and BB/personal allowance inputs are entered. No bonus.',
    ss: 'CONVENTION SS-LIST-MAY: enrol exactly the 21.75 BK cohort at registered wage 290 JOD; BK=0/missing not enrolled.',
    hireDate: 'Workbook joiners start on first workbook day; E-2 hire-date overrides for the 28 advance-bearers are handled before E-9.',
  },
  people: records.map((person) => ({ alias: person.alias, contracts: person.rows })),
})

const browser = await launchBrowser(config)
const contexts: Array<Awaited<ReturnType<typeof createContext>>> = []
try {
  const adminContext = await createContext(browser, { config, userId: 'U-152' })
  contexts.push(adminContext)
  const admin = await loginAs(adminContext, 'U-152', config)

  const clientBefore = count("SELECT count(*) FROM client WHERE name_ar='" + exact(clientName) + "' AND archived_at IS NULL", 'client-before')
  if (clientBefore > 1) throw new HarnessError('DATABASE_GUARD', 'More than one live Cementra client has the required name.')
  if (!clientBefore) {
    const created = await a1.createClient(admin, { nameAr: clientName }, { config, evidence: 'shot', evidenceKey: 'stage1-world-client-a1' })
    if (created.status < 200 || created.status >= 300) throw new ProductError('API_NON_2XX', 'A-1 Cementra client create returned HTTP ' + created.status + '.', { status: created.status })
  }
  const siteBefore = count("SELECT count(*) FROM site s JOIN client c ON c.id=s.client_id WHERE c.name_ar='" + exact(clientName) + "' AND s.name_ar='" + exact(siteName) + "' AND s.archived_at IS NULL", 'site-before')
if (siteBefore > 1) throw new HarnessError('DATABASE_GUARD', 'More than one live CEM05 site has the required name.')
  if (!siteBefore) {
    const created = await a2.createSite(admin, { client: clientName, nameAr: siteName }, { config, evidence: 'shot', evidenceKey: 'stage1-world-site-a2' })
if (created.status < 200 || created.status >= 300) throw new ProductError('API_NON_2XX', 'A-2 CEM05 site create returned HTTP ' + created.status + '.', { status: created.status })
  }
  const departmentBefore = count(
    "SELECT count(*) FROM department d JOIN site s ON s.id=d.site_id JOIN client c ON c.id=s.client_id WHERE c.name_ar='" + exact(clientName) + "' AND s.name_ar='" + exact(siteName) + "' AND d.name_ar='" + exact(departmentName) + "' AND d.closed_on IS NULL",
    'department-before',
  )
if (departmentBefore > 1) throw new HarnessError('DATABASE_GUARD', 'Duplicate live CEM05 department.')
  if (!departmentBefore) {
    const created = await a2.createDepartment(admin, { site: siteName, nameAr: departmentName, openedOn: startDate }, { config, evidence: 'shot', evidenceKey: 'stage1-world-department-a2' })
if (created.status < 200 || created.status >= 300) throw new ProductError('API_NON_2XX', 'A-2 CEM05 department create returned HTTP ' + created.status + '.', { status: created.status })
  }

  const titles = [...new Set(contractRows.map((row) => row.jobTitle))].sort((a, b) => a.localeCompare(b, 'ar'))
  for (const [index, title] of titles.entries()) {
    const before = count("SELECT count(*) FROM job_title WHERE archived_at IS NULL AND name_ar='" + exact(title) + "'", 'title-before-' + index)
    if (before > 1) throw new HarnessError('DATABASE_GUARD', 'Duplicate live job title ' + title + '.')
    if (!before) {
      const created = await a5.createJobTitle(admin, { nameAr: title }, { config, ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1-world-first-job-title-a5' } : {}) })
      if (created.status < 200 || created.status >= 300) throw new ProductError('API_NON_2XX', 'A-5 job title create returned HTTP ' + created.status + '.', { status: created.status })
    }
  }

  const repRows = JSON.parse(query("SELECT coalesce(json_agg(json_build_object('id',id,'status',status)),'[]'::json)::text FROM user_account WHERE login='" + exact(repLogin) + "'", 'clientrep-before')) as Array<{ id: string; status: string }>
  const repLinks = count(
    "SELECT count(*) FROM external_user_link eul JOIN user_account u ON u.id=eul.user_account_id JOIN client c ON c.id=eul.client_id WHERE u.login='" + exact(repLogin) + "' AND u.status='active' AND c.name_ar='" + exact(clientName) + "' AND eul.offboarded_at IS NULL",
    'clientrep-link-before',
  )
  if (repRows.length > 1 || (repRows.length === 1 && repRows[0]!.status === 'active' && repLinks !== 1)) {
    throw new HarnessError('DATABASE_GUARD', 'Existing Cementra representative is not uniquely linked to the selected client.')
  }
  let representative = { login: repLogin, userId: repRows[0]?.id ?? '', accepted: repRows[0]?.status === 'active' }
  if (!repRows.length || repRows[0]!.status === 'invited') {
    const invitation = repRows.length
      ? await a13.resendInvitation(admin, { login: repLogin, includeInvitationToken: true }, { config })
      : await a18.inviteClientRepresentative(admin, {
client: clientName, displayName: 'Cementra May 2026 QA Client Representative', email: repEmail, includeInvitationToken: true,
      }, { config, evidence: 'shot', evidenceKey: 'stage1-world-clientrep-a18' })
    if (invitation.status < 200 || invitation.status >= 300 || !invitation.userId || !invitation.invitationToken) {
      throw new ProductError('API_NON_2XX', 'A-18/A-13 could not provide the Cementra representative invitation token.', { status: invitation.status, payload: invitation })
    }
    const acceptContext = await createContext(browser, { config })
    contexts.push(acceptContext)
    const acceptPage = await acceptContext.newPage()
    const password = (process.env.SEED_DEFAULT_PASSWORD ?? '') + '-CEM05'
    if (password.length < 12) throw new HarnessError('CONFIGURATION', 'Seeded QA password is unavailable for the external Cementra representative.')
    const accepted = await a13.acceptInvitation(acceptPage, {
      userId: invitation.userId, token: invitation.invitationToken, password,
    }, { config, evidence: 'shot', evidenceKey: 'stage1-world-clientrep-accepted-a13' })
    if (accepted.status < 200 || accepted.status >= 300) throw new ProductError('API_NON_2XX', 'A-13 representative acceptance returned HTTP ' + accepted.status + '.', { status: accepted.status })
    representative = { login: repLogin, userId: invitation.userId, accepted: true }
  }

  const owners = ['U-121', 'U-112', 'U-133', 'U-104', 'U-140']
  const scopes: Array<Record<string, unknown>> = []
  for (const login of owners) {
    const legal = count(
      "SELECT count(*) FROM data_scope ds JOIN user_account u ON u.id=ds.user_account_id WHERE u.login='" + exact(login) + "' AND ds.scope_kind='legal_entity' AND ds.valid_from='" + startDate + "' AND ds.withdrawn_at IS NULL",
      'legal-scope-before-' + login,
    )
    if (!legal) {
const grant = await a13.grantScope(admin, { login, scopeKind: 'legal_entity', validFrom: startDate, reason: 'Cementra May 2026 coverage: owning-role setup scope.' }, { config })
      if (grant.status < 200 || grant.status >= 300) throw new ProductError('API_NON_2XX', 'A-13 legal-entity scope failed for ' + login + '.', { status: grant.status })
    }
    const siteScope = count(
      "SELECT count(*) FROM data_scope ds JOIN user_account u ON u.id=ds.user_account_id JOIN site s ON s.id=ds.scope_ref JOIN client c ON c.id=s.client_id WHERE u.login='" + exact(login) + "' AND ds.scope_kind='site' AND c.name_ar='" + exact(clientName) + "' AND s.name_ar='" + exact(siteName) + "' AND ds.valid_from='" + startDate + "' AND ds.withdrawn_at IS NULL",
      'site-scope-before-' + login,
    )
    if (!siteScope) {
const grant = await a13.grantScope(admin, { login, scopeKind: 'site', scopeRef: siteName, scopeHint: clientName, validFrom: startDate, reason: 'Cementra May 2026 coverage: owning-role site scope.' }, { config })
      if (grant.status < 200 || grant.status >= 300) throw new ProductError('API_NON_2XX', 'A-13 site scope failed for ' + login + '.', { status: grant.status })
    }
    const deptScope = count(
      "SELECT count(*) FROM data_scope ds JOIN user_account u ON u.id=ds.user_account_id JOIN department d ON d.id=ds.scope_ref JOIN site s ON s.id=d.site_id JOIN client c ON c.id=s.client_id WHERE u.login='" + exact(login) + "' AND ds.scope_kind='department' AND c.name_ar='" + exact(clientName) + "' AND s.name_ar='" + exact(siteName) + "' AND d.name_ar='" + exact(departmentName) + "' AND ds.valid_from='" + startDate + "' AND ds.withdrawn_at IS NULL",
      'department-scope-before-' + login,
    )
    if (!deptScope) {
const grant = await a13.grantScope(admin, { login, scopeKind: 'department', scopeRef: departmentName, scopeHint: siteName, validFrom: startDate, reason: 'Cementra May 2026 coverage: owning-role department scope.' }, { config })
      if (grant.status < 200 || grant.status >= 300) throw new ProductError('API_NON_2XX', 'A-13 department scope failed for ' + login + '.', { status: grant.status })
    }
    scopes.push({ login, legalEntity: true, site: true, department: true })
  }

  const sheetsBefore = count(
    'SELECT count(*) FROM daily_sheet',
    'sheets-before-chain',
  )
if (sheetsBefore !== 0) throw new HarnessError('DATABASE_GUARD', 'CEM05 approval chain must be created before any daily sheet exists.')
  const chainBefore = count(
    "SELECT count(*) FROM approval_chain ac JOIN client c ON c.id=ac.scope_ref WHERE c.name_ar='" + exact(clientName) + "' AND ac.scope_kind='client' AND ac.valid_from='" + startDate + "'",
    'chain-before',
  )
if (chainBefore > 1) throw new HarnessError('DATABASE_GUARD', 'More than one CEM05 approval-chain version starts on 2026-05-01.')
  if (!chainBefore) {
    const chain = await a14.createChainVersion(admin, {
client: clientName, valid_from: startDate, name: 'Cementra May 2026 daily-sheet approval chain',
      stations: [
        { role: 'مشرف الموقع', kind: 'preparer', required: true, mode: 'single', sla: null },
        { role: 'رئيس القسم', kind: 'supervisor', required: true, mode: 'single', sla: 24 },
        { role: 'الموارد البشرية', kind: 'hr', required: true, mode: 'single', sla: 24 },
        { role: 'ممثل العميل', kind: 'client_rep', required: true, mode: 'single', sla: 24 },
      ],
    }, { config, evidence: 'shot', evidenceKey: 'stage1-world-approval-chain-a14' })
if (chain.status < 200 || chain.status >= 300) throw new ProductError('API_NON_2XX', 'A-14 CEM05 approval chain returned HTTP ' + chain.status + '.', { status: chain.status })
  }
  const chainReadback = JSON.parse(query(
    "SELECT json_build_object('chains',count(DISTINCT ac.id),'stations',count(ast.id))::text FROM approval_chain ac LEFT JOIN approval_station ast ON ast.chain_id=ac.id JOIN client c ON c.id=ac.scope_ref WHERE c.name_ar='" + exact(clientName) + "' AND ac.scope_kind='client' AND ac.valid_from='" + startDate + "'",
    'chain-readback',
  )) as { chains: number; stations: number }
if (chainReadback.chains !== 1 || chainReadback.stations !== 4) throw new ProductError('UI_READBACK_MISMATCH', 'CEM05 chain must have four owning-role stations.', { payload: chainReadback })

  const fieldContext = await createContext(browser, { config, userId: 'U-121' })
  const hrContext = await createContext(browser, { config, userId: 'U-133' })
  contexts.push(fieldContext, hrContext)
  const field = await loginAs(fieldContext, 'U-121', config)
  const hr = await loginAs(hrContext, 'U-133', config)
  const registered: Array<{ alias: string; jobNumber: string; personId: string }> = []
  for (const [index, person] of records.entries()) {
    const syntheticName = 'موظف سمنترا ' + person.alias
    const existingRaw = query(
      "SELECT json_build_object('draftId',od.id,'status',od.status,'personId',p.id,'jobNumber',p.master_job_number)::text FROM onboarding_draft od JOIN person p ON p.id=od.person_id WHERE p.name_ar='" + exact(syntheticName) + "' ORDER BY od.created_at DESC LIMIT 1",
      'onboarding-before-' + person.alias,
    )
    let existing = existingRaw ? JSON.parse(existingRaw) as { draftId: string; status: string; personId: string; jobNumber: string } : null
    if (!existing) {
      const draft = await e7.createDraft(field, { alias: person.alias, nameAr: syntheticName, site: siteName, hireDate: person.rows[0]!.contractStart }, {
        config, ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1-world-first-onboarding-e7' } : {}),
      })
      if (!draft.id) throw new HarnessError('AUTOMATION', 'E-7 returned no onboarding draft for ' + person.alias + '.')
      existing = { draftId: draft.id, status: 'draft', personId: '', jobNumber: '' }
    }
    if (existing.status === 'draft') {
      const submitted = await e7.submit(field, { draftId: existing.draftId, alias: person.alias, nameAr: syntheticName }, { config })
      if (submitted.status < 200 || submitted.status >= 300) throw new ProductError('API_NON_2XX', 'E-7 submit failed for ' + person.alias + '.', { status: submitted.status })
      existing.status = 'submitted'
    }
    if (existing.status === 'submitted') {
      const approved = await e7.approve(hr, { draftId: existing.draftId, alias: person.alias }, {
        config, ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1-world-first-approval-e7' } : {}),
      })
      if (approved.status < 200 || approved.status >= 300) throw new ProductError('API_NON_2XX', 'E-7 approval failed for ' + person.alias + '.', { status: approved.status })
      const body = approved.json as { personId?: string; masterJobNumber?: string }
      if (!body.personId || !body.masterJobNumber) throw new HarnessError('AUTOMATION', 'E-7 approval returned no person/job number for ' + person.alias + '.')
      existing.personId = body.personId
      existing.jobNumber = body.masterJobNumber
      existing.status = 'approved'
    }
if (existing.status !== 'approved') throw new HarnessError('DATABASE_GUARD', 'CEM05 onboarding has unexpected state for ' + person.alias + ': ' + existing.status)
    const finalPersonRaw = query(
      "SELECT json_build_object('id',p.id,'jobNumber',p.master_job_number)::text FROM person p WHERE p.name_ar='" + exact(syntheticName) + "' AND p.archived_at IS NULL",
      'person-after-' + person.alias,
    )
if (!finalPersonRaw) throw new HarnessError('DATABASE_GUARD', 'Approved CEM05 person was not persisted for ' + person.alias + '.')
    const finalPerson = JSON.parse(finalPersonRaw) as { id: string; jobNumber: string }
if (!finalPerson.jobNumber) throw new HarnessError('DATABASE_GUARD', 'CEM05 person has no master job number for ' + person.alias + '.')
    registered.push({ alias: person.alias, jobNumber: finalPerson.jobNumber, personId: finalPerson.id })
    save('registered-people.json', registered)
    process.stdout.write('PASS E-7 approved ' + person.alias + ' (' + registered.length + '/60)\n')
  }

  const organizationReadback = JSON.parse(query(
    "SELECT json_build_object('database',current_database(),'client_count',(SELECT count(*) FROM client WHERE name_ar='" + exact(clientName) + "' AND archived_at IS NULL),'site_count',(SELECT count(*) FROM site s JOIN client c ON c.id=s.client_id WHERE c.name_ar='" + exact(clientName) + "' AND s.name_ar='" + exact(siteName) + "' AND s.archived_at IS NULL),'department_count',(SELECT count(*) FROM department d JOIN site s ON s.id=d.site_id JOIN client c ON c.id=s.client_id WHERE c.name_ar='" + exact(clientName) + "' AND s.name_ar='" + exact(siteName) + "' AND d.name_ar='" + exact(departmentName) + "' AND d.closed_on IS NULL),'job_title_count',(SELECT count(DISTINCT name_ar) FROM job_title WHERE archived_at IS NULL AND name_ar IN (" + titles.map((title) => "'" + exact(title) + "'").join(',') + ")),'people_count',(SELECT count(*) FROM person WHERE master_job_number IN (" + registered.map((person) => "'" + exact(person.jobNumber) + "'").join(',') + ")),'chain_count'," + chainReadback.chains + ",'chain_stations'," + chainReadback.stations + ",'sheets_before_chain'," + sheetsBefore + ')::text',
    'organization-readback',
  )) as Record<string, number | string>
  if (organizationReadback.database !== expectedDb || Number(organizationReadback.client_count) !== 1
    || Number(organizationReadback.site_count) !== 1 || Number(organizationReadback.department_count) !== 1
    || Number(organizationReadback.people_count) !== 60 || Number(organizationReadback.chain_count) !== 1
    || Number(organizationReadback.chain_stations) !== 4 || Number(organizationReadback.sheets_before_chain) !== 0) {
    throw new ProductError('UI_READBACK_MISMATCH', 'Cementra world organization readback differs from the required p0 setup.', { payload: organizationReadback })
  }
  const output = {
    database: expectedDb, actor: 'U-152 / system administrator for A-1/A-2/A-5/A-13/A-14/A-18; U-121 field role and U-133 HR for E-7.',
    reusedClientFromP0: clientBefore === 1,
    organizationReadback,
    approvalChain: {
      createdBeforeAnyDailySheet: sheetsBefore === 0,
      stations: ['مشرف الموقع / site supervisor', 'رئيس القسم / department head', 'الموارد البشرية / HR', 'ممثل العميل / client representative'],
      systemAdminIsNotAStationOwner: true,
      readback: chainReadback,
    },
    representative: { login: representative.login, userId: representative.userId, accepted: representative.accepted, emailDomain: 'example.test' },
    scopes: owners.map((login) => ({ login, legalEntity: true, site: siteName, department: departmentName })),
    people: registered,
    contractInputRows: contractRows,
    billing: { workPackage: 'not created', priceList: 'not created', saleRate: 'no evidence', invoice: 'not created', billingRun: 'not run' },
  }
  save('world-setup-readback.json', output)
  process.stdout.write('PASS CEM05 world setup ' + JSON.stringify({ organizationReadback, people: registered.length, contractRows: contractRows.length, chainReadback }) + '\n')
} finally {
  for (const context of contexts.reverse()) await closeContext(context)
  await browser.close()
}
