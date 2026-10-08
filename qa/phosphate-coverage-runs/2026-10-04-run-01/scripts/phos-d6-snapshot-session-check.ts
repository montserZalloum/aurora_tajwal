import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/sql.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('Session inspection refuses a non-Phosphate QA database.')
const result = readonlyQuery(
  `SELECT pid, application_name, state, client_addr::text AS client_addr, client_port,
          to_char(backend_start, 'YYYY-MM-DD HH24:MI:SS') AS backend_start,
          to_char(state_change, 'YYYY-MM-DD HH24:MI:SS') AS state_change,
          xact_start IS NOT NULL AS transaction_open
   FROM pg_stat_activity
   WHERE datname = current_database() AND application_name IN ('qa-api-3500', 'tajwal_app')
   ORDER BY pid`,
  { config, name: 'd6-api-snapshot-sessions' },
)
process.stdout.write(`${JSON.stringify({ database: result.database, result: result.result, evidence: result.path })}\n`)
