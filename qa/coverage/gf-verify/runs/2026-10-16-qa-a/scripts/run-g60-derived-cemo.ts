import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { e3, p2, p4 } from '../../../../../../tools/e2e/actions/index.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../tools/e2e/errors.js'
import { sanitizeTraceArchive, step } from '../../../../../../tools/e2e/evidence.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfva_cemo07') throw new HarnessError('CONFIGURATION', 'G60 derived case requires its guarded Cementra Other July clone.')
const sourcePeople = path.join(config.runDir, '..', '..', '..', '..', '..', 'qa/coverage/2026-07/cementra-other/runs/2026-10-13-run-01/data/registered-people.json')
const people = JSON.parse(readFileSync(sourcePeople, 'utf8')) as Array<{ alias: string; jobNumber: string }>
const person = people.find(entry => entry.alias === 'C02')
const allowancePerson = people.find(entry => entry.alias === 'C01')
if (!person || !allowancePerson) throw new HarnessError('CONFIGURATION', 'The approved CEMO alias map is incomplete.')
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const department = 'الراجحي-اقسام'
let auditOutcome: Record<string, unknown> | null = null
let paymentOutcome: Record<string, unknown> | null = null
let p4Outcome: Record<string, unknown> | null = null
let contractCountAfter: number | null = null
let monthlyContractSeen = false
let actionError: { classification: string; kind: string; status: number | null; code: string | null; detailKeys: string[]; validationKeys: string[] } | null = null

