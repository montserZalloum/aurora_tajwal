import { writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { ProductError, HarnessError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/errors.js'
import { p12 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04') throw new Error('July P-12 settlement refuses a non-R04 database.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
function failure(error: unknown) {
  if (error instanceof ProductError) return { type: 'ProductError', kind: error.kind, status: error.status ?? null, message: error.message, payload: error.payload ?? null }
  if (error instanceof HarnessError) return { type: 'HarnessError', kind: error.kind, message: error.message }
  return { type: error instanceof Error ? error.name : 'unknown', message: error instanceof Error ? error.message : String(error) }
}
function safeFields(value: unknown) {
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).filter(([key]) => /status|amount|net|gross|period|channel|created|payable|held|released/i.test(key) && !/id|name|token|iban|account/i.test(key)))
}
try {
  const page = await loginAs(context, 'U-104', config)
  let settlements: unknown[] = []
  let stoppedAt: ReturnType<typeof failure> | null = null
  try {
    const result = await p12.settle(page, { month: '2026-07', aliases: ['QA-E01','QA-E02','QA-E03','QA-E04'] }, { config, evidence: 'shot', evidenceKey: 'R04-p12-cohort-settlement' })
    settlements = result.map((item) => ({ alias: item.person, settlement: safeFields(item.settlement), instruction: safeFields(item.instruction), instructionResponseKeys: Object.keys((item.instruction ?? {}) as object).filter((key) => !/id|name|token|iban|account/i.test(key)) }))
  } catch (error) {
    stoppedAt = failure(error)
  }
  const evidence = { database: config.expectedDb, actor: 'U-104/payroll_accountant', period: '2026-07', settlements, stoppedAt }
  await writeFile(`${config.runDir}/data/p12-settlement-cohort.json`, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(evidence)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
