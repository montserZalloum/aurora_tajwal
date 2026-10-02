import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { t6 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new Error('Used-punch T-6 probe refuses a non-R03 database.')
process.env.SEED_DEFAULT_PASSWORD = readFileSync('/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03/qa-user-password', 'utf8').trim()

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-R03-OT-AUTH' })
try {
  const page = await loginAs(context, 'QA-R03-OT-AUTH', config)
  const offers = await t6.readPairOffers(page, { alias: 'QA-E01', date: '2026-07-05' }, {
    config, evidence: 'full', evidenceKey: 'B-T6-used-punch-QA-E01-2026-07-05',
  })
  const knownPair = (JSON.parse(readFileSync(`${runDir}/data/t6-readback.json`, 'utf8')) as any)
    .cases.find((entry: any) => entry.alias === 'QA-E01' && entry.date === '2026-07-05')?.pairs?.[0]
  const safe = {
    actor: 'QA-R03-OT-AUTH',
    method: '@tajwal/e2e/actions t6.readPairOffers; no repair submitted',
    alias: offers.alias,
    date: offers.date,
    knownPairedInEventOffered: knownPair ? offers.inEventIds.includes(knownPair.in_event_id) : null,
    knownPairedOutEventOffered: knownPair ? offers.outEventIds.includes(knownPair.out_event_id) : null,
    offeredInCount: offers.inEventIds.length,
    offeredOutCount: offers.outEventIds.length,
    knownPair: knownPair ? { inEventId: knownPair.in_event_id, outEventId: knownPair.out_event_id } : null,
  }
  writeFileSync(`${runDir}/data/t6-used-punch-probe.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(safe, null, 2)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
