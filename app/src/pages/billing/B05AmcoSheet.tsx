import { useMemo, useState } from 'react'
import { Rows3, SlidersHorizontal, FileSignature, AlertTriangle, CheckCircle2, XCircle, Clock3 } from 'lucide-react'
import { Page } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag } from '../../ui/Badge'
import { Field, Input, Select } from '../../ui/Field'
import { CLIENTS, JOB_TITLES, HOUR_CLASSES } from '../../data/core'
import { employeesBySite } from '../../data/employees'
import { seeded } from '../../lib/utils'
import { dayOfWeekAr, isoDay } from '../../lib/format'
import type { ScreenDef } from '../../nav/screens'

const AMCO_CLIENT = CLIENTS.find((c) => c.id === 'CL-06')!
const STAFF = employeesBySite('AMCO')
const OT_MULT = HOUR_CLASSES.find((h) => h.label === 'إضافي عادي')!.mult
const HOLIDAY_MULT = HOUR_CLASSES.find((h) => h.label === 'إضافي على عطلة')!.mult

const minsOf = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m }
const hhmmOf = (mins: number) => `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`
const roundToUnit = (v: number, unit: number) => Math.round(v / unit) * unit

type RawRec = { jobNo: string; name: string; jobTitle: string; grade: string; saleRate: number; workedWeekdays: number; checkoutMin: number; fridaysWorked: number }

const RAW: RawRec[] = STAFF.map((e) => {
  const rnd = seeded(Number(e.jobNo) * 3 + 41)
  const jt = JOB_TITLES.find((j) => j.code === e.jobCode)!
  const bands = [18 * 60 + 30, 19 * 60, 19 * 60 + 30, 20 * 60, 20 * 60 + 30]
  return {
    jobNo: e.jobNo, name: e.name, jobTitle: jt.name, grade: jt.grade, saleRate: jt.saleRate,
    workedWeekdays: 20 + Math.floor(rnd() * 4), checkoutMin: bands[Math.floor(rnd() * bands.length)], fridaysWorked: 3 + Math.floor(rnd() * 2),
  }
})

/** 31 signed daily sheets (client-countersigned) that roll into this month's consolidation. */
const DAILY_SHEETS = Array.from({ length: 31 }, (_, i) => {
  const day = i + 1
  const date = isoDay(2026, 8, day)
  const dow = dayOfWeekAr(date)
  const isFriday = dow === 'جمعة'
  const rnd = seeded(day * 7 + 3)
  return {
    date, dow, isFriday,
    checkout: isFriday ? '—' : hhmmOf(18 * 60 + Math.floor(rnd() * 150)),
    signed: 26 + Math.floor(rnd() * 5),
    countersigned: day !== 17 && day !== 24,
  }
})

