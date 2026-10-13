import assert from 'node:assert/strict'
import { launchBrowser } from '../browser.js'
import { loadConfig } from '../config.js'
import { readPersonFile } from './e2.js'

const PERSON = 'synthetic-person-id'

export async function runE2PersonReadSmoke(): Promise<void> {
  const config = loadConfig()
  const browser = await launchBrowser(config)
  const page = await browser.newPage()
  let responseStatus = 200
  try {
    await page.route('**/employee/file*', (route) => route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><html><body><div data-testid="screen-e2" style="display:block"><button data-testid="e2-section-tab">البيانات الأساسية</button><script>const id=new URL(location.href).searchParams.get('id');fetch('/api/persons/'+id,{credentials:'include'}).then(r=>{if(r.ok){const input=document.createElement('input');input.setAttribute('data-testid','e2-name-ar');document.body.append(input)}})</script></div></body></html>`,
    }))
    await page.route('**/api/persons/*', (route) => route.fulfill({
      status: responseStatus,
      contentType: 'application/json',
      body: responseStatus === 200 ? '{"id":"synthetic-person-id","name_ar":"alias-only"}' : '{}',
    }))

    const inside = await readPersonFile(page, { person: 'QA alias', personId: PERSON }, { config })
    assert.deepEqual(inside, { personDetailStatus: 200, profileVisible: true, sectionCount: 1 })

    responseStatus = 404
    const refused = await readPersonFile(page, { person: 'QA alias', personId: PERSON }, { config })
    assert.deepEqual(refused, { personDetailStatus: 404, profileVisible: false, sectionCount: 1 })
    console.log('PASS: E-2 read action distinguishes a populated person profile from persistent navigation tabs without returning profile values or person identifiers.')
  } finally {
    await page.close()
    await browser.close()
  }
}
