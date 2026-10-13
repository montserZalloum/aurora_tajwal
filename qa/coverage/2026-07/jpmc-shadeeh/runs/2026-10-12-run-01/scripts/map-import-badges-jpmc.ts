import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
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
if (config.expectedDb !== (process.env.JPMC_RUN_DB ?? 'tajwal_qa_jpmc_202607') || config.apiPort !== 3580 || config.appPort !== 4753) {
  throw new HarnessError('CONFIGURATION', 'JPMC E-4 badge mapping requires the guarded working DB and 3580/4753 stack.')
}

const runDir = config.runDir
const punchesDir = path.resolve(runDir, '../../punches')
const employeeDoc = JSON.parse(readFileSync(path.join(runDir, '../../reference/employees.json'), 'utf8')) as { employees: Employee[] }
const employees = new Map(employeeDoc.employees.map((person) => [person.alias, person]))
const registeredList = JSON.parse(readFileSync(path.join(runDir, 'data/registered-people.json'), 'utf8')) as RegisteredPerson[]
const registered = new Map(registeredList.map((person) => [person.alias, person]))
const manifest = JSON.parse(readFileSync(path.join(punchesDir, 'manifest.json'), 'utf8')) as {
  alias_to_synthetic_badge: Record<string, string>; outputs: Record<string, { event_count: number; self_test: { passed: boolean } }>
}
const aliasByBadge = new Map(Object.entries(manifest.alias_to_synthetic_badge).map(([alias, badge]) => [badge, alias]))
const fullFile = 'JPMC-SHADEEH-2026-07-SYNTHETIC.xlsx'
if (manifest.outputs[fullFile]?.event_count !== 1462 || manifest.outputs[fullFile]?.self_test.passed !== true) {
  throw new HarnessError('CONFIGURATION', 'JPMC REF full punch fixture must attest 1,462 events and a passing self-check.')
}
const expectedObservedAliases = new Set(Object.keys(manifest.alias_to_synthetic_badge))
const deviceSerial = 'JPMC-SHADEEH-SYNTH-01'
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
if (registeredList.length !== 27 || expectedObservedAliases.size !== 27 || beforeRows.length !== expectedObservedAliases.size
  || observedAliases.size !== expectedObservedAliases.size
  || [...expectedObservedAliases].some((alias) => !observedAliases.has(alias))
  || beforeRows.some((row) => row.status !== 'open' && row.status !== 'mapped')) {
  throw new HarnessError('DATABASE', `Expected 27 complete JPMC badge sightings; found ${beforeRows.length} for ${observedAliases.size} aliases.`)
}
const openKeys = openRows.map((row) => `${row.raw_badge}\u0000${row.punch_count}`)
if (new Set(openKeys).size !== openKeys.length) {
  throw new HarnessError('DATABASE', 'JPMC has duplicate open sighting keys for the same badge/punch count; E-4 action requires one exact candidate.')
}
for (const row of mappedBefore) {
  const alias = aliasByBadge.get(row.raw_badge)
  const expected = alias ? registered.get(alias) : undefined
  const expectedSystemName = alias ? `موظف ضمان ${alias}` : undefined
  if (!expected || !expectedSystemName || !row.resolved_person_id || row.person_name !== expectedSystemName || row.job_number !== expected.jobNumber) {
    throw new HarnessError('DATABASE', `Existing E-4 mapping for ${row.raw_badge} does not match the E-7 synthetic person/job number.`)
  }
}
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
const preflightPath = path.join(runDir, 'data/stage1-e4-badge-map-preflight.json')
if (!existsSync(preflightPath)) writeFileSync(preflightPath, `${JSON.stringify({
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
      throw new HarnessError('CONFIGURATION', `JPMC synthetic badge ${sighting.raw_badge} has no complete reference/registered-person mapping.`)
    }
    const systemName = `موظف ضمان ${alias}`
    const result = await e4.mapUnknownBadge(page, {
      deviceSerial,
      rawBadge: sighting.raw_badge,
      punchCount: sighting.punch_count,
      personAlias: systemName,
      personJobNumber: registration.jobNumber,
      validFrom: '2026-07-01',
      scope: 'device',
    }, index === openRows.length - 1
      ? { config, evidence: 'shot', evidenceKey: 'stage1-e4-full-badge-map' }
      : { config })
    if (result.status < 200 || result.status >= 300) {
      throw new HarnessError('DATABASE', `E-4 returned HTTP ${result.status} for JPMC alias ${alias}.`)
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
`, { name: 'jpmc-e4-synthetic-badge-map-readback', config }).result.trim()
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
  const expectedSystemName = alias ? `موظف ضمان ${alias}` : undefined
  if (!expected || !expectedSystemName || row.person_name !== expectedSystemName || row.job_number !== expected.jobNumber) {
    throw new HarnessError('DATABASE', `E-4 SQL readback did not map ${row.raw_badge} to its exact alias/job number.`)
  }
}

const report = {
  database: config.expectedDb,
  deviceSerial,
  scopeConvention: 'device: one shared synthetic punch source is anchored to الأبيض in A-15; the workbook badge mappings apply only to this device.',
  sightingCount: beforeRows.length,
  mappedBefore: mappedBefore.length,
  openBefore: openRows.length,
  mappedThisPass: mapped.length,
  mappedTotal: readback.length,
  openAfter: openAfter.length,
  mappings: mapped,
  databaseReadback: readback.map((row) => {
    const alias = aliasByBadge.get(row.raw_badge) ?? null
    return { ...row, alias, sourceWorkbookName: alias ? employees.get(alias)?.name.value ?? null : null }
  }),
}
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage1-e4-badge-mapping.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS E-4 JPMC badge mapping ${JSON.stringify({ openBefore: openRows.length, mappedThisPass: mapped.length, mappedTotal: readback.length, openAfter: openAfter.length })}\n`)
