import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { authStatePath, loginAs } from '../../../../../../../tools/e2e/auth.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { executePsql } from '../../../../../../../tools/e2e/db.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { a13, a18, c1, t2, t16, type ActionPage } from '../../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b3c') throw new HarnessError('CONFIGURATION', 'Controls runner refuses any database except tajwal_qa_gx_b3c.')
if (!config.runDir.endsWith(path.join('2026-10-14-gx-verify-b3', 'controls'))) throw new HarnessError('CONFIGURATION', 'Controls runner requires its isolated controls output directory.')
const stage = process.argv[2] ?? ''
if (!['5', '6', '7'].includes(stage)) throw new HarnessError('CONFIGURATION', 'Choose exactly one controls stage: 5, 6, or 7.')

const RUN_DIR = config.runDir
const DATA_DIR = path.join(RUN_DIR, 'data')
const RESULT_FILE = path.join(DATA_DIR, 'gx-b3-controls-results.json')
const DATE = '2026-07-07'
const MONTH = '2026-07'
const DATE_LABEL = '07/07/2026'
const CLIENT = 'شركة مناجم الفوسفات الأردنية'
const SITE = 'الفوسفات — الشيدية'
const DEPARTMENT = 'قسم QA مشتق GX-B2'
const CLIENT_ACTOR = 'QA-B2-CLIENT'
const HR_ONLY_ACTOR = 'QA-B2-HR'
const HR_T2_ACTOR = 'QA-B2-HR-SUPERVISOR'
const OWNER_ACTOR = 'U-140'
const D02_PERSON_NAME = 'موظف اختبار QA-D02'
const REJECTION_REASON = 'الساعات لا تطابق كشف الموقع'
const EDIT_REASON = 'خطأ إدخال — تصحيح'
type Context = Awaited<ReturnType<typeof createContext>>
type Workflow = { state: string | null; station: string | null }
type Digest = { rawEventCount: number; rawEventDigest: string; pairCount: number; pairDigest: string; automaticRows: number }
type CohortClock = { cutoff: string; originalPunchEvents: number; originalPunchClockDigest: string; originalPunchPairs: number; originalPairClockDigest: string; completedOriginalJulyInstances: number }
type ClientRead = Awaited<ReturnType<typeof c1.readClientSheets>>
type ControlsReport = {
  caseId: string
  database: string
  cloneSource: string
  cloneMethod: string
  migration: string
  startedAt: string
  finishedAt?: string
  stageRuns: string[]
  actionsUsed: string[]
  actionChanges: string[]
  snapshots: string[]
  timingsMs: Record<string, number>
  cases: Array<Record<string, unknown>>
  privacy: Record<string, boolean>
  harnessCorrections?: Array<Record<string, unknown>>
  originalCohortClocks?: {
    expected: { originalPunchEvents: number; originalPunchClockDigest: string; originalPunchPairs: number; originalPairClockDigest: string; completedOriginalJulyInstances: number }
    beforeControls?: CohortClock
    afterG03?: CohortClock
    final?: CohortClock
    beforeMatchesExpected?: boolean
    afterG03Unchanged?: boolean
    finalMatchesExpected?: boolean
  }
}

mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 })
mkdirSync(path.join(RUN_DIR, 'screenshots'), { recursive: true, mode: 0o700 })
let report: ControlsReport = existsSync(RESULT_FILE)
  ? JSON.parse(readFileSync(RESULT_FILE, 'utf8')) as ControlsReport
  : {
      caseId: 'GX-QB3-World-B-controls',
      database: 'tajwal_qa_gx_b3c',
      cloneSource: 'tajwal_qa_gx_b2_snap_final',
      cloneMethod: 'explicit local QA template clone; source idle; migrated to worktree head',
      migration: '1282_client_final_classification_coverage applied',
      startedAt: new Date().toISOString(),
      stageRuns: [],
      actionsUsed: ['a13.acceptInvitation', 'a18.inviteClientRepresentative', 'a18.offboardClientRepresentative', 'c1.approveSheet', 'c1.assertCompletedInPlace', 'c1.assertNoEditControls', 'c1.readClientSheets', 'c1.rejectSheet', 't16.editReturnedSegments', 't16.readInbox', 't16.readReturnedSegments', 't16.resubmit', 't2.assertDailySheetImmutable', 't2.editReturnedCellSegments', 't2.readApprovalStrip', 't2.readDailySheetGridCell', 't2.resubmit'],
      actionChanges: [],
      snapshots: [],
      timingsMs: {},
      cases: [],
      harnessCorrections: [],
      privacy: {
        rawIdsSaved: false,
        passwordsSaved: false,
        invitationTokensSaved: false,
        rawClientRowsSaved: false,
        personNamesSaved: false,
        realActorNamesSaved: false,
      },
    }
report.stageRuns.push(stage)
const contexts: Context[] = []
const privateAuthLogins: string[] = []
let activeCase = ''

