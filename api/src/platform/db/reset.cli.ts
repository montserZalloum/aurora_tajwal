import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { loadEnv } from '../env.js'
import { dbConfig } from './config.js'
import { migrate } from './migrate.js'

/**
 * `pnpm db:reset` — drop and recreate the dev and test databases, then migrate both.
 * Development only: it refuses to run against anything but a local host, because the
 * one thing worse than a slow migration is a fast DROP DATABASE on production.
 */

const dir = fileURLToPath(new URL('../../../db/migrations', import.meta.url))

function localOnly(url: string): URL {
  const parsed = new URL(url)
  if (!['localhost', '127.0.0.1', '::1'].includes(parsed.hostname)) {
    throw new Error(`db:reset refuses a non-local host: ${parsed.hostname}`)
  }
  return parsed
}

async function recreate(url: string, appRole: string, appPassword: string): Promise<void> {
  const parsed = localOnly(url)
  const name = parsed.pathname.slice(1)
  const admin = new URL(url)
  admin.pathname = '/postgres'

  if (!/^[a-z0-9_]+$/.test(name)) throw new Error(`refusing an unexpected database name: ${name}`)

  const client = new pg.Client({ connectionString: admin.toString() })
  await client.connect()
  try {
    await client.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`)
    await client.query(`CREATE DATABASE "${name}"`)
  } finally {
    await client.end()
  }
  console.log(`recreated ${name}`)
  await migrate({ ownerUrl: url, appRole, appPassword, dir, log: (m) => console.log(`  ${m}`) })
}

loadEnv()
const config = dbConfig({ ...process.env, NODE_ENV: 'development' })
const testUrl = process.env.TEST_DATABASE_URL
await recreate(config.ownerUrl, config.appRole, config.appPassword)
if (testUrl) await recreate(testUrl, config.appRole, config.appPassword)
