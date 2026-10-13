import assert from 'node:assert/strict'
import { launchBrowser } from '../browser.js'
import { loadConfig } from '../config.js'
import { correctOcrField, persistOcrReview, resumeToOcrReview } from './e7.js'

const EMPTY_HINT = 'لا توجد قراءة بعد — صوّر الهوية أولاً ليقرأها الخادم.'
const OCR_HEADING = 'مساعدة OCR — قراءة تُعرض ولا تُقرِّر'

type Fixture = {
  id: string
  hasDocument: boolean
  storedFields?: Array<{ field: string; value: string; confidence: number }>
}

function markup(fixture: Fixture): string {
  const config = JSON.stringify(fixture)
  return `<!doctype html><html lang="ar"><body>
    <main id="fixture" data-config='${config.replaceAll("'", '&#39;')}'>
      ${fixture.hasDocument ? '<span data-testid="e7-row" data-row-key="id_passport">Synthetic uploaded ID</span>' : ''}
      <button id="e7-resume" type="button" data-testid="e7-resume">Resume</button>
      <button id="e7-submit" type="button" data-testid="e7-submit">Next</button>
      <button id="e7-final-submit" type="button" data-testid="e7-final-submit">Submit</button>
      <button id="e7-approve" type="button" data-testid="e7-approve">Approve</button>
      <section id="ocr-panel" hidden>
        <h1>${OCR_HEADING}</h1>
        <p id="empty-hint" hidden>${EMPTY_HINT}</p>
        <div id="ocr-rows"></div>
      </section>
    </main>
    <script>
      const fixture = JSON.parse(document.querySelector('#fixture').dataset.config)
      let nextClicks = 0
      function renderFields(fields) {
        const rows = document.querySelector('#ocr-rows')
        rows.replaceChildren()
        for (const field of fields) {
          const row = document.createElement('div')
          row.dataset.testid = 'e7-row'
          row.dataset.rowKey = field.field
          row.setAttribute('data-testid', 'e7-row')
          row.setAttribute('data-row-key', field.field)
          const value = document.createElement('span')
          value.textContent = field.value
          const input = document.createElement('input')
          input.setAttribute('data-testid', 'e7-ocr-' + field.field)
          input.value = field.value
          input.hidden = true
          const edit = document.createElement('button')
          edit.type = 'button'
          edit.setAttribute('data-testid', 'e7-edit-ocr')
          edit.addEventListener('click', () => {
            if (input.hidden) input.hidden = false
            else { value.textContent = input.value; input.hidden = true }
          })
          row.append(value, input, edit)
          rows.append(row)
        }
      }
      document.querySelector('#e7-submit').addEventListener('click', () => {
        if (nextClicks++ === 0) {
          document.querySelector('#ocr-panel').hidden = false
          document.querySelector('#empty-hint').hidden = false
          if (fixture.storedFields) {
            renderFields(fixture.storedFields)
            if (fixture.storedFields.length) document.querySelector('#empty-hint').hidden = true
          } else if (fixture.hasDocument) {
            fetch('/api/onboarding/' + fixture.id + '/ocr', { method: 'POST' })
              .then(response => response.json())
              .then(result => {
                renderFields(result.fields)
                if (result.fields.length) document.querySelector('#empty-hint').hidden = true
              })
          }
          return
        }
        const input = document.querySelector('[data-testid="e7-ocr-name_ar"]')
        fetch('/api/onboarding/' + fixture.id, {
          method: 'PUT', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name_ar: input?.value ?? '' }),
        })
      })
      document.querySelector('#e7-final-submit').addEventListener('click', () => {
        fetch('/api/onboarding/' + fixture.id + '/submit', { method: 'POST' })
      })
      document.querySelector('#e7-approve').addEventListener('click', () => {
        fetch('/api/onboarding/' + fixture.id + '/approve', { method: 'POST' })
      })
    </script>
  </body></html>`
}

