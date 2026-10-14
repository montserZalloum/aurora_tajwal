import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { authStatePath, loginAs } from '../../../../../../../tools/e2e/auth.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { executePsql } from '../../../../../../../tools/e2e/db.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { c1, t2, type ActionPage } from '../../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b3c' || !config.runDir.endsWith(path.join('2026-10-14-gx-verify-b3', 'controls'))) {
  throw new HarnessError('CONFIGURATION', 'G-03 recovery is restricted to the B3C controls run.')
}
const RUN_DIR = config.runDir
const RESULT_FILE = path.join(RUN_DIR, 'data', 'gx-b3-controls-results.json')
const DATE = '2026-07-07'
const DATE_LABEL = '07/07/2026'
const MONTH = '2026-07'
const CLIENT = 'شركة مناجم الفوسفات الأردنية'
const SITE = 'الفوسفات — الشيدية'
const DEPARTMENT = 'قسم QA مشتق GX-B2'
const CLIENT_ACTOR = 'QA-B2-CLIENT'
const HR_T2_ACTOR = 'QA-B2-HR-SUPERVISOR'
const D02_PERSON_NAME = 'موظف اختبار QA-D02'
type Context = Awaited<ReturnType<typeof createContext>>
type Workflow = { state: string | null; station: string | null }
type Digest = { rawEventCount: number; rawEventDigest: string; pairCount: number; pairDigest: string; automaticRows: number }
type CohortClock = { cutoff: string; originalPunchEvents: number; originalPunchClockDigest: string; originalPunchPairs: number; originalPairClockDigest: string; completedOriginalJulyInstances: number }
type Report = {
  cases: Array<Record<string, unknown>>
  stageRuns: string[]
  timingsMs: Record<string, number>
  snapshots: string[]
  harnessCorrections?: Array<Record<string, unknown>>
  originalCohortClocks?: {
    expected: Omit<CohortClock, 'cutoff'>
    beforeControls?: CohortClock
    afterG03?: CohortClock
    final?: CohortClock
    beforeMatchesExpected?: boolean
    afterG03Unchanged?: boolean
    finalMatchesExpected?: boolean
  }
  [key: string]: unknown
}
const expectedClocks = {
  originalPunchEvents: 347,
  originalPunchClockDigest: 'a070399e3df5a2789cb237a64e8afbeb',
  originalPunchPairs: 164,
  originalPairClockDigest: '996bf53a4371524f5e65eb4bae7d7cac',
  completedOriginalJulyInstances: 31,
}
const contexts: Context[] = []
const privateAuthLogins = [CLIENT_ACTOR, HR_T2_ACTOR]

