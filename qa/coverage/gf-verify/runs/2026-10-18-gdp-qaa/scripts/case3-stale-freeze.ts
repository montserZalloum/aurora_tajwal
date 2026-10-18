import { readFileSync } from 'node:fs'
import { p2 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { gotoScreen } from '../../../../../../tools/e2e/nav.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { openActor, saveData, startTrace, stopSanitizedTrace } from './gdpa-helpers.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gdpa_gold05_imp') throw new HarnessError('CONFIGURATION', 'Case 3 stale freeze requires the guarded qaa database.')
const sourceDir = `${config.worktree}/qa/coverage/2026-05/golden/runs/2026-10-14-run-01`
const world = JSON.parse(readFileSync(`${sourceDir}/system/world.json`, 'utf8')) as { scope: { department: { id: string } } }
const dept = world.scope.department.id.replaceAll("'", "''")
const raw = readonlyQuery(`
  SELECT json_build_object('id',r.id,'sequence',r.sequence,'versionKind',r.version_kind,'status',r.status,
    'inputChanged',r.input_change_at IS NOT NULL,
    'correctionEvents',(SELECT count(*)::int FROM payroll_run_input_change_event e
      WHERE e.payroll_run_id=r.id AND e.source_kind='leave_correction'))::text
  FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
  WHERE ap.department_id='${dept}' AND ap.year_month='2026-05' AND r.version_kind='payment'
  ORDER BY r.started_at DESC LIMIT 1
`, { name: 'case3-stale-payment-run-target', config })
const run = JSON.parse(raw.result.trim()) as Record<string, any>
if (!run.id || run.versionKind !== 'payment' || run.status !== 'completed' || run.inputChanged !== true || Number(run.correctionEvents) < 1) {
  throw new HarnessError('DATABASE_GUARD', 'The original payment run is not marked stale by the approved leave correction.')
}
const browser = await launchBrowser(config)
const payrollPassword = readFileSync('/tmp/gdpa-role-password-qa-lane-a', 'utf8').trim()
const actor = await openActor(browser, 'QA-GDPA-PAYROLL', payrollPassword)
const context = actor.context
let freeze: Record<string, any> = {}
let trace: string | null = null
try {
  await startTrace(context, 'GDP QA A case 3 stale payment run freeze refusal')
  const page = actor.page
  await gotoScreen(page, 'P-2', {}, { config })
  try {
    freeze = await p2.freezeRun(page, { runId: String(run.id), sequence: Number(run.sequence), month: '2026-05',
      scope: dept, reason: 'DERIVED G-93: verify the old payment run cannot freeze after approved-leave correction.',
      expectRefusal: { status: 409, reason: 'payroll_run_stale_leave_correction', messageArIncludes: 'صُحّحت إجازة معتمدة' } }, { config }) as unknown as Record<string, any>
  } catch (error) {
    const detail = error && typeof error === 'object' ? error as Record<string, any> : {}
    freeze = { result: 'unexpected-error', kind: String(detail.kind ?? ''), status: Number(detail.status) || null }
  }
} finally {
  trace = await stopSanitizedTrace(context, 'case3-stale-run-freeze.zip')
  await closeContext(context)
  await browser.close()
}
const report = { case: 3, alias: 'D13', derived: true, oldPaymentRun: { sequence: Number(run.sequence), status: run.status,
  inputChanged: run.inputChanged, correctionEvents: Number(run.correctionEvents) }, freeze, trace, sqlEvidence: raw.path,
  verdict: freeze.status === 'refused' && Number(freeze.httpStatus) === 409 && freeze.refusalReason === 'payroll_run_stale_leave_correction' ? 'PASS' : 'FAIL' }
saveData('case3-stale-freeze', report)
process.stdout.write(JSON.stringify({ oldPaymentRun: report.oldPaymentRun, freeze: {
  result: freeze.status ?? freeze.result, httpStatus: freeze.httpStatus ?? freeze.status,
  refusalReason: freeze.refusalReason ?? null, arabicMessage: freeze.messageAr ?? null }, trace }) + '\n')
