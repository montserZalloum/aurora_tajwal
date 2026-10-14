import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_cemo05_202605') throw new Error('p0 readback requires the Cementra Other May 2026 working database.')
const query = (sql: string, name: string) => readonlyQuery(sql, { name, config }).result.trim()
const database = query('SELECT current_database()', 'cementra-may-2026-p0-current-database')
const migrationHead = Number(query('SELECT max(version)::text FROM schema_migration', 'cementra-may-2026-p0-migration-head'))
const tableNames = ['legal_entity','role','permission','role_permission','user_account','tag','reason_code','rule_template','rule_set','site_profile','data_scope','client','person']
const rowCounts: Record<string, number> = {}
for (const table of tableNames) rowCounts[table] = Number(query(`SELECT count(*)::text FROM ${table}`, `cementra-may-2026-p0-count-${table}`))
if (database !== config.expectedDb || migrationHead <= 0) throw new Error('p0 database identity or migration readback failed.')
for (const table of ['legal_entity','role','permission','role_permission','user_account','rule_template','rule_set','site_profile']) {
  if (rowCounts[table]! <= 0) throw new Error(`p0 readback is missing seeded rows in ${table}.`)
}
if (rowCounts.data_scope !== 0 || rowCounts.client !== 0 || rowCounts.person !== 0) throw new Error('p0 readback found business data or grants before UI setup.')
const output = path.join(config.runDir, 'data', `stage0-p0-readback-${config.expectedDb}.json`)
mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
writeFileSync(output, `${JSON.stringify({ database, migrationHead, rowCounts }, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`CEMO05 P0 READBACK PASS database=${database} migration=${migrationHead}\n`)