async function openFixture(
  browser: Awaited<ReturnType<typeof launchBrowser>>,
  fixture: Fixture,
  responseFields: Array<{ field: string; value: string; confidence: number }>,
): Promise<{
  page: Awaited<ReturnType<typeof browser.newPage>>
  events: string[]
  state: { ocrPosts: number; ocrSettled: boolean; emptyWasVisibleWhilePending: boolean; persistedName: string }
}> {
  const page = await browser.newPage()
  const events: string[] = []
  const state = { ocrPosts: 0, ocrSettled: false, emptyWasVisibleWhilePending: false, persistedName: '' }
  await page.route('http://e7-smoke.test/**', async (route) => {
    const url = new URL(route.request().url())
    const ocrPath = `/api/onboarding/${fixture.id}/ocr`
    const draftPath = `/api/onboarding/${fixture.id}`
    if (url.pathname === '/' || url.pathname === '/employee/field-onboarding') {
      await route.fulfill({ contentType: 'text/html; charset=utf-8', body: markup(fixture) })
      return
    }
    if (url.pathname === ocrPath && route.request().method() === 'POST') {
      state.ocrPosts += 1
      await new Promise((resolve) => setTimeout(resolve, 180))
      state.emptyWasVisibleWhilePending = await page.getByText(EMPTY_HINT, { exact: true }).isVisible().catch(() => false)
      state.ocrSettled = true
      events.push(responseFields.length ? 'ocr-settled-with-fields' : 'ocr-settled-empty')
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ fields: responseFields }) })
      return
    }
    if (url.pathname === draftPath && route.request().method() === 'PUT') {
      const body = route.request().postDataJSON() as { name_ar?: string }
      state.persistedName = body.name_ar ?? ''
      events.push('correction')
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ person_name_ar: state.persistedName }) })
      return
    }
    if (url.pathname === `${draftPath}/submit` && route.request().method() === 'POST') {
      events.push('submit')
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 'submitted' }) })
      return
    }
    if (url.pathname === `${draftPath}/approve` && route.request().method() === 'POST') {
      events.push('approve')
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 'approved' }) })
      return
    }
    await route.abort()
  })
  await page.goto('http://e7-smoke.test/employee/field-onboarding')
  return { page, events, state }
}

export async function runE7OcrSettlementSmoke(): Promise<void> {
  const config = loadConfig()
  const browser = await launchBrowser(config)
  try {
    const delay = await openFixture(browser, {
      id: 'e7-delay-smoke', hasDocument: true,
    }, [{ field: 'name_ar', value: 'SYNTHETIC_OCR_VALUE', confidence: 71 }])
    const delayedResult = await resumeToOcrReview(delay.page, 'e7-delay-smoke', null, { config })
    assert.deepEqual(delayedResult, { fields: ['name_ar'], source: 'response' })
    assert.equal(delay.state.ocrSettled, true)
    assert.equal(delay.state.emptyWasVisibleWhilePending, true)
    const alias = 'موظف اختبار QA-E7-DELAYED'
    assert.equal(await correctOcrField(delay.page, 'name_ar', alias), true)
    await persistOcrReview(delay.page, 'e7-delay-smoke', alias)
    assert.equal(delay.state.persistedName, alias)
    assert.deepEqual(delay.events, ['ocr-settled-with-fields', 'correction'])
    const submitted = delay.page.waitForResponse((response) => new URL(response.url()).pathname.endsWith('/e7-delay-smoke/submit'))
    await delay.page.getByTestId('e7-final-submit').click()
    assert.equal((await submitted).ok(), true)
    const approved = delay.page.waitForResponse((response) => new URL(response.url()).pathname.endsWith('/e7-delay-smoke/approve'))
    await delay.page.getByTestId('e7-approve').click()
    assert.equal((await approved).ok(), true)
    assert.deepEqual(delay.events, ['ocr-settled-with-fields', 'correction', 'submit', 'approve'])
    await delay.page.close()

    const empty = await openFixture(browser, { id: 'e7-empty-smoke', hasDocument: true }, [])
    const emptyResult = await resumeToOcrReview(empty.page, 'e7-empty-smoke', null, { config })
    assert.deepEqual(emptyResult, { fields: [], source: 'response' })
    assert.equal(empty.state.ocrSettled, true)
    assert.equal(empty.state.emptyWasVisibleWhilePending, true)
    assert.deepEqual(empty.events, ['ocr-settled-empty'])
    await empty.page.close()

    const fieldOnly = await openFixture(browser, { id: 'e7-field-only-smoke', hasDocument: true }, [
      { field: 'nationality', value: 'SYNTHETIC_VALUE', confidence: 81 },
    ])
    const fieldOnlyResult = await resumeToOcrReview(fieldOnly.page, 'e7-field-only-smoke', null, { config })
    assert.deepEqual(fieldOnlyResult, { fields: ['nationality'], source: 'response' })
    assert.equal(fieldOnly.state.ocrSettled, true)
    await fieldOnly.page.close()

    const noDocument = await openFixture(browser, { id: 'e7-no-document-smoke', hasDocument: false }, [])
    const noDocumentResult = await resumeToOcrReview(noDocument.page, 'e7-no-document-smoke', null, { config })
    assert.deepEqual(noDocumentResult, { fields: [], source: 'no-document' })
    assert.equal(noDocument.state.ocrPosts, 0)
    await noDocument.page.close()

    const storedEmpty = await openFixture(browser, {
      id: 'e7-stored-empty-smoke', hasDocument: true, storedFields: [],
    }, [])
    const storedResult = await resumeToOcrReview(storedEmpty.page, 'e7-stored-empty-smoke', [], { config })
    assert.deepEqual(storedResult, { fields: [], source: 'stored' })
    assert.equal(storedEmpty.state.ocrPosts, 0)
    await storedEmpty.page.close()

    console.log('PASS: delayed E-7 OCR waits through the transient empty hint; the reviewed alias persists before submit/approve, empty and field-only responses finish cleanly, and no-document/stored-empty resumes issue no OCR request.')
  } finally {
    await browser.close()
  }
}
