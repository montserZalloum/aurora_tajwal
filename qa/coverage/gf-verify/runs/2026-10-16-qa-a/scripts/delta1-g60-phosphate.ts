import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { classification, e3, p2, p4 } from '../../../../../../tools/e2e/actions/index.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { sanitizeTraceArchive, step } from '../../../../../../tools/e2e/evidence.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
const databaseMode: Record<string, 'control' | 'amended'> = {
  tajwal_qa_gfva_d1_g60_phosphate_control: 'control',
  tajwal_qa_gfva_d1_g60_phosphate_jul: 'amended',
  tajwal_qa_gfva_d1_g60_phosphate_imported_control: 'control',
  tajwal_qa_gfva_d1_g60_phosphate_imported_amended: 'amended',
}
const mode = databaseMode[config.expectedDb]
if (!mode) throw new HarnessError('CONFIGURATION', 'G-60 requires a guarded Delta 1 Phosphate July clone.')
const cohortPath = path.join(config.worktree, 'qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01/calc/ui-cohort.json')
const cohort = JSON.parse(readFileSync(cohortPath, 'utf8')) as { employees: Array<{ alias: string; contract_type: string; salary: string }> }
const expectedPerson = cohort.employees.find(row => row.alias === 'E04')
if (!expectedPerson || expectedPerson.contract_type !== 'شهري' || expectedPerson.salary !== '990.2000') throw new HarnessError('CONFIGURATION', 'Phosphate E04 monthly source row changed.')
const actor = { hr: 'U-133', payroll: 'U-104' }
const q = (s: string) => `'${s.replaceAll("'", "''")}'`
const targetRead = readonlyQuery(`
  SELECT json_build_object('jobNumber',p.master_job_number,'personId',p.id,'contractId',ec.id)::text
  FROM employment_contract ec JOIN person p ON p.id=ec.person_id
  WHERE ec.pay_rate_kind='monthly' AND ec.pay_rate=990.2000::numeric AND ec.attendance_type='شهري'
    AND ec.effective_from<=DATE '2026-07-02' AND (ec.effective_to IS NULL OR ec.effective_to>=DATE '2026-07-01')
    AND ec.is_primary IS TRUE ORDER BY ec.effective_from DESC LIMIT 1
`, { name: 'delta1-g60-phosphate-private-target-resolve', config })
const target = JSON.parse(targetRead.result.trim()) as { jobNumber: string; personId: string; contractId: string }
if (!target.jobNumber || !target.personId || !target.contractId) throw new HarnessError('CONFIGURATION', 'E04 monthly person contract was not uniquely resolved.')
writeFileSync(targetRead.path, JSON.stringify({ database: config.expectedDb, alias: 'E04', monthlyRate: '990.2000', uniqueCandidate: true }) + '\n', { mode: 0o600 })
const deptIdRaw = readonlyQuery("SELECT id FROM department WHERE name_ar='الفوسفات' LIMIT 1", { name: 'delta1-g60-phosphate-department-resolve', config })
const departmentId = deptIdRaw.result.trim().split(/\r?\n/).map(v => v.trim()).filter(Boolean).at(-1)
if (!departmentId) throw new HarnessError('CONFIGURATION', 'Phosphate July payroll department was not found.')
writeFileSync(deptIdRaw.path, JSON.stringify({ database: config.expectedDb, departmentAlias: 'Phosphate July' }) + '\n', { mode: 0o600 })

