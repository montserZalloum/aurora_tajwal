import { useState } from 'react'
import {
  Repeat, Building2, Users, User, CalendarClock, RefreshCw, AlertTriangle,
  CheckCircle2, ArrowRight, Lock, ShieldAlert, ListChecks,
} from 'lucide-react'
import { Page } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, type Col, RowCount } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Field, Select, Textarea, Checkbox, Toggle } from '../../ui/Field'
import { Segmented } from '../../ui/Tabs'
import { fmtDate, daysInMonth, isoDay } from '../../lib/format'
import { seeded } from '../../lib/utils'
import {
  SITES, PATTERNS, CYCLES, ASSIGNMENTS, HOLIDAYS_2026,
  employeesBySite, employeesByDept, type Employee, type Cycle,
} from '../../data'
import type { ScreenDef } from '../../nav/screens'

/** Arabic secondary header line. `DataTable`'s own `sub` slot is `num` + `tracking-wider`,
 *  which is Latin-only per PRD §6.0(4) — Arabic sub-labels go through this instead. */
const arSub = (main: string, sub: string) => (
  <>{main}<span className="block text-[9px] text-slate-400 font-normal">{sub}</span></>
)

/** "اليوم" الثابت لهذا العرض التجريبي — يطابق الفترة الحالية للنظام (آب 2026). */
const TODAY = '2026-08-26'
/** آخر يوم مُقفَل/معتمد قبل اليوم — حدّ نافذة إعادة الفتح. */
const YESTERDAY = '2026-08-25'

const shiftISO = (iso: string, delta: number) =>
  new Date(new Date(iso + 'T00:00:00').getTime() + delta * 86400000).toISOString().slice(0, 10)

type ScopeType = 'site' | 'dept' | 'person'
type TransitionRule = Cycle['transitionRule']

const RULES: TransitionRule[] = ['تقسيم 6/6', 'ساعات كاملة لليوم الداخل', 'ساعات كاملة لليوم الخارج']

const FLIP_REASONS = [
  'إعادة توزيع نوبات حسب طلب العميل',
  'دمج قسمين تشغيليين في نمط واحد',
  'استبدال نمط بسبب تعديل بند بالعقد',
  'تصحيح إسناد أولي غير صحيح',
  'بدء موسم تشغيل جديد — حشد الشت داون',
  'أخرى — وفق التفصيل أدناه',
] as const

/** ساعات يوم العمل الاسمية لكل دورة — مشتقة من نوع الشفت المرتبط بموقعها. */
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

function patternOf(code: string) { return PATTERNS.find((p) => p.code === code) ?? PATTERNS[0] }
function cycleOf(patternCode: string) {
  const pat = patternOf(patternCode)
  return CYCLES.find((c) => c.code === pat.cycleCode) ?? CYCLES[0]
}
function dayHoursOf(patternCode: string) { return CYCLE_DAY_HOURS[cycleOf(patternCode).code] ?? 8 }

/** يمشي على أيام النمط بين تاريخين (ضمناً) ويستثني أيام العطل الرسمية من المطلوب — §5.2.3 / PRD-INV-22. */
function walkPattern(patternCode: string, fromISO: string, toISO: string) {
  const pat = patternOf(patternCode)
  const cycle = cycleOf(patternCode)
  const dayHours = CYCLE_DAY_HOURS[cycle.code] ?? 8
  const anchor = new Date(pat.from + 'T00:00:00').getTime()
  const from = new Date(fromISO + 'T00:00:00').getTime()
  const to = new Date(toISO + 'T00:00:00').getTime()
  let hours = 0, workDays = 0, phDays = 0
  const dates: string[] = []
  for (let t = from; t <= to; t += 86400000) {
    const iso = new Date(t).toISOString().slice(0, 10)
    const idx = Math.round((t - anchor) / 86400000)
    const slot = cycle.sequence[((idx % cycle.sequence.length) + cycle.sequence.length) % cycle.sequence.length]
    if (slot === 'OFF') continue
    if (PH_DATES.has(iso)) { phDays++; continue }
    hours += dayHours; workDays++; dates.push(iso)
  }
  return { hours, workDays, phDays, dates }
}

