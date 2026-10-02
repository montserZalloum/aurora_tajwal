import { seeded } from './rand.js'
import { daysInMonth, isoDay } from './date.js'
import { EMPLOYEES, type Employee } from './employees.js'
import { HOLIDAYS_2026, SEED_PERIOD } from './core.js'

export type DayKind = 'عمل' | 'راحة' | 'جمعة' | 'عطلة رسمية' | 'غياب' | 'إجازة معتمدة' | 'خارج الروستر'
/** FR-ATT-11 — how the record entered the system. */
export type SourceFlag = 'آلي' | 'يدوي' | 'مقترح' | 'مرحّل' | 'مصلح'

export type DayCell = {
  date: string
  day: number
  kind: DayKind
  /** Payable hours. `null` = no record at all; `0` = a recorded zero — PRD-INV-7. */
  hours: number | null
  source: SourceFlag
  /** A manual adjustment or override was applied — corner mark. */
  adjusted: boolean
  /** BR-5 — a night shift that crosses midnight renders once, on its entry day. */
  crossesMidnight: boolean
  locked: boolean
  note?: string
}

export type GridRow = {
  /** A row is a CONTRACT, not a person — PRD §6.4.1. */
  contractId: string
  jobNo: string
  name: string
  siteId: string
  department: string
  jobTitle: string
  attendanceType: string
  days: DayCell[]
  actual: number
  /** المطلوب — derived, never stored (FR-ROS-3b). */
  matloub: number
  rosterHours: number
  basic: number
  otAuthorised: number
  otUnauthorised: number
  rest: number
  holiday: number
  /** >16h / >24h person-day alerts surface on the group header. */
  alerts: string[]
}

const PH_DATES = new Set(
  HOLIDAYS_2026.flatMap((h) => {
    const out: string[] = []
    const d = new Date(h.date + 'T00:00:00')
    for (let i = 0; i < h.days; i++) {
      out.push(new Date(d.getTime() + i * 86400000).toISOString().slice(0, 10))
    }
    return out
  }),
)

export function buildGridRows(
  siteId: string,
  department: string | null,
  year = SEED_PERIOD.year,
  month = SEED_PERIOD.month,
): GridRow[] {
  const dim = daysInMonth(year, month)
  const pool = EMPLOYEES.filter((e) => e.siteId === siteId && (!department || e.department === department))
  const rows: GridRow[] = []

  for (const e of pool) {
    for (const c of e.contracts.filter((x) => x.siteId === siteId || !department)) {
      const rnd = seeded(Number(e.jobNo) * 31 + month)
      const days: DayCell[] = []
      let actual = 0, basic = 0, otA = 0, otU = 0, rest = 0, holiday = 0, roster = 0

      for (let d = 1; d <= dim; d++) {
        const date = isoDay(year, month, d)
        const dow = new Date(date + 'T00:00:00').getDay()
        const isPH = PH_DATES.has(date)
        const isFri = dow === 5
        const shiftCycle = c.attendanceType === 'شفتات' ? (d + Number(e.jobNo)) % 8 : -1
        const isRest = c.attendanceType === 'شفتات' ? shiftCycle >= 6 : isFri
        const r = rnd()

        let kind: DayKind = 'عمل'
        let hours: number | null = c.attendanceType === 'شفتات' ? 12 : 8
        if (isPH) { kind = 'عطلة رسمية'; hours = r < 0.35 ? (c.attendanceType === 'شفتات' ? 12 : 8) : 0 }
        else if (isRest) { kind = c.attendanceType === 'شفتات' ? 'راحة' : 'جمعة'; hours = r < 0.22 ? 8 : 0 }
        else if (r < 0.035) { kind = 'غياب'; hours = 0 }
        else if (r < 0.06) { kind = 'إجازة معتمدة'; hours = 8 }
        else if (r < 0.075) { kind = 'خارج الروستر'; hours = 6 }
        else if (r < 0.10) { hours = null }
        else if (r > 0.88) { hours = (c.attendanceType === 'شفتات' ? 12 : 8) + Math.round(r * 6) }

        const adjusted = r > 0.93
        const source: SourceFlag = hours === null ? 'مقترح' : adjusted ? 'يدوي' : r < 0.14 ? 'مرحّل' : 'آلي'
        const crosses = c.attendanceType === 'شفتات' && shiftCycle >= 3 && shiftCycle < 6 && (hours ?? 0) > 0

        days.push({ date, day: d, kind, hours, source, adjusted, crossesMidnight: crosses, locked: d <= 10 && month === 8 })

        const h = hours ?? 0
        actual += h
        const nominal = c.attendanceType === 'شفتات' ? 12 : 8
        if (kind === 'عطلة رسمية') holiday += h
        else if (kind === 'راحة' || kind === 'جمعة') rest += h
        else {
          basic += Math.min(h, nominal)
          const extra = Math.max(0, h - nominal)
          if (extra) { if (r > 0.7) otU += extra; else otA += extra }
        }
        if (kind !== 'راحة' && kind !== 'جمعة') roster += nominal
      }

      const matloub = roster - days.filter((x) => x.kind === 'عطلة رسمية').length * (c.attendanceType === 'شفتات' ? 12 : 8)
      const alerts: string[] = []
      if (e.contracts.length > 1) alerts.push('عقود متزامنة — تحقق من تجاوز 16 ساعة/يوم')
      if (otU > 20) alerts.push('إضافي غير مفوَّض يتجاوز السقف')

      rows.push({
        contractId: c.id, jobNo: e.jobNo, name: e.name, siteId: c.siteId, department: c.department,
        jobTitle: e.jobTitle, attendanceType: c.attendanceType, days,
        actual: +actual.toFixed(1), matloub: +matloub.toFixed(1), rosterHours: +roster.toFixed(1),
        basic: +basic.toFixed(1), otAuthorised: +otA.toFixed(1), otUnauthorised: +otU.toFixed(1),
        rest: +rest.toFixed(1), holiday: +holiday.toFixed(1), alerts,
      })
    }
  }
  return rows
}

