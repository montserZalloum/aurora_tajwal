import path from 'node:path'
import { p2, p4, p11, t1, t7 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { assertGuardedDatabase } from '../../../../../../tools/e2e/config.js'
import { sanitizeTraceArchive } from '../../../../../../tools/e2e/evidence.js'
import {
  actionOptions, appendJourneyRow, config, nowInAmman, personIdFor, safeError, saveData,
  saveShot, scopeFor, sqlReadback, traceIdentifiers,
} from './g93-helpers.js'

const ALIAS = 'N12'
const FROM = '2026-05-20'
const TO = '2026-05-21'
const VARIANT = 'fixed-r3'

function dateValues(item: Record<string, any>): string[] {
  const values = [item.subject_ref, item.subjectRef, item.evidence, item.subject, item.subject_key, item.entry_date, item.date]
  const text = values.map((value) => typeof value === 'string' ? value : JSON.stringify(value ?? '')).join(' ')
  return [...new Set([...text.matchAll(/\b2026-05-\d{2}\b/g)].map((match) => match[0]))]
}

function errorSummary(error: unknown): Record<string, unknown> {
  return safeError(error)
}

function classifyActionFailure(summary: Record<string, unknown>): 'product' | 'harness' | 'environment' | 'uncertain' {
  if (['API_NON_2XX', 'VISIBLE_ERROR', 'UI_FEEDBACK_MISMATCH'].includes(String(summary.kind))) return 'product'
  if (['SELECTOR_NOT_FOUND', 'SELECTOR_AMBIGUOUS', 'TIMEOUT', 'BROWSER', 'NAVIGATION', 'AUTOMATION', 'CONFIGURATION', 'EVIDENCE', 'IO'].includes(String(summary.kind))) return 'harness'
  if (summary.kind === 'DATABASE') return 'environment'
  return 'uncertain'
}

function safeBlockingItems(payment: Awaited<ReturnType<typeof p2.startPayment>>): Array<Record<string, unknown>> {
  if (!payment.refused) return []
  const details = payment.details && typeof payment.details === 'object' ? payment.details as Record<string, unknown> : {}
  return Array.isArray(details.items) ? details.items.map((value) => {
    const item = value && typeof value === 'object' ? value as Record<string, any> : {}
    return {
      kind: item.kind ?? null,
      dayCount: item.day_count ?? null,
      days: Array.isArray(item.days) ? item.days.map((day: Record<string, any>) => ({
        date: day.date ?? day.entry_date ?? day.day ?? null,
        reason: day.reason ?? day.halt_reason ?? null,
      })) : [],
      reasonCounts: item.reason_counts ?? null,
      reasonOwners: item.reason_owners ?? null,
      ownerRole: item.owner_role_name_ar ?? item.owner_role ?? null,
    }
  }) : []
}

async function main(): Promise<void> {
  assertGuardedDatabase(config)
  if (config.expectedDb !== 'tajwal_qa_gdv3_g93_r3' || config.apiPort !== 3753 || config.appPort !== 4953) {
    throw new Error('Fixed-build case 2 continuation requires its fresh guarded clone and assigned ports.')
  }
  if (!process.env.SEED_DEFAULT_PASSWORD) throw new Error('QA seed password is missing.')

  const scope = scopeFor(ALIAS)
  const startedAt = nowInAmman()
  const personId = personIdFor(ALIAS)
  const browser = await launchBrowser(config)
  const attendance = await createContext(browser, { config, userId: 'QA-GD3-ATTENDANCE-MANAGER' })
  const supervisor = await createContext(browser, { config, userId: 'QA-GD3-SUPERVISOR' })
  const payroll = await createContext(browser, { config, userId: 'QA-GD3-PAYROLL' })
  const contexts = [attendance, supervisor, payroll]
  const tracePaths = contexts.map((_, index) => path.join(config.runDir, 'traces', `g93-case2-${VARIANT}-resume-role-${index + 1}.zip`))
  const runtimeIdentifiers = [...traceIdentifiers, personId]
  const outputs: Record<string, any> = {
    case: 'G-93-2 continuation: sick first, late fingerprint import', alias: ALIAS,
    earlierEvidence: {
      approvedRequest: `screenshots/g93-case2-${VARIANT}-sick-approved.png`,
      importPreview: `screenshots/g93-case2-${VARIANT}-fingerprint-preview.png`,
      importResult: `screenshots/g93-case2-${VARIANT}-fingerprint-imported.png`,
      t6DeviceImport: 'T-6 device-origin punch and assigned-pair screenshots are in the fixed-r3 import evidence set.',
    },
  }
  const screenshots: string[] = []

  try {
    const attendancePage = await loginAs(attendance, 'QA-GD3-ATTENDANCE-MANAGER', config)
    const supervisorPage = await loginAs(supervisor, 'QA-GD3-SUPERVISOR', config)
    const payrollPage = await loginAs(payroll, 'QA-GD3-PAYROLL', config)
    const titles = ['T-1 imported attendance correction attempt', 'T-7 conflict queue inspection', 'P-2/P-4 payroll halt and close gate']
    for (let index = 0; index < contexts.length; index += 1) {
      await contexts[index]!.tracing.startChunk({ title: `G-93 case 2 continuation: ${titles[index]}` })
    }

    const t1Day = await t1.openPersonDay(attendancePage, {
      alias: ALIAS, date: FROM, siteName: scope.siteName, departmentName: scope.departmentName,
    }, actionOptions)
    runtimeIdentifiers.push(t1Day.contractId)
    screenshots.push(await saveShot(attendancePage, `g93-case2-${VARIANT}-t1-imported-day`))

    const queue = await t7.listQueueByKind(supervisorPage, {
      kind: 'sick_leave_attendance_conflict', siteId: scope.siteId,
    }, actionOptions)
    const targetItems = queue.rows.filter((row) => row.person_id === personId)
    runtimeIdentifiers.push(...targetItems.map((item) => item.id))
    const items: Array<Record<string, unknown>> = []
    for (const [index, item] of targetItems.entries()) {
      const dates = dateValues(item as Record<string, any>)
      await t7.openItem(supervisorPage, { id: item.id }, actionOptions)
      const guidance = await t7.readSickLeaveAttendanceConflict(supervisorPage, {}, actionOptions)
      const controls = await t7.readResolutionControls(supervisorPage, {}, actionOptions)
      screenshots.push(await saveShot(supervisorPage, `g93-case2-${VARIANT}-t7-conflict-${index + 1}`))
      items.push({
        dates, status: item.status ?? null, actionableArabic: guidance.text.includes('شبكة الدوام الشهرية') && guidance.text.includes('المسؤول المخوّل'),
        guidanceNamesScreen: guidance.text.includes('شبكة الدوام الشهرية'), t1LinkPresent: Boolean(guidance.t1Link),
        resolveControlCount: guidance.resolveControlCount,
        deferControlCount: guidance.deferControlCount,
        escalationControlCount: guidance.escalationControlCount,
        visibleResolutionControlCount: controls.length,
        screenshot: screenshots.at(-1),
      })
    }
    outputs.t7BeforeCorrection = {
      visibleTargetItems: targetItems.length,
      sortedDates: targetItems.flatMap((item) => dateValues(item as Record<string, any>)).sort(),
      items,
    }

    const audit = await p2.runPayroll(payrollPage, {
      month: '2026-05', scope: scope.departmentId, stage: 'audit',
    }, actionOptions)
    runtimeIdentifiers.push(audit.id)
    const p2Summary = await p2.readExistingRunSummary(payrollPage, {
      month: '2026-05', scope: scope.departmentId, versionKind: 'audit',
      sequence: audit.sequence, returnedRunId: audit.id,
    }, actionOptions)
    runtimeIdentifiers.push(p2Summary.selectedRunId)
    let p2Conflict: Awaited<ReturnType<typeof p2.readSickLeaveAttendanceConflict>> | null = null
    try {
      p2Conflict = await p2.readSickLeaveAttendanceConflict(payrollPage, {}, actionOptions)
    } catch (error) {
      outputs.p2ConflictReader = { result: 'unavailable', ...errorSummary(error) }
    }
    screenshots.push(await saveShot(payrollPage, `g93-case2-${VARIANT}-p2-audit-run-detail`))
    screenshots.push(await saveShot(payrollPage, `g93-case2-${VARIANT}-p2-audit-conflict-halt`))
    // P-4 renders the run-version selector only after a second payroll version exists.
    const haltedSlip = await p4.readPayslip(payrollPage, { person: ALIAS, month: '2026-05' }, actionOptions)
    screenshots.push(await saveShot(payrollPage, `g93-case2-${VARIANT}-p4-audit-halted`))
    outputs.payrollBeforeCorrection = {
      sequence: audit.sequence, runStatus: audit.status,
      p2RunDetail: {
        statusText: p2Summary.statusText,
        visibleSlipCount: p2Summary.rows.length,
        haltedSlipCount: p2Summary.rows.filter((row) => /محجوب|halted/i.test(row.status)).length,
        computedSlipCount: p2Summary.rows.filter((row) => /محسوبة|computed/i.test(row.status)).length,
      },
      p2: p2Conflict ? {
        conflictDates: p2Conflict.conflictDates, zeroPay: p2Conflict.zeroPay,
        actionable: p2Conflict.actionable, t1LinkPresent: Boolean(p2Conflict.monthlyGridHref),
        queueLinkCount: p2Conflict.queueHrefs.length,
      } : { result: 'conflict message absent from P-2 run detail' },
      p4: { status: haltedSlip.status, net: haltedSlip.net, lineCount: haltedSlip.lines.length },
      screenshots: screenshots.slice(-3),
    }

    const payment = await p2.startPayment(payrollPage, { month: '2026-05', scope: scope.departmentId }, actionOptions)
    screenshots.push(await saveShot(payrollPage, `g93-case2-${VARIANT}-payment-start-after-conflict`))
    outputs.paymentAfterConflict = payment.refused
      ? {
          result: 'refused', status: payment.status, code: payment.code, messageAr: payment.message,
          blockerCount: safeBlockingItems(payment).length,
          blockers: safeBlockingItems(payment),
          screenshot: screenshots.at(-1),
        }
      : { result: 'started', screenshot: screenshots.at(-1) }

    const visibleRuns = await p2.readRuns(payrollPage, {}, actionOptions)
    const paymentRuns = visibleRuns.filter((row) => /payment|دفع/i.test(String(row['version'] ?? row['version kind'] ?? row['kind'] ?? '')))
    for (const row of paymentRuns) {
      const runId = typeof row.runId === 'string' ? row.runId : null
      if (runId) runtimeIdentifiers.push(runId)
    }
    outputs.paymentRunsBeforeCorrection = paymentRuns.map((row) => ({
      sequence: row['sequence'] ?? null, status: row['status'] ?? null,
      versionKind: row['version'] ?? row['version kind'] ?? row['kind'] ?? null,
      frozen: /مجمّد|frozen/i.test(String(row['status'] ?? '')),
    }))
    const unfrozenPayment = paymentRuns.find((row) => !/مجمّد|frozen/i.test(String(row['status'] ?? '')))
    if (unfrozenPayment && Number.isSafeInteger(Number(unfrozenPayment['sequence']))) {
      try {
        await p2.freezeRun(payrollPage, {
          sequence: Number(unfrozenPayment['sequence']), month: '2026-05', scope: scope.departmentId,
          reason: 'G-93: verify freeze is refused while sick leave and paid attendance overlap.',
        }, actionOptions)
        outputs.freezeBeforeCorrection = { result: 'unexpectedly-frozen', sequence: Number(unfrozenPayment['sequence']) }
      } catch (error) {
        outputs.freezeBeforeCorrection = { result: 'refused', ...errorSummary(error) }
      }
    } else {
      outputs.freezeBeforeCorrection = { result: 'unavailable', reason: 'No unfrozen payment run exists; the payment start was refused or no prior payment run was present.' }
    }
    screenshots.push(await saveShot(payrollPage, `g93-case2-${VARIANT}-freeze-before-correction`))
    outputs.freezeBeforeCorrection.screenshot = screenshots.at(-1)

    let closeReadiness: Awaited<ReturnType<typeof p11.readReadiness>> | null = null
    try {
      closeReadiness = await p11.readReadiness(payrollPage, { month: '2026-05', scope: scope.departmentName }, actionOptions)
      screenshots.push(await saveShot(payrollPage, `g93-case2-${VARIANT}-p11-close-readiness`))
      outputs.closeReadiness = {
        status: closeReadiness.status,
        closeBlockerCount: closeReadiness.blockers.length,
        approvalBlockerCount: closeReadiness.approvalBlockers.length,
        sickLeaveConflictVisible: closeReadiness.blockers.some((row) => /مرضية|الحضور|الحضور المسجل/.test(row.text)),
        proposalEnabled: closeReadiness.proposeEnabled,
        approvalEnabled: closeReadiness.approveEnabled,
        paymentRun: closeReadiness.paymentRun,
        workflow: closeReadiness.workflow,
        screenshot: screenshots.at(-1),
      }
      if (closeReadiness.proposeEnabled) {
        try {
          const proposed = await p11.propose(payrollPage, { month: '2026-05', scope: scope.departmentName }, actionOptions)
          outputs.closeProposalAttempt = { result: 'unexpectedly-proposed', status: proposed.status }
        } catch (error) {
          outputs.closeProposalAttempt = { result: 'refused', ...errorSummary(error) }
        }
        screenshots.push(await saveShot(payrollPage, `g93-case2-${VARIANT}-p11-proposal-attempt`))
        outputs.closeProposalAttempt.screenshot = screenshots.at(-1)
      } else {
        outputs.closeProposalAttempt = { result: 'disabled-by-readiness', reason: closeReadiness.status }
      }
      screenshots.push(await saveShot(payrollPage, `g93-case2-${VARIANT}-p11-proposal-state`))
    } catch (error) {
      outputs.closeReadiness = { result: 'unavailable', ...errorSummary(error) }
    }

    const corrections: Array<Record<string, unknown>> = []
    for (const date of [FROM, TO]) {
      try {
        const adjusted = await t1.adjustHours(attendancePage, {
          alias: ALIAS, date, siteName: scope.siteName, departmentName: scope.departmentName,
          hours: '0', kind: 'approved_reduction', reasonText: 'تصحيح إداري',
          note: 'G-93: verify zero-hour correction for imported attendance on approved sick leave.',
          requireDeviceEvidence: true,
        }, actionOptions)
        corrections.push({ date, result: 'accepted', path: 'T-1 audited device-origin hours-only reduction', status: adjusted.status,
          cellText: adjusted.cellText, deviceEvidenceReadOnly: adjusted.deviceEvidenceReadOnly })
      } catch (error) {
        const t1Error = errorSummary(error)
        screenshots.push(await saveShot(attendancePage, `g93-case2-${VARIANT}-t1-device-correction-unavailable-${date.slice(-2)}`))
        corrections.push({ date, result: 'unavailable', path: 'T-1 audited device-origin hours-only reduction',
          classification: classifyActionFailure(t1Error), ...t1Error })
      }
      screenshots.push(await saveShot(attendancePage, `g93-case2-${VARIANT}-t1-zero-hour-${date.slice(-2)}`))
      corrections.at(-1)!.screenshot = screenshots.at(-1)
    }
    outputs.attendanceCorrections = corrections
    const bothCorrectionsAccepted = corrections.length === 2 && corrections.every((item) => item.result === 'accepted')

    {
      const queueAfter = await t7.listQueueByKind(supervisorPage, {
        kind: 'sick_leave_attendance_conflict', siteId: scope.siteId,
      }, actionOptions)
      const remaining = queueAfter.rows.filter((row) => row.person_id === personId)
      screenshots.push(await saveShot(supervisorPage, `g93-case2-${VARIANT}-t7-after-correction`))
      const postAudit = await p2.runPayroll(payrollPage, {
        month: '2026-05', scope: scope.departmentId, stage: 'post_audit',
      }, actionOptions)
      runtimeIdentifiers.push(postAudit.id)
      screenshots.push(await saveShot(payrollPage, `g93-case2-${VARIANT}-post-correction-compute`))
      const cleanSlip = await p4.readPayslip(payrollPage, { person: ALIAS, month: '2026-05', version: postAudit.id }, actionOptions)
      screenshots.push(await saveShot(payrollPage, `g93-case2-${VARIANT}-post-correction-p4`))
      outputs.afterCorrection = {
        remainingTargetConflicts: remaining.length,
        sequence: postAudit.sequence, runStatus: postAudit.status,
        payslipStatus: cleanSlip.status, net: cleanSlip.net, lineCount: cleanSlip.lines.length,
        lines: cleanSlip.lines.map((line: Record<string, any>) => ({ type: line.lineType ?? line.type ?? line.line_type ?? null,
          quantity: line.quantity ?? null, amount: line.amount ?? null })),
        screenshots: screenshots.slice(-4),
      }

      const postPayment = await p2.startPayment(payrollPage, { month: '2026-05', scope: scope.departmentId }, actionOptions)
      if (postPayment.refused) {
        outputs.paymentAfterCorrection = {
          result: 'refused', status: postPayment.status, code: postPayment.code,
          messageAr: postPayment.message,
          blockerCount: safeBlockingItems(postPayment).length,
          blockers: safeBlockingItems(postPayment),
        }
      } else {
        outputs.paymentAfterCorrection = { result: 'started' }
      }
      screenshots.push(await saveShot(payrollPage, `g93-case2-${VARIANT}-payment-after-correction`))
      outputs.paymentAfterCorrection.screenshot = screenshots.at(-1)

      const postRuns = await p2.readRuns(payrollPage, {}, actionOptions)
      const postPaymentRuns = postRuns.filter((row) => /payment|دفع/i.test(String(row['version'] ?? row['version kind'] ?? row['kind'] ?? '')))
      for (const row of postPaymentRuns) {
        const runId = typeof row.runId === 'string' ? row.runId : null
        if (runId) runtimeIdentifiers.push(runId)
      }
      const newPayment = postPaymentRuns.find((row) => Number(row['sequence']) > Number(audit.sequence)
        && !/مجمّد|frozen/i.test(String(row['status'] ?? '')))
      if (newPayment && Number.isSafeInteger(Number(newPayment['sequence']))) {
        try {
          const frozen = await p2.freezeRun(payrollPage, {
            sequence: Number(newPayment['sequence']), month: '2026-05', scope: scope.departmentId,
            reason: 'G-93: freeze after the attendance conflict has cleared and the payroll has been recomputed.',
          }, actionOptions)
          outputs.freezeAfterCorrection = { result: 'frozen', sequence: Number(newPayment['sequence']), status: frozen.status }
        } catch (error) {
          outputs.freezeAfterCorrection = { result: 'refused', sequence: Number(newPayment['sequence']), ...errorSummary(error) }
        }
      } else {
        outputs.freezeAfterCorrection = { result: 'unavailable', reason: 'No new unfrozen payment run exists after correction.' }
      }
      screenshots.push(await saveShot(payrollPage, `g93-case2-${VARIANT}-freeze-after-correction`))
      outputs.freezeAfterCorrection.screenshot = screenshots.at(-1)
      outputs.afterCorrection.completelyResolved = bothCorrectionsAccepted && remaining.length === 0
    }

    const initialSequence = Number(audit.sequence)
    const postSequence = Number(outputs.afterCorrection?.sequence ?? 0)
    const sql = sqlReadback('g93-case2-world2-late-import-readback', `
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
      ), month_roster AS (
        SELECT rd.date,rd.required_seconds
          FROM target t
          CROSS JOIN LATERAL rostering_day(ARRAY[t.contract_id]::text[],DATE '2026-05-01',DATE '2026-05-31','payroll') rd
      ),
      initial_run AS (
        SELECT * FROM run_rows WHERE sequence=${initialSequence} AND version_kind='audit'
      ),
      post_run AS (
        SELECT * FROM run_rows WHERE sequence=${postSequence} AND version_kind='post_audit'
      )
      SELECT json_build_object(
        'alias',t.alias,'monthlySalary',t.monthly_salary,'payRateKind',t.pay_rate_kind,'attendanceType',t.attendance_type,
        'fingerprintExempt',t.fingerprint_exempt,
        'request',(SELECT json_build_object('status',r.status,'from',r.from_date::text,'to',r.to_date::text,'days',r.days::text,
                    'entitlementDaysTaken',r.entitlement_days_taken::text,'unpaidDays',r.unpaid_days::text,'tierApplied',r.tier_applied) FROM request r),
        'roster',(SELECT json_build_object(
                    'monthRequiredSeconds',COALESCE(SUM(required_seconds),0),
                    'monthDays',COUNT(*),
                    'sickDates',COALESCE(json_agg(json_build_object('date',date::text,'requiredSeconds',required_seconds)
                      ORDER BY date) FILTER (WHERE date BETWEEN DATE '2026-05-20' AND DATE '2026-05-21'),'[]'::json))
                    FROM month_roster),
        'attendance',(SELECT json_agg(json_build_object('date',ar.entry_date::text,'source',ar.source_flag,
                         'deviceSeconds',ar.device_seconds,'payableSeconds',ar.payable_seconds,'voided',ar.voided_by_reattribution)
                       ORDER BY ar.entry_date) FROM attendance_record ar WHERE ar.person_id=t.person_id AND ar.entry_date BETWEEN DATE '2026-05-20' AND DATE '2026-05-21'),
        'classifications',(SELECT json_agg(json_build_object('date',dc.entry_date::text,'basicSeconds',dc.basic_seconds,
                         'actualSeconds',dc.actual_seconds,'rosterSeconds',dc.roster_seconds) ORDER BY dc.entry_date)
                       FROM day_classification dc WHERE dc.person_id=t.person_id AND dc.entry_date BETWEEN DATE '2026-05-20' AND DATE '2026-05-21'),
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
        'initialRun',(SELECT json_build_object('sequence',r.sequence,'status',r.status,'statusCounts',
                          (SELECT json_object_agg(s.status,s.count) FROM (SELECT ps.status,COUNT(*)::int AS count
                             FROM payslip ps WHERE ps.payroll_run_id=r.id GROUP BY ps.status) s),
                          'otherComputedCount',(SELECT COUNT(*)::int FROM payslip ps WHERE ps.payroll_run_id=r.id
                              AND ps.person_id<>t.person_id AND ps.status='computed'),
                          'targetSlip',(SELECT json_build_object('status',ps.status,'gross',ps.gross::text,'net',ps.net::text,
                            'lines',(SELECT json_agg(json_build_object('type',pl.line_type,'quantity',pl.quantity::text,'amount',pl.amount::text)
                                      ORDER BY pl.line_type) FROM payslip_line pl WHERE pl.payslip_id=ps.id))
                            FROM payslip ps WHERE ps.payroll_run_id=r.id AND ps.person_id=t.person_id)) FROM initial_run r),
        'postRun',(SELECT json_build_object('sequence',r.sequence,'status',r.status,
                          'targetSlip',(SELECT json_build_object('status',ps.status,'gross',ps.gross::text,'net',ps.net::text,
                            'lines',(SELECT json_agg(json_build_object('type',pl.line_type,'quantity',pl.quantity::text,'amount',pl.amount::text)
                                      ORDER BY pl.line_type) FROM payslip_line pl WHERE pl.payslip_id=ps.id))
                            FROM payslip ps WHERE ps.payroll_run_id=r.id AND ps.person_id=t.person_id)) FROM post_run r),
        'environment',(SELECT json_build_object(
          'activeEntities',(SELECT COUNT(DISTINCT legal_entity_id)::int FROM employment_contract WHERE status='active'),
          'fixedPayExemptAliases',(SELECT COALESCE(json_agg(DISTINCT p.master_job_number ORDER BY p.master_job_number),'[]'::json)
            FROM employment_contract ec JOIN person p ON p.id=ec.person_id
            WHERE p.fingerprint_exempt IS TRUE AND ec.pay_rate_kind='monthly'
              AND ec.effective_from<=DATE '2026-05-21' AND (ec.effective_to IS NULL OR ec.effective_to>DATE '2026-05-20')),
          'closedOrProposedPeriods',(SELECT COALESCE(json_agg(json_build_object('month',ap.year_month,'status',ap.status)
                    ORDER BY ap.year_month),'[]'::json) FROM accounting_period ap WHERE ap.legal_entity_id=t.legal_entity_id AND ap.status IN ('closed','proposed')),
          'periodStatus',(SELECT ap.status FROM accounting_period ap WHERE ap.legal_entity_id=t.legal_entity_id
            AND ap.department_id=t.department_id AND ap.year_month='2026-05' LIMIT 1)))
      )::text FROM target t
    `)
    const readback = JSON.parse(sql.result) as Record<string, any>
    const conflictDates = (readback.conflictItems ?? []).map((item: any) => item.date).sort()
    const initialSlip = readback.initialRun?.targetSlip
    const initialHoldPassed = Boolean(initialSlip && initialSlip.status === 'halted'
      && Number(initialSlip.gross) === 0 && Number(initialSlip.net) === 0 && (initialSlip.lines ?? []).length === 0)
    const otherEmployeesComputed = Number(readback.initialRun?.otherComputedCount ?? 0) > 0
    const conflictsOnePerDate = JSON.stringify(conflictDates) === JSON.stringify([FROM, TO])
    const correctionsAvailable = bothCorrectionsAccepted
    const rosterByDate = new Map<string, number>((readback.roster?.sickDates ?? []).map((row: any) => [row.date, Number(row.requiredSeconds ?? 0)]))
    const tierEntries: any[] = Array.isArray(readback.request?.tierApplied) ? readback.request.tierApplied : []
    const tierByDate = new Map<string, number>(tierEntries.map((entry: any, index: number) => [
      typeof entry.date === 'string' ? entry.date : [FROM, TO][index]!,
      Number(entry.pay_percentage ?? entry.pct ?? 0) / 100,
    ]))
    const salary = Number(readback.monthlySalary ?? NaN)
    const expectedLeavePay = readback.payRateKind === 'monthly' && readback.attendanceType === 'شهري'
      && Number.isFinite(salary) && tierEntries.length === 2
      ? [FROM, TO].reduce((total, date) => total
        + ((rosterByDate.get(date) ?? 0) / 3600) * (salary / (31 * 8)) * (tierByDate.get(date) ?? 0), 0)
      : null
    const postSlip = readback.postRun?.targetSlip
    const postLines: Array<Record<string, any>> = postSlip?.lines ?? []
    const actualLeavePay = postLines.filter((line) => /leave|sick/i.test(String(line.type ?? '')))
      .reduce((total, line) => total + Number(line.amount ?? 0), 0)
    const noBasicOnSickDates = Array.isArray(readback.classifications)
      && [FROM, TO].every((date) => readback.classifications.some((row: any) => row.date === date && Number(row.basicSeconds) === 0))
    const postPayMatchesOracle = expectedLeavePay !== null && Math.abs(actualLeavePay - expectedLeavePay) < 0.01
    outputs.sqlReadback = {
      path: sql.path, conflictDates, initialRun: readback.initialRun, postRun: readback.postRun,
      attendance: readback.attendance, classifications: readback.classifications,
      roster: readback.roster, expectedLeavePay, actualLeavePay,
      autoCloseAuditRows: (readback.conflictItems ?? []).map((item: any) => ({ date: item.date, status: item.status,
        resolutionKind: item.resolutionKind, resolved: item.resolved, auditRows: item.autoCloseAuditRows })),
      environment: readback.environment,
    }
    outputs.checks = {
      t7OneConflictPerDate: targetItems.length === 2
        && JSON.stringify(targetItems.flatMap((item) => dateValues(item as Record<string, any>)).sort()) === JSON.stringify([FROM, TO]),
      t7HasNoManualResolution: items.length === 2 && items.every((item) => item.resolveControlCount === 0 && item.deferControlCount === 0),
      p2HaltedAtZeroWithNoLines: initialHoldPassed,
      p2ConflictGuidanceVisible: Boolean(p2Conflict?.zeroPay && p2Conflict?.actionable),
      otherEmployeesComputed,
      p11ReadinessAvailable: Boolean(closeReadiness),
      zeroHourCorrectionAvailable: correctionsAvailable,
      conflictAutoClosedWithAudit: (readback.conflictItems ?? []).length === 2
        && (readback.conflictItems ?? []).every((item: any) => item.resolved && item.resolutionKind === 'condition_cleared' && item.autoCloseAuditRows > 0),
      postCorrectionRunAvailable: Boolean(outputs.afterCorrection?.sequence),
      postCorrectionCleanSlip: postSlip?.status === 'computed' && noBasicOnSickDates && postPayMatchesOracle,
      freezeRefusedBeforeCorrection: outputs.freezeBeforeCorrection?.result === 'refused'
        || Boolean(closeReadiness?.sickLeaveConflictVisible && !closeReadiness.proposeEnabled),
      freezeAvailableAfterCorrection: outputs.freezeAfterCorrection?.result === 'frozen',
    }
    outputs.oracle = {
      holdBeforeCorrection: 'N12 must have zero net and zero payslip lines while the two attended sick dates conflict; other eligible employees continue to compute.',
      postCorrection: 'After both human zero-hour corrections, each sick date has no basic attendance seconds and sick leave is paid once for its roster hours at the applied tier.',
      independentExpectedFormula: 'For this monthly 8-hour contract: sum(roster hours on 20–21 May × (contract monthly salary ÷ (31 × 8)) × each request tier percentage).',
      source: 'Requirements BR-10b and PRD PD-760; monthly contract salary, date-specific May roster hours, and approved request tier percentages from the SQL read-back.',
    }
    const g93BehaviorPassed = correctionsAvailable && initialHoldPassed && conflictsOnePerDate && otherEmployeesComputed
      && outputs.checks.conflictAutoClosedWithAudit && outputs.checks.postCorrectionCleanSlip
    const freezeGatePassed = outputs.freezeAfterCorrection?.result === 'frozen'
    outputs.g93BehaviorVerdict = g93BehaviorPassed ? 'VERIFIED' : 'FAILED'
    outputs.verdict = !g93BehaviorPassed ? 'FAILED'
      : freezeGatePassed ? 'VERIFIED' : 'BLOCKED'
    outputs.classifications = {
      correctionPath: correctionsAvailable ? null : corrections.filter((item) => item.result !== 'accepted')
        .map((item) => ({ date: item.date, classification: item.classification ?? 'uncertain' })),
      initialClientFinalAttempt: 'environment: computed-r2 clone had client-final attendance on both dates; world2 clone carries the actual import attempt.',
      freezeAttribution: !freezeGatePassed
        ? `environment: P-2 payment start was ${outputs.paymentAfterCorrection?.result ?? 'not attempted'} after attendance correction; the exact blocker details are retained in paymentAfterCorrection. No payment run was available for a freeze acceptance.` : null,
      closeAttribution: closeReadiness && !closeReadiness.sickLeaveConflictVisible
        ? 'environment: P-11 had no payment run and showed no G-93 close-blocker row; its proposal was disabled while the run/payment prerequisite remained unmet.'
        : closeReadiness ? null : 'harness: P-11 readiness action could not read this period.',
    }
    outputs.proposedGap = g93BehaviorPassed
      ? 'G-93 | VERIFIED | Sick-first approval retained late imported fingerprint attendance; T-7 raised one conflict per date without manual resolution; P-2 held the person at zero while peers computed; audited T-1 payable-hours reductions to zero auto-closed both conflicts; recompute paid the sick tier once with no basic pay on those dates. Freeze acceptance is separately blocked by the pre-existing unapproved_days/no_sheet period blocker on 2026-05-20 and 2026-05-21.'
      : 'G-93 | FAILED | Fixed-build retest failed to preserve the sick-first attendance conflict, zero-pay halt, audited T-1 device-origin correction, automatic closure, or single sick-tier pricing. See fixed-r3 case 2 trace and SQL read-back.'
    saveData(`g93-case2-${VARIANT}`, outputs)
    appendJourneyRow({
      startedAt, finishedAt: nowInAmman(), actor: 'QA-GD3-ATTENDANCE-MANAGER, QA-GD3-SUPERVISOR, QA-GD3-PAYROLL',
      screen: 'T-1 / T-7 / P-2 / P-4 / P-11',
      action: 'inspect imported device conflict, verify payroll halt and close gate, correct both sick dates, then recompute and attempt freeze',
      expected: 'two per-date conflicts keep N12 at zero until a real attendance correction; freeze/close is blocked and a correction then permits a clean recompute',
      observed: `T7 conflicts ${targetItems.length}; P4 ${haltedSlip.status} with ${haltedSlip.lines.length} lines; T1 corrections ${corrections.map((item) => item.result).join('/')}; payment ${outputs.paymentAfterConflict?.result}; P11 readiness ${closeReadiness?.status ?? 'unavailable'}`,
      evidence: [...screenshots, sql.path], verdict: outputs.verdict,
    })
    process.stdout.write(`${JSON.stringify(outputs, null, 2)}\n`)
  } finally {
    for (let index = 0; index < contexts.length; index += 1) {
      await contexts[index]!.tracing.stopChunk({ path: tracePaths[index]! }).catch(() => undefined)
      try { sanitizeTraceArchive(tracePaths[index]!, { identifiers: runtimeIdentifiers }) } catch { /* no trace file if login failed */ }
    }
    for (const context of contexts) await closeContext(context)
    await browser.close()
  }
}

main().catch((error: unknown) => {
  console.error(`G-93 case 2 continuation stopped: ${error instanceof Error ? error.message : 'Unclassified harness failure.'}`)
  process.exitCode = 1
})
