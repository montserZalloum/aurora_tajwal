import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig, assertGuardedDatabase, type E2EConfig } from './config.js'
import { executePsql } from './db.js'
import { HarnessError } from './errors.js'

export interface ReadonlyQueryResult {
  database: string
  result: string
  path: string
}

function safeName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'query'
}

function normalizeSelect(sql: string): string {
  const query = sql.trim().replace(/;\s*$/, '')
  if (!/^(SELECT|WITH)\b/i.test(query) || query.includes(';')) {
    throw new HarnessError('CONFIGURATION', 'readonlyQuery accepts exactly one SELECT or WITH query.')
  }
  return query
}

export function readonlyQuery(
  sql: string,
  options: { name?: string; config?: E2EConfig } = {},
): ReadonlyQueryResult {
  const config = options.config ?? loadConfig()
  const url = assertGuardedDatabase(config)
  const expectedDb = config.expectedDb
  if (!expectedDb) throw new HarnessError('CONFIGURATION', 'The expected QA database is not configured.')
  const query = normalizeSelect(sql)
  const wrapped = `BEGIN READ ONLY;\nSELECT current_database();\n${query};\nROLLBACK;`
  const output = executePsql(config, wrapped, { applicationName: 'tajwal-e2e-readonly' })
  const lines = output.split(/\r?\n/)
  const actualDb = lines.shift()?.trim()
  if (actualDb !== expectedDb || url.pathname.replace(/^\/+/, '') !== expectedDb) {
    throw new HarnessError('CONFIGURATION', 'psql connected to a database other than the guarded QA database.')
  }
  const result = lines.join('\n').trim()
  const directory = path.join(config.runDir, 'sql')
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const outputPath = path.join(directory, `${Date.now()}-${safeName(options.name ?? 'query')}.txt`)
  writeFileSync(outputPath, `${result}${result ? '\n' : ''}`, { encoding: 'utf8', mode: 0o600 })
  return { database: actualDb, result, path: outputPath }
}
