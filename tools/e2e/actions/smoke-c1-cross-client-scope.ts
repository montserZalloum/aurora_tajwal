import assert from 'node:assert/strict'
import { launchBrowser } from '../browser.js'
import { loadConfig } from '../config.js'
import { probeCrossClientReadScope } from './c1.js'

const FOREIGN_DEPARTMENT = '01ARZ3NDEKTSV4RRFFQ69G5FAV'
const DATE = '2026-07-07'

export async function runC1CrossClientScopeSmoke(): Promise<void> {
  const config = loadConfig()
  const browser = await launchBrowser(config)
  const page = await browser.newPage()
  let observedQueryCount = 0
  let apiProbe = 0
  try {
    await page.route('**/api/portal/client/sheets/daily*', async (route) => {
      const url = new URL(route.request().url())
      if (url.searchParams.get('department_id') === FOREIGN_DEPARTMENT && url.searchParams.get('date') === DATE) observedQueryCount += 1
      const mode = apiProbe++
      if (mode === 1) return route.fulfill({ status: 403, contentType: 'application/json', body: '{}' })
      if (mode === 2) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ rows: [{}], sheets: [], total_row_count: 1 }) })
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ rows: [], sheets: [], total_row_count: 0 }) })
    })
    await page.route('**/portal/client-daily*', (route) => route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><html><body><div data-testid="screen-c1" style="display:block;visibility:visible;width:100px;height:100px"></div></body></html>',
    }))

    const empty = await probeCrossClientReadScope(page, { date: DATE, foreignDepartmentId: FOREIGN_DEPARTMENT }, { config })
    assert.deepEqual({ status: empty.httpStatus, disposition: empty.disposition, rows: empty.rowCount, sheets: empty.sheetCount }, {
      status: 200, disposition: 'empty', rows: 0, sheets: 0,
    })
    assert.equal(observedQueryCount, 1)

    const refused = await probeCrossClientReadScope(page, { date: DATE, foreignDepartmentId: FOREIGN_DEPARTMENT }, { config })
    assert.equal(refused.disposition, 'refused')
    assert.equal(refused.httpStatus, 403)

    const exposed = await probeCrossClientReadScope(page, { date: DATE, foreignDepartmentId: FOREIGN_DEPARTMENT }, { config })
    assert.equal(exposed.disposition, 'exposed')
    assert.equal(exposed.rowCount, 1)
    assert.equal(observedQueryCount, 3)
    console.log('PASS: C-1 cross-client probe classifies empty, refused, and exposed reads using aggregate-only evidence.')
  } finally {
    await page.close()
    await browser.close()
  }
}
