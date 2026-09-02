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
 *
 * DATE columns stay strings for the same shape of reason, and it is not hypothetical:
 * pg's default turns a DATE into a JS `Date` at local midnight in the PROCESS's
 * timezone, so `expires_on = 2031-01-01` read in Asia/Amman arrives as
 * `2030-12-31T21:00:00.000Z` — a day earlier than the row says, in a codebase where a
 * day is a unit of pay, a contract boundary and a badge's validity. CONVENTIONS §3 puts
 * every business-date conversion in one helper (`platform/time.ts`) precisely so that no
 * layer does it incidentally; a driver doing it on the way out of the database is that
 * layer. Every repository already casts `::text`, which is belt beside these braces —
 * this is what protects the read that forgets, and one did (P1-FIX-12).
 */
const NUMERIC_OID = 1700
const INT8_OID = 20
const DATE_OID = 1082
pg.types.setTypeParser(NUMERIC_OID, (value) => value)
pg.types.setTypeParser(INT8_OID, (value) => value)
pg.types.setTypeParser(DATE_OID, (value) => value)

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
