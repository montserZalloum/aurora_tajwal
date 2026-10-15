import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a1, a2 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_shut0405_202605'
const startDate = '2026-04-13'
const clientName = 'شركة العطارات للتشغيل والصيانة (OMCO)'
const clientNameEn = 'Al Attarat Operations & Maintenance Company (OMCO)'
const siteName = 'العطارات — شت داون 2026'
const departmentName = 'Shutdown'
const adminLogin = 'U-152'

if (config.expectedDb !== database || config.apiPort !== 3650 || config.appPort !== 4823) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 organization setup requires the guarded 3650/4823 stack.')
}

const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const query = (sql: string, name: string) => readonlyQuery(sql, { name: `shut0405-1a-org-${name}`, config }).result.trim()
const count = (sql: string, name: string) => Number(query(sql, name))
const defaultEntities = JSON.parse(query(`
  SELECT coalesce(json_agg(json_build_object('id',id,'code',code,'name',name_ar,'isDefault',is_default,'status',status)),'[]'::json)::text
  FROM legal_entity WHERE code='TAJWAL' AND is_default IS TRUE AND status='active'
`, 'default-legal-entity')) as Array<{ id: string; code: string; name: string; isDefault: boolean; status: string }>
const adminEntityId = query(`SELECT legal_entity_id FROM user_account WHERE login=${quote(adminLogin)}`, 'bootstrap-admin-entity')
if (defaultEntities.length !== 1 || adminEntityId !== defaultEntities[0]!.id) {
  throw new HarnessError('CONFIGURATION', `SHUT0405 A-1/A-2 setup requires p0's active TAJWAL default entity to match the bootstrap admin; entity=${JSON.stringify(defaultEntities)}, actorEntityId=${adminEntityId}.`)
}
const legalEntityId = defaultEntities[0]!.id

const clientCount = count(`SELECT count(*) FROM client WHERE legal_entity_id=${quote(legalEntityId)} AND name_ar=${quote(clientName)} AND archived_at IS NULL`, 'client-before')
if (clientCount > 1) throw new HarnessError('DATABASE', 'More than one active SHUT0405 client exists.')
const siteCount = count(`
  SELECT count(*) FROM site s JOIN client c ON c.id=s.client_id
   WHERE c.legal_entity_id=${quote(legalEntityId)} AND c.name_ar=${quote(clientName)} AND s.name_ar=${quote(siteName)} AND s.archived_at IS NULL
`, 'site-before')
if (siteCount > 1) throw new HarnessError('DATABASE', 'More than one active SHUT0405 site exists.')
const departmentCount = count(`
  SELECT count(*) FROM department d JOIN site s ON s.id=d.site_id JOIN client c ON c.id=s.client_id
   WHERE c.legal_entity_id=${quote(legalEntityId)} AND c.name_ar=${quote(clientName)} AND s.name_ar=${quote(siteName)} AND d.name_ar=${quote(departmentName)} AND d.closed_on IS NULL
`, 'department-before')
if (departmentCount > 1) throw new HarnessError('DATABASE', 'More than one open SHUT0405 department exists.')

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: adminLogin })
let clientCreated = false
let siteCreated = false
let departmentCreated = false
try {
  const admin = await loginAs(context, adminLogin, config)
  if (clientCount === 0) {
    const result = await a1.createClient(admin, { nameAr: clientName, nameEn: clientNameEn }, { config, evidence: 'shot', evidenceKey: 'stage1a-shut0405-client-a1' })
    if (result.status < 200 || result.status >= 300) throw new ProductError('API_NON_2XX', `A-1 SHUT0405 client create returned HTTP ${result.status}.`, { status: result.status, payload: result.json })
    clientCreated = true
  }
  if (siteCount === 0) {
    const result = await a2.createSite(admin, { client: clientName, nameAr: siteName }, { config, evidence: 'shot', evidenceKey: 'stage1a-shut0405-site-a2' })
    if (result.status < 200 || result.status >= 300) throw new ProductError('API_NON_2XX', `A-2 SHUT0405 site create returned HTTP ${result.status}.`, { status: result.status, payload: result.json })
    siteCreated = true
  }
  if (departmentCount === 0) {
    const result = await a2.createDepartment(admin, { site: siteName, nameAr: departmentName, openedOn: startDate }, { config, evidence: 'shot', evidenceKey: 'stage1a-shut0405-department-a2' })
    if (result.status < 200 || result.status >= 300) throw new ProductError('API_NON_2XX', `A-2 SHUT0405 department create returned HTTP ${result.status}.`, { status: result.status, payload: result.json })
    departmentCreated = true
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const idsRaw = query(`
  SELECT json_build_object('legalEntityId',c.legal_entity_id,'clientId',c.id,'siteId',s.id,'departmentId',d.id)::text
    FROM client c JOIN site s ON s.client_id=c.id JOIN department d ON d.site_id=s.id
   WHERE c.legal_entity_id=${quote(legalEntityId)} AND c.name_ar=${quote(clientName)} AND s.name_ar=${quote(siteName)}
     AND d.name_ar=${quote(departmentName)} AND c.archived_at IS NULL AND s.archived_at IS NULL AND d.closed_on IS NULL
`, 'persisted-organization-ids')
if (!idsRaw) throw new HarnessError('DATABASE', 'Persisted SHUT0405 client/site/department IDs were not found.')
const org = JSON.parse(idsRaw) as { legalEntityId: string; clientId: string; siteId: string; departmentId: string }
if (org.legalEntityId !== legalEntityId || !org.clientId || !org.siteId || !org.departmentId) {
  throw new HarnessError('DATABASE', `SHUT0405 organization IDs are incomplete or outside the default entity: ${JSON.stringify(org)}.`)
}

const runData = path.join(config.runDir, 'data')
mkdirSync(runData, { recursive: true, mode: 0o700 })
const qaOrg = { ...org, prefix: 'QA-SHUT0405', compositePersonas: ['department_head'] }
writeFileSync(path.join(runData, 'qa-org.json'), `${JSON.stringify(qaOrg, null, 2)}\n`, { mode: 0o600 })
const output = {
  database,
  legalEntity: defaultEntities[0],
  client: { id: org.clientId, nameAr: clientName, nameEn: clientNameEn, created: clientCreated, actor: `${adminLogin} / Admin bootstrap via A-1` },
  site: { id: org.siteId, nameAr: siteName, created: siteCreated, actor: `${adminLogin} / Admin bootstrap via A-2` },
  department: { id: org.departmentId, nameAr: departmentName, openedOn: startDate, created: departmentCreated, actor: `${adminLogin} / Admin bootstrap via A-2` },
  rulings: { legalEntity: 'p0 default TAJWAL', billing: 'payroll only; no work package, A-4 or B-1', department: 'one Shutdown department; job column is job title' },
  qaOrgManifest: 'data/qa-org.json',
}
writeFileSync(path.join(runData, 'stage1a-organization.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS SHUT0405 organization ${JSON.stringify({ database, client: org.clientId, site: org.siteId, department: org.departmentId, clientCreated, siteCreated, departmentCreated })}\n`)
