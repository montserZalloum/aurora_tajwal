import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/browser.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/auth.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/sql.js'
import { p11 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/actions/index.js'

const config = loadConfig()
assert.equal(config.expectedDb, 'tajwal_qa_gx_b1r2')
const run = JSON.parse(readFileSync(path.join(config.runDir, 'data/gx-b1-r2-first-p2.json'), 'utf8')) as {
  readiness: { p2SelectedPeriod: { month: string; scope: string } }
}
const actor = 'QA-GX-QB1-PAYROLL'
const target = run.readiness.p2SelectedPeriod
const departmentName = readonlyQuery(`SELECT name_ar FROM department WHERE id='${target.scope}'`, { name: 'gx-b1-r2-p11-department-label', config }).result.trim()
assert.ok(departmentName, 'first P-2 department must resolve for P-11 business-period selection')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
let readiness: Awaited<ReturnType<typeof p11.readReadiness>>
try {
  const page = await loginAs(context, actor, config)
  readiness = await p11.readReadiness(page, { month: target.month, scope: departmentName }, { config, evidence: 'none' })
} finally {
  await closeContext(context, { config })
  await browser.close()
}

const blockerKinds = readiness.blockers.map((row) => String(row.key).split(':')[0]).sort()
const approvalBlockerStates = readiness.approvalBlockers.reduce<Record<string, number>>((summary, row) => {
  summary[row.state] = (summary[row.state] ?? 0) + 1
  return summary
}, {})
const artifact = {
  database: config.expectedDb,
  period: target.month,
  scope: 'Phosphate July department resolved through the first P-2 selected period',
  actor,
  actionUsed: 'p11.readReadiness',
  readiness: {
    status: readiness.status,
    paymentRun: readiness.paymentRun,
    workflow: readiness.workflow,
    proposeEnabled: readiness.proposeEnabled,
    approveEnabled: readiness.approveEnabled,
    blockerCount: readiness.blockers.length,
    blockerKinds,
    approvalBlockerCount: readiness.approvalBlockers.length,
    approvalBlockerStates,
    noChainSummaryPresent: Boolean(readiness.noChainSummaryText),
  },
  capturedAt: new Date().toISOString(),
}
const output = path.join(config.runDir, 'data/gx-b1-r2-p11-readiness-after-cash-file.json')
mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
writeFileSync(output, `${JSON.stringify(artifact, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(JSON.stringify({ output, status: readiness.status, blockerCount: readiness.blockers.length, approvalBlockerCount: readiness.approvalBlockers.length, proposeEnabled: readiness.proposeEnabled }) + '\n')
