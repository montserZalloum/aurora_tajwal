import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p7 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_maint05_202605' || config.apiPort !== 3640 || config.appPort !== 4813) {
  throw new HarnessError('CONFIGURATION', 'MAINT05 P-7 requires the guarded May DB and API/app ports 3640/4813.')
}
const runDir = config.runDir
const reportPath = path.join(runDir, 'data/stage2-maint05-p7-lines.json')
const resumeState = existsSync(reportPath)
  ? JSON.parse(readFileSync(reportPath, 'utf8')) as { database: string; entered?: Array<Record<string, unknown>> }
  : null
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as {
  scope: { department: { id: string } }
  persons: Array<{ id: string; alias: string; jobNumber: string }>
}
const seq1 = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-maint05-p2-seq1-run.json'), 'utf8')) as {
  database: string; persistedRunCount: number; payslipCount: number; haltedPayslips: unknown[]; actionError: string | null
  runs: Array<{ id: string; sequence: number; status: string }>
}
const categoryState = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-maint05-p7-categories.json'), 'utf8')) as {
  database: string; valid: boolean; categories: Array<{ key: string; nameAr: string; sign: number }>
}
const categoryByKey = new Map(categoryState.categories.map(row => [row.key, row]))
const personByAlias = new Map(world.persons.map(person => [person.alias, person]))
const sourceRows = [
  { alias: 'N13', sourceCell: 'SALARY!BE41', sourceAmount: '18.75', sign: 1 as const, categoryKey: 'salary_difference' },
  { alias: 'N32', sourceCell: 'SALARY!BE60', sourceAmount: '12.5', sign: 1 as const, categoryKey: 'salary_difference' },
  { alias: 'N37', sourceCell: 'SALARY!BE65', sourceAmount: '33.85416666666663', sign: 1 as const, categoryKey: 'salary_difference' },
  { alias: 'N35', sourceCell: 'SALARY!BN63', sourceAmount: '200', sign: -1 as const, categoryKey: 'manual_deduction' },
  { alias: 'N38', sourceCell: 'SALARY!BN66', sourceAmount: '12.903225806451612', sign: -1 as const, categoryKey: 'manual_deduction' },
]
const roundToFour = (amount: string) => {
  const match = amount.match(/^(\d+)(?:\.(\d+))?$/)
  if (!match) throw new HarnessError('CONFIGURATION', `Invalid source amount ${amount}.`)
  const integer = BigInt(match[1])
  const fraction = (match[2] ?? '').padEnd(5, '0')
  let units = integer * 10_000n + BigInt(fraction.slice(0, 4))
  if (Number(fraction[4] ?? '0') >= 5) units += 1n
  return `${units / 10_000n}.${String(units % 10_000n).padStart(4, '0')}`
}
const requested = sourceRows.map(row => {
  const person = personByAlias.get(row.alias)
  const category = categoryByKey.get(row.categoryKey)
  if (!person || !category || Number(category.sign) !== row.sign) throw new HarnessError('CONFIGURATION', `P-7 input lookup failed for ${row.alias}.`)
  const enteredAmount = roundToFour(row.sourceAmount)
  const signedSource = row.sign * Number(row.sourceAmount)
  const signedEntered = row.sign * Number(enteredAmount)
  return { ...row, personId: person.id, jobNumber: person.jobNumber, categoryLabel: category.nameAr,
    signedSourceAmount: `${row.sign < 0 ? '-' : '+'}${row.sourceAmount}`,
    enteredAmount, signedEnteredAmount: `${row.sign < 0 ? '-' : '+'}${enteredAmount}`,
    signedPrecisionDelta: (signedEntered - signedSource).toFixed(12).replace(/0+$/, '').replace(/\.$/, ''),
    reason: `MAINT05 May 2026 ${row.sourceCell}; workbook manual input; client voucher/reason remains pending` }
})
const run1 = seq1.runs[0]
if (seq1.database !== config.expectedDb || seq1.persistedRunCount !== 1 || seq1.runs.length !== 1
  || run1?.sequence !== 1 || run1.status !== 'completed' || seq1.payslipCount !== 42
  || seq1.haltedPayslips.length !== 0 || seq1.actionError !== null
  || categoryState.database !== config.expectedDb || categoryState.valid !== true
  || categoryState.categories.length !== 2 || requested.length !== 5) {
  throw new HarnessError('CONFIGURATION', 'MAINT05 P-7 requires the completed sequence-1 run, five non-halted slips, and the two verified A-6 categories.')
}

