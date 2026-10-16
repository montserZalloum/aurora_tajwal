import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfva_cemo07') throw new HarnessError('CONFIGURATION', 'G58 readback requires its guarded CEMO July clone.')
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const department = 'الراجحي-اقسام'
const c01MasterJobNumber = '90000'
const sql = `
  WITH run_pick AS (
    SELECT r.id,r.version_kind,r.sequence,r.status
      FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
      JOIN department d ON d.id=ap.department_id
     WHERE d.name_ar=${quote(department)} AND ap.year_month='2026-07' AND r.version_kind='audit' AND r.status='completed'
     ORDER BY r.started_at DESC LIMIT 1
  ), allowance_chains AS (
    SELECT COALESCE(ec.supersedes_contract_id,ec.id) AS chain_root,
           COALESCE(MAX(ec.device_work_code) FILTER (WHERE ec.device_work_code IS NOT NULL),'unassigned') AS contract_code,
           count(DISTINCT ec.id)::int AS versions
      FROM employment_contract ec JOIN person p ON p.id=ec.person_id
     WHERE p.master_job_number=${quote(c01MasterJobNumber)}
     GROUP BY COALESCE(ec.supersedes_contract_id,ec.id)
  ), allowance_rows AS (
    SELECT chain.contract_code,chain.versions,pl.line_type,
           SUM(pl.exact_amount) FILTER (WHERE pl.payable) AS exact_amount,
           SUM(pl.amount) FILTER (WHERE pl.payable) AS display_amount
      FROM run_pick rp JOIN payslip ps ON ps.payroll_run_id=rp.id
      JOIN person p ON p.id=ps.person_id JOIN employment_contract ec ON ec.id=ps.employment_contract_id
      JOIN allowance_chains chain ON chain.chain_root=COALESCE(ec.supersedes_contract_id,ec.id)
      JOIN payslip_line pl ON pl.payslip_id=ps.id
     WHERE p.master_job_number=${quote(c01MasterJobNumber)} AND pl.line_type='allowance_general'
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
const readback = readonlyQuery(sql, { name: 'g58-cemo-july-allowance-final-readback', config })
const actual = JSON.parse(readback.result.trim()) as Record<string, unknown>
const allowanceRows = actual.c01AllowanceByContractCode as Array<Record<string, string>>
const matches = ['CEMO-P','CEMO-S'].every(code => allowanceRows.some(row => row.contractCode === code && Number(row.displayAmount) === 25))
const output = {
  gap: 'G58', database: config.expectedDb, alias: 'C01', actual, matches,
  expected: { perLogicalContract: '25.0000', approvalRoute: '31 signed sheets; 31 completed instances; four routed stages (submit + 3 approvals)' },
  sqlEvidence: path.relative(config.runDir, readback.path).split(path.sep).join('/'),
}
const destination = path.join(config.runDir, 'data', 'g58-cemo-july-readback.json')
writeFileSync(destination, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: output.database, run: actual.run, allowanceRows, approvals: actual.approvals, matches, output: path.relative(config.runDir, destination) })}\n`)
