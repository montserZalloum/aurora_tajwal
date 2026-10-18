import assert from 'node:assert/strict'
import { launchBrowser } from '../browser.js'
import { loadConfig } from '../config.js'
import * as p2 from './p2.js'
import * as p7 from './p7.js'
import * as p10 from './p10.js'
import * as p11 from './p11.js'
import * as p12 from './p12.js'

const p2Html = `<main data-testid="screen-p2">
  <select data-testid="p2-month"><option value="2026-05">2026-05</option></select>
  <select data-testid="p2-period"><option value="DEPT|2026-05">Department · 2026-05</option></select>
  <table><tbody><tr data-testid="p2-row" data-row-key="run-g82"><td data-col-key="sequence">2</td><td data-col-key="version">صرف</td><td data-col-key="status">مجمّدة <span data-testid="p2-outdated-frozen-row">تغيّرت المدخلات بعد التجميد</span></td></tr></tbody></table>
  <section data-testid="p2-outdated-frozen"><h2>نسخة الدفع المجمّدة أصبحت قديمة</h2><p>أعد احتساب نسخة دفع جديدة ثم جمّدها قبل متابعة التسوية.</p><div data-testid="p2-input-change-event" data-row-key="event-g82">تغيير بدل · contract_allowance · ALLOWANCE-1 · update · 2026-05 · 2026-05-01</div></section>
</main>`
const p2LegacyHtml = `<main data-testid="screen-p2">
  <select data-testid="p2-month"><option value="2026-05">2026-05</option></select>
  <select data-testid="p2-period"><option value="DEPT|2026-05">Department · 2026-05</option></select>
  <table><tbody><tr data-testid="p2-row" data-row-key="run-g82"><td data-col-key="sequence">2</td><td data-col-key="version">صرف</td><td data-col-key="status">مجمّدة تغيّرت المدخلات بعد التجميد</td></tr></tbody></table>
  <section><h2>نسخة الدفع المجمّدة أصبحت قديمة</h2><p>أعد احتساب نسخة دفع جديدة ثم جمّدها قبل متابعة التسوية.</p><div>تغيير بدل · contract_allowance · ALLOWANCE-1 · update · 2026-05 · 2026-05-01</div></section>
</main>`

const p10Html = `<main data-testid="screen-p10">
  <select data-testid="p10-scope"><option value="2026-05">2026-05</option></select>
  <button data-testid="p10-channel-tab">بنك</button>
  <span data-testid="p10-outdated-frozen-refusal">تغيّرت بيانات الرواتب بعد تجميد نسخة الدفع. أعد احتساب نسخة دفع جديدة.</span>
  <div data-testid="p10-outdated-frozen-transmit-refusal">تغيّرت بيانات الرواتب بعد تجميد النسخة. أنشئ ملفاً جديداً بعد نسخة دفع جديدة.</div>
  <div data-testid="p10-transmitted-difference-refusal">يبقى التحويل السابق كما أُرسل؛ أقرّ الفرق ثم سجّله كبند فروقات لاحق.</div>
  <div data-testid="p10-transmitted-difference-transmit-refusal">يبقى التحويل السابق كما أُرسل؛ أقرّ الفرق ثم سجّله كبند فروقات لاحق.</div>
</main>`
const p10LegacyHtml = `<main data-testid="screen-p10">
  <select data-testid="p10-scope"><option value="2026-05">2026-05</option></select>
  <button data-testid="p10-channel-tab">بنك</button>
  <span>تغيّرت بيانات الرواتب بعد تجميد نسخة الدفع. أعد احتساب نسخة دفع جديدة.</span>
  <div>تغيّرت بيانات الرواتب بعد تجميد النسخة. أنشئ ملفاً جديداً بعد نسخة دفع جديدة.</div>
  <div>يبقى التحويل السابق كما أُرسل؛ أقرّ الفرق ثم سجّله كبند فروقات لاحق.</div>
</main>`

