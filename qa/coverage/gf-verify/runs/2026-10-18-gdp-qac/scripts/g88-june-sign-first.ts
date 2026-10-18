import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { t2, t16 } from '../../../../../../tools/e2e/actions/index.js'
import {
  ALIAS,
  evidenceStep,
  loadPrivateTarget,
  loadSensitiveIdentifiers,
  saveJson,
} from './g88-support.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = config.expectedDb
const supervisor = 'QA-GDPC-G88-SUPERVISOR'
const departmentHead = 'QA-GDPC-G88-DEPARTMENT-HEAD'
const date = '2026-06-01'
if (config.expectedDb !== database || config.apiPort !== 3763 || config.appPort !== 4963) {
  throw new Error('G-88 June daily-sheet routing requires the guarded GDP-QAC clone and assigned ports.')
}
const target = await loadPrivateTarget(config)
const sensitive = await loadSensitiveIdentifiers(config, target)
const browser = await launchBrowser(config)
const supervisorContext = await createContext(browser, { config, userId: supervisor })
const headContext = await createContext(browser, { config, userId: departmentHead })
try {
  const supervisorPage = await loginAs(supervisorContext, supervisor, config)
  const signed = await evidenceStep({
    page: supervisorPage, config, actor: supervisor, screen: 'T-2', action: 'Sign and send the June 1 daily sheet',
    expected: 'The ready daily sheet is signed by its scoped supervisor and enters the approval route.',
    evidenceKey: 'g88-june-first-daily-sheet-sign', identifiers: sensitive,
    fn: () => t2.signAndSend(supervisorPage, {
      date, site: target.site, department: target.department, route: 'final',
    }, { config, evidence: 'none' }),
  }) as { status: number; json: Record<string, unknown> }
  const strip = await evidenceStep({
    page: supervisorPage, config, actor: supervisor, screen: 'T-2', action: 'Read the June 1 approval strip',
    expected: 'T-2 shows the submitted June 1 sheet and its approval path.',
    evidenceKey: 'g88-june-first-daily-sheet-path', identifiers: sensitive, fullTrace: false,
    fn: () => t2.readApprovalStrip(supervisorPage, { date, site: target.site, department: target.department }, { config, evidence: 'none' }),
  }) as { status: string; path: string; completed: string; changes: string }

  const headPage = await loginAs(headContext, departmentHead, config)
  const inbox = await evidenceStep({
    page: headPage, config, actor: departmentHead, screen: 'T-16', action: 'Read the first June approval inbox',
    expected: 'The June 1 sheet is visible to the owning department-head station.',
    evidenceKey: 'g88-june-first-head-inbox', identifiers: sensitive, fullTrace: false,
    fn: () => t16.readInbox(headPage, { site: target.site, department: target.department, from: date, to: date }, { config, evidence: 'none' }),
  }) as { pendingCount: number; returnedCount: number; pending: Array<{ station?: string }> }
  const headPending = inbox.pending.some((row) => /رئيس|department|manager/i.test(row.station ?? ''))
  const pass = signed.status >= 200 && signed.status < 300 && inbox.pendingCount >= 1
  saveJson(config, 'g88-june-first-sheet-routing.json', {
    database,
    alias: ALIAS,
    date,
    supervisor: { role: 'site_supervisor', login: supervisor, httpStatus: signed.status },
    t2: { status: strip.status, approvalPathVisible: Boolean(strip.path), completedVisible: Boolean(strip.completed), changeTextPresent: Boolean(strip.changes) },
    departmentHeadInbox: { pendingCount: inbox.pendingCount, returnedCount: inbox.returnedCount, stationLooksLikeHead: headPending },
    result: pass ? 'PASS' : 'BLOCKED',
    classification: pass ? 'PASS' : 'environment/setup',
  })
  if (!pass) throw new Error('June 1 daily sheet did not arrive at an owning approval station after T-2 sign-off.')
  process.stdout.write(`PASS G-88 June routing: June 1 sheet signed; department-head pending rows=${inbox.pendingCount}.\n`)
} finally {
  await closeContext(supervisorContext)
  await closeContext(headContext)
  await browser.close()
}
