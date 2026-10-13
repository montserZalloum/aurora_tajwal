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
if (config.expectedDb !== 'tajwal_qa_jpmc_202607' || config.apiPort !== 3580 || config.appPort !== 4753) {
  throw new HarnessError('CONFIGURATION', 'JPMC & Shadeeh world setup requires the guarded 3580/4753 stack.')
}

const startDate = '2026-07-01'
const clientName = 'شركة مناجم الفوسفات الأردنية'
const sites = ['الأبيض', 'الشيدية'] as const
const departmentName = 'Belt JPMC'
const sourcePath = path.resolve(config.runDir, '../../reference/employees.json')
const source = JSON.parse(readFileSync(sourcePath, 'utf8')) as {
  employees: Array<{
    alias: string
    site: { value: string[] }
    roster_rows: Array<{ normalized_site?: { value?: string } }>
    job_title: { value: string | null }
    attendance_type: { value: string }
    pattern_code: { value: string }
    salary_columns: Record<string, { value: string | null }>
  }>
}
if (source.employees.length !== 27 || source.employees[0]?.alias !== 'J01') {
  throw new HarnessError('CONFIGURATION', 'JPMC input must contain the 27-person J01–J27 cohort.')
}

const count = (sql: string, name: string) => Number(readonlyQuery(sql, { name, config }).result.trim())
const query = (sql: string, name: string) => readonlyQuery(sql, { name, config }).result.trim()
const exact = (value: string) => value.replaceAll("'", "''")
const saveJson = (file: string, value: unknown) => {
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, 'data', file), `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
}
const fallbackSite: Record<string, string> = {
  J06: 'JPMC', J11: 'JPMC', J12: 'JPMC', J16: 'JPMC', J19: 'JPMC',
}
const advanceBearers = new Set(['J02', 'J03', 'J05', 'J06', 'J09', 'J11', 'J14', 'J15', 'J17', 'J26'])
const siteLabel: Record<string, typeof sites[number]> = { JPMC: 'الأبيض', Shadeeh: 'الشيدية' }
function homeSite(employee: typeof source.employees[number]): typeof sites[number] {
  const values = employee.site.value ?? []
  if (values.length === 1) return siteLabel[values[0]!] ?? 'الأبيض'
  if (values.length > 1) {
    const counts = { JPMC: 0, Shadeeh: 0 }
    for (const row of employee.roster_rows ?? []) {
      const value = row.normalized_site?.value
      if (value === 'JPMC' || value === 'Shadeeh') counts[value] += 1
    }
    return counts.Shadeeh > counts.JPMC ? 'الشيدية' : 'الأبيض'
  }
  return siteLabel[fallbackSite[employee.alias] ?? 'JPMC']!
}
function decimalText(value: string | null | undefined): string | null {
  if (value === null || value === undefined || value === '') return null
  const numeric = Number(value)
  if (!Number.isFinite(numeric)) throw new HarnessError('CONFIGURATION', `Invalid numeric input for ${value}.`)
  return numeric.toFixed(2).replace(/\.?0+$/, '')
}
const records = source.employees.map((employee) => {
  const deduction = decimalText(employee.salary_columns.BK?.value)
  const registeredWage = deduction && Number(deduction) > 0
    ? (Number(deduction) / 0.075).toFixed(2).replace(/\.?0+$/, '')
    : null
  return {
    alias: employee.alias,
    site: homeSite(employee),
    siteRule: (employee.site.value ?? []).length > 1
      ? 'dual-site roster row count; ties resolved to JPMC'
      : (employee.site.value ?? []).length === 0 ? 'CONVENTION: unstated site defaults to JPMC' : 'single sourced site',
    jobTitle: employee.job_title.value?.trim() || 'مسمى وظيفي غير محدد',
    jobTitleRule: employee.job_title.value?.trim() ? 'source title' : 'source title blank; explicit placeholder, no role inferred',
    attendanceType: employee.attendance_type.value,
    patternCode: employee.pattern_code.value,
    monthlySalaryJod: decimalText(employee.salary_columns.C?.value),
    ssDeductionBK: deduction,
    registeredWageJod: registeredWage,
    advanceInstallmentJod: advanceBearers.has(employee.alias)
      ? decimalText(employee.salary_columns.BL?.value ?? employee.salary_columns.BM?.value)
      : null,
    advancePrincipalJod: advanceBearers.has(employee.alias)
      ? (employee.alias === 'J11' ? '100' : employee.alias === 'J14' ? '200'
        : decimalText(employee.salary_columns.BL?.value ?? employee.salary_columns.BM?.value))
      : null,
    advanceEvidence: employee.alias === 'J11' || employee.alias === 'J14'
      ? `ADV-${employee.alias}: ledger amount matches July installment`
      : advanceBearers.has(employee.alias) ? `ADV-${employee.alias}: July salary amount; no matching ledger balance` : null,
  }
})
const aliases = new Set(records.map((record) => record.alias))
if (aliases.size !== 27 || records.some((record) => !record.monthlySalaryJod || !record.attendanceType || !record.patternCode)) {
  throw new HarnessError('CONFIGURATION', 'JPMC sanitized input map is incomplete or has duplicate aliases.')
}
saveJson('jpmc-setup-map.json', {
  convention: 'CONVENTION: alias-only synthetic identities; site resolution follows SITE-INPUT; BK > 0 means SS enrollment at BK / 0.075.',
  records,
})

const browser = await launchBrowser(config)
const contexts: Array<Awaited<ReturnType<typeof createContext>>> = []
try {
  const adminContext = await createContext(browser, { config, userId: 'U-152' })
  contexts.push(adminContext)
  const admin = await loginAs(adminContext, 'U-152', config)

  const clientBefore = count(`SELECT count(*) FROM client WHERE name_ar='${exact(clientName)}' AND archived_at IS NULL`, 'jpmc-client-before-ui-create')
  if (clientBefore > 1) throw new HarnessError('DATABASE_GUARD', 'More than one live Jordan Phosphate client exists in the JPMC target.')
  if (!clientBefore) {
    const result = await a1.createClient(admin, { nameAr: clientName }, { config, evidence: 'shot', evidenceKey: 'stage1-world-client-a1' })
    if (result.status < 200 || result.status >= 300) throw new ProductError('API_NON_2XX', `A-1 client create returned HTTP ${result.status}.`, { status: result.status })
  }

  for (const [index, site] of sites.entries()) {
    const siteBefore = count(`SELECT count(*) FROM site s JOIN client c ON c.id=s.client_id WHERE c.name_ar='${exact(clientName)}' AND s.name_ar='${exact(site)}' AND s.archived_at IS NULL`, `jpmc-site-before-${index + 1}`)
    if (siteBefore > 1) throw new HarnessError('DATABASE_GUARD', `Duplicate live JPMC site ${site}.`)
    if (!siteBefore) {
      const created = await a2.createSite(admin, { client: clientName, nameAr: site }, { config, ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1-world-sites-a2' } : {}) })
      if (created.status < 200 || created.status >= 300) throw new ProductError('API_NON_2XX', `A-2 site create returned HTTP ${created.status}.`, { status: created.status })
    }
    const deptBefore = count(`SELECT count(*) FROM department d JOIN site s ON s.id=d.site_id JOIN client c ON c.id=s.client_id WHERE c.name_ar='${exact(clientName)}' AND s.name_ar='${exact(site)}' AND d.name_ar='${exact(departmentName)}' AND d.closed_on IS NULL`, `jpmc-department-before-${index + 1}`)
    if (deptBefore > 1) throw new HarnessError('DATABASE_GUARD', `Duplicate live ${departmentName} department under ${site}.`)
    if (!deptBefore) {
      const created = await a2.createDepartment(admin, { site, nameAr: departmentName, openedOn: startDate }, { config })
      if (created.status < 200 || created.status >= 300) throw new ProductError('API_NON_2XX', `A-2 department create returned HTTP ${created.status}.`, { status: created.status })
    }
  }

  const titles = [...new Set(records.map((record) => record.jobTitle))].sort((a, b) => a.localeCompare(b, 'ar'))
  for (const [index, title] of titles.entries()) {
    const before = count(`SELECT count(*) FROM job_title jt WHERE jt.archived_at IS NULL AND jt.name_ar='${exact(title)}'`, `jpmc-title-before-${index + 1}`)
    if (before > 1) throw new HarnessError('DATABASE_GUARD', `Duplicate live JPMC job title ${title}.`)
    if (!before) {
      const created = await a5.createJobTitle(admin, { nameAr: title }, { config, ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1-world-job-title-a5' } : {}) })
      if (created.status < 200 || created.status >= 300) throw new ProductError('API_NON_2XX', `A-5 job title create returned HTTP ${created.status}.`, { status: created.status })
    }
  }

  const repLogin = 'qa-jpmc-clientrep'
  const repEmail = `${repLogin}@example.test`
  const repState = JSON.parse(query(`
    SELECT json_build_object(
      'users',(SELECT count(*) FROM user_account WHERE login='${repLogin}'),
      'active_client_links',(SELECT count(*) FROM external_user_link eul JOIN user_account u ON u.id=eul.user_account_id JOIN client c ON c.id=eul.client_id WHERE u.login='${repLogin}' AND u.status='active' AND c.name_ar='${exact(clientName)}' AND eul.offboarded_at IS NULL)
    )::text
  `, 'jpmc-clientrep-before-invite')) as { users: number; active_client_links: number }
  if (repState.users > 1 || (repState.users === 1 && repState.active_client_links !== 1)) {
    throw new HarnessError('DATABASE_GUARD', 'Existing synthetic JPMC representative does not have one active link to the selected client.')
  }
  const reusedRepresentative = repState.users === 1
  if (!repState.users) {
    const invited = await a18.inviteClientRepresentative(admin, {
      client: clientName, displayName: 'JPMC QA Client Representative', email: repEmail, includeInvitationToken: true,
    }, { config, evidence: 'shot', evidenceKey: 'stage1-world-client-representative-a18' })
    if (invited.status < 200 || invited.status >= 300 || !invited.userId || !invited.invitationToken) {
      throw new ProductError('API_NON_2XX', 'A-18 did not return the synthetic JPMC representative invitation token.', { status: invited.status })
    }
    const acceptContext = await createContext(browser, { config })
    contexts.push(acceptContext)
    const password = `${process.env.SEED_DEFAULT_PASSWORD ?? ''}-JPMC`
    if (password.length < 12) throw new HarnessError('CONFIGURATION', 'Seeded QA password is unavailable for the synthetic external representative.')
    const accepted = await a13.acceptInvitation(await acceptContext.newPage(), { userId: invited.userId, token: invited.invitationToken, password }, { config, evidence: 'shot', evidenceKey: 'stage1-world-client-representative-accepted-a13' })
    if (accepted.status < 200 || accepted.status >= 300) throw new ProductError('API_NON_2XX', `A-13 invitation acceptance returned HTTP ${accepted.status}.`, { status: accepted.status })
    repState.users = 1
    repState.active_client_links = 1
  }

  const owners = ['U-121', 'U-112', 'U-133', 'U-104', 'U-140']
  const scopeResults: Array<{ login: string; scopeKind: string; scopeRef?: string; granted: boolean }> = []
  for (const login of owners) {
    const legalBefore = count(`SELECT count(*) FROM data_scope ds JOIN user_account u ON u.id=ds.user_account_id WHERE u.login='${login}' AND ds.scope_kind='legal_entity' AND ds.valid_from='${startDate}' AND ds.withdrawn_at IS NULL`, `jpmc-legal-scope-before-${login}`)
    if (!legalBefore) {
      const granted = await a13.grantScope(admin, { login, scopeKind: 'legal_entity', validFrom: startDate, reason: 'JPMC July 2026 QA coverage: owning-role setup scope.' }, { config, ...(login === owners[0] ? { evidence: 'shot' as const, evidenceKey: 'stage1-world-role-scope-a13' } : {}) })
      if (granted.status < 200 || granted.status >= 300) throw new ProductError('API_NON_2XX', `A-13 legal-entity scope failed for ${login}.`, { status: granted.status })
      scopeResults.push({ login, scopeKind: 'legal_entity', granted: true })
    } else scopeResults.push({ login, scopeKind: 'legal_entity', granted: false })

    for (const site of sites) {
      const siteBefore = count(`SELECT count(*) FROM data_scope ds JOIN user_account u ON u.id=ds.user_account_id JOIN site s ON s.id=ds.scope_ref WHERE u.login='${login}' AND ds.scope_kind='site' AND s.name_ar='${exact(site)}' AND ds.valid_from='${startDate}' AND ds.withdrawn_at IS NULL`, `jpmc-site-scope-before-${login}-${sites.indexOf(site)}`)
      if (!siteBefore) {
        const granted = await a13.grantScope(admin, { login, scopeKind: 'site', scopeRef: site, scopeHint: clientName, validFrom: startDate, reason: 'JPMC July 2026 QA coverage: owning-role site scope.' }, { config })
        if (granted.status < 200 || granted.status >= 300) throw new ProductError('API_NON_2XX', `A-13 site scope failed for ${login}.`, { status: granted.status })
        scopeResults.push({ login, scopeKind: 'site', scopeRef: site, granted: true })
      } else scopeResults.push({ login, scopeKind: 'site', scopeRef: site, granted: false })

      const deptBefore = count(`SELECT count(*) FROM data_scope ds JOIN user_account u ON u.id=ds.user_account_id JOIN department d ON d.id=ds.scope_ref JOIN site s ON s.id=d.site_id WHERE u.login='${login}' AND ds.scope_kind='department' AND d.name_ar='${exact(departmentName)}' AND s.name_ar='${exact(site)}' AND ds.valid_from='${startDate}' AND ds.withdrawn_at IS NULL`, `jpmc-department-scope-before-${login}-${sites.indexOf(site)}`)
      if (!deptBefore) {
        const granted = await a13.grantScope(admin, { login, scopeKind: 'department', scopeRef: departmentName, scopeHint: site, validFrom: startDate, reason: 'JPMC July 2026 QA coverage: owning-role department scope.' }, { config })
        if (granted.status < 200 || granted.status >= 300) throw new ProductError('API_NON_2XX', `A-13 department scope failed for ${login} at ${site}.`, { status: granted.status })
        scopeResults.push({ login, scopeKind: 'department', scopeRef: `${site}/${departmentName}`, granted: true })
      } else scopeResults.push({ login, scopeKind: 'department', scopeRef: `${site}/${departmentName}`, granted: false })
    }
  }

  const chainBefore = count(`SELECT count(*) FROM approval_chain ac JOIN client c ON c.id=ac.scope_ref WHERE c.name_ar='${exact(clientName)}' AND ac.scope_kind='client' AND ac.valid_from='${startDate}'`, 'jpmc-approval-chain-before-create')
  if (chainBefore > 1) throw new HarnessError('DATABASE_GUARD', 'More than one client approval-chain version begins on 2026-07-01.')
  if (!chainBefore) {
    const chain = await a14.createChainVersion(admin, {
      client: clientName, valid_from: startDate, name: 'JPMC & Shadeeh July 2026 daily-sheet approval chain',
      stations: [
        { role: 'مشرف الموقع', kind: 'preparer', required: true, mode: 'single', sla: null },
        { role: 'رئيس القسم', kind: 'supervisor', required: true, mode: 'single', sla: 24 },
        { role: 'الموارد البشرية', kind: 'hr', required: true, mode: 'single', sla: 24 },
        { role: 'ممثل العميل', kind: 'client_rep', required: true, mode: 'single', sla: 24 },
      ],
    }, { config, evidence: 'shot', evidenceKey: 'stage1-world-approval-chain-a14' })
    if (chain.status < 200 || chain.status >= 300) throw new ProductError('API_NON_2XX', `A-14 approval-chain create returned HTTP ${chain.status}.`, { status: chain.status })
  }
  const chainReadback = JSON.parse(query(`SELECT json_build_object('chains',count(DISTINCT ac.id),'stations',count(ast.id))::text FROM approval_chain ac LEFT JOIN approval_station ast ON ast.chain_id=ac.id JOIN client c ON c.id=ac.scope_ref WHERE c.name_ar='${exact(clientName)}' AND ac.scope_kind='client' AND ac.valid_from='${startDate}'`, 'jpmc-approval-chain-readback')) as { chains: number; stations: number }
  if (chainReadback.chains !== 1 || chainReadback.stations !== 4) throw new ProductError('UI_READBACK_MISMATCH', 'JPMC approval-chain readback differs from the required four owning roles.', { payload: chainReadback })

  const beforeOnboarding = count(`SELECT count(*) FROM onboarding_draft od JOIN person p ON p.id=od.person_id WHERE p.name_ar LIKE 'موظف ضمان J%'`, 'jpmc-onboarding-before-e7')
  if (beforeOnboarding) throw new HarnessError('DATABASE_GUARD', `Found ${beforeOnboarding} prior synthetic JPMC onboarding drafts; refusing to guess an alias map.`)
  const fieldContext = await createContext(browser, { config, userId: 'U-121' })
  const hrContext = await createContext(browser, { config, userId: 'U-133' })
  contexts.push(fieldContext, hrContext)
  const field = await loginAs(fieldContext, 'U-121', config)
  const hr = await loginAs(hrContext, 'U-133', config)
  const registered = new Map<string, { alias: string; jobNumber: string }>()
  const registeredPath = path.join(config.runDir, 'data/registered-people.json')
  for (const [index, person] of records.entries()) {
    const alias = person.alias
    const syntheticName = `موظف ضمان ${alias}`
    const draft = await e7.createDraft(field, { alias, nameAr: syntheticName, site: person.site, hireDate: startDate }, { config, ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1-world-first-onboarding-e7' } : {}) })
    if (!draft.id) throw new HarnessError('AUTOMATION', `E-7 create did not return a draft id for ${alias}.`)
    const submitted = await e7.submit(field, { draftId: draft.id, alias, nameAr: syntheticName }, { config })
    if (submitted.status < 200 || submitted.status >= 300) throw new ProductError('API_NON_2XX', `E-7 submit returned HTTP ${submitted.status} for ${alias}.`, { status: submitted.status })
    const approved = await e7.approve(hr, { draftId: draft.id, alias }, { config, ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1-world-first-approval-e7' } : {}) })
    if (approved.status < 200 || approved.status >= 300) throw new ProductError('API_NON_2XX', `E-7 approval returned HTTP ${approved.status} for ${alias}.`, { status: approved.status })
    const body = approved.json as { personId?: string; masterJobNumber?: string }
    if (!body.personId || !body.masterJobNumber) throw new HarnessError('AUTOMATION', `E-7 approval returned no system job number for ${alias}.`)
    registered.set(alias, { alias, jobNumber: body.masterJobNumber })
    writeFileSync(registeredPath, `${JSON.stringify([...registered.values()], null, 2)}\n`, { mode: 0o600 })
    process.stdout.write(`PASS E-7 approved ${alias} (${registered.size}/27)\n`)
  }

  const peopleReadback = JSON.parse(query(`
    SELECT json_build_object(
      'database',current_database(),
      'approved',count(DISTINCT od.id) FILTER (WHERE od.status='approved'),
      'people',count(DISTINCT p.id),
      'site_count',count(DISTINCT od.site_id)
    )::text FROM onboarding_draft od JOIN person p ON p.id=od.person_id
    WHERE p.name_ar LIKE 'موظف ضمان J%'
  `, 'jpmc-world-people-readback')) as { database: string; approved: number; people: number; site_count: number }
  if (peopleReadback.database !== config.expectedDb || peopleReadback.approved !== 27 || peopleReadback.people !== 27 || peopleReadback.site_count !== 2) {
    throw new ProductError('UI_READBACK_MISMATCH', 'JPMC onboarding readback differs from 27 approved people across two sites.', { payload: peopleReadback })
  }
  const organizationReadback = JSON.parse(query(`
    SELECT json_build_object(
      'client_count',(SELECT count(*) FROM client WHERE name_ar='${exact(clientName)}' AND archived_at IS NULL),
      'site_count',(SELECT count(*) FROM site s JOIN client c ON c.id=s.client_id WHERE c.name_ar='${exact(clientName)}' AND s.name_ar IN ('${exact(sites[0])}','${exact(sites[1])}') AND s.archived_at IS NULL),
      'department_count',(SELECT count(*) FROM department d JOIN site s ON s.id=d.site_id JOIN client c ON c.id=s.client_id WHERE c.name_ar='${exact(clientName)}' AND s.name_ar IN ('${exact(sites[0])}','${exact(sites[1])}') AND d.name_ar='${exact(departmentName)}' AND d.closed_on IS NULL),
      'job_title_count',(SELECT count(*) FROM job_title WHERE archived_at IS NULL AND name_ar IN (${titles.map((title) => `'${exact(title)}'`).join(',')})),
      'approval_chains',${chainReadback.chains},'approval_stations',${chainReadback.stations}
    )::text
  `, 'jpmc-world-organization-readback')) as Record<string, number>
  if (organizationReadback.client_count !== 1 || organizationReadback.site_count !== 2 || organizationReadback.department_count !== 2 || organizationReadback.job_title_count !== titles.length) {
    throw new ProductError('UI_READBACK_MISMATCH', 'JPMC organization readback differs from the requested client, sites, departments, or titles.', { payload: organizationReadback })
  }
  saveJson('world-setup-readback.json', {
    database: config.expectedDb, clientReusedFromP0: clientBefore === 1, organizationReadback, peopleReadback,
    scopes: scopeResults, approvalChain: chainReadback,
    clientRepresentative: { login: repLogin, emailDomain: 'example.test', role: 'client representative', invitation: 'accepted through A-13 public UI', reusedAfterPartialRun: reusedRepresentative },
    onboarding: { fieldActor: 'U-121', approver: 'U-133', count: registered.size, syntheticNames: true },
    siteConventions: records.map(({ alias, site, siteRule }) => ({ alias, site, siteRule })),
    titleConventions: records.filter((record) => record.jobTitleRule !== 'source title').map(({ alias, jobTitle, jobTitleRule }) => ({ alias, jobTitle, jobTitleRule })),
  })
  process.stdout.write(`PASS JPMC world setup ${JSON.stringify({ organizationReadback, peopleReadback, approvalChain: chainReadback, onboarded: registered.size })}\n`)
} finally {
  for (const context of contexts.reverse()) await closeContext(context)
  await browser.close()
}