function q(value: string): string { return "'" + value.replaceAll("'", "''") + "'" }
function rows(sql: string, name: string): string[][] {
  return executePsql(config, 'BEGIN READ ONLY;\n' + sql.trim().replace(/;\s*$/, '') + ';\nROLLBACK;', { applicationName: name })
    .split(/\r?\n/).filter(Boolean).map((line) => line.split('\t'))
}
function save(report: Report): void {
  report.finishedAt = new Date().toISOString()
  writeFileSync(RESULT_FILE, JSON.stringify(report, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 })
}
function pass(condition: boolean, message: string): void {
  if (!condition) throw new ProductError('UI_FEEDBACK_MISMATCH', message)
}
function statusOf(value: unknown, label: string): number {
  const status = Number((value as { status?: number } | null)?.status ?? 0)
  if (status < 200 || status >= 300) throw new ProductError('API_NON_2XX', label + ' returned HTTP ' + status, { status })
  return status
}
function workflow(): Workflow {
  const row = rows(
    "SELECT COALESCE((SELECT ai.state FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id WHERE ds.department_id=(SELECT id FROM department WHERE name_ar=" + q(DEPARTMENT) + " LIMIT 1) AND ds.sheet_date=DATE '" + DATE + "' ORDER BY ai.cycle DESC LIMIT 1),'')," +
    "COALESCE((SELECT r.code FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id LEFT JOIN approval_station st ON st.id=ai.current_station_id LEFT JOIN role r ON r.id=st.role_id WHERE ds.department_id=(SELECT id FROM department WHERE name_ar=" + q(DEPARTMENT) + " LIMIT 1) AND ds.sheet_date=DATE '" + DATE + "' ORDER BY ai.cycle DESC LIMIT 1),'')",
    'gx-b3-controls-resume-workflow-readonly',
  )[0]
  if (!row || row.length !== 2) throw new HarnessError('DATABASE', 'The derived sheet workflow readback was incomplete.')
  return { state: row[0] || null, station: row[1] || null }
}
function ammanClock(instant: string | null | undefined): string | null {
  if (!instant) return null
  const date = new Date(instant)
  if (!Number.isFinite(date.getTime())) return null
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Amman', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date)
}
function deviceDigest(): Digest {
  const row = rows(
    "SELECT (SELECT count(*) FROM punch_event WHERE device_serial='GX-B2-QA-D01-DEVICE' AND raw_badge='GX-B2-QA-D01' AND entry_date_provisional=DATE '" + DATE + "')," +
    "COALESCE((SELECT md5(string_agg(id||':'||punched_at::text,'|' ORDER BY id)) FROM punch_event WHERE device_serial='GX-B2-QA-D01-DEVICE' AND raw_badge='GX-B2-QA-D01' AND entry_date_provisional=DATE '" + DATE + "'),'')," +
    "(SELECT count(*) FROM punch_pair WHERE person_id=(SELECT id FROM person WHERE name_ar='موظف اختبار QA-D01' ORDER BY created_at LIMIT 1) AND entry_date=DATE '" + DATE + "')," +
    "COALESCE((SELECT md5(string_agg(id||':'||in_at::text||':'||out_at::text||':'||duration_seconds::text,'|' ORDER BY id)) FROM punch_pair WHERE person_id=(SELECT id FROM person WHERE name_ar='موظف اختبار QA-D01' ORDER BY created_at LIMIT 1) AND entry_date=DATE '" + DATE + "'),'')," +
    "(SELECT count(*) FROM attendance_record WHERE person_id=(SELECT id FROM person WHERE name_ar='موظف اختبار QA-D01' ORDER BY created_at LIMIT 1) AND entry_date=DATE '" + DATE + "' AND source_flag='آلي' AND NOT voided_by_reattribution)",
    'gx-b3-controls-resume-d01-clock-digest',
  )[0]
  if (!row || row.length !== 5) throw new HarnessError('DATABASE', 'The D01 device clock readback was incomplete.')
  return { rawEventCount: Number(row[0]), rawEventDigest: row[1]!, pairCount: Number(row[2]), pairDigest: row[3]!, automaticRows: Number(row[4]) }
}
function originalClockDigest(): CohortClock {
  const cutoff = '2026-10-13T13:58:38.998229+00:00'
  const row = rows(
    "SELECT (SELECT count(*) FROM punch_event WHERE created_at<='" + cutoff + "')," +
    "COALESCE((SELECT md5(string_agg(id||':'||punched_at::text,'|' ORDER BY id)) FROM punch_event WHERE created_at<='" + cutoff + "'),'')," +
    "(SELECT count(*) FROM punch_pair WHERE created_at<='" + cutoff + "')," +
    "COALESCE((SELECT md5(string_agg(id||':'||in_at::text||':'||out_at::text||':'||duration_seconds::text,'|' ORDER BY id)) FROM punch_pair WHERE created_at<='" + cutoff + "'),'')," +
    "(SELECT count(*) FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id WHERE ai.state='completed' AND ds.sheet_date BETWEEN DATE '2026-07-01' AND DATE '2026-07-31' AND ds.department_id=(SELECT id FROM department WHERE name_ar='الفوسفات' LIMIT 1))",
    'gx-b3-controls-resume-original-cohort',
  )[0]
  if (!row || row.length !== 5) throw new HarnessError('DATABASE', 'The original cohort clock readback was incomplete.')
  return { cutoff, originalPunchEvents: Number(row[0]), originalPunchClockDigest: row[1]!, originalPunchPairs: Number(row[2]), originalPairClockDigest: row[3]!, completedOriginalJulyInstances: Number(row[4]) }
}
function externalReturnedCount(): number {
  const result = rows("SELECT count(*) FROM approval_instance ai JOIN approval_station st ON st.id=ai.current_station_id JOIN role r ON r.id=st.role_id WHERE ai.state='returned' AND r.code='external_client_rep'", 'gx-b3-controls-resume-external-return-count')[0]?.[0]
  if (!result) throw new HarnessError('DATABASE', 'The external-returned fixture count was incomplete.')
  return Number(result)
}
function clientRow(read: Awaited<ReturnType<typeof c1.readClientSheets>>): Record<string, unknown> {
  const matches = read.rows.filter((row) => row.text.includes(DATE_LABEL))
  if (matches.length !== 1) throw new HarnessError('SELECTOR_NOT_FOUND', 'Expected one derived July 7 client row.')
  const text = matches[0]!.text
  return { completed: text.includes('مكتمل'), returned: text.includes('معاد'), pendingAtAnother: text.includes('بانتظار محطة أخرى'), hasApprove: matches[0]!.hasApprove, hasReject: matches[0]!.hasReject, count: read.count }
}
async function openAs(browser: Awaited<ReturnType<typeof launchBrowser>>, login: string, realm: 'staff' | 'external' = 'staff'): Promise<{ context: Context; page: ActionPage }> {
  const context = await createContext(browser, { config, userId: login })
  contexts.push(context)
  return { context, page: await loginAs(context, login, config, realm) }
}
async function authenticate(page: ActionPage, expected: 'external-client' | 'hr-t2'): Promise<Record<string, unknown>> {
  const row = rows('SELECT id FROM department WHERE name_ar=' + q(DEPARTMENT) + ' LIMIT 2', 'gx-b3-controls-resume-department-scope')
  if (row.length !== 1 || !row[0]?.[0]) throw new HarnessError('DATABASE', 'The derived department did not resolve uniquely.')
  const result = await page.evaluate(async ({ deptId, expected }) => {
    const response = await fetch('/api/auth/me', { credentials: 'include' })
    const body = await response.json().catch(() => ({})) as { roles?: unknown; permissions?: unknown; scopes?: Array<{ kind?: string; ref?: string }> }
    const roles = Array.isArray(body.roles) ? body.roles.filter((value): value is string => typeof value === 'string') : []
    const permissions = new Set(Array.isArray(body.permissions) ? body.permissions.filter((value): value is string => typeof value === 'string') : [])
    const scopes = Array.isArray(body.scopes) ? body.scopes : []
    return {
      status: response.status,
      roleMatches: expected === 'external-client' ? roles.includes('external_client_rep') : roles.includes('hr') && roles.includes('site_supervisor'),
      t2Manage: permissions.has('attendance.attendance_record.manage'),
      exactDepartmentScope: scopes.some((scope) => scope.kind === 'department' && scope.ref === deptId),
    }
  }, { deptId: row[0][0], expected })
  if (result.status !== 200 || !result.roleMatches) throw new HarnessError('CONFIGURATION', 'The resumed controls session did not match its intended synthetic actor role.')
  if (expected === 'hr-t2' && (!result.t2Manage || !result.exactDepartmentScope)) throw new HarnessError('CONFIGURATION', 'The resumed composite actor lacks T-2 manage or exact department scope.')
  return { status: result.status, roleMatches: result.roleMatches, t2Manage: result.t2Manage, exactDepartmentScope: result.exactDepartmentScope }
}

