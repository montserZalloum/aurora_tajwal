import path from 'node:path'
import { p5, t1 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { assertGuardedDatabase } from '../../../../../../tools/e2e/config.js'
import { sanitizeTraceArchive } from '../../../../../../tools/e2e/evidence.js'
import {
  actionOptions, appendJourneyRow, config, nowInAmman, personIdFor, saveData, saveShot, scopeFor, sqlReadback, traceIdentifiers,
} from './g93-helpers.js'

const ALIAS = 'N25'
const FROM = '2026-05-03'
const TO = '2026-05-05'

async function main(): Promise<void> {
  assertGuardedDatabase(config)
  if (config.expectedDb !== 'tajwal_qa_gdv3_g93_r3' || config.apiPort !== 3753 || config.appPort !== 4953) {
    throw new Error('Case 1 refusal-copy check requires the fresh guarded fixed-build clone and assigned ports.')
  }
  if (!process.env.SEED_DEFAULT_PASSWORD) throw new Error('QA seed password is missing.')

  const scope = scopeFor(ALIAS)
  const startedAt = nowInAmman()
  const browser = await launchBrowser(config)
  const attendance = await createContext(browser, { config, userId: 'QA-GD3-ATTENDANCE-MANAGER' })
  const hr = await createContext(browser, { config, userId: 'QA-GD3-HR' })
  const contexts = [attendance, hr]
  const traces = contexts.map((_, index) => path.join(config.runDir, 'traces', `g93-case1-fixed-r3-refusal-copy-role-${index + 1}.zip`))
  const identifiers = [...traceIdentifiers, personIdFor(ALIAS), scope.siteId, scope.departmentId, scope.entityId]

  try {
    const attendancePage = await loginAs(attendance, 'QA-GD3-ATTENDANCE-MANAGER', config)
    const hrPage = await loginAs(hr, 'QA-GD3-HR', config)
    await attendance.tracing.startChunk({ title: 'G-93 case 1 fixed-build attendance-first refusal copy setup' })
    await hr.tracing.startChunk({ title: 'G-93 case 1 fixed-build sick approval refusal copy' })

    const days = [FROM, '2026-05-04']
    const attendanceSetup: Array<Record<string, unknown>> = []
    for (const date of days) {
      const common = { alias: ALIAS, date, siteName: scope.siteName, departmentName: scope.departmentName }
      const before = await t1.openPersonDay(attendancePage, common, actionOptions)
      if (!before.recordId) {
        const created = await t1.createManualEntry(attendancePage, {
          ...common, clockIn: '08:00', clockOut: '16:00', reasonCode: 'خطأ إدخال — تصحيح',
          note: `G-93 case 1 fixed-build refusal-copy setup, ${ALIAS}, ${date}`,
        }, actionOptions)
        attendanceSetup.push({ date, result: 'created positive attendance', status: created.status, cellText: created.cellText })
      } else {
        attendanceSetup.push({ date, result: 'existing attendance retained', cellText: before.cellText })
      }
    }

    const request = await p5.createRequest(hrPage, {
      person: ALIAS, leaveType: 'إجازة مرضية', from: FROM, to: TO,
    }, actionOptions)
    const decision = await p5.approveRequest(hrPage, {
      person: ALIAS, requestId: request.requestId, asOf: TO,
      conditionKind: '', expectSickAttendanceConflict: true,
    }, actionOptions)
    const refusal = await p5.readSickAttendanceRefusal(hrPage, {}, actionOptions)
    const screenshot = await saveShot(hrPage, 'g93-case1-fixed-r3-refusal-copy')
    const rows = await p5.readRequests(hrPage, { person: ALIAS, asOf: TO }, actionOptions)
    const requestStatus = rows.find((row) => row.requestId === request.requestId)?.status ?? 'missing'
    const sql = sqlReadback('g93-case1-fixed-r3-refusal-readback', `
      WITH target AS (
        SELECT p.id AS person_id FROM person p WHERE p.master_job_number='${ALIAS}' LIMIT 1
      ), request AS (
        SELECT lr.status,lr.from_date,lr.to_date,lr.days
          FROM leave_request lr JOIN target t ON t.person_id=lr.person_id
         WHERE lr.id='${request.requestId}'
      )
      SELECT json_build_object(
        'request',(SELECT json_build_object('status',status,'from',from_date::text,'to',to_date::text,'days',days::text) FROM request),
        'attendance',(SELECT json_agg(json_build_object('date',ar.entry_date::text,'payableSeconds',ar.payable_seconds) ORDER BY ar.entry_date)
          FROM attendance_record ar JOIN target t ON t.person_id=ar.person_id
         WHERE ar.entry_date BETWEEN DATE '${FROM}' AND DATE '2026-05-04')
      )::text
    `)
    const readback = JSON.parse(sql.result) as Record<string, any>
    const passed = request.status >= 200 && decision.status === 409 && requestStatus === 'requested'
      && JSON.stringify(refusal.dates) === JSON.stringify(days) && refusal.actionable && !refusal.containsInternalScreenCode
      && readback.request?.status === 'requested'

    const output = {
      case: 'G-93-1 fixed-build refusal-copy spot check',
      alias: ALIAS,
      requestStatus,
      attendanceSetup,
      refusal: { status: decision.status, code: decision.errorCode, dates: refusal.dates,
        actionableArabic: refusal.actionable, containsInternalScreenCode: refusal.containsInternalScreenCode,
        messageAr: refusal.messageAr },
      screenshot,
      sqlReadback: { path: sql.path, requestStatus: readback.request?.status,
        attendance: readback.attendance?.map((row: any) => ({ date: row.date, payableSeconds: row.payableSeconds })) },
      verdict: passed ? 'VERIFIED' : 'FAILED',
    }
    saveData('g93-case1-fixed-r3-refusal-copy', output)
    appendJourneyRow({
      startedAt, finishedAt: nowInAmman(), actor: 'QA-GD3-ATTENDANCE-MANAGER, QA-GD3-HR',
      screen: 'T-1 / P-5', action: 'fixed-build spot check of attendance-first sick approval refusal copy',
      expected: 'P-5 lists only the two sorted positive-attendance dates, names the monthly attendance grid, and shows no internal code; request remains requested',
      observed: `${refusal.messageAr}; request ${requestStatus}`,
      evidence: [screenshot, sql.path], verdict: output.verdict,
    })
    process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)
  } finally {
    for (let index = 0; index < contexts.length; index += 1) {
      await contexts[index]!.tracing.stopChunk({ path: traces[index]! }).catch(() => undefined)
      try { sanitizeTraceArchive(traces[index]!, { identifiers }) } catch { /* Trace may be absent if login failed. */ }
    }
    for (const context of contexts) await closeContext(context)
    await browser.close()
  }
}

main().catch((error: unknown) => {
  console.error(`G-93 case 1 refusal-copy check stopped: ${error instanceof Error ? error.message : 'Unclassified harness failure.'}`)
  process.exitCode = 1
})
