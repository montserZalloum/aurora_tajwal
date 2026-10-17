import path from 'node:path'
import { p2, p4 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { assertGuardedDatabase } from '../../../../../../tools/e2e/config.js'
import { sanitizeTraceArchive } from '../../../../../../tools/e2e/evidence.js'
import {
  actionOptions, appendJourneyRow, config, nowInAmman, numericText, safeError, saveData,
  saveShot, scopeFor, sqlReadback, traceIdentifiers,
} from './g93-helpers.js'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

async function main(): Promise<void> {
  assertGuardedDatabase(config)
  if (config.expectedDb !== 'tajwal_qa_gdv3_attfirst') throw new Error('Case 3 resolution requires its assigned guarded clone.')
  const startedAt = nowInAmman()
  const scope = scopeFor('N25')
  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: 'QA-GD3-PAYROLL' })
  const tracePath = path.join(config.runDir, 'traces', 'g93-case3-resolution-role-payroll.zip')

  try {
    const page = await loginAs(context, 'QA-GD3-PAYROLL', config)
    await context.tracing.startChunk({ title: 'G-93 case 3 post-correction payroll compute and payment guard' })
    let compute: Record<string, any>
    try {
      compute = await p2.runPayroll(page, { month: '2026-05', scope: scope.departmentId, stage: 'post_audit' }, actionOptions)
    } catch (error) {
      const screenshot = await saveShot(page, 'g93-case3-post-correction-compute-refusal')
      saveData('g93-case3-post-correction-compute-refusal', { error: safeError(error), screenshot, verdict: 'FAILED' })
      throw error
    }
    const computeShot = await saveShot(page, 'g93-case3-post-correction-compute')

    const slip = await p4.readPayslip(page, { person: 'N25', month: '2026-05' }, actionOptions)
    const p4Shot = await saveShot(page, 'g93-case3-post-correction-clean-p4')

    let paymentAttempt: Record<string, any>
    try {
      const result = await p2.startPayment(page, { month: '2026-05', scope: scope.departmentId }, actionOptions)
      paymentAttempt = result.refused
        ? { result: 'refused', status: result.status, code: result.code, messageAr: result.message, detailsKeys: Object.keys(result.details as Record<string, unknown>) }
        : { result: 'started', responseKeys: Object.keys(result.response) }
    } catch (error) {
      paymentAttempt = { result: 'error', ...safeError(error) }
    }
    const paymentShot = await saveShot(page, 'g93-case3-post-correction-payment-guard')

    const sql = sqlReadback('g93-case3-rerun-readback', `
      WITH target AS (
        SELECT p.id AS person_id,p.master_job_number AS alias,ec.id AS contract_id,ec.legal_entity_id,ec.department_id,ec.pay_rate::text AS monthly_salary
          FROM person p JOIN employment_contract ec ON ec.person_id=p.id AND ec.status='active'
         WHERE p.master_job_number='N25'
         ORDER BY ec.is_primary DESC,ec.effective_from DESC LIMIT 1
      ), sick AS (
        SELECT lr.* FROM leave_request lr JOIN target t ON t.person_id=lr.person_id
         WHERE lr.from_date=DATE '2026-05-03' AND lr.to_date=DATE '2026-05-05' AND lr.status='approved'
         ORDER BY lr.requested_at DESC LIMIT 1
      ), run_rows AS (
        SELECT pr.sequence,pr.status,pr.version_kind,pr.id
          FROM payroll_run pr JOIN accounting_period ap ON ap.id=pr.accounting_period_id
         WHERE ap.legal_entity_id=(SELECT legal_entity_id FROM target)
           AND ap.department_id=(SELECT department_id FROM target)
           AND ap.year_month='2026-05'
      )
      SELECT json_build_object(
        'alias',t.alias,'monthlySalary',t.monthly_salary,
        'roster',(SELECT json_agg(json_build_object('date',rd.date::text,'requiredSeconds',rd.required_seconds) ORDER BY rd.date)
                    FROM rostering_day(ARRAY[t.contract_id]::text[],DATE '2026-05-03',DATE '2026-05-05','payroll') rd),
        'attendance',(SELECT json_agg(json_build_object('date',ar.entry_date::text,'payableSeconds',ar.payable_seconds,'source',ar.source_flag)
                                       ORDER BY ar.entry_date)
                        FROM attendance_record ar WHERE ar.person_id=t.person_id AND ar.entry_date BETWEEN DATE '2026-05-03' AND DATE '2026-05-05'),
        'sickRequest',(SELECT json_build_object('status',s.status,'days',s.days::text,'entitlementDaysTaken',s.entitlement_days_taken::text,'tierApplied',s.tier_applied) FROM sick s),
        'conflictItems',(SELECT json_agg(json_build_object('status',qi.status,'resolutionKind',qi.resolution_kind,'resolved',qi.resolved_at IS NOT NULL,
                         'autoCloseAuditRows',(SELECT COUNT(*)::int FROM audit_event ae
                           WHERE ae.entity_type='review_queue_item' AND ae.entity_id=qi.id
                             AND ae.after::text LIKE '%condition_cleared%')) ORDER BY qi.created_at)
                           FROM review_queue_item qi WHERE qi.kind='sick_leave_attendance_conflict' AND qi.person_id=t.person_id),
        'runs',(SELECT json_agg(json_build_object('sequence',r.sequence,'status',r.status,'versionKind',r.version_kind) ORDER BY r.sequence,r.version_kind) FROM run_rows r),
        'payslips',(SELECT json_agg(json_build_object('runSequence',r.sequence,'versionKind',r.version_kind,'status',ps.status,'gross',ps.gross::text,'net',ps.net::text,
                         'lines',(SELECT json_agg(json_build_object('type',pl.line_type,'quantity',pl.quantity::text,'amount',pl.amount::text) ORDER BY pl.line_type)
                                    FROM payslip_line pl WHERE pl.payslip_id=ps.id)) ORDER BY r.sequence,r.version_kind)
                      FROM run_rows r JOIN payslip ps ON ps.payroll_run_id=r.id AND ps.person_id=t.person_id)
      )::text FROM target t
    `)
    const readback = JSON.parse(sql.result) as Record<string, any>
    const expectedSickSeconds = (readback.roster ?? []).reduce((sum: number, row: any) => sum + Number(row.requiredSeconds), 0)
    const expectedSickPay = expectedSickSeconds / 3600 * Number(readback.monthlySalary) / 248
    const sickLines = slip.lines.filter((line: any) => /مرضية|sick/i.test(`${line.type} ${line.text}`))
    const sickAmount = sickLines.reduce((sum: number, line: any) => sum + numericText(String(line.amount)), 0)
    const cleanStatus = /مكتمل|محسوب|جاهز/.test(slip.status)
    const haltedBeforeResolution = (readback.payslips ?? []).filter((row: any) => row.runSequence === 1
      || (row.runSequence === 2 && row.versionKind === 'audit'))
      .every((row: any) => row.status === 'halted' && Number(row.net) === 0 && (row.lines ?? []).length === 0)
    const autoClosed = (readback.conflictItems ?? []).some((item: any) => item.status === 'resolved'
      && item.resolutionKind === 'condition_cleared' && item.resolved && item.autoCloseAuditRows > 0)
    const passed = compute.sequence > 0 && cleanStatus && sickLines.length > 0 && haltedBeforeResolution && autoClosed
      && Math.abs(sickAmount - expectedSickPay) <= 0.02
    const data = {
      case: 'G-93-3 payroll rerun and resolution', alias: 'N25',
      postCorrectionCompute: { sequence: compute.sequence, status: compute.status, screenshot: computeShot },
      postCorrectionP4: { status: slip.status, lines: slip.lines.map((line: any) => ({ type: line.type, quantity: line.quantity, rate: line.rate, amount: line.amount })), screenshot: p4Shot },
      oracle: { source: 'BR-10b + PD-760; monthly salary / 248 × roster hours × first-tier 100%', monthlySalary: readback.monthlySalary,
        rosterHoursOnSickDays: expectedSickSeconds / 3600, expectedSickPay: Number(expectedSickPay.toFixed(2)), actualSickPay: Number(sickAmount.toFixed(2)) },
      paymentStartAfterCorrection: { ...paymentAttempt, screenshot: paymentShot },
      checks: { allPreResolutionVersionsHaltedAtZeroWithNoLines: haltedBeforeResolution, conflictAutoClosedWithAudit: autoClosed, p4CleanAfterCorrection: cleanStatus },
      sqlReadback: { path: sql.path, conflictItemCount: readback.conflictItems?.length ?? 0, runCount: readback.runs?.length ?? 0 },
      verdict: passed ? 'VERIFIED' : 'FAILED',
    }
    saveData('g93-case3', data)
    appendJourneyRow({
      startedAt, finishedAt: nowInAmman(), actor: 'QA-GD3-PAYROLL', screen: 'P-2 / P-4',
      action: 'recompute after T-1 correction, inspect payslip and retry payment start',
      expected: 'pre-correction reruns remain at zero; conflict auto-closes; corrected P-4 prices sick leave once',
      observed: `P-4 ${slip.status}; sick pay ${sickAmount.toFixed(2)} vs oracle ${expectedSickPay.toFixed(2)}; payment start ${paymentAttempt.result}`,
      evidence: [computeShot, p4Shot, paymentShot, sql.path], verdict: passed ? 'VERIFIED' : 'FAILED',
    })
    process.stdout.write(`${JSON.stringify(data, null, 2)}\n`)
  } finally {
    await context.tracing.stopChunk({ path: tracePath }).catch(() => undefined)
    try { sanitizeTraceArchive(tracePath, { identifiers: traceIdentifiers }) } catch { /* preserve original trace if no archive was created */ }
    await closeContext(context)
    await browser.close()
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : 'Unclassified harness failure.'
  console.error(`G-93 case 3 resolution verification stopped: ${message}`)
  process.exitCode = 1
})
