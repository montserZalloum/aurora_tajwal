import { gotoScreen } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1/tools/e2e/dist/index.js'
import { config, openSession, uiStep, writeData } from './AR-lib.mjs'
import { loadPrivateMap } from './AR-private-map.mjs'

const people = loadPrivateMap().people
const actor = await openSession('U-104')
const output = { period: '2026-08', people: {} }
const stage = (n) => `AR${String(n).padStart(2, '0')}`
async function openPerson(alias) {
  const p = people.get(alias)
  if (!p?.jn) throw new Error(`${alias} private map incomplete`)
  await gotoScreen(actor.page, 'P-4', {}, { config })
  await actor.page.getByTestId('p4-period-month').selectOption('2026-08')
  const input = actor.page.getByTestId('p4-person-search-input')
  await input.fill(String(p.jn))
  await actor.page.getByTestId('p4-person-search-option').filter({ hasText: String(p.jn) }).first().click()
  await actor.page.getByTestId('p4-status').waitFor({ state: 'visible', timeout: 30000 })
}
async function tabs() {
  return actor.page.getByTestId('p4-tab').evaluateAll((elements) => elements.map((tab, index) => {
    const text = tab.innerText.replace(/\s+/g, ' ').trim()
    return { index, primary: text.includes('رئيسي'), assembled: text.includes('السلب المجمّع للشخص'), selected: tab.getAttribute('aria-selected') === 'true' }
  }))
}
async function readB2Side(side) {
  return uiStep(actor, side === 'predecessor' ? stage(105) : stage(106), 'P-4', '/payroll/payslip?person=<alias>&period=2026-08', `Read B2’s ${side} slip and its “لماذا هذا الرقم؟” traces.`, 'The two contract slips match the independent basic-pay calculations; employee SS posts only on the successor primary slip.', async () => {
    await openPerson('B2')
    const info = await tabs()
    const contractTabs = info.filter((item) => !item.assembled)
    const primary = contractTabs.find((item) => item.primary)
    if (contractTabs.length !== 2 || !primary) throw new Error('Expected two B2 contract tabs with one primary marker')
    const targetIndex = side === 'successor' ? primary.index : contractTabs.find((item) => !item.primary).index
    await actor.page.getByTestId('p4-tab').nth(targetIndex).click()
    const basicRow = actor.page.getByTestId('p4-row').filter({ hasText: 'الأجر الأساسي' }).first()
    await basicRow.waitFor({ state: 'visible', timeout: 25000 })
    const basicLine = (await basicRow.innerText()).replace(/\s+/g, ' ').trim()
    const why = basicRow.locator('button[title="لماذا هذا الرقم؟"]').first()
    await why.click()
    const trace = basicRow.locator('ol li')
    await trace.first().waitFor({ state: 'visible', timeout: 20000 })
    const basicTraceSteps = (await trace.allInnerTexts()).map((value) => value.replace(/\s+/g, ' ').trim())
    const lineRows = await actor.page.getByTestId('p4-row').filter({ has: actor.page.locator('button[title="لماذا هذا الرقم؟"]') }).evaluateAll((rows) => rows.map((row) => row.innerText.replace(/\s+/g, ' ').trim()))
    const employeeSsLine = lineRows.find((row) => row.includes('حصة العامل')) ?? null
    const status = (await actor.page.getByTestId('p4-status').innerText()).replace(/\s+/g, ' ').trim()
    return { alias: 'B2', side, contractTabIndex: targetIndex, primary: side === 'successor', status, basicLine, basicTraceSteps, employeeSsLine, allowanceLines: lineRows.filter((row) => row.includes('بدل')), allLineRows: lineRows }
  }, (value) => JSON.stringify(value))
}

try {
  await actor.login(stage(103))
  output.people.B2 = { overview: await uiStep(actor, stage(104), 'P-4', '/payroll/payslip?person=<alias>&period=2026-08', 'Read the current August payment version overview for B2.', 'P-4 shows two contract-slip tabs, one primary successor, and the current payment version.', async () => {
    await openPerson('B2')
    const version = await actor.page.getByTestId('p4-version').count() ? (await actor.page.getByTestId('p4-version').locator('option:checked').innerText()).replace(/\s+/g, ' ').trim() : 'single version'
    const before = await tabs()
    const contractTabs = before.filter((item) => !item.assembled)
    const assembled = before.find((item) => item.assembled)
    if (assembled) await actor.page.getByTestId('p4-tab').nth(assembled.index).click()
    const slipCards = await actor.page.getByTestId('p4-row').evaluateAll((rows) => rows.filter((row) => row.querySelector('.micro') && row.innerText.includes('استحقاق')).map((row) => ({ primary: row.innerText.includes('العقد الرئيسي'), amounts: row.innerText.match(/\d+[,.]\d{2,4}/g) ?? [] })))
    return { version, contractSlipTabCount: contractTabs.length, primarySlipTabCount: contractTabs.filter((item) => item.primary).length, assembledTabVisible: Boolean(assembled), slipCards }
  }, (value) => JSON.stringify(value)) }
  output.people.B2.predecessor = await readB2Side('predecessor')
  output.people.B2.successor = await readB2Side('successor')
  output.people.B4 = await uiStep(actor, stage(108), 'P-4', '/payroll/payslip?person=<alias>&period=2026-08', 'Read B4’s current post-amend August slip and check its recurring-allowance line.', 'The current version shows whether the allowance remains on the ended pre-fix contract or is absent from the successor slip.', async () => {
    await openPerson('B4')
    const info = await tabs()
    const contractTabs = info.filter((item) => !item.assembled)
    const primary = contractTabs.find((item) => item.primary)
    if (!primary) throw new Error('Expected a primary B4 contract tab')
    await actor.page.getByTestId('p4-tab').nth(primary.index).click()
    const rows = await actor.page.getByTestId('p4-row').filter({ has: actor.page.locator('button[title="لماذا هذا الرقم؟"]') }).evaluateAll((elements) => elements.map((row) => row.innerText.replace(/\s+/g, ' ').trim()))
    return { alias: 'B4', versionTabCount: contractTabs.length, primary: true, status: (await actor.page.getByTestId('p4-status').innerText()).replace(/\s+/g, ' ').trim(), basicLine: rows.find((row) => row.includes('الأجر الأساسي')) ?? null, allowanceLines: rows.filter((row) => row.includes('بدل')), employeeSsLine: rows.find((row) => row.includes('حصة العامل')) ?? null }
  }, (value) => JSON.stringify(value))
} finally { await actor.close() }
writeData('AR103-P4-B2-and-B4-ui.json', output)
console.log(JSON.stringify(output, null, 2))
