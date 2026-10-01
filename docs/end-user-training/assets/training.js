/* Tajwal end-user training — the journey manifest and the page chrome.
   Every lesson page is: <body data-lesson="07"> … <main class="wrap"> … </main>
   This script adds the top bar, the progress bar, the «أنهيت هذا الدرس» box and the
   previous / journey / next navigation, all from LESSONS below (the single source of order). */

const LESSONS = [
  { n: '00', file: '00-start.html', stage: 'قبل أن تبدأ', title: 'الدخول والأدوار', goal: 'تعرّف على الحسابات الثلاثة التي ستستخدمها، وادخل إلى النظام.', gaps: ['G-05'] },
  { n: '01', file: '01-client.html', stage: 'العميل والموقع', title: 'إنشاء العميل', goal: 'أنشئ العميل «شركة البادية لصناعة الزجاج».' },
  { n: '02', file: '02-client-contract.html', stage: 'العميل والموقع', title: 'عقد العميل', goal: 'أنشئ العقد التجاري للعميل لسنة 2026.', gaps: ['G-01'] },
  { n: '03', file: '03-price-list.html', stage: 'العميل والموقع', title: 'قائمة الأسعار', goal: 'أنشئ قائمة أسعار العقد واعتمدها واربطها بالعقد.', gaps: ['G-01'] },
  { n: '04', file: '04-site.html', stage: 'العميل والموقع', title: 'إنشاء الموقع', goal: 'أنشئ موقع «مصنع البادية — الموقّر» تحت العميل.', gaps: ['G-02'] },
  { n: '05', file: '05-departments.html', stage: 'العميل والموقع', title: 'أقسام الموقع', goal: 'أنشئ قسمَي «الصيانة الكهربائية» و«الإنتاج».' },
  { n: '06', file: '06-shift.html', stage: 'الروستر', title: 'الشفت', goal: 'عرّف الشفت النهاري من 07:00 إلى 15:00.' },
  { n: '07', file: '07-cycle.html', stage: 'الروستر', title: 'دورة الدوام', goal: 'عرّف دورة «ستة أيام عمل ويوم راحة» تكون راحتها يوم الجمعة.' },
  { n: '08', file: '08-pattern.html', stage: 'الروستر', title: 'توليد نمط الدوام', goal: 'ولّد نمط الدوام لسنة 2026 من الدورة.', gaps: ['G-03'] },
  { n: '09', file: '09-register-employee.html', stage: 'الموظف', title: 'تسجيل الموظف', goal: 'سجّل «خالد يوسف العمري» وأرسل ملفه للاعتماد.', gaps: ['G-05', 'G-06'] },
  { n: '10', file: '10-approve-registration.html', stage: 'الموظف', title: 'اعتماد التسجيل', goal: 'اعتمد الملف ليحصل الموظف على رقمه الوظيفي.', gaps: ['G-05'] },
  { n: '11', file: '11-employee-file.html', stage: 'الموظف', title: 'ملف الموظف', goal: 'افتح ملف الموظف وأكمل بياناته الأساسية.', gaps: ['G-07', 'G-08'] },
  { n: '12', file: '12-employment-contract.html', stage: 'الموظف', title: 'عقد العمل', goal: 'أنشئ عقد العمل الشهري للموظف في قسم الصيانة الكهربائية.', gaps: ['G-07'] },
  { n: '13', file: '13-assignment.html', stage: 'الموظف', title: 'إسناد الموظف', goal: 'ضع الموظف على نمط الدوام بدءاً من 1 تموز 2026.', gaps: [] },
  { n: '14', file: '14-required-hours.html', stage: 'الموظف', title: 'الساعات المطلوبة', goal: 'تأكد من ساعات شهر آب المطلوبة من الموظف.', gaps: ['G-04', 'G-10'] },
  { n: '15', file: '15-device.html', stage: 'البصمة', title: 'جهاز البصمة', goal: 'سجّل جهاز البصمة الخاص بالموقع.', gaps: ['G-11'] },
  { n: '16', file: '16-badge.html', stage: 'البصمة', title: 'ربط بطاقة البصمة', goal: 'اربط البطاقة 7176 بالموظف على الجهاز الجديد.' },
  { n: '17', file: '17-import-punches.html', stage: 'البصمة', title: 'استيراد البصمات', goal: 'ارفع ملف بصمات شهر آب واستورده.' },
  { n: '18', file: '18-inspect-punches.html', stage: 'البصمة', title: 'فحص البصمات', goal: 'تأكد أن كل دخول اقترن بخروجه الصحيح.', gaps: [] },
  { n: '19', file: '19-employee-month.html', stage: 'المراجعة والاعتماد', title: 'مراجعة شهر الموظف', goal: 'اقرأ إجماليات شهر آب للموظف، ومنها أيام الغياب ودقائق التأخير.', gaps: [] },
  { n: '20', file: '20-rest-day-work.html', stage: 'المراجعة والاعتماد', title: 'العمل في يوم الراحة', goal: 'تعرّف على يوم الجمعة الذي عمل فيه الموظف خارج الروستر.', gaps: ['G-15'] },
  { n: '21', file: '21-review-items.html', stage: 'المراجعة والاعتماد', title: 'الإجراءات تحت التحقق', goal: 'عالج بنود العمل الإضافي غير المفوَّض.', gaps: ['G-13', 'G-14'] },
  { n: '22', file: '22-sign-daily-sheet.html', stage: 'المراجعة والاعتماد', title: 'إرسال كشف اليوم', goal: 'راجع كشف يوم واحد وأرسله إلى محطته التالية.', gaps: ['G-16'] },
  { n: '23', file: '23-client-rep.html', stage: 'المراجعة والاعتماد', title: 'دعوة ممثل العميل', goal: 'ادعُ ممثل العميل الذي سيعتمد الكشوف من بوابة العميل.' },
  { n: '24', file: '24-approval.html', stage: 'المراجعة والاعتماد', title: 'سلسلة الاعتماد وبوابة العميل', goal: 'جهّز السلسلة وتابع قرار المحطات وممثل العميل.', gaps: [] },
  { n: '25', file: '25-payroll-run.html', stage: 'الرواتب', title: 'احتساب الرواتب', goal: 'احسب رواتب قسم الصيانة الكهربائية لشهر آب.', gaps: ['G-19'] },
  { n: '26', file: '26-payslip.html', stage: 'الرواتب', title: 'قسيمة الراتب', goal: 'اقرأ قسيمة راتب الموظف لشهر آب.', gaps: ['G-08', 'G-20'] },
  { n: '27', file: '27-close-month.html', stage: 'الرواتب', title: 'إقفال الشهر', goal: 'اقترح إقفال شهر آب ثم اعتمده بحساب آخر.' },
  { n: '28', file: '28-final-check.html', stage: 'التحقق النهائي', title: 'المقارنة مع الحالة المرجعية', goal: 'قارن نتائج خالد مع نتائج الموظف المرجعي.', gaps: ['G-04', 'G-08', 'G-13', 'G-15'] },
];

