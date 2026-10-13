import assert from 'node:assert/strict'
import { launchBrowser } from '../browser.js'
import { loadConfig } from '../config.js'
import { inspectDeviceGuidance } from './t16.js'

const DATE = '2026-07-31'
const PERSON = 'synthetic-person-key'

function sheetMarkup(withLink: boolean): string {
  const link = withLink
    ? `<a data-testid="t16-punch-inspector-link" href="/attendance/punch-inspector?person_id=${PERSON}&amp;date=${DATE}">فتح فاحص البصمات لهذا العامل واليوم</a>`
    : '<p>اطلب التصحيح من مشرف الموقع المخوّل باستخدام فاحص البصمات.</p>'
  return `<!doctype html><html><body><main data-testid="screen-t16">
    <select data-testid="t16-department"><option selected>QA</option></select>
    <input data-testid="t16-date-from" type="date" value="${DATE}"><input data-testid="t16-date-to" type="date" value="${DATE}">
    <div data-testid="t16-returned"><div data-testid="t16-row">QA <button data-testid="t16-open">Open</button></div></div>
    <div data-testid="t16-waiting" style="min-height:1px"></div>
    <section data-testid="dialog-t16-sheet"><div data-testid="t16-approval-path">Returned</div>
      <table><tbody><tr data-testid="t16-worker"><td>E01</td><td><div data-testid="t16-device-guidance">
        <p>هذا الحضور مستند إلى بصمات الجهاز. تُصحَّح أدلة الجهاز في «فاحص البصمات».</p>${link}
      </div></td></tr></tbody></table>
    </section>
  </main></body></html>`
}

export async function runT16DeviceGuidanceSmoke(): Promise<void> {
  const config = loadConfig()
  const browser = await launchBrowser(config)
  try {
    const deniedPage = await browser.newPage()
    await deniedPage.route('**/attendance/approval-inbox*', (route) => route.fulfill({ contentType: 'text/html', body: sheetMarkup(false) }))
    const denied = await inspectDeviceGuidance(deniedPage, {
      department: 'QA', date: DATE, worker: 'E01', expectedPersonId: PERSON, followLink: true,
    }, { config })
    assert.equal(denied.guidanceVisible, true)
    assert.equal(denied.linkVisible, false)
    assert.equal(denied.followed, false)
    assert.equal(denied.linkedPersonMatchesExpected, false)
    assert.equal(denied.selectedPersonMatchesExpected, false)
    await deniedPage.close()

    const allowedPage = await browser.newPage()
    await allowedPage.route('**/attendance/approval-inbox*', (route) => route.fulfill({ contentType: 'text/html', body: sheetMarkup(true) }))
    await allowedPage.route('**/attendance/punch-inspector*', async (route) => {
      const url = new URL(route.request().url())
      const personId = url.searchParams.get('person_id') ?? ''
      const date = url.searchParams.get('date') ?? ''
      await route.fulfill({ contentType: 'text/html', body: `<!doctype html><html><body><main data-testid="screen-t6">
        <select data-testid="t6-person"><option value="${personId}" selected>E01</option></select>
        <input data-testid="t6-date" type="date" value="${date}">
      </main></body></html>` })
    })
    const allowed = await inspectDeviceGuidance(allowedPage, {
      department: 'QA', date: DATE, worker: 'E01', expectedPersonId: PERSON, followLink: true,
    }, { config })
    assert.equal(allowed.guidanceVisible, true)
    assert.equal(allowed.linkVisible, true)
    assert.equal(allowed.linkPersonIdPresent, true)
    assert.equal(allowed.linkDateMatchesSheet, true)
    assert.equal(allowed.followed, true)
    assert.equal(allowed.destination, 'T-6')
    assert.equal(allowed.selectedPersonMatchesLink, true)
    assert.equal(allowed.selectedDateMatchesLink, true)
    assert.equal(allowed.linkedPersonMatchesExpected, true)
    assert.equal(allowed.selectedPersonMatchesExpected, true)
    await allowedPage.close()

    const mismatchPage = await browser.newPage()
    await mismatchPage.route('**/attendance/approval-inbox*', (route) => route.fulfill({ contentType: 'text/html', body: sheetMarkup(true) }))
    await mismatchPage.route('**/attendance/punch-inspector*', async (route) => {
      const url = new URL(route.request().url())
      const personId = url.searchParams.get('person_id') ?? ''
      const date = url.searchParams.get('date') ?? ''
      await route.fulfill({ contentType: 'text/html', body: `<!doctype html><html><body><main data-testid="screen-t6">
        <select data-testid="t6-person"><option value="${personId}" selected>E01</option></select>
        <input data-testid="t6-date" type="date" value="${date}">
      </main></body></html>` })
    })
    const mismatch = await inspectDeviceGuidance(mismatchPage, {
      department: 'QA', date: DATE, worker: 'E01', expectedPersonId: 'another-synthetic-person', followLink: true,
    }, { config })
    assert.equal(mismatch.followed, true)
    assert.equal(mismatch.selectedPersonMatchesLink, true)
    assert.equal(mismatch.linkedPersonMatchesExpected, false)
    assert.equal(mismatch.selectedPersonMatchesExpected, false)
    await mismatchPage.close()
    console.log('PASS: T-16 link state is permission-gated, and the expected-person check detects a self-consistent link to the wrong person.')
  } finally {
    await browser.close()
  }
}
