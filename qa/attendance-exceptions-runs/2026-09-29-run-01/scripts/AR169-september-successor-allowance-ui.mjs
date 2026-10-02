import { gotoScreen } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1/tools/e2e/dist/index.js'
import { config, openSession, uiStep, writeData } from './AR-lib.mjs'
import { loadPrivateMap } from './AR-private-map.mjs'

const { people } = loadPrivateMap()
const scope = people.get('C4')?.contracts?.find((contract) => contract.departmentCode === 'CEM-D02')
if (!scope?.departmentId) throw new Error('C4 September scope incomplete')
const actor = await openSession('U-104')
const output = { alias: 'C4', period: '2026-09', contractScope: 'CEM-D02', allowanceExpected: '30.0000', status: 'UNVERIFIED', versions: {}, p4: null }
const stage = (n) => `AR${String(n).padStart(2, '0')}`
try {
  await actor.login(stage(169))
  output.availability = await uiStep(actor, stage(170), 'P-2', '/payroll/run?department=CEM-D02&period=2026-09', 'Check whether P-2 permits a September 2026 run without closing August.', 'If the department period is available, run September through the visible P-2 controls and inspect C4’s successor allowance; otherwise leave August open and mark unverified.', async () => {
    await gotoScreen(actor.page, 'P-2', {}, { config })
    const month = actor.page.getByTestId('p2-month')
    const monthValues = await month.locator('option').evaluateAll((options) => options.map((option) => option.value))
    const monthAvailable = monthValues.includes('2026-09')
    if (!monthAvailable) return { monthAvailable, periodAvailable: false, outcome: 'UNVERIFIED — September is not available in the visible P-2 month control; August remains open.' }
    await month.selectOption('2026-09')
    await actor.page.waitForTimeout(800)
    const periodValues = await actor.page.getByTestId('p2-period').locator('option').evaluateAll((options) => options.map((option) => option.value))
    const target = `${scope.departmentId}|2026-09`
    const periodAvailable = periodValues.includes(target)
    return { monthAvailable, periodAvailable, outcome: periodAvailable ? 'September CEM-D02 period is selectable without closing August.' : 'UNVERIFIED — September has no selectable CEM-D02 period; August remains open.' }
  }, (value) => JSON.stringify(value))

  const periodAvailable = output.availability?.periodAvailable === true
  if (!periodAvailable) {
    output.status = 'UNVERIFIED'
  } else {
    for (const [index, kind] of ['audit', 'post_audit', 'payment'].entries()) {
      output.versions[kind] = await uiStep(actor, stage(171 + index), 'P-2', '/payroll/run?department=CEM-D02&period=2026-09', `Start the ${kind} September 2026 version for the selectable CEM-D02 period.`, 'The visible P-2 controls start the version and show its terminal status without closing August.', async () => {
        await gotoScreen(actor.page, 'P-2', {}, { config })
        await actor.page.getByTestId('p2-month').selectOption('2026-09')
        const period = actor.page.getByTestId('p2-period')
        await period.selectOption(`${scope.departmentId}|2026-09`)
        await actor.page.getByTestId('p2-version-kind').selectOption(kind)
        const wait = actor.page.waitForResponse((response) => response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/payroll/runs', { timeout: 120000 })
        await actor.page.getByTestId('p2-start-run').click()
        const response = await wait
        let terminalStatus = 'no terminal status'
        if (response.status() >= 200 && response.status() < 300) {
          await actor.page.waitForFunction(() => ['مكتمل', 'محجوب', 'فشل', 'مجمَّد'].some((status) => (document.querySelector('[data-testid="p2-run-status"]')?.textContent ?? '').includes(status)), null, { timeout: 300000 })
          terminalStatus = (await actor.page.getByTestId('p2-run-status').innerText()).replace(/\s+/g, ' ').trim()
        }
        return { versionKind: kind, http: response.status(), terminalStatus }
      }, (value) => JSON.stringify(value))
    }
    if (['audit', 'post_audit', 'payment'].every((kind) => output.versions[kind]?.http >= 200 && output.versions[kind]?.http < 300 && output.versions[kind]?.terminalStatus === 'مكتمل')) {
      output.p4 = await uiStep(actor, stage(174), 'P-4', '/payroll/payslip?person=<alias>&period=2026-09&version=<latest>', 'Read C4’s September successor payslip allowance line after the completed P-2 run.', 'The September successor slip carries the full recurring personal allowance of 30.0000.', async () => {
        const person = people.get('C4')
        await gotoScreen(actor.page, 'P-4', {}, { config })
        await actor.page.getByTestId('p4-period-month').selectOption('2026-09')
        await actor.page.getByTestId('p4-person-search-input').fill(String(person.jn))
        await actor.page.getByTestId('p4-person-search-option').filter({ hasText: String(person.jn) }).first().click()
        await actor.page.getByTestId('p4-status').waitFor({ state: 'visible', timeout: 30000 })
        const lines = await actor.page.getByTestId('p4-row').filter({ hasText: 'بدل شخصي' }).evaluateAll((rows) => rows.map((row) => row.innerText.replace(/\s+/g, ' ').trim()))
        return { alias: 'C4', period: '2026-09', personalAllowanceLines: lines }
      }, (value) => JSON.stringify(value))
      output.status = output.p4.personalAllowanceLines.some((line) => line.includes('30.0000')) ? 'PASS' : 'FAIL'
    } else {
      output.status = 'UNVERIFIED'
    }
  }
} finally { await actor.close() }
writeData('AR169-september-successor-allowance-ui.json', output)
console.log(JSON.stringify(output, null, 2))
