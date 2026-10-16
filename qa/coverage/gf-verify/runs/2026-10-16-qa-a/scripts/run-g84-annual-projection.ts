import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p5 } from '../../../../../../tools/e2e/actions/index.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { step } from '../../../../../../tools/e2e/evidence.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfva_maint05_world2') throw new HarnessError('CONFIGURATION', 'G-84 annual projection requires the guarded Maint world2 clone.')
const alias = 'N21'
const actor = 'QA-MAINT05-HR'
const typeName = 'إجازة سنوية'
const asOfInitial = '2026-10-16'
const firstApprovalAsOf = '2026-10-31'
const secondApprovalAsOf = '2026-11-30'
const annualEntitlement = 14
const completedMonthsAtFirst = 5
const completedMonthsAtSecond = 6
const expectedInitial = annualEntitlement * completedMonthsAtFirst / 12
const expectedAfterAccrual = annualEntitlement * completedMonthsAtSecond / 12
const expectedRemainder = expectedAfterAccrual - expectedInitial
const registered = JSON.parse(readFileSync(path.join(config.worktree,
  'qa/coverage/2026-05/maint/runs/2026-10-15-run-01/data/registered-people.json'), 'utf8')) as Array<{ alias: string; jobNumber: string }>
const target = registered.find((person) => person.alias === alias)
if (!target?.jobNumber) throw new HarnessError('CONFIGURATION', 'G-84 annual target alias is missing from the Maint setup manifest.')

