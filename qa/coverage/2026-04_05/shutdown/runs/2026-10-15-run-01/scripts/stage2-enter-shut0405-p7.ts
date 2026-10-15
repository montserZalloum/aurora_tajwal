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
if (config.expectedDb !== 'tajwal_qa_shut0405_202605' || config.apiPort !== 3650 || config.appPort !== 4823) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 P-7 requires the guarded working DB and API/app ports 3650/4823.')
}
const runDir = config.runDir
const reportPath = path.join(runDir, 'data/stage2-shut0405-p7-lines.json')
const resume = existsSync(reportPath) ? JSON.parse(readFileSync(reportPath, 'utf8')) as { database: string; entered?: Array<Record<string, unknown>> } : null
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as {
  people: Array<{ alias: string; personId: string; masterJobNumber: string }>; cycle: { id: string }
}
const seq1Slips = JSON.parse(readFileSync(path.join(runDir, 'system/payslips-seq1.json'), 'utf8')) as {
  slips: Array<{ alias: string; period: string }>
}
const seq1 = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-shut0405-p2-seq1-run.json'), 'utf8')) as {
  database: string; runCount: number; runs: Array<{ id: string; sequence: number; status: string; payCycleId: string }>
  payslipCount: number; bothHalvesPriced: boolean; haltedPayslips: unknown[]; stopReason: string | null
}
const categoryState = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-shut0405-p7-category.json'), 'utf8')) as {
  database: string; valid: boolean; category: { id: string; nameAr: string; sign: number }
}
const category = categoryState.category
const personByAlias = new Map(world.people.map(person => [person.alias, person]))
const sourceRows = [
  { alias: 'S002', sourceRows: '3', amount: '5' },
  { alias: 'S056', sourceRows: '59', amount: '5' },
  { alias: 'S064', sourceRows: '67', amount: '5' },
  { alias: 'S085', sourceRows: '88,89', amount: '10' },
  { alias: 'S260', sourceRows: '268,269', amount: '5' },
  { alias: 'S318', sourceRows: '328', amount: '5' },
]
const requested = sourceRows.map(row => {
  const person = personByAlias.get(row.alias)
  if (!person) throw new HarnessError('CONFIGURATION', `P-7 setup-inputs alias ${row.alias} has no accepted person mapping.`)
  const availablePeriods = seq1Slips.slips.filter(slip => slip.alias === row.alias).map(slip => slip.period)
  const targetPeriod = availablePeriods.includes('2026-05') ? '2026-05'
    : availablePeriods.includes('2026-04') ? '2026-04' : null
  if (!targetPeriod) throw new HarnessError('CONFIGURATION', `P-7 alias ${row.alias} has no April/May cycle payslip to target.`)
  return { ...row, personId: person.personId, jobNumber: person.masterJobNumber,
    targetPeriod, availablePeriods: [...new Set(availablePeriods)].sort(), signedAmount: `-${Number(row.amount).toFixed(4)}`,
    reason: `SHUT0405 AS input rows ${row.sourceRows}; target half ${targetPeriod}; deduction reason and voucher pending OR-SHUT-AS.` }
})
const run1 = seq1.runs[0]
if (seq1.database !== config.expectedDb || seq1.runCount !== 1 || seq1.runs.length !== 1 || run1?.sequence !== 1
  || run1.status !== 'completed' || run1.payCycleId !== world.cycle.id || seq1.payslipCount !== 73
  || !seq1.bothHalvesPriced || seq1.haltedPayslips.length || seq1.stopReason
  || categoryState.database !== config.expectedDb || categoryState.valid !== true || Number(category.sign) !== -1
  || requested.length !== 6 || requested.reduce((sum, row) => sum + Number(row.amount), 0) !== 35
  || (resume && resume.database !== config.expectedDb)) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 P-7 requires the completed non-halted sequence-1 cycle, six accepted AS inputs totaling 35, and the verified deduction category.')
}
const q = (value: string) => `'${value.replaceAll("'", "''")}'`
const cycleId = world.cycle.id.replaceAll("'", "''")
const p7IdList = (resume?.entered ?? []).map(row => q(String(row.lineId))).filter(value => value !== "''").join(',') || "''"
const beforeRaw = readonlyQuery(`
  SELECT json_build_object('database',current_database(),
    'runs',COALESCE((SELECT json_agg(json_build_object('id',r.id,'sequence',r.sequence,'status',r.status) ORDER BY r.sequence)
      FROM payroll_run r WHERE r.pay_cycle_id='${cycleId}'),'[]'::json),
    'slipCount',(SELECT count(*)::int FROM payslip ps JOIN payroll_run r ON r.id=ps.payroll_run_id WHERE r.pay_cycle_id='${cycleId}'),
    'existingSettlementComponents',COALESCE((SELECT json_agg(json_build_object('lineId',pl.id,'personId',ps.person_id,'period',trim(ps.period_ref),
      'category',sc.name_ar,'sign',sc.sign,'status',pl.adjustment_status,'amount',pl.amount::text,
      'requestedAmount',pl.adjustment_request->>'amount','targetPeriod',pl.adjustment_request->>'target_period') ORDER BY pl.id)
      FROM payslip_line pl JOIN payslip ps ON ps.id=pl.payslip_id JOIN payroll_run r ON r.id=ps.payroll_run_id
        LEFT JOIN settlement_category sc ON sc.id=pl.settlement_category_id
      WHERE r.pay_cycle_id='${cycleId}' AND pl.line_type='settlement_component'),'[]'::json),
    'advanceInstallments',(SELECT count(*)::int FROM advance_installment ai JOIN advance a ON a.id=ai.advance_id
      JOIN person p ON p.id=a.person_id WHERE p.id IN (${world.people.map(person => q(person.personId)).join(',')}) AND ai.due_period='2026-05'))::text
`, { name: 'stage2-shut0405-p7-seq1-preflight', config })
const before = JSON.parse(beforeRaw.result.trim()) as { database: string; runs: Array<{ id: string; sequence: number; status: string }>
  slipCount: number; existingSettlementComponents: Array<Record<string, unknown>>; advanceInstallments: number }
