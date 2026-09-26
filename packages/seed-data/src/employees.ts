import { seeded, pick } from './rand.js'
import { SITES, JOB_TITLES, NATIONALITIES, BANKS, type AttendanceType } from './core.js'

const FIRST = ['محمد', 'أحمد', 'خالد', 'عمر', 'رائد', 'سامي', 'زياد', 'يوسف', 'إبراهيم', 'مصطفى', 'حسن', 'عبدالله', 'طارق', 'ماهر', 'نضال', 'وليد', 'فادي', 'أنس', 'باسل', 'جمال', 'رامي', 'سليمان', 'عادل', 'غسان']
const MID   = ['علي', 'محمود', 'سعيد', 'حسين', 'ناصر', 'فتحي', 'عوض', 'صالح', 'كامل', 'رشيد', 'مروان', 'عاطف']
const LAST  = ['العتيبي', 'المجالي', 'الطراونة', 'أبو غزالة', 'الحوامدة', 'النسور', 'الشوابكة', 'العبادي', 'القضاة', 'الزعبي', 'الخصاونة', 'الرياحي', 'بني هاني', 'السرحان', 'العموش', 'المومني', 'الدروبي', 'أبو زيد', 'الحياري', 'الغزاوي', 'عتويل', 'السعودي']

export type Contract = {
  id: string
  siteId: string
  department: string
  jobCode: string
  attendanceType: AttendanceType
  from: string
  to: string | null
  /** Cost rate paid to the worker. */
  rate: number
  rateUnit: 'ساعة' | 'يوم' | 'شهر'
  /** Sale rate billed to the client — BR-15 dual pricing. */
  billRate: number
  otEligible: boolean
  primary: boolean
  status: 'نشط' | 'منتهٍ' | 'معلّق'
}

export type Employee = {
  jobNo: string
  name: string
  nameEn: string
  nationalId: string
  nationality: string
  gender: 'ذكر' | 'أنثى'
  birthDate: string
  hireDate: string
  siteId: string
  department: string
  jobCode: string
  jobTitle: string
  grade: string
  attendanceType: AttendanceType
  status: 'نشط' | 'تحت التجربة' | 'موقوف' | 'مؤرشف'
  /** FR-PAY-17(b) — «موقف»: the net is withheld to a suspense account. */
  held: boolean
  fingerprintExempt: boolean
  ssEnrolled: boolean
  insuranceWage: number
  bank: string
  iban: string
  channel: string
  badges: { badge: string; device: string; from: string; to: string | null }[]
  tags: string[]
  contracts: Contract[]
  advanceBalance: number
  suspenseBalance: number
  leaveBalance: number
  monthlyWage: number
  dailyRate: number
  hourlyRate: number
  phone: string
}