const entityName = 'TAJWAL'
const baseline = await readonlyQuery(`
  WITH target AS (
    SELECT p.id AS person_id, le.id AS legal_entity_id
    FROM person p CROSS JOIN legal_entity le
    WHERE p.master_job_number='${target.jobNumber}' AND p.archived_at IS NULL AND le.code='${entityName}' AND le.is_default IS TRUE
  ), annual_type AS (
    SELECT lt.id FROM leave_type lt JOIN target t ON t.legal_entity_id=lt.legal_entity_id
    WHERE lt.kind='annual' AND lt.name_ar='${typeName}' AND lt.archived_at IS NULL
  )
  SELECT json_build_object('database',current_database(),'alias','${alias}',
    'annualLedgerRows',(SELECT count(*) FROM leave_balance lb JOIN target t ON t.person_id=lb.person_id JOIN annual_type at ON at.id=lb.leave_type_id),
    'annualOpeningOrAccrualRows',(SELECT count(*) FROM leave_balance lb JOIN target t ON t.person_id=lb.person_id JOIN annual_type at ON at.id=lb.leave_type_id WHERE lb.source IN ('opening','accrual')),
    'existingAnnualRequests',(SELECT count(*) FROM leave_request lr JOIN target t ON t.person_id=lr.person_id JOIN annual_type at ON at.id=lr.leave_type_id)
  )::text
`, { name: 'g84-annual-projection-baseline', config })
const baselineState = JSON.parse(baseline.result.trim()) as { annualLedgerRows: number; annualOpeningOrAccrualRows: number; existingAnnualRequests: number }
if (baselineState.annualLedgerRows !== 0 || baselineState.annualOpeningOrAccrualRows !== 0 || baselineState.existingAnnualRequests !== 0) {
  throw new HarnessError('DATABASE_GUARD', 'G-84 N21 annual fixture must have no annual ledger rows or prior annual requests.')
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
try {
  const page = await loginAs(context, actor, config)
  await page.addStyleTag({ content: '[data-testid="p5-person-input"]{color:transparent!important;text-shadow:none!important}' })
  const result = await step(page, {
    name: 'G-84 annual projected balance and request cap', actor, screen: 'P-5',
    action: 'Read the annual-only projected balance, approve one oversized request, then approve a second oversized request against the later accrued remainder.',
    expected: 'With no annual opening/accrual row, the May–September projection is 14 × 5/12; the next completed month raises entitlement to 14 × 6/12, and request-only movements preserve the remainder for the second cap.',
  }, async () => {
    const initial = await p5.readSummary(page, { person: target.jobNumber, asOf: asOfInitial, leaveType: typeName }, { config })
    const firstBalance = initial.balances[0]
    if (initial.balanceRows !== 1 || !firstBalance || Number(firstBalance.opening) !== 0
      || Math.abs(Number(firstBalance.available.replace(/[^0-9.-]/g, '')) - expectedInitial) > 0.01) {
      throw new HarnessError('DATABASE_GUARD', 'G-84 initial annual-only balance did not match the independent 14 × 5/12 projection.')
    }

    const first = await p5.createRequest(page, { person: target.jobNumber, leaveType: typeName,
      from: '2026-10-20', to: '2026-10-27' }, { config })
    const firstApproval = await p5.approveRequest(page, { person: target.jobNumber, requestId: first.requestId,
      leaveType: typeName, asOf: firstApprovalAsOf }, { config })
    const afterFirst = await p5.readSummary(page, { person: target.jobNumber, asOf: firstApprovalAsOf, leaveType: typeName }, { config })
    const firstAfterBalance = afterFirst.balances[0]

    const second = await p5.createRequest(page, { person: target.jobNumber, leaveType: typeName,
      from: '2026-11-10', to: '2026-11-12' }, { config })
    const secondApproval = await p5.approveRequest(page, { person: target.jobNumber, requestId: second.requestId,
      leaveType: typeName, asOf: secondApprovalAsOf }, { config })
    const final = await p5.readSummary(page, { person: target.jobNumber, asOf: secondApprovalAsOf, leaveType: typeName }, { config })
    const finalBalance = final.balances[0]
    if (!firstApproval.cappedAtBalance || !firstAfterBalance
      || Math.abs(Number(firstAfterBalance.taken.replace(/[^0-9.-]/g, '')) - expectedInitial) > 0.01
      || Math.abs(Number(firstAfterBalance.available.replace(/[^0-9.-]/g, ''))) > 0.01
      || !secondApproval.cappedAtBalance || !finalBalance
      || Math.abs(Number(finalBalance.accrued.replace(/[^0-9.-]/g, '')) - expectedAfterAccrual) > 0.01
      || Math.abs(Number(finalBalance.available.replace(/[^0-9.-]/g, ''))) > 0.01) {
      throw new HarnessError('DATABASE_GUARD', 'G-84 annual request approvals did not preserve and consume the projected entitlement as expected.')
    }
    return {
      alias,
      baseline: { annualOpeningRows: baselineState.annualOpeningOrAccrualRows, ledgerRows: baselineState.annualLedgerRows,
        projectedDays: firstBalance.available, expectedFormula: `${annualEntitlement} × ${completedMonthsAtFirst} / 12 = ${expectedInitial.toFixed(4)}` },
      firstRequest: { requestedDays: 8, status: firstApproval.status, cappedAtBalance: firstApproval.cappedAtBalance,
        appliedDays: firstAfterBalance.taken, remainingDays: firstAfterBalance.available },
      secondRequest: { requestedDays: 3, status: secondApproval.status, cappedAtBalance: secondApproval.cappedAtBalance,
        entitlementAfterNextCompletedMonth: finalBalance.accrued,
        expectedRemainder: `${expectedAfterAccrual.toFixed(4)} − ${expectedInitial.toFixed(4)} = ${expectedRemainder.toFixed(4)}`,
        appliedDays: finalBalance.taken, remainingDays: finalBalance.available },
      annualBalanceRowsVisible: final.balanceRows,
    }
  }, config, { evidence: 'shot', evidenceKey: 'g84-annual-projected-balance-and-request-cap' })

  const readback = await readonlyQuery(`
    WITH target AS (
      SELECT p.id AS person_id, le.id AS legal_entity_id
      FROM person p CROSS JOIN legal_entity le
      WHERE p.master_job_number='${target.jobNumber}' AND p.archived_at IS NULL AND le.code='${entityName}' AND le.is_default IS TRUE
    ), annual_type AS (
      SELECT lt.id,lt.annual_entitlement_days,lt.accrual_rule FROM leave_type lt JOIN target t ON t.legal_entity_id=lt.legal_entity_id
      WHERE lt.kind='annual' AND lt.name_ar='${typeName}' AND lt.archived_at IS NULL
    )
    SELECT json_build_object('database',current_database(),'alias','${alias}',
      'annualType',(SELECT json_build_object('entitlementDays',annual_entitlement_days::text,'accrualRule',accrual_rule) FROM annual_type),
      'annualLedgerRows',(SELECT count(*) FROM leave_balance lb JOIN target t ON t.person_id=lb.person_id JOIN annual_type at ON at.id=lb.leave_type_id),
      'annualOpeningOrAccrualRows',(SELECT count(*) FROM leave_balance lb JOIN target t ON t.person_id=lb.person_id JOIN annual_type at ON at.id=lb.leave_type_id WHERE lb.source IN ('opening','accrual')),
      'requests',(SELECT COALESCE(json_agg(json_build_object('from',lr.from_date::text,'to',lr.to_date::text,'days',lr.days::text,'status',lr.status)
        ORDER BY lr.from_date),'[]'::json) FROM leave_request lr JOIN target t ON t.person_id=lr.person_id JOIN annual_type at ON at.id=lr.leave_type_id
        WHERE lr.from_date >= DATE '2026-10-20' AND lr.to_date <= DATE '2026-11-12'),
      'annualRequestDays',(SELECT coalesce(sum(lr.days),0)::text FROM leave_request lr JOIN target t ON t.person_id=lr.person_id JOIN annual_type at ON at.id=lr.leave_type_id
        WHERE lr.status='approved' AND lr.from_date >= DATE '2026-10-20' AND lr.to_date <= DATE '2026-11-12')
    )::text
  `, { name: 'g84-annual-projection-final-readback', config })
  const outDir = path.join(config.runDir, 'data')
  mkdirSync(outDir, { recursive: true, mode: 0o700 })
  writeFileSync(path.join(outDir, 'g84-annual-projection.json'), `${JSON.stringify({ gap: 'G-84 annual part', database: config.expectedDb,
    oracle: { annualEntitlementDays: annualEntitlement, completedMonthsAtFirst, expectedInitial, completedMonthsAtSecond,
      expectedAfterAccrual, expectedRemainder }, baseline: baselineState, result, sqlEvidence: path.relative(config.runDir, readback.path).split(path.sep).join('/'),
    readback: JSON.parse(readback.result.trim()) }, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify({ firstCapped: result.firstRequest.cappedAtBalance, secondCappedToRemainder: result.secondRequest.cappedAtBalance,
    finalAvailableDays: result.secondRequest.remainingDays, ledgerOpeningOrAccrualRows: baselineState.annualOpeningOrAccrualRows })}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
