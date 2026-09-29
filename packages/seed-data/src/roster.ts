import { seeded } from './rand.js'
import { SITES } from './core.js'
import { EMPLOYEES } from './employees.js'

export type ShiftType = {
  code: string
  name: string
  start: string
  end: string
  crossesMidnight: boolean
  nominalHours: number
  handover: string
  siteId: string | null
}

export const SHIFT_TYPES: ShiftType[] = [
  { code: 'SH-D8',  name: 'نهاري 8 ساعات',   start: '07:00', end: '15:00', crossesMidnight: false, nominalHours: 8,  handover: '07:00', siteId: null },
  { code: 'SH-D12', name: 'صباحي 12 ساعة',   start: '06:00', end: '18:00', crossesMidnight: false, nominalHours: 12, handover: '12:00', siteId: 'JPMC' },
  { code: 'SH-N12', name: 'ليلي 12 ساعة',    start: '18:00', end: '06:00', crossesMidnight: true,  nominalHours: 12, handover: '18:00', siteId: 'JPMC' },
  // B5/B9 demo cycles need shifts their own sites can select (PD-58–60).
  { code: 'SH-GAS12', name: 'الغاز — 12 ساعة', start: '06:00', end: '18:00', crossesMidnight: false, nominalHours: 12, handover: '06:00', siteId: 'GAS' },
  { code: 'SH-GLD16', name: 'الجولدن — حراسة 16 ساعة', start: '06:00', end: '22:00', crossesMidnight: false, nominalHours: 16, handover: '06:00', siteId: 'GLD' },
  { code: 'SH-A8',  name: 'مسائي 8 ساعات',   start: '15:00', end: '23:00', crossesMidnight: false, nominalHours: 8,  handover: '15:00', siteId: 'CEM' },
  { code: 'SH-N8',  name: 'ليلي 8 ساعات',    start: '23:00', end: '07:00', crossesMidnight: true,  nominalHours: 8,  handover: '23:00', siteId: 'CEM' },
  { code: 'SH-D10', name: 'يوميات 10 ساعات', start: '06:30', end: '16:30', crossesMidnight: false, nominalHours: 10, handover: '06:30', siteId: 'SHD' },
  { code: 'SH-HK',  name: 'خدمات فندقية',    start: '05:30', end: '13:30', crossesMidnight: false, nominalHours: 8,  handover: '05:30', siteId: 'AMCO' },
]

export type Cycle = {
  code: string
  name: string
  length: number
  boundaryDay: number
  sequence: string[]
  flipping: boolean
  transitionRule: 'ساعات كاملة لليوم الداخل' | 'تقسيم 6/6' | 'ساعات كاملة لليوم الخارج'
  siteId: string
}

export const CYCLES: Cycle[] = [
  { code: 'CY-A1', name: 'دورة الفوسفات A1 (4×12 / 4 راحة)', length: 8,  boundaryDay: 4, sequence: ['D', 'D', 'D', 'D', 'OFF', 'OFF', 'OFF', 'OFF'], flipping: true,  transitionRule: 'تقسيم 6/6', siteId: 'JPMC' },
  { code: 'CY-A2', name: 'دورة الفوسفات A2 (ليلي مقابل)',    length: 8,  boundaryDay: 4, sequence: ['N', 'N', 'N', 'N', 'OFF', 'OFF', 'OFF', 'OFF'], flipping: true,  transitionRule: 'تقسيم 6/6', siteId: 'JPMC' },
  { code: 'CY-B1', name: 'دورة الفوسفات B1 (7×12 / 7 راحة)', length: 14, boundaryDay: 7, sequence: ['D', 'D', 'D', 'D', 'D', 'D', 'D', 'OFF', 'OFF', 'OFF', 'OFF', 'OFF', 'OFF', 'OFF'], flipping: true, transitionRule: 'ساعات كاملة لليوم الداخل', siteId: 'JPMC' },
  { code: 'CY-C1', name: 'دورة سمنترا الثلاثية',             length: 21, boundaryDay: 7, sequence: ['D', 'D', 'D', 'D', 'D', 'D', 'OFF'], flipping: false, transitionRule: 'ساعات كاملة لليوم الخارج', siteId: 'CEM' },
  { code: 'CY-SH', name: 'دورة الشت داون المستمرة',          length: 7,  boundaryDay: 7, sequence: ['D', 'D', 'D', 'D', 'D', 'D', 'D'], flipping: false, transitionRule: 'ساعات كاملة لليوم الداخل', siteId: 'SHD' },
]

