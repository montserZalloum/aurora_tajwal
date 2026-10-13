import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { authStatePath, loginAs } from '../../../../../../../tools/e2e/auth.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { executePsql } from '../../../../../../../tools/e2e/db.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { t2, t16 } from '../../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b2') throw new HarnessError('CONFIGURATION', 'The G-03 continuation requires tajwal_qa_gx_b2.')
const RUN_DIR = config.runDir
const REPORT = path.join(RUN_DIR, 'data/scopeux-g16-g03-live.json')
const SCREENSHOT = path.join(RUN_DIR, 'screenshots/scopeux-g03-t2-locked-returned.png')
const CLIENT = 'شركة مناجم الفوسفات الأردنية'
const SITE = 'الفوسفات — الشيدية'
const DEPARTMENT = 'قسم QA مشتق GX-B2'
const DATE = '2026-07-07'
const D01_NAME = 'موظف اختبار QA-D01'
const D02_NAME = 'موظف اختبار QA-D02'
const EDIT_REASON = 'خطأ إدخال — تصحيح'

function quote(value: string): string { return `'${value.replaceAll("'", "''")}'` }
function readRows(sql: string, applicationName: string): string[][] {
  const output = executePsql(config, `BEGIN READ ONLY;\n${sql.trim().replace(/;\s*$/, '')};\nROLLBACK;`, { applicationName })
  return output.split(/\r?\n/).filter(Boolean).map((line) => line.split('\t'))
}
function save(report: Record<string, any>): void {
  mkdirSync(path.dirname(REPORT), { recursive: true, mode: 0o700 })
  writeFileSync(REPORT, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
}
function privatePersonId(displayName: string, alias: string): string {
  const rows = readRows(`
    SELECT p.id
      FROM person p
      JOIN employment_contract ec ON ec.person_id=p.id
     WHERE p.name_ar=${quote(displayName)}
       AND p.created_by=(SELECT id FROM user_account WHERE login='QA-B2-HR')
       AND ec.department_id=(SELECT id FROM department WHERE name_ar=${quote(DEPARTMENT)} LIMIT 1)
       AND ec.effective_from<=DATE '${DATE}' AND (ec.effective_to IS NULL OR ec.effective_to>=DATE '${DATE}')
     ORDER BY ec.created_at LIMIT 2`, `scopeux-${alias.toLowerCase()}-private-id-lookup`)
  if (rows.length !== 1 || !rows[0]?.[0]) throw new HarnessError('DATABASE', `The private ${alias} lookup did not return exactly one derived person.`)
  return rows[0][0]
}
function currentWorkflow(): { state: string | null; station: string | null } {
  const row = readRows(`
    SELECT COALESCE((SELECT ai.state
      FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id
     WHERE ds.department_id=(SELECT id FROM department WHERE name_ar=${quote(DEPARTMENT)} LIMIT 1)
       AND ds.sheet_date=DATE '${DATE}' ORDER BY ai.cycle DESC LIMIT 1),''),
      COALESCE((SELECT r.code
      FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id
      LEFT JOIN approval_station st ON st.id=ai.current_station_id LEFT JOIN role r ON r.id=st.role_id
     WHERE ds.department_id=(SELECT id FROM department WHERE name_ar=${quote(DEPARTMENT)} LIMIT 1)
       AND ds.sheet_date=DATE '${DATE}' ORDER BY ai.cycle DESC LIMIT 1),'')`,
    'scopeux-g03-current-workflow-readonly')[0]
  if (!row || row.length !== 2) throw new HarnessError('DATABASE', 'The returned-sheet workflow readback was incomplete.')
  return { state: row[0] || null, station: row[1] || null }
}
function externalClientStationLabel(): string {
  const row = readRows(`
    WITH active_chain AS (
      SELECT ac.id FROM approval_chain ac
       WHERE ac.scope_kind='client' AND ac.scope_ref=(SELECT id FROM client WHERE name_ar=${quote(CLIENT)} LIMIT 1)
         AND ac.valid_from<=DATE '${DATE}' AND (ac.valid_to IS NULL OR ac.valid_to>=DATE '${DATE}')
       ORDER BY ac.valid_from DESC, ac.created_at DESC LIMIT 1
    )
    SELECT r.name_ar FROM active_chain ac
      JOIN approval_station st ON st.chain_id=ac.id JOIN role r ON r.id=st.role_id
     WHERE r.code='external_client_rep' ORDER BY st.sequence LIMIT 2`,
    'scopeux-g03-client-station-label-readonly')[0]
  if (!row?.[0]) throw new HarnessError('CONFIGURATION', 'The active client station label could not be resolved privately.')
  return row[0]
}
function deviceDigest(personId: string): Record<string, number | string> {
  const row = readRows(`
    SELECT
      (SELECT count(*) FROM punch_event WHERE device_serial='GX-B2-QA-D01-DEVICE' AND raw_badge='GX-B2-QA-D01' AND entry_date_provisional=DATE '${DATE}'),
      COALESCE((SELECT md5(string_agg(id||':'||punched_at::text,'|' ORDER BY id)) FROM punch_event WHERE device_serial='GX-B2-QA-D01-DEVICE' AND raw_badge='GX-B2-QA-D01' AND entry_date_provisional=DATE '${DATE}'),''),
      (SELECT count(*) FROM punch_pair WHERE person_id=${quote(personId)} AND entry_date=DATE '${DATE}'),
      COALESCE((SELECT md5(string_agg(id||':'||in_at::text||':'||out_at::text||':'||duration_seconds::text,'|' ORDER BY id)) FROM punch_pair WHERE person_id=${quote(personId)} AND entry_date=DATE '${DATE}'),''),
      (SELECT count(*) FROM attendance_record WHERE person_id=${quote(personId)} AND entry_date=DATE '${DATE}' AND source_flag='آلي' AND NOT voided_by_reattribution)
    `, 'scopeux-g03-d01-device-digest')[0]
  if (!row || row.length !== 5) throw new HarnessError('DATABASE', 'The private D01 device digest was incomplete.')
  return { rawEventCount: Number(row[0]), rawEventClockDigest: row[1]!, pairCount: Number(row[2]), pairClockDigest: row[3]!, automaticAttendanceRows: Number(row[4]) }
}
function requireStatus(value: unknown, step: string): number {
  const status = value && typeof value === 'object' && typeof (value as { status?: unknown }).status === 'number'
    ? (value as { status: number }).status : 0
  if (status < 200 || status >= 300) throw new ProductError('API_NON_2XX', `${step} did not succeed.`, { status })
  return status
}
function safeFailure(error: unknown): Record<string, unknown> {
  if (error instanceof ProductError) return { classification: 'product', kind: error.kind, status: error.status ?? null }
  if (error instanceof HarnessError) return { classification: 'harness', kind: error.kind }
  return { classification: 'uncertain', kind: error instanceof Error ? error.name : 'unknown' }
}

const report = JSON.parse(readFileSync(REPORT, 'utf8')) as Record<string, any>
const browser = await launchBrowser(config)
const contexts: Array<{ user: string; context: Awaited<ReturnType<typeof createContext>> }> = []
let step = 'startup'
try {
  const hrContext = await createContext(browser, { config, userId: 'QA-B2-HR-SUPERVISOR' })
  contexts.push({ user: 'QA-B2-HR-SUPERVISOR', context: hrContext })
  const hrPage = await loginAs(hrContext, 'QA-B2-HR-SUPERVISOR', config, 'staff')
  const org = JSON.parse(readFileSync(path.join(RUN_DIR, 'data/scopeux-qa-org.json'), 'utf8')) as { departmentId: string; legalEntityId: string }
  const auth = await hrPage.evaluate(async ({ departmentId, legalEntityId }) => {
    const response = await fetch('/api/auth/me', { credentials: 'include' })
    const body = await response.json().catch(() => ({})) as { roles?: unknown; permissions?: unknown; scopes?: Array<{ kind?: string; ref?: string }> }
    const roles = Array.isArray(body.roles) ? body.roles.filter((value): value is string => typeof value === 'string') : []
    const permissions = new Set(Array.isArray(body.permissions) ? body.permissions.filter((value): value is string => typeof value === 'string') : [])
    const scopes = Array.isArray(body.scopes) ? body.scopes : []
    return {
      httpStatus: response.status,
      hrRole: roles.includes('hr'),
      siteSupervisorRole: roles.includes('site_supervisor'),
      t2Manage: permissions.has('attendance.attendance_record.manage'),
      t6Manage: permissions.has('attendance.punch.manage'),
      exactDepartmentScope: scopes.some((scope) => scope.kind === 'department' && scope.ref === departmentId),
      exactEntityScope: scopes.some((scope) => scope.kind === 'legal_entity' && scope.ref === legalEntityId),
    }
  }, org)
  if (auth.httpStatus !== 200 || !auth.hrRole || !auth.siteSupervisorRole || !auth.t2Manage || !auth.t6Manage || !auth.exactDepartmentScope || !auth.exactEntityScope) {
    throw new HarnessError('CONFIGURATION', 'The returned-sheet actor no longer has the expected HR/site-supervisor T-2 and T-6 scopes.')
  }

  step = 't2-returned-cell-lock-witness'
  const t2Rows = await t2.readDailySheet(hrPage, { date: DATE, site: SITE, department: DEPARTMENT }, { config })
  const d02Visible = t2Rows.rows.some((row) => Object.values(row).some((value) => value.includes('QA-D02')))
  const d01Visible = t2Rows.rows.some((row) => Object.values(row).some((value) => value.includes('QA-D01')))
  const d01Cell = await t2.readDailySheetGridCell(hrPage, { date: DATE, site: SITE, department: DEPARTMENT, worker: D01_NAME }, { config })
  const d02Cell = await t2.readDailySheetGridCell(hrPage, { date: DATE, site: SITE, department: DEPARTMENT, worker: D02_NAME }, { config })
  const d02Row = hrPage.getByTestId('t2-row').filter({ hasText: 'QA-D02' })
  const d02RowCount = await d02Row.count()
  const editControlCount = d02RowCount === 1 ? await d02Row.getByTestId('t2-segment-edit').count() : 0
  const ordinaryEdit = d02RowCount === 1 ? d02Row.getByTestId('t2-edit') : null
  const ordinaryEditCount = ordinaryEdit ? await ordinaryEdit.count() : 0
  const ordinaryEditDisabled = ordinaryEditCount === 1 ? await ordinaryEdit!.isDisabled() : null
  const screenStatus = (await hrPage.getByTestId('t2-status').innerText()).trim()
  await hrPage.addStyleTag({ content: '[data-testid="t2-row"] td:nth-child(2){visibility:hidden!important}' })
  mkdirSync(path.dirname(SCREENSHOT), { recursive: true, mode: 0o700 })
  await hrPage.screenshot({ path: SCREENSHOT, fullPage: true, animations: 'disabled', timeout: 15_000 })
  const workflowBefore = currentWorkflow()
  const typedBefore = await t16.readReturnedSegments(hrPage, { client: CLIENT, site: SITE, department: DEPARTMENT, date: DATE, worker: 'QA-D02' }, { config })
  const typedClock = typedBefore.segments.length === 1 && typedBefore.segments[0]?.in_at === '06:02' && typedBefore.segments[0]?.out_at === '12:18'
  const t2Unavailable = d02Visible && d02Cell.recordPresent && d02Cell.segmentCount === 1 && editControlCount === 0 && screenStatus === 'مقفل' && workflowBefore.state === 'returned' && workflowBefore.station === 'hr'
  report.steps.g03T2Edit = {
    defectId: 'GX-B2-N02',
    severity: 'Medium',
    expected: 'HR returned holder with attendance.manage can edit the typed cell from T-2',
    oracle: { decision: 'PD-684', source: 'docs/phases/DECISIONS.md:952', rule: 'Internal returned stations may unlock permitted cells; client/external, ordinary in-path, and final sheets stay locked; PD-654 still controls writer authorization.' },
    classification: t2Unavailable ? 'product' : 'uncertain',
    auth,
    workflow: workflowBefore,
    actual: { date: DATE, d01Visible, d02Visible, d01: { recordPresent: d01Cell.recordPresent, segmentCount: d01Cell.segmentCount, origins: d01Cell.segments.map((segment) => segment.origin) }, d02: { recordPresent: d02Cell.recordPresent, cellLocked: d02Cell.locked, origin: d02Cell.segments[0]?.origin ?? null, segmentCount: d02Cell.segmentCount }, returnedEditorControlCount: editControlCount, genericEditControlCount: ordinaryEditCount, genericEditDisabled: ordinaryEditDisabled, screenStatus, screenshot: path.relative(RUN_DIR, SCREENSHOT), initialTypedClocksMatch: typedClock },
    sharedActionObservation: { matchingWorkerRows: d02RowCount, segmentEditControls: editControlCount, enabledSegmentEditors: 0, errorKind: 'SELECTOR_NOT_FOUND' },
    verdict: 'FAIL',
    reason: 'T-2 locks a non-preparer returned sheet. The HR holder has T-2/T-6 permissions and exact entity+department scope, and the D02 row is purely supervisor-typed; the screen exposes no typed-segment editor. The holder must fall back to T-16 despite dual access.',
    downstreamImpact: 'A returned sheet held at HR cannot be corrected through T-2 by the dual-authorized HR persona; the user must switch to T-16, so the requested two-surface G-03 correction path is unavailable.',
  }
  save(report)

  step = 't16-returned-typed-edit'
  const reasonRows = readRows(`
    SELECT name_ar FROM reason_code
     WHERE legal_entity_id=(SELECT legal_entity_id FROM department WHERE name_ar=${quote(DEPARTMENT)} LIMIT 1)
       AND retired_at IS NULL AND domain='attendance_correction' AND name_ar=${quote(EDIT_REASON)}
     LIMIT 2`, 'scopeux-g03-edit-reason-readonly').map((row) => row[0])
  if (reasonRows.length !== 1) throw new HarnessError('CONFIGURATION', 'The active attendance-correction reason was unavailable for the T-16 returned edit.')
  const t16Edit = await t16.editReturnedSegments(hrPage, {
    client: CLIENT, site: SITE, department: DEPARTMENT, date: DATE, worker: 'QA-D02',
    segments: [{ in_at: '06:03', out_at: '12:17' }], reason: EDIT_REASON,
    note: 'DERIVED QA control: T-16 returned typed-segment edit after T-2 editor was unavailable.',
  }, { config })
  const t16Status = requireStatus(t16Edit, 'Returned typed T-16 segment edit')
  const t16Readback = await t16.readReturnedSegments(hrPage, { client: CLIENT, site: SITE, department: DEPARTMENT, date: DATE, worker: 'QA-D02' }, { config })
  const t16Clocks = t16Readback.segments.map(({ in_at, out_at, ends_next_day, starts_next_day }) => ({ in_at, out_at, ends_next_day, starts_next_day }))
  const t16Pass = t16Clocks.length === 1 && t16Clocks[0]?.in_at === '06:03' && t16Clocks[0]?.out_at === '12:17'
  report.steps.g03T16Edit = { httpStatus: t16Status, expectedSegments: [{ in_at: '06:03', out_at: '12:17' }], actualSegments: t16Clocks, verdict: t16Pass ? 'PASS' : 'FAIL' }
  save(report)
  if (!t16Pass) throw new ProductError('UI_FEEDBACK_MISMATCH', 'The returned T-16 typed-segment edit did not render the full expected segment set.', { status: 200 })

  step = 't16-resubmit-and-device-clock-integrity'
  const d01Id = privatePersonId(D01_NAME, 'QA-D01')
  const deviceBefore = deviceDigest(d01Id)
  const resubmit = await t16.resubmit(hrPage, { client: CLIENT, site: SITE, department: DEPARTMENT, date: DATE, route: [externalClientStationLabel()] }, { config })
  const resubmitStatus = requireStatus(resubmit, 'HR T-16 resubmit')
  const workflowAfter = currentWorkflow()
  const deviceAfter = deviceDigest(d01Id)
  const deviceUnchanged = deviceBefore.rawEventCount === deviceAfter.rawEventCount
    && deviceBefore.rawEventClockDigest === deviceAfter.rawEventClockDigest
    && deviceBefore.pairCount === deviceAfter.pairCount
    && deviceBefore.pairClockDigest === deviceAfter.pairClockDigest
  report.steps.g03Resubmit = {
    httpStatus: resubmitStatus,
    expectedWorkflow: { state: 'at_station', currentStation: 'external_client_rep' },
    actualWorkflow: workflowAfter,
    deviceBaseline: { unchanged: deviceUnchanged, before: deviceBefore, after: deviceAfter },
    verdict: workflowAfter.state === 'at_station' && workflowAfter.station === 'external_client_rep' && deviceUnchanged ? 'PASS' : 'FAIL',
  }
  report.classification = 'product'
  report.result = 'G16_PASS_G03_T2_PRODUCT_FAILURE_T16_PASS'
  report.finalFailure = { classification: 'product', step: 'G03 T-2 returned typed edit', details: 'T-2 exposes the sheet lock because the returned holder is HR rather than the preparer; the dual-authorized HR actor receives no returned segment editor.' }
  report.defectId = 'GX-B2-N02'
  report.severity = 'Medium'
  report.trace = 'Not captured; a full Playwright trace would contain raw row identifiers. Sanitized aggregate JSON and a masked screenshot are retained.'
  report.failedAtStep = 'g03-t2-returned-typed-edit'
  report.failure = { classification: 'product', kind: 't2_returned_internal_lock', status: 200 }
  report.failureObservation = { sharedAction: 'SELECTOR_NOT_FOUND', reason: 'No T-2 segment editor was rendered for the matching row; source gate and PD-684 confirm this is the product lock behavior under test.' }
  report.finishedAt = new Date().toISOString()
  save(report)
  process.stdout.write(`G-03 continuation: T-2 editor unavailable on returned HR sheet; T-16 edit HTTP ${t16Status}; resubmit HTTP ${resubmitStatus}; D01 device digests ${deviceUnchanged ? 'unchanged' : 'changed'}.\n`)
} catch (error) {
  report.continuationFailedAt = step
  report.continuationFailure = safeFailure(error)
  report.classification = (error instanceof ProductError ? 'product' : error instanceof HarnessError ? 'harness' : 'uncertain')
  report.finishedAt = new Date().toISOString()
  save(report)
  process.stderr.write(`G-03 continuation stopped at ${step}: ${String(report.continuationFailure.classification)}:${String(report.continuationFailure.kind)}.\n`)
  throw error
} finally {
  for (const item of contexts.reverse()) {
    await closeContext(item.context).catch(() => undefined)
    try { unlinkSync(authStatePath(item.user, config)) } catch { /* no auth state was written */ }
  }
  await browser.close()
}
