import { seeded } from './rand.js'
import { SITES, CLIENTS, JOB_TITLES, HOUR_CLASSES } from './core.js'
import { EMPLOYEES } from './employees.js'

export type BillingLine = {
  id: string
  clientId: string
  siteId: string
  department: string
  jobNo: string
  name: string
  billingTitle: string
  grade: string
  hourClass: string
  hours: number
  costRate: number
  saleRate: number
  cost: number
  revenue: number
  billable: boolean
  costCentre: string
  packageId: string
  period: string
}

export const BILLING_LINES: BillingLine[] = EMPLOYEES.slice(0, 120).flatMap((e, i) => {
  const rnd = seeded(Number(e.jobNo) + 77)
  const site = SITES.find((s) => s.id === e.siteId)!
  const jt = JOB_TITLES.find((j) => j.code === e.jobCode)!
  return HOUR_CLASSES.slice(0, 4).map((hc, k) => {
    const hours = +(k === 0 ? 150 + rnd() * 60 : rnd() * 40).toFixed(1)
    const billable = !(i % 17 === 0 && k === 3)
    return {
      id: `BL-${e.jobNo}-${hc.code}`,
      clientId: site.client, siteId: e.siteId, department: e.department,
      jobNo: e.jobNo, name: e.name, billingTitle: jt.name, grade: jt.grade,
      hourClass: hc.label, hours,
      costRate: jt.costRate, saleRate: +(jt.saleRate * hc.mult).toFixed(3),
      cost: +(hours * jt.costRate * hc.mult).toFixed(3),
      revenue: +(hours * jt.saleRate * hc.mult).toFixed(3),
      billable,
      costCentre: e.department,
      packageId: `WP-${site.id}-${1 + (i % 3)}`,
      period: 'آب 2026',
    }
  })
})

export type Invoice = {
  id: string
  clientId: string
  clientName: string
  packageId: string
  poNumber: string
  period: string
  issuedAt: string | null
  dueAt: string
  laborTotal: number
  nonLaborTotal: number
  total: number
  status: 'مسوّدة' | 'قيد الاعتماد' | 'صادرة' | 'مسدّدة جزئياً' | 'مسدّدة' | 'معدّلة'
  lines: number
  template: string
}

export const INVOICES: Invoice[] = CLIENTS.flatMap((c, i) =>
  ['حزيران 2026', 'تموز 2026', 'آب 2026'].map((period, k) => {
    const rnd = seeded(i * 100 + k)
    const labor = +(28000 + rnd() * 92000).toFixed(3)
    const nonLabor = +(rnd() * 14000).toFixed(3)
    return {
      id: `INV-2026-${String(400 + i * 3 + k)}`,
      clientId: c.id, clientName: c.name,
      packageId: `WP-${c.id}-${1 + k}`, poNumber: `PO-${2026}-${String(1200 + i * 7 + k)}`,
      period,
      issuedAt: k === 2 ? null : `2026-0${5 + k}-28`,
      dueAt: `2026-0${6 + k}-28`,
      laborTotal: labor, nonLaborTotal: nonLabor, total: +(labor + nonLabor).toFixed(3),
      status: k === 2 ? 'مسوّدة' : k === 1 ? (i % 3 === 0 ? 'معدّلة' : 'صادرة') : 'مسدّدة',
      lines: 40 + Math.floor(rnd() * 180),
      template: c.invoiceTemplate,
    }
  }),
)

export type NonLaborItem = {
  code: string
  name: string
  kind: 'مواد' | 'عدد وأدوات' | 'آليات' | 'سقالات' | 'حراريات'
  unit: string
  contractPrice: number
  clientId: string
  stock: number
}

export const NON_LABOR: NonLaborItem[] = [
  { code: 'NL-001', name: 'أنابيب سقالات 6م',        kind: 'سقالات',      unit: 'قطعة', contractPrice: 4.750,  clientId: 'CL-01', stock: 1840 },
  { code: 'NL-002', name: 'ألواح سقالات معدنية',      kind: 'سقالات',      unit: 'لوح',  contractPrice: 6.200,  clientId: 'CL-01', stock: 920 },
  { code: 'NL-003', name: 'طوب حراري درجة أولى',      kind: 'حراريات',     unit: 'طن',   contractPrice: 385.000, clientId: 'CL-01', stock: 74 },
  { code: 'NL-004', name: 'أسمنت حراري صب',           kind: 'حراريات',     unit: 'كيس',  contractPrice: 22.500, clientId: 'CL-01', stock: 310 },
  { code: 'NL-005', name: 'رافعة شوكية 3 طن',         kind: 'آليات',       unit: 'يوم',  contractPrice: 95.000, clientId: 'CL-03', stock: 6 },
  { code: 'NL-006', name: 'شاحنة قلاب 12م³',          kind: 'آليات',       unit: 'يوم',  contractPrice: 140.000, clientId: 'CL-02', stock: 9 },
  { code: 'NL-007', name: 'ماكينة لحام إنفرتر',       kind: 'عدد وأدوات',  unit: 'يوم',  contractPrice: 18.000, clientId: 'CL-01', stock: 24 },
  { code: 'NL-008', name: 'أقنعة تنفس P3',            kind: 'مواد',        unit: 'قطعة', contractPrice: 3.400,  clientId: 'CL-06', stock: 2400 },
  { code: 'NL-009', name: 'مواد تنظيف صناعي',         kind: 'مواد',        unit: 'برميل', contractPrice: 76.000, clientId: 'CL-06', stock: 48 },
  { code: 'NL-010', name: 'كوابل كهربائية 3×16',      kind: 'مواد',        unit: 'متر',  contractPrice: 5.900,  clientId: 'CL-04', stock: 1200 },
]

