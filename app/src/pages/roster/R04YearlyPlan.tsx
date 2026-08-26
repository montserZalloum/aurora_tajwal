import { useEffect, useMemo, useState } from 'react'
import { CalendarRange, Info, RotateCcw } from 'lucide-react'
import { Page, Control, ControlSelect } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import type { ScreenDef } from '../../nav/screens'
import { PATTERNS, CYCLES, yearlyPlanDays, type Pattern } from '../../data'
import { fmtDate, dayOfWeekAr, daysInMonth, MONTHS_AR } from '../../lib/format'
import { cn } from '../../lib/utils'

/** Arabic secondary header line. `DataTable`'s own `sub` slot is `num` + `tracking-wider`,
 *  which is Latin-only per PRD §6.0(4) — Arabic sub-labels go through this instead. */
const arSub = (main: string, sub: string) => (
  <>{main}<span className="block text-[9px] text-slate-400 font-normal">{sub}</span></>
)

/** R-4 — الخطة السنوية (الفوسفات). PRD §5.2.1/§5.2.3, FR-ROS-3a/FR-ROS-3b. */

type PlanDay = ReturnType<typeof yearlyPlanDays>[number]

const JPMC_PATTERNS = PATTERNS.filter((p) => p.siteId === 'JPMC')
const DEFAULT_PATTERN = JPMC_PATTERNS[0]?.code ?? PATTERNS[0].code
const DEFAULT_START = '2025-10-01'
const PLAN_LENGTH = 403

const START_OPTIONS = [
  { value: '2025-10-01', label: '01/10/2025 — بداية دورة التقويم الحالية' },
  { value: '2026-01-01', label: '01/01/2026 — بداية السنة المالية' },
  { value: '2026-04-15', label: '15/04/2026 — بداية اختبارية منتصف السنة' },
]

const SLOT_LABEL: Record<PlanDay['slot'], string> = { D: 'صباحي', N: 'ليلي', OFF: 'راحة' }

/** §5.2.1's worked handover table — grounds why the 6-hour day is a property of the
 *  handover moment inside a shift window, not of the pattern (FR-ROS-3a). Static reference data. */
type HandoverExample = { shift: string; window: string; time: string; position: 'داخل النافذة' | 'على حافة النافذة'; result: string; kind: 'split' | 'whole' }
const HANDOVER_EXAMPLES: HandoverExample[] = [
  { shift: 'صباحي (نمط الفوسفات القياسي)', window: '06:00–18:00', time: '12:00', position: 'داخل النافذة', result: '6 + 6 — انقسام مناصفة بين الوردية الخارجة والداخلة', kind: 'split' },
  { shift: 'مسائي (نمط A2/B2)', window: '18:00–06:00', time: '18:00', position: 'على حافة النافذة', result: 'نقل كامل لليوم — بدون انقسام على الإطلاق', kind: 'whole' },
  { shift: 'افتراضي — موقع مستقبلي', window: '06:00–18:00', time: '10:00', position: 'داخل النافذة', result: '4 + 8 — نفس المولّد، بدون أي تعديل على الكود', kind: 'split' },
]
const handoverCols: Col<HandoverExample>[] = [
  { key: 'shift', header: 'الوردية الداخلة', render: (h) => h.shift },
  { key: 'window', header: 'نافذة الوردية', numeric: true, render: (h) => <Code>{h.window}</Code> },
  { key: 'time', header: 'لحظة التسليم', numeric: true, render: (h) => <Code>{h.time}</Code> },
  { key: 'position', header: 'موضعها من النافذة', render: (h) => <Badge tone={h.kind === 'split' ? 'amber' : 'emerald'} dot>{h.position}</Badge> },
  { key: 'result', header: 'الناتج', render: (h) => <span className={cn('font-bold', h.kind === 'split' ? 'text-amber-700' : 'text-emerald-700')}>{h.result}</span> },
]

