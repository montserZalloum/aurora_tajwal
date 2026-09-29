/**
 * Shared reference data for the whole prototype.
 * Names, sites and magnitudes come from the forensic corpus in `analysis/*`
 * so the client recognises their own operation. Everything is deterministic.
 */

export type Tone = 'blue' | 'emerald' | 'amber' | 'purple' | 'red' | 'cyan' | 'orange' | 'slate' | 'pink'

export type Site = {
  id: string
  name: string
  nameEn: string
  client: string
  profile: string
  /** A phase-specific billing profile selected from operational data. */
  billingProfileCode?: 'CHECKOUT'
  tone: Tone
  headcount: number
  geo: string
  /**
   * WGS-84 decimal degrees for the place `geo` names — added in P3-T04.
   *
   * `site.geo_lat` / `site.geo_lng` have existed since `0101_org.sql` and nothing had ever
   * filled them, so «computed defaults from `site.geo`» (phase-3 gate §2,
   * `travel-matrix-symmetric.spec.ts`) had no coordinates to compute from and
   * `geographic-implausibility.spec.ts`'s «a site without geo → not evaluated» was the only
   * branch the seeded estate could reach — on ALL EIGHT sites. These are the real published
   * coordinates of the real places, to four decimals (~11 m), which is far finer than a
   * travel-time floor needs and coarse enough not to pretend to be a gate position.
   */
  lat: number
  lng: number
  departments: string[]
}

/** DS-53 — site colour is the row-group identity across roster and sheet screens. */
export const SITES: Site[] = [
  { id: 'CEM',  name: 'سمنترا',                 nameEn: 'Cementra',        client: 'CL-01', profile: 'شهري ثابت',        tone: 'blue',    headcount: 148, geo: 'الرشادية — الطفيلة', lat: 30.7161, lng: 35.7503, departments: ['الإنتاج', 'الصيانة الميكانيكية', 'الصيانة الكهربائية', 'المختبر', 'الخدمات المساندة'] },
  { id: 'JPMC', name: 'الفوسفات — الشيدية',      nameEn: 'JPMC Shadeeh',    client: 'CL-02', profile: 'شفتات دوّارة',      tone: 'emerald', headcount: 212, geo: 'الشيدية — معان',      lat: 29.9333, lng: 36.2333, departments: ['التعدين — شفت A', 'التعدين — شفت B', 'الصيانة المركزية', 'السلامة العامة', 'الخدمات الفندقية'] },
  { id: 'GLD',  name: 'المثلث الذهبي',           nameEn: 'Golden Triangle', client: 'CL-03', profile: 'يوميات',            tone: 'amber',   headcount: 94,  geo: 'العقبة',              lat: 29.5321, lng: 35.0063, departments: ['المستودعات', 'المناولة', 'النقل الداخلي'] },
  { id: 'GAS',  name: 'مشروع الغاز',             nameEn: 'GAS Project',     client: 'CL-04', profile: 'مقطوع',             tone: 'purple',  headcount: 61,  geo: 'الريشة — الأزرق',     lat: 32.05, lng: 38.6167, departments: ['التشغيل', 'الصيانة', 'الأمن الصناعي'] },
  { id: 'TAD',  name: 'التضامن',                 nameEn: 'Tadamon',         client: 'CL-05', profile: 'شهري ثابت',        tone: 'cyan',    headcount: 76,  geo: 'سحاب — عمّان',        lat: 31.87, lng: 36.0, departments: ['خط الإنتاج 1', 'خط الإنتاج 2', 'الجودة'] },
  { id: 'AMCO', name: 'AMCO — الخدمات الفندقية', nameEn: 'AMCO Housekeeping', client: 'CL-06', profile: 'يوميات',          billingProfileCode: 'CHECKOUT', tone: 'orange',  headcount: 88,  geo: 'العقبة',              lat: 29.5497, lng: 35.0198, departments: ['الخدمات الفندقية', 'المغاسل', 'الإعاشة'] },
  { id: 'ATR',  name: 'العطارات',                nameEn: 'Attarat',         client: 'CL-07', profile: 'شفتات دوّارة',      tone: 'pink',    headcount: 47,  geo: 'العطارات — الكرك',    lat: 31.25, lng: 36.4167, departments: ['التشغيل', 'الصيانة'] },
  { id: 'SHD',  name: 'الشت داون (حشد موسمي)',   nameEn: 'Shutdown Surge',  client: 'CL-01', profile: 'مقطوع',             tone: 'red',     headcount: 456, geo: 'الرشادية — الطفيلة', lat: 30.7204, lng: 35.7554, departments: ['السقالات', 'الحراريات', 'اللحام', 'التنظيف الصناعي', 'الإشراف'] },
]

