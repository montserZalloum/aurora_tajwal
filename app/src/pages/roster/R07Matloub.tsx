import { useState } from 'react'
import { Sigma, Calculator, ShieldAlert, ListTree, Info, CalendarRange } from 'lucide-react'
import { Page, Control, ControlSelect } from '../../ui/Page'
import { Card, Callout, KpiCard } from '../../ui/Card'
import { DataTable, type Col, RowCount } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag } from '../../ui/Badge'
import { ReadOnly } from '../../ui/Field'
import { WhyThisNumber, type TraceStep } from '../../ui/Trace'
import { fmtDate, daysInMonth, isoDay, MONTHS_AR } from '../../lib/format'
import { cn } from '../../lib/utils'
import {
  SITES, PATTERNS, CYCLES, ASSIGNMENTS, HOLIDAYS_2026, CURRENT_PERIOD,
  employeesBySite, type Employee,
} from '../../data'
import type { ScreenDef } from '../../nav/screens'

/** Arabic secondary header line. `DataTable`'s own `sub` slot is `num` + `tracking-wider`,
 *  which is Latin-only per PRD §6.0(4) — Arabic sub-labels go through this instead. */
const arSub = (main: string, sub: string) => (
  <>{main}<span className="block text-[9px] text-slate-400 font-normal">{sub}</span></>
)

const CYCLE_DAY_HOURS: Record<string, number> = {
  'CY-A1': 12, 'CY-A2': 12, 'CY-B1': 12, 'CY-C1': 8, 'CY-SH': 10,
}

const PH_DATES = new Set(
  HOLIDAYS_2026.flatMap((h) => {
    const out: string[] = []
    const d = new Date(h.date + 'T00:00:00')
    for (let i = 0; i < h.days; i++) out.push(new Date(d.getTime() + i * 86400000).toISOString().slice(0, 10))
    return out
  }),
)

/** عدد أيام العطل الرسمية في كل شهر من 2026 — يفسّر متى يفترق المطلوب عن roster_hours. */
const PH_BY_MONTH = Array.from({ length: 12 }, (_, i) =>
  Array.from(PH_DATES).filter((d) => Number(d.slice(5, 7)) === i + 1).length,
)

function patternOf(code: string) { return PATTERNS.find((p) => p.code === code) ?? PATTERNS[0] }
function cycleOf(patternCode: string) { return CYCLES.find((c) => c.code === patternOf(patternCode).cycleCode) ?? CYCLES[0] }
function dayHoursOf(patternCode: string) { return CYCLE_DAY_HOURS[cycleOf(patternCode).code] ?? 8 }

/** المطلوب (PH-exclusive) للنمط ضمن مدى تاريخ — §5.2.3. */
function walkPattern(patternCode: string, fromISO: string, toISO: string) {
  const pat = patternOf(patternCode)
  const cycle = cycleOf(patternCode)
  const dayHours = CYCLE_DAY_HOURS[cycle.code] ?? 8
  const anchor = new Date(pat.from + 'T00:00:00').getTime()
  const from = new Date(fromISO + 'T00:00:00').getTime()
  const to = new Date(toISO + 'T00:00:00').getTime()
  let hours = 0, workDays = 0, phDays = 0
  for (let t = from; t <= to; t += 86400000) {
    const iso = new Date(t).toISOString().slice(0, 10)
    const idx = Math.round((t - anchor) / 86400000)
    const slot = cycle.sequence[((idx % cycle.sequence.length) + cycle.sequence.length) % cycle.sequence.length]
    if (slot === 'OFF') continue
    if (PH_DATES.has(iso)) { phDays++; continue }
    hours += dayHours; workDays++
  }
  return { hours, workDays, phDays }
}

function monthRange(year: number, month: number) {
  const dim = daysInMonth(year, month)
  return { start: isoDay(year, month, 1), end: isoDay(year, month, dim) }
}

function clip(aFrom: string, aTo: string | null, mStart: string, mEnd: string): [string, string] | null {
  const from = aFrom > mStart ? aFrom : mStart
  const to = aTo && aTo < mEnd ? aTo : mEnd
  if (from > to) return null
  return [from, to]
}

