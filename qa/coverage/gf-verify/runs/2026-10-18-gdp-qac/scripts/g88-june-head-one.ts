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
const actor = 'QA-GDPC-G88-DEPARTMENT-HEAD'
const date = '2026-06-01'
if (config.expectedDb !== database || config.apiPort !== 3763 || config.appPort !== 4963) {
  throw new Error('G-88 June individual approval requires the guarded GDP-QAC clone and assigned ports.')
}
const target = await loadPrivateTarget(config)
const sensitive = await loadSensitiveIdentifiers(config, target)
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
try {
  const page = await loginAs(context, actor, config)
  const query = `WITH target AS (
      SELECT p.id AS person_id FROM advance a JOIN person p ON p.id=a.person_id WHERE a.voucher_no='${TARGET_ADVANCE_VOUCHER}'
    ), approval AS (
      SELECT ada.daily_sheet_status,ai.state,st.sequence,r.code AS current_role
      FROM target t JOIN attendance_day_approval ada ON ada.person_id=t.person_id
      LEFT JOIN approval_instance ai ON ai.id=ada.approval_instance_id
      LEFT JOIN approval_station st ON st.id=ai.current_station_id
      LEFT JOIN role r ON r.id=st.role_id
      WHERE ada.entry_date=DATE '${date}'
    )
    SELECT json_build_object('database',current_database(),'alias','${ALIAS}',
      'dailySheetStatus',(SELECT daily_sheet_status FROM approval LIMIT 1),
      'instanceState',(SELECT state FROM approval LIMIT 1),
      'currentSequence',(SELECT sequence FROM approval LIMIT 1),
      'currentRole',(SELECT current_role FROM approval LIMIT 1),
      'stillAtDepartmentHead',(SELECT count(*) FROM approval WHERE current_role='department_head'))::text`
  const before = readback(config, query, 'g88-june-first-head-approval-before-readback')
  let approvalStatus: number | null = null
  let alreadyAdvanced = false
  if (before.currentRole === 'department_head') {
    const approval = await evidenceStep({
      page, config, actor, screen: 'T-16', action: 'Approve the June 1 daily sheet as department head',
      expected: 'The one selected June 1 sheet advances out of the department-head station.',
      evidenceKey: 'g88-june-first-head-approval', identifiers: sensitive,
      fn: () => t16.approve(page, { date, site: target.site, department: target.department, route: 'final' }, { config, evidence: 'none' }),
    }) as { status: number }
    approvalStatus = approval.status
  } else if (before.currentRole === 'tajwal' && before.instanceState === 'at_station') {
    alreadyAdvanced = true
  } else {
    throw new Error(`The June 1 head approval is neither pending nor already advanced; current role=${String(before.currentRole)}.`)
  }
  const state = readback(config, query,
    'g88-june-first-head-approval-readback')
  const pass = (approvalStatus === null || (approvalStatus >= 200 && approvalStatus < 300))
    && state.stillAtDepartmentHead === 0 && state.instanceState === 'at_station'
  saveJson(config, 'g88-june-first-head-approval.json', {
    database,
    alias: ALIAS,
    actor,
    date,
    httpStatus: approvalStatus,
    alreadyAdvancedBeforeScript: alreadyAdvanced,
    priorHarnessFailure: alreadyAdvanced ? {
      result: 'FAILED_AFTER_ACTION', classification: 'harness',
      reason: 'The previous script read approval.response.status, but the shared T-16 action returns status directly; SQL confirmed June 1 had already advanced to HR.',
    } : null,
    readback: state,
    result: pass ? 'PASS' : 'FAILED',
  })
  if (!pass) throw new Error('The individual department-head approval did not advance the June 1 sheet.')
  process.stdout.write(`PASS G-88 first department-head approval: June 1 moved to station ${String(state.currentRole)}.\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
