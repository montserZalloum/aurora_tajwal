import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { t7 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new Error('T-7 midnight inspector refuses a non-R03 database.')
process.env.SEED_DEFAULT_PASSWORD = readFileSync('/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03/qa-user-password', 'utf8').trim()
const inventory = JSON.parse(readFileSync('/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03/data/t7-queue-inventory.json', 'utf8'))
const itemId = inventory.inventory.find((item: any) => item.kind === 'midnight_ph_choice')?.uiRows?.[0]?.id
if (!itemId) throw new Error('No R03 midnight-PH choice item exists to inspect.')

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-R03-OT-AUTH' })
try {
  const page = await loginAs(context, 'QA-R03-OT-AUTH', config)
  await t7.listQueueByKind(page, { kind: 'midnight_ph_choice', siteCode: 'QA-PHX-R03-S1', siteName: 'QA Phosphate R03 Site' }, { config })
  const detail = await t7.openItem(page, { id: itemId }, { config, evidence: 'shot', evidenceKey: 'B-T7-QA-E01-midnight-ph-open' })
  await page.getByTestId('t7-midnight-ph-candidate-basic_first').click()
  const reasonSelect = page.getByTestId('t7-midnight-ph-reason')
  const reasonOptions = await reasonSelect.locator('option').evaluateAll(options => options.map(option => ({ value: option.getAttribute('value'), label: option.textContent?.trim() ?? '' })).filter(option => option.value))
  const serialized = JSON.stringify(detail)
  const result = {
    actor: 'QA-R03-OT-AUTH', itemId,
    kind: detail.kind, status: detail.status,
    alias: serialized.match(/QA-E0[1-4]/)?.[0] ?? null,
    dates: [...new Set(serialized.match(/2026-07-\d{2}/g) ?? [])],
    candidateKeys: Object.keys(detail.candidates ?? {}),
    selectedCandidateForInspection: 'basic_first; no decision submitted',
    reasonOptions,
  }
  writeFileSync('/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03/data/t7-midnight-inspection.json', `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
