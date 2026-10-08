// Build under test: b3abd7b17180082ec1988a64c944ee012d85e735
// Read-only schema inspection to unblock the E-4 read-back.
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/sql.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/config.js'

const buildCommit = 'b3abd7b17180082ec1988a64c944ee012d85e735'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_pfr_a') throw new Error('S3 inspection requires guarded DB A.')
const result = readonlyQuery(
  `SELECT json_build_object('buildCommit','${buildCommit}','tables',(SELECT json_agg(json_build_object('table',table_name,'columns',columns) ORDER BY table_name) FROM (SELECT table_name,json_agg(column_name ORDER BY ordinal_position) columns FROM information_schema.columns WHERE table_schema='public' AND table_name IN ('unresolved_badge_sighting','punch_event','punch_pair') GROUP BY table_name) x))`,
  { name: 's3-e4-schema-inspect', config },
)
process.stdout.write(`${result.result}\n`)
