import { seeded } from './rand.js'
import { EMPLOYEES } from './employees.js'
import { SITES, SS_EMPLOYEE_RATE, SS_EMPLOYER_RATE, HOUR_CLASSES } from './core.js'
import type { TraceStep } from '@tajwal/contracts'

export type PayslipLine = {
  code: string
  label: string
  kind: 'استحقاق' | 'استقطاع'
  hours?: number
  rate?: number
  amount: number
  hourClass?: string
  trace: TraceStep[]
}

export type Payslip = {
  id: string
  jobNo: string
  name: string
  siteId: string
  department: string
  contractId: string
  period: string
  version: number
  status: 'مسوّدة' | 'محتسَبة' | 'معتمدة' | 'مصروفة' | 'محجوبة'
  blockReason?: string
  lines: PayslipLine[]
  gross: number
  deductions: number
  net: number
  ssEmployee: number
  ssEmployer: number
  advanceRemaining: number
  held: boolean
  /** §5.5.1 inputs — the displayed-basic identity is derived from these, never stored as a total. */
  employedDays: number
  rosterHours: number
  completionRatio: number
}

const step = (layer: TraceStep['layer'], label: string, detail?: string, value?: number, ruleRef?: string): TraceStep =>
  ({ layer, label, detail, value, ruleRef })