/** DS-57 — cell tint per day kind. Very light so the number stays readable. */
export const KIND_TINT: Record<DayKind, string> = {
  'عمل': '',
  'راحة': 'bg-slate-200',
  'جمعة': 'bg-slate-200',
  'عطلة رسمية': 'bg-amber-200',
  'غياب': 'bg-red-200',
  'إجازة معتمدة': 'bg-sky-200',
  'خارج الروستر': 'bg-violet-200',
}

/** Source flag → underline style (PRD §6.4.1 precedence layer 3); مصلح is «مُصلَح من بصمة». */
export const SOURCE_UNDERLINE: Record<SourceFlag, string> = {
  'آلي': 'border-b border-slate-300',
  'يدوي': 'border-b border-dashed border-blue-500',
  'مقترح': 'border-b border-dotted border-slate-400',
  'مرحّل': 'border-b-[3px] border-double border-emerald-500',
  'مصلح': 'border-b border-dashed border-violet-600',
}

export type Punch = {
  id: string
  jobNo: string
  badge: string
  device: string
  ts: string
  direction: 'دخول' | 'خروج' | 'غير محدد'
  state: 'مقترن' | 'يتيم' | 'مكرّر' | 'مُصلح'
  repairedBy?: string
  note?: string
}

export function buildPunches(jobNo: string, date: string): Punch[] {
  const rnd = seeded(Number(jobNo) + Number(date.replace(/-/g, '')))
  const out: Punch[] = []
  const base = new Date(date + 'T05:52:00')
  const n = 2 + Math.floor(rnd() * 4)
  for (let i = 0; i < n; i++) {
    const t = new Date(base.getTime() + i * (3.5 + rnd() * 3) * 3600000 + Math.floor(rnd() * 900) * 1000)
    const orphan = rnd() < 0.14
    out.push({
      id: `PN-${jobNo}-${i}`,
      jobNo,
      badge: String(1000 + (Number(jobNo) % 240)),
      device: rnd() < 0.15 ? 'JPMC-DEV-02' : 'JPMC-DEV-01',
      ts: t.toISOString().slice(0, 19).replace('T', ' '),
      direction: i % 2 === 0 ? 'دخول' : 'خروج',
      state: orphan ? 'يتيم' : rnd() < 0.08 ? 'مكرّر' : rnd() < 0.1 ? 'مُصلح' : 'مقترن',
      repairedBy: rnd() < 0.1 ? 'أحمد الرياحي' : undefined,
    })
  }
  return out.sort((a, b) => a.ts.localeCompare(b.ts))
}

