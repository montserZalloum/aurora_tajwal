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
if (config.expectedDb !== 'tajwal_qa_cem05_202605' || config.apiPort !== 3600 || config.appPort !== 4773) {
  throw new HarnessError('CONFIGURATION', 'CEM05 T-2 daily-sheet preparation requires the guarded main DB and ports 3600/4773.')
}
const world = JSON.parse(await (await import('node:fs/promises')).readFile(path.join(config.runDir, 'system/world.json'), 'utf8')) as {
  scope: { client: string; site: string; department: string }; siteDepartment: { siteId: string; departmentId: string }
}
const { client, site, department } = world.scope
const { siteId, departmentId } = world.siteDepartment
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-121' })
const outcomes: Array<Record<string, unknown>> = []
try {
  const page = await loginAs(context, 'U-121', config)
  for (let day = 1; day <= 31; day += 1) {
    const date = `2026-05-${String(day).padStart(2, '0')}`
    try {
      const result = await t2.materialiseDailySheetFromT2(page, { date, site, department }, {
        config, evidence: day === 1 ? 'shot' : 'none', evidenceKey: day === 1 ? 'stage2-t2-cem05-sheet-prepared-may-01' : undefined,
      })
      outcomes.push({ date, result: 'PASS', ...result })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const readinessBlocked = error instanceof Error && 'kind' in error
        && String((error as { kind: unknown }).kind) === 'UI_FEEDBACK_MISMATCH' && message.includes('readiness blocks sign/send')
      outcomes.push({ date, result: readinessBlocked ? 'BLOCKED' : 'FAIL',
        errorName: error instanceof Error ? error.name : 'UnknownError',
        errorKind: typeof error === 'object' && error !== null && 'kind' in error ? String((error as { kind: unknown }).kind) : null,
        message })
    }
  }
} finally { await closeContext(context); await browser.close() }

const raw = readonlyQuery(`
  SELECT json_build_object('database',current_database(),'count',count(*)::int,
    'sheets',COALESCE(json_agg(json_build_object('date',to_char(ds.sheet_date,'YYYY-MM-DD'),'id',ds.id,'status',ds.status,
      'attendanceRecords',(SELECT count(*)::int FROM attendance_record ar WHERE ar.department_id=ds.department_id AND ar.entry_date=ds.sheet_date AND NOT ar.voided_by_reattribution))
      ORDER BY ds.sheet_date),'[]'::json))::text
  FROM daily_sheet ds WHERE ds.site_id='${siteId.replaceAll("'", "''")}' AND ds.department_id='${departmentId.replaceAll("'", "''")}'
    AND ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01'
`, { name: 'stage2-cem05-t2-daily-sheet-preparation-readback', config })
const readback = JSON.parse(raw.result.trim()) as { database: string; count: number; sheets: Array<{ date: string; id: string; status: string; attendanceRecords: number }> }
const report = { database: config.expectedDb, actor: 'U-121 / site supervisor / field preparer', scope: { client, site, department },
  outcomes, uiPasses: outcomes.filter(row => row.result === 'PASS').length,
  uiBlocked: outcomes.filter(row => row.result === 'BLOCKED').length, uiFailures: outcomes.filter(row => row.result === 'FAIL').length,
  readback, sqlEvidence: raw.path }
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/stage2-cem05-daily-sheet-preparation.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, uiPasses: report.uiPasses, uiBlocked: report.uiBlocked, uiFailures: report.uiFailures, sheetCount: readback.count, statuses: [...new Set(readback.sheets.map(sheet => sheet.status))], sqlEvidence: raw.path })}\n`)
if (outcomes.length !== 31 || report.uiFailures || readback.database !== config.expectedDb || readback.count !== 31) {
  throw new Error(`CEM05 T-2 preparation must materialise all 31 May sheets; UI blocked=${report.uiBlocked}, UI failures=${report.uiFailures}, SQL count=${readback.count}.`)
}