export function buildPayslip(jobNo: string, period = 'آب 2026'): Payslip {
  const e = EMPLOYEES.find((x) => x.jobNo === jobNo) ?? EMPLOYEES[0]
  const rnd = seeded(Number(e.jobNo) * 17)
  const c = e.contracts[0]
  const nominal = c.attendanceType === 'شفتات' ? 12 : 8
  const basicHours = 22 * nominal - Math.floor(rnd() * 3) * nominal
  const otHours = +(rnd() * 34).toFixed(1)
  const restHours = +(rnd() * 20).toFixed(1)
  const phHours = rnd() < 0.4 ? nominal : 0
  const rate = e.hourlyRate

  // §5.5.1 — the displayed-basic identity. gap_hours is what the rest
  // entitlement pays for: nominal coverage the roster never scheduled.
  const employedDays = 26 - Math.floor(rnd() * 3)
  const rosterHours = +(basicHours + restHours).toFixed(1)
  const gapHours = +Math.max(0, nominal * employedDays - rosterHours).toFixed(1)
  const completionRatio = +Math.min(1, rosterHours / (nominal * employedDays)).toFixed(4)
  const restEntitlement = +(gapHours * rate * completionRatio).toFixed(3)
  const otNightHours = c.attendanceType === 'شفتات' ? +(rnd() * 18).toFixed(1) : 0

  const lines: PayslipLine[] = [
    {
      code: 'HC-BASIC', label: 'الأجر الأساسي', kind: 'استحقاق', hours: basicHours, rate, amount: +(basicHours * rate).toFixed(3), hourClass: 'أساسي',
      trace: [
        step('مدخل', 'ساعات مصنّفة أساسية', `من شبكة الدوام لشهر ${period}`, basicHours, 'BR-1'),
        step('استهداف', `الموقع = ${SITES.find((s) => s.id === e.siteId)?.name} · نوع الدوام = ${c.attendanceType}`, 'الطبقة 1 — الاستهداف', undefined, '§4.2'),
        step('قالب', 'أجر الساعة × الساعات الأساسية', `أجر الساعة المسجَّل على العقد ${c.id}`, rate, 'BR-2'),
        step('ناتج', 'الأجر الأساسي', undefined, +(basicHours * rate).toFixed(3)),
      ],
    },
    {
      code: 'HC-OT1', label: 'العمل الإضافي (1.25×)', kind: 'استحقاق', hours: otHours, rate: +(rate * 1.25).toFixed(3), amount: +(otHours * rate * 1.25).toFixed(3), hourClass: 'إضافي عادي',
      trace: [
        step('مدخل', 'ساعات تتجاوز المطلوب اليومي', `${nominal} ساعة اسمية لليوم`, otHours, 'BR-3'),
        step('استهداف', 'العقد مؤهل للإضافي · يوجد تفويض سارٍ', 'A-17 — تفويضات العمل الإضافي', undefined, 'FR-ATT-6'),
        step('أولوية', 'قاعدة الموقع تسبق قاعدة الشركة', 'الطبقة 2', undefined, '§4.2'),
        step('قالب', 'أجر الساعة × 1.25', undefined, 1.25, 'BR-4'),
        step('ناتج', 'بدل العمل الإضافي', undefined, +(otHours * rate * 1.25).toFixed(3)),
      ],
    },
    ...(otNightHours ? [{
      code: 'HC-OT2', label: 'العمل الإضافي الليلي (1.5×)', kind: 'استحقاق' as const, hours: otNightHours, rate: +(rate * 1.5).toFixed(3), amount: +(otNightHours * rate * 1.5).toFixed(3), hourClass: 'إضافي ليلي',
      trace: [
        step('مدخل', 'ساعات إضافية واقعة داخل نافذة الوردية الليلية', 'الشفت يعبر منتصف الليل — يُحتسب على يوم الدخول', otNightHours, 'BR-5'),
        step('استهداف', 'التاغ «وردية ليلية» + العقد مؤهل للإضافي', 'الطبقة 1', undefined, '§4.1'),
        step('قالب', 'أجر الساعة × 1.5', 'علاوة الليل تسبق علاوة الإضافي العادي في الأولوية', 1.5, 'BR-4'),
        step('ناتج', 'بدل الإضافي الليلي', undefined, +(otNightHours * rate * 1.5).toFixed(3)),
      ],
    }] : []),
    ...(restEntitlement ? [{
      code: 'REST-ENT', label: 'استحقاق الراحة الأسبوعية (فجوة التغطية)', kind: 'استحقاق' as const, hours: gapHours, rate, amount: restEntitlement, hourClass: 'استحقاق راحة',
      trace: [
        step('مدخل', 'أيام العمل المستوفاة خلال الفترة', 'من شبكة الدوام — أيام يوجد فيها سجل', employedDays, '§5.5.1'),
        step('مدخل', 'ساعات الروستر المجدولة فعلياً', `${nominal} ساعة اسمية × ${employedDays} يوم = التغطية الكاملة`, rosterHours, 'PRD-INV-22'),
        step('قالب', 'فجوة التغطية = MAX(0، الاسمي × أيام العمل − ساعات الروستر)', 'الفجوة هي ما لم يجدوله الروستر ويستحقه العامل', gapHours, 'BR-6a'),
        step('قالب', 'نسبة الإنجاز', 'تُخفَّض الفجوة بنسبة ما أُنجز فعلياً من التغطية', completionRatio, '§5.5.1'),
        step('ناتج', 'استحقاق الراحة الأسبوعية', 'يختلف عن العمل في يوم الراحة (HC-REST) — هذا استحقاق لا أجر عمل', restEntitlement),
      ],
    }] : []),
    {
      code: 'HC-REST', label: 'العمل في يوم الراحة (1.5×)', kind: 'استحقاق', hours: restHours, rate: +(rate * 1.5).toFixed(3), amount: +(restHours * rate * 1.5).toFixed(3), hourClass: 'يوم راحة',
      trace: [
        step('مدخل', 'ساعات وقعت في يوم راحة أسبوعية', undefined, restHours, 'BR-6'),
        step('قالب', 'أجر الساعة × 1.5', undefined, 1.5, 'BR-6'),
        step('ناتج', 'استحقاق الراحة', undefined, +(restHours * rate * 1.5).toFixed(3)),
      ],
    },
    ...(phHours ? [{
      code: 'HC-PH', label: 'بدل العطلة الرسمية (2×)', kind: 'استحقاق' as const, hours: phHours, rate: +(rate * 2).toFixed(3), amount: +(phHours * rate * 2).toFixed(3), hourClass: 'عطلة رسمية',
      trace: [
        step('مدخل', 'ساعات داخل بلوك عطلة رسمية معترف بها', 'تقويم A-8 · اعتراف العميل', phHours, 'BR-22'),
        step('استهداف', 'منع الازدواج مع الجمعة داخل نفس البلوك', 'الجمعة داخل بلوك العيد لا تُدفع مرتين', undefined, 'BR-6a'),
        step('قالب', 'أجر الساعة × 2', undefined, 2, 'FR-FRI-8'),
        step('ناتج', 'بدل العطلة', undefined, +(phHours * rate * 2).toFixed(3)),
      ],
    }] : []),
    {
      code: 'AL-01', label: 'بدل مواصلات', kind: 'استحقاق', amount: 25.000,
      trace: [step('استهداف', 'التاغ «دائم» + الموقع خارج عمّان', undefined, undefined, '§4.1'), step('ناتج', 'قيمة ثابتة شهرية', undefined, 25)],
    },
  ]

  const gross = +lines.reduce((a, l) => a + l.amount, 0).toFixed(3)
  const ssBase = e.ssEnrolled ? Math.min(e.insuranceWage || gross, gross) : 0
  const ssEmp = +(ssBase * SS_EMPLOYEE_RATE).toFixed(3)
  const ssEmpr = +(ssBase * SS_EMPLOYER_RATE).toFixed(3)
  const advance = e.advanceBalance > 0 ? +Math.min(e.advanceBalance, 75).toFixed(3) : 0

  const dLines: PayslipLine[] = [
    ...(ssEmp ? [{
      code: 'DD-01', label: 'الضمان الاجتماعي — حصة العامل', kind: 'استقطاع' as const, amount: ssEmp,
      trace: [
        step('مدخل', 'أيام التغطية المجمّعة عبر الكشوف', '≥ 15 يوماً يوجب الاشتراك', 22, 'BR-9b'),
        step('قالب', `الوعاء × ${(SS_EMPLOYEE_RATE * 100).toFixed(2)}%`, `الوعاء = ${ssBase.toFixed(3)} د.أ`, ssEmp, 'BR-9'),
        step('ناتج', 'حصة العامل', undefined, ssEmp),
      ],
    }] : []),
    ...(advance ? [{
      code: 'DD-02', label: 'قسط سلفة', kind: 'استقطاع' as const, amount: advance,
      trace: [
        step('مدخل', 'خطة سلفة نشطة', `الرصيد قبل الاستقطاع ${e.advanceBalance.toFixed(3)} د.أ`, e.advanceBalance, 'FR-PAY-10'),
        step('قالب', 'قسط شهري ثابت مسقوف بالرصيد', undefined, advance),
        step('ناتج', 'قسط هذا الشهر', undefined, advance),
      ],
    }] : []),
  ]

  const deductions = +dLines.reduce((a, l) => a + l.amount, 0).toFixed(3)
  const net = +(gross - deductions).toFixed(3)

  return {
    id: `PS-2026-08-${e.jobNo}`,
    jobNo: e.jobNo, name: e.name, siteId: e.siteId, department: e.department, contractId: c.id,
    period, version: 2,
    status: e.held ? 'محجوبة' : net < 0 ? 'محجوبة' : 'معتمدة',
    blockReason: e.held ? 'الموظف موقف للصرف — يُحوَّل الصافي إلى حساب الأمانات (FR-PAY-17b)' : net < 0 ? 'صافي سالب — محجوب هيكلياً (BR-9e)' : undefined,
    lines: [...lines, ...dLines],
    gross, deductions, net, ssEmployee: ssEmp, ssEmployer: ssEmpr,
    advanceRemaining: +Math.max(0, e.advanceBalance - advance).toFixed(3),
    held: e.held,
    employedDays, rosterHours, completionRatio,
  }
}

