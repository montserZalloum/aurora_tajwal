import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { authStatePath, loginAs } from '../../../../../../../tools/e2e/auth.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { executePsql } from '../../../../../../../tools/e2e/db.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { c1, t2, t16, type ActionPage } from '../../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b2') throw new HarnessError('CONFIGURATION', 'The G-16/G-03 live journey requires tajwal_qa_gx_b2.')

const CLIENT = 'شركة مناجم الفوسفات الأردنية'
const SITE = 'الفوسفات — الشيدية'
const DEPARTMENT = 'قسم QA مشتق GX-B2'
const DATE = '2026-07-07'
const REPORT = path.join(config.runDir, 'data/scopeux-g16-g03-live.json')
const DEVICE_SERIAL = 'GX-B2-QA-D01-DEVICE'
const DEVICE_BADGE = 'GX-B2-QA-D01'
const REJECTION_REASON = 'الساعات لا تطابق كشف الموقع'
const EDIT_REASON = 'خطأ إدخال — تصحيح'
const CLIENT_ACTOR = 'gx-a-u171a3'
const ACTORS = ['U-121', 'QA-B2-DEPARTMENT-HEAD', 'QA-B2-HR', 'QA-B2-SUPERVISOR', CLIENT_ACTOR, 'QA-B2-HR-SUPERVISOR'] as const

type PrivateWorker = { personId: string; contractId: string; jobNumber: string }
type Station = { code: string; label: string; sequence: number }
type InstanceSnapshot = { dailySheetCount: number; instanceCount: number; state: string | null; currentStation: string | null; completed: boolean }

const result: Record<string, any> = {
  case: 'G-16/G-03 returned DERIVED July dual-access journey',
  database: config.expectedDb,
  fixture: { source: 'DERIVED', site: 'PHOS-SHD', department: 'DERIVED-GX-B2', date: DATE, aliases: ['QA-D01', 'QA-D02'] },
  classification: 'in-progress',
  privacy: { rawPersonIds: false, jobNumbers: false, draftIds: false, nationalIds: false, rawClientRows: false, rawReturnedKeys: false },
  steps: {},
  startedAt: new Date().toISOString(),
}
const contexts: Array<{ user: string; context: Awaited<ReturnType<typeof createContext>> }> = []
let activeStep = 'startup'
let privateD01: PrivateWorker | null = null
let privateD02: PrivateWorker | null = null
let privateStations: Station[] = []
let privateAttendanceReason = ''
let privateRejectionReason = ''

