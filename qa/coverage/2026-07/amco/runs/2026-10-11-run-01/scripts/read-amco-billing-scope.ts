import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_amco_202607') throw new Error('AMCO billing scope readback requires the guarded working DB.')
const read = (name: string, sql: string) => {
  try {
    const raw = readonlyQuery(sql, { name, config }).result.trim()
    return JSON.parse(raw)
  } catch (error) {
    return { read_error: error instanceof Error ? error.message : String(error) }
  }
}
const result = {
  database: config.expectedDb,
  contract: read('amco-billing-scope-contract', `SELECT to_jsonb(cc)::text FROM commercial_contract cc WHERE cc.code='AMCO-2026-07'`),
  work_packages: read('amco-billing-scope-work-packages', `SELECT COALESCE(json_agg(to_jsonb(wp) ORDER BY wp.id), '[]'::json)::text FROM work_package wp WHERE wp.commercial_contract_id=(SELECT id FROM commercial_contract WHERE code='AMCO-2026-07')`),
  contract_linkage: read('amco-billing-scope-contract-linkage', `
    SELECT COALESCE(json_agg(json_build_object('work_package_id', work_package_id, 'commercial_contract_code', commercial_contract_code, 'count', n) ORDER BY work_package_id), '[]'::json)::text
      FROM (
        SELECT ec.work_package_id, cc.code AS commercial_contract_code, count(*)::int AS n
          FROM employment_contract ec
          JOIN department d ON d.id=ec.department_id AND d.code IN ('AMCO-D-EXP','AMCO-D-HK','AMCO-D-SV')
          LEFT JOIN work_package wp ON wp.id=ec.work_package_id
          LEFT JOIN commercial_contract cc ON cc.id=wp.commercial_contract_id
         GROUP BY ec.work_package_id, cc.code
      ) q
  `),
  attendance_linkage: read('amco-billing-scope-attendance-linkage', `
    SELECT json_build_object(
      'records', count(*)::int,
      'with_work_package', (count(*) FILTER (WHERE COALESCE(ar.work_package_id, ec.work_package_id) IS NOT NULL))::int,
      'with_amco_work_package', (count(*) FILTER (WHERE wp.commercial_contract_id=(SELECT id FROM commercial_contract WHERE code='AMCO-2026-07')))::int,
      'day_classified', (count(*) FILTER (WHERE dc.attendance_record_id IS NOT NULL))::int
    )::text
    FROM attendance_record ar
    JOIN employment_contract ec ON ec.id=ar.employment_contract_id
    LEFT JOIN work_package wp ON wp.id=COALESCE(ar.work_package_id, ec.work_package_id)
    LEFT JOIN day_classification dc ON dc.attendance_record_id=ar.id
    WHERE ar.site_id=(SELECT id FROM site WHERE code='AMCO-HK-SITE')
      AND ar.entry_date >= DATE '2026-07-01' AND ar.entry_date < DATE '2026-08-01'
      AND NOT ar.voided_by_reattribution
  `),
  candidates: read('amco-billing-scope-candidate-records', `
    SELECT count(*)::text FROM attendance_record ar
     JOIN employment_contract ec ON ec.id=ar.employment_contract_id
     JOIN work_package wp ON wp.id=COALESCE(ar.work_package_id, ec.work_package_id)
     JOIN commercial_contract cc ON cc.id=wp.commercial_contract_id
    WHERE cc.code='AMCO-2026-07' AND ar.entry_date >= DATE '2026-07-01' AND ar.entry_date < DATE '2026-08-01'
      AND NOT ar.voided_by_reattribution AND cc.valid_from<=ar.entry_date AND (cc.valid_to IS NULL OR ar.entry_date<cc.valid_to)
  `),
}
const outputPath = path.join(config.runDir, 'data', 'billing-scope-sql-readback.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