export const siteById = (id: string) => SITES.find((s) => s.id === id) ?? SITES[0]

export type Client = {
  id: string
  name: string
  nameEn: string
  contractNo: string
  from: string
  to: string
  priceList: string
  invoiceTemplate: string
  recognisesHolidays: boolean
  clientApproval: boolean
  billableDefault: boolean
  specialMonthFace: 'قيمة' | 'نسبة'
  status: 'نشط' | 'قيد التجديد' | 'منتهٍ'
}

export const CLIENTS: Client[] = [
  { id: 'CL-01', name: 'شركة مصانع الإسمنت — سمنترا', nameEn: 'Cementra Cement', contractNo: 'CNT-2026-011', from: '2026-01-01', to: '2026-12-31', priceList: 'PL-CEM-26', invoiceTemplate: 'قالب سمنترا القياسي', recognisesHolidays: true, clientApproval: true, billableDefault: true, specialMonthFace: 'قيمة', status: 'نشط' },
  { id: 'CL-02', name: 'شركة مناجم الفوسفات الأردنية', nameEn: 'JPMC', contractNo: 'CNT-2025-204', from: '2025-07-01', to: '2027-06-30', priceList: 'PL-JPMC-26', invoiceTemplate: 'قالب الفوسفات', recognisesHolidays: true, clientApproval: true, billableDefault: true, specialMonthFace: 'نسبة', status: 'نشط' },
  { id: 'CL-03', name: 'المثلث الذهبي للخدمات اللوجستية', nameEn: 'Golden Triangle', contractNo: 'CNT-2026-033', from: '2026-03-01', to: '2027-02-28', priceList: 'PL-GLD-26', invoiceTemplate: 'قالب الجولدن', recognisesHolidays: false, clientApproval: false, billableDefault: true, specialMonthFace: 'قيمة', status: 'نشط' },
  { id: 'CL-04', name: 'شركة الغاز الوطنية', nameEn: 'National Gas', contractNo: 'CNT-2026-007', from: '2026-02-15', to: '2026-12-31', priceList: 'PL-GAS-26', invoiceTemplate: 'قالب الغاز', recognisesHolidays: true, clientApproval: false, billableDefault: true, specialMonthFace: 'قيمة', status: 'قيد التجديد' },
  { id: 'CL-05', name: 'مصانع التضامن', nameEn: 'Tadamon Industries', contractNo: 'CNT-2025-188', from: '2025-09-01', to: '2026-08-31', priceList: 'PL-TAD-26', invoiceTemplate: 'قالب التضامن', recognisesHolidays: true, clientApproval: true, billableDefault: true, specialMonthFace: 'نسبة', status: 'قيد التجديد' },
  { id: 'CL-06', name: 'AMCO للفنادق والمنتجعات', nameEn: 'AMCO Hotels', contractNo: 'CNT-2026-021', from: '2026-01-01', to: '2026-12-31', priceList: 'PL-AMCO-26', invoiceTemplate: 'قالب AMCO — 3 صفوف', recognisesHolidays: false, clientApproval: true, billableDefault: true, specialMonthFace: 'قيمة', status: 'نشط' },
  { id: 'CL-07', name: 'العطارات للطاقة', nameEn: 'Attarat Power', contractNo: 'CNT-2026-045', from: '2026-05-01', to: '2028-04-30', priceList: 'PL-ATR-26', invoiceTemplate: 'قالب العطارات', recognisesHolidays: true, clientApproval: true, billableDefault: false, specialMonthFace: 'قيمة', status: 'نشط' },
]

export const clientById = (id: string) => CLIENTS.find((c) => c.id === id) ?? CLIENTS[0]

export type JobTitle = { code: string; name: string; grade: string; isBillingTitle: boolean; costRate: number; saleRate: number }

