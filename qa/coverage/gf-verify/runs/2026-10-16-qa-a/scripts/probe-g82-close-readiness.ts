import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p11, p12 } from '../../../../../../tools/e2e/actions/index.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfva_maint05_settled') throw new Error('G-82 readiness probe is restricted to the guarded Maint clone.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-MAINT05-PAYROLL' })
try {
  const page = await loginAs(context, 'QA-MAINT05-PAYROLL', config)
  const closeReadiness = await p11.readReadiness(page, { month: '2026-05', scope: 'Maintenance' }, { config })
  const settleReadiness = await p12.readRunReadiness(page, { person: '90015', month: '2026-05' }, { config })
  const output = {
    gap: 'G-82',
    database: config.expectedDb,
    month: '2026-05',
    p11: {
      status: closeReadiness.status,
      blockers: closeReadiness.blockers.length,
      approvalBlockers: closeReadiness.approvalBlockers.map((item) => ({ state: item.state, entryDate: item.entryDate,
        station: item.station, workerCount: item.workerCount, structuralReason: item.structuralReason })),
      proposeEnabled: closeReadiness.proposeEnabled,
      approveEnabled: closeReadiness.approveEnabled,
      paymentRun: closeReadiness.paymentRun,
    },
    p12: {
      readinessVisible: settleReadiness.readinessVisible,
      assembleEnabled: settleReadiness.assembleEnabled,
      settleEnabled: settleReadiness.settleEnabled,
    },
  }
  const dir = path.join(config.runDir, 'data')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  writeFileSync(path.join(dir, 'g82-close-readiness.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify({ p11Status: output.p11.status, blockers: output.p11.blockers,
    approvalBlockers: output.p11.approvalBlockers.length, proposeEnabled: output.p11.proposeEnabled,
    approveEnabled: output.p11.approveEnabled, p12AssembleEnabled: output.p12.assembleEnabled,
    p12SettleEnabled: output.p12.settleEnabled })}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
