import { gotoScreen } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1/tools/e2e/dist/index.js'
import { openSession, uiStep, writeData } from './AR-lib.mjs'
import { loadPrivateMap } from './AR-private-map.mjs'

const p = loadPrivateMap().people.get('B2')
if (!p?.jn) throw new Error('B2 private map incomplete')
const actor = await openSession('U-133')
const output = { alias: 'B2', boundary: '2026-08-16', reads: {} }
const stage = (n) => `AR${String(n).padStart(2, '0')}`

async function openE3(asOf) {
  await gotoScreen(actor.page, 'E-1', {}, { config: (await import('./AR-lib.mjs')).config })
  await actor.page.getByTestId('e1-search').fill(String(p.jn))
  const employee = actor.page.getByTestId('e1-row').filter({ hasText: String(p.jn) }).first()
  await employee.waitFor({ state: 'visible' })
  await employee.click()
  await actor.page.getByTestId('e1-manage-contracts').click()
  await actor.page.waitForURL((url) => url.pathname === '/employee/contracts')
  await actor.page.getByTestId('e3-as-of').fill(asOf)
  await actor.page.getByTestId('e3-row').first().waitFor({ state: 'visible' })
}

try {
  await actor.login(stage(91))
  for (const [index, asOf] of ['2026-08-15', '2026-08-16'].entries()) {
    const stageId = stage(92 + index)
    output.reads[asOf] = await uiStep(actor, stageId, 'E-3', `/employee/contracts?person=<alias>&asOf=${asOf}`, `Reload E-3 and read B2’s contract row as of ${asOf}.`, 'The predecessor covers dates before the boundary and ends on 2026-08-16; the successor starts on that date at the amended rate.', async () => {
      await openE3(asOf)
      const contracts = await actor.page.getByTestId('e3-row').evaluateAll((rows) => rows.map((row) => {
        const cell = (key) => row.querySelector(`[data-col-key="${key}"]`)?.innerText?.replace(/\s+/g, ' ').trim() ?? ''
        return { attendanceType: cell('att'), rate: cell('rate'), effectiveRange: cell('range'), status: cell('id').includes('منتهٍ') ? 'ended' : 'active', primary: row.querySelector('[data-testid="e3-primary"]')?.getAttribute('aria-pressed') === 'true', allowanceBadge: cell('allowances') }
      }))
      return { alias: 'B2', asOf, contracts }
    }, (value) => JSON.stringify(value))
  }
} finally { await actor.close() }
writeData('AR91-B2-E3-boundary-ui.json', output)
console.log(JSON.stringify(output, null, 2))
