import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { t16 } from '../../../../../../tools/e2e/actions/index.js'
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
const head = 'QA-GDPC-G88-DEPARTMENT-HEAD'
const hr = 'QA-GDPC-G88-HR'
if (config.expectedDb !== database || config.apiPort !== 3763 || config.appPort !== 4963) {
  throw new Error('G-88 June approval requires the guarded GDP-QAC clone and assigned ports.')
}
const target = await loadPrivateTarget(config)
const sensitive = await loadSensitiveIdentifiers(config, target)
const sheets = []
for (let day = 1; day <= 30; day += 1) {
  const date = `2026-06-${String(day).padStart(2, '0')}`
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay()
  if (weekday !== 5 && weekday !== 6) sheets.push({ date, department: target.department, site: target.site })
}
if (sheets.length !== 22) throw new Error('June approval batch expects 22 Sunday-to-Thursday sheets.')

const browser = await launchBrowser(config)
const headContext = await createContext(browser, { config, userId: head })
const hrContext = await createContext(browser, { config, userId: hr })
try {
  const headPage = await loginAs(headContext, head, config)
  const before = await t16.readInbox(headPage, {
    site: target.site, department: target.department, from: '2026-06-01', to: '2026-06-30',
  }, { config, evidence: 'none' })
  if (before.pendingCount !== 22 || before.returnedCount !== 0) {
    throw new Error(`Department-head inbox does not contain the exact 22 June sheets; pending=${before.pendingCount}, returned=${before.returnedCount}.`)
  }
  const headApproval = await evidenceStep({
    page: headPage, config, actor: head, screen: 'T-16', action: 'Approve the June daily-sheet batch as department head',
    expected: 'The scoped department head approves exactly the 22 submitted June workday sheets.',
    evidenceKey: 'g88-june-head-batch-approval', identifiers: sensitive,
    fn: () => t16.batchApprove(headPage, { sheets, route: 'final', reason: 'اعتماد كشوف دوام يونيو للتحقق من قسط السلفة المرحّل' }, { config, evidence: 'none' }),
  }) as { status: number }
  const hrPage = await loginAs(hrContext, hr, config)
  const hrInbox = await evidenceStep({
    page: hrPage, config, actor: hr, screen: 'T-16', action: 'Read the June HR approval inbox',
    expected: 'The June batch is now waiting at the owning HR station.',
    evidenceKey: 'g88-june-hr-inbox-after-head', identifiers: sensitive, fullTrace: false,
    fn: () => t16.readInbox(hrPage, { site: target.site, department: target.department, from: '2026-06-01', to: '2026-06-30' }, { config, evidence: 'none' }),
  }) as { pendingCount: number; returnedCount: number }
  const pass = headApproval.status >= 200 && headApproval.status < 300
    && hrInbox.pendingCount === 22 && hrInbox.returnedCount === 0
  saveJson(config, 'g88-june-head-approval.json', {
    database,
    alias: ALIAS,
    head: { actor: head, pendingBefore: before.pendingCount, returnedBefore: before.returnedCount, httpStatus: headApproval.status },
    hrInboxAfter: { pendingCount: hrInbox.pendingCount, returnedCount: hrInbox.returnedCount },
    result: pass ? 'PASS' : 'BLOCKED',
    classification: pass ? 'PASS' : 'environment/setup',
  })
  if (!pass) throw new Error('Department-head approval did not move all June sheets to HR.')
  process.stdout.write(`PASS G-88 department-head approval: all 22 June sheets now wait at HR.\n`)
} finally {
  await closeContext(headContext)
  await closeContext(hrContext)
  await browser.close()
}
