import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser, loadConfig, loginAs, readonlyQuery, step, HarnessError } from '../../../../../../../tools/e2e/index.js'
import { e4 } from '../../../../../../../tools/e2e/actions/index.js'

type Manifest = {
  client: string
  period: string
  source_employee_count: number
  alias_to_synthetic_badge: Record<string, string>
}
type Person = { alias: string; jobNumber: string; personId: string }
type Existing = {
  personId: string
  jobNumber: string | null
  badge: string
  kind: string
  scopeDeviceSerial: string | null
  scopeSiteId: string | null
  validFrom: string
  validTo: string | null
  source: string
}

const WORKING_DB = 'tajwal_qa_cemo_202607'
const SITE_NAME = 'سمنترا — الأقسام الأخرى'
const VALID_FROM = '2026-07-01'
const sql = (value: string) => `'${value.replaceAll("'", "''")}'`

const config = loadConfig()
if (config.expectedDb !== WORKING_DB || config.apiPort !== 3590 || config.appPort !== 4763) {
  throw new HarnessError('DATABASE_GUARD', 'CEMO badge setup requires the guarded working DB on API 3590/app 4763.')
}
const root = config.worktree
const runDir = path.join(root, 'qa/coverage/2026-07/cementra-other/runs/2026-10-13-run-01')
const manifestPath = path.join(root, 'qa/coverage/2026-07/cementra-other/punches/manifest.json')
const peoplePath = path.join(runDir, 'data/registered-people.json')
const devicePath = path.join(runDir, 'data/stage1-cemo-device-readback.json')
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Manifest
const people = JSON.parse(readFileSync(peoplePath, 'utf8')) as Person[]
const device = JSON.parse(readFileSync(devicePath, 'utf8')) as { device: { siteId: string; siteName: string; serial: string }; database: string }
const badgeRows = Object.entries(manifest.alias_to_synthetic_badge).sort(([a], [b]) => a.localeCompare(b))
if (manifest.client !== 'cementra-other' || manifest.period !== '2026-07' || manifest.source_employee_count !== 14
  || badgeRows.length !== 14 || people.length !== 14 || device.database !== WORKING_DB
  || device.device.siteName !== SITE_NAME || device.device.serial !== 'CEMO-OTHER-SYNTH-01') {
  throw new HarnessError('CONFIGURATION', 'CEMO manifest, people read-back or device read-back do not match the 14-person pre-import mapping scope.')
}
const peopleByAlias = new Map(people.map((person) => [person.alias, person]))
if (new Set(people.map((person) => person.personId)).size !== 14 || new Set(badgeRows.map(([, badge]) => badge)).size !== 14) {
  throw new HarnessError('CONFIGURATION', 'CEMO badge inputs must resolve to 14 unique people and 14 unique badge values.')
}
for (const [alias, badge] of badgeRows) {
  if (!/^C\d{2}$/.test(alias) || badge !== `CEMO-OTHER-${alias}` || !peopleByAlias.has(alias)) {
    throw new HarnessError('CONFIGURATION', `CEMO manifest badge is not joined to one registered alias: ${alias}=${badge}.`)
  }
}