const STORE_KEY = 'tajwal-training-done';

/* Severity of each open gap (keep in step with gaps.html). A lesson shows its worst one. */
const GAP_SEV = {
  'G-13': 3,
  'G-04': 2, 'G-08': 2, 'G-15': 2,
};
const SEV_BADGE = { 3: '⛔ خطوة متوقفة', 2: '≠ نتيجة مختلفة', 1: '⚠ فجوة بسيطة' };
function worstGap(ids) { return (ids || []).reduce((m, g) => Math.max(m, GAP_SEV[g] || 1), 0); }

function readDone() {
  try { return new Set(JSON.parse(localStorage.getItem(STORE_KEY) || '[]')); } catch (e) { return new Set(); }
}
function writeDone(set) {
  try { localStorage.setItem(STORE_KEY, JSON.stringify([...set])); } catch (e) { /* private window: completion is a convenience only */ }
}

function isLessonPage() { return document.body.hasAttribute('data-lesson'); }
function base() { return isLessonPage() ? '../' : ''; }

function topbar(doneCount) {
  const bar = document.createElement('header');
  bar.className = 'topbar';
  const pct = Math.round((doneCount / LESSONS.length) * 100);
  bar.innerHTML =
    '<div class="wrap">' +
    '<a class="brand" href="' + base() + 'index.html">رحلة التدريب <span>· تجوال</span></a>' +
    '<span class="spacer"></span>' +
    '<a href="' + base() + 'gaps.html">فجوات النظام</a>' +
    '<span class="chip">أنهيت <b>' + doneCount + '</b> من ' + LESSONS.length + '</span>' +
    '</div><div class="progress"><i style="width:' + pct + '%"></i></div>';
  document.body.prepend(bar);
}

