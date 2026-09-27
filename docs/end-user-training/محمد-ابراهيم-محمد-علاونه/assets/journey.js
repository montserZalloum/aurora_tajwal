/* Generated from PLAN.md; lesson pages use only data-lesson and never write prev/next links. */
(() => {
  'use strict'

  const MANIFEST = [
    {n:'00',slug:'start',file:'00-start.html',title:'قبل أن تبدأ',part:'A',gaps:[]},
    {n:'01',slug:'accounts',file:'01-accounts.html',title:'الحسابات التي ستستخدمها',part:'A',gaps:[]},
    {n:'02',slug:'client',file:'02-client.html',title:'إنشاء العميل',part:'A',gaps:[]},
    {n:'03',slug:'commercial-contract',file:'03-commercial-contract.html',title:'العقد التجاري',part:'A',gaps:['G-01']},
    {n:'04',slug:'job-title',file:'04-job-title.html',title:'المسمى والدرجة',part:'A',gaps:[]},
    {n:'05',slug:'price-list',file:'05-price-list.html',title:'قائمة الأسعار',part:'A',gaps:[]},
    {n:'06',slug:'site',file:'06-site.html',title:'الموقع',part:'A',gaps:[]},
    {n:'07',slug:'department',file:'07-department.html',title:'القسم',part:'A',gaps:['G-02']},
    {n:'08',slug:'shifts',file:'08-shifts.html',title:'الورديتان',part:'A',gaps:[]},
    {n:'09',slug:'cycle',file:'09-cycle.html',title:'دورة 14 يوماً',part:'A',gaps:[]},
    {n:'10',slug:'pattern',file:'10-pattern.html',title:'نمط العمل',part:'A',gaps:[]},
    {n:'11',slug:'employee-registration',file:'11-employee-registration.html',title:'تسجيل يزن واعتماده',part:'B',gaps:['G-03']},
    {n:'12',slug:'employee-file',file:'12-employee-file.html',title:'ملف الموظف',part:'B',gaps:['G-04']},
    {n:'13',slug:'employment-contract',file:'13-employment-contract.html',title:'عقد العمل التشغيلي',part:'B',gaps:['G-05','G-06','G-07']},
    {n:'14',slug:'assignment',file:'14-assignment.html',title:'إسناد النمط',part:'B',gaps:[]},
    {n:'15',slug:'required-hours',file:'15-required-hours.html',title:'الساعات المطلوبة',part:'B',gaps:['G-14']},
    {n:'16',slug:'devices',file:'16-devices.html',title:'جهازا البصمة',part:'B',gaps:['G-08']},
    {n:'17',slug:'badge-mapping',file:'17-badge-mapping.html',title:'ربط البطاقة',part:'B',gaps:[]},
    {n:'18',slug:'punch-import',file:'18-punch-import.html',title:'استيراد ملف البصمات',part:'B',gaps:[]},
    {n:'19',slug:'punch-inspection',file:'19-punch-inspection.html',title:'فحص البصمات',part:'B',gaps:[]},
    {n:'20',slug:'employee-month',file:'20-employee-month.html',title:'مراجعة شهر الموظف',part:'B',gaps:['G-09']},
    {n:'21',slug:'rest-day-work',file:'21-rest-day-work.html',title:'العمل في أيام الراحة',part:'C',gaps:['G-09']},
    {n:'22',slug:'exceptions-ot',file:'22-exceptions-ot.html',title:'الاستثناءات وتفويض الإضافي',part:'C',gaps:['G-10','G-11']},
    {n:'23',slug:'daily-sheet-signing',file:'23-daily-sheet-signing.html',title:'توقيع الكشف اليومي',part:'C',gaps:['G-02']},
    {n:'24',slug:'client-approval',file:'24-client-approval.html',title:'اعتماد ممثل العميل',part:'C',gaps:['G-02','G-12']},
    {n:'25',slug:'payroll-run',file:'25-payroll-run.html',title:'تشغيل رواتب تموز 2026',part:'C',gaps:['G-04','G-05']},
    {n:'26',slug:'payslip',file:'26-payslip.html',title:'قسيمة الراتب',part:'C',gaps:['G-04','G-05']},
    {n:'27',slug:'period-close',file:'27-period-close.html',title:'إقفال الفترة',part:'C',gaps:['G-10','G-13']},
    {n:'28',slug:'reference-comparison',file:'28-reference-comparison.html',title:'المقارنة بالحالة المرجعية',part:'C',gaps:['G-02','G-04','G-05','G-10']},
  ]
  const PARTS = {
    A: 'تهيئة العميل والموقع والروستر',
    B: 'الموظف والأجهزة والبصمات',
    C: 'مراجعة الدوام والاعتمادات والراتب والإقفال',
  }
  const $ = (selector, root=document) => root.querySelector(selector)
  const esc = (value) => String(value).replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))

  function lessonHref(item) { return `lessons/${item.file}` }
  function renderIndex() {
    const root = $('[data-journey-index]')
    if (!root) return
    root.innerHTML = ['A','B','C'].map((part) => {
      const items = MANIFEST.filter((item) => item.part === part)
      return `<section class="part"><h2>${esc(PARTS[part])}</h2><div class="lesson-index">${items.map((item) =>
        `<a class="lesson-link" href="${lessonHref(item)}"><span class="n">${item.n}</span><span>${esc(item.title)}</span><span class="gap-count ${item.gaps.length ? '' : 'zero'}">${item.gaps.length ? `فجوات ${item.gaps.length}` : 'بلا فجوة مسجلة'}</span></a>`
      ).join('')}</div></section>`
    }).join('')
  }

  function renderLesson() {
    const body = document.body
    const currentNo = body.dataset.lesson
    if (!currentNo) return
    const index = MANIFEST.findIndex((item) => item.n === currentNo)
    if (index < 0) return
    const current = MANIFEST[index]
    const previous = MANIFEST[index - 1]
    const next = MANIFEST[index + 1]
    const pathPrefix = location.pathname.includes('/lessons/') ? '' : 'lessons/'
    const nav = $('[data-lesson-nav]')
    if (nav) nav.innerHTML = `<a href="${previous ? `${pathPrefix}${previous.file}` : '#'}" ${previous ? '' : 'aria-disabled="true"'}>السابق</a><a class="index-link" href="${pathPrefix}../index.html">العودة إلى الرحلة</a><a href="${next ? `${pathPrefix}${next.file}` : '#'}" ${next ? '' : 'aria-disabled="true"'}>التالي</a>`
    const rail = $('[data-progress-rail]')
    if (rail) {
      rail.setAttribute('aria-label', 'موضع الدرس في الرحلة')
      rail.innerHTML = MANIFEST.map((item, i) => {
        const state = i === index ? 'current' : i < index ? 'completed' : 'upcoming'
        const href = `${pathPrefix}${item.file}`
        return i === index ? `<span class="${state}" aria-current="step"><b>${item.n}</b> ${esc(item.title)}</span>` : `<a class="${state}" href="${href}"><b>${item.n}</b> ${esc(item.title)}</a>`
      }).join('')
    }
    const completion = $('[data-mark-done]')
    if (completion) {
      const key = `tajwal-journey-done-${currentNo}`
      try {
        completion.checked = localStorage.getItem(key) === '1'
        completion.addEventListener('change', () => {
          try { localStorage.setItem(key, completion.checked ? '1' : '0') } catch (_) { /* storage is optional */ }
        })
      } catch (_) { completion.hidden = true }
    }
  }

  renderIndex()
  renderLesson()
})()
