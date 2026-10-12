import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_tadamon_202607_snap_imported' || config.apiPort !== 3570 || config.appPort !== 4743) {
  throw new Error('Snapshot live API check requires the guarded imported snapshot and ports 3570/4743.')
}
const password = process.env.SEED_DEFAULT_PASSWORD
if (!password) throw new Error('SEED_DEFAULT_PASSWORD is required for the API runtime identity check.')
const base = `http://127.0.0.1:${config.apiPort}/api`
const login = await fetch(`${base}/auth/login`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ realm: 'staff', login: 'U-152', password }),
})
if (!login.ok) throw new Error(`Snapshot API login returned HTTP ${login.status}.`)
const cookie = (login.headers.get('set-cookie') ?? '').split(';', 1)[0]
if (!cookie) throw new Error('Snapshot API login did not return a session cookie.')
try {
  const me = await fetch(`${base}/auth/me`, { headers: { cookie } })
  if (!me.ok) throw new Error(`Snapshot authenticated API read returned HTTP ${me.status}.`)
  const identity = await me.json() as { user?: { login?: string } }
  if (identity.user?.login !== 'U-152') throw new Error('Snapshot API session did not resolve to U-152.')
  const raw = readonlyQuery(`
    SELECT json_build_object(
      'query_database',current_database(),
      'api_sessions',COALESCE((SELECT json_agg(json_build_object('database',datname,'application',application_name,'state',state) ORDER BY pid)
        FROM pg_stat_activity WHERE datname=current_database() AND application_name='qa-tadamon-api' AND pid<>pg_backend_pid()),'[]'::json)
    )::text
  `, { name: 'tadamon-live-api-session-imported-snapshot', config }).result.trim()
  const verified = JSON.parse(raw) as { query_database: string; api_sessions: Array<{ database: string; application: string; state: string }> }
  if (verified.query_database !== config.expectedDb || !verified.api_sessions.length || verified.api_sessions.some((session) => session.database !== config.expectedDb)) {
    throw new Error(`Live API pool does not prove snapshot database identity: ${raw}`)
  }
  const logout = await fetch(`${base}/auth/logout`, { method: 'POST', headers: { cookie } })
  if (!logout.ok) throw new Error(`Snapshot API logout returned HTTP ${logout.status}.`)
  const outputPath = path.join(config.runDir, 'data/live-api-database-imported-snapshot.json')
  mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
  writeFileSync(outputPath, `${JSON.stringify({ database: verified.query_database, apiSessions: verified.api_sessions, actor: 'U-152', apiPort: config.apiPort, appPort: config.appPort }, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`TADAMON LIVE API DATABASE PASS database=${verified.query_database} api_sessions=${verified.api_sessions.length}\n`)
} catch (error) {
  await fetch(`${base}/auth/logout`, { method: 'POST', headers: { cookie } }).catch(() => undefined)
  throw error
}
