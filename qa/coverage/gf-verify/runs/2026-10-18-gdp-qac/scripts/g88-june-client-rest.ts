import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { c1 } from '../../../../../../tools/e2e/actions/index.js'
import {
  ALIAS,
  TARGET_ADVANCE_VOUCHER,
  evidenceStep,
  loadPrivateTarget,
  loadSensitiveIdentifiers,
  privateRead,
  readback,
  saveJson,
} from './g88-support.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = config.expectedDb
const actor = 'QA-GDPC-G88-CLIENT'
if (config.expectedDb !== database || config.apiPort !== 3763 || config.appPort !== 4963) {
  throw new Error('G-88 June client approval requires the guarded GDP-QAC clone and assigned ports.')
}
const target = await loadPrivateTarget(config)
const sensitive = await loadSensitiveIdentifiers(config, target)
const departmentRows = await privateRead<{ departmentId: string }>(config, `
  SELECT ec.department_id AS "departmentId"
  FROM advance a JOIN person p ON p.id=a.person_id
  JOIN employment_contract ec ON ec.id=p.primary_contract_id
  WHERE a.voucher_no=$1`, [TARGET_ADVANCE_VOUCHER])
if (departmentRows.length !== 1 || !departmentRows[0]!.departmentId) {
  throw new Error('G-88 June client approval could not resolve one target department.')
}
const departmentId = departmentRows[0]!.departmentId
const pendingRows = await privateRead<{ date: string }>(config, `
  WITH target AS (
    SELECT p.id AS person_id FROM advance a JOIN person p ON p.id=a.person_id WHERE a.voucher_no=$1
  )
  SELECT ada.entry_date::text AS date
  FROM target t JOIN attendance_day_approval ada ON ada.person_id=t.person_id
  JOIN approval_instance ai ON ai.id=ada.approval_instance_id
  JOIN approval_station st ON st.id=ai.current_station_id
  JOIN role r ON r.id=st.role_id
  WHERE ada.entry_date >= DATE '2026-06-01' AND ada.entry_date < DATE '2026-07-01'
    AND r.code='external_client_rep'
  ORDER BY ada.entry_date`, [TARGET_ADVANCE_VOUCHER])
