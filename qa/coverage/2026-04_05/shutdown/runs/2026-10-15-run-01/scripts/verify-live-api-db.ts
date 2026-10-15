import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
const expected = config.expectedDb
const stage = process.argv[2] ?? 'stage0'
if (!/^[a-z0-9-]+$/.test(stage)
  || !['tajwal_qa_shut0405_202605', 'tajwal_qa_shut0405_202605_snap_smoke_actions', 'tajwal_qa_shut0405_202605_snap_smoke_p9', 'tajwal_qa_shut0405_202605_snap_smoke_world'].includes(expected ?? '')
  || config.apiPort !== 3650 || config.appPort !== 4823) {
  throw new Error('SHUT0405 April–May 2026 live API check requires the guarded working DB or disposable action-smoke DB and ports 3650/4823.')
}
const password = process.env.SEED_DEFAULT_PASSWORD
if (!password) throw new Error('SEED_DEFAULT_PASSWORD is required for the API-only runtime identity check.')
const base = `http://127.0.0.1:${config.apiPort}/api`
const login = await fetch(`${base}/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ realm: 'staff', login: 'U-152', password }),
})
if (!login.ok) throw new Error(`SHUT0405 April–May 2026 API-only login check returned HTTP ${login.status}.`)
const cookieHeader = login.headers.get('set-cookie') ?? ''
const cookie = cookieHeader.split(';', 1)[0]
if (!cookie) throw new Error('SHUT0405 April–May 2026 API-only login did not return a session cookie.')
try {
  const me = await fetch(`${base}/auth/me`, { headers: { cookie } })
  if (!me.ok) throw new Error(`SHUT0405 April–May 2026 authenticated API read returned HTTP ${me.status}.`)
  const identity = await me.json() as { user?: { login?: string } }
  if (identity.user?.login !== 'U-152') throw new Error('SHUT0405 April–May 2026 API-only session did not resolve to the seeded admin actor.')

  const raw = readonlyQuery(`
    SELECT json_build_object(
      'query_database', current_database(),
      'api_sessions', COALESCE((
        SELECT json_agg(json_build_object('database', datname, 'application', application_name, 'state', state) ORDER BY pid)
          FROM pg_stat_activity
         WHERE datname = current_database() AND application_name = 'qa-shut0405-api' AND pid <> pg_backend_pid()
      ), '[]'::json)
    )
  `, { name: `${stage}-shut0405-may-2026-live-api-session-${expected}`, config }).result.trim()
  const verified = JSON.parse(raw) as { query_database: string; api_sessions: Array<{ database: string; application: string; state: string }> }
  if (verified.query_database !== expected || !verified.api_sessions.length || verified.api_sessions.some(session => session.database !== expected)) {
    throw new Error(`SHUT0405 April–May 2026 live API connection does not prove the expected database: ${raw}`)
  }

  const logout = await fetch(`${base}/auth/logout`, { method: 'POST', headers: { cookie } })
  if (!logout.ok) throw new Error(`SHUT0405 April–May 2026 API-only logout returned HTTP ${logout.status}.`)
  const output = path.join(config.runDir, 'data', `${stage}-live-api-database-${expected}.json`)
  mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
  writeFileSync(output, `${JSON.stringify({ stage, database: verified.query_database, apiSessions: verified.api_sessions, actor: 'U-152', apiPort: config.apiPort, appPort: config.appPort, check: 'API login and /auth/me, then pg_stat_activity readback of the live API pool session' }, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`SHUT0405 LIVE API DATABASE PASS database=${verified.query_database} api_sessions=${verified.api_sessions.length}\n`)
} catch (error) {
  await fetch(`${base}/auth/logout`, { method: 'POST', headers: { cookie } }).catch(() => undefined)
  throw error
}
