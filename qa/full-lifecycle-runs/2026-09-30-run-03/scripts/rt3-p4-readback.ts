import { writeFileSync } from 'node:fs'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/sql.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new Error('RT-3 readback requires original guarded Run 03 DB.')
const sql = `SELECT COALESCE(json_agg(json_build_object(
  'alias','QA-E04','period',ps.period_ref,'version_kind',pr.version_kind,'run_status',pr.status,
  'payslip_status',ps.status,'gross',ps.gross::text,'net',ps.net::text,
  'lines',(SELECT COALESCE(json_agg(json_build_object('line_type',pl.line_type,'hour_class',pl.hour_class,
    'amount',pl.amount::text,'quantity',pl.quantity::text,'quantity_seconds',pl.quantity_seconds)
    ORDER BY pl.id),'[]'::json) FROM payslip_line pl WHERE pl.payslip_id=ps.id)
) ORDER BY pr.sequence DESC), '[]'::json)::text
FROM payslip ps JOIN payroll_run pr ON pr.id=ps.payroll_run_id AND pr.legal_entity_id=ps.legal_entity_id
JOIN person p ON p.id=ps.person_id AND p.legal_entity_id=ps.legal_entity_id
WHERE ps.period_ref='2026-07' AND pr.version_kind='payment' AND pr.status='frozen'
  AND p.name_ar LIKE '%QA-E04%'`
const read = readonlyQuery(sql, { name: 'rt3-e04-payment-payslip-readback', config })
const result = JSON.parse(read.result)
const output = { database: read.database, readonly: true, source: 'frozen payment#1 payslip and lines', payslips: result, evidence: read.path }
writeFileSync(`${runDir}/data/RT3-p4-readback.json`, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)
