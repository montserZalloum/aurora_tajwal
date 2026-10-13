import assert from 'node:assert/strict'
import { launchBrowser } from '../browser.js'
import { loadConfig } from '../config.js'
import { setDisplayName } from './e2.js'

const PERSON = 'synthetic-e2-display-name-person'
const INITIAL_ENGLISH_NAME = 'QA synthetic unchanged'

export async function runE2DisplayNameSmoke(): Promise<void> {
  const config = loadConfig()
  const browser = await launchBrowser(config)
  const page = await browser.newPage()
  let payload: Record<string, unknown> = {}
  try {
    await page.route('**/employee/file*', (route) => route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<!doctype html><html><body><main data-testid="screen-e2" style="display:block">
        <button type="button" data-testid="e2-section-tab">البيانات الأساسية</button>
        <input data-testid="e2-name-ar" value="موظف اختبار QA-OLD">
        <input data-testid="e2-name-en" value="${INITIAL_ENGLISH_NAME}">
        <button type="button" data-testid="e2-save">حفظ</button>
        <span id="saved" hidden>تم الحفظ بنجاح</span>
        <script>
          document.querySelector('[data-testid="e2-save"]').addEventListener('click', async () => {
            await fetch('/api/persons/${PERSON}', {
              method: 'PUT', headers: { 'content-type': 'application/json' },
              body: JSON.stringify({
                name_ar: document.querySelector('[data-testid="e2-name-ar"]').value,
                name_en: document.querySelector('[data-testid="e2-name-en"]').value,
              }),
            })
            document.querySelector('#saved').hidden = false
          })
        </script>
      </main></body></html>`,
    }))
    await page.route(`**/api/persons/${PERSON}`, async (route) => {
      payload = route.request().postDataJSON() as Record<string, unknown>
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ name_ar: payload.name_ar, name_en: payload.name_en }),
      })
    })

    const result = await setDisplayName(page, { person: 'QA alias', personId: PERSON, alias: 'QA-E2-NAME' }, { config })
    assert.deepEqual(result, { status: 200, nameMatches: true, englishNamePreserved: true })
    assert.equal(payload.name_ar, 'موظف اختبار QA-E2-NAME')
    assert.equal(payload.name_en, INITIAL_ENGLISH_NAME)
    assert.equal(await page.getByTestId('e2-change-reason').count(), 0)
    console.log('PASS: E-2 display-name action saves a synthetic Arabic alias, preserves the English name, and requires no reason for a name-only edit.')
  } finally {
    await page.close()
    await browser.close()
  }
}
