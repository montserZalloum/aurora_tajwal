import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p2, p4 } from '../../../../../../tools/e2e/actions/index.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../tools/e2e/errors.js'
import { sanitizeTraceArchive, step } from '../../../../../../tools/e2e/evidence.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfva_cemo07') throw new HarnessError('CONFIGURATION', 'G58 retest requires its guarded Cementra Other July clone.')
const sourcePeople = path.join(config.runDir, '..', '..', '..', '..', '..', 'qa/coverage/2026-07/cementra-other/runs/2026-10-13-run-01/data/registered-people.json')
const people = JSON.parse(readFileSync(sourcePeople, 'utf8')) as Array<{ alias: string; jobNumber: string }>
const allowancePerson = people.find(entry => entry.alias === 'C01')
if (!allowancePerson) throw new HarnessError('CONFIGURATION', 'Alias C01 is missing from the approved CEMO alias map.')
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const department = 'الراجحي-اقسام'
let runResult: Record<string, unknown> | null = null
let p4Results: Array<Record<string, unknown>> = []
let actionError: { classification: string; kind: string; status: number | null; code: string | null } | null = null
let runId: string | null = null

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
try {
  const page = await loginAs(context, 'U-104', config)
  try {
    await step(page, {
      name: 'G58 CEMO Other July allowance cut once',
      actor: 'U-104 / payroll accountant',
      screen: 'P-2 → P-4',
      action: 'Recompute the approved CEMO Other July payroll and read C01 primary and sibling allowance lines.',
      expected: 'The 25 JOD general allowance totals 25.0000 per logical P/S contract after the Jul 2 split; the July approval chain remains complete.',
    }, async () => {
      const run = await p2.runPayroll(page, { month: '2026-07', scope: department, stage: 'audit' }, { config, evidence: 'none' })
      runId = run.id
      runResult = { sequence: run.sequence, status: run.status, haltCount: run.halts.length }
      await page.addStyleTag({ content: 'main table tbody td:first-child{visibility:hidden!important}[data-testid="person-picker"]{visibility:hidden!important}' })
      await page.screenshot({ path: path.join(config.runDir, 'screenshots', 'g58-cemo-p2-audit.png'), animations: 'disabled', fullPage: true })
      for (const slip of ['primary', 'sibling'] as const) {
        const result = await p4.readPayslip(page, { person: allowancePerson.jobNumber, month: '2026-07', slip }, { config, evidence: 'none' })
        p4Results.push({
          slip,
          status: result.status,
          generalAllowance: result.lines.filter(line => /بدل عام|allowance_general/i.test(line.type)).map(line => ({ quantity: line.quantity, rate: line.rate, amount: line.amount })),
        })
      }
      await page.addStyleTag({ content: '[data-testid="person-picker"]{visibility:hidden!important}[data-testid="p4-person-search-input"]{color:transparent!important}' })
      await page.screenshot({ path: path.join(config.runDir, 'screenshots', 'g58-cemo-p4-c01-allowance.png'), animations: 'disabled', fullPage: true })
      return { runResult, p4Results }
    }, config, { evidence: 'full', evidenceKey: 'g58-cemo-july-recompute' })
  } catch (error) {
    const payload = error instanceof ProductError && error.payload && typeof error.payload === 'object' ? error.payload as Record<string, unknown> : {}
    const detail = payload.error && typeof payload.error === 'object' ? payload.error as Record<string, unknown> : payload
    actionError = {
      classification: error instanceof ProductError ? 'product' : 'harness_or_environment',
      kind: error instanceof ProductError || error instanceof HarnessError ? error.kind : 'AUTOMATION',
      status: error instanceof ProductError ? error.status ?? null : null,
      code: typeof detail.code === 'string' ? detail.code : null,
    }
  }
} finally {
  await closeContext(context)
  await browser.close()
}
sanitizeTraceArchive(path.join(config.runDir, 'traces/g58-cemo-july-recompute.zip'), { identifiers: [allowancePerson.jobNumber] })