function currentPatternFor(e: Employee): string {
  const asg = ASSIGNMENTS.find((a) => a.jobNo === e.jobNo && a.to === null)
  if (asg) return asg.patternCode
  const deptPat = PATTERNS.find((p) => p.siteId === e.siteId && p.department === e.department)
  if (deptPat) return deptPat.code
  return (PATTERNS.find((p) => p.siteId === e.siteId) ?? PATTERNS[0]).code
}

function transitionHours(rule: TransitionRule, oldCode: string, newCode: string) {
  if (rule === 'تقسيم 6/6') return 6
  if (rule === 'ساعات كاملة لليوم الداخل') return dayHoursOf(newCode)
  return dayHoursOf(oldCode)
}

type PreviewRow = {
  e: Employee
  oldCode: string
  before: number
  after: number
  delta: number
  impact: number
  reopenDates: string[]
}

type ReopenRow = { key: string; jobNo: string; name: string; date: string; station: string }

const APPROVAL_STATIONS = ['مهندس القسم', 'مشرف الموقع', 'محاسب الرواتب']

const TODAY_Y = Number(TODAY.slice(0, 4))
const TODAY_M = Number(TODAY.slice(5, 7))
const TODAY_MONTH_START = isoDay(TODAY_Y, TODAY_M, 1)
const TODAY_MONTH_END = isoDay(TODAY_Y, TODAY_M, daysInMonth(TODAY_Y, TODAY_M))

/** النمط الافتراضي للقلب: أول نمط لا يجلس عليه النطاق أصلاً ويُنتج فرقاً حقيقياً في المطلوب —
 *  حتى لا تفتح الشاشة على قلب بلا أثر. المستخدم حر باختيار غيره (بما فيه قلب صباحي↔ليلي بفرق صفر). */