export const JOB_TITLES: JobTitle[] = [
  { code: 'JT-01', name: 'عامل عام',            grade: 'D', isBillingTitle: true,  costRate: 1.250, saleRate: 2.100 },
  { code: 'JT-02', name: 'عامل مهني',           grade: 'C', isBillingTitle: true,  costRate: 1.560, saleRate: 2.600 },
  { code: 'JT-03', name: 'فني ميكانيك',         grade: 'B', isBillingTitle: true,  costRate: 2.031, saleRate: 3.400 },
  { code: 'JT-04', name: 'فني كهرباء',          grade: 'B', isBillingTitle: true,  costRate: 2.031, saleRate: 3.400 },
  { code: 'JT-05', name: 'لحّام درجة أولى',      grade: 'A', isBillingTitle: true,  costRate: 2.500, saleRate: 4.250 },
  { code: 'JT-06', name: 'مشغّل آليات',          grade: 'B', isBillingTitle: true,  costRate: 2.180, saleRate: 3.600 },
  { code: 'JT-07', name: 'سائق شاحنة',          grade: 'C', isBillingTitle: true,  costRate: 1.720, saleRate: 2.900 },
  { code: 'JT-08', name: 'مشرف موقع',           grade: 'A', isBillingTitle: true,  costRate: 3.125, saleRate: 5.200 },
  { code: 'JT-09', name: 'مهندس قسم',           grade: 'A+', isBillingTitle: true, costRate: 4.375, saleRate: 7.000 },
  { code: 'JT-10', name: 'مراقب سلامة',         grade: 'B', isBillingTitle: true,  costRate: 2.250, saleRate: 3.750 },
  { code: 'JT-11', name: 'عامل خدمات فندقية',   grade: 'D', isBillingTitle: true,  costRate: 1.150, saleRate: 1.950 },
  { code: 'JT-12', name: 'أمين مستودع',         grade: 'C', isBillingTitle: false, costRate: 1.875, saleRate: 3.100 },
  { code: 'JT-13', name: 'فني سقالات',          grade: 'B', isBillingTitle: true,  costRate: 2.310, saleRate: 3.900 },
  { code: 'JT-14', name: 'فني حراريات',         grade: 'A', isBillingTitle: true,  costRate: 2.680, saleRate: 4.500 },
  { code: 'JT-15', name: 'محاسب موقع',          grade: 'B', isBillingTitle: false, costRate: 2.500, saleRate: 4.000 },
]

export const GRADES = ['A+', 'A', 'B', 'C', 'D'] as const

export type AttendanceType = 'شهري' | 'شفتات' | 'يوميات' | 'مقطوع'

/** DS-53 — attendance-type colours on cards and badges. */
export const ATT_TYPE_TONE: Record<AttendanceType, Tone> = {
  'شهري': 'blue', 'شفتات': 'emerald', 'يوميات': 'amber', 'مقطوع': 'purple',
}

export const NATIONALITIES = ['أردني', 'مصري', 'سوري', 'باكستاني', 'بنغلاديشي', 'هندي', 'يمني', 'عراقي'] as const

export const BANKS = [
  { code: 'AHLI', name: 'البنك الأهلي الأردني', swift: 'JONBJOAX' },
  { code: 'ARBK', name: 'البنك العربي', swift: 'ARABJOAX' },
  { code: 'HBTF', name: 'بنك الإسكان', swift: 'HBHOJOAX' },
  { code: 'CAB',  name: 'كابيتال بنك', swift: 'EXCOJOAX' },
  { code: 'ETIH', name: 'بنك الاتحاد', swift: 'UBSIJOAX' },
  { code: 'JOIB', name: 'البنك الإسلامي الأردني', swift: 'JIBAJOAX' },
]

export const DISBURSEMENT_CHANNELS = ['حوالة بنكية', 'شركة صرافة', 'محفظة إلكترونية', 'نقداً — أمين الصندوق', 'شيك', 'موقف — أمانات'] as const

/**
 * How the unbanked — most of the foreign workforce — actually get paid.
 *
 * Coded like `BANKS` since 0611, because the house is a reference row now and not a
 * string: I1 puts 346 of 456 shutdown men on this channel and I6 puts 141,220 JOD
 * through it with no coordinates at all, which is the same argument §7-7 makes for
 * banks. The codes are what the seed keys its ids on, so a re-seed picks the same row.
 */
