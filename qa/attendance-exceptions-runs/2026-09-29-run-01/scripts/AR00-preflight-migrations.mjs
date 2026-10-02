import fs from 'node:fs'
import path from 'node:path'
import { loadConfig, assertGuardedDatabase, readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1/tools/e2e/dist/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01'
const worktree = '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1'
const priorWorktree = '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r02-retest2'
const config = loadConfig()
assertGuardedDatabase(config)

const sql = 'SELECT version, name FROM schema_migration ORDER BY version'
fs.writeFileSync(`${runDir}/scripts/AR00-migrations-verify.sql`, `${sql};\n`, { encoding: 'utf8', mode: 0o600 })
const result = readonlyQuery(sql, { name: 'AR00 migration list', config })
const databaseRows = result.result.split(/\r?\n/).filter(Boolean).map((line) => line.split('\t'))
fs.writeFileSync(`${runDir}/data/AR00-migrations-database-list.txt`, `${databaseRows.map((row) => row.join('|')).join('\n')}\n`, { encoding: 'utf8', mode: 0o600 })
fs.unlinkSync(result.path)

function migrationFiles(directory) {
  return fs.readdirSync(directory).filter((name) => /^\d{4}_.+\.sql$/.test(name)).sort().map((name) => [name.slice(0, 4), name.slice(0, -4)])
}
const currentFiles = migrationFiles(path.join(worktree, 'api/db/migrations'))
const priorPath = path.join(priorWorktree, 'api/db/migrations')
const priorFiles = fs.existsSync(priorPath) ? migrationFiles(priorPath) : null
const key = (row) => row.join('|')
const expected = new Set(currentFiles.map(key))
const applied = new Set(databaseRows.map(key))
const missingInDb = [...expected].filter((value) => !applied.has(value))
const dbOnly = [...applied].filter((value) => !expected.has(value))
const priorEvidencePath = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-27-run-02/data/D600-migrations-after.txt'
const priorRows = priorFiles ?? fs.readFileSync(priorEvidencePath, 'utf8').split(/\r?\n/).filter(Boolean).map((line) => line.split('|'))
const priorSet = new Set(priorRows.map(key))
const priorDiff = [
  ...priorRows.filter((value) => !expected.has(key(value))).map(key).map((value) => `build-450a4504-only:${value}`),
  ...currentFiles.filter((value) => !priorSet.has(key(value))).map(key).map((value) => `build-e4e84ab0-only:${value}`),
]
const same = missingInDb.length === 0 && dbOnly.length === 0 && priorDiff.length === 0
const latest = databaseRows.at(-1)?.join('|') ?? 'none'
const lines = [
  'source_database=tajwal_qa_e2e_r02_retest2',
  'target_database=tajwal_qa_amend_rt01',
  'product_build=e4e84ab0f93a8a1bf36bf3579e887e08615e8a16',
  `current_migration_files=${currentFiles.length}`,
  `database_migration_rows=${databaseRows.length}`,
  `latest=${latest}`,
  `missing_in_database=${missingInDb.length ? missingInDb.join(',') : 'none'}`,
  `database_rows_without_current_file=${dbOnly.length ? dbOnly.join(',') : 'none'}`,
  `prior_450a4504_migration_source=${priorFiles === null ? 'D600 applied-list evidence' : 'wt-r02-retest2 migration folder'}`,
  `build_450a4504_vs_e4e84ab0_migration_list=${priorDiff.length ? priorDiff.join(',') : 'identical'}`,
  `verdict=${same ? 'PASS' : 'FAIL'}`,
]
const output = `${lines.join('\n')}\n`
fs.writeFileSync(`${runDir}/data/AR00-migrations-compare.txt`, output, { encoding: 'utf8', mode: 0o600 })
process.stdout.write(output)
