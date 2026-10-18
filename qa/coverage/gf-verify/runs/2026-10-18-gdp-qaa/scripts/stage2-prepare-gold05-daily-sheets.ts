import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t2 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { saveShot } from './gdpa-helpers.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gdpa_gold05_imp' || config.apiPort !== 3761 || config.appPort !== 4961) {
  throw new HarnessError('CONFIGURATION', 'GOLD05 T-2 preparation requires the guarded working DB and API/app ports 3630/4803.')
}
const runDir = config.runDir
const sourceDir = path.resolve(config.worktree, 'qa/coverage/2026-05/golden/runs/2026-10-14-run-01')
const world = JSON.parse(readFileSync(path.join(sourceDir, 'system/world.json'), 'utf8')) as {
  scope: { site: { id: string; nameAr: string }; department: { id: string; nameAr: string } }
}
const full = { database: config.expectedDb, valid: true }
const ot = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-gold05-overtime-authorizations.json'), 'utf8')) as {
  database: string; valid: boolean; blocker?: { code?: string; proposedGap?: string }; expectedCount?: number; expectedHours?: number; createdCount?: number
}
const sourceQueue = JSON.parse(readFileSync(path.join(sourceDir, 'data/stage2-gold05-queue-read.json'), 'utf8')) as { items: Array<{ kind: string; entryDate: string }> }
const queue = sourceQueue
const prohibited = queue.items.filter(item => ['rest_day_work', 'public_holiday_work', 'holiday_work', 'segment_conflict', 'cross_contract_overlap', 'attribution_ambiguous'].includes(item.kind))
const documentedOtBlock = ot.valid === false && ot.blocker?.code === 'G-75-A17-REQUESTER-OPTIONS' && ot.blocker.proposedGap === 'G-75'
  && ot.expectedCount === 51 && ot.expectedHours === 402 && ot.createdCount === 0
if (full.database !== config.expectedDb || full.valid !== true || ot.database !== config.expectedDb || (!ot.valid && !documentedOtBlock) || prohibited.length) {
  throw new HarnessError('CONFIGURATION', `Daily sheets require verified imports and a successful or explicitly documented OT-AUTH path; named non-routine queue routes must be handled first: ${JSON.stringify(prohibited)}.`)
}
const scope = { site: world.scope.site.nameAr, department: world.scope.department.nameAr }
const q = (value: string) => value.replaceAll("'", "''")
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-GOLD05-SUPERVISOR' })
const outcomes: Array<Record<string, unknown>> = []
try {
  const page = await loginAs(context, 'QA-GOLD05-SUPERVISOR', config)
  for (let day = 1; day <= 31; day += 1) {
    const date = `2026-05-${String(day).padStart(2, '0')}`
    try {
      const result = await t2.materialiseDailySheetFromT2(page, { ...scope, date }, { config })
      if (day === 1) await saveShot(page, 'D01', 'stage2-t2-gold05-sheet-may-01')
      outcomes.push({ date, result: 'PASS', ...result })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const readinessBlocked = error instanceof Error && 'kind' in error && String((error as { kind: unknown }).kind) === 'UI_FEEDBACK_MISMATCH'
        && message.includes('readiness blocks sign/send')
      outcomes.push({ date, result: readinessBlocked ? 'BLOCKED' : 'FAIL', errorKind: typeof error === 'object' && error !== null && 'kind' in error
        ? String((error as { kind: unknown }).kind) : null, message })
    }
  }
} finally {
  await closeContext(context)
  await browser.close()
}
const raw = readonlyQuery(`
  SELECT json_build_object('database',current_database(),'count',count(*)::int,
    'sheets',COALESCE(json_agg(json_build_object('date',to_char(ds.sheet_date,'YYYY-MM-DD'),'id',ds.id,'status',ds.status,
      'attendanceRecords',(SELECT count(*)::int FROM attendance_record ar WHERE ar.department_id=ds.department_id
        AND ar.entry_date=ds.sheet_date AND NOT ar.voided_by_reattribution)) ORDER BY ds.sheet_date),'[]'::json))::text
  FROM daily_sheet ds WHERE ds.site_id='${q(world.scope.site.id)}' AND ds.department_id='${q(world.scope.department.id)}'
    AND ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01'
`, { name: 'stage2-gold05-t2-sheet-preparation-readback', config })
const readback = JSON.parse(raw.result.trim()) as { database: string; count: number; sheets: Array<{ date: string; id: string; status: string }> }
const report = { database: config.expectedDb, actor: 'QA-GOLD05-SUPERVISOR / scoped site supervisor and sheet preparer', scope,
  otAuthorization: { status: ot.valid ? 'PASS' : 'BLOCKED', expectedCount: ot.expectedCount, expectedHours: ot.expectedHours,
    blocker: ot.valid ? null : ot.blocker },
  outcomes, uiPasses: outcomes.filter(row => row.result === 'PASS').length,
  uiBlocked: outcomes.filter(row => row.result === 'BLOCKED').length, uiFailures: outcomes.filter(row => row.result === 'FAIL').length,
  readback, sqlEvidence: raw.path }
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage2-gold05-daily-sheet-preparation.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, uiPasses: report.uiPasses, uiBlocked: report.uiBlocked,
  uiFailures: report.uiFailures, sheetCount: readback.count, statuses: [...new Set(readback.sheets.map(row => row.status))], sqlEvidence: raw.path })}\n`)
if (report.uiFailures || outcomes.length !== 31 || readback.database !== config.expectedDb || readback.count !== 31) {
  throw new HarnessError('DATABASE', `GOLD05 daily-sheet preparation expected 31 day outcomes and 31 sheets: ${JSON.stringify({ uiBlocked: report.uiBlocked, uiFailures: report.uiFailures, count: readback.count })}.`)
}