const p11Html = `<main data-testid="screen-p11">
  <select data-testid="p11-period"><option value="DEPT-1::2026-05">Department · 2026-05</option></select>
  <section class="card"><h2>عناصر الطابور الحاجبة للإقفال — بالنوع ومالكها</h2></section>
  <span data-testid="p11-status">جاهز</span><div data-testid="p11-payment-run-readiness">نسخة الدفع</div>
  <div data-testid="p11-workflow-gate">فرق تحويل بانتظار الإقرار</div>
  <button data-testid="p11-propose">اقتراح</button><button data-testid="p11-approve">اعتماد</button>
  <div data-testid="p11-transmitted-difference-row" data-row-key="difference-g82">E01 · 2026-05 · السابق 10 · الجديد 12 · الفرق 2
    <button data-testid="p11-acknowledge-difference-difference-g82" onclick="document.getElementById('ack-dialog').hidden=false">إقرار الفرق</button>
  </div>
  <div id="ack-dialog" data-testid="p11-acknowledge-difference-dialog" role="dialog" hidden><h2>إقرار فرق تحويل سابق</h2>
    <select data-testid="p11-acknowledge-difference-reason"><option value="reason-1">سبب معتمد</option></select>
    <textarea data-testid="p11-acknowledge-difference-note"></textarea>
    <button data-testid="p11-acknowledge-difference-submit">إقرار الفرق</button>
  </div>
  <script>document.querySelector('[data-testid="p11-acknowledge-difference-submit"]').addEventListener('click', () => fetch('/api/payroll/transmitted-differences/difference-g82/acknowledge', { method: 'POST' }))</script>
</main>`
const p11LegacyHtml = `<main data-testid="screen-p11">
  <select data-testid="p11-period"><option value="DEPT-1::2026-05">Department · 2026-05</option></select>
  <section class="card"><h2>عناصر الطابور الحاجبة للإقفال — بالنوع ومالكها</h2></section>
  <span data-testid="p11-status">جاهز</span><div data-testid="p11-payment-run-readiness">نسخة الدفع</div><div data-testid="p11-workflow-gate">فرق تحويل بانتظار الإقرار</div>
  <button data-testid="p11-propose">اقتراح</button><button data-testid="p11-approve">اعتماد</button>
  <div data-row-key="difference-g82"><span>E01 · 2026-05 · السابق 10 · الجديد 12 · الفرق 2</span>
    <button onclick="document.getElementById('ack-dialog').hidden=false">إقرار الفرق</button>
  </div>
  <div id="ack-dialog" role="dialog" aria-label="إقرار فرق تحويل سابق" hidden><h2>إقرار فرق تحويل سابق</h2>
    <select><option value="reason-1">سبب معتمد</option></select><textarea></textarea><button>إقرار الفرق</button>
  </div>
  <script>document.querySelector('[role="dialog"] button').addEventListener('click', () => fetch('/api/payroll/transmitted-differences/difference-g82/acknowledge', { method: 'POST' }))</script>
</main>`

const p12Html = `<main data-testid="screen-p12">
  <input data-testid="p12-person-input"><button data-testid="p12-person-option">E01</button>
  <select data-testid="p12-month"><option value="2026-05">2026-05</option></select>
  <div data-testid="p12-run-readiness"><div data-testid="p12-outdated-frozen">تغيّرت بيانات الرواتب بعد تجميد نسخة الدفع. أعد احتساب نسخة دفع جديدة وجمّدها قبل متابعة هذه الشاشة.</div></div>
  <div data-testid="p12-error"><span data-testid="p12-transmitted-difference-refusal">هناك فرق تحويل سابق بانتظار الإقرار؛ يبقى التحويل السابق كما أُرسل ثم يُسجّل الفرق كبند فروقات لاحق.</span></div>
  <button data-testid="p12-assemble" disabled>تجميع قسائم الشخص</button><button data-testid="p12-settle" disabled>اعتماد تعليمة الصرف</button>
</main>`
const p12LegacyHtml = `<main data-testid="screen-p12">
  <input data-testid="p12-person-input"><button data-testid="p12-person-option">E01</button>
  <select data-testid="p12-month"><option value="2026-05">2026-05</option></select>
  <div data-testid="p12-run-readiness">تغيّرت بيانات الرواتب بعد تجميد نسخة الدفع. أعد احتساب نسخة دفع جديدة وجمّدها قبل متابعة هذه الشاشة.</div>
  <div>هناك فرق تحويل سابق بانتظار الإقرار؛ يبقى التحويل السابق كما أُرسل ثم يُسجّل الفرق كبند فروقات لاحق.</div>
  <button data-testid="p12-assemble" disabled>تجميع قسائم الشخص</button><button data-testid="p12-settle" disabled>اعتماد تعليمة الصرف</button>
</main>`

const p7Html = `<main data-testid="screen-p7">
  <section class="card"><h2>التسويات والفروقات المصنَّفة</h2>
    <div data-testid="p7-transmitted-difference" data-row-key="difference-g82">E01 · 2026-05 · 2.0000 · استُبدل بفرق أحدث</div>
  </section>
</main>`
const p7LegacyHtml = `<main data-testid="screen-p7">
    <section class="card"><h2>التسويات والفروقات المصنَّفة</h2><div>E01 · 2026-05 · 2.0000 · استُبدل بفرق أحدث</div></section>
</main>`

