import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a1, a2, a5, a13, a14, a18, e7 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_tadamon_202607' || config.apiPort !== 3570 || config.appPort !== 4743) {
  throw new HarnessError('CONFIGURATION', 'Tadamon world setup requires the guarded 3570/4743 stack.')
}

const runDir = config.runDir
const referencePath = path.resolve(runDir, '../../reference/employees.json')
const source = JSON.parse(readFileSync(referencePath, 'utf8')) as {
  employees: Array<{
    alias: string
    salary_row: number
    employee_number: { value: string }
    name: { value: string }
    job_title: { value: string }
    pattern_code: { value: string }
    payment_channel: { value: string }
    salary_columns: Record<string, { value: string | null }>
  }>
}
if (source.employees.length !== 36 || source.employees[0]?.alias !== 'T01') {
  throw new HarnessError('CONFIGURATION', 'Tadamon reference must contain the 36-person T01–T36 cohort.')
}

const clientName = 'شركة مناجم الفوسفات الأردنية'
const siteName = 'تضامن'
const departmentName = 'تضامن'
const startDate = '2026-07-01'
const hireDateConvention = 'WORKAROUND: E-7 requires a hire date; 2026-07-01 is a placeholder pending client-supplied hire dates.'
const titles = [...new Set(source.employees.map((person) => person.job_title.value.trim()))].sort((a, b) => a.localeCompare(b, 'ar'))
if (titles.length !== 20 || titles.some((title) => !title)) throw new HarnessError('CONFIGURATION', 'Expected 20 non-empty normalized Tadamon job titles.')

const safeInputs = source.employees.map((person) => ({
  alias: person.alias,
  salaryRow: person.salary_row,
  sourceEmployeeNumber: person.alias === 'T27' ? 'QA-T27-09' : person.employee_number.value,
  sourceEmployeeNumberNote: person.alias === 'T27' ? 'CONVENTION: SALARY A duplicates 9 with T06; retained 9 for T06 and labelled T27 QA-T27-09.' : undefined,
  jobTitle: person.job_title.value.trim(),
  patternCode: person.pattern_code.value,
  monthlySalaryJod: person.salary_columns.C?.value ?? null,
  registeredWageJod: person.salary_columns.BJ?.value ?? null,
  paymentChannel: person.payment_channel.value,
}))
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/tadamon-input-map.json'), `${JSON.stringify({ label: 'CONVENTION: client-supplied names and employee numbers are read from reference at runtime; only aliases and payroll/setup fields are retained here.', records: safeInputs }, null, 2)}\n`, { mode: 0o600 })

