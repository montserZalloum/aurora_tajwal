import { p2, p11 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { authStatePath, loginAs } from '../../../../../../tools/e2e/auth.js'
import { appendJourneyRow, config, nowInAmman, personFor, saveShot, scopeFor, writeData } from './gdp-helpers.js'

const alias = 'D14'
const month = '2026-05'
const scope = scopeFor(alias)
const payrollLogin = process.env.GDP_PAYROLL_LOGIN
if (!payrollLogin) throw new Error('Payroll login alias is missing.')
const startedAt = nowInAmman()
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: payrollLogin })
try {
  const page = await loginAs(context, payrollLogin, config)
  await p2.selectPeriod(page, { month, scope: scope.departmentId }, { config, evidence: 'none' })
  const runs = await p2.readRuns(page, {}, { config, evidence: 'none' })
  const p2Screenshot = await saveShot(page, personFor(alias), 'period-state-p2')
  const readiness = await p11.readReadiness(page, { month, scope: scope.departmentName }, { config, evidence: 'none' })
  const p11Screenshot = await saveShot(page, personFor(alias), 'period-state-p11')
  const result = {
    alias, month,
    payrollRuns: runs.map((row: Record<string, unknown>) => ({ version: row.version, sequence: row.sequence,
      status: row.status, stale: row.allowance_stale === true, outdatedAfterFreeze: row.input_outdated_after_freeze === true })),
    close: { status: readiness.status, queueBlockerRows: readiness.blockers.length,
      approvalBlockers: readiness.approvalBlockers.map((row: Record<string, unknown>) => ({ state: row.state,
        date: row.entryDate, workerCount: row.workerCount, reason: row.structuralReason })),
      noChain: Boolean(readiness.noChainSummaryText), paymentRun: readiness.paymentRun,
      proposeEnabled: readiness.proposeEnabled, approveEnabled: readiness.approveEnabled,
      transmittedDifferenceCount: readiness.transmittedDifferences.length },
    screenshots: [p2Screenshot, p11Screenshot],
  }
  writeData('period-state', result)
  appendJourneyRow({ startedAt, finishedAt: nowInAmman(), actor: 'payroll', screen: 'P-2 → P-11',
    action: 'Read existing May payroll runs and P-11 close readiness in the exact Golden source clone',
    expected: 'Capture whether the requested freeze/close controls are available and identify existing blockers',
    observed: JSON.stringify({ payrollRuns: result.payrollRuns, close: result.close }),
    evidence: [...result.screenshots, 'data/period-state.json'], verdict: 'PASS' })
  process.stdout.write(`${JSON.stringify(result)}\n`)
} finally {
  await context.close().catch(() => undefined)
  await browser.close()
  const { rmSync } = await import('node:fs')
  rmSync(authStatePath(payrollLogin, config), { force: true })
}
