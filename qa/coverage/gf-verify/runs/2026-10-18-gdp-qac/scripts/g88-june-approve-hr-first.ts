import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { t16 } from '../../../../../../tools/e2e/actions/index.js'
import {
  ALIAS,
  TARGET_ADVANCE_VOUCHER,
  evidenceStep,
  loadPrivateTarget,
  loadSensitiveIdentifiers,
  readback,
  saveJson,
} from './g88-support.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = config.expectedDb
const actor = 'QA-GDPC-G88-HR'
const date = '2026-06-01'
if (config.expectedDb !== database || config.apiPort !== 3763 || config.appPort !== 4963) {
  throw new Error('G-88 June HR approval requires the guarded GDP-QAC clone and assigned ports.')
}
const target = await loadPrivateTarget(config)
const sensitive = await loadSensitiveIdentifiers(config, target)
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
try {
  const page = await loginAs(context, actor, config)
  const inbox = await evidenceStep({
    page, config, actor, screen: 'T-16', action: 'Read the June 1 HR approval inbox',
    expected: 'The individually approved June 1 sheet is waiting at the HR station.',
    evidenceKey: 'g88-june-first-hr-inbox-before', identifiers: sensitive, fullTrace: false,
    fn: () => t16.readInbox(page, {
      site: target.site, department: target.department, from: date, to: date,
    }, { config, evidence: 'none' }),
  }) as { pendingCount: number; returnedCount: number }
  if (inbox.pendingCount !== 1 || inbox.returnedCount !== 0) {
    throw new Error(`The HR inbox did not contain exactly the June 1 sheet; pending=${inbox.pendingCount}, returned=${inbox.returnedCount}.`)
  }
  const approval = await evidenceStep({
    page, config, actor, screen: 'T-16', action: 'Approve the June 1 sheet at HR',
    expected: 'HR advances the June 1 sheet out of its current station.',
    evidenceKey: 'g88-june-first-hr-approval', identifiers: sensitive,
    fn: () => t16.approve(page, {
      date, site: target.site, department: target.department, route: 'final',
    }, { config, evidence: 'none' }),
  }) as { status: number }
  const state = readback(config, `WITH target AS (
      SELECT p.id AS person_id FROM advance a JOIN person p ON p.id=a.person_id WHERE a.voucher_no='${TARGET_ADVANCE_VOUCHER}'
    )
    SELECT json_build_object('database',current_database(),'alias','${ALIAS}','date','${date}',
      'dailySheetStatus',ada.daily_sheet_status,'instanceState',ai.state,'currentSequence',st.sequence,
      'currentRole',r.code,'currentStationKind',st.station_kind)
    FROM target t JOIN attendance_day_approval ada ON ada.person_id=t.person_id AND ada.entry_date=DATE '${date}'
    LEFT JOIN approval_instance ai ON ai.id=ada.approval_instance_id
    LEFT JOIN approval_station st ON st.id=ai.current_station_id
    LEFT JOIN role r ON r.id=st.role_id`,
    'g88-june-first-hr-approval-readback')
  const moved = state.currentRole !== 'hr' || state.instanceState !== 'at_station'
  const pass = approval.status >= 200 && approval.status < 300 && moved
  saveJson(config, 'g88-june-first-hr-approval.json', {
    database, alias: ALIAS, actor, date,
    inboxBefore: { pendingCount: inbox.pendingCount, returnedCount: inbox.returnedCount },
    httpStatus: approval.status, readback: state,
    result: pass ? 'PASS' : 'FAILED',
    classification: pass ? 'PASS' : 'uncertain',
  })
  if (!pass) throw new Error('The HR approval did not advance the June 1 sheet.')
  process.stdout.write(`PASS G-88 first HR approval: June 1 advanced to ${String(state.currentRole ?? state.instanceState)}.\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
