import { gotoScreen } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1/tools/e2e/dist/index.js'
import { config, openSession, uiStep, writeData } from './AR-lib.mjs'
import { loadPrivateMap } from './AR-private-map.mjs'

const { people } = loadPrivateMap()
const actor = await openSession('U-104')
const output = { period: '2026-08', voidStaleA2File: null, settlements: {}, p10: {} }
const stage = (n) => `AR${String(n).padStart(2, '0')}`
async function selectSettlementPerson(alias) {
  const person = people.get(alias)
  if (!person?.jn) throw new Error(`${alias} private map incomplete`)
  await gotoScreen(actor.page, 'P-12', {}, { config })
  await actor.page.getByLabel('الشهر', { exact: true }).first().selectOption('2026-08')
  const input = actor.page.getByTestId('person-picker-input').first()
  await input.fill(String(person.jn))
  await actor.page.getByTestId('person-picker-option').filter({ hasText: String(person.jn) }).first().click()
  await actor.page.waitForTimeout(500)
}
async function assemble(alias, stageNo) {
  return await uiStep(actor, stage(stageNo), 'P-12', '/payroll/settlement-assembly?person=<alias>&period=2026-08', `Assemble ${alias}’s current August payslips in P-12.`, 'The visible P-12 assembly recomputes settlement net and payable from the completed August payment slips.', async () => {
    await selectSettlementPerson(alias)
    const wait = actor.page.waitForResponse((response) => response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/settlements', { timeout: 60000 })
    await actor.page.getByRole('button', { name: 'تجميع قسائم الشخص', exact: true }).click()
    const response = await wait
    let body = null
    try { body = await response.json() } catch {}
    const settlement = body?.settlement ?? {}
    return { alias, http: response.status(), settlementStatus: settlement.status ?? null, period: settlement.period_ref ?? null, net: settlement.net ?? null, netPayable: settlement.net_payable ?? null, payslipCount: Array.isArray(settlement.payslip_ids) ? settlement.payslip_ids.length : null }
  }, (value) => JSON.stringify(value))
}
async function settleIfAvailable(alias, stageNo) {
  return await uiStep(actor, stage(stageNo), 'P-12', '/payroll/settlement-assembly?person=<alias>&period=2026-08', `Read P-12 instruction-approval state for ${alias}.`, 'The settlement is already current; if P-12 offers an enabled approval action, it creates or refreshes the payment instruction through the UI.', async () => {
    const button = actor.page.getByRole('button', { name: 'اعتماد تعليمة الصرف', exact: true })
    const visible = await button.count() > 0 && await button.first().isVisible().catch(() => false)
    const enabled = visible && await button.first().isEnabled().catch(() => false)
    if (!enabled) return { alias, settleAttempted: false, buttonVisible: visible, buttonEnabled: enabled, reason: 'P-12 already shows a settled/current instruction state.' }
    const wait = actor.page.waitForResponse((response) => response.request().method() === 'POST' && /^\/api\/settlements\/[^/]+\/settle$/.test(new URL(response.url()).pathname), { timeout: 60000 })
    await button.first().click()
    const response = await wait
    let body = null
    try { body = await response.json() } catch {}
    const settlement = body?.settlement ?? {}
    return { alias, settleAttempted: true, http: response.status(), settlementStatus: settlement.status ?? null, net: settlement.net ?? null, netPayable: settlement.net_payable ?? null, instructionPresent: Boolean(body?.payment_instruction_id) }
  }, (value) => JSON.stringify(value))
}
async function p10Read(alias, stageNo, channelLabel) {
  return await uiStep(actor, stage(stageNo), 'P-10', `/payroll/disbursement?period=2026-08&channel=<mapped>`, `Read ${alias}’s August instruction amount on P-10.`, 'The instruction amount equals the current settlement net payable, shown to the payment rail’s two-decimal precision.', async () => {
    await gotoScreen(actor.page, 'P-10', {}, { config })
    await actor.page.getByTestId('p10-scope').selectOption('2026-08')
    await actor.page.getByTestId('p10-channel-tab').filter({ hasText: channelLabel }).first().click()
    const map = loadPrivateMap()
    const rows = await actor.page.getByTestId('p10-row').evaluateAll((elements) => elements.map((row) => ({ id: row.getAttribute('data-row-key'), amount: row.querySelector('[data-col-key="amount"]')?.textContent?.replace(/\s+/g, ' ').trim() ?? '', status: row.querySelector('[data-col-key="status"]')?.textContent?.replace(/\s+/g, ' ').trim() ?? '' })))
    const matched = rows.map((row) => ({ alias: map.instructionToAlias.get(row.id)?.alias ?? 'unmapped', channel: map.instructionToAlias.get(row.id)?.channel ?? null, amount: row.amount, status: row.status })).filter((row) => row.alias === alias)
    return { alias, channelLabel, rows: matched }
  }, (value) => JSON.stringify(value))
}

try {
  await actor.login(stage(119))
  output.voidStaleA2File = await uiStep(actor, stage(120), 'P-10', '/payroll/disbursement?period=2026-08&channel=cash', 'Void the generated, stale August cash file that still holds A2’s pre-retest instruction.', 'The UI shows a generated stale file, transmit disabled, and void available; voiding detaches the file and synchronizes its untransmitted instructions.', async () => {
    await gotoScreen(actor.page, 'P-10', {}, { config })
    await actor.page.getByTestId('p10-scope').selectOption('2026-08')
    await actor.page.getByTestId('p10-channel-tab').filter({ hasText: 'نقداً' }).first().click()
    await actor.page.getByTestId('p10-stale-file').waitFor({ state: 'visible', timeout: 20000 })
    await actor.page.getByTestId('p10-void-file').waitFor({ state: 'visible', timeout: 20000 })
    await actor.page.waitForTimeout(500)
    const before = { staleCallout: await actor.page.getByTestId('p10-stale-file').isVisible().catch(() => false), transmitDisabled: await actor.page.getByTestId('p10-transmit-file').isDisabled().catch(() => null), voidVisible: await actor.page.getByTestId('p10-void-file').isVisible().catch(() => false) }
    if (!before.staleCallout || !before.transmitDisabled || !before.voidVisible) throw new Error('P-10 stale generated file guard did not match the precheck; no file action taken.')
    await actor.page.getByTestId('p10-void-file').click()
    const select = actor.page.locator('.fixed.inset-0.z-50 select').last()
    await select.waitFor({ state: 'visible' })
    await actor.page.waitForFunction(() => Array.from(document.querySelectorAll('.fixed.inset-0.z-50 select option')).some((option) => option.value))
    const options = await select.locator('option').evaluateAll((elements) => elements.map((option) => ({ value: option.value, label: option.textContent?.trim() ?? '' })).filter((option) => option.value))
    const reason = options.find((option) => option.label.includes('تعليق صرف')) ?? options[0]
    await select.selectOption(reason.value)
    const confirm = actor.page.getByRole('button', { name: 'تأكيد الإلغاء', exact: true })
    const confirmDisabledWithoutReason = await confirm.isDisabled()
    const wait = actor.page.waitForResponse((response) => response.request().method() === 'POST' && /\/void$/.test(new URL(response.url()).pathname), { timeout: 30000 })
    await confirm.click()
    const response = await wait
    await actor.page.waitForTimeout(900)
    return { before, reason: reason.label, confirmDisabledWithoutReason, http: response.status(), staleAfter: await actor.page.getByTestId('p10-stale-file').isVisible().catch(() => false), voidAfter: await actor.page.getByTestId('p10-void-file').isVisible().catch(() => false) }
  }, (value) => JSON.stringify(value))

  output.settlements.A2 = await assemble('A2', 121)
  output.settlements.A2Instruction = await settleIfAvailable('A2', 122)
  output.settlements.B2 = await assemble('B2', 123)
  output.settlements.B2Instruction = await settleIfAvailable('B2', 124)
  output.p10.A2 = await p10Read('A2', 125, 'نقداً')
  output.p10.B2 = await p10Read('B2', 126, 'شركة صرافة')
} finally { await actor.close() }
writeData('AR119-A2-B2-P12-P10-downstream.json', output)
console.log(JSON.stringify(output, null, 2))