/** T-7 — the twenty queue kinds, with live counts and SLA state. */
export type QueueKind = {
  code: string
  label: string
  count: number
  overdue: number
  blocksClose: boolean
  dueAfterHours: number
  escalatesTo: string
  tone: 'red' | 'amber' | 'blue' | 'slate'
}

export const QUEUE_KINDS: QueueKind[] = [
  { code: 'Q-UNPAIRED', label: 'بصمات غير مقترنة',            count: 12, overdue: 4, blocksClose: true,  dueAfterHours: 24, escalatesTo: 'مهندس القسم', tone: 'red' },
  { code: 'Q-ORPHAN',   label: 'بصمة يتيمة',                  count: 9,  overdue: 2, blocksClose: true,  dueAfterHours: 24, escalatesTo: 'مهندس القسم', tone: 'red' },
  { code: 'Q-SPAN20',   label: 'امتداد يتجاوز 20 ساعة',       count: 3,  overdue: 1, blocksClose: true,  dueAfterHours: 12, escalatesTo: 'مدير العمليات', tone: 'red' },
  { code: 'Q-DAY16',    label: 'يوم شخص يتجاوز 16 ساعة',      count: 5,  overdue: 0, blocksClose: true,  dueAfterHours: 12, escalatesTo: 'مدير العمليات', tone: 'amber' },
  { code: 'Q-DAY24',    label: 'يوم شخص يتجاوز 24 ساعة',      count: 1,  overdue: 1, blocksClose: true,  dueAfterHours: 4,  escalatesTo: 'مدير العمليات', tone: 'red' },
  { code: 'Q-ATTRIB',   label: 'إسناد ملتبس بين قسمين',       count: 7,  overdue: 2, blocksClose: false, dueAfterHours: 48, escalatesTo: 'مشرف الموقع', tone: 'amber' },
  { code: 'Q-BADGE',    label: 'بطاقة مجهولة',                count: 5,  overdue: 3, blocksClose: true,  dueAfterHours: 24, escalatesTo: 'الموارد البشرية', tone: 'red' },
  { code: 'Q-FOREIGN',  label: 'مرشّح من موقع آخر',            count: 4,  overdue: 0, blocksClose: false, dueAfterHours: 48, escalatesTo: 'مشرف الموقع', tone: 'blue' },
  { code: 'Q-DEPTSTR',  label: 'عدم تطابق اسم القسم',         count: 6,  overdue: 1, blocksClose: false, dueAfterHours: 72, escalatesTo: 'مدخل البيانات', tone: 'slate' },
  { code: 'Q-ROSTER',   label: 'عدم تطابق مع الروستر',        count: 8,  overdue: 3, blocksClose: false, dueAfterHours: 48, escalatesTo: 'مهندس القسم', tone: 'amber' },
  { code: 'Q-MIDNIGHT', label: 'اختيار منتصف الليل / العطلة', count: 8,  overdue: 2, blocksClose: true,  dueAfterHours: 24, escalatesTo: 'محاسب الرواتب', tone: 'amber' },
  { code: 'Q-STATE',    label: 'خرق تسلسل حالات البصمة',      count: 2,  overdue: 0, blocksClose: false, dueAfterHours: 48, escalatesTo: 'مشرف الموقع', tone: 'slate' },
  { code: 'Q-DUP',      label: 'تكرار عبر الكشوف',            count: 3,  overdue: 1, blocksClose: true,  dueAfterHours: 12, escalatesTo: 'مدقّق داخلي', tone: 'red' },
  { code: 'Q-OTAUTH',   label: 'عمل إضافي غير مفوَّض',         count: 14, overdue: 5, blocksClose: true,  dueAfterHours: 24, escalatesTo: 'مدير العمليات', tone: 'amber' },
  { code: 'Q-GEO',      label: 'استحالة جغرافية',             count: 2,  overdue: 0, blocksClose: false, dueAfterHours: 24, escalatesTo: 'مدير الأمن', tone: 'blue' },
  { code: 'Q-RESTGAP',  label: 'فجوة راحة سالبة',             count: 4,  overdue: 1, blocksClose: false, dueAfterHours: 24, escalatesTo: 'مهندس القسم', tone: 'amber' },
  { code: 'Q-ADVANCE',  label: 'استرداد سلفة معلّق',           count: 6,  overdue: 2, blocksClose: false, dueAfterHours: 72, escalatesTo: 'محاسب الرواتب', tone: 'blue' },
  { code: 'Q-AMBIGBADGE', label: 'بطاقة ملتبسة',               count: 3,  overdue: 1, blocksClose: false,  dueAfterHours: 24, escalatesTo: 'الموارد البشرية', tone: 'red' },
  { code: 'Q-SYNC',     label: 'تعارض مزامنة',                 count: 2,  overdue: 0, blocksClose: false, dueAfterHours: 24, escalatesTo: 'مشرف الموقع', tone: 'amber' },
  { code: 'Q-STALEREF', label: 'اختلاف بيانات مرجعية قديمة',   count: 1,  overdue: 0, blocksClose: false, dueAfterHours: 48, escalatesTo: 'مشرف الموقع', tone: 'slate' },
]

