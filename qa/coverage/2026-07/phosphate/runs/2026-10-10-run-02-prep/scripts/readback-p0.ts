import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig } from '../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../tools/e2e/sql.js'

const config = loadConfig()
if (!config.expectedDb || !['tajwal_qa_phos_run02','tajwal_qa_phos_run02_proof'].includes(config.expectedDb)) throw new Error('p0 readback requires an allowlisted Run-02 target database.')
const query = (sql: string, name: string) => readonlyQuery(sql, { name, config }).result.trim()
const migrationHead = Number(query('SELECT max(version)::text FROM schema_migration', 'p0-migration-head'))
const tableNames = ['legal_entity','role','permission','role_permission','user_account','tag','reason_code','rule_template','rule_set','site_profile','data_scope','client','person']
const rowCounts: Record<string, number> = {}
for (const table of tableNames) rowCounts[table] = Number(query(`SELECT count(*)::text FROM ${table}`, `p0-count-${table}`))
if (migrationHead !== 1191) throw new Error(`p0 readback migration head ${migrationHead} is not 1191.`)
for (const table of ['legal_entity','role','permission','role_permission','user_account','rule_template','rule_set','site_profile']) {
  if (rowCounts[table]! <= 0) throw new Error(`p0 readback is missing seeded rows in ${table}.`)
}
if (rowCounts.data_scope !== 0 || rowCounts.client !== 0 || rowCounts.person !== 0) throw new Error('p0 readback found business data or scopes before Run-02 setup.')
const file = path.join(config.worktree, 'qa/coverage/2026-07/phosphate/runs/2026-10-10-run-02-prep/data', `p0-readback-${config.expectedDb}.json`)
mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
writeFileSync(file, `${JSON.stringify({ database: config.expectedDb, migrationHead, rowCounts }, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`P0 READBACK PASS database=${config.expectedDb} migration=${migrationHead}\n`)
