// The end-user manual (docs/end-user-manual/index.html) as presentation steps: one manual
// step per slide. Captions speak like a colleague the trainee is shadowing: why the step
// exists, what we do now, what to watch, and who takes the work next.
import path from 'node:path'
import { a1, a2, a3, a5, a13, a14, a15, a18, c1, e2, e3, e4, e7, p2, p4, p10, p11, p12, r1, r2, r5, t2, t4, t5, t7, t16 } from '../../actions/index.js'
import type { Stage, Step } from '../_presenter/types.js'
import { REP_PASSWORD } from '../_presenter/roles.js'

export const CLIENT = 'شركة أفق الوادي للتدريب'
export const SITE = 'موقع وادي النور التدريبي'
export const DEPT = 'قسم التشغيل التدريبي'
export const PERSON = 'رائد الوادي'
export const MONTH = '2026-09'
const JOB_TITLE = 'مشغّل مرافق تدريبية'
const PACKAGE = 'حزمة تشغيل وادي النور'
const PATTERN = 'GP-A1-2026-09'
const DEVICE = 'GPBIO001'
const BADGE = '88888888'
const FILES = path.resolve(import.meta.dirname, '../../../../docs/end-user-manual/files')
// The 16 working days of cycle GP-A1 in September: 6–13 and 20–27.
export const WORK_DAYS = [...Array.from({ length: 8 }, (_, i) => 6 + i), ...Array.from({ length: 8 }, (_, i) => 20 + i)]
  .map((day) => `${MONTH}-${String(day).padStart(2, '0')}`)

export { ROLES, REP_PASSWORD } from '../_presenter/roles.js'
export const STAGES: Stage[] = [
  { number: 1, title: 'إعداد العميل والموقع', goal: 'نبني «البيت» الذي سيعمل فيه الموظف: العميل وعقده، الموقع والقسم، حزمة العمل، والمسمى الوظيفي.', roles: ['admin', 'hr'] },
  { number: 2, title: 'الصلاحيات وسلسلة الاعتماد', goal: 'نقرّر من يرى بيانات هذا الموقع، ومن يعتمد كشوفه وبأي ترتيب، وندعو ممثل العميل.', roles: ['admin', 'rep'] },
  { number: 3, title: 'الروستر', goal: 'نعرّف الشفتات، ثم دورة من 14 يوماً، ثم نولّد منها أيام أيلول الفعلية.', roles: ['pm'] },
  { number: 4, title: 'الموظف وعقده', goal: 'يسجّل المشرف الموظف من الميدان، وتعتمده الموارد البشرية وتكمل ضمانه وعقده.', roles: ['sup', 'hr'] },
  { number: 5, title: 'إسناد الروستر وربط البصمة', goal: 'نربط الموظف بالدورة، ونسجّل جهاز البصمة، ونربط بطاقته بالجهاز.', roles: ['pm', 'hr'] },
  { number: 6, title: 'استيراد البصمة والكشوف اليومية', goal: 'تدخل حركات الدخول والخروج من ملف الجهاز، ويرسل المشرف كشف كل يوم للاعتماد.', roles: ['pm', 'sup'] },
  { number: 7, title: 'اعتماد الكشوف', goal: 'تمرّ الكشوف على سلسلة الاعتماد: رئيس القسم، ثم الموارد البشرية، ثم ممثل العميل.', roles: ['head', 'hr', 'rep'] },
  { number: 8, title: 'مراجعة الشهر', goal: 'قبل الرواتب نتأكد أنه لا مشكلات مفتوحة، وأن ساعات الموظف كما يجب.', roles: ['pm'] },
  { number: 9, title: 'الرواتب', goal: 'نحتسب رواتب القسم عن أيلول، ونقرأ القسيمة بنداً بنداً.', roles: ['pay'] },
  { number: 10, title: 'الصرف وإقفال الفترة', goal: 'نجمّد النتيجة، ونجهّز تعليمة الصرف وملف الدفع، ثم نقفل الشهر بشخصين.', roles: ['pay', 'hr'] },
]

const ok = (status: number | undefined, what: string) => {
  if (status !== undefined && (status < 200 || status >= 300)) throw new Error(`${what}: HTTP ${status}`)
}
export const fmt = (iso: string) => iso.split('-').reverse().join('/')

