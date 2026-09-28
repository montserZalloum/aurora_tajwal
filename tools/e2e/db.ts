import { spawnSync } from 'node:child_process'
import { assertGuardedDatabase, type E2EConfig } from './config.js'
import { HarnessError } from './errors.js'

export interface PsqlOptions {
  database?: string
  applicationName?: string
  allowMaintenanceDatabase?: boolean
}

export function executePsql(
  config: E2EConfig,
  sql: string,
  options: PsqlOptions = {},
): string {
  const url = assertGuardedDatabase(config)
  const expectedDb = config.expectedDb
  const database = options.database ?? expectedDb
  if (!database || (database !== expectedDb && !(options.allowMaintenanceDatabase && database === 'postgres'))) {
    throw new HarnessError('CONFIGURATION', 'psql database access must target the guarded QA database.')
  }

  const childEnv: NodeJS.ProcessEnv = {
    ...process.env,
    PGHOST: url.hostname,
    PGPORT: String(url.port || 5432),
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGDATABASE: database,
    PGAPPNAME: options.applicationName ?? 'tajwal-e2e-readonly',
    PGCONNECT_TIMEOUT: '8',
  }
  const sslmode = url.searchParams.get('sslmode')
  if (sslmode) childEnv.PGSSLMODE = sslmode
  else delete childEnv.PGSSLMODE

  const result = spawnSync(
    'psql',
    ['-X', '-q', '-A', '-t', '-F', '\t', '-v', 'ON_ERROR_STOP=1', '--dbname', database, '--command', sql],
    { encoding: 'utf8', env: childEnv, timeout: config.timeoutMs, maxBuffer: 2 * 1024 * 1024 },
  )
  if (result.error || result.status !== 0) {
    const status = result.status === null ? 'could not start' : `exited with status ${result.status}`
    throw new HarnessError('DATABASE', `Guarded psql command ${status}; credentials and SQL text were omitted.`)
  }
  return result.stdout.trimEnd()
}
