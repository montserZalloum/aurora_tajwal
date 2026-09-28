import { execFileSync } from 'node:child_process'
import { homedir } from 'node:os'
import path from 'node:path'
import { HarnessError } from './errors.js'

const PROCESS_RUN_STAMP = new Date().toISOString().replace(/[:.]/g, '-')
const QA_DATABASE_PATTERN = /^tajwal_qa_[a-z0-9_]+$/
const POSTGRES_PROTOCOLS = new Set(['postgres:', 'postgresql:'])

export interface E2EConfig {
  apiPort: number
  appPort: number
  expectedDb?: string
  runDir: string
  worktree: string
  apiUrl: string
  appUrl: string
  timeoutMs: number
  chromePath?: string
  chromiumCacheDirs: string[]
}

function firstSet(...values: Array<string | undefined>): string | undefined {
  return values.find((value) => value !== undefined && value.trim() !== '')
}

function repoRoot(cwd: string): string {
  try {
    return execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8' }).trim()
  } catch {
    return cwd
  }
}

function parsePort(name: string, value: string | undefined, fallback: number): number {
  const port = value === undefined || value.trim() === '' ? fallback : Number(value)
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new HarnessError('CONFIGURATION', `${name} must be a valid TCP port.`)
  }
  return port
}

function parsePositiveInteger(name: string, value: string | undefined, fallback: number, max: number): number {
  const parsed = value === undefined || value.trim() === '' ? fallback : Number(value)
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > max) {
    throw new HarnessError('CONFIGURATION', `${name} must be a positive integer no greater than ${max}.`)
  }
  return parsed
}

export function databaseNameFromUrl(value: string, envName = 'DATABASE_URL'): string {
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch (cause) {
    throw new HarnessError('CONFIGURATION', `${envName} is not a valid PostgreSQL URL.`, { cause })
  }
  if (!POSTGRES_PROTOCOLS.has(parsed.protocol)) {
    throw new HarnessError('CONFIGURATION', `${envName} must use postgres:// or postgresql://.`)
  }
  try {
    return decodeURIComponent(parsed.pathname.replace(/^\/+/, ''))
  } catch (cause) {
    throw new HarnessError('CONFIGURATION', `${envName} has an invalid database path.`, { cause })
  }
}

