import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t2 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_cemo_202607' || config.apiPort !== 3590 || config.appPort !== 4763) {
  throw new HarnessError('CONFIGURATION', 'CEMO T-2 sheet preparation requires the guarded working DB and 3590/4763 stack.')
}
const world = JSON.parse(await (await import('node:fs/promises')).readFile(path.join(config.runDir, 'system/world-wc.json'), 'utf8')) as {
  contracts: Array<{ siteId: string; departmentId: string }>
  scope: { site: { name: string }; department: { name: string } }
}
const scope = { site: world.scope.site.name, department: world.scope.department.name }
const siteId = world.contracts[0]?.siteId
const departmentId = world.contracts[0]?.departmentId
if (!siteId || !departmentId) throw new HarnessError('CONFIGURATION', 'Stage-1 world readback has no CEMO site or department ID.')

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-121' })
const outcomes: Array<Record<string, unknown>> = []
try {
  const page = await loginAs(context, 'U-121', config)
  for (let day = 1; day <= 31; day += 1) {
    const date = `2026-07-${String(day).padStart(2, '0')}`
    try {
      const result = await t2.materialiseDailySheetFromT2(page, { ...scope, date }, {
        config,
        evidence: day === 1 ? 'shot' : 'none',
        evidenceKey: day === 1 ? 'stage3-t2-cemo-sheet-prepared-july-01' : undefined,
      })
      outcomes.push({ date, result: 'PASS', ...result })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const readinessBlocked = error instanceof Error && 'kind' in error
        && String((error as { kind: unknown }).kind) === 'UI_FEEDBACK_MISMATCH'
        && message.includes('readiness blocks sign/send')
      outcomes.push({
        date,
        result: readinessBlocked ? 'BLOCKED' : 'FAIL',
        errorName: error instanceof Error ? error.name : 'UnknownError',
        errorKind: typeof error === 'object' && error !== null && 'kind' in error ? String((error as { kind: unknown }).kind) : null,
        message,
      })
    }
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const raw = readonlyQuery(`
  SELECT json_build_object(
    'database', current_database(),
    'count', count(*)::int,
    'sheets', COALESCE(json_agg(json_build_object(
      'date', to_char(ds.sheet_date, 'YYYY-MM-DD'), 'id', ds.id, 'status', ds.status,
      'attendanceRecords', (SELECT count(*)::int FROM attendance_record ar
        WHERE ar.department_id=ds.department_id AND ar.entry_date=ds.sheet_date AND NOT ar.voided_by_reattribution)
    ) ORDER BY ds.sheet_date), '[]'::json)
  )::text
  FROM daily_sheet ds
  WHERE ds.site_id='${siteId.replaceAll("'", "''")}' AND ds.department_id='${departmentId.replaceAll("'", "''")}'
    AND ds.sheet_date >= DATE '2026-07-01' AND ds.sheet_date < DATE '2026-08-01'
`, { name: 'stage3-cemo-t2-daily-sheet-preparation-readback', config })
const readback = JSON.parse(raw.result.trim()) as { database: string; count: number; sheets: Array<{ date: string; id: string; status: string }> }
const report = {
  database: config.expectedDb,
  actor: 'U-121 / site supervisor / field preparer',
  scope,
  outcomes,
  uiPasses: outcomes.filter(row => row.result === 'PASS').length,
  uiBlocked: outcomes.filter(row => row.result === 'BLOCKED').length,
  uiFailures: outcomes.filter(row => row.result === 'FAIL').length,
  readback,
  sqlEvidence: raw.path,
}
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/stage3-cemo-daily-sheet-preparation.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, uiPasses: report.uiPasses, uiBlocked: report.uiBlocked, uiFailures: report.uiFailures, sheetCount: readback.count, statuses: [...new Set(readback.sheets.map(sheet => sheet.status))], sqlEvidence: raw.path })}\n`)
if (report.uiFailures || outcomes.length !== 31 || readback.count !== 31 || readback.sheets.some(sheet => sheet.status !== 'open')) {
  throw new Error(`CEMO T-2 preparation expected 31 open July sheets; UI blocked=${report.uiBlocked}, UI failures=${report.uiFailures}, SQL count=${readback.count}.`)
}
