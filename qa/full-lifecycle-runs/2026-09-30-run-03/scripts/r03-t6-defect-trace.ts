import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { t6 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new Error('T-6 defect trace refuses a non-R03 database.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-R03-OT-AUTH' })
try {
  const page = await loginAs(context, 'QA-R03-OT-AUTH', config)
  const result = await t6.readPunchesForPersonDay(page, { alias: 'QA-E04', date: '2026-07-22' }, {
    config, evidence: 'full', evidenceKey: 'B-R03-002-E04-noise-out-reused',
  })
  const out = result.rows.find((row: any) => row.punch_state === 'check_out') as any
  const inPunch = result.rows.find((row: any) => row.punch_state === 'check_in' && row.cleaning_state === 'kept') as any
  const linked = result.pairs.some((pair: any) => pair.out_event_id === out?.id && pair.in_event_id === inPunch?.id)
  process.stdout.write(JSON.stringify({ alias: result.alias, date: result.date, keptInAt: inPunch?.punched_at, linkedOutAt: out?.punched_at, outCleaningState: out?.cleaning_state, linked, pairs: result.pairs.length }, null, 2) + '\n')
} finally {
  await closeContext(context)
  await browser.close()
}
