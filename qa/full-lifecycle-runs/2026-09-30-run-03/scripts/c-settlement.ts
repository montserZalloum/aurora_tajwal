import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { p12, p10 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new Error('Settlement refuses a non-R03 database.')
process.env.SEED_DEFAULT_PASSWORD = readFileSync('/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03/qa-user-password', 'utf8').trim()
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-R03-PAYROLL-PROP' })
try {
  const page = await loginAs(context, 'QA-R03-PAYROLL-PROP', config)
  const settlements = await p12.settle(page, { month: '2026-07', aliases: ['QA-E01'] }, { config, evidence: 'shot', evidenceKey: 'C-P12-E01-settlement' })
  if (settlements.length !== 1) throw new Error(`Expected one settlement, got ${settlements.length}.`)
  const banks = await p10.readInstructions(page, { scope: '2026-07', channel: 'bank' }, { config, evidence: 'shot', evidenceKey: 'C-P10-bank-instructions-before-channel-data' })
  const settle = settlements[0]!.settlement as Record<string, unknown>
  const instruction = settlements[0]!.instruction as Record<string, unknown>
  const result = {
    database: config.expectedDb,
    period: '2026-07',
    alias: 'QA-E01',
    action: 'P-12 assembly and payment instruction via UI actions',
    settlement: Object.fromEntries(Object.entries(settle).filter(([key]) => /status|amount|net|gross|period|created/i.test(key) && !/id|name|token/i.test(key))),
    instruction: Object.fromEntries(Object.entries(instruction).filter(([key]) => /status|amount|channel|period|created/i.test(key) && !/id|name|iban|account|token/i.test(key))),
    instructionResponseKeys: Object.keys(instruction).filter((key) => !/iban|account|name|token/i.test(key)),
    visibleBankInstructionRows: banks.rows.length,
  }
  writeFileSync(`${runDir}/data/c-p12-settlement.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
