import { gotoScreen } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1/tools/e2e/dist/index.js'
import { config, openSession, uiStep, writeData } from './AR-lib.mjs'
import { loadPrivateMap } from './AR-private-map.mjs'
const p = loadPrivateMap().people.get('B2')
const scope = p?.contracts?.find((contract) => contract.departmentCode === 'CEM-D03')
if (!p?.jn || !scope?.departmentId || !scope?.siteId || !scope?.clientId) throw new Error('B2 private scope incomplete')
const actor = await openSession('U-133')
const output = { alias: 'B2', department: 'CEM-D03', boundary: '2026-08-16' }
const stage = (n) => `AR${String(n).padStart(2, '0')}`
async function openE3(asOf) {
  await gotoScreen(actor.page, 'E-1', {}, { config })
  const search = actor.page.getByTestId('e1-search')
  await search.fill(String(p.jn))
  const employee = actor.page.getByTestId('e1-row').filter({ hasText: String(p.jn) }).first()
  await employee.waitFor({ state: 'visible' })
  await employee.click()
  await actor.page.getByTestId('e1-manage-contracts').click()
  await actor.page.waitForURL((url) => url.pathname === '/employee/contracts')
  await actor.page.getByTestId('e3-as-of').fill(asOf)
  await actor.page.getByTestId('e3-row').first().waitFor({ state: 'visible' })
}
try {
  await actor.login(stage(82))
  output.amend = await uiStep(actor, stage(83), 'E-3', '/employee/contracts?person=<alias>', 'Amend B2’s monthly rate from 390 to 450 effective 2026-08-16, with a reason.', 'The real E-3 amend dialog accepts the dated rate change and the required reason.', async () => {
    await openE3('2026-08-15')
    const target = actor.page.getByTestId('e3-row').filter({ hasText: 'CEM-D03' }).first()
    await (await target.count() ? target : actor.page.getByTestId('e3-row').first()).getByTestId('e3-amend').click()
    const dialog = actor.page.getByTestId('dialog-amend-contract')
    await dialog.waitFor({ state: 'visible' })
    await dialog.getByTestId('e3-amend-memo-date').fill('2026-08-15')
    await dialog.getByTestId('e3-amend-effective-from').fill('2026-08-16')
    await dialog.getByTestId('e3-amend-pay-rate').fill('450')
    await dialog.getByTestId('e3-amend-reason').fill('QP-1 UI retest: monthly rate change effective 2026-08-16')
    const responsePromise = actor.page.waitForResponse((response) => {
      try { return ['POST','PUT','PATCH'].includes(response.request().method()) && new URL(response.url()).pathname.endsWith('/amend') }
      catch { return false }
    }, { timeout: 30000 })
    await dialog.getByTestId('e3-submit-amend').click()
    const response = await responsePromise
    return { http: response.status(), submittedThroughUI: true }
  }, (value) => JSON.stringify(value))

  output.e3AfterReload = await uiStep(actor, stage(84), 'E-3', '/employee/contracts?person=<alias>&asOf=2026-08-16', 'Reload E-3 at the boundary and read predecessor and successor contract rows.', 'The predecessor ends at the boundary, the successor begins there at rate 450, and the same employee assignment remains on both rows.', async () => {
    await openE3('2026-08-16')
    const contracts = await actor.page.getByTestId('e3-row').evaluateAll((rows) => rows.map((row) => {
      const cell = (key) => row.querySelector(`[data-col-key="${key}"]`)?.innerText?.replace(/\s+/g, ' ').trim() ?? ''
      return { attendanceType: cell('att'), rate: cell('rate'), effectiveRange: cell('range'), status: cell('id').includes('منتهٍ') ? 'ended' : 'active', primary: row.querySelector('[data-testid="e3-primary"]')?.getAttribute('aria-pressed') === 'true', allowanceBadge: cell('allowances') }
    }))
    return { alias: 'B2', asOf: '2026-08-16', contracts }
  }, (value) => JSON.stringify(value))

  output.t4 = await uiStep(actor, stage(85), 'T-4', '/attendance/employee-month?person=<alias>&period=2026-08', 'Read B2’s August day cells after the amendment.', 'Attendance days remain on the predecessor through 2026-08-15 and on the successor from 2026-08-16; person-month hours are unchanged.', async () => {
    await gotoScreen(actor.page, 'T-4', {}, { config })
    await actor.page.getByTestId('t4-person-search-input').fill(String(p.jn))
    await actor.page.getByTestId('t4-person-search-option').filter({ hasText: String(p.jn) }).first().click()
    await actor.page.getByTestId('t4-period-month').selectOption('2026-08')
    await actor.page.getByTestId('t4-month-totals').waitFor({ state: 'visible', timeout: 25000 })
    const rows = await actor.page.getByTestId('t4-row').evaluateAll((elements) => elements.map((row) => {
      const cells = Array.from(row.querySelectorAll('[data-testid="t4-cell"]')).map((button) => ({ date: button.getAttribute('data-col-key'), hours: button.innerText.trim() })).filter((cell) => cell.hours !== '')
      return { dayCount: cells.length, firstDate: cells[0]?.date ?? null, lastDate: cells.at(-1)?.date ?? null, displayedHours: cells.reduce((sum, cell) => sum + Number(cell.hours.replace(',', '.')), 0).toFixed(2) }
    }))
    return { alias: 'B2', period: '2026-08', contractRows: rows, totals: (await actor.page.getByTestId('t4-month-totals').innerText()).replace(/\s+/g, ' ').trim(), attendance: (await actor.page.getByTestId('t4-attendance-totals').innerText()).replace(/\s+/g, ' ').trim() }
  }, (value) => JSON.stringify(value))

  output.r7 = await uiStep(actor, stage(86), 'R-7', '/roster/matloub?period=2026-08', 'Read B2’s August required and roster hours by contract.', 'The two contract rows retain the previous 208 required hours in total and the same August roster hours.', async () => {
    await gotoScreen(actor.page, 'R-7', {}, { config })
    await actor.page.locator('[data-month-picker] select[aria-label="الشهر"]').first().selectOption('2026-08')
    await actor.page.locator('select[aria-label="العميل"]').selectOption(scope.clientId)
    await actor.page.waitForFunction((value) => Array.from(document.querySelector('select[aria-label="الموقع"]')?.options ?? []).some((option) => option.value === value), scope.siteId)
    await actor.page.locator('select[aria-label="الموقع"]').selectOption(scope.siteId)
    await actor.page.waitForFunction((value) => Array.from(document.querySelector('select[aria-label="القسم"]')?.options ?? []).some((option) => option.value === value), scope.departmentId)
    await actor.page.locator('select[aria-label="القسم"]').selectOption(scope.departmentId)
    await actor.page.locator('tbody tr').first().waitFor({ state: 'visible', timeout: 30000 })
    const rows = await actor.page.locator('tbody tr').filter({ hasText: String(p.jn) }).evaluateAll((elements) => elements.map((row) => ({ required: row.querySelector('[data-col-key="matloub"]')?.innerText.replace(/\s+/g, ' ').trim() ?? '', roster: row.querySelector('[data-col-key="roster"]')?.innerText.replace(/\s+/g, ' ').trim() ?? '' })))
    return { alias: 'B2', period: '2026-08', contractRows: rows }
  }, (value) => JSON.stringify(value))
} finally { await actor.close() }
writeData('AR82-B2-amend-and-roster-ui.json', output)
console.log(JSON.stringify(output, null, 2))