const count = (sql: string, name: string) => Number(readonlyQuery(sql, { name, config }).result.trim())
const exact = (value: string) => value.replaceAll("'", "''")
const saveJson = (file: string, value: unknown) => writeFileSync(path.join(runDir, 'data', file), `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
const browser = await launchBrowser(config)
const contexts: Array<Awaited<ReturnType<typeof createContext>>> = []
try {
  const adminContext = await createContext(browser, { config, userId: 'U-152' })
  contexts.push(adminContext)
  const admin = await loginAs(adminContext, 'U-152', config)

  const clientBefore = count(`SELECT count(*) FROM client WHERE name_ar='${exact(clientName)}' AND archived_at IS NULL`, 'tadamon-client-before-ui-create')
  if (clientBefore > 1) throw new HarnessError('DATABASE_GUARD', 'More than one live Phosphate client exists in the Tadamon target.')
  if (!clientBefore) {
    const created = await a1.createClient(admin, { nameAr: clientName }, { config })
    if (created.status < 200 || created.status >= 300) throw new ProductError('API_NON_2XX', `A-1 client create returned HTTP ${created.status}.`, { status: created.status })
  }

  const siteBefore = count(`SELECT count(*) FROM site s JOIN client c ON c.id=s.client_id WHERE c.name_ar='${exact(clientName)}' AND s.name_ar='${exact(siteName)}' AND s.archived_at IS NULL`, 'tadamon-site-before-ui-create')
  if (siteBefore > 1) throw new HarnessError('DATABASE_GUARD', 'More than one live Tadamon site exists under the selected client.')
  if (!siteBefore) {
    const created = await a2.createSite(admin, { client: clientName, nameAr: siteName }, { config })
    if (created.status < 200 || created.status >= 300) throw new ProductError('API_NON_2XX', `A-2 site create returned HTTP ${created.status}.`, { status: created.status })
  }

  const deptBefore = count(`SELECT count(*) FROM department d JOIN site s ON s.id=d.site_id JOIN client c ON c.id=s.client_id WHERE c.name_ar='${exact(clientName)}' AND s.name_ar='${exact(siteName)}' AND d.name_ar='${exact(departmentName)}' AND d.closed_on IS NULL`, 'tadamon-department-before-ui-create')
  if (deptBefore > 1) throw new HarnessError('DATABASE_GUARD', 'More than one live Tadamon department exists for the selected site.')
  if (!deptBefore) {
    const created = await a2.createDepartment(admin, { site: siteName, nameAr: departmentName, openedOn: startDate }, { config })
    if (created.status < 200 || created.status >= 300) throw new ProductError('API_NON_2XX', `A-2 department create returned HTTP ${created.status}.`, { status: created.status })
  }

  const titlesCreated: string[] = []
  for (const title of titles) {
    const titleBefore = count(`SELECT count(*) FROM job_title jt JOIN legal_entity le ON le.id=jt.legal_entity_id WHERE le.id=(SELECT id FROM legal_entity ORDER BY id LIMIT 1) AND jt.name_ar='${exact(title)}' AND jt.archived_at IS NULL`, `tadamon-job-title-before-${titlesCreated.length + 1}`)
    if (titleBefore > 1) throw new HarnessError('DATABASE_GUARD', `Duplicate live job title exists for normalized title ${title}.`)
    if (!titleBefore) {
      const created = await a5.createJobTitle(admin, { nameAr: title }, { config })
      if (created.status < 200 || created.status >= 300) throw new ProductError('API_NON_2XX', `A-5 job title create returned HTTP ${created.status}.`, { status: created.status })
      titlesCreated.push(title)
    }
  }

  const repLogin = 'qa-tadamon-clientrep'
  const repEmail = `${repLogin}@example.test`
  const priorRep = count(`SELECT count(*) FROM user_account WHERE login='${repLogin}'`, 'tadamon-client-rep-before-invite')
  if (priorRep) throw new HarnessError('DATABASE_GUARD', 'The synthetic Tadamon client representative login already exists; refusing to reuse it.')
  const invite = await a18.inviteClientRepresentative(admin, {
    client: clientName,
    displayName: 'Tadamon July 2026 QA Client Representative',
    email: repEmail,
    includeInvitationToken: true,
  }, { config })
  if (invite.status < 200 || invite.status >= 300 || !invite.userId || !invite.invitationToken) {
    throw new ProductError('API_NON_2XX', 'A-18 did not return the synthetic client-representative invitation token.', { status: invite.status })
  }
  const acceptContext = await createContext(browser, { config })
  contexts.push(acceptContext)
  const acceptPage = await acceptContext.newPage()
  const password = `${process.env.SEED_DEFAULT_PASSWORD ?? ''}-TADAMON`
  if (password.length < 12) throw new HarnessError('CONFIGURATION', 'Seeded QA password is unavailable for the synthetic external representative.')
  const accepted = await a13.acceptInvitation(acceptPage, { userId: invite.userId, token: invite.invitationToken, password }, { config })
  if (accepted.status < 200 || accepted.status >= 300) throw new ProductError('API_NON_2XX', `A-13 invitation acceptance returned HTTP ${accepted.status}.`, { status: accepted.status })

  const scopes: Array<{ login: string; role: string }> = [
    { login: 'U-121', role: 'site supervisor / field preparer' },
    { login: 'U-112', role: 'department head / supervisor' },
    { login: 'U-133', role: 'HR / onboarding approver' },
    { login: 'U-104', role: 'Payroll accountant' },
  ]
  const scopeResults: Array<{ login: string; role: string; scopesGranted: number }> = []
  for (const owner of scopes) {
    let granted = 0
    const legal = count(`SELECT count(*) FROM data_scope ds JOIN user_account u ON u.id=ds.user_account_id WHERE u.login='${owner.login}' AND ds.scope_kind='legal_entity' AND ds.valid_from='${startDate}' AND ds.withdrawn_at IS NULL`, `tadamon-scope-before-${owner.login}-legal`)
    if (!legal) {
      const result = await a13.grantScope(admin, { login: owner.login, scopeKind: 'legal_entity', validFrom: startDate, reason: `Tadamon July 2026 ${owner.role} scope; QA setup.` }, { config })
      if (result.status < 200 || result.status >= 300) throw new ProductError('API_NON_2XX', `A-13 legal-entity scope returned HTTP ${result.status} for ${owner.login}.`, { status: result.status })
      granted++
    }
    const site = count(`SELECT count(*) FROM data_scope ds JOIN user_account u ON u.id=ds.user_account_id JOIN site s ON s.id=ds.scope_ref WHERE u.login='${owner.login}' AND ds.scope_kind='site' AND s.name_ar='${exact(siteName)}' AND ds.valid_from='${startDate}' AND ds.withdrawn_at IS NULL`, `tadamon-scope-before-${owner.login}-site`)
    if (!site) {
      const result = await a13.grantScope(admin, { login: owner.login, scopeKind: 'site', scopeRef: siteName, validFrom: startDate, reason: `Tadamon July 2026 ${owner.role} scope; QA setup.` }, { config })
      if (result.status < 200 || result.status >= 300) throw new ProductError('API_NON_2XX', `A-13 site scope returned HTTP ${result.status} for ${owner.login}.`, { status: result.status })
      granted++
    }
    const department = count(`SELECT count(*) FROM data_scope ds JOIN user_account u ON u.id=ds.user_account_id JOIN department d ON d.id=ds.scope_ref WHERE u.login='${owner.login}' AND ds.scope_kind='department' AND d.name_ar='${exact(departmentName)}' AND ds.valid_from='${startDate}' AND ds.withdrawn_at IS NULL`, `tadamon-scope-before-${owner.login}-department`)
    if (!department) {
      const result = await a13.grantScope(admin, { login: owner.login, scopeKind: 'department', scopeRef: departmentName, validFrom: startDate, reason: `Tadamon July 2026 ${owner.role} scope; QA setup.` }, { config })
      if (result.status < 200 || result.status >= 300) throw new ProductError('API_NON_2XX', `A-13 department scope returned HTTP ${result.status} for ${owner.login}.`, { status: result.status })
      granted++
    }
    scopeResults.push({ ...owner, scopesGranted: granted })
  }

  const chainBefore = count(`SELECT count(*) FROM approval_chain ac JOIN client c ON c.id=ac.scope_ref WHERE c.name_ar='${exact(clientName)}' AND ac.scope_kind='client' AND ac.valid_from='${startDate}'`, 'tadamon-approval-chain-before-create')
  if (chainBefore > 1) throw new HarnessError('DATABASE_GUARD', 'More than one Tadamon client approval-chain version starts on 2026-07-01.')
  if (!chainBefore) {
    const result = await a14.createChainVersion(admin, {
      client: clientName,
      valid_from: startDate,
      name: 'Tadamon July 2026 daily-sheet approval chain',
      stations: [
        { role: 'مشرف الموقع', kind: 'preparer', required: true, mode: 'single', sla: null },
        { role: 'رئيس القسم', kind: 'supervisor', required: true, mode: 'single', sla: 24 },
        { role: 'الموارد البشرية', kind: 'hr', required: true, mode: 'single', sla: 24 },
        { role: 'ممثل العميل', kind: 'client_rep', required: true, mode: 'single', sla: 24 },
      ],
    }, { config })
    if (result.status < 200 || result.status >= 300) throw new ProductError('API_NON_2XX', `A-14 approval-chain create returned HTTP ${result.status}.`, { status: result.status })
  }
  const chain = JSON.parse(readonlyQuery(`SELECT json_build_object('chain_count',count(DISTINCT ac.id),'station_count',count(ast.id))::text FROM approval_chain ac LEFT JOIN approval_station ast ON ast.chain_id=ac.id JOIN client c ON c.id=ac.scope_ref WHERE c.name_ar='${exact(clientName)}' AND ac.scope_kind='client' AND ac.valid_from='${startDate}'`, { name: 'tadamon-approval-chain-readback', config }).result.trim()) as { chain_count: number; station_count: number }
  if (chain.chain_count !== 1 || chain.station_count !== 4) throw new ProductError('UI_READBACK_MISMATCH', 'Tadamon client approval-chain readback differs from the required four owning roles.', { payload: chain })

  const sourcePersonCount = count(`SELECT count(*) FROM onboarding_draft od JOIN site s ON s.id=od.site_id JOIN client c ON c.id=s.client_id WHERE c.name_ar='${exact(clientName)}' AND s.name_ar='${exact(siteName)}'`, 'tadamon-approved-people-before-e7')
  if (sourcePersonCount !== 0) throw new HarnessError('DATABASE_GUARD', `Expected the p0 target to have no Tadamon people before E-7, found ${sourcePersonCount}.`)

  const fieldContext = await createContext(browser, { config, userId: 'U-121' })
  const hrContext = await createContext(browser, { config, userId: 'U-133' })
  contexts.push(fieldContext, hrContext)
  const field = await loginAs(fieldContext, 'U-121', config)
  const hr = await loginAs(hrContext, 'U-133', config)
  const registeredPath = path.join(runDir, 'data/registered-people.json')
  const registered = new Map<string, { alias: string; jobNumber: string }>()
  if (count(`SELECT count(*) FROM onboarding_draft od JOIN person p ON p.id=od.person_id JOIN site s ON s.id=od.site_id JOIN client c ON c.id=s.client_id WHERE c.name_ar='${exact(clientName)}' AND s.name_ar='${exact(siteName)}' AND od.status='approved'`, 'tadamon-e7-approved-before-setup') > 0) {
    throw new HarnessError('DATABASE_GUARD', 'Found pre-existing Tadamon onboarding records while the safe setup file is absent; refusing to guess aliases.')
  }
  for (const person of source.employees) {
    const draft = await e7.createDraft(field, { alias: person.alias, nameAr: person.name.value, site: siteName, hireDate: startDate }, { config })
    if (!draft.id) throw new HarnessError('AUTOMATION', `E-7 create did not return a draft id for ${person.alias}.`)
    const submitted = await e7.submit(field, { draftId: draft.id, alias: person.alias, nameAr: person.name.value }, { config })
    if (submitted.status < 200 || submitted.status >= 300) throw new ProductError('API_NON_2XX', `E-7 submit returned HTTP ${submitted.status} for ${person.alias}.`, { status: submitted.status })
    const approved = await e7.approve(hr, { draftId: draft.id, alias: person.alias }, { config })
    if (approved.status < 200 || approved.status >= 300) throw new ProductError('API_NON_2XX', `E-7 approval returned HTTP ${approved.status} for ${person.alias}.`, { status: approved.status })
    const body = approved.json as { personId?: string; masterJobNumber?: string }
    if (!body.personId || !body.masterJobNumber) throw new HarnessError('AUTOMATION', `E-7 approval returned no unique Master ID for ${person.alias}.`)
    const value = { alias: person.alias, jobNumber: body.masterJobNumber }
    registered.set(person.alias, value)
    writeFileSync(registeredPath, `${JSON.stringify([...registered.values()], null, 2)}\n`, { mode: 0o600 })
    process.stdout.write(`E-7 approved ${person.alias} (${registered.size}/36); Master ID ${body.masterJobNumber}\n`)
  }

  const peopleReadback = JSON.parse(readonlyQuery(`SELECT json_build_object('database',current_database(),'people',count(DISTINCT p.id),'approved',count(DISTINCT od.id) FILTER (WHERE od.status='approved'),'contracts',count(DISTINCT ec.id))::text FROM onboarding_draft od JOIN person p ON p.id=od.person_id JOIN site s ON s.id=od.site_id JOIN client c ON c.id=s.client_id LEFT JOIN employment_contract ec ON ec.person_id=p.id WHERE c.name_ar='${exact(clientName)}' AND s.name_ar='${exact(siteName)}'`, { name: 'tadamon-e7-people-readback', config }).result.trim()) as { database: string; people: number; approved: number; contracts: number }
  if (peopleReadback.database !== config.expectedDb || peopleReadback.people !== 36 || peopleReadback.approved !== 36 || peopleReadback.contracts !== 0) {
    throw new ProductError('UI_READBACK_MISMATCH', 'Tadamon E-7 readback did not match 36 approved people and no contracts.', { payload: peopleReadback })
  }
  const organizationReadback = JSON.parse(readonlyQuery(`SELECT json_build_object('client_count',(SELECT count(*) FROM client WHERE name_ar='${exact(clientName)}' AND archived_at IS NULL),'site_count',(SELECT count(*) FROM site s JOIN client c ON c.id=s.client_id WHERE c.name_ar='${exact(clientName)}' AND s.name_ar='${exact(siteName)}' AND s.archived_at IS NULL),'department_count',(SELECT count(*) FROM department d JOIN site s ON s.id=d.site_id JOIN client c ON c.id=s.client_id WHERE c.name_ar='${exact(clientName)}' AND s.name_ar='${exact(siteName)}' AND d.name_ar='${exact(departmentName)}' AND d.closed_on IS NULL),'job_title_count',(SELECT count(*) FROM job_title jt WHERE jt.archived_at IS NULL AND jt.name_ar IN (${titles.map((title) => `'${exact(title)}'`).join(',')})),'approval_chain_count',${chain.chain_count},'approval_station_count',${chain.station_count})::text`, { name: 'tadamon-world-stage1-organization-readback', config }).result.trim()) as Record<string, number>
  if (organizationReadback.client_count !== 1 || organizationReadback.site_count !== 1 || organizationReadback.department_count !== 1 || organizationReadback.job_title_count !== 20) {
    throw new ProductError('UI_READBACK_MISMATCH', 'Tadamon organization readback differs from the requested setup.', { payload: organizationReadback })
  }
  saveJson('world-stage1-readback.json', {
    database: config.expectedDb,
    organizationReadback,
    peopleReadback,
    hireDateConvention,
    employeeNumberConvention: 'System Master IDs are assigned by E-7 HR approval. Source SALARY A is kept in the alias map; T06 retains 9 and T27 is labelled QA-T27-09 because its source number duplicates 9.',
    scopes: scopeResults,
    titlesCreated: titlesCreated.length,
    clientRepresentative: { login: repLogin, emailDomain: 'example.test', role: 'client representative', invitation: 'accepted through A-13 public UI' },
    onboarding: { fieldActor: 'U-121', approver: 'U-133', count: registered.size },
  })
  process.stdout.write(`PASS Tadamon world stage 1 ${JSON.stringify({ organizationReadback, peopleReadback, titlesCreated: titlesCreated.length, scopes: scopeResults, approvalChain: chain, onboarding: registered.size })}\n`)
} finally {
  for (const context of contexts.reverse()) await closeContext(context)
  await browser.close()
}
