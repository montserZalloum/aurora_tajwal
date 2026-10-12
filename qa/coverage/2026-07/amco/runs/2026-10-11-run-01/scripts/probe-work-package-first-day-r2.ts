import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { e3 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { ProductError, HarnessError } from '../../../../../../../tools/e2e/errors.js'

type ContractFixture = { alias: string; person_id: string; contract_id: string; pay_rate: string; effective_from: string }
const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607_r2') throw new Error('The first-day work-package probe requires the guarded r2 DB.')
const fixture = JSON.parse(readFileSync(path.join(config.runDir, 'data/contracts.json'), 'utf8')) as { rows: ContractFixture[] }
const contract = fixture.rows.find(row => row.alias === 'A01')
if (!contract || contract.effective_from !== '2026-07-01') throw new Error('A01 contract fixture is missing or does not start on 2026-07-01.')

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-133' })
let outcome: Record<string, unknown>
try {
  const page = await loginAs(context, 'U-133', config)
  try {
    const result = await e3.amendContract(page, {
      person: 'A01', personId: contract.person_id, contract: contract.contract_id,
      newRate: contract.pay_rate, effectiveFrom: '2026-07-01', memoDate: '2026-10-11', asOf: '2026-07-01',
      reason: 'QA setup probe: attach AMCO July work package from the contract first day',
      workPackage: 'AMCO Housekeeping July 2026 — QA billing package',
    }, { config, evidence: 'full', evidenceKey: 'r2-e3-work-package-first-day-refusal' })
    outcome = { status: 'unexpected_success', result }
  } catch (error) {
    if (error instanceof ProductError) {
      outcome = { status: 'refused', class: 'product', http_status: error.status ?? null, message: error.message, payload: error.payload ?? null }
    } else if (error instanceof HarnessError) {
      outcome = { status: 'harness_failure', class: 'harness', kind: error.kind, message: error.message }
    } else {
      outcome = { status: 'uncertain_failure', class: 'uncertain', message: error instanceof Error ? error.message : String(error) }
    }
  }
} finally {
  await closeContext(context)
  await browser.close()
}
const output = {
  database: config.expectedDb,
  actor: 'U-133/HR',
  action: '@tajwal/e2e/actions e3.amendContract',
  contract_alias: 'A01',
  contract_effective_from: contract.effective_from,
  package_name: 'AMCO Housekeeping July 2026 — QA billing package',
  expected: 'E-3 assigns the package from 2026-07-01 without changing the convention pay rate.',
  outcome,
  evidence: 'r2-e3-work-package-first-day-refusal',
}
const file = path.join(config.runDir, 'data', 'work-package-first-day-probe-r2.json')
mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
writeFileSync(file, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)
