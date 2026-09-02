import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { dbConfig } from './config.js'

/**
 * The runtime connection. The API connects as the least-privileged app role, so a
 * DELETE that slips past review fails in the database rather than losing a row
 * (INV-10). Migrations connect as the owner and live in migrate.ts.
 *
 * NUMERIC columns come back as strings and stay strings: `Money.of("576.9230")`
 * parses them. pg's default is already a string for NUMERIC, but the parser is set
 * explicitly here because a future pg release flipping that default would silently
 * put every amount through a JS float — the one thing INV-5 exists to prevent.
 */
const NUMERIC_OID = 1700
const INT8_OID = 20
pg.types.setTypeParser(NUMERIC_OID, (value) => value)
pg.types.setTypeParser(INT8_OID, (value) => value)

let pool: pg.Pool | undefined

export function appPool(): pg.Pool {
  if (!pool) {
    const config = dbConfig()
    pool = new pg.Pool({
      connectionString: config.appUrl,
      max: Number(process.env.DATABASE_POOL_MAX ?? 10),
      idleTimeoutMillis: 30_000,
      // The session timezone stays UTC; business dates are converted in
      // platform/time.ts (CONVENTIONS §3).
      options: '-c timezone=UTC',
    })
  }
  return pool
}

export function db() {
  return drizzle(appPool())
}

export async function closePool(): Promise<void> {
  await pool?.end()
  pool = undefined
}
