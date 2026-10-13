import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { e4 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

type Employee = { alias: string; name: { value: string } }
type RegisteredPerson = { alias: string; jobNumber: string }
type Sighting = {
  id: string; raw_badge: string; device_serial: string; punch_count: number; status: string;
  resolved_person_id: string | null; person_name: string | null; job_number: string | null
}

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== (process.env.TAD_RUN_DB ?? 'tajwal_qa_tadamon_202607') || config.apiPort !== 3570 || config.appPort !== 4743) {
  throw new HarnessError('CONFIGURATION', 'Tadamon E-4 badge mapping requires the guarded working DB and 3570/4743 stack.')
}

const runDir = config.runDir
const punchesDir = path.resolve(runDir, '../../punches')
const employeeDoc = JSON.parse(readFileSync(path.join(runDir, '../../reference/employees.json'), 'utf8')) as { employees: Employee[] }
const employees = new Map(employeeDoc.employees.map((person) => [person.alias, person]))
const registeredList = JSON.parse(readFileSync(path.join(runDir, 'data/registered-people.json'), 'utf8')) as RegisteredPerson[]
const registered = new Map(registeredList.map((person) => [person.alias, person]))
const manifest = JSON.parse(readFileSync(path.join(punchesDir, 'manifest.json'), 'utf8')) as {
  alias_to_synthetic_badge: Record<string, string>
}
const aliasByBadge = new Map(Object.entries(manifest.alias_to_synthetic_badge).map(([alias, badge]) => [badge, alias]))
// REF documents T13's 31 TT roster days with 0 recorded hours, so no synthetic punches or open sighting exist for it.
const expectedObservedAliases = new Set(Object.keys(manifest.alias_to_synthetic_badge).filter((alias) => alias !== 'T13'))
const deviceSerial = 'TADAMON-SYNTH-01'
const beforeRaw = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object(
           'id', ubs.id, 'raw_badge', ubs.raw_badge, 'device_serial', ubs.device_serial,
           'punch_count', ubs.punch_count, 'status', ubs.status,
           'resolved_person_id', ubs.resolved_person_id, 'person_name', p.name_ar,
           'job_number', p.master_job_number
         ) ORDER BY raw_badge), '[]'::json)::text
    FROM unresolved_badge_sighting ubs
    LEFT JOIN person p ON p.id=ubs.resolved_person_id
   WHERE ubs.device_serial='${deviceSerial}'