let amendment: Record<string, unknown> | null = null
let classificationOutcome: Record<string, unknown> | null = null
let payroll: Record<string, unknown> | null = null
let payslip: Record<string, unknown> | null = null
let amendmentTrace = ''
const browser = await launchBrowser(config)
try {
  if (mode === 'amended' && config.expectedDb !== 'tajwal_qa_gfva_d1_g60_phosphate_imported_amended') {
    const hrContext = await createContext(browser, { config, userId: actor.hr })
    try {
      const hr = await loginAs(hrContext, actor.hr, config)
      const contractRead = await e3.readContracts(hr, { person: target.jobNumber, asOf: '2026-07-31' }, { config })
      const contracts = contractRead.contracts.filter(row => String(row.att ?? '').includes('شهري') && String(row.rate ?? '').includes('990.2000'))
      if (contracts.length !== 1 || !contracts[0]?.id) throw new HarnessError('CONFIGURATION', `E04 has ${contracts.length} visible 990.2000 monthly contracts.`)
      amendmentTrace = 'delta1-g60-phosphate-e3-amendment'
      amendment = await step(hr, { name: 'G-60 DERIVED July 2 same-rate amendment', actor: actor.hr, screen: 'E-3',
        action: 'Amend E04 monthly contract from 2 July while preserving its JOD 990.2000 rate.',
        expected: 'One dated successor is recorded; pay rate remains JOD 990.2000.' }, async () => {
        const result = await e3.amendContract(hr, { person: target.jobNumber, contract: contracts[0]!.id,
          newRate: '990.2000', effectiveFrom: '2026-07-02', reason: 'DERIVED G-60: same-rate July 2 amendment to check exact monthly proration.', asOf: '2026-07-31' }, { config })
        return { alias: 'E04', status: result.status, effectiveFrom: '2026-07-02', rate: '990.2000' }
      }, config, { evidence: 'full', evidenceKey: amendmentTrace }) as Record<string, unknown>
    } finally { await closeContext(hrContext) }
  } else if (mode === 'amended') {
    const hrContext = await createContext(browser, { config, userId: actor.hr })
    try {
      const hr = await loginAs(hrContext, actor.hr, config)
      const existing = await e3.readContracts(hr, { person: target.jobNumber, asOf: '2026-07-31' }, { config })
      const successors = existing.contracts.filter(row => String(row.att ?? '').includes('شهري') && String(row.rate ?? '').includes('990.2000'))
      if (successors.length !== 1) throw new HarnessError('CONFIGURATION', `The imported amended clone has ${successors.length} visible active 990.2000 monthly contract version(s); expected one successor.`)
      amendment = { alias: 'E04', status: 'prebuilt-DERIVED', effectiveFrom: '2026-07-02', rate: '990.2000' }
    } finally { await closeContext(hrContext) }
  }
  const pmContext = await createContext(browser, { config, userId: 'U-140' })
  try {
    const pm = await loginAs(pmContext, 'U-140', config)
    classificationOutcome = await classification.runClassificationScope(pm, { departmentName: 'الفوسفات', period: '2026-07' }, { config }) as unknown as Record<string, unknown>
  } finally { await closeContext(pmContext) }
  const payrollContext = await createContext(browser, { config, userId: actor.payroll })
  try {
    const page = await loginAs(payrollContext, actor.payroll, config)
    payroll = await step(page, { name: `G-60 ${mode} P-2/P-4 monthly payslip`, actor: actor.payroll, screen: 'P-2 → P-4',
      action: `Run July audit payroll and read the E04 payslip (${mode === 'control' ? 'unamended twin' : 'amended case'}).`,
      expected: 'The 31-day monthly basic totals exactly JOD 990.2000 in both the untouched control and same-rate successor case.' }, async () => {
      const run = await p2.runPayroll(page, { month: '2026-07', scope: departmentId, stage: 'audit' }, { config })
      await page.addStyleTag({ content: 'main table thead th:first-child,main table tbody td:first-child{visibility:hidden!important}aside>div:last-child{visibility:hidden!important}' })
      await page.screenshot({ path: path.join(config.runDir, 'screenshots', `delta1-g60-phosphate-${mode}-p2.png`), animations: 'disabled', fullPage: true })
      const slip = await p4.readPayslip(page, { person: target.jobNumber, month: '2026-07' }, { config })
      await page.addStyleTag({ content: '[data-testid="p4-person-search"],[data-testid="p4-tab"]{visibility:hidden!important}aside>div:last-child{visibility:hidden!important}' })
      await page.screenshot({ path: path.join(config.runDir, 'screenshots', `delta1-g60-phosphate-${mode}-p4.png`), animations: 'disabled', fullPage: true })
      payslip = { status: slip.status, net: slip.net, lines: slip.lines.map(line => ({ type: line.type, quantity: line.quantity, rate: line.rate, amount: line.amount })) }
      return { alias: 'E04', runSequence: run.sequence, runStatus: run.status, halts: run.halts.length, payslip }
    }, config, { evidence: 'full', evidenceKey: `delta1-g60-phosphate-${mode}-p2-p4` }) as Record<string, unknown>
  } finally { await closeContext(payrollContext) }
} finally { await browser.close() }

