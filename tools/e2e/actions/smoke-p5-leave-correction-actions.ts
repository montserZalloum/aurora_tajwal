import assert from 'node:assert/strict'
import { closeContext, createContext, launchBrowser } from '../browser.js'
import { loadConfig } from '../config.js'
import { decideLeaveCorrection, proposeLeaveCorrection, readLeaveHistory, withdrawLeaveCorrection } from './p5.js'

const REQUEST_ID = 'REQ-P5-CORRECTION-SMOKE'
const CORRECTION_ID = 'CORR-P5-CORRECTION-SMOKE'
const WITHDRAW_ID = 'CORR-P5-CORRECTION-WITHDRAW-SMOKE'

/** Selector and API contract smoke for the three reusable correction actions. */
export async function runP5LeaveCorrectionActionsSmoke(): Promise<void> {
  const config = loadConfig()
  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config })
  const page = await context.newPage()
  try {
    await page.route(`${config.appUrl}/api/**`, async (route) => {
      const url = new URL(route.request().url())
      const method = route.request().method()
      if (method === 'GET' && url.pathname === `/api/leave-requests/${REQUEST_ID}/correction-preview`) {
        await route.fulfill({ json: { attended_dates: ['2026-05-12'], non_working_dates: [] } })
        return
      }
      if (method === 'POST' && url.pathname === `/api/leave-requests/${REQUEST_ID}/corrections`) {
        await route.fulfill({ status: 200, json: { correction: { id: CORRECTION_ID, status: 'proposed' } } })
        return
      }
      if (method === 'POST' && url.pathname === `/api/leave-corrections/${CORRECTION_ID}/approve`) {
        await route.fulfill({ status: 200, json: { correction: { id: CORRECTION_ID, status: 'approved' } } })
        return
      }
      if (method === 'POST' && url.pathname === `/api/leave-corrections/${WITHDRAW_ID}/withdraw`) {
        await route.fulfill({ status: 200, json: { correction: { id: WITHDRAW_ID, status: 'withdrawn' } } })
        return
      }
      await route.fulfill({ status: 404, json: { message: 'unhandled smoke request' } })
    })
    await page.route(`${config.appUrl}/payroll/leave`, (route) => route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<!doctype html><html lang="ar"><body><main data-testid="screen-p5">
        <input data-testid="p5-person-input" />
        <button data-testid="p5-person-option">عامل التصحيح التجريبي</button>
        <table><tbody>
          <tr data-testid="p5-request-row" data-row-key="${REQUEST_ID}">
            <td>1</td><td>إجازة سنوية</td><td>11/05/2026 … 13/05/2026</td><td>3</td><td>8</td><td>استبدلت بتصحيح معتمد</td>
            <td><button data-testid="p5-correction-open-${REQUEST_ID}">تصحيح إجازة معتمدة</button></td>
          </tr>
          <tr data-testid="p5-request-row" data-row-key="REQ-P5-CORRECTION-REPLACEMENT">
            <td>2</td><td>إجازة سنوية</td><td>11/05/2026 … 11/05/2026</td><td>1</td><td>8</td><td>معتمدة</td><td></td>
          </tr>
        </tbody></table>
        <section data-testid="dialog-p5-leave-correction" style="display:none">
          <div data-testid="p5-correction-dialog">
            <div data-testid="p5-correction-attendance">12/05/2026</div>
            <select data-testid="p5-correction-kind"><option value="cancel">إلغاء</option><option value="replace">إبقاء فترات</option></select>
            <div id="ranges" style="display:none">
              <div data-testid="p5-correction-range-row-0"><input data-testid="p5-correction-range-from-0" type="date"><input data-testid="p5-correction-range-to-0" type="date"><button>حذف</button></div>
              <div data-testid="p5-correction-range-row-1"><input data-testid="p5-correction-range-from-1" type="date"><input data-testid="p5-correction-range-to-1" type="date"><button>حذف</button></div>
            </div>
            <button data-testid="p5-correction-add-range">إضافة فترة</button>
            <select data-testid="p5-correction-reason"><option value="REASON">عمل الموظف</option></select>
            <input data-testid="p5-correction-note">
            <button data-testid="p5-correction-submit" onclick="fetch('/api/leave-requests/${REQUEST_ID}/corrections', {method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({kind:'replace', ranges:[{from_date:'2026-05-11',to_date:'2026-05-11'},{from_date:'2026-05-13',to_date:'2026-05-13'}], reason_code_id:'REASON', note:'عمل الموظف'})})">إرسال</button>
          </div>
        </section>
        <section data-testid="p5-pending-correction-row">
          <button data-testid="p5-correction-approve-${CORRECTION_ID}" onclick="fetch('/api/leave-corrections/${CORRECTION_ID}/approve', {method:'POST', headers:{'content-type':'application/json'}, body:'{}'})">اعتماد التصحيح</button>
          <button data-testid="p5-withdraw-correction-${WITHDRAW_ID}" onclick="fetch('/api/leave-corrections/${WITHDRAW_ID}/withdraw', {method:'POST', headers:{'content-type':'application/json'}, body:'{}'})">سحب الطلب</button>
        </section>
        <section data-testid="p5-correction-history">
          <div data-testid="p5-correction-history-row-${CORRECTION_ID}"><div class="font-semibold">11/05/2026 … 13/05/2026 · عمل الموظف</div><div class="text-slate-500">عمل الموظف في اليوم المثبت بالحضور</div><div class="mt-1">الإجازة المحتفظ بها: 11/05/2026–11/05/2026، 13/05/2026–13/05/2026</div><span>تصحيح معتمد</span></div>
        </section>
        <script>
          document.querySelector('[data-testid="p5-person-option"]').addEventListener('click', () => {});
          document.querySelector('[data-testid="p5-correction-open-${REQUEST_ID}"]').addEventListener('click', async () => {
            await fetch('/api/leave-requests/${REQUEST_ID}/correction-preview');
            document.querySelector('[data-testid="dialog-p5-leave-correction"]').style.display = 'block';
          });
          document.querySelector('[data-testid="p5-correction-kind"]').addEventListener('change', (event) => {
            document.querySelector('#ranges').style.display = event.target.value === 'replace' ? 'block' : 'none';
          });
        </script>
      </main></body></html>`,
    }))
    await page.goto(`${config.appUrl}/payroll/leave`)

    const proposed = await proposeLeaveCorrection(page, {
      person: 'عامل التصحيح التجريبي', requestId: REQUEST_ID, kind: 'replace',
      ranges: [{ from: '2026-05-11' }, { from: '2026-05-13' }], reason: 'عمل الموظف', note: 'عمل الموظف في اليوم المثبت بالحضور',
    }, { config })
    assert.equal(proposed.status, 200)
    assert.equal(proposed.correctionId, CORRECTION_ID)
    assert.deepEqual(proposed.attendedDates, ['2026-05-12'])
    assert.deepEqual(proposed.ranges, [{ from: '2026-05-11' }, { from: '2026-05-13' }])

    const withdrawn = await withdrawLeaveCorrection(page, {
      person: 'عامل التصحيح التجريبي', correctionId: WITHDRAW_ID,
    }, { config })
    assert.equal(withdrawn.status, 200)
    assert.equal(withdrawn.decision, 'withdrawn')

    const decided = await decideLeaveCorrection(page, {
      person: 'عامل التصحيح التجريبي', correctionId: CORRECTION_ID, decision: 'approve',
    }, { config })
    assert.equal(decided.status, 200)
    assert.equal(decided.decision, 'approve')
    const history = await readLeaveHistory(page, { person: 'عامل التصحيح التجريبي' }, { config })
    assert.equal(history.correctionRows.length, 1)
    assert.equal(history.correctionRows[0]?.status, 'تصحيح معتمد')
    assert.deepEqual(history.requestRows.map((row) => row.status), ['superseded', 'approved'])
    process.stdout.write('PASS P-5 leave-correction action smoke: propose, decide, and read linked leave history.\n')
  } finally {
    await closeContext(context)
    await browser.close()
  }
}

if (process.argv[1]?.endsWith('/smoke-p5-leave-correction-actions.ts')) await runP5LeaveCorrectionActionsSmoke()
