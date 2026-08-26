import { useState } from 'react'
import { AlertTriangle, Scale, Building2 } from 'lucide-react'
import { Page, Control, ControlSelect } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, type Col } from '../../ui/DataTable'
import { Badge } from '../../ui/Badge'
import { Num, Code } from '../../ui/Num'
import { Checkbox } from '../../ui/Field'
import { seeded } from '../../lib/utils'
import { daysInMonth, isoDay, fmtDate } from '../../lib/format'
import {
  employeesBySite, ASSIGNMENTS, PATTERNS, yearlyPlanDays, siteById, CURRENT_PERIOD,
  type Employee,
} from '../../data'
import type { ScreenDef } from '../../nav/screens'

/* ── page-local three-way comparison data (§7-11, FR-ROS-8, BR-24) ───────── */

const MONTH_OPTIONS = [
  { year: 2026, month: 7, label: 'تموز 2026' },
  { year: 2026, month: 8, label: 'آب 2026' },
]

type CmpRow = {
  id: string; jobNo: string; name: string; siteId: string; department: string
  periodLabel: string; granularity: 'يوم' | 'شهر'
  patternLabel: string; patternHours: number; declaredHours: number; actualHours: number
  restDayWorked: boolean
}

const JPMC_EMPLOYEES = employeesBySite('JPMC').filter((e) => e.department.startsWith('التعدين')).slice(0, 9)
const TAD_EMPLOYEES = employeesBySite('TAD').slice(0, 8)
const CEM_EMPLOYEES = employeesBySite('CEM').filter((e) => e.department === 'الإنتاج').slice(0, 6)
const AMCO_EMPLOYEES = employeesBySite('AMCO').filter((e) => e.department === 'الخدمات الفندقية').slice(0, 5)

function patternCodeFor(e: Employee) {
  return ASSIGNMENTS.find((a) => a.jobNo === e.jobNo)?.patternCode
    ?? PATTERNS.find((p) => p.siteId === e.siteId)?.code
    ?? PATTERNS[0].code
}

/** JPMC — day-level, from the real cycle sequence; client roster sometimes still declares coverage on a pattern rest-day (§5.2.5). */
function buildShiftRows(emps: Employee[], year: number, month: number, noise: 'high' | 'low'): CmpRow[] {
  const dim = daysInMonth(year, month)
  const rows: CmpRow[] = []
  for (const e of emps) {
    const plan = yearlyPlanDays(patternCodeFor(e), isoDay(year, month, 1), dim)
    const rnd = seeded(Number(e.jobNo) * 131 + month * 17 + (noise === 'low' ? 91 : 0))
    for (const p of plan) {
      const r = rnd()
      const isOff = p.slot === 'OFF'
      const declared = noise === 'high'
        ? (isOff ? (r < 0.18 ? 12 : 0) : p.hours)
        : p.hours
      const actual = noise === 'high'
        ? (isOff ? (r < 0.18 ? 12 : r < 0.24 ? 6 : 0) : (r > 0.9 ? p.hours + 6 : r < 0.05 ? 0 : p.hours))
        : (isOff ? (r < 0.04 ? 4 : 0) : (r > 0.94 ? p.hours + 2 : r < 0.03 ? 0 : p.hours))
      rows.push({
        id: `${e.jobNo}-${p.date}`, jobNo: e.jobNo, name: e.name, siteId: e.siteId, department: e.department,
        periodLabel: fmtDate(p.date), granularity: 'يوم',
        patternLabel: p.slot === 'OFF' ? 'راحة' : p.slot === 'N' ? 'ليلي' : 'نهاري',
        patternHours: p.hours, declaredHours: declared, actualHours: actual,
        restDayWorked: isOff && actual > 0,
      })
    }
  }
  return rows
}