type Band = { at: string; otHours: number }
type SheetRow = { id: string; jobNo: string; name: string; jobTitle: string; rowType: 'أساسي' | 'إضافي' | 'إضافي على عطلة'; basis: string; hours: number; rate: number; amount: number }

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [standardDayHours, setStandardDayHours] = useState(10)
  const [regularHours, setRegularHours] = useState(8)
  const [bands, setBands] = useState<Band[]>([{ at: '19:00', otHours: 2 }, { at: '20:00', otHours: 3 }])
  const [partialUnit, setPartialUnit] = useState(0.1)
  const [holidayDays, setHolidayDays] = useState<string[]>(['جمعة'])

  const setBand = (i: number, patch: Partial<Band>) => setBands((bs) => bs.map((b, k) => (k === i ? { ...b, ...patch } : b)))
  const toggleHoliday = (d: string) => setHolidayDays((ds) => (ds.includes(d) ? ds.filter((x) => x !== d) : [...ds, d]))

  /** `weekday_as_holiday` is a contract parameter: the selected weekday names decide
   *  how many of the month's days are priced as «عطلة» and how many as a normal day. */
  const holidayDayCount = useMemo(() => DAILY_SHEETS.filter((d) => holidayDays.includes(d.dow)).length, [holidayDays])
  const normalDayCount = DAILY_SHEETS.length - holidayDayCount

  const rows: SheetRow[] = useMemo(() => {
    const sorted = [...bands].sort((a, b) => minsOf(a.at) - minsOf(b.at))
    const otFor = (checkoutMin: number) => sorted.reduce((ot, b) => (checkoutMin >= minsOf(b.at) ? b.otHours : ot), 0)
    const out: SheetRow[] = []
    for (const r of RAW) {
      const otPerDay = otFor(r.checkoutMin)
      // Attendance rate carried from the raw sheet, re-split across the days the
      // template now classifies as holiday vs. normal.
      const rate = (r.workedWeekdays + r.fridaysWorked) / DAILY_SHEETS.length
      const normalDaysWorked = Math.round(rate * normalDayCount)
      const holidayDaysWorked = Math.round(rate * holidayDayCount)
      const reg = roundToUnit(normalDaysWorked * regularHours, partialUnit)
      const ot = roundToUnit(normalDaysWorked * otPerDay, partialUnit)
      const hol = roundToUnit(holidayDaysWorked * standardDayHours, partialUnit)
      out.push({ id: `${r.jobNo}-R`, jobNo: r.jobNo, name: r.name, jobTitle: r.jobTitle, rowType: 'أساسي', basis: `${normalDaysWorked} يوم × ${regularHours} س`, hours: reg, rate: r.saleRate, amount: +(reg * r.saleRate).toFixed(3) })
      out.push({ id: `${r.jobNo}-O`, jobNo: r.jobNo, name: r.name, jobTitle: r.jobTitle, rowType: 'إضافي', basis: `خروج ${hhmmOf(r.checkoutMin)} ← ${otPerDay} س/يوم`, hours: ot, rate: +(r.saleRate * OT_MULT).toFixed(3), amount: +(ot * r.saleRate * OT_MULT).toFixed(3) })
      out.push({ id: `${r.jobNo}-H`, jobNo: r.jobNo, name: r.name, jobTitle: r.jobTitle, rowType: 'إضافي على عطلة', basis: `${holidayDaysWorked} يوم عطلة × ${standardDayHours} س`, hours: hol, rate: +(r.saleRate * HOLIDAY_MULT).toFixed(3), amount: +(hol * r.saleRate * HOLIDAY_MULT).toFixed(3) })
    }
    return out
  }, [bands, regularHours, standardDayHours, partialUnit, holidayDayCount, normalDayCount])

  const systemTotalHours = rows.reduce((s, r) => s + r.hours, 0)
  const totalAmount = rows.reduce((s, r) => s + r.amount, 0)
  const byType = (t: SheetRow['rowType']) => rows.filter((r) => r.rowType === t).reduce((s, r) => s + r.hours, 0)
  const exceptions = DAILY_SHEETS.filter((d) => !d.countersigned).length

  const cols: Col<SheetRow>[] = [
    { key: 'emp', header: 'الموظف', sticky: true, render: (r) => <div><div className="font-bold text-slate-800">{r.name}</div><Code className="text-[10px] text-slate-400">{r.jobNo} · {r.jobTitle}</Code></div> },
    { key: 'type', header: 'نوع السطر', render: (r) => <Badge tone={r.rowType === 'أساسي' ? 'slate' : r.rowType === 'إضافي' ? 'blue' : 'red'}>{r.rowType}</Badge> },
    { key: 'basis', header: 'أساس الاحتساب', render: (r) => <span className="text-[10px] text-slate-500">{r.basis}</span> },
    { key: 'hours', header: 'الساعات', numeric: true, render: (r) => <Num value={r.hours} kind="hours" />, total: (rs) => <Num value={rs.reduce((s, r) => s + r.hours, 0)} kind="hours" tone="total" /> },
    { key: 'rate', header: 'السعر', numeric: true, render: (r) => <Num value={r.rate} kind="money" tone="muted" /> },
    { key: 'amount', header: 'المبلغ', numeric: true, render: (r) => <Num value={r.amount} kind="money" bold />, total: (rs) => <Num value={rs.reduce((s, r) => s + r.amount, 0)} kind="money" tone="total" bold /> },
  ]

  const dailyCols: Col<(typeof DAILY_SHEETS)[number]>[] = [
    { key: 'date', header: 'التاريخ', render: (d) => <Code>{d.date}</Code> },
    { key: 'dow', header: 'اليوم', render: (d) => <Badge tone={d.isFriday ? 'red' : 'slate'}>{d.dow}</Badge> },
    { key: 'checkout', header: 'وقت الخروج الممثِّل', render: (d) => <Code className="text-slate-500">{d.checkout}</Code> },
    { key: 'signed', header: 'موقَّعة عن', numeric: true, render: (d) => <span><Num value={d.signed} kind="int" /> موظف</span> },
    { key: 'cs', header: 'توقيع مضاد من العميل', align: 'center', render: (d) => d.countersigned ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 inline" /> : <span className="inline-flex items-center gap-1 text-amber-700"><XCircle className="w-3.5 h-3.5" />بانتظار</span> },
  ]

  return (
    <Page screen={screen} icon={<Rows3 className="w-4 h-4" />}>
      <Callout className="shrink-0" tone="amber" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="AMCO — الاستثناء الوحيد المُعلَن لقاعدة «سجل واحد، سعران»" right={<RefTag>§5.7.1 · §5.7.3</RefTag>}>
        عند AMCO لا يأتي صنف الساعة من تصنيف اليوم كباقي العملاء، بل من هذا القالب الفوتري: الجمعة بالكامل «عطلة» بصرف النظر عن التصنيف الفعلي، والإضافي يتحدد بوقت الخروج لا بساعات المطلوب. <Code>classification_source = billing_rule_set</Code>.
      </Callout>

      <div className="shrink-0 grid grid-cols-5 gap-3">
        <KpiCard label="عدد الموظفين" value={<Num value={STAFF.length} kind="int" />} tone="blue" context="ثلاثة صفوف لكل موظف" />
        <KpiCard label="ساعات أساسي" value={<Num value={byType('أساسي')} kind="hours" />} tone="slate" context={<RowCount n={STAFF.length} label="صف أساسي" />} />
        <KpiCard label="ساعات إضافي" value={<Num value={byType('إضافي')} kind="hours" />} tone="orange" context={<RowCount n={STAFF.length} label="صف إضافي" />} />
        <KpiCard label="ساعات إضافي على عطلة" value={<Num value={byType('إضافي على عطلة')} kind="hours" />} tone="red" context={<RowCount n={STAFF.length} label="صف عطلة" />} />
        <KpiCard label="إجمالي مبلغ الكشف" value={<Num value={totalAmount} kind="money" />} tone="emerald" context={<RowCount n={rows.length} label="سطر" />} />
      </div>

      <Card className="shrink-0" title="معاملات قاعدة الإضافي بوقت الخروج" icon={<SlidersHorizontal className="w-3.5 h-3.5" />} refId="FR-BIL-6 · BR-15" dense bodyClass="p-3">
        <p className="text-[11px] text-slate-500 mb-2">القيم أدناه هي بنود العقد <Code>billing_ot = by_checkout_time</Code> — عدّلها لترى أثرها الفوري على الكشف أسفل الصفحة.</p>
        <div className="grid grid-cols-5 gap-2.5 items-end">
          <Field label="اليوم القياسي" hint="ساعة">
            <Input numeric type="number" step="0.5" value={standardDayHours} onChange={(e) => setStandardDayHours(Number(e.target.value))} />
          </Field>
          <Field label="الساعات الأساسية" hint="ساعة">
            <Input numeric type="number" step="0.5" value={regularHours} onChange={(e) => setRegularHours(Number(e.target.value))} />
          </Field>
          {bands.map((b, i) => (
            <Field key={i} label={`نطاق ${i + 1} — وقت الخروج`}>
              <div className="flex items-center gap-1">
                <Input numeric type="time" value={b.at} onChange={(e) => setBand(i, { at: e.target.value })} className="flex-1" />
                <Input numeric type="number" step="0.5" value={b.otHours} onChange={(e) => setBand(i, { otHours: Number(e.target.value) })} className="w-14" />
                <span className="text-[9px] text-slate-400">س</span>
              </div>
            </Field>
          ))}
          <Field label="وحدة الجزء العشري">
            <Select value={String(partialUnit)} onChange={(e) => setPartialUnit(Number(e.target.value))}>
              <option value="0.1">عُشر الساعة (0.1)</option>
              <option value="0.25">ربع الساعة (0.25)</option>
              <option value="0.5">نصف الساعة (0.5)</option>
            </Select>
          </Field>
        </div>
        <div className="flex items-center gap-2 mt-3 flex-wrap">
          <span className="text-[10px] text-slate-500 font-semibold">أيام تُحتسب «عطلة» بالكامل:</span>
          {['أحد', 'إثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة', 'سبت'].map((d) => (
            <button key={d} onClick={() => toggleHoliday(d)} className={`text-[10px] px-2 py-0.5 rounded-full border font-bold transition ${holidayDays.includes(d) ? 'bg-red-100 text-red-700 border-red-300' : 'bg-white text-slate-500 border-slate-300 hover:bg-slate-50'}`}>{d}</button>
          ))}
          <span className="text-[10px] text-slate-500">
            ← <Num value={holidayDayCount} kind="int" className="text-[10px]" /> يوماً من أصل{' '}
            <Num value={DAILY_SHEETS.length} kind="int" className="text-[10px]" /> في الشهر تُسعَّر «إضافي على عطلة»
          </span>
        </div>
      </Card>

      <div className="grid grid-cols-3 gap-3 min-h-0 flex-1">
        <Card title={`كشف الفوترة — ${AMCO_CLIENT.name}`} icon={<Rows3 className="w-3.5 h-3.5" />} refId="FR-BIL-6" dense className="col-span-2" footer={<RowCount n={rows.length} label="سطر" />}>
          <DataTable cols={cols} rows={rows} rowKey={(r) => r.id} footer countLabel="سطر" />
        </Card>

        <div className="space-y-3 min-w-0">
          <Card title="تجميع الكشوف اليومية" icon={<FileSignature className="w-3.5 h-3.5" />} refId="§5.7.3" dense footer={<RowCount n={DAILY_SHEETS.length} label="كشف يومي" />}>
            <DataTable cols={dailyCols} rows={DAILY_SHEETS} rowKey={(d) => d.date} dense />
          </Card>
          {exceptions > 0 && (
            <Callout tone="amber" icon={<Clock3 className="w-3.5 h-3.5" />} title="كشوف بانتظار التوقيع المضاد">
              <Num value={exceptions} kind="int" tone="bad" bold /> كشف يومي لم يوقّعه ممثل العميل بعد — لا يُدرج ضمن التجميع الشهري النهائي حتى يكتمل التوقيع.
            </Callout>
          )}
          <Callout tone="slate" title="العيب الورقي المعروف — 0.6 ساعة" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
            الإجمالي الموقَّع تاريخياً كان يُقرأ من صيغة <Code>hh:mm</Code> كعدد عشري (مثال: <Code>6.3</Code> فُهمت 6.3 ساعة بدل 15:30) — فرق قدره <Num value={0.6} dp={1} className="text-[11px]" /> ساعة عن المجموع الصحيح. النظام يحسب من الوقت الفعلي مباشرة (<Num value={systemTotalHours} kind="hours" bold className="text-[11px]" /> ساعة هنا) فلا يرث الخطأ.
          </Callout>
        </div>
      </div>
    </Page>
  )
}
