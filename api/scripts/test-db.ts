import { execFileSync } from 'node:child_process'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { loadEnv } from '../src/platform/env.js'
import { dbConfig, type DbConfig } from '../src/platform/db/config.js'
import { migrate } from '../src/platform/db/migrate.js'

const PROJECT_ROOT = fileURLToPath(new URL('../../', import.meta.url))
const MIGRATIONS = join(PROJECT_ROOT, 'api/db/migrations')
const TEMPLATE_DATABASE = 'tajwal_test_tpl_head'
const TEST_DATABASE_NAME = /^tajwal_test_[a-z0-9_]+$/
const WORKER_DATABASE_SUFFIX = /_w\d+$/
const WORKER_DATABASE_NAME = /^(tajwal_test(?:_[a-z0-9_]+)?)_w\d+$/
const PROTECTED_DATABASES = new Set([
  'tajwal_test',
  'tajwal_dev',
  'tajwal_test_tpl_head',
])

type PruneRow = {
  name: string
  size: string
  stats_reset: Date | null
  last_activity: Date | null
  active_connections: number
  connections: number
}

function testConfig(): DbConfig {
  loadEnv()
  return dbConfig({ ...process.env, NODE_ENV: 'test' })
}

function databaseUrl(baseUrl: string, name: string): string {
  const url = new URL(baseUrl)
  url.pathname = `/${name}`
  return url.toString()
}

function maintenanceClient(baseUrl: string): pg.Client {
  return new pg.Client({ connectionString: databaseUrl(baseUrl, 'postgres') })
}

function quoteIdentifier(name: string): string {
  return `"${name.replaceAll('"', '""')}"`
}

async function withMaintenanceClient<T>(
  baseUrl: string,
  callback: (client: pg.Client) => Promise<T>,
): Promise<T> {
  const client = maintenanceClient(baseUrl)
  await client.connect()
  try {
    return await callback(client)
  } finally {
    await client.end()
  }
}

async function migrateTestDatabase(config: DbConfig, name: string): Promise<number> {
  const result = await migrate({
    ownerUrl: databaseUrl(config.ownerUrl, name),
    appRole: config.appRole,
    appPassword: config.appPassword,
    dir: MIGRATIONS,
  })
  return result.applied.length
}

async function ensureNoConnections(client: pg.Client, name: string): Promise<void> {
  const { rows } = await client.query<{ count: string }>(
    `SELECT count(*)::text AS count
       FROM pg_stat_activity
      WHERE datname = $1
        AND pid <> pg_backend_pid()`,
    [name],
  )
  if (Number(rows[0]?.count ?? 0) > 0) {
    throw new Error(`cannot replace ${name}: it has open connections`)
  }
}

async function createTemplate(config: DbConfig): Promise<void> {
  await withMaintenanceClient(config.ownerUrl, async (admin) => {
    await ensureNoConnections(admin, TEMPLATE_DATABASE)
    await admin.query(`DROP DATABASE IF EXISTS ${quoteIdentifier(TEMPLATE_DATABASE)}`)
    await admin.query(
      `CREATE DATABASE ${quoteIdentifier(TEMPLATE_DATABASE)} TEMPLATE template0`,
    )
  })

  try {
    const applied = await migrateTestDatabase(config, TEMPLATE_DATABASE)
    console.log(
      `Migrated ${TEMPLATE_DATABASE}: ${applied} new migrations applied; database is at head.`,
    )
  } catch (error) {
    await withMaintenanceClient(config.ownerUrl, async (admin) => {
      await admin.query(`DROP DATABASE IF EXISTS ${quoteIdentifier(TEMPLATE_DATABASE)}`)
    }).catch(() => {})
    throw error
  }
}

function assertCloneName(name: string | undefined): asserts name is string {
  if (!name || !TEST_DATABASE_NAME.test(name)) {
    throw new Error('database name must match ^tajwal_test_[a-z0-9_]+$')
  }
  if (WORKER_DATABASE_SUFFIX.test(name)) {
    throw new Error('worker database names ending in _w<N> are owned by Vitest global setup')
  }
}

async function cloneTestDatabase(config: DbConfig, name: string | undefined): Promise<void> {
  assertCloneName(name)
  await withMaintenanceClient(config.ownerUrl, async (admin) => {
    const template = await admin.query<{ exists: boolean }>(
      'SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = $1) AS exists',
      [TEMPLATE_DATABASE],
    )
    if (!template.rows[0]?.exists) {
      throw new Error(`missing ${TEMPLATE_DATABASE}; run db:test-template first`)
    }
    await ensureNoConnections(admin, TEMPLATE_DATABASE)
    const target = await admin.query<{ exists: boolean }>(
      'SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = $1) AS exists',
      [name],
    )
    if (target.rows[0]?.exists) throw new Error(`database already exists: ${name}`)
    await admin.query(
      `CREATE DATABASE ${quoteIdentifier(name)} TEMPLATE ${quoteIdentifier(TEMPLATE_DATABASE)}`,
    )
  })
  console.log(`Created database: ${name}`)
  console.log(
    `Export TEST_DATABASE_URL by replacing only the database name in your existing TEST_DATABASE_URL with ${name}.`,
  )
}

