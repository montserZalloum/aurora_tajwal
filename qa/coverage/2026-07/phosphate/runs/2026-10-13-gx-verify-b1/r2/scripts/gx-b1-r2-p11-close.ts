import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/browser.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/auth.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/sql.js'
import { p11 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/actions/index.js'

const config = loadConfig()
assert.equal(config.expectedDb, 'tajwal_qa_gx_b1r2')
const firstRun = JSON.parse(readFileSync(path.join(config.runDir, 'data/gx-b1-r2-first-p2.json'), 'utf8')) as {
  readiness: { p2SelectedPeriod: { month: string; scope: string } }
}
const target = firstRun.readiness.p2SelectedPeriod
const departmentName = readonlyQuery(`SELECT name_ar FROM department WHERE id='${target.scope}'`, { name: 'gx-b1-r2-p11-close-department-label', config }).result.trim()
assert.ok(departmentName, 'Phosphate department must resolve from the first P-2 selection')
const readinessPath = path.join(config.runDir, 'data/gx-b1-r2-p11-readiness-after-cash-file.json')
const priorReadiness = JSON.parse(readFileSync(readinessPath, 'utf8')) as { readiness: { status: string; blockerCount: number; proposeEnabled: boolean } }
assert.equal(priorReadiness.readiness.status, 'مفتوح')
assert.equal(priorReadiness.readiness.blockerCount, 0)
assert.equal(priorReadiness.readiness.proposeEnabled, true)

const payrollActor = 'QA-GX-QB1-PAYROLL'
const hrActor = 'QA-GX-QB1-HR'
const browser = await launchBrowser(config)
const proposer = await createContext(browser, { config, userId: payrollActor })
let approver: Awaited<ReturnType<typeof createContext>> | undefined
let propose: { status: number; json: Record<string, unknown> } | undefined
let approve: { status: number; json: Record<string, unknown> } | undefined
let closedReadiness: Awaited<ReturnType<typeof p11.readReadiness>> | undefined
let screenshot: string | null = null
try {
  const payrollPage = await loginAs(proposer, payrollActor, config)
  propose = await p11.propose(payrollPage, { month: target.month, scope: departmentName }, { config, evidence: 'none' })
  const proposedState = propose.json.status
  assert.ok(propose.status >= 200 && propose.status < 300)
  assert.equal(proposedState, 'proposed')

  approver = await createContext(browser, { config, userId: hrActor })
  const hrPage = await loginAs(approver, hrActor, config)
  approve = await p11.approve(hrPage, { month: target.month, scope: departmentName }, { config, evidence: 'none' })
  assert.ok(approve.status >= 200 && approve.status < 300)
  assert.equal(approve.json.status, 'closed')
  closedReadiness = await p11.readReadiness(hrPage, { month: target.month, scope: departmentName }, { config, evidence: 'none' })
  assert.equal(closedReadiness.status, 'مقفل')
  const closedBadge = hrPage.getByTestId('p11-status')
  await closedBadge.waitFor({ state: 'visible' })
  mkdirSync(path.join(config.runDir, 'screenshots'), { recursive: true, mode: 0o700 })
  screenshot = path.join(config.runDir, 'screenshots/gx-b1-r2-p11-period-closed.png')
  await closedBadge.screenshot({ path: screenshot, animations: 'disabled', timeout: config.timeoutMs })
} finally {
  if (approver) await closeContext(approver, { config })
  await closeContext(proposer, { config })
  await browser.close()
}

const periodId = JSON.parse(readFileSync(path.join(config.runDir, 'data/gx-b1-r2-first-p2.json'), 'utf8')).firstRun.readback.periodId as string
const closeReadback = readonlyQuery(`
  WITH target_period AS (
    SELECT ap.* FROM accounting_period ap WHERE ap.id='${periodId}' AND ap.department_id='${target.scope}' AND ap.year_month='${target.month}'
  ), latest_payment AS (
    SELECT r.id, r.sequence, r.status
      FROM payroll_run r JOIN target_period ap ON ap.id=r.accounting_period_id
     WHERE r.version_kind='payment' ORDER BY r.sequence DESC LIMIT 1
  ), aliases(alias, person_pattern) AS (VALUES
    ('E04','%موظف اختبار E04%'), ('E05','%موظف اختبار E05%'), ('E12','%موظف اختبار E12%'),
    ('E16','%موظف اختبار E16%'), ('E18','%موظف اختبار E18%'), ('E20','%موظف اختبار E20%'),
    ('E25','%موظف اختبار E25%'), ('E27','%موظف اختبار E27%'), ('E37','%موظف اختبار E37%'),
    ('E39','%موظف اختبار E39%'), ('E40','%موظف اختبار E40%')
  ), cohort AS (
    SELECT a.alias, p.id AS person_id FROM aliases a
    LEFT JOIN person p ON p.status <> 'archived' AND p.merged_into_person_id IS NULL
     AND (p.name_ar ILIKE a.person_pattern OR p.name_en ILIKE a.person_pattern OR p.master_job_number ILIKE a.person_pattern)
  ), latest_slips AS (
    SELECT c.alias, ps.id, ps.status, ps.net::text AS net
      FROM cohort c JOIN latest_payment lp ON true
      JOIN payslip ps ON ps.person_id=c.person_id AND ps.payroll_run_id=lp.id AND ps.period_ref='${target.month}'
  ), settlements AS (
    SELECT s.status, count(*)::int AS row_count, sum(s.net)::text AS net_total
      FROM settlement s WHERE s.period_ref='${target.month}' AND s.status <> 'superseded'
     GROUP BY s.status
  ), instruction_summary AS (
    SELECT count(*)::int AS row_count, count(*) FILTER (WHERE pi.status='normal')::int AS normal_count,
           count(*) FILTER (WHERE pi.payment_file_id IS NOT NULL)::int AS filed_count,
           sum(pi.amount)::text AS total_amount
      FROM payment_instruction pi JOIN settlement s ON s.id=pi.settlement_id
     WHERE s.period_ref='${target.month}' AND s.status <> 'superseded'
  ), cash_files AS (
    SELECT id, channel, scope_ref, status, instruction_count, total::text AS total
      FROM payment_file WHERE channel='cash' AND scope_ref='${target.month}' ORDER BY generated_at DESC LIMIT 5
  )
  SELECT json_build_object(
    'periodMatches', (SELECT count(*)::int FROM target_period),
    'period', (SELECT json_build_object(
      'id', id, 'status', status,
      'proposer', (SELECT login FROM user_account WHERE user_account.id=target_period.proposed_by),
      'approver', (SELECT login FROM user_account WHERE user_account.id=target_period.approved_by),
      'closedAt', closed_at::text, 'snapshotRunIdMatchesLatestPayment', snapshot_run_id=(SELECT id FROM latest_payment)
    ) FROM target_period),
    'latestPaymentRun', (SELECT json_build_object('sequence', sequence, 'status', status) FROM latest_payment),
    'frozenSlipCount', (SELECT count(*)::int FROM latest_slips),
    'frozenSlipNetTotal', (SELECT sum(net::numeric)::text FROM latest_slips),
    'slipsByAlias', COALESCE((SELECT json_agg(json_build_object('alias', alias, 'status', status, 'net', net) ORDER BY alias) FROM latest_slips), '[]'::json),
    'settlementsByStatus', COALESCE((SELECT json_object_agg(status, json_build_object('rows', row_count, 'netTotal', net_total)) FROM settlements), '{}'::json),
    'instructions', (SELECT json_build_object('rows', row_count, 'normalRows', normal_count, 'filedRows', filed_count, 'totalAmount', total_amount) FROM instruction_summary),
    'cashFiles', COALESCE((SELECT json_agg(json_build_object('id', id, 'status', status, 'instructionCount', instruction_count, 'total', total) ORDER BY id) FROM cash_files), '[]'::json)
  )::text
`, { name: 'gx-b1-r2-p11-closed-business-readback', config })
const readback = JSON.parse(closeReadback.result.trim()) as {
  periodMatches: number
  period: { id: string; status: string; proposer: string | null; approver: string | null; closedAt: string | null; snapshotRunIdMatchesLatestPayment: boolean } | null
  latestPaymentRun: { sequence: number; status: string } | null
  frozenSlipCount: number
  frozenSlipNetTotal: string | null
  slipsByAlias: Array<{ alias: string; status: string; net: string }>
  settlementsByStatus: Record<string, { rows: number; netTotal: string | null }>
  instructions: { rows: number; normalRows: number; filedRows: number; totalAmount: string | null } | null
  cashFiles: Array<{ id: string; status: string; instructionCount: number; total: string }>
}
assert.equal(readback.periodMatches, 1)
assert.equal(readback.period?.status, 'closed')
assert.equal(readback.period?.proposer, payrollActor)
assert.equal(readback.period?.approver, hrActor)
assert.ok(readback.period?.closedAt)
assert.equal(readback.period?.snapshotRunIdMatchesLatestPayment, true)
assert.equal(readback.latestPaymentRun?.status, 'frozen')
assert.equal(readback.frozenSlipCount, 11)
assert.equal(readback.slipsByAlias.length, 11)
assert.equal(readback.cashFiles.length, 1)
assert.equal(readback.cashFiles[0]?.status, 'generated')
assert.equal(readback.cashFiles[0]?.instructionCount, 9)
assert.equal(readback.cashFiles[0]?.total, '6894.26')
assert.equal(readback.instructions?.rows, 9)
assert.equal(readback.instructions?.normalRows, 9)
assert.equal(readback.instructions?.filedRows, 9)

const artifact = {
  database: config.expectedDb,
  period: target.month,
  actorRoles: { proposer: payrollActor, approver: hrActor },
  actionsUsed: ['p11.readReadiness', 'p11.propose', 'p11.approve'],
  propose: { httpStatus: propose?.status, returnedStatus: propose?.json.status },
  approve: { httpStatus: approve?.status, returnedStatus: approve?.json.status },
  finalUiReadiness: closedReadiness ? {
    status: closedReadiness.status,
    paymentRun: closedReadiness.paymentRun,
    workflow: closedReadiness.workflow,
    proposeEnabled: closedReadiness.proposeEnabled,
    approveEnabled: closedReadiness.approveEnabled,
    blockerCount: closedReadiness.blockers.length,
  } : null,
  sqlReadback: readback,
  sqlReadbackArtifact: path.relative(config.runDir, closeReadback.path),
  screenshot: screenshot ? path.relative(config.runDir, screenshot) : null,
  checks: {
    twoRoleCloseCompleted: propose?.json.status === 'proposed' && approve?.json.status === 'closed' && readback.period?.proposer === payrollActor && readback.period?.approver === hrActor,
    JulyClosed: readback.period?.status === 'closed' && Boolean(readback.period.closedAt),
    historicalFrozenRunSnapshotted: readback.period?.snapshotRunIdMatchesLatestPayment === true && readback.latestPaymentRun?.status === 'frozen',
    allElevenFrozenSlipsReadable: readback.frozenSlipCount === 11 && readback.slipsByAlias.length === 11,
    nineCashInstructionsFiledOnce: readback.instructions?.rows === 9 && readback.instructions.normalRows === 9 && readback.instructions.filedRows === 9,
    generatedCashFileNineAndAmountMatches: readback.cashFiles.length === 1 && readback.cashFiles[0]?.instructionCount === 9 && readback.cashFiles[0]?.total === '6894.26',
    actualClientPaymentConfirmed: false,
  },
  capturedAt: new Date().toISOString(),
}
const output = path.join(config.runDir, 'data/gx-b1-r2-p11-closed-baseline.json')
mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
writeFileSync(output, `${JSON.stringify(artifact, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(JSON.stringify({ output, periodStatus: readback.period?.status, proposer: readback.period?.proposer, approver: readback.period?.approver, slips: readback.frozenSlipCount, instructions: readback.instructions?.rows, cashFiles: readback.cashFiles.length }) + '\n')
assert.ok(Object.entries(artifact.checks).filter(([key]) => key !== 'actualClientPaymentConfirmed').every(([, value]) => value === true), 'P-11 close did not preserve the expected frozen money/readiness state')
