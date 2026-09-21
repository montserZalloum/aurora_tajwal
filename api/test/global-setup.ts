import { fileURLToPath } from 'node:url'
import pg from 'pg'
import type { TestProject } from 'vitest/node'
import { loadEnv } from '../src/platform/env.js'
import { dbConfig } from '../src/platform/db/config.js'
import { migrate } from '../src/platform/db/migrate.js'

/**
 * One database per Vitest worker, so spec files can run in parallel.
 *
 * Every API spec truncates every table before every `it()` (test/setup.ts), which is
 * the whole reason the suite used to run one file at a time: two files on ONE database
 * would truncate each other's rows mid-test. The fix is not to share the database.
 * This runs ONCE in the main process before any worker starts:
 *
 *   1. migrate the base test database (`TEST_DATABASE_URL`, normally `tajwal_test`),
 *   2. `CREATE DATABASE <base>_wN TEMPLATE <base>` for N in 1..maxWorkers.
 *
 * A template clone is a file copy — a few hundred milliseconds — where migrating each
 * clone from scratch is 77 migrations × N. Worker N then points itself at `<base>_wN`
 * (see `perWorkerDatabaseUrl` in test/setup.ts, keyed on `VITEST_POOL_ID`), and its
 * `beforeAll` migration is a no-op on an already-migrated clone.
 *
 * A lane that sets `TEST_DATABASE_URL=…/tajwal_test_pag4` keeps its isolation: the
 * clones are `tajwal_test_pag4_w1…`, derived from whatever base it named.
 *
 * Postgres refuses to clone a template that has other sessions open. That happens when
 * another suite is running on the same base — then the clone is created empty and the
 * worker migrates it itself, which is slower but correct.
 */

declare module 'vitest' {
  export interface ProvidedContext {
    /** True when global-setup cloned `<base>_wN` and each worker must use its own. */
    perWorkerDatabase: boolean
  }
}

const MIGRATIONS = fileURLToPath(new URL('../db/migrations', import.meta.url))

/** How many workers `vitest.config.ts` asks for — the two must agree, so both read this. */
export function testWorkerCount(): number {
  const raw = Number(process.env.TAJWAL_TEST_WORKERS ?? 8)
  return Number.isInteger(raw) && raw > 0 ? raw : 8
}

/** `…/tajwal_test` → `…/tajwal_test_w3`. */
export function perWorkerDatabaseUrl(baseUrl: string, workerId: number): string {
  const url = new URL(baseUrl)
  url.pathname = `${url.pathname}_w${workerId}`
  return url.toString()
}

function databaseNameOf(url: string): string {
  return decodeURIComponent(new URL(url).pathname.replace(/^\//, ''))
}

/** The same server, connected to the maintenance database, for CREATE/DROP DATABASE. */
function maintenanceClient(baseUrl: string): pg.Client {
  const url = new URL(baseUrl)
  url.pathname = '/postgres'
  return new pg.Client({ connectionString: url.toString() })
}

async function createClone(admin: pg.Client, base: string, clone: string): Promise<'template' | 'empty'> {
  await admin.query(`DROP DATABASE IF EXISTS "${clone}" WITH (FORCE)`)
  try {
    await admin.query(`CREATE DATABASE "${clone}" TEMPLATE "${base}"`)
    return 'template'
  } catch (error) {
    // 55006 object_in_use: the base has other sessions (another suite is on it).
    if ((error as { code?: string }).code !== '55006') throw error
    await admin.query(`CREATE DATABASE "${clone}"`)
    return 'empty'
  }
}

export async function setup(project: TestProject): Promise<void> {
  if (process.env.VITEST_PERF === '1') return
  loadEnv()
  const config = dbConfig()
  const workers = testWorkerCount()
  const base = databaseNameOf(config.ownerUrl)

  // `TAJWAL_TEST_WORKERS=1` is the old serial run on the base database itself. Workers
  // learn which mode they are in through `inject('perWorkerDatabase')`. (A bare
  // `--no-file-parallelism` still clones and runs everything on `_w1` — correct, just
  // eight clones for one worker.)
  if (workers === 1) {
    project.provide('perWorkerDatabase', false)
    return
  }
  project.provide('perWorkerDatabase', true)

  const started = Date.now()
  await migrate({
    ownerUrl: config.ownerUrl,
    appRole: config.appRole,
    appPassword: config.appPassword,
    dir: MIGRATIONS,
  })

  const admin = maintenanceClient(config.ownerUrl)
  await admin.connect()
  const modes = new Set<string>()
  try {
    for (let id = 1; id <= workers; id++) {
      modes.add(await createClone(admin, base, `${base}_w${id}`))
    }
  } finally {
    await admin.end()
  }
  const how = modes.has('empty') ? 'some empty — base busy, workers migrate' : 'from template'
  console.log(`[test-db] ${workers} worker databases ${base}_w1…w${workers} (${how}) in ${Date.now() - started} ms`)
}

export async function teardown(): Promise<void> {
  if (process.env.VITEST_PERF === '1' || process.env.TAJWAL_TEST_KEEP_DBS === '1') return
  const config = dbConfig()
  const base = databaseNameOf(config.ownerUrl)
  const admin = maintenanceClient(config.ownerUrl)
  await admin.connect()
  try {
    for (let id = 1; id <= testWorkerCount(); id++) {
      await admin.query(`DROP DATABASE IF EXISTS "${base}_w${id}" WITH (FORCE)`)
    }
  } finally {
    await admin.end()
  }
}