function lessonChrome() {
  const n = document.body.getAttribute('data-lesson');
  const i = LESSONS.findIndex((l) => l.n === n);
  if (i < 0) return;
  const done = readDone();
  const main = document.querySelector('main') || document.body;

  const box = document.createElement('label');
  box.className = 'done-box';
  box.innerHTML = '<input type="checkbox"' + (done.has(n) ? ' checked' : '') + '> أنهيت هذا الدرس ورأيت النتيجة المتوقعة';
  box.querySelector('input').addEventListener('change', (e) => {
    const s = readDone();
    if (e.target.checked) s.add(n); else s.delete(n);
    writeDone(s);
  });
  main.appendChild(box);

  const prev = LESSONS[i - 1];
  const next = LESSONS[i + 1];
  const nav = document.createElement('nav');
  nav.className = 'lesson-nav';
  nav.innerHTML =
    (prev ? '<a class="prev" href="' + prev.file + '"><small>→ الدرس السابق</small>' + prev.n + ' · ' + prev.title + '</a>' : '<span class="empty"></span>') +
    '<a class="home" href="../index.html">الرحلة كاملة</a>' +
    (next ? '<a class="next" href="' + next.file + '"><small>الدرس التالي ←</small>' + next.n + ' · ' + next.title + '</a>' : '<span class="empty"></span>');
  main.appendChild(nav);
  document.title = 'الدرس ' + n + ' — ' + LESSONS[i].title + ' · رحلة التدريب';
  topbar(done.size);
}

function journey() {
  const host = document.getElementById('journey');
  if (!host) return;
  const done = readDone();
  let stage = '';
  let html = '';
  for (const l of LESSONS) {
    if (l.stage !== stage) {
      if (stage) html += '</ol>';
      stage = l.stage;
      html += '<h2 class="stage">' + stage + '</h2><ol class="journey">';
    }
    const sev = worstGap(l.gaps);
    const gaps = sev ? '<span class="has-gap sev' + sev + '">' + SEV_BADGE[sev] + '</span>' : '';
    html += '<li class="' + (done.has(l.n) ? 'done' : '') + '"><a href="lessons/' + l.file + '">' +
      '<span class="jn">' + l.n + '</span>' +
      '<span><span class="jt">' + l.title + '</span>' + gaps + '<span class="jg">' + l.goal + '</span></span>' +
      '<span class="js">' + (done.has(l.n) ? '✓ أُنجز' : 'لم يُنجز') + '</span></a></li>';
  }
  html += '</ol>';
  host.innerHTML = html;
  topbar(done.size);
}

function gapsPage() {
  if (!document.getElementById('gap-list')) return;
  topbar(readDone().size);
  const buttons = document.querySelectorAll('.filters button');
  buttons.forEach((b) => b.addEventListener('click', () => {
    buttons.forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    const f = b.getAttribute('data-filter');
    document.querySelectorAll('.gap-card').forEach((c) => {
      const closed = c.getAttribute('data-state') === 'closed';
      c.hidden = f === 'closed' ? !closed : f !== 'all' && (closed || c.getAttribute('data-sev') !== f);
    });
  }));
}

function copyValues() {
  document.querySelectorAll('.val').forEach((v) => {
    v.title = 'اضغط للنسخ';
    v.addEventListener('click', () => {
      const t = v.textContent.trim();
      if (navigator.clipboard) navigator.clipboard.writeText(t).catch(() => {});
      v.classList.add('copied');
      setTimeout(() => v.classList.remove('copied'), 900);
    });
  });
}

document.addEventListener('DOMContentLoaded', () => {
  if (isLessonPage()) lessonChrome();
  journey();
  gapsPage();
  copyValues();
});
