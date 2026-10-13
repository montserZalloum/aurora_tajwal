import assert from 'node:assert/strict'
import { launchBrowser } from '../browser.js'
import { loadConfig } from '../config.js'
import { readDailySheet } from './t2.js'

const SCOPE = { date: '2026-07-07', site: 'QA site', department: 'QA department' }

function sheetMarkup(hasRows: boolean): string {
  const table = hasRows
    ? `<table><thead><tr><th>اليوم</th></tr></thead><tbody><tr data-testid="t2-row" data-row-key="synthetic"><td data-col-key="day">2026-07-07</td></tr></tbody></table>`
    : '<section><h2>لا توجد صفوف</h2></section>'
  return `<!doctype html><html><body><main data-testid="screen-t2">
    <input data-testid="t2-date" type="date" value="${SCOPE.date}">
    <select data-testid="t2-site"><option value="site-qa">${SCOPE.site}</option></select>
    <select data-testid="t2-department"><option value="department-qa">${SCOPE.department}</option></select>
    ${table}
  </main></body></html>`
}

/** Exercises the actual shared T-2 read action against populated and explicit-empty DOM states. */
export async function runT2ReadEmptySmoke(): Promise<void> {
  const config = loadConfig()
  const browser = await launchBrowser(config)
  try {
    const populatedPage = await browser.newPage()
    await populatedPage.route('**/attendance/daily-sheet*', (route) => route.fulfill({ contentType: 'text/html', body: sheetMarkup(true) }))
    const populated = await readDailySheet(populatedPage, SCOPE, { config })
    assert.deepEqual(populated.rows, [{ day: SCOPE.date }])
    await populatedPage.close()

    const emptyPage = await browser.newPage()
    emptyPage.setDefaultTimeout(250)
    await emptyPage.route('**/attendance/daily-sheet*', (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: sheetMarkup(false) }))
    await assert.rejects(readDailySheet(emptyPage, SCOPE, { config }))
    const empty = await readDailySheet(emptyPage, { ...SCOPE, allowEmpty: true }, { config })
    assert.deepEqual(empty.rows, [])
    await emptyPage.close()
    console.log('PASS: T-2 readDailySheet returns business rows, permits a verified empty result only with allowEmpty, and keeps the default row requirement.')
  } finally {
    await browser.close()
  }
}