export const PAYSLIPS: Payslip[] = EMPLOYEES.slice(0, 90).map((e) => buildPayslip(e.jobNo))

/** P-1 — department × month close state. */
export type CycleCell = {
  siteId: string
  department: string
  month: string
  state: 'مفتوح' | 'مقترح للإقفال' | 'مقفل' | 'معاد فتحه'
  blocking: number
  employees: number
  net: number
  targetDay: number
  daysLate: number
}

export const CYCLE_MATRIX: CycleCell[] = SITES.flatMap((s) =>
  s.departments.map((d, i) => {
    const rnd = seeded(s.id.charCodeAt(0) * 31 + i)
    const blocking = Math.floor(rnd() * 9)
    const emp = 12 + Math.floor(rnd() * 60)
    return {
      siteId: s.id, department: d, month: 'آب 2026',
      state: blocking > 5 ? 'مفتوح' : blocking > 2 ? 'مقترح للإقفال' : rnd() < 0.2 ? 'معاد فتحه' : 'مقفل',
      blocking, employees: emp,
      net: +(emp * (380 + rnd() * 260)).toFixed(3),
      targetDay: 5, daysLate: Math.max(0, Math.floor(rnd() * 6) - 2),
    }
  }),
)

export type Advance = {
  id: string
  jobNo: string
  name: string
  siteId: string
  requested: number
  approved: number
  voucherNo: string | null
  installments: number
  paidInstallments: number
  withheld: number
  vouchered: number
  status: 'طلب' | 'قيد المراجعة' | 'معتمدة' | 'مصروفة' | 'مكتملة' | 'مرفوضة'
  requestedAt: string
  note?: string
}

