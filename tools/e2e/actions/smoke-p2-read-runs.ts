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
  let stale = false
  try {
    await page.route('**/payroll/run*', (route) => route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<html><body><main data-testid="screen-p2"><table><thead><tr><th>التسلسل</th><th>النسخة</th><th>الحالة</th></tr></thead><tbody>${populated
        ? `<tr data-testid="p2-row" data-row-key="run-test-id"><td data-col-key="sequence">1</td><td data-col-key="version">صرف</td><td data-col-key="status">مكتمل${stale ? '<span data-testid="p2-allowance-stale-row">تغيّرت البدلات — أعد احتساب الرواتب</span>' : ''}</td></tr>`
        : '<tr><td colspan="2">لا توجد بيانات</td></tr>'}</tbody></table></main></body></html>`,
    }))
    assert.deepEqual(await readRuns(page, {}, { config }), [])
    populated = true
    await page.goto('about:blank')
    assert.deepEqual(await readRuns(page, {}, { config }), [{ sequence: '1', version: 'صرف', status: 'مكتمل', runId: 'run-test-id' }])
    stale = true
    await page.goto('about:blank')
    assert.deepEqual(await readRuns(page, {}, { config }), [{ sequence: '1', version: 'صرف', status: 'مكتمل', runId: 'run-test-id', allowance_stale: true }])
    console.log('PASS: P-2 readRuns excludes the empty-state row, exposes the exact run key and columns, and reports stale allowance badges.')
  } finally {
    await page.close()
    await browser.close()
  }
}
