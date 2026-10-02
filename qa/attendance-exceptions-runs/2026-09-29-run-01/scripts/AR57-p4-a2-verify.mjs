import { gotoScreen } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1/tools/e2e/dist/index.js'
import { config, openSession, uiStep, writeData } from './AR-lib.mjs'
import { loadPrivateMap } from './AR-private-map.mjs'
const p = loadPrivateMap().people.get('A2')
const actor = await openSession('U-104')
const output = { alias: 'A2', period: '2026-08' }
const stage = (n) => `AR${String(n).padStart(2, '0')}`
async function openA2() {
  await gotoScreen(actor.page, 'P-4', {}, { config })
  await actor.page.getByTestId('p4-period-month').selectOption('2026-08')
  const input = actor.page.getByTestId('p4-person-search-input')
  await input.fill(String(p.jn))
  await actor.page.getByTestId('p4-person-search-option').filter({ hasText: String(p.jn) }).first().click()
  await actor.page.getByTestId('p4-status').waitFor({ state: 'visible', timeout: 30000 })
}
async function tabInfo() {
  return actor.page.getByTestId('p4-tab').evaluateAll((tabs) => tabs.map((tab, index) => {
    const text = tab.innerText.replace(/\s+/g, ' ').trim()
    return { index, primary: text.includes('رئيسي'), assembled: text.includes('السلب المجمّع للشخص'), selected: tab.getAttribute('aria-selected') === 'true' }
  }))
}
async function traceRows(row) {
  const button = row.locator('button[title="لماذا هذا الرقم؟"]').first()
  if (await row.locator('button[title="لماذا هذا الرقم؟"]').count() === 0) return []
  await button.click()
  const list = row.locator('ol li')
  await list.first().waitFor({ state: 'visible', timeout: 20000 })
  const steps = await list.allInnerTexts()
  return steps.map((value) => value.replace(/\s+/g, ' ').trim())
}
try {
  await actor.login(stage(74))
  output.overview = await uiStep(actor, stage(75), 'P-4', '/payroll/payslip?person=<alias>&period=2026-08', 'Read the current August version overview for A2 after the new payment run.', 'P-4 shows two contract-slip tabs, one assembled-person tab, and the current payment version.', async () => {
    await openA2()
    const version = await actor.page.getByTestId('p4-version').count() ? (await actor.page.getByTestId('p4-version').locator('option:checked').innerText()).replace(/\s+/g, ' ').trim() : 'single version'
    const before = await tabInfo()
    const contractTabs = before.filter((item) => !item.assembled)
    const assembled = before.find((item) => item.assembled)
    if (assembled) await actor.page.getByTestId('p4-tab').nth(assembled.index).click()
    const slipCards = await actor.page.getByTestId('p4-row').evaluateAll((rows) => rows.filter((row) => row.querySelector('.micro') && row.innerText.includes('استحقاق')).map((row) => ({ primary: row.innerText.includes('العقد الرئيسي'), amounts: row.innerText.match(/\d+[,.]\d{2,4}/g) ?? [] })))
    return { version, contractSlipTabCount: contractTabs.length, assembledTabVisible: Boolean(assembled), primarySlipTabCount: contractTabs.filter((item) => item.primary).length, slipCards }
  }, (value) => JSON.stringify(value))
  output.contracts = {}
  for (const side of ['predecessor', 'successor']) {
    const stageNo = side === 'predecessor' ? 76 : 77
    output.contracts[side] = await uiStep(actor, stage(stageNo), 'P-4', '/payroll/payslip?person=<alias>&period=2026-08', `Read the ${side} August contract slip and open its “لماذا هذا الرقم؟” traces.`, 'The selected contract slip shows its basic line and trace; only the successor primary slip carries employee social security.', async () => {
      await openA2()
      const tabs = await tabInfo()
      const contractTabs = tabs.filter((item) => !item.assembled)
      const primaryIndex = contractTabs.find((item) => item.primary)?.index
      if (contractTabs.length !== 2 || primaryIndex === undefined) throw new Error('Expected two contract tabs with one primary marker')
      const targetIndex = side === 'successor' ? primaryIndex : contractTabs.find((item) => !item.primary).index
      await actor.page.getByTestId('p4-tab').nth(targetIndex).click()
      const basicRow = actor.page.getByTestId('p4-row').filter({ hasText: 'الأجر الأساسي' }).first()
      await basicRow.waitFor({ state: 'visible', timeout: 25000 })
      const basicLine = (await basicRow.innerText()).replace(/\s+/g, ' ').trim()
      const basicTraceSteps = await traceRows(basicRow)
      const allLineRows = await actor.page.getByTestId('p4-row').filter({ has: actor.page.locator('button[title="لماذا هذا الرقم؟"]') }).evaluateAll((rows) => rows.map((row) => row.innerText.replace(/\s+/g, ' ').trim()))
      const employeeSsLine = allLineRows.find((row) => row.includes('حصة العامل')) ?? null
      const status = (await actor.page.getByTestId('p4-status').innerText()).replace(/\s+/g, ' ').trim()
      return { side, contractTabIndex: targetIndex, primary: side === 'successor', status, basicLine, basicTraceSteps, employeeSsLine, allLineRows }
    }, (value) => JSON.stringify(value))
  }
} finally { await actor.close() }
writeData('AR74-A2-p4-ui.json', output)
console.log(JSON.stringify(output, null, 2))
