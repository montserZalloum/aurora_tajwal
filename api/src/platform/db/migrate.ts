import { createHash } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { basename, join } from 'node:path'
import pg from 'pg'

/**
 * The migration runner.
 *
 * Migrations are hand-written, numbered `0PNN_<slug>.sql` — `P` is the phase digit,
 * `NN` runs 00–99 inside that phase, so nine sessions writing into one directory
 * never collide (CONVENTIONS §3, PD-19). Hand-written because the things that carry
 * this schema's guarantees — exclusion constraints, partitions, grants, triggers —
 * are not what a schema differ emits.
 *
 * Two rules the runner enforces rather than documents:
 *
 *   1. A migration is applied exactly once, inside one transaction. Half-applied
 *      DDL is how a database ends up in a state no migration describes.
 *   2. A migration is never edited after it has been applied. The checksum of every
 *      applied file is re-verified on each run; an edit is a hard failure naming the
 *      file. The fix is a new migration in the same phase range, not a rewrite.
 */

const MIGRATION_FILE = /^\d{4}_[a-z0-9_]+\.sql$/
/** One arbitrary but fixed key; two runners against one database serialise on it. */
const ADVISORY_LOCK_KEY = 8_531_774_100_925_113n % 2_147_483_647n

export type Migration = { version: string; name: string; sql: string; checksum: string }

export type MigrateOptions = {
  ownerUrl: string
  appRole: string
  appPassword: string
  dir: string
  log?: (message: string) => void
}

export async function loadMigrations(dir: string): Promise<Migration[]> {
  const names = (await readdir(dir)).filter((n) => n.endsWith('.sql')).toSorted()
  const bad = names.filter((n) => !MIGRATION_FILE.test(n))
  if (bad.length) {
    throw new Error(
      `migration filenames must be 0PNN_<slug>.sql (CONVENTIONS §3): ${bad.join(', ')}`,
    )
  }
  return Promise.all(
    names.map(async (name) => {
      const sql = await readFile(join(dir, name), 'utf8')
      return {
        version: name.slice(0, 4),
        name: basename(name, '.sql'),
        sql,
        checksum: createHash('sha256').update(sql).digest('hex'),
      }
    }),
  )
}

export async function migrate(opts: MigrateOptions): Promise<{ applied: string[] }> {
  const log = opts.log ?? (() => {})
  const migrations = await loadMigrations(opts.dir)
  const client = new pg.Client({ connectionString: opts.ownerUrl })
  await client.connect()
  const applied: string[] = []

  try {
    await client.query('SELECT pg_advisory_lock($1)', [ADVISORY_LOCK_KEY.toString()])
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migration (
        version     TEXT PRIMARY KEY,
        name        TEXT NOT NULL,
        checksum    TEXT NOT NULL,
        applied_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
        duration_ms INTEGER NOT NULL
      )
    `)

    const { rows } = await client.query<{ version: string; name: string; checksum: string }>(
      'SELECT version, name, checksum FROM schema_migration',
    )
    const seen = new Map(rows.map((r) => [r.version, r]))

    for (const m of migrations) {
      const previous = seen.get(m.version)
      if (previous) {
        if (previous.checksum !== m.checksum) {
          throw new Error(
            `migration ${m.name} changed after it was applied as ${previous.name}. ` +
              'Migrations are never edited once merged (CONVENTIONS §3) — ' +
              'add a new migration in the same phase range instead.',
          )
        }
        continue
      }

      const started = Date.now()
      await client.query('BEGIN')
      try {
        // Migration 0002 needs the app role's name and password; passing them as
        // transaction-local settings keeps the credentials out of the .sql file.
        await client.query('SELECT set_config($1, $2, true)', ['tajwal.app_role', opts.appRole])
        await client.query('SELECT set_config($1, $2, true)', [
          'tajwal.app_password',
          opts.appPassword,
        ])
        await client.query(m.sql)
        await client.query(
          'INSERT INTO schema_migration (version, name, checksum, duration_ms) VALUES ($1, $2, $3, $4)',
          [m.version, m.name, m.checksum, Date.now() - started],
        )
        await client.query('COMMIT')
      } catch (error) {
        await client.query('ROLLBACK')
        throw new Error(`migration ${m.name} failed: ${(error as Error).message}`, { cause: error })
      }
      applied.push(m.name)
      log(`applied ${m.name} (${Date.now() - started} ms)`)
    }

    if (!applied.length) log(`up to date (${migrations.length} migrations)`)
    return { applied }
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [ADVISORY_LOCK_KEY.toString()]).catch(() => {})
    await client.end()
  }
}