const PATTERN_COLS: Col<Pattern>[] = [
  { key: 'name', header: 'النمط', render: (p) => (<span className="flex flex-col"><span className="font-bold">{p.name}</span><Code className="text-[9px] text-slate-400">{p.code}</Code></span>) },
  { key: 'cycle', header: 'الدورة', render: (p) => <Code>{p.cycleCode}</Code> },
  {
    key: 'len', header: 'طول الدورة', numeric: true,
    render: (p) => { const c = CYCLES.find((x) => x.code === p.cycleCode); return <Num kind="int" value={c?.length ?? 0} suffix=" يوم" /> },
  },
  {
    key: 'boundary', header: 'يوم الحد', numeric: true,
    render: (p) => { const c = CYCLES.find((x) => x.code === p.cycleCode); return <Num kind="int" value={c?.boundaryDay ?? 0} /> },
  },
  {
    key: 'rule', header: 'قاعدة الانتقال',
    render: (p) => { const c = CYCLES.find((x) => x.code === p.cycleCode); return <Badge tone={c?.transitionRule === 'تقسيم 6/6' ? 'red' : 'purple'}>{c?.transitionRule}</Badge> },
  },
  { key: 'members', header: 'الأعضاء', numeric: true, render: (p) => <Num kind="int" value={p.members} />, total: (rows) => <Num kind="int" value={rows.reduce((s, r) => s + r.members, 0)} tone="total" bold /> },
  { key: 'origin', header: 'المصدر', render: (p) => <Badge tone={p.origin === 'مولَّد' ? 'blue' : 'slate'}>{p.origin}</Badge> },
]

