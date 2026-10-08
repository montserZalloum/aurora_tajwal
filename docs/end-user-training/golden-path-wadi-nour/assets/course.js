/* Course-local manifest + offline page chrome. Works from file://; progress is optional. */
const COURSE_MANIFEST = { title: 'المسار الذهبي — وادي النور', lessons: [{"n": "00", "file": "00-start.html", "stage": "الدخول وتجهيز الحسابات", "title": "الدخول والأدوار", "goal": "اعرف الحساب المناسب لكل محطة قبل ما تبدأ."}, {"n": "01", "file": "01-client-contract.html", "stage": "تجهيز بيانات العميل", "title": "العميل والعقد التجاري", "goal": "أنشئ عميلاً وعقداً تجارياً يغطيان فترة التدريب."}, {"n": "02", "file": "02-site-department-package.html", "stage": "تجهيز بيانات العميل", "title": "الموقع والقسم وحزمة العمل", "goal": "أنشئ الموقع والقسم وحزمة العمل بقيم أيلول."}, {"n": "03", "file": "03-title-grade.html", "stage": "تجهيز بيانات العميل", "title": "المسمى والدرجة", "goal": "أضف المسمى والدرجة اللي رح يظهروا بعقد العمل."}, {"n": "04", "file": "04-scopes-chain.html", "stage": "الوصول والاعتماد", "title": "نطاقات البيانات وسلسلة الاعتماد", "goal": "أعطِ الحسابات نطاق الموقع الجديد وأنشئ سلسلة اعتماد أيلول."}, {"n": "05", "file": "05-client-rep.html", "stage": "الوصول والاعتماد", "title": "دعوة ممثل العميل", "goal": "أنشئ حساباً خارجياً لوادي النور وفعّله من رابط الدعوة."}, {"n": "06", "file": "06-shifts.html", "stage": "بناء جدول الدوام", "title": "أنواع الشفتات", "goal": "عرّف شفتاً كاملاً ونوعَي نصف شفت."}, {"n": "07", "file": "07-cycle.html", "stage": "بناء جدول الدوام", "title": "دورة الأربعة عشر يوم", "goal": "رتّب قطع الشفت والراحة بدورة تتكرر كل 14 يوم."}, {"n": "08", "file": "08-pattern.html", "stage": "بناء جدول الدوام", "title": "توليد نمط أيلول", "goal": "حوّل الدورة إلى جدول مؤرخ يغطي أيلول كله."}, {"n": "09", "file": "09-employee-onboarding.html", "stage": "تسجيل الموظف", "title": "تسجيل الموظف واعتماده", "goal": "أنشئ ملفاً تدريبياً وصحح اقتراح قراءة البطاقة قبل إرساله."}, {"n": "10", "file": "10-ss-contract.html", "stage": "عقد الموظف", "title": "الضمان الاجتماعي وعقد العمل", "goal": "سجل اشتراك الضمان، وبعده أنشئ عقد أيلول فقط."}, {"n": "11", "file": "11-assignment.html", "stage": "عقد الموظف", "title": "إسناد النمط", "goal": "اربط النمط المؤرخ بعقد الموظف من بداية أيلول."}, {"n": "12", "file": "12-device-badge.html", "stage": "إعداد البصمة", "title": "جهاز البصمة وربط البطاقة", "goal": "أنشئ جهازاً واحداً واربط به بطاقة التدريب."}, {"n": "13", "file": "13-attendance-import.html", "stage": "تسجيل الحضور", "title": "استيراد ملف الحضور", "goal": "عاين ملف الدخول والخروج ثم استورده."}, {"n": "14", "file": "14-daily-sheets.html", "stage": "اعتماد الدوام", "title": "إرسال كشوف أيلول اليومية", "goal": "أرسل كشفاً لكل يوم فيه حضور من الأيام الستة عشر."}, {"n": "15", "file": "15-internal-approvals.html", "stage": "اعتماد الدوام", "title": "اعتماد رئيس القسم والموارد البشرية", "goal": "اعتمد الكشوف الستة عشر على دفعتين بالترتيب."}, {"n": "16", "file": "16-client-approval.html", "stage": "اعتماد الدوام", "title": "اعتماد ممثل العميل", "goal": "اعتمد كشوف أيلول الستة عشر من بوابة العميل الشهرية."}, {"n": "17", "file": "17-review-classification.html", "stage": "مراجعة الحضور والتصنيف", "title": "مراجعة الطوابير وتصنيف الشهر", "goal": "راجع الطوابير حسب الموقع، وبعدها تأكد من تصنيف أيلول."}, {"n": "18", "file": "18-ss-readiness.html", "stage": "مراجعة ما قبل الراتب", "title": "مراجعة حد الضمان الاجتماعي", "goal": "تأكد من حد الأجر الساري قبل تشغيل الشهر."}, {"n": "19", "file": "19-payroll-run.html", "stage": "تشغيل الراتب", "title": "تشغيل رواتب أيلول", "goal": "احتسب نسخة الصرف لقسم التشغيل عن أيلول."}, {"n": "20", "file": "20-payslip.html", "stage": "قراءة الراتب", "title": "تقدير الضمان وقسيمة الراتب", "goal": "راجع تقدير الضمان الذي تكون بعد التشغيل، ثم احسب كل بند بالقسيمة."}, {"n": "21", "file": "21-period-close.html", "stage": "إقفال الراتب", "title": "إقفال فترة أيلول", "goal": "اقترح الإقفال بحساب الرواتب وخليه يعتمد من حساب الموارد البشرية."}, {"n": "22", "file": "22-cheat-sheet.html", "stage": "ملخص الرحلة", "title": "ملخّص الرحلة كاملة", "goal": "راجع ترتيب الشغل والقيم الأساسية والنتيجة المتوقعة."}] };
const STORE_KEY = 'tajwal-golden-path-wadi-nour-done';
function readDone() { try { return new Set(JSON.parse(localStorage.getItem(STORE_KEY) || '[]')); } catch { return new Set(); } }
function writeDone(s) { try { localStorage.setItem(STORE_KEY, JSON.stringify([...s])); } catch {} }
function isLesson() { return document.body.hasAttribute('data-lesson'); }
function base() { return isLesson() ? '../' : ''; }
function topbar(lessons, done) {
  const bar=document.createElement('header'); bar.className='topbar';
  const pct=Math.round(done.size/lessons.length*100);
  bar.innerHTML='<div class="wrap"><a class="brand" href="'+base()+'index.html">المسار الذهبي <span>· وادي النور</span></a><span class="spacer"></span><a href="'+base()+'index.html#journey">فهرس الدروس</a><span class="chip">أنهيت <b>'+done.size+'</b> من '+lessons.length+'</span></div><div class="progress"><i style="width:'+pct+'%"></i></div>';
  document.body.prepend(bar);
}
function chrome(lessons) {
  const n=document.body.getAttribute('data-lesson'); const i=lessons.findIndex(x=>x.n===n); if(i<0)return;
  const done=readDone(), main=document.querySelector('main');
  const label=document.createElement('label'); label.className='done-box';
  label.innerHTML='<input type="checkbox"'+(done.has(n)?' checked':'')+'> أنهيت هذا الدرس ورأيت النتيجة المتوقعة';
  label.querySelector('input').addEventListener('change',e=>{const s=readDone();e.target.checked?s.add(n):s.delete(n);writeDone(s);});
  main.append(label);
  const prev=lessons[i-1],next=lessons[i+1],nav=document.createElement('nav');nav.className='lesson-nav';
  nav.innerHTML=(prev?'<a href="'+prev.file+'"><small>الدرس السابق</small>'+prev.n+' · '+prev.title+'</a>':'<span class="empty"></span>')+'<a class="home" href="../index.html">الرحلة كاملة</a>'+(next?'<a class="next" href="'+next.file+'"><small>الدرس التالي</small>'+next.n+' · '+next.title+'</a>':'<span class="empty"></span>');
  main.append(nav); topbar(lessons,done); document.title='الدرس '+n+' — '+lessons[i].title+' · المسار الذهبي';
}
function index(lessons) {
  const host=document.getElementById('journey'); if(!host)return;
  const done=readDone();let stage='',html='';
  for(const l of lessons){if(l.stage!==stage){if(stage)html+='</ol>';stage=l.stage;html+='<h2 class="stage">'+stage+'</h2><ol class="journey">';}
    html+='<li class="'+(done.has(l.n)?'done':'')+'"><a href="lessons/'+l.file+'"><span class="jn">'+l.n+'</span><span><span class="jt">'+l.title+'</span><span class="jg">'+l.goal+'</span></span><span class="js">'+(done.has(l.n)?'✓ أُنجز':'افتح الدرس')+'</span></a></li>';}
  html+='</ol>';host.innerHTML=html;topbar(lessons,done);
}
async function init(){
  const lessons=COURSE_MANIFEST.lessons;
  window.TAJWAL_COURSE=COURSE_MANIFEST;
  if(isLesson())chrome(lessons); else index(lessons);
  document.querySelectorAll('.val').forEach(v=>v.addEventListener('click',()=>{try{navigator.clipboard?.writeText(v.textContent.trim());v.classList.add('copied');setTimeout(()=>v.classList.remove('copied'),800);}catch{}}));
}
document.addEventListener('DOMContentLoaded',init);
