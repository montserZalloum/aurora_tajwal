import { gotoScreen } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1/tools/e2e/dist/index.js'
import { config, openSession, uiStep, writeData } from './AR-lib.mjs'
import { loadPrivateMap } from './AR-private-map.mjs'

const { people } = loadPrivateMap()
const actor = await openSession('U-104')
const output = { period: '2026-08', paymentVersion: 'latest completed CEM-D02 payment', cases: {} }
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
async function tabInfo() {
  return actor.page.getByTestId('p4-tab').evaluateAll((tabs) => tabs.map((tab, index) => ({ index, primary: tab.innerText.includes('رئيسي'), assembled: tab.innerText.includes('السلب المجمّع للشخص'), selected: tab.getAttribute('aria-selected') === 'true' })))
}
async function allowanceLinesWithTraces() {
  const rows = actor.page.getByTestId('p4-row').filter({ hasText: 'بدل شخصي' })
  const count = await rows.count()
  const result = []
  for (let index = 0; index < count; index++) {
    const row = rows.nth(index)
    const line = (await row.innerText()).replace(/\s+/g, ' ').trim()
    const why = row.locator('button[title="لماذا هذا الرقم؟"]').first()
    if (await why.count() === 0) { result.push({ line, traceAvailable: false, traceSteps: [] }); continue }
    await why.click()
    const list = row.locator('ol li')
    await list.first().waitFor({ state: 'visible', timeout: 20000 })
    const traceSteps = (await list.allInnerTexts()).map((value) => value.replace(/\s+/g, ' ').trim())
    await actor.page.locator('span.fixed.inset-0.z-40').click({ position: { x: 5, y: 5 } }).catch(() => {})
    await list.first().waitFor({ state: 'hidden', timeout: 10000 }).catch(() => {})
    result.push({ line, traceAvailable: true, traceSteps })
  }
  return result
}
async function readSlip(alias, side, stageNo) {
  return uiStep(actor, stage(stageNo), 'P-4', '/payroll/payslip?person=<alias>&period=2026-08&version=<latest>', `Read ${alias}’s ${side} slip allowance line(s) and “لماذا هذا الرقم؟” trace(s).`, 'Personal allowance line amounts match the independent flat calendar-day share; C7 splits over two contracts, C4 carries the full moved window, and C1 shows old/new amounts prorated.', async () => {
    await openPerson(alias)
    const version = await actor.page.getByTestId('p4-version').count() ? (await actor.page.getByTestId('p4-version').locator('option:checked').innerText()).replace(/\s+/g, ' ').trim() : 'single version'
    const tabs = await tabInfo()
    const contracts = tabs.filter((item) => !item.assembled)
    let targetIndex
    if (side === 'predecessor') targetIndex = contracts.find((item) => !item.primary)?.index
    else targetIndex = contracts.find((item) => item.primary)?.index
    if (targetIndex === undefined) throw new Error(`${alias} has no P-4 ${side} contract tab.`)
    await actor.page.getByTestId('p4-tab').nth(targetIndex).click()
    const status = (await actor.page.getByTestId('p4-status').innerText()).replace(/\s+/g, ' ').trim()
    const basicLine = (await actor.page.getByTestId('p4-row').filter({ hasText: 'الأجر الأساسي' }).first().innerText()).replace(/\s+/g, ' ').trim()
    const allowances = await allowanceLinesWithTraces()
    return { alias, side, version, contractTabCount: contracts.length, primary: contracts.find((item) => item.index === targetIndex)?.primary, status, basicLine, personalAllowanceLines: allowances }
  }, (value) => JSON.stringify(value))
}
try {
  await actor.login(stage(164))
  output.cases.C7 = {
    predecessor: await readSlip('C7', 'predecessor', 165),
    successor: await readSlip('C7', 'successor', 166),
  }
  output.cases.C4 = { successor: await readSlip('C4', 'successor', 167) }
  output.cases.C1 = { primary: await readSlip('C1', 'successor', 168) }
} finally { await actor.close() }
writeData('AR164-P4-allowance-results-ui.json', output)
console.log(JSON.stringify(output, null, 2))