const siteRaw = readonlyQuery(
  `SELECT json_build_object('siteId',s.id,'siteName',s.name_ar)::text FROM site s JOIN client c ON c.id=s.client_id WHERE c.name_ar='شركة سمنترا (Cementra)' AND s.name_ar=${sql(SITE_NAME)}`,
  { name: 'cemo-e4-badge-site-preflight', config },
).result.trim()
if (!siteRaw) throw new HarnessError('DATABASE_GUARD', `The CEMO site ${SITE_NAME} is missing from the guarded DB.`)
const site = JSON.parse(siteRaw) as { siteId: string; siteName: string }
if (site.siteId !== device.device.siteId) throw new HarnessError('DATABASE_GUARD', 'CEMO device and site preflight IDs differ.')
const badgeSqlList = badgeRows.map(([, badge]) => sql(badge)).join(',')
const selectMappingSql = `SELECT COALESCE(json_agg(json_build_object('personId',pi.person_id,'jobNumber',p.master_job_number,'badge',pi.value,'kind',pi.kind,'scopeDeviceSerial',pi.scope_device_serial,'scopeSiteId',pi.scope_site_id,'validFrom',pi.valid_from::text,'validTo',pi.valid_to::text,'source',pi.source) ORDER BY pi.value),'[]'::json)::text FROM person_identifier pi JOIN person p ON p.id=pi.person_id WHERE pi.kind='client_badge' AND pi.value IN (${badgeSqlList})`
const beforeRaw = readonlyQuery(selectMappingSql, { name: 'cemo-e4-badge-mappings-before', config }).result.trim()
const before = JSON.parse(beforeRaw || '[]') as Existing[]
const beforeByBadge = new Map<string, Existing>()
for (const row of before) {
  if (beforeByBadge.has(row.badge)) throw new HarnessError('DATABASE_GUARD', `More than one mapping already claims CEMO badge ${row.badge}.`)
  beforeByBadge.set(row.badge, row)
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-133' })
let actionResults: Array<Record<string, unknown>> = []
try {
  const page = await loginAs(context, 'U-133', config)
  actionResults = await step(page, {
    name: 'CEMO pre-import badge mapping',
    actor: 'U-133',
    screen: 'E-4',
    action: 'create the 14 site-scoped manual badge identifiers',
    expected: 'each REF badge maps to its registered person for the CEMO site from 2026-07-01',
  }, async () => {
    const completed: Array<Record<string, unknown>> = []
    for (const [alias, rawBadge] of badgeRows) {
      const person = peopleByAlias.get(alias)!
      const prior = beforeByBadge.get(rawBadge)
      if (prior) {
        if (prior.personId !== person.personId || prior.jobNumber !== person.jobNumber || prior.kind !== 'client_badge'
          || prior.scopeDeviceSerial !== null || prior.scopeSiteId !== site.siteId || prior.validFrom !== VALID_FROM
          || prior.validTo !== null || prior.source !== 'e4_manual_mapping') {
          throw new HarnessError('DATABASE_GUARD', `Existing mapping for ${alias} does not match the declared person, site, source or effective date.`)
        }
        completed.push({ alias, rawBadge, personId: person.personId, jobNumber: person.jobNumber, status: 'reused-exact-existing' })
        continue
      }
      const mapped = await e4.createManualBadgeIdentifier(page, {
        personId: person.personId,
        personAlias: alias,
        personJobNumber: person.jobNumber,
        rawBadge,
        siteId: site.siteId,
        siteName: site.siteName,
        validFrom: VALID_FROM,
      }, { config })
      if (mapped.status < 200 || mapped.status >= 300) throw new HarnessError('API_NON_2XX', `E-4 mapping for ${alias} returned HTTP ${mapped.status}.`)
      completed.push({ ...mapped, status: 'created' })
    }
    return completed
  }, config, { evidence: 'shot', evidenceKey: 'stage1-e4-cemo-preimport-badges' })
} finally {
  await closeContext(context)
  await browser.close()
}

const afterRaw = readonlyQuery(selectMappingSql, { name: 'cemo-e4-badge-mappings-after', config }).result.trim()
const after = JSON.parse(afterRaw || '[]') as Existing[]
const afterByBadge = new Map(after.map((row) => [row.badge, row]))
if (after.length !== 14 || afterByBadge.size !== 14) throw new HarnessError('DATABASE_GUARD', `Expected 14 CEMO badge mappings after E-4; found ${after.length}.`)
const verified = badgeRows.map(([alias, rawBadge]) => {
  const person = peopleByAlias.get(alias)!
  const row = afterByBadge.get(rawBadge)
  if (!row || row.personId !== person.personId || row.jobNumber !== person.jobNumber || row.kind !== 'client_badge'
    || row.scopeDeviceSerial !== null || row.scopeSiteId !== site.siteId || row.validFrom !== VALID_FROM
    || row.validTo !== null || row.source !== 'e4_manual_mapping') {
    throw new HarnessError('DATABASE_GUARD', `E-4 final read-back for ${alias} does not match the REF manifest and client rulings.`)
  }
  return { alias, jobNumber: person.jobNumber, personId: person.personId, rawBadge, kind: row.kind, scope: 'site', siteId: row.scopeSiteId, validFrom: row.validFrom, validTo: row.validTo, source: row.source }
})

const dataDir = path.join(runDir, 'data')
mkdirSync(dataDir, { recursive: true, mode: 0o700 })
const output = {
  database: WORKING_DB,
  actor: 'U-133 / HR owning role',
  path: 'E-4 → ربط بطاقة بموظف قبل الاستيراد → POST /persons/{id}/identifiers',
  scope: 'site-wide client_badge; one synthetic badge per person; no device-specific scope',
  validFrom: VALID_FROM,
  device: device.device,
  manifest: manifestPath,
  countBefore: before.length,
  countAfter: after.length,
  mappings: verified,
  actionResults,
  sqlEvidence: 'One aggregate preflight and one aggregate final read-back; no import or unresolved-sighting mapping ran.',
}
writeFileSync(path.join(dataDir, 'stage1-cemo-badge-mappings.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS E-4 manual pre-import badge mappings ${JSON.stringify({ created: verified.length - before.length, reused: before.length, site: site.siteName })}\n`)
