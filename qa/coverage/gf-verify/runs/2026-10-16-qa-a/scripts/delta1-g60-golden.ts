import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { e3, p2, p4 } from '../../../../../../tools/e2e/actions/index.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { sanitizeTraceArchive, step } from '../../../../../../tools/e2e/evidence.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
const modes: Record<string, 'control' | 'amended'> = {
  tajwal_qa_gfva_d1_g60_golden_control: 'control',
  tajwal_qa_gfva_d1_g60_golden_amended: 'amended',
  tajwal_qa_gfva_d1_g60_golden_sheets_control: 'control',
  tajwal_qa_gfva_d1_g60_golden_sheets_amended: 'amended',
}
const mode = modes[config.expectedDb]
if (!mode) throw new HarnessError('CONFIGURATION', 'G-60 Golden May pair requires its guarded fresh control or amendment clone.')
const people = JSON.parse(readFileSync(path.join(config.worktree, 'qa/coverage/2026-05/golden/runs/2026-10-14-run-01/data/registered-people.json'), 'utf8')) as Array<{ alias: string; jobNumber: string; personId?: string; nameAr?: string }>
const target = people.find(row => row.alias === 'D01')
if (!target?.jobNumber) throw new HarnessError('CONFIGURATION', 'Golden May D01 alias mapping is missing.')
const departmentId = '01M4XVRAWMNHY9SFP870TVN9T1'
const roles = { hr: 'QA-GOLD05-HR', payroll: 'QA-GOLD05-PAYROLL' }
const quote = (s: string) => `'${s.replaceAll("'", "''")}'`
const privateIds = [target.jobNumber, target.personId, target.nameAr].filter((v): v is string => Boolean(v))
let amendment: Record<string, unknown> | null = null
let contractId = ''
let runId = ''
let payroll: Record<string, unknown> | null = null
let payslip: Record<string, unknown> | null = null
const browser = await launchBrowser(config)
try {
  if (mode === 'amended') {
    const context = await createContext(browser, { config, userId: roles.hr })
    try {
      const page = await loginAs(context, roles.hr, config)
      const contracts = (await e3.readContracts(page, { person: target.jobNumber, asOf: '2026-05-31' }, { config })).contracts
        .filter(row => String(row.att ?? '').includes('شهري') && String(row.rate ?? '').includes('500.0000'))
      if (contracts.length !== 1 || !contracts[0]?.id) throw new HarnessError('CONFIGURATION', `D01 has ${contracts.length} visible 500.0000 monthly contracts.`)
      contractId = contracts[0].id
      amendment = await step(page, { name: 'G-60 DERIVED May 2 same-rate E-3 amendment', actor: roles.hr, screen: 'E-3',
        action: 'Amend the D01 monthly contract effective 2 May, preserving its JOD 500.0000 rate.',
        expected: 'E-3 records one dated successor and keeps the monthly pay rate unchanged.' }, async () => {
        const result = await e3.amendContract(page, { person: target.jobNumber, contract: contractId, newRate: '500.0000',
          effectiveFrom: '2026-05-02', asOf: '2026-05-31', reason: 'DERIVED G-60: same-rate 2 May amendment, one-variable 31-day proration case.' }, { config })
        return { alias: 'D01', status: result.status, effectiveFrom: '2026-05-02', monthlyRate: '500.0000' }
      }, config, { evidence: 'full', evidenceKey: 'delta1-g60-golden-e3-amendment' }) as Record<string, unknown>
    } finally { await closeContext(context) }
  }

  const context = await createContext(browser, { config, userId: roles.payroll })
  try {
    const page = await loginAs(context, roles.payroll, config)
    payroll = await step(page, { name: `G-60 Golden May ${mode} P-2/P-4`, actor: roles.payroll, screen: 'P-2 → P-4',
      action: 'Run May audit payroll and read D01 payslip on the unamended control or dated same-rate amendment.',
      expected: 'The full JOD 500.0000 monthly basic remains payable across the May 2 contract boundary.' }, async () => {
      const run = await p2.runPayroll(page, { month: '2026-05', scope: departmentId, stage: 'audit' }, { config })
      runId = run.id
      await page.addStyleTag({ content: 'main table thead th:first-child,main table tbody td:first-child{visibility:hidden!important}aside>div:last-child{visibility:hidden!important}' })
      await page.screenshot({ path: path.join(config.runDir, `screenshots/delta1-g60-golden-${mode}-p2.png`), animations: 'disabled', fullPage: true })
      const slip = await p4.readPayslip(page, { person: target.jobNumber, month: '2026-05' }, { config })
      await page.addStyleTag({ content: '[data-testid="p4-person-search"]{visibility:hidden!important}[data-testid="p4-tab"]{visibility:hidden!important}aside>div:last-child{visibility:hidden!important}main section.card.shrink-0{visibility:hidden!important}' })
      await page.screenshot({ path: path.join(config.runDir, `screenshots/delta1-g60-golden-${mode}-p4.png`), animations: 'disabled', fullPage: true })
      payslip = { status: slip.status, net: slip.net, lines: slip.lines.map(line => ({ type: line.type, quantity: line.quantity, rate: line.rate, amount: line.amount })) }
      return { alias: 'D01', sequence: run.sequence, status: run.status, haltCount: run.halts.length, payslip }
    }, config, { evidence: 'full', evidenceKey: `delta1-g60-golden-${mode}-payroll` }) as Record<string, unknown>
  } finally { await closeContext(context) }
} finally { await browser.close() }