export type Pattern = {
  code: string
  name: string
  siteId: string
  department: string | null
  cycleCode: string
  from: string
  to: string | null
  origin: 'مولَّد' | 'مؤلَّف'
  members: number
  /** R-3 — patterns that resolve to identical day sequences. */
  duplicateOf?: string
}

export const PATTERNS: Pattern[] = [
  { code: 'PT-JPMC-A1', name: 'الفوسفات A1 — صباحي', siteId: 'JPMC', department: 'التعدين — شفت A', cycleCode: 'CY-A1', from: '2026-01-01', to: null, origin: 'مولَّد', members: 52 },
  { code: 'PT-JPMC-A2', name: 'الفوسفات A2 — ليلي',  siteId: 'JPMC', department: 'التعدين — شفت B', cycleCode: 'CY-A2', from: '2026-01-01', to: null, origin: 'مولَّد', members: 48 },
  { code: 'PT-JPMC-A3', name: 'الفوسفات A3 — صباحي (مكرّر)', siteId: 'JPMC', department: 'الصيانة المركزية', cycleCode: 'CY-A1', from: '2026-01-01', to: null, origin: 'مؤلَّف', members: 6, duplicateOf: 'PT-JPMC-A1' },
  { code: 'PT-JPMC-B1', name: 'الفوسفات B1 — أسبوعي', siteId: 'JPMC', department: 'السلامة العامة', cycleCode: 'CY-B1', from: '2026-01-01', to: null, origin: 'مولَّد', members: 31 },
  { code: 'PT-CEM-01',  name: 'سمنترا — الإنتاج',     siteId: 'CEM',  department: 'الإنتاج', cycleCode: 'CY-C1', from: '2026-01-01', to: null, origin: 'مولَّد', members: 64 },
  { code: 'PT-CEM-02',  name: 'سمنترا — الصيانة',     siteId: 'CEM',  department: 'الصيانة الميكانيكية', cycleCode: 'CY-C1', from: '2026-01-01', to: null, origin: 'مؤلَّف', members: 38 },
  { code: 'PT-SHD-01',  name: 'الشت داون — مستمر',    siteId: 'SHD',  department: null, cycleCode: 'CY-SH', from: '2026-08-01', to: '2026-09-15', origin: 'مؤلَّف', members: 456 },
  { code: 'PT-AMCO-01', name: 'AMCO — خدمات فندقية',  siteId: 'AMCO', department: 'الخدمات الفندقية', cycleCode: 'CY-C1', from: '2026-01-01', to: null, origin: 'مولَّد', members: 62 },
]

export type Assignment = {
  id: string
  jobNo: string
  name: string
  siteId: string
  patternCode: string
  from: string
  to: string | null
  reason: string
}

export const ASSIGNMENTS: Assignment[] = EMPLOYEES.slice(0, 60).flatMap((e, i) => {
  const rnd = seeded(Number(e.jobNo))
  const pats = PATTERNS.filter((p) => p.siteId === e.siteId)
  if (!pats.length) return []
  const segs = rnd() < 0.3 ? 2 : 1
  return Array.from({ length: segs }, (_, k) => ({
    id: `ASG-${e.jobNo}-${k}`,
    jobNo: e.jobNo, name: e.name, siteId: e.siteId,
    patternCode: pats[(i + k) % pats.length].code,
    from: k === 0 ? '2026-01-01' : '2026-06-16',
    to: k === 0 && segs === 2 ? '2026-06-15' : null,
    reason: k === 0 ? 'إسناد أولي عند المباشرة' : 'قلب روستر — قرار تشغيلي',
  }))
})

