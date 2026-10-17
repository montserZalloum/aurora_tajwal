import path from 'node:path'
import { p2, p4 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { assertGuardedDatabase } from '../../../../../../tools/e2e/config.js'
import { sanitizeTraceArchive } from '../../../../../../tools/e2e/evidence.js'
import { actionOptions, config, personIdFor, safeError, saveData, saveShot, scopeFor, sqlReadback, traceIdentifiers } from './g93-helpers.js'

const ALIAS = 'N12'

function errorDetail(error: unknown): Record<string, unknown> {
  const summary = safeError(error)
  const value = error && typeof error === 'object' ? error as Record<string, any> : {}
  const payload = value.payload && typeof value.payload === 'object' ? value.payload as Record<string, any> : {}
  const details = payload.details && typeof payload.details === 'object' ? payload.details as Record<string, any> : {}
  return { ...summary, message: error instanceof Error ? error.message : null,
    refusalReason: details.reason ?? payload.reason ?? null,
    blockers: Array.isArray(details.items) ? details.items.map((item: Record<string, any>) => ({
      kind: item.kind ?? null, dayCount: item.day_count ?? null,
      days: Array.isArray(item.days) ? item.days.map((day: Record<string, any>) => ({
        date: day.date ?? day.entry_date ?? null, reason: day.reason ?? day.halt_reason ?? null,
      })) : [],
      reasonCounts: item.reason_counts ?? null,
      reasonOwners: item.reason_owners ?? null,
      ownerRole: item.owner_role_name_ar ?? item.owner_role ?? null,
    })) : [] }
}

async function main(): Promise<void> {
  assertGuardedDatabase(config)
  if (config.expectedDb !== 'tajwal_qa_gdv3_g93_r3' || config.apiPort !== 3753 || config.appPort !== 4953) {
    throw new Error('Payment/freeze review requires the fresh guarded fixed-build clone and assigned ports.')
  }
  const scope = scopeFor(ALIAS)
  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: 'QA-GD3-PAYROLL' })
  const trace = path.join(config.runDir, 'traces', 'g93-case2-fixed-r3-payment-freeze-review-role-payroll.zip')
  const identifiers = [...traceIdentifiers, personIdFor(ALIAS), scope.siteId, scope.departmentId, scope.entityId]
  const screenshots: string[] = []
  try {
    const page = await loginAs(context, 'QA-GD3-PAYROLL', config)
    await context.tracing.startChunk({ title: 'G-93 case 2 inspect payment run blockers and attempt freeze through P-2' })
    await p2.selectPeriod(page, { month: '2026-05', scope: scope.departmentId }, actionOptions)
    const runs = await p2.readRuns(page, {}, actionOptions)
    const paymentRows = runs.filter((row) => /payment|دفع|صرف/i.test(String(row.version ?? row['version kind'] ?? row.kind ?? '')))
    const paymentRow = paymentRows.at(-1)
    if (!paymentRow?.runId) throw new Error('P-2 did not render a visible payment run after the approved-sheet start.')
    const sequence = Number(String(paymentRow.sequence ?? '').replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit))))
    if (!Number.isSafeInteger(sequence) || sequence < 1) throw new Error('P-2 payment row had no valid visible sequence.')
    identifiers.push(paymentRow.runId)

    const summary = await p2.readExistingRunSummary(page, {
      month: '2026-05', scope: scope.departmentId, versionKind: 'payment', sequence,
      returnedRunId: paymentRow.runId,
    }, actionOptions)
    const blockers = await p2.readBlockers(page, {}, actionOptions)
    const summaryShot = await saveShot(page, 'g93-case2-fixed-r3-payment-run-blockers')
    screenshots.push(summaryShot)
    const slip = await p4.readPayslip(page, { person: ALIAS, month: '2026-05' }, actionOptions)
    screenshots.push(await saveShot(page, 'g93-case2-fixed-r3-p4-payment-run-review'))

    let freeze: Record<string, unknown>
    try {
      const result = await p2.freezeRun(page, {
        runId: paymentRow.runId, sequence, month: '2026-05', scope: scope.departmentId,
        reason: 'تحقق تجميد نسخة الدفع بعد اعتماد كشوف الأيام وتصحيح الحضور المتعارض.',
      }, actionOptions)
      freeze = { result: 'frozen', status: result.status }
    } catch (error) {
      freeze = { result: 'refused-or-control-unavailable', ...errorDetail(error) }
    }
    screenshots.push(await saveShot(page, 'g93-case2-fixed-r3-payment-freeze-attempt'))
    freeze.screenshot = screenshots.at(-1)

    let apiFreezeRefusal: Record<string, unknown>
    try {
      apiFreezeRefusal = await p2.probeFreezeRefusal(page, {
        runId: paymentRow.runId, sequence, month: '2026-05', scope: scope.departmentId,
        reason: 'تحقق رفض تجميد نسخة الدفع المحجوبة بسبب صافي سالب لدى موظفين آخرين.',
        expectRefusal: {
          status: 409,
          code: 'ValidationFailed',
          messageArIncludes: 'لا يمكن تجميد إلا نسخة دفع مكتملة',
        },
      }, actionOptions)
    } catch (error) {
      apiFreezeRefusal = { result: 'probe-failed', ...errorDetail(error) }
    }
    screenshots.push(await saveShot(page, 'g93-case2-fixed-r3-payment-freeze-api-refusal'))
    apiFreezeRefusal.screenshot = screenshots.at(-1)

    const sql = sqlReadback('g93-case2-r3-payment-freeze-review-readback', `
      WITH target AS (
        SELECT p.id AS person_id,p.master_job_number AS alias,ec.legal_entity_id,ec.department_id,
               ec.pay_rate::text AS monthly_salary
          FROM person p JOIN employment_contract ec ON ec.person_id=p.id AND ec.status='active'
         WHERE p.master_job_number='${ALIAS}' ORDER BY ec.is_primary DESC,ec.effective_from DESC LIMIT 1
      ), runs AS (
        SELECT pr.id,pr.sequence,pr.status,pr.version_kind,pr.started_at
          FROM payroll_run pr JOIN accounting_period ap ON ap.id=pr.accounting_period_id
          JOIN target t ON t.legal_entity_id=ap.legal_entity_id AND t.department_id=ap.department_id
         WHERE ap.year_month='2026-05'
      ), sheets AS (
        SELECT ds.* FROM daily_sheet ds JOIN target t ON t.department_id=ds.department_id
         WHERE ds.sheet_date IN (DATE '2026-05-03',DATE '2026-05-04',DATE '2026-05-20',DATE '2026-05-21')
      )
      SELECT json_build_object(
        'paymentRuns',(SELECT json_agg(json_build_object(
                         'sequence',r.sequence,'status',r.status,
                         'targetSlip',(SELECT json_build_object('status',ps.status,'gross',ps.gross::text,'net',ps.net::text,
                           'lines',(SELECT json_agg(json_build_object('type',pl.line_type,'amount',pl.amount::text,
                             'exactAmount',pl.exact_amount::text,'quantitySeconds',pl.quantity_seconds) ORDER BY pl.line_type)
                             FROM payslip_line pl WHERE pl.payslip_id=ps.id))
                           FROM payslip ps WHERE ps.payroll_run_id=r.id AND ps.person_id=t.person_id)))
                      FROM runs r WHERE r.version_kind='payment'),
        'otherStatusCounts',(SELECT json_agg(json_build_object('status',x.status,'count',x.count) ORDER BY x.status)
          FROM (SELECT ps.status,COUNT(*)::int AS count FROM payslip ps JOIN runs r ON r.id=ps.payroll_run_id
                 WHERE r.version_kind='payment' AND ps.person_id<>t.person_id GROUP BY ps.status) x),
        'dailySheets',(SELECT json_agg(json_build_object('date',ds.sheet_date::text,'status',ds.status,
                         'approvalState',ai.state,'actionCount',(SELECT COUNT(*)::int FROM approval_action aa
                           WHERE aa.subject_kind='daily_sheet' AND aa.subject_ref=ds.id)) ORDER BY ds.sheet_date)
                      FROM sheets ds LEFT JOIN approval_instance ai ON ai.daily_sheet_id=ds.id),
        'targetAttendance',(SELECT json_agg(json_build_object('date',ar.entry_date::text,'deviceSeconds',ar.device_seconds,
                         'payableSeconds',ar.payable_seconds) ORDER BY ar.entry_date)
          FROM attendance_record ar JOIN target t2 ON t2.person_id=ar.person_id
         WHERE ar.entry_date BETWEEN DATE '2026-05-20' AND DATE '2026-05-21'),
        'targetConflicts',(SELECT json_agg(json_build_object('date',qi.subject_ref->>'entry_date','status',qi.status,
                         'resolutionKind',qi.resolution_kind) ORDER BY qi.subject_ref->>'entry_date')
          FROM review_queue_item qi JOIN target t2 ON t2.person_id=qi.person_id
         WHERE qi.kind='sick_leave_attendance_conflict')
      )::text FROM target t
    `)
    const readback = JSON.parse(sql.result) as Record<string, any>
    const output = {
      case: 'G-93-2 payment run halt and freeze review after no_sheet chain approval', alias: ALIAS,
      visiblePaymentRun: { sequence, status: paymentRow.status, version: paymentRow.version ?? paymentRow['version kind'] ?? null },
      p2RunSummary: { visibleSlipCount: summary.visibleRows, statusText: summary.statusText,
        statusCounts: summary.payslipApi.rows.reduce((counts: Record<string, number>, row: Record<string, any>) => {
          const status = String(row.status ?? 'unknown'); counts[status] = (counts[status] ?? 0) + 1; return counts
        }, {}),
        targetRows: summary.payslipApi.rows.filter((row: Record<string, any>) => row.alias === ALIAS || row.person === ALIAS),
      },
      blockers, p4Target: { status: slip.status, net: slip.net, lineCount: slip.lines.length,
        lines: slip.lines.map((line) => ({ type: line.type, quantity: line.quantity, amount: line.amount })) },
      freeze, apiFreezeRefusal, sqlReadback: { path: sql.path, paymentRuns: readback.paymentRuns,
        otherStatusCounts: readback.otherStatusCounts, dailySheets: readback.dailySheets,
        targetAttendance: readback.targetAttendance,
        targetConflicts: readback.targetConflicts },
      screenshots,
      verdict: freeze.result === 'frozen' ? 'VERIFIED' : 'BLOCKED',
      classification: freeze.result === 'frozen' ? null : 'environment',
    }
    saveData('g93-case2-r3-payment-freeze-review', output)
    process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)
  } finally {
    await context.tracing.stopChunk({ path: trace }).catch(() => undefined)
    try { sanitizeTraceArchive(trace, { identifiers }) } catch { /* trace may be absent if login failed */ }
    await closeContext(context)
    await browser.close()
  }
}

main().catch((error: unknown) => {
  console.error(`G-93 payment/freeze review stopped: ${error instanceof Error ? error.message : 'Unclassified harness failure.'}`)
  process.exitCode = 1
})