export const EXCHANGE_HOUSES = [
  { code: 'EXH-ALW', name: 'العلاونة للصرافة' },
  { code: 'EXH-KHL', name: 'الخالدي للصرافة' },
  { code: 'EXH-SHQ', name: 'مركز الشرق للصرافة' },
] as const

export type ReasonCode = { code: string; label: string; applies: string; requiresDoc: boolean }

export const REASON_CODES: ReasonCode[] = [
  { code: 'RC-01', label: 'خطأ إدخال — تصحيح',            applies: 'تعديل دوام',   requiresDoc: false },
  { code: 'RC-02', label: 'عطل جهاز البصمة',              applies: 'تعديل دوام',   requiresDoc: true },
  { code: 'RC-03', label: 'موافقة شفوية من مهندس القسم',  applies: 'تعديل دوام',   requiresDoc: true },
  { code: 'RC-04', label: 'نسيان البصمة — إفادة المشرف',  applies: 'تعديل دوام',   requiresDoc: true },
  { code: 'RC-05', label: 'تعديل بموجب اعتماد العميل',    applies: 'تعديل دوام',   requiresDoc: true },
  { code: 'RC-06', label: 'مغادرة مأذونة',                applies: 'تعديل دوام',   requiresDoc: false },
  { code: 'RC-07', label: 'تسوية فرق شهر سابق',           applies: 'تسوية',        requiresDoc: true },
  { code: 'RC-08', label: 'خصم إداري — قرار لجنة',        applies: 'استقطاع',      requiresDoc: true },
  { code: 'RC-09', label: 'إعادة فتح كشف مقفل',           applies: 'إقفال',        requiresDoc: true },
  { code: 'RC-10', label: 'تصحيح فاتورة صادرة',           applies: 'فوترة',        requiresDoc: true },
  { code: 'RC-11', label: 'لم تُسجَّل بصمة',                applies: 'تعديل دوام',   requiresDoc: false },
  { code: 'RC-12', label: 'عمل خارج الموقع / مهمة خارجية', applies: 'تعديل دوام',   requiresDoc: false },
  { code: 'RC-13', label: 'تصحيح إداري',                   applies: 'تعديل دوام',   requiresDoc: true },
]

export type AllowanceType = { code: string; label: string; kind: 'بدل' | 'استقطاع'; taxable: boolean; default: number }

export const ALLOWANCE_TYPES: AllowanceType[] = [
  { code: 'AL-01', label: 'بدل مواصلات',      kind: 'بدل',      taxable: false, default: 25.000 },
  { code: 'AL-02', label: 'بدل سكن',          kind: 'بدل',      taxable: false, default: 40.000 },
  { code: 'AL-03', label: 'بدل طبيعة عمل',    kind: 'بدل',      taxable: true,  default: 30.000 },
  { code: 'AL-04', label: 'بدل وجبات',        kind: 'بدل',      taxable: false, default: 15.000 },
  { code: 'AL-05', label: 'مكافأة إنتاجية',   kind: 'بدل',      taxable: true,  default: 50.000 },
  { code: 'DD-01', label: 'ضمان اجتماعي — حصة العامل', kind: 'استقطاع', taxable: false, default: 0 },
  { code: 'DD-02', label: 'قسط سلفة',         kind: 'استقطاع',  taxable: false, default: 0 },
  { code: 'DD-03', label: 'خصم غياب',         kind: 'استقطاع',  taxable: false, default: 0 },
  { code: 'DD-04', label: 'خصم إداري',        kind: 'استقطاع',  taxable: false, default: 0 },
  { code: 'DD-05', label: 'اقتطاع تأمين صحي', kind: 'استقطاع',  taxable: false, default: 0 },
]

export type LeaveType = {
  code: string; name: string; annualDays: number; accrual: 'شهري' | 'سنوي' | 'منحة مباشرة'
  carryOver: number; requiresDoc: boolean; countsTowardRest: boolean; paid: boolean; tiered: boolean
}