const browser = await launchBrowser(config)
const hrContext = await createContext(browser, { config, userId: 'U-133' })
const payrollContext = await createContext(browser, { config, userId: 'U-104' })
try {
  const page = await loginAs(hrContext, 'U-133', config)
  try {
    await step(page, {
      name: 'G60 derived CEMO monthly same-rate amendment; G58 allowance recompute',
      actor: 'U-133 / HR; U-104 / payroll accountant',
      screen: 'E-3 → P-2 → P-4',
      action: 'Create one derived 500 JOD monthly contract, amend it on 2 July without changing its rate, recompute payroll and compare the CEMO Other allowance chains.',
      expected: 'The monthly basic and its payable amount total 500.0000 / 500.00; C01 P and S split general allowances each total 25.0000; approved-sheet routing is unchanged.',
    }, async () => {
      const created = await e3.createContract(page, {
        person: person.jobNumber,
        site: 'سمنترا — الأقسام الأخرى',
        department,
        jobTitle: 'تركيب شوادر',
        attendanceType: 'شهري',
        payRate: '500.0000',
        effectiveFrom: '2026-07-01',
        isPrimary: false,
      }, { config, evidence: 'none' })
      const beforeAmend = await e3.readContracts(page, { person: person.jobNumber, asOf: '2026-07-01' }, { config, evidence: 'none' })
      const monthly = beforeAmend.contracts.filter(row => String(row.att ?? '').includes('شهري') && String(row.rate ?? '').includes('500.0000'))
      if (monthly.length !== 1 || !monthly[0]?.id) throw new HarnessError('SELECTOR_AMBIGUOUS', 'The derived monthly contract could not be identified by its visible pay model and rate.')
      monthlyContractSeen = true
      const amendment = await e3.amendContract(page, {
        person: person.jobNumber,
        contract: monthly[0].id,
        effectiveFrom: '2026-07-02',
        reason: 'حالة مشتقة لإعادة اختبار G-60: الراتب الشهري 500 دينار دون تغيير، والتعديل مؤرخ في 02/07/2026.',
        asOf: '2026-07-01',
      }, { config, evidence: 'none' })
      const afterAmend = await e3.readContracts(page, { person: person.jobNumber, asOf: '2026-07-02' }, { config, evidence: 'none' })
      contractCountAfter = afterAmend.contracts.filter(row => String(row.att ?? '').includes('شهري') && String(row.rate ?? '').includes('500.0000')).length
      await page.addStyleTag({ content: '[data-testid="person-picker"]{visibility:hidden!important}[data-testid="e3-as-of"]{color:transparent!important}' })
      await page.screenshot({ path: path.join(config.runDir, 'screenshots', 'g60-cemo-e3-amended.png'), animations: 'disabled', fullPage: true })

      const payrollPage = await loginAs(payrollContext, 'U-104', config)
      const audit = await p2.runPayroll(payrollPage, { month: '2026-07', scope: department, stage: 'audit' }, { config, evidence: 'none' })
      auditOutcome = { sequence: audit.sequence, status: audit.status, haltCount: audit.halts.length }
      await payrollPage.addStyleTag({ content: 'main table tbody td:first-child{visibility:hidden!important}[data-testid="person-picker"]{visibility:hidden!important}' })
      await payrollPage.screenshot({ path: path.join(config.runDir, 'screenshots', 'g60-cemo-p2-audit.png'), animations: 'disabled', fullPage: true })

      const monthlySlip = await p4.readPayslip(payrollPage, { person: person.jobNumber, month: '2026-07', slip: 'sibling' }, { config, evidence: 'none' })
      p4Outcome = {
        status: monthlySlip.status,
        basicLines: monthlySlip.lines.filter(line => line.type === 'basic').map(line => ({ quantity: line.quantity, rate: line.rate, amount: line.amount })),
      }
      await payrollPage.addStyleTag({ content: '[data-testid="person-picker"]{visibility:hidden!important}[data-testid="p4-person-search-input"]{color:transparent!important}' })
      await payrollPage.screenshot({ path: path.join(config.runDir, 'screenshots', 'g60-cemo-p4-monthly-slip.png'), animations: 'disabled', fullPage: true })

      const payment = await p2.runPayroll(payrollPage, { month: '2026-07', scope: department, stage: 'payment' }, { config, evidence: 'none' })
      paymentOutcome = { sequence: payment.sequence, status: payment.status, haltCount: payment.halts.length }
      await payrollPage.addStyleTag({ content: 'main table tbody td:first-child{visibility:hidden!important}[data-testid="person-picker"]{visibility:hidden!important}' })
      await payrollPage.screenshot({ path: path.join(config.runDir, 'screenshots', 'g60-cemo-p2-payment.png'), animations: 'disabled', fullPage: true })
      return {
        createStatus: created.status,
        amendmentStatus: amendment.status,
        monthlyContractVisibleAfterAmendment: contractCountAfter === 2,
        auditOutcome,
        p4Outcome,
        paymentOutcome,
      }
    }, config, { evidence: 'full', evidenceKey: 'g60-cemo-amendment-and-recompute' })
  } catch (error) {
    const payload = error instanceof ProductError && error.payload && typeof error.payload === 'object'
      ? error.payload as Record<string, unknown>
      : {}
    const detail = payload.error && typeof payload.error === 'object' ? payload.error as Record<string, unknown> : payload
    const validation = [detail.details, detail.fields, detail.fieldErrors, detail.issues].find(value => value && typeof value === 'object') as Record<string, unknown> | undefined
    const fixtureConflict = error instanceof ProductError && detail.code === 'DatedRowStarted'
    actionError = {
      classification: fixtureConflict ? 'environment' : error instanceof ProductError ? 'product' : 'harness_or_environment',
      kind: error instanceof ProductError || error instanceof HarnessError ? error.kind : 'AUTOMATION',
      status: error instanceof ProductError ? error.status ?? null : null,
      code: typeof detail.code === 'string' ? detail.code : null,
      detailKeys: Object.keys(detail).sort(),
      validationKeys: validation ? Object.keys(validation).sort() : [],
    }
  }
} finally {
  await closeContext(payrollContext)
  await closeContext(hrContext)
  await browser.close()
}
sanitizeTraceArchive(path.join(config.runDir, 'traces/g60-cemo-amendment-and-recompute.zip'), {
  identifiers: [person.jobNumber, allowancePerson.jobNumber],
})

