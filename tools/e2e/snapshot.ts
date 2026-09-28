import { Socket } from 'node:net'
import { executePsql } from './db.js'
import { loadConfig, assertGuardedDatabase, type E2EConfig } from './config.js'
import { HarnessError } from './errors.js'

const QA_DATABASE_PATTERN = /^tajwal_qa_[a-z0-9_]+$/

function refuse(message: string): never {
  process.stderr.write(`snapshotDb refused: ${message}\n`)
  throw new HarnessError('DATABASE', message)
}

async function isListening(port: number, host: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new Socket()
    let settled = false
    const finish = (result: boolean) => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(result)
    }
    socket.setTimeout(700)
    socket.once('connect', () => finish(true))
    socket.once('timeout', () => finish(false))
    socket.once('error', () => finish(false))
    socket.connect(port, host)
  })
}

export async function snapshotDb(
  name: string,
  config: E2EConfig = loadConfig(),
): Promise<{ database: string; template: string }> {
  const template = config.expectedDb
  assertGuardedDatabase(config)
  if (!template) throw new HarnessError('CONFIGURATION', 'The expected QA database is not configured.')
  if (!QA_DATABASE_PATTERN.test(name) || name === template || name === 'tajwal_dev') {
    throw new HarnessError('CONFIGURATION', 'Snapshot name must be a different tajwal_qa_* database.')
  }

  const [ipv4Listener, ipv6Listener] = await Promise.all([
    isListening(config.apiPort, '127.0.0.1'),
    isListening(config.apiPort, '::1'),
  ])
  if (ipv4Listener || ipv6Listener) {
    refuse(`Stop the QA API listening on port ${config.apiPort} (and verify its process is stopped), then retry.`)
  }

  const connectionRows = executePsql(
    config,
    `SELECT pid || '|' || COALESCE(application_name, '') || '|' || COALESCE(usename, '')\nFROM pg_stat_activity\nWHERE datname = '${template}' AND pid <> pg_backend_pid()\nORDER BY pid;`,
    { database: 'postgres', applicationName: 'tajwal-e2e-snapshot-check', allowMaintenanceDatabase: true },
  )
  if (connectionRows.trim()) {
    const connections = connectionRows.split(/\r?\n/).map((row) => row.replaceAll('|', ' / ')).join('; ')
    refuse(`Close active connections to ${template}: ${connections}. Stop the API and any SQL/browser clients first.`)
  }

  const exists = executePsql(
    config,
    `SELECT 1 FROM pg_database WHERE datname = '${name}';`,
    { database: 'postgres', applicationName: 'tajwal-e2e-snapshot-check', allowMaintenanceDatabase: true },
  )
  if (exists.trim() === '1') throw new HarnessError('DATABASE', `Snapshot target ${name} already exists.`)

  executePsql(
    config,
    `CREATE DATABASE "${name}" WITH TEMPLATE "${template}";`,
    { database: 'postgres', applicationName: 'tajwal-e2e-snapshot', allowMaintenanceDatabase: true },
  )
  return { database: name, template }
}
