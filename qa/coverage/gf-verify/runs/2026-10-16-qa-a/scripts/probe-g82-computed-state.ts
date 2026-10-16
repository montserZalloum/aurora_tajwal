import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfva_g82_comp05') throw new HarnessError('CONFIGURATION', 'G-82 computed-snapshot probe requires its guarded clone.')
const raw = readonlyQuery(`
SELECT json_build_object(
  'database',current_database(),
  'periods',(SELECT COALESCE(json_agg(json_build_object('month',ap.year_month::text,'status',ap.status,'department',d.name_ar)
    ORDER BY ap.year_month),'[]'::json) FROM accounting_period ap JOIN department d ON d.id=ap.department_id WHERE ap.year_month='2026-05'),
  'runs',(SELECT COALESCE(json_agg(json_build_object('kind',pr.version_kind,'status',pr.status,'sequence',pr.sequence)
    ORDER BY pr.sequence),'[]'::json) FROM payroll_run pr JOIN accounting_period ap ON ap.id=pr.accounting_period_id WHERE ap.year_month='2026-05'),
  'targetSettlementCount',(SELECT count(*)::int FROM settlement s JOIN person p ON p.id=s.person_id
    WHERE p.master_job_number='90015' AND s.period_ref::text LIKE '2026-05%')
)::text
`, { name: 'g82-computed-snapshot-state', config })
const readback = JSON.parse(raw.result.trim()) as Record<string, unknown>
const evidence = { gap: 'G-82 closed or settled refusal preflight', database: config.expectedDb, readback,
  note: 'Read-only probe of the allowlisted computed snapshot clone; it did not create a payment run or settlement.',
  sqlEvidence: path.relative(config.runDir, raw.path).split(path.sep).join('/') }
const destination = path.join(config.runDir, 'data/g82-computed-snapshot-readiness.json')
mkdirSync(path.dirname(destination), { recursive: true, mode: 0o700 })
writeFileSync(destination, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: evidence.database, readback })}\n`)