function q(value: string): string { return "'" + value.replaceAll("'", "''") + "'" }
function readRows(sql: string, name: string): string[][] {
  const out = executePsql(config, 'BEGIN READ ONLY;\n' + sql.trim().replace(/;\s*$/, '') + ';\nROLLBACK;', { applicationName: name })
  return out.split(/\r?\n/).filter(Boolean).map((line) => line.split('\t'))
}
function save(): void {
  report.finishedAt = new Date().toISOString()
  writeFileSync(RESULT_FILE, JSON.stringify(report, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 })
}
function failure(error: unknown): { kind: string; class: string; status: number | null } {
  if (error instanceof ProductError) return { class: 'product', kind: error.kind, status: error.status ?? null }
  if (error instanceof HarnessError) return { class: ['CONFIGURATION', 'DATABASE'].includes(error.kind) ? 'environment-setup' : 'harness', kind: error.kind, status: null }
  return { class: 'uncertain', kind: error instanceof Error ? error.name : 'unknown', status: null }
}
function pass(condition: boolean, reason: string): void {
  if (!condition) throw new ProductError('UI_FEEDBACK_MISMATCH', reason)
}
function statusOf(value: unknown, label: string): number {
  const status = Number((value as { status?: number } | null)?.status ?? 0)
  if (status < 200 || status >= 300) throw new ProductError('API_NON_2XX', label + ' returned HTTP ' + status, { status })
  return status
}
function record(value: Record<string, unknown>): void {
  const key = String(value.key)
  const found = report.cases.findIndex((item) => item.key === key)
  if (found < 0) report.cases.push(value)
  else report.cases[found] = value
  save()
}
function recordFailure(key: string, expected: string, error: unknown): void {
  const info = failure(error)
  record({ key, expected, actual: { failure: { class: info.class, kind: info.kind, status: info.status } }, verdict: 'NON-PASS', class: info.class })
}
function readJson(sql: string, name: string): Record<string, unknown> {
  const row = readRows(sql, name)[0]
  if (!row?.[0]) throw new HarnessError('DATABASE', 'A guarded read-only JSON read returned no row.')
  return JSON.parse(row[0]) as Record<string, unknown>
}
function workflow(): Workflow {
  const row = readRows(
    "SELECT COALESCE((SELECT ai.state FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id WHERE ds.department_id=(SELECT id FROM department WHERE name_ar=" + q(DEPARTMENT) + " LIMIT 1) AND ds.sheet_date=DATE '" + DATE + "' ORDER BY ai.cycle DESC LIMIT 1),'')," +
    "COALESCE((SELECT r.code FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id LEFT JOIN approval_station st ON st.id=ai.current_station_id LEFT JOIN role r ON r.id=st.role_id WHERE ds.department_id=(SELECT id FROM department WHERE name_ar=" + q(DEPARTMENT) + " LIMIT 1) AND ds.sheet_date=DATE '" + DATE + "' ORDER BY ai.cycle DESC LIMIT 1),'')",
    'gx-b3-controls-workflow-readonly',
  )[0]
  if (!row || row.length !== 2) throw new HarnessError('DATABASE', 'The derived July 7 workflow read-back was incomplete.')
  return { state: row[0] || null, station: row[1] || null }
}
function typedContract(): string {
  const rows = readRows(
    "SELECT ec.id FROM person p JOIN employment_contract ec ON ec.person_id=p.id WHERE p.name_ar='موظف اختبار QA-D02' AND p.created_by=(SELECT id FROM user_account WHERE login='QA-B2-HR') AND ec.department_id=(SELECT id FROM department WHERE name_ar=" + q(DEPARTMENT) + " LIMIT 1) AND ec.effective_from<=DATE '" + DATE + "' AND (ec.effective_to IS NULL OR ec.effective_to>=DATE '" + DATE + "') ORDER BY ec.created_at LIMIT 2",
    'gx-b3-controls-typed-worker-reference',
  )
  if (rows.length !== 1 || !rows[0]?.[0]) throw new HarnessError('DATABASE', 'The synthetic typed-cell contract did not resolve uniquely.')
  return rows[0][0]
}
function deviceDigest(): Digest {
  const row = readRows(
    "SELECT (SELECT count(*) FROM punch_event WHERE device_serial='GX-B2-QA-D01-DEVICE' AND raw_badge='GX-B2-QA-D01' AND entry_date_provisional=DATE '" + DATE + "')," +
    "COALESCE((SELECT md5(string_agg(id||':'||punched_at::text,'|' ORDER BY id)) FROM punch_event WHERE device_serial='GX-B2-QA-D01-DEVICE' AND raw_badge='GX-B2-QA-D01' AND entry_date_provisional=DATE '" + DATE + "'),'')," +
    "(SELECT count(*) FROM punch_pair WHERE person_id=(SELECT id FROM person WHERE name_ar='موظف اختبار QA-D01' ORDER BY created_at LIMIT 1) AND entry_date=DATE '" + DATE + "')," +
    "COALESCE((SELECT md5(string_agg(id||':'||in_at::text||':'||out_at::text||':'||duration_seconds::text,'|' ORDER BY id)) FROM punch_pair WHERE person_id=(SELECT id FROM person WHERE name_ar='موظف اختبار QA-D01' ORDER BY created_at LIMIT 1) AND entry_date=DATE '" + DATE + "'),'')," +
    "(SELECT count(*) FROM attendance_record WHERE person_id=(SELECT id FROM person WHERE name_ar='موظف اختبار QA-D01' ORDER BY created_at LIMIT 1) AND entry_date=DATE '" + DATE + "' AND source_flag='آلي' AND NOT voided_by_reattribution)",
    'gx-b3-controls-device-clock-digest',
  )[0]
  if (!row || row.length !== 5) throw new HarnessError('DATABASE', 'The D01 source-clock digest was incomplete.')
  return { rawEventCount: Number(row[0]), rawEventDigest: row[1]!, pairCount: Number(row[2]), pairDigest: row[3]!, automaticRows: Number(row[4]) }
}
function ammanClock(instant: string | null | undefined): string | null {
  if (!instant) return null
  const date = new Date(instant)
  if (!Number.isFinite(date.getTime())) return null
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Amman', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date)
}
function originalCohortClockDigest(): CohortClock {
  const cutoff = '2026-10-13T13:58:38.998229+00:00'
  const row = readRows(
    "SELECT " +
    "(SELECT count(*) FROM punch_event WHERE created_at<='" + cutoff + "')," +
    "COALESCE((SELECT md5(string_agg(id||':'||punched_at::text,'|' ORDER BY id)) FROM punch_event WHERE created_at<='" + cutoff + "'),'')," +
    "(SELECT count(*) FROM punch_pair WHERE created_at<='" + cutoff + "')," +
    "COALESCE((SELECT md5(string_agg(id||':'||in_at::text||':'||out_at::text||':'||duration_seconds::text,'|' ORDER BY id)) FROM punch_pair WHERE created_at<='" + cutoff + "'),'')," +
    "(SELECT count(*) FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id WHERE ai.state='completed' AND ds.sheet_date BETWEEN DATE '2026-07-01' AND DATE '2026-07-31' AND ds.department_id=(SELECT id FROM department WHERE name_ar='الفوسفات' LIMIT 1))",
    'gx-b3-controls-original-cohort-clock-digest',
  )[0]
  if (!row || row.length !== 5) throw new HarnessError('DATABASE', 'The original cohort clock digest readback was incomplete.')
  return {
    cutoff,
    originalPunchEvents: Number(row[0]),
    originalPunchClockDigest: row[1]!,
    originalPunchPairs: Number(row[2]),
    originalPairClockDigest: row[3]!,
    completedOriginalJulyInstances: Number(row[4]),
  }
}
const EXPECTED_COHORT_CLOCKS = {
  originalPunchEvents: 347,
  originalPunchClockDigest: 'a070399e3df5a2789cb237a64e8afbeb',
  originalPunchPairs: 164,
  originalPairClockDigest: '996bf53a4371524f5e65eb4bae7d7cac',
  completedOriginalJulyInstances: 31,
}
function matchesExpectedCohortClocks(clock: CohortClock): boolean {
  return Object.entries(EXPECTED_COHORT_CLOCKS).every(([key, value]) => clock[key as keyof typeof EXPECTED_COHORT_CLOCKS] === value)
}
function returnedExternalStationCount(): number {
  const rows = readRows(
    "SELECT count(*) FROM approval_instance ai JOIN approval_station st ON st.id=ai.current_station_id JOIN role r ON r.id=st.role_id WHERE ai.state='returned' AND r.code='external_client_rep'",
    'gx-b3-controls-external-return-fixture-preflight',
  )
  if (rows.length !== 1 || !rows[0]?.[0]) throw new HarnessError('DATABASE', 'The external-return station fixture count was incomplete.')
  return Number(rows[0][0])
}
function stationLabel(code: 'hr' | 'external_client_rep'): string {
  const rows = readRows(
    "WITH ac AS (SELECT id FROM approval_chain WHERE scope_kind='client' AND scope_ref=(SELECT id FROM client WHERE name_ar=" + q(CLIENT) + " LIMIT 1) AND valid_from<=DATE '" + DATE + "' AND (valid_to IS NULL OR valid_to>=DATE '" + DATE + "') ORDER BY valid_from DESC,created_at DESC LIMIT 1) SELECT r.name_ar FROM ac JOIN approval_station st ON st.chain_id=ac.id JOIN role r ON r.id=st.role_id WHERE r.code=" + q(code) + " ORDER BY st.sequence LIMIT 2",
    'gx-b3-controls-station-label',
  )
  if (rows.length !== 1 || !rows[0]?.[0]) throw new HarnessError('CONFIGURATION', 'A required workflow station was not present.')
  return rows[0][0]
}
function clientRow(read: ClientRead): Record<string, unknown> {
  const matches = read.rows.filter((row) => row.text.includes(DATE_LABEL))
  if (matches.length !== 1) throw new HarnessError('SELECTOR_NOT_FOUND', 'Expected exactly one derived July 7 client row.')
  const row = matches[0]!
  const completed = row.text.includes('مكتمل')
  const returned = row.text.includes('معاد')
  return {
    state: completed ? 'completed' : returned ? 'returned' : row.text.includes('بانتظار') ? 'waiting' : 'unknown',
    completed,
    returned,
    pendingAtAnother: row.text.includes('بانتظار محطة أخرى'),
    hasApprove: row.hasApprove,
    hasReject: row.hasReject,
    count: read.count,
  }
}
async function auth(page: ActionPage, expected: 'hr-no-t2' | 'hr-t2' | 'project-manager' | 'external-client'): Promise<Record<string, unknown>> {
  const deptRows = readRows('SELECT id FROM department WHERE name_ar=' + q(DEPARTMENT) + ' LIMIT 2', 'gx-b3-controls-department-scope')
  if (deptRows.length !== 1 || !deptRows[0]?.[0]) throw new HarnessError('DATABASE', 'The derived department scope could not be resolved.')
  const result = await page.evaluate(async ({ deptId, expected }) => {
    const response = await fetch('/api/auth/me', { credentials: 'include' })
    const body = await response.json().catch(() => ({})) as { roles?: unknown; permissions?: unknown; scopes?: Array<{ kind?: string; ref?: string }> }
    const roles = Array.isArray(body.roles) ? body.roles.filter((x): x is string => typeof x === 'string') : []
    const perms = new Set(Array.isArray(body.permissions) ? body.permissions.filter((x): x is string => typeof x === 'string') : [])
    const scopes = Array.isArray(body.scopes) ? body.scopes : []
    const hasHr = roles.includes('hr')
    const hasSupervisor = roles.includes('site_supervisor')
    const matches = expected === 'hr-no-t2' ? hasHr && !hasSupervisor
      : expected === 'hr-t2' ? hasHr && hasSupervisor
        : expected === 'project-manager' ? roles.includes('project_manager') && !roles.some((x) => x.includes('superadmin'))
          : roles.includes('external_client_rep')
    return {
      status: response.status,
      actorRoleMatches: matches,
      t2Manage: perms.has('attendance.attendance_record.manage'),
      exactDepartmentScope: scopes.some((scope) => scope.kind === 'department' && scope.ref === deptId),
    }
  }, { deptId: deptRows[0][0], expected })
  if (result.status !== 200) throw new ProductError('API_NON_2XX', 'The /api/auth/me role witness returned HTTP ' + result.status, { status: result.status })
  if (!result.actorRoleMatches) throw new HarnessError('CONFIGURATION', 'The selected owning actor did not match the expected synthetic role.')
  if (expected === 'hr-no-t2' && result.t2Manage) throw new HarnessError('CONFIGURATION', 'The HR-only fixture unexpectedly has T-2 manage.')
  if (expected === 'hr-t2' && (!result.t2Manage || !result.exactDepartmentScope)) throw new HarnessError('CONFIGURATION', 'The composite HR fixture lacks T-2 manage or exact department scope.')
  return { httpStatus: result.status, actorRoleMatches: result.actorRoleMatches, t2Manage: result.t2Manage, exactDepartmentScope: result.exactDepartmentScope }
}
async function openAs(browser: Awaited<ReturnType<typeof launchBrowser>>, login: string, realm: 'staff' | 'external' = 'staff'): Promise<{ context: Context; page: ActionPage }> {
  const context = await createContext(browser, { config, userId: login })
  contexts.push(context)
  return { context, page: await loginAs(context, login, config, realm) }
}
async function openPublic(browser: Awaited<ReturnType<typeof launchBrowser>>): Promise<{ context: Context; page: ActionPage }> {
  const context = await createContext(browser, { config })
  contexts.push(context)
  return { context, page: (context.pages()[0] ?? await context.newPage()) as ActionPage }
}
async function cleanup(): Promise<void> {
  for (const context of contexts.splice(0)) await closeContext(context).catch(() => undefined)
}
function lifecycle(login: string, userId: string, reason: string): Record<string, unknown> {
  return readJson(
    "SELECT jsonb_build_object(" +
    "'accountActive',COALESCE(ua.status='active',false),'accountDeactivated',COALESCE(ua.status='deactivated',false)," +
    "'linkOpen',COALESCE(el.offboarded_at IS NULL,false),'linkOffboarded',COALESCE(el.offboarded_at IS NOT NULL,false)," +
    "'reasonRecorded',COALESCE(el.offboarded_reason=" + q(reason) + ",false)," +
    "'inviteAndOffboardSameBusinessDay',COALESCE((el.invited_at AT TIME ZONE 'Asia/Amman')::date=(el.offboarded_at AT TIME ZONE 'Asia/Amman')::date,false)," +
    "'activationAndOffboardSameBusinessDay',COALESCE((el.verified_at AT TIME ZONE 'Asia/Amman')::date=(el.offboarded_at AT TIME ZONE 'Asia/Amman')::date,false)," +
    "'activationPresent',el.verified_at IS NOT NULL," +
    "'sessionCount',(SELECT count(*)::int FROM session s WHERE s.user_account_id=ua.id)," +
    "'revokedSessionCount',(SELECT count(*)::int FROM session s WHERE s.user_account_id=ua.id AND s.revoked_at IS NOT NULL)," +
    "'ownerAuditCount',(SELECT count(*)::int FROM audit_event ae WHERE ae.entity_type='user_account' AND ae.entity_id=ua.id AND ae.action='deactivate' AND ae.reason=" + q(reason) + " AND ae.actor_id=(SELECT id FROM user_account WHERE login='U-140'))," +
    "'ownerAuditReasonMatches',EXISTS(SELECT 1 FROM audit_event ae WHERE ae.entity_type='user_account' AND ae.entity_id=ua.id AND ae.action='deactivate' AND ae.reason=" + q(reason) + " AND ae.actor_id=(SELECT id FROM user_account WHERE login='U-140'))" +
    ")::text FROM user_account ua LEFT JOIN external_user_link el ON el.user_account_id=ua.id WHERE ua.login=" + q(login) + " AND ua.id=" + q(userId) + " LIMIT 2",
    'gx-b3-controls-fresh-rep-lifecycle',
  )
}
function oldRepPreflight(): Record<string, unknown> {
  return readJson(
    "SELECT jsonb_build_object('accountActive',COALESCE(ua.status='active',false),'linkOpen',COALESCE(el.offboarded_at IS NULL,false)," +
    "'olderThanToday',COALESCE((el.invited_at AT TIME ZONE 'Asia/Amman')::date < (now() AT TIME ZONE 'Asia/Amman')::date,false))::text " +
    "FROM user_account ua LEFT JOIN external_user_link el ON el.user_account_id=ua.id WHERE ua.login='QA-B2-CLIENT' LIMIT 2",
    'gx-b3-controls-old-rep-preflight',
  )
}