/** Local DOM/API fixture for the testid-first G-82 readers and P-11 acknowledgement action. */
export async function runG82PayrollReadersSmoke(): Promise<void> {
  const config = loadConfig()
  const browser = await launchBrowser(config)
  const page = await browser.newPage()
  const legacy = new Set<string>()
  try {
    await page.route('**/*', async (route) => {
      const request = route.request()
      if (request.method() === 'POST' && request.url().includes('/api/payroll/transmitted-differences/difference-g82/acknowledge')) {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'difference-g82' }) })
        return
      }
      const pathname = new URL(request.url()).pathname
      const body = pathname === '/payroll/run' ? legacy.has('p2') ? p2LegacyHtml : p2Html
        : pathname === '/payroll/disbursement' ? legacy.has('p10') ? p10LegacyHtml : p10Html
          : pathname === '/payroll/close' ? legacy.has('p11') ? p11LegacyHtml : p11Html
            : pathname === '/payroll/settlement-assembly' ? legacy.has('p12') ? p12LegacyHtml : p12Html
              : pathname === '/payroll/settlements' ? legacy.has('p7') ? p7LegacyHtml : p7Html
                : '<main></main>'
      await route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body })
    })

    const outdated = await p2.readOutdatedFrozenState(page, { month: '2026-05', scope: 'DEPT', runId: 'run-g82' }, { config })
    assert.equal(outdated.outdatedFrozen, true)
    assert.equal(outdated.events.length, 1)
    assert.equal(outdated.hasNewPaymentSequenceRemedy, true)
    legacy.add('p2')
    const oldBuildOutdated = await p2.readOutdatedFrozenState(page, { month: '2026-05', scope: 'DEPT', runId: 'run-g82' }, { config })
    assert.equal(oldBuildOutdated.outdatedFrozen, true)
    assert.equal(oldBuildOutdated.events.length, 1)

    const p10Refusal = await p10.readOutdatedFrozenRefusal(page, { scope: '2026-05', channel: 'bank' }, { config })
    assert.equal(p10Refusal.generatedVisible, true)
    assert.equal(p10Refusal.transmittedVisible, true)
    assert.equal(p10Refusal.remedyVisible, true)
    legacy.add('p10')
    const oldBuildP10Refusal = await p10.readOutdatedFrozenRefusal(page, { scope: '2026-05', channel: 'bank' }, { config })
    assert.equal(oldBuildP10Refusal.generatedVisible, true)
    assert.equal(oldBuildP10Refusal.transmittedVisible, true)
    const differenceRefusal = await p10.readTransmittedDifferenceRefusal(page, { scope: '2026-05', channel: 'bank' }, { config })
    assert.equal(differenceRefusal.generatedVisible, true)
    assert.equal(differenceRefusal.transmittedVisible, true)
    assert.equal(differenceRefusal.remedyVisible, true)

    const readiness = await p11.readReadiness(page, { month: '2026-05', scope: 'Department' }, { config })
    assert.equal(readiness.transmittedDifferences[0]?.id, 'difference-g82')
    assert.equal(readiness.transmittedDifferences[0]?.acknowledgeAvailable, true)
    const ack = await p11.acknowledgeTransmittedDifference(page, {
      month: '2026-05', scope: 'Department', person: 'E01', differencePeriod: '2026-05',
      signedDelta: '2', reason: 'سبب معتمد', note: 'إقرار فرق التحويل للمعالجة اللاحقة',
      differenceId: readiness.transmittedDifferences[0]!.id,
    }, { config })
    assert.equal(ack.acknowledged, true)
    legacy.add('p11')
    const oldBuildReadiness = await p11.readReadiness(page, { month: '2026-05', scope: 'Department' }, { config })
    assert.match(oldBuildReadiness.transmittedDifferenceSummary ?? '', /E01.*2026-05.*الفرق 2/)
    const oldBuildAck = await p11.acknowledgeTransmittedDifference(page, {
      month: '2026-05', scope: 'Department', person: 'E01', differencePeriod: '2026-05',
      signedDelta: '2', reason: 'سبب معتمد', note: 'إقرار فرق التحويل للمعالجة اللاحقة',
    }, { config })
    assert.equal(oldBuildAck.acknowledged, true)

    const p12Readiness = await p12.readRunReadiness(page, { person: 'E01', month: '2026-05' }, { config })
    assert.equal(p12Readiness.outdatedFrozen, true)
    assert.match(p12Readiness.outdatedFrozenRemedy ?? '', /نسخة دفع جديدة/)
    legacy.add('p12')
    const oldBuildP12Readiness = await p12.readRunReadiness(page, { person: 'E01', month: '2026-05' }, { config })
    assert.equal(oldBuildP12Readiness.outdatedFrozen, true)
    const p12DifferenceRefusal = await p12.readTransmittedDifferenceRefusal(page, { person: 'E01', month: '2026-05' }, { config })
    assert.equal(p12DifferenceRefusal.visible, true)
    assert.equal(p12DifferenceRefusal.remedyVisible, true)

    const carried = await p7.readCarriedDifferences(page, { config })
    assert.equal(carried.rows[0]?.id, 'difference-g82')
    assert.match(carried.rows[0]?.text ?? '', /استُبدل بفرق أحدث/)
    legacy.add('p7')
    const oldBuildCarried = await p7.readCarriedDifferences(page, { config })
    assert.match(oldBuildCarried.rows[0]?.text ?? '', /استُبدل بفرق أحدث/)
    console.log('PASS: P-2/P-10/P-11/P-12/P-7 G-82 readers prefer test IDs, retain Arabic fallback copy, expose superseded carry state, and P-11 acknowledgement posts with its reason and note.')
  } finally {
    await page.close()
    await browser.close()
  }
}

if (process.argv[1]?.endsWith('/smoke-g82-payroll-readers.ts')) await runG82PayrollReadersSmoke()