const runSource = auditOutcome && paymentOutcome && paymentOutcome.status ? 'payment' : 'audit'
const pickedRun = runSource === 'payment' ? paymentOutcome : auditOutcome
const runSequence = Number(pickedRun?.sequence ?? 0)
const runKind = runSource
const c02Number = quote(person.jobNumber)
const c01Number = quote(allowancePerson.jobNumber)
const sql = `
  WITH run_pick AS (
    SELECT r.id, r.version_kind, r.sequence, r.status
      FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
      JOIN department d ON d.id=ap.department_id
     WHERE d.name_ar=${quote(department)} AND ap.year_month='2026-07'
       AND r.version_kind=${quote(runKind)} AND r.sequence=${runSequence}
     ORDER BY r.started_at DESC LIMIT 1
  ), monthly AS (
    SELECT ec.effective_from, ec.effective_to, ec.pay_rate, ps.status AS payslip_status, ps.net AS payslip_net,
           SUM(pl.exact_amount) FILTER (WHERE pl.line_type='basic') AS basic_exact,
           SUM(pl.amount) FILTER (WHERE pl.line_type='basic') AS basic_display
      FROM run_pick rp JOIN payslip ps ON ps.payroll_run_id=rp.id
      JOIN person p ON p.id=ps.person_id JOIN employment_contract ec ON ec.id=ps.employment_contract_id
      JOIN payslip_line pl ON pl.payslip_id=ps.id
     WHERE p.master_job_number=${c02Number} AND ec.pay_rate_kind='monthly' AND ec.pay_rate=500
     GROUP BY ec.effective_from,ec.effective_to,ec.pay_rate,ps.status,ps.net
  ), daily_baseline AS (
    SELECT COALESCE(SUM(ps.net),0) AS net
      FROM run_pick rp JOIN payslip ps ON ps.payroll_run_id=rp.id
      JOIN person p ON p.id=ps.person_id JOIN employment_contract ec ON ec.id=ps.employment_contract_id
     WHERE p.master_job_number=${c02Number} AND ec.pay_rate_kind='daily'
  ), settlement_rows AS (
    SELECT s.net_payable::text AS net_payable, s.status, s.period_ref::text AS period_ref
      FROM settlement s JOIN person p ON p.id=s.person_id
     WHERE p.master_job_number=${c02Number} AND s.period_ref::text LIKE '2026-07%'
     ORDER BY s.settled_at DESC NULLS LAST LIMIT 3
  ), c01_allowances AS (
    SELECT ec.device_work_code,
           SUM(pl.exact_amount) FILTER (WHERE pl.payable) AS exact_amount,
           SUM(pl.amount) FILTER (WHERE pl.payable) AS display_amount
      FROM run_pick rp JOIN payslip ps ON ps.payroll_run_id=rp.id
      JOIN person p ON p.id=ps.person_id JOIN employment_contract ec ON ec.id=ps.employment_contract_id
      JOIN payslip_line pl ON pl.payslip_id=ps.id
     WHERE p.master_job_number=${c01Number} AND pl.line_type='allowance_general'
     GROUP BY ec.device_work_code
  ), approval_route AS (
    SELECT ais.ordinal, st.station_kind, role.code AS role_code,
           count(DISTINCT ai.daily_sheet_id)::int AS routed_sheets,
           count(DISTINCT ai.daily_sheet_id) FILTER (WHERE aa.id IS NOT NULL)::int AS completed_steps,
           array_remove(array_agg(DISTINCT aa.decision),NULL) AS decisions
      FROM daily_sheet ds JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
      JOIN approval_instance_step ais ON ais.instance_id=ai.id
      JOIN approval_station st ON st.id=ais.station_id JOIN role ON role.id=st.role_id
      LEFT JOIN approval_action aa ON aa.instance_id=ai.id AND aa.station_id=st.id AND aa.decision='approve'
     WHERE ds.department_id=(SELECT id FROM department WHERE name_ar=${quote(department)} LIMIT 1)
       AND ds.sheet_date>=DATE '2026-07-01' AND ds.sheet_date<DATE '2026-08-01'
     GROUP BY ais.ordinal,st.station_kind,role.code
  )
  SELECT json_build_object(
    'database', current_database(),
    'run', (SELECT json_build_object('versionKind',version_kind,'sequence',sequence,'status',status) FROM run_pick),
    'monthlyContractBasic', COALESCE((SELECT json_agg(json_build_object(
      'effectiveFrom',effective_from::text,'effectiveTo',effective_to::text,'payRate',pay_rate::text,
      'basicExact',COALESCE(basic_exact,0)::text,'basicDisplay',COALESCE(basic_display,0)::text,
      'payslipNet',payslip_net::text,'payslipStatus',payslip_status) ORDER BY effective_from) FROM monthly),'[]'::json),
    'monthlyTotals', (SELECT json_build_object('basicExact',COALESCE(SUM(basic_exact),0)::text,
      'basicDisplay',COALESCE(SUM(basic_display),0)::text,'payslipNet',COALESCE(SUM(payslip_net),0)::text) FROM monthly),
    'paymentSettlement', COALESCE((SELECT json_agg(json_build_object('periodRef',period_ref,'netPayable',net_payable,'status',status) ORDER BY period_ref) FROM settlement_rows),'[]'::json),
    'dailyBaselineNet', (SELECT net::text FROM daily_baseline),
    'incrementalPaid', (SELECT (COALESCE((SELECT SUM(net_payable::numeric) FROM settlement_rows),0)-net)::text FROM daily_baseline),
    'c01AllowanceByContractCode', COALESCE((SELECT json_agg(json_build_object('contractCode',device_work_code,
      'exactAmount',COALESCE(exact_amount,0)::text,'displayAmount',COALESCE(display_amount,0)::text) ORDER BY device_work_code) FROM c01_allowances),'[]'::json),
    'approvals', json_build_object(
      'periodSheets', (SELECT count(*) FROM daily_sheet ds WHERE ds.department_id=(SELECT id FROM department WHERE name_ar=${quote(department)} LIMIT 1) AND ds.sheet_date>=DATE '2026-07-01' AND ds.sheet_date<DATE '2026-08-01'),
      'sheetStatusCounts', (SELECT COALESCE(json_agg(json_build_object('status',status,'count',sheet_count) ORDER BY status),'[]'::json)
        FROM (SELECT ds.status,count(*)::int AS sheet_count FROM daily_sheet ds WHERE ds.department_id=(SELECT id FROM department WHERE name_ar=${quote(department)} LIMIT 1)
          AND ds.sheet_date>=DATE '2026-07-01' AND ds.sheet_date<DATE '2026-08-01' GROUP BY ds.status) status_counts),
      'completedApprovalInstances', (SELECT count(*) FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id WHERE ds.department_id=(SELECT id FROM department WHERE name_ar=${quote(department)} LIMIT 1) AND ds.sheet_date>=DATE '2026-07-01' AND ds.sheet_date<DATE '2026-08-01' AND ai.state='completed'),
      'incompleteApprovalInstances', (SELECT count(*) FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id WHERE ds.department_id=(SELECT id FROM department WHERE name_ar=${quote(department)} LIMIT 1) AND ds.sheet_date>=DATE '2026-07-01' AND ds.sheet_date<DATE '2026-08-01' AND ai.state<>'completed'),
      'routeSteps', COALESCE((SELECT json_agg(json_build_object('ordinal',ordinal,'stationKind',station_kind,'roleCode',role_code,'routedSheets',routed_sheets,'completedSteps',completed_steps,'decisions',decisions) ORDER BY ordinal) FROM approval_route),'[]'::json)
    )
  )::text
`
const readback = readonlyQuery(sql, { name: 'g60-g58-cemo-derived-amendment-readback', config })
const read = JSON.parse(readback.result.trim()) as Record<string, unknown>
const monthlyTotals = read.monthlyTotals as Record<string, string>
const allowances = read.c01AllowanceByContractCode as Array<Record<string, string>>
const output = {
  gap: ['G58','G60'], database: config.expectedDb, caseLabel: 'DERIVED: C02 receives a non-primary monthly 500.0000 JOD contract on Jul 1; E-3 makes a same-rate dated amendment on Jul 2; the existing daily contract remains as a separate baseline.',
  actorRoles: ['HR','payroll accountant'],
  actionError,
  createdContractVisible: monthlyContractSeen,
  monthlyContractVisibleAsOfJul02: contractCountAfter,
  p2Audit: auditOutcome,
  p2Payment: paymentOutcome,
  p4SiblingSlip: p4Outcome,
  expected: { monthlyBasicExact: '500.0000', monthlyBasicDisplay: '500.0000', monthlyNet: '500.0000', incrementalPaid: '500.00', c01PerContractAllowance: '25.0000', approvals: '31 July sheets; four role steps remain fully actioned; 31 approval instances complete' },
  actual: read,
  compares: {
    monthlyBasic: monthlyTotals.basicExact === '500.00000000000000000000' || Number(monthlyTotals.basicExact) === 500,
    monthlyDisplay: Number(monthlyTotals.basicDisplay) === 500,
    c01Allowance: allowances.filter(row => row.contractCode === 'CEMO-P' || row.contractCode === 'CEMO-S').length === 2 && allowances.filter(row => row.contractCode === 'CEMO-P' || row.contractCode === 'CEMO-S').every(row => Number(row.displayAmount) === 25),
  },
  sqlEvidence: path.relative(config.runDir, readback.path).split(path.sep).join('/'),
}
const destination = path.join(config.runDir, 'data', 'g60-g58-cemo-derived-amendment.json')
writeFileSync(destination, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: output.database, actionError, monthlyBasic: monthlyTotals.basicExact, monthlyPaidDelta: read.incrementalPaid, c01ContractAllowances: allowances.length, p2Audit: auditOutcome, p2Payment: paymentOutcome, approvals: read.approvals, evidence: destination })}\n`)
