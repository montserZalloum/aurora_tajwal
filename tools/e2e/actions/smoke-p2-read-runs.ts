import assert from 'node:assert/strict'
import { launchBrowser } from '../browser.js'
import { loadConfig } from '../config.js'
import { readRuns } from './p2.js'

/** Checks table semantics locally; this does not assert live payroll authorization. */
export async function runP2ReadRunsSmoke(): Promise<void> {
  const config = loadConfig()
  const browser = await launchBrowser(config)
  const page = await browser.newPage()
  let populated = false
  try {
    await page.route('**/payroll/run*', (route) => route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<html><body><main data-testid="screen-p2"><table><thead><tr><th>النسخة</th><th>الحالة</th></tr></thead><tbody>${populated
        ? '<tr data-testid="p2-row"><td data-col-key="sequence">1</td><td data-col-key="status">مكتمل</td></tr>'
        : '<tr><td colspan="2">لا توجد بيانات</td></tr>'}</tbody></table></main></body></html>`,
    }))
    assert.deepEqual(await readRuns(page, {}, { config }), [])
    populated = true
    await page.goto('about:blank')
    assert.deepEqual(await readRuns(page, {}, { config }), [{ sequence: '1', status: 'مكتمل' }])
    console.log('PASS: P-2 readRuns excludes the empty-state row and preserves real run columns.')
  } finally {
    await page.close()
    await browser.close()
  }
}