function defaultNewPattern(siteId: string, pool: Employee[]) {
  const pats = PATTERNS.filter((p) => p.siteId === siteId)
  const current = new Set(pool.map(currentPatternFor))
  const candidates = pats.filter((p) => !current.has(p.code))
  const baseline = pool.length ? walkPattern(currentPatternFor(pool[0]), TODAY_MONTH_START, TODAY_MONTH_END).hours : -1
  const meaningful = candidates.find((p) => walkPattern(p.code, TODAY_MONTH_START, TODAY_MONTH_END).hours !== baseline)
  return (meaningful ?? candidates[0] ?? pats[1] ?? pats[0])?.code ?? ''
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [step, setStep] = useState<'setup' | 'preview' | 'done'>('setup')
  const [siteId, setSiteId] = useState('JPMC')
  const site = SITES.find((s) => s.id === siteId)!

  const [scopeType, setScopeType] = useState<ScopeType>('dept')
  const [dept, setDept] = useState(site.departments[0])
  const scopedPool = employeesByDept(siteId, dept)
  const [jobNo, setJobNo] = useState(scopedPool[0]?.jobNo ?? employeesBySite(siteId)[0]?.jobNo ?? '')

  const [effectiveDate, setEffectiveDate] = useState(TODAY)
  const sitePatterns = PATTERNS.filter((p) => p.siteId === siteId)
  const [newPatternCode, setNewPatternCode] = useState(() => defaultNewPattern('JPMC', employeesByDept('JPMC', SITES.find((s) => s.id === 'JPMC')!.departments[0])))
  const [rule, setRule] = useState<TransitionRule>(() => cycleOf(defaultNewPattern('JPMC', employeesByDept('JPMC', SITES.find((s) => s.id === 'JPMC')!.departments[0])) || PATTERNS[0].code).transitionRule)
  const [reasonCat, setReasonCat] = useState<string>(FLIP_REASONS[0])
  const [reasonDetail, setReasonDetail] = useState('')
  const [allowance, setAllowance] = useState(false)
  const [ackReopen, setAckReopen] = useState(false)
  const [flipId, setFlipId] = useState('')

  function onSiteChange(id: string) {
    setSiteId(id); const s = SITES.find((x) => x.id === id)!
    setDept(s.departments[0])
    const pool = employeesByDept(id, s.departments[0])
    const nc = defaultNewPattern(id, pool)
    setNewPatternCode(nc); if (nc) setRule(cycleOf(nc).transitionRule)
    setJobNo(pool[0]?.jobNo ?? employeesBySite(id)[0]?.jobNo ?? '')
  }
  function onPatternChange(code: string) { setNewPatternCode(code); setRule(cycleOf(code).transitionRule) }

  const affected: Employee[] =
    scopeType === 'site' ? employeesBySite(siteId)
    : scopeType === 'dept' ? employeesByDept(siteId, dept)
    : (employeesBySite(siteId).find((e) => e.jobNo === jobNo) ? [employeesBySite(siteId).find((e) => e.jobNo === jobNo)!] : [])

  // الشهر المتأثر يُشتق من تاريخ السريان نفسه — المطلوب يُعاد احتسابه لكل (شخص، عقد، شهر) متأثر (§5.2.2).
  const effYear = Number(effectiveDate.slice(0, 4))
  const effMonth = Number(effectiveDate.slice(5, 7))
  const monthStart = isoDay(effYear, effMonth, 1)
  const monthEnd = isoDay(effYear, effMonth, daysInMonth(effYear, effMonth))
  const dayBeforeEffective = shiftISO(effectiveDate, -1)
  const retroactive = effectiveDate < TODAY
  /** الأيام المعتمدة سابقاً داخل الشهر نفسه: من أول الشهر حتى آخر يوم مُقفَل قبل اليوم. */
  const reopenTo = monthStart <= YESTERDAY ? (monthEnd < YESTERDAY ? monthEnd : YESTERDAY) : null

  const rows: PreviewRow[] = affected.map((e) => {
    const oldCode = currentPatternFor(e)
    // المطلوب للشهر كاملاً: قبل القلب كله بالنمط القديم، وبعده = القديم حتى ليلة السريان + الجديد من السريان.
    const before = walkPattern(oldCode, monthStart, monthEnd).hours
    const carried = dayBeforeEffective >= monthStart ? walkPattern(oldCode, monthStart, dayBeforeEffective).hours : 0
    const after = +(carried + walkPattern(newPatternCode, effectiveDate, monthEnd).hours).toFixed(1)
    const delta = +(after - before).toFixed(1)
    const impact = +(delta * e.hourlyRate).toFixed(3)
    const reopenDates = reopenTo ? walkPattern(oldCode, monthStart, reopenTo).dates : []
    return { e, oldCode, before, after, delta, impact, reopenDates }
  })

  const reopenRows: ReopenRow[] = rows.flatMap((r) =>
    r.reopenDates.map((date, i) => ({
      key: `${r.e.jobNo}-${date}`,
      jobNo: r.e.jobNo,
      name: r.e.name,
      date,
      station: APPROVAL_STATIONS[Math.floor(seeded(Number(r.e.jobNo) + i)() * APPROVAL_STATIONS.length)],
    })),
  )

  const totalDelta = +rows.reduce((s, r) => s + r.delta, 0).toFixed(1)
  const totalImpact = +rows.reduce((s, r) => s + r.impact, 0).toFixed(3)
  const reopenCount = reopenRows.length

  /** قلب بلا أثر: كل المتأثرين يجلسون أصلاً على النمط «الجديد». */
  const noOpFlip = rows.length > 0 && rows.every((r) => r.oldCode === newPatternCode)
  const canPreview = reasonDetail.trim().length > 0 && affected.length > 0 && !!newPatternCode && !retroactive && !noOpFlip
  const canConfirm = reopenCount === 0 || ackReopen

  const previewCols: Col<PreviewRow>[] = [
    { key: 'name', header: arSub('الموظف', 'الرقم الوظيفي'), sticky: true, render: (r) => (
      <div><div className="font-bold text-slate-800">{r.e.name}</div><Code className="text-slate-400">{r.e.jobNo}</Code></div>
    ) },
    { key: 'dept', header: 'القسم', render: (r) => <span className="text-slate-600">{r.e.department}</span> },
    { key: 'old', header: 'النمط الحالي', render: (r) => <Code className="text-slate-500">{r.oldCode}</Code> },
    { key: 'new', header: 'النمط الجديد', render: () => <Code className="font-bold text-blue-700">{newPatternCode}</Code> },
    { key: 'before', header: arSub('المطلوب قبل', 'الشهر كاملاً'), numeric: true, render: (r) => <Num value={r.before} kind="hours" />, total: (rs) => <Num value={+rs.reduce((s, r) => s + r.before, 0).toFixed(1)} kind="hours" tone="total" /> },
    { key: 'after', header: arSub('المطلوب بعد', 'الشهر كاملاً'), numeric: true, render: (r) => <Num value={r.after} kind="hours" />, total: (rs) => <Num value={+rs.reduce((s, r) => s + r.after, 0).toFixed(1)} kind="hours" tone="total" /> },
    { key: 'delta', header: 'الفرق', numeric: true, render: (r) => <Num value={r.delta} kind="hours" bold />, total: () => <Num value={totalDelta} kind="hours" tone="total" bold /> },
    { key: 'impact', header: arSub('الأثر المالي', 'د.أ'), numeric: true, render: (r) => <Num value={r.impact} kind="money" />, total: () => <Num value={totalImpact} kind="money" tone="total" /> },
    { key: 'reopen', header: 'أيام ستُعاد فتحها', numeric: true, render: (r) => <Num value={r.reopenDates.length} kind="int" tone={r.reopenDates.length > 0 ? 'bad' : 'muted'} />, total: () => <Num value={reopenCount} kind="int" tone={reopenCount > 0 ? 'bad' : 'muted'} bold /> },
  ]

  const reopenCols: Col<ReopenRow>[] = [
    { key: 'name', header: arSub('الموظف', 'الرقم الوظيفي'), sticky: true, render: (r) => (
      <div><div className="font-bold text-slate-800">{r.name}</div><Code className="text-slate-400">{r.jobNo}</Code></div>
    ) },
    { key: 'date', header: 'اليوم المعتمد', render: (r) => <Code>{fmtDate(r.date)}</Code> },
    { key: 'station', header: 'اعتُمد من', render: (r) => <Badge tone="emerald" dot>{r.station}</Badge> },
    { key: 'status', header: 'الحالة بعد القلب', render: () => <Badge tone="amber" dot><RefreshCw className="w-2.5 h-2.5" />سيُعاد فتحه لإعادة الاعتماد</Badge> },
  ]

  const transRows = rows.map((r) => ({
    key: r.e.jobNo, name: r.e.name, jobNo: r.e.jobNo,
    out: r.oldCode, in: newPatternCode,
    hours: transitionHours(rule, r.oldCode, newPatternCode),
  }))
  const transCols: Col<typeof transRows[number]>[] = [
    { key: 'name', header: arSub('الموظف', 'الرقم الوظيفي'), sticky: true, render: (r) => (
      <div><div className="font-bold text-slate-800">{r.name}</div><Code className="text-slate-400">{r.jobNo}</Code></div>
    ) },
    { key: 'date', header: 'يوم الانتقال', render: () => <Code className="font-bold">{fmtDate(effectiveDate)}</Code> },
    { key: 'out', header: 'النمط الخارج', render: (r) => <Code className="text-slate-500">{r.out}</Code> },
    { key: 'in', header: 'النمط الداخل', render: (r) => <Code className="font-bold text-blue-700">{r.in}</Code> },
    { key: 'hours', header: 'الساعات المحتسبة', numeric: true, render: (r) => (
      <span className="inline-flex items-center gap-1">
        <Num value={r.hours} kind="hours" bold />
        {rule === 'تقسيم 6/6' && <Badge tone="purple">حد 6/6</Badge>}
      </span>
    ), total: (rs) => <Num value={+rs.reduce((s, r) => s + r.hours, 0).toFixed(1)} kind="hours" tone="total" /> },
    { key: 'rule', header: 'القاعدة المطبَّقة', render: () => <span className="text-slate-600">{rule}</span> },
  ]

  const [previewTab, setPreviewTab] = useState<'impact' | 'transition' | 'reopen'>('impact')

  function confirmFlip() {
    const id = `FLIP-2026-${String(100 + Math.floor(seeded(Number(jobNo || '1') + affected.length)() * 800)).slice(-3)}`
    setFlipId(id)
    setStep('done')
  }
  function resetAll() {
    setStep('setup'); setAckReopen(false); setReasonDetail(''); setFlipId(''); setPreviewTab('impact'); setEffectiveDate(TODAY)
  }

  return (
    <Page screen={screen} icon={<Repeat className="w-4 h-4" />} contentClass="text-sm">
      {step === 'setup' && (
        <>
          <Card title="نطاق القلب وإعداده" icon={<Building2 className="w-4 h-4" />} refId="§5.2.2">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <Field label="الموقع" required>
                <Select value={siteId} onChange={(e) => onSiteChange(e.target.value)} className="min-h-[44px]">
                  {SITES.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </Select>
              </Field>

              <Field label="نطاق التطبيق" required>
                <Segmented touch value={scopeType} onChange={setScopeType} options={[
                  { value: 'site', label: 'الموقع بالكامل', icon: <Building2 className="w-3.5 h-3.5" /> },
                  { value: 'dept', label: 'قسم محدد', icon: <Users className="w-3.5 h-3.5" /> },
                  { value: 'person', label: 'شخص واحد', icon: <User className="w-3.5 h-3.5" /> },
                ]} />
              </Field>

              {scopeType !== 'site' && (
                <Field label="القسم" required>
                  <Select value={dept} onChange={(e) => { setDept(e.target.value); const pool = employeesByDept(siteId, e.target.value); setJobNo(pool[0]?.jobNo ?? '') }} className="min-h-[44px]">
                    {site.departments.map((d) => <option key={d} value={d}>{d}</option>)}
                  </Select>
                </Field>
              )}

              {scopeType === 'person' && (
                <Field label="الموظف" required>
                  <Select value={jobNo} onChange={(e) => setJobNo(e.target.value)} className="min-h-[44px]">
                    {employeesByDept(siteId, dept).map((e) => <option key={e.jobNo} value={e.jobNo}>{e.name} — {e.jobNo}</option>)}
                  </Select>
                </Field>
              )}

              <Field
                label="تاريخ السريان"
                required
                refId="FR-ROS-6"
                hint={`يُطبَّق قدَماً من اليوم المحدد — لا رجعية. اليوم: ${fmtDate(TODAY)}`}
                error={retroactive ? `القلب للأمام فقط — لا يجوز أن يسبق تاريخ السريان اليوم (${fmtDate(TODAY)})` : undefined}
              >
                <input type="date" value={effectiveDate} onChange={(e) => setEffectiveDate(e.target.value)} className="fld fld-num min-h-[44px]" min={TODAY} max="2026-12-31" />
              </Field>

              <Field
                label="النمط الجديد"
                required
                error={noOpFlip ? 'كل المتأثرين مسنَدون أصلاً إلى هذا النمط — لا يوجد ما يُقلب' : undefined}
              >
                <Select value={newPatternCode} onChange={(e) => onPatternChange(e.target.value)} className="min-h-[44px]">
                  {sitePatterns.map((p) => <option key={p.code} value={p.code}>{p.code} — {p.name}</option>)}
                </Select>
              </Field>

              <Field label="قاعدة يوم الانتقال" required refId="FR-ROS-3a" className="md:col-span-2">
                <Segmented touch value={rule} onChange={setRule} options={RULES.map((r) => ({ value: r, label: r }))} />
              </Field>

              <Field label="فئة السبب" required>
                <Select value={reasonCat} onChange={(e) => setReasonCat(e.target.value)} className="min-h-[44px]">
                  {FLIP_REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
                </Select>
              </Field>

              <Field label="تفصيل السبب" required hint="إلزامي — يُحفَظ في سجل حدث القلب">
                <Textarea value={reasonDetail} onChange={(e) => setReasonDetail(e.target.value)} placeholder="اشرح سبب القلب بالتفصيل…" rows={2} className="min-h-[64px] text-sm" />
              </Field>

              <div className="md:col-span-2">
                <Toggle checked={allowance} onChange={setAllowance} className="min-h-[44px] text-sm" label={
                  <span className="flex items-center gap-1.5">منح بدل تعويضي عن القلب <RefTag>FR-PAY-14</RefTag><span className="text-[10px] text-slate-400">— اختياري، معطَّل افتراضياً</span></span>
                } />
              </div>
            </div>
          </Card>

          <Card title="النطاق المتأثر" icon={<Users className="w-4 h-4" />} bodyClass="p-3">
            <div className="flex items-center gap-3 flex-wrap">
              <KpiCard label="عدد المتأثرين" value={<Num value={affected.length} kind="int" />} icon={<Users className="w-4 h-4" />} tone="purple" context={scopeType === 'site' ? site.name : scopeType === 'dept' ? dept : affected[0]?.name ?? '—'} className="min-w-[220px]" />
              {affected.length === 0 && <Callout tone="amber" title="لا يوجد موظفون في هذا النطاق" icon={<AlertTriangle className="w-3.5 h-3.5" />} />}
            </div>
          </Card>

          <div className="flex justify-end gap-2">
            <Button variant="secondary" touch onClick={() => { setDept(site.departments[0]); setReasonDetail(''); setReasonCat(FLIP_REASONS[0]); setEffectiveDate(TODAY); setAllowance(false); setAckReopen(false) }}>إعادة تعيين</Button>
            <Button variant="primary" touch icon={<ArrowRight className="w-4 h-4" />} disabled={!canPreview} onClick={() => setStep('preview')}>
              معاينة الأثر
            </Button>
          </div>
        </>
      )}

      {step === 'preview' && (
        <>
          <Callout tone="blue" title="معاينة قلب الروستر" icon={<CalendarClock className="w-4 h-4" />} right={<RefTag>G4</RefTag>}>
            {scopeType === 'site' ? `الموقع: ${site.name}` : scopeType === 'dept' ? `القسم: ${dept} — ${site.name}` : `الموظف: ${affected[0]?.name ?? ''}`}
            {' '}· السريان اعتباراً من <Code className="font-bold">{fmtDate(effectiveDate)}</Code> · النمط الجديد <Code className="font-bold">{newPatternCode}</Code> · القاعدة: {rule}
            <div className="mt-1 text-[11px]">
              المطلوب أدناه محسوب على الشهر المتأثر كاملاً — <Code>{fmtDate(monthStart)}</Code> إلى <Code>{fmtDate(monthEnd)}</Code> — بالنمط القديم حتى{' '}
              <Code>{fmtDate(dayBeforeEffective)}</Code> ثم بالنمط الجديد، مع استبعاد العطل الرسمية (<RefTag>PRD-INV-22</RefTag>).
            </div>
          </Callout>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
            <KpiCard label="عدد المتأثرين" value={<Num value={affected.length} kind="int" />} icon={<Users className="w-4 h-4" />} tone="purple" />
            <KpiCard label="صافي فرق المطلوب" value={<Num value={totalDelta} kind="hours" tone={totalDelta < 0 ? 'bad' : totalDelta > 0 ? 'good' : 'plain'} />} icon={<RefreshCw className="w-4 h-4" />} tone={totalDelta < 0 ? 'red' : 'emerald'} />
            <KpiCard label="الأثر المالي الصافي" value={<Num value={totalImpact} kind="money" tone={totalImpact < 0 ? 'bad' : totalImpact > 0 ? 'good' : 'plain'} />} icon={<CalendarClock className="w-4 h-4" />} tone={totalImpact < 0 ? 'red' : 'emerald'} />
            <KpiCard
              label="أيام معتمدة ستُعاد فتحها"
              value={<Num value={reopenCount} kind="int" tone={reopenCount > 0 ? 'bad' : 'good'} />}
              icon={<Lock className="w-4 h-4" />}
              tone={reopenCount > 0 ? 'red' : 'emerald'}
              context={reopenTo ? <span>حتى <Code>{fmtDate(reopenTo)}</Code></span> : 'لا يوجد يوم مُقفَل داخل الشهر'}
            />
          </div>

          <Segmented touch value={previewTab} onChange={setPreviewTab} className="self-start" options={[
            { value: 'impact', label: 'أثر المطلوب والأجر', icon: <RefreshCw className="w-3.5 h-3.5" /> },
            { value: 'transition', label: 'أيام الانتقال', icon: <CalendarClock className="w-3.5 h-3.5" /> },
            { value: 'reopen', label: `أيام ستُعاد فتحها (${reopenCount})`, icon: <Lock className="w-3.5 h-3.5" /> },
          ]} />

          {previewTab === 'impact' && (
            <Card title="المطلوب قبل/بعد والأثر المالي — لكل موظف متأثر" icon={<ListChecks className="w-4 h-4" />} refId="FR-ROS-3b" dense footer={<RowCount n={rows.length} label="موظف متأثر" />}>
              <DataTable touch cols={previewCols} rows={rows} rowKey={(r) => r.e.jobNo} footer countLabel="موظف متأثر" />
            </Card>
          )}
          {previewTab === 'transition' && (
            <Card title="أيام الانتقال المُولَّدة" icon={<CalendarClock className="w-4 h-4" />} refId="PRD-INV-3" dense footer={<RowCount n={transRows.length} label="يوم انتقال" />}>
              <DataTable touch cols={transCols} rows={transRows} rowKey={(r) => r.key} footer countLabel="يوم انتقال" />
            </Card>
          )}
          {previewTab === 'reopen' && (
            <Card title="الأيام المعتمدة سابقاً التي ستُعاد فتحها" icon={<ShieldAlert className="w-4 h-4" />} refId="§5.2.2" dense footer={<RowCount n={reopenRows.length} label="يوم معتمد" />}>
              {reopenRows.length === 0
                ? <div className="p-4 text-center text-slate-400 text-sm">لا توجد أيام معتمدة ضمن نافذة إعادة الفتح — الشهر المتأثر يقع بالكامل بعد آخر يوم مُقفَل</div>
                : <DataTable touch cols={reopenCols} rows={reopenRows} rowKey={(r) => r.key} footer countLabel="يوم معتمد" />}
            </Card>
          )}

          {reopenCount > 0 && (
            <Callout tone="red" title="هذا الإجراء يعيد فتح أياماً معتمدة" icon={<AlertTriangle className="w-4 h-4" />}>
              إعادة احتساب المطلوب تشمل الشهر المتأثر بكامله، فيُعاد فتح <Num value={reopenCount} kind="int" bold /> يوماً كان معتمداً بين{' '}
              <Code className="font-bold">{fmtDate(monthStart)}</Code> و<Code className="font-bold">{reopenTo ? fmtDate(reopenTo) : '—'}</Code>{' '}
              ليمرّ بمحطات الاعتماد من جديد وفق النمط الجديد. لا يمكن التراجع عن هذا الأثر بعد التأكيد.
              <div className="mt-2 bg-white/60 rounded p-1.5">
                <Checkbox
                  className="min-h-[44px] text-sm"
                  checked={ackReopen}
                  onChange={(e) => setAckReopen(e.target.checked)}
                  label={<span className="font-bold">أفهم أن هذا الإجراء يعيد فتح أياماً معتمدة وأوافق على المتابعة</span>}
                />
              </div>
            </Callout>
          )}

          <div className="flex justify-end gap-2">
            <Button variant="secondary" touch onClick={() => setStep('setup')}>رجوع للتعديل</Button>
            <Button variant="danger" touch icon={<CheckCircle2 className="w-4 h-4" />} disabled={!canConfirm} onClick={confirmFlip}>
              تأكيد القلب — سيُعاد فتح <Num value={reopenCount} kind="int" className="mx-1" /> يوماً معتمداً
            </Button>
          </div>
        </>
      )}

      {step === 'done' && (
        <Callout tone="emerald" title="تم تنفيذ قلب الروستر" icon={<CheckCircle2 className="w-5 h-5" />} right={<Code className="font-bold">{flipId}</Code>}>
          <div className="space-y-1 text-sm">
            <div>تم إسناد <Num value={affected.length} kind="int" bold /> موظفاً إلى النمط <Code className="font-bold">{newPatternCode}</Code> اعتباراً من <Code className="font-bold">{fmtDate(effectiveDate)}</Code>.</div>
            <div>أُعيد فتح <Num value={reopenCount} kind="int" bold tone={reopenCount > 0 ? 'bad' : 'good'} /> يوماً معتمداً لإعادة الاعتماد.</div>
            <div>الأثر المالي المقدَّر: <Num value={totalImpact} kind="money" bold tone={totalImpact < 0 ? 'bad' : 'good'} /> د.أ.</div>
          </div>
          <div className="mt-3"><Button variant="primary" touch onClick={resetAll}>قلب روستر جديد</Button></div>
        </Callout>
      )}
    </Page>
  )
}