async function case5(browser: Awaited<ReturnType<typeof launchBrowser>>): Promise<void> {
  activeCase = 'G-03 / PD-684'
  const start = performance.now()
  const hrLabel = stationLabel('hr')
  const cohortBefore = originalCohortClockDigest()
  const cohortMatchesExpected = matchesExpectedCohortClocks(cohortBefore)
  pass(cohortMatchesExpected, 'The original QB2 punch/pair cohort or completed July sheet baseline did not match its saved digests.')
  const externalReturnedFixtureCount = returnedExternalStationCount()
  report.originalCohortClocks = { expected: EXPECTED_COHORT_CLOCKS, beforeControls: cohortBefore, beforeMatchesExpected: cohortMatchesExpected }
  save()
  const client = await openAs(browser, CLIENT_ACTOR, 'external')
  const clientAuth = await auth(client.page, 'external-client')
  const hr = await openAs(browser, HR_ONLY_ACTOR)
  const hrAuth = await auth(hr.page, 'hr-no-t2')
  const digestBefore = deviceDigest()
  const contractId = typedContract()
  const first = workflow()
  if (first.state === 'at_station' && first.station === 'external_client_rep') {
    const returned = await c1.rejectSheet(client.page, {
      date: DATE, department: DEPARTMENT, reason: { label: REJECTION_REASON },
      note: 'DERIVED QA controls: return July 7 to HR for the shared-action retest.',
    }, { config, evidence: 'shot', evidenceKey: 'gx-b3-controls-initial-client-return' })
    statusOf(returned.response, 'Initial client return')
    const next = workflow()
    pass(next.state === 'returned' && next.station === 'hr' && returned.returnsTo.includes(hrLabel), 'The initial client action did not return the derived sheet to HR.')
  } else if (!(first.state === 'returned' && first.station === 'hr')) {
    throw new HarnessError('CONFIGURATION', 'The cloned July 7 fixture is neither returned to HR nor waiting at the client station.')
  }
  const originalTyped = await t16.readReturnedSegments(hr.page, {
    date: DATE, department: DEPARTMENT, client: CLIENT, site: SITE, worker: 'QA-D02',
  }, { config })
  const editStart = performance.now()
  const hrEdit = await t16.editReturnedSegments(hr.page, {
    date: DATE, department: DEPARTMENT, client: CLIENT, site: SITE, worker: 'QA-D02',
    segments: [{ in_at: '06:04', out_at: '12:16' }],
    reason: EDIT_REASON, note: 'DERIVED QA controls: HR-only T-16 typed correction.',
  }, { config, evidence: 'shot', evidenceKey: 'gx-b3-controls-hr-only-t16-edit' })
  const hrEditStatus = statusOf(hrEdit, 'HR-only T-16 typed edit')
  report.timingsMs.hrOnlyT16Edit = Math.round(performance.now() - editStart)
  const inbox = await t16.readInbox(hr.page, { client: CLIENT, site: SITE, department: DEPARTMENT, from: DATE, to: DATE }, { config })
  const returnedCount = inbox.returned.filter((row) => Object.values(row).some((value) => value.includes(DATE_LABEL))).length
  pass(returnedCount === 1, 'The HR-only holder did not retain exactly one returned July 7 item in T-16.')
  const resendStart = performance.now()
  const hrResend = await t16.resubmit(hr.page, {
    date: DATE, department: DEPARTMENT, client: CLIENT, site: SITE, route: 'final',
  }, { config, evidence: 'shot', evidenceKey: 'gx-b3-controls-hr-only-t16-resubmit' })
  const hrResendStatus = statusOf(hrResend, 'HR-only T-16 resubmission')
  report.timingsMs.hrOnlyT16Resubmit = Math.round(performance.now() - resendStart)
  const toClient = workflow()
  pass(toClient.state === 'at_station' && toClient.station === 'external_client_rep', 'The HR-only T-16 resubmission did not route to the client station.')
  const pending = await c1.readClientSheets(client.page, { date: DATE, department: DEPARTMENT }, { config })
  pass(Boolean((clientRow(pending) as { hasReject?: boolean }).hasReject), 'The owning client reviewer could not return the resubmitted sheet.')
  const secondReturn = await c1.rejectSheet(client.page, {
    date: DATE, department: DEPARTMENT, reason: { label: REJECTION_REASON },
    note: 'DERIVED QA controls: client return to test composite T-2 edit.',
  }, { config, evidence: 'shot', evidenceKey: 'gx-b3-controls-client-return-for-t2' })
  const secondStatus = statusOf(secondReturn.response, 'Client return for composite T-2 edit')
  const returnedWorkflow = workflow()
  pass(returnedWorkflow.state === 'returned' && returnedWorkflow.station === 'hr' && secondReturn.returnsTo.includes(hrLabel), 'The client return did not reach the intended HR station.')
  const returnedC1 = clientRow(await c1.readClientSheets(client.page, { date: DATE, department: DEPARTMENT }, { config, evidence: 'shot', evidenceKey: 'gx-b3-controls-returned-c1' }))
  const returnedC2 = clientRow(await c1.readClientSheets(client.page, { month: MONTH, department: DEPARTMENT }, { config, evidence: 'shot', evidenceKey: 'gx-b3-controls-returned-c2' }))
  await c1.assertNoEditControls(client.page, { date: DATE, department: DEPARTMENT }, { config, evidence: 'shot', evidenceKey: 'gx-b3-controls-returned-client-locked' })
  pass(Boolean(returnedC1.returned) && Boolean(returnedC2.returned), 'C-1/C-2 did not show returned wording for the client-returned sheet.')
  const composite = await openAs(browser, HR_T2_ACTOR)
  const compositeAuth = await auth(composite.page, 'hr-t2')
  const scope = { date: DATE, site: SITE, department: DEPARTMENT }
  const strip = await t2.readApprovalStrip(composite.page, scope, { config, evidence: 'shot', evidenceKey: 'gx-b3-controls-composite-returned-callout' })
  const unlocked = await t2.readDailySheetGridCell(composite.page, { ...scope, worker: D02_PERSON_NAME }, { config })
  pass(unlocked.recordPresent && unlocked.locked === false, 'The composite HR/T-2 holder did not have an unlocked returned typed cell in T-2.')
  const t2Start = performance.now()
  const t2Edit = await t2.editReturnedCellSegments(composite.page, {
    ...scope, alias: 'QA-D02', contractId,
    segments: [{ in_at: '06:05', out_at: '12:15' }],
    reason: EDIT_REASON, note: 'DERIVED QA controls: composite HR/T-2 typed correction.',
  }, { config, evidence: 'shot', evidenceKey: 'gx-b3-controls-composite-t2-edit' })
  const t2EditStatus = statusOf(t2Edit, 'Composite T-2 returned typed edit')
  report.timingsMs.compositeT2Edit = Math.round(performance.now() - t2Start)
  const edited = await t2.readDailySheetGridCell(composite.page, { ...scope, worker: D02_PERSON_NAME }, { config })
  const clockMatches = edited.segments.length === 1 && ammanClock(edited.segments[0]?.in_at) === '06:05' && ammanClock(edited.segments[0]?.out_at) === '12:15'
  pass(clockMatches === true, 'The composite T-2 typed segment edit did not persist the requested clocks.')
  const resubmitStart = performance.now()
  const t2Resubmit = await t2.resubmit(composite.page, { ...scope, route: 'final' }, { config, evidence: 'shot', evidenceKey: 'gx-b3-controls-composite-t2-resubmit' })
  const t2ResubmitStatus = statusOf(t2Resubmit, 'Composite T-2 resubmission')
  report.timingsMs.compositeT2Resubmit = Math.round(performance.now() - resubmitStart)
  const routed = workflow()
  const lockedAfterRoute = await t2.readDailySheetGridCell(composite.page, { ...scope, worker: D02_PERSON_NAME }, { config })
  const digestAfter = deviceDigest()
  const digestUnchanged = JSON.stringify(digestBefore) === JSON.stringify(digestAfter)
  const cohortAfter = originalCohortClockDigest()
  const cohortAfterUnchanged = JSON.stringify(cohortBefore) === JSON.stringify(cohortAfter)
  pass(routed.state === 'at_station' && routed.station === 'external_client_rep', 'The composite T-2 resubmission did not route onward to the external client.')
  pass(lockedAfterRoute.locked === true, 'The T-2 sheet stayed editable after leaving the HR station.')
  pass(digestUnchanged, 'The D01 device-derived clocks or digest changed during the typed D02 edits.')
  pass(cohortAfterUnchanged, 'The original punch/pair cohort digest or completed July count changed during G-03 controls.')
  if (externalReturnedFixtureCount === 0) {
    report.originalCohortClocks = {
      ...report.originalCohortClocks!,
      afterG03: cohortAfter,
      afterG03Unchanged: cohortAfterUnchanged,
    }
  }
  report.originalCohortClocks = { ...report.originalCohortClocks!, afterG03: cohortAfter, afterG03Unchanged: cohortAfterUnchanged }
  save()
  report.timingsMs.case5Total = Math.round(performance.now() - start)
  record({
    key: 'G-03 / PD-684',
    expected: 'HR without T-2 uses T-16; composite HR+site-supervisor sees the returned callout and can edit/resubmit the typed cell from T-2; the client return routes to HR and T-2 resubmits to client; client view remains read-only; D01 device clocks are unchanged.',
    actual: {
      clientAuth, hrOnlyAuth: hrAuth, hrEditStatus, hrResendStatus, hrOnlyReturnedInboxCount: returnedCount,
      originalTypedSegments: originalTyped.segments.map(({ in_at, out_at, ends_next_day, starts_next_day }) => ({ in_at, out_at, ends_next_day, starts_next_day })),
      returnedC1, returnedC2, clientEditControlsAbsent: true,
      clientPortalReturnedToHrReadOnly: true,
      externalReturnedStationT2Lock: externalReturnedFixtureCount === 0
        ? { verdict: 'UNVERIFIED', class: 'environment-setup', returnedAtExternalFixtureCount: externalReturnedFixtureCount, supplemental: 'fx2/REPORT.md D1 app regression: external-return refusal; 59 targeted T-2/T-16 app cases passed after the fix.' }
        : { verdict: 'AVAILABLE', class: null, returnedAtExternalFixtureCount: externalReturnedFixtureCount },
      compositeAuth, returnedCalloutShot: 'screenshots/gx-b3-controls-composite-returned-callout.png',
      returnedT2Status: strip.status, returnedT2PathHasContent: strip.path.trim().length > 0,
      returnedCell: { recordPresent: unlocked.recordPresent, locked: unlocked.locked },
      t2EditStatus, typedClockMatches: clockMatches, t2ResubmitStatus, routedWorkflow: routed,
      lockedAfterResubmit: lockedAfterRoute.locked, sourceDeviceDigestBefore: digestBefore,
      sourceDeviceDigestAfter: digestAfter, deviceDigestUnchanged: digestUnchanged,
      timingsMs: { hrOnlyT16Edit: report.timingsMs.hrOnlyT16Edit, hrOnlyT16Resubmit: report.timingsMs.hrOnlyT16Resubmit, compositeT2Edit: report.timingsMs.compositeT2Edit, compositeT2Resubmit: report.timingsMs.compositeT2Resubmit, case5Total: report.timingsMs.case5Total },
    },
    verdict: 'PASS', class: null,
  })
  save()
}

