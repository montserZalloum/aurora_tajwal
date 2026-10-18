import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { p5, t7 } from '../../../../../../tools/e2e/actions/index.js'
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
if (database !== 'tajwal_qa_gdpc_g88_june_carry_retry' || config.apiPort !== 3763 || config.appPort !== 4963) {
  throw new Error('G-88 P-5/T-7 downstream read requires the June carry retry clone and assigned GDP-QAC ports.')
}

const target = await loadPrivateTarget(config)
const sensitive = [...await loadSensitiveIdentifiers(config, target), target.department, target.site, target.jobTitle]
const browser = await launchBrowser(config)
const hrActor = 'QA-GDPC-G88-HR'
const projectManager = 'QA-GDPC-G88-ATTENDANCE-MANAGER'
const hrContext = await createContext(browser, { config, userId: hrActor })
let projectContext: Awaited<ReturnType<typeof createContext>> | undefined
try {
  const hrPage = await loginAs(hrContext, hrActor, config)
  const summary = await evidenceStep({
    page: hrPage, config, actor: hrActor, screen: 'P-5', action: 'Read S002 leave balance before June payroll close',
    expected: 'P-5 leave balance can be read without changing a leave request or entitlement.',
    evidenceKey: 'g88-june-p5-summary', identifiers: sensitive, fullTrace: true,
    fn: () => p5.readSummary(hrPage, { person: target.employeeNumber, asOf: '2026-06-30' }, { config, evidence: 'none' }),
  }) as { requestRows: number; balanceRows: number; balances: Array<Record<string, string>> }
  const requests = await evidenceStep({
    page: hrPage, config, actor: hrActor, screen: 'P-5', action: 'Read S002 leave requests affecting June',
    expected: 'P-5 request history is observed without approving, rejecting or correcting a leave request.',
    evidenceKey: 'g88-june-p5-requests', identifiers: sensitive, fullTrace: true,
    fn: () => p5.readRequests(hrPage, { person: target.employeeNumber, asOf: '2026-06-30' }, { config, evidence: 'none' }),
  }) as Array<{ requestId: string; leaveType: string; dateRange: string; status: string; unpaidLabel: string | null }>

  projectContext = await createContext(browser, { config, userId: projectManager })
  const projectPage = await loginAs(projectContext, projectManager, config)
  const queue = await evidenceStep({
    page: projectPage, config, actor: projectManager, screen: 'T-7', action: 'Read the site queue after June attendance approval',
    expected: 'T-7 site queue is inspected without assigning, resolving, deferring or escalating an item.',
    evidenceKey: 'g88-june-t7-site-overview', identifiers: sensitive, fullTrace: true,
    fn: () => t7.readQueueOverview(projectPage, { siteName: target.site }, { config, evidence: 'none' }),
  }) as {
    rows: Array<Record<string, unknown>>
    total_row_count: number
    uiKinds: Array<{ kind: string; label: string }>
    totals: Record<string, number | undefined>
  }

  const targetValues = new Set([target.personId, target.employeeNumber, target.nameAr, target.nameEn].filter((value): value is string => Boolean(value)))
  const targetQueueRows = queue.rows.filter((row) => [...targetValues].some((value) => JSON.stringify(row).includes(value))).length
  const requestStatuses = requests.reduce<Record<string, number>>((counts, row) => {
    counts[row.status] = (counts[row.status] ?? 0) + 1
    return counts
  }, {})
  saveJson(config, 'g88-june-p5-t7-downstream.json', {
    database, alias: ALIAS, period: '2026-06',
    p5: { requestRows: summary.requestRows, balanceRows: summary.balanceRows, targetRequestCount: requests.length, requestStatuses },
    t7: { siteScoped: true, totalQueueRows: queue.total_row_count, visibleRows: queue.rows.length, kindCount: queue.uiKinds.length, targetRowsVisible: targetQueueRows, totals: queue.totals },
    actors: { hr: hrActor, projectManager },
    mutations: 0,
    result: 'PASS',
  })
  process.stdout.write(`PASS G-88 P-5/T-7 downstream reads: P-5 requests=${requests.length}; T-7 site queue=${queue.total_row_count}, S002 visible matches=${targetQueueRows}; no writes.\n`)
} finally {
  if (projectContext) await closeContext(projectContext)
  await closeContext(hrContext)
  await browser.close()
}
