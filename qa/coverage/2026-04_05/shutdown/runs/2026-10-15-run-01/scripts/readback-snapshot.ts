import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
if (!['tajwal_qa_shut0405_202605_snap_p0', 'tajwal_qa_shut0405_202605_snap_smoke_actions', 'tajwal_qa_shut0405_202605_snap_smoke_p9'].includes(config.expectedDb ?? '')) {
  throw new Error('SHUT0405 April–May 2026 snapshot readback requires an allowlisted p0 snapshot or its disposable clone.')
}
const query = (sql: string, name: string) => readonlyQuery(sql, { name, config }).result.trim()
const database = query('SELECT current_database()', `shut0405-may-2026-snapshot-database-${config.expectedDb}`)
const migrationHead = Number(query('SELECT max(version)::text FROM schema_migration', `shut0405-may-2026-snapshot-migration-${config.expectedDb}`))
const tables = ['client', 'site', 'department', 'person', 'employment_contract', 'punch_event', 'review_queue_item']
const counts: Record<string, number> = {}
for (const table of tables) counts[table] = Number(query(`SELECT count(*)::text FROM ${table}`, `shut0405-may-2026-snapshot-${table}-${config.expectedDb}`))
const seeds = JSON.parse(query(`SELECT json_build_object('users', (SELECT count(*) FROM user_account), 'roles', (SELECT count(*) FROM role), 'profiles', (SELECT count(*) FROM site_profile))`, `shut0405-may-2026-snapshot-p0-seeds-${config.expectedDb}`)) as { users: number; roles: number; profiles: number }
if (database !== config.expectedDb || migrationHead <= 0 || seeds.users <= 0 || seeds.roles <= 0 || seeds.profiles <= 0) {
  throw new Error(`SHUT0405 April–May 2026 snapshot identity or p0 seed readback failed: ${JSON.stringify({ database, migrationHead, counts, seeds })}`)
}
if (counts.client !== 0 || counts.site !== 0 || counts.department !== 0 || counts.person !== 0 || counts.employment_contract !== 0 || counts.punch_event !== 0 || counts.review_queue_item !== 0) {
  throw new Error(`SHUT0405 April–May 2026 p0 snapshot contains business data: ${JSON.stringify(counts)}`)
}
const output = path.join(config.runDir, 'snapshots', `${config.expectedDb}.readback.json`)
mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
writeFileSync(output, `${JSON.stringify({ database, stage: 'p0', migrationHead, seeds, counts }, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`SHUT0405 P0 SNAPSHOT READBACK PASS database=${database} migration=${migrationHead}\n`)