const q = (value: string) => `'${value.replaceAll("'", "''")}'`
const departmentId = world.scope.department.id.replaceAll("'", "''")
const beforeRaw = readonlyQuery(`
  WITH runs AS (
    SELECT r.id,r.sequence,r.status FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
    WHERE ap.department_id='${departmentId}' AND ap.year_month='2026-05'
  )
  SELECT json_build_object('database',current_database(),
    'runs',COALESCE((SELECT json_agg(json_build_object('id',id,'sequence',sequence,'status',status) ORDER BY sequence) FROM runs),'[]'::json),
    'payslipCount',(SELECT count(*)::int FROM payslip ps JOIN runs r ON r.id=ps.payroll_run_id),
    'settlementLineCount',(SELECT count(*)::int FROM payslip_line pl JOIN payslip ps ON ps.id=pl.payslip_id JOIN runs r ON r.id=ps.payroll_run_id WHERE pl.line_type='settlement_component'),
    'advanceInstallments',(SELECT count(*)::int FROM opening_balance_installment oi JOIN opening_balance_plan p ON p.id=oi.plan_id WHERE p.kind='advance_plan' AND oi.due_period='2026-05' AND oi.state='scheduled'),
    'advanceAmount',(SELECT COALESCE(sum(oi.amount),0)::text FROM opening_balance_installment oi JOIN opening_balance_plan p ON p.id=oi.plan_id WHERE p.kind='advance_plan' AND oi.due_period='2026-05' AND oi.state='scheduled'))::text
`, { name: 'stage2-maint05-p7-seq1-preflight', config })
const before = JSON.parse(beforeRaw.result.trim()) as Record<string, any>
const expectedPriorLines = resumeState?.entered?.length === 5 ? 5 : 0
if (before.database !== config.expectedDb || before.runs.length !== 1 || before.runs[0]?.id !== run1.id
  || before.runs[0]?.sequence !== 1 || before.runs[0]?.status !== 'completed'
  || before.payslipCount !== 42 || before.settlementLineCount !== expectedPriorLines
  || before.advanceInstallments !== 41 || Number(before.advanceAmount) !== 4950) {
  throw new HarnessError('DATABASE_GUARD', `MAINT05 P-7 preflight refused: sequence 1, zero settlement lines, or advance schedule differs: ${JSON.stringify(before)}.`)
}

const entered: Array<Record<string, unknown>> = resumeState?.entered?.length === 5
  ? resumeState.entered
  : []
