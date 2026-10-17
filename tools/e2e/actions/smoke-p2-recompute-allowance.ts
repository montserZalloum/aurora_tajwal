import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { launchBrowser } from '../browser.js'
import { loadConfig } from '../config.js'
import { freezeRun, probeFreezeRefusal, readAllowanceStaleState, recomputeAllowance } from './p2.js'

/** Verifies the P-2 stale-state read and recovery control against a local DOM/API fixture. */
export async function runP2RecomputeAllowanceSmoke(): Promise<void> {
  const config = loadConfig()
  const browser = await launchBrowser(config)
  const page = await browser.newPage()
  try {
    await page.route(/\/payroll\/run(?:\?.*)?$/, (route) => route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<!doctype html><html><body>
        <main data-testid="screen-p2">
          <select data-testid="p2-month"><option value="2026-05" selected>2026-05</option></select>
          <select data-testid="p2-period"><option value="dept-qa|2026-05">QA Department · 2026-05</option></select>
          <table><tbody>
            <tr data-testid="p2-row" data-row-key="stale-run-fixture">
              <td data-col-key="sequence">1</td>
              <td data-col-key="version">الصرف</td>
              <td data-col-key="status">مكتمل<span data-testid="p2-allowance-stale-row">تغيّرت البدلات — أعد احتساب الرواتب</span></td>
            </tr>
          </tbody></table>
          <table><tbody><tr data-testid="p2-row"><td>اسم موظف لا يخص جدول التشغيل</td></tr></tbody></table>
          <div data-testid="p2-allowance-stale" hidden>
            تغيّرت بيانات البدلات بعد آخر احتساب. أعد احتساب الرواتب قبل المتابعة.
            <button data-testid="p2-recompute-allowance">أعد احتساب الرواتب</button>
          </div>
          <div data-testid="p2-run-status">مكتمل</div>
        </main>
        <script>
          document.querySelector('[data-testid="p2-row"]').addEventListener('click', () => {
            window.setTimeout(() => {
              document.querySelector('[data-testid="p2-allowance-stale"]').hidden = false
            }, 40)
          })
          document.querySelector('[data-testid="p2-recompute-allowance"]').addEventListener('click', async () => {
            await fetch('/api/payroll/runs', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ version_kind: 'payment' }) })
            document.querySelector('[data-testid="p2-run-status"]').textContent = 'مكتمل'
          })
        </script>
      </body></html>`,
    }))
    await page.route('**/api/payroll/runs', (route) => route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify({ run_id: 'recomputed-run-fixture', sequence: 2 }),
    }))

    await page.route('**/api/payroll/runs/stale-run-fixture/freeze', (route) => route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({
        code: 'ValidationFailed',
        messageAr: 'تغيّرت بيانات البدلات بعد آخر احتساب. أعد احتساب الرواتب قبل المتابعة.',
        details: { reason: 'payroll_run_stale_allowance', run_id: 'stale-run-fixture' },
      }),
    }))

    const input = { month: '2026-05', scope: 'QA Department', runId: 'stale-run-fixture', sequence: 1 }
    const stale = await readAllowanceStaleState(page, input, { config })
    assert.equal(stale.sequence, '1')
    assert.ok(stale.callout?.includes('تغيّرت بيانات البدلات'))
    assert.deepEqual(stale.runs, [{ id: 'stale-run-fixture', sequence: '1', version: 'الصرف', status: 'مكتمل', allowance_stale: true }])

    await page.goto('about:blank')
    await page.route(/\/payroll\/run(?:\?.*)?$/, (route) => route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<!doctype html><html><body>
        <main data-testid="screen-p2">
          <select data-testid="p2-month"><option value="2026-05" selected>2026-05</option></select>
          <select data-testid="p2-period"><option value="dept-qa|2026-05">QA Department · 2026-05</option></select>
          <table><tbody><tr data-testid="p2-row" data-row-key="stale-run-fixture">
            <td data-col-key="sequence">1</td><td data-col-key="status">مكتمل</td>
          </tr></tbody></table>
          <div data-testid="p2-allowance-stale">
            تغيّرت بيانات البدلات بعد آخر احتساب. أعد احتساب الرواتب قبل المتابعة.
            <button data-testid="p2-recompute-allowance">أعد احتساب الرواتب</button>
          </div>
          <div data-testid="p2-run-status">مكتمل</div>
          <button data-testid="p2-freeze">تجميد</button>
          <div data-testid="dialog-p2-freeze" hidden>
            <input data-testid="p2-freeze-reason">
            <button data-testid="p2-confirm-freeze">تأكيد</button>
          </div>
          <div data-testid="p2-freeze-status" hidden></div>
        </main>
        <script>
          document.querySelector('[data-testid="p2-row"]').addEventListener('click', () => {
            document.querySelector('[data-testid="dialog-p2-freeze"]').hidden = false
          })
          document.querySelector('[data-testid="p2-confirm-freeze"]').addEventListener('click', async () => {
            await fetch('/api/payroll/runs/stale-run-fixture/freeze', { method: 'POST' })
          })
          document.querySelector('[data-testid="p2-recompute-allowance"]').addEventListener('click', async () => {
            await fetch('/api/payroll/runs', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ version_kind: 'payment' }) })
            document.querySelector('[data-testid="p2-run-status"]').textContent = 'مكتمل'
          })
        </script>
      </body></html>`,
    }))
    await page.goto(new URL('/payroll/run', config.appUrl).toString())
    const refusal = await freezeRun(page, {
      runId: 'stale-run-fixture', sequence: 1, reason: 'G-82 smoke refusal',
      expectRefusal: {
        status: 409,
        reason: 'payroll_run_stale_allowance',
        messageArIncludes: 'أعد احتساب الرواتب قبل المتابعة.',
      },
    }, { config })
    assert.equal(refusal.status, 'refused')
    assert.equal(refusal.httpStatus, 409)
    assert.equal(refusal.refusalReason, 'payroll_run_stale_allowance')
    assert.ok(refusal.messageAr.includes('أعد احتساب الرواتب قبل المتابعة.'))

    await page.goto('about:blank')
    const recomputed = await recomputeAllowance(page, input, { config })
    assert.equal(recomputed.sequence, 2)
    assert.equal(recomputed.id, 'recomputed-run-fixture')
    assert.equal(recomputed.priorSequence, 1)

    const probeServer = createServer((request, response) => {
      const pathname = new URL(request.url ?? '/', 'http://localhost').pathname
      if (request.method === 'GET' && pathname === '/payroll/run') {
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
        response.end(`<!doctype html><html><body><main data-testid="screen-p2">
          <select data-testid="p2-month"><option value="2026-05" selected>2026-05</option></select>
          <select data-testid="p2-period"><option value="dept-qa|2026-05" selected>QA Department · 2026-05</option></select>
          <table><tbody><tr data-testid="p2-row" data-row-key="stale-run-fixture">
            <td data-col-key="sequence">1</td><td data-col-key="status">مكتمل</td>
          </tr></tbody></table>
        </main></body></html>`)
        return
      }
      if (request.method === 'POST' && pathname === '/api/payroll/runs/stale-run-fixture/freeze') {
        response.writeHead(409, { 'content-type': 'application/json; charset=utf-8' })
        response.end(JSON.stringify({
          code: 'ValidationFailed',
          messageAr: 'تغيّرت بيانات البدلات بعد آخر احتساب. أعد احتساب الرواتب قبل المتابعة.',
          details: { reason: 'payroll_run_stale_allowance', run_id: 'stale-run-fixture' },
        }))
        return
      }
      response.writeHead(404).end()
    })
    await new Promise<void>((resolve, reject) => {
      probeServer.once('error', reject)
      probeServer.listen(0, '127.0.0.1', resolve)
    })
    try {
      const address = probeServer.address()
      if (!address || typeof address === 'string') throw new Error('P-2 refusal fixture server did not bind a TCP port.')
      await page.unrouteAll()
      await page.goto(`http://127.0.0.1:${address.port}/payroll/run`)
      const directRefusal = await probeFreezeRefusal(page, {
        month: '2026-05', scope: 'dept-qa', sequence: 1, reason: 'G-82 smoke refusal',
        expectRefusal: {
          status: 409,
          code: 'ValidationFailed',
          reason: 'payroll_run_stale_allowance',
          messageArIncludes: 'أعد احتساب الرواتب قبل المتابعة.',
        },
      }, { config })
      assert.equal(directRefusal.httpStatus, 409)
      assert.equal(directRefusal.refusalReason, 'payroll_run_stale_allowance')
      assert.ok(directRefusal.messageAr.includes('أعد احتساب الرواتب قبل المتابعة.'))
    } finally {
      await new Promise<void>((resolve, reject) => probeServer.close((error) => error ? reject(error) : resolve()))
    }
    console.log('PASS: P-2 reads stale allowance state, returns the Arabic stale-freeze refusal, and starts the next payment sequence from its recovery control.')
  } finally {
    await page.close()
    await browser.close()
  }
}