const sql = readonlyQuery(`
  WITH person_row AS (SELECT p.id AS person_id FROM person p WHERE p.master_job_number=${q(target.jobNumber)}),
  versions AS (SELECT ec.id,ec.supersedes_contract_id,ec.effective_from,ec.effective_to,ec.pay_rate::text AS rate
    FROM employment_contract ec JOIN person_row p ON p.person_id=ec.person_id
    WHERE ec.effective_from<DATE '2026-08-01' AND (ec.effective_to IS NULL OR ec.effective_to>=DATE '2026-07-01')),
  run_row AS (SELECT r.id,r.sequence,r.status FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
    WHERE ap.department_id=${q(departmentId)} AND ap.year_month='2026-07' AND r.version_kind='audit' ORDER BY r.sequence DESC LIMIT 1),
  lines AS (SELECT pl.line_type,pl.exact_amount::text AS exact_amount,pl.amount::text AS amount,pl.payable
    FROM payslip ps JOIN run_row rr ON rr.id=ps.payroll_run_id JOIN person_row pr ON pr.person_id=ps.person_id
    JOIN payslip_line pl ON pl.payslip_id=ps.id)
  SELECT json_build_object('database',current_database(),'alias','E04','run',(SELECT json_build_object('sequence',sequence,'status',status) FROM run_row),
    'versions',(SELECT COALESCE(json_agg(json_build_object('segment',CASE WHEN supersedes_contract_id IS NULL THEN 'predecessor' ELSE 'successor' END,
      'from',effective_from::text,'to',effective_to::text,'rate',rate) ORDER BY effective_from),'[]'::json) FROM versions),
    'basic',json_build_object('exact',COALESCE((SELECT sum(exact_amount::numeric) FROM lines WHERE payable AND line_type='basic'),0)::text,
      'stored4dp',COALESCE((SELECT sum(amount::numeric) FROM lines WHERE payable AND line_type='basic'),0)::text),
    'gross',COALESCE((SELECT sum(exact_amount::numeric) FROM lines WHERE payable)::text,'0'),
    'net',COALESCE((SELECT sum(exact_amount::numeric) FROM lines WHERE payable AND line_type IN ('basic','allowance','holiday_allowance','overtime','rest_day_work','holiday_work','tax','ss_employee','advance_recovery'))::text,'0'))::text
`, { name: `delta1-g60-phosphate-${mode}-payslip-readback`, config })
const readback = JSON.parse(sql.result.trim()) as Record<string, any>
const basic = readback.basic as { exact: string; display: string }
const controlPath = path.join(config.runDir, 'data/delta2-g60-phosphate-control-summary.json')
let comparison: Record<string, unknown> | null = null
if (mode === 'control') {
  writeFileSync(controlPath, `${JSON.stringify({ database: config.expectedDb, alias: 'E04', mode, basic, gross: readback.gross, net: readback.net,
    p4Status: payslip?.status ?? null, p4NetDisplay: payslip?.net ?? null, run: readback.run, approvals: readback.approvals ?? null }, null, 2)}\n`, { mode: 0o600 })
} else {
  const control = JSON.parse(readFileSync(controlPath, 'utf8')) as { basic: { exact: string; stored4dp: string }; gross: string; net: string; p4Status?: string | null; p4NetDisplay?: string | null }
  const parseNet = (value: string | null | undefined) => {
    const match = String(value ?? '').replaceAll(',', '').match(/-?\d+\.\d{4}/)
    return match ? Number(match[0]) : null
  }
  const controlP4Net = parseNet(control.p4NetDisplay)
  const amendedP4Net = parseNet(payslip?.net)
  comparison = { controlBasicExact: control.basic.exact, amendedBasicExact: basic.exact,
    controlBasicStored4dp: control.basic.stored4dp, amendedBasicStored4dp: basic.stored4dp,
    sameSegmentBasicAcrossPair: control.basic.exact === basic.exact && control.basic.stored4dp === basic.stored4dp,
    matchesFullMonthlyBase: Number(basic.exact) === 990.2 && Number(control.basic.exact) === 990.2
      && Number(basic.stored4dp) === 990.2 && Number(control.basic.stored4dp) === 990.2,
    controlP4Status: control.p4Status ?? null, amendedP4Status: payslip?.status ?? null,
    controlP4NetDisplay: control.p4NetDisplay ?? null, amendedP4NetDisplay: payslip?.net ?? null,
    p4NetDisplayDifference: controlP4Net !== null && amendedP4Net !== null ? Number((amendedP4Net - controlP4Net).toFixed(4)) : null,
    paidNetComparable: control.p4Status === 'محسوبة' && payslip?.status === 'محسوبة' }
}
const passed = readback.run?.status === 'completed' && Number(basic.exact) === 990.2 && Number(basic.stored4dp) === 990.2
  && (mode === 'control' || (amendment !== null && comparison && (comparison as any).matchesFullMonthlyBase === true && (comparison as any).paidNetComparable === true))
const blocked = readback.run?.status === 'halted'
const pairMismatch = mode === 'amended' && comparison !== null && (comparison as any).sameSegmentBasicAcrossPair === false
const output = { gap: 'G-60', mode, label: 'DERIVED one-variable July 2 same-rate amendment; identical unamended Phosphate July twin', database: config.expectedDb,
  actors: { hr: actor.hr, payroll: actor.payroll }, alias: 'E04', sourceMonthlySalary: '990.2000',
  amendment: mode === 'amended' ? amendment : null, browser: { classification: classificationOutcome, payroll, payslip }, readback, sqlEvidence: path.relative(config.runDir, sql.path).split(path.sep).join('/'),
  comparison, verdict: passed ? 'PASS' : pairMismatch ? 'FAIL' : blocked ? 'BLOCKED' : 'FAIL', classification: passed ? null : pairMismatch || !blocked ? 'product' : 'environment' }
const outputPath = path.join(config.runDir, `data/delta1-g60-phosphate-${mode}.json`)
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ gap: 'G-60', mode, verdict: output.verdict, run: readback.run, basic, comparison })}\n`)
for (const key of [amendmentTrace, `delta1-g60-phosphate-${mode}-p2-p4`].filter(Boolean)) {
  const tracePath = path.join(config.runDir, 'traces', `${key}.zip`)
  sanitizeTraceArchive(tracePath, { identifiers: [target.jobNumber, target.personId, target.contractId] })
}
if (!passed) process.exitCode = 1
