import { writeFile } from 'node:fs/promises'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04e') throw new Error('R04E billing source preflight refuses another database.')
const sql = `SELECT json_build_object('database', current_database(), 'rows', COALESCE(json_agg(json_build_object(
  'employee', p.master_job_number, 'alias', p.name_ar, 'date', to_char(ar.entry_date,'YYYY-MM-DD'), 'recordId', ar.id,
  'dailySheetId', ds.id, 'dailySheetStatus', ds.status, 'approvalInstanceId', ai.id,
  'approvalState', ai.state, 'fingerprintPresent', ai.approved_fingerprint IS NOT NULL,
  'dayClassificationId', dc.id, 'classificationActualSeconds', dc.actual_seconds, 'payableSeconds', ar.payable_seconds
) ORDER BY p.master_job_number, ar.entry_date), '[]'::json))::text
FROM attendance_record ar JOIN person p ON p.id=ar.person_id
JOIN site s ON s.id=ar.site_id JOIN employment_contract ec ON ec.id=ar.employment_contract_id
LEFT JOIN daily_sheet ds ON ds.site_id=ar.site_id AND ds.department_id=ar.department_id AND ds.sheet_date=ar.entry_date
LEFT JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
LEFT JOIN day_classification dc ON dc.attendance_record_id=ar.id AND dc.employment_contract_id=ec.id
WHERE s.code='QA-PHX-R04-S1' AND p.master_job_number IN ('88161','88162','88163','88164')
  AND ar.entry_date>=DATE '2026-07-01' AND ar.entry_date<DATE '2026-08-01'
  AND (ai.state IS DISTINCT FROM 'completed' OR ai.approved_fingerprint IS NULL OR dc.id IS NULL)`
const raw = readonlyQuery(sql, { name: 'r04e-billing-source-preflight', config }).result.trim()
if (!raw) throw new Error('R04E billing source preflight was empty.')
const result = JSON.parse(raw)
await writeFile(`${config.runDir}/data/r04e-billing-source-preflight.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(result)}\n`)