const runFilter = runId ? `r.id=${quote(runId)}` : `r.version_kind='audit' AND r.status='completed'`
const sql = `
  WITH run_pick AS (
    SELECT r.id,r.version_kind,r.sequence,r.status
      FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
      JOIN department d ON d.id=ap.department_id
     WHERE d.name_ar=${quote(department)} AND ap.year_month='2026-07' AND ${runFilter}
     ORDER BY r.started_at DESC LIMIT 1
  ), allowance_chains AS (
    SELECT COALESCE(ec.supersedes_contract_id,ec.id) AS chain_root,
           COALESCE(MAX(ec.device_work_code) FILTER (WHERE ec.device_work_code IS NOT NULL),'unassigned') AS contract_code,
           count(DISTINCT ec.id)::int AS versions
      FROM employment_contract ec JOIN person p ON p.id=ec.person_id
     WHERE p.master_job_number=${quote(allowancePerson.jobNumber)}
     GROUP BY COALESCE(ec.supersedes_contract_id,ec.id)
  ), allowance_rows AS (
    SELECT chain.contract_code,chain.versions,pl.line_type,
           SUM(pl.exact_amount) FILTER (WHERE pl.payable) AS exact_amount,
           SUM(pl.amount) FILTER (WHERE pl.payable) AS display_amount
      FROM run_pick rp JOIN payslip ps ON ps.payroll_run_id=rp.id
      JOIN person p ON p.id=ps.person_id JOIN employment_contract ec ON ec.id=ps.employment_contract_id
      JOIN allowance_chains chain ON chain.chain_root=COALESCE(ec.supersedes_contract_id,ec.id)
      JOIN payslip_line pl ON pl.payslip_id=ps.id
     WHERE p.master_job_number=${quote(allowancePerson.jobNumber)} AND pl.line_type='allowance_general'
     GROUP BY chain.contract_code,chain.versions,pl.line_type
  ), approval_route AS (
    SELECT ais.ordinal,st.station_kind,role.code AS role_code,
           count(DISTINCT ai.daily_sheet_id)::int AS routed_sheets,
           count(DISTINCT ai.daily_sheet_id) FILTER (WHERE aa.id IS NOT NULL)::int AS actioned_sheets,
           array_remove(array_agg(DISTINCT aa.decision),NULL) AS decisions
      FROM daily_sheet ds JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
      JOIN approval_instance_step ais ON ais.instance_id=ai.id
      JOIN approval_station st ON st.id=ais.station_id JOIN role ON role.id=st.role_id
      LEFT JOIN approval_action aa ON aa.instance_id=ai.id AND aa.station_id=st.id
     WHERE ds.department_id=(SELECT id FROM department WHERE name_ar=${quote(department)} LIMIT 1)
       AND ds.sheet_date>=DATE '2026-07-01' AND ds.sheet_date<DATE '2026-08-01'
     GROUP BY ais.ordinal,st.station_kind,role.code
  )
  SELECT json_build_object(
    'database',current_database(),
    'run',(SELECT json_build_object('versionKind',version_kind,'sequence',sequence,'status',status) FROM run_pick),
    'c01AllowanceByContractCode',COALESCE((SELECT json_agg(json_build_object('contractCode',contract_code,'versions',versions,'lineType',line_type,
      'exactAmount',COALESCE(exact_amount,0)::text,'displayAmount',COALESCE(display_amount,0)::text) ORDER BY contract_code) FROM allowance_rows),'[]'::json),
    'approvals',json_build_object(
      'periodSheets',(SELECT count(*) FROM daily_sheet ds WHERE ds.department_id=(SELECT id FROM department WHERE name_ar=${quote(department)} LIMIT 1) AND ds.sheet_date>=DATE '2026-07-01' AND ds.sheet_date<DATE '2026-08-01'),
      'sheetStatusCounts',(SELECT COALESCE(json_agg(json_build_object('status',status,'count',sheet_count) ORDER BY status),'[]'::json) FROM
        (SELECT ds.status,count(*)::int AS sheet_count FROM daily_sheet ds WHERE ds.department_id=(SELECT id FROM department WHERE name_ar=${quote(department)} LIMIT 1)
          AND ds.sheet_date>=DATE '2026-07-01' AND ds.sheet_date<DATE '2026-08-01' GROUP BY ds.status) counts),
      'completedApprovalInstances',(SELECT count(*) FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id WHERE ds.department_id=(SELECT id FROM department WHERE name_ar=${quote(department)} LIMIT 1)
        AND ds.sheet_date>=DATE '2026-07-01' AND ds.sheet_date<DATE '2026-08-01' AND ai.state='completed'),
      'incompleteApprovalInstances',(SELECT count(*) FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id WHERE ds.department_id=(SELECT id FROM department WHERE name_ar=${quote(department)} LIMIT 1)
        AND ds.sheet_date>=DATE '2026-07-01' AND ds.sheet_date<DATE '2026-08-01' AND ai.state<>'completed'),
      'routeSteps',COALESCE((SELECT json_agg(json_build_object('ordinal',ordinal,'stationKind',station_kind,'roleCode',role_code,
        'routedSheets',routed_sheets,'actionedSheets',actioned_sheets,'decisions',decisions) ORDER BY ordinal) FROM approval_route),'[]'::json)
    )
  )::text
`
const readback = readonlyQuery(sql, { name: 'g58-cemo-july-allowance-readback', config })
const actual = JSON.parse(readback.result.trim()) as Record<string, unknown>
const codeRows = actual.c01AllowanceByContractCode as Array<Record<string, string>>
const p4AllowanceTotal = p4Results.flatMap(result => result.generalAllowance as Array<Record<string, unknown>>)
  .reduce((sum, line) => sum + Number(line.amount), 0).toFixed(4)
const output = {
  gap: 'G58', database: config.expectedDb, alias: 'C01', actorRole: 'payroll accountant', actionError, p2Run: runResult, p4: p4Results,
  expected: { CEMO_P: '25.0000', CEMO_S: '25.0000', p4SplitTotal: '25.0000', sheets: '31 July sheets; 31 complete instances; 3 approval decisions per sheet after the signed-sheet stage' },
  actual,
  matches: {
    allowance: ['CEMO-P','CEMO-S'].every(code => codeRows.some(row => row.contractCode === code && Number(row.displayAmount) === 25)),
    p4SplitTotal: p4AllowanceTotal === '25.0000',
    approvalInstances: Number((actual.approvals as Record<string, unknown>).completedApprovalInstances) === 31 && Number((actual.approvals as Record<string, unknown>).incompleteApprovalInstances) === 0,
  },
  verdict: ['CEMO-P','CEMO-S'].every(code => codeRows.some(row => row.contractCode === code && Number(row.displayAmount) === 25))
    && p4AllowanceTotal === '25.0000'
    && Number((actual.approvals as Record<string, unknown>).completedApprovalInstances) === 31
    && Number((actual.approvals as Record<string, unknown>).incompleteApprovalInstances) === 0 ? 'VERIFIED' : 'FAILED',
  sqlEvidence: path.relative(config.runDir, readback.path).split(path.sep).join('/'),
}
const destination = path.join(config.runDir, 'data', 'g58-cemo-july.json')
writeFileSync(destination, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: output.database, actionError, p2Run: runResult, allowanceLines: codeRows, approvals: actual.approvals, output: path.relative(config.runDir, destination) })}\n`)