export type QueueItem = {
  id: string
  kind: string
  jobNo: string
  name: string
  siteId: string
  department: string
  date: string
  detail: string
  assignee: string
  ageHours: number
  overdue: boolean
  candidates?: { label: string; hours: number; amount: number }[]
}

export function buildQueueItems(kindCode?: string): QueueItem[] {
  const rnd = seeded(4242)
  const out: QueueItem[] = []
  const kinds = kindCode ? QUEUE_KINDS.filter((k) => k.code === kindCode) : QUEUE_KINDS
  for (const k of kinds) {
    for (let i = 0; i < k.count; i++) {
      const e: Employee = EMPLOYEES[Math.floor(rnd() * EMPLOYEES.length)]
      const age = Math.floor(rnd() * 96)
      out.push({
        id: `${k.code}-${i + 1}`,
        kind: k.label,
        jobNo: e.jobNo,
        name: e.name,
        siteId: e.siteId,
        department: e.department,
        date: isoDay(2026, 8, 1 + Math.floor(rnd() * 25)),
        detail:
          k.code === 'Q-UNPAIRED' ? 'دخول 06:03 بلا خروج مقابل — الجهاز JPMC-DEV-01'
          : k.code === 'Q-MIDNIGHT' ? 'الوردية تعبر منتصف الليل داخل بلوك العطلة — يلزم اختيار الاحتساب'
          : k.code === 'Q-OTAUTH' ? 'ساعات إضافية بلا تفويض سارٍ على الشخص أو القسم'
          : k.code === 'Q-GEO' ? 'بصمتان في موقعين تفصلهما 148 دقيقة تنقّل والفارق 41 دقيقة'
          : k.code === 'Q-DUP' ? 'نفس اليوم مدفوع في كشفين مختلفين'
          : 'يحتاج مراجعة بشرية قبل الإقفال',
        assignee: ['أحمد الرياحي', 'م. خلدون المجالي', 'سامي العبادي', 'ريم الشوابكة'][i % 4],
        ageHours: age,
        overdue: age > k.dueAfterHours,
        candidates: k.code === 'Q-MIDNIGHT' ? [
          { label: 'احتساب كامل الوردية على يوم الدخول (BR-5)', hours: 12, amount: +(12 * 2.031 * 2).toFixed(3) },
          { label: 'تقسيم الوردية على حد العطلة (BR-5a)', hours: 12, amount: +(6 * 2.031 * 2 + 6 * 2.031 * 1.5).toFixed(3) },
        ] : undefined,
      })
    }
  }
  return out
}

export type Device = {
  serial: string
  model: string
  siteId: string
  location: string
  lastPull: string
  punches24h: number
  failures: number
  silentHours: number
  status: 'سليم' | 'تحذير' | 'صامت'
  firmware: string
}

