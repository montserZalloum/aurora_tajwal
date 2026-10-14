import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p7 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gold05_202605' || config.apiPort !== 3630 || config.appPort !== 4803) {
  throw new HarnessError('CONFIGURATION', 'GOLD05 P-7 requires the guarded May DB and API/app ports 3630/4803.')
}
const runDir = config.runDir
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as {
  scope: { department: { id: string } }
  persons: Array<{ id: string; alias: string; jobNumber: string }>
}
const categoryState = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-gold05-p7-categories.json'), 'utf8')) as {
  database: string; valid: boolean; categories: Array<{ key: string; nameAr: string; sign: number }>
}
const firstRun = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-gold05-p2-run.json'), 'utf8')) as {
  database: string; actionError: string | null; persistedRunCount: number; payslipCount: number; haltedPayslips: unknown[]
  runs: Array<{ id: string; sequence: number; status: string }>
}
const earlyAttempt = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-gold05-p7-pre-p2-attempt.json'), 'utf8')) as {
  p7RequiresComputedSlip: boolean; entered: unknown[]; failure: Record<string, unknown> | null
}
if (categoryState.database !== config.expectedDb || categoryState.valid !== true
  || !['salary_difference', 'manual_deduction', 'gross_override'].every(key => categoryState.categories.some(row => row.key === key))
  || firstRun.database !== config.expectedDb || firstRun.actionError !== null || firstRun.persistedRunCount !== 1
  || firstRun.payslipCount !== 14 || firstRun.haltedPayslips.length !== 0 || firstRun.runs[0]?.sequence !== 1
  || earlyAttempt.p7RequiresComputedSlip !== true || earlyAttempt.entered.length !== 0) {
  throw new HarnessError('CONFIGURATION', 'GOLD05 P-7 sequence requires the accepted sequence-1 run, approved categories, and pre-P-2 prerequisite evidence.')
}

