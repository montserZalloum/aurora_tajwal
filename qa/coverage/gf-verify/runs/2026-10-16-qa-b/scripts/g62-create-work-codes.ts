import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { e3, e8 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { loadConfig } from '../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { HarnessError, ProductError } from '../../../../../../tools/e2e/errors.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gfvb_cemo05' || config.apiPort !== 3742 || config.appPort !== 4942) {
  throw new HarnessError('CONFIGURATION', 'G-62 creation requires the guarded CEMO05 clone on lane B ports.')
}
const sourceRun = path.resolve(config.runDir, '../../../2026-05/cementra-other/runs/2026-10-14-run-01')
const world = JSON.parse(readFileSync(path.join(sourceRun, 'system/world.json'), 'utf8')) as {
  scope: { site: { name: string }; department: { name: string } }
}
const suffix = String(Date.now() % 1_000_000_000).padStart(9, '0')
const e8Code = `QA-GFVB-G62-E8-${suffix}`
const e3Code = `QA-GFVB-G62-E3-${suffix}`
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-133' })
let e8Result: Awaited<ReturnType<typeof e8.createAndCommitMobilizationBatch>>
let e3Result: Record<string, unknown>
let e8Readback: Record<string, unknown>
let e3Readback: Record<string, unknown>
try {
  const page = await loginAs(context, 'U-133', config)
  e8Result = await e8.createAndCommitMobilizationBatch(page, {
    site: world.scope.site.name,
    department: world.scope.department.name,
    attendanceType: 'يوميات',
    sheetDate: '2026-10-16',
    name: `عامل اختبار GFVB G62 ${suffix}`,
    nationalId: `9${suffix}`,
    idOrPassport: `QA-GFVB-G62-${suffix}`,
    jobTitle: 'التشدير',
    deviceWorkCode: e8Code,
    dailyRate: '42.2500',
    startDate: '2026-10-16',
  }, { config, evidence: 'full', evidenceKey: 'g62-e8-mobilization-work-code' })
  const personId = e8Result.commit.row.personId
  if (!personId || !e8Result.commit.row.contractId || !e8Result.commit.row.committed) {
    throw new ProductError('UI_FEEDBACK_MISMATCH', 'E-8 did not return a committed person and contract for the work-code row.')
  }
  const e3Response = await e3.createContractWithDeviceWorkCode(page, {
    person: `GFVB-G62-${suffix}`,
    personId,
    site: world.scope.site.name,
    department: world.scope.department.name,
    jobTitle: 'الشافطه',
    attendanceType: 'يوميات',
    payRate: '1.1250',
    payRateKind: 'daily',
    effectiveFrom: '2026-10-17',
    isPrimary: false,
    deviceWorkCode: e3Code,
  }, { config, evidence: 'full', evidenceKey: 'g62-e3-create-work-code' })
  e3Result = e3Response as unknown as Record<string, unknown>
  if (Number(e3Result.status) < 200 || Number(e3Result.status) >= 300) {
    throw new ProductError('API_NON_2XX', `E-3 create with device work code returned HTTP ${String(e3Result.status)}.`, { status: Number(e3Result.status) })
  }
  const saved = readonlyQuery(`SELECT json_build_object('database',current_database(),'id',id,'personId',person_id,
    'siteId',site_id,'departmentId',department_id,'jobTitle',(SELECT name_ar FROM job_title WHERE id=job_title_id),
    'effectiveFrom',effective_from::text,'deviceWorkCode',device_work_code,'payRate',pay_rate::text,
    'payRateKind',pay_rate_kind,'attendanceType',attendance_type,'isPrimary',is_primary)::text
    FROM employment_contract WHERE person_id='${personId}' AND device_work_code IN ('${e8Code}','${e3Code}') ORDER BY device_work_code`,
  { name: 'g62-create-code-contract-readback', config }).result.trim()
  const rows = JSON.parse(saved || '[]') as Array<Record<string, unknown>>
  e8Readback = rows.find(row => row.deviceWorkCode === e8Code) ?? {}
  e3Readback = rows.find(row => row.deviceWorkCode === e3Code) ?? {}
  if (rows.length !== 2 || e8Readback.deviceWorkCode !== e8Code || e3Readback.deviceWorkCode !== e3Code
    || e8Readback.database !== config.expectedDb || e3Readback.database !== config.expectedDb
    || e3Readback.effectiveFrom !== '2026-10-17' || e3Readback.payRateKind !== 'daily') {
    throw new HarnessError('DATABASE', `G-62 E-3/E-8 work-code readback differed: ${JSON.stringify(rows)}.`)
  }
} finally {
  await closeContext(context)
  await browser.close()
}
const report = { database: config.expectedDb, actor: 'U-133 / HR', syntheticAlias: `GFVB-G62-${suffix}`,
  e8: { action: 'e8.createAndCommitMobilizationBatch', result: e8Result!, code: e8Code, readback: e8Readback! },
  e3: { action: 'e3.createContractWithDeviceWorkCode', result: e3Result!, code: e3Code, readback: e3Readback! },
  oracle: 'Both UI-created rows carry the selected device work code into their persisted employment_contract; E-3 is a new dated contract create and does not amend a saved contract.' }
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/g62-create-work-codes.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`G-62 E-3/E-8 ${JSON.stringify({ database: config.expectedDb, e8Code, e3Code, e8: e8Readback, e3: e3Readback })}\n`)
