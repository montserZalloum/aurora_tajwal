import { writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { e9 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('E-9 finalization refuses a non-phosphate QA database.')
const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const batch = 'PHOS-JUL26-OPENING-01'
const controls = [
  { key: 'advances_total', value: '3000.0000' }, { key: 'advances_outstanding_total', value: '1400.0000' },
  { key: 'advances_withheld_total', value: '1600.0000' }, { key: 'withheld_unvouchered_total', value: '0.0000' },
  { key: 'suspense_held_total', value: '0.0000' }, { key: 'ss_registered_wage_total', value: '0.0000' },
  { key: 'hire_date_verified_count', value: '5.0000' }, { key: 'persons_in_batch_count', value: '5.0000' },
  { key: 'in_flight_transfer_count', value: '0.0000' }, { key: 'open_review_item_count', value: '0.0000' },
  { key: 'leave_liability_days:ANNUAL', value: '31.6200' }, { key: 'leave_liability_days:SICK', value: '31.9300' },
]
const browser = await launchBrowser(config)
const payrollContext = await createContext(browser, { config, userId: 'U-104' })
try {
  const payroll = await loginAs(payrollContext, 'U-104', config)
  const verified = await e9.verifyPlan(payroll, {
    batch, sourceRef: 'PHOS-JUL26-E40-ADV-OPEN', note: 'Installment schedule smoke completed; source opening balance rechecked.',
  }, { config })
  const supplied = await e9.supplyControlTotals(payroll, {
    batch, controls, suppliedBy: 'July coverage control source', sourceDocumentKey: 'PHOS-JUL26-OPENING',
  }, { config })
  const reconciled = await e9.reconcileBatch(payroll, { batch }, { config })
  const safe = {
    database: config.expectedDb, batch,
    stages: [
      { action: 'verify E40 opening advance', status: verified.status },
      { action: 'supply E-9 controls', status: supplied.status, controlRows: supplied.controlRows },
      { action: 'reconcile E-9 batch', status: reconciled.status, controls: reconciled.controls },
    ],
  }
  writeFileSync(`${runDir}/data/opening-balance-finalization.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(safe)}\n`)
} finally {
  await closeContext(payrollContext)
  await browser.close()
}
