import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { e4 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

type Registered = { alias: string; personId: string; jobNumber: string }
type Existing = { personId: string; jobNumber: string; badge: string; kind: string; scopeDeviceSerial: string | null; scopeSiteId: string | null; validFrom: string; validTo: string | null; source: string }
const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_shut0405_202605'
const root = config.worktree
const runDir = config.runDir
const siteName = 'العطارات — شت داون 2026'
const validFrom = '2026-04-13'
const hrLogin = 'QA-SHUT0405-HR'
const inputPath = path.join(runDir, 'data/stage1b-registered-people-contracts.json')
const manifestPath = path.join(root, 'qa/coverage/2026-04_05/shutdown/punches/manifest.json')
const orgPath = path.join(runDir, 'system/org.json')
const registeredFile = JSON.parse(readFileSync(inputPath, 'utf8')) as { database: string; peopleAndBaseContracts: Registered[] }
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { source_employee_count: number; alias_to_synthetic_badge: Record<string, string> }
const org = JSON.parse(readFileSync(orgPath, 'utf8')) as { database: string; organization: { site: { id: string; name: string } }; device: { id: string; serial: string; siteId: string; siteName: string } }
const badges = Object.entries(manifest.alias_to_synthetic_badge).sort(([left], [right]) => left.localeCompare(right)) as Array<[string, string]>
if (config.expectedDb !== database || config.apiPort !== 3650 || config.appPort !== 4823
  || registeredFile.database !== database || registeredFile.peopleAndBaseContracts.length !== 41
  || manifest.source_employee_count !== 41 || badges.length !== 41 || org.database !== database
  || org.organization.site.name !== siteName || org.device.siteId !== org.organization.site.id || org.device.siteName !== siteName) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 E-4 requires the guarded DB, 41 registered aliases, manifest and site device.')
}
const registered = registeredFile.peopleAndBaseContracts
const peopleByAlias = new Map(registered.map((person) => [person.alias, person]))
if (new Set(badges.map(([, badge]) => badge)).size !== 41 || new Set(registered.map((person) => person.personId)).size !== 41
  || badges.some(([alias, badge]) => badge !== `SHT-${alias}` || !peopleByAlias.has(alias))) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 manifest badges must uniquely map to the registered 41 SHT-alias identifiers.')
}
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const query = (sql: string, key: string) => readonlyQuery(sql, { name: `shut0405-e4-badges-${key}`, config }).result.trim()
const save = (name: string, value: unknown) => {
  const output = path.join(runDir, 'data', name)
  mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
  writeFileSync(output, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
}
const badgeList = badges.map(([, badge]) => quote(badge)).join(',')
const selectSql = `SELECT coalesce(json_agg(json_build_object('personId',pi.person_id,'jobNumber',p.master_job_number,'badge',pi.value,'kind',pi.kind,
  'scopeDeviceSerial',pi.scope_device_serial,'scopeSiteId',pi.scope_site_id,'validFrom',pi.valid_from::text,'validTo',pi.valid_to::text,'source',pi.source)
  ORDER BY pi.value),'[]'::json)::text FROM person_identifier pi JOIN person p ON p.id=pi.person_id
  WHERE pi.kind='client_badge' AND pi.value IN (${badgeList})`
const before = JSON.parse(query(selectSql, 'before')) as Existing[]
const beforeByBadge = new Map(before.map((row) => [row.badge, row]))
if (beforeByBadge.size !== before.length) throw new HarnessError('DATABASE', 'E-4 preflight found duplicate mappings for a SHUT0405 badge value.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: hrLogin })
const actionResults: Array<Record<string, unknown>> = []
try {
  const hr = await loginAs(context, hrLogin, config)
  for (const [index, [alias, badge]] of badges.entries()) {
    const person = peopleByAlias.get(alias)
    if (!person) throw new HarnessError('CONFIGURATION', `E-4 missing registered alias ${alias}.`)
    const existing = beforeByBadge.get(badge)
    if (existing) {
      if (existing.personId !== person.personId || existing.jobNumber !== person.jobNumber || existing.kind !== 'client_badge'
        || existing.scopeDeviceSerial !== null || existing.scopeSiteId !== org.organization.site.id || existing.validFrom !== validFrom
        || existing.validTo !== null || existing.source !== 'e4_manual_mapping') {
        throw new HarnessError('DATABASE', `Existing E-4 mapping for ${alias} differs from the site manifest input: ${JSON.stringify(existing)}.`)
      }
      actionResults.push({ alias, badge, status: 'reused-exact-existing' })
      continue
    }
    const mapped = await e4.createManualBadgeIdentifier(hr, {
      personId: person.personId, personAlias: alias, personJobNumber: person.jobNumber,
      rawBadge: badge, siteId: org.organization.site.id, siteName, validFrom,
    }, { config, ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1b-first-site-badge-e4' } : {}) })
    if (mapped.status < 200 || mapped.status >= 300) throw new ProductError('API_NON_2XX', `E-4 badge ${alias} returned HTTP ${mapped.status}.`, { status: mapped.status })
    actionResults.push({ ...mapped, status: 'created' })
    process.stdout.write(`PASS SHUT0405 E-4 ${alias} ${actionResults.length}/41\n`)
  }
} finally {
  await closeContext(context)
  await browser.close()
}
const after = JSON.parse(query(selectSql, 'after')) as Existing[]
const afterByBadge = new Map(after.map((row) => [row.badge, row]))
if (after.length !== 41 || afterByBadge.size !== 41) throw new HarnessError('DATABASE', `E-4 expected 41 unique site badge mappings; got ${after.length}.`)
const mappings = badges.map(([alias, badge]) => {
  const person = peopleByAlias.get(alias)!
  const row = afterByBadge.get(badge)
  if (!row || row.personId !== person.personId || row.jobNumber !== person.jobNumber || row.kind !== 'client_badge'
    || row.scopeDeviceSerial !== null || row.scopeSiteId !== org.organization.site.id || row.validFrom !== validFrom
    || row.validTo !== null || row.source !== 'e4_manual_mapping') {
    throw new HarnessError('DATABASE', `E-4 final mapping differs for ${alias}: ${JSON.stringify(row)}.`)
  }
  return { alias, personId: row.personId, jobNumber: row.jobNumber, badge, kind: row.kind, scope: 'site-wide', siteId: row.scopeSiteId,
    validFrom: row.validFrom, validTo: row.validTo, source: row.source }
})
save('stage1b-badges.json', {
  database, actor: `${hrLogin} / entity-scoped HR owning role`, path: 'E-4 → manual pre-import site badge mapping',
  scope: 'site-wide client_badge mapped to the A-15 site device; no device-only scope', site: org.organization.site,
  device: org.device, validFrom, countBefore: before.length, countAfter: after.length, mappings, actionResults,
})
process.stdout.write(`PASS SHUT0405 E-4 ${JSON.stringify({ created: after.length - before.length, reused: before.length, site: siteName, device: org.device.serial })}\n`)
