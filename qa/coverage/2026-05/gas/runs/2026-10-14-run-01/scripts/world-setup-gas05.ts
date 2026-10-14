import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a1, a2, a5, a13 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_gas05_202605'
const startDate = '2026-05-01'
const clientName = 'شركة العطارات للتشغيل والصيانة (OMCO)'
const siteName = 'العطارات — مشروع الغاز'
const departmentName = 'GAS CYLINDER'
const jobTitle = 'عامل'
const adminLogin = 'U-152'
const rosterPmLogin = 'U-140'
if (config.expectedDb !== database || config.apiPort !== 3620 || config.appPort !== 4793) {
  throw new HarnessError('CONFIGURATION', 'GAS05 organization setup requires the guarded 3620/4793 stack.')
}
const setupMap = JSON.parse(readFileSync(path.join(config.runDir, 'data/gas05-setup-map.json'), 'utf8')) as { database: string; people: unknown[] }
if (setupMap.database !== database || setupMap.people.length !== 17) {
  throw new HarnessError('CONFIGURATION', 'GAS05 organization setup needs the validated 17-person input map.')
}

const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const query = (sql: string, name: string) => readonlyQuery(sql, { name: `gas05-org-${name}`, config }).result.trim()
const count = (sql: string, name: string) => Number(query(sql, name))
const saveData = (name: string, value: unknown) => {
  const output = path.join(config.runDir, 'data', name)
  mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
  writeFileSync(output, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
}

const browser = await launchBrowser(config)
const adminContext = await createContext(browser, { config, userId: adminLogin })
let rosterPmScopes: Array<{ kind: string; ref: string; validFrom: string }> = []
let reusedClient = false
try {
  const admin = await loginAs(adminContext, adminLogin, config)
  const clientCount = count(`SELECT count(*) FROM client WHERE name_ar=${quote(clientName)} AND archived_at IS NULL`, 'client-before')
  if (clientCount > 1) throw new HarnessError('DATABASE', 'More than one active OMCO client exists in this run database.')
  reusedClient = clientCount === 1
  if (!reusedClient) {
    const result = await a1.createClient(admin, { nameAr: clientName }, { config, evidence: 'shot', evidenceKey: 'stage1-gas05-client-a1' })
    if (result.status < 200 || result.status >= 300) throw new ProductError('API_NON_2XX', `A-1 OMCO client create returned HTTP ${result.status}.`, { status: result.status, payload: result.json })
  }

  const siteCount = count(`SELECT count(*) FROM site s JOIN client c ON c.id=s.client_id WHERE c.name_ar=${quote(clientName)} AND s.name_ar=${quote(siteName)} AND s.archived_at IS NULL`, 'site-before')
  if (siteCount > 1) throw new HarnessError('DATABASE', 'More than one active Attarat GAS site exists.')
  if (siteCount === 0) {
    const result = await a2.createSite(admin, { client: clientName, nameAr: siteName }, { config, evidence: 'shot', evidenceKey: 'stage1-gas05-site-a2' })
    if (result.status < 200 || result.status >= 300) throw new ProductError('API_NON_2XX', `A-2 Attarat site create returned HTTP ${result.status}.`, { status: result.status, payload: result.json })
  }

  const departmentCount = count(`
    SELECT count(*) FROM department d JOIN site s ON s.id=d.site_id JOIN client c ON c.id=s.client_id
     WHERE c.name_ar=${quote(clientName)} AND s.name_ar=${quote(siteName)} AND d.name_ar=${quote(departmentName)} AND d.closed_on IS NULL
  `, 'department-before')
  if (departmentCount > 1) throw new HarnessError('DATABASE', 'More than one active GAS CYLINDER department exists.')
  if (departmentCount === 0) {
    const result = await a2.createDepartment(admin, { site: siteName, nameAr: departmentName, openedOn: startDate }, { config, evidence: 'shot', evidenceKey: 'stage1-gas05-department-a2' })
    if (result.status < 200 || result.status >= 300) throw new ProductError('API_NON_2XX', `A-2 GAS CYLINDER create returned HTTP ${result.status}.`, { status: result.status, payload: result.json })
  }

  const titleCount = count(`SELECT count(*) FROM job_title WHERE name_ar=${quote(jobTitle)} AND archived_at IS NULL`, 'job-title-before')
  if (titleCount > 1) throw new HarnessError('DATABASE', 'More than one active job title «عامل» exists.')
  if (titleCount === 0) {
    const result = await a5.createJobTitle(admin, { nameAr: jobTitle }, { config, evidence: 'shot', evidenceKey: 'stage1-gas05-job-title-a5' })
    if (result.status < 200 || result.status >= 300) throw new ProductError('API_NON_2XX', `A-5 job title create returned HTTP ${result.status}.`, { status: result.status, payload: result.json })
  }

  const idsRaw = query(`
    SELECT json_build_object('legalEntityId',s.legal_entity_id,'clientId',c.id,'siteId',s.id,'departmentId',d.id)::text
      FROM client c JOIN site s ON s.client_id=c.id JOIN department d ON d.site_id=s.id
     WHERE c.name_ar=${quote(clientName)} AND s.name_ar=${quote(siteName)} AND d.name_ar=${quote(departmentName)} AND d.closed_on IS NULL
  `, 'persisted-organization-ids')
  if (!idsRaw) throw new HarnessError('DATABASE', 'Persisted OMCO client/site/department IDs were not found.')
  const ids = JSON.parse(idsRaw) as { legalEntityId: string; clientId: string; siteId: string; departmentId: string }
  if (!ids.legalEntityId || !ids.clientId || !ids.siteId || !ids.departmentId) throw new HarnessError('DATABASE', 'Persisted GAS05 organization IDs are incomplete.')

  const pmScopes = [
    { kind: 'legal_entity' as const, ref: ids.legalEntityId },
    { kind: 'site' as const, ref: ids.siteId, label: siteName, hint: clientName },
    { kind: 'department' as const, ref: ids.departmentId, label: departmentName, hint: siteName },
  ]
  const scopeReason = 'GAS05 May 2026 coverage: minimum project-manager scope for GAS roster administration, client approval-chain setup, and next-stage A-17 OT authorization.'
  for (const [index, spec] of pmScopes.entries()) {
    const exists = count(`
      SELECT count(*) FROM data_scope ds JOIN user_account u ON u.id=ds.user_account_id
       WHERE u.login=${quote(rosterPmLogin)} AND ds.scope_kind=${quote(spec.kind)} AND ds.scope_ref=${quote(spec.ref)}
         AND ds.valid_from=DATE '${startDate}' AND ds.withdrawn_at IS NULL
    `, `pm-${spec.kind}-scope-before`)
    if (!exists) {
      const result = await a13.grantScope(admin, {
        login: rosterPmLogin,
        scopeKind: spec.kind,
        ...(spec.kind !== 'legal_entity' ? { scopeRef: spec.label, scopeHint: spec.hint } : {}),
        validFrom: startDate,
        reason: scopeReason,
      }, { config, ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1-gas05-pm-entity-scope-a13' } : {}) })
      if (result.status < 200 || result.status >= 300) throw new ProductError('API_NON_2XX', `A-13 ${spec.kind} PM scope returned HTTP ${result.status}.`, { status: result.status, payload: result.json })
    }
  }
  rosterPmScopes = JSON.parse(query(`
    SELECT coalesce(json_agg(json_build_object('kind',ds.scope_kind,'ref',ds.scope_ref,'validFrom',ds.valid_from::text)
      ORDER BY ds.scope_kind),'[]'::json)::text
      FROM data_scope ds JOIN user_account u ON u.id=ds.user_account_id
     WHERE u.login=${quote(rosterPmLogin)} AND ds.valid_from=DATE '${startDate}' AND ds.withdrawn_at IS NULL
       AND ((ds.scope_kind='legal_entity' AND ds.scope_ref=${quote(ids.legalEntityId)})
         OR (ds.scope_kind='site' AND ds.scope_ref=${quote(ids.siteId)})
         OR (ds.scope_kind='department' AND ds.scope_ref=${quote(ids.departmentId)}))
  `, 'pm-scope-final')) as Array<{ kind: string; ref: string; validFrom: string }>
  if (rosterPmScopes.length !== 3 || rosterPmScopes.some((row) => row.validFrom !== startDate)) {
    throw new HarnessError('DATABASE', `U-140 project-manager scope readback is incomplete: ${JSON.stringify(rosterPmScopes)}`)
  }

  const qaOrgPath = path.join(config.runDir, 'qa-org.json')
  writeFileSync(qaOrgPath, `${JSON.stringify({
    ...ids,
    prefix: 'QA-GAS05',
    compositePersonas: ['department_head'],
  }, null, 2)}\n`, { mode: 0o600 })
  const roleRows = JSON.parse(query(`
    SELECT coalesce(json_agg(r.code ORDER BY r.code),'[]'::json)::text
      FROM user_role ur JOIN role r ON r.id=ur.role_id JOIN user_account u ON u.id=ur.user_account_id
     WHERE u.login=${quote(rosterPmLogin)}
  `, 'pm-role-readback')) as string[]
  if (!roleRows.includes('project_manager')) throw new HarnessError('DATABASE', 'The p0-seeded U-140 project manager role is missing.')

  saveData('gas05-org-readback.json', {
    database,
    organizationActor: `${adminLogin} / p0 admin owning the existing default legal entity; A-1/A-2/A-5`,
    organization: { legalEntityId: ids.legalEntityId, clientId: ids.clientId, client: clientName, siteId: ids.siteId, site: siteName, departmentId: ids.departmentId, department: departmentName },
    clientCreatedOrReused: reusedClient ? 'reused exact match after p0 restore' : 'created through A-1',
    billing: { workPackages: 0, A4PriceLists: 0, billedContracts: 0, invoices: 0, billingRuns: 0 },
    jobTitle: { title: jobTitle, convention: 'CONVENTION JOB-TITLE; source SALARY!AT blank, use Sheet1!AK “عامل” (SI-019).' },
    qaOrgFile: 'qa-org.json',
    qaAccountSeed: { prefix: 'QA-GAS05', compositePersonas: ['department_head'], command: 'pnpm -C api db:seed:qa <absolute-path>/qa-org.json' },
    projectManager: { login: rosterPmLogin, seededBy: 'p0', roles: roleRows, scopes: rosterPmScopes, scopeActor: `${adminLogin} via A-13`, nextStageOtAuthorizer: true },
  })
} finally {
  await closeContext(adminContext)
  await browser.close()
}

const finalCounts = JSON.parse(query(`
  SELECT json_build_object('database',current_database(),
    'clients',(SELECT count(*) FROM client WHERE name_ar=${quote(clientName)} AND archived_at IS NULL),
    'sites',(SELECT count(*) FROM site s JOIN client c ON c.id=s.client_id WHERE c.name_ar=${quote(clientName)} AND s.name_ar=${quote(siteName)} AND s.archived_at IS NULL),
    'departments',(SELECT count(*) FROM department d JOIN site s ON s.id=d.site_id JOIN client c ON c.id=s.client_id
      WHERE c.name_ar=${quote(clientName)} AND s.name_ar=${quote(siteName)} AND d.name_ar=${quote(departmentName)} AND d.closed_on IS NULL),
    'dailySheets',(SELECT count(*) FROM daily_sheet))::text
`, 'organization-count-readback')) as { database: string; clients: number; sites: number; departments: number; dailySheets: number }
if (finalCounts.database !== database || finalCounts.clients !== 1 || finalCounts.sites !== 1 || finalCounts.departments !== 1 || finalCounts.dailySheets !== 0) {
  throw new HarnessError('DATABASE', `GAS05 organization readback differs: ${JSON.stringify(finalCounts)}`)
}
saveData('gas05-org-counts.json', finalCounts)
process.stdout.write(`PASS GAS05 organization ${JSON.stringify({ ...finalCounts, qaOrg: 'qa-org.json', pmScopes: rosterPmScopes.length })}\n`)