function segmentsFor(e: Employee): { patternCode: string; from: string; to: string | null }[] {
  const asg = ASSIGNMENTS.filter((a) => a.jobNo === e.jobNo)
  if (asg.length) return asg.map((a) => ({ patternCode: a.patternCode, from: a.from, to: a.to }))
  const deptPat = PATTERNS.find((p) => p.siteId === e.siteId && p.department === e.department)
  const sitePat = PATTERNS.find((p) => p.siteId === e.siteId) ?? PATTERNS[0]
  const chosen = deptPat ?? sitePat
  return [{ patternCode: chosen.code, from: chosen.from, to: null }]
}

type SegRow = {
  key: string; patternCode: string; from: string; to: string
  workDays: number; dayHours: number; phDays: number; matloub: number; roster: number
}

function segmentBreakdown(e: Employee, year: number, month: number): SegRow[] {
  const { start, end } = monthRange(year, month)
  const out: SegRow[] = []
  segmentsFor(e).forEach((s, i) => {
    const clipped = clip(s.from, s.to, start, end)
    if (!clipped) return
    const [from, to] = clipped
    const dayHours = dayHoursOf(s.patternCode)
    const { hours, workDays, phDays } = walkPattern(s.patternCode, from, to)
    out.push({ key: `${e.jobNo}-${i}`, patternCode: s.patternCode, from, to, workDays, dayHours, phDays, matloub: hours, roster: hours + phDays * dayHours })
  })
  return out
}