async function case6(browser: Awaited<ReturnType<typeof launchBrowser>>): Promise<void> {
  activeCase = 'GX-B2-N01'
  const start = performance.now()
  const client = await openAs(browser, CLIENT_ACTOR, 'external')
  const clientAuth = await auth(client.page, 'external-client')
  const atClient = workflow()
  if (!(atClient.state === 'at_station' && atClient.station === 'external_client_rep')) throw new HarnessError('CONFIGURATION', 'C-1/C-2 completed-state retest requires the derived sheet to be waiting at the client station.')
  const before = clientRow(await c1.readClientSheets(client.page, { date: DATE, department: DEPARTMENT }, { config }))
  pass(Boolean(before.hasApprove), 'The owning client reviewer did not have the final approval action.')
  const approval = await c1.approveSheet(client.page, { date: DATE, department: DEPARTMENT, route: 'final' }, { config, evidence: 'shot', evidenceKey: 'gx-b3-controls-client-final-approval' })
  const approvalStatus = statusOf(approval, 'Owning client final approval')
  const inPlace = await c1.assertCompletedInPlace(client.page, {
    date: DATE, department: DEPARTMENT,
    expectedPageUrl: approval.pageUrlBeforeMutation,
    expectedDocumentTimeOrigin: approval.documentTimeOriginBeforeMutation,
  }, { config, evidence: 'shot', evidenceKey: 'gx-b3-controls-completed-in-place' })
  const c1Row = clientRow(await c1.readClientSheets(client.page, { date: DATE, department: DEPARTMENT }, { config, evidence: 'shot', evidenceKey: 'gx-b3-controls-completed-c1' }))
  const c2Row = clientRow(await c1.readClientSheets(client.page, { month: MONTH, department: DEPARTMENT }, { config, evidence: 'shot', evidenceKey: 'gx-b3-controls-completed-c2' }))
  await c1.assertNoEditControls(client.page, { date: DATE, department: DEPARTMENT }, { config, evidence: 'shot', evidenceKey: 'gx-b3-controls-completed-client-locked' })
  pass(Boolean(c1Row.completed) && Boolean(c2Row.completed), 'C-1 and C-2 did not both show the completed state.')
  pass(!c1Row.pendingAtAnother && !c2Row.pendingAtAnother, 'A completed client sheet still said it was waiting at another station.')
  const composite = await openAs(browser, HR_T2_ACTOR)
  const compositeAuth = await auth(composite.page, 'hr-t2')
  const scope = { date: DATE, site: SITE, department: DEPARTMENT }
  const strip = await t2.readApprovalStrip(composite.page, scope, { config, evidence: 'shot', evidenceKey: 'gx-b3-controls-t2-completed-lock' })
  const cell = await t2.readDailySheetGridCell(composite.page, { ...scope, worker: D02_PERSON_NAME }, { config })
  const immutable = await t2.assertDailySheetImmutable(composite.page, { ...scope, worker: D02_PERSON_NAME }, { config })
  const done = workflow()
  pass(done.state === 'completed', 'The client approval did not leave the July 7 derived sheet completed.')
  pass(cell.recordPresent && cell.locked === true && immutable.status === 409 && immutable.code === 'DailySheetImmutable', 'The completed sheet was not locked in both T-2 read and write checks.')
  report.timingsMs.clientFinalApproval = report.timingsMs.clientFinalApproval ?? Math.round(performance.now() - start)
  report.timingsMs.case6Total = Math.round(performance.now() - start)
  record({
    key: 'GX-B2-N01',
    expected: 'C-1 and C-2 show «مكتمل» without «بانتظار محطة أخرى» on the completed sheet, and T-2 keeps completed data locked.',
    actual: {
      clientAuth, approvalStatus, c1: c1Row, c2: c2Row,
      completedInPlace: { completedVisible: inPlace.completedVisible, approveControlCount: inPlace.approveControlCount, rejectControlCount: inPlace.rejectControlCount, sameDocument: inPlace.sameDocument },
      clientEditControlsAbsent: true, compositeAuth, completedWorkflow: done,
      t2Status: strip.status, completedCalloutPresent: strip.completed.includes('اكتمل اعتماد الكشف'),
      t2Cell: { recordPresent: cell.recordPresent, locked: cell.locked },
      immutableWrite: { status: immutable.status, code: immutable.code },
      timingsMs: { clientFinalApproval: report.timingsMs.clientFinalApproval, case6Total: report.timingsMs.case6Total },
    },
    verdict: 'PASS', class: null,
  })
  save()
}

