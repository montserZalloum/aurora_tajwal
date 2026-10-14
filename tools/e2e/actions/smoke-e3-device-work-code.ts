import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { e3 } from './index.js'
import { closeContext, createContext, launchBrowser } from '../browser.js'
import { loginAs } from '../auth.js'
import { assertGuardedDatabase, loadConfig } from '../config.js'
import { HarnessError, ProductError } from '../errors.js'
import { readonlyQuery } from '../sql.js'

type Fixture = {
  database: string
  personId: string
  jobNumber: string
  site: string
  department: string
  jobTitle: string
}

export async function runE3DeviceWorkCodeSmoke(): Promise<void> {
  const config = loadConfig()
  assertGuardedDatabase(config)
  const expectedDb = 'tajwal_qa_cemo05_202605_snap_smoke_actions'
  if (config.expectedDb !== expectedDb || config.apiPort !== 3610 || config.appPort !== 4783) {
    throw new HarnessError('CONFIGURATION', 'E-3 create-time work-code smoke requires the disposable CEMO05 clone on ports 3610/4783.')
  }
  const fixturePath = path.join(config.runDir, 'data/e3-smoke-fixture.json')
  const fixture = JSON.parse(readFileSync(fixturePath, 'utf8')) as Fixture
  if (fixture.database !== expectedDb || !fixture.personId || !fixture.jobNumber || !fixture.site || !fixture.department || !fixture.jobTitle) {
    throw new HarnessError('CONFIGURATION', 'E-3 create-time work-code smoke fixture is incomplete or belongs to another database.')
  }
  const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
  const before = Number(readonlyQuery(
    `SELECT count(*) FROM employment_contract WHERE person_id=${quote(fixture.personId)}`,
    { name: 'cemo05-e3-work-code-smoke-contracts-before', config },
  ).result.trim())
  if (before !== 0) throw new HarnessError('DATABASE', 'E-3 work-code smoke fixture already has a contract; refusing a duplicate create.')

  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: 'QA-CEMO05-SMOKE-HR' })
  let result: Record<string, unknown>
  try {
    const page = await loginAs(context, 'QA-CEMO05-SMOKE-HR', config)
    const created = await e3.createContractWithDeviceWorkCode(page, {
      person: fixture.jobNumber,
      personId: fixture.personId,
      site: fixture.site,
      department: fixture.department,
      jobTitle: fixture.jobTitle,
      attendanceType: 'يوميات',
      payRate: '1.25',
      effectiveFrom: '2026-05-01',
      isPrimary: true,
      deviceWorkCode: 'CEMO05-SMOKE',
    }, { config })
    if (created.status < 200 || created.status >= 300) {
      throw new ProductError('API_NON_2XX', `E-3 create-time work-code smoke returned HTTP ${created.status}.`, { status: created.status })
    }
    const savedRaw = readonlyQuery(`
      SELECT json_build_object('id',id,'deviceWorkCode',device_work_code,'attendanceType',attendance_type,
        'payRate',pay_rate::text,'effectiveFrom',effective_from::text,'isPrimary',is_primary)::text
      FROM employment_contract WHERE person_id=${quote(fixture.personId)} ORDER BY created_at DESC LIMIT 1
    `, { name: 'cemo05-e3-work-code-smoke-contract-after', config }).result.trim()
    if (!savedRaw) throw new HarnessError('DATABASE', 'E-3 create-time work-code smoke found no saved contract.')
    const saved = JSON.parse(savedRaw) as Record<string, unknown>
    if (saved.deviceWorkCode !== 'CEMO05-SMOKE' || saved.attendanceType !== 'يوميات'
      || saved.effectiveFrom !== '2026-05-01' || saved.isPrimary !== true) {
      throw new HarnessError('DATABASE', `E-3 create-time work-code read-back differs: ${JSON.stringify(saved)}`)
    }
    result = {
      database: expectedDb,
      actor: 'QA-CEMO05-SMOKE-HR / scoped HR persona',
      action: 'e3.createContractWithDeviceWorkCode',
      path: 'E-3 form → POST /api/persons/:id/contracts with device_work_code in the create body',
      requestCode: 'CEMO05-SMOKE',
      saved,
    }
  } finally {
    await closeContext(context)
    await browser.close()
  }
  const outputPath = path.join(config.runDir, 'data/e3-device-work-code-smoke.json')
  mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
  writeFileSync(outputPath, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`PASS e3-device-work-code ${JSON.stringify({ database: expectedDb, stored: 'CEMO05-SMOKE', output: 'data/e3-device-work-code-smoke.json' })}\n`)
}