/** R-4 — the 403-day Phosphate yearly plan, sliced by month. */
export function yearlyPlanDays(patternCode = 'PT-JPMC-A1', startISO = '2025-10-01', length = 403) {
  const cycle = CYCLES.find((c) => c.code === PATTERNS.find((p) => p.code === patternCode)?.cycleCode) ?? CYCLES[0]
  const start = new Date(startISO + 'T00:00:00')
  return Array.from({ length }, (_, i) => {
    const d = new Date(start.getTime() + i * 86400000)
    const slot = cycle.sequence[i % cycle.length]
    const boundary = i % cycle.length === cycle.boundaryDay - 1
    return {
      index: i + 1,
      date: d.toISOString().slice(0, 10),
      slot: slot as 'D' | 'N' | 'OFF',
      hours: slot === 'OFF' ? 0 : boundary && cycle.transitionRule === 'تقسيم 6/6' ? 6 : 12,
      boundary,
      month: d.getMonth() + 1,
      year: d.getFullYear(),
    }
  })
}

export type SpecialMonth = {
  id: string
  month: string
  siteId: string
  patternCode: string
  mode: 'قيمة' | 'نسبة'
  value: number
  payrollFace: number
  billingFace: number
  note: string
}

export const SPECIAL_MONTHS: SpecialMonth[] = [
  { id: 'SM-01', month: 'آذار 2026',  siteId: 'JPMC', patternCode: 'PT-JPMC-A1', mode: 'قيمة', value: 192, payrollFace: 192, billingFace: 204, note: 'شهر رمضان — ساعات مخفَّضة على وجه الرواتب دون وجه الفوترة' },
  { id: 'SM-02', month: 'أيار 2026',  siteId: 'CEM',  patternCode: 'PT-CEM-01',  mode: 'نسبة', value: 0.92, payrollFace: 184, billingFace: 200, note: 'صيانة سنوية — نسبة 92% من المطلوب المعياري' },
  { id: 'SM-03', month: 'آب 2026',    siteId: 'SHD',  patternCode: 'PT-SHD-01',  mode: 'قيمة', value: 310, payrollFace: 310, billingFace: 310, note: 'حشد الشت داون — دورة تواريخ حرة تمتد على شهرين' },
]

export type RosterVariance = {
  siteId: string
  department: string
  declaredHeads: number
  employedHeads: number
  declaredHours: number
  actualHours: number
  gapHours: number
  pricedGap: number
}

export const ROSTER_VARIANCE: RosterVariance[] = SITES.flatMap((s) =>
  s.departments.map((d, i) => {
    const rnd = seeded(s.id.charCodeAt(1) * 7 + i)
    const declaredHeads = 8 + Math.floor(rnd() * 40)
    const employedHeads = declaredHeads - Math.floor(rnd() * 6)
    const declaredHours = declaredHeads * 260
    const actualHours = employedHeads * (230 + Math.floor(rnd() * 60))
    return {
      siteId: s.id, department: d, declaredHeads, employedHeads,
      declaredHours, actualHours,
      gapHours: declaredHours - actualHours,
      pricedGap: +((declaredHours - actualHours) * 3.4).toFixed(3),
    }
  }),
)

export type TransitionDay = {
  id: string
  jobNo: string
  name: string
  date: string
  outgoingPattern: string
  incomingPattern: string
  hours: number
  rule: string
  generatedBy: string
  at: string
}

export const TRANSITION_DAYS: TransitionDay[] = EMPLOYEES.slice(0, 22).map((e, i) => ({
  id: `TD-${e.jobNo}`,
  jobNo: e.jobNo, name: e.name,
  date: '2026-06-16',
  outgoingPattern: 'PT-JPMC-A1', incomingPattern: 'PT-JPMC-A2',
  hours: i % 3 === 0 ? 6 : 12,
  rule: i % 3 === 0 ? 'تقسيم 6/6 على حد الدورة' : 'ساعات كاملة لليوم الداخل',
  generatedBy: 'قلب روستر FLIP-2026-014',
  at: '2026-06-14 11:22',
}))
