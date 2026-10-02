import { writeFileSync } from 'node:fs'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new Error('T-8 SQL readback refuses a non-R03 database.')
const sql = `SELECT COALESCE(json_agg(json_build_object('date',ar.entry_date,'adjustment_count',counts.adjustment_count,'adjustments',counts.adjustments)), '[]'::json)
FROM (
  SELECT ar.entry_date, COUNT(aa.id)::int AS adjustment_count,
    COALESCE(json_agg(json_build_object('from_seconds',aa.from_seconds,'to_seconds',aa.to_seconds,'kind',aa.kind,'reason_code',rc.code,'note',aa.note)) FILTER (WHERE aa.id IS NOT NULL), '[]'::json) AS adjustments
FROM attendance_record ar
JOIN employment_contract ec ON ec.id=ar.employment_contract_id
JOIN person p ON p.id=ec.person_id
LEFT JOIN attendance_adjustment aa ON aa.attendance_record_id=ar.id
LEFT JOIN reason_code rc ON rc.id=aa.reason_code_id
WHERE p.name_ar LIKE '%QA-E02%' AND ar.entry_date='2026-07-04'
  GROUP BY ar.entry_date
) counts
JOIN attendance_record ar ON ar.entry_date=counts.entry_date
JOIN employment_contract ec ON ec.id=ar.employment_contract_id
JOIN person p ON p.id=ec.person_id
WHERE p.name_ar LIKE '%QA-E02%' AND ar.entry_date='2026-07-04'`
const result = readonlyQuery(sql, { name: 'c-t8-adjustment-history-readback', config })
const output = { database: result.database, queryName: 'c-t8-adjustment-history-readback', rows: JSON.parse(result.result.trim()) }
writeFileSync(`${config.runDir}/data/t8-adjustment-readback.json`, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)