/** Tadamon — monthly fixed staff, period-level; the flagship row is tuned to the reference 260-vs-310 figures. */
function buildMonthlyRows(emps: Employee[], year: number, month: number): CmpRow[] {
  const monthLabel = MONTH_OPTIONS.find((m) => m.year === year && m.month === month)?.label ?? `${month}/${year}`
  return emps.map((e, i) => {
    const rnd = seeded(Number(e.jobNo) * 53 + month * 11)
    const declared = i === 0 ? 260 : 235 + Math.floor(rnd() * 35)
    const actual = i === 0 ? 310 : declared + 15 + Math.floor(rnd() * 45)
    return {
      id: `${e.jobNo}-${year}${month}`, jobNo: e.jobNo, name: e.name, siteId: e.siteId, department: e.department,
      periodLabel: `${monthLabel} (الشهر كاملاً)`, granularity: 'شهر' as const,
      patternLabel: 'شهري ثابت', patternHours: declared, declaredHours: declared, actualHours: actual,
      restDayWorked: false,
    }
  })
}

function buildAllRows(year: number, month: number): CmpRow[] {
  return [
    ...buildShiftRows(JPMC_EMPLOYEES, year, month, 'high'),
    ...buildMonthlyRows(TAD_EMPLOYEES, year, month),
    ...buildShiftRows(CEM_EMPLOYEES, year, month, 'low'),
    ...buildShiftRows(AMCO_EMPLOYEES, year, month, 'low'),
  ]
}

const ROWS_BY_MONTH: Record<string, CmpRow[]> = Object.fromEntries(
  MONTH_OPTIONS.map((m) => [`${m.year}-${m.month}`, buildAllRows(m.year, m.month)]),
)

