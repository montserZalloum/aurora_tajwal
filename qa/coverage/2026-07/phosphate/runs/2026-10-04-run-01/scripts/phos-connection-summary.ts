import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/sql.js'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('Connection readback refuses non-Phosphate QA DB.')
const result = readonlyQuery(`SELECT json_agg(json_build_object('user',usename,'application',application_name,'state',COALESCE(state,'unknown'),'clientAddress',COALESCE(client_addr::text,'local'),'clientPort',client_port,'ageSeconds',floor(extract(epoch FROM clock_timestamp()-backend_start)),'stateAgeSeconds',floor(extract(epoch FROM clock_timestamp()-state_change)),'query',left(query,80)) ORDER BY client_port)::text FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid()`, { name: 'phos-connection-summary', config }).result.trim()
process.stdout.write(`${result}\n`)