function makeEmployees(): Employee[] {
  const rnd = seeded(20260826)
  const out: Employee[] = []
  const total = 240

  for (let i = 0; i < total; i++) {
    const site = SITES[i % SITES.length]
    const jt = pick(rnd, JOB_TITLES)
    const dept = pick(rnd, site.departments)
    const jobNo = String(80000 + i * 7 + Math.floor(rnd() * 5))
    const name = `${pick(rnd, FIRST)} ${pick(rnd, MID)} ${pick(rnd, LAST)}`
    const attType: AttendanceType =
      site.profile === 'شهري ثابت' ? 'شهري'
      : site.profile === 'شفتات دوّارة' ? 'شفتات'
      : site.profile === 'يوميات' ? 'يوميات' : 'مقطوع'
    const hireYear = 2015 + Math.floor(rnd() * 11)
    const held = rnd() < 0.035
    const ssEnrolled = site.id !== 'SHD' && rnd() > 0.06
    const hourly = jt.costRate
    const daily = +(hourly * 8).toFixed(3)
    const monthly = +(daily * 26).toFixed(3)
    const multi = rnd() < 0.08

    const contracts: Contract[] = [{
      id: `CNT-${jobNo}-1`,
      siteId: site.id,
      department: dept,
      jobCode: jt.code,
      attendanceType: attType,
      from: `${hireYear}-0${1 + Math.floor(rnd() * 8)}-01`,
      to: null,
      // شفتات carries the monthly salary the shifts model prorates (E2E-006); مقطوع's
      // unit is still unruled (Q-22) and keeps the generator's old hourly guess.
      rate: attType === 'شهري' || attType === 'شفتات' ? monthly : attType === 'يوميات' ? daily : hourly,
      rateUnit: attType === 'شهري' || attType === 'شفتات' ? 'شهر' : attType === 'يوميات' ? 'يوم' : 'ساعة',
      billRate: jt.saleRate,
      otEligible: rnd() > 0.12,
      primary: true,
      status: 'نشط',
    }]
    if (multi) {
      const site2 = SITES[(i + 3) % SITES.length]
      const jt2 = pick(rnd, JOB_TITLES)
      contracts.push({
        id: `CNT-${jobNo}-2`,
        siteId: site2.id,
        department: pick(rnd, site2.departments),
        jobCode: jt2.code,
        attendanceType: 'يوميات',
        from: '2026-04-01',
        to: null,
        rate: +(jt2.costRate * 8).toFixed(3),
        rateUnit: 'يوم',
        billRate: jt2.saleRate,
        otEligible: true,
        primary: false,
        status: 'نشط',
      })
    }

    out.push({
      jobNo,
      name,
      nameEn: `Employee ${jobNo}`,
      nationalId: rnd() > 0.28 ? String(9700000000 + Math.floor(rnd() * 99999999)) : '',
      nationality: rnd() > 0.32 ? 'أردني' : pick(rnd, NATIONALITIES),
      gender: rnd() > 0.93 ? 'أنثى' : 'ذكر',
      birthDate: `${1970 + Math.floor(rnd() * 30)}-0${1 + Math.floor(rnd() * 9)}-1${Math.floor(rnd() * 9)}`,
      hireDate: `${hireYear}-0${1 + Math.floor(rnd() * 8)}-0${1 + Math.floor(rnd() * 8)}`,
      siteId: site.id,
      department: dept,
      jobCode: jt.code,
      jobTitle: jt.name,
      grade: jt.grade,
      attendanceType: attType,
      status: rnd() < 0.04 ? 'موقوف' : rnd() < 0.08 ? 'تحت التجربة' : 'نشط',
      held,
      fingerprintExempt: rnd() < 0.05,
      ssEnrolled,
      insuranceWage: ssEnrolled ? +(monthly * (0.85 + rnd() * 0.15)).toFixed(3) : 0,
      bank: pick(rnd, BANKS).name,
      iban: `JO${String(10 + Math.floor(rnd() * 89))}AHLI${String(1000000000000000 + Math.floor(rnd() * 8999999999999))}`,
      channel: held ? 'موقف — أمانات'
        : i % 17 === 3 ? 'شيك'
        : i % 11 === 5 ? 'محفظة إلكترونية'
        : i % 7 === 2 ? 'شركة صرافة'
        : rnd() > 0.28 ? 'حوالة بنكية' : 'نقداً — أمين الصندوق',
      badges: [
        { badge: String(1000 + i), device: `${site.id}-DEV-01`, from: '2024-01-01', to: null },
        ...(rnd() < 0.18 ? [{ badge: String(5000 + i), device: `${site.id}-DEV-02`, from: '2026-03-01', to: null }] : []),
      ],
      tags: [
        site.id === 'SHD' ? 'حشد موسمي' : 'دائم',
        ...(rnd() < 0.05 ? ['معفى من البصمة'] : ['يوجد بصمة']),
        ...(held ? ['موقف للصرف'] : []),
        ...(attType === 'شفتات' ? ['وردية ليلية'] : []),
      ],
      contracts,
      advanceBalance: rnd() < 0.42 ? +(50 + rnd() * 900).toFixed(3) : 0,
      suspenseBalance: held ? +(120 + rnd() * 700).toFixed(3) : 0,
      leaveBalance: +(rnd() * 21).toFixed(1),
      monthlyWage: monthly,
      dailyRate: daily,
      hourlyRate: hourly,
      phone: `07${pick(rnd, ['7', '8', '9'])}${String(1000000 + Math.floor(rnd() * 8999999))}`,
    })
  }
  return out
}

export const EMPLOYEES: Employee[] = makeEmployees()

export const employeeByJobNo = (jobNo: string) => EMPLOYEES.find((e) => e.jobNo === jobNo)
export const employeesBySite = (siteId: string) => EMPLOYEES.filter((e) => e.siteId === siteId)
export const employeesByDept = (siteId: string, dept: string) =>
  EMPLOYEES.filter((e) => e.siteId === siteId && e.department === dept)

/** The reference employee used across the samples — two concurrent contracts. */
export const FEATURED = EMPLOYEES.find((e) => e.contracts.length > 1) ?? EMPLOYEES[0]

/** E-5 — duplicate-merge candidates: never name-matched alone. */
export const DUPLICATE_CANDIDATES = EMPLOYEES.slice(0, 11).map((e, i) => ({
  id: `DUP-${i + 1}`,
  a: e,
  b: EMPLOYEES[(i * 13 + 47) % EMPLOYEES.length],
  score: +(0.72 + (i % 7) * 0.04).toFixed(2),
  matchedOn: i % 3 === 0 ? ['الرقم الوطني', 'تاريخ الميلاد'] : i % 3 === 1 ? ['رقم الجواز'] : ['الرقم الوطني', 'رقم الهاتف'],
  status: i < 4 ? 'بانتظار المراجعة' : i < 8 ? 'مرشّح ضعيف' : 'مؤكَّد',
}))

/** E-4 — badges seen on a device that resolve to no employee. */
export const UNRESOLVED_BADGES = [
  { badge: '7741', device: 'JPMC-DEV-02', firstSeen: '2026-08-03 05:58', lastSeen: '2026-08-25 18:04', punches: 41, site: 'JPMC' },
  { badge: '7802', device: 'CEM-DEV-01',  firstSeen: '2026-08-11 06:12', lastSeen: '2026-08-25 14:31', punches: 27, site: 'CEM' },
  { badge: '9013', device: 'SHD-DEV-03',  firstSeen: '2026-08-18 07:02', lastSeen: '2026-08-26 07:15', punches: 16, site: 'SHD' },
  { badge: '4408', device: 'AMCO-DEV-01', firstSeen: '2026-08-01 05:44', lastSeen: '2026-08-24 22:09', punches: 63, site: 'AMCO' },
  { badge: '6120', device: 'GLD-DEV-01',  firstSeen: '2026-08-14 06:30', lastSeen: '2026-08-26 06:35', punches: 22, site: 'GLD' },
]