export const ADVANCES: Advance[] = EMPLOYEES.filter((e) => e.advanceBalance > 0).slice(0, 46).map((e, i) => {
  const rnd = seeded(Number(e.jobNo) + i)
  const req = Math.round((150 + rnd() * 850) / 25) * 25
  const app = rnd() < 0.25 ? Math.round(req * 0.7 / 25) * 25 : req
  const inst = [3, 4, 6, 8, 12][i % 5]
  const paid = Math.floor(rnd() * inst)
  const withheld = +(app / inst * paid).toFixed(3)
  const vouchered = rnd() < 0.15 ? +(withheld * 0.82).toFixed(3) : withheld
  return {
    id: `ADV-2026-${String(100 + i)}`,
    jobNo: e.jobNo, name: e.name, siteId: e.siteId,
    requested: req, approved: app,
    voucherNo: rnd() < 0.1 ? null : `VCH-${20260 + i}`,
    installments: inst, paidInstallments: paid, withheld, vouchered,
    status: (['مصروفة', 'معتمدة', 'قيد المراجعة', 'طلب', 'مكتملة'] as const)[i % 5],
    requestedAt: `2026-0${5 + (i % 4)}-${String(1 + (i % 27)).padStart(2, '0')}`,
    note: rnd() < 0.12 ? 'سلم لم توزع — بانتظار السند' : undefined,
  }
})

export type Settlement = {
  id: string
  jobNo: string
  name: string
  category: 'فرق ساعات' | 'فرق سعر' | 'خصم إداري' | 'مكافأة' | 'تصحيح شهر سابق' | 'نقل داخلي'
  amount: number
  targetPeriod: string
  reason: string
  by: string
  at: string
  status: 'مسوّدة' | 'معتمدة' | 'مرحّلة'
}

export const SETTLEMENTS: Settlement[] = EMPLOYEES.slice(20, 58).map((e, i) => {
  const rnd = seeded(Number(e.jobNo) + 900 + i)
  const cats = ['فرق ساعات', 'فرق سعر', 'خصم إداري', 'مكافأة', 'تصحيح شهر سابق', 'نقل داخلي'] as const
  const cat = cats[i % cats.length]
  const sign = cat === 'خصم إداري' ? -1 : rnd() < 0.25 ? -1 : 1
  return {
    id: `STL-2026-${String(300 + i)}`,
    jobNo: e.jobNo, name: e.name, category: cat,
    amount: +(sign * (12 + rnd() * 340)).toFixed(3),
    targetPeriod: i % 3 === 0 ? 'تموز 2026' : 'آب 2026',
    reason: cat === 'فرق ساعات' ? 'ساعات لم تُرحّل بسبب انقطاع رابط الاستمرارية' : cat === 'فرق سعر' ? 'تعديل سعر بأثر رجعي بموجب ملحق العقد' : cat === 'خصم إداري' ? 'قرار لجنة انضباط — وثيقة مرفقة' : cat === 'نقل داخلي' ? '«على راتبه» — نقل من قسم إلى آخر' : 'تسوية بموجب مراجعة الكشف',
    by: ['أحمد الرياحي', 'ريم الشوابكة', 'فادي النسور'][i % 3],
    at: `2026-08-${String(1 + (i % 25)).padStart(2, '0')}`,
    status: (['مسوّدة', 'معتمدة', 'مرحّلة'] as const)[i % 3],
  }
})

export type SsAssessment = {
  jobNo: string
  name: string
  siteId: string
  daysAcrossStatements: number
  statements: number
  coverageBasis: number
  actualWage: number
  employeeShare: number
  employerShare: number
  warning?: string
  overridden: boolean
}

export const SS_ASSESSMENTS: SsAssessment[] = EMPLOYEES.slice(0, 70).map((e, i) => {
  const rnd = seeded(Number(e.jobNo) + 555)
  const days = 8 + Math.floor(rnd() * 22)
  const statements = days > 24 ? 2 : 1
  const basis = e.insuranceWage || +(e.monthlyWage * 0.9).toFixed(3)
  return {
    jobNo: e.jobNo, name: e.name, siteId: e.siteId,
    daysAcrossStatements: days, statements, coverageBasis: basis, actualWage: e.monthlyWage,
    employeeShare: +(basis * SS_EMPLOYEE_RATE).toFixed(3),
    employerShare: +(basis * SS_EMPLOYER_RATE).toFixed(3),
    warning: !e.ssEnrolled ? 'غير مشترك رغم تجاوز 15 يوم تغطية' : basis < e.monthlyWage * 0.8 ? 'الوعاء أقل من الأجر الفعلي بفارق يتجاوز 20%' : undefined,
    overridden: i % 11 === 0,
  }
})

export const HOUR_CLASS_LOOKUP = Object.fromEntries(HOUR_CLASSES.map((h) => [h.code, h]))
