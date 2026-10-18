import assert from 'node:assert/strict'
import { launchBrowser } from '../browser.js'
import { loadConfig } from '../config.js'
import * as p5 from './p5.js'
import * as p2 from './p2.js'
import * as t7 from './t7.js'

const REQUEST_ID = 'LEAVE-SICK-SMOKE-1'
const DATE = '2026-05-12'
const MESSAGE = 'لا يمكن اعتماد طلب «إجازة سنوية»: يوجد حضور مسجّل في الأيام 2026-05-12، 2026-05-13. إذا كان الحضور غير صحيح، فخفّض ساعات الأجر من شاشة «شبكة الدوام الشهرية» مع تسجيل السبب، ثم أعد المحاولة. أمّا إذا كان الموظف قد عمل فعلاً، فصحّح الإجازة المعتمدة من شاشة «طلبات الإجازات والأرصدة» ← «تصحيح إجازة معتمدة» (يتطلب موافقة مستخدم ثانٍ).'

export async function runGdSickConflictCopySmoke(): Promise<void> {
  const config = loadConfig()
  const browser = await launchBrowser(config)
  try {
    const page = await browser.newPage()
    await page.route('**/gd-sick-smoke', (route) => route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><html><body>
        <button data-testid="p5-confirm-approve" onclick="fetch('/api/leave-requests/${REQUEST_ID}/approve',{method:'POST'}).then(async r=>{const body=await r.json();const box=document.querySelector('[data-testid=p5-approval-error]');box.textContent=body.message_ar;box.hidden=false})">اعتماد الطلب</button>
        <div data-testid="p5-approval-error" hidden></div>
      </body></html>`,
    }))
    await page.route(`**/api/leave-requests/${REQUEST_ID}/approve`, (route) => route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({ code: 'SickLeaveAttendanceConflict', message_ar: MESSAGE, details: { conflicting_dates: [DATE, '2026-05-13'] } }),
    }))
    await page.goto('http://localhost/gd-sick-smoke')
    const refusal = await p5.submitSickAttendanceConflictApproval(page, REQUEST_ID, { config })
    assert.equal(refusal.errorCode, 'SickLeaveAttendanceConflict')
    const p5Copy = await p5.readSickAttendanceRefusal(page, {}, { config })
    assert.deepEqual(p5Copy.dates, [DATE, '2026-05-13'])
    assert.equal(p5Copy.actionable, true)
    assert.equal(p5Copy.r8HoursReductionGuidance, true)
    assert.equal(p5Copy.leaveCorrectionGuidance, true)
    assert.equal(p5Copy.containsInternalScreenCode, false)
    assert.match(p5Copy.messageAr, /إجازة سنوية/)
    assert.doesNotMatch(p5Copy.messageAr, /المسؤول المخوّل/)

    await page.setContent(`<main>
      <aside data-testid="t7-sick-leave-attendance-conflict">حضور مسجّل خلال إجازة سنوية معتمدة. التاريخ المتعارض: 2026-05-12. يوجد حضور مسجّل في 2026-05-12 خلال إجازة «إجازة سنوية». إذا كان الحضور غير صحيح، فخفّض ساعات الأجر من شاشة «شبكة الدوام الشهرية» مع تسجيل السبب؛ يعيد النظام قياس البند. أمّا إذا كان الموظف قد عمل فعلاً، فصحّح الإجازة المعتمدة من شاشة «طلبات الإجازات والأرصدة» ← «تصحيح إجازة معتمدة» (يتطلب موافقة مستخدم ثانٍ).
        <a data-testid="t7-sick-leave-attendance-conflict-t1" href="/attendance/monthly-grid">فتح شبكة الدوام الشهرية لتصحيح الحضور</a>
      </aside>
    </main>`)
    const t7Copy = await t7.readSickLeaveAttendanceConflict(page, {}, { config })
    assert.equal(t7Copy.t1Link, '/attendance/monthly-grid')
    assert.match(t7Copy.text, /شبكة الدوام الشهرية/)
    assert.match(t7Copy.text, /إجازة سنوية/)
    assert.equal(t7Copy.r8HoursReductionGuidance, true)
    assert.equal(t7Copy.leaveCorrectionGuidance, true)
    assert.doesNotMatch(t7Copy.text, /المسؤول المخوّل/)
    assert.doesNotMatch(t7Copy.text, /(?:T|P)-\d/)
    assert.equal(t7Copy.resolveControlCount, 0)
    assert.equal(t7Copy.deferControlCount, 0)
    assert.equal(t7Copy.escalationControlCount, 0)

    await page.setContent(`<table><tbody><tr>
      <td><p data-testid="p2-sick-leave-attendance-conflict">إذا كان الحضور غير صحيح، فخفّض ساعات الأجر من <a data-testid="p2-sick-leave-attendance-conflict-t1" href="/attendance/monthly-grid">شبكة الدوام الشهرية</a> مع تسجيل السبب، ثم أعد تشغيل الرواتب. أمّا إذا كان الموظف قد عمل فعلاً، فصحّح الإجازة المعتمدة من شاشة «طلبات الإجازات والأرصدة» ← «تصحيح إجازة معتمدة» (يتطلب موافقة مستخدم ثانٍ).</p>
        <p data-testid="p2-sick-leave-attendance-conflict-details">الأيام المتعارضة: 2026-05-12، 2026-05-13. الإجازة: «إجازة سنوية». المبلغ الموقوف لهذا الشخص صفر؛ لا يُحتسب الأساسي ولا أجر الإجازة.</p>
      </td>
      <td><a data-testid="p2-queue-item" href="/attendance/queues?item=RQ-SICK-SMOKE-1">فتح تعارض 1</a>
        <a data-testid="p2-queue-item" href="/attendance/queues?item=RQ-SICK-SMOKE-2">فتح تعارض 2</a></td>
    </tr></tbody></table>`)
    const p2Copy = await p2.readSickLeaveAttendanceConflict(page, {}, { config })
    assert.deepEqual(p2Copy.conflictDates, [DATE, '2026-05-13'])
    assert.equal(p2Copy.zeroPay, true)
    assert.equal(p2Copy.queueHref, '/attendance/queues?item=RQ-SICK-SMOKE-1')
    assert.deepEqual(p2Copy.queueHrefs, [
      '/attendance/queues?item=RQ-SICK-SMOKE-1',
      '/attendance/queues?item=RQ-SICK-SMOKE-2',
    ])
    assert.equal(p2Copy.actionable, true)
    assert.equal(p2Copy.r8HoursReductionGuidance, true)
    assert.equal(p2Copy.leaveCorrectionGuidance, true)
    assert.match(p2Copy.detailsText, /إجازة سنوية/)
    assert.doesNotMatch(p2Copy.text, /المسؤول المخوّل/)
    assert.equal(p2Copy.monthlyGridHref, '/attendance/monthly-grid')
    assert.doesNotMatch(p2Copy.text, /(?:T|P)-\d/)
    await page.close()
    process.stdout.write('PASS G-93 P-5 refusal, T-7 R8/leave-correction guidance and no manual controls, P-2 dates/zero-pay guidance and T-7 link.\n')
  } finally {
    await browser.close()
  }
}

if (process.argv[1]?.endsWith('/smoke-gd-sick-conflict-copy.ts')) await runGdSickConflictCopySmoke()
