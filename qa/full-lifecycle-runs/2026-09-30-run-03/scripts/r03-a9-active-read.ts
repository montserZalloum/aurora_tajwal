import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/sql.js'
import { a9 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new Error('A-9 verifier refuses a non-R03 database.')
const ruleSet = JSON.parse(readFileSync('/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03/data/a9-july-gate.json', 'utf8')) as { ruleSetId?: string; ruleSet?: string }
if (!ruleSet.ruleSetId || !ruleSet.ruleSet) throw new Error('A-9 preview evidence has no rule-set reference.')
const dbRaw = readonlyQuery(
  `SELECT json_build_object('status',status,'effectiveFrom',effective_from,'effectiveTo',effective_to) FROM rule_set WHERE id='${ruleSet.ruleSetId}'`,
  { name: 'b-a9-active-readback', config },
).result.trim()
if (!dbRaw) throw new Error('The A-9 rule set is absent from the guarded database.')
const db = JSON.parse(dbRaw) as { status: string; effectiveFrom: string; effectiveTo: string | null }
if (db.status !== 'active' || db.effectiveFrom !== '2026-07-01') throw new Error('A-9 database read-back is not active from July 1.')

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-R03-PAYROLL-PROP' })
try {
  const page = await loginAs(context, 'QA-R03-PAYROLL-PROP', config)
  const rows = await a9.readRuleSets(page, {}, { config, evidence: 'shot', evidenceKey: 'B-A9-active-readback' })
  const rowText = rows.map((row) => Object.values(row).join(' ')).join(' ')
  const uiShowsTarget = rowText.includes(ruleSet.ruleSet!)
  const uiShowsActive = /نشط|active/i.test(rowText)
  if (!uiShowsTarget || !uiShowsActive) throw new Error('The owning-role A-9 table does not visibly show the July rule set as active.')
  const verification = {
    database: config.expectedDb,
    actor: 'QA-R03-PAYROLL-PROP',
    uiRows: rows.length,
    uiShowsTarget: true,
    uiShowsActive: true,
    status: db.status,
    effectiveFrom: db.effectiveFrom,
    effectiveTo: db.effectiveTo,
    postActivationDryRun: 'not available: active A-9 detail renders read-only and omits the dry-run control; attempted via shared a9.dryRun action',
  }
  writeFileSync('/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03/data/a9-active-readback.json', `${JSON.stringify(verification, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(verification, null, 2)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