function worktrees(): { branch: string; path: string }[] {
  try {
    const output = execFileSync('git', ['worktree', 'list', '--porcelain'], {
      cwd: PROJECT_ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    const result: { branch: string; path: string }[] = []
    for (const block of output.trim().split(/\n\n/)) {
      const path = block.match(/^worktree (.+)$/m)?.[1]
      if (!path) continue
      const branch = block.match(/^branch refs\/heads\/(.+)$/m)?.[1] ?? '(detached)'
      result.push({ branch, path })
    }
    return result
  } catch {
    return []
  }
}

function normalizeName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
}

function worktreeMatches(name: string, knownWorktrees: ReturnType<typeof worktrees>): string[] {
  const suffix = normalizeName(name.replace(/^tajwal_test_/, ''))
  return knownWorktrees
    .filter(({ branch, path }) => {
      const aliases = [branch.split('/').at(-1) ?? branch, basename(path)]
        .map(normalizeName)
        .map((alias) => alias.replace(/^(?:issues|wt|worktree)_/, ''))
      return aliases.some(
        (alias) =>
          suffix === alias || suffix.endsWith(`_${alias}`) || alias.endsWith(`_${suffix}`),
      )
    })
    .map(({ branch, path }) => `${branch} (${basename(path)})`)
}

function laterDate(...dates: (Date | null)[]): Date | null {
  return dates
    .filter((date): date is Date => date instanceof Date)
    .toSorted((left, right) => right.getTime() - left.getTime())[0] ?? null
}

function olderThan(row: PruneRow, days: number, now: number): boolean {
  // PostgreSQL keeps stats_reset and live-session timestamps, but not a last-connection history.
  const signal = laterDate(row.last_activity, row.stats_reset)
  return signal !== null && signal.getTime() < now - days * 24 * 60 * 60 * 1000
}

function protectedReason(name: string): string | undefined {
  const base = workerBaseName(name)
  const protectedName = base ?? name
  if (PROTECTED_DATABASES.has(protectedName)) return 'protected database'
  if (protectedName.startsWith('tajwal_qa_')) return 'QA database'
  return undefined
}

function workerBaseName(name: string): string | undefined {
  return name.match(WORKER_DATABASE_NAME)?.[1]
}

function assertPruneName(name: string): void {
  if (!TEST_DATABASE_NAME.test(name)) {
    throw new Error('database name must match ^tajwal_test_[a-z0-9_]+$')
  }
}

function parsePruneArgs(args: string[]): {
  apply: boolean
  names: string[]
  olderThanDays?: number
  orphans: boolean
} {
  let apply = false
  let olderThanDays: number | undefined
  let orphans = false
  const names: string[] = []
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!
    if (arg === '--apply') {
      apply = true
    } else if (arg === '--orphans') {
      orphans = true
    } else if (arg === '--older-than') {
      const value = args[index + 1]
      if (!value || !/^\d+$/.test(value) || Number(value) < 1) {
        throw new Error('--older-than requires a positive number of days')
      }
      olderThanDays = Number(value)
      index += 1
    } else if (arg.startsWith('--')) {
      throw new Error(`unknown prune option: ${arg}`)
    } else {
      names.push(arg)
    }
  }
  const selectors =
    Number(names.length > 0) + Number(olderThanDays !== undefined) + Number(orphans)
  if (selectors > 1) {
    throw new Error('choose one selector: explicit database names, --older-than, or --orphans')
  }
  if (apply && selectors === 0) {
    throw new Error('--apply requires explicit database names, --older-than <days>, or --orphans')
  }
  for (const name of names) assertPruneName(name)
  return { apply, names, olderThanDays, orphans }
}

