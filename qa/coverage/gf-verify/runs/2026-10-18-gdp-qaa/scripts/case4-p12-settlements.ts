import { readFileSync } from 'node:fs'
import { p12 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { openActor, personFor, saveData, saveShot, scopeFor, startTrace, stopSanitizedTrace } from './gdpa-helpers.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gdpa_gold05_imp') throw new HarnessError('CONFIGURATION', 'Case 4 P-12 requires the guarded qaa database.')
const sourceDir = `${config.worktree}/qa/coverage/2026-05/golden/runs/2026-10-14-run-01`
const world = JSON.parse(readFileSync(`${sourceDir}/system/world.json`, 'utf8')) as {
  scope: { department: { id: string; nameAr: string } }
  persons: Array<{ alias: string; jobNumber: string }>
}
const scope = world.scope.department
if (world.persons.length !== 14) throw new HarnessError('DATABASE_GUARD', 'P-12 close run requires all 14 Golden May aliases.')
const preRaw = readonlyQuery(`
  WITH latest AS (
    SELECT r.id,r.sequence,r.version_kind,r.status,r.frozen
      FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
     WHERE ap.department_id='${scope.id}' AND ap.year_month='2026-05' AND r.version_kind='payment'
     ORDER BY r.started_at DESC LIMIT 1
  )
  SELECT json_build_object('database',current_database(),'periodStatus',
    (SELECT status FROM accounting_period WHERE department_id='${scope.id}' AND year_month='2026-05'),
    'run',(SELECT json_build_object('sequence',sequence,'kind',version_kind,'status',status,'frozen',frozen) FROM latest),
    'slips',(SELECT json_build_object('total',count(*)::int,'held',count(*) FILTER (WHERE ps.status::text='held')::int,
      'computed',count(*) FILTER (WHERE ps.status::text='computed')::int) FROM payslip ps JOIN latest l ON l.id=ps.payroll_run_id),
    'openPaidLeaveConflicts',(SELECT count(*)::int FROM review_queue_item q WHERE q.department_id='${scope.id}'
      AND q.status='open' AND q.kind LIKE '%leave%attendance%conflict%'),
    'existingSettlements',(SELECT count(*)::int FROM settlement s WHERE s.period_ref='2026-05'
      AND s.payslip_ids && (SELECT array_agg(ps.id) FROM payslip ps JOIN latest l ON l.id=ps.payroll_run_id)))::text
`, { name: 'case4-p12-before-settlement-guard', config })
const guard = JSON.parse(preRaw.result.trim()) as Record<string, any>
if (guard.database !== config.expectedDb || guard.periodStatus !== 'open' || guard.run?.kind !== 'payment'
  || guard.run?.status !== 'frozen' || guard.run?.frozen !== true || Number(guard.slips?.total) !== 14
  || Number(guard.slips?.held) !== 0 || Number(guard.slips?.computed) !== 14
  || Number(guard.openPaidLeaveConflicts) !== 0 || Number(guard.existingSettlements) !== 0) {
  throw new HarnessError('DATABASE_GUARD', 'P-12 requires the latest frozen payment run, 14 computed slips, and no open conflict.')
}
const payrollPassword = readFileSync('/tmp/gdpa-role-password-qa-lane-a', 'utf8').trim()
const browser = await launchBrowser(config)
const payroll = await openActor(browser, 'QA-GDPA-PAYROLL', payrollPassword)
let readiness: Record<string, any> = {}
let settlements: Array<Record<string, any>> = []
let screenshot: string | null = null
let trace: string | null = null
try {
  await startTrace(payroll.context, 'GDP QA A case 4 P-12 all Golden May frozen slips settle')
  readiness = await p12.readRunReadiness(payroll.page, { person: personFor('D01').jobNumber, month: '2026-05' }, {
    config, evidence: 'none' }) as unknown as Record<string, any>
  screenshot = await saveShot(payroll.page, 'D01', 'case4-p12-frozen-run-readiness')
  if (readiness.assembleEnabled !== true || readiness.outdatedFrozen === true) throw new HarnessError('CONFIGURATION', 'P-12 does not expose the expected frozen-run assembly readiness.')
  for (const employee of world.persons) {
    const result = await p12.settlePerson(payroll.page, { person: employee.jobNumber, month: '2026-05' }, {
      config, evidence: 'none',
    }) as unknown as Record<string, any>
    settlements.push({ alias: employee.alias, assemblyStatus: result.assembly?.settlementStatus,
      payslipRows: result.assembly?.payslipRows, settlementStatus: result.settlement?.settlementStatus,
      instructionCreated: result.settlement?.paymentInstructionCreated, httpStatus: result.settlement?.httpStatus })
  }
} finally {
  trace = await stopSanitizedTrace(payroll.context, 'case4-p12-settlements.zip')
  await closeContext(payroll.context)
  await browser.close()
}
const aliasCase = world.persons.map((person) => `WHEN '${person.jobNumber.replaceAll("'", "''")}' THEN '${person.alias}'`).join(' ')
const afterRaw = readonlyQuery(`
  WITH latest AS (
    SELECT r.id FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
     WHERE ap.department_id='${scope.id}' AND ap.year_month='2026-05' AND r.version_kind='payment'
     ORDER BY r.started_at DESC LIMIT 1
  )
  SELECT COALESCE(json_agg(json_build_object('alias',CASE p.master_job_number ${aliasCase} ELSE 'unmapped' END,
    'status',s.status,'net',s.net::text,'netPayable',s.net_payable::text,'channel',pi.channel,
    'instructionStatus',pi.status,'amount',pi.amount::text) ORDER BY p.master_job_number),'[]'::json)::text
  FROM settlement s JOIN person p ON p.id=s.person_id LEFT JOIN payment_instruction pi ON pi.settlement_id=s.id
  WHERE s.period_ref='2026-05' AND s.payslip_ids && (SELECT array_agg(ps.id) FROM payslip ps JOIN latest l ON l.id=ps.payroll_run_id)
`, { name: 'case4-p12-settlement-readback', config })
const rows = JSON.parse(afterRaw.result.trim()) as Array<Record<string, any>>
const passed = rows.length === 14 && rows.every((row) => row.status === 'settled' && row.channel === 'cash' && row.instructionStatus === 'incomplete')
const report = { case: 4, alias: 'D06', derived: true, actor: 'QA-GDPA-PAYROLL', period: '2026-05', guard,
  readiness: { readinessVisible: readiness.readinessVisible, outdatedFrozen: readiness.outdatedFrozen,
    assembleEnabled: readiness.assembleEnabled, settleEnabled: readiness.settleEnabled },
  actionSettlements: settlements, readback: rows, settlementCount: rows.length, screenshot, trace,
  sqlEvidence: [preRaw.path, afterRaw.path], verdict: passed ? 'PASS' : 'FAIL', classification: passed ? null : 'product' }
saveData('case4-p12-settlements', report)
process.stdout.write(JSON.stringify({ verdict: report.verdict, readiness: report.readiness, settlementCount: rows.length,
  actionSettlements: settlements.length, trace }) + '\n')
if (!passed) throw new HarnessError('DATABASE', 'P-12 did not settle all 14 Golden May payment instructions.')
