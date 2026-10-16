import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { e3 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { HarnessError, ProductError } from '../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfvc_code' || config.apiPort !== 3743 || config.appPort !== 4943) {
  throw new HarnessError('CONFIGURATION', 'Closed-month G-62 check requires the guarded gfvc July world on ports 3743/4943.')
}
const world = JSON.parse(readFileSync(path.join(config.runDir, 'system/world.json'), 'utf8')) as {
  scope: { department: { id: string } }
}
const close = JSON.parse(readFileSync(path.join(config.runDir, 'data/gf-integrated-p11-close-readback.json'), 'utf8')) as {
  pass: boolean; sql: { status: string; snapshotRunId: string }
}
const g62 = JSON.parse(readFileSync(path.join(config.runDir, 'data/g62-e3-work-code-correction.json'), 'utf8')) as {
  correctedContracts: Array<{ person: string; contractId: string; primary: boolean; code: string }>
}
if (!close.pass || close.sql.status !== 'closed') throw new HarnessError('CONFIGURATION', 'Closed-month G-62 check requires the passing P-11 close readback.')
const target = g62.correctedContracts.find(row => row.person === '90000' && row.primary)
if (!target) throw new HarnessError('DATABASE_GUARD', 'Could not find the C01 primary contract for the closed-month code correction.')
const departmentId = world.scope.department.id.replaceAll("'", "''")
const contractId = target.contractId.replaceAll("'", "''")
const newCode = 'CEMO-PAFTERCLOSE'
const reason = 'اختبار بقاء حضور ورواتب الشهر المغلق دون تغيير'
const hashQuery = (label: string) => readonlyQuery(`
  WITH period AS (SELECT id,department_id,status FROM accounting_period WHERE department_id='${departmentId}' AND year_month='2026-07'),
  attendance AS (SELECT ar.id,to_jsonb(ar) AS payload FROM attendance_record ar JOIN period x ON x.department_id=ar.department_id
    WHERE ar.entry_date>=DATE '2026-07-01' AND ar.entry_date<DATE '2026-08-01'),
  sheets AS (SELECT ds.id,to_jsonb(ds) AS payload FROM daily_sheet ds JOIN period x ON x.department_id=ds.department_id
    WHERE ds.sheet_date>=DATE '2026-07-01' AND ds.sheet_date<DATE '2026-08-01'),
  runs AS (SELECT r.id,to_jsonb(r) AS payload FROM payroll_run r JOIN period x ON x.id=r.accounting_period_id),
  slips AS (SELECT ps.id,to_jsonb(ps) AS payload FROM payslip ps JOIN runs r ON r.id=ps.payroll_run_id),
  lines AS (SELECT pl.id,to_jsonb(pl) AS payload FROM payslip_line pl JOIN slips ps ON ps.id=pl.payslip_id)
  SELECT json_build_object('database',current_database(),'periodStatus',(SELECT status FROM period),
    'attendanceCount',(SELECT count(*) FROM attendance),'attendanceHash',md5(COALESCE((SELECT string_agg(payload::text,E'\\n' ORDER BY id) FROM attendance),'')),
    'sheetCount',(SELECT count(*) FROM sheets),'sheetHash',md5(COALESCE((SELECT string_agg(payload::text,E'\\n' ORDER BY id) FROM sheets),'')),
    'runCount',(SELECT count(*) FROM runs),'runHash',md5(COALESCE((SELECT string_agg(payload::text,E'\\n' ORDER BY id) FROM runs),'')),
    'payslipCount',(SELECT count(*) FROM slips),'payslipHash',md5(COALESCE((SELECT string_agg(payload::text,E'\\n' ORDER BY id) FROM slips),'')),
    'lineCount',(SELECT count(*) FROM lines),'lineHash',md5(COALESCE((SELECT string_agg(payload::text,E'\\n' ORDER BY id) FROM lines),'')))::text
`, { name: label, config })
const beforeRaw = hashQuery('integrated-cemo-closed-month-hashes-before-g62-correction')
const before = JSON.parse(beforeRaw.result.trim()) as Record<string, string | number | null>
if (before.database !== config.expectedDb || before.periodStatus !== 'closed' || before.attendanceCount !== 325 || before.sheetCount !== 31 || before.payslipCount !== 38) {
  throw new HarnessError('DATABASE_GUARD', `Closed-month hash guard refused: ${JSON.stringify(before)}.`)
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-133' })
let correction: Record<string, unknown> | null = null
let correctionError: Record<string, unknown> | null = null
try {
  const page = await loginAs(context, 'U-133', config)
  try {
    correction = await e3.correctDeviceWorkCode(page, {
      person: '90000', contract: target.contractId, deviceWorkCode: newCode, reason, asOf: '2026-07-03',
    }, { config, evidence: 'shot', evidenceKey: 'integrated-g62-correction-on-closed-month' }) as unknown as Record<string, unknown>
  } catch (error) {
    if (error instanceof ProductError) {
      correctionError = { kind: error.kind, status: error.status ?? null, payload: error.payload ?? null, message: error.message }
    } else {
      correctionError = { kind: error instanceof Error ? error.name : 'UnknownError', message: error instanceof Error ? error.message : String(error) }
    }
    await page.screenshot({ path: path.join(config.runDir, 'screenshots/integrated-g62-closed-correction-error.png'), fullPage: true }).catch(() => undefined)
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const afterRaw = hashQuery('integrated-cemo-closed-month-hashes-after-g62-correction')
const after = JSON.parse(afterRaw.result.trim()) as Record<string, string | number | null>
const hashFields = ['attendanceHash', 'sheetHash', 'runHash', 'payslipHash', 'lineHash']
const unchanged = hashFields.every(field => before[field] === after[field])
const actualCode = readonlyQuery(`SELECT device_work_code FROM employment_contract WHERE id='${contractId}'`, { name: 'integrated-cemo-closed-contract-code-readback', config }).result.trim()
const report = {
  database: config.expectedDb, period: '2026-07', actor: 'U-133 / HR', contractId: target.contractId,
  previousCode: target.code, requestedCode: newCode, actualCode, reason,
  correction, correctionError, before, after, hashFields, unchanged,
  sqlEvidence: [beforeRaw.path, afterRaw.path],
  pass: unchanged && (correction !== null || correctionError?.status === 409 || correctionError?.status === 422),
}
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/gf-integrated-g62-closed-month-hash.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(report)}\n`)
