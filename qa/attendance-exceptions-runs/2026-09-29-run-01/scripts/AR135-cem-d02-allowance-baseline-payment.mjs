import { gotoScreen } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1/tools/e2e/dist/index.js'
import { config, openSession, uiStep, writeData } from './AR-lib.mjs'
import { loadPrivateMap } from './AR-private-map.mjs'

const p = loadPrivateMap().people.get('C7')
const scope = p?.contracts?.find((contract) => contract.departmentCode === 'CEM-D02')
if (!scope?.departmentId) throw new Error('CEM-D02 private scope incomplete')
const actor = await openSession('U-104')
const output = { department: 'CEM-D02', period: '2026-08', purpose: 'baseline personal allowance 30 on C7/C4/C1 before amendments', versions: {} }
const stage = (n) => `AR${String(n).padStart(2, '0')}`
try {
  await actor.login(stage(135))
  for (const [index, kind] of ['audit', 'post_audit', 'payment'].entries()) {
    output.versions[kind] = await uiStep(actor, stage(136 + index), 'P-2', '/payroll/run?department=CEM-D02&period=2026-08', `Start the ${kind} August version for CEM-D02 after adding the three baseline allowances.`, 'The visible P-2 month, department, and version controls start the requested payroll run; its terminal status is shown in the UI.', async () => {
      await gotoScreen(actor.page, 'P-2', {}, { config })
      await actor.page.getByTestId('p2-month').selectOption('2026-08')
      const period = actor.page.getByTestId('p2-period')
      const target = `${scope.departmentId}|2026-08`
      await actor.page.waitForFunction((value) => {
        const select = document.querySelector('[data-testid="p2-period"]')
        return select instanceof HTMLSelectElement && Array.from(select.options).some((option) => option.value === value)
      }, target, { timeout: 30000 })
      await period.selectOption(target)
      await actor.page.getByTestId('p2-version-kind').selectOption(kind)
      const responsePromise = actor.page.waitForResponse((response) => response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/payroll/runs', { timeout: 120000 })
      await actor.page.getByTestId('p2-start-run').click()
      const response = await responsePromise
      const http = response.status()
      let terminalStatus = 'no terminal status'
      if (http >= 200 && http < 300) {
        await actor.page.waitForFunction(() => ['مكتمل', 'محجوب', 'فشل', 'مجمَّد'].some((status) => (document.querySelector('[data-testid="p2-run-status"]')?.textContent ?? '').includes(status)), null, { timeout: 300000 })
        terminalStatus = (await actor.page.getByTestId('p2-run-status').innerText()).replace(/\s+/g, ' ').trim()
      }
      return { versionKind: kind, http, terminalStatus }
    }, (value) => JSON.stringify(value))
  }
} finally { await actor.close() }
writeData('AR135-CEM-D02-allowance-baseline-payment.json', output)
console.log(JSON.stringify(output, null, 2))
