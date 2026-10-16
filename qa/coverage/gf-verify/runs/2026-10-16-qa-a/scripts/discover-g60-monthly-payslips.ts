import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig, assertGuardedDatabase } from '../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfva_gold05_may') {
  throw new HarnessError('CONFIGURATION', 'The G-60 candidate read requires the guarded Golden May clone.')
}

const departmentId = '01M4XVRAWMNHY9SFP870TVN9T1'
const aliases = [
  { alias: 'D01', jobNumber: '90000' },
  { alias: 'D06', jobNumber: '90005' },
  { alias: 'D14', jobNumber: '90013' },
]
const idCases = aliases.map(({ alias, jobNumber }) => `WHEN p.master_job_number='${jobNumber}' THEN '${alias}'`).join('\n')
const jobNumbers = aliases.map(({ jobNumber }) => `'${jobNumber}'`).join(',')
const sql = `
  WITH latest AS (
    SELECT r.id, r.sequence, r.status
      FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
     WHERE ap.department_id='${departmentId}' AND ap.year_month='2026-05' AND r.version_kind='audit'
     ORDER BY r.sequence DESC LIMIT 1
  )
  SELECT json_build_object(
    'database', current_database(),
    'run', (SELECT json_build_object('sequence',sequence,'status',status) FROM latest),
    'people', COALESCE((
      SELECT json_agg(json_build_object('alias',alias,'gross',gross::text,'deductions',deductions::text,'net',net::text,
        'lines',lines) ORDER BY alias)
        FROM (
          SELECT CASE ${idCases} END AS alias, ps.gross, ps.deductions, ps.net,
            COALESCE(json_agg(json_build_object('type',pl.line_type,'quantity',pl.quantity::text,
              'unitRate',pl.unit_rate::text,'exactAmount',pl.exact_amount::text,'displayAmount',pl.amount::text)
              ORDER BY pl.sequence,pl.line_type) FILTER (WHERE pl.id IS NOT NULL), '[]'::json) AS lines
            FROM latest l JOIN payslip ps ON ps.payroll_run_id=l.id
            JOIN person p ON p.id=ps.person_id
            LEFT JOIN payslip_line pl ON pl.payslip_id=ps.id
           WHERE p.master_job_number IN (${jobNumbers})
           GROUP BY p.master_job_number, ps.gross, ps.deductions, ps.net
        ) rows
    ), '[]'::json)
  )::text
`
const readback = readonlyQuery(sql, { name: 'g60-golden-monthly-candidate-preflight', config })
const output = JSON.parse(readback.result.trim()) as Record<string, unknown>
output.sqlEvidence = path.relative(config.runDir, readback.path).split(path.sep).join('/')
writeFileSync(path.join(config.runDir, 'data', 'g60-golden-monthly-candidate-preflight.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(JSON.stringify(output, null, 2) + '\n')
