import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607_r2' || config.apiPort !== 3560 || config.appPort !== 4733) {
  throw new Error('AMCO r2 P-2 preflight requires the guarded redo DB and 3560/4733 stack.')
}

const result = JSON.parse(readonlyQuery(`
  SELECT json_build_object(
    'database', current_database(),
    'departments', (
      SELECT COALESCE(json_agg(json_build_object('id', d.id, 'code', d.code, 'name', d.name_ar) ORDER BY d.code), '[]'::json)
        FROM department d WHERE d.code IN ('AMCO-D-EXP','AMCO-D-HK','AMCO-D-SV')
    ),
    'periods', (
      SELECT COALESCE(json_agg(json_build_object('id', ap.id, 'department_code', d.code, 'year_month', trim(ap.year_month::text)) ORDER BY d.code), '[]'::json)
        FROM accounting_period ap JOIN department d ON d.id=ap.department_id
       WHERE d.code IN ('AMCO-D-EXP','AMCO-D-HK','AMCO-D-SV') AND trim(ap.year_month::text)='2026-07'
    ),
    'payroll_runs', (
      SELECT COALESCE(json_agg(json_build_object('id', pr.id, 'department_code', d.code, 'status', pr.status, 'version_kind', pr.version_kind, 'sequence', pr.sequence) ORDER BY d.code, pr.sequence), '[]'::json)
        FROM payroll_run pr JOIN accounting_period ap ON ap.id=pr.accounting_period_id JOIN department d ON d.id=ap.department_id
       WHERE d.code IN ('AMCO-D-EXP','AMCO-D-HK','AMCO-D-SV') AND trim(ap.year_month::text)='2026-07'
    )
  )::text
`, { name: 'amco-r2-p2-preflight', config }).result.trim()) as Record<string, unknown>

const outputPath = path.join(config.runDir, 'data', 'p2-preflight-r2.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
