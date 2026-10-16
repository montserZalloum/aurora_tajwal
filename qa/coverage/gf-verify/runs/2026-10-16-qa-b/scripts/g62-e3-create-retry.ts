import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { e3 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { loadConfig } from '../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { HarnessError, ProductError } from '../../../../../../tools/e2e/errors.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gfvb_cemo05' || config.apiPort !== 3742 || config.appPort !== 4942) {
  throw new HarnessError('CONFIGURATION', 'G-62 E-3 retest requires the guarded CEMO05 clone on lane B ports.')
}
const e8Code = 'QA-GFVB-G62-E8-135274875'
const e3Code = 'QA-GFVB-G62-E3-135274875'
const beforeRaw = readonlyQuery(`SELECT json_build_object('database',current_database(),'personId',ec.person_id,
  'siteId',ec.site_id,'departmentId',ec.department_id,'e8ContractId',ec.id,
  'jobTitle',(SELECT name_ar FROM job_title WHERE id=ec.job_title_id),'deviceWorkCode',ec.device_work_code)::text
  FROM employment_contract ec WHERE ec.device_work_code='${e8Code}' ORDER BY ec.created_at DESC LIMIT 1`,
{ name: 'g62-e3-retry-before', config })
const before = JSON.parse(beforeRaw.result.trim()) as Record<string, unknown>
if (!before.personId || before.database !== config.expectedDb || before.deviceWorkCode !== e8Code) {
  throw new HarnessError('DATABASE', 'The prior E-8 row with the expected code is missing from the CEMO05 clone.')
}
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-133' })
let actionResult: Record<string, unknown>
try {
  const page = await loginAs(context, 'U-133', config)
  const result = await e3.createContractWithDeviceWorkCode(page, {
    person: 'GFVB-G62-135274875',
    personId: String(before.personId),
    site: 'سمنترا — الأقسام الأخرى',
    department: 'الراجحي-اقسام',
    jobTitle: 'الشافطه',
    attendanceType: 'يوميات',
    payRate: '1.1250',
    effectiveFrom: '2026-10-17',
    isPrimary: false,
    deviceWorkCode: e3Code,
  }, { config, evidence: 'full', evidenceKey: 'g62-e3-create-work-code-retry' })
  actionResult = result as unknown as Record<string, unknown>
  if (Number(actionResult.status) < 200 || Number(actionResult.status) >= 300) {
    throw new ProductError('API_NON_2XX', `E-3 create with device work code returned HTTP ${String(actionResult.status)}.`, { status: Number(actionResult.status) })
  }
} finally {
  await closeContext(context)
  await browser.close()
}
const afterRaw = readonlyQuery(`SELECT json_agg(json_build_object('database',current_database(),'id',ec.id,
  'personId',ec.person_id,'siteId',ec.site_id,'departmentId',ec.department_id,
  'jobTitle',(SELECT name_ar FROM job_title WHERE id=ec.job_title_id),'effectiveFrom',ec.effective_from::text,
  'deviceWorkCode',ec.device_work_code,'payRate',ec.pay_rate::text,'payRateKind',ec.pay_rate_kind,
  'attendanceType',ec.attendance_type,'isPrimary',ec.is_primary) ORDER BY ec.effective_from)::text
  FROM employment_contract ec WHERE ec.person_id='${String(before.personId)}'
    AND ec.device_work_code IN ('${e8Code}','${e3Code}')`,
{ name: 'g62-e3-retry-after', config })
const rows = JSON.parse(afterRaw.result.trim()) as Array<Record<string, unknown>>
const savedE8 = rows.find(row => row.deviceWorkCode === e8Code)
const savedE3 = rows.find(row => row.deviceWorkCode === e3Code)
if (rows.length !== 2 || savedE8?.database !== config.expectedDb || savedE3?.database !== config.expectedDb
  || savedE3?.effectiveFrom !== '2026-10-17' || savedE3?.payRateKind !== 'daily'
  || savedE3?.attendanceType !== 'يوميات' || savedE3?.isPrimary !== false) {
  throw new HarnessError('DATABASE', `G-62 E-3/E-8 readback differed: ${JSON.stringify(rows)}.`)
}
const report = { database: config.expectedDb, actor: 'U-133 / HR', syntheticAlias: 'GFVB-G62-135274875',
  retryClassification: 'harness input mismatch; E-3 hides rate-unit selection for the locked يوميات model, so payRateKind was omitted on retry.',
  e8: { action: 'e8.createAndCommitMobilizationBatch', code: e8Code, readback: savedE8, sqlEvidence: beforeRaw.path },
  e3: { action: 'e3.createContractWithDeviceWorkCode', result: actionResult!, code: e3Code,
    readback: savedE3, sqlEvidence: afterRaw.path },
  oracle: 'The E-3 created contract stores its selected device work code and daily rate unit; the E-8 created contract stores its separate selected work code.' }
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/g62-create-work-codes.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`G-62 E-3 retry ${JSON.stringify({ database: config.expectedDb, e8: savedE8, e3: savedE3 })}\n`)
