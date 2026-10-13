import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser, loadConfig, loginAs, readonlyQuery, step, HarnessError } from '../../../../../../../tools/e2e/index.js'
import { e4 } from '../../../../../../../tools/e2e/actions/index.js'

type Manifest = { client: string; period: string; source_employee_count: number; alias_to_synthetic_badge: Record<string, string> }
type Person = { alias: string; jobNumber: string; personId: string }
type Existing = { personId: string; jobNumber: string | null; badge: string; kind: string; scopeDeviceSerial: string | null; scopeSiteId: string | null; validFrom: string; validTo: string | null; source: string }
const db = 'tajwal_qa_cem05_202605'
const siteName = 'سمنترا — الراجحي'
const clientName = 'شركة سمنترا (Cementra)'
const validFrom = '2026-05-01'
const config = loadConfig()
if (config.expectedDb !== db || config.apiPort !== 3600 || config.appPort !== 4773) throw new HarnessError('DATABASE_GUARD', 'CEM05 badge setup requires the guarded main DB on API 3600/app 4773.')
const runDir = config.runDir
const manifestPath = path.resolve(runDir, '../../punches/manifest.json')
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Manifest
const people = JSON.parse(readFileSync(path.join(runDir, 'data/registered-people.json'), 'utf8')) as Person[]
const device = JSON.parse(readFileSync(path.join(runDir, 'data/stage1-cem05-device-readback.json'), 'utf8')) as { database: string; device: { siteId: string; siteName: string; serial: string } }
const aliases = Array.from({ length: 60 }, (_, index) => `M${String(index + 1).padStart(2, '0')}`)
const badges = aliases.map((alias) => [alias, manifest.alias_to_synthetic_badge[alias]] as const)
if (manifest.client !== 'cementra' || manifest.period !== '2026-05' || manifest.source_employee_count !== 61 || badges.some(([, badge]) => !badge)
  || new Set(badges.map(([, badge]) => badge)).size !== 60
  || people.length !== 60 || device.database !== db || device.device.siteName !== siteName || device.device.serial !== 'CEM05-MAY-SYNTH-01') {
  throw new HarnessError('CONFIGURATION', 'CEM05 badge inputs must cover M01–M60 only and match the REF manifest, device, and one site.')
}
const peopleByAlias = new Map(people.map((person) => [person.alias, person]))
if (new Set(people.map((person) => person.personId)).size !== 60) throw new HarnessError('CONFIGURATION', 'CEM05 badge mappings need 60 unique registered people.')
for (const [alias, badge] of badges) if (!/^M\d{2}$/.test(alias) || badge !== `CEMENTRA-MAY-${alias}` || !peopleByAlias.has(alias)) throw new HarnessError('CONFIGURATION', `CEM05 manifest badge mismatch ${alias}=${badge}.`)

