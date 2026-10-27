// Exact-name clone only; no business records are inserted or deleted by SQL.
import { createRequire } from 'node:module'
const { Client } = createRequire(new URL('../../../../../api/package.json', import.meta.url))('pg')
const source = 'tajwal_qa_walk_cases_base'
const target = 'tajwal_qa_walk_features_shifts_base'
for (const name of [source, target]) if (!/^tajwal_qa_walk_[a-z0-9_]+$/.test(name) || name.length > 63) throw new Error('Unsafe walk database')
if (!process.env.DATABASE_URL) throw new Error('Worktree DATABASE_URL is required')
const url = new URL(process.env.DATABASE_URL)
async function inspect(name) {
  url.pathname = `/${name}`
  const db = new Client({ connectionString: url.href })
  await db.connect()
  try {
    if ((await db.query('SELECT current_database() AS name')).rows[0].name !== name) throw new Error('Wrong database')
    const counts = {}
    for (const table of ['client', 'site', 'department', 'shift_type', 'cycle_definition', 'roster_pattern', 'person']) {
      counts[table] = Number((await db.query(`SELECT count(*) FROM ${table}`)).rows[0].count)
    }
    if (Object.values(counts).some(Boolean)) throw new Error(`SETUP BLOCKED: ${name} is not clean: ${JSON.stringify(counts)}; no SQL cleanup is permitted`)
    return counts
  } finally { await db.end() }
}
const sourceCounts = await inspect(source)
url.pathname = '/postgres'
const admin = new Client({ connectionString: url.href })
await admin.connect()
let created = false
try {
  if (process.argv.includes('--rebuild')) await admin.query(`DROP DATABASE IF EXISTS "${target}"`)
  if (!(await admin.query('SELECT 1 FROM pg_database WHERE datname=$1', [target])).rowCount) {
    await admin.query(`CREATE DATABASE "${target}" TEMPLATE "${source}"`)
    created = true
  }
} finally { await admin.end() }
console.log(JSON.stringify({ source, target, created, sourceCounts, targetCounts: await inspect(target) }, null, 2))
