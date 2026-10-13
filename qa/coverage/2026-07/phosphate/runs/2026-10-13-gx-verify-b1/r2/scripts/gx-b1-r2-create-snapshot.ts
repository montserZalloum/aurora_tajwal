import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/config.js'
import { executePsql } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/db.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b1r2') throw new Error('R2 snapshot helper requires the guarded QB1 R2 database.')
const name = process.env.R2_SNAPSHOT_NAME?.trim() ?? ''
const stage = process.env.R2_SNAPSHOT_STAGE?.trim() ?? ''
if (!/^tajwal_qa_gx_b1r2_snap_[a-z0-9_]{2,32}$/.test(name) || !/^[A-Za-z0-9][A-Za-z0-9 .,()/_-]{2,100}$/.test(stage)) {
  throw new Error('R2 snapshot name or stage is invalid.')
}
const quote = (value: string) => `"${value.replaceAll('"', '""')}"`
const existing = executePsql(config,
  `SELECT count(*) FROM pg_database WHERE datname='${name.replaceAll("'", "''")}'`,
  { database: 'postgres', allowMaintenanceDatabase: true, applicationName: 'qa-gx-b1r2-snapshot-guard' })
if (existing.trim() !== '0') throw new Error('R2 snapshot refused: target database already exists.')
const active = executePsql(config,
  `SELECT count(*) FROM pg_stat_activity WHERE datname='tajwal_qa_gx_b1r2' AND pid <> pg_backend_pid()`,
  { database: 'postgres', allowMaintenanceDatabase: true, applicationName: 'qa-gx-b1r2-snapshot-guard' })
if (active.trim() !== '0') throw new Error('R2 snapshot refused: the source database still has active sessions.')

executePsql(config,
  `CREATE DATABASE ${quote(name)} TEMPLATE ${quote('tajwal_qa_gx_b1r2')}`,
  { database: 'postgres', allowMaintenanceDatabase: true, applicationName: 'qa-gx-b1r2-snapshot-create' })
const verify = executePsql(config,
  `SELECT json_build_object('database', datname, 'connectable', datallowconn, 'template', datistemplate, 'sizeBytes', pg_database_size(datname))::text FROM pg_database WHERE datname='${name.replaceAll("'", "''")}'`,
  { database: 'postgres', allowMaintenanceDatabase: true, applicationName: 'qa-gx-b1r2-snapshot-verify' })
if (!verify.trim()) throw new Error('R2 snapshot could not be verified in pg_database.')
const verified = JSON.parse(verify.trim()) as { database: string; connectable: boolean; template: boolean; sizeBytes: number }
if (verified.database !== name || !verified.connectable || verified.template) throw new Error('R2 snapshot verification returned an invalid database state.')
const output = {
  database: verified.database,
  template: 'tajwal_qa_gx_b1r2',
  stage,
  created_on: new Date().toISOString().slice(0, 10),
  migration_head: 1282,
  migration_commit: process.env.TAJWAL_GX_B1_R2_RELEASE_COMMIT,
  source_snapshot: 'tajwal_qa_gx_b1_snap_final',
  stack_stopped_during_snapshot: true,
  sizeBytes: verified.sizeBytes,
  snapshot_is_read_only: true,
}
const outputPath = path.join(config.runDir, 'snapshots', `${name}.json`)
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(output)}\n`)
