import { a1 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607' || config.apiPort !== 3560 || config.appPort !== 4733) {
  throw new Error('AMCO live API check requires the guarded working DB and 3560/4733 stack.')
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-152' })
try {
  const page = await loginAs(context, 'U-152', config)
  const clients = await a1.readClients(page, { config, evidence: 'shot', evidenceKey: 'stage2-stack-ready-admin-clients' })
  const readback = readonlyQuery(`
    SELECT COALESCE(json_agg(json_build_object(
             'database', datname,
             'user', usename,
             'application', application_name,
             'state', state
           ) ORDER BY pid) FILTER (WHERE pid <> pg_backend_pid()), '[]'::json) AS sessions
      FROM pg_stat_activity
     WHERE datname = current_database()
  `, { name: 'amco-live-api-db-session', config })
  const checkedDatabase = readback.database
  const sessions = JSON.parse(readback.result) as Array<Record<string, unknown>>
  if (checkedDatabase !== config.expectedDb) throw new Error(`Expected ${config.expectedDb}, got ${checkedDatabase}.`)
  const apiSessions = sessions.filter(session => session.application === 'qa-amco-api' && session.database === config.expectedDb)
  if (!apiSessions.length) {
    throw new Error('No live API database session was visible after the authenticated A-1 read.')
  }
  process.stdout.write(`${JSON.stringify({ database: checkedDatabase, liveApiSessions: apiSessions, clientRows: clients.length, screenshot: 'stage2-stack-ready-admin-clients' }, null, 2)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