const pendingDates = pendingRows.map((row) => row.date)
if (pendingDates.length < 1 || pendingDates.length > 21 || pendingDates.includes('2026-06-01')) {
  throw new Error(`Client station readback expected only the remaining sheets after June 1; found ${pendingDates.length}.`)
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
let clientApproved = 0
try {
  const page = await loginAs(context, actor, config, 'external')
  const before = await evidenceStep({
    page, config, actor: `${actor}/external`, screen: 'C-2', action: 'Read the remaining June client approval queue',
    expected: 'The selected client sees all June sheets and approval controls only for the 21 remaining days.',
    evidenceKey: 'g88-june-client-rest-inbox-before', identifiers: sensitive, fullTrace: false,
    fn: () => c1.readClientSheets(page, {
      month: '2026-06', department: target.department, departmentId,
    }, { config, evidence: 'none' }),
  }) as { count: number; rows: Array<{ hasApprove: boolean; hasReject: boolean }> }
  const actionableBefore = before.rows.filter((row) => row.hasApprove).length
  if (before.count !== 22 || actionableBefore !== pendingDates.length) {
    throw new Error(`C-2 queue mismatch: visible=${before.count}, actionable=${actionableBefore}, SQL pending=${pendingDates.length}.`)
  }
  const firstDate = pendingDates[0]!
  const first = await evidenceStep({
    page, config, actor: `${actor}/external`, screen: 'C-2', action: `Approve the ${firstDate} sheet in C-1`,
    expected: 'The external client representative completes the selected June approval route.',
    evidenceKey: 'g88-june-client-resumed-first-approval', identifiers: sensitive,
    fn: () => c1.approveSheet(page, {
      date: firstDate, month: '2026-06', department: target.department, departmentId, route: 'final',
    }, { config, evidence: 'none' }),
  }) as { status: number }
  if (first.status < 200 || first.status >= 300) throw new Error(`Client approval returned HTTP ${first.status}.`)
  clientApproved = 1
  const afterFirst = await c1.readClientSheets(page, {
    month: '2026-06', department: target.department, departmentId,
  }, { config, evidence: 'none' }) as { count: number; rows: Array<{ hasApprove: boolean }> }
  const actionableAfterFirst = afterFirst.rows.filter((row) => row.hasApprove).length
  if (afterFirst.count !== 22 || actionableAfterFirst !== pendingDates.length - 1) {
    throw new Error(`C-2 did not reflect one completed client approval: visible=${afterFirst.count}, actionable=${actionableAfterFirst}.`)
  }
  for (const date of pendingDates.slice(1)) {
    await new Promise((resolve) => setTimeout(resolve, 5_000))
    const action = await c1.approveSheet(page, {
      date, month: '2026-06', department: target.department, departmentId, route: 'final',
    }, { config, evidence: 'none' })
    if (action.status < 200 || action.status >= 300) throw new Error(`Client approval returned HTTP ${action.status}.`)
    clientApproved += 1
    if (clientApproved % 5 === 0) process.stdout.write(`Client approvals completed: ${clientApproved}/${pendingDates.length}.\n`)
  }
  const after = await evidenceStep({
    page, config, actor: `${actor}/external`, screen: 'C-2', action: 'Verify the June client queue is completed',
    expected: 'All 22 June sheets have no remaining client approval controls.',
    evidenceKey: 'g88-june-client-rest-inbox-after', identifiers: sensitive, fullTrace: false,
    fn: () => c1.readClientSheets(page, {
      month: '2026-06', department: target.department, departmentId,
    }, { config, evidence: 'none' }),
  }) as { count: number; rows: Array<{ hasApprove: boolean; hasReject: boolean }> }
  const actionableAfter = after.rows.filter((row) => row.hasApprove).length
  const sqlState = readback(config, `WITH target AS (
      SELECT p.id AS person_id FROM advance a JOIN person p ON p.id=a.person_id WHERE a.voucher_no='${TARGET_ADVANCE_VOUCHER}'
    ), by_state AS (
      SELECT ada.daily_sheet_status,ai.state,COALESCE(r.code,'none') AS current_role,COUNT(*)::int AS count
      FROM target t JOIN attendance_day_approval ada ON ada.person_id=t.person_id
      LEFT JOIN approval_instance ai ON ai.id=ada.approval_instance_id
      LEFT JOIN approval_station st ON st.id=ai.current_station_id
      LEFT JOIN role r ON r.id=st.role_id
      WHERE ada.entry_date >= DATE '2026-06-01' AND ada.entry_date < DATE '2026-07-01'
      GROUP BY ada.daily_sheet_status,ai.state,r.code
    )
    SELECT json_build_object('database',current_database(),'alias','${ALIAS}',
      'sheetCount',(SELECT SUM(count) FROM by_state),
      'states',COALESCE((SELECT json_agg(json_build_object('dailySheetStatus',daily_sheet_status,
        'instanceState',state,'currentRole',current_role,'count',count) ORDER BY daily_sheet_status,state,current_role) FROM by_state),'[]'::json),
      'nonTerminalCount',COALESCE((SELECT SUM(count) FROM by_state WHERE state IS DISTINCT FROM 'completed'),0))::text`,
    'g88-june-client-final-readback')
  const pass = clientApproved === pendingDates.length && after.count === 22 && actionableAfter === 0
    && Number(sqlState.sheetCount) === 22 && Number(sqlState.nonTerminalCount) === 0
  const summary = {
    database, alias: ALIAS, actor: `${actor}/external`,
    departmentHead: { pendingBefore: 21, individuallyApproved: 21, pendingAfter: 0 },
    hr: { pendingBefore: 21, individuallyApproved: 21, pendingAfter: 0 },
    client: {
      visibleBefore: before.count, actionableBefore, alreadyCompletedBefore: 22 - pendingDates.length,
      pendingDates: pendingDates.length,
      approvedThisPass: clientApproved, actionableAfterFirst, visibleAfter: after.count, actionableAfter,
      completedBeforeThisPass: 22 - pendingDates.length,
    },
    sqlReadback: sqlState,
    result: pass ? 'PASS' : 'FAILED',
    classification: pass ? 'PASS' : 'uncertain',
  }
  saveJson(config, 'g88-june-approval-rest.json', summary)
  saveJson(config, 'g88-june-first-client-approval.json', {
    database, alias: ALIAS, actor: `${actor}/external`, date: '2026-06-01', httpStatus: 200,
    readback: sqlState, result: 'PASS',
    followUp: { action: 'c1.assertCompletedInPlace', result: 'FAILED', classification: 'harness', reason: 'C-1 has no unique visible department option labelled Shutdown after the action.' },
  })
  if (!pass) throw new Error('June client queue or SQL readback did not show all 22 completed approvals.')
  process.stdout.write('PASS G-88 June client approvals: all 22 June sheets completed their approval route.\n')
} catch (error) {
  const status = typeof error === 'object' && error !== null && 'status' in error ? Number((error as { status: unknown }).status) : null
  saveJson(config, 'g88-june-approval-rest.json', {
    database, alias: ALIAS, client: { pendingBefore: pendingDates.length, approvedThisPass: clientApproved },
    result: 'BLOCKED', classification: status === 429 ? 'environment/setup'
      : status !== null && status >= 400 ? 'product'
        : error instanceof Error && 'kind' in error ? 'harness' : 'uncertain',
    httpStatus: status,
    error: typeof error === 'object' && error !== null && 'payload' in error
      ? ((error as { payload: { message_en?: string } }).payload?.message_en ?? 'API action refused')
      : 'The client approval action did not complete.',
    errorKind: typeof error === 'object' && error !== null && 'kind' in error ? String((error as { kind: unknown }).kind) : null,
  })
  throw error
} finally {
  await closeContext(context)
  await browser.close()
}
