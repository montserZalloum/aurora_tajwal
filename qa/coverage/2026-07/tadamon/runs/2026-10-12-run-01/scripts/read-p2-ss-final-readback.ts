import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
const expectedDb = process.env.TAD_RUN_DB ?? 'tajwal_qa_tadamon_202607_r2'
if (config.expectedDb !== expectedDb) throw new Error(`SS readback refused for ${config.expectedDb}.`)

const p2 = JSON.parse(readFileSync(path.join(config.runDir, 'data/stage1-r2-p2-run.json'), 'utf8')) as {
  database: string
  id: string
  status: string
  sequence: number
  persisted_runs: Array<{ id: string; status: string; sequence: number }>
}
if (p2.database !== expectedDb || p2.persisted_runs.length !== 1 || p2.persisted_runs[0]?.id !== p2.id || p2.persisted_runs[0]?.status !== 'completed') {
  throw new Error('SS readback requires the completed final July P-2 run.')
}

const people = JSON.parse(readFileSync(path.join(config.runDir, 'data/registered-people.json'), 'utf8')) as Array<{ alias: string; jobNumber: string }>
const aliases = people.map(({ alias, jobNumber }) => `('${alias.replaceAll("'", "''")}','${jobNumber.replaceAll("'", "''")}')`).join(',')
const sql = `
  WITH aliases(alias, job_number) AS (VALUES ${aliases})
  SELECT json_build_object(
    'database', current_database(),
    'payroll_run_id', '${p2.id.replaceAll("'", "''")}',
    'bounds', COALESCE((
      SELECT json_agg(to_jsonb(b) ORDER BY b.legal_entity_id, b.valid_from)
      FROM ss_wage_bound b
    ), '[]'::json),
    'assessments', COALESCE((
      SELECT json_agg(json_build_object(
        'alias', aliases.alias,
        'ss_enrolled', p.ss_enrolled,
        'registered_wage', p.ss_registered_wage::text,
        'assessment', to_jsonb(a)
      ) ORDER BY aliases.alias)
      FROM ss_assessment a
      JOIN person p ON p.id=a.person_id
      JOIN aliases ON aliases.job_number=p.master_job_number
      WHERE a.payroll_run_id='${p2.id.replaceAll("'", "''")}'
        AND a.year_month='2026-07'
    ), '[]'::json)
  )::text
`
const advancesSql = `
  WITH aliases(alias, job_number) AS (VALUES ${aliases})
  SELECT COALESCE(json_agg(json_build_object(
    'alias', aliases.alias,
    'plan', to_jsonb(p),
    'installments', COALESCE((
      SELECT json_agg(to_jsonb(i) ORDER BY i.sequence)
      FROM opening_balance_installment i WHERE i.plan_id=p.id
    ), '[]'::json),
    'payroll_recovery_lines', COALESCE((
      SELECT json_agg(json_build_object('id',sl.id,'line_type',sl.line_type,'amount',sl.amount::text))
      FROM payslip ps JOIN payslip_line sl ON sl.payslip_id=ps.id
      WHERE ps.payroll_run_id='${p2.id.replaceAll("'", "''")}'
        AND ps.person_id=p.person_id
        AND sl.line_type ILIKE '%advance%'
    ), '[]'::json)
  ) ORDER BY aliases.alias), '[]'::json)::text
  FROM opening_balance_plan p
  JOIN opening_balance_batch b ON b.id=p.batch_id
  JOIN person person_row ON person_row.id=p.person_id
  JOIN aliases ON aliases.job_number=person_row.master_job_number
  WHERE b.label_ar='TAD-JUL26-OPENING-R2' AND p.kind='advance_plan'
`
const [read, advancesRead] = await Promise.all([
  readonlyQuery(sql, { name: 'tadamon-p2-final-ss-assessments-and-bounds', config }),
  readonlyQuery(advancesSql, { name: 'tadamon-p2-final-opening-advance-installments', config }),
])
const result = JSON.parse(read.result.trim()) as {
  database: string
  payroll_run_id: string
  bounds: Array<Record<string, unknown>>
  assessments: Array<Record<string, unknown>>
  advances: Array<Record<string, unknown>>
}
result.advances = JSON.parse(advancesRead.result.trim()) as Array<Record<string, unknown>>
if (result.database !== expectedDb || result.payroll_run_id !== p2.id || result.assessments.length !== 36) {
  throw new Error(`Final SS readback identity/count mismatch: ${JSON.stringify({ database: result.database, assessments: result.assessments.length })}`)
}
if (result.advances.length !== 4) throw new Error(`Final E-9 readback expected four advance plans; got ${result.advances.length}.`)

const out = path.join(config.runDir, 'data/stage1-r2-ss-assessment-and-bounds-final.json')
mkdirSync(path.dirname(out), { recursive: true, mode: 0o700 })
writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: result.database, payroll_run_id: result.payroll_run_id, bound_rows: result.bounds.length, assessment_rows: result.assessments.length, advance_plans: result.advances.length, output: out })}\n`)
