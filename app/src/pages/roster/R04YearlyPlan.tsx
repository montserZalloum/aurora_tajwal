import { TESTIDS } from '../../testids'
import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, CalendarRange, Info, Layers, RotateCcw } from 'lucide-react'
import { Page, Control, ControlSelect, EmptyState } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { fmtDate, MONTHS_AR } from '../../lib/format'
import { currentPeriod } from '../../lib/business-date'
import { MonthPicker } from '../../ui/MonthPicker'
import { cn } from '../../lib/utils'
import { usePatterns, usePatternDays, useSlicePattern, DAY_KIND_AR } from '../../api/rostering'
import type { DayKind, PatternDayRow, PatternRow } from '../../api/rostering'
import type { ScreenDef } from '../../nav/screens'
import { OPTION_PAGE } from '../../api/query-plumbing'

/** R-4 — الخطة السنوية. Wired to `GET /patterns` + `GET /patterns/{id}/days` +
 *  `POST /patterns/{id}/slices` (phase-2 spec §4/§5). PRD §5.2.1/§5.2.3, FR-ROS-3a/3b.
 *
 *  Any site's yearly plan belongs here — the first one in the corpus is Phosphate's, but
 *  nothing on this screen may name a client or assume its dates (FR-ROS-3a: «one instance
 *  of the parameter space, not a special case»).
 *
 *  BR-14 makes `GET /patterns` need a `period` (`yyyy-MM`) on every call — a bare code is
 *  not a key — so the toolbar's «شهر ضمن الخطة» month picker drives the period the plan
 *  picker asks for. The server lists every pattern whose range overlaps that month, and
 *  `usePatterns` is asked for `period_kind: 'yearly_plan'` so a monthly slice of the same
 *  month is never offered as a plan.
 *
 *  Every day drawn in the strip below is `GET /patterns/{id}/days` — no `from`/`to` bound
 *  is sent, so the server answers with the whole pattern, half-open exclusivity included.
 */

// ── vocabulary ────────────────────────────────────────────────────────────────

const arSub = (main: string, sub: string) => (
  <>{main}<span className="block text-[9px] text-slate-400 font-normal">{sub}</span></>
)

/** The plan strip's day axis: 31 equal columns that stretch to the card's width. */
const DAY_GRID = 'flex-1 grid grid-cols-[repeat(31,minmax(0,1fr))] gap-[2px]'

const DAY_KIND_TONE: Record<DayKind, 'amber' | 'slate' | 'purple'> = {
  work: 'amber', rest: 'slate', public_holiday: 'purple',
}

/** §5.2.1's worked handover table — grounds why the 6-hour day is a property of the
 *  handover moment inside a shift window, not of the pattern (FR-ROS-3a). Static reference. */
type HandoverExample = {
  shift: string; window: string; time: string
  position: 'داخل النافذة' | 'على حافة النافذة'; result: string; kind: 'split' | 'whole'
}
const HANDOVER_EXAMPLES: HandoverExample[] = [
  { shift: 'صباحي', window: '06:00–18:00', time: '12:00', position: 'داخل النافذة', result: '6 + 6 — انقسام مناصفة بين الوردية الخارجة والداخلة', kind: 'split' },
  { shift: 'مسائي', window: '18:00–06:00', time: '18:00', position: 'على حافة النافذة', result: 'نقل كامل لليوم — بدون انقسام على الإطلاق', kind: 'whole' },
  { shift: 'صباحي — تسليم مبكر', window: '06:00–18:00', time: '10:00', position: 'داخل النافذة', result: '4 + 8 — انقسام بحسب موضع لحظة التسليم', kind: 'split' },
]
const handoverCols: Col<HandoverExample>[] = [
  { key: 'shift', header: 'الوردية الداخلة', render: (h) => h.shift },
  { key: 'window', header: 'نافذة الوردية', numeric: true, render: (h) => <Code>{h.window}</Code> },
  { key: 'time', header: 'لحظة التسليم', numeric: true, render: (h) => <Code>{h.time}</Code> },
  { key: 'position', header: 'موضعها من النافذة', render: (h) => <Badge tone={h.kind === 'split' ? 'amber' : 'emerald'} dot>{h.position}</Badge> },
  { key: 'result', header: 'الناتج', render: (h) => <span className={cn('font-bold', h.kind === 'split' ? 'text-amber-700' : 'text-emerald-700')}>{h.result}</span> },
]

