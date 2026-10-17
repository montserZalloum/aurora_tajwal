import assert from 'node:assert/strict'
import { launchBrowser } from '../browser.js'
import { loadConfig } from '../config.js'
import { screenToken } from '../ids.js'
import { raiseReconciliation, readReconciliation } from './p6.js'

const RESPONSE = {
  pay_cycle_id: null,
  vouchered_total: '0.0000',
  withheld_total: '50.0000',
  gap: '-50.0000',
  unmatched_rows: [],
  total_row_count: 1,
}

function markup(withTestId: boolean): string {
  return `<!doctype html><html><body>
    <main data-testid="screen-${screenToken('P-6')}">
      <label>فترة المطابقة
        <select data-testid="p6-reconciliation-period-month"><option value="2026-04">نيسان</option><option value="2026-05">أيار</option></select>
      </label>
      <button type="button" ${withTestId ? 'data-testid="p6-reconcile-now"' : ''}>مطابقة الآن</button>
    </main>
    <script>
      document.querySelector('select').addEventListener('change', async (event) => {
        await fetch('/api/advances/reconciliation?cycle=' + encodeURIComponent(event.target.value));
      });
      document.querySelector('button').addEventListener('click', async () => {
        const period = document.querySelector('[data-testid="p6-reconciliation-period-month"]').value;
        await fetch('/api/advances/reconciliation?cycle=' + encodeURIComponent(period), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        });
      });
    </script>
  </body></html>`
}

/** Exercises the shared P-6 explicit reconciliation action on a synthetic DOM, without DB writes. */
export async function runP6ReconciliationSmoke(): Promise<void> {
  const config = loadConfig()
  const browser = await launchBrowser(config)
  try {
    const page = await browser.newPage()
    let navigationCount = 0
    let postedBody: unknown
    let postedUrl = ''
    let postCount = 0
    await page.route('**/*', async (route) => {
      const request = route.request()
      const url = new URL(request.url())
      if (request.isNavigationRequest()) {
        navigationCount += 1
        await route.fulfill({ contentType: 'text/html; charset=utf-8', body: markup(navigationCount === 1) })
        return
      }
      if (request.method() === 'GET' && url.pathname === '/api/advances/reconciliation') {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(RESPONSE) })
        return
      }
      if (request.method() === 'POST' && url.pathname === '/api/advances/reconciliation') {
        postCount += 1
        postedUrl = request.url()
        postedBody = request.postDataJSON()
        await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(RESPONSE) })
        return
      }
      await route.fulfill({ status: 204, body: '' })
    })

    const read = await readReconciliation(page, { period: '2026-05' }, { config })
    assert.equal(read.status, 200)
    assert.deepEqual(read.json, RESPONSE)
    assert.equal(read.reconcileButtonVisible, true)
    const byTestId = await raiseReconciliation(page, { period: '2026-05' }, { config })
    assert.equal(byTestId.status, 201)
    assert.deepEqual(byTestId.json, RESPONSE)
    const byArabicFallback = await raiseReconciliation(page, { period: '2026-05' }, { config })
    assert.equal(byArabicFallback.status, 201)
    assert.deepEqual(byArabicFallback.json, RESPONSE)
    assert.match(postedUrl, /\/api\/advances\/reconciliation\?cycle=2026-05$/)
    assert.deepEqual(postedBody, {})
    assert.equal(postCount, 2)
    await page.close()
    console.log('PASS: P-6 reconciliation action uses the test ID and Arabic fallback and sends the selected period with the explicit empty-body POST.')
  } finally {
    await browser.close()
  }
}