export const STEPS: Step[] = [
  {
    id: '1.1', stage: 1, title: 'تسجيل الدخول', role: 'admin', loginStep: true,
    path: 'صفحة تسجيل الدخول',
    why: 'كل عمل في النظام يُسجَّل باسم من قام به، والقائمة الجانبية تُظهر لكل شخص الشاشات الخاصة بدوره فقط. لذلك نبدأ دائماً بالحساب المناسب للخطوة.',
    doing: ['نترك [النطاق] على «طاقم تجوال» لأننا من موظفي الشركة.', 'نكتب [اسم المستخدم] «U-152» (مدير النظام) و[كلمة المرور].', 'نضغط [دخول].'],
    watch: 'ممثل العميل وحده يختار النطاق «ممثل عميل». سترى ذلك في المرحلة السابعة.',
    result: ['ظهرت الشاشة الرئيسية والقائمة الجانبية الخاصة بمدير النظام.'],
    next: 'نعرّف العميل الجديد وعقده التجاري.',
    run: async (w) => { await w.login('admin') },
  },
  {
    id: '1.2', stage: 1, title: 'العميل والعقد التجاري', role: 'admin',
    path: 'الإدارة والإعدادات ← العملاء والمواقع ← العملاء والعقود التجارية',
    why: 'العميل هو الجهة التي نعمل لديها. العقد التجاري يحدّد الفترة التي نعمل فيها لصالحه، وكل ما سيأتي بعده (الموقع، الحزمة، عقود الموظفين) يستند إليه.',
    doing: ['نضغط [عميل جديد] ونكتب الاسم: «شركة أفق الوادي للتدريب»، ثم [حفظ العميل].', 'نختار العميل ونضغط [إنشاء عقد].', 'في [ساري من تاريخ] نختار «01/09/2026» ونترك [حتى تاريخ] فارغاً: عقد مفتوح.', 'نضغط [حفظ العقد].'],
    watch: 'بعد أن يبدأ سريان العقد يُقفل عن التعديل، وأي تغيير لاحق يكون بإصدار جديد. لذلك نراجع التاريخ قبل الحفظ.',
    result: ['ظهر العميل وتحته عقد ساري من 01/09/2026، وحقل «ينتهي في» يقول «مفتوح».'],
    next: 'نضيف مكان العمل: الموقع والقسم.',
    run: async (w) => {
      const client = await a1.createClient(w.page, { nameAr: CLIENT }, w.opts)
      ok(client.status, 'إنشاء العميل')
      const contract = await a1.createCommercialContract(w.page, { clientName: CLIENT, validFrom: `${MONTH}-01` }, w.opts)
      ok(contract.status, 'إنشاء العقد')
      return { facts: [['العميل', CLIENT], ['العقد ساري من', '01/09/2026'], ['ينتهي في', 'مفتوح']] }
    },
  },
  {
    id: '1.3', stage: 1, title: 'الموقع والقسم', role: 'admin',
    path: 'الإدارة والإعدادات ← العملاء والمواقع ← المواقع والأقسام',
    why: 'الموقع هو مكان العمل الفعلي. القسم هو الوحدة الأهم في الدورة: عليه يُبنى الروستر، وإليه تُنسب الكشوف، وبه تُحتسب الرواتب.',
    doing: ['[موقع جديد] للعميل «شركة أفق الوادي للتدريب» باسم «موقع وادي النور التدريبي».', 'نختار الموقع ثم [قسم جديد] باسم «قسم التشغيل التدريبي».', '[تاريخ الفتح] «01/09/2026»، ونترك [خارج العقد الأساسي] غير مفعّل.'],
    result: ['ظهر الموقع تحت العميل، وفي جدول أقسامه «قسم التشغيل التدريبي» مفتوحاً من 01/09/2026.'],
    next: 'نربط العمل بالعقد التجاري عبر حزمة عمل.',
    run: async (w) => {
      ok((await a2.createSite(w.page, { client: CLIENT, nameAr: SITE }, w.opts) as { status?: number }).status, 'إنشاء الموقع')
      ok((await a2.createDepartment(w.page, { site: SITE, nameAr: DEPT, openedOn: `${MONTH}-01` }, w.opts) as { status?: number }).status, 'إنشاء القسم')
      return { facts: [['الموقع', SITE], ['القسم', DEPT], ['تاريخ الفتح', '01/09/2026']] }
    },
  },
  {
    id: '1.4', stage: 1, title: 'حزمة العمل', role: 'admin',
    path: 'الإدارة والإعدادات ← العملاء والمواقع ← حزم العمل وأوامر الشراء',
    why: 'حزمة العمل هي الجسر بين عقد الموظف والعقد التجاري للعميل؛ بها نعرف لاحقاً أن ساعات هذا الموظف تخصّ هذا العقد.',
    doing: ['[حزمة عمل جديدة]، والعميل «شركة أفق الوادي للتدريب» والعقد الذي أنشأناه للتو.', 'الاسم: «حزمة تشغيل وادي النور»، و[تاريخ البداية] «01/09/2026».', 'نترك تاريخ النهاية وسقف الميزانية فارغين، ثم [حفظ الحزمة].'],
    result: ['ظهرت «حزمة تشغيل وادي النور» بحالة نشطة، مرتبطة بعقد العميل.'],
    next: 'تتسلّم الموارد البشرية لتعريف المسمى الوظيفي والدرجة.',
    run: async (w) => {
      const result = await a3.createWorkPackage(w.page, {
        clientName: CLIENT, commercialContractLabel: `${CLIENT} — من 01/09/2026`, commercialContractValidFrom: `${MONTH}-01`,
        name: PACKAGE, validFrom: `${MONTH}-01`,
      }, w.opts) as { status?: number }
      ok(result.status, 'إنشاء حزمة العمل')
      return { facts: [['الحزمة', PACKAGE], ['الحالة', 'نشطة']] }
    },
  },
  {
    id: '1.5', stage: 1, title: 'المسمى الوظيفي والدرجة', role: 'hr',
    path: 'الإدارة والإعدادات ← المرجعيات ← المسميات الوظيفية والدرجات',
    handover: { gives: 'عميل وعقد وموقع وقسم وحزمة عمل جاهزة.', needs: 'تعريف المسمى الوظيفي والدرجة اللذين ستستخدمهما في عقد الموظف.' },
    why: 'المسمى والدرجة يصفان وظيفة الموظف في عقده. لاحظ أن الأجر لا يُدخل هنا؛ الأجر شأن عقد كل موظف.',
    doing: ['[إضافة مسمى]: «مشغّل مرافق تدريبية»، ثم [حفظ المسمى].', 'نختار المسمى ثم [إضافة درجة]: الرمز «GP-G1» والاسم «الدرجة التدريبية الأولى».'],
    result: ['ظهر المسمى «مشغّل مرافق تدريبية» وتحته الدرجة GP-G1.'],
    next: 'انتهت المرحلة الأولى. يعود مدير النظام لضبط الصلاحيات وسلسلة الاعتماد.',
    run: async (w) => {
      ok((await a5.createJobTitle(w.page, { nameAr: JOB_TITLE }, w.opts)).status, 'إنشاء المسمى')
      ok((await a5.createGrade(w.page, { titleName: JOB_TITLE, code: 'GP-G1', nameAr: 'الدرجة التدريبية الأولى' }, w.opts)).status, 'إنشاء الدرجة')
      return { facts: [['المسمى', JOB_TITLE], ['الدرجة', 'GP-G1']] }
    },
  },
  {
    id: '2.1', stage: 2, title: 'نطاقات البيانات', role: 'admin',
    path: 'الإدارة والإعدادات ← الوصول والحوكمة ← المستخدمون والأدوار والصلاحيات',
    handover: { gives: 'الإعداد الأساسي للعميل اكتمل، والمسمى الوظيفي جاهز.', needs: 'منح فريق الموقع صلاحية رؤية بيانات الموقع الجديد.' },
    why: 'الدور يحدّد ماذا يستطيع المستخدم أن يفعل، والنطاق يحدّد على أي بيانات. من لا يملك نطاقاً على الموقع لا تصله كشوفه للاعتماد مهما كان دوره.',
    doing: ['مشرف الموقع «U-121»: نطاق [موقع] ← «موقع وادي النور التدريبي».', 'رئيس القسم «U-112»: نطاق [موقع] ← الموقع نفسه.', 'مدير المشروع «U-140»: نطاق [عميل] ← «شركة أفق الوادي للتدريب».', 'كلها من «01/09/2026» مع سبب التغيير «تشغيل موقع وادي النور».'],
    watch: 'نسيان النطاق هو أكثر سبب شائع لعبارة «لا توجد بيانات» عند المستخدم.',
    result: ['ظهر النطاق الجديد في عمود «نطاق البيانات» لكل من المستخدمين الثلاثة.'],
    next: 'نحدّد مسار اعتماد الكشف اليومي.',
    run: async (w) => {
      const grants = [
        { login: 'U-121', scopeKind: 'site' as const, scopeRef: SITE },
        { login: 'U-112', scopeKind: 'site' as const, scopeRef: SITE },
        { login: 'U-140', scopeKind: 'client' as const, scopeRef: CLIENT },
      ]
      for (const grant of grants) {
        await w.say(`نطاق ${grant.login}…`)
        ok((await a13.grantScope(w.page, { ...grant, validFrom: `${MONTH}-01`, reason: 'تشغيل موقع وادي النور' }, w.opts)).status, `نطاق ${grant.login}`)
      }
      return { facts: [['مشرف الموقع U-121', `موقع: ${SITE}`], ['رئيس القسم U-112', `موقع: ${SITE}`], ['مدير المشروع U-140', `عميل: ${CLIENT}`]] }
    },
  },
  {
    id: '2.2', stage: 2, title: 'سلسلة الاعتماد', role: 'admin',
    path: 'الإدارة والإعدادات ← الوصول والحوكمة ← سلاسل الاعتماد',
    why: 'السلسلة هي «خط سير» الكشف اليومي: من يُعدّه، ومن يعتمده بعده، وبأي ترتيب. بدونها لا يستطيع المشرف إرسال أي كشف.',
    doing: ['نختار العميل ثم [إنشاء سلسلة].', 'نغيّر [تاريخ السريان] إلى «01/09/2026»؛ فهو يظهر افتراضياً بتاريخ اليوم.', 'أربع محطات: المُعِدّ «مشرف الموقع» ← مشرف «رئيس القسم» ← «الموارد البشرية» ← «ممثل العميل».'],
    watch: 'سيظهر تنبيه بعدم وجود حساب لممثل العميل. هذا متوقع، ويختفي بعد الخطوة التالية.',
    result: ['ظهرت رسالة «حُفظت سلسلة العميل.» والمحطات الأربع بالترتيب.'],
    next: 'ندعو ممثل العميل الذي سيعتمد في المحطة الأخيرة.',
    run: async (w) => {
      const result = await a14.createChainVersion(w.page, {
        client: CLIENT, valid_from: `${MONTH}-01`,
        stations: [
          { role: 'مشرف الموقع', kind: 'preparer', required: true, mode: 'single', sla: null },
          { role: 'رئيس القسم', kind: 'supervisor', required: true, mode: 'single', sla: 24 },
          { role: 'الموارد البشرية', kind: 'hr', required: true, mode: 'single', sla: 24 },
          { role: 'ممثل العميل', kind: 'client_rep', required: true, mode: 'single', sla: 24 },
        ],
      }, w.opts) as { status?: number }
      ok(result.status, 'إنشاء السلسلة')
      return { facts: [['1', 'المُعِدّ — مشرف الموقع'], ['2', 'مشرف — رئيس القسم'], ['3', 'الموارد البشرية'], ['4', 'ممثل العميل']] }
    },
  },
  {
    id: '2.3', stage: 2, title: 'دعوة ممثل العميل', role: 'admin',
    path: 'الإدارة والإعدادات ← الوصول والحوكمة ← المستخدمون الخارجيون والتفويضات',
    why: 'ممثل العميل شخص من خارج الشركة. لا ننشئ له كلمة مرور بأنفسنا؛ نرسل له دعوة، وهو يفعّل حسابه بكلمة مروره.',
    doing: ['[دعوة ممثل جديد]: الاسم «ممثل وادي النور»، العميل «شركة أفق الوادي للتدريب»، البريد «gp.rep@wadi-nour.example».', '[إرسال الدعوة] ثم ننسخ الرابط.', 'نفتح الرابط كما سيفعل الممثل، ونكتب كلمة مروره مرتين ثم [تفعيل الحساب].'],
    watch: 'الرابط يُعرض مرة واحدة ويصلح 72 ساعة. إن ضاع، نولّد رابطاً جديداً من صف الممثل.',
    result: ['تحوّلت حالة الممثل من «مدعو» إلى «نشط». اسم دخوله «gp.rep» بالنطاق «ممثل عميل».'],
    next: 'انتهت المرحلة الثانية. يتسلّم مدير المشروع لبناء الروستر.',
    run: async (w) => {
      const invite = await a18.inviteClientRepresentative(w.page, {
        client: CLIENT, displayName: 'ممثل وادي النور', email: 'gp.rep@wadi-nour.example', includeInvitationToken: true,
      }, w.opts)
      ok(invite.status, 'إرسال الدعوة')
      if (!('invitationToken' in invite) || !invite.invitationToken) throw new Error('الدعوة لم تُرجع رابط التفعيل.')
      await w.say('الممثل يفتح رابط الدعوة…')
      ok((await a13.acceptInvitation(w.page, { userId: invite.userId, token: invite.invitationToken, password: REP_PASSWORD }, w.opts)).status, 'تفعيل الحساب')
      w.loggedOut()
      return { facts: [['اسم الدخول', 'gp.rep'], ['الحالة', 'نشط']] }
    },
  },
  {
    id: '3.1', stage: 3, title: 'أنواع الشفتات', role: 'pm',
    path: 'الروستر والمطلوب ← تعريف الروستر ← أنواع الشفتات',
    handover: { gives: 'نطاق على العميل، وموقع وقسم وسلسلة اعتماد جاهزة.', needs: 'بناء روستر الموقع: الشفتات، الدورة، والنمط.' },
    why: 'الشفت يحدّد نافذة العمل في اليوم وعدد ساعاته الاسمية. نحتاج ثلاثة شفتات لأن دورة هذا الموقع تبدأ وتنتهي بأنصاف أيام.',
    doing: ['«نهاري كامل» من «06:00» إلى «18:00» (12 ساعة).', '«نصف نهاري مسائي» من «12:00» إلى «18:00» (6 ساعات).', '«نصف نهاري صباحي» من «06:00» إلى «12:00» (6 ساعات).'],
    result: ['ظهرت الشفتات الثلاثة، وساعاتها الاسمية 12 و6 و6.'],
    next: 'نرتّب الشفتات في دورة متكرّرة.',
    run: async (w) => {
      for (const shift of [
        { name: 'نهاري كامل', start: '06:00', end: '18:00' },
        { name: 'نصف نهاري مسائي', start: '12:00', end: '18:00' },
        { name: 'نصف نهاري صباحي', start: '06:00', end: '12:00' },
      ]) {
        await w.say(`شفت «${shift.name}»…`)
        ok((await r1.createShiftType(w.page, { ...shift, handover: null, site: SITE }, w.opts) as { status?: number }).status, shift.name)
      }
      return { facts: [['نهاري كامل', '06:00–18:00 · 12 س'], ['نصف نهاري مسائي', '12:00–18:00 · 6 س'], ['نصف نهاري صباحي', '06:00–12:00 · 6 س']] }
    },
  },
  {
    id: '3.2', stage: 3, title: 'الدورة', role: 'pm',
    path: 'الروستر والمطلوب ← تعريف الروستر ← تعريفات الدورات',
    why: 'الدورة تسلسل يتكرّر من الشفتات وأيام الراحة. نعرّفها مرة واحدة، والنظام يكرّرها على التقويم بلا نهاية.',
    doing: ['[دورة جديدة]: الرمز «GP-A1»، الاسم «دورة وادي النور 14 يوم».', 'الموقع والقسم، [طول الدورة] «14»، [تاريخ بداية الدورة] «06/09/2026» (يوم أحد).', 'التسلسل: مسائي × «1» ← نهاري كامل × «6» ← صباحي × «1» ← راحة × «6».'],
    watch: 'قبل الحفظ يجب أن يقول العدّاد «تم تغطية 14 من 14 يوماً».',
    result: ['ظهرت الدورة GP-A1 في القائمة.'],
    next: 'نحوّل الدورة إلى أيام فعلية في أيلول.',
    run: async (w) => {
      const result = await r2.createCycle(w.page, {
        code: 'GP-A1', name: 'دورة وادي النور 14 يوم', site: SITE, department: DEPT, lengthDays: 14, anchorDate: `${MONTH}-06`,
        segments: [{ shift: 'نصف نهاري مسائي', days: 1 }, { shift: 'نهاري كامل', days: 6 }, { shift: 'نصف نهاري صباحي', days: 1 }, { shift: '', days: 6 }],
      }, w.opts) as { status?: number }
      ok(result.status, 'إنشاء الدورة')
      return { facts: [['الرمز', 'GP-A1'], ['الطول', '14 يوماً'], ['تبدأ', '06/09/2026']] }
    },
  },
  {
    id: '3.3', stage: 3, title: 'توليد النمط', role: 'pm',
    path: 'الروستر والمطلوب ← تعريف الروستر ← تعريفات الدورات',
    why: 'التوليد يضع الدورة على التقويم فتصبح لكل يوم ساعاته المطلوبة. لا يمكن إسناد الدورة لموظف قبل توليدها مرة واحدة على الأقل.',
    doing: ['نختار الدورة GP-A1 ثم [توليد].', 'من «01/09/2026» إلى «30/09/2026»، و[رمز النمط] «GP-A1-2026-09».'],
    watch: 'لا حاجة لتوليد نمط جديد كل شهر؛ الموظف المُسنَد يتبع الدورة طوال مدة إسناده.',
    result: ['ظهرت رسالة «تم التوليد»، والمطلوب لشهر أيلول 168 ساعة.'],
    next: 'انتهت المرحلة الثالثة. ينتقل العمل إلى الميدان: مشرف الموقع يسجّل الموظف.',
    run: async (w) => {
      ok((await r2.generatePatterns(w.page, { cycle: 'GP-A1', from: `${MONTH}-01`, to: `${MONTH}-30`, periodKind: 'monthly_slice', patternCode: PATTERN }, w.opts) as { status?: number }).status, 'التوليد')
      const hours = w.sql(`SELECT round(coalesce(sum(pd.seconds),0)/3600.0)::int FROM roster_pattern rp JOIN pattern_day pd ON pd.roster_pattern_id=rp.id
        WHERE rp.code='${PATTERN}' AND rp.retired_at IS NULL AND pd.date BETWEEN '${MONTH}-01' AND '${MONTH}-30'`)
      return { facts: [['رمز النمط', PATTERN], ['المطلوب في أيلول', `${hours} ساعة`]] }
    },
  },
  {
    id: '4.1', stage: 4, title: 'التسجيل الميداني', role: 'sup',
    path: 'الموظفون والعقود ← الحشد والميدان ← التسجيل الميداني',
    handover: { gives: 'الموقع جاهز وروستره معرَّف.', needs: 'تسجيل الموظف الجديد «رائد الوادي» بوثائقه وإرساله للموارد البشرية.' },
    why: 'المشرف هو من يرى الموظف في أول يوم. يسجّله من الميدان بصورة هويته وصورته الشخصية، ولا يصبح موظفاً رسمياً حتى تعتمده الموارد البشرية.',
    doing: ['[الاسم الكامل] «رائد الوادي»، [تاريخ المباشرة] «01/09/2026»، الموقع «موقع وادي النور التدريبي».', 'نرفع نموذج الهوية والصورة الشخصية.', 'نراجع اسم «مساعدة OCR» ونصحّحه إن لزم، ثم [إرسال للاعتماد].'],
    watch: 'قراءة الهوية الآلية قد تقترح اسماً مختلفاً. المشرف مسؤول عن تصحيحه قبل الإرسال.',
    result: ['أصبح التسجيل «بانتظار اعتماد الموارد البشرية».'],
    next: 'الموارد البشرية تراجع التسجيل وتمنحه الرقم الوظيفي.',
    run: async (w) => {
      const draft = await e7.createDraft(w.page, {
        alias: 'raed', nameAr: PERSON, site: SITE, hireDate: `${MONTH}-01`,
        idDocument: path.join(FILES, 'training-id-sample.pdf'), photo: path.join(FILES, 'training-photo-sample.pdf'),
      }, w.opts)
      w.data.draftId = draft.id
      ok((await e7.submit(w.page, { draftId: draft.id, alias: 'raed', nameAr: PERSON }, w.opts) as { status?: number }).status, 'الإرسال للاعتماد')
      return { facts: [['الموظف', PERSON], ['الحالة', 'بانتظار الاعتماد']] }
    },
  },
  {
    id: '4.2', stage: 4, title: 'اعتماد التسجيل', role: 'hr',
    path: 'الموظفون والعقود ← الحشد والميدان ← التسجيل الميداني',
    handover: { gives: 'تسجيل ميداني لـ«رائد الوادي» بوثائقه، بانتظار الاعتماد.', needs: 'مراجعة البيانات والوثائق، ثم الاعتماد ومنح الرقم الوظيفي.' },
    why: 'اعتماد الموارد البشرية هو اللحظة التي يولد فيها الموظف رسمياً: يُمنح رقماً وظيفياً ويظهر في سجل الموظفين.',
    doing: ['في بطاقة [بانتظار الاعتماد] نفتح «رائد الوادي».', 'نراجع البيانات والوثائق، ثم [اعتماد ومنح الرقم الوظيفي].'],
    result: ['أصبحت الحالة «اعتُمدت» وظهر الرقم الوظيفي الجديد.'],
    next: 'نكمل ملفه: الضمان الاجتماعي.',
    run: async (w) => {
      const approved = await e7.approve(w.page, { draftId: w.data.draftId, alias: 'raed' }, w.opts)
      ok(approved.status, 'الاعتماد')
      const body = approved.json as { personId?: string; masterJobNumber?: string }
      if (!body.personId || !body.masterJobNumber) throw new Error('لم يُرجع الاعتماد رقماً وظيفياً.')
      w.data.personId = body.personId
      w.data.jobNumber = body.masterJobNumber
      return { facts: [['الرقم الوظيفي', body.masterJobNumber], ['الحالة', 'اعتُمدت']] }
    },
  },
  {
    id: '4.3', stage: 4, title: 'الضمان الاجتماعي', role: 'hr',
    path: 'الموظفون والعقود ← ملفات الموظفين ← سجل الموظفين ← فتح الملف الكامل',
    why: 'من بيانات الضمان في ملف الموظف يُحسب اقتطاع الضمان في راتبه. راتب الاشتراك هو الأساس الذي تُطبَّق عليه النسبة.',
    doing: ['نفتح ملف «رائد الوادي» ثم تبويب [الضمان والامتثال].', 'نفعّل [خاضع للضمان الاجتماعي]، وراتب الاشتراك «780.1000» من «01/09/2026».', 'سبب التعديل «اشتراك الموظف في الضمان»، ثم [حفظ].'],
    watch: 'كل تعديل على الضمان يحتاج سبباً، ويبقى في سجل التدقيق.',
    result: ['ظهرت رسالة «تم الحفظ بنجاح».'],
    next: 'آخر قطعة في ملف الموظف: عقد العمل.',
    run: async (w) => {
      const result = await e2.setSsEnrolment(w.page, {
        person: w.data.jobNumber, personId: w.data.personId, enrolled: true, enrolledFrom: `${MONTH}-01`, registeredWage: '780.1000', reason: 'اشتراك الموظف في الضمان',
      }, w.opts) as { status?: number }
      ok(result.status, 'حفظ الضمان')
      return { facts: [['راتب الاشتراك', '780.1000'], ['من', '01/09/2026']] }
    },
  },
  {
    id: '4.4', stage: 4, title: 'عقد العمل', role: 'hr',
    path: 'ملف الموظف ← إدارة العقود',
    why: 'العقد يربط الموظف بالموقع والقسم والمسمى، ويحدّد نوع الدوام والراتب. بدون عقد ساري لا روستر ولا رواتب.',
    doing: ['[إضافة عقد جديد]: الموقع والقسم، المسمى «مشغّل مرافق تدريبية» والدرجة «GP-G1».', 'من «01/09/2026» ونترك [ساري إلى تاريخ] فارغاً، والحزمة «حزمة تشغيل وادي النور».', '[نوع الدوام] «شفتات» وراتب شهري «780.1000»، و[تعيين كعقد أساسي]، ثم [تثبيت العقد].'],
    watch: 'نختار التاريخ قبل حزمة العمل؛ القائمة تعرض الحزم السارية في تاريخ بداية العقد فقط.',
    result: ['ظهر العقد ساري المفعول من 1 أيلول، بنوع دوام «شفتات» وراتب 780.1000.'],
    next: 'انتهت المرحلة الرابعة. مدير المشروع يُسند الدورة للموظف.',
    run: async (w) => {
      const result = await e3.createContract(w.page, {
        person: w.data.jobNumber, personId: w.data.personId, site: SITE, department: DEPT, jobTitle: JOB_TITLE, grade: 'GP-G1',
        attendanceType: 'شفتات', payRate: '780.1000', effectiveFrom: `${MONTH}-01`, workPackage: PACKAGE, isPrimary: true,
      }, w.opts) as { status?: number }
      ok(result.status, 'تثبيت العقد')
      w.data.contractId = w.sql(`SELECT id FROM employment_contract WHERE person_id='${w.data.personId}' ORDER BY created_at DESC LIMIT 1`)
      return { facts: [['نوع الدوام', 'شفتات'], ['الراتب الشهري', '780.1000'], ['ساري من', '01/09/2026 — مفتوح']] }
    },
  },
  {
    id: '5.1', stage: 5, title: 'إسناد النمط للموظف', role: 'pm',
    path: 'الروستر والمطلوب ← التخطيط والإسناد ← خط زمن الإسنادات',
    handover: { gives: 'موظف معتمد بعقد شفتات ساري من 01/09/2026.', needs: 'إسناد دورة الموقع له، وتسجيل جهاز البصمة.' },
    why: 'الإسناد يقول للنظام: «هذا الموظف يعمل وفق هذه الدورة». منه تُحسب ساعاته المطلوبة يوماً بيوم.',
    doing: ['[إسناد جديد] للموظف «رائد الوادي».', 'تاريخ البدء «01/09/2026» والعقد يُعبّآن من العقد تلقائياً.', 'النمط «GP-A1-2026-09»، ثم [إنشاء الإسناد].'],
    result: ['ظهر شريط الإسناد على خط زمن الموظف بدءاً من 1 أيلول، باسم الدورة «— مستمر».'],
    next: 'نسجّل جهاز البصمة الذي يقف على بوابة الموقع.',
    run: async (w) => {
      const patternId = w.sql(`SELECT id FROM roster_pattern WHERE code='${PATTERN}' AND retired_at IS NULL ORDER BY created_at DESC LIMIT 1`)
      ok((await r5.assign(w.page, { person: w.data.jobNumber, validFrom: `${MONTH}-01`, contract: w.data.contractId, pattern: PATTERN, patternId }, w.opts) as { status?: number }).status, 'الإسناد')
      return { facts: [['الموظف', PERSON], ['الدورة', 'GP-A1 — مستمر'], ['من', '01/09/2026']] }
    },
  },
  {
    id: '5.2', stage: 5, title: 'جهاز البصمة', role: 'pm',
    path: 'الإدارة والإعدادات ← الأجهزة والدوام ← أجهزة البصمة والتسجيل',
    why: 'كل بصمة تحمل الرقم التسلسلي للجهاز الذي سجّلها. بربط الجهاز بالموقع، تُنسب كل بصماته إلى هذا الموقع تلقائياً.',
    doing: ['[إضافة جهاز]: الرقم التسلسلي «GPBIO001»، الاسم «قارئ وادي النور»، الموديل «GP-Reader-01».', 'الموقع «موقع وادي النور التدريبي»، والموضع «بوابة الموقع».', '[حفظ وربط بالموقع].'],
    result: ['ظهر الجهاز GPBIO001 مربوطاً بموقع وادي النور.'],
    next: 'تربط الموارد البشرية بطاقة الموظف بهذا الجهاز.',
    run: async (w) => {
      ok((await a15.createDevice(w.page, { serial: DEVICE, name: 'قارئ وادي النور', model: 'GP-Reader-01', site: SITE, location: 'بوابة الموقع' }, w.opts) as { status?: number }).status, 'حفظ الجهاز')
      return { facts: [['الرقم التسلسلي', DEVICE], ['الموقع', SITE]] }
    },
  },
  {
    id: '5.3', stage: 5, title: 'ربط بطاقة البصمة بالموظف', role: 'hr',
    path: 'الموظفون والعقود ← الهوية والربط ← ربط معرّفات البصمة',
    handover: { gives: 'جهاز بصمة مسجّل على بوابة الموقع.', needs: 'إخبار النظام أن البطاقة 88888888 تخصّ رائد الوادي.' },
    why: 'الجهاز يعرف رقم البطاقة فقط، لا اسم صاحبها. هذا الربط هو ما يحوّل «البطاقة 88888888 بصمت» إلى «رائد الوادي حضر».',
    doing: ['[ربط بطاقة بموظف] ونختار «رائد الوادي».', 'قيمة البطاقة «88888888»، والنطاق «كل أجهزة الموقع» على «موقع وادي النور التدريبي».', '[سريان من] «01/09/2026»، ثم [حفظ الربط].'],
    result: ['ظهرت البطاقة 88888888 مربوطة برائد الوادي اعتباراً من 01/09/2026.'],
    next: 'انتهت المرحلة الخامسة. نستورد ملف بصمات أيلول.',
    run: async (w) => {
      const siteId = w.sql(`SELECT id FROM site WHERE name_ar='${SITE}' LIMIT 1`)
      await e4.createManualBadgeIdentifier(w.page, {
        personId: w.data.personId, personAlias: PERSON, personJobNumber: w.data.jobNumber, rawBadge: BADGE, siteId, siteName: SITE, validFrom: `${MONTH}-01`,
      }, w.opts)
      return { facts: [['البطاقة', BADGE], ['الموظف', PERSON], ['من', '01/09/2026']] }
    },
  },
  {
    id: '6.1', stage: 6, title: 'استيراد ملف البصمة', role: 'pm',
    path: 'الدوام والحضور ← البصمة والتنظيف ← وحدة استيراد البصمة',
    handover: { gives: 'موظف بعقد وإسناد، وبطاقة مربوطة بجهاز الموقع.', needs: 'استيراد ملف بصمات أيلول من جهاز BioTime.' },
    why: 'الجهاز يصدّر حركات الدخول والخروج في ملف. الاستيراد يدخلها إلى النظام، ويطابق كل بطاقة بموظفها وكل يوم بروستره.',
    doing: ['[رفع ملف]، والقالب «BioTime export»، والملف «ملف بصمة أيلول».', 'الجهاز المصدر «GPBIO001»، ثم [معاينة].', 'نراجع المعاينة، ثم [تأكيد وبدء الاستيراد].'],
    watch: 'المعاينة لا تكتب شيئاً بعد؛ هي فرصتك لاكتشاف ملف خاطئ قبل أن يدخل.',
    result: ['المعاينة: 32 صفاً كلها صالحة (16 دخولاً و16 خروجاً)، بلا صفوف غير صالحة. بدأ الاستيراد.'],
    next: 'يرسل مشرف الموقع كشف كل يوم عمل إلى الاعتماد.',
    run: async (w) => {
      const preview = await t5.uploadPreview(w.page, { filePath: path.join(FILES, 'wadi-nour-september-2026-biotime.xlsx'), deviceSerial: DEVICE, templateName: 'BioTime export' }, w.opts)
      await w.say('المعاينة ظاهرة — نؤكّد الاستيراد…')
      await w.pause(2500)
      await t5.confirmImport(w.page, w.opts)
      const { rows, valid, invalid } = preview.summary
      return { facts: [['صفوف الملف', String(rows ?? '—')], ['صالحة', String(valid ?? '—')], ['غير صالحة', String(invalid ?? '—')]] }
    },
  },
  {
    id: '6.2', stage: 6, title: 'إرسال الكشوف اليومية', role: 'sup',
    path: 'الدوام والحضور ← الكشوف ← كشف الدوام اليومي للقسم',
    handover: { gives: 'بصمات أيلول داخل النظام ومطابقة للروستر.', needs: 'مراجعة كل يوم عمل وإرسال كشفه إلى سلسلة الاعتماد.' },
    why: 'الكشف اليومي هو «شهادة» المشرف بأن دوام ذلك اليوم صحيح. لا يعتمد أحد بعده ما لم يرسله هو أولاً.',
    doing: ['نختار الموقع والقسم والتاريخ «06/09/2026».', 'نتأكد أن الكشف «جاهز للإرسال»، ثم [إرسال الكشف إلى الاعتماد].', 'نكرّر لكل أيام العمل الستة عشر: «6–13» و«20–27» أيلول.'],
    watch: 'أيام الراحة لا تحتاج إرسالاً. يُرسل كل يوم على حدة؛ لا يوجد إرسال لعدة أيام دفعة واحدة.',
    result: ['أُرسلت الكشوف الستة عشر، وظهرت بعد كل إرسال رسالة «تم إرسال الكشف إلى محطة الاعتماد.»'],
    next: 'انتهت المرحلة السادسة. تبدأ محطات الاعتماد.',
    run: async (w) => {
      for (const [index, date] of WORK_DAYS.entries()) {
        await w.say(`إرسال كشف ${fmt(date)} (${index + 1} من ${WORK_DAYS.length})`)
        // The first day is shown part by part; the other fifteen repeat it without stops.
        const send = () => t2.signAndSend(w.page, { date, site: SITE, department: DEPT, route: 'final' }, w.opts) as Promise<{ status?: number }>
        ok((index === 0 ? await send() : await w.quietly(send)).status, `كشف ${date}`)
      }
      return { facts: [['كشوف مُرسلة', String(WORK_DAYS.length)], ['الأيام', '6–13 و20–27 أيلول']] }
    },
  },
  {
    id: '7.1', stage: 7, title: 'اعتماد رئيس القسم ثم الموارد البشرية', role: 'head',
    path: 'الدوام والحضور ← الكشوف ← صندوق الاعتماد',
    handover: { gives: '16 كشفاً يومياً أرسلها مشرف الموقع.', needs: 'مراجعة الكشوف واعتمادها دفعة واحدة إلى الموارد البشرية.' },
    why: 'كل محطة تعتمد ما يخصّها ثم تمرّر الكشوف للمحطة التالية. في صندوق الاعتماد تُعتمد الكشوف المتطابقة دفعة واحدة بدل يوم بيوم.',
    doing: ['القسم «قسم التشغيل التدريبي»، من «06/09/2026» إلى «27/09/2026».', 'نتأكد أن «الكشوف المطابقة» = «16»، ثم [اعتماد 16 كشف].', 'السبب «مطابق لكشوف الموقع». ثم تكرّر الموارد البشرية الشيء نفسه نحو ممثل العميل.'],
    result: ['اختفت الكشوف من صندوق كل محطة بعد اعتمادها، وانتقلت إلى ممثل العميل.'],
    next: 'يعتمد ممثل العميل من بوابته، وبه يكتمل مسار الكشوف.',
    run: async (w) => {
      const sheets = WORK_DAYS.map((date) => ({ date, department: DEPT, client: CLIENT, site: SITE }))
      ok((await t16.batchApprove(w.page, { sheets, route: 'final', reason: 'مطابق لكشوف الموقع' }, w.opts) as { status?: number }).status, 'اعتماد رئيس القسم')
      await w.switchTo('hr', { gives: '16 كشفاً اعتمدها رئيس القسم.', needs: 'اعتمادها دفعة واحدة وإرسالها إلى ممثل العميل.' })
      ok((await t16.batchApprove(w.page, { sheets, route: 'final', reason: 'مطابق لكشوف الموقع' }, w.opts) as { status?: number }).status, 'اعتماد الموارد البشرية')
      return { facts: [['رئيس القسم', '16 كشفاً ✓'], ['الموارد البشرية', '16 كشفاً ✓']] }
    },
  },
  {
    id: '7.2', stage: 7, title: 'اعتماد ممثل العميل', role: 'rep',
    path: 'بوابة العميل ← بوابة العميل — الكشف الشهري',
    handover: { gives: '16 كشفاً اعتمدها رئيس القسم والموارد البشرية.', needs: 'الاعتماد الأخير من جهة العميل للشهر كاملاً.' },
    why: 'اعتماد العميل يعني أنه يوافق على الساعات التي سيُفوتَر عليها. هو آخر توقيع، وبعده تُعدّ الكشوف «مكتملة».',
    doing: ['ندخل بالنطاق [ممثل عميل] واسم المستخدم «gp.rep».', 'الشهر أيلول 2026، والقسم «قسم التشغيل التدريبي».', '[اعتماد الكشوف غير المؤشّرة] مع سبب الاعتماد الجماعي، ثم [اعتماد 16 كشف].'],
    watch: 'الكشوف «المؤشّرة» (التي فيها ملاحظة) لا تدخل الاعتماد الجماعي؛ تُراجع واحداً واحداً.',
    result: ['أصبحت حالة الكشوف الستة عشر «مكتمل».'],
    next: 'انتهت المرحلة السابعة. مدير المشروع يراجع الشهر قبل الرواتب.',
    run: async (w) => {
      const departmentId = w.sql(`SELECT d.id FROM department d JOIN site s ON s.id=d.site_id WHERE d.name_ar='${DEPT}' AND s.name_ar='${SITE}' LIMIT 1`)
      const result = await c1.batchApproveMonth(w.page, { month: MONTH, department: DEPT, departmentId, reason: 'معتمد من العميل', route: 'final' }, w.opts)
      ok(result.status, 'اعتماد العميل')
      return { facts: [['كشوف معتمدة', String(result.expectedCount || 16)], ['الحالة', 'مكتمل']] }
    },
  },
  {
    id: '8.1', stage: 8, title: 'الإجراءات المعلّقة وساعات الموظف', role: 'pm',
    path: 'الدوام والحضور ← البصمة والتنظيف ← إجراءات تحت التحقق، ثم ← الكشوف ← شهر الموظف الواحد',
    handover: { gives: 'كشوف أيلول مكتملة باعتماد العميل.', needs: 'التأكد أن الشهر نظيف وجاهز للرواتب.' },
    why: 'الرواتب تُحسب مما هو معتمد ونظيف. أي إجراء مفتوح (بصمة ناقصة، عمل إضافي غير مفوّض) يجب أن يُحلّ قبل الاحتساب.',
    doing: ['في «إجراءات تحت التحقق» نختار الموقع ونتأكد أن [إجمالي المفتوح] = «0».', 'في «شهر الموظف الواحد» نختار «رائد الوادي» وأيلول 2026.', 'نقارن: الحضور «168»، المطلوب «168»، الأساسية المستحقة «168»، الإضافي «0 / 0»، أيام الحضور «16».'],
    result: ['لا إجراءات مفتوحة، والمجاميع مطابقة. الشهر جاهز للرواتب.'],
    next: 'يتسلّم محاسب الرواتب.',
    run: async (w) => {
      const queue = await t7.readQueueOverview(w.page, { siteName: SITE }, w.opts)
      const open = (queue.totals as Record<string, unknown>).open ?? (queue.totals as Record<string, unknown>).total ?? queue.total_row_count
      await w.pause(2500)
      await w.say('شهر الموظف الواحد…')
      const month = await t4.readEmployeeMonth(w.page, { alias: PERSON, month: MONTH }, w.opts)
      const facts: Array<[string, string]> = [['إجمالي المفتوح', String(open ?? 0)]]
      // The totals strip renders label/value pairs on consecutive lines.
      const lines = month.visibleTotals.split('\n').map((value) => value.trim()).filter(Boolean)
      for (let i = 0; i + 1 < lines.length && facts.length < 8; i += 1) {
        if (!/\d/.test(lines[i]!) && /^[\d٠-٩.,\s/]+$/.test(lines[i + 1]!)) { facts.push([lines[i]!, lines[i + 1]!]); i += 1 }
      }
      return { facts }
    },
  },
  {
    id: '9.1', stage: 9, title: 'احتساب الرواتب', role: 'pay',
    path: 'الرواتب والصرف ← الدورة والاحتساب ← تشغيل الرواتب',
    handover: { gives: 'شهر أيلول معتمد ونظيف: 168 ساعة لرائد الوادي، بلا إجراءات مفتوحة.', needs: 'احتساب رواتب القسم وتجهيزها للصرف.' },
    why: 'الاحتساب يأخذ الساعات المعتمدة والعقد والضمان والضريبة، ويُخرج قسيمة لكل موظف. إصدار «الصرف» هو الذي يُدفع منه الراتب، بخلاف «التدقيق» الذي للمراجعة فقط.',
    doing: ['الشهر أيلول 2026.', 'نغيّر [نوع الإصدار] إلى «الصرف»؛ القيمة الافتراضية «تدقيق».', 'القسم × الشهر «قسم التشغيل التدريبي · 2026-09»، ثم [احتساب الرواتب].'],
    result: ['أصبحت حالة التشغيل «مكتمل».'],
    next: 'نقرأ قسيمة رائد الوادي بنداً بنداً.',
    run: async (w) => {
      const departmentId = w.sql(`SELECT d.id FROM department d JOIN site s ON s.id=d.site_id WHERE d.name_ar='${DEPT}' AND s.name_ar='${SITE}' LIMIT 1`)
      w.data.departmentId = departmentId
      const run = await p2.runPayroll(w.page, { month: MONTH, scope: departmentId, stage: 'payment' }, w.opts) as Record<string, unknown>
      w.data.run = run
      return { facts: [['نوع الإصدار', 'الصرف'], ['الحالة', String(run.status ?? 'مكتمل')]] }
    },
  },
  {
    id: '9.2', stage: 9, title: 'قراءة قسيمة الراتب', role: 'pay',
    path: 'الرواتب والصرف ← الدورة والاحتساب ← قسيمة الراتب',
    why: 'قبل أي صرف نقرأ القسيمة: هل الأجر الأساسي صحيح؟ هل الاقتطاعات منطقية؟ الصافي هو ما سيستلمه الموظف فعلاً.',
    doing: ['الشخص «رائد الوادي»، الفترة أيلول 2026.', 'نقارن: الأساسي «780.1000»، الضمان 7.5% «58.5075»، الضريبة «1.5050»، الصافي «720.0875».'],
    watch: '«حصة صاحب العمل» من الضمان (111.1642) تظهر للعلم فقط ولا تُخصم من الموظف.',
    result: ['القسيمة مطابقة للمتوقّع.'],
    next: 'نثبّت هذه النتيجة بالتجميد قبل الصرف.',
    run: async (w) => {
      const slip = await p4.readPayslip(w.page, { person: w.data.jobNumber, month: MONTH }, w.opts) as Record<string, unknown>
      const net = (String(slip.net ?? '').match(/-?\d+(?:\.\d+)?/) ?? [''])[0]
      if (!net || Number(net) !== 720.0875) throw new Error(`Payslip mismatch: expected 720.0875; actual ${net || 'missing'}`)
      const verdict = ' ✓'
      return { facts: [['المتوقّع', '720.0875'], ['الصافي في القسيمة', `${net}${verdict}`]] }
    },
  },
  {
    id: '10.1', stage: 10, title: 'تجميد نسخة الدفع', role: 'pay',
    path: 'الرواتب والصرف ← الدورة والاحتساب ← تشغيل الرواتب',
    why: 'الاحتساب يمكن إعادته، أما الدفع فيجب أن يكون من نسخة ثابتة. التجميد يقول: «هذه هي النتيجة التي سنصرف منها».',
    doing: ['نفتح تشغيل الصرف المكتمل ونضغط [تجميد نسخة الدفع].', 'السبب «رواتب أيلول معتمدة»، ثم [تأكيد التجميد].'],
    result: ['أصبحت حالة التشغيل «مجمَّد».'],
    next: 'نجمّع قسائم الموظف في تعليمة صرف.',
    run: async (w) => {
      const run = w.data.run as Record<string, unknown>
      const runId = String(run.runId ?? run.id ?? '')
      const sequence = Number(run.sequence ?? 1)
      await p2.freezeRun(w.page, { ...(runId ? { runId } : {}), sequence, reason: 'رواتب أيلول معتمدة', month: MONTH, scope: w.data.departmentId }, w.opts)
      return { facts: [['الحالة', 'مجمَّد']] }
    },
  },
  {
    id: '10.2', stage: 10, title: 'تجميع التسوية', role: 'pay',
    path: 'الرواتب والصرف ← الصرف والإقفال ← تجميع التسوية',
    why: 'قد يكون للموظف أكثر من قسيمة في الشهر. التسوية تجمعها في مبلغ واحد، وتُنشئ «تعليمة صرف» واحدة باسمه.',
    doing: ['الشخص «رائد الوادي»، الفترة أيلول 2026.', 'نتأكد من «جاهز للتسوية»، ثم [تجميع قسائم الشخص].', 'نراجع الصافي، ثم [اعتماد تعليمة الصرف].'],
    result: ['ظهرت رسالة «تعليمة صرف واحدة أُنشئت لهذه التسوية».'],
    next: 'نكمل بيانات قناة الصرف ونولّد ملف الدفع.',
    run: async (w) => {
      const settled = await p12.settlePerson(w.page, { person: w.data.jobNumber, month: MONTH }, w.opts) as unknown as Record<string, unknown>
      return { facts: [['تعليمات الصرف', '1'], ...(settled.net ? [['الصافي القابل للصرف', String(settled.net)] as [string, string]] : [])] }
    },
  },
  {
    id: '10.3', stage: 10, title: 'ملف الدفع', role: 'pay',
    path: 'الرواتب والصرف ← الصرف والإقفال ← الصرف وتعليمات الدفع',
    why: 'ملف الدفع هو ما يُسلَّم للبنك أو لأمين الصندوق. لم تُسجَّل لرائد الوادي قناة بنكية، فيُصرف له نقداً بسند.',
    doing: ['نطاق الملف «2026-09»، وتبويب [نقداً].', '[بيانات القناة]: رقم السند وأمين الصندوق ومفتاح التوقيع، ثم [حفظ البيانات].', '[تصدير ملف الدفع].'],
    result: ['ظهرت شارة «ملف مُنشأ» بعدد تعليمات 1.'],
    next: 'آخر خطوة: إقفال الشهر بشخصين.',
    run: async (w) => {
      const instruction = w.sql(`SELECT pi.id FROM payment_instruction pi WHERE pi.person_id='${w.data.personId}' ORDER BY pi.id DESC LIMIT 1`)
      await p10.fillChannelData(w.page, { scope: MONTH, channel: 'cash', instruction: instruction || w.data.jobNumber,
        fields: { voucher_no: 'WN-2026-09-001', cashier_id: 'أمين صندوق الموقع', signature_key: 'WN-SIGN-2026-09' } }, w.opts)
      ok((await p10.generateFile(w.page, { scope: MONTH, channel: 'cash' }, w.opts)).status, 'توليد الملف')
      return { facts: [['القناة', 'نقداً'], ['رقم السند', 'WN-2026-09-001'], ['عدد التعليمات', '1']] }
    },
  },
  {
    id: '10.4', stage: 10, title: 'إقفال الفترة', role: 'pay',
    path: 'الرواتب والصرف ← الصرف والإقفال ← إقفال الفترة',
    why: 'الإقفال يُنهي الشهر ويمنع أي تعديل عليه. لأنه قرار لا رجعة سهلة فيه، يقترحه شخص ويعتمده شخص آخر.',
    doing: ['القسم × الشهر «قسم التشغيل التدريبي — 2026-09».', 'نتأكد من «اكتملت خطوات الصرف — يمكن إقفال الشهر»، ثم [اقتراح الإقفال].', 'تدخل الموارد البشرية وتفتح الشهر نفسه، ثم [اعتماد الإقفال].'],
    watch: 'لا يستطيع الشخص نفسه اقتراح الإقفال واعتماده.',
    result: ['انتقلت الحالة من «مفتوح» إلى «مقترح للإقفال» ثم «مقفل». انتهت دورة أيلول.'],
    run: async (w) => {
      ok((await p11.propose(w.page, { month: MONTH, scope: DEPT }, w.opts) as { status?: number }).status, 'اقتراح الإقفال')
      await w.switchTo('hr', { gives: 'شهر أيلول مقترح للإقفال بعد اكتمال الصرف.', needs: 'المراجعة واعتماد الإقفال.' })
      ok((await p11.approve(w.page, { month: MONTH, scope: DEPT }, w.opts) as { status?: number }).status, 'اعتماد الإقفال')
      return { facts: [['اقترح', 'محاسب الرواتب U-104'], ['اعتمد', 'الموارد البشرية U-133'], ['الحالة', 'مقفل']] }
    },
  },
]