function validateQaDatabaseName(database: string, source: string): void {
  if (database === 'tajwal_dev' || !QA_DATABASE_PATTERN.test(database)) {
    throw new HarnessError(
      'CONFIGURATION',
      `${source} must name a database matching tajwal_qa_*; refusing an unsafe database target.`,
    )
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): E2EConfig {
  const cwd = path.resolve(firstSet(env.TAJWAL_E2E_WORKTREE, env.WORKTREE) ?? process.cwd())
  const worktree = repoRoot(cwd)
  const apiPort = parsePort('TAJWAL_E2E_API_PORT', firstSet(env.TAJWAL_E2E_API_PORT, env.QA_API_PORT), 3100)
  const appPort = parsePort('TAJWAL_E2E_APP_PORT', firstSet(env.TAJWAL_E2E_APP_PORT, env.QA_APP_PORT), 4273)
  if (env.QA_API_PORT && Number(env.QA_API_PORT) !== apiPort) {
    throw new HarnessError('CONFIGURATION', 'QA_API_PORT does not match the configured E2E API port.')
  }
  if (env.QA_APP_PORT && Number(env.QA_APP_PORT) !== appPort) {
    throw new HarnessError('CONFIGURATION', 'QA_APP_PORT does not match the configured E2E app port.')
  }
  if (apiPort === appPort) throw new HarnessError('CONFIGURATION', 'The QA API and app ports must be different.')
  const databaseUrl = env.DATABASE_URL
  const explicitExpectedDb = firstSet(env.TAJWAL_E2E_EXPECTED_DB, env.QA_EXPECTED_DB)
  const expectedDb = explicitExpectedDb ?? (databaseUrl ? databaseNameFromUrl(databaseUrl) : undefined)

  if (expectedDb) validateQaDatabaseName(expectedDb, 'Expected database')
  if (databaseUrl) {
    const urlDb = databaseNameFromUrl(databaseUrl)
    validateQaDatabaseName(urlDb, 'DATABASE_URL')
    if (expectedDb && urlDb !== expectedDb) {
      throw new HarnessError('CONFIGURATION', 'DATABASE_URL does not match the configured expected QA database.')
    }
  }
  if (env.PGDATABASE) validateQaDatabaseName(env.PGDATABASE, 'PGDATABASE')
  if (env.PGDATABASE && expectedDb && env.PGDATABASE !== expectedDb) {
    throw new HarnessError('CONFIGURATION', 'PGDATABASE does not match the configured expected QA database.')
  }
  if (env.POSTGRES_DB) validateQaDatabaseName(env.POSTGRES_DB, 'POSTGRES_DB')
  if (env.POSTGRES_DB && expectedDb && env.POSTGRES_DB !== expectedDb) {
    throw new HarnessError('CONFIGURATION', 'POSTGRES_DB does not match the configured expected QA database.')
  }

  const timeoutMs = parsePositiveInteger('TAJWAL_E2E_TIMEOUT_MS', env.TAJWAL_E2E_TIMEOUT_MS, 15_000, 300_000)
  const runDirValue = firstSet(env.TAJWAL_E2E_RUN_DIR, env.QA_RUN_DIR)
  const runDir = runDirValue
    ? path.resolve(worktree, runDirValue)
    : path.join(worktree, '.e2e-artifacts', `run-${process.pid}-${PROCESS_RUN_STAMP}`)
  const standardCache = path.join(homedir(), 'Library', 'Caches', 'ms-playwright')
  const chromiumCacheDirs = [
    firstSet(env.TAJWAL_E2E_CHROME_CACHE),
    standardCache,
    path.join(homedir(), '.cache', 'ms-playwright'),
  ].filter((item): item is string => !!item)

  const config: E2EConfig = {
    apiPort,
    appPort,
    expectedDb,
    runDir,
    worktree,
    apiUrl: `http://localhost:${apiPort}`,
    appUrl: `http://localhost:${appPort}`,
    timeoutMs,
    chromePath: firstSet(env.TAJWAL_E2E_CHROME),
    chromiumCacheDirs: [...new Set(chromiumCacheDirs)],
  }

  assertGuardedDatabase(config, env, { requireUrl: false })
  return config
}

export function assertGuardedDatabase(
  config: E2EConfig = loadConfig(),
  env: NodeJS.ProcessEnv = process.env,
  options: { requireUrl?: boolean } = {},
): URL {
  const expectedDb = config.expectedDb
  if (!expectedDb) {
    throw new HarnessError('CONFIGURATION', 'Set TAJWAL_E2E_EXPECTED_DB or QA_EXPECTED_DB before database access.')
  }
  validateQaDatabaseName(expectedDb, 'Expected database')

  const expectedOverrides = [env.TAJWAL_E2E_EXPECTED_DB, env.QA_EXPECTED_DB].filter(Boolean)
  if (expectedOverrides.some((value) => value !== expectedDb)) {
    throw new HarnessError('CONFIGURATION', 'Configured QA database values do not agree.')
  }

  const urls = Object.entries(env).filter(([, value]) =>
    typeof value === 'string' && (value.startsWith('postgres://') || value.startsWith('postgresql://')),
  ) as Array<[string, string]>
  for (const [name, value] of urls) {
    const database = databaseNameFromUrl(value, name)
    validateQaDatabaseName(database, name)
    if (database !== expectedDb) {
      throw new HarnessError('CONFIGURATION', `${name} does not target the configured QA database.`)
    }
  }

  const databaseUrl = env.DATABASE_URL
  if (!databaseUrl) {
    if (options.requireUrl !== false) {
      throw new HarnessError('CONFIGURATION', 'DATABASE_URL is required for guarded database access.')
    }
    return new URL('postgresql://localhost/invalid')
  }
  const urlDatabase = databaseNameFromUrl(databaseUrl)
  if (urlDatabase !== expectedDb) {
    throw new HarnessError('CONFIGURATION', 'DATABASE_URL does not target the configured QA database.')
  }
  if (env.PGDATABASE && env.PGDATABASE !== expectedDb) {
    throw new HarnessError('CONFIGURATION', 'PGDATABASE does not target the configured QA database.')
  }
  if (env.POSTGRES_DB && env.POSTGRES_DB !== expectedDb) {
    throw new HarnessError('CONFIGURATION', 'POSTGRES_DB does not target the configured QA database.')
  }
  return new URL(databaseUrl)
}
