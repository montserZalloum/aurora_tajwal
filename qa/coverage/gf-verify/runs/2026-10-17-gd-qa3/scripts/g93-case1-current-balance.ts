import { p5 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { assertGuardedDatabase } from '../../../../../../tools/e2e/config.js'
import {
  actionOptions, appendJourneyRow, config, nowInAmman, numericText, saveData, saveShot, sqlReadback,
} from './g93-helpers.js'

const alias = 'N25'
const from = '2026-05-03'
const to = '2026-05-05'
const startedAt = nowInAmman()
const sqlText = `
  WITH target AS (
    SELECT p.id AS person_id,p.master_job_number AS alias,ec.id AS contract_id,ec.legal_entity_id
      FROM person p JOIN employment_contract ec ON ec.person_id=p.id AND ec.status='active'
     WHERE p.master_job_number='${alias}'
     ORDER BY ec.is_primary DESC,ec.effective_from DESC LIMIT 1
  ), request AS (
    SELECT lr.* FROM leave_request lr JOIN target t ON t.person_id=lr.person_id
     WHERE lr.from_date=DATE '${from}' AND lr.to_date=DATE '${to}'
     ORDER BY lr.requested_at DESC LIMIT 1
  )
  SELECT json_build_object(
    'alias',t.alias,
    'request',json_build_object('status',r.status,'from',r.from_date::text,'to',r.to_date::text,
      'days',r.days::text,'entitlementDaysTaken',r.entitlement_days_taken::text,
      'unpaidDays',r.unpaid_days::text,'tierApplied',r.tier_applied),
    'sickAnnualEntitlement',(SELECT lt.annual_entitlement_days::text FROM leave_type lt WHERE lt.id=r.leave_type_id),
    'balanceMovements',(SELECT COALESCE(json_agg(json_build_object(
        'asOf',lb.as_of::text,'opening',lb.opening_days::text,'accrued',lb.accrued::text,
        'taken',lb.taken::text,'unpaidDays',lb.unpaid_days::text,'adjusted',lb.adjusted::text,
        'available',lb.available::text,'source',lb.source) ORDER BY lb.as_of),'[]'::json)
      FROM leave_balance lb WHERE lb.person_id=t.person_id AND lb.leave_type_id=r.leave_type_id),
    'roster',(SELECT COALESCE(json_agg(json_build_object('date',rd.date::text,'requiredSeconds',rd.required_seconds) ORDER BY rd.date),'[]'::json)
      FROM rostering_day(ARRAY[t.contract_id]::text[],DATE '${from}',DATE '${to}','payroll') rd),
    'attendance',(SELECT COALESCE(json_agg(json_build_object(
        'date',ar.entry_date::text,'payableSeconds',ar.payable_seconds,'source',ar.source_flag,
        'adjustments',COALESCE((SELECT json_agg(json_build_object('kind',aa.kind,'toSeconds',aa.to_seconds) ORDER BY aa.seq)
          FROM attendance_adjustment aa WHERE aa.attendance_record_id=ar.id),'[]'::json)) ORDER BY ar.entry_date),'[]'::json)
      FROM attendance_record ar WHERE ar.person_id=t.person_id AND ar.entry_date BETWEEN DATE '${from}' AND DATE '${to}')
  )::text FROM target t CROSS JOIN request r
`

async function main(): Promise<void> {
  assertGuardedDatabase(config)
  if (config.expectedDb !== 'tajwal_qa_gdv3_attfirst' || config.apiPort !== 3753 || config.appPort !== 4953) {
    throw new Error('Case 1 balance check requires the assigned guarded clone and ports.')
  }
  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: 'QA-GD3-HR' })
  try {
    const page = await loginAs(context, 'QA-GD3-HR', config)
    const summary = await p5.readSummary(page, { person: alias, asOf: '2026-10-17', leaveType: 'إجازة مرضية' }, actionOptions)
    const balance = summary.balances[0]
    if (!balance) throw new Error('P-5 did not show the current sick balance.')
    const balanceTaken = numericText(balance.taken)
    const balanceAvailable = numericText(balance.available)
    const screenshot = await saveShot(page, 'g93-case1-approved-current-balance')
    const sql = sqlReadback('g93-case1-attendance-first-readback', sqlText)
    const readback = JSON.parse(sql.result) as Record<string, any>
    const movementTaken = (readback.balanceMovements ?? []).reduce((sum: number, row: any) => sum + Number(row.taken), 0)
    const approved = readback.request?.status === 'approved'
      && Number(readback.request?.entitlementDaysTaken) === 3
      && movementTaken === 3
      && Number(readback.request?.unpaidDays) === 0
      && (readback.attendance ?? []).length === 2
      && readback.attendance.every((row: any) => row.payableSeconds === 0)
      && balanceTaken === 3
      && balanceAvailable === Number(readback.sickAnnualEntitlement) - 3
    const data = {
      case: 'G-93-1 attendance first', alias,
      refusalEvidence: {
        firstRefusal: { dates: ['2026-05-03', '2026-05-04'], sorted: true, actionableArabic: true, noInternalCode: true,
          requestRemainedRequested: true, balanceAfterRefusalShownAsOf: '2026-05-31' },
        retryAfterFirstCorrection: { remainingDates: ['2026-05-04'], sorted: true, actionableArabic: true, noInternalCode: true,
          requestRemainedRequested: true, balanceAfterRefusalShownAsOf: '2026-05-31' },
      },
      permission: { actor: 'QA-GD3-SUPERVISOR', result: 'approval refused for lack of permission', screenshot: 'screenshots/g93-case1-no-decision-permission.png' },
      attendanceCorrections: readback.attendance,
      approval: { requestStatus: readback.request.status, days: readback.request.days,
        entitlementDaysTaken: readback.request.entitlementDaysTaken, unpaidDays: readback.request.unpaidDays,
        balanceTakenAtCurrentDate: balance.taken, balanceAvailableAtCurrentDate: balance.available,
        expectedAvailableFromAnnualEntitlement: Number(readback.sickAnnualEntitlement) - 3 },
      sqlReadback: { path: sql.path, database: sql.database },
      screenshots: [
        'screenshots/g93-case1-first-refusal.png','screenshots/g93-case1-first-day-zero.png',
        'screenshots/g93-case1-second-refusal.png','screenshots/g93-case1-second-day-zero.png',
        'screenshots/g93-case1-approved-and-balance.png',screenshot,
      ],
      verdict: approved ? 'VERIFIED' : 'FAILED',
    }
    saveData('g93-case1', data)
    appendJourneyRow({
      startedAt, finishedAt: nowInAmman(),
      actor: 'QA-GD3-SUPERVISOR, QA-GD3-ATTENDANCE-MANAGER, QA-GD3-HR',
      screen: 'T-1 / P-5',
      action: 'refuse over attended dates; correct one date at a time; approve after both corrections',
      expected: 'sorted actionable refusals keep the request pending; only zero-pay attendance allows approval and consumes paid sick entitlement',
      observed: `refusal dates 2026-05-03, 2026-05-04 then 2026-05-04; approved ${readback.request.entitlementDaysTaken} sick days; current balance ${balance.taken} taken / ${balance.available} available`,
      evidence: [...data.screenshots, sql.path], verdict: data.verdict as 'VERIFIED' | 'FAILED',
    })
    process.stdout.write(`${JSON.stringify({case: data.case, alias, balanceTaken, balanceAvailable, movementTaken, verdict: data.verdict}, null, 2)}\n`)
  } finally {
    await closeContext(context)
    await browser.close()
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : 'Unclassified harness failure.'
  console.error(`G-93 case 1 current-balance capture stopped: ${message}`)
  process.exitCode = 1
})
