import { gotoScreen } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1/tools/e2e/dist/index.js'
import { config, openSession, uiStep, writeData } from './AR-lib.mjs'
import { loadPrivateMap } from './AR-private-map.mjs'

const p = loadPrivateMap().people.get('B2')
const scope = p?.contracts?.find((contract) => contract.departmentCode === 'CEM-D03')
if (!p?.jn || !scope?.departmentId || !scope?.siteId || !scope?.clientId) throw new Error('B2 private scope incomplete')
const actor = await openSession('U-104')
const stage = (n) => `AR${String(n).padStart(2, '0')}`
let result
try {
  await actor.login(stage(96))
  result = await uiStep(actor, stage(97), 'R-7', '/roster/matloub?period=2026-08', 'Read B2’s August required and roster hours after the amendment using the baseline R-7 role.', 'R-7 shows the same monthly required hours and the August roster hours in this department scope.', async () => {
    await gotoScreen(actor.page, 'R-7', {}, { config })
    await actor.page.locator('[data-month-picker] select[aria-label="الشهر"]').first().selectOption('2026-08')
    await actor.page.locator('select[aria-label="العميل"]').selectOption(scope.clientId)
    await actor.page.waitForFunction((value) => Array.from(document.querySelector('select[aria-label="الموقع"]')?.options ?? []).some((option) => option.value === value), scope.siteId)
    await actor.page.locator('select[aria-label="الموقع"]').selectOption(scope.siteId)
    await actor.page.waitForFunction((value) => Array.from(document.querySelector('select[aria-label="القسم"]')?.options ?? []).some((option) => option.value === value), scope.departmentId)
    await actor.page.locator('select[aria-label="القسم"]').selectOption(scope.departmentId)
    await actor.page.waitForTimeout(800)
    const rows = await actor.page.locator('tbody tr').filter({ hasText: String(p.jn) }).evaluateAll((elements) => elements.map((row) => ({ required: row.querySelector('[data-col-key="matloub"]')?.innerText.replace(/\s+/g, ' ').trim() ?? '', roster: row.querySelector('[data-col-key="roster"]')?.innerText.replace(/\s+/g, ' ').trim() ?? '' })))
    return { alias: 'B2', period: '2026-08', contractRows: rows }
  }, (value) => JSON.stringify(value))
} finally { await actor.close() }
writeData('AR94-B2-R7-after-amend-ui.json', result)
console.log(JSON.stringify(result, null, 2))
