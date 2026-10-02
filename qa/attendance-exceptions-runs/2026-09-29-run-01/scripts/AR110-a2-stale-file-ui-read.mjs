import { gotoScreen } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1/tools/e2e/dist/index.js'
import { config, openSession, uiStep, writeData } from './AR-lib.mjs'
import { loadPrivateMap } from './AR-private-map.mjs'

const actor = await openSession('U-104')
const output = {}
const stage = (n) => `AR${String(n).padStart(2, '0')}`
try {
  await actor.login(stage(109))
  output.p10 = await uiStep(actor, stage(110), 'P-10', '/payroll/disbursement?period=2026-08&channel=cash', 'Read the current August cash instruction file before downstream reconciliation.', 'A2’s row remains in a generated, non-transmitted cash file and the P-10 stale-file state is visible.', async () => {
    await gotoScreen(actor.page, 'P-10', {}, { config })
    await actor.page.getByTestId('p10-scope').selectOption('2026-08')
    const tabs = await actor.page.getByTestId('p10-channel-tab').evaluateAll((elements) => elements.map((el) => ({ label: el.innerText.replace(/\s+/g, ' ').trim(), channel: el.getAttribute('data-channel') ?? el.getAttribute('data-key') ?? '' })))
    await actor.page.getByTestId('p10-channel-tab').filter({ hasText: 'نقداً' }).first().click()
    const map = loadPrivateMap()
    const rows = await actor.page.getByTestId('p10-row').evaluateAll((elements) => elements.map((row) => ({ id: row.getAttribute('data-row-key'), amount: row.querySelector('[data-col-key="amount"]')?.textContent?.replace(/\s+/g, ' ').trim() ?? '', status: row.querySelector('[data-col-key="status"]')?.textContent?.replace(/\s+/g, ' ').trim() ?? '' })))
    const aliasRows = rows.map((row) => ({ alias: map.instructionToAlias.get(row.id)?.alias ?? 'unmapped', channel: map.instructionToAlias.get(row.id)?.channel ?? null, amount: row.amount, status: row.status })).filter((row) => ['A2', 'B2'].includes(row.alias))
    return { period: '2026-08', tabs, staleCallout: await actor.page.getByTestId('p10-stale-file').isVisible().catch(() => false), downloadVisible: await actor.page.getByTestId('p10-download').isVisible().catch(() => false), transmitVisible: await actor.page.getByTestId('p10-transmit-file').isVisible().catch(() => false), transmitDisabled: await actor.page.getByTestId('p10-transmit-file').isDisabled().catch(() => null), voidVisible: await actor.page.getByTestId('p10-void-file').isVisible().catch(() => false), aliasRows }
  }, (value) => JSON.stringify(value))
} finally { await actor.close() }
writeData('AR110-A2-stale-file-ui-read.json', output)
console.log(JSON.stringify(output, null, 2))
