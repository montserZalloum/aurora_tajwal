import path from 'node:path'
import { p2, p4, p5, t1, t5, t6, t7 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { assertGuardedDatabase } from '../../../../../../tools/e2e/config.js'
import { sanitizeTraceArchive } from '../../../../../../tools/e2e/evidence.js'
import { executePsql } from '../../../../../../tools/e2e/db.js'
import {
  actionOptions, aliasPeople, appendJourneyRow, config, nowInAmman, numericText, personIdFor, safeError, saveData,
  saveShot, scopeFor, sqlReadback, traceIdentifiers,
} from './g93-helpers.js'

const ALIAS = 'N12'
const FROM = '2026-05-20'
const TO = '2026-05-21'
const VARIANT = config.expectedDb === 'tajwal_qa_gdv3_attfirst' ? 'world2' : 'computed-r2'
const DEVICE_SERIAL = 'MAINT05-UI-SYNTH-01'
const FILE_PATH = path.join(config.runDir, 'data', 'MAINT05-G93-QA3-LATE-N12.xlsx')

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

function errorSummary(error: unknown): Record<string, unknown> {
  return { ...safeError(error), message: error instanceof Error ? error.message : 'Unknown UI action error.' }
}

function daysFromQueueItem(item: Record<string, any>): string[] {
  const values = [item.subject_ref, item.subjectRef, item.evidence, item.subject, item.subject_key, item.entry_date, item.date]
  const text = values.map((value) => typeof value === 'string' ? value : JSON.stringify(value ?? '')).join(' ')
  return [...new Set([...text.matchAll(/\b2026-05-\d{2}\b/g)].map((match) => match[0]))]
}

async function main(): Promise<void> {
  assertGuardedDatabase(config)
  if (!['tajwal_qa_gdv3_late', 'tajwal_qa_gdv3_attfirst'].includes(config.expectedDb) || config.apiPort !== 3753 || config.appPort !== 4953) {
    throw new Error('Case 2 requires an assigned guarded Maint May clone and the assigned ports.')
  }
  if (!process.env.SEED_DEFAULT_PASSWORD) throw new Error('QA seed password is missing.')
  if (aliasPeople.length !== 42) throw new Error('The private alias map did not load the expected Maint May roster.')

  const scope = scopeFor(ALIAS)
  const startedAt = nowInAmman()
  const browser = await launchBrowser(config)
  const hr = await createContext(browser, { config, userId: 'QA-GD3-HR' })
  const attendance = await createContext(browser, { config, userId: 'QA-GD3-ATTENDANCE-MANAGER' })
  const supervisor = await createContext(browser, { config, userId: 'QA-GD3-SUPERVISOR' })
  const payroll = await createContext(browser, { config, userId: 'QA-GD3-PAYROLL' })
  const contexts = [hr, attendance, supervisor, payroll]
  const tracePaths = contexts.map((_, index) => path.join(config.runDir, 'traces', `g93-case2-${VARIANT}-import-role-${index + 1}.zip`))
  const runtimeTraceIdentifiers = [...traceIdentifiers, personIdFor(ALIAS), scope.siteId, scope.departmentId, scope.entityId]
  const traceTitles = ['HR sick leave approval', 'T-6/T-1 attendance verification', 'T-5 import and T-7 queue review', 'P-2/P-4 payroll hold']
  let requestId = ''
  let importBatchId = ''
  let queueItemIds: string[] = []
  const screenshots: string[] = []
  const outputs: Record<string, any> = { case: 'G-93-2 sick first then late fingerprint import', alias: ALIAS }

  try {
    const hrPage = await loginAs(hr, 'QA-GD3-HR', config)
    const attendancePage = await loginAs(attendance, 'QA-GD3-ATTENDANCE-MANAGER', config)
    const supervisorPage = await loginAs(supervisor, 'QA-GD3-SUPERVISOR', config)
    const payrollPage = await loginAs(payroll, 'QA-GD3-PAYROLL', config)
    for (let index = 0; index < contexts.length; index += 1) {
      await contexts[index]!.tracing.startChunk({ title: `G-93 case 2 ${traceTitles[index]}` })
    }

    await p5.readRequests(hrPage, { person: ALIAS, asOf: TO }, actionOptions)
    const balanceBefore = await p5.readSummary(hrPage, { person: ALIAS, asOf: TO, leaveType: 'إجازة مرضية' }, actionOptions)
    const targetPersonId = personIdFor(ALIAS)
    const existingApprovedRequestId = executePsql(config, `
      SELECT id FROM leave_request WHERE person_id='${targetPersonId}'
        AND from_date=DATE '${FROM}' AND to_date=DATE '${TO}' AND status='approved'
      ORDER BY requested_at DESC LIMIT 1
    `, { applicationName: 'tajwal-gdqa3-case2-resume-request' })
    let approvalStatus = 200
    let entitlementDaysTaken: string | null = null
    let unpaidDays: string | null = null
    if (existingApprovedRequestId) {
      requestId = existingApprovedRequestId
    } else {
      const overlappingRequestCount = Number(executePsql(config, `
        SELECT COUNT(*)::text FROM leave_request WHERE person_id='${targetPersonId}'
          AND daterange(from_date,to_date,'[]') && daterange(DATE '${FROM}',DATE '${TO}','[]')
      `, { applicationName: 'tajwal-gdqa3-case2-overlap-check' }))
      assert(overlappingRequestCount === 0, 'N12 already has a P-5 request overlapping May 20–21 in the late-import clone.')
      const created = await p5.createRequest(hrPage, { person: ALIAS, leaveType: 'إجازة مرضية', from: FROM, to: TO }, actionOptions)
      requestId = created.requestId
      assert(created.status >= 200 && created.status < 300, 'P-5 did not create the clean sick request.')
      const approved = await p5.approveRequest(hrPage, { person: ALIAS, requestId, asOf: TO, conditionKind: '' }, actionOptions)
      approvalStatus = approved.status
      entitlementDaysTaken = approved.entitlementDaysTaken
      unpaidDays = approved.unpaidDays
    }
    runtimeTraceIdentifiers.push(requestId)
    const approvedRows = await p5.readRequests(hrPage, { person: ALIAS, asOf: TO }, actionOptions)
    const approvedRow = approvedRows.find((row) => row.requestId === requestId)
    screenshots.push(await saveShot(hrPage, `g93-case2-${VARIANT}-sick-approved`))
    outputs.approval = { status: approvalStatus, requestStatus: approvedRow?.status ?? 'missing', days: 2,
      entitlementDaysTaken, unpaidDays,
      balanceRowsAtResume: balanceBefore.balances.length, screenshot: screenshots.at(-1) }
    saveData(`g93-case2-${VARIANT}-progress`, outputs)
    assert(approvalStatus >= 200 && approvedRow?.status === 'approved', 'P-5 did not approve the clean request before attendance arrived.')

    let preImportPayment: Record<string, any> | null = null
    const priorPaymentJson = executePsql(config, `
      SELECT json_build_object('id',pr.id,'sequence',pr.sequence,'status',pr.status)::text
        FROM payroll_run pr JOIN accounting_period ap ON ap.id=pr.accounting_period_id
       WHERE ap.legal_entity_id='${scope.entityId}' AND ap.department_id='${scope.departmentId}'
         AND ap.year_month='2026-05' AND pr.version_kind='payment' AND pr.status='completed' AND pr.frozen=false
       ORDER BY pr.started_at DESC,pr.sequence DESC LIMIT 1
    `, { applicationName: 'tajwal-gdqa3-case2-prior-payment-check' })
    if (priorPaymentJson) {
      preImportPayment = JSON.parse(priorPaymentJson)
      preImportPayment.result = 'reused-existing-completed-payment'
    } else {
      try {
        const run = await p2.runPayroll(payrollPage, { month: '2026-05', scope: scope.departmentId, stage: 'payment' }, actionOptions)
        preImportPayment = { id: run.id, sequence: run.sequence, status: run.status, result: 'started-before-late-import' }
      } catch (error) {
        preImportPayment = { result: 'not-created', ...errorSummary(error) }
      }
    }
    screenshots.push(await saveShot(payrollPage, `g93-case2-${VARIANT}-pre-import-payment-state`))
    outputs.preImportPaymentRun = { result: preImportPayment.result, sequence: preImportPayment.sequence ?? null,
      status: preImportPayment.status ?? null, runIdAvailable: Boolean(preImportPayment.id), screenshot: screenshots.at(-1) }
    saveData(`g93-case2-${VARIANT}-progress`, outputs)

    const preview = await t5.uploadPreview(attendancePage, { filePath: FILE_PATH, deviceSerial: DEVICE_SERIAL, templateName: 'BioTime export' }, actionOptions)
    screenshots.push(await saveShot(attendancePage, `g93-case2-${VARIANT}-fingerprint-preview`))
    outputs.importPreview = { httpStatus: preview.httpStatus, rows: preview.summary.rows, valid: preview.summary.valid,
      invalid: preview.summary.invalid, canConfirm: preview.summary.canConfirm, duplicateWarning: preview.duplicateWarning, screenshot: screenshots.at(-1) }
    saveData(`g93-case2-${VARIANT}-progress`, outputs)
    assert(preview.summary.canConfirm && preview.summary.rows === 4 && preview.summary.valid === 4 && preview.summary.invalid === 0,
      'T-5 preview did not accept all four pseudonymized late fingerprint punches.')

    const confirmation = await t5.confirmImport(attendancePage, actionOptions)
    importBatchId = confirmation.batchId ?? ''
    if (importBatchId) runtimeTraceIdentifiers.push(importBatchId)
    const cleaning = await t5.readCleaningReport(attendancePage, { sourceFileName: 'MAINT05-G93-QA3-LATE-N12.xlsx', batchId: importBatchId || undefined }, actionOptions)
    screenshots.push(await saveShot(attendancePage, `g93-case2-${VARIANT}-fingerprint-imported`))
    outputs.import = { status: cleaning.status, confirmationStatus: confirmation.httpStatus, result: confirmation.result,
      rowCount: confirmation.rowCount, insertedCount: confirmation.insertedCount, totals: cleaning.totals,
      warningCodes: cleaning.warningCodes, classificationStatusText: cleaning.classificationStatusText,
      screenshot: screenshots.at(-1) }
    saveData(`g93-case2-${VARIANT}-progress`, outputs)
    assert(cleaning.status === 'completed' || cleaning.status === 'completed_with_warnings', 'T-5 batch did not reach a completed import state.')

    const t6Days: Array<Record<string, any>> = []
    for (const date of [FROM, TO]) {
      const read = await t6.readPunchesForPersonDay(attendancePage, { alias: ALIAS, date }, actionOptions)
      screenshots.push(await saveShot(attendancePage, `g93-case2-${VARIANT}-t6-${date.slice(-2)}`))
      const rows = read.rows as Array<Record<string, any>>
      const pairs = read.pairs as Array<Record<string, any>>
      runtimeTraceIdentifiers.push(...rows.map((row) => row.id).filter((value): value is string => typeof value === 'string'))
      runtimeTraceIdentifiers.push(...pairs.map((pair) => pair.id).filter((value): value is string => typeof value === 'string'))
      t6Days.push({ date, punchCount: rows.length, punchStates: rows.map((row) => row.punch_state),
        keptPunches: rows.every((row) => row.cleaning_state === 'kept'), pairCount: pairs.length,
        assignedPunchCount: rows.filter((row) => row.person_id === personIdFor(ALIAS)).length,
        assignedPairCount: pairs.filter((pair) => pair.person_id === personIdFor(ALIAS)).length,
        pairDurationsSeconds: pairs.map((pair) => pair.durationSeconds ?? pair.duration_seconds ?? null),
        replaceControls: read.unpairReplaceControls, repairModes: read.repairModes,
        screenshot: screenshots.at(-1) })
    }
    outputs.t6Attendance = t6Days
    saveData(`g93-case2-${VARIANT}-progress`, outputs)
    if (VARIANT === 'world2') {
      outputs.nextStep = 'Continue with T-1/T-7/P-2/P-4 using case2-resume.ts before correcting attendance.'
      saveData(`g93-case2-${VARIANT}-progress`, outputs)
      process.stdout.write(`${JSON.stringify(outputs, null, 2)}\n`)
      return
    }

    const t1Day = await t1.openPersonDay(attendancePage, { alias: ALIAS, date: FROM, siteName: scope.siteName, departmentName: scope.departmentName }, actionOptions)
    const dayDetail = await t1.readDayDetail(attendancePage, { contractId: t1Day.contractId, date: FROM }, actionOptions)
    screenshots.push(await saveShot(attendancePage, 'g93-case2-t1-device-detail'))
    let zeroHourAdjustment: Record<string, any>
    try {
      const result = await t1.adjustHours(attendancePage, { alias: ALIAS, date: FROM, siteName: scope.siteName,
        departmentName: scope.departmentName, hours: '0', kind: 'approved_reduction', reasonText: 'تصحيح إداري',
        note: 'G-93: verify zero-hour correction for imported attendance on approved sick leave.' }, actionOptions)
      zeroHourAdjustment = { result: 'accepted', status: result.status, cellText: result.cellText }
    } catch (error) {
      zeroHourAdjustment = { result: 'unavailable', classification: 'product', ...errorSummary(error) }
    }
    screenshots.push(await saveShot(attendancePage, 'g93-case2-t1-zero-hour-control'))
    outputs.t1DeviceCorrection = { recordVisible: Boolean(t1Day.recordId), cellText: t1Day.cellText,
      detailHasDevice: /device|جهاز|بصمة/i.test(dayDetail.text), detailWhyText: dayDetail.whyText,
      zeroHourAdjustment, screenshot: screenshots.at(-1) }
    saveData('g93-case2-progress', outputs)

    const queue = await t7.listQueueByKind(supervisorPage, { kind: 'sick_leave_attendance_conflict', siteId: scope.siteId }, actionOptions)
    const targetItems = queue.rows.filter((row) => row.person_id === targetPersonId)
    queueItemIds = targetItems.map((row) => row.id)
    runtimeTraceIdentifiers.push(...queueItemIds)
    const queueDates = targetItems.flatMap((row) => daysFromQueueItem(row as Record<string, any>)).sort()
    const t7Items: Array<Record<string, unknown>> = []
    for (const [index, item] of targetItems.entries()) {
      await t7.openItem(supervisorPage, { id: item.id }, actionOptions)
      const guidance = await t7.readSickLeaveAttendanceConflict(supervisorPage, {}, actionOptions)
      const controls = await t7.readResolutionControls(supervisorPage, {}, actionOptions)
      const date = daysFromQueueItem(item as Record<string, any>).find((value) => value === FROM || value === TO) ?? null
      const stem = `g93-case2-t7-item-${index + 1}`
      screenshots.push(await saveShot(supervisorPage, stem))
      t7Items.push({ date, status: item.status ?? null, guidance: guidance.text, guidanceT1Link: guidance.t1Link,
        resolveControlCount: guidance.resolveControlCount, deferControlCount: guidance.deferControlCount,
        escalationControlCount: guidance.escalationControlCount, visibleResolveLabels: controls, screenshot: screenshots.at(-1) })
    }
    outputs.t7 = { listedTargetItemCount: targetItems.length, sortedDates: queueDates, items: t7Items }
    saveData('g93-case2-progress', outputs)

    const auditRun = await p2.runPayroll(payrollPage, { month: '2026-05', scope: scope.departmentId, stage: 'audit' }, actionOptions)
    screenshots.push(await saveShot(payrollPage, 'g93-case2-payroll-audit-halt'))
    const p2Conflict = await p2.readSickLeaveAttendanceConflict(payrollPage, {}, actionOptions)
    const haltedSlip = await p4.readPayslip(payrollPage, { person: ALIAS, month: '2026-05' }, actionOptions)
    screenshots.push(await saveShot(payrollPage, 'g93-case2-p4-halted'))
    outputs.payroll = { sequence: auditRun.sequence, runStatus: auditRun.status, p2Conflict,
      p4Status: haltedSlip.status, p4Net: haltedSlip.net, p4LineCount: haltedSlip.lines.length,
      screenshots: [screenshots.at(-2), screenshots.at(-1)] }
    saveData('g93-case2-progress', outputs)

    const paymentStart = await p2.startPayment(payrollPage, { month: '2026-05', scope: scope.departmentId }, actionOptions)
    screenshots.push(await saveShot(payrollPage, 'g93-case2-payment-start-refusal'))
    outputs.paymentStart = paymentStart.refused
      ? { result: 'refused', status: paymentStart.status, code: paymentStart.code, messageAr: paymentStart.message, screenshot: screenshots.at(-1) }
      : { result: 'started', responseKeys: Object.keys(paymentStart.response), screenshot: screenshots.at(-1) }

    const paymentRun = preImportPayment?.id ? numericText(String(preImportPayment.sequence ?? '')) : 0
    if (paymentRun > 0 && preImportPayment?.id && /مكتمل|محسوب|جاهز/.test(String(preImportPayment.status ?? ''))) {
      try {
        const frozen = await p2.freezeRun(payrollPage, { runId: String(preImportPayment.id), sequence: paymentRun,
          month: '2026-05', scope: scope.departmentId,
          reason: 'G-93: verify that open sick attendance conflicts block payroll freeze.' }, actionOptions)
        outputs.freeze = { result: 'frozen', sequence: paymentRun, status: frozen.status }
      } catch (error) {
        const result = errorSummary(error)
        const refused = result.status === 409 && /لا يمكن تجميد|لا يمكن إقفال/.test(String(result.messageAr ?? ''))
        outputs.freeze = { result: refused ? 'refused' : 'failed', sequence: paymentRun, ...result }
      }
      screenshots.push(await saveShot(payrollPage, 'g93-case2-freeze-refusal'))
      outputs.freeze.screenshot = screenshots.at(-1)
    } else {
      outputs.freeze = { result: 'not-attempted', reason: 'no visible completed prior payment run with an exact run id' }
    }
    saveData('g93-case2-progress', outputs)

    const beforeCorrectionStatuses = { targetItemCount: targetItems.length, targetDates: queueDates,
      t6Days: t6Days.map((day) => ({ date: day.date, punchCount: day.punchCount, kept: day.keptPunches, pairCount: day.pairCount })),
      t1DeviceHoursControl: zeroHourAdjustment.result, p4Status: haltedSlip.status, p4LineCount: haltedSlip.lines.length,
      paymentStart: outputs.paymentStart.result, freeze: outputs.freeze.result }

    const sql = sqlReadback('g93-case2-late-import-readback', `
      WITH target AS (
        SELECT p.id AS person_id,p.master_job_number AS alias,p.fingerprint_exempt,
               ec.id AS contract_id,ec.legal_entity_id,ec.department_id,ec.pay_rate::text AS monthly_salary,
               ec.pay_rate_kind,ec.attendance_type
          FROM person p JOIN employment_contract ec ON ec.person_id=p.id AND ec.status='active'
         WHERE p.master_job_number='N12'
         ORDER BY ec.is_primary DESC,ec.effective_from DESC LIMIT 1
      ), request AS (
        SELECT lr.* FROM leave_request lr JOIN target t ON t.person_id=lr.person_id
         WHERE lr.from_date=DATE '2026-05-20' AND lr.to_date=DATE '2026-05-21'
         ORDER BY lr.requested_at DESC LIMIT 1
      ), run_rows AS (
        SELECT pr.id,pr.sequence,pr.status,pr.version_kind,pr.started_at
          FROM payroll_run pr JOIN accounting_period ap ON ap.id=pr.accounting_period_id
         WHERE ap.legal_entity_id=(SELECT legal_entity_id FROM target)
           AND ap.department_id=(SELECT department_id FROM target) AND ap.year_month='2026-05'
      ), latest_audit AS (
        SELECT id,sequence FROM run_rows WHERE version_kind='audit' ORDER BY started_at DESC LIMIT 1
      )
      SELECT json_build_object(
        'alias',t.alias,'monthlySalary',t.monthly_salary,'payRateKind',t.pay_rate_kind,'attendanceType',t.attendance_type,
        'request',(SELECT json_build_object('status',r.status,'from',r.from_date::text,'to',r.to_date::text,'days',r.days::text,
                    'entitlementDaysTaken',r.entitlement_days_taken::text,'unpaidDays',r.unpaid_days::text,'tierApplied',r.tier_applied) FROM request r),
        'roster',(SELECT json_agg(json_build_object('date',rd.date::text,'requiredSeconds',rd.required_seconds) ORDER BY rd.date)
                    FROM rostering_day(ARRAY[t.contract_id]::text[],DATE '2026-05-20',DATE '2026-05-21','payroll') rd),
        'attendance',(SELECT json_agg(json_build_object('date',ar.entry_date::text,'source',ar.source_flag,
                         'deviceSeconds',ar.device_seconds,'payableSeconds',ar.payable_seconds,'voided',ar.voided_by_reattribution)
                       ORDER BY ar.entry_date) FROM attendance_record ar WHERE ar.person_id=t.person_id AND ar.entry_date BETWEEN DATE '2026-05-20' AND DATE '2026-05-21'),
        'conflictItems',(SELECT json_agg(json_build_object('date',qi.subject_ref->>'entry_date','status',qi.status,
                         'resolutionKind',qi.resolution_kind,'resolved',qi.resolved_at IS NOT NULL,
                         'autoCloseAuditRows',(SELECT COUNT(*)::int FROM audit_event ae
                           WHERE ae.entity_type='review_queue_item' AND ae.entity_id=qi.id
                             AND ae.after::text LIKE '%condition_cleared%')) ORDER BY qi.subject_ref->>'entry_date')
                       FROM review_queue_item qi WHERE qi.kind='sick_leave_attendance_conflict' AND qi.person_id=t.person_id),
        'runs',(SELECT json_agg(json_build_object('sequence',r.sequence,'versionKind',r.version_kind,'status',r.status) ORDER BY r.started_at) FROM run_rows r),
        'payslips',(SELECT json_agg(json_build_object('sequence',r.sequence,'versionKind',r.version_kind,'status',ps.status,
                         'gross',ps.gross::text,'net',ps.net::text,
                         'lines',(SELECT json_agg(json_build_object('type',pl.line_type,'quantity',pl.quantity::text,'amount',pl.amount::text) ORDER BY pl.line_type)
                                    FROM payslip_line pl WHERE pl.payslip_id=ps.id)) ORDER BY r.started_at)
                      FROM run_rows r JOIN payslip ps ON ps.payroll_run_id=r.id AND ps.person_id=t.person_id),
        'latestAudit',(SELECT json_build_object('sequence',r.sequence,'statusCounts',
                          (SELECT json_object_agg(s.status,s.count) FROM (SELECT ps.status,COUNT(*)::int AS count
                             FROM payslip ps WHERE ps.payroll_run_id=r.id GROUP BY ps.status) s),
                          'otherCompletedCount',(SELECT COUNT(*)::int FROM payslip ps WHERE ps.payroll_run_id=r.id
                              AND ps.person_id<>t.person_id AND ps.status='completed')) FROM latest_audit r),
        'environment',(SELECT json_build_object(
          'activeEntities',(SELECT COUNT(DISTINCT legal_entity_id)::int FROM employment_contract WHERE status='active'),
          'possibleFixedPayExemptContracts',(SELECT COUNT(DISTINCT ec.id)::int FROM employment_contract ec JOIN person p ON p.id=ec.person_id
            WHERE p.fingerprint_exempt IS TRUE AND ec.pay_rate_kind='monthly'
              AND ec.effective_from<=DATE '2026-05-21' AND (ec.effective_to IS NULL OR ec.effective_to>DATE '2026-05-20')),
          'closedOrProposedPeriods',(SELECT COUNT(*)::int FROM accounting_period ap WHERE ap.legal_entity_id=t.legal_entity_id AND ap.status IN ('closed','proposed')),
          'periodStatus',(SELECT ap.status FROM accounting_period ap WHERE ap.legal_entity_id=t.legal_entity_id
            AND ap.department_id=t.department_id AND ap.year_month='2026-05' LIMIT 1)))
      )::text FROM target t
    `)
    const readback = JSON.parse(sql.result) as Record<string, any>
    const targetPayslips = readback.payslips ?? []
    const latestAuditSequence = Number(readback.latestAudit?.sequence ?? NaN)
    const latestAuditSlip = targetPayslips.find((row: any) => row.versionKind === 'audit' && row.sequence === latestAuditSequence)
    const allTargetZeroBeforeCorrection = Boolean(latestAuditSlip && latestAuditSlip.status === 'halted'
      && Number(latestAuditSlip.gross) === 0 && Number(latestAuditSlip.net) === 0 && (latestAuditSlip.lines ?? []).length === 0)
    const conflictsOnePerDate = JSON.stringify((readback.conflictItems ?? []).map((item: any) => item.date).sort()) === JSON.stringify([FROM, TO])
    const othersComputed = Number(readback.latestAudit?.otherCompletedCount ?? 0) > 0
    const t6Retained = t6Days.length === 2 && t6Days.every((day) => day.punchCount === 2 && day.keptPunches && day.pairCount === 1)
    const correctionAvailable = zeroHourAdjustment.result === 'accepted'
    const freezeRefused = outputs.freeze.result === 'refused' && outputs.freeze.status === 409
    const passed = approvalStatus >= 200 && preview.summary.canConfirm && cleaning.status.startsWith('completed')
      && t6Retained && conflictsOnePerDate && p2Conflict.zeroPay && haltedSlip.lines.length === 0
      && allTargetZeroBeforeCorrection && othersComputed && freezeRefused && correctionAvailable
    const classification = passed ? null : correctionAvailable ? 'uncertain' : 'product'
    outputs.checks = { sickFirstApproved: approvedRow?.status === 'approved', importRetainedBothDays: t6Retained,
      oneConflictPerDate: conflictsOnePerDate, p2ZeroPayHold: p2Conflict.zeroPay, p4HaltedZeroLines: haltedSlip.lines.length === 0,
      targetPayslipsAllZero: allTargetZeroBeforeCorrection, otherEmployeesComputed: othersComputed,
      freezeRefused: freezeRefused, realScreenZeroHourCorrectionAvailable: correctionAvailable }
    outputs.sqlReadback = { path: sql.path, conflictDates: (readback.conflictItems ?? []).map((item: any) => item.date),
      targetPayslipCount: targetPayslips.length, latestAuditOtherCompletedCount: readback.latestAudit?.otherCompletedCount ?? 0,
      environment: readback.environment }
    outputs.verdict = passed ? 'VERIFIED' : 'FAILED'
    outputs.classification = classification
    outputs.proposedGap = passed ? null : 'G-93 | FAILED | Sick-first import retained the fingerprint attendance, raised one T-7 conflict per sick date, halted N12 at zero and refused payment freeze. T-1 exposes no hours-only correction for device-origin attendance; T-6 exposes only positive-duration pair replacement and T-7 has no manual resolution, leaving no audited UI path to zero or exclude imported attendance. Add an audited T-6 exclusion or zero-hour correction for device pairs; verify automatic conflict closure, a clean recompute and successful freeze.'
    saveData('g93-case2', outputs)
    appendJourneyRow({ startedAt, finishedAt: nowInAmman(), actor: 'QA-GD3-HR, QA-GD3-SUPERVISOR, QA-GD3-ATTENDANCE-MANAGER, QA-GD3-PAYROLL',
      screen: 'P-5 / T-5 / T-6 / T-7 / T-1 / P-2 / P-4',
      action: 'approve sick leave, import late device punches, verify hold and attempt audited attendance correction',
      expected: 'attendance stays; a per-date queue conflict halts pay at zero until a human correction, then recompute and freeze',
      observed: `attendance retained ${t6Retained}; conflicts ${(readback.conflictItems ?? []).length}; P4 ${haltedSlip.status} with ${haltedSlip.lines.length} lines; T1 correction ${zeroHourAdjustment.result}; freeze ${outputs.freeze.result}`,
      evidence: [...screenshots, sql.path], verdict: passed ? 'VERIFIED' : 'FAILED' })
    process.stdout.write(`${JSON.stringify(outputs, null, 2)}\n`)
  } finally {
    for (let index = 0; index < contexts.length; index += 1) {
      await contexts[index]!.tracing.stopChunk({ path: tracePaths[index]! }).catch(() => undefined)
      try { sanitizeTraceArchive(tracePaths[index]!, { identifiers: runtimeTraceIdentifiers }) } catch { /* no trace file may exist if login failed */ }
    }
    for (const context of contexts) await closeContext(context)
    await browser.close()
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : 'Unclassified harness failure.'
  console.error(`G-93 case 2 late-import journey stopped: ${message}`)
  process.exitCode = 1
})