const sql = (value: string) => `'${value.replaceAll("'", "''")}'`
const siteRaw = readonlyQuery(`SELECT json_build_object('siteId',s.id,'siteName',s.name_ar)::text FROM site s JOIN client c ON c.id=s.client_id WHERE c.name_ar=${sql(clientName)} AND s.name_ar=${sql(siteName)}`, { name: 'cem05-e4-site-preflight', config }).result.trim()
if (!siteRaw) throw new HarnessError('DATABASE_GUARD', `CEM05 site ${siteName} is missing.`)
const site = JSON.parse(siteRaw) as { siteId: string; siteName: string }
if (site.siteId !== device.device.siteId) throw new HarnessError('DATABASE_GUARD', 'CEM05 device/site identity does not match.')
const badgeValues = badges.map(([, badge]) => sql(badge)).join(',')
const selectSql = `SELECT COALESCE(json_agg(json_build_object('personId',pi.person_id,'jobNumber',p.master_job_number,'badge',pi.value,'kind',pi.kind,'scopeDeviceSerial',pi.scope_device_serial,'scopeSiteId',pi.scope_site_id,'validFrom',pi.valid_from::text,'validTo',pi.valid_to::text,'source',pi.source) ORDER BY pi.value),'[]'::json)::text FROM person_identifier pi JOIN person p ON p.id=pi.person_id WHERE pi.kind='client_badge' AND pi.value IN (${badgeValues})`
const before = JSON.parse(readonlyQuery(selectSql, { name: 'cem05-e4-badges-before', config }).result.trim() || '[]') as Existing[]
const beforeByBadge = new Map<string, Existing>()
for (const row of before) {
  if (beforeByBadge.has(row.badge)) throw new HarnessError('DATABASE_GUARD', `CEM05 badge ${row.badge} is claimed more than once.`)
  beforeByBadge.set(row.badge, row)
}
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-133' })
let actionResults: Array<Record<string, unknown>> = []
try {
  const page = await loginAs(context, 'U-133', config)
  actionResults = await step(page, {
    name: 'CEM05 pre-import badge identifiers', actor: 'U-133 / HR', screen: 'E-4',
    action: 'create one site-scoped manual identifier for each REF badge M01–M60',
    expected: 'the 60 synthetic badge values map to their corresponding registered people at the Cementra site from 2026-05-01; M61 omitted',
  }, async () => {
    const done: Array<Record<string, unknown>> = []
    for (const [alias, rawBadge] of badges) {
      const person = peopleByAlias.get(alias)!
      const prior = beforeByBadge.get(rawBadge)
      if (prior) {
        if (prior.personId !== person.personId || prior.jobNumber !== person.jobNumber || prior.kind !== 'client_badge' || prior.scopeDeviceSerial !== null || prior.scopeSiteId !== site.siteId || prior.validFrom !== validFrom || prior.validTo !== null || prior.source !== 'e4_manual_mapping') throw new HarnessError('DATABASE_GUARD', `Existing E-4 badge mapping for ${alias} differs from the client/site/date convention.`)
        done.push({ alias, rawBadge, personId: person.personId, jobNumber: person.jobNumber, status: 'reused-exact-existing' }); continue
      }
      const result = await e4.createManualBadgeIdentifier(page, { personId: person.personId, personAlias: alias, personJobNumber: person.jobNumber, rawBadge, siteId: site.siteId, siteName: site.siteName, validFrom }, { config })
      if (result.status < 200 || result.status >= 300) throw new HarnessError('API_NON_2XX', `E-4 badge mapping for ${alias} returned HTTP ${result.status}.`)
      done.push({ ...result, alias, rawBadge, status: 'created' })
    }
    return done
  }, config, { evidence: 'shot', evidenceKey: 'stage1-e4-cem05-preimport-badges' })
} finally { await closeContext(context); await browser.close() }

const after = JSON.parse(readonlyQuery(selectSql, { name: 'cem05-e4-badges-after', config }).result.trim() || '[]') as Existing[]
const byBadge = new Map(after.map((row) => [row.badge, row]))
if (after.length !== 60 || byBadge.size !== 60) throw new HarnessError('DATABASE_GUARD', `Expected 60 unique CEM05 site badge mappings, found ${after.length}.`)
const verified = badges.map(([alias, rawBadge]) => {
  const person = peopleByAlias.get(alias)!
  const row = byBadge.get(rawBadge)
  if (!row || row.personId !== person.personId || row.jobNumber !== person.jobNumber || row.kind !== 'client_badge' || row.scopeDeviceSerial !== null || row.scopeSiteId !== site.siteId || row.validFrom !== validFrom || row.validTo !== null || row.source !== 'e4_manual_mapping') throw new HarnessError('DATABASE_GUARD', `E-4 readback mismatch for ${alias}.`)
  return { alias, jobNumber: person.jobNumber, personId: person.personId, rawBadge, kind: row.kind, scope: 'site', siteId: row.scopeSiteId, validFrom: row.validFrom, validTo: row.validTo, source: row.source }
})
const output = { database: db, actor: 'U-133 / HR owning role', path: 'E-4 manual badge identifier mapping before import', scope: 'site-wide client_badge; 60 unique synthetic badges, no device-specific scope; no import/unresolved-sighting processing', validFrom, excludedAlias: { alias: 'M61', reason: 'OR-01: duplicate name and no hours/rate/pattern, outside totals.' }, device: device.device, manifest: manifestPath, countBefore: before.length, countAfter: after.length, mappings: verified, actionResults }
const out = path.join(runDir, 'data/stage1-cem05-badge-mappings.json')
mkdirSync(path.dirname(out), { recursive: true, mode: 0o700 }); writeFileSync(out, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS CEM05 E-4 badge mappings ${JSON.stringify({ created: verified.length - before.length, reused: before.length, site: site.siteName, count: verified.length, excludedAlias: 'M61' })}\n`)
