import { useState } from 'react'
import { CalendarDays, AlertTriangle, CalendarRange } from 'lucide-react'
import { Page, Control, ControlSelect, EmptyState } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag } from '../../ui/Badge'
import { HOLIDAYS_2026, CLIENTS, type Holiday } from '../../data'
import { fmtDate, dayOfWeekAr, MONTHS_AR, daysInMonth, isoDay } from '../../lib/format'
import { cn } from '../../lib/utils'
import type { ScreenDef } from '../../nav/screens'

// ── Screen-local fake data (A-8) ─────────────────────────────────────────────

/** Expand each holiday's block into its individual calendar dates, for the month-overview tint. */
function expandDates(h: Holiday): string[] {
  const out: string[] = []
  const d = new Date(h.date + 'T00:00:00')
  for (let i = 0; i < h.days; i++) out.push(new Date(d.getTime() + i * 86400000).toISOString().slice(0, 10))
  return out
}

const HOLIDAY_BY_DATE = new Map<string, Holiday>()
for (const h of HOLIDAYS_2026) for (const date of expandDates(h)) HOLIDAY_BY_DATE.set(date, h)

const YEARS = [2025, 2026, 2027] as const

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [year, setYear] = useState<number>(2026)
  const [recognition, setRecognition] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {}
    for (const h of HOLIDAYS_2026) for (const c of CLIENTS) init[`${h.date}|${c.id}`] = h.recognisedBy.includes(c.id)
    return init
  })

  const holidays = year === 2026 ? HOLIDAYS_2026 : []

  function toggleRecognition(date: string, clientId: string) {
    setRecognition((prev) => ({ ...prev, [`${date}|${clientId}`]: !prev[`${date}|${clientId}`] }))
  }

  /** Header shortcut — check/uncheck a whole client column at once. */
  function toggleColumn(clientId: string) {
    setRecognition((prev) => {
      const checked = holidays.filter((h) => prev[`${h.date}|${clientId}`]).length
      const setTo = checked < holidays.length
      const next = { ...prev }
      for (const h of holidays) next[`${h.date}|${clientId}`] = setTo
      return next
    })
  }

  const totalDays = holidays.reduce((s, h) => s + h.days, 0)
  const blockCount = holidays.filter((h) => h.block).length
  const recognisedCells = holidays.reduce(
    (s, h) => s + CLIENTS.filter((c) => recognition[`${h.date}|${c.id}`]).length, 0,
  )
  const avgRecognition = holidays.length
    ? Math.round((recognisedCells / (holidays.length * CLIENTS.length)) * 100)
    : 0

  /** Live per-client recognition rate — recomputed from `recognition` state, so matrix edits move it. */
  const clientRates = CLIENTS.map((c) => {
    const recognised = holidays.filter((h) => recognition[`${h.date}|${c.id}`]).length
    const pct = holidays.length ? Math.round((recognised / holidays.length) * 100) : 0
    const diverges = c.recognisesHolidays === false && recognised > 0
    return { client: c, recognised, pct, diverges }
  })

  const listCols: Col<Holiday>[] = [
    { key: 'date', header: 'التاريخ', width: '96px', render: (h) => <span className="num font-bold">{fmtDate(h.date)}</span> },
    { key: 'dow', header: 'اليوم', width: '64px', render: (h) => dayOfWeekAr(h.date) },
    { key: 'name', header: 'الاسم', render: (h) => <span className="font-bold text-slate-800">{h.name}</span> },
    { key: 'block', header: 'البلوك', render: (h) => (h.block ? <Badge tone="purple">{h.block}</Badge> : <span className="text-slate-300">—</span>) },
    { key: 'days', header: 'الطول', numeric: true, render: (h) => <Num value={h.days} kind="int" suffix=" يوم" bold /> },
    {
      key: 'rec', header: 'الاعتراف', numeric: true, render: (h) => {
        const n = CLIENTS.filter((c) => recognition[`${h.date}|${c.id}`]).length
        return <span className="num"><Num value={n} kind="int" tone={n === CLIENTS.length ? 'good' : n === 0 ? 'bad' : 'auto'} bold />/<Num value={CLIENTS.length} kind="int" tone="muted" /></span>
      },
    },
  ]

  const matrixCols: Col<Holiday>[] = [
    {
      key: 'name', header: 'العطلة', sticky: true, width: '190px',
      render: (h) => (
        <div>
          <div className="font-bold text-slate-800">{h.name}{h.block && <Badge tone="purple" className="mr-1.5 align-middle">{h.block}</Badge>}</div>
          <div className="text-[10px] text-slate-400 num">{fmtDate(h.date)} · {h.days} يوم</div>
        </div>
      ),
    },
    ...CLIENTS.map((c): Col<Holiday> => ({
      key: c.id,
      header: (
        <button
          type="button"
          onClick={() => toggleColumn(c.id)}
          title={`${c.name} — الإعداد الافتراضي: ${c.recognisesHolidays ? 'يعترف' : 'لا يعترف'} — اضغط لتحديد/إلغاء العمود بالكامل`}
          className="flex flex-col items-center gap-0.5 hover:text-blue-600 cursor-pointer"
        >
          <span>{c.id}</span>
          <span className={cn('w-1 h-1 rounded-full', c.recognisesHolidays ? 'bg-emerald-400' : 'bg-slate-300')} />
        </button>
      ),
      sub: c.nameEn,
      align: 'center',
      render: (h) => (
        <input
          type="checkbox"
          checked={recognition[`${h.date}|${c.id}`] ?? false}
          onChange={() => toggleRecognition(h.date, c.id)}
          className="w-3.5 h-3.5 rounded border-slate-300 text-blue-600 focus:ring-1 focus:ring-blue-500 cursor-pointer"
          title={`${c.name} — ${recognition[`${h.date}|${c.id}`] ? 'معتمدة' : 'غير معتمدة'}`}
        />
      ),
    })),
  ]

  return (
    <Page
      screen={screen}
      icon={<CalendarDays className="w-4 h-4" />}
      scroll
      toolbar={
        <Control label="السنة">
          <ControlSelect value={year} onChange={(e) => setYear(+e.target.value)}>
            {YEARS.map((y) => <option key={y} value={y}>{y}</option>)}
          </ControlSelect>
        </Control>
      }
    >
      {holidays.length === 0 ? (
        <Card className="flex-1 flex">
          <EmptyState
            icon={<CalendarRange className="w-5 h-5" />}
            title={<span>لا توجد بيانات عطل رسمية لعام <Num value={year} kind="int" /></span>}
            hint={<span>التقويم محمَّل حاليًا لعام <span className="num">2026</span> فقط. اختر <span className="num">2026</span> من أعلى لعرض العطل والمصفوفة.</span>}
          />
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-4 gap-3 shrink-0">
            <KpiCard label="عدد العطل الرسمية" value={<Num value={holidays.length} kind="int" />} icon={<CalendarDays className="w-4 h-4" />} tone="blue" context={<span>سنة <Num value={year} kind="int" /></span>} />
            <KpiCard label="إجمالي أيام العطل" value={<Num value={totalDays} kind="int" />} icon={<CalendarRange className="w-4 h-4" />} tone="amber" context="عبر كل البلوكات" />
            <KpiCard label="عطل ضمن بلوك" value={<Num value={blockCount} kind="int" />} icon={<CalendarDays className="w-4 h-4" />} tone="purple" context="عيد الفطر وعيد الأضحى" />
            <KpiCard label="متوسط الاعتراف بين العملاء" value={<Num value={avgRecognition} kind="int" suffix="%" />} icon={<CalendarDays className="w-4 h-4" />} tone="emerald" context={<span>عبر <Num value={CLIENTS.length} kind="int" /> عملاء</span>} />
          </div>

          <Card title="نظرة عامة — التقويم السنوي" refId="BR-22" dense bodyClass="p-3">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
              {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => {
                const dim = daysInMonth(year, m)
                return (
                  <div key={m} className="border border-slate-200 rounded p-2 bg-slate-50/40">
                    <div className="text-[11px] font-bold text-slate-700 mb-1.5">{MONTHS_AR[m - 1]}</div>
                    {/* PRD §6.0(3): day axis stays LTR — day 1 leftmost — even on this RTL page. */}
                    <div dir="ltr" className="flex flex-wrap gap-[3px] justify-start">
                      {Array.from({ length: dim }, (_, i) => i + 1).map((d) => {
                        const date = isoDay(year, m, d)
                        const h = HOLIDAY_BY_DATE.get(date)
                        return (
                          <div
                            key={d}
                            title={h ? `${h.name} — ${fmtDate(date)}` : fmtDate(date)}
                            className={cn(
                              'w-5 h-5 flex items-center justify-center rounded text-[9px] num',
                              h ? 'bg-amber-300 text-amber-900 font-bold ring-1 ring-amber-500' : 'bg-white text-slate-400 border border-slate-100',
                            )}
                          >
                            {d}
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )
              })}
            </div>
          </Card>

          <Card title="قائمة العطل الرسمية" refId="FR-FRI-11" dense footer={<RowCount n={holidays.length} label="عطلة" />}>
            <DataTable cols={listCols} rows={holidays} rowKey={(h) => h.date} footer countLabel="عطلة" />
          </Card>

          <Card
            title="مصفوفة الاعتراف بالعطلة لكل عميل"
            refId="BR-22"
            dense
            footer={<span className="text-[11px] text-slate-500">عطلة مدفوعة لعميل واحد قد لا تكون مدفوعة لآخر — الصح هو ما يقرّه العقد التجاري، لا التقويم الوطني وحده. اضغط رمز العميل أعلى العمود لتحديد/إلغاء العمود كاملًا. <RowCount n={holidays.length} label="عطلة" className="mr-1" /></span>}
          >
            <DataTable cols={matrixCols} rows={holidays} rowKey={(h) => h.date} />
          </Card>

          <Card title="نسبة الاعتراف الفعلية حسب العميل" refId="BR-22" dense bodyClass="p-3">
            <div className="grid grid-cols-3 md:grid-cols-7 gap-2">
              {clientRates.map(({ client: c, recognised, pct, diverges }) => (
                <div key={c.id} className="border border-slate-200 rounded p-2 text-center bg-white">
                  <div className="text-[10px] font-bold text-slate-700 truncate">{c.id}</div>
                  <div className="text-[9px] text-slate-400 truncate mb-1">{c.nameEn}</div>
                  <Num value={pct} kind="int" suffix="%" bold className={cn('text-sm', pct === 100 ? 'text-emerald-600' : pct === 0 ? 'text-red-500' : 'text-slate-700')} />
                  <div className="text-[9px] text-slate-400 mt-0.5"><Num value={recognised} kind="int" />/<Num value={holidays.length} kind="int" tone="muted" /> عطلة</div>
                  {diverges && <Badge tone="amber" className="mt-1">استثناء عن الافتراضي</Badge>}
                </div>
              ))}
            </div>
          </Card>

          <Callout
            tone="amber"
            icon={<AlertTriangle className="w-3.5 h-3.5" />}
            title="قاعدة عدم الاحتساب المزدوج — الجمعة داخل بلوك عيد"
            right={<RefTag>BR-6a · FR-FRI-8</RefTag>}
          >
            حادثة الجولدن (أيار <span className="num">2026</span>): وقع يوم الجمعة <span className="num">29</span> داخل بلوك عيد الفطر، فصُرف <b>مرتين</b> — مرة ضمن بدل الأسبوع المقطوع
            (<Num value={48} kind="int" suffix=" ساعة" />) ومرة أخرى ضمن سلوت الوردية <Code>F5</Code> — بإجمالي <Num value={64} kind="int" suffix=" ساعة" bold className="text-amber-900" /> مُضاعَفة
            على <Num value={8} kind="int" suffix=" أشخاص" bold className="text-amber-900" /> (≈ <Num value={142.740} kind="money" bold className="text-amber-900" /> د.أ). الحل البنيوي: عندما تقع الجمعة داخل نطاق عطلة رسمية
            تُصرف عبر بدل العطلة فقط وتخرج من عدّاد أيام الأسبوع — فلا يمكن أن تُحتسب مرتين للموظف الشهري (BR-6a). هذا الضمان
            لا يغطي العمالة اليومية أو المقطوعة، حيث يبقى الضامن تفرّد السجل الواحد لكل صنف احتساب (PRD-INV-4).
          </Callout>
        </>
      )}
    </Page>
  )
}
