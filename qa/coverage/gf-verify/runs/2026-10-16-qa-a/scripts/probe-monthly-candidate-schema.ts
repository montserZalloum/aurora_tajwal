import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig, assertGuardedDatabase } from '../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (!config.expectedDb?.startsWith('tajwal_qa_gfva_')) throw new HarnessError('CONFIGURATION', 'Schema discovery requires a guarded GF QA clone.')
const query = readonlyQuery(`
  SELECT table_name, string_agg(column_name, ',' ORDER BY ordinal_position) AS columns
    FROM information_schema.columns
   WHERE table_schema='public' AND (table_name ILIKE '%contract%' OR table_name ILIKE '%settlement%' OR table_name ILIKE 'approval_%'
      OR table_name IN ('site','department','job_title','client','payslip','payslip_line','payroll_run','payroll_run_approval_basis'))
   GROUP BY table_name ORDER BY table_name
`, { name: 'monthly-candidate-contract-schema', config })
const output = { database: config.expectedDb, schema: query.result.trim().split(/\r?\n/).filter(Boolean) }
const destination = path.join(config.runDir, 'data', 'monthly-candidate-schema.json')
writeFileSync(destination, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: output.database, tables: output.schema.length, schema: output.schema })}\n`)
