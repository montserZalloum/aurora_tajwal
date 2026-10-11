import { mkdirSync, writeFileSync } from 'node:fs'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/sql.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('Readback refuses a non-Phosphate QA database.')
const sql = `SELECT json_agg(json_build_object(
  'sourceFileName', source_file_name,
  'status', status,
  'rowCount', row_count,
  'insertedCount', inserted_count,
  'quarantinedCount', quarantined_count
) ORDER BY source_file_name)
FROM import_batch
WHERE source_file_name IN ('PHOS-JUL26-KARAJ-COHORT.xlsx', 'PHOS-JUL26-RESTAURANT-COHORT.xlsx')`
const result = readonlyQuery(sql, { name: 'phos-import-batch-safe-readback', config }).result.trim()
const batches = JSON.parse(result || 'null') as Array<Record<string, unknown>> | null
if (!batches || batches.length !== 2) throw new Error('Expected two Phosphate cohort import batches.')
mkdirSync(`${runDir}/data`, { recursive: true })
writeFileSync(`${runDir}/data/attendance-import.json`, `${JSON.stringify({
  source: 'Transaction_July_2026.xlsx; selected cohort rows only; employee headings and badge labels pseudonymized',
  batches: batches.map(({ sourceFileName, status, rowCount, insertedCount, quarantinedCount }) => ({ sourceFileName, deviceRole: sourceFileName?.toString().includes('KARAJ') ? 'Karaj' : 'Restaurant', status, rowCount, insertedCount, quarantinedCount })),
  sourcePunchRows: 348,
  mappedAndRefusedGroups: 10,
  badgeMappingEvidence: 'data/badge-mappings.json',
}, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(JSON.stringify({ batches: batches.length, statuses: batches.map(({ status, rowCount, insertedCount, quarantinedCount }) => ({ status, rowCount, insertedCount, quarantinedCount })) }) + '\n')
