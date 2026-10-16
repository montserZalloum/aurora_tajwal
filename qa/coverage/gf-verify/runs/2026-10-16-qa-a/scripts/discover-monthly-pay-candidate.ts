import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig, assertGuardedDatabase } from '../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
const mappingByDb: Record<string, string> = {
  tajwal_qa_gfva_maint05_open: 'qa/coverage/2026-05/maint/runs/2026-10-15-run-01/data/registered-people.json',
  tajwal_qa_gfva_jpmc07_jul: 'qa/coverage/2026-07/jpmc-shadeeh/runs/2026-10-12-run-01/data/registered-people.json',
  tajwal_qa_gfva_gas05_may: 'qa/coverage/2026-05/gas/runs/2026-10-14-run-01/data/registered-people.json',
  tajwal_qa_gfva_gold05_may: 'qa/coverage/2026-05/golden/runs/2026-10-14-run-01/data/registered-people.json',
}
const relativeMapping = mappingByDb[config.expectedDb]
if (!relativeMapping) throw new HarnessError('CONFIGURATION', 'No registered alias map is approved for this monthly candidate clone.')
const mappingPath = path.join(config.runDir, '..', '..', '..', '..', '..', relativeMapping)
const people = JSON.parse(readFileSync(mappingPath, 'utf8')) as Array<{ alias: string; jobNumber: string }>
const cases = people.map(person => `WHEN p.master_job_number = '${person.jobNumber.replaceAll("'", "''")}' THEN '${person.alias.replaceAll("'", "''")}'`).join('\n')
const numbers = people.map(person => `'${person.jobNumber.replaceAll("'", "''")}'`).join(',')
const query = readonlyQuery(`
  SELECT json_build_object('database', current_database(), 'contracts', COALESCE(json_agg(json_build_object(
    'alias', alias, 'attendanceType', attendance_type, 'rateKind', pay_rate_kind,
    'rate', pay_rate::text, 'effectiveFrom', effective_from::text, 'effectiveTo', effective_to::text,
    'status', status, 'primary', is_primary
  ) ORDER BY alias, effective_from), '[]'::json))::text
  FROM (
    SELECT CASE ${cases} END AS alias, ec.attendance_type, ec.pay_rate_kind, ec.pay_rate,
           ec.effective_from, ec.effective_to, ec.status, ec.is_primary
      FROM employment_contract ec JOIN person p ON p.id=ec.person_id
     WHERE p.master_job_number IN (${numbers})
  ) rows
`, { name: `g60-${config.expectedDb.slice('tajwal_qa_gfva_'.length)}-contract-candidates`, config })
const data = JSON.parse(query.result.trim()) as { database: string; contracts: Array<Record<string, unknown>> }
const destination = path.join(config.runDir, 'data', `g60-${config.expectedDb.slice('tajwal_qa_gfva_'.length)}-contract-candidates.json`)
writeFileSync(destination, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: data.database, contractCount: data.contracts.length, monthly500: data.contracts.filter(row => row.rateKind === 'monthly' && Number(row.rate) === 500).length, models: [...new Set(data.contracts.map(row => `${row.attendanceType}/${row.rateKind}`))] })}\n`)