const sql = readonlyQuery(`
  WITH target AS (SELECT p.id AS person_id FROM person p WHERE p.master_job_number=${quote(target.jobNumber)}),
  run AS (SELECT id,sequence,status FROM payroll_run WHERE id=${quote(runId)}),
  line_totals AS (SELECT COALESCE(sum(pl.exact_amount) FILTER (WHERE pl.payable AND pl.line_type='basic'),0)::text AS basic_exact,
    COALESCE(sum(pl.amount) FILTER (WHERE pl.payable AND pl.line_type='basic'),0)::text AS basic_4dp,
    COALESCE(sum(pl.exact_amount) FILTER (WHERE pl.payable AND pl.line_type IN ('basic','leave_pay')),0)::text AS base_pay_exact,
    COALESCE(sum(pl.amount) FILTER (WHERE pl.payable AND pl.line_type IN ('basic','leave_pay')),0)::text AS base_pay_4dp,
    COALESCE(sum(pl.amount) FILTER (WHERE pl.payable),0)::text AS gross_4dp
    FROM payslip ps JOIN run r ON r.id=ps.payroll_run_id JOIN target t ON t.person_id=ps.person_id JOIN payslip_line pl ON pl.payslip_id=ps.id),
  approvals AS (SELECT count(DISTINCT ds.id)::int AS sheets,count(DISTINCT ai.id) FILTER (WHERE ai.state='completed')::int AS completed
    FROM daily_sheet ds LEFT JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
    WHERE ds.department_id=${quote(departmentId)} AND ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01'),
  basis AS (SELECT count(*)::int AS rows FROM run r LEFT JOIN payroll_run_approval_basis b ON b.payroll_run_id=r.id)
  SELECT json_build_object('database',current_database(),'alias','D01','run',(SELECT json_build_object('sequence',sequence,'status',status) FROM run),
    'basic',row_to_json(line_totals),'approvalBasisRows',(SELECT rows FROM basis),'approvalSheets',(SELECT sheets FROM approvals),
    'completedApprovalInstances',(SELECT completed FROM approvals))::text FROM line_totals
`, { name: `delta1-g60-golden-${mode}-payslip-readback`, config })
const readback = JSON.parse(sql.result.trim()) as Record<string, any>
const basic = readback.basic as { basic_exact: string; basic_4dp: string; base_pay_exact: string; base_pay_4dp: string; gross_4dp: string }
const approvalPass = readback.approvalBasisRows > 0 && readback.approvalSheets === 31 && readback.completedApprovalInstances === 31
const controlPath = path.join(config.runDir, 'data/delta1-g60-golden-control.json')
let comparison: Record<string, unknown> | null = null
if (mode === 'control') writeFileSync(controlPath, `${JSON.stringify({ database: config.expectedDb, alias: 'D01', basic, run: readback.run, approvalPass }, null, 2)}\n`, { mode: 0o600 })
else {
  const control = JSON.parse(readFileSync(controlPath, 'utf8')) as { basic: typeof basic }
  comparison = { controlBasicExact: control.basic.basic_exact, amendedBasicExact: basic.basic_exact,
    controlBasic4dp: control.basic.basic_4dp, amendedBasic4dp: basic.basic_4dp,
  controlBasePayExact: control.basic.base_pay_exact, amendedBasePayExact: basic.base_pay_exact,
  controlBasePay4dp: control.basic.base_pay_4dp, amendedBasePay4dp: basic.base_pay_4dp,
  fullMonthlySalaryPreserved: Number(control.basic.base_pay_4dp) === 500 && Number(basic.base_pay_4dp) === 500 }
}
const fullSalary = Number(basic.base_pay_4dp) === 500
const passed = readback.run?.status === 'completed' && fullSalary && approvalPass
  && (mode === 'control' || (amendment !== null && (comparison as any)?.fullMonthlySalaryPreserved === true))
const output = { gap: 'G-60', database: config.expectedDb, mode,
  label: mode === 'control'
    ? 'Unamended Golden May control for the DERIVED one-variable 2 May same-rate amendment; 31-day month'
    : 'DERIVED one-variable 2 May same-rate amendment; Golden May, 31-day month',
  actorRoles: roles, alias: 'D01', amendment: mode === 'amended' ? amendment : null, browser: { payroll, payslip }, readback,
  expected: { monthlyBasePay4dp: '500.0000', paidToCents: '500.00', netPayControlComparable: true }, comparison,
  sqlEvidence: path.relative(config.runDir, sql.path).split(path.sep).join('/'), verdict: passed ? 'PASS' : 'PENDING/FAIL', classification: passed ? null : 'product' }
const outputPath = path.join(config.runDir, `data/delta1-g60-golden-${mode}.json`)
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ gap: 'G-60', mode, verdict: output.verdict, run: readback.run, basic, approvals: { pass: approvalPass }, comparison })}\n`)
for (const stem of [mode === 'amended' ? 'delta1-g60-golden-e3-amendment' : '', `delta1-g60-golden-${mode}-payroll`].filter(Boolean)) {
  const tracePath = path.join(config.runDir, 'traces', `${stem}.zip`)
  sanitizeTraceArchive(tracePath, { identifiers: [...privateIds, contractId, runId].filter(Boolean) })
}
if (!passed) process.exitCode = 1
