import assert from 'node:assert/strict'
import { launchBrowser } from '../browser.js'
import { loadConfig } from '../config.js'
import { HarnessError } from '../errors.js'
import { approveSheet } from './c1.js'

/** Isolated DOM/API contract smoke; the real seventeen-sheet witness is the walk. */
export async function runC1ReuseMonthSmoke(): Promise<void> {
  const config = loadConfig()
  const browser = await launchBrowser(config)
  const page = await browser.newPage()
  let documents = 0
  let approvals = 0
  try {
    await page.route('**/__qa-reuse-month?*', route => {
      documents += 1
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html><html><body>
        <main data-testid="screen-c2">
          <div data-testid="c2-department"><button>قسم الاختبار</button></div>
          <article data-testid="c2-sheet">02/07/2026<button data-testid="c2-approve-open" onclick="document.querySelector('[data-testid=dialog-c2-approve]').hidden=false">اعتماد</button></article>
          <article data-testid="c2-sheet">03/07/2026<button data-testid="c2-approve-open" onclick="document.querySelector('[data-testid=dialog-c2-approve]').hidden=false">اعتماد</button></article>
          <div data-testid="dialog-c2-approve" hidden><button data-testid="dialog-confirm" onclick="fetch('/api/approvals/synthetic/act',{method:'POST'}).then(()=>this.parentElement.hidden=true)">تأكيد</button></div>
        </main></body></html>` })
    })
    await page.route('**/api/approvals/synthetic/act', route => {
      approvals += 1
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{"status":"completed"}' })
    })
    await page.goto(`${config.appUrl}/__qa-reuse-month?period=2026-07`)
    const timeOrigin = await page.evaluate(() => performance.timeOrigin)
    const url = page.url()
    for (const date of ['2026-07-02', '2026-07-03']) {
      const result = await approveSheet(page, { date, month: '2026-07', department: 'قسم الاختبار', route: 'final', reuseOpenMonth: true }, {config})
      assert.equal(result.status, 200)
      assert.equal(page.url(), url)
      assert.equal(await page.evaluate(() => performance.timeOrigin), timeOrigin)
    }
    await assert.rejects(approveSheet(page, { date: '2026-08-02', month: '2026-08', department: 'قسم الاختبار', route: 'final', reuseOpenMonth: true }, {config}),
      (error: unknown) => error instanceof HarnessError && error.kind === 'CONFIGURATION')
    assert.equal(documents, 1)
    assert.equal(approvals, 2)
    console.log('PASS: two individual client approvals reuse one month document; a mismatched month is refused before navigation or mutation.')
  } finally {
    await page.close()
    await browser.close()
  }
}
