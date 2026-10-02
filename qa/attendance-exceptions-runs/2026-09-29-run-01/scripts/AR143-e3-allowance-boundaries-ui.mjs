import { gotoScreen } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1/tools/e2e/dist/index.js'
import { config, openSession, uiStep, writeData } from './AR-lib.mjs'
import { loadPrivateMap } from './AR-private-map.mjs'

const { people } = loadPrivateMap()
const actor = await openSession('U-133')
const output = { period: '2026-08', boundary: '2026-08-16', notes: { audit: 'E-3 allowance dialog shows scope, amount, window, and note; reason is recorded on the amend form. No audit-history panel is exposed in this E-3 dialog.' }, cases: {} }
const stage = (n) => `AR${String(n).padStart(2, '0')}`

async function openE3(alias, asOf) {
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

function primaryRow() {
  return actor.page.getByTestId('e3-row').filter({ has: actor.page.locator('[data-testid="e3-primary"][aria-pressed="true"]') }).first()
}

async function contractSummary() {
  return actor.page.getByTestId('e3-row').evaluateAll((rows) => rows.map((row) => {
    const cell = (key) => row.querySelector(`[data-col-key="${key}"]`)?.innerText?.replace(/\s+/g, ' ').trim() ?? ''
    return { attendanceType: cell('att'), rate: cell('rate'), effectiveRange: cell('range'), status: cell('id').includes('منتهٍ') ? 'ended' : 'active', primary: row.querySelector('[data-testid="e3-primary"]')?.getAttribute('aria-pressed') === 'true', allowanceBadge: cell('allowances') }
  }))
}

async function allowanceRows() {
  return actor.page.getByTestId('e3-allowance-row').evaluateAll((rows) => rows.map((row) => {
    const cells = Array.from(row.querySelectorAll('td')).map((cell) => cell.innerText.replace(/\s+/g, ' ').trim())
    return { scope: cells[0] ?? '', amount: cells[1] ?? '', validity: cells[2] ?? '', note: cells[3] ?? '' }
  }))
}

async function readWindow(alias, asOf, stageNo, boundarySide) {
  return uiStep(actor, stage(stageNo), 'E-3', `/employee/contracts?person=<alias>&asOf=${asOf}`, `Reload E-3 for ${alias} as of ${asOf} and read its contract and allowance window.`, 'The predecessor/successor row and recurring allowance fields reflect the correct half-open boundary window.', async () => {
    await openE3(alias, asOf)
    const contracts = await contractSummary()
    const row = primaryRow()
    if (await row.count() === 0) throw new Error(`${alias} has no primary contract row as of ${asOf}.`)
    await row.getByTestId('e3-allowances').click()
    const dialog = actor.page.getByTestId('dialog-e3-allowances')
    await dialog.waitFor({ state: 'visible' })
    const rows = await allowanceRows()
    return { alias, boundarySide, asOf, contracts, allowanceRows: rows, auditHistoryVisible: false }
  }, (value) => JSON.stringify(value))
}

async function amendContract(alias, asOf, effectiveFrom, rate, stageNo) {
  return uiStep(actor, stage(stageNo), 'E-3', `/employee/contracts?person=<alias>&asOf=${asOf}`, `Amend ${alias}’s monthly contract at ${effectiveFrom} through E-3, keeping its rate unchanged.`, 'E-3 closes the predecessor at the effective date and creates a successor with the same assignment and pay rate.', async () => {
    await openE3(alias, asOf)
    const row = primaryRow()
    if (await row.count() === 0) throw new Error(`${alias} has no primary contract row at the amend date.`)
    const displayedRate = await row.locator('[data-col-key="rate"]').innerText()
    if (!displayedRate.includes(rate)) throw new Error(`${alias} displayed pay rate does not match the intended unchanged rate.`)
    await row.getByTestId('e3-amend').click()
    const dialog = actor.page.getByTestId('dialog-amend-contract')
    await dialog.waitFor({ state: 'visible' })
    const memoDate = new Date(`${effectiveFrom}T12:00:00Z`)
    memoDate.setUTCDate(memoDate.getUTCDate() - 1)
    const memo = memoDate.toISOString().slice(0, 10)
    await dialog.getByTestId('e3-amend-memo-date').fill(memo)
    await dialog.getByTestId('e3-amend-effective-from').fill(effectiveFrom)
    await dialog.getByTestId('e3-amend-pay-rate').fill(rate.replace(/,$/, ''))
    await dialog.getByTestId('e3-amend-reason').fill(`QP-1 UI retest: recurring personal allowance across ${effectiveFrom}`)
    const wait = actor.page.waitForResponse((response) => ['POST', 'PUT', 'PATCH'].includes(response.request().method()) && new URL(response.url()).pathname.endsWith('/amend'), { timeout: 30000 })
    await dialog.getByTestId('e3-submit-amend').click()
    const response = await wait
    return { alias, http: response.status(), memoDate: memo, effectiveFrom, unchangedRate: rate, reasonEntered: true }
  }, (value) => JSON.stringify(value))
}

try {
  await actor.login(stage(143))
  output.cases.C7 = {}
  output.cases.C7.amend = await amendContract('C7', '2026-08-15', '2026-08-16', '357.7600', 144)
  output.cases.C7.predecessor = await readWindow('C7', '2026-08-15', 145, 'predecessor')
  output.cases.C7.successor = await readWindow('C7', '2026-08-16', 146, 'successor')

  output.cases.C4 = {}
  output.cases.C4.amend = await amendContract('C4', '2026-07-31', '2026-08-01', '260.0000', 147)
  output.cases.C4.predecessor = await readWindow('C4', '2026-07-31', 148, 'predecessor')
  output.cases.C4.successor = await readWindow('C4', '2026-08-01', 149, 'successor')

  output.cases.C1 = {}
  output.cases.C1.allowanceAmend = await uiStep(actor, stage(150), 'E-3', '/employee/contracts?person=<alias>&asOf=2026-08-15', 'Change C1’s recurring personal allowance from 30 to 40 effective 2026-08-16 in E-3.', 'E-3 closes the old amount window and creates the new amount window at the boundary, retaining the personal scope and note.', async () => {
    await openE3('C1', '2026-08-15')
    const contracts = await contractSummary()
    const row = primaryRow()
    if (await row.count() === 0) throw new Error('C1 has no primary monthly contract at the allowance amend date.')
    await row.getByTestId('e3-allowances').click()
    const allowances = actor.page.getByTestId('dialog-e3-allowances')
    await allowances.waitFor({ state: 'visible' })
    const before = await allowanceRows()
    const target = allowances.getByTestId('e3-allowance-row').filter({ hasText: '30.0000' }).first()
    if (await target.count() === 0) throw new Error('C1 baseline 30 allowance row is missing.')
    await target.getByTestId('e3-allowance-amend').click()
    const dialog = actor.page.getByTestId('dialog-e3-allowance-amend')
    await dialog.waitFor({ state: 'visible' })
    await dialog.getByTestId('e3-allowance-amend-memo-date').fill('2026-08-15')
    await dialog.getByTestId('e3-allowance-amend-effective-from').fill('2026-08-16')
    await dialog.getByTestId('e3-allowance-amend-amount').fill('40')
    await dialog.getByTestId('e3-allowance-amend-reason').fill('QP-1 UI retest: personal allowance increase effective 2026-08-16')
    const wait = actor.page.waitForResponse((response) => response.request().method() === 'POST' && /\/allowances\/[^/]+\/amend$/.test(new URL(response.url()).pathname), { timeout: 30000 })
    await dialog.getByTestId('e3-submit-allowance-amend').click()
    const response = await wait
    return { alias: 'C1', http: response.status(), effectiveFrom: '2026-08-16', oldAmount: '30.0000', newAmount: '40.0000', contracts, before, reasonEntered: true }
  }, (value) => JSON.stringify(value))
  output.cases.C1.predecessorAmount = await readWindow('C1', '2026-08-15', 151, 'old allowance amount')
  output.cases.C1.successorAmount = await readWindow('C1', '2026-08-16', 152, 'new allowance amount')
} finally { await actor.close() }
writeData('AR143-E3-allowance-boundaries-ui.json', output)
console.log(JSON.stringify(output, null, 2))
