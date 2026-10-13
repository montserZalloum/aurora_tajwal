import assert from 'node:assert/strict'
import { launchBrowser } from '../browser.js'
import { loadConfig } from '../config.js'
import { HarnessError } from '../errors.js'
import { assertCompletedInPlace } from './c1.js'

const DATE = '2026-07-02'
const DATE_LABEL = '02/07/2026'
const DEPARTMENT = 'قسم QA الاختبار'

export async function runC1CompletedInPlaceSmoke(): Promise<void> {
  const browser = await launchBrowser(loadConfig())
  const page = await browser.newPage()
  try {
    await page.setContent(`<!doctype html><html><body>
      <main data-testid="screen-c1">
        <div data-testid="c1-department">
          <button data-row-key="synthetic-department-target" class="bg-white text-blue-700 font-bold shadow-sm border border-slate-200">${DEPARTMENT}</button>
          <button data-row-key="synthetic-department-other" class="text-slate-600 hover:text-slate-900 font-semibold">قسم آخر</button>
        </div>
        <article data-testid="c1-sheet" data-row-key="synthetic-sheet-key">${DATE_LABEL} مكتمل</article>
      </main>
    </body></html>`)

    const beforeUrl = page.url()
    const beforeTimeOrigin = await page.evaluate(() => performance.timeOrigin)
    const completed = await assertCompletedInPlace(page, { date: DATE, department: DEPARTMENT })
    assert.equal(completed.completedVisible, true)
    assert.equal(completed.sameDocument, true)
    assert.equal(completed.sheetKey, 'synthetic-sheet-key')
    assert.equal(page.url(), beforeUrl)
    assert.equal(await page.evaluate(() => performance.timeOrigin), beforeTimeOrigin)

    await page.evaluate(() => {
      const target = document.querySelector('[data-row-key="synthetic-department-target"]')
      const other = document.querySelector('[data-row-key="synthetic-department-other"]')
      if (!target || !other) throw new Error('synthetic department buttons missing')
      target.className = 'text-slate-600 hover:text-slate-900 font-semibold'
      other.className = 'bg-white text-blue-700 font-bold shadow-sm border border-slate-200'
    })
    await assert.rejects(
      assertCompletedInPlace(page, { date: DATE, department: DEPARTMENT }),
      (error: unknown) => error instanceof HarnessError && error.kind === 'CONFIGURATION',
    )
    assert.equal(page.url(), beforeUrl)
    assert.equal(await page.evaluate(() => performance.timeOrigin), beforeTimeOrigin)
    console.log('PASS: C-1 same-document assertion accepts the selected department and rejects a mismatched department without navigation.')
  } finally {
    await page.close()
    await browser.close()
  }
}
