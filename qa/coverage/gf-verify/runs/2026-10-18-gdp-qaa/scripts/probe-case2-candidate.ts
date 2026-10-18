import { p5 } from '../../../../../../tools/e2e/actions/index.js'
import {
  closeContext, config, launchBrowser, openActor, personFor, readSql, saveData, saveShot, scopeFor,
} from './gdpa-helpers.js'

const alias = 'D13'
const person = personFor(alias)
const scope = scopeFor(alias)
const login = process.env.GDP_HR_PROPOSER_LOGIN!
const password = process.env.GDP_LANE_ROLE_PASSWORD
if (!login || !password) throw new Error('HR-1 login and role password are required.')
const browser = await launchBrowser(config)
const actor = await openActor(browser, login, password)
try {
  const ui = await p5.readSummary(actor.page, { person: person.jobNumber, asOf: '2026-10-18', leaveType: 'إجازة سنوية' }, { config })
  const sql = readSql('case2-annual-candidate-balance-and-policy', `
    SELECT json_build_object('alias','${alias}',
      'annualPolicy',(SELECT json_build_object('annualEntitlement',lt.annual_entitlement_days::text,'accrualRule',lt.accrual_rule,
        'windowKind',law.window_kind,'balanceCap',lt.balance_cap_days::text,'tierPercentages',
        (SELECT json_agg(t.pay_percentage::text ORDER BY t.sequence) FROM leave_tier t WHERE t.leave_type_id=lt.id AND t.archived_at IS NULL))
        FROM leave_type lt LEFT JOIN leave_accrual_window law ON law.leave_type_id=lt.id
        WHERE lt.kind='annual' AND lt.archived_at IS NULL ORDER BY lt.created_at LIMIT 1),
      'hireDate',p.hire_date::text,
      'contractRate',ec.pay_rate::text,'payRateKind',ec.pay_rate_kind,
      'annualLedgerRows',(SELECT count(*)::int FROM leave_balance lb JOIN leave_type lt ON lt.id=lb.leave_type_id
        WHERE lb.person_id=p.id AND lt.kind='annual' AND lb.as_of<=DATE '2026-10-18'),
      'wholeMonthsAccruedByOct',5,
      'cleanDates',json_build_array(DATE '2026-05-03',DATE '2026-05-04',DATE '2026-05-05',DATE '2026-05-06',DATE '2026-05-07'))::text
      FROM person p JOIN employment_contract ec ON ec.person_id=p.id AND ec.id='${scope.contractId}'
      WHERE p.id='${person.personId}'`)
  const report = { alias, scope: { salary: scope.salary, payRateKind: scope.payRateKind, attendanceType: scope.attendanceType }, ui,
    sql: JSON.parse(sql.result.trim()), screenshots: [await saveShot(actor.page, alias, 'case2-candidate-balance-preflight')], sqlEvidence: sql.path }
  saveData('case2-candidate-preflight', report)
  process.stdout.write(`${JSON.stringify(report)}\n`)
} finally {
  await closeContext(actor.context)
  await browser.close()
}