async function case7(browser: Awaited<ReturnType<typeof launchBrowser>>): Promise<void> {
  activeCase = 'GX-A-N02'
  const start = performance.now()
  const owner = await openAs(browser, OWNER_ACTOR)
  const ownerAuth = await auth(owner.page, 'project-manager')
  const oldBefore = oldRepPreflight()
  if (oldBefore.accountActive !== true || oldBefore.linkOpen !== true || oldBefore.olderThanToday !== true) throw new HarnessError('CONFIGURATION', 'The older synthetic client representative lacks an active pre-existing link.')
  const suffix = Date.now().toString(36)
  const login = 'gx-b3-controls-' + suffix
  privateAuthLogins.push(login)
  const displayName = 'QA GX-B3 Controls ' + suffix
  const email = login + '@qa.example'
  const password = randomBytes(24).toString('base64url') + 'A7!'
  const inviteStart = performance.now()
  const invited = await a18.inviteClientRepresentative(owner.page, {
    client: CLIENT, displayName, email, includeInvitationToken: true,
  }, { config })
  const inviteStatus = statusOf(invited, 'Owning PM client-representative invite')
  if (!invited.userId || !invited.invitationToken || invited.login !== login) throw new HarnessError('CONFIGURATION', 'A-18 did not return the private one-time activation inputs.')
  report.timingsMs.freshInvite = Math.round(performance.now() - inviteStart)
  const publicContext = await openPublic(browser)
  const previousPassword = process.env.SEED_DEFAULT_PASSWORD
  process.env.SEED_DEFAULT_PASSWORD = password
  let activationStatus = 0
  let freshClient: { context: Context; page: ActionPage } | undefined
  try {
    const activationStart = performance.now()
    const activation = await a13.acceptInvitation(publicContext.page, {
      userId: invited.userId, token: invited.invitationToken, password,
    }, { config })
    activationStatus = statusOf(activation, 'A-13 fresh representative activation')
    report.timingsMs.freshActivation = Math.round(performance.now() - activationStart)
    freshClient = await openAs(browser, login, 'external')
  } finally {
    if (previousPassword === undefined) delete process.env.SEED_DEFAULT_PASSWORD
    else process.env.SEED_DEFAULT_PASSWORD = previousPassword
  }
  if (!freshClient) throw new HarnessError('CONFIGURATION', 'The fresh representative could not log in before offboarding.')
  const externalAuth = await auth(freshClient.page, 'external-client')
  const reason = 'QA GX-B3 same-day offboarding retest'
  const before = lifecycle(login, invited.userId, reason)
  pass(before.accountActive === true && before.linkOpen === true && before.activationPresent === true, 'The fresh A-13 activation did not establish an active linked session.')
  const offboardStart = performance.now()
  const offboard = await a18.offboardClientRepresentative(owner.page, { login, reason }, { config })
  const offboardStatus = statusOf(offboard, 'Same-day fresh representative offboard')
  report.timingsMs.freshOffboard = Math.round(performance.now() - offboardStart)
  const after = lifecycle(login, invited.userId, reason)
  const liveSession = await freshClient.page.evaluate(async () => {
    const response = await fetch('/api/auth/me', { credentials: 'include' })
    return { httpStatus: response.status }
  })
  const deniedContext = await createContext(browser, { config, userId: login })
  contexts.push(deniedContext)
  let loginRefused = false
  let refusalKind: string | null = null
  const priorLoginPassword = process.env.SEED_DEFAULT_PASSWORD
  process.env.SEED_DEFAULT_PASSWORD = password
  try {
    await loginAs(deniedContext, login, config, 'external')
  } catch (error) {
    if (error instanceof ProductError && error.kind === 'VISIBLE_ERROR') {
      loginRefused = true
      refusalKind = error.kind
    } else throw error
  } finally {
    if (priorLoginPassword === undefined) delete process.env.SEED_DEFAULT_PASSWORD
    else process.env.SEED_DEFAULT_PASSWORD = priorLoginPassword
  }
  pass(offboardStatus < 500, 'Same-day offboarding returned a server error.')
  pass(after.accountDeactivated === true && after.linkOffboarded === true && after.reasonRecorded === true, 'Account, client link, and reason were not preserved after fresh offboarding.')
  pass(after.inviteAndOffboardSameBusinessDay === true && after.activationAndOffboardSameBusinessDay === true, 'Invite, activation, and offboarding did not share the same Asia/Amman business day.')
  pass(Number(after.ownerAuditCount) === 1 && after.ownerAuditReasonMatches === true, 'The owning project-manager audit entry did not preserve the offboarding reason.')
  pass(Number(after.sessionCount) > 0 && Number(after.revokedSessionCount) === Number(after.sessionCount), 'Offboarding did not revoke every issued session.')
  pass(liveSession.httpStatus === 401 && loginRefused, 'The existing session or a fresh login remained usable after offboarding.')
  const oldReason = 'QA GX-B3 older representative offboarding retest'
  const oldStart = performance.now()
  const oldOffboard = await a18.offboardClientRepresentative(owner.page, { login: 'QA-B2-CLIENT', reason: oldReason }, { config })
  const oldStatus = statusOf(oldOffboard, 'Older representative offboarding')
  report.timingsMs.olderOffboard = Math.round(performance.now() - oldStart)
  const oldAfterRows = readRows(
    "SELECT jsonb_build_object('accountDeactivated',COALESCE(ua.status='deactivated',false)," +
    "'linkOffboarded',COALESCE(el.offboarded_at IS NOT NULL,false),'reasonRecorded',COALESCE(el.offboarded_reason=" + q(oldReason) + ",false)," +
    "'ownerAuditCount',(SELECT count(*)::int FROM audit_event ae WHERE ae.entity_type='user_account' AND ae.entity_id=ua.id AND ae.action='deactivate' AND ae.reason=" + q(oldReason) + " AND ae.actor_id=(SELECT id FROM user_account WHERE login='U-140')))::text " +
    "FROM user_account ua LEFT JOIN external_user_link el ON el.user_account_id=ua.id WHERE ua.login='QA-B2-CLIENT' LIMIT 2",
    'gx-b3-controls-old-rep-readback',
  )
  if (oldAfterRows.length !== 1 || !oldAfterRows[0]?.[0]) throw new HarnessError('DATABASE', 'The older representative offboarding read-back was incomplete.')
  const oldAfter = JSON.parse(oldAfterRows[0][0]) as Record<string, unknown>
  pass(oldStatus < 500 && oldAfter.accountDeactivated === true && oldAfter.linkOffboarded === true && oldAfter.reasonRecorded === true && Number(oldAfter.ownerAuditCount) === 1, 'The older representative did not offboard with an audited reason.')
  const cohortFinal = originalCohortClockDigest()
  const baseline = report.originalCohortClocks?.beforeControls
  const finalMatchesExpected = matchesExpectedCohortClocks(cohortFinal)
  const unchangedSinceStart = baseline !== undefined && JSON.stringify(baseline) === JSON.stringify(cohortFinal)
  report.originalCohortClocks = {
    ...(report.originalCohortClocks ?? { expected: EXPECTED_COHORT_CLOCKS }),
    final: cohortFinal,
    finalMatchesExpected,
  }
  pass(finalMatchesExpected && unchangedSinceStart, 'The final original cohort clock readback differs from QB2’s verified baseline.')
  report.timingsMs.case7Total = Math.round(performance.now() - start)
  record({
    key: 'GX-A-N02',
    expected: 'Owning PM invites and activates a fresh synthetic client representative, offboards it the same business day, preserves audit/reason and revokes sessions; an older representative also offboards.',
    actual: {
      ownerAuth, olderRepPreflight: oldBefore, inviteStatus, activationStatus, freshClientAuth: externalAuth,
      freshOffboardStatus: offboardStatus, freshLifecycle: after, liveSessionAfterOffboard: liveSession,
      freshLoginRefused: loginRefused, freshLoginRefusalKind: refusalKind,
      olderOffboardStatus: oldStatus, olderOffboardReadback: oldAfter,
      originalCohortClockFinal: cohortFinal, originalCohortMatchesBaseline: unchangedSinceStart,
      timingsMs: { freshInvite: report.timingsMs.freshInvite, freshActivation: report.timingsMs.freshActivation, freshOffboard: report.timingsMs.freshOffboard, olderOffboard: report.timingsMs.olderOffboard, case7Total: report.timingsMs.case7Total },
    },
    verdict: 'PASS', class: null,
  })
  save()
}

const browser = await launchBrowser(config)
try {
  if (stage === '5') await case5(browser)
  else if (stage === '6') await case6(browser)
  else await case7(browser)
} catch (error) {
  recordFailure(activeCase || 'World B startup', 'business action and oracle complete', error)
  process.stderr.write('Controls stage ' + stage + ' recorded as NON-PASS (' + failure(error).class + ').\n')
  process.exitCode = 1
} finally {
  await cleanup()
  await browser.close()
  save()
  for (const login of [CLIENT_ACTOR, HR_ONLY_ACTOR, HR_T2_ACTOR, OWNER_ACTOR]) {
    const file = authStatePath(login, config)
    if (existsSync(file)) unlinkSync(file)
  }
  for (const login of privateAuthLogins) {
    const file = authStatePath(login, config)
    if (existsSync(file)) unlinkSync(file)
  }
  process.stdout.write(JSON.stringify({
    stage,
    cases: report.cases.map((item) => ({ key: item.key, verdict: item.verdict, class: item.class })),
    result: path.relative(config.worktree, RESULT_FILE),
  }, null, 2) + '\n')
}