function quote(value: string): string { return `'${value.replaceAll("'", "''")}'` }
function readRows(sql: string, applicationName: string): string[][] {
  const output = executePsql(config, `BEGIN READ ONLY;\n${sql.trim().replace(/;\s*$/, '')};\nROLLBACK;`, { applicationName })
  return output.split(/\r?\n/).filter(Boolean).map((line) => line.split('\t'))
}
function singleValue(sql: string, applicationName: string): string {
  const rows = readRows(sql, applicationName)
  if (rows.length !== 1 || rows[0]?.length !== 1 || !rows[0]?.[0]) throw new HarnessError('DATABASE', `Read-only lookup ${applicationName} did not return one value.`)
  return rows[0][0]
}
function save(): void {
  mkdirSync(path.dirname(REPORT), { recursive: true, mode: 0o700 })
  writeFileSync(REPORT, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
}
function failure(error: unknown): Record<string, unknown> {
  if (error instanceof ProductError) {
    const payload = error.payload && typeof error.payload === 'object' ? error.payload as Record<string, unknown> : {}
    const nested = payload.error && typeof payload.error === 'object' ? payload.error as Record<string, unknown> : {}
    const code = typeof payload.code === 'string' ? payload.code : typeof nested.code === 'string' ? nested.code : null
    return { classification: 'product', kind: error.kind, status: error.status ?? null, code }
  }
  if (error instanceof HarnessError) return { classification: 'harness', kind: error.kind, status: null }
  return { classification: 'uncertain', kind: error instanceof Error ? error.name : 'unknown', status: null }
}
function requireStatus(value: unknown, step: string): number {
  const status = value && typeof value === 'object' && typeof (value as { status?: unknown }).status === 'number'
    ? (value as { status: number }).status : 0
  if (status < 200 || status >= 300) throw new ProductError('API_NON_2XX', `${step} did not succeed.`, { status })
  return status
}
function person(alias: 'QA-D01' | 'QA-D02'): PrivateWorker {
  const displayName = `موظف اختبار ${alias}`
  const rows = readRows(`
    SELECT p.id, COALESCE(p.master_job_number,''), ec.id
    FROM person p
    JOIN employment_contract ec ON ec.person_id=p.id
    WHERE p.name_ar=${quote(displayName)}
      AND p.created_by=(SELECT id FROM user_account WHERE login='QA-B2-HR')
      AND ec.department_id=(SELECT id FROM department WHERE name_ar=${quote(DEPARTMENT)} LIMIT 1)
      AND ec.effective_from<=DATE '${DATE}' AND (ec.effective_to IS NULL OR ec.effective_to>=DATE '${DATE}')
    ORDER BY ec.created_at LIMIT 2`, `scopeux-${alias.toLowerCase()}-identity-lookup`)
  if (rows.length !== 1 || !rows[0]?.[0] || !rows[0]?.[1] || !rows[0]?.[2]) throw new HarnessError('DATABASE', `The private ${alias} business-key lookup did not resolve exactly one contract.`)
  return { personId: rows[0][0], jobNumber: rows[0][1], contractId: rows[0][2] }
}
function deviceClockSnapshot(worker: PrivateWorker): Record<string, unknown> {
  const rows = readRows(`
    SELECT
      (SELECT count(*) FROM punch_event WHERE device_serial=${quote(DEVICE_SERIAL)} AND raw_badge=${quote(DEVICE_BADGE)} AND entry_date_provisional=DATE '${DATE}'),
      COALESCE((SELECT md5(string_agg(id||':'||punched_at::text,'|' ORDER BY id)) FROM punch_event WHERE device_serial=${quote(DEVICE_SERIAL)} AND raw_badge=${quote(DEVICE_BADGE)} AND entry_date_provisional=DATE '${DATE}'),''),
      (SELECT count(*) FROM punch_pair WHERE person_id=${quote(worker.personId)} AND entry_date=DATE '${DATE}'),
      COALESCE((SELECT md5(string_agg(id||':'||in_at::text||':'||out_at::text||':'||duration_seconds::text,'|' ORDER BY id)) FROM punch_pair WHERE person_id=${quote(worker.personId)} AND entry_date=DATE '${DATE}'),''),
      (SELECT count(*) FROM attendance_record WHERE person_id=${quote(worker.personId)} AND entry_date=DATE '${DATE}' AND source_flag='آلي' AND NOT voided_by_reattribution)
  `, 'scopeux-g16-d01-private-device-clock-digest')[0]
  if (!rows || rows.length !== 5 || Number(rows[0]) !== 2 || Number(rows[2]) !== 1 || Number(rows[4]) !== 1 || !rows[1] || !rows[3]) {
    throw new HarnessError('DATABASE', 'D01 no longer has the one source-backed device pair and two raw events expected by the DERIVED fixture.')
  }
  return { rawEventCount: Number(rows[0]), rawEventClockDigest: rows[1], pairCount: Number(rows[2]), pairClockDigest: rows[3], automaticAttendanceRows: Number(rows[4]) }
}
function activeStations(): Station[] {
  const rows = readRows(`
    WITH active_chain AS (
      SELECT ac.id FROM approval_chain ac
      WHERE ac.scope_kind='client' AND ac.scope_ref=(SELECT id FROM client WHERE name_ar=${quote(CLIENT)} LIMIT 1)
        AND ac.valid_from<=DATE '${DATE}' AND (ac.valid_to IS NULL OR ac.valid_to>=DATE '${DATE}')
      ORDER BY ac.valid_from DESC, ac.created_at DESC LIMIT 1
    )
    SELECT r.code, r.name_ar, st.sequence
    FROM active_chain ac JOIN approval_station st ON st.chain_id=ac.id JOIN role r ON r.id=st.role_id
    ORDER BY st.sequence`, 'scopeux-g16-active-client-chain-readonly')
  const stations = rows.map(([code, label, sequence]) => ({ code: code!, label: label!, sequence: Number(sequence) }))
  if (stations.map((station) => station.code).join(',') !== 'site_supervisor,department_head,hr,external_client_rep') {
    throw new HarnessError('CONFIGURATION', 'The active July derived-client approval chain is not the expected four-station route.')
  }
  return stations
}
function currentInstance(): InstanceSnapshot {
  const row = readRows(`
    SELECT
      (SELECT count(*)::text FROM daily_sheet ds WHERE ds.department_id=(SELECT id FROM department WHERE name_ar=${quote(DEPARTMENT)} LIMIT 1) AND ds.sheet_date=DATE '${DATE}'),
      (SELECT count(*)::text FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id WHERE ds.department_id=(SELECT id FROM department WHERE name_ar=${quote(DEPARTMENT)} LIMIT 1) AND ds.sheet_date=DATE '${DATE}'),
      COALESCE((SELECT ai.state FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id WHERE ds.department_id=(SELECT id FROM department WHERE name_ar=${quote(DEPARTMENT)} LIMIT 1) AND ds.sheet_date=DATE '${DATE}' ORDER BY ai.cycle DESC LIMIT 1),''),
      COALESCE((SELECT r.code FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id LEFT JOIN approval_station st ON st.id=ai.current_station_id LEFT JOIN role r ON r.id=st.role_id WHERE ds.department_id=(SELECT id FROM department WHERE name_ar=${quote(DEPARTMENT)} LIMIT 1) AND ds.sheet_date=DATE '${DATE}' ORDER BY ai.cycle DESC LIMIT 1),''),
      COALESCE((SELECT (ai.completed_at IS NOT NULL)::text FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id WHERE ds.department_id=(SELECT id FROM department WHERE name_ar=${quote(DEPARTMENT)} LIMIT 1) AND ds.sheet_date=DATE '${DATE}' ORDER BY ai.cycle DESC LIMIT 1),'false')
  `, 'scopeux-g16-approval-state-readonly')[0]
  if (!row || row.length !== 5) throw new HarnessError('DATABASE', 'The G-16 daily-sheet state readback was incomplete.')
  return { dailySheetCount: Number(row[0]), instanceCount: Number(row[1]), state: row[2] || null, currentStation: row[3] || null, completed: row[4] === 'true' }
}
function findStation(code: string): Station {
  const station = privateStations.find((item) => item.code === code)
  if (!station) throw new HarnessError('CONFIGURATION', `The verified four-station route has no ${code} station.`)
  return station
}
async function openAs(user: typeof ACTORS[number], realm: 'staff' | 'external' = 'staff') {
  const context = await createContext(browser, { config, userId: user })
  contexts.push({ user, context })
  return loginAs(context, user, config, realm)
}
async function authWitness(page: ActionPage, kind: 'head' | 'composite') {
  const org = JSON.parse(readFileSync(path.join(config.runDir, 'data/scopeux-qa-org.json'), 'utf8')) as { departmentId: string; legalEntityId: string }
  return page.evaluate(async ({ departmentId, legalEntityId, kind }) => {
    const response = await fetch('/api/auth/me', { credentials: 'include' })
    const body = await response.json().catch(() => ({})) as { roles?: unknown; permissions?: unknown; scopes?: Array<{ kind?: string; ref?: string }> }
    const roles = Array.isArray(body.roles) ? body.roles.filter((value): value is string => typeof value === 'string') : []
    const permissions = new Set(Array.isArray(body.permissions) ? body.permissions.filter((value): value is string => typeof value === 'string') : [])
    const scopes = Array.isArray(body.scopes) ? body.scopes : []
    return {
      httpStatus: response.status,
      expectedRolePresent: roles.includes(kind === 'head' ? 'department_head' : 'hr') && (kind === 'head' || roles.includes('site_supervisor')),
      siteSupervisorRolePresent: roles.includes('site_supervisor'),
      t2Manage: permissions.has('attendance.attendance_record.manage'),
      t6Manage: permissions.has('attendance.punch.manage'),
      exactDepartmentScope: scopes.some((scope) => scope.kind === 'department' && scope.ref === departmentId),
      exactEntityScope: scopes.some((scope) => scope.kind === 'legal_entity' && scope.ref === legalEntityId),
    }
  }, { departmentId: org.departmentId, legalEntityId: org.legalEntityId, kind })
}

const browser = await launchBrowser(config)
try {
  activeStep = 'private-fixture-readback'
  privateD01 = person('QA-D01')
  privateD02 = person('QA-D02')
  privateStations = activeStations()
  const head = findStation('department_head')
  const hrStation = findStation('hr')
  const clientStation = findStation('external_client_rep')
  const reasons = readRows(`
    SELECT name_ar FROM reason_code
     WHERE legal_entity_id=(SELECT legal_entity_id FROM department WHERE name_ar=${quote(DEPARTMENT)} LIMIT 1)
       AND retired_at IS NULL AND ((domain='workflow' AND name_ar=${quote(REJECTION_REASON)}) OR (domain='attendance_correction' AND name_ar=${quote(EDIT_REASON)}))
     ORDER BY domain, name_ar`, 'scopeux-g16-reason-label-readonly').map((row) => row[0])
  if (!reasons.includes(REJECTION_REASON) || !reasons.includes(EDIT_REASON)) throw new HarnessError('CONFIGURATION', 'One required active workflow/attendance reason label is unavailable.')
  privateRejectionReason = REJECTION_REASON
  privateAttendanceReason = EDIT_REASON
  const deviceBefore = deviceClockSnapshot(privateD01)
  result.source = { sourceClockPairSeconds: 22_560, julyDay: DATE, activeRouteCodes: privateStations.map((station) => station.code), d01RawEventCount: deviceBefore.rawEventCount, d01RawEventClockDigest: deviceBefore.rawEventClockDigest, d01PairCount: deviceBefore.pairCount, d01PairClockDigest: deviceBefore.pairClockDigest }
  result.steps.preflight = { pass: true, d01DeviceRowPresent: true, d02TypedFixturePresent: true, routeIsFourStation: true, activeReasonsPresent: true }
  save()
  process.stdout.write('G-16/G-03 preflight PASS: source-backed D01 device pair and D02 typed row are present; starting the July 7 sheet transition.\n')

  const scope = { date: DATE, site: SITE, department: DEPARTMENT, client: CLIENT }
  const preparer = await openAs('U-121')
  activeStep = 't2-row-and-readiness'
  const sheetRows = await t2.readDailySheet(preparer, { date: DATE, site: SITE, department: DEPARTMENT }, { config })
  const d01Visible = sheetRows.rows.some((row) => Object.values(row).some((value) => value.includes('QA-D01')))
  const d02Visible = sheetRows.rows.some((row) => Object.values(row).some((value) => value.includes('QA-D02')))
  if (!d01Visible || !d02Visible) throw new HarnessError('SELECTOR_NOT_FOUND', 'The derived T-2 sheet did not render both expected QA aliases.')
  const readiness = await t2.readDailySheetReadiness(preparer, { date: DATE, site: SITE, department: DEPARTMENT }, { config })
  const safeBlockerSummary = (blockers: typeof readiness.blockers) => blockers.map((blocker) => ({
    kind: blocker.kind,
    alias: blocker.employee.display_name.includes('QA-D01') ? 'QA-D01' : blocker.employee.display_name.includes('QA-D02') ? 'QA-D02' : 'unmapped-derived-worker',
    day: blocker.day,
  }))
  result.steps.readiness = { expected: 'ready with both derived workers visible', actual: { ready: readiness.ready, visibleWorkerRows: sheetRows.rows.length, blockers: safeBlockerSummary(readiness.blockers), panelBlockerCount: readiness.panelBlockerCount }, verdict: readiness.ready && readiness.blockers.length === 0 ? 'PASS' : 'BLOCKED' }
  save()
  if (!readiness.ready || readiness.blockers.length > 0) {
    const outOfRosterBlockers = safeBlockerSummary(readiness.blockers).filter((blocker) => blocker.kind === 'out_of_roster_not_accepted')
    const permittedFixtureAliases = new Set(['QA-D01', 'QA-D02'])
    if (outOfRosterBlockers.length === readiness.blockers.length && outOfRosterBlockers.length > 0
      && outOfRosterBlockers.every((blocker) => permittedFixtureAliases.has(blocker.alias))) {
      activeStep = 'derived-out-of-roster-business-acceptance'
      const supervisorPage = await openAs('QA-B2-SUPERVISOR')
      const accepted = []
      for (const blocker of outOfRosterBlockers) {
        const worker = blocker.alias === 'QA-D01' ? privateD01 : privateD02
        if (!worker) throw new HarnessError('DATABASE', 'The safe QA fixture alias did not resolve to its private business worker.')
        const acceptance = await t2.acceptOutOfRosterViaDailySheet(supervisorPage, {
          alias: blocker.alias, date: DATE, siteName: SITE, departmentName: DEPARTMENT, contractId: worker.contractId,
        }, { config })
        const status = requireStatus(acceptance, `T-2 out-of-roster acceptance for ${blocker.alias}`)
        accepted.push({ alias: blocker.alias, httpStatus: status, acceptedVisible: acceptance.acceptedVisible })
      }
      const refreshedReadiness = await t2.readDailySheetReadiness(preparer, { date: DATE, site: SITE, department: DEPARTMENT }, { config })
      result.steps.outOfRosterAcceptance = { actor: 'QA-B2-SUPERVISOR', accepted, refreshedBlockers: safeBlockerSummary(refreshedReadiness.blockers), readinessReady: refreshedReadiness.ready }
      result.steps.readiness = { expected: 'ready with both derived workers visible after owning product acceptance', actual: { ready: refreshedReadiness.ready, visibleWorkerRows: sheetRows.rows.length, blockers: safeBlockerSummary(refreshedReadiness.blockers), panelBlockerCount: refreshedReadiness.panelBlockerCount }, verdict: refreshedReadiness.ready && refreshedReadiness.blockers.length === 0 ? 'PASS' : 'BLOCKED' }
      save()
      if (refreshedReadiness.ready && refreshedReadiness.blockers.length === 0) {
        process.stdout.write(`G-16 readiness prerequisite: accepted ${accepted.map((item) => item.alias).join(', ')} through T-2; readiness is now clear.\n`)
      } else {
        result.classification = 'environment/setup'
        result.result = 'blocked-before-sign'
        result.blocker = 'T-2 readiness remained blocked after the owning product acceptance action; clocks and workbook inputs were not changed.'
        throw new HarnessError('CONFIGURATION', 'The live T-2 readiness oracle remained blocked after fixture acceptance.')
      }
    } else {
      result.classification = 'environment/setup'
      result.result = 'blocked-before-sign'
      result.blocker = 'Actual T-2 readiness blocked sign for an unrecognized or non-acceptance condition; no attendance or clock value was fabricated to clear it.'
      throw new HarnessError('CONFIGURATION', 'The live T-2 readiness oracle is not ready for the derived July 7 sheet.')
    }
  }

  let state = currentInstance()
  if (state.instanceCount === 0) {
    activeStep = 't2-sign-send'
    const signed = await t2.signAndSend(preparer, { date: DATE, site: SITE, department: DEPARTMENT, route: [head.label] }, { config })
    const status = requireStatus(signed, 'T-2 sign/send')
    state = currentInstance()
    result.steps.signSend = { expected: 'approval begins at department_head', httpStatus: status, actual: { state: state.state, currentStation: state.currentStation }, verdict: state.currentStation === 'department_head' ? 'PASS' : 'FAIL' }
    save()
    process.stdout.write(`G-16 first sheet transition: T-2 sign/send HTTP ${status}; state=${state.state ?? 'none'} station=${state.currentStation ?? 'none'}.\n`)
  } else result.steps.signSend = { expected: 'one active sheet at department_head', actual: { state: state.state, currentStation: state.currentStation }, disposition: 'reused-existing-live-state' }
  if (state.currentStation !== 'department_head') throw new ProductError('UI_FEEDBACK_MISMATCH', 'The July 7 sheet did not arrive at the required department-head station.', { status: 200, payload: { state: state.state, currentStation: state.currentStation } })

  activeStep = 'department-head-approval'
  const headPage = await openAs('QA-B2-DEPARTMENT-HEAD')
  const headAuth = await authWitness(headPage, 'head')
  if (!headAuth.expectedRolePresent || !headAuth.exactDepartmentScope || headAuth.exactEntityScope || !headAuth.t2Manage) {
    throw new HarnessError('CONFIGURATION', 'The seeded department-head account does not match its department-only role/scope expectation.')
  }
  const headApproval = await t16.approve(headPage, { ...scope, route: [hrStation.label] }, { config })
  const headStatus = requireStatus(headApproval, 'Department-head T-16 approval')
  state = currentInstance()
  result.steps.departmentHead = { auth: headAuth, httpStatus: headStatus, expectedNextStation: 'hr', actualNextStation: state.currentStation, verdict: state.currentStation === 'hr' ? 'PASS' : 'FAIL' }
  save()
  if (state.currentStation !== 'hr') throw new ProductError('UI_FEEDBACK_MISMATCH', 'Department-head approval did not move the sheet to HR.', { status: 200, payload: { currentStation: state.currentStation } })

  activeStep = 'hr-composite-approval'
  const hrPage = await openAs('QA-B2-HR-SUPERVISOR')
  const hrAuth = await authWitness(hrPage, 'composite')
  if (!hrAuth.expectedRolePresent || !hrAuth.siteSupervisorRolePresent || !hrAuth.t2Manage || !hrAuth.t6Manage || !hrAuth.exactDepartmentScope || !hrAuth.exactEntityScope) {
    throw new HarnessError('CONFIGURATION', 'The HR/site-supervisor composite does not match the approved entity-plus-department role/scope expectation.')
  }
  const hrApproval = await t16.approve(hrPage, { ...scope, route: [clientStation.label] }, { config })
  const hrStatus = requireStatus(hrApproval, 'Composite HR T-16 approval')
  state = currentInstance()
  result.steps.hrForward = { auth: hrAuth, httpStatus: hrStatus, expectedNextStation: 'external_client_rep', actualNextStation: state.currentStation, verdict: state.currentStation === 'external_client_rep' ? 'PASS' : 'FAIL' }
  save()
  if (state.currentStation !== 'external_client_rep') throw new ProductError('UI_FEEDBACK_MISMATCH', 'The composite HR approval did not move the sheet to the client-representative station.', { status: 200, payload: { currentStation: state.currentStation } })

  activeStep = 'client-review-and-return'
  const invitedPassword = process.env.INVITED_USER_PASSWORD ?? ''
  if (invitedPassword.length < 12) throw new HarnessError('CONFIGURATION', 'The private invited-client password was not available for the client return control.')
  const priorPassword = process.env.SEED_DEFAULT_PASSWORD
  process.env.SEED_DEFAULT_PASSWORD = invitedPassword
  let clientPage: ActionPage
  try { clientPage = await openAs(CLIENT_ACTOR, 'external') }
  finally { if (priorPassword === undefined) delete process.env.SEED_DEFAULT_PASSWORD; else process.env.SEED_DEFAULT_PASSWORD = priorPassword }
  const pending = await c1.readClientSheets(clientPage, { date: DATE, department: DEPARTMENT }, { config })
  const dateLabel = DATE.split('-').reverse().join('/')
  const pendingRows = pending.rows.filter((row) => row.text.includes(dateLabel))
  if (pendingRows.length !== 1 || !pendingRows[0]?.hasReject) throw new HarnessError('SELECTOR_NOT_FOUND', 'The selected client did not have one pending July 7 sheet with its reject action.')
  const rejection = await c1.rejectSheet(clientPage, { date: DATE, department: DEPARTMENT, reason: { label: privateRejectionReason }, note: 'DERIVED QA control: client return to HR for returned-segment validation.' }, { config })
  const rejectionStatus = requireStatus(rejection.response, 'C-1 rejection/return')
  state = currentInstance()
  result.steps.clientReturn = { pendingSheetCount: pending.count, matchingDateRows: pendingRows.length, rejectionReasonSelected: true, returnsToHr: rejection.returnsTo.includes(hrStation.label), httpStatus: rejectionStatus, expectedState: 'returned', expectedHolder: 'hr', actual: { state: state.state, currentStation: state.currentStation }, verdict: state.state === 'returned' && state.currentStation === 'hr' && rejection.returnsTo.includes(hrStation.label) ? 'PASS' : 'FAIL' }
  save()
  process.stdout.write(`G-16 client return transition: C-1 reject HTTP ${rejectionStatus}; state=${state.state ?? 'none'} station=${state.currentStation ?? 'none'}.\n`)
  if (state.state !== 'returned' || state.currentStation !== 'hr' || !rejection.returnsTo.includes(hrStation.label)) {
    throw new ProductError('UI_FEEDBACK_MISMATCH', 'Client rejection did not return the sheet to the intended HR holder.', { status: rejectionStatus, payload: { state: state.state, currentStation: state.currentStation } })
  }

  activeStep = 'returned-inbox-and-guidance'
  const returned = await t16.readInbox(hrPage, { client: CLIENT, site: SITE, department: DEPARTMENT, from: DATE, to: DATE }, { config })
  const returnedRows = returned.returned.filter((row) => Object.values(row).some((value) => value.includes(dateLabel)))
  if (returnedRows.length !== 1) throw new HarnessError('SELECTOR_NOT_FOUND', 'The intended HR holder did not see exactly one returned July 7 sheet in T-16.')
  const hrOnlyPage = await openAs('QA-B2-HR')
  const hrGuidance = await t16.inspectDeviceGuidance(hrOnlyPage, { ...scope, worker: 'QA-D01', expectedPersonId: privateD01.personId, followLink: true }, { config })
  result.steps.deviceGuidanceWithoutT6 = { returnedInboxCount: returned.returnedCount, matchingReturnedSheetCount: returnedRows.length, guidanceVisible: hrGuidance.guidanceVisible, linkVisible: hrGuidance.linkVisible, followed: hrGuidance.followed, linkedPersonMatchesExpected: hrGuidance.linkedPersonMatchesExpected, verdict: hrGuidance.guidanceVisible && !hrGuidance.linkVisible && !hrGuidance.followed ? 'PASS' : 'FAIL' }
  if (!hrGuidance.guidanceVisible || hrGuidance.linkVisible || hrGuidance.followed) throw new ProductError('UI_FEEDBACK_MISMATCH', 'The HR-only device guidance state did not hide the T-6 deep link.')

  activeStep = 'device-guidance-with-t6-and-typed-editor'
  const compositeGuidance = await t16.inspectDeviceGuidance(hrPage, { ...scope, worker: 'QA-D01', expectedPersonId: privateD01.personId, followLink: true }, { config })
  result.steps.deviceGuidanceWithT6 = {
    guidanceVisible: compositeGuidance.guidanceVisible, linkVisible: compositeGuidance.linkVisible, followed: compositeGuidance.followed,
    selectedPersonMatchesExpected: compositeGuidance.selectedPersonMatchesExpected,
    selectedDateMatchesLink: compositeGuidance.selectedDateMatchesLink,
    verdict: compositeGuidance.guidanceVisible && compositeGuidance.linkVisible && compositeGuidance.followed && compositeGuidance.selectedPersonMatchesExpected && compositeGuidance.selectedDateMatchesLink ? 'PASS' : 'FAIL',
  }
  if (!compositeGuidance.guidanceVisible || !compositeGuidance.linkVisible || !compositeGuidance.followed || !compositeGuidance.selectedPersonMatchesExpected || !compositeGuidance.selectedDateMatchesLink) {
    throw new ProductError('UI_FEEDBACK_MISMATCH', 'The composite T-6 link did not preselect the expected QA-D01 person and day.')
  }
  const typedBefore = await t16.readReturnedSegments(hrPage, { ...scope, worker: 'QA-D02' }, { config })
  const typedBeforeSafe = typedBefore.segments.map(({ in_at, out_at, ends_next_day, starts_next_day }) => ({ in_at, out_at, ends_next_day, starts_next_day }))
  const typedEditorOpened = typedBeforeSafe.length === 1
    && typedBeforeSafe[0]?.in_at === '06:02' && typedBeforeSafe[0]?.out_at === '12:18'
  result.steps.typedReturnedEditor = { expectedOrigin: 'supervisor_typed', editorOpened: true, initialSegments: typedBeforeSafe, sourcePairMatches: typedEditorOpened, verdict: typedEditorOpened ? 'PASS' : 'FAIL' }
  if (!typedEditorOpened) throw new ProductError('UI_FEEDBACK_MISMATCH', 'T-16 did not open the expected one-segment typed QA-D02 returned editor.')
  save()

  activeStep = 'g03-t2-returned-typed-edit'
  const t2Edit = await t2.editReturnedCellSegments(hrPage, {
    date: DATE, site: SITE, department: DEPARTMENT, alias: 'QA-D02',
    segments: [{ in_at: '06:03', out_at: '12:18' }], reason: privateAttendanceReason,
    note: 'DERIVED QA control: T-2 returned typed-segment edit.', contractId: privateD02.contractId,
  }, { config })
  const t2Status = requireStatus(t2Edit, 'Returned typed T-2 segment edit')
  const t2Readback = await t2.readDailySheetGridCell(hrPage, { date: DATE, site: SITE, department: DEPARTMENT, worker: 'QA-D02' }, { config })
  const t2Segment = t2Readback.segments[0]
  const t2ReadbackMatches = t2Status >= 200 && t2Readback.recordPresent && t2Readback.segmentCount === 1 && t2Segment?.in_at === '06:03' && t2Segment?.out_at === '12:18'
  result.steps.g03T2Edit = { httpStatus: t2Status, expectedSegments: [{ in_at: '06:03', out_at: '12:18' }], actual: { recordPresent: t2Readback.recordPresent, segmentCount: t2Readback.segmentCount, segments: t2Readback.segments }, verdict: t2ReadbackMatches ? 'PASS' : 'FAIL' }
  save()
  if (!t2ReadbackMatches) throw new ProductError('UI_FEEDBACK_MISMATCH', 'The T-2 returned typed-cell edit did not render the complete expected segment set.')

  activeStep = 'g03-t16-returned-typed-edit'
  const t16Before = await t16.readReturnedSegments(hrPage, { ...scope, worker: 'QA-D02' }, { config })
  const t16Edit = await t16.editReturnedSegments(hrPage, {
    ...scope, worker: 'QA-D02', segments: [{ in_at: '06:03', out_at: '12:17' }], reason: privateAttendanceReason,
    note: 'DERIVED QA control: T-16 returned typed-segment edit after T-2.',
  }, { config })
  const t16Status = requireStatus(t16Edit, 'Returned typed T-16 segment edit')
  const t16Readback = await t16.readReturnedSegments(hrPage, { ...scope, worker: 'QA-D02' }, { config })
  const t16Segments = t16Readback.segments.map(({ in_at, out_at, ends_next_day, starts_next_day }) => ({ in_at, out_at, ends_next_day, starts_next_day }))
  const t16ReadbackMatches = t16Status >= 200 && t16Segments.length === 1 && t16Segments[0]?.in_at === '06:03' && t16Segments[0]?.out_at === '12:17'
  result.steps.g03T16Edit = { httpStatus: t16Status, preEditSegments: t16Before.segments.map(({ in_at, out_at }) => ({ in_at, out_at })), expectedSegments: [{ in_at: '06:03', out_at: '12:17' }], actualSegments: t16Segments, verdict: t16ReadbackMatches ? 'PASS' : 'FAIL' }
  save()
  if (!t16ReadbackMatches) throw new ProductError('UI_FEEDBACK_MISMATCH', 'The T-16 returned typed editor did not render the expected second complete segment set.')

  activeStep = 'g03-resubmit-and-device-clock-integrity'
  const resubmitted = await t16.resubmit(hrPage, { ...scope, route: [clientStation.label] }, { config })
  const resubmitStatus = requireStatus(resubmitted, 'HR-holder T-16 resubmit')
  state = currentInstance()
  const deviceAfter = deviceClockSnapshot(privateD01)
  const deviceUnchanged = deviceBefore.rawEventClockDigest === deviceAfter.rawEventClockDigest
    && deviceBefore.pairClockDigest === deviceAfter.pairClockDigest
    && deviceBefore.rawEventCount === deviceAfter.rawEventCount
    && deviceBefore.pairCount === deviceAfter.pairCount
  result.steps.g03Resubmit = { httpStatus: resubmitStatus, actualWorkflow: { state: state.state, currentStation: state.currentStation }, deviceBaseline: { unchanged: deviceUnchanged, rawEventCount: deviceAfter.rawEventCount, rawEventClockDigest: deviceAfter.rawEventClockDigest, pairCount: deviceAfter.pairCount, pairClockDigest: deviceAfter.pairClockDigest }, verdict: state.currentStation === 'external_client_rep' && deviceUnchanged ? 'PASS' : 'FAIL' }
  result.classification = 'none'
  result.result = state.currentStation === 'external_client_rep' && deviceUnchanged ? 'PASS' : 'FAIL'
  result.finishedAt = new Date().toISOString()
  save()
  process.stdout.write(`G-03 complete: T-2 edit HTTP ${t2Status}, T-16 edit HTTP ${t16Status}, resubmit HTTP ${resubmitStatus}; D01 device clock digests ${deviceUnchanged ? 'unchanged' : 'changed'}.\n`)
} catch (error) {
  const details = failure(error)
  result.failedAtStep = activeStep
  result.failure = details
  if (result.classification === 'in-progress') result.classification = details.classification
  if (result.result === undefined || result.result === 'not-run') result.result = 'BLOCKED'
  result.finishedAt = new Date().toISOString()
  save()
  process.stderr.write(`G-16/G-03 stopped at ${activeStep}: ${String(details.classification)}:${String(details.kind)}${details.status ? ` HTTP ${details.status}` : ''}.\n`)
  throw error
} finally {
  for (const item of contexts.reverse()) {
    await closeContext(item.context).catch(() => undefined)
    try { unlinkSync(authStatePath(item.user, config)) } catch { /* no auth state was written */ }
  }
  await browser.close()
}
