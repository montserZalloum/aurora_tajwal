import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { t1, t2 } from '../../../../../../tools/e2e/actions/index.js'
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
const actor = 'QA-GDPC-G88-SUPERVISOR'
if (config.expectedDb !== database || config.apiPort !== 3763 || config.appPort !== 4963) {
  throw new Error('G-88 June attendance acceptance requires the guarded GDP-QAC clone and assigned ports.')
}

const target = await loadPrivateTarget(config)
const sensitive = await loadSensitiveIdentifiers(config, target)
const dates = await privateRead<{ date: string; recordCount: number; unacceptedCount: number }>(config, `
  SELECT ar.entry_date::text AS date,count(*)::int AS "recordCount",
    count(*) FILTER (WHERE ar.out_of_roster AND ar.out_of_roster_accepted_at IS NULL)::int AS "unacceptedCount"
  FROM attendance_record ar
  WHERE ar.person_id=$1 AND ar.entry_date >= DATE '2026-06-01' AND ar.entry_date < DATE '2026-07-01'
  GROUP BY ar.entry_date ORDER BY ar.entry_date`, [target.personId])
if (dates.length !== 22 || dates.some((item) => item.recordCount !== 1)) {
  throw new Error('T-2 acceptance requires exactly one T-5 attendance record on each of the 22 June workdays.')
}
const pending = dates.filter((item) => item.unacceptedCount > 0)
if (dates.some((item) => item.unacceptedCount > 1)) throw new Error('A June day contains more than one unaccepted out-of-roster record.')

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
const outcomes: Array<{ date: string; accepted: boolean; ready: boolean; blockerKinds: string[] }> = []
try {
  const page = await loginAs(context, actor, config)
  await evidenceStep({
    page, config, actor, screen: 'T-2', action: `Accept the remaining ${pending.length} June out-of-roster attendance rows`,
    expected: 'Each T-5 workday is accepted by the scoped supervisor and its daily sheet reaches T-2 ready state.',
    evidenceKey: 'g88-june-out-of-roster-acceptance-batch', identifiers: sensitive, fullTrace: false,
    fn: async () => {
      for (const item of pending) {
        const acceptance = await t1.acceptOutOfRosterViaDailySheet(page, {
          date: item.date,
          siteName: target.site,
          departmentName: target.department,
          personId: target.personId,
          contractId: target.contractId,
        }, { config, evidence: 'none' })
        const readiness = await t2.readDailySheetReadiness(page, {
          date: item.date,
          site: target.site,
          department: target.department,
          allowEmpty: true,
        }, { config, evidence: 'none' })
        const blockerKinds = readiness.blockers.map((blocker) => blocker.kind)
        outcomes.push({ date: item.date, accepted: acceptance.status >= 200 && acceptance.status < 300 && acceptance.acceptedVisible, ready: readiness.ready, blockerKinds })
        if (acceptance.status < 200 || acceptance.status >= 300 || !acceptance.acceptedVisible || !readiness.ready) {
          throw new Error(`June daily sheet acceptance did not reach ready state for ${item.date}.`)
        }
      }
      return { acceptedCount: outcomes.filter((item) => item.accepted).length, readyCount: outcomes.filter((item) => item.ready).length }
    },
  })
} finally {
  await closeContext(context)
  await browser.close()
}

const state = readback(config, `WITH target AS (
    SELECT p.id AS person_id,ec.department_id FROM advance a JOIN person p ON p.id=a.person_id
    JOIN employment_contract ec ON ec.id=p.primary_contract_id WHERE a.voucher_no='${TARGET_ADVANCE_VOUCHER}'
  )
  SELECT json_build_object(
    'database',current_database(),'alias','${ALIAS}',
    'attendanceRecords',(SELECT count(*) FROM attendance_record ar JOIN target t ON t.person_id=ar.person_id
      WHERE ar.entry_date >= DATE '2026-06-01' AND ar.entry_date < DATE '2026-07-01'),
    'acceptedOutOfRoster',(SELECT count(*) FROM attendance_record ar JOIN target t ON t.person_id=ar.person_id
      WHERE ar.entry_date >= DATE '2026-06-01' AND ar.entry_date < DATE '2026-07-01'
        AND ar.out_of_roster AND ar.out_of_roster_accepted_at IS NOT NULL),
    'dailySheets',(SELECT count(*) FROM daily_sheet ds JOIN target t ON t.department_id=ds.department_id
      WHERE ds.sheet_date >= DATE '2026-06-01' AND ds.sheet_date < DATE '2026-07-01'),
    'junePayslips',(SELECT count(*) FROM payslip s JOIN target t ON t.person_id=s.person_id WHERE s.period_ref='2026-06')
  )::text`, 'g88-june-attendance-acceptance-readback')
const acceptedCount = outcomes.filter((item) => item.accepted).length
const readyCount = outcomes.filter((item) => item.ready).length
const pass = state.attendanceRecords === 22 && state.acceptedOutOfRoster === 22
  && state.dailySheets === 22 && state.junePayslips === 0
  && outcomes.every((item) => item.accepted && item.ready)
saveJson(config, 'g88-june-daily-sheets.json', {
  database,
  alias: ALIAS,
  actor,
  alreadyAcceptedAtStart: dates.length - pending.length,
  acceptedInThisStep: acceptedCount,
  readinessCount: readyCount,
  dates: dates.map((item) => item.date),
  readback: state,
  result: pass ? 'PASS' : 'FAILED',
})
if (!pass) throw new Error('T-2 acceptance readback did not confirm all June attendance days and daily sheets.')
process.stdout.write(`PASS G-88 T-2 setup: ${state.acceptedOutOfRoster} June days accepted and ${state.dailySheets} daily sheets materialized/ready.\n`)