export const LEAVE_TYPES: LeaveType[] = [
  { code: 'LV-01', name: 'إجازة سنوية',        annualDays: 14, accrual: 'شهري',        carryOver: 14, requiresDoc: false, countsTowardRest: true,  paid: true,  tiered: true },
  { code: 'LV-02', name: 'إجازة مرضية',        annualDays: 14, accrual: 'سنوي',        carryOver: 0,  requiresDoc: true,  countsTowardRest: true,  paid: true,  tiered: true },
  { code: 'LV-03', name: 'إجازة بدون راتب',    annualDays: 30, accrual: 'منحة مباشرة', carryOver: 0,  requiresDoc: true,  countsTowardRest: false, paid: false, tiered: false },
  { code: 'LV-04', name: 'إجازة أمومة',        annualDays: 70, accrual: 'منحة مباشرة', carryOver: 0,  requiresDoc: true,  countsTowardRest: true,  paid: true,  tiered: false },
  { code: 'LV-05', name: 'إجازة حج',           annualDays: 14, accrual: 'منحة مباشرة', carryOver: 0,  requiresDoc: true,  countsTowardRest: true,  paid: true,  tiered: false },
  { code: 'LV-06', name: 'إجازة وفاة (عزاء)',  annualDays: 3,  accrual: 'منحة مباشرة', carryOver: 0,  requiresDoc: true,  countsTowardRest: true,  paid: true,  tiered: false },
  { code: 'LV-07', name: 'إجازة زواج',         annualDays: 3,  accrual: 'منحة مباشرة', carryOver: 0,  requiresDoc: true,  countsTowardRest: true,  paid: true,  tiered: false },
]

export type Holiday = { date: string; name: string; block?: string; days: number; recognisedBy: string[] }

export const HOLIDAYS_2026: Holiday[] = [
  { date: '2026-01-01', name: 'رأس السنة الميلادية',   days: 1, recognisedBy: ['CL-01', 'CL-02', 'CL-05', 'CL-07'] },
  { date: '2026-01-16', name: 'الإسراء والمعراج',      days: 1, recognisedBy: ['CL-01', 'CL-02', 'CL-04', 'CL-05', 'CL-07'] },
  { date: '2026-03-20', name: 'عيد الفطر',  block: 'بلوك الفطر', days: 4, recognisedBy: ['CL-01', 'CL-02', 'CL-04', 'CL-05', 'CL-06', 'CL-07'] },
  { date: '2026-05-01', name: 'عيد العمال',            days: 1, recognisedBy: ['CL-01', 'CL-02', 'CL-05'] },
  { date: '2026-05-25', name: 'عيد الاستقلال',         days: 1, recognisedBy: ['CL-01', 'CL-02', 'CL-04', 'CL-05', 'CL-07'] },
  // B7's six PH-marked days include Arafah before the four Eid days; all remain unconfirmed.
  { date: '2026-05-26', name: 'يوم عرفة',              days: 1, recognisedBy: ['CL-01', 'CL-02', 'CL-04', 'CL-05', 'CL-06', 'CL-07'] },
  { date: '2026-05-27', name: 'عيد الأضحى', block: 'بلوك الأضحى', days: 4, recognisedBy: ['CL-01', 'CL-02', 'CL-04', 'CL-05', 'CL-06', 'CL-07'] },
  { date: '2026-06-17', name: 'رأس السنة الهجرية',     days: 1, recognisedBy: ['CL-01', 'CL-02', 'CL-05'] },
  { date: '2026-08-26', name: 'المولد النبوي',         days: 1, recognisedBy: ['CL-01', 'CL-02', 'CL-04', 'CL-05', 'CL-07'] },
  { date: '2026-12-25', name: 'عيد الميلاد المجيد',    days: 1, recognisedBy: ['CL-01', 'CL-05'] },
]

export type Tag = { name: string; appliesTo: string; members: number; tone: Tone; note: string }

export const TAGS: Tag[] = [
  { name: 'دائم',            appliesTo: 'موظف',  members: 650, tone: 'blue',    note: 'الكادر الثابت — يدخل في احتساب نهاية الخدمة' },
  { name: 'حشد موسمي',       appliesTo: 'موظف',  members: 456, tone: 'red',     note: 'عمالة الشت داون — دورة تواريخ حرة' },
  { name: 'يوجد بصمة',       appliesTo: 'موظف',  members: 892, tone: 'emerald', note: 'مسجَّل على جهاز بصمة واحد على الأقل' },
  { name: 'معفى من البصمة',  appliesTo: 'موظف',  members: 34,  tone: 'amber',   note: 'الإدارة والمشرفون — الدوام بالكشف اليدوي' },
  { name: 'مؤهل للإضافي',    appliesTo: 'عقد',   members: 774, tone: 'purple',  note: 'شرط في الطبقة 1 لاستهداف قواعد الإضافي' },
  { name: 'موقف للصرف',      appliesTo: 'موظف',  members: 9,   tone: 'red',     note: 'يُحتجز الصافي في حساب أمانات — FR-PAY-17(b)' },
  { name: 'وردية ليلية',     appliesTo: 'عقد',   members: 318, tone: 'slate',   note: 'شفت يعبر منتصف الليل — BR-5' },
  { name: 'خارج العقد الأساسي', appliesTo: 'قسم', members: 4,  tone: 'orange',  note: 'قسم يُسعّر بتجاوز سعر مستقل' },
]