const report = JSON.parse(readFileSync(RESULT_FILE, 'utf8')) as Report
report.stageRuns.push('5r-resume-after-accepted-t2-edit')
const browser = await launchBrowser(config)
try {
  const state = workflow()
  if (state.state !== 'returned' || state.station !== 'hr') throw new HarnessError('CONFIGURATION', 'Resume requires the accepted T-2 edit to remain returned at HR.')
  const client = await openAs(browser, CLIENT_ACTOR, 'external')
  const clientAuth = await authenticate(client.page, 'external-client')
  const returnedC1 = clientRow(await c1.readClientSheets(client.page, { date: DATE, department: DEPARTMENT }, { config, evidence: 'shot', evidenceKey: 'gx-b3-controls-returned-c1-final' }))
  const returnedC2 = clientRow(await c1.readClientSheets(client.page, { month: MONTH, department: DEPARTMENT }, { config, evidence: 'shot', evidenceKey: 'gx-b3-controls-returned-c2-final' }))
  await c1.assertNoEditControls(client.page, { date: DATE, department: DEPARTMENT }, { config, evidence: 'shot', evidenceKey: 'gx-b3-controls-returned-client-locked-final' })
  pass(Boolean(returnedC1.returned) && Boolean(returnedC2.returned), 'C-1/C-2 did not show returned wording on the client-returned sheet.')
  const composite = await openAs(browser, HR_T2_ACTOR)
  const compositeAuth = await authenticate(composite.page, 'hr-t2')
  const scope = { date: DATE, site: SITE, department: DEPARTMENT }
  const strip = await t2.readApprovalStrip(composite.page, scope, { config, evidence: 'shot', evidenceKey: 'gx-b3-controls-composite-returned-callout-final' })
  const cell = await t2.readDailySheetGridCell(composite.page, { ...scope, worker: D02_PERSON_NAME }, { config })
  const localSegments = cell.segments.map((segment) => ({ in_at: ammanClock(segment.in_at), out_at: ammanClock(segment.out_at) }))
  const typedClockMatches = localSegments.length === 1 && localSegments[0]?.in_at === '06:05' && localSegments[0]?.out_at === '12:15'
  pass(cell.recordPresent && cell.locked === false && typedClockMatches, 'The accepted T-2 edit did not read back as an unlocked Amman-local 06:05–12:15 segment.')
  const deviceBefore = deviceDigest()
  const resubmitStart = performance.now()
  const resubmit = await t2.resubmit(composite.page, { ...scope, route: 'final' }, { config, evidence: 'shot', evidenceKey: 'gx-b3-controls-composite-t2-resubmit-final' })
  const resubmitStatus = statusOf(resubmit, 'Composite T-2 resubmit')
  report.timingsMs.compositeT2Resubmit = Math.round(performance.now() - resubmitStart)
  const routed = workflow()
  const lockedAfterRoute = await t2.readDailySheetGridCell(composite.page, { ...scope, worker: D02_PERSON_NAME }, { config })
  const deviceAfter = deviceDigest()
  const deviceUnchanged = JSON.stringify(deviceBefore) === JSON.stringify(deviceAfter)
  const cohortFinal = originalClockDigest()
  const baseline = report.originalCohortClocks?.beforeControls
  const cohortUnchanged = baseline !== undefined && JSON.stringify(baseline) === JSON.stringify(cohortFinal)
  pass(routed.state === 'at_station' && routed.station === 'external_client_rep', 'Composite T-2 resubmit did not route onward to the client station.')
  pass(lockedAfterRoute.locked === true, 'The T-2 cell stayed editable after resubmission to the client station.')
  pass(deviceUnchanged, 'Original D01 device clocks changed during the D02 typed edit/resubmit.')
  pass(cohortUnchanged, 'Original cohort clock/count digest differs from the exact QB2 baseline.')
  const externalReturnedStationCount = externalReturnedCount()
  const correctionHistory = [
    ...(report.harnessCorrections ?? []),
    { attempt: 'stage 5 second run', class: 'harness', finding: 'The reusable T-2 grid action returned UTC ISO instants; the scenario compared them directly with local HH:mm. Corrected the oracle to convert through Asia/Amman; screenshot and action readback agree.' },
    { attempt: 'stage 5 recovery', class: 'harness', finding: 'Resumed after the accepted T-2 edit to avoid replaying the earlier accepted HR resubmit/client-return and T-2 write.' },
  ]
  report.harnessCorrections = correctionHistory
  report.originalCohortClocks = {
    ...(report.originalCohortClocks ?? { expected: expectedClocks }),
    afterG03: cohortFinal,
    afterG03Unchanged: cohortUnchanged,
  }
  report.timingsMs.case5Recovery = Math.round(performance.now() - resubmitStart)
  const existing = report.cases.findIndex((item) => item.key === 'G-03 / PD-684')
  const caseResult = {
    key: 'G-03 / PD-684',
    expected: 'HR without T-2 uses T-16; C-1/C-2 show returned wording and client remains read-only; composite HR+T-2 sees the returned callout, edits the permitted typed cell, and resubmits from T-2 to the client; original source clocks remain unchanged.',
    actual: {
      clientAuth,
      priorHrOnlyT16Flow: { successfulEdits: 2, successfulResubmits: 2, successfulClientReturns: 2, responseGate: 'Each passed the runner 2xx gate before subsequent T-2 actions.', evidence: ['controls/journey-log.md', 'controls/screenshots/gx-b3-controls-hr-only-t16-edit.png', 'controls/screenshots/gx-b3-controls-hr-only-t16-resubmit.png'], auditAndApprovalHistoryPreserved: true },
      returnedC1, returnedC2, clientEditControlsAbsent: true,
      compositeAuth,
      returnedCalloutScreenshot: 'screenshots/gx-b3-controls-composite-returned-callout-final.png',
      returnedT2Status: strip.status,
      returnedT2PathHasContent: strip.path.trim().length > 0,
      returnedCell: { recordPresent: cell.recordPresent, locked: cell.locked, rawUtcSegments: cell.segments.map(({ in_at, out_at }) => ({ in_at, out_at })), ammanLocalSegments: localSegments, typedClockMatches },
      t2EditAcceptedFromPriorAttempt: true,
      t2ResubmitStatus: resubmitStatus,
      routedWorkflow: routed,
      lockedAfterResubmit: lockedAfterRoute.locked,
      deviceDigestBefore: deviceBefore, deviceDigestAfter: deviceAfter, deviceDigestUnchanged: deviceUnchanged,
      originalCohortClockFinal: cohortFinal, originalCohortUnchanged: cohortUnchanged,
      timingsMs: { t2Resubmit: report.timingsMs.compositeT2Resubmit, recovery: report.timingsMs.case5Recovery },
    },
    verdict: 'PASS',
    class: null,
  }
  if (existing >= 0) report.cases[existing] = caseResult
  else report.cases.push(caseResult)
  const externalKey = 'G-03 external-returned-station T-2 lock subproof'
  const externalResult = {
    key: externalKey,
    expected: 'A sheet in state returned whose current/action station is external_client_rep stays locked in T-2.',
    actual: { liveFixtureCount: externalReturnedStationCount, observed: 'No returned-at-external station fixture exists in the isolated B3C clone; C-1/C-2 read-only on a client-returned-to-HR sheet is a separate assertion. fx2 app regression remains supplemental evidence of the external-return refusal.' },
    verdict: 'UNVERIFIED',
    class: 'environment-setup',
    evidence: 'fx2/REPORT.md D1: external-return refusal app regression; 59 targeted T-2/T-16 app cases passed after the fix.',
  }
  const priorExternal = report.cases.findIndex((item) => item.key === externalKey)
  if (priorExternal >= 0) report.cases[priorExternal] = externalResult
  else report.cases.push(externalResult)
  report.timingsMs.case5Recovery = Math.round(performance.now() - resubmitStart)
  save(report)
} catch (error) {
  const item = {
    key: 'G-03 / PD-684',
    expected: 'Resume from accepted T-2 edit, verify it, and resubmit to the client.',
    actual: { failure: { class: error instanceof ProductError ? 'product' : error instanceof HarnessError ? 'harness' : 'uncertain', kind: error instanceof ProductError || error instanceof HarnessError ? error.kind : (error instanceof Error ? error.name : 'unknown'), status: error instanceof ProductError ? error.status ?? null : null } },
    verdict: 'NON-PASS',
    class: error instanceof ProductError ? 'product' : error instanceof HarnessError ? 'harness' : 'uncertain',
  }
  const index = report.cases.findIndex((entry) => entry.key === item.key)
  if (index >= 0) report.cases[index] = item
  else report.cases.push(item)
  report.harnessCorrections = [...(report.harnessCorrections ?? []), { attempt: 'stage 5 recovery', finding: error instanceof Error ? error.message : 'unknown error', class: item.class }]
  save(report)
  throw error
} finally {
  for (const context of contexts.splice(0)) await closeContext(context).catch(() => undefined)
  await browser.close()
  for (const login of privateAuthLogins) {
    const file = authStatePath(login, config)
    if (existsSync(file)) unlinkSync(file)
  }
}
process.stdout.write(JSON.stringify({
  stage: '5r-resume-after-accepted-t2-edit',
  cases: report.cases.map((item) => ({ key: item.key, verdict: item.verdict, class: item.class })),
}, null, 2) + '\n')
