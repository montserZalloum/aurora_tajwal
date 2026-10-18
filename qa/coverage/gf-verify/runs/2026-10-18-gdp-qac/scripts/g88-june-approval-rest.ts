import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { c1, t16 } from '../../../../../../tools/e2e/actions/index.js'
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
const actors = {
  head: 'QA-GDPC-G88-DEPARTMENT-HEAD',
  hr: 'QA-GDPC-G88-HR',
  client: 'QA-GDPC-G88-CLIENT',
}
const dates = [
  '2026-06-01', '2026-06-02', '2026-06-03', '2026-06-04',
  '2026-06-07', '2026-06-08', '2026-06-09', '2026-06-10', '2026-06-11',
  '2026-06-14', '2026-06-15', '2026-06-16', '2026-06-17', '2026-06-18',
  '2026-06-21', '2026-06-22', '2026-06-23', '2026-06-24', '2026-06-25',
  '2026-06-28', '2026-06-29', '2026-06-30',
]
const firstDate = dates[0]!
const remainingDates = dates.slice(1)
if (config.expectedDb !== database || config.apiPort !== 3763 || config.appPort !== 4963 || dates.length !== 22) {
  throw new Error('G-88 June approval requires the guarded GDP-QAC clone, assigned ports, and 22 June workdays.')
}
const target = await loadPrivateTarget(config)
const sensitive = await loadSensitiveIdentifiers(config, target)
const departmentRows = await privateRead<{ departmentId: string }>(config, `
  SELECT ec.department_id AS "departmentId"
  FROM advance a JOIN person p ON p.id=a.person_id
  JOIN employment_contract ec ON ec.id=p.primary_contract_id
  WHERE a.voucher_no=$1`, [TARGET_ADVANCE_VOUCHER])