export type Profitability = {
  clientId: string
  clientName: string
  packageId: string
  period: string
  revenue: number
  cost: number
  margin: number
  marginPct: number
  specialMonthGap: number
  rosterVariance: number
  headcount: number
}

export const PROFITABILITY: Profitability[] = CLIENTS.flatMap((c, i) =>
  ['حزيران 2026', 'تموز 2026', 'آب 2026'].map((period, k) => {
    const rnd = seeded(i * 13 + k * 7)
    const revenue = +(42000 + rnd() * 120000).toFixed(3)
    const cost = +(revenue * (0.58 + rnd() * 0.3)).toFixed(3)
    const margin = +(revenue - cost).toFixed(3)
    return {
      clientId: c.id, clientName: c.name, packageId: `WP-${c.id}-${1 + k}`, period,
      revenue, cost, margin, marginPct: +((margin / revenue) * 100).toFixed(1),
      specialMonthGap: +((rnd() - 0.5) * 4200).toFixed(3),
      rosterVariance: +((rnd() - 0.4) * 7800).toFixed(3),
      headcount: 20 + Math.floor(rnd() * 180),
    }
  }),
)

export type WorkPackage = {
  id: string
  clientId: string
  contractNo: string
  poNumber: string
  title: string
  from: string
  to: string
  budget: number
  consumed: number
  status: 'نشطة' | 'مكتملة' | 'معلّقة'
}

export const WORK_PACKAGES: WorkPackage[] = CLIENTS.flatMap((c, i) =>
  [0, 1, 2].map((k) => {
    const rnd = seeded(i * 5 + k)
    const budget = +(60000 + rnd() * 220000).toFixed(0)
    return {
      id: `WP-${c.id}-${k + 1}`, clientId: c.id, contractNo: c.contractNo,
      poNumber: `PO-2026-${String(1200 + i * 7 + k)}`,
      title: ['أعمال تشغيل وصيانة', 'حزمة الشت داون السنوي', 'خدمات مساندة وإعاشة'][k],
      from: `2026-0${1 + k * 3}-01`,
      to: k === 0 ? c.to : `2026-${String(3 + k * 3).padStart(2, '0')}-30`,
      budget, consumed: +(budget * (0.2 + rnd() * 0.7)).toFixed(0),
      status: (['نشطة', 'مكتملة', 'معلّقة'] as const)[k % 3],
    }
  }),
)

export type PriceRow = { id: string; listId: string; title: string; grade: string; hourClass: string; rate: number; from: string; to: string | null }

export const PRICE_LISTS = CLIENTS.map((c) => ({
  id: `PL-${c.id}`, name: `قائمة أسعار ${c.nameEn}`, clientId: c.id,
  from: c.from, to: c.to, rows: 42 + (c.id.charCodeAt(4) % 20), status: 'سارية' as const,
}))

export const PRICE_ROWS: PriceRow[] = JOB_TITLES.flatMap((jt) =>
  HOUR_CLASSES.map((hc) => ({
    id: `PR-${jt.code}-${hc.code}`,
    listId: 'PL-CL-01',
    title: jt.name, grade: jt.grade, hourClass: hc.label,
    rate: +(jt.saleRate * hc.mult).toFixed(3),
    from: '2026-01-01', to: null,
  })),
)

/**
 * The daily-wage walk has a deliberately small price matrix: only active, billable
 * title/grade cells used by that seeded client are priced. The other lists stay sparse
 * so R-20's missing-rate warning remains visible (CL-02 is left empty on purpose).
 */
const dailyWageWalkCells = new Map<string, PriceRow>()
for (const employee of EMPLOYEES) {
  for (const contract of employee.contracts) {
    const site = SITES.find((candidate) => candidate.id === contract.siteId)
    if (site?.client !== 'CL-03' || contract.status !== 'نشط') continue
    const title = JOB_TITLES.find((candidate) => candidate.code === contract.jobCode)
    if (!title?.isBillingTitle) continue

    for (const hourClass of HOUR_CLASSES) {
      const key = `${title.code}:${title.grade}:${hourClass.code}`
      dailyWageWalkCells.set(key, {
        id: `PR-WALK-${key}`,
        listId: 'PL-CL-03',
        title: title.name,
        grade: title.grade,
        hourClass: hourClass.label,
        rate: +(title.saleRate * hourClass.mult).toFixed(3),
        from: '2026-01-01',
        to: null,
      })
    }
  }
}

export const DAILY_WAGE_WALK_PRICE_ROWS: PriceRow[] = [...dailyWageWalkCells.values()]
