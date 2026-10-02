import { gotoScreen } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1/tools/e2e/dist/index.js'
import { config, openSession, uiStep, writeData } from './AR-lib.mjs'
import { loadPrivateMap } from './AR-private-map.mjs'

const { people } = loadPrivateMap()
const actor = await openSession('U-104')
const output = { period: '2026-08', baselineAliases: {} }
const stage = (n) => `AR${String(n).padStart(2, '0')}`
async function openPerson(alias) {
  const person = people.get(alias)
  if (!person?.jn) throw new Error(`${alias} private map incomplete`)
  await gotoScreen(actor.page, 'P-4', {}, { config })
  await actor.page.getByTestId('p4-period-month').selectOption('2026-08')
  await actor.page.getByTestId('p4-person-search-input').fill(String(person.jn))
  await actor.page.getByTestId('p4-person-search-option').filter({ hasText: String(person.jn) }).first().click()
  await actor.page.getByTestId('p4-status').waitFor({ state: 'visible', timeout: 30000 })
}
try {
  await actor.login(stage(139))
  for (const [index, alias] of ['C7', 'C4', 'C1'].entries()) {
    output.baselineAliases[alias] = await uiStep(actor, stage(140 + index), 'P-4', '/payroll/payslip?person=<alias>&period=2026-08&version=<latest>', `Read ${alias}’s latest baseline August slip after adding the recurring allowance.`, 'The primary slip shows the 30.0000 personal allowance once before any amendment.', async () => {
      await openPerson(alias)
      const version = await actor.page.getByTestId('p4-version').count() ? (await actor.page.getByTestId('p4-version').locator('option:checked').innerText()).replace(/\s+/g, ' ').trim() : 'single version'
      const tabInfo = await actor.page.getByTestId('p4-tab').evaluateAll((tabs) => tabs.map((tab, tabIndex) => ({ index: tabIndex, primary: tab.innerText.includes('رئيسي'), assembled: tab.innerText.includes('السلب المجمّع للشخص') })))
      const primary = tabInfo.find((item) => item.primary && !item.assembled)
      if (!primary) throw new Error(`P-4 has no primary contract slip tab for ${alias}.`)
      await actor.page.getByTestId('p4-tab').nth(primary.index).click()
      const lineRows = await actor.page.getByTestId('p4-row').filter({ has: actor.page.locator('button[title="لماذا هذا الرقم؟"]') }).evaluateAll((rows) => rows.map((row) => row.innerText.replace(/\s+/g, ' ').trim()))
      const personalAllowanceRows = lineRows.filter((row) => /بدل شخصي|علاوة شخصية|allowance_personal/i.test(row))
      return { alias, version, primary: true, lineRows, personalAllowanceRows }
    }, (value) => JSON.stringify(value))
  }
} finally { await actor.close() }
writeData('AR139-P4-allowance-baseline-ui.json', output)
console.log(JSON.stringify(output, null, 2))
