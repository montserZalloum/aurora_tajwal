/**
 * Database connection settings, resolved once from the environment.
 *
 * Two roles, deliberately:
 *   owner — runs migrations and owns every object. Tests use it to truncate.
 *   app   — what the API connects as. It has no DELETE grant on business tables
 *           and no UPDATE on append-only ones (migration 0002, INV-10). The
 *           invariant suite proves that by connecting as this role and trying.
 */

export type DbConfig = {
  /** Owner connection: migrations, DDL, test truncation. */
  ownerUrl: string
  /** Least-privileged connection the API uses at runtime. */
  appUrl: string
  appRole: string
  appPassword: string
}

function required(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`missing environment variable ${name}`)
  return value
}

function withCredentials(url: string, user: string, password: string): string {
  const parsed = new URL(url)
  parsed.username = encodeURIComponent(user)
  parsed.password = encodeURIComponent(password)
  return parsed.toString()
}

export function dbConfig(env: NodeJS.ProcessEnv = process.env): DbConfig {
  const test = env.NODE_ENV === 'test' || env.VITEST === 'true'
  const ownerUrl = test ? required('TEST_DATABASE_URL') : required('DATABASE_URL')
  const appRole = env.APP_DATABASE_ROLE ?? 'tajwal_app'
  const appPassword = env.APP_DATABASE_PASSWORD ?? 'tajwal_app'
  return {
    ownerUrl,
    appUrl: withCredentials(ownerUrl, appRole, appPassword),
    appRole,
    appPassword,
  }
}