// ── month grouping over the server's own days ───────────────────────────────

type MonthGroup = {
  key: string; year: number; month: number
  days: PatternDayRow[]; totalHours: number; boundaryCount: number
}

function monthGroupsOf(days: readonly PatternDayRow[]): MonthGroup[] {
  const map = new Map<string, PatternDayRow[]>()
  for (const d of days) {
    const key = d.date.slice(0, 7)
    const arr = map.get(key)
    if (arr) arr.push(d)
    else map.set(key, [d])
  }
  return Array.from(map.entries())
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, ds]) => ({
      key,
      year: Number(key.slice(0, 4)),
      month: Number(key.slice(5, 7)),
      days: ds,
      totalHours: ds.reduce((s, d) => s + d.seconds, 0) / 3600,
      boundaryCount: ds.filter((d) => d.boundary_split).length,
    }))
}

const PATTERN_COLS: Col<PatternRow>[] = [
  {
    key: 'name', header: 'النمط', sticky: true,
    render: (p) => (
      <span className="flex flex-col">
        <span className="font-bold">{p.name_ar}</span>
        <Code className="text-[9px] text-slate-400">{p.code}</Code>
      </span>
    ),
  },
  {
    key: 'range', header: 'مدى الخطة',
    render: (p) => (
      <span className="flex items-center gap-1">
        <Code>{fmtDate(p.period_start)}</Code><span className="text-slate-300">→</span><Code>{fmtDate(p.period_end)}</Code>
      </span>
    ),
  },
  {
    key: 'hours', header: arSub('الساعات', 'ضمن الفترة المطلوبة'), numeric: true,
    render: (p) => <Num kind="hours" value={p.period_seconds / 3600} />,
  },
  { key: 'work', header: 'أيام عمل', numeric: true, render: (p) => <Num kind="int" value={p.work_days} /> },
  { key: 'rest', header: 'أيام راحة', numeric: true, render: (p) => <Num kind="int" value={p.rest_days} /> },
  { key: 'boundary', header: 'أيام حد الدورة', numeric: true, render: (p) => <Num kind="int" value={p.boundary_split_days} /> },
  {
    key: 'origin', header: 'المصدر',
    render: (p) => <Badge tone={p.authored ? 'slate' : 'blue'}>{p.authored ? 'مؤلَّف يدوياً' : 'مولَّد'}</Badge>,
  },
]

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [period, setPeriod] = useState(() => currentPeriod())

  const [patternId, setPatternId] = useState<string | undefined>(undefined)
  const [selectedMonthKey, setSelectedMonthKey] = useState('')

  // The yearly-plan picker is bounded to the option window; the plan itself remains
  // unpaged, and its day axis is fetched separately as one bounded pattern.
  const patternsQuery = usePatterns({ period, period_kind: 'yearly_plan', ...OPTION_PAGE })
  const plans = patternsQuery.data?.rows ?? []

  // A yearly plan is picked, never typed — the first one the server offers for this
  // period is loaded automatically so the strip below is never blank on a fresh visit.
  useEffect(() => {
    if (!patternId && plans.length > 0) setPatternId(plans[0]!.id)
  }, [patternId, plans])

  const selectedPattern = plans.find((p) => p.id === patternId)

  // No `from`/`to` bound: the server's own half-open `[from, to)` on this route is exact
  // to the day (`to` excludes its own bound), and the plan's whole day set is what the
  // strip below needs — asking for a bound here is the one way to lose the plan's last day.
  const daysQuery = usePatternDays(patternId)
  const planDays = daysQuery.data?.rows ?? []

  const monthGroups = useMemo(() => monthGroupsOf(planDays), [planDays])

  useEffect(() => {
    if (!monthGroups.some((g) => g.key === selectedMonthKey)) {
      setSelectedMonthKey(monthGroups[0]?.key ?? '')
    }
  }, [monthGroups, selectedMonthKey])

  const selectedMonth = monthGroups.find((g) => g.key === selectedMonthKey) ?? monthGroups[0]
  const maxHours = Math.max(1, ...monthGroups.map((g) => g.totalHours))

  const workDays = planDays.filter((d) => d.day_kind === 'work').length
  const restDays = planDays.filter((d) => d.day_kind === 'rest').length
  const phDays = planDays.filter((d) => d.day_kind === 'public_holiday').length
  const boundaryDays = planDays.filter((d) => d.boundary_split).length
  const totalPlanHours = planDays.reduce((s, d) => s + d.seconds, 0) / 3600

  const slicePattern = useSlicePattern()
  function handleGenerateSlices() {
    if (!patternId || !selectedMonthKey) return
    slicePattern.mutate({ id: patternId, body: { months: [selectedMonthKey] } })
  }

  function handleReset() {
    setPeriod(currentPeriod())
    setPatternId(undefined)
  }

  const dayCols: Col<PatternDayRow>[] = [
    { key: 'date', header: 'التاريخ', render: (d) => <Code>{fmtDate(d.date)}</Code> },
    {
      key: 'kind', header: 'نوع اليوم',
      render: (d) => <Badge tone={DAY_KIND_TONE[d.day_kind]}>{DAY_KIND_AR[d.day_kind]}</Badge>,
    },
    {
      key: 'hours', header: 'الساعات', numeric: true,
      render: (d) => <Num kind="hours" value={d.seconds / 3600} tone={d.seconds === 0 ? 'muted' : 'auto'} />,
      total: (rows) => <Num kind="hours" value={rows.reduce((s, r) => s + r.seconds, 0) / 3600} tone="total" bold />,
    },
    {
      key: 'boundary', header: 'حد الدورة',
      render: (d) => d.boundary_split
        ? <Badge tone="red" dot>ينقسم على حد الدورة</Badge>
        : <span className="text-slate-300">—</span>,
    },
  ]

  return (
    <Page
      screen={screen}
      icon={<CalendarRange className="w-4 h-4" />}
      actions={
        <>
          <Button
            variant="primary" icon={<Layers className="w-3.5 h-3.5" />}
            disabled={!patternId || !selectedMonthKey || slicePattern.isPending}
            onClick={handleGenerateSlices}
          >
            توليد الشرائح الشهرية
          </Button>
          <Button variant="ghost" icon={<RotateCcw className="w-3.5 h-3.5" />} onClick={handleReset}>إعادة الضبط</Button>
        </>
      }
      toolbar={
        <>
          <Control label="النمط">
            <ControlSelect
              data-testid={TESTIDS.r4.pattern}
              value={patternId ?? ''}
              onChange={(e) => setPatternId(e.target.value || undefined)}
            >
              <option value="" disabled>اختر نمطاً</option>
              {plans.map((p) => <option key={p.id} value={p.id}>{p.name_ar}</option>)}
            </ControlSelect>
          </Control>
          <Control label="شهر ضمن الخطة">
            <MonthPicker data-testid={TESTIDS.r4.month} value={period} onChange={(p) => { setPeriod(p); setPatternId(undefined) }} />
          </Control>
          {(patternsQuery.isFetching || daysQuery.isFetching) && (
            <span className="text-[10px] text-slate-400 mr-auto">جارٍ التحميل…</span>
          )}
        </>
      }
    >
      {patternsQuery.isError && (
        <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر تحميل قائمة الأنماط" className="shrink-0">
          {patternsQuery.error.messageAr || patternsQuery.error.messageEn}
        </Callout>
      )}

      {slicePattern.isError && (
        <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر توليد الشرائح الشهرية" className="shrink-0">
          {slicePattern.error.messageAr || slicePattern.error.messageEn}
        </Callout>
      )}

      <div className="shrink-0 grid grid-cols-2 md:grid-cols-4 gap-3">
        <KpiCard
          label="طول الخطة" value={<Num kind="int" value={planDays.length} suffix=" يوم" />} tone="blue"
          context={selectedPattern ? <span>من <Code>{fmtDate(selectedPattern.period_start)}</Code></span> : undefined}
          icon={<CalendarRange className="w-4 h-4" />}
        />
        <KpiCard label="عدد أشهر الخطة" value={<Num kind="int" value={monthGroups.length} />} tone="slate" context="بما فيها الأشهر الجزئية على الطرفين" />
        <KpiCard label="إجمالي ساعات الخطة" value={<Num kind="hours" value={totalPlanHours} tone="total" />} tone="cyan" context={<span>عبر <Num kind="int" value={planDays.length} /> يوماً متتالياً</span>} />
        <KpiCard label="أيام حد الدورة" value={<Num kind="int" value={boundaryDays} />} tone="amber" context="نصف يوم عند الانتقال" />
      </div>

      <div className="shrink-0 grid grid-cols-2 md:grid-cols-4 gap-3">
        <KpiCard label="أيام عمل" value={<Num kind="int" value={workDays} />} tone="amber" />
        <KpiCard label="أيام راحة" value={<Num kind="int" value={restDays} />} tone="slate" />
        <KpiCard label="أيام عطل رسمية" value={<Num kind="int" value={phDays} />} tone="purple" />
        <KpiCard label="أنماط سنوية متاحة لهذه الفترة" value={<Num kind="int" value={plans.length} />} tone="blue" />
      </div>

      <Callout className="shrink-0" tone="blue" icon={<Info className="w-3.5 h-3.5" />} title="المطلوب لا يُخزَّن أبداً" right={<RefTag>FR-ROS-3b · §5.2.3</RefTag>}>
        الشريحة أدناه ساعات <b>الخطة</b> (roster hours) فقط. المطلوب الفعلي لكل موظف/شهر يُشتق منها عبر
        عبور مقاطع الإسناد ثم استبعاد أيام الراحة والعطل الرسمية — ويُعاد اشتقاقه في كل تشغيل رواتب، لا يُقرأ من عمود مخزَّن. ساعات النمط
        الواحد تتغيّر من شهر إلى آخر (انظر مقارنة الأشهر أدناه)، فأي رقم ثابت مخزَّن يصبح خاطئاً عند أول تغيير في الروستر.
      </Callout>

      <Card className="shrink-0" title="الخطط السنوية المتاحة (اضغط صفاً لتحميل خطته)" icon={<CalendarRange className="w-3.5 h-3.5" />} refId="R-3 · FR-ROS-9">
        {plans.length === 0 ? (
          <EmptyState
            title="لا توجد خطة سنوية تغطي هذا الشهر"
            hint={patternsQuery.isPending ? 'جارٍ التحميل…' : 'اختر شهراً آخر من الشريط أعلاه.'}
          />
        ) : (
          <DataTable
            cols={PATTERN_COLS}
            rows={plans}
            rowKey={(p) => p.id}
            onRowClick={(p) => setPatternId(p.id)}
            selectedKey={patternId}
            footer
            countLabel="نمط"
          />
        )}
      </Card>

      <Card className="shrink-0" title="كيف يتولّد يوم الحد — من موضع لحظة التسليم داخل النافذة" icon={<Info className="w-3.5 h-3.5" />} refId="FR-ROS-3a · §5.2.1">
        <DataTable cols={handoverCols} rows={HANDOVER_EXAMPLES} rowKey={(h) => h.shift} />
        <p className="text-[10px] text-slate-500 mt-2 leading-relaxed">
          يوم الست ساعات خاصية <b>موضع لحظة التسليم داخل نافذة الوردية الداخلة</b>، وليس خاصية للنمط نفسه — هذا بالضبط ما يجعل تغيير
          لحظة التسليم في موقع ما إعداداً (config change) لا عملية ترحيل بيانات (data migration).
        </p>
      </Card>

      {daysQuery.isError && (
        <Callout className="shrink-0" tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر تحميل أيام الخطة">
          {daysQuery.error.messageAr || daysQuery.error.messageEn}
        </Callout>
      )}

      <Card className="shrink-0"
        title={<span>الخطة الكاملة — عرض شهري مصغّر (اضغط شهراً لعرض شريحته) · اليوم <span className="num font-bold">1</span> إلى اليسار</span>}
        icon={<CalendarRange className="w-3.5 h-3.5" />}
        refId="FR-ROS-3a"
        bodyClass="p-2"
      >
        {monthGroups.length === 0 ? (
          <EmptyState
            title="لا توجد أيام محمَّلة"
            hint={patternId ? (daysQuery.isPending ? 'جارٍ التحميل…' : 'لا توجد أيام لهذا النمط.') : 'اختر نمطاً من القائمة أعلاه.'}
          />
        ) : (
          <div className="overflow-x-auto pb-1">
            <div className="min-w-[760px]">
              <div className="flex items-center gap-1 mb-1">
                <div className="w-28 shrink-0" />
                <div dir="ltr" className={DAY_GRID}>
                  {Array.from({ length: 31 }, (_, i) => (
                    <div key={i} className="text-center text-[8px] text-slate-400 num">{i + 1}</div>
                  ))}
                </div>
              </div>
              <div className="space-y-[3px]">
                {monthGroups.map((g) => {
                  const isSelected = g.key === selectedMonthKey
                  return (
                    <button
                      key={g.key}
                      data-testid={TESTIDS.r4.planMonth(g.key)}
                      onClick={() => setSelectedMonthKey(g.key)}
                      className={cn(
                        'w-full flex items-center gap-1 rounded px-0.5 py-0.5 transition text-right',
                        isSelected ? 'bg-blue-50 ring-1 ring-blue-300' : 'hover:bg-slate-50',
                      )}
                    >
                      <div className="w-28 shrink-0 flex items-center justify-end gap-1">
                        <span className="text-[10px] font-bold text-slate-700">{MONTHS_AR[g.month - 1]}</span>
                        <span className="num text-[9px] text-slate-400">{g.year}</span>
                      </div>
                      <div dir="ltr" className={DAY_GRID}>
                        {Array.from({ length: 31 }, (_, i) => {
                          const day = g.days.find((d) => Number(d.date.slice(8, 10)) === i + 1)
                          if (!day) return <div key={i} className="h-5" />
                          const hours = day.seconds / 3600
                          const half = day.boundary_split
                          const bg = day.day_kind === 'rest' ? 'bg-slate-100 border border-slate-200'
                            : day.day_kind === 'public_holiday' ? 'bg-purple-300'
                            : 'bg-amber-300'
                          // Every day keeps its own column so the axis above stays aligned;
                          // a boundary day is drawn as half of its column, not a narrower slot.
                          return (
                            <div key={i} className="flex justify-center">
                              <div
                                title={`${fmtDate(day.date)} — ${DAY_KIND_AR[day.day_kind]} — ${hours} ساعة${half ? ' — نصف يوم عند حد الدورة' : ''}`}
                                className={cn(
                                  'rounded-[2px] flex items-center justify-center text-[8px] font-bold text-slate-700',
                                  half ? 'w-1/2 h-5' : 'w-full h-5',
                                  bg,
                                )}
                              >
                                {day.seconds > 0 ? hours : ''}
                              </div>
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
        )}
        <div className="flex flex-wrap items-center gap-3 mt-2 pt-2 border-t border-slate-100 text-[10px] text-slate-500">
          <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-[2px] bg-amber-300 inline-block" /> يوم عمل</span>
          <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-[2px] bg-slate-100 border border-slate-300 inline-block" /> يوم راحة</span>
          <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-[2px] bg-purple-300 inline-block" /> عطلة رسمية</span>
          <span className="flex items-center gap-1">
            <span className="w-1.5 h-3 rounded-[2px] bg-amber-300 inline-block" />
            نصف يوم عند حد الدورة (خانة أضيق من الخانة الكاملة)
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
            <KpiCard label="إجمالي ساعات الشهر" value={<Num kind="hours" value={selectedMonth.totalHours} tone="total" />} tone="blue" context="من أيام هذا الشهر ضمن الخطة" />
            <KpiCard label="أيام حد الدورة" value={<Num kind="int" value={selectedMonth.boundaryCount} />} tone="amber" context="تقاطع نهاية/بداية الدورة" />
            <KpiCard label="عدد أيام الشهر ضمن الخطة" value={<Num kind="int" value={selectedMonth.days.length} />} tone="slate" />
          </div>

          <div className="space-y-1 mb-3">
            <div className="micro">مقارنة الساعات عبر أشهر هذه الخطة</div>
            {monthGroups.map((g) => (
              <button
                key={g.key}
                onClick={() => setSelectedMonthKey(g.key)}
                className="w-full flex items-center gap-2 group"
              >
                <span className="w-24 shrink-0 text-[10px] text-slate-600 text-right truncate">
                  <span>{MONTHS_AR[g.month - 1]}</span> <span className="num text-slate-400">{g.year}</span>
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
            rowKey={(d) => d.date}
            rowTone={(d) => (d.boundary_split ? 'warn' : d.day_kind === 'rest' ? 'muted' : undefined)}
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
