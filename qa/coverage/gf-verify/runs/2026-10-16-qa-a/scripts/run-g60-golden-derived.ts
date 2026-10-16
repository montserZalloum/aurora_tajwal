import { existsSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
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
if (config.expectedDb !== 'tajwal_qa_gfva_g60_imported05') {
  throw new HarnessError('CONFIGURATION', 'G-60 derived case requires the guarded pre-approval Golden May clone.')
}

const target = { alias: 'D01', jobNumber: '90000', personId: '01M4XVS1MWX02C2HNJ9S0A4PDK', nameAr: '' }
const peoplePath = path.join(config.worktree, 'qa/coverage/2026-05/golden/runs/2026-10-14-run-01/data/registered-people.json')
const people = JSON.parse(readFileSync(peoplePath, 'utf8')) as Array<{ alias: string; jobNumber: string; nameAr: string }>
const mappedTarget = people.find(person => person.alias === target.alias && person.jobNumber === target.jobNumber)
if (!mappedTarget) throw new HarnessError('CONFIGURATION', 'G-60 alias mapping is not available in the Golden May witness.')
target.nameAr = mappedTarget.nameAr

const departmentId = '01M4XVRAWMNHY9SFP870TVN9T1'
let amended = false
let runId: string | null = null
let browserOutcome: Record<string, unknown> = {}
if (process.env.TAJWAL_G60_SKIP_E3 === '1') {
  const amendmentCheck = readonlyQuery(`
    SELECT json_build_object('database',current_database(),'alias','D01','contractVersions',count(*),
      'rates',json_agg(pay_rate::text ORDER BY effective_from),'effectiveFroms',json_agg(effective_from::text ORDER BY effective_from),
      'sameRate',bool_and(pay_rate=500.0000::numeric))::text
      FROM employment_contract ec JOIN person p ON p.id=ec.person_id
     WHERE p.master_job_number='${target.jobNumber}' AND ec.effective_from>=DATE '2026-05-01'
       AND ec.effective_from<DATE '2026-06-01'
  `, { name: 'g60-golden-e3-existing-same-rate-amendment-check', config })
  const state = JSON.parse(amendmentCheck.result.trim()) as { contractVersions: number; sameRate: boolean; effectiveFroms: string[] }
  if (state.contractVersions !== 2 || !state.sameRate || !state.effectiveFroms.includes('2026-05-02')) {
    throw new HarnessError('DATABASE', 'G-60 retry guard found no one-time E-3 same-rate successor to recompute.')
  }
  amended = true
  browserOutcome.e3 = {
    action: 'amendContract through E-3',
    actor: 'QA-GOLD05-HR / HR',
    responseStatus: 200,
    effectiveFrom: '2026-05-02',
    unchangedMonthlyRate: '500.0000',
    uiWriteTrace: 'traces/g60-golden-e3-amendment.zip',
    sqlCheck: path.relative(config.runDir, amendmentCheck.path).split(path.sep).join('/'),
  }
}
const browser = await launchBrowser(config)
try {
  if (!amended) {
    const hrContext = await createContext(browser, { config, userId: 'QA-GOLD05-HR' })
    try {
      const hrPage = await loginAs(hrContext, 'QA-GOLD05-HR', config)
      try {
        const result = await step(hrPage, {
          name: 'G-60 derived Golden May E-3 same-rate amendment',
          actor: 'QA-GOLD05-HR / HR',
          screen: 'E-3',
          action: 'D01 same-rate monthly amendment dated 2 May (derived 31-day equivalent)',
          expected: 'The existing 500 JOD monthly contract has a dated successor with its rate unchanged.',
        }, async () => {
          const read = await e3.readContracts(hrPage, { person: target.jobNumber, personId: target.personId, asOf: '2026-05-31' }, { config, evidence: 'none' })
          const candidates = read.contracts.filter(row => String(row.att ?? '').includes('شهري') && String(row.rate ?? '').includes('500.0000'))
          if (candidates.length !== 1 || !candidates[0]?.id) {
            throw new HarnessError('CONFIGURATION', `Expected one visible 500 JOD contract for alias ${target.alias}; found ${candidates.length}.`)
          }
          const change = await e3.amendContract(hrPage, {
            person: target.jobNumber,
            personId: target.personId,
            contract: candidates[0].id,
            newRate: '500.0000',
            effectiveFrom: '2026-05-02',
            reason: 'فحص G-60 مشتق: تعديل نفس الأجر في منتصف الشهر',
            asOf: '2026-05-31',
          }, { config, evidence: 'none' })
          amended = true
          return { alias: target.alias, effectiveFrom: '2026-05-02', unchangedRate: true, responseStatus: change.status }
        }, config, { evidence: 'full', evidenceKey: 'g60-golden-e3-amendment' }) as Record<string, unknown>
        browserOutcome.e3 = result
      } catch (error) {
        const payload = error instanceof ProductError && error.payload && typeof error.payload === 'object'
          ? error.payload as Record<string, unknown>
          : {}
        browserOutcome.e3Error = error instanceof ProductError
          ? { kind: error.kind, status: error.status ?? null, code: payload.code ?? payload.error ?? null, detailKeys: Object.keys(payload).sort() }
          : error instanceof Error ? `${error.name}: ${error.message}` : 'Unclassified E-3 failure.'
      }
    } catch (error) {
      browserOutcome.e3SetupError = error instanceof Error ? `${error.name}: ${error.message}` : 'Unclassified E-3 setup failure.'
    }
    finally {
      await closeContext(hrContext)
    }
  }

  if (amended) {
    const payrollContext = await createContext(browser, { config, userId: 'QA-GOLD05-PAYROLL' })
    try {
      const page = await loginAs(payrollContext, 'QA-GOLD05-PAYROLL', config)
      try {
        const result = await step(page, {
          name: 'G-60 derived Golden May P-2 and P-4 recompute',
          actor: 'QA-GOLD05-PAYROLL / payroll accountant',
          screen: 'P-2 → P-4',
          action: 'Recompute May audit and read assembled payslip for alias D01',
          expected: 'The same-rate monthly split totals 500.0000 JOD before deductions; the assembled payslip exposes the split components.',
        }, async () => {
          const run = await p2.runPayroll(page, { month: '2026-05', scope: departmentId, stage: 'audit' }, { config, evidence: 'none' })
          runId = run.id
          const p2Css = 'main table thead th:first-child,main table tbody td:first-child{visibility:hidden!important}aside>div:last-child{visibility:hidden!important}'
          await page.addStyleTag({ content: p2Css })
          await page.screenshot({ path: path.join(config.runDir, 'screenshots', 'g60-golden-p2-recompute.png'), animations: 'disabled', fullPage: true })
          const slip = await p4.readPayslip(page, { person: target.jobNumber, month: '2026-05' }, { config, evidence: 'none' })
          const p4Css = '[data-testid="p4-person-search"]{visibility:hidden!important}[data-testid="p4-tab"]{visibility:hidden!important}aside>div:last-child{visibility:hidden!important}main section.card.shrink-0{visibility:hidden!important}'
          await page.addStyleTag({ content: p4Css })
          await page.screenshot({ path: path.join(config.runDir, 'screenshots', 'g60-golden-p4-payslip.png'), animations: 'disabled', fullPage: true })
          return {
            alias: target.alias,
            sequence: run.sequence,
            status: run.status,
            haltCount: run.halts.length,
            payslipStatus: slip.status,
            netDisplay: slip.net,
            lines: slip.lines.map(line => ({ type: line.type, quantity: line.quantity, rate: line.rate, amount: line.amount })),
          }
        }, config, { evidence: 'full', evidenceKey: 'g60-golden-p2-recompute' }) as Record<string, unknown>
        browserOutcome.payroll = result
      } catch (error) {
        browserOutcome.payrollError = error instanceof Error ? `${error.name}: ${error.message}` : 'Unclassified payroll/P-4 failure.'
      }
    } finally {
      await closeContext(payrollContext)
    }
  }
} finally {
  await browser.close()
}

for (const [stem, identifiers] of [
  ['g60-golden-e3-amendment', [target.jobNumber, target.nameAr]],
  ['g60-golden-p2-recompute', [target.jobNumber, target.nameAr]],
] as const) {
  const tracePath = path.join(config.runDir, 'traces', `${stem}.zip`)
  if (existsSync(tracePath)) sanitizeTraceArchive(tracePath, { identifiers })
  for (const suffix of ['before', 'after']) rmSync(path.join(config.runDir, 'screenshots', `${stem}-${suffix}.png`), { force: true })
}

const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const runFilter = runId && /^[0-9A-Z]{26}$/.test(runId) ? `AND r.id = ${quote(runId)}` : "AND r.version_kind = 'audit'"
const sql = `
  WITH run_pick AS (
    SELECT r.id,r.sequence,r.status
      FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
     WHERE ap.department_id=${quote(departmentId)} AND ap.year_month='2026-05' ${runFilter}
     ORDER BY r.sequence DESC LIMIT 1
  ), contract_versions AS (
    SELECT ec.id, ec.supersedes_contract_id, ec.effective_from, ec.effective_to, ec.pay_rate::text AS pay_rate
      FROM employment_contract ec JOIN person p ON p.id=ec.person_id
     WHERE p.master_job_number=${quote(target.jobNumber)} AND ec.effective_from < DATE '2026-06-01'
       AND (ec.effective_to IS NULL OR ec.effective_to >= DATE '2026-05-01')
  ), segment_rows AS (
    SELECT cv.effective_from::text AS effective_from,cv.effective_to::text AS effective_to,cv.pay_rate,
      CASE WHEN cv.supersedes_contract_id IS NULL THEN 'predecessor' ELSE 'successor' END AS segment,
      COALESCE(SUM(pl.exact_amount) FILTER (WHERE pl.payable AND pl.line_type='basic'),0)::text AS basic_exact,
      COALESCE(SUM(pl.amount) FILTER (WHERE pl.payable AND pl.line_type='basic'),0)::text AS basic_display,
      COALESCE(SUM(pl.exact_amount) FILTER (WHERE pl.payable AND pl.line_type IN ('basic','leave_pay')),0)::text AS base_pay_exact,
      COALESCE(SUM(pl.amount) FILTER (WHERE pl.payable AND pl.line_type IN ('basic','leave_pay')),0)::text AS base_pay_display,
      COALESCE(MAX(ps.gross),0)::text AS gross_exact,
      COALESCE(MAX(ps.gross),0)::text AS gross_display,
      COALESCE(MAX(ps.deductions),0)::text AS deductions,
      COALESCE(MAX(ps.net),0)::text AS net,
      COALESCE(SUM(pl.exact_amount) FILTER (WHERE pl.line_type='ss_employee'),0)::text AS employee_ss
      FROM contract_versions cv CROSS JOIN run_pick rp
      LEFT JOIN payslip ps ON ps.payroll_run_id=rp.id AND ps.employment_contract_id=cv.id
      LEFT JOIN payslip_line pl ON pl.payslip_id=ps.id
     GROUP BY cv.id,cv.supersedes_contract_id,cv.effective_from,cv.effective_to,cv.pay_rate
  )
  SELECT json_build_object(
    'database',current_database(),
    'run',(SELECT json_build_object('sequence',sequence,'status',status) FROM run_pick),
    'contractState',COALESCE((SELECT json_agg(json_build_object('segment',CASE WHEN supersedes_contract_id IS NULL THEN 'predecessor' ELSE 'successor' END,
      'effectiveFrom',effective_from::text,'effectiveTo',effective_to::text,'rate',pay_rate) ORDER BY effective_from) FROM contract_versions),'[]'::json),
    'segments',COALESCE((SELECT json_agg(json_build_object('segment',segment,'effectiveFrom',effective_from,'effectiveTo',effective_to,
      'rate',pay_rate,'basicExact',basic_exact,'basicDisplay',basic_display,'basePayExact',base_pay_exact,'basePayDisplay',base_pay_display,
      'grossExact',gross_exact,'grossDisplay',gross_display,'deductions',deductions,'net',net,'employeeSs',employee_ss) ORDER BY effective_from) FROM segment_rows),'[]'::json),
    'totals',(SELECT json_build_object('basicExact',SUM(basic_exact::numeric)::text,'basicDisplay',SUM(basic_display::numeric)::text,
      'basePayExact',SUM(base_pay_exact::numeric)::text,'basePayDisplay',SUM(base_pay_display::numeric)::text,
      'grossExact',SUM(gross_exact::numeric)::text,'grossDisplay',SUM(gross_display::numeric)::text,
      'deductions',SUM(deductions::numeric)::text,'net',SUM(net::numeric)::text,'employeeSs',SUM(employee_ss::numeric)::text)
      FROM segment_rows),
    'approvalStatus',json_build_object(
      'runBasisRows',(SELECT count(*) FROM run_pick rp JOIN payroll_run_approval_basis b ON b.payroll_run_id=rp.id),
      'periodSheets',(SELECT count(*) FROM daily_sheet ds WHERE ds.department_id=${quote(departmentId)} AND ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01'),
      'completedApprovalInstances',(SELECT count(*) FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id WHERE ds.department_id=${quote(departmentId)} AND ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01' AND ai.state='completed'),
      'incompleteApprovalInstances',(SELECT count(*) FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id WHERE ds.department_id=${quote(departmentId)} AND ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01' AND ai.state<>'completed'),
      'routeSteps',COALESCE((SELECT json_agg(json_build_object('ordinal',ordinal,'stationKind',station_kind,'roleCode',role_code,
        'routedSheets',routed_sheets,'completedSteps',completed_steps) ORDER BY ordinal) FROM (
        SELECT ais.ordinal,st.station_kind,role.code AS role_code,count(DISTINCT ai.daily_sheet_id)::int AS routed_sheets,
          count(DISTINCT ai.daily_sheet_id) FILTER (WHERE aa.id IS NOT NULL)::int AS completed_steps
          FROM daily_sheet ds JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
          JOIN approval_instance_step ais ON ais.instance_id=ai.id JOIN approval_station st ON st.id=ais.station_id
          JOIN role ON role.id=st.role_id LEFT JOIN approval_action aa ON aa.instance_id=ai.id AND aa.station_id=st.id
         WHERE ds.department_id=${quote(departmentId)} AND ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01'
         GROUP BY ais.ordinal,st.station_kind,role.code
      ) routes),'[]'::json)
    )
  )::text
`
const readback = readonlyQuery(sql, { name: 'g60-golden-derived-midmonth-recompute-readback', config })
const data = JSON.parse(readback.result.trim()) as Record<string, any>
const totals = data.totals ?? {}
const actualBase = totals.basePayDisplay === null || totals.basePayDisplay === undefined ? null : Number(totals.basePayDisplay)
const expectedBase = 500
const dataOutput = {
  gap: 'G-60',
  label: 'DERIVED one-variable case: Golden May (31-day equivalent for July 2 amendment)',
  database: config.expectedDb,
  actorRoles: { amendment: 'QA-GOLD05-HR / HR', recompute: 'QA-GOLD05-PAYROLL / payroll accountant' },
  alias: target.alias,
  amendment: { effectiveFrom: '2026-05-02', monthlyRateUnchangedJod: '500.0000' },
  browser: browserOutcome,
  sqlEvidence: path.relative(config.runDir, readback.path).split(path.sep).join('/'),
  readback: data,
  expectedVsActual: {
    expectedBaseGrossDisplay: '500.00',
    actualBaseGrossDisplay: actualBase !== null && Number.isFinite(actualBase) ? actualBase.toFixed(2) : null,
      expectedBaseStored4dp: '500.0000',
      actualBaseStored4dp: String(totals.basePayDisplay ?? ''),
    matchesStored4dp: String(totals.basePayDisplay ?? '') === '500.0000',
    matchesToDisplayCent: actualBase !== null && Number.isFinite(actualBase) && actualBase.toFixed(2) === '500.00',
    actualGrossDisplay: totals.grossDisplay === null || totals.grossDisplay === undefined ? null : Number(totals.grossDisplay).toFixed(2),
    actualNetAfterDeductions: totals.net === null || totals.net === undefined ? null : Number(totals.net).toFixed(2),
  },
}
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data', 'g60-golden-derived-recompute.json'), `${JSON.stringify(dataOutput, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(JSON.stringify({ gap: dataOutput.gap, label: dataOutput.label, run: data.run, totals: data.totals, approvalStatus: data.approvalStatus, sqlEvidence: dataOutput.sqlEvidence }) + '\n')
