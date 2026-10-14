import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a1, a2, a5 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_cemo05_202605_snap_smoke_actions'
const clientName = 'QA-CEMO05 E3 Smoke Client'
const siteName = 'QA-CEMO05 E3 Smoke Site'
const departmentName = 'QA-CEMO05 E3 Smoke Department'
const jobTitle = 'QA-CEMO05 E3 Work Code'
if (config.expectedDb !== database || config.apiPort !== 3610 || config.appPort !== 4783) {
  throw new HarnessError('CONFIGURATION', 'E-3 smoke organization setup requires the disposable CEMO05 clone on ports 3610/4783.')
}
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const query = (sql: string, name: string) => readonlyQuery(sql, { name: `cemo05-e3-smoke-${name}`, config }).result.trim()
const count = (sql: string, name: string) => Number(query(sql, name))

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-152' })
try {
  const admin = await loginAs(context, 'U-152', config)
  const clients = count(`SELECT count(*) FROM client WHERE name_ar=${quote(clientName)} AND archived_at IS NULL`, 'client-before')
  if (clients > 1) throw new HarnessError('DATABASE', 'E-3 smoke found duplicate client rows.')
  if (clients === 0) {
    const created = await a1.createClient(admin, { nameAr: clientName, nameEn: 'QA CEMO05 E3 Smoke Client' }, { config })
    if (created.status < 200 || created.status >= 300) throw new ProductError('API_NON_2XX', `E-3 smoke A-1 client create returned HTTP ${created.status}.`)
  }
  const sites = count(`SELECT count(*) FROM site s JOIN client c ON c.id=s.client_id WHERE c.name_ar=${quote(clientName)} AND s.name_ar=${quote(siteName)} AND s.archived_at IS NULL`, 'site-before')
  if (sites > 1) throw new HarnessError('DATABASE', 'E-3 smoke found duplicate site rows.')
  if (sites === 0) {
    const created = await a2.createSite(admin, { client: clientName, nameAr: siteName }, { config })
    if (created.status < 200 || created.status >= 300) throw new ProductError('API_NON_2XX', `E-3 smoke A-2 site create returned HTTP ${created.status}.`)
  }
  const departments = count(`SELECT count(*) FROM department d JOIN site s ON s.id=d.site_id JOIN client c ON c.id=s.client_id WHERE c.name_ar=${quote(clientName)} AND s.name_ar=${quote(siteName)} AND d.name_ar=${quote(departmentName)} AND d.closed_on IS NULL`, 'department-before')
  if (departments > 1) throw new HarnessError('DATABASE', 'E-3 smoke found duplicate department rows.')
  if (departments === 0) {
    const created = await a2.createDepartment(admin, { site: siteName, nameAr: departmentName, openedOn: '2026-05-01' }, { config })
    if (created.status < 200 || created.status >= 300) throw new ProductError('API_NON_2XX', `E-3 smoke A-2 department create returned HTTP ${created.status}.`)
  }
  const titles = count(`SELECT count(*) FROM job_title WHERE name_ar=${quote(jobTitle)} AND archived_at IS NULL`, 'job-title-before')
  if (titles > 1) throw new HarnessError('DATABASE', 'E-3 smoke found duplicate job-title rows.')
  if (titles === 0) {
    const created = await a5.createJobTitle(admin, { nameAr: jobTitle }, { config })
    if (created.status < 200 || created.status >= 300) throw new ProductError('API_NON_2XX', `E-3 smoke A-5 job-title create returned HTTP ${created.status}.`)
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const persistedRaw = query(`
  SELECT json_build_object(
    'legalEntityId',(SELECT id FROM legal_entity ORDER BY id LIMIT 1),
    'clientId',c.id,'siteId',s.id,'departmentId',d.id
  )::text
  FROM client c JOIN site s ON s.client_id=c.id JOIN department d ON d.site_id=s.id
  WHERE c.name_ar=${quote(clientName)} AND s.name_ar=${quote(siteName)} AND d.name_ar=${quote(departmentName)} AND d.closed_on IS NULL
`, 'persisted-org-ids')
if (!persistedRaw) throw new HarnessError('DATABASE', 'E-3 smoke organization IDs could not be read back.')
const ids = JSON.parse(persistedRaw) as { legalEntityId: string; clientId: string; siteId: string; departmentId: string }
if (!ids.legalEntityId || !ids.clientId || !ids.siteId || !ids.departmentId) throw new HarnessError('DATABASE', 'E-3 smoke organization is missing a persisted ID.')
const qaOrgPath = path.join(config.runDir, 'data/qa-org-e3-smoke.json')
mkdirSync(path.dirname(qaOrgPath), { recursive: true, mode: 0o700 })
writeFileSync(qaOrgPath, `${JSON.stringify({ ...ids, prefix: 'QA-CEMO05-SMOKE' }, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS CEMO05 E-3 smoke organization ${JSON.stringify({ database, client: clientName, site: siteName, department: departmentName, qaOrg: path.relative(config.runDir, qaOrgPath) })}\n`)
