import { useState } from 'react'
import { LayoutDashboard, AlertTriangle, Building2, Wallet, Filter, Users2 } from 'lucide-react'
import { Page, Control, ControlSelect, EmptyState } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Num } from '../../ui/Num'
import { Badge, type Tone } from '../../ui/Badge'
import { Drawer } from '../../ui/Modal'
import { Checkbox } from '../../ui/Field'
import { cn, seeded } from '../../lib/utils'
import { CYCLE_MATRIX, SITES, siteById, EMPLOYEES, QUEUE_KINDS, type CycleCell } from '../../data'
import type { ScreenDef } from '../../nav/screens'

type MonthKey = 'jun' | 'jul' | 'aug'
type CloseState = CycleCell['state']

const MONTH_LABEL: Record<MonthKey, string> = { jun: 'حزيران', jul: 'تموز', aug: 'آب — الدورة الحالية' }
/**
 * PRD §6.0(3): the month axis stays LTR — earliest leftmost, ascending rightward —
 * while the department column and reading order stay RTL. In an RTL <table>, the
 * first declared column paints at the right edge, so month columns are declared
 * latest→earliest here to read حزيران·تموز·آب left→right, landing آب (the live
 * month) beside the sticky department column on the right.
 */
const MONTH_COLS_DOM: MonthKey[] = ['aug', 'jul', 'jun']

const STATE_TONE: Record<CloseState, Tone> = {
  'مفتوح': 'red', 'مقترح للإقفال': 'amber', 'مقفل': 'emerald', 'معاد فتحه': 'purple',
}
const STATE_BG: Record<CloseState, string> = {
  'مفتوح': 'bg-red-50 border-red-200', 'مقترح للإقفال': 'bg-amber-50 border-amber-200',
  'مقفل': 'bg-emerald-50 border-emerald-200', 'معاد فتحه': 'bg-purple-50 border-purple-200',
}
const STATE_HINT: Record<CloseState, string> = {
  'مفتوح': 'قيد التجميع — لم يُقترح بعد',
  'مقترح للإقفال': 'اقتُرح — بانتظار اعتماد محطة ثانية',
  'مقفل': 'معتمد ومجمَّد',
  'معاد فتحه': 'أُعيد فتحه بسبب موثَّق',
}

type DeptCell = { state: CloseState; blocking: number; employees: number; net: number; targetDay: number; daysLate: number }
type DeptRow = { key: string; siteId: string; siteName: string; siteTone: Tone; department: string; months: Record<MonthKey, DeptCell> }

/** Screen-local synthetic history for the two prior months — CYCLE_MATRIX only carries the live month. */
function historyCell(seed: number, employees: number): DeptCell {
  const rnd = seeded(seed)
  return {
    state: rnd() < 0.08 ? 'معاد فتحه' : 'مقفل',
    blocking: 0,
    employees,
    net: +(employees * (380 + rnd() * 260)).toFixed(3),
    targetDay: 5,
    daysLate: 0,
  }
}

const ROWS: DeptRow[] = CYCLE_MATRIX.map((c, i) => {
  const site = siteById(c.siteId)
  return {
    key: `${c.siteId}::${c.department}`,
    siteId: c.siteId,
    siteName: site.name,
    siteTone: site.tone,
    department: c.department,
    months: {
      jun: historyCell(i * 11 + 3, c.employees),
      jul: historyCell(i * 11 + 7, c.employees),
      aug: { state: c.state, blocking: c.blocking, employees: c.employees, net: c.net, targetDay: c.targetDay, daysLate: c.daysLate },
    },
  }
})

