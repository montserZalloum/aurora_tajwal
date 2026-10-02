import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/sql.js'
import { t7 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new Error('T-7 midnight decision refuses a non-R03 database.')
process.env.SEED_DEFAULT_PASSWORD = readFileSync('/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03/qa-user-password', 'utf8').trim()
const inventory = JSON.parse(readFileSync('/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03/data/t7-queue-inventory.json', 'utf8'))
const itemId = inventory.inventory.find((item: any) => item.kind === 'midnight_ph_choice')?.uiRows?.[0]?.id
if (!itemId) throw new Error('No R03 midnight-PH choice item exists to decide.')

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-R03-OT-AUTH' })
try {
  const page = await loginAs(context, 'QA-R03-OT-AUTH', config)
  await t7.listQueueByKind(page, { kind: 'midnight_ph_choice', siteCode: 'QA-PHX-R03-S1', siteName: 'QA Phosphate R03 Site' }, { config })
  await t7.openItem(page, { id: itemId }, { config })
  const decision = await t7.decideMidnightPh(page, { source: 'overtime_first', reasonCode: 'RC-13' }, {
    config, evidence: 'full', evidenceKey: 'B-T7-QA-E01-2026-07-10-midnight-ph-basic-first',
  })
  const sql = `SELECT json_build_object('kind',kind,'status',status,'resolution_kind',resolution_kind,'resolved',resolved_at IS NOT NULL,'actor_is_qa_ot_authoriser',resolved_by=(SELECT id FROM user_account WHERE login='QA-R03-OT-AUTH')) FROM review_queue_item WHERE id='${itemId}'`
  const readbackText = readonlyQuery(sql, { name: 'b-t7-r03-midnight-readback', config }).result.trim()
  const result = { actor: 'QA-R03-OT-AUTH', alias: 'QA-E01', entryDate: '2026-07-09', holidayBoundary: '2026-07-10', itemId, choice: 'overtime_first', reasonCode: 'RC-13', httpStatus: decision.status, sqlReadback: readbackText ? JSON.parse(readbackText) : null }
  writeFileSync('/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03/data/t7-midnight-decision.json', `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
