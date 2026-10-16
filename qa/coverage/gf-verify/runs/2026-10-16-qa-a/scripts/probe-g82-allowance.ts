import { loadConfig, assertGuardedDatabase } from '../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (!config.expectedDb?.startsWith('tajwal_qa_gfva_maint05_')) throw new Error('G-82 readback is restricted to guarded Maint clones.')
const result = readonlyQuery(`
  WITH target_person AS (
    SELECT id, master_job_number FROM person WHERE master_job_number='90015'
  ), target_department AS (
    SELECT d.id FROM department d JOIN site s ON s.id=d.site_id JOIN client c ON c.id=s.client_id
    WHERE d.name_ar='Maintenance' AND s.name_ar='MHD صيانة — العطارات'
      AND c.name_ar='شركة العطارات للتشغيل والصيانة (OMCO)'
  )
  SELECT json_build_object(
    'personAlias','N16',
    'contractCount',count(DISTINCT ec.id),
    'allowances',COALESCE(json_agg(json_build_object(
      'scope',ca.scope,'amount',ca.amount::text,'validFrom',ca.valid_from::text,
      'validTo',ca.valid_to::text,'voided',ca.voided_at IS NOT NULL,
      'reasonSaved',ca.void_reason IS NOT NULL
    ) ORDER BY ca.valid_from,ca.scope) FILTER (WHERE ca.id IS NOT NULL),'[]'::json)
    ,'periods',COALESCE((SELECT json_agg(json_build_object('month',ap.year_month,'status',ap.status)
      ORDER BY ap.year_month) FROM accounting_period ap JOIN target_department td ON td.id=ap.department_id
      WHERE ap.year_month='2026-05'),'[]'::json)
    ,'runs',COALESCE((SELECT json_agg(json_build_object('versionKind',r.version_kind,'sequence',r.sequence,'status',r.status)
      ORDER BY r.sequence) FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
      JOIN target_department td ON td.id=ap.department_id WHERE ap.year_month='2026-05'),'[]'::json)
  )::text
  FROM target_person tp
  LEFT JOIN employment_contract ec ON ec.person_id=tp.id
  LEFT JOIN contract_allowance ca ON ca.employment_contract_id=ec.id
  GROUP BY tp.master_job_number
`, { name: 'g82-allowance-preflight', config })
process.stdout.write(`${result.result}\n`)