const savedIds = new Set((resume?.entered ?? []).map(row => String(row.lineId)))
const unexpectedExisting = before.existingSettlementComponents.filter(row => !savedIds.has(String(row.lineId)))
if (before.database !== config.expectedDb || before.runs.length !== 1 || before.runs[0]?.id !== run1.id
  || before.runs[0]?.sequence !== 1 || before.runs[0]?.status !== 'completed' || before.slipCount !== 73
  || before.advanceInstallments !== 30 || unexpectedExisting.length) {
  throw new HarnessError('DATABASE', `SHUT0405 P-7 preflight refused: ${JSON.stringify({ before, unexpectedExisting })}.`)
}

const entered: Array<Record<string, unknown>> = [...(resume?.entered ?? [])]
let makerFailure: Record<string, unknown> | null = null
const browser = await launchBrowser(config)
try {
  const existingAliases = new Set(entered.map(row => String(row.alias)))
  if (entered.length < requested.length) {
    const makerContext = await createContext(browser, { config, userId: 'QA-SHUT0405-PAYROLL' })
    try {
      const page = await loginAs(makerContext, 'QA-SHUT0405-PAYROLL', config)
      for (const [index, item] of requested.entries()) {
        if (existingAliases.has(item.alias)) continue
        try {
          const result = await p7.addComponent(page, { personSearch: item.jobNumber, categoryLabel: category.nameAr,
            sign: -1, amount: item.amount, targetPeriod: item.targetPeriod, reason: item.reason }, {
            config, ...(index === 3 ? { evidence: 'shot' as const, evidenceKey: 'stage2-p7-shut0405-april-only-maker-line' } : {}),
          }) as { status?: number; id?: string; targetPeriod?: string; sign?: number; approvalStatus?: string }
          entered.push({ ...item, lineId: result.id, httpStatus: result.status, targetPeriod: result.targetPeriod,
            approvalStatus: result.approvalStatus, maker: 'QA-SHUT0405-PAYROLL / legal-entity scoped payroll accountant' })
          existingAliases.add(item.alias)
        } catch (error) {
          const row = error as { name?: unknown; message?: unknown; status?: unknown; kind?: unknown; payload?: unknown }
          makerFailure = { alias: item.alias, name: typeof row.name === 'string' ? row.name : 'Error',
            message: typeof row.message === 'string' ? row.message : String(error), status: typeof row.status === 'number' ? row.status : null,
            kind: typeof row.kind === 'string' ? row.kind : null, payload: row.payload ?? null,
            bodyText: (await page.locator('body').innerText().catch(() => '')).slice(-5000) }
          await page.screenshot({ path: path.join(runDir, 'screenshots/stage2-p7-shut0405-maker-error.png'), fullPage: true }).catch(() => undefined)
          break
        }
      }
    } finally { await closeContext(makerContext) }
  }
  const enteredIds = entered.map(row => q(String(row.lineId))).join(',') || "''"
  const pendingRaw = readonlyQuery(`
    SELECT json_build_object('database',current_database(),
      'rows',COALESCE(json_agg(json_build_object('lineId',pl.id,'payslipId',ps.id,'personId',ps.person_id,'jobNumber',p.master_job_number,
        'period',trim(ps.period_ref),'lineType',pl.line_type,'amount',pl.amount::text,'exactAmount',pl.exact_amount::text,
        'category',sc.name_ar,'categorySign',sc.sign,'status',pl.adjustment_status,'requestedAmount',pl.adjustment_request->>'amount',
        'targetPeriod',pl.adjustment_request->>'target_period','payable',pl.payable,'proposedBy',maker.login,'approvedBy',checker.login)
        ORDER BY p.master_job_number),'[]'::json))::text
    FROM payslip_line pl JOIN payslip ps ON ps.id=pl.payslip_id JOIN person p ON p.id=ps.person_id
      LEFT JOIN settlement_category sc ON sc.id=pl.settlement_category_id
      LEFT JOIN user_account maker ON maker.id=pl.adjustment_proposed_by LEFT JOIN user_account checker ON checker.id=pl.adjustment_approved_by
    WHERE pl.id IN (${enteredIds}) AND pl.line_type='settlement_component'
  `, { name: 'stage2-shut0405-p7-pending-readback', config })
  const pending = JSON.parse(pendingRaw.result.trim()) as { database: string; rows: Array<Record<string, any>> }
  const aliasByPersonId = new Map(world.people.map(person => [person.personId, person.alias]))
  const expectedIdByAlias = new Map(entered.map(row => [String(row.alias), String(row.lineId)]))
  const pendingRows: Array<Record<string, any>> = pending.rows.map(row => ({ ...row, alias: aliasByPersonId.get(String(row.personId)) ?? 'unmapped' }))
  const pendingMismatches = requested.filter(item => {
    const row = pendingRows.find(candidate => candidate.lineId === expectedIdByAlias.get(item.alias))
    return !row || row.status !== 'pending' || row.period !== item.targetPeriod || row.targetPeriod !== item.targetPeriod
      || row.category !== category.nameAr || Number(row.categorySign) !== -1
      || Number(row.requestedAmount).toFixed(4) !== Number(item.signedAmount).toFixed(4) || row.payable !== false
      || row.proposedBy !== 'QA-SHUT0405-PAYROLL'
  })
  if (pending.database !== config.expectedDb || entered.length !== 6 || pending.rows.length !== 6 || pendingMismatches.length) {
    const partial = { database: config.expectedDb, actor: 'QA-SHUT0405-PAYROLL', checker: null, requested, entered,
      pendingReadback: pendingRows, makerFailure, pendingMismatches, approved: [], approvalFailure: null, finalReadback: [],
      valid: false, source: 'setup-inputs.md / Contract input table (subset), AS column; OR-SHUT-AS reason/voucher remains pending.',
      sqlEvidence: [beforeRaw.path, pendingRaw.path] }
    mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
    writeFileSync(reportPath, `${JSON.stringify(partial, null, 2)}\n`, { mode: 0o600 })
    throw new HarnessError('DATABASE', `SHUT0405 P-7 maker lines did not all read back pending; checker was not run: ${JSON.stringify({ entered: entered.length, readback: pending.rows.length, pendingMismatches, makerFailure })}.`)
  }

  const checkerContext = await createContext(browser, { config, userId: 'QA-SHUT0405-HR' })
  const approved: Array<Record<string, unknown>> = []
  let approvalFailure: Record<string, unknown> | null = null
  try {
    const page = await loginAs(checkerContext, 'QA-SHUT0405-HR', config)
    for (const [index, item] of entered.entries()) {
      try {
        const result = await p7.approveAdjustment(page, { id: String(item.lineId),
          reason: 'اعتماد خصم SHUT0405 حسب مدخل AS؛ سبب العميل/المستند ما زال مطلوباً OR-SHUT-AS' }, {
          config, ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage2-p7-shut0405-first-checker-approval' } : {}),
        }) as { status?: number; id?: string; approvalStatus?: string }
        approved.push({ alias: item.alias, lineId: result.id, httpStatus: result.status,
          approvalStatus: result.approvalStatus, checker: 'QA-SHUT0405-HR / legal-entity scoped HR checker' })
      } catch (error) {
        const row = error as { name?: unknown; message?: unknown; status?: unknown; kind?: unknown; payload?: unknown }
        approvalFailure = { alias: item.alias, name: typeof row.name === 'string' ? row.name : 'Error',
          message: typeof row.message === 'string' ? row.message : String(error), status: typeof row.status === 'number' ? row.status : null,
          kind: typeof row.kind === 'string' ? row.kind : null, payload: row.payload ?? null,
          bodyText: (await page.locator('body').innerText().catch(() => '')).slice(-5000) }
        await page.screenshot({ path: path.join(runDir, 'screenshots/stage2-p7-shut0405-checker-error.png'), fullPage: true }).catch(() => undefined)
        break
      }
    }
  } finally { await closeContext(checkerContext) }

  const finalRaw = readonlyQuery(`
    SELECT json_build_object('database',current_database(),
      'rows',COALESCE(json_agg(json_build_object('lineId',pl.id,'payslipId',ps.id,'personId',ps.person_id,'jobNumber',p.master_job_number,
        'period',trim(ps.period_ref),'lineType',pl.line_type,'amount',pl.amount::text,'exactAmount',pl.exact_amount::text,
        'category',sc.name_ar,'categorySign',sc.sign,'status',pl.adjustment_status,'requestedAmount',pl.adjustment_request->>'amount',
        'targetPeriod',pl.adjustment_request->>'target_period','payable',pl.payable,'proposedBy',maker.login,'approvedBy',checker.login)
        ORDER BY p.master_job_number),'[]'::json))::text
    FROM payslip_line pl JOIN payslip ps ON ps.id=pl.payslip_id JOIN person p ON p.id=ps.person_id
      LEFT JOIN settlement_category sc ON sc.id=pl.settlement_category_id
      LEFT JOIN user_account maker ON maker.id=pl.adjustment_proposed_by LEFT JOIN user_account checker ON checker.id=pl.adjustment_approved_by
    WHERE pl.id IN (${enteredIds}) AND pl.line_type='settlement_component'
  `, { name: 'stage2-shut0405-p7-approved-readback', config })
  const final = JSON.parse(finalRaw.result.trim()) as { database: string; rows: Array<Record<string, any>> }
  const finalRows: Array<Record<string, any>> = final.rows.map(row => ({ ...row, alias: aliasByPersonId.get(String(row.personId)) ?? 'unmapped' }))
  const mismatches = requested.filter(item => {
    const row = finalRows.find(candidate => candidate.lineId === expectedIdByAlias.get(item.alias))
    return !row || row.status !== 'approved' || row.payable !== true || row.period !== item.targetPeriod || row.targetPeriod !== item.targetPeriod
      || row.category !== category.nameAr || Number(row.categorySign) !== -1
      || Number(row.amount).toFixed(4) !== Number(item.signedAmount).toFixed(4)
      || row.proposedBy !== 'QA-SHUT0405-PAYROLL' || row.approvedBy !== 'QA-SHUT0405-HR'
  })
  const report = { database: config.expectedDb, route: 'P-7 → تسوية جديدة → payroll maker proposal → scoped HR checker approval',
    cycleId: world.cycle.id, targetHalfRule: 'latest cycle half with a persisted payslip for the alias (May if present; otherwise April)',
    maker: 'QA-SHUT0405-PAYROLL / legal-entity scoped payroll accountant',
    checker: 'QA-SHUT0405-HR / legal-entity scoped HR checker', category, before, requested, entered, pendingReadback: pendingRows,
    makerFailure, approved, approvalFailure, finalReadback: finalRows, mismatches,
    amountTotal: requested.reduce((sum, row) => sum + Number(row.amount), 0).toFixed(2),
    source: 'setup-inputs.md / Contract input table (subset), AS column; deduction reason and voucher remain pending OR-SHUT-AS.',
    initialMayTargetAttempt: 'data/stage2-shut0405-p7-may-target-refusal.json records the May target refusal for S085 (no May payslip; 422 payslip_id required). Remaining AS lines target each person’s latest available half.',
    sqlEvidence: [beforeRaw.path, pendingRaw.path, finalRaw.path],
    valid: final.database === config.expectedDb && entered.length === 6 && approved.length === 6 && finalRows.length === 6
      && mismatches.length === 0 && makerFailure === null && approvalFailure === null }
  mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify({ database: report.database, entered: entered.length, pending: pending.rows.length,
    approved: approved.length, readback: finalRows.length, mismatches, makerFailure, approvalFailure, amountTotal: report.amountTotal,
    valid: report.valid })}\n`)
  if (!report.valid) throw new HarnessError('DATABASE', `SHUT0405 P-7 maker/checker readback mismatch: ${JSON.stringify({ mismatches, makerFailure, approvalFailure })}.`)
} finally { await browser.close() }