const byAlias = new Map(world.persons.map(person => [person.alias, person]))
const categoryByKey = new Map(categoryState.categories.map(category => [category.key, category]))
const requested = [
  { alias: 'D05', sourceCell: 'BD', magnitude: '64.17', sign: 1 as const, categoryKey: 'salary_difference', purpose: 'salary difference' },
  { alias: 'D08', sourceCell: 'BD', magnitude: '5.19', sign: 1 as const, categoryKey: 'salary_difference', purpose: 'salary difference' },
  { alias: 'D09', sourceCell: 'BD', magnitude: '4.92', sign: 1 as const, categoryKey: 'salary_difference', purpose: 'salary difference' },
  { alias: 'D04', sourceCell: 'BM30', magnitude: '96.98', sign: -1 as const, categoryKey: 'manual_deduction', purpose: 'manual deduction' },
  { alias: 'D14', sourceCell: 'BI40', magnitude: '274.78', sign: 1 as const, categoryKey: 'gross_override', purpose: 'positive gross override' },
].map(item => {
  const person = byAlias.get(item.alias)
  const category = categoryByKey.get(item.categoryKey)
  if (!person || !category || Number(category.sign) !== item.sign) throw new HarnessError('CONFIGURATION', `GOLD05 P-7 input lookup failed for ${item.alias}.`)
  return { ...item, personId: person.id, jobNumber: person.jobNumber, categoryLabel: category.nameAr,
    signedAmount: `${item.sign < 0 ? '-' : '+'}${item.magnitude}`,
    reason: `GOLD05 May 2026 ${item.sourceCell} — workbook manual input; client voucher/reason remains pending` }
})
const q = (value: string) => `'${value.replaceAll("'", "''")}'`
const peopleIds = requested.map(row => q(row.personId)).join(',')
const beforeRaw = readonlyQuery(`
  SELECT json_build_object('database',current_database(),
    'mayRuns',COALESCE((SELECT json_agg(json_build_object('id',r.id,'sequence',r.sequence,'status',r.status) ORDER BY r.sequence)
      FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
      JOIN department d ON d.id=ap.department_id WHERE d.id='${world.scope?.department?.id ?? ''}' AND ap.year_month='2026-05'),'[]'::json),
    'mayPayslips',(SELECT count(*)::int FROM payslip WHERE period_ref='2026-05'),
    'maySettlementLines',(SELECT count(*)::int FROM payslip_line pl JOIN payslip ps ON ps.id=pl.payslip_id
      WHERE ps.period_ref='2026-05' AND pl.line_type='settlement_component'),
    'targetPersonLines',(SELECT count(*)::int FROM payslip_line pl JOIN payslip ps ON ps.id=pl.payslip_id
      WHERE ps.period_ref='2026-05' AND ps.person_id IN (${peopleIds}) AND pl.line_type='settlement_component'),
    'advanceCount',(SELECT count(*)::int FROM advance a WHERE a.person_id IN (${peopleIds})),
    'postedAdvancePlans',(SELECT count(*)::int FROM opening_balance_plan WHERE kind='advance_plan' AND status='posted'),
    'mayAdvanceInstallments',(SELECT count(*)::int FROM opening_balance_installment oi JOIN opening_balance_plan p ON p.id=oi.plan_id
      WHERE p.kind='advance_plan' AND oi.due_period='2026-05' AND oi.state='scheduled'),
    'mayAdvanceRecovery',(SELECT COALESCE(sum(oi.amount),0)::text FROM opening_balance_installment oi JOIN opening_balance_plan p ON p.id=oi.plan_id
      WHERE p.kind='advance_plan' AND oi.due_period='2026-05' AND oi.state='scheduled'))::text
`, { name: 'stage2-gold05-p7-seq1-preflight', config })
const before = JSON.parse(beforeRaw.result.trim()) as Record<string, any>
if (before.database !== config.expectedDb || before.mayPayslips !== 14 || before.mayRuns?.length !== 1
  || before.mayRuns[0].sequence !== 1 || before.mayRuns[0].status !== 'completed' || before.maySettlementLines !== 0
  || before.targetPersonLines !== 0 || before.advanceCount !== 0 || before.postedAdvancePlans !== 0
  || before.mayAdvanceInstallments !== 0 || Number(before.mayAdvanceRecovery) !== 0) {
  throw new HarnessError('DATABASE_GUARD', `GOLD05 P-7 preflight refused: a prior adjustment or advance exists, or seq1 readback differs: ${JSON.stringify(before)}.`)
}