if (departmentRows.length !== 1 || !departmentRows[0]!.departmentId) {
  throw new Error('G-88 June approval could not resolve one target department for the client portal.')
}
const departmentId = departmentRows[0]!.departmentId
const browser = await launchBrowser(config)
const results: Record<string, unknown> = { database, alias: ALIAS, workdayCount: dates.length }
let headContext: Awaited<ReturnType<typeof createContext>> | undefined
let hrContext: Awaited<ReturnType<typeof createContext>> | undefined
let clientContext: Awaited<ReturnType<typeof createContext>> | undefined
try {
  headContext = await createContext(browser, { config, userId: actors.head })
  const headPage = await loginAs(headContext, actors.head, config)
  const headBefore = await evidenceStep({
    page: headPage, config, actor: actors.head, screen: 'T-16', action: 'Read the remaining June department-head queue',
    expected: 'The department head sees the 21 June sheets other than June 1, already advanced to HR.',
    evidenceKey: 'g88-june-head-rest-inbox-before', identifiers: sensitive, fullTrace: false,
    fn: () => t16.readInbox(headPage, {
      site: target.site, department: target.department, from: firstDate, to: dates.at(-1),
    }, { config, evidence: 'none' }),
  }) as { pendingCount: number; returnedCount: number }
  if (headBefore.pendingCount !== remainingDates.length || headBefore.returnedCount !== 0) {
    throw new Error(`Department-head queue mismatch: pending=${headBefore.pendingCount}, returned=${headBefore.returnedCount}.`)
  }
  let headApproved = 0
  try {
    for (const date of remainingDates) {
      const action = await t16.approve(headPage, {
        date, site: target.site, department: target.department, route: 'final',
      }, { config, evidence: 'none' })
      if (action.status < 200 || action.status >= 300) throw new Error(`Department-head approval returned HTTP ${action.status}.`)
      headApproved += 1
      if (headApproved % 5 === 0) process.stdout.write(`Department-head approvals completed: ${headApproved}/${remainingDates.length}.\n`)
    }
  } catch (error) {
    saveJson(config, 'g88-june-approval-rest.json', {
      ...results, stage: 'department_head', headApproved, expectedHeadApprovals: remainingDates.length,
      result: 'BLOCKED', classification: error instanceof Error && 'kind' in error ? 'harness' : 'uncertain',
      errorKind: typeof error === 'object' && error !== null && 'kind' in error ? String((error as { kind: unknown }).kind) : null,
    })
    throw error
  }
  const headAfter = await evidenceStep({
    page: headPage, config, actor: actors.head, screen: 'T-16', action: 'Verify the June department-head queue is empty',
    expected: 'All 22 June workday sheets have advanced beyond the department-head station.',
    evidenceKey: 'g88-june-head-rest-inbox-after', identifiers: sensitive, fullTrace: false,
    fn: () => t16.readInbox(headPage, {
      site: target.site, department: target.department, from: firstDate, to: dates.at(-1),
    }, { config, evidence: 'none' }),
  }) as { pendingCount: number; returnedCount: number }
  results.departmentHead = { pendingBefore: headBefore.pendingCount, approved: headApproved, pendingAfter: headAfter.pendingCount, returnedAfter: headAfter.returnedCount }
  await closeContext(headContext)
  headContext = undefined

  hrContext = await createContext(browser, { config, userId: actors.hr })
  const hrPage = await loginAs(hrContext, actors.hr, config)
  const hrBefore = await evidenceStep({
    page: hrPage, config, actor: actors.hr, screen: 'T-16', action: 'Read the remaining June HR queue',
    expected: 'HR sees the 21 sheets other than June 1, already advanced to the client representative.',
    evidenceKey: 'g88-june-hr-rest-inbox-before', identifiers: sensitive, fullTrace: false,
    fn: () => t16.readInbox(hrPage, {
      site: target.site, department: target.department, from: firstDate, to: dates.at(-1),
    }, { config, evidence: 'none' }),
  }) as { pendingCount: number; returnedCount: number }
  if (hrBefore.pendingCount !== remainingDates.length || hrBefore.returnedCount !== 0) {
    throw new Error(`HR queue mismatch: pending=${hrBefore.pendingCount}, returned=${hrBefore.returnedCount}.`)
  }
  let hrApproved = 0
  try {
    for (const date of remainingDates) {
      const action = await t16.approve(hrPage, {
        date, site: target.site, department: target.department, route: 'final',
      }, { config, evidence: 'none' })
      if (action.status < 200 || action.status >= 300) throw new Error(`HR approval returned HTTP ${action.status}.`)
      hrApproved += 1
      if (hrApproved % 5 === 0) process.stdout.write(`HR approvals completed: ${hrApproved}/${remainingDates.length}.\n`)
    }
  } catch (error) {
    saveJson(config, 'g88-june-approval-rest.json', {
      ...results, stage: 'hr', headApproved, hrApproved, expectedHrApprovals: remainingDates.length,
      result: 'BLOCKED', classification: error instanceof Error && 'kind' in error ? 'harness' : 'uncertain',
      errorKind: typeof error === 'object' && error !== null && 'kind' in error ? String((error as { kind: unknown }).kind) : null,
    })
    throw error
  }
  const hrAfter = await evidenceStep({
    page: hrPage, config, actor: actors.hr, screen: 'T-16', action: 'Verify the June HR queue is empty',
    expected: 'All 22 June workday sheets have advanced beyond the HR station.',
    evidenceKey: 'g88-june-hr-rest-inbox-after', identifiers: sensitive, fullTrace: false,
    fn: () => t16.readInbox(hrPage, {
      site: target.site, department: target.department, from: firstDate, to: dates.at(-1),
    }, { config, evidence: 'none' }),
  }) as { pendingCount: number; returnedCount: number }
  results.hr = { pendingBefore: hrBefore.pendingCount, approved: hrApproved, pendingAfter: hrAfter.pendingCount, returnedAfter: hrAfter.returnedCount }
  await closeContext(hrContext)
  hrContext = undefined

  clientContext = await createContext(browser, { config, userId: actors.client })
  const clientPage = await loginAs(clientContext, actors.client, config, 'external')
  const clientBefore = await evidenceStep({
    page: clientPage, config, actor: `${actors.client}/external`, screen: 'C-2', action: 'Read the June client approval queue',
    expected: 'The selected client sees all 22 June sheets with approval controls before June 1 is completed.',
    evidenceKey: 'g88-june-client-inbox-before', identifiers: sensitive, fullTrace: false,
    fn: () => c1.readClientSheets(clientPage, {
      month: '2026-06', department: target.department, departmentId,
    }, { config, evidence: 'none' }),
  }) as { count: number; rows: Array<{ hasApprove: boolean; hasReject: boolean }> }
  const clientActionableBefore = clientBefore.rows.filter((row) => row.hasApprove).length
  if (clientBefore.count !== dates.length || clientActionableBefore !== dates.length) {
    throw new Error(`Client queue mismatch: sheets=${clientBefore.count}, actionable=${clientActionableBefore}.`)
  }
  const firstClientApproval = await evidenceStep({
    page: clientPage, config, actor: `${actors.client}/external`, screen: 'C-2', action: 'Approve the June 1 sheet in C-1',
    expected: 'The external client representative completes the June 1 approval route.',
    evidenceKey: 'g88-june-first-client-approval', identifiers: sensitive,
    fn: () => c1.approveSheet(clientPage, {
      date: firstDate, month: '2026-06', department: target.department, departmentId, route: 'final',
    }, { config, evidence: 'none' }),
  }) as { status: number }
  if (firstClientApproval.status < 200 || firstClientApproval.status >= 300) {
    throw new Error(`June 1 client approval returned HTTP ${firstClientApproval.status}.`)
  }
  const clientAfter = await evidenceStep({
    page: clientPage, config, actor: `${actors.client}/external`, screen: 'C-2', action: 'Verify the June 1 approval advanced the client queue',
    expected: 'June 1 is complete and the other 21 June approvals remain actionable for the client session.',
    evidenceKey: 'g88-june-client-inbox-after', identifiers: sensitive, fullTrace: false,
    fn: () => c1.readClientSheets(clientPage, {
      month: '2026-06', department: target.department, departmentId,
    }, { config, evidence: 'none' }),
  }) as { count: number; rows: Array<{ hasApprove: boolean; hasReject: boolean }> }
  const clientActionableAfter = clientAfter.rows.filter((row) => row.hasApprove).length
  const firstClientCompleted = clientActionableBefore - clientActionableAfter === 1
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
    'g88-june-approval-final-readback')
  const pass = headApproved === remainingDates.length && headAfter.pendingCount === 0
    && hrApproved === remainingDates.length && hrAfter.pendingCount === 0
    && clientAfter.count === dates.length && clientActionableAfter === remainingDates.length && firstClientCompleted
    && Number(sqlState.sheetCount) === dates.length && Number(sqlState.nonTerminalCount) === remainingDates.length
  const summary = {
    ...results,
    departmentHead: results.departmentHead,
    hr: results.hr,
    client: {
      actor: `${actors.client}/external`, countBefore: clientBefore.count,
      actionableBefore: clientActionableBefore, approved: 1,
      countAfter: clientAfter.count, actionableAfter: clientActionableAfter,
      firstJune1ApprovalHttpStatus: firstClientApproval.status,
      firstJune1CompletedByQueueDelta: firstClientCompleted,
    },
    sqlReadback: sqlState,
    result: pass ? 'PASS' : 'FAILED',
    classification: pass ? 'PASS' : 'uncertain',
  }
  saveJson(config, 'g88-june-approval-rest.json', summary)
  if (!pass) throw new Error('June approval queues or final readback did not show all 22 completed sheets.')
  process.stdout.write('PASS G-88 June approval staging: 21 sheets reached the client station and June 1 completed there.\n')
} finally {
  if (headContext) await closeContext(headContext)
  if (hrContext) await closeContext(hrContext)
  if (clientContext) await closeContext(clientContext)
  await browser.close()
}
