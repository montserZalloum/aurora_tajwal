import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/sql.js'
import { HarnessError, ProductError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/errors.js'
import { e3 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new Error('E-3 post-close probe refuses a non-R03 database.')
process.env.SEED_DEFAULT_PASSWORD = readFileSync('/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03/qa-user-password', 'utf8').trim()
const actor = 'QA-R03-ONBOARD-APP'
const personId = readonlyQuery("SELECT id FROM person WHERE name_ar LIKE '%QA-E01%'", { name: 'c-postclose-e3-person', config }).result.trim()
if (!personId) throw new Error('Read-only QA-E01 identity lookup returned no row.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
try {
  const page = await loginAs(context, actor, config)
  let before: any = null
  let outcome: Record<string, unknown>
  try {
    before = await e3.readContracts(page, { person: 'QA-E01', personId, asOf: '2026-07-31' }, { config, evidence: 'shot', evidenceKey: 'C-POSTCLOSE-E3-contract-before' })
    const contract = before.contracts[0]
    if (!contract?.id) outcome = { outcome: 'no contract row in E-3', classification: 'harness or configuration' }
    else {
      try {
        const amendment = await e3.amendContract(page, {
          person: 'QA-E01', personId, contract: contract.id, newRate: '763.00', effectiveFrom: '2026-07-31', asOf: '2026-07-31',
          reason: 'DERIVED post-close refusal probe; keep QA monthly rate unchanged if the form is accepted.',
        }, { config, evidence: 'shot', evidenceKey: 'C-POSTCLOSE-E3-amend' })
        outcome = { outcome: 'action returned', classification: 'observe response/read-back', status: amendment.status }
      } catch (error) {
        outcome = error instanceof ProductError
          ? { outcome: 'server refusal', classification: 'product response', status: error.status ?? null, kind: error.kind }
          : error instanceof HarnessError
            ? { outcome: 'UI/harness refusal', classification: 'harness or disabled control', kind: error.kind }
            : { outcome: 'no successful action', classification: 'uncertain', kind: error instanceof Error ? error.name : 'unknown' }
        await page.screenshot({ path: `${runDir}/screenshots/C-POSTCLOSE-E3-amend.png`, fullPage: true }).catch(() => undefined)
      }
    }
  } catch (error) {
    outcome = error instanceof ProductError
      ? { outcome: 'read or write refused', classification: 'product response', status: error.status ?? null, kind: error.kind }
      : error instanceof HarnessError
        ? { outcome: 'read/action unavailable', classification: 'harness', kind: error.kind }
        : { outcome: 'read/action unavailable', classification: 'uncertain', kind: error instanceof Error ? error.name : 'unknown' }
    await page.screenshot({ path: `${runDir}/screenshots/C-POSTCLOSE-E3-error.png`, fullPage: true }).catch(() => undefined)
  }
  const result = { database: config.expectedDb, actor, alias: 'QA-E01', month: '2026-07', action: 'amendContract effective 2026-07-31; same monthly value', contractRowsRead: before?.contracts?.length ?? null, ...outcome }
  writeFileSync(`${runDir}/data/c-postclose-e3.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
