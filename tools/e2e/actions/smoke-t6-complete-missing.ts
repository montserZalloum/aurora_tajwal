import assert from 'node:assert/strict';
import { launchBrowser } from '../browser.js';
import { loadConfig } from '../config.js';
import { completeMissingPunch } from './t6.js';
export async function runT6CompleteMissingSmoke() {
    const config = loadConfig(), browser = await launchBrowser(config), page = await browser.newPage();
    let side: 'complete-in' | 'complete-out' = 'complete-out';
    const bodies: Array<Record<string, unknown>> = [];
    try {
        await page.route('**/*', async (route, request) => {
            const url = new URL(request.url());
            if (request.isNavigationRequest())
                return route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<main data-testid="screen-t6">
    <input data-testid="t6-search"><select data-testid="t6-person"><option value="">اختر</option><option value="fixture">مراجع البصمة</option></select><input type="date" data-testid="t6-date">
    <button data-testid="t6-complete-in" onclick="this.className='bg-blue-600'">إكمال الدخول المفقود</button><button data-testid="t6-complete-out" onclick="this.className='bg-blue-600'">إكمال الخروج المفقود</button>
    <select data-testid="t6-in-punch"><option value="event">18:06</option></select><select data-testid="t6-out-punch"><option value="event">18:11</option></select>
    <input type="time" data-testid="t6-typed-time"><select data-testid="t6-reason"><option value="forgot">نسيان البصمة</option></select><input data-testid="t6-note"><button data-testid="t6-submit">حفظ الإصلاح</button>
    </main><script>
     document.querySelector('[data-testid=t6-date]').addEventListener('change',event=>fetch('/api/persons/fixture/punches?date='+event.target.value));
     document.querySelector('[data-testid=t6-submit]').addEventListener('click',()=>fetch('/api/punches/pair',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({${side === 'complete-out' ? "in_event_id:'event',out_at" : "out_event_id:'event',in_at"}:document.querySelector('[data-testid=t6-typed-time]').value,reason_code_id:'forgot',note:document.querySelector('[data-testid=t6-note]').value})}));
    </script>` });
            if (url.pathname.endsWith('/punches'))
                return route.fulfill({ json: { rows: [{ id: 'event', punched_at: `${url.searchParams.get('date')}T${side === 'complete-out' ? '18:06' : '18:11'}:00+03:00`, punch_state: side === 'complete-out' ? 'check_in' : 'check_out', cleaning_state: 'kept', paired: false }], pairs: [] } });
            if (url.pathname === '/api/punches/pair') {
                bodies.push(request.postDataJSON());
                return route.fulfill({ json: { id: 'completed' } });
            }
            return route.fulfill({ json: {} });
        });
        for (const mode of ['complete-out', 'complete-in'] as const) {
            side = mode;
            const result = await completeMissingPunch(page, { alias: 'مراجع البصمة', date: '2026-07-15', side, existingPunchTime: side === 'complete-out' ? '18:06' : '18:11', missingTime: side === 'complete-out' ? '06:13' : '06:00', reasonName: 'نسيان البصمة', note: 'موعد موثق في مراجعة الحالة' }, { config });
            assert.equal(result.status, 200);
        }
        assert.equal(bodies[0]?.out_at, '06:13');
        assert.equal(bodies[1]?.in_at, '06:00');
        assert.equal(bodies[0]?.in_event_id, 'event');
        assert.equal(bodies[1]?.out_event_id, 'event');
        assert.ok(bodies.every(body => body.reason_code_id === 'forgot' && body.note === 'موعد موثق في مراجعة الحالة'));
        console.log('PASS: T-6 completion-in/out select the source event and submit the documented clock, reason and note.');
    }
    finally {
        await page.close();
        await browser.close();
    }
}