/** Blocking queue items for a department's live month — join of QUEUE_KINDS (blocksClose) with owners (A-19). */
function blockersFor(row: DeptRow) {
  const cell = row.months.aug
  const pool = QUEUE_KINDS.filter((k) => k.blocksClose)
  const rnd = seeded(row.department.length * 97 + row.siteId.charCodeAt(0) * 13 + cell.blocking * 31)
  return Array.from({ length: cell.blocking }, (_, i) => {
    const kind = pool[i % pool.length]
    const e = EMPLOYEES[Math.floor(rnd() * EMPLOYEES.length)]
    return { id: `${row.key}-${kind.code}-${i}`, kind, jobNo: e.jobNo, name: e.name, ageHours: Math.floor(rnd() * 90) }
  })
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [siteFilter, setSiteFilter] = useState('all')
  const [lateOnly, setLateOnly] = useState(false)
  const [selected, setSelected] = useState<DeptRow | null>(null)

  const rows = ROWS.filter((r) => (siteFilter === 'all' || r.siteId === siteFilter) && (!lateOnly || r.months.aug.daysLate > 0 || r.months.aug.state === 'مفتوح'))

  // PRD-INV-9 — the KPI band is computed over the SAME filtered set the matrix shows,
  // and declares that row count. A headline total that ignores the active filter is
  // exactly the SUBTOTAL-over-a-filtered-range defect that hid 42,368 JOD.
  const closedN = rows.filter((r) => r.months.aug.state === 'مقفل').length
  const proposedN = rows.filter((r) => r.months.aug.state === 'مقترح للإقفال').length
  const openN = rows.filter((r) => r.months.aug.state === 'مفتوح').length
  const lateN = rows.filter((r) => r.months.aug.daysLate > 0).length
  const totalNet = rows.reduce((a, r) => a + r.months.aug.net, 0)
  const filteredOut = ROWS.length - rows.length

  const nameCol: Col<DeptRow> = {
    key: 'dept', header: 'القسم', sticky: true, width: '200px',
    render: (r) => (
      <div className="min-w-0">
        <div className="font-bold text-slate-800 truncate">{r.department}</div>
        <Badge tone={r.siteTone} className="mt-0.5">{r.siteName}</Badge>
      </div>
    ),
  }
  const monthCols: Col<DeptRow>[] = MONTH_COLS_DOM.map((mk) => ({
    key: mk, header: MONTH_LABEL[mk], align: 'center', width: '170px',
    render: (r) => {
      const cell = r.months[mk]
      const live = mk === 'aug'
      return (
        <button
          type="button"
          disabled={!live}
          onClick={() => live && setSelected(r)}
          className={cn('w-full rounded border px-2 py-1.5 text-center transition', STATE_BG[cell.state], live ? 'cursor-pointer hover:brightness-95' : 'opacity-60 cursor-default')}
        >
          <Badge tone={STATE_TONE[cell.state]}>{cell.state}</Badge>
          <div className="mt-1 flex items-center justify-center gap-2 text-[10px]">
            {cell.blocking > 0 && <span className="font-bold text-red-600"><Num value={cell.blocking} kind="int" /> حاجب</span>}
            {cell.daysLate > 0 && (
              <span className="inline-flex items-center gap-0.5 text-amber-700 font-bold">
                <AlertTriangle className="w-3 h-3" /><Num value={cell.daysLate} kind="int" />ي
              </span>
            )}
          </div>
        </button>
      )
    },
  }))

  const blockers = selected ? blockersFor(selected) : []

  return (
    <Page
      screen={screen}
      icon={<LayoutDashboard className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="الموقع">
            <ControlSelect value={siteFilter} onChange={(e) => setSiteFilter(e.target.value)}>
              <option value="all">كل المواقع</option>
              {SITES.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </ControlSelect>
          </Control>
          <Control>
            <Checkbox checked={lateOnly} onChange={(e) => setLateOnly(e.target.checked)} label={<span className="flex items-center gap-1"><Filter className="w-3 h-3" />الأقسام المتأخرة</span>} />
          </Control>
          <div className="flex items-center gap-2 mr-auto flex-wrap">
            {(['مفتوح', 'مقترح للإقفال', 'مقفل', 'معاد فتحه'] as CloseState[]).map((s) => (
              <span key={s} className="flex items-center gap-1 text-[10px] text-slate-500">
                <Badge tone={STATE_TONE[s]}>{s}</Badge>{STATE_HINT[s]}
              </span>
            ))}
          </div>
        </>
      }
    >
      <div className="grid grid-cols-2 md:grid-cols-5 gap-2 shrink-0">
        <KpiCard label="أقسام مقفلة" value={<Num value={closedN} kind="int" />} tone="emerald" icon={<Building2 className="w-4 h-4" />} context={<RowCount n={rows.length} label="قسم معروض" />} />
        <KpiCard label="مقترحة للإقفال" value={<Num value={proposedN} kind="int" />} tone="amber" icon={<Building2 className="w-4 h-4" />} context={<RowCount n={rows.length} label="قسم معروض" />} />
        <KpiCard label="مفتوحة" value={<Num value={openN} kind="int" />} tone="red" icon={<Building2 className="w-4 h-4" />} context={<RowCount n={rows.length} label="قسم معروض" />} />
        <KpiCard label="متأخرة عن اليوم المستهدف" value={<Num value={lateN} kind="int" tone={lateN > 0 ? 'bad' : 'plain'} />} tone="orange" icon={<AlertTriangle className="w-4 h-4" />} context={<RowCount n={rows.length} label="قسم معروض" />} />
        <KpiCard label="صافي الرواتب — آب" value={<Num value={totalNet} kind="money" tone="total" />} tone="blue" icon={<Wallet className="w-4 h-4" />} context={<RowCount n={rows.length} label="قسم معروض" />} />
      </div>

      {filteredOut > 0 && (
        <div className="text-[10px] text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-1 flex items-center gap-1.5 shrink-0">
          <Filter className="w-3 h-3 shrink-0" />
          البطاقات أعلاه محسوبة على النطاق المعروض فقط —
          <Num value={filteredOut} kind="int" bold />
          قسماً مستبعداً بالمرشّح من أصل
          <Num value={ROWS.length} kind="int" bold />.
        </div>
      )}

      <div className="shrink-0 hidden md:block">
        <Card
          title="مصفوفة الأقسام × الأشهر"
          icon={<Users2 className="w-3.5 h-3.5" />}
          refId="§5.5.9 · §5.6"
          bodyClass="p-0"
          footer={<RowCount n={rows.length} label="قسم" />}
        >
          <DataTable cols={[nameCol, ...monthCols]} rows={rows} rowKey={(r) => r.key} onRowClick={(r) => setSelected(r)} selectedKey={selected?.key} />
        </Card>
      </div>

      {/* Dual — collapses to a touch card list at the breakpoint (never a separate screen, PRD §6.0). */}
      <div className="shrink-0 md:hidden space-y-2">
        {rows.map((r) => {
          const cell = r.months.aug
          return (
            <button key={r.key} onClick={() => setSelected(r)} className="w-full text-right bg-white border border-slate-200 rounded p-3 min-h-[44px] shadow-sm">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-bold text-sm text-slate-800 truncate">{r.department}</div>
                  <Badge tone={r.siteTone} className="mt-1">{r.siteName}</Badge>
                </div>
                <Badge tone={STATE_TONE[cell.state]}>{cell.state}</Badge>
              </div>
              <div className="flex items-center justify-between mt-2 text-[11px]">
                <Num value={cell.net} kind="money" tone="total" />
                <span className="flex items-center gap-2">
                  {cell.blocking > 0 && <span className="font-bold text-red-600"><Num value={cell.blocking} kind="int" /> حاجب</span>}
                  {cell.daysLate > 0 && <span className="text-amber-700 font-bold flex items-center gap-0.5"><AlertTriangle className="w-3 h-3" /><Num value={cell.daysLate} kind="int" />ي</span>}
                </span>
              </div>
            </button>
          )
        })}
      </div>

      <Drawer open={!!selected} onClose={() => setSelected(null)} title={selected ? `${selected.department} — ${selected.siteName}` : ''} icon={<Building2 className="w-4 h-4" />}>
        {selected && (
          <>
            <div className="grid grid-cols-2 gap-2">
              <div className="border border-slate-200 rounded p-2.5"><div className="micro">عدد الموظفين</div><div className="text-lg font-bold mt-0.5"><Num value={selected.months.aug.employees} kind="int" /></div></div>
              <div className="border border-slate-200 rounded p-2.5"><div className="micro">الصافي</div><div className="text-lg font-bold mt-0.5"><Num value={selected.months.aug.net} kind="money" tone="total" /></div></div>
            </div>
            <div className="flex items-center justify-between">
              <Badge tone={STATE_TONE[selected.months.aug.state]}>{selected.months.aug.state}</Badge>
              <span className="text-[10px] text-slate-500">اليوم المستهدف: <span className="num font-bold">{selected.months.aug.targetDay}</span></span>
            </div>
            {selected.months.aug.daysLate > 0 && (
              <Callout tone="amber" title="متأخر عن اليوم المستهدف" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
                متأخر <Num value={selected.months.aug.daysLate} kind="int" bold /> يوم عن اليوم <Num value={selected.months.aug.targetDay} kind="int" /> من الشهر — تنبيه وليس قفلاً تلقائياً (§5.5.9)، والسبب الغالب طوابير حاجبة لم تُحل بعد.
              </Callout>
            )}
            <div>
              <div className="text-[11px] font-bold text-slate-700 mb-1.5">ما الذي يحجب الإقفال، ومن يملكه</div>
              {blockers.length === 0 ? (
                <EmptyState icon={<Building2 className="w-4 h-4" />} title="لا عناصر حاجبة" hint="القسم جاهز لاقتراح الإقفال — تابع من P-11." />
              ) : (
                <DataTable
                  cols={[
                    { key: 'kind', header: 'نوع الطابور', render: (b) => <Badge tone={b.kind.tone}>{b.kind.label}</Badge> },
                    { key: 'who', header: 'الموظف', render: (b) => <div><div className="font-semibold">{b.name}</div><div className="num text-[10px] text-slate-400">{b.jobNo}</div></div> },
                    { key: 'owner', header: 'المالك', render: (b) => b.kind.escalatesTo },
                    { key: 'age', header: 'العمر', numeric: true, render: (b) => <Num value={b.ageHours} kind="int" suffix="س" tone={b.ageHours > b.kind.dueAfterHours ? 'bad' : 'plain'} /> },
                  ]}
                  rows={blockers}
                  rowKey={(b) => b.id}
                  footer
                  countLabel="عنصر حاجب"
                />
              )}
            </div>
            <div className="flex items-center gap-1.5 pt-1">
              <span className="text-[10px] text-slate-400">متابعة إلى:</span>
              <Badge tone="blue">P-2 تشغيل الرواتب</Badge>
              <Badge tone="slate">P-11 إقفال الفترة</Badge>
            </div>
          </>
        )}
      </Drawer>
    </Page>
  )
}