export type User = { id: string; name: string; role: string; site: string; scope: string; status: 'نشط' | 'موقوف'; lastSeen: string }

export const USERS: User[] = [
  { id: 'U-104', name: 'أحمد الرياحي',    role: 'محاسب رواتب',        site: 'الإدارة المركزية', scope: 'كل المواقع',      status: 'نشط',   lastSeen: '2026-08-26 09:12' },
  { id: 'U-112', name: 'م. خلدون المجالي', role: 'مهندس قسم',          site: 'الفوسفات — الشيدية', scope: 'التعدين — شفت A', status: 'نشط', lastSeen: '2026-08-26 07:40' },
  { id: 'U-121', name: 'سامي العبادي',    role: 'مشرف موقع',          site: 'سمنترا',           scope: 'الصيانة الميكانيكية', status: 'نشط', lastSeen: '2026-08-26 06:55' },
  { id: 'U-133', name: 'ريم الشوابكة',    role: 'مدير الموارد البشرية', site: 'الإدارة المركزية', scope: 'كل المواقع',     status: 'نشط',   lastSeen: '2026-08-25 16:20' },
  { id: 'U-140', name: 'فادي النسور',     role: 'محاسب فوترة',        site: 'الإدارة المركزية', scope: 'العملاء 1–4',     status: 'نشط',   lastSeen: '2026-08-26 08:30' },
  { id: 'U-152', name: 'عبدالله الطراونة', role: 'مدقّق داخلي',        site: 'الإدارة المركزية', scope: 'قراءة فقط — الكل', status: 'نشط', lastSeen: '2026-08-24 11:05' },
  { id: 'U-160', name: 'هبة القضاة',      role: 'مدخلة بيانات',       site: 'الإدارة المركزية', scope: 'الجولدن + AMCO',  status: 'موقوف', lastSeen: '2026-08-18 14:47' },
  { id: 'U-171', name: 'م. زياد حدادين',  role: 'ممثل العميل',        site: 'الفوسفات — الشيدية', scope: 'اعتماد كشوف JPMC', status: 'نشط', lastSeen: '2026-08-26 08:02' },
]

export const ROLES = [
  'محاسب رواتب', 'مهندس قسم', 'مشرف موقع', 'مدير الموارد البشرية',
  'محاسب فوترة', 'مدقّق داخلي', 'مدخل بيانات', 'ممثل العميل', 'مدير النظام',
] as const

/** Hour classes — the classification vocabulary shared by payroll and billing. */
export const HOUR_CLASSES = [
  { code: 'HC-BASIC', label: 'أساسي',           tone: 'slate'   as Tone, mult: 1.00 },
  { code: 'HC-OT1',   label: 'إضافي عادي',      tone: 'blue'    as Tone, mult: 1.25 },
  { code: 'HC-OT2',   label: 'إضافي ليلي',      tone: 'purple'  as Tone, mult: 1.50 },
  { code: 'HC-REST',  label: 'يوم راحة',        tone: 'emerald' as Tone, mult: 1.50 },
  { code: 'HC-FRI',   label: 'جمعة',            tone: 'cyan'    as Tone, mult: 1.50 },
  { code: 'HC-PH',    label: 'عطلة رسمية',      tone: 'amber'   as Tone, mult: 2.00 },
  { code: 'HC-PH-OT', label: 'إضافي على عطلة',  tone: 'red'     as Tone, mult: 2.50 },
]

export const SS_EMPLOYEE_RATE = 0.0750
export const SS_EMPLOYER_RATE = 0.1425
export const SS_MIN_DAYS = 15

export const SEED_PERIOD = { year: 2026, month: 8, label: 'آب 2026' }