type PersonRow = { e: Employee; segs: SegRow[]; matloub: number; roster: number; phDays: number }

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [siteId, setSiteId] = useState('JPMC')
  const [month, setMonth] = useState(CURRENT_PERIOD.month)
  const year = CURRENT_PERIOD.year
  const site = SITES.find((s) => s.id === siteId)!

  const population: PersonRow[] = employeesBySite(siteId).map((e) => {
    const segs = segmentBreakdown(e, year, month)
    const matloub = +segs.reduce((s, r) => s + r.matloub, 0).toFixed(1)
    const roster = +segs.reduce((s, r) => s + r.roster, 0).toFixed(1)
    const phDays = segs.reduce((s, r) => s + r.phDays, 0)
    return { e, segs, matloub, roster, phDays }
  })

  const [selectedJobNo, setSelectedJobNo] = useState<string | undefined>(undefined)
  const selected = population.find((p) => p.e.jobNo === selectedJobNo) ?? population[0]

  const totalMatloub = +population.reduce((s, p) => s + p.matloub, 0).toFixed(1)
  const totalRoster = +population.reduce((s, p) => s + p.roster, 0).toFixed(1)
  const affectedByPH = population.filter((p) => p.phDays > 0).length

  /** المطلوب للموظف المحدَّد عبر أشهر السنة كلها — المدى نفسه الذي أسقط المزوّد السابق (§5.2). */
  const spread = selected
    ? Array.from({ length: 12 }, (_, i) => {
        const segs = segmentBreakdown(selected.e, year, i + 1)
        return {
          month: i + 1,
          matloub: +segs.reduce((s, r) => s + r.matloub, 0).toFixed(1),
          roster: +segs.reduce((s, r) => s + r.roster, 0).toFixed(1),
          phDays: segs.reduce((s, r) => s + r.phDays, 0),
        }
      })
    : []
  const spreadMax = Math.max(1, ...spread.map((s) => s.roster))
  const spreadMin = spread.length ? Math.min(...spread.map((s) => s.matloub)) : 0
  const spreadTop = spread.length ? Math.max(...spread.map((s) => s.matloub)) : 0

  const cols: Col<PersonRow>[] = [
    { key: 'name', header: arSub('الموظف', 'الرقم الوظيفي'), sticky: true, render: (p) => (
      <div><div className="font-bold text-slate-800">{p.e.name}</div><Code className="text-slate-400">{p.e.jobNo}</Code></div>
    ) },
    { key: 'dept', header: 'القسم', render: (p) => <span className="text-slate-600">{p.e.department}</span> },
    { key: 'segs', header: 'المقاطع', numeric: true, render: (p) => <Num value={p.segs.length} kind="int" /> },
    { key: 'matloub', header: 'المطلوب', sub: 'PH-exclusive', numeric: true, render: (p) => <Num value={p.matloub} kind="hours" bold />, total: (rs) => <Num value={+rs.reduce((s, r) => s + r.matloub, 0).toFixed(1)} kind="hours" tone="total" /> },
    { key: 'roster', header: 'roster_hours', sub: 'PH-inclusive', numeric: true, render: (p) => <Num value={p.roster} kind="hours" />, total: (rs) => <Num value={+rs.reduce((s, r) => s + r.roster, 0).toFixed(1)} kind="hours" tone="total" /> },
    { key: 'diff', header: arSub('الفرق', 'عطل رسمية'), numeric: true, render: (p) => (
      <span className="inline-flex items-center gap-1">
        <Num value={+(p.roster - p.matloub).toFixed(1)} kind="hours" tone={p.phDays > 0 ? 'total' : 'muted'} />
        {p.phDays > 0 && <Badge tone="amber">{p.phDays} عطلة</Badge>}
      </span>
    ), total: (rs) => <Num value={+rs.reduce((s, r) => s + (r.roster - r.matloub), 0).toFixed(1)} kind="hours" tone="total" /> },
  ]

  const segCols: Col<SegRow>[] = [
    { key: 'range', header: 'المدى الزمني', render: (r) => <span className="flex items-center gap-1"><Code>{fmtDate(r.from)}</Code><span className="text-slate-300">→</span><Code>{fmtDate(r.to)}</Code></span> },
    { key: 'pattern', header: 'النمط', render: (r) => <Code className="font-bold text-blue-700">{r.patternCode}</Code> },
    { key: 'days', header: 'أيام العمل', numeric: true, render: (r) => <Num value={r.workDays} kind="int" />, total: (rs) => <Num value={rs.reduce((s, r) => s + r.workDays, 0)} kind="int" tone="total" /> },
    { key: 'dayHours', header: 'ساعات/يوم', numeric: true, render: (r) => <Num value={r.dayHours} kind="hours" /> },
    { key: 'ph', header: 'منها عطل رسمية', numeric: true, render: (r) => <Num value={r.phDays} kind="int" tone={r.phDays > 0 ? 'bad' : 'muted'} />, total: (rs) => <Num value={rs.reduce((s, r) => s + r.phDays, 0)} kind="int" tone="total" /> },
    { key: 'matloub', header: 'المطلوب (المقطع)', numeric: true, render: (r) => <Num value={r.matloub} kind="hours" bold />, total: (rs) => <Num value={+rs.reduce((s, r) => s + r.matloub, 0).toFixed(1)} kind="hours" tone="total" bold /> },
    { key: 'roster', header: 'roster_hours (المقطع)', numeric: true, render: (r) => <Num value={r.roster} kind="hours" />, total: (rs) => <Num value={+rs.reduce((s, r) => s + r.roster, 0).toFixed(1)} kind="hours" tone="total" /> },
  ]

  const traceSteps: TraceStep[] = selected ? [
    ...selected.segs.map((s, i) => ({
      layer: 'مدخل' as const,
      label: `مقطع ${i + 1} — ${s.patternCode}`,
      detail: `${fmtDate(s.from)} → ${fmtDate(s.to)} · ${s.workDays} يوم عمل × ${s.dayHours} س`,
      value: s.roster,
      unit: 'ساعة',
    })),
    {
      layer: 'قالب', label: 'استبعاد أيام العطل الرسمية من المطلوب', ruleRef: 'PRD-INV-22',
      detail: `${selected.phDays} يوم عطلة رسمية ضمن الفترة — تُستبعد من المطلوب وتبقى داخل roster_hours`,
      value: -(selected.roster - selected.matloub), unit: 'ساعة',
    },
    { layer: 'ناتج', label: 'صافي المطلوب للشهر', value: selected.matloub, unit: 'ساعة', ruleRef: 'FR-ROS-3b' },
  ] : []

  return (
    <Page
      screen={screen}
      icon={<Sigma className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="الموقع">
            <ControlSelect value={siteId} onChange={(e) => { setSiteId(e.target.value); setSelectedJobNo(undefined) }}>
              {SITES.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </ControlSelect>
          </Control>
          <Control label="الشهر">
            <ControlSelect value={month} onChange={(e) => setMonth(Number(e.target.value))}>
              {MONTHS_AR.map((m, i) => (
                <option key={m} value={i + 1}>
                  {m} {year}{PH_BY_MONTH[i] ? ` — ${PH_BY_MONTH[i]} يوم عطلة رسمية` : ' — بلا عطل رسمية'}
                </option>
              ))}
            </ControlSelect>
          </Control>
          <Badge tone="purple" dot><Calculator className="w-3 h-3" />مشتق — غير مخزَّن</Badge>
        </>
      }
    >
      <Callout className="shrink-0" tone="red" title="لماذا لا يُخزَّن المطلوب أبداً" icon={<ShieldAlert className="w-4 h-4" />} right={<RefTag>FR-ROS-3b</RefTag>}>
        هذه الشاشة <b>للقراءة فقط بحكم البناء</b>: المطلوب مُشتق ديناميكياً من مقاطع الإسناد والنمط والعطل الرسمية، ولا يوجد له عمود تخزين ولا مسار كتابة.
        إنهاء تعاقد المزوّد السابق كان سببه المباشر تخزين المطلوب كرقم ثابت — بينما نمط واحد في الفوسفات يتراوح بين{' '}
        <Num value={168} kind="int" bold /> و<Num value={204} kind="int" bold /> ساعة عبر السنة نفسها. أي قيمة مخزَّنة كانت ستُصبح كاذبة خلال أسابيع من أول قلب روستر.
      </Callout>

      <div className="shrink-0 grid grid-cols-2 md:grid-cols-4 gap-2">
        <KpiCard label="عدد الموظفين" value={<Num value={population.length} kind="int" />} icon={<ListTree className="w-4 h-4" />} tone="purple" context={site.name} />
        <KpiCard label="إجمالي المطلوب" value={<Num value={totalMatloub} kind="hours" />} icon={<Sigma className="w-4 h-4" />} tone="blue" context="PH-exclusive" />
        <KpiCard label="إجمالي roster_hours" value={<Num value={totalRoster} kind="hours" />} icon={<CalendarRange className="w-4 h-4" />} tone="cyan" context="PH-inclusive" />
        <KpiCard label="متأثرون بعطلة رسمية" value={<Num value={affectedByPH} kind="int" />} icon={<Info className="w-4 h-4" />} tone="amber" context={`من ${population.length}`} />
      </div>

      <Card className="shrink-0"
        title={`المطلوب و roster_hours — ${site.name} — ${MONTHS_AR[month - 1]} ${year}`}
        icon={<Sigma className="w-4 h-4" />}
        refId="PRD-INV-22"
        dense
        footer={<RowCount n={population.length} label="موظف" />}
      >
        <DataTable
          cols={cols}
          rows={population}
          rowKey={(p) => p.e.jobNo}
          onRowClick={(p) => setSelectedJobNo(p.e.jobNo)}
          selectedKey={selected?.e.jobNo}
          footer
          countLabel="موظف"
        />
      </Card>

      {selected && (
        <Card
          title={`تفصيل المقاطع — ${selected.e.name}`}
          icon={<ListTree className="w-4 h-4" />}
          refId="§5.2.3"
          actions={<span className="text-[10px] text-slate-400">اضغط صفاً آخر أعلاه للتبديل</span>}
          footer={<RowCount n={selected.segs.length} label="مقطع" />}
        >
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-3">
            <ReadOnly label="المطلوب (الشهر) — PH-exclusive" value={<WhyThisNumber value={selected.matloub} kind="hours" steps={traceSteps} />} />
            <ReadOnly label="roster_hours (الشهر) — PH-inclusive" value={<Num value={selected.roster} kind="hours" />} />
            <ReadOnly label="الفرق — عطل رسمية" value={<Num value={+(selected.roster - selected.matloub).toFixed(1)} kind="hours" tone={selected.phDays > 0 ? 'total' : 'muted'} suffix={selected.phDays > 0 ? ` (${selected.phDays} يوم)` : ''} />} />
          </div>
          {selected.phDays === 0 && (
            <Callout tone="slate" icon={<Info className="w-3.5 h-3.5" />} title="لا فرق بين الرقمين هذا الشهر — وهذا نتيجة، لا خطأ" right={<RefTag>PRD-INV-22</RefTag>} className="mb-3">
              المطلوب و roster_hours لا يفترقان إلا حين تقع عطلة رسمية على <b>يوم عمل</b> في النمط. لم تقع أي عطلة على يوم عمل لهذا الموظف في{' '}
              {MONTHS_AR[month - 1]} <span className="num">{year}</span> (عطل الشهر: <Num value={PH_BY_MONTH[month - 1]} kind="int" bold />)، فتساوى الرقمان.
              اختر شهراً فيه عطل من الشريط أدناه لرؤية الفرق.
            </Callout>
          )}

          <div className="mb-3">
            <div className="flex items-center justify-between gap-2 mb-1">
              <span className="micro">المطلوب عبر أشهر <span className="num">{year}</span> — النمط نفسه، أرقام مختلفة كل شهر</span>
              <span className="text-[10px] text-slate-500">
                المدى <Num value={spreadMin} kind="hours" bold /> – <Num value={spreadTop} kind="hours" bold /> ساعة · <RefTag>§5.2 · FR-ROS-3b</RefTag>
              </span>
            </div>
            <div dir="ltr" className="flex items-end gap-1">
              {spread.map((s) => (
                <button
                  key={s.month}
                  onClick={() => setMonth(s.month)}
                  title={`${MONTHS_AR[s.month - 1]} ${year} — المطلوب ${s.matloub} · roster_hours ${s.roster} · عطل على أيام عمل ${s.phDays}`}
                  className={cn(
                    'flex-1 min-w-0 flex flex-col items-center gap-0.5 rounded px-0.5 py-1 transition',
                    s.month === month ? 'bg-blue-50 ring-1 ring-blue-300' : 'hover:bg-slate-50',
                  )}
                >
                  <span className="num text-[9px] text-slate-500">{s.matloub}</span>
                  <span className="relative w-full h-14 bg-slate-100 rounded flex items-end overflow-hidden">
                    <span className="absolute inset-x-0 bottom-0 bg-cyan-200" style={{ height: `${(s.roster / spreadMax) * 100}%` }} />
                    <span className={cn('absolute inset-x-0 bottom-0', s.month === month ? 'bg-blue-600' : 'bg-blue-400')} style={{ height: `${(s.matloub / spreadMax) * 100}%` }} />
                  </span>
                  <span className="text-[9px] text-slate-500 truncate w-full text-center">{MONTHS_AR[s.month - 1].slice(0, 6)}</span>
                  {s.phDays > 0 && <Badge tone="amber">{s.phDays}</Badge>}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-3 mt-1 text-[10px] text-slate-500">
              <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-[2px] bg-blue-600 inline-block" /> المطلوب (بلا عطل)</span>
              <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-[2px] bg-cyan-200 inline-block" /> roster_hours (مع العطل)</span>
              <span className="flex items-center gap-1"><Badge tone="amber">ن</Badge> عدد أيام العطل الواقعة على أيام عمل</span>
              <span className="mr-auto">كانون الثاني إلى اليسار ويتصاعد يميناً — §6.0(3)</span>
            </div>
          </div>

          {selected.segs.length === 0
            ? <div className="p-4 text-center text-slate-400 text-xs">لا توجد مقاطع إسناد ضمن هذا الشهر لهذا الموظف</div>
            : <DataTable cols={segCols} rows={selected.segs} rowKey={(r) => r.key} footer countLabel="مقطع" dense />}
        </Card>
      )}
    </Page>
  )
}
