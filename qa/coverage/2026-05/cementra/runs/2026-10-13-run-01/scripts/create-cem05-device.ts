import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a15 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
const expectedDb = 'tajwal_qa_cem05_202605'
const siteName = 'سمنترا — الراجحي'
const clientName = 'شركة سمنترا (Cementra)'
const deviceSerial = 'CEM05-MAY-SYNTH-01'
const deviceName = 'Cementra May 2026 Synthetic'
if (config.expectedDb !== expectedDb || config.apiPort !== 3600 || config.appPort !== 4773) {
  throw new HarnessError('CONFIGURATION', 'CEM05 device setup requires the guarded working database and 3600/4773 stack.')
}
const runDir = config.runDir
const punchesDir = path.resolve(runDir, '../../punches')
const manifest = JSON.parse(readFileSync(path.join(punchesDir, 'manifest.json'), 'utf8')) as {
  alias_to_synthetic_badge?: Record<string, string>
}
const registered = JSON.parse(readFileSync(path.join(runDir, 'data/registered-people.json'), 'utf8')) as Array<{ alias: string; jobNumber: string }>
const badgeMap = manifest.alias_to_synthetic_badge ?? {}
const expectedAliases = Array.from({ length: 60 }, (_, index) => `M${String(index + 1).padStart(2, '0')}`)
if (manifest.client !== 'cementra' || manifest.period !== '2026-05' || registered.length !== 60
  || Object.keys(badgeMap).filter((alias) => alias !== 'M61').length !== 60
  || expectedAliases.some((alias) => !badgeMap[alias] || !registered.some((person) => person.alias === alias))) {
  throw new HarnessError('CONFIGURATION', 'REF punch manifest must provide one badge for registered M01–M60 people; M61 is excluded under OR-01.')
}
const exact = (value: string) => value.replaceAll("'", "''")
const beforeRaw = readonlyQuery(`
  SELECT coalesce(json_agg(json_build_object('id',dv.id,'serial',dv.serial,'name',dv.name,'model',dv.model,
    'siteId',dv.site_id,'siteName',s.name_ar,'badgeSource',dv.badge_source,'connection',dv.connection,'retired',dv.retired_at IS NOT NULL)),'[]'::json)::text
  FROM device dv JOIN site s ON s.id=dv.site_id
  WHERE dv.serial='${exact(deviceSerial)}' AND dv.retired_at IS NULL
`, { name: 'cem05-a15-device-before', config }).result.trim()
const beforeRows = JSON.parse(beforeRaw) as Array<Record<string, unknown>>
if (beforeRows.length > 1) throw new HarnessError('DATABASE_GUARD', 'More than one active CEM05 synthetic device already has this serial.')
if (beforeRows.length === 1 && (beforeRows[0]?.name !== deviceName || beforeRows[0]?.siteName !== siteName)) {
  throw new HarnessError('DATABASE_GUARD', `Existing CEM05 device serial is attached to a different device/site: ${JSON.stringify(beforeRows[0])}`)
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
let created = false
let deviceRows: Awaited<ReturnType<typeof a15.readDevices>> = []
try {
  const page = await loginAs(context, 'U-140', config)
  if (!beforeRows.length) {
    const result = await a15.createDevice(page, {
      serial: deviceSerial,
      name: deviceName,
      model: 'BioTime',
      site: siteName,
      location: 'Synthetic punch source for Cementra May 2026; badge identities follow the REF manifest.',
    }, { config, evidence: 'shot', evidenceKey: 'stage1-a15-cem05-device-created' })
    if (result.status < 200 || result.status >= 300) throw new ProductError('API_NON_2XX', `A-15 CEM05 device create returned HTTP ${result.status}.`, { status: result.status })
    created = true
  }
  deviceRows = await a15.readDevices(page, { config })
  if (!deviceRows.some((row) => Object.values(row).some((value) => value.includes(deviceSerial)))) {
    throw new HarnessError('UI_FEEDBACK_MISMATCH', 'A-15 UI read-back did not show the CEM05 device serial.')
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const readbackRaw = readonlyQuery(`
  SELECT json_build_object('id',dv.id,'serial',dv.serial,'name',dv.name,'model',dv.model,
    'siteId',dv.site_id,'siteName',s.name_ar,'clientName',c.name_ar,'badgeSource',dv.badge_source,
    'connection',dv.connection,'retired',dv.retired_at IS NOT NULL)::text
  FROM device dv JOIN site s ON s.id=dv.site_id JOIN client c ON c.id=s.client_id
  WHERE dv.serial='${exact(deviceSerial)}' AND dv.retired_at IS NULL ORDER BY dv.created_at DESC LIMIT 1
`, { name: 'cem05-a15-device-readback', config }).result.trim()
const readback = readbackRaw ? JSON.parse(readbackRaw) as Record<string, unknown> : null
if (!readback || readback.name !== deviceName || readback.siteName !== siteName || readback.clientName !== clientName || readback.retired !== false) {
  throw new HarnessError('DATABASE_GUARD', `CEM05 A-15 SQL read-back mismatch: ${JSON.stringify(readback)}`)
}
const output = {
  database: expectedDb,
  actor: 'U-140 / project manager roster owner',
  created,
  device: readback,
  uiRowCount: deviceRows.length,
  manifestBadgeCount: expectedAliases.length,
  manifestBadgesByAlias: Object.fromEntries(expectedAliases.map((alias) => [alias, badgeMap[alias]])),
  badgeMappingStatus: 'E-4 site-scoped manual identifiers are created before import from the REF manifest; no import or unresolved-sighting step has run.',
}
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage1-cem05-device-readback.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS CEM05 A-15 ${JSON.stringify({ created, serial: deviceSerial, siteName, manifestBadgeCount: output.manifestBadgeCount, badgeMappingStatus: output.badgeMappingStatus })}\n`)
