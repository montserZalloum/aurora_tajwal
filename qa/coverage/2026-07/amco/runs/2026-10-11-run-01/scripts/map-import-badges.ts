import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import { e4 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

type PersonInput = { alias: string; name_ar: string; category: string; source_row: number }
type RegisteredPerson = { alias: string; personId: string; jobNumber: string }
type Sighting = { id: string; raw_badge: string; device_serial: string; punch_count: number; status: string; resolved_person_id: string | null }
const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607' || config.apiPort !== 3560 || config.appPort !== 4733) {
  throw new Error('AMCO E-4 mapping requires the guarded working DB and 3560/4733 stack.')
}

const runDir = config.runDir
const people = (JSON.parse(readFileSync(path.join(runDir, 'data/people.json'), 'utf8')) as { people: PersonInput[] }).people
const registered = JSON.parse(readFileSync(path.join(runDir, 'data/registered-people.json'), 'utf8')) as RegisteredPerson[]
const punchesManifest = JSON.parse(readFileSync(path.resolve(runDir, '../../punches/manifest.json'), 'utf8')) as {
  alias_to_synthetic_badge: Record<string, string>
}
const personByAlias = new Map(people.map((person) => [person.alias, person]))
const registeredByAlias = new Map(registered.map((person) => [person.alias, person]))
const aliasByBadge = new Map(Object.entries(punchesManifest.alias_to_synthetic_badge).map(([alias, badge]) => [badge, alias]))
const deviceSerial = 'AMCO-SYNTH-01'
const openRaw = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object(
           'id', id, 'raw_badge', raw_badge, 'device_serial', device_serial,
           'punch_count', punch_count, 'status', status, 'resolved_person_id', resolved_person_id
         ) ORDER BY raw_badge), '[]'::json)
    FROM unresolved_badge_sighting
   WHERE device_serial='${deviceSerial}' AND status='open'
`, { name: 'amco-e4-open-synthetic-badges-before', config }).result.trim()
const openRows = JSON.parse(openRaw) as Sighting[]
const preexistingPath = path.join(runDir, 'data/badge-mappings.json')
const preexisting = existsSync(preexistingPath)
  ? JSON.parse(readFileSync(preexistingPath, 'utf8')) as { mappings: Array<Record<string, unknown>> }
  : { mappings: [] }
const newMappings: Array<Record<string, unknown>> = []

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-133' })
try {
  const page = await loginAs(context, 'U-133', config)
  for (const [index, sighting] of openRows.entries()) {
    const alias = aliasByBadge.get(sighting.raw_badge)
    const person = alias ? personByAlias.get(alias) : undefined
    const registeredPerson = alias ? registeredByAlias.get(alias) : undefined
    if (!alias || !person || !registeredPerson) throw new Error(`Synthetic badge ${sighting.raw_badge} has no REF alias/person mapping.`)
    const result = await e4.mapUnknownBadge(page, {
      deviceSerial,
      rawBadge: sighting.raw_badge,
      punchCount: sighting.punch_count,
      personAlias: person.name_ar,
      personJobNumber: registeredPerson.jobNumber,
      validFrom: '2026-07-01',
      scope: 'site',
    }, index === openRows.length - 1
      ? { config, evidence: 'shot', evidenceKey: openRows.length <= 2 ? 'stage2-e4-two-person-badges' : 'stage2-e4-full-badge-map' }
      : { config })
    if (result.status < 200 || result.status >= 300) throw new Error(`E-4 map returned HTTP ${result.status} for ${alias}.`)
    newMappings.push({ alias, sighting_id: sighting.id, raw_badge: sighting.raw_badge, punch_count: sighting.punch_count, person_id: registeredPerson.personId, status: 'mapped', scope: result.scope })
    process.stdout.write(`E-4 mapped ${alias} (${index + 1}/${openRows.length})\n`)
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const readbackRaw = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object(
           'raw_badge', raw_badge,
           'device_serial', device_serial,
           'punch_count', punch_count,
           'status', status,
           'resolved_person_id', resolved_person_id
         ) ORDER BY raw_badge), '[]'::json)
    FROM unresolved_badge_sighting
   WHERE device_serial='${deviceSerial}'
`, { name: 'amco-e4-synthetic-badge-map-readback', config }).result.trim()
const readback = JSON.parse(readbackRaw) as Sighting[]
const openAfter = readback.filter((sighting) => sighting.status === 'open')
if (openAfter.length) throw new Error(`E-4 left ${openAfter.length} synthetic badge sighting(s) open.`)
const mappingByBadge = new Map([...preexisting.mappings, ...newMappings].map((mapping) => [String(mapping.raw_badge), mapping]))
for (const sighting of readback) {
  if (sighting.status !== 'mapped') throw new Error(`E-4 sighting ${sighting.raw_badge} has unexpected status ${sighting.status}.`)
  const alias = aliasByBadge.get(sighting.raw_badge)
  const expectedPersonId = alias ? registeredByAlias.get(alias)?.personId : undefined
  if (!expectedPersonId || sighting.resolved_person_id !== expectedPersonId) {
    throw new Error(`E-4 SQL person read-back mismatch for ${sighting.raw_badge}.`)
  }
  if (!mappingByBadge.has(sighting.raw_badge)) mappingByBadge.set(sighting.raw_badge, { raw_badge: sighting.raw_badge, alias, person_id: expectedPersonId, punch_count: sighting.punch_count, status: 'mapped' })
}

const report = {
  deviceSerial,
  openBefore: openRows.length,
  mappedThisPass: newMappings.length,
  mappedTotalForDevice: readback.length,
  openAfter: openAfter.length,
  mappings: [...mappingByBadge.values()].sort((left, right) => String(left.alias).localeCompare(String(right.alias))),
  databaseReadback: readback,
}
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(preexistingPath, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS E-4 synthetic badge mapping ${JSON.stringify({ openBefore: openRows.length, mappedThisPass: newMappings.length, mappedTotal: readback.length, openAfter: openAfter.length })}\n`)