export const DEVICES: Device[] = [
  { serial: 'CEM-DEV-01',  model: 'ZKTeco iClock-880', siteId: 'CEM',  location: 'البوابة الرئيسية', lastPull: '2026-08-26 09:05', punches24h: 296, failures: 0, silentHours: 0,  status: 'سليم',   firmware: '6.60.14' },
  { serial: 'CEM-DEV-02',  model: 'ZKTeco iClock-880', siteId: 'CEM',  location: 'بوابة الصيانة',   lastPull: '2026-08-26 09:05', punches24h: 118, failures: 1, silentHours: 0,  status: 'سليم',   firmware: '6.60.14' },
  { serial: 'JPMC-DEV-01', model: 'ZKTeco MB-460',     siteId: 'JPMC', location: 'مدخل التعدين',    lastPull: '2026-08-26 09:04', punches24h: 412, failures: 0, silentHours: 0,  status: 'سليم',   firmware: '7.02.03' },
  { serial: 'JPMC-DEV-02', model: 'ZKTeco MB-460',     siteId: 'JPMC', location: 'مبنى الإدارة',    lastPull: '2026-08-25 21:18', punches24h: 34,  failures: 7, silentHours: 12, status: 'تحذير', firmware: '7.02.01' },
  { serial: 'GLD-DEV-01',  model: 'Suprema BioLite',   siteId: 'GLD',  location: 'المستودع 3',      lastPull: '2026-08-26 08:50', punches24h: 176, failures: 0, silentHours: 0,  status: 'سليم',   firmware: '2.4.9' },
  { serial: 'GAS-DEV-01',  model: 'Suprema BioLite',   siteId: 'GAS',  location: 'محطة الريشة',     lastPull: '2026-08-24 03:12', punches24h: 0,   failures: 19, silentHours: 54, status: 'صامت',  firmware: '2.4.7' },
  { serial: 'TAD-DEV-01',  model: 'ZKTeco iClock-680', siteId: 'TAD',  location: 'خط الإنتاج 1',    lastPull: '2026-08-26 09:00', punches24h: 152, failures: 0, silentHours: 0,  status: 'سليم',   firmware: '6.60.10' },
  { serial: 'AMCO-DEV-01', model: 'ZKTeco iClock-680', siteId: 'AMCO', location: 'مدخل الخدمة',     lastPull: '2026-08-26 08:58', punches24h: 204, failures: 2, silentHours: 0,  status: 'سليم',   firmware: '6.60.10' },
  { serial: 'SHD-DEV-03',  model: 'Anviz FacePass',    siteId: 'SHD',  location: 'كرفان السقالات',  lastPull: '2026-08-26 07:41', punches24h: 688, failures: 3, silentHours: 1,  status: 'تحذير', firmware: '3.1.0' },
  { serial: 'ATR-DEV-01',  model: 'Suprema BioLite',   siteId: 'ATR',  location: 'بوابة المشروع',   lastPull: '2026-08-26 09:02', punches24h: 96,  failures: 0, silentHours: 0,  status: 'سليم',   firmware: '2.4.9' },
]

/** T-5 — import batches with their cleaning report. */
export const IMPORT_BATCHES = [
  { id: 'IMP-2026-0812', source: 'FILO_20260826-090500.xls', device: 'JPMC-DEV-01', window: '2026-08-25 → 2026-08-26', rows: 412, accepted: 401, quarantined: 11, duplicates: 6, status: 'مكتمل', at: '2026-08-26 09:06', by: 'مهمة مجدولة' },
  { id: 'IMP-2026-0811', source: 'FILO_20260826-090400.xls', device: 'CEM-DEV-01',  window: '2026-08-25 → 2026-08-26', rows: 296, accepted: 296, quarantined: 0,  duplicates: 2, status: 'مكتمل', at: '2026-08-26 09:05', by: 'مهمة مجدولة' },
  { id: 'IMP-2026-0810', source: 'رفع يدوي — SHD.xlsx',       device: 'SHD-DEV-03',  window: '2026-08-24 → 2026-08-26', rows: 688, accepted: 651, quarantined: 37, duplicates: 14, status: 'مكتمل بتحذيرات', at: '2026-08-26 07:45', by: 'هبة القضاة' },
  { id: 'IMP-2026-0809', source: 'FILO_20260824-031200.xls', device: 'GAS-DEV-01',  window: '2026-08-23 → 2026-08-24', rows: 0,   accepted: 0,   quarantined: 0,  duplicates: 0, status: 'فشل — الجهاز صامت', at: '2026-08-24 03:12', by: 'مهمة مجدولة' },
  { id: 'IMP-2026-0808', source: 'FILO_20260823-090100.xls', device: 'AMCO-DEV-01', window: '2026-08-22 → 2026-08-23', rows: 204, accepted: 199, quarantined: 5,  duplicates: 1, status: 'مكتمل', at: '2026-08-23 09:02', by: 'مهمة مجدولة' },
]