function monthKey(y: number, m: number) {
  return `${y}-${String(m).padStart(2, '0')}`
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [patternCode, setPatternCode] = useState(DEFAULT_PATTERN)
  const [startISO, setStartISO] = useState(DEFAULT_START)
  const [selectedMonthKey, setSelectedMonthKey] = useState('')
  const [justReset, setJustReset] = useState(false)

  const pattern = PATTERNS.find((p) => p.code === patternCode) ?? JPMC_PATTERNS[0]
  const cycle = CYCLES.find((c) => c.code === pattern?.cycleCode) ?? CYCLES[0]

  const planDays = useMemo(
    () => yearlyPlanDays(patternCode, startISO, PLAN_LENGTH),
    [patternCode, startISO],
  )

  const monthGroups = useMemo(() => {
    const map = new Map<string, PlanDay[]>()
    for (const d of planDays) {
      const k = monthKey(d.year, d.month)
      const arr = map.get(k)
      if (arr) arr.push(d)
      else map.set(k, [d])
    }
    return Array.from(map.entries()).map(([key, days]) => ({
      key,
      year: days[0].year,
      month: days[0].month,
      days,
      totalHours: days.reduce((s, d) => s + d.hours, 0),
      boundaryCount: days.filter((d) => d.boundary).length,
    }))
  }, [planDays])

  useEffect(() => {
    if (!monthGroups.some((g) => g.key === selectedMonthKey)) {
      setSelectedMonthKey(monthGroups[0]?.key ?? '')
    }
  }, [monthGroups, selectedMonthKey])

  const selectedMonth = monthGroups.find((g) => g.key === selectedMonthKey) ?? monthGroups[0]
  const maxHours = Math.max(1, ...monthGroups.map((g) => g.totalHours))
  const fullDaysInSelectedMonth = selectedMonth ? daysInMonth(selectedMonth.year, selectedMonth.month) : 0
  const isPartialMonth = !!selectedMonth && selectedMonth.days.length < fullDaysInSelectedMonth

  const slotCounts = useMemo(() => {
    const c = { D: 0, N: 0, OFF: 0 }
    for (const d of planDays) c[d.slot]++
    return c
  }, [planDays])
  const totalPlanHours = useMemo(() => planDays.reduce((s, d) => s + d.hours, 0), [planDays])

  function handleReset() {
    setPatternCode(DEFAULT_PATTERN)
    setStartISO(DEFAULT_START)
    setJustReset(true)
    setTimeout(() => setJustReset(false), 1400)
  }

  const dayCols: Col<PlanDay>[] = [
    { key: 'idx', header: '#', numeric: true, width: '44px', render: (d) => <Num kind="int" value={d.index} /> },
    {
      key: 'date',
      header: arSub('التاريخ', 'اليوم'),
      render: (d) => (
        <span className="flex flex-col">
          <Code>{fmtDate(d.date)}</Code>
          <span className="text-[9px] text-slate-400 font-semibold">{dayOfWeekAr(d.date)}</span>
        </span>
      ),
    },
    {
      key: 'slot',
      header: 'الوردية',
      render: (d) => (
        <Badge tone={d.slot === 'D' ? 'amber' : d.slot === 'N' ? 'slate' : 'blue'}>{SLOT_LABEL[d.slot]}</Badge>
      ),
    },
    {
      key: 'hours',
      header: 'الساعات',
      numeric: true,
      render: (d) => <Num kind="hours" value={d.hours} tone={d.hours === 0 ? 'muted' : 'auto'} />,
      total: (rows) => <Num kind="hours" value={rows.reduce((s, r) => s + r.hours, 0)} tone="total" bold />,
    },
    {
      key: 'boundary',
      header: 'حد الدورة / انقسام',
      render: (d) => {
        if (!d.boundary) return <span className="text-slate-300">—</span>
        const splits = cycle.transitionRule === 'تقسيم 6/6' && d.hours === 6
        return (
          <Badge tone={splits ? 'red' : 'purple'} dot>
            {splits ? 'ينقسم 6/6 على الحد' : 'نقل كامل لليوم الداخل'}
          </Badge>
        )
      },
    },
  ]

  return (
    <Page
      screen={screen}
      icon={<CalendarRange className="w-4 h-4" />}
      actions={
        <Button variant="ghost" icon={<RotateCcw className="w-3.5 h-3.5" />} onClick={handleReset}>
          {justReset ? 'تمّت إعادة الضبط ✓' : 'إعادة الضبط'}
        </Button>
      }
      toolbar={
        <>
          <Control label="النمط">
            <ControlSelect value={patternCode} onChange={(e) => setPatternCode(e.target.value)}>
              {JPMC_PATTERNS.map((p) => (
                <option key={p.code} value={p.code}>
                  {p.name}
                </option>
              ))}
            </ControlSelect>
          </Control>
          <Control label="تاريخ بداية الخطة">
            <ControlSelect value={startISO} onChange={(e) => setStartISO(e.target.value)}>
              {START_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </ControlSelect>
          </Control>
          <span className="text-[10px] text-slate-400 mr-auto">
            الدورة: <Code>{cycle.code}</Code> — طول <Num kind="int" value={cycle.length} /> يوم — حد اليوم <Num kind="int" value={cycle.boundaryDay} /> — {cycle.transitionRule}
          </span>
        </>
      }
    >
      <div className="shrink-0 grid grid-cols-2 md:grid-cols-4 gap-3">
        <KpiCard label="طول الخطة" value={<Num kind="int" value={PLAN_LENGTH} suffix=" يوم" />} tone="blue" context={<span>من <Code>{fmtDate(startISO)}</Code></span>} icon={<CalendarRange className="w-4 h-4" />} />
        <KpiCard label="طول الدورة" value={<Num kind="int" value={cycle.length} suffix=" يوم" />} tone="purple" context={<span>يوم الحد: <Num kind="int" value={cycle.boundaryDay} /></span>} />
        <KpiCard label="عدد أشهر الخطة" value={<Num kind="int" value={monthGroups.length} />} tone="slate" context="بما فيها الأشهر الجزئية على الطرفين" />
        <KpiCard label="مدى الساعات الشهرية" value={<span className="num">{Math.min(...monthGroups.map((g) => g.totalHours))}–{maxHours}</span>} tone="amber" context="عبر أشهر هذه الخطة تحديداً" />
      </div>

      <div className="shrink-0 grid grid-cols-2 md:grid-cols-4 gap-3">
        <KpiCard label="إجمالي ساعات الخطة كاملة" value={<Num kind="hours" value={totalPlanHours} tone="total" />} tone="blue" context={<span>عبر <Num kind="int" value={PLAN_LENGTH} /> يوماً متتالياً</span>} />
        <KpiCard label="أيام صباحي (D)" value={<Num kind="int" value={slotCounts.D} />} tone="amber" context={<span><Num kind="num" dp={0} value={(slotCounts.D / PLAN_LENGTH) * 100} suffix="٪" /> من الخطة</span>} />
        <KpiCard label="أيام ليلي (N)" value={<Num kind="int" value={slotCounts.N} />} tone="slate" context={<span><Num kind="num" dp={0} value={(slotCounts.N / PLAN_LENGTH) * 100} suffix="٪" /> من الخطة</span>} />
        <KpiCard label="أيام راحة (OFF)" value={<Num kind="int" value={slotCounts.OFF} />} tone="cyan" context={<span><Num kind="num" dp={0} value={(slotCounts.OFF / PLAN_LENGTH) * 100} suffix="٪" /> من الخطة</span>} />
      </div>

      <Callout className="shrink-0" tone="blue" icon={<Info className="w-3.5 h-3.5" />} title="المطلوب لا يُخزَّن أبداً" right={<RefTag>FR-ROS-3b · §5.2.3</RefTag>}>
        الشريحة أدناه ساعات <b>الخطة</b> (roster hours) فقط. المطلوب الفعلي لكل موظف/شهر يُشتق من هذه الخطة عبر
        عبور مقاطع الإسناد ثم استبعاد أيام الراحة والعطل الرسمية — ويُعاد اشتقاقه في كل تشغيل رواتب، لا يُقرأ من عمود مخزَّن. نمط فوسفات واحد
        وحده يتراوح <b className="num">168–204</b> ساعة عبر أشهر السنة (§5.2)، وتخزين الرقم كان أحد أسباب فشل النظام السابق.
      </Callout>

      <Card className="shrink-0" title="أنماط الفوسفات المتاحة (اضغط صفاً لتحميل خطته)" icon={<CalendarRange className="w-3.5 h-3.5" />} refId="R-3 · FR-ROS-9">
        <DataTable
          cols={PATTERN_COLS}
          rows={JPMC_PATTERNS}
          rowKey={(p) => p.code}
          onRowClick={(p) => setPatternCode(p.code)}
          selectedKey={patternCode}
          footer
          countLabel="نمط"
        />
      </Card>

      <Card className="shrink-0" title="كيف يتولّد يوم الحد — من موضع لحظة التسليم داخل النافذة" icon={<Info className="w-3.5 h-3.5" />} refId="FR-ROS-3a · §5.2.1">
        <DataTable cols={handoverCols} rows={HANDOVER_EXAMPLES} rowKey={(h) => h.shift} />
        <p className="text-[10px] text-slate-500 mt-2 leading-relaxed">
          يوم الست ساعات خاصية <b>موضع لحظة التسليم داخل نافذة الوردية الداخلة</b>، وليس خاصية للنمط نفسه — هذا بالضبط ما يجعل تغيير
          لحظة التسليم في موقع ما إعداداً (config change) لا عملية ترحيل بيانات (data migration).
        </p>
      </Card>

      <Card className="shrink-0"
        title={<span>الخطة الكاملة — عرض شهري مصغّر (اضغط شهراً لعرض شريحته) · اليوم <span className="num font-bold">1</span> إلى اليسار</span>}
        icon={<CalendarRange className="w-3.5 h-3.5" />}
        refId="FR-ROS-3a"
        bodyClass="p-2"
      >
        <div className="overflow-x-auto pb-1">
          <div className="min-w-max">
            <div className="flex items-center gap-1 mb-1">
              <div className="w-28 shrink-0" />
              <div dir="ltr" className="flex gap-[2px]">
                {Array.from({ length: 31 }, (_, i) => (
                  <div key={i} className="w-5 text-center text-[8px] text-slate-400 num">{i + 1}</div>
                ))}
              </div>
            </div>
            <div className="space-y-[3px]">
              {monthGroups.map((g) => {
                const selected = g.key === selectedMonthKey
                return (
                  <button
                    key={g.key}
                    onClick={() => setSelectedMonthKey(g.key)}
                    className={cn(
                      'w-full flex items-center gap-1 rounded px-0.5 py-0.5 transition text-right',
                      selected ? 'bg-blue-50 ring-1 ring-blue-300' : 'hover:bg-slate-50',
                    )}
                  >
                    <div className="w-28 shrink-0 flex items-center justify-end gap-1">
                      <span className="text-[10px] font-bold text-slate-700">{MONTHS_AR[g.month - 1]}</span>
                      <span className="num text-[9px] text-slate-400">{g.year}</span>
                    </div>
                    <div dir="ltr" className="flex gap-[2px]">
                      {Array.from({ length: 31 }, (_, i) => {
                        const day = g.days.find((d) => Number(d.date.slice(8, 10)) === i + 1)
                        if (!day) return <div key={i} className="w-5 h-5" />
                        const bg =
                          day.slot === 'D' ? 'bg-amber-300' : day.slot === 'N' ? 'bg-slate-700' : 'bg-slate-100 border border-slate-200'
                        const text = day.slot === 'N' ? 'text-white' : 'text-slate-700'
                        return (
                          <div
                            key={i}
                            title={`${fmtDate(day.date)} — ${SLOT_LABEL[day.slot]} — ${day.hours} ساعة${day.boundary ? ' — يوم حد الدورة' : ''}`}
                            className={cn('relative w-5 h-5 rounded-[2px] flex items-center justify-center text-[8px] font-bold', bg, text)}
                          >
                            {day.boundary && (
                              <span className="absolute -top-px -left-px w-0 h-0 border-t-[6px] border-r-[6px] border-t-blue-600 border-r-transparent" />
                            )}
                            {day.slot !== 'OFF' ? day.hours : ''}
                          </div>
                        )
                      })}
                    </div>
                  </button>
                )
              })}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3 mt-2 pt-2 border-t border-slate-100 text-[10px] text-slate-500">
          <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-[2px] bg-amber-300 inline-block" /> صباحي (D)</span>
          <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-[2px] bg-slate-700 inline-block" /> ليلي (N)</span>
          <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-[2px] bg-slate-100 border border-slate-300 inline-block" /> راحة (OFF)</span>
          <span className="flex items-center gap-1">
            <span className="relative w-3 h-3 rounded-[2px] bg-white border border-slate-300 inline-block">
              <span className="absolute -top-px -left-px w-0 h-0 border-t-[5px] border-r-[5px] border-t-blue-600 border-r-transparent" />
            </span>
            يوم حد الدورة (احتمال انقسام)
          </span>
        </div>
      </Card>

      {selectedMonth && (
        <Card
          title={`الشريحة الشهرية — ${MONTHS_AR[selectedMonth.month - 1]} ${selectedMonth.year}`}
          icon={<CalendarRange className="w-3.5 h-3.5" />}
          refId="FR-ROS-3a"
        >
          <div className="grid grid-cols-2 md:grid-cols-3 gap-2 mb-3">
            <KpiCard label="إجمالي ساعات الشهر" value={<Num kind="hours" value={selectedMonth.totalHours} tone="total" />} tone="blue" context="ساعات الخطة قبل استبعاد العطل" />
            <KpiCard label="أيام حد الدورة" value={<Num kind="int" value={selectedMonth.boundaryCount} />} tone="amber" context="تقاطع نهاية/بداية الدورة" />
            <KpiCard
              label="تغطية الشهر ضمن الخطة"
              value={<span className="num">{selectedMonth.days.length}/{fullDaysInSelectedMonth}</span>}
              tone={isPartialMonth ? 'red' : 'emerald'}
              context={isPartialMonth ? 'شهر جزئي — طرف نافذة الـ403 يوم' : 'شهر كامل داخل النافذة'}
            />
          </div>

          <div className="space-y-1 mb-3">
            <div className="micro">مقارنة الساعات عبر أشهر هذه الخطة (النمط القياسي 168–204، §5.2)</div>
            {monthGroups.map((g) => (
              <button
                key={g.key}
                onClick={() => setSelectedMonthKey(g.key)}
                className="w-full flex items-center gap-2 group"
              >
                <span className="w-24 shrink-0 text-[10px] text-slate-600 text-right truncate">
                  {MONTHS_AR[g.month - 1]} <span className="num text-slate-400">{g.year}</span>
                </span>
                <span className="flex-1 h-3 bg-slate-100 rounded overflow-hidden" dir="ltr">
                  <span
                    className={cn('h-full block rounded transition-all', g.key === selectedMonthKey ? 'bg-blue-600' : 'bg-slate-300 group-hover:bg-blue-300')}
                    style={{ width: `${(g.totalHours / maxHours) * 100}%` }}
                  />
                </span>
                <span className="w-10 num text-[10px] text-slate-500 text-left">{g.totalHours}</span>
              </button>
            ))}
          </div>

          <DataTable
            cols={dayCols}
            rows={selectedMonth.days}
            rowKey={(d) => d.index}
            rowTone={(d) => (d.boundary ? 'warn' : d.slot === 'OFF' ? 'muted' : undefined)}
            footer
            countLabel="يوم"
          />
          <div className="mt-1">
            <RowCount n={selectedMonth.days.length} label="يوم ضمن هذا الشهر" />
          </div>
        </Card>
      )}
    </Page>
  )
}