let makerFailure: Record<string, unknown> | null = null
const browser = await launchBrowser(config)
try {
  if (!entered.length) {
    const makerContext = await createContext(browser, { config, userId: 'QA-MAINT05-PAYROLL' })
    try {
      const page = await loginAs(makerContext, 'QA-MAINT05-PAYROLL', config)
      for (const [index, item] of requested.entries()) {
        try {
          const result = await p7.addComponent(page, { personSearch: item.jobNumber, categoryLabel: item.categoryLabel,
            sign: item.sign, amount: item.enteredAmount, targetPeriod: '2026-05', reason: item.reason }, {
            config, ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage2-p7-maint05-first-maker-line' } : {}),
          }) as { status?: number; id?: string; targetPeriod?: string; sign?: number; approvalStatus?: string }
          entered.push({ ...item, lineId: result.id, httpStatus: result.status, targetPeriod: result.targetPeriod,
            approvalStatus: result.approvalStatus, maker: 'QA-MAINT05-PAYROLL / scoped payroll accountant' })
        } catch (error) {
          const row = error as { name?: unknown; message?: unknown; status?: unknown; kind?: unknown; payload?: unknown }
          makerFailure = { alias: item.alias, name: typeof row.name === 'string' ? row.name : 'Error',
            message: typeof row.message === 'string' ? row.message : String(error), status: typeof row.status === 'number' ? row.status : null,
            kind: typeof row.kind === 'string' ? row.kind : null, payload: row.payload ?? null,
            bodyText: (await page.locator('body').innerText().catch(() => '')).slice(-6000) }
          await page.screenshot({ path: path.join(runDir, 'screenshots/stage2-p7-maint05-maker-error.png'), fullPage: true }).catch(() => undefined)
          break
        }
      }
    } finally { await closeContext(makerContext) }
  }

  const enteredIds = entered.map(row => q(String(row.lineId))).join(',') || "''"
  const pendingRaw = readonlyQuery(`
    SELECT json_build_object('database',current_database(),
      'rows',COALESCE(json_agg(json_build_object('lineId',pl.id,'payslipId',ps.id,'personId',p.id,'jobNumber',p.master_job_number,
        'period',ps.period_ref,'lineType',pl.line_type,'amount',pl.amount::text,'exactAmount',pl.exact_amount::text,
        'category',sc.name_ar,'categorySign',sc.sign,'status',pl.adjustment_status,'requestedAmount',pl.adjustment_request->>'amount',
        'targetPeriod',pl.adjustment_request->>'target_period','payable',pl.payable,'proposedBy',maker.login,'approvedBy',checker.login)
        ORDER BY p.master_job_number),'[]'::json))::text
    FROM payslip_line pl JOIN payslip ps ON ps.id=pl.payslip_id JOIN person p ON p.id=ps.person_id
      LEFT JOIN settlement_category sc ON sc.id=pl.settlement_category_id
      LEFT JOIN user_account maker ON maker.id=pl.adjustment_proposed_by LEFT JOIN user_account checker ON checker.id=pl.adjustment_approved_by
    WHERE pl.id IN (${enteredIds}) AND pl.line_type='settlement_component'
  `, { name: 'stage2-maint05-p7-pending-readback', config })
  const pending = JSON.parse(pendingRaw.result.trim()) as { database: string; rows: Array<Record<string, any>> }
  const expectedIdByAlias = new Map(entered.map(row => [String(row.alias), String(row.lineId)]))
  const pendingMismatches = requested.filter(item => {
    const row = pending.rows.find(candidate => candidate.lineId === expectedIdByAlias.get(item.alias))
    return !row || row.status !== 'pending' || row.period !== '2026-05' || row.targetPeriod !== '2026-05'
      || row.category !== item.categoryLabel || Number(row.categorySign) !== item.sign
      || Number(row.requestedAmount).toFixed(4) !== Number(item.signedEnteredAmount).toFixed(4) || row.payable !== false
      || row.proposedBy !== 'QA-MAINT05-PAYROLL'
  })
  if (pending.database !== config.expectedDb || entered.length !== 5 || pending.rows.length !== 5 || pendingMismatches.length) {
    const partial = { database: config.expectedDb, maker: 'QA-MAINT05-PAYROLL', checker: null, before, requested, entered,
      pendingReadback: pending.rows, makerFailure, pendingMismatches, approved: [], approvalFailure: null, finalReadback: [], valid: false,
      sqlEvidence: [beforeRaw.path, pendingRaw.path] }
    mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
    writeFileSync(reportPath, `${JSON.stringify(partial, null, 2)}\n`, { mode: 0o600 })
    throw new HarnessError('DATABASE', `MAINT05 P-7 maker lines did not all read back pending; checker was not run: ${JSON.stringify({ entered: entered.length, readback: pending.rows.length, pendingMismatches, makerFailure })}.`)
  }

  const checkerContext = await createContext(browser, { config, userId: 'QA-MAINT05-HR' })
  const approved: Array<Record<string, unknown>> = []
  let approvalFailure: Record<string, unknown> | null = null
  try {
    const page = await loginAs(checkerContext, 'QA-MAINT05-HR', config)
    for (const [index, item] of entered.entries()) {
      try {
        const result = await p7.approveAdjustment(page, { id: String(item.lineId),
          reason: 'اعتماد فروقات وخصومات MAINT05 May 2026 حسب مدخلات التغطية' }, {
          config, ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage2-p7-maint05-first-checker-approval' } : {}),
        }) as { status?: number; id?: string; approvalStatus?: string }
        approved.push({ alias: item.alias, lineId: result.id, httpStatus: result.status,
          approvalStatus: result.approvalStatus, checker: 'QA-MAINT05-HR / scoped HR checker' })
      } catch (error) {
        const row = error as { name?: unknown; message?: unknown; status?: unknown; kind?: unknown; payload?: unknown }
        approvalFailure = { alias: item.alias, name: typeof row.name === 'string' ? row.name : 'Error',
          message: typeof row.message === 'string' ? row.message : String(error), status: typeof row.status === 'number' ? row.status : null,
          kind: typeof row.kind === 'string' ? row.kind : null, payload: row.payload ?? null,
          bodyText: (await page.locator('body').innerText().catch(() => '')).slice(-6000) }
        await page.screenshot({ path: path.join(runDir, 'screenshots/stage2-p7-maint05-checker-error.png'), fullPage: true }).catch(() => undefined)
        break
      }
    }
  } finally { await closeContext(checkerContext) }

  const finalRaw = readonlyQuery(`
    SELECT json_build_object('database',current_database(),
      'rows',COALESCE(json_agg(json_build_object('lineId',pl.id,'payslipId',ps.id,'personId',p.id,'jobNumber',p.master_job_number,
        'period',ps.period_ref,'lineType',pl.line_type,'amount',pl.amount::text,'exactAmount',pl.exact_amount::text,
        'category',sc.name_ar,'categorySign',sc.sign,'status',pl.adjustment_status,'requestedAmount',pl.adjustment_request->>'amount',
        'targetPeriod',pl.adjustment_request->>'target_period','payable',pl.payable,'proposedBy',maker.login,'approvedBy',checker.login)
        ORDER BY p.master_job_number),'[]'::json))::text
    FROM payslip_line pl JOIN payslip ps ON ps.id=pl.payslip_id JOIN person p ON p.id=ps.person_id
      LEFT JOIN settlement_category sc ON sc.id=pl.settlement_category_id
      LEFT JOIN user_account maker ON maker.id=pl.adjustment_proposed_by LEFT JOIN user_account checker ON checker.id=pl.adjustment_approved_by
    WHERE pl.id IN (${enteredIds}) AND pl.line_type='settlement_component'
  `, { name: 'stage2-maint05-p7-approved-readback', config })
  const final = JSON.parse(finalRaw.result.trim()) as { database: string; rows: Array<Record<string, any>> }
  const mismatches = requested.filter(item => {
    const row = final.rows.find(candidate => candidate.lineId === expectedIdByAlias.get(item.alias))
    return !row || row.status !== 'approved' || row.payable !== true || row.period !== '2026-05' || row.targetPeriod !== '2026-05'
      || row.category !== item.categoryLabel || Number(row.categorySign) !== item.sign
      || Number(row.amount).toFixed(4) !== Number(item.signedEnteredAmount).toFixed(4)
      || row.proposedBy !== 'QA-MAINT05-PAYROLL' || row.approvedBy !== 'QA-MAINT05-HR'
  })
  const report = { database: config.expectedDb, route: 'P-7 → تسوية جديدة → maker proposal → scoped HR checker approval',
    period: '2026-05', maker: 'QA-MAINT05-PAYROLL / scoped payroll accountant', checker: 'QA-MAINT05-HR / scoped HR checker',
    before, requested, entered, pendingReadback: pending.rows, makerFailure, approved, approvalFailure,
    finalReadback: final.rows, mismatches, sqlEvidence: [beforeRaw.path, pendingRaw.path, finalRaw.path],
    amountPrecision: { maximumDecimals: 4, sourceRowsWithMoreThanFourDecimals: ['N37', 'N38'],
      action: 'entered nearest supported 4-decimal JOD amount; signed differences are retained per row; both round to the same 2-decimal display amount as the source' },
    valid: final.database === config.expectedDb && entered.length === 5 && approved.length === 5 && final.rows.length === 5 && mismatches.length === 0
      && makerFailure === null && approvalFailure === null }
  mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify({ database: report.database, entered: entered.length, pending: pending.rows.length,
    approved: approved.length, readback: final.rows.length, mismatches, makerFailure, approvalFailure,
    roundedAmounts: requested.filter(row => row.sourceAmount !== row.enteredAmount).map(row => ({ alias: row.alias, source: row.sourceAmount,
      entered: row.enteredAmount, signedPrecisionDelta: row.signedPrecisionDelta })), valid: report.valid })}\n`)
  if (!report.valid) throw new HarnessError('DATABASE', `MAINT05 P-7 maker/checker readback mismatch: ${JSON.stringify({ mismatches, makerFailure, approvalFailure })}.`)
} finally { await browser.close() }
