import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t2 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
if (config.expectedDb !== (process.env.TAD_RUN_DB ?? 'tajwal_qa_tadamon_202607') || config.apiPort !== 3570 || config.appPort !== 4743) {
  throw new HarnessError('CONFIGURATION', 'Tadamon sheet preparation requires the guarded working DB and 3570/4743 stack.')
}

const scope = { site: 'تضامن', department: 'تضامن' }
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-121' })
const outcomes: Array<Record<string, unknown>> = []
try {
  const page = await loginAs(context, 'U-121', config)
  for (let day = 1; day <= 31; day += 1) {
    const date = `2026-07-${String(day).padStart(2, '0')}`
    try {
      const prepared = await t2.materialiseDailySheetFromT2(page, { ...scope, date }, {
        config,
        evidence: day === 1 ? 'shot' : 'none',
        evidenceKey: day === 1 ? 'stage1-r2-t2-sheet-prepared-july-01' : undefined,
      })
      outcomes.push({ date, result: 'PASS', ...prepared })
    } catch (error) {
      outcomes.push({
        date,
        result: 'FAIL',
        errorName: error instanceof Error ? error.name : 'UnknownError',
        errorKind: typeof error === 'object' && error !== null && 'kind' in error ? String((error as { kind: unknown }).kind) : null,
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const sql = readonlyQuery(`
  SELECT json_build_object(
    'database', current_database(),
    'count', count(*)::int,
    'statuses', COALESCE(json_agg(json_build_object(
      'date', to_char(ds.sheet_date, 'YYYY-MM-DD'),
      'status', ds.status,
      'attendance_records', (
        SELECT count(*)::int FROM attendance_record ar
         WHERE ar.department_id = ds.department_id AND ar.entry_date = ds.sheet_date
           AND NOT ar.voided_by_reattribution
      )
    ) ORDER BY ds.sheet_date), '[]'::json)
  )::text
  FROM daily_sheet ds
  JOIN department d ON d.id = ds.department_id
  JOIN site s ON s.id = d.site_id
  JOIN client c ON c.id = s.client_id
  WHERE c.name_ar = 'شركة مناجم الفوسفات الأردنية'
    AND s.name_ar = 'تضامن' AND d.name_ar = 'تضامن'
    AND ds.sheet_date >= DATE '2026-07-01' AND ds.sheet_date < DATE '2026-08-01'
`, { name: 'stage1-r2-t2-daily-sheet-preparation-readback', config })
const readback = JSON.parse(sql.result) as Record<string, unknown>
const report = {
  actor: 'U-121/site supervisor / field preparer',
  database: config.expectedDb,
  scope,
  outcomes,
  uiPasses: outcomes.filter((row) => row.result === 'PASS').length,
  uiFailures: outcomes.filter((row) => row.result === 'FAIL').length,
  readback,
  sqlEvidence: sql.path,
}
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/stage1-r2-t2-daily-sheet-preparation.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, uiPasses: report.uiPasses, uiFailures: report.uiFailures, sheetCount: readback.count, sqlEvidence: sql.path })}\n`)
if (report.uiFailures) throw new Error(`Tadamon T-2 preparation had ${report.uiFailures} failed date(s); inspect the saved evidence before signing.`)
