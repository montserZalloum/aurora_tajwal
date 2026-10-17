import path from 'node:path'
import { c1, p2, p4, t16, t2 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { assertGuardedDatabase } from '../../../../../../tools/e2e/config.js'
import { executePsql } from '../../../../../../tools/e2e/db.js'
import { sanitizeTraceArchive } from '../../../../../../tools/e2e/evidence.js'
import {
  actionOptions, appendJourneyRow, config, nowInAmman, personIdFor, safeError, saveData, saveShot,
  scopeFor, sqlReadback, traceIdentifiers,
} from './g93-helpers.js'

const ALIAS = 'N12'
const DATES = ['2026-05-20', '2026-05-21'] as const
const CASE1_SPOTCHECK_DATES = ['2026-05-03', '2026-05-04'] as const

function safeBlockers(payment: Awaited<ReturnType<typeof p2.startPayment>>): Array<Record<string, unknown>> {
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

function addResponseIds(value: unknown, identifiers: string[]): void {
  const text = JSON.stringify(value)
  identifiers.push(...(text.match(/[0-9A-HJKMNP-TV-Z]{26}/g) ?? []))
}

function classifyError(summary: Record<string, unknown>): 'product' | 'harness' | 'environment' | 'uncertain' {
  if (summary.code === 'BlockingItems') return 'environment'
  if (['API_NON_2XX', 'VISIBLE_ERROR', 'UI_FEEDBACK_MISMATCH'].includes(String(summary.kind))) return 'product'
  if (['SELECTOR_NOT_FOUND', 'SELECTOR_AMBIGUOUS', 'TIMEOUT', 'BROWSER', 'NAVIGATION', 'AUTOMATION', 'CONFIGURATION', 'EVIDENCE', 'IO'].includes(String(summary.kind))) return 'harness'
  return 'uncertain'
}

async function main(): Promise<void> {
  assertGuardedDatabase(config)
  if (config.expectedDb !== 'tajwal_qa_gdv3_g93_r3' || config.apiPort !== 3753 || config.appPort !== 4953) {
    throw new Error('G-93 daily-sheet approval and freeze continuation requires the fresh guarded fixed-build clone and assigned ports.')
  }
  if (!process.env.SEED_DEFAULT_PASSWORD) throw new Error('QA seed password is missing.')

  const scope = scopeFor(ALIAS)
  const clientName = executePsql(config, `SELECT c.name_ar FROM client c JOIN site s ON s.client_id=c.id WHERE s.id='${scope.siteId}' LIMIT 1`, {
    applicationName: 'tajwal-gdqa3-g93-client-scope',
  })
  if (!clientName) throw new Error('The active Maint May site has no client name for the approval route.')
  const startedAt = nowInAmman()
  const browser = await launchBrowser(config)
  const supervisor = await createContext(browser, { config, userId: 'QA-GD3-SUPERVISOR' })
  const departmentHead = await createContext(browser, { config, userId: 'QA-GD3-DEPARTMENT-HEAD' })
  const hr = await createContext(browser, { config, userId: 'QA-GD3-HR' })
  const client = await createContext(browser, { config, userId: 'QA-GD3-CLIENT', realm: 'external' })
  const payroll = await createContext(browser, { config, userId: 'QA-GD3-PAYROLL' })
  const contexts = [supervisor, departmentHead, hr, client, payroll]
  const tracePaths = contexts.map((_, index) => path.join(config.runDir, 'traces', `g93-case2-fixed-r3-approval-role-${index + 1}.zip`))
  const identifiers = [...traceIdentifiers, personIdFor(ALIAS), scope.siteId, scope.departmentId, scope.entityId, clientName]
  const screenshots: string[] = []
  const outputs: Record<string, any> = {
    case: 'G-93-2 fixed-build T-2 approval of the two no_sheet day sheets, payment start and freeze',
    alias: ALIAS,
    preApprovalBlocker: {
      kind: 'unapproved_days', reason: 'no_sheet', dates: [...DATES], owner: 'payroll_accountant',
      source: 'P-2 409 BlockingItems before and after the T-1 corrections; see g93-case2-r3-blocker.json and fixed-r3 continuation.',
    },
    secondaryBlocker: {
      dates: [...CASE1_SPOTCHECK_DATES],
      reason: 'no_sheet',
      origin: 'The separate fixed-build Case 1 refusal-copy spot check created positive N25 attendance on these two dates in the same clone; this continuation will clear those QA setup sheets through the same full T-2 approval chain.',
    },
    g93VariablesBeforeSheetApproval: {
      sickRequestApproved: true,
      importedDeviceAttendanceKept: true,
      t1PayableHours: { '2026-05-20': 0, '2026-05-21': 0 },
      conflictItemsAutoClosed: true,
    },
  }

  try {
    const supervisorPage = await loginAs(supervisor, 'QA-GD3-SUPERVISOR', config)
    const headPage = await loginAs(departmentHead, 'QA-GD3-DEPARTMENT-HEAD', config)
    const hrPage = await loginAs(hr, 'QA-GD3-HR', config)
    const clientPage = await loginAs(client, 'QA-GD3-CLIENT', config, 'external')
    const payrollPage = await loginAs(payroll, 'QA-GD3-PAYROLL', config)
    const titles = [
      'G-93 case 2 T-2 daily-sheet submission as site supervisor',
      'G-93 case 2 T-16 department-head approval',
      'G-93 case 2 T-16 HR approval',
      'G-93 case 2 C-1 client approval',
      'G-93 case 2 P-2 payment start, P-4 read-back and freeze',
    ]
    for (let index = 0; index < contexts.length; index += 1) {
      await contexts[index]!.tracing.startChunk({ title: titles[index]! })
    }

    const approvals: Array<Record<string, unknown>> = []
    for (const date of [...DATES, ...CASE1_SPOTCHECK_DATES]) {
      const sheetKey = { date, site: scope.siteName, department: scope.departmentName }
      const before = await t2.readApprovalStrip(supervisorPage, sheetKey, actionOptions)
      if (before.status.includes('مقفل') && before.path.includes('مكتمل')) {
        screenshots.push(await saveShot(supervisorPage, `g93-case2-fixed-r3-t2-sheet-approved-${date.slice(-2)}`))
        approvals.push({ date, result: 'already fully approved through the configured chain', readinessBlockers: 0,
          actionStatuses: [], approvalStatus: before.status, approvalPath: before.path, screenshot: screenshots.at(-1) })
        continue
      }
      const ready = await t2.readDailySheetReadiness(supervisorPage, sheetKey, actionOptions)
      if (!ready.ready || ready.blockers.length) throw new Error(`T-2 day ${date} is no longer ready for its configured approval chain.`)
      const submitted = await t2.signAndSend(supervisorPage, { ...sheetKey, route: 'final' }, actionOptions)
      addResponseIds(submitted, identifiers)
      const headAction = await t16.approve(headPage, {
        date, client: clientName, site: scope.siteName, department: scope.departmentName, route: 'final',
      }, actionOptions)
      addResponseIds(headAction, identifiers)
      const hrAction = await t16.approve(hrPage, {
        date, client: clientName, site: scope.siteName, department: scope.departmentName, route: 'final',
      }, actionOptions)
      addResponseIds(hrAction, identifiers)
      const clientAction = await c1.approveSheet(clientPage, {
        date, department: scope.departmentName, departmentId: scope.departmentId, route: 'final',
      }, actionOptions)
      addResponseIds(clientAction, identifiers)
      const strip = await t2.readApprovalStrip(supervisorPage, sheetKey, actionOptions)
      screenshots.push(await saveShot(supervisorPage, `g93-case2-fixed-r3-t2-sheet-approved-${date.slice(-2)}`))
      approvals.push({ date, readinessBlockers: ready.blockers.length,
        actionStatuses: [submitted.status, headAction.status, hrAction.status, clientAction.status],
        approvalStatus: strip.status, approvalPath: strip.path, screenshot: screenshots.at(-1) })
    }
    outputs.dailySheetApprovals = approvals

    const payment = await p2.startPayment(payrollPage, { month: '2026-05', scope: scope.departmentId }, actionOptions)
    screenshots.push(await saveShot(payrollPage, 'g93-case2-fixed-r3-payment-start-after-sheets'))
    if (payment.refused) {
      outputs.paymentStart = { result: 'refused', status: payment.status, code: payment.code,
        messageAr: payment.message, blockers: safeBlockers(payment), screenshot: screenshots.at(-1) }
    } else {
      outputs.paymentStart = { result: 'started', responseKeys: Object.keys(payment.response), screenshot: screenshots.at(-1) }
      addResponseIds(payment.response, identifiers)
      const paymentPayload = payment.response as Record<string, any>
      let paymentRunId = String(paymentPayload.run_id ?? paymentPayload.id ?? '')
      let paymentSequence = Number(paymentPayload.sequence ?? paymentPayload.run?.sequence ?? 0)
      const visibleRuns = await p2.readRuns(payrollPage, {}, actionOptions)
      const paymentRows = visibleRuns.filter((row) => /payment|دفع/i.test(String(row['version'] ?? row['version kind'] ?? row['kind'] ?? '')))
      const selectedRun = paymentRows.find((row) => row.runId === paymentRunId)
        ?? paymentRows.filter((row) => !/مجمّد|frozen/i.test(String(row.status ?? ''))).at(-1)
      if (selectedRun) {
        paymentRunId = typeof selectedRun.runId === 'string' ? selectedRun.runId : paymentRunId
        paymentSequence = Number(selectedRun.sequence ?? paymentSequence)
      }
      if (!paymentRunId || !Number.isSafeInteger(paymentSequence) || paymentSequence < 1) {
        throw new Error('P-2 did not expose the started payment run identity and sequence for freeze.')
      }
      outputs.paymentRun = { sequence: paymentSequence, visibleStatus: selectedRun?.status ?? null,
        visibleVersionKind: selectedRun?.version ?? selectedRun?.['version kind'] ?? null }

      const payslip = await p4.readPayslip(payrollPage, { person: ALIAS, month: '2026-05' }, actionOptions)
      screenshots.push(await saveShot(payrollPage, 'g93-case2-fixed-r3-p4-payment-slip-before-freeze'))
      outputs.paymentPayslip = { status: payslip.status, net: payslip.net, lineCount: payslip.lines.length,
        selectedVersion: payslip.version, leaveLines: payslip.lines.filter((line) => /مرضية|leave_pay|sick/i.test(String(line.type ?? line.text ?? ''))),
        screenshot: screenshots.at(-1) }

      try {
        const frozen = await p2.freezeRun(payrollPage, {
          runId: paymentRunId, sequence: paymentSequence, month: '2026-05', scope: scope.departmentId,
          reason: 'اعتماد كشفي الدوام بعد تصحيح الحضور المتعارض؛ تحقق قفل نسخة الدفع بعد إغلاق التعارض.',
        }, actionOptions)
        outputs.freeze = { result: 'frozen', sequence: paymentSequence, status: frozen.status }
      } catch (error) {
        outputs.freeze = { result: 'refused-or-failed', ...safeError(error) }
      }
      screenshots.push(await saveShot(payrollPage, 'g93-case2-fixed-r3-payment-frozen'))
      outputs.freeze.screenshot = screenshots.at(-1)
    }

    const sql = sqlReadback('g93-case2-r3-final-readback', `
      WITH target AS (
        SELECT p.id AS person_id,p.master_job_number AS alias,ec.id AS contract_id,ec.legal_entity_id,ec.department_id,
               ec.pay_rate::text AS monthly_salary,ec.pay_rate_kind,ec.attendance_type
          FROM person p JOIN employment_contract ec ON ec.person_id=p.id AND ec.status='active'
         WHERE p.master_job_number='${ALIAS}'
         ORDER BY ec.is_primary DESC,ec.effective_from DESC LIMIT 1
      ), request AS (
        SELECT lr.* FROM leave_request lr JOIN target t ON t.person_id=lr.person_id
         WHERE lr.from_date=DATE '2026-05-20' AND lr.to_date=DATE '2026-05-21'
         ORDER BY lr.requested_at DESC LIMIT 1
      ), sheets AS (
        SELECT ds.* FROM daily_sheet ds JOIN target t ON t.department_id=ds.department_id
         WHERE ds.sheet_date IN (DATE '2026-05-03',DATE '2026-05-04',DATE '2026-05-20',DATE '2026-05-21')
      ), runs AS (
        SELECT pr.id,pr.sequence,pr.status,pr.version_kind,pr.started_at
          FROM payroll_run pr JOIN accounting_period ap ON ap.id=pr.accounting_period_id
          JOIN target t ON t.legal_entity_id=ap.legal_entity_id AND t.department_id=ap.department_id
         WHERE ap.year_month='2026-05'
      )
      SELECT json_build_object(
        'alias',t.alias,'monthlySalary',t.monthly_salary,'payRateKind',t.pay_rate_kind,'attendanceType',t.attendance_type,
        'request',(SELECT json_build_object('status',r.status,'days',r.days::text,'entitlementDaysTaken',r.entitlement_days_taken::text,
                     'unpaidDays',r.unpaid_days::text,'tierApplied',r.tier_applied) FROM request r),
        'attendance',(SELECT json_agg(json_build_object('date',ar.entry_date::text,'source',ar.source_flag,
                         'deviceSeconds',ar.device_seconds,'payableSeconds',ar.payable_seconds,
                         'adjustments',COALESCE((SELECT json_agg(json_build_object('kind',aa.kind,'toSeconds',aa.to_seconds) ORDER BY aa.seq)
                           FROM attendance_adjustment aa WHERE aa.attendance_record_id=ar.id),'[]'::json)) ORDER BY ar.entry_date)
                      FROM attendance_record ar JOIN target t2 ON t2.person_id=ar.person_id
                     WHERE ar.entry_date BETWEEN DATE '2026-05-20' AND DATE '2026-05-21'),
        'classifications',(SELECT json_agg(json_build_object('date',dc.entry_date::text,'basicSeconds',dc.basic_seconds,
                         'actualSeconds',dc.actual_seconds,'rosterSeconds',dc.roster_seconds) ORDER BY dc.entry_date)
                       FROM day_classification dc JOIN target t2 ON t2.person_id=dc.person_id
                      WHERE dc.entry_date BETWEEN DATE '2026-05-20' AND DATE '2026-05-21'),
        'conflicts',(SELECT json_agg(json_build_object('date',qi.subject_ref->>'entry_date','status',qi.status,
                        'resolutionKind',qi.resolution_kind,'autoCloseAuditRows',(SELECT COUNT(*)::int FROM audit_event ae
                          WHERE ae.entity_type='review_queue_item' AND ae.entity_id=qi.id
                            AND ae.after::text LIKE '%condition_cleared%')) ORDER BY qi.subject_ref->>'entry_date')
                      FROM review_queue_item qi JOIN target t2 ON t2.person_id=qi.person_id
                     WHERE qi.kind='sick_leave_attendance_conflict'),
        'dailySheets',(SELECT json_agg(json_build_object('date',ds.sheet_date::text,'status',ds.status,
                         'approvalState',ai.state,'actionCount',(SELECT COUNT(*)::int FROM approval_action aa
                           WHERE aa.subject_kind='daily_sheet' AND aa.subject_ref=ds.id)) ORDER BY ds.sheet_date)
                      FROM sheets ds LEFT JOIN approval_instance ai ON ai.daily_sheet_id=ds.id),
        'runs',(SELECT json_agg(json_build_object('sequence',r.sequence,'kind',r.version_kind,'status',r.status,
                         'targetSlip',(SELECT json_build_object('status',ps.status,'gross',ps.gross::text,'net',ps.net::text,
                           'lines',(SELECT json_agg(json_build_object('type',pl.line_type,'quantity',pl.quantity::text,'amount',pl.amount::text)
                                     ORDER BY pl.line_type) FROM payslip_line pl WHERE pl.payslip_id=ps.id))
                           FROM payslip ps WHERE ps.payroll_run_id=r.id AND ps.person_id=t.person_id)) ORDER BY r.started_at)
                      FROM runs r),
        'periodStatus',(SELECT ap.status FROM accounting_period ap JOIN target t2
                          ON t2.legal_entity_id=ap.legal_entity_id AND t2.department_id=ap.department_id
                         WHERE ap.year_month='2026-05' LIMIT 1)
      )::text FROM target t
    `)
    const readback = JSON.parse(sql.result) as Record<string, any>
    const approvalSheetsPass = DATES.every((date) => (readback.dailySheets ?? []).some((sheet: any) =>
      sheet.date === date && sheet.actionCount >= 4 && sheet.approvalState === 'completed'))
    const case1SetupSheetsPass = CASE1_SPOTCHECK_DATES.every((date) => (readback.dailySheets ?? []).some((sheet: any) =>
      sheet.date === date && sheet.actionCount >= 4 && sheet.approvalState === 'completed'))
    const approvedLeavePass = readback.request?.status === 'approved'
      && Number(readback.request?.entitlementDaysTaken) === 2
      && Number(readback.request?.unpaidDays) === 0
    const attendancePass = [
      { date: DATES[0], deviceSeconds: 28800, payableSeconds: 0 },
      { date: DATES[1], deviceSeconds: 28800, payableSeconds: 0 },
    ].every((expected) => (readback.attendance ?? []).some((row: any) => row.date === expected.date
      && row.source === 'آلي' && Number(row.deviceSeconds) === expected.deviceSeconds
      && Number(row.payableSeconds) === expected.payableSeconds
      && (row.adjustments ?? []).some((adjustment: any) => adjustment.kind === 'approved_reduction' && Number(adjustment.toSeconds) === 0)))
    const noBasicOnSickDates = [DATES[0], DATES[1]].every((date) =>
      (readback.classifications ?? []).some((row: any) => row.date === date && Number(row.basicSeconds) === 0))
    const paymentRunData = (readback.runs ?? []).filter((run: any) => run.kind === 'payment').at(-1)
    const targetPaymentSlip = paymentRunData?.targetSlip
    const leaveAmount = (targetPaymentSlip?.lines ?? []).filter((line: any) => line.type === 'leave_pay')
      .reduce((sum: number, line: any) => sum + Number(line.amount), 0)
    const expectedLeave = 2 * 8 * 400 / 248
    const paymentPricingPass = targetPaymentSlip?.status === 'computed' && noBasicOnSickDates
      && Math.abs(leaveAmount - expectedLeave) < 0.01
    const conflictsClosed = (readback.conflicts ?? []).length === 2
      && (readback.conflicts ?? []).every((item: any) => item.status === 'resolved'
        && item.resolutionKind === 'condition_cleared' && item.autoCloseAuditRows > 0)
    const freezePassed = outputs.freeze?.result === 'frozen' && paymentRunData?.status === 'frozen'
    const passed = approvals.length === 4 && approvals.every((item) => (item.actionStatuses as number[]).every((status) => status === 0 || status >= 200 && status < 300))
      && approvalSheetsPass && case1SetupSheetsPass && approvedLeavePass && attendancePass && conflictsClosed && paymentPricingPass && freezePassed
    outputs.sqlReadback = {
      path: sql.path, runRows: readback.runs, dailySheets: readback.dailySheets,
      request: readback.request, attendance: readback.attendance, classifications: readback.classifications,
      conflicts: readback.conflicts, expectedLeavePay: expectedLeave, actualLeavePay: leaveAmount,
      periodStatus: readback.periodStatus,
    }
    outputs.checks = { approvalSheetsPass, case1SetupSheetsPass, approvedLeavePass, attendancePass, conflictsClosed,
      noBasicOnSickDates, paymentPricingPass, paymentFrozen: freezePassed }
    outputs.verdict = passed ? 'VERIFIED' : outputs.paymentStart?.result === 'refused' ? 'BLOCKED' : 'FAILED'
    outputs.classifications = outputs.verdict === 'BLOCKED'
      ? [{ classification: 'environment', reason: 'A P-2 BlockingItems response still prevents payment start after full T-2 approval.' }]
      : outputs.verdict === 'FAILED' ? [{ classification: classifyError(outputs.freeze ?? {}), reason: 'See the approval action statuses, freeze response and final SQL read-back.' }] : []
    outputs.freezePair = {
      priorRefusal: 'P-2 startPayment 409 BlockingItems occurred before T-2 approval while no payment run existed; freeze refusal was impossible on a nonexistent payment run.',
      acceptance: outputs.freeze?.result ?? 'unavailable',
    }
    outputs.oracle = {
      independentExpectedLeavePay: '2 × 8h × ($400 ÷ 248h) = $25.8064516; displayed and persisted to four decimals as $25.8065.',
      source: 'BR-10b and PD-760 with the contract salary, approved 100% tier, and May roster hours read independently from the database.',
    }
    saveData('g93-case2-fixed-r3-approval-freeze', outputs)
    appendJourneyRow({
      startedAt, finishedAt: nowInAmman(), actor: 'QA-GD3-SUPERVISOR, QA-GD3-DEPARTMENT-HEAD, QA-GD3-HR, QA-GD3-CLIENT, QA-GD3-PAYROLL',
      screen: 'T-2 / T-16 / C-1 / P-2 / P-4',
      action: 'approve both open daily sheets through the configured chain, start payment and freeze the clean run',
      expected: 'clear only the two no_sheet approval gates, preserve the approved sick request and corrected device attendance, then compute and freeze the person once',
      observed: `daily sheets ${approvals.map((item) => item.approvalStatus).join('/')}; payment ${outputs.paymentStart?.result}; freeze ${outputs.freeze?.result ?? 'unavailable'}; G-93 checks ${JSON.stringify(outputs.checks ?? {})}`,
      evidence: [...screenshots, sql.path], verdict: outputs.verdict,
    })
    process.stdout.write(`${JSON.stringify(outputs, null, 2)}\n`)
  } finally {
    for (let index = 0; index < contexts.length; index += 1) {
      await contexts[index]!.tracing.stopChunk({ path: tracePaths[index]! }).catch(() => undefined)
      try { sanitizeTraceArchive(tracePaths[index]!, { identifiers }) } catch { /* trace may be absent if login failed */ }
    }
    for (const context of contexts) await closeContext(context)
    await browser.close()
  }
}

main().catch((error: unknown) => {
  console.error(`G-93 approval/freeze continuation stopped: ${error instanceof Error ? error.message : 'Unclassified harness failure.'}`)
  process.exitCode = 1
})
