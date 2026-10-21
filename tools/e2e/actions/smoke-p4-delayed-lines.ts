import assert from 'node:assert/strict'
import { launchBrowser } from '../browser.js'
import { loadConfig } from '../config.js'
import { readPayslip } from './p4.js'

/** Status is already visible while the month-detail request is still in flight. */
export async function runP4DelayedLinesSmoke(): Promise<void> {
  const config = loadConfig()
  const browser = await launchBrowser(config)
  const page = await browser.newPage()
  let mode: 'marker' | 'fallback' | 'halted' = 'marker'
  let releaseEvents!: () => void
  const events = new Promise<void>(resolve => { releaseEvents = resolve })
  try {
    await page.route('**/api/events', async route => {
      await events
      await route.fulfill({ contentType: 'text/event-stream', body: ': closed\n\n' }).catch(() => undefined)
    })
    await page.route('**/api/qa-delayed-lines', async route => {
      await new Promise(resolve => setTimeout(resolve, 1000))
      await route.fulfill({contentType:'application/json',body:'{}'})
    })
    await page.route('**/*', async (route, request) => {
      if (!request.isNavigationRequest()) return route.fallback()
      return route.fulfill({contentType:'text/html; charset=utf-8',body:`<!doctype html><html><body><main data-testid="screen-p4">
        <input data-testid="p4-person-search-input"><button data-testid="p4-person-search-option">90000</button>
        <select data-testid="p4-period"><option value="2026-10">2026-10</option><option value="2026-07">2026-07</option></select>
        <span data-testid="p4-status">${mode === 'halted' ? "محجوبة" : "محسوبة"}</span><select data-testid="p4-version"><option value="current">current</option></select>
        <div><span>صافي الشخص (المُجمَّع)</span> ${mode === 'halted' ? "0.0000" : "1323.5974"}</div><section id="details"><span>جارٍ تحميل القسيمة…</span><table><tbody></tbody></table></section>
        </main><script>
          fetch('/api/events');
          document.querySelector('[data-testid=p4-period]').addEventListener('change',()=>{
            fetch('/api/qa-delayed-lines').then(()=>{
              document.querySelector('#details > span').textContent='بنود الاستحقاق';
              if (${mode !== 'fallback'}) {
                document.querySelector('#details').setAttribute('data-testid','p4-detail-ready');
                document.querySelector('#details').setAttribute('data-period','2026-07');
              }
              if (${mode !== 'halted'}) document.querySelector('tbody').innerHTML='<tr data-testid="p4-row" data-row-key="synthetic-basic"><td>الأجر الأساسي</td><td><span>1488.8656</span><button title="لماذا هذا الرقم؟">لماذا</button></td></tr>';
            });
          });
        </script></body></html>`})
    })
    const slip = await readPayslip(page,{person:'90000',month:'2026-07'},{config})
    assert.equal(slip.lines.length,1)
    assert.equal(slip.lines[0]?.amount,'1488.8656')
    mode = 'fallback'
    const older = await readPayslip(page,{person:'90000',month:'2026-07'},{config})
    assert.equal(older.lines.length,1)
    mode = 'halted'
    const halted = await readPayslip(page,{person:'90000',month:'2026-07'},{config})
    assert.equal(halted.lines.length,0)
    assert.equal(halted.status,'محجوبة')
    console.log('PASS: P-4 waits for selected-month detail with an open event request; marker, Arabic fallback and empty halted slip all pass.')
  } finally {
    releaseEvents()
    await page.close()
    await browser.close()
  }
}