const entered: Array<Record<string, unknown>> = []
let createFailure: Record<string, unknown> | null = null
const browser = await launchBrowser(config)
try {
  const makerContext = await createContext(browser, { config, userId: 'QA-GOLD05-PAYROLL' })
  try {
    const page = await loginAs(makerContext, 'QA-GOLD05-PAYROLL', config)
    for (const [index, item] of requested.entries()) {
      try {
        const result = await p7.addComponent(page, { personSearch: item.jobNumber, categoryLabel: item.categoryLabel,
          sign: item.sign, amount: item.magnitude, targetPeriod: '2026-05', reason: item.reason }, {
          config, ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage2-p7-gold05-first-maker-line' } : {}),
        }) as { status?: number; id?: string; targetPeriod?: string; sign?: number; approvalStatus?: string }
        entered.push({ ...item, lineId: result.id, httpStatus: result.status, targetPeriod: result.targetPeriod,
          approvalStatus: result.approvalStatus, maker: 'QA-GOLD05-PAYROLL / scoped payroll accountant' })
      } catch (error) {
        const row = error as { name?: unknown; message?: unknown; status?: unknown; kind?: unknown; payload?: unknown }
        createFailure = { alias: item.alias, name: typeof row.name === 'string' ? row.name : 'Error',
          message: typeof row.message === 'string' ? row.message : String(error), status: typeof row.status === 'number' ? row.status : null,
          kind: typeof row.kind === 'string' ? row.kind : null, payload: row.payload ?? null,
          bodyText: (await page.locator('body').innerText().catch(() => '')).slice(-6000) }
        await page.screenshot({ path: path.join(runDir, 'screenshots/stage2-p7-gold05-maker-error.png'), fullPage: true }).catch(() => undefined)
        break
      }
    }
  } finally { await closeContext(makerContext) }

  const ids = entered.map(row => q(String(row.lineId))).join(',')
  const pendingRaw = ids ? readonlyQuery(`
    SELECT COALESCE(json_agg(json_build_object('lineId',pl.id,'payslipId',ps.id,'personId',p.id,
      'alias',CASE WHEN p.master_job_number='90004' THEN 'D05' WHEN p.master_job_number='90007' THEN 'D08'
        WHEN p.master_job_number='90008' THEN 'D09' WHEN p.master_job_number='90003' THEN 'D04'
        WHEN p.master_job_number='90013' THEN 'D14' END,
      'jobNumber',p.master_job_number,'period',ps.period_ref,'lineType',pl.line_type,'amount',pl.amount::text,
      'exactAmount',pl.exact_amount::text,'category',sc.name_ar,'categorySign',sc.sign,'status',pl.adjustment_status,
      'requestedAmount',pl.adjustment_request->>'amount','targetPeriod',pl.adjustment_request->>'target_period',
      'proposedBy',proposer.login,'approvedBy',approver.login)
      ORDER BY p.master_job_number),'[]'::json)::text
    FROM payslip_line pl JOIN payslip ps ON ps.id=pl.payslip_id JOIN person p ON p.id=ps.person_id
      LEFT JOIN settlement_category sc ON sc.id=pl.settlement_category_id
      LEFT JOIN user_account proposer ON proposer.id=pl.adjustment_proposed_by
      LEFT JOIN user_account approver ON approver.id=pl.adjustment_approved_by
    WHERE pl.id IN (${ids}) AND pl.line_type='settlement_component'
  `, { name: 'stage2-gold05-p7-pending-readback', config }) : null
  const pending = pendingRaw ? JSON.parse(pendingRaw.result.trim()) as Array<Record<string, any>> : []
  if (pending.length !== entered.length || pending.some(row => row.status !== 'pending' || row.period !== '2026-05'
    || row.targetPeriod !== '2026-05' || row.proposedBy !== 'QA-GOLD05-PAYROLL')) {
    const failed = { database: config.expectedDb, before, requested, entered, pending, createFailure,
      harnessCheckFailure: 'P-7 proposal verifier expected a lowercase QA login, while user_account.login stores QA-GOLD05-PAYROLL uppercase.',
      checker: null, approved: [], valid: false, sqlEvidence: [beforeRaw.path, ...(pendingRaw ? [pendingRaw.path] : [])] }
    mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
    writeFileSync(path.join(runDir, 'data/stage2-gold05-p7-lines.json'), `${JSON.stringify(failed, null, 2)}\n`, { mode: 0o600 })
    throw new HarnessError('DATABASE', `GOLD05 P-7 maker lines did not all read back pending as expected; stopped before checker: ${JSON.stringify({ entered: entered.length, pending: pending.length, createFailure })}.`)
  }

  const checkerContext = await createContext(browser, { config, userId: 'QA-GOLD05-HR' })
  const approved: Array<Record<string, unknown>> = []
  let approvalFailure: Record<string, unknown> | null = null
  try {
    const page = await loginAs(checkerContext, 'QA-GOLD05-HR', config)
    for (const [index, item] of entered.entries()) {
      try {
        const result = await p7.approveAdjustment(page, { id: String(item.lineId),
          reason: 'اعتماد فروقات وتسويات GOLD05 May 2026 حسب توجيه التغطية' }, {
          config, ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage2-p7-gold05-first-checker-approval' } : {}),
        }) as { status?: number; id?: string; approvalStatus?: string }
        approved.push({ alias: item.alias, lineId: result.id, httpStatus: result.status,
          approvalStatus: result.approvalStatus, checker: 'QA-GOLD05-HR / scoped HR checker' })
      } catch (error) {
        const row = error as { name?: unknown; message?: unknown; status?: unknown; kind?: unknown; payload?: unknown }
        approvalFailure = { alias: item.alias, name: typeof row.name === 'string' ? row.name : 'Error',
          message: typeof row.message === 'string' ? row.message : String(error), status: typeof row.status === 'number' ? row.status : null,
          kind: typeof row.kind === 'string' ? row.kind : null, payload: row.payload ?? null,
          bodyText: (await page.locator('body').innerText().catch(() => '')).slice(-6000) }
        await page.screenshot({ path: path.join(runDir, 'screenshots/stage2-p7-gold05-checker-error.png'), fullPage: true }).catch(() => undefined)
        break
      }
    }
  } finally { await closeContext(checkerContext) }

  const afterRaw = readonlyQuery(`
    SELECT COALESCE(json_agg(json_build_object('lineId',pl.id,'payslipId',ps.id,'personId',p.id,
      'alias',CASE WHEN p.master_job_number='90004' THEN 'D05' WHEN p.master_job_number='90007' THEN 'D08'
        WHEN p.master_job_number='90008' THEN 'D09' WHEN p.master_job_number='90003' THEN 'D04'
        WHEN p.master_job_number='90013' THEN 'D14' END,
      'jobNumber',p.master_job_number,'period',ps.period_ref,'lineType',pl.line_type,'amount',pl.amount::text,
      'exactAmount',pl.exact_amount::text,'category',sc.name_ar,'categorySign',sc.sign,'status',pl.adjustment_status,
      'requestedAmount',pl.adjustment_request->>'amount','targetPeriod',pl.adjustment_request->>'target_period',
      'payable',pl.payable,'proposedBy',proposer.login,'approvedBy',approver.login)
      ORDER BY p.master_job_number),'[]'::json)::text
    FROM payslip_line pl JOIN payslip ps ON ps.id=pl.payslip_id JOIN person p ON p.id=ps.person_id
      LEFT JOIN settlement_category sc ON sc.id=pl.settlement_category_id
      LEFT JOIN user_account proposer ON proposer.id=pl.adjustment_proposed_by
      LEFT JOIN user_account approver ON approver.id=pl.adjustment_approved_by
    WHERE pl.id IN (${ids}) AND pl.line_type='settlement_component'
  `, { name: 'stage2-gold05-p7-approved-readback', config })
  const finalRows = JSON.parse(afterRaw.result.trim()) as Array<Record<string, any>>
  const mismatches = requested.filter(item => {
    const row = finalRows.find(candidate => candidate.alias === item.alias)
    return !row || row.status !== 'approved' || row.payable !== true || row.period !== '2026-05'
      || row.targetPeriod !== '2026-05' || row.categorySign !== item.sign
      || Number(row.amount).toFixed(2) !== Number(`${item.sign < 0 ? '-' : ''}${item.magnitude}`).toFixed(2)
      || row.proposedBy !== 'QA-GOLD05-PAYROLL' || row.approvedBy !== 'QA-GOLD05-HR'
  })
  const report = { database: config.expectedDb, path: 'P-7 → تسوية جديدة → maker proposal → scoped HR checker approval',
    p7BeforeP2: { attempted: true, accepted: false, reason: earlyAttempt.failure }, before,
    requested, entered, pendingReadback: pending, createFailure, checker: 'QA-GOLD05-HR / scoped HR checker', approved,
    approvalFailure, finalReadback: finalRows, mismatches, sqlEvidence: [beforeRaw.path, ...(pendingRaw ? [pendingRaw.path] : []), afterRaw.path],
    valid: entered.length === 5 && approved.length === 5 && finalRows.length === 5 && mismatches.length === 0 && !createFailure && !approvalFailure,
    runBasis: 'Sequence 2 is required to carry the approved P-7 lines; sequence 1 is the required first compute.' }
  mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(runDir, 'data/stage2-gold05-p7-lines.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify({ database: report.database, entered: entered.length, pending: pending.length,
    approved: approved.length, readback: finalRows.length, mismatches, createFailure, approvalFailure, valid: report.valid })}\n`)
  if (!report.valid) throw new HarnessError('DATABASE', `GOLD05 P-7 maker/checker readback mismatch: ${JSON.stringify({ mismatches, createFailure, approvalFailure })}.`)
} finally { await browser.close() }