async function pruneTestDatabases(config: DbConfig, args: string[]): Promise<void> {
  const options = parsePruneArgs(args)
  const rows = await withMaintenanceClient(config.ownerUrl, async (admin) => {
    const result = await admin.query<PruneRow>(`
      SELECT d.datname AS name,
             pg_size_pretty(pg_database_size(d.oid)) AS size,
             s.stats_reset,
             activity.last_activity,
             COALESCE(activity.active_connections, 0)::int AS active_connections,
             COALESCE(activity.connections, 0)::int AS connections
        FROM pg_database d
        LEFT JOIN pg_stat_database s ON s.datid = d.oid
        LEFT JOIN LATERAL (
          SELECT max(GREATEST(
                   COALESCE(query_start, '-infinity'::timestamptz),
                   COALESCE(state_change, '-infinity'::timestamptz),
                   backend_start
                 )) AS last_activity,
                 count(*) FILTER (WHERE state = 'active') AS active_connections,
                 count(*) AS connections
            FROM pg_stat_activity
           WHERE datname = d.datname
        ) activity ON true
       WHERE d.datname ~ '^tajwal_test_'
          OR d.datname IN ('tajwal_test', 'tajwal_dev')
          OR d.datname ~ '^tajwal_qa_'
       ORDER BY d.datname
    `)
    return result.rows
  })

  const requested = new Set(options.names)
  for (const name of requested) {
    if (!rows.some((row) => row.name === name)) throw new Error(`database not found: ${name}`)
  }

  const rowsByName = new Map(rows.map((row) => [row.name, row]))
  const knownWorktrees = worktrees()
  const now = Date.now()
  const selected = (row: PruneRow): boolean => {
    const baseName = workerBaseName(row.name)
    if (options.names.length) {
      return requested.has(row.name) || (baseName !== undefined && requested.has(baseName))
    }
    if (options.olderThanDays !== undefined) {
      return (
        olderThan(row, options.olderThanDays, now) ||
        (baseName !== undefined &&
          rowsByName.has(baseName) &&
          olderThan(rowsByName.get(baseName)!, options.olderThanDays, now))
      )
    }
    if (options.orphans) return baseName !== undefined && !rowsByName.has(baseName)
    return false
  }

  const actions = new Map<string, string>()
  for (const row of rows) {
    const protectedBy = protectedReason(row.name)
    if (protectedBy) {
      actions.set(row.name, `protected: ${protectedBy}`)
    } else if (!options.names.length && options.olderThanDays === undefined && !options.orphans) {
      actions.set(row.name, 'listed; no selector')
    } else if (!selected(row)) {
      actions.set(row.name, 'not selected')
    } else if (row.connections > 0 || row.active_connections > 0) {
      actions.set(row.name, `skip: ${row.connections} open connection(s)`)
    } else if (options.apply) {
      actions.set(row.name, 'dropped')
    } else {
      actions.set(row.name, 'would drop')
    }
  }

  if (options.apply) {
    await withMaintenanceClient(config.ownerUrl, async (admin) => {
      for (const row of rows) {
        if (actions.get(row.name) === 'dropped') {
          await admin.query(`DROP DATABASE ${quoteIdentifier(row.name)}`)
        }
      }
    })
  }

  const header = [
    'database',
    'size',
    'last activity seen',
    'stats_reset',
    'active connections',
    'worktree/branch match',
    'action',
  ]
  console.log(header.join(' | '))
  const printRow = (row: PruneRow, displayName = row.name): void => {
    const baseName = workerBaseName(row.name)
    const matches = worktreeMatches(baseName ?? row.name, knownWorktrees)
    console.log(
      [
        displayName,
        row.size,
        row.last_activity?.toISOString() ?? '—',
        row.stats_reset?.toISOString() ?? '—',
        String(row.active_connections),
        matches.join(', ') || 'none',
        actions.get(row.name) ?? 'listed',
      ].join(' | '),
    )
  }
  const workerRows = rows.filter((row) => workerBaseName(row.name) !== undefined)
  for (const row of rows.filter((candidate) => workerBaseName(candidate.name) === undefined)) {
    printRow(row)
    for (const worker of workerRows.filter(
      (candidate) => workerBaseName(candidate.name) === row.name,
    )) {
      printRow(worker, `  └─ ${worker.name}`)
    }
  }

  const orphanGroups = new Map<string, PruneRow[]>()
  for (const row of workerRows) {
    const baseName = workerBaseName(row.name)!
    if (rowsByName.has(baseName)) continue
    const group = orphanGroups.get(baseName) ?? []
    group.push(row)
    orphanGroups.set(baseName, group)
  }
  for (const [baseName, workers] of orphanGroups) {
    console.log([`missing base: ${baseName}`, '—', '—', '—', '—', '—', '—'].join(' | '))
    for (const worker of workers) printRow(worker, `  └─ ${worker.name}`)
  }
  if (options.apply) {
    console.log('Prune apply complete.')
  } else {
    console.log('Dry run: no databases dropped.')
  }
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2)
  const config = testConfig()
  if (command === 'template') {
    await createTemplate(config)
  } else if (command === 'clone') {
    await cloneTestDatabase(config, args[0])
  } else if (command === 'prune') {
    await pruneTestDatabases(config, args)
  } else {
    throw new Error(
      'usage: test-db.ts <template|clone <name>|prune [--apply] [names|--older-than days|--orphans]>',
    )
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : 'unknown error'
  console.error(`test database command failed: ${message}`)
  process.exitCode = 1
})