`, { name: 'tadamon-e4-synthetic-badges-before', config }).result.trim()
const beforeRows = JSON.parse(beforeRaw) as Sighting[]
const observedAliases = new Set(beforeRows.map((row) => aliasByBadge.get(row.raw_badge)).filter((alias): alias is string => !!alias))
const openRows = beforeRows.filter((row) => row.status === 'open')
const mappedBefore = beforeRows.filter((row) => row.status === 'mapped')
if (registeredList.length !== 36 || expectedObservedAliases.size !== 35 || beforeRows.length !== expectedObservedAliases.size
  || observedAliases.size !== expectedObservedAliases.size
  || [...expectedObservedAliases].some((alias) => !observedAliases.has(alias))
  || beforeRows.some((row) => row.status !== 'open' && row.status !== 'mapped')) {
  throw new HarnessError('DATABASE', `Expected 35 complete Tadamon badge sightings (T13 has no punches); found ${beforeRows.length}.`)
}
for (const row of mappedBefore) {
  const alias = aliasByBadge.get(row.raw_badge)
  const expected = alias ? registered.get(alias) : undefined
  const employee = alias ? employees.get(alias) : undefined
  if (!expected || !employee || !row.resolved_person_id || row.person_name !== employee.name.value || row.job_number !== expected.jobNumber) {
    throw new HarnessError('DATABASE', `Existing E-4 mapping for ${row.raw_badge} does not match the exact reference person/job number.`)
  }
}
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage1-e4-badge-map-preflight.json'), `${JSON.stringify({
  database: config.expectedDb,
  deviceSerial,
  sightingCount: beforeRows.length,
  mappedBefore: mappedBefore.length,
  openBefore: openRows.length,
  mappingsAlreadyPresent: mappedBefore.map((row) => ({
    alias: aliasByBadge.get(row.raw_badge), rawBadge: row.raw_badge,
    jobNumber: row.job_number, personName: row.person_name, status: row.status,
  })),
}, null, 2)}\n`, { mode: 0o600 })

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-133' })
const mapped: Array<Record<string, unknown>> = []
try {
  const page = await loginAs(context, 'U-133', config)
  for (const [index, sighting] of openRows.entries()) {
    const alias = aliasByBadge.get(sighting.raw_badge)
    const employee = alias ? employees.get(alias) : undefined
    const registration = alias ? registered.get(alias) : undefined
    if (!alias || !employee?.name.value || !registration?.jobNumber) {
      throw new HarnessError('CONFIGURATION', `Synthetic badge ${sighting.raw_badge} has no complete reference/registered-person mapping.`)
    }
    const result = await e4.mapUnknownBadge(page, {
      deviceSerial,
      rawBadge: sighting.raw_badge,
      punchCount: sighting.punch_count,
      personAlias: employee.name.value,
      personJobNumber: registration.jobNumber,
      validFrom: '2026-07-01',
      scope: 'site',
    }, index === openRows.length - 1
      ? { config, evidence: 'shot', evidenceKey: 'stage1-e4-full-badge-map' }
      : { config })
    if (result.status < 200 || result.status >= 300) {
      throw new HarnessError('DATABASE', `E-4 returned HTTP ${result.status} for Tadamon alias ${alias}.`)
    }
    mapped.push({ alias, sightingId: result.sightingId, rawBadge: result.rawBadge, punchCount: sighting.punch_count, jobNumber: registration.jobNumber, status: 'mapped', scope: result.scope })
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const readbackRaw = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object(
           'person_name', p.name_ar,
           'job_number', p.master_job_number,
           'raw_badge', ubs.raw_badge,
           'device_serial', ubs.device_serial,
           'punch_count', ubs.punch_count,
           'status', ubs.status,
           'resolved_person_id', ubs.resolved_person_id
         ) ORDER BY ubs.raw_badge), '[]'::json)::text
    FROM unresolved_badge_sighting ubs
    LEFT JOIN person p ON p.id=ubs.resolved_person_id
   WHERE ubs.device_serial='${deviceSerial}'
`, { name: 'tadamon-e4-synthetic-badge-map-readback', config }).result.trim()
const readback = JSON.parse(readbackRaw) as Array<{
  person_name: string | null; job_number: string | null; raw_badge: string; device_serial: string;
  punch_count: number; status: string; resolved_person_id: string
}>
const openAfter = readback.filter((row) => row.status === 'open')
if (readback.length !== expectedObservedAliases.size || openAfter.length || readback.some((row) => row.status !== 'mapped')) {
  throw new HarnessError('DATABASE', `E-4 badge mapping readback is incomplete: ${JSON.stringify({ count: readback.length, openAfter: openAfter.length })}`)
}
for (const row of readback) {
  const alias = aliasByBadge.get(row.raw_badge)
  const expected = alias ? registered.get(alias) : undefined
  const employee = alias ? employees.get(alias) : undefined
  if (!expected || !employee || row.person_name !== employee.name.value || row.job_number !== expected.jobNumber) {
    throw new HarnessError('DATABASE', `E-4 SQL readback did not map ${row.raw_badge} to its exact alias/job number.`)
  }
}

const report = {
  deviceSerial,
  sightingCount: beforeRows.length,
  mappedBefore: mappedBefore.length,
  openBefore: openRows.length,
  mappedThisPass: mapped.length,
  mappedTotal: readback.length,
  openAfter: openAfter.length,
  mappings: mapped,
  databaseReadback: readback.map((row) => ({ ...row, alias: aliasByBadge.get(row.raw_badge) ?? null })),
}
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage1-e4-badge-mapping.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS E-4 Tadamon badge mapping ${JSON.stringify({ openBefore: openRows.length, mappedThisPass: mapped.length, mappedTotal: readback.length, openAfter: openAfter.length })}\n`)