type Verdicted = CmpRow & { delta: number; mismatch: boolean }

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [monthKey, setMonthKey] = useState(`${CURRENT_PERIOD.year}-${CURRENT_PERIOD.month}`)
  const [site, setSite] = useState('الكل')
  const [department, setDepartment] = useState('الكل')
  const [tolerance, setTolerance] = useState(6)
  const [mismatchOnly, setMismatchOnly] = useState(false)

  const rows = ROWS_BY_MONTH[monthKey] ?? []
  const siteOptions = Array.from(new Set(rows.map((r) => r.siteId)))
  const deptOptions = Array.from(new Set(rows.filter((r) => site === 'الكل' || r.siteId === site).map((r) => r.department)))

  const withVerdict: Verdicted[] = rows.map((r) => {
    const delta = +(r.actualHours - r.declaredHours).toFixed(1)
    return { ...r, delta, mismatch: Math.abs(delta) > tolerance }
  })

  const filtered = withVerdict.filter((r) =>
    (site === 'الكل' || r.siteId === site)
    && (department === 'الكل' || r.department === department)
    && (!mismatchOnly || r.mismatch))

  const rollup = siteOptions.map((id) => {
    const siteRows = withVerdict.filter((r) => r.siteId === id)
    const declared = +siteRows.reduce((s, r) => s + r.declaredHours, 0).toFixed(1)
    const actual = +siteRows.reduce((s, r) => s + r.actualHours, 0).toFixed(1)
    const mismatchCount = siteRows.filter((r) => r.mismatch).length
    return {
      siteId: id, name: siteById(id).name, rows: siteRows.length,
      declared, actual, delta: +(actual - declared).toFixed(1),
      mismatchPct: siteRows.length ? Math.round((mismatchCount / siteRows.length) * 100) : 0,
    }
  })

  const flagship = TAD_EMPLOYEES[0]

  const cols: Col<Verdicted>[] = [
    { key: 'person', header: 'الموظف', render: (r) => <div><div className="font-bold text-slate-800">{r.name}</div><Code className="text-[10px] text-slate-400">{r.jobNo}</Code></div> },
    { key: 'site', header: 'الموقع', render: (r) => siteById(r.siteId).name },
    {
      key: 'period', header: 'اليوم / الفترة', render: (r) => (
        <span className="flex items-center gap-1.5 flex-wrap">
          <Code>{r.periodLabel}</Code>
          {r.restDayWorked && <Badge tone="purple">عمل بيوم راحة</Badge>}
        </span>
      ),
    },
    {
      key: 'pattern', header: 'النمط المُسنَد', render: (r) => (
        <span className="flex items-center gap-1.5">
          <Badge tone={r.patternLabel === 'راحة' ? 'slate' : 'blue'}>{r.patternLabel}</Badge>
          <Num kind="hours" value={r.patternHours} />
        </span>
      ),
    },
    {
      key: 'declared', header: 'الروستر المصرَّح', numeric: true, render: (r) => <Num kind="hours" value={r.declaredHours} />,
      total: (rs) => <Num kind="hours" value={rs.reduce((s, r) => s + r.declaredHours, 0)} tone="total" />,
    },
    {
      key: 'actual', header: 'الفعلي المرصود', numeric: true, render: (r) => <Num kind="hours" value={r.actualHours} />,
      total: (rs) => <Num kind="hours" value={rs.reduce((s, r) => s + r.actualHours, 0)} tone="total" />,
    },
    {
      key: 'delta', header: 'الفارق', numeric: true, render: (r) => <Num kind="hours" value={r.delta} tone={r.mismatch ? 'bad' : 'muted'} bold={r.mismatch} />,
      total: (rs) => <Num kind="hours" value={rs.reduce((s, r) => s + r.delta, 0)} tone="total" />,
    },
    { key: 'verdict', header: 'الحالة', render: (r) => <Badge tone={r.mismatch ? 'red' : 'emerald'}>{r.mismatch ? 'تعارض' : 'متوافق'}</Badge> },
  ]

  const rollupCols: Col<typeof rollup[number]>[] = [
    { key: 'site', header: 'الموقع', render: (r) => r.name },
    { key: 'rows', header: 'عدد الصفوف', numeric: true, render: (r) => <Num kind="int" value={r.rows} /> },
    { key: 'declared', header: 'إجمالي المصرَّح', numeric: true, render: (r) => <Num kind="hours" value={r.declared} /> },
    { key: 'actual', header: 'إجمالي الفعلي', numeric: true, render: (r) => <Num kind="hours" value={r.actual} /> },
    { key: 'delta', header: 'الفارق', numeric: true, render: (r) => <Num kind="hours" value={r.delta} /> },
    { key: 'pct', header: 'نسبة التعارض عند الحد الحالي', numeric: true, render: (r) => <Num kind="int" value={r.mismatchPct} suffix="%" /> },
  ]

  return (
    <Page
      screen={screen}
      icon={<AlertTriangle className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="الشهر">
            <ControlSelect value={monthKey} onChange={(e) => setMonthKey(e.target.value)}>
              {MONTH_OPTIONS.map((m) => <option key={`${m.year}-${m.month}`} value={`${m.year}-${m.month}`}>{m.label}</option>)}
            </ControlSelect>
          </Control>
          <Control label="الموقع">
            <ControlSelect value={site} onChange={(e) => { setSite(e.target.value); setDepartment('الكل') }}>
              <option value="الكل">الكل</option>
              {siteOptions.map((id) => <option key={id} value={id}>{siteById(id).name}</option>)}
            </ControlSelect>
          </Control>
          <Control label="القسم">
            <ControlSelect value={department} onChange={(e) => setDepartment(e.target.value)}>
              <option value="الكل">الكل</option>
              {deptOptions.map((d) => <option key={d} value={d}>{d}</option>)}
            </ControlSelect>
          </Control>
          <Control label="حد التسامح">
            <input type="range" min={0} max={20} step={1} value={tolerance} onChange={(e) => setTolerance(Number(e.target.value))} className="w-24 accent-blue-600 cursor-pointer" />
            <Num kind="hours" value={tolerance} bold className="w-10 text-center" />
          </Control>
          <Checkbox label="التعارضات فقط" checked={mismatchOnly} onChange={(e) => setMismatchOnly(e.target.checked)} />
        </>
      }
    >
      <div className="shrink-0 grid grid-cols-4 gap-3">
        <KpiCard label="صفوف المقارنة" value={<Num kind="int" value={filtered.length} />} icon={<Scale className="w-4 h-4" />} tone="blue" context={<>من <Num kind="int" value={withVerdict.length} /> قبل الفلترة</>} />
        <KpiCard label="تعارضات عند الحد الحالي" value={<Num kind="int" value={filtered.filter((r) => r.mismatch).length} tone="bad" />} icon={<AlertTriangle className="w-4 h-4" />} tone="red" context={<>حد التسامح ± <Num kind="hours" value={tolerance} /> س</>} />
        <KpiCard label="عمل في يوم راحة" value={<Num kind="int" value={filtered.filter((r) => r.restDayWorked).length} />} icon={<AlertTriangle className="w-4 h-4" />} tone="purple" context="النمط الداخلي يصنّفه راحة" />
        <KpiCard label="موظفو التضامن الشهريون" value={<Num kind="int" value={TAD_EMPLOYEES.length} />} icon={<Building2 className="w-4 h-4" />} tone="cyan" context="مقارنة على مستوى الشهر كاملاً" />
      </div>

      <Callout className="shrink-0" tone="amber" title="حالة مرجعية — الفوسفات (JPMC)" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
        عمّال يعملون <Num kind="hours" value={12} bold /> ساعة في يوم يصنّفه النمط الداخلي «راحة» بينما يُصرّح روستر العميل بتغطية تلك المناوبة — كلا الجانبين صحيح، لأن روستر العميل التزام تغطية والنمط اتفاق توظيف منفصل (§5.2.5). هذه الصفوف تحمل شارة «عمل بيوم راحة» بصرف النظر عن حد التسامح.
      </Callout>
      <Callout className="shrink-0" tone="blue" title="حالة مرجعية — التضامن (Tadamon)">
        المثال المعياري بالجدول أدناه: <strong>{flagship?.name}</strong> بروستر مصرَّح <Num kind="hours" value={260} /> ساعة مقابل <Num kind="hours" value={310} /> ساعة فعلية — فارق <Num kind="hours" value={50} tone="bad" bold /> ساعة (§7-11).
      </Callout>
      <Callout className="shrink-0" tone="slate" title="كيف يُقرأ حد التسامح">
        الفارق = الفعلي − المصرَّح. تحريك حد التسامح فوراً يعيد تصنيف أي صف بين «متوافق» و«تعارض» — لا يوجد أثر على «عمل بيوم راحة»، فتلك مخالفة بنيوية للنمط الداخلي (الشخص عمل في يوم يفترض أن يكون خارج الروستر) تبقى ظاهرة مهما كان حد التسامح، بينما «تعارض» تقيس فقط اتساع الفجوة بالساعات بين ما صرّح به العميل وما عُمل فعلاً.
      </Callout>

      <Card className="shrink-0" title="المقارنة الثلاثية — النمط × الروستر المصرَّح × الفعلي" icon={<Scale className="w-3.5 h-3.5" />} refId="§7-11 · FR-ROS-8" dense>
        <DataTable
          cols={cols}
          rows={filtered}
          rowKey={(r) => r.id}
          rowTone={(r) => r.mismatch ? 'danger' : r.restDayWorked ? 'warn' : undefined}
          footer
          countLabel="صف"
        />
      </Card>

      <Card className="shrink-0" title="ملخص حسب الموقع" icon={<Building2 className="w-3.5 h-3.5" />} refId="BR-24" dense>
        <DataTable cols={rollupCols} rows={rollup} rowKey={(r) => r.siteId} footer countLabel="موقع" />
      </Card>
    </Page>
  )
}
