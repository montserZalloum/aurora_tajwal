import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { a1, a2, a5, a13, a14, e3, e7 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607' || config.apiPort !== 3560 || config.appPort !== 4733) {
  throw new HarnessError('CONFIGURATION', 'AMCO world setup requires its guarded 3560/4733 stack.')
}
const runDir = config.runDir
const peopleFile = path.join(runDir, 'data', 'people.json')
const source = JSON.parse(readFileSync(peopleFile, 'utf8')) as { people: Array<{ alias: string; source_row: number; name_ar: string; category: string }> }
if (source.people.length !== 51 || source.people[0]?.source_row !== 9 || source.people[0]?.alias !== 'A01') {
  throw new HarnessError('CONFIGURATION', 'AMCO alias map must contain 51 people beginning with A01 at workbook row 9.')
}

const clientCode = 'AMCO'
const clientName = 'AMCO'
const commercialContractCode = 'AMCO-2026-07'
const siteCode = 'AMCO-HK-SITE'
const siteName = 'AMCO H.K. Housekeeping'
const coverageDate = '2026-07-01'
const categories = [
  { label: 'Expact Housekeeping', departmentCode: 'AMCO-D-EXP', titleCode: 'AMCO-J-EXP' },
  { label: 'Housekeeping', departmentCode: 'AMCO-D-HK', titleCode: 'AMCO-J-HK' },
  { label: 'SV', departmentCode: 'AMCO-D-SV', titleCode: 'AMCO-J-SV' },
  { label: 'housekeeping', departmentCode: 'AMCO-D-HK-LC', titleCode: 'AMCO-J-HK-LC' },
]
const hireDatePlaceholder = '2026-07-01'
const placeholderReason = 'WORKAROUND: workbook has no hire dates; July period start entered only to complete required E-7 field registration.'
const journey = path.join(runDir, 'journey-log.md')
mkdirSync(path.join(runDir, 'screenshots'), { recursive: true, mode: 0o700 })
mkdirSync(path.join(runDir, 'sql'), { recursive: true, mode: 0o700 })
if (!existsSync(journey)) writeFileSync(journey, '# AMCO Housekeeping July 2026 — journey log\n\n| # | Business step | Owning actor | Result | Evidence / note |\n|---:|---|---|---|---|\n', { mode: 0o600 })
let journeyCount = readFileSync(journey, 'utf8').split('\n').filter((line) => /^\|\s*\d+\s*\|/.test(line)).length
function record(step: string, actor: string, result: string, note = '') {
  journeyCount += 1
  const safe = (value: string) => value.replaceAll('|', '\\|').replaceAll('\n', ' ')
  appendFileSync(journey, `| ${journeyCount} | ${safe(step)} | ${safe(actor)} | ${safe(result)} | ${safe(note)} |\n`)
}
function errorClass(error: unknown): string {
  if (error instanceof HarnessError) return 'harness'
  if (error instanceof ProductError) return 'product'
  return 'uncertain'
}
function errorKind(error: unknown): string {
  if (error instanceof Error) return error.name
  return 'UnknownError'
}
async function uiStep<T>(label: string, actor: string, run: () => Promise<T>, note = ''): Promise<T> {
  try {
    const result = await run()
    const status = result && typeof result === 'object' && 'status' in result ? Number((result as { status?: unknown }).status) : undefined
    if (status !== undefined && (status < 200 || status >= 300)) throw new ProductError('API_NON_2XX', `${label} returned HTTP ${status}.`, { status })
    record(label, actor, 'PASS', note)
    return result
  } catch (error) {
    record(label, actor, `BLOCKED (${errorClass(error)})`, errorKind(error))
    throw error
  }
}
function saveJson(relativePath: string, value: unknown) {
  const output = path.join(runDir, relativePath)
  mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
  writeFileSync(output, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
}
function existingCount(sql: string, name: string): number {
  return Number(readonlyQuery(sql, { name, config }).result.trim())
}
async function ensureUiRecord<T>(label: string, actor: string, sql: string, name: string, run: () => Promise<T>, note = ''): Promise<T | undefined> {
  const count = existingCount(sql, name)
  if (count === 1) {
    record(label, actor, 'PASS', [note, 'existing checkpoint verified with read-only SQL'].filter(Boolean).join('; '))
    return undefined
  }
  if (count !== 0) throw new ProductError('UI_READBACK_MISMATCH', `${label} expected zero or one existing record, found ${count}.`)
  return uiStep(label, actor, run, note)
}

const browser = await launchBrowser(config)
const adminContext = await createContext(browser, { config, userId: 'U-152' })
let fieldContext: Awaited<ReturnType<typeof createContext>> | undefined
let hrContext: Awaited<ReturnType<typeof createContext>> | undefined
try {
  const admin = await loginAs(adminContext, 'U-152', config)
  // Read-only A-1 access proves the browser request reaches the guarded API before any write.
  await a1.readClients(admin, { config })
  const runtimeIdentity = JSON.parse(readonlyQuery(`SELECT json_build_object(
    'current_database', current_database(),
    'api_runtime_sessions', (SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND application_name='qa-amco-api')
  )`, { name: 'amco-runtime-api-db-before-ui-writes', config }).result.trim()) as { current_database: string; api_runtime_sessions: number }
  if (runtimeIdentity.current_database !== config.expectedDb || runtimeIdentity.api_runtime_sessions < 1) {
    throw new HarnessError('DATABASE_GUARD', 'The runtime API pool is not connected to the expected AMCO database.')
  }
  record('Stack/API database guard', 'U-152 (Admin)', 'PASS', `DB=${runtimeIdentity.current_database}; runtime API sessions=${runtimeIdentity.api_runtime_sessions}; API :3560; app :4733`)
  await admin.screenshot({ path: path.join(runDir, 'screenshots', 'stack-ready-admin.png'), fullPage: true })

  await ensureUiRecord('A-1 create AMCO client', 'U-152 (Admin)', "SELECT count(*)::text FROM client WHERE code='AMCO'", 'amco-client-checkpoint', () => a1.createClient(admin, {
    code: clientCode,
    nameAr: 'AMCO',
    nameEn: 'AMCO Housekeeping',
  }, { config }))
  await ensureUiRecord('A-1 create July 2026 commercial contract', 'U-152 (Admin)', "SELECT count(*)::text FROM commercial_contract WHERE code='AMCO-2026-07'", 'amco-contract-checkpoint', () => a1.createCommercialContract(admin, {
    clientCode,
    code: commercialContractCode,
    validFrom: coverageDate,
  }, { config }), 'No price list or end date was supplied by the workbook; left unset.')
  await ensureUiRecord('A-2 create AMCO Housekeeping site', 'U-152 (Admin)', "SELECT count(*)::text FROM site WHERE code='AMCO-HK-SITE'", 'amco-site-checkpoint', () => a2.createSite(admin, {
    client: clientCode,
    code: siteCode,
    nameAr: siteName,
    nameEn: siteName,
  }, { config }), 'Location left unset because the source gives none.')

  const departmentNames: string[] = []
  for (const category of categories) {
    await ensureUiRecord(`A-2 create department ${category.label}`, 'U-152 (Admin)', `SELECT count(*)::text FROM department WHERE code='${category.departmentCode}'`, `amco-department-${category.departmentCode}-checkpoint`, () => a2.createDepartment(admin, {
      site: siteName,
      code: category.departmentCode,
      nameAr: category.label,
      nameEn: category.label,
      openedOn: coverageDate,
    }, { config }), 'Opened-on date uses the coverage-period start; the workbook does not provide department opening dates.')
    departmentNames.push(category.label)
  }
  for (const category of categories) {
    await ensureUiRecord(`A-5 create job title ${category.label}`, 'U-152 (Admin)', `SELECT count(*)::text FROM job_title WHERE code='${category.titleCode}'`, `amco-job-title-${category.titleCode}-checkpoint`, () => a5.createJobTitle(admin, {
      code: category.titleCode,
      nameAr: category.label,
      nameEn: category.label,
    }, { config }), 'No pay rates or billing price were entered.')
  }

  await ensureUiRecord('A-14 create client daily-sheet approval chain', 'U-152 (Admin)', "SELECT count(*)::text FROM approval_chain ac JOIN client c ON c.id=ac.scope_ref WHERE c.code='AMCO' AND ac.scope_kind='client' AND ac.valid_from=DATE '2026-07-01'", 'amco-chain-checkpoint', () => a14.createChainVersion(admin, {
    client: clientName,
    valid_from: coverageDate,
    name: 'AMCO July 2026 daily-sheet approval chain',
    stations: [
      { role: 'مشرف الموقع', kind: 'preparer', required: true, mode: 'single', sla: null },
      { role: 'رئيس القسم', kind: 'supervisor', required: true, mode: 'single', sla: 24 },
      { role: 'الموارد البشرية', kind: 'hr', required: true, mode: 'single', sla: 24 },
      { role: 'ممثل العميل', kind: 'client_rep', required: true, mode: 'single', sla: 24 },
    ],
  }, { config }), 'Created before any daily sheet is signed; client representative identity/contact was not supplied.')
  const chainView = await a14.openClientChain(admin, clientName, { config, evidence: 'shot', evidenceKey: 'amco-client-approval-chain' }) as { versions?: unknown[]; selected?: string }
  record('A-14 read approval chain', 'U-152 (Admin)', 'PASS', `versions=${chainView.versions?.length ?? 0}; detail screenshot saved`)

  for (const login of ['U-121', 'U-133']) {
    const roleLabel = login === 'U-121' ? 'site supervisor' : 'HR'
    await ensureUiRecord(`A-13 grant ${roleLabel} AMCO legal-entity scope`, 'U-152 (Admin)', `SELECT count(*)::text FROM data_scope ds JOIN user_account u ON u.id=ds.user_account_id WHERE u.login='${login}' AND ds.scope_kind='legal_entity' AND ds.valid_from=DATE '2026-07-01' AND ds.withdrawn_at IS NULL`, `amco-scope-${login}-legal-checkpoint`, () => a13.grantScope(admin, {
      login, scopeKind: 'legal_entity', validFrom: coverageDate, reason: 'AMCO July 2026 field registration and HR review scope.',
    }, { config }))
    await ensureUiRecord(`A-13 grant ${roleLabel} AMCO site scope`, 'U-152 (Admin)', `SELECT count(*)::text FROM data_scope ds JOIN user_account u ON u.id=ds.user_account_id JOIN site s ON s.id=ds.scope_ref WHERE u.login='${login}' AND ds.scope_kind='site' AND s.code='${siteCode}' AND ds.valid_from=DATE '2026-07-01' AND ds.withdrawn_at IS NULL`, `amco-scope-${login}-site-checkpoint`, () => a13.grantScope(admin, {
      login, scopeKind: 'site', scopeRef: siteName, scopeHint: siteCode, validFrom: coverageDate, reason: 'AMCO July 2026 field registration and HR review scope.',
    }, { config }))
    for (const department of departmentNames) {
      const category = categories.find((candidate) => candidate.label === department)!
      await ensureUiRecord(`A-13 grant ${roleLabel} department scope ${department}`, 'U-152 (Admin)', `SELECT count(*)::text FROM data_scope ds JOIN user_account u ON u.id=ds.user_account_id JOIN department d ON d.id=ds.scope_ref WHERE u.login='${login}' AND ds.scope_kind='department' AND d.code='${category.departmentCode}' AND ds.valid_from=DATE '2026-07-01' AND ds.withdrawn_at IS NULL`, `amco-scope-${login}-${category.departmentCode}-checkpoint`, () => a13.grantScope(admin, {
        login, scopeKind: 'department', scopeRef: department, scopeHint: category.departmentCode, validFrom: coverageDate, reason: 'AMCO July 2026 field registration and HR review scope.',
      }, { config }))
    }
  }

  const orgReadback = JSON.parse(readonlyQuery(`SELECT json_build_object(
    'current_database', current_database(),
    'client_count', (SELECT count(*) FROM client WHERE code='AMCO'),
    'commercial_contract_count', (SELECT count(*) FROM commercial_contract WHERE code='AMCO-2026-07'),
    'site_count', (SELECT count(*) FROM site WHERE code='AMCO-HK-SITE'),
    'department_count', (SELECT count(*) FROM department WHERE code IN ('AMCO-D-EXP','AMCO-D-HK','AMCO-D-SV','AMCO-D-HK-LC')),
    'job_title_count', (SELECT count(*) FROM job_title WHERE code IN ('AMCO-J-EXP','AMCO-J-HK','AMCO-J-SV','AMCO-J-HK-LC')),
    'chain_count', (SELECT count(*) FROM approval_chain ac JOIN client c ON c.id=ac.scope_ref WHERE c.code='AMCO' AND ac.scope_kind='client' AND ac.valid_from=DATE '2026-07-01'),
    'chain_station_count', (SELECT count(*) FROM approval_station st JOIN approval_chain ac ON ac.id=st.chain_id JOIN client c ON c.id=ac.scope_ref WHERE c.code='AMCO' AND ac.scope_kind='client' AND ac.valid_from=DATE '2026-07-01'),
    'scoped_users', (SELECT count(DISTINCT u.login) FROM data_scope ds JOIN user_account u ON u.id=ds.user_account_id WHERE u.login IN ('U-121','U-133') AND ds.withdrawn_at IS NULL)
  )`, { name: 'amco-organization-and-chain-readback', config }).result.trim()) as Record<string, string | number>
  if (orgReadback.current_database !== config.expectedDb || orgReadback.client_count !== 1 || orgReadback.commercial_contract_count !== 1
    || orgReadback.site_count !== 1 || orgReadback.department_count !== 4 || orgReadback.job_title_count !== 4
    || orgReadback.chain_count !== 1 || orgReadback.chain_station_count !== 4 || orgReadback.scoped_users !== 2) {
    throw new ProductError('UI_READBACK_MISMATCH', 'AMCO organization/approval-chain read-back did not match UI setup.', { payload: orgReadback })
  }
  saveJson('data/organization-readback.json', orgReadback)
  record('Organization + chain SQL checkpoint', 'read-only SQL', 'PASS', '1 client, 1 commercial contract, 1 site, 4 departments, 4 job titles, 1 four-station chain, 2 scoped owning roles.')

  fieldContext = await createContext(browser, { config, userId: 'U-121' })
  hrContext = await createContext(browser, { config, userId: 'U-133' })
  const field = await loginAs(fieldContext, 'U-121', config)
  const hr = await loginAs(hrContext, 'U-133', config)
  const registered: Array<{ alias: string; personId: string; jobNumber: string; draftId: string }> = []
  const registrationResults: Array<{ alias: string; source_row: number; status: string; class?: string; error?: string }> = []
  for (const person of source.people) {
    const escapedName = person.name_ar.replaceAll("'", "''")
    const existingRaw = readonlyQuery(`SELECT json_build_object('draftId',od.id,'personId',p.id,'jobNumber',p.master_job_number) FROM onboarding_draft od JOIN person p ON p.id=od.person_id JOIN site s ON s.id=od.site_id WHERE s.code='${siteCode}' AND p.name_ar='${escapedName}' AND od.status='approved' ORDER BY od.created_at DESC LIMIT 1`, {
      name: `amco-e7-existing-approved-${person.alias}`, config,
    }).result.trim()
    if (existingRaw) {
      const existing = JSON.parse(existingRaw) as { draftId: string; personId: string; jobNumber: string }
      registered.push({ alias: person.alias, personId: existing.personId, jobNumber: existing.jobNumber, draftId: existing.draftId })
      registrationResults.push({ alias: person.alias, source_row: person.source_row, status: 'PASS' })
      record(`E-7 field registration + HR approval ${person.alias}`, 'U-121 (field) → U-133 (HR)', 'PASS', 'existing approved AMCO UI checkpoint verified with read-only SQL')
      continue
    }
    let activeDraftId = ''
    try {
      const draft = await e7.createDraft(field, {
        alias: person.alias,
        nameAr: person.name_ar,
        site: siteName,
        hireDate: hireDatePlaceholder,
      }, { config })
      activeDraftId = draft.id
      await e7.submit(field, { draftId: activeDraftId, alias: person.alias, nameAr: person.name_ar }, { config })
      const options = person.alias === source.people[source.people.length - 1]?.alias
        ? { config, evidence: 'shot' as const, evidenceKey: 'amco-people-field-registration-hr-approval-complete' }
        : { config }
      const approval = await e7.approve(hr, { draftId: activeDraftId, alias: person.alias }, options)
      const body = approval.json as { personId?: string; masterJobNumber?: string }
      if (!body.personId || !body.masterJobNumber) throw new HarnessError('AUTOMATION', 'E-7 approval did not return its person and job-number keys.')
      registered.push({ alias: person.alias, personId: body.personId, jobNumber: body.masterJobNumber, draftId: activeDraftId })
      registrationResults.push({ alias: person.alias, source_row: person.source_row, status: 'PASS' })
      record(`E-7 field registration + HR approval ${person.alias}`, 'U-121 (field) → U-133 (HR)', 'PASS', `hire-date WORKAROUND ${hireDatePlaceholder}`)
    } catch (error) {
      const klass = errorClass(error)
      registrationResults.push({ alias: person.alias, source_row: person.source_row, status: 'NON-PASS', class: klass, error: errorKind(error) })
      record(`E-7 field registration + HR approval ${person.alias}`, 'U-121 (field) → U-133 (HR)', `NON-PASS (${klass})`, errorKind(error))
      if (activeDraftId) await field.screenshot({ path: path.join(runDir, 'screenshots', `e7-failure-${person.alias}.png`), fullPage: true }).catch(() => undefined)
    }
  }
  saveJson('data/registration-results.json', registrationResults)
  saveJson('data/registered-people.json', registered)
  const ids = registered.map(person => `'${person.personId.replaceAll("'", "''")}'`).join(',') || "'__none__'"
  const peopleReadback = JSON.parse(readonlyQuery(`SELECT json_build_object(
    'current_database', current_database(),
    'people', count(DISTINCT p.id),
    'approved', count(DISTINCT od.id) FILTER (WHERE od.status='approved'),
    'employment_contracts', (SELECT count(*) FROM employment_contract ec WHERE ec.person_id IN (${ids}))
  ) FROM onboarding_draft od JOIN person p ON p.id=od.person_id WHERE p.id IN (${ids})`, {
    name: 'amco-51-people-field-registration-hr-approval-readback', config,
  }).result.trim()) as { current_database: string; people: number; approved: number; employment_contracts: number }
  if (peopleReadback.current_database !== config.expectedDb || peopleReadback.people !== 51 || peopleReadback.approved !== 51 || peopleReadback.employment_contracts !== 0) {
    throw new ProductError('UI_READBACK_MISMATCH', `AMCO person approval read-back mismatch: ${JSON.stringify(peopleReadback)}`, { payload: peopleReadback })
  }
  saveJson('data/people-readback.json', peopleReadback)
  record('People SQL checkpoint', 'read-only SQL', 'PASS', '51 source aliases approved; 0 employment contracts/pay rates created.')

  const first = registered[0]
  if (!first) throw new HarnessError('CONFIGURATION', 'No approved AMCO person is available for the E-3 read-only inspection.')
  const e3Requirements = await e3.inspectCreateContractForm(hr, { person: first.jobNumber, personId: first.personId }, {
    config, evidence: 'shot', evidenceKey: 'amco-e3-contract-form-requirements',
  })
  saveJson('data/e3-contract-requirements.json', e3Requirements)
  const contractsReadback = Number(readonlyQuery(`SELECT count(*)::text FROM employment_contract WHERE person_id='${first.personId.replaceAll("'", "''")}'`, {
    name: 'amco-e3-inspection-contract-not-saved', config,
  }).result.trim())
  if (contractsReadback !== 0) throw new ProductError('UI_READBACK_MISMATCH', 'E-3 inspection unexpectedly persisted an employment contract.')
  record('E-3 pay fields inspected without save', 'U-133 (HR)', 'PASS', 'Form requirements/options saved to data/e3-contract-requirements.json; SQL confirms no contract.')

  const revision = execFileSync('git', ['-C', config.worktree, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  const environment = [
    '# AMCO stage 1 scope and environment',
    '',
    `- Git revision: \`${revision}\` (branch \`qa/coverage-2026-07-amco\`).`,
    `- Working database: \`${config.expectedDb}\`; migration head: \`${JSON.parse(readFileSync(path.join(runDir, 'data', `p0-readback-${config.expectedDb}.json`), 'utf8')).migrationHead}\`; seed: p0 only before UI setup.`,
    '- API: `http://localhost:3560`; app: `http://localhost:4733`; runtime API session and API-pool `SELECT current_database()` both matched the guarded database.',
    '- E2E guard: `QA_EXPECTED_DB=tajwal_qa_amco_202607`; `TAJWAL_E2E_EXPECTED_DB` and all PostgreSQL URLs were matched to the same database.',
    '- Owning accounts used: U-152 Admin for A-1/A-2/A-5/A-13/A-14; U-121 site supervisor for E-7 capture and submit; U-133 HR for E-7 approval and E-3 inspection.',
    '- Stack start: `scripts/qa-env.sh tajwal_qa_amco_202607` then `scripts/start-stack.sh tajwal_qa_amco_202607`; stack stop: `scripts/stop-stack.sh tajwal_qa_amco_202607`.',
    '- Snapshot: `tajwal_qa_amco_202607_snap_world` (created after UI completion; retained).',
    '- Databases created for this run: `tajwal_qa_amco_202607`, `tajwal_qa_amco_202607_snap_world`; disposable action-smoke clone is created/dropped separately and recorded in the report.',
    '- Worker choice: current Codex session; kept the same deterministic UI stack workflow while generalizing the two reusable actions needed for sourced names and E-3 read-only inspection.',
  ].join('\n') + '\n'
  writeFileSync(path.join(runDir, 'scope-and-environment.md'), environment, { mode: 0o600 })
  saveJson('data/stage1-summary.json', {
    sourcePeople: source.people.length,
    registeredAndApproved: registered.length,
    registrationNonPasses: registrationResults.filter(row => row.status !== 'PASS').length,
    categories: categories.map(category => category.label),
    client: clientCode,
    commercialContract: commercialContractCode,
    site: siteCode,
    departments: categories.map(category => category.departmentCode),
    jobTitles: categories.map(category => category.titleCode),
    hireDateWorkaround: hireDatePlaceholder,
    hireDateWorkaroundReason: placeholderReason,
    employmentContractsCreated: 0,
  })
  process.stdout.write(`AMCO WORLD PASS people=${registered.length}/51 categories=${categories.length} employment_contracts=0\n`)
} finally {
  if (fieldContext) await closeContext(fieldContext)
  if (hrContext) await closeContext(hrContext)
  await closeContext(adminContext)
  await browser.close()
}
