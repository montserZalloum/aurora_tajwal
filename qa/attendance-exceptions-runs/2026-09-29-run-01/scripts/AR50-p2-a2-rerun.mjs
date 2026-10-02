import { gotoScreen } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1/tools/e2e/dist/index.js'
import { config, openSession, uiStep, writeData } from './AR-lib.mjs'
import { loadPrivateMap } from './AR-private-map.mjs'

const { people } = loadPrivateMap()
const p = people.get('A2')
const scope = p?.contracts?.find((contract) => contract.departmentCode === 'CEM-D04')
if (!p?.jn || !scope?.departmentId) throw new Error('A2 private map scope incomplete')
const actor = await openSession('U-104')
const output = { alias: 'A2', department: 'CEM-D04', period: '2026-08', versions: {} }
const stage = (n) => `AR${String(n).padStart(2, '0')}`
try {
  await actor.login(stage(52))
  for (const [index, kind] of ['audit', 'post_audit', 'payment'].entries()) {
    const result = await uiStep(actor, stage(53 + index), 'P-2', '/payroll/run?department=CEM-D04&period=2026-08', `Start the ${kind} version for A2’s August 2026 department scope.`, 'The visible P-2 month, department, and version controls start the requested payroll run; its terminal status is shown in the UI.', async () => {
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
      const responsePromise = actor.page.waitForResponse((response) => {
        try { return new URL(response.url()).pathname === '/api/payroll/runs' && response.request().method() === 'POST' }
        catch { return false }
      }, { timeout: 120000 })
      await actor.page.getByTestId('p2-start-run').click()
      const response = await responsePromise
      const http = response.status()
      let label = 'no terminal status'
      if (http >= 200 && http < 300) {
        await actor.page.waitForFunction(() => {
          const text = document.querySelector('[data-testid="p2-run-status"]')?.textContent?.trim() || ''
          return ['مكتمل', 'محجوب', 'فشل', 'مجمَّد'].some((status) => text.includes(status))
        }, null, { timeout: 300000 })
        label = (await actor.page.getByTestId('p2-run-status').innerText()).replace(/\s+/g, ' ').trim()
      }
      return { versionKind: kind, http, terminalStatus: label }
    }, (value) => JSON.stringify(value))
    output.versions[kind] = result
  }
} finally { await actor.close() }
writeData('AR50-A2-p2-rerun.json', output)
console.log(JSON.stringify(output, null, 2))
