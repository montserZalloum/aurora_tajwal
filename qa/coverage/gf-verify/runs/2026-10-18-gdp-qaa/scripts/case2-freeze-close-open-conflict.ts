import { readFileSync } from 'node:fs'
import path from 'node:path'
import { p2, p11 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { gotoScreen } from '../../../../../../tools/e2e/nav.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { saveData, saveShot, startTrace, stopSanitizedTrace } from './gdpa-helpers.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gdpa_gold05_imp' || config.apiPort !== 3761 || config.appPort !== 4961) {
  throw new HarnessError('CONFIGURATION', 'Open-conflict freeze/close review requires the guarded qaa DB and ports 3761/4961.')
}
const sourceDir = path.resolve(config.worktree, 'qa/coverage/2026-05/golden/runs/2026-10-14-run-01')
const world = JSON.parse(readFileSync(path.join(sourceDir, 'system/world.json'), 'utf8')) as {
  scope: { department: { id: string; nameAr: string } }
  persons: Array<{ alias: string; jobNumber: string }>
}
const target = world.persons.find(person => person.alias === 'D13')
if (!target) throw new HarnessError('CONFIGURATION', 'The D13 alias fixture is missing.')
const department = world.scope.department
const esc = (value: string) => value.replaceAll("'", "''")
const active = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('date',q.subject_ref->>'entry_date',
    'status',q.status,'kind',q.kind) ORDER BY q.subject_key),'[]'::json)::text
  FROM review_queue_item q JOIN person p ON p.id=q.person_id
  WHERE p.master_job_number='${esc(target.jobNumber)}' AND q.kind='sick_leave_attendance_conflict'
    AND q.status='open' AND q.subject_ref->>'entry_date'=ANY(ARRAY['2026-05-03','2026-05-04'])
`, { name: 'case2-open-conflict-before-freeze-close', config })
const openItems = JSON.parse(active.result.trim()) as Array<{ date: string; status: string; kind: string }>
const expectedDates = ['2026-05-03', '2026-05-04']
if (openItems.length !== 2 || openItems.some(row => row.status !== 'open' || row.kind !== 'sick_leave_attendance_conflict')
  || JSON.stringify(openItems.map(row => row.date).sort()) !== JSON.stringify(expectedDates)) {
  throw new HarnessError('DATABASE', 'Expected exactly two D13 paid-leave conflict items open for May 3 and May 4.')
}

const runRaw = readonlyQuery(`
  SELECT json_build_object('id',r.id,'sequence',r.sequence,'versionKind',r.version_kind,'status',r.status)::text
  FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
  WHERE ap.department_id='${esc(department.id)}' AND ap.year_month='2026-05' AND r.version_kind='payment'
  ORDER BY r.started_at DESC LIMIT 1
`, { name: 'case2-payment-run-freeze-target', config })
const targetRun = JSON.parse(runRaw.result.trim()) as { id: string; sequence: number; versionKind: string; status: string }
if (!targetRun.id || targetRun.versionKind !== 'payment' || targetRun.status !== 'completed') {
  throw new HarnessError('DATABASE', 'No completed payment version is available for the conflict freeze gate.')
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-GOLD05-PAYROLL' })
let freeze: Record<string, unknown> = {}
let close: Record<string, unknown> = {}
let trace: string | null = null
try {
  await startTrace(context, 'GDP QA A open paid-leave conflict freeze and close refusal')
  const page = await loginAs(context, 'QA-GOLD05-PAYROLL', config)
  await gotoScreen(page, 'P-2', {}, { config })
  try {
    await p2.freezeRun(page, { runId: targetRun.id, sequence: Number(targetRun.sequence), month: '2026-05',
      scope: department.id, reason: 'G-93 retest: freeze while annual-leave attendance conflicts remain open.' }, { config })
    freeze = { result: 'accepted-unexpectedly' }
  } catch (error) {
    const detail = error && typeof error === 'object' ? error as Record<string, any> : {}
    const payload = detail.payload && typeof detail.payload === 'object' ? detail.payload : {}
    const messageAr = String(payload.messageAr ?? payload.message_ar ?? detail.message ?? '')
    const nested = payload.details && typeof payload.details === 'object' ? payload.details : {}
    freeze = { result: 'refused', kind: String(detail.kind ?? ''), status: Number(detail.status) || null,
      code: String(payload.code ?? payload.error ?? ''), reason: String(nested.reason ?? payload.reason ?? ''),
      arabicConflictGuidance: /إجازة|الحضور/.test(messageAr), arabicMessage: messageAr }
  }
  await saveShot(page, 'D13', 'case2-p2-freeze-open-conflict')

  try {
    const readiness = await p11.readReadiness(page, { month: '2026-05', scope: department.nameAr }, { config })
    const workflow = String(readiness.workflow ?? '')
    close = { result: readiness.proposeEnabled ? 'proposal-control-enabled' : 'disabled-by-readiness',
      status: readiness.status, blockerCount: readiness.blockers.length,
      conflictVisible: readiness.blockers.some(row => /إجازة|الحضور/.test(row.text)),
      approvalBlockerCount: readiness.approvalBlockers.length,
      proposeEnabled: readiness.proposeEnabled, approveEnabled: readiness.approveEnabled,
      workflowRequiresFrozenRun: /مجمّد|تجميد/.test(workflow), workflowRequiresSettlement: /تسوية|صرف/.test(workflow) }
    await saveShot(page, 'D13', 'case2-p11-close-open-conflict')
  } catch (error) {
    const detail = error && typeof error === 'object' ? error as Record<string, any> : {}
    close = { result: 'read-failed', kind: String(detail.kind ?? '') }
  }
} finally {
  trace = await stopSanitizedTrace(context, 'case2-open-conflict-freeze-close.zip')
  await closeContext(context)
  await browser.close()
}

const report = { database: config.expectedDb, actor: 'QA-GOLD05-PAYROLL / scoped payroll accountant',
  conflictItems: openItems.map(row => ({ alias: 'D13', date: row.date, status: row.status, kind: row.kind })),
  targetRun: { sequence: Number(targetRun.sequence), versionKind: targetRun.versionKind, status: targetRun.status },
  freeze, close, trace, sqlEvidence: [active.path, runRaw.path],
  classification: freeze.result === 'refused' ? null : 'product' }
saveData('case2-open-conflict-freeze-close', report)
process.stdout.write(`${JSON.stringify({ conflictItems: report.conflictItems, targetRun: report.targetRun,
  freeze: { result: freeze.result, status: freeze.status ?? null, code: freeze.code ?? null,
    arabicConflictGuidance: freeze.arabicConflictGuidance ?? false }, close, trace })}\n`)
if (freeze.result !== 'refused' || freeze.arabicConflictGuidance !== true
  || !['disabled-by-readiness', 'proposal-control-enabled'].includes(String(close.result))) {
  throw new HarnessError('DATABASE', 'The open-conflict freeze refusal or close readiness evidence did not meet the G-93 expectation.')
}
