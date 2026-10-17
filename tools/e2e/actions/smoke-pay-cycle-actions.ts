import assert from 'node:assert/strict'
import { launchBrowser } from '../browser.js'
import { loadConfig } from '../config.js'
import { p2, p12 } from './index.js'

const CYCLE_ID = 'cycle-shut0405-smoke'
const SETTLEMENT_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAV'

/** Local browser fixture for the P-2/P-12 free-date-cycle actions. */
export async function runPayCycleActionsSmoke(): Promise<void> {
  const config = loadConfig()
  const browser = await launchBrowser(config)
  const page = await browser.newPage()
  let p2Request: Record<string, unknown> | null = null
  let assemblyRequest: Record<string, unknown> | null = null
  let p12Visits = 0
  try {
    await page.route(/\/payroll\/run(?:\?.*)?$/, (route) => route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<html><body><main data-testid="screen-p2">
        <select data-testid="p2-period"><option value="">—</option><option value="cycle:${CYCLE_ID}">دورة اختبار 13/04/2026–17/05/2026</option></select>
        <select data-testid="p2-version-kind"><option value="audit">audit</option><option value="post_audit">post_audit</option><option value="payment">payment</option></select>
        <button data-testid="p2-start-run">تشغيل</button><p data-testid="p2-run-status">مكتمل</p>
        <script>document.querySelector('[data-testid="p2-start-run"]').addEventListener('click', async () => {
          await fetch('/api/payroll/runs', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pay_cycle_id: document.querySelector('[data-testid="p2-period"]').value.slice(6), version_kind: document.querySelector('[data-testid="p2-version-kind"]').value }) })
        })</script>
      </main></body></html>`,
    }))
    await page.route('**/api/payroll/runs', async (route) => {
      p2Request = route.request().postDataJSON() as Record<string, unknown>
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ run_id: 'run-cycle-smoke-0001', sequence: 1, pay_cycle_id: CYCLE_ID, status: 'completed' }) })
    })
    const run = await p2.runPayCycle(page, { cycleId: CYCLE_ID, stage: 'payment' }, { config, evidence: 'none' })
    assert.equal(run.id, 'run-cycle-smoke-0001')
    assert.deepEqual(p2Request, { pay_cycle_id: CYCLE_ID, version_kind: 'payment' })

    await page.route(/\/payroll\/settlement-assembly(?:\?.*)?$/, (route) => {
      p12Visits += 1
      const frozen = p12Visits === 1
      return route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<html><body><main data-testid="screen-p12">
        <input data-testid="p12-person-input"><button type="button" data-testid="p12-person-option">S001</button>
        <select data-testid="p12-month"><option value="2026-05">2026-05</option></select>
        <select data-testid="p12-cycle" aria-label="الدورة"><option value="">— حسب الفترة —</option><option value="${CYCLE_ID}">دورة اختبار</option></select>
        <div data-testid="p12-run-readiness">${frozen ? 'أحدث نسخة دفع مجمّدة' : 'أكمل أحدث تشغيل دفع في P-2 ثم جمّده قبل تجميع التسويات.'}</div>
        <button data-testid="p12-assemble" ${frozen ? '' : 'disabled'}>تجميع</button><button data-testid="p12-settle" ${frozen ? '' : 'disabled'}>اعتماد</button>
      </main><script>
        document.querySelector('[data-testid="p12-assemble"]').addEventListener('click', async () => {
          await fetch('/api/settlements', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ person_id: 'person-shut0405-smoke', pay_cycle_id: document.querySelector('[data-testid="p12-cycle"]').value }) })
        })
        document.querySelector('[data-testid="p12-settle"]').addEventListener('click', async () => {
          await fetch('/api/settlements/${SETTLEMENT_ID}/settle', { method: 'POST' })
        })
      </script></body></html>`,
      })
    })
    await page.route('**/api/settlements', async (route) => {
      assemblyRequest = route.request().postDataJSON() as Record<string, unknown>
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ settlement: { id: SETTLEMENT_ID, status: 'assembled', net: '12.00', payslip_ids: ['slip-shut0405-smoke'] } }) })
    })
    await page.route(`**/api/settlements/${SETTLEMENT_ID}/settle`, (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ settlement: { status: 'settled' }, payment_instruction_id: 'instruction-shut0405-smoke' }),
    }))
    const settlement = await p12.settlePersonCycle(page, { person: 'S001', cycleId: CYCLE_ID, month: '2026-05' }, { config, evidence: 'none' })
    assert.deepEqual(assemblyRequest, { person_id: 'person-shut0405-smoke', pay_cycle_id: CYCLE_ID })
    assert.equal(await page.getByTestId('p12-month').inputValue(), '2026-05')
    assert.equal(settlement.assembly.settlementStatus, 'assembled')
    assert.equal(settlement.settlement.settlementStatus, 'settled')
    assert.equal(settlement.settlement.paymentInstructionCreated, true)
    const readiness = await p12.readCycleReadiness(page, { person: 'S001', cycleId: CYCLE_ID, month: '2026-05' }, { config, evidence: 'none' })
    assert.equal(readiness.readinessVisible, true)
    assert.equal(await page.getByTestId('p12-month').inputValue(), '2026-05')
    assert.equal(readiness.assembleEnabled, false)
    assert.equal(readiness.settleEnabled, false)
    assert.match(readiness.readinessText, /أكمل أحدث تشغيل دفع في P-2 ثم جمّده/)
    process.stdout.write('PASS pay-cycle-actions: P-2 posts pay_cycle_id; P-12 selects the month, assembles and settles by pay_cycle_id.\n')
  } finally {
    await page.close()
    await browser.close()
  }
}

if (process.argv[1]?.endsWith('/smoke-pay-cycle-actions.ts')) await runPayCycleActionsSmoke()
