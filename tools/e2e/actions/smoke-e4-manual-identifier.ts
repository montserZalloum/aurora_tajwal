import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { E2EConfig } from '../config.js'
import { closeContext, createContext, launchBrowser } from '../browser.js'
import { loginAs } from '../auth.js'
import { HarnessError } from '../errors.js'
import { readonlyQuery } from '../sql.js'
import * as e4 from './e4.js'

const EXPECTED_DB = 'tajwal_qa_cemo_202607_snap_smoke_e4_manual'

function required(name: string, pattern?: RegExp): string {
  const value = process.env[name]?.trim()
  if (!value || (pattern && !pattern.test(value))) throw new HarnessError('CONFIGURATION', `${name} is missing or has an invalid value.`)
  return value
}

function sql(value: string): string {
  return `'${value.replaceAll("'", "''")}'`
}

export async function runE4ManualIdentifierSmoke(config: E2EConfig): Promise<void> {
  if (config.expectedDb !== EXPECTED_DB) throw new HarnessError('DATABASE_GUARD', `E-4 manual-identifier smoke requires ${EXPECTED_DB}.`)
  const personId = required('CEMO_E4_PERSON_ID', /^[A-Za-z0-9_-]+$/)
  const personAlias = required('CEMO_E4_PERSON_ALIAS', /^C\d{2}$/)
  const personJobNumber = required('CEMO_E4_PERSON_JOB', /^\d{5,}$/)
  const rawBadge = required('CEMO_E4_RAW_BADGE', /^CEMO-OTHER-C\d{2}$/)
  const siteId = required('CEMO_E4_SITE_ID', /^[A-Za-z0-9_-]+$/)
  const siteName = required('CEMO_E4_SITE_NAME')
  const validFrom = required('CEMO_E4_VALID_FROM', /^\d{4}-\d{2}-\d{2}$/)

  const scope = `kind='client_badge' AND value=${sql(rawBadge)} AND scope_device_serial IS NULL AND scope_site_id=${sql(siteId)}`
  const beforeRaw = readonlyQuery(
    `SELECT COALESCE(json_agg(json_build_object('id',pi.id,'personId',pi.person_id,'value',pi.value)),'[]'::json)::text FROM person_identifier pi WHERE ${scope}`,
    { name: 'smoke-e4-manual-identifier-before', config },
  ).result.trim()
  const before = JSON.parse(beforeRaw || '[]') as unknown[]
  if (before.length !== 0) throw new HarnessError('CONFIGURATION', `Fresh E-4 smoke clone already contains ${rawBadge} at the requested site.`)

  mkdirSync(path.join(config.runDir, 'screenshots'), { recursive: true })
  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: 'U-133' })
  let result: Awaited<ReturnType<typeof e4.createManualBadgeIdentifier>>
  let readback: Record<string, unknown>[]
  try {
    const page = await loginAs(context, 'U-133', config)
    result = await e4.createManualBadgeIdentifier(page, {
      personId, personAlias, personJobNumber, rawBadge, siteId, siteName, validFrom,
    }, { config, evidence: 'shot', evidenceKey: 'action-smoke-e4-manual-identifier' })
  } finally {
    await closeContext(context)
    await browser.close()
  }

  const afterRaw = readonlyQuery(
    `SELECT COALESCE(json_agg(json_build_object('id',pi.id,'personId',pi.person_id,'kind',pi.kind,'value',pi.value,'scopeDeviceSerial',pi.scope_device_serial,'scopeSiteId',pi.scope_site_id,'validFrom',pi.valid_from::text,'validTo',pi.valid_to::text,'source',pi.source,'personJobNumber',p.master_job_number,'personName',p.name_ar)),'[]'::json)::text FROM person_identifier pi JOIN person p ON p.id=pi.person_id WHERE ${scope} AND pi.person_id=${sql(personId)}`,
    { name: 'smoke-e4-manual-identifier-readback', config },
  ).result.trim()
  readback = JSON.parse(afterRaw || '[]') as Record<string, unknown>[]
  const row = readback[0]
  if (result.status < 200 || result.status >= 300 || readback.length !== 1 || !row
    || row.personId !== personId || row.personJobNumber !== personJobNumber || row.kind !== 'client_badge'
    || row.value !== rawBadge || row.scopeDeviceSerial !== null || row.scopeSiteId !== siteId
    || row.validFrom !== validFrom || row.validTo !== null || row.source !== 'e4_manual_mapping'
    || !String(row.personName ?? '').includes(personAlias)) {
    throw new HarnessError('CONFIGURATION', `E-4 manual identifier read-back did not match the requested person and site: ${afterRaw}`)
  }

  const dataDir = path.join(config.runDir, 'data')
  mkdirSync(dataDir, { recursive: true })
  const output = {
    database: config.expectedDb,
    actor: 'U-133 / HR owning role',
    action: 'e4.createManualBadgeIdentifier',
    status: result.status,
    input: { personAlias, personJobNumber, rawBadge, siteId, siteName, validFrom, scope: 'site' },
    actionResult: result,
    readback: row,
  }
  writeFileSync(path.join(dataDir, 'action-smoke-e4-manual-identifier.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`PASS e4-manual-identifier ${JSON.stringify({ personAlias, rawBadge, siteName, validFrom, source: row.source })}\n`)
}
