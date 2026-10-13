import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607_r2') throw new Error('AMCO billing-scope readback requires the guarded r2 working DB.')
const stage = process.argv[2] ?? ''
if (!['before-package', 'after-package', 'after-contract-linkage'].includes(stage)) throw new Error('Pass before-package, after-package, or after-contract-linkage.')
const read = (name: string, sql: string) => {
  try {
    return JSON.parse(readonlyQuery(sql, { name, config }).result.trim())
  } catch (error) {
    return { read_error: error instanceof Error ? error.message : String(error) }
  }
}
const contract = read('amco-r2-commercial-contract', `
  SELECT json_build_object('id',id,'code',code,'client_id',client_id,'valid_from',valid_from::text,
    'valid_to',valid_to::text,'price_list_id',price_list_id,'currency',currency)::text
    FROM commercial_contract WHERE code='AMCO-2026-07'
`)
const workPackages = read('amco-r2-work-packages', `
  SELECT COALESCE(json_agg(json_build_object('id',id,'client_id',client_id,'commercial_contract_id',commercial_contract_id,
    'name',name,'po_number',po_number,'valid_from',valid_from::text,'valid_to',valid_to::text,'status',status) ORDER BY created_at,id),'[]'::json)::text
    FROM work_package WHERE client_id=(SELECT id FROM client WHERE code='AMCO')
`)
const contractLinkage = read('amco-r2-contract-work-package-linkage', `
  SELECT COALESCE(json_agg(json_build_object('work_package_id',x.work_package_id,'package_name',wp.name,
    'commercial_contract_id',wp.commercial_contract_id,'contract_count',x.n) ORDER BY wp.name),'[]'::json)::text
    FROM (SELECT ec.work_package_id,count(*)::int AS n FROM employment_contract ec
      JOIN department d ON d.id=ec.department_id AND d.code IN ('AMCO-D-EXP','AMCO-D-HK','AMCO-D-SV')
      GROUP BY ec.work_package_id) x
    LEFT JOIN work_package wp ON wp.id=x.work_package_id
  `)
const attendanceLinkage = read('amco-r2-attendance-work-package-linkage', `
  SELECT json_build_object(
    'records',count(*)::int,
    'with_attendance_package',count(*) FILTER (WHERE ar.work_package_id IS NOT NULL)::int,
    'with_contract_package',count(*) FILTER (WHERE ec.work_package_id IS NOT NULL)::int,
    'with_resolved_package',count(*) FILTER (WHERE COALESCE(ar.work_package_id,ec.work_package_id) IS NOT NULL)::int,
    'with_amco_contract_package',count(*) FILTER (WHERE wp.commercial_contract_id=(SELECT id FROM commercial_contract WHERE code='AMCO-2026-07'))::int,
    'billable',count(*) FILTER (WHERE ar.billable)::int
  )::text
  FROM attendance_record ar JOIN employment_contract ec ON ec.id=ar.employment_contract_id
  LEFT JOIN work_package wp ON wp.id=COALESCE(ar.work_package_id,ec.work_package_id)
  WHERE ar.site_id=(SELECT id FROM site WHERE code='AMCO-HK-SITE')
    AND ar.entry_date>=DATE '2026-07-01' AND ar.entry_date<DATE '2026-08-01' AND NOT ar.voided_by_reattribution
`)
const candidates = read('amco-r2-billing-candidates', `
  SELECT json_build_object('candidates',count(*)::int)::text FROM attendance_record ar
  JOIN employment_contract ec ON ec.id=ar.employment_contract_id
  JOIN work_package wp ON wp.id=COALESCE(ar.work_package_id,ec.work_package_id)
  JOIN commercial_contract cc ON cc.id=wp.commercial_contract_id
  WHERE cc.code='AMCO-2026-07' AND ar.entry_date>=DATE '2026-07-01' AND ar.entry_date<DATE '2026-08-01'
    AND NOT ar.voided_by_reattribution AND cc.valid_from<=ar.entry_date AND (cc.valid_to IS NULL OR ar.entry_date<cc.valid_to)
`)
const output = { database: config.expectedDb, stage, contract, workPackages, contractLinkage, attendanceLinkage, candidates }
const file = path.join(config.runDir, 'data', `billing-scope-r2-${stage}.json`)
mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
writeFileSync(file, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)
