import assert from 'node:assert/strict'
import { launchBrowser } from '../browser.js'
import { loadConfig } from '../config.js'
import { HarnessError } from '../errors.js'
import { readReturnedSegments } from './t16.js'

// Harness smoke: an already-open returned sheet, with current testids or legacy Arabic.
// No API/database writes. Product rendering is covered by app/test/pages/t16.spec.tsx.
const config = loadConfig()
const browser = await launchBrowser(config)
try {
  const page = await browser.newPage()
  for (const testId of ['data-testid="t16-device-guidance"', '']) {
    await page.route('**/attendance/approval-inbox', (route) => route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<main data-testid="screen-t16"><div data-testid="dialog-t16-sheet"><table><tr data-testid="t16-worker"><td>E01</td><td><p ${testId}>هذا الحضور مستند إلى بصمات الجهاز. تُصحَّح أدلة الجهاز في «فاحص البصمات».</p></td></tr></table></div></main>`,
    }))
    await assert.rejects(
      readReturnedSegments(page, { worker: 'E01', date: '2026-09-01', department: 'QA' }, { config }),
      (error: unknown) => error instanceof HarnessError && error.kind === 'CONFIGURATION' && error.message.includes('فاحص البصمات'),
    )
    await page.unroute('**/attendance/approval-inbox')
  }
  console.log('PASS: device-only editor action fails promptly with guidance (testid + Arabic fallback).')
} finally {
  await browser.close()
}
