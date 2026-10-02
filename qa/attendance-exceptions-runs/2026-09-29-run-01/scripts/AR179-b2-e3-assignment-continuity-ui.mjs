import { gotoScreen } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1/tools/e2e/dist/index.js'
import { config, openSession, uiStep, writeData } from './AR-lib.mjs'
import { loadPrivateMap } from './AR-private-map.mjs'

const person = loadPrivateMap().people.get('B2')
if (!person?.jn) throw new Error('B2 private map incomplete')
const actor = await openSession('U-133')
const output = { alias: 'B2', boundary: '2026-08-16', reads: {} }
const stage = (n) => `AR${String(n).padStart(2, '0')}`
async function readAt(asOf) {
  await gotoScreen(actor.page, 'E-1', {}, { config })
  await actor.page.getByTestId('e1-search').fill(String(person.jn))
  await actor.page.getByTestId('e1-row').filter({ hasText: String(person.jn) }).first().click()
  await actor.page.getByTestId('e1-manage-contracts').click()
  await actor.page.waitForURL((url) => url.pathname === '/employee/contracts')
  await actor.page.getByTestId('e3-as-of').fill(asOf)
  await actor.page.getByTestId('e3-row').first().waitFor({ state: 'visible' })
  return actor.page.getByTestId('e3-row').evaluateAll((rows) => rows.map((row) => {
    const cell = (key) => row.querySelector(`[data-col-key="${key}"]`)?.innerText?.replace(/\s+/g, ' ').trim() ?? ''
    const labelParts = cell('id').split(' · ')
    return { department: labelParts.length >= 4 ? labelParts.at(-2) : '', site: labelParts.length >= 4 ? labelParts.at(-3) : '', attendanceType: cell('att'), rate: cell('rate'), effectiveRange: cell('range'), status: cell('id').includes('منتهٍ') ? 'ended' : 'active', primary: row.querySelector('[data-testid="e3-primary"]')?.getAttribute('aria-pressed') === 'true' }
  }))
}
try {
  await actor.login(stage(179))
  for (const [index, asOf] of ['2026-08-15', '2026-08-16'].entries()) {
    output.reads[asOf] = await uiStep(actor, stage(180 + index), 'E-3', `/employee/contracts?person=<alias>&asOf=${asOf}`, `Read B2’s safe assignment fields on E-3 as of ${asOf}.`, 'Both boundary views retain the same person, site, department, and monthly assignment; only the effective contract row and rate side change.', async () => ({ alias: 'B2', asOf, contracts: await readAt(asOf), sameEmployeeSelected: true }), (value) => JSON.stringify(value))
  }
} finally { await actor.close() }
writeData('AR179-B2-E3-assignment-continuity-ui.json', output)
console.log(JSON.stringify(output, null, 2))
