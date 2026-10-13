import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/browser.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/auth.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/config.js'
import { p4 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/actions/index.js'

const config = loadConfig()
assert.equal(config.expectedDb, 'tajwal_qa_gx_b1r2')
const runDir = config.runDir
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-GX-QB1-PAYROLL' })
try {
  const page = await loginAs(context, 'QA-GX-QB1-PAYROLL', config)
  const payslip = await p4.readPayslip(page, { person: 'موظف اختبار E25', month: '2026-07' }, { config, evidence: 'none' })
  const output = {
    database: config.expectedDb,
    actor: 'QA-GX-QB1-PAYROLL',
    alias: 'E25',
    period: '2026-07',
    uiVersionValue: payslip.version,
    uiStatus: payslip.status,
    uiNet: payslip.net,
    uiAdjustmentLines: payslip.lines.filter((line) => line.type.includes('تسوية')).map(({ id, amount }) => ({ id, amount })),
    actionUsed: 'p4.readPayslip',
    readOnly: true,
  }
  mkdirSync(path.join(runDir, 'data'), { recursive: true })
  writeFileSync(path.join(runDir, 'data/gx-b1-r2-p7-stale-slip-ui-version.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(output)}\n`)
} finally {
  await closeContext(context, { config })
  await browser.close()
}
