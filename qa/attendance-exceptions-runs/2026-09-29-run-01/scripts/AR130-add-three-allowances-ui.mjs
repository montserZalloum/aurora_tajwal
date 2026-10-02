import { gotoScreen } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1/tools/e2e/dist/index.js'
import { config, openSession, uiStep, writeData } from './AR-lib.mjs'
import { loadPrivateMap } from './AR-private-map.mjs'

const { people } = loadPrivateMap()
const actor = await openSession('U-133')
const output = { aliases: ['C7', 'C4', 'C1'], allowance: { scope: 'personal', amount: '30.0000', validFrom: '2026-08-01', validTo: null, note: 'QP-1 recurring allowance window retest' }, adds: {} }
const stage = (n) => `AR${String(n).padStart(2, '0')}`
async function openE3(alias, asOf = '2026-08-15') {
  const person = people.get(alias)
  if (!person?.jn) throw new Error(`${alias} private map incomplete`)
  await gotoScreen(actor.page, 'E-1', {}, { config })
  await actor.page.getByTestId('e1-search').fill(String(person.jn))
  const employee = actor.page.getByTestId('e1-row').filter({ hasText: String(person.jn) }).first()
  await employee.waitFor({ state: 'visible' })
  await employee.click()
  await actor.page.getByTestId('e1-manage-contracts').click()
  await actor.page.waitForURL((url) => url.pathname === '/employee/contracts')
  await actor.page.getByTestId('e3-as-of').fill(asOf)
  await actor.page.getByTestId('e3-row').first().waitFor({ state: 'visible' })
}
async function contractSummary() {
  return actor.page.getByTestId('e3-row').evaluateAll((rows) => rows.map((row) => {
    const cell = (key) => row.querySelector(`[data-col-key="${key}"]`)?.innerText?.replace(/\s+/g, ' ').trim() ?? ''
    return { attendanceType: cell('att'), rate: cell('rate'), effectiveRange: cell('range'), isPrimary: row.querySelector('[data-testid="e3-primary"]')?.getAttribute('aria-pressed') === 'true', allowanceBadge: cell('allowances') }
  }))
}
try {
  await actor.login(stage(130))
  for (const [index, alias] of ['C7', 'C4', 'C1'].entries()) {
    output.adds[alias] = await uiStep(actor, stage(131 + index), 'E-3', `/employee/contracts?person=<alias>&asOf=2026-08-15`, `Add a recurring personal 30 allowance for ${alias} from 2026-08-01 through E-3.`, 'E-3 saves the allowance on the monthly primary contract with its scope, amount, start date, note, and required reason.', async () => {
      await openE3(alias)
      const person = people.get(alias)
      const rows = actor.page.getByTestId('e3-row')
      const row = rows.filter({ has: actor.page.locator('[data-testid="e3-primary"][aria-pressed="true"]') }).first()
      if (await row.count() === 0) throw new Error(`${alias} has no monthly primary contract row at the selected date.`)
      const before = await contractSummary()
      await row.getByTestId('e3-allowances').click()
      const dialog = actor.page.getByTestId('dialog-e3-allowances')
      await dialog.waitFor({ state: 'visible' })
      await dialog.getByTestId('e3-add-allowance').click()
      const scope = dialog.getByTestId('e3-allowance-scope')
      const scopeOptions = await scope.locator('option').evaluateAll((elements) => elements.map((option) => option.value))
      if (!scopeOptions.includes('personal')) throw new Error('Personal allowance scope is unavailable in E-3.')
      await scope.selectOption('personal')
      await dialog.getByTestId('e3-allowance-amount').fill('30')
      await dialog.getByTestId('e3-allowance-from').fill('2026-08-01')
      await dialog.getByTestId('e3-allowance-note').fill('QP-1 recurring allowance window retest')
      await dialog.getByTestId('e3-allowance-reason').fill(`QP-1 UI retest: recurring personal allowance for ${alias}`)
      const wait = actor.page.waitForResponse((response) => response.request().method() === 'POST' && /allowances/.test(new URL(response.url()).pathname), { timeout: 30000 })
      await dialog.getByTestId('e3-submit-allowance').click()
      const response = await wait
      return { alias, http: response.status(), scope: 'personal', amount: '30.0000', validFrom: '2026-08-01', validTo: null, note: 'QP-1 recurring allowance window retest', contractsBefore: before }
    }, (value) => JSON.stringify(value))
  }
} finally { await actor.close() }
writeData('AR130-add-three-allowances-ui.json', output)
console.log(JSON.stringify(output, null, 2))
