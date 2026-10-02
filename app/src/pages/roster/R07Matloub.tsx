import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { TESTIDS } from '../../testids'
import { Sigma, ShieldAlert, ListTree, Info, CalendarRange, AlertTriangle, X, Rows3, LayoutGrid } from 'lucide-react'
import { Page, Control, ControlSelect } from '../../ui/Page'
import { MonthPicker } from '../../ui/MonthPicker'
import { currentPeriod, periodParts } from '../../lib/business-date'
import { Card, Callout, KpiCard } from '../../ui/Card'
import { DataTable, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag } from '../../ui/Badge'
import { ReadOnly } from '../../ui/Field'
import { Segmented } from '../../ui/Tabs'
import { WhyThisNumber, type TraceStep } from '../../ui/Trace'
import { cn } from '../../lib/utils'
import { dayOfWeekAr, fmtDate, fmtHours, MONTHS_AR } from '../../lib/format'
import {
  useRequiredHours, useRosterHours, useTransitionDays,
  DAY_KIND_AR,
  type BreakdownEntry, type DayKind, type TransitionDayRow,
} from '../../api/rostering'
import { useClients, useDepartments, useSites } from '../../api/org'
import { usePerson } from '../../api/identity'
import { PersonPicker, type PersonRef } from '../../ui/PersonPicker'
import { Button } from '../../ui/Button'
import type { ScreenDef } from '../../nav/screens'

/**
 * R-7 «عرض المطلوب» — wired to `GET /required-hours` + `GET /roster-hours` +
 * `GET /transition-days` (phase-2 spec §2.4/§5, gate.md §3 check 8). PRD-INV-2 / PRD-INV-22.
 *
 * المطلوب (PH-exclusive) and roster_hours (PH-inclusive) are two DIFFERENT quantities
 * from two DIFFERENT endpoints and are never derived one from the other here. Both answer
 * the `{rows, total_row_count, totals}` envelope — one row per (contract, period) — and
 * `useRequiredHours`'s row carries the per-day trace this screen renders.
 *
 * The override day's own two halves («يوم انتقال», 6 + 6) do not live on that trace at
 * all — `pattern_code` and the halves are filled only from a covering segment, and an
 * override day has none — so this screen also asks `GET /transition-days` for the month
 * and reads the halves off the row R-11 reads too.
 *
 * This screen has no write path: المطلوب is derived on every read and never stored
 * (FR-ROS-3b), so there is nothing here to save, edit or confirm.
 */

// ── vocabulary ───────────────────────────────────────────────────────────────

const arSub = (main: string, sub: string) => (
  <>{main}<span className="block text-[9px] text-slate-400 font-normal">{sub}</span></>
)

const DAY_KIND_TONE: Record<DayKind, 'amber' | 'slate' | 'purple'> = {
  work: 'amber', rest: 'slate', public_holiday: 'purple',
}

function projectionTotal(totals: Record<string, unknown> | undefined, key: string): number {
  const value = totals?.[key]
  return typeof value === 'number' ? value : 0
}

// ── one line of the per-day breakdown, built entirely from the server's own fields ──

/** Every number here goes through a WORD (`المطلوب`, `roster_hours`, `+`, `=`, `×`), never
 *  sits beside another number with nothing between — the composed line is one text node,
 *  so no cell boundary can ever glue two figures into one unreadable run of digits. */
function dayFacts(entry: BreakdownEntry, transition: TransitionDayRow | undefined): string {
  const patternText = (name: string | null | undefined, code: string | null | undefined) =>
    name ? `${name}${code ? ` · ${code}` : ''}` : code ? `— · ${code}` : '—'
  if (entry.source === 'coverage_exception') {
    return [
      'استثناء تغطية مؤقت — إعادة توزيع لساعات الروستر لا عمل إضافي',
      `المطلوب ${fmtHours(entry.required_seconds / 3600)}`,
      `roster_hours ${fmtHours(entry.roster_seconds / 3600)}`,
    ].join(' · ')
  }
  if (entry.source === 'override') {
    if (!transition) return 'يوم انتقال — جارٍ التحميل…'
    const outgoing = transition.outgoing_seconds
    const incoming = transition.incoming_seconds
    const wholeTransfer = outgoing + incoming > 0 && (outgoing === 0 || incoming === 0)
    return [
      `${patternText(transition.outgoing_pattern_name_ar, transition.outgoing_pattern_code)} → ${patternText(transition.incoming_pattern_name_ar, transition.incoming_pattern_code)}`,
      `${fmtHours(outgoing / 3600)} + ${fmtHours(incoming / 3600)} = ${fmtHours((outgoing + incoming) / 3600)}`,
      wholeTransfer ? 'تحويل كامل' : null,
    ].filter((part): part is string => part !== null).join(' · ')
  }
  return [
    patternText(entry.pattern_name_ar, entry.pattern_code),
    `المطلوب ${fmtHours(entry.required_seconds / 3600)}`,
    `roster_hours ${fmtHours(entry.roster_seconds / 3600)}`,
    entry.special_period ? `${entry.special_period.name_ar} × ${entry.special_period.adjust_value}` : null,
  ].filter((part): part is string => Boolean(part)).join(' · ')
}

function dayKindBadge(entry: BreakdownEntry) {
  if (entry.source === 'none') return <Badge tone="red">بلا إسناد</Badge>
  if (entry.source === 'override') return <Badge tone="blue">يوم انتقال</Badge>
  if (entry.source === 'coverage_exception') return <Badge tone="orange">استثناء تغطية</Badge>
  const kind = entry.day_kind ?? 'work'
  return <Badge tone={DAY_KIND_TONE[kind]}>{DAY_KIND_AR[kind]}</Badge>
}

type DayView = { date: string; entry: BreakdownEntry; transition: TransitionDayRow | undefined }

const dayCols: Col<DayView>[] = [
  { key: 'date', header: 'التاريخ', render: (d) => <Code>{fmtDate(d.date)}</Code> },
  { key: 'kind', header: 'اليوم', render: (d) => dayKindBadge(d.entry) },
  { key: 'facts', header: 'التفصيل', render: (d) => <span className="num">{dayFacts(d.entry, d.transition)}</span> },
]

/** The same day, as a card — the «بطاقات» view of «تفصيل الأيام». Where the table
 *  row composes one line, the card gives each fact its own labelled line, so every
 *  figure still sits after a word (and a trailing space) and never glued to another. */
const DAY_CARD_TONE: Record<DayKind | 'override' | 'coverage_exception' | 'none', string> = {
  work: 'border-amber-200 bg-amber-50/40',
  rest: 'border-slate-200 bg-slate-50',
  public_holiday: 'border-purple-200 bg-purple-50/50',
  override: 'border-blue-200 bg-blue-50/50',
  coverage_exception: 'border-orange-300 bg-orange-50/60',
  none: 'border-red-200 bg-red-50/50',
}

/** A pattern's name, with its code only when the name does not already carry it. */
function PatternName({ name, code }: { name: string | null | undefined; code: string | null | undefined }) {
  if (!name && !code) return <span className="text-slate-400">—</span>
  const showCode = code && !(name ?? '').includes(code)
  return (
    <span className="min-w-0 truncate" title={[name, code].filter(Boolean).join(' · ')}>
      {name}{' '}
      {showCode && <Code className="text-slate-400">{code}</Code>}
    </span>
  )
}

function CardLine({ label, children, strong }: { label: string; children: ReactNode; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <span className="text-[10px] text-slate-500">{label}</span>
      <span className={cn('num text-[11px]', strong ? 'font-bold text-slate-800' : 'text-slate-600')}>{children}{' '}</span>
    </div>
  )
}

function DayCardBody({ day }: { day: DayView }) {
  const { entry, transition } = day
  if (entry.source === 'none') return <div className="text-[10px] text-red-700">لم يُسنَد هذا اليوم إلى أي نمط</div>
  if (entry.source === 'coverage_exception') {
    return (
      <>
        <div className="text-[10px] text-orange-800">استثناء تغطية مؤقت — إعادة توزيع لساعات الروستر، لا عمل إضافي</div>
        <div className="border-t border-orange-100 pt-1 flex flex-col gap-0.5">
          <CardLine label="المطلوب" strong>{fmtHours(entry.required_seconds / 3600)}</CardLine>
          <CardLine label="roster_hours">{fmtHours(entry.roster_seconds / 3600)}</CardLine>
        </div>
      </>
    )
  }
  if (entry.source === 'override') {
    if (!transition) return <div className="text-[10px] text-slate-400">جارٍ التحميل…</div>
    const outgoing = transition.outgoing_seconds
    const incoming = transition.incoming_seconds
    const wholeTransfer = outgoing + incoming > 0 && (outgoing === 0 || incoming === 0)
    return (
      <>
        <div className="flex flex-col gap-0.5 text-[11px] text-slate-700">
          <div className="flex items-baseline gap-1 min-w-0"><span className="text-[10px] text-slate-500 shrink-0">من</span><PatternName name={transition.outgoing_pattern_name_ar} code={transition.outgoing_pattern_code} /></div>
          <div className="flex items-baseline gap-1 min-w-0"><span className="text-[10px] text-slate-500 shrink-0">إلى</span><PatternName name={transition.incoming_pattern_name_ar} code={transition.incoming_pattern_code} /></div>
        </div>
        <div className="border-t border-blue-100 pt-1 flex flex-col gap-0.5">
          <CardLine label="النمط الخارج">{fmtHours(outgoing / 3600)}</CardLine>
          <CardLine label="النمط الداخل">{fmtHours(incoming / 3600)}</CardLine>
          <CardLine label="المجموع" strong>{fmtHours((outgoing + incoming) / 3600)}</CardLine>
        </div>
        {wholeTransfer && <Badge tone="blue">تحويل كامل</Badge>}
      </>
    )
  }
  return (
    <>
      <div className="flex items-baseline min-w-0 text-[11px] font-semibold text-slate-700">
        <PatternName name={entry.pattern_name_ar} code={entry.pattern_code} />
      </div>
      <div className="border-t border-slate-200/70 pt-1 flex flex-col gap-0.5">
        <CardLine label="المطلوب" strong>{fmtHours(entry.required_seconds / 3600)}</CardLine>
        <CardLine label="roster_hours">{fmtHours(entry.roster_seconds / 3600)}</CardLine>
      </div>
      {entry.special_period && (
        <div className="text-[10px] text-purple-700 truncate" title={entry.special_period.name_ar}>
          {entry.special_period.name_ar} <span className="num">× {entry.special_period.adjust_value}</span>{' '}
        </div>
      )}
    </>
  )
}

function DayCard({ day }: { day: DayView }) {
  const tone = day.entry.source === 'none' ? 'none'
    : day.entry.source === 'override' ? 'override'
    : day.entry.source === 'coverage_exception' ? 'coverage_exception'
    : day.entry.day_kind ?? 'work'
  return (
    <div data-testid={TESTIDS.r7.dayCard} className={cn('rounded border p-2 flex flex-col gap-1.5 min-w-0', DAY_CARD_TONE[tone])}>
      <div className="flex items-center justify-between gap-1">
        <div className="flex items-baseline gap-1.5">
          <span className="num text-base font-bold text-slate-800">{Number(day.date.slice(8, 10))}</span>{' '}
          <span className="text-[10px] text-slate-500">{dayOfWeekAr(day.date)}</span>
        </div>
        {dayKindBadge(day.entry)}
      </div>
      <DayCardBody day={day} />
    </div>
  )
}

// ── the population row (one per employment contract the server answered with) ──

type PersonRow = {
  contractId: string
  personId: string
  name: string
  jobNumber: string | undefined
  requiredSeconds: number
  rosterSeconds: number | undefined
  employedDays: number
  breakdown: readonly BreakdownEntry[]
}

const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/

export default function Screen({ screen }: { screen: ScreenDef }) {
  // R-5 links here with `?person=&period=&contract=` — the employee, month and contract
  // it was looking at. They seed the filters once; the pickers own them from then on.
  const [searchParams] = useSearchParams()
  const linkedPeriod = searchParams.get('period')
  const linkedPersonId = searchParams.get('person')
  // Opens on the linked month, else the business clock's; the picker reaches any year from there.
  const [period, setPeriod] = useState(() => (linkedPeriod && PERIOD_RE.test(linkedPeriod) ? linkedPeriod : currentPeriod()))
  const [face, setFace] = useState<'payroll' | 'billing'>('payroll')
  const [selectedContractId, setSelectedContractId] = useState<string | undefined>(() => searchParams.get('contract') ?? undefined)
  const [dayView, setDayView] = useState<'table' | 'cards'>('table')
  // The population filters — all server-side (`client`/`site`/`department`/`person` on
  // both projections), so the KPI cards and the table totals always describe exactly the
  // rows on screen. Each narrower picker is cleared when a wider one changes: a site kept
  // from another client would silently answer an empty month.
  const [clientId, setClientId] = useState('')
  const [siteId, setSiteId] = useState('')
  const [departmentId, setDepartmentId] = useState('')
  // A linked person filters at once by id; the name follows from the person file.
  const [person, setPerson] = useState<PersonRef | null>(() => (linkedPersonId ? { id: linkedPersonId, name_ar: '', master_job_number: null } : null))
  const linkedPersonQuery = usePerson(person && !person.name_ar ? person.id : undefined)
  const personShown: PersonRef | null = person && !person.name_ar && linkedPersonQuery.data
    ? { id: person.id, name_ar: linkedPersonQuery.data.name_ar, master_job_number: linkedPersonQuery.data.master_job_number }
    : person
  const { year, month } = periodParts(period)
  const detailRef = useRef<HTMLDivElement>(null)

  // A row click is the way into «تفصيل الأيام», and the card sits under the whole
  // population — hundreds of contracts on a real month — so bring it into view on the
  // click rather than leave the only visible effect a highlighted row.
  useEffect(() => {
    if (selectedContractId !== undefined) detailRef.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' })
  }, [selectedContractId])

  const clientsQuery = useClients()
  const sitesQuery = useSites(clientId || undefined)
  const departmentsQuery = useDepartments(siteId || undefined)
  const clients = clientsQuery.data?.rows ?? []
  const sites = sitesQuery.data?.rows ?? []
  const departments = siteId ? departmentsQuery.data?.rows ?? [] : []

  const filters = {
    client: clientId || undefined,
    site: siteId || undefined,
    department: departmentId || undefined,
    person: person?.id,
  }
  const hasFilter = Object.values(filters).some(Boolean)
  const clearFilters = () => {
    setSelectedContractId(undefined)
    setClientId(''); setSiteId(''); setDepartmentId(''); setPerson(null)
  }

  const requiredQuery = useRequiredHours({ period, face, ...filters })
  const rosterQuery = useRosterHours({ period, ...filters })
  // One month's transition-day trace is bounded (≤31 days); it stays unpaged while the
  // projection totals above remain server-owned.
  const transitionQuery = useTransitionDays({ period, page: 1, limit: 500 })

  const rosterByContract = useMemo(() => {
    const map = new Map<string, number>()
    for (const r of rosterQuery.data?.rows ?? []) map.set(r.employment_contract_id, r.roster.seconds)
    return map
  }, [rosterQuery.data])

  const transitionByKey = useMemo(() => {
    const map = new Map<string, TransitionDayRow>()
    for (const t of transitionQuery.data?.rows ?? []) map.set(`${t.employment_contract_id}|${t.date}`, t)
    return map
  }, [transitionQuery.data])

  const population: PersonRow[] = useMemo(
    () => (requiredQuery.data?.rows ?? []).map((row) => {
      return {
        contractId: row.employment_contract_id,
        personId: row.person_id,
        name: row.person_name_ar ?? '—',
        jobNumber: row.master_job_number ?? undefined,
        requiredSeconds: row.required.seconds,
        rosterSeconds: rosterByContract.get(row.employment_contract_id),
        employedDays: row.employed_days,
        breakdown: row.breakdown,
      }
    }),
    [requiredQuery.data, rosterByContract],
  )

  const selected = population.find((p) => p.contractId === selectedContractId) ?? population[0]
  const selectedPhDays = selected ? selected.breakdown.filter((d) => d.day_kind === 'public_holiday').length : 0

  const totalRowCount = requiredQuery.data?.total_row_count ?? 0
  const totalRequired = projectionTotal(requiredQuery.data?.totals, 'required_seconds_total')
  const totalRoster = projectionTotal(rosterQuery.data?.totals, 'roster_seconds_total')
  const affectedByPH = projectionTotal(requiredQuery.data?.totals, 'public_holiday_affected_count')
  const projectionTotals = { ...(requiredQuery.data?.totals ?? {}), ...(rosterQuery.data?.totals ?? {}) }

  const dayRows: DayView[] = selected
    ? selected.breakdown.map((entry) => ({
        date: entry.date,
        entry,
        transition: entry.source === 'override' ? transitionByKey.get(`${selected.contractId}|${entry.date}`) : undefined,
      }))
    : []

  const traceSteps: TraceStep[] = selected
    ? [
        { layer: 'مدخل', label: 'roster_hours — ما فرضه النمط (شامل العطل)', value: (selected.rosterSeconds ?? selected.requiredSeconds) / 3600, unit: 'ساعة' },
        { layer: 'قالب', label: 'استبعاد أيام العطل الرسمية من المطلوب', ruleRef: 'PRD-INV-22', value: -(((selected.rosterSeconds ?? selected.requiredSeconds) - selected.requiredSeconds) / 3600), unit: 'ساعة' },
        { layer: 'ناتج', label: 'صافي المطلوب للشهر', value: selected.requiredSeconds / 3600, unit: 'ساعة', ruleRef: 'FR-ROS-3b' },
      ]
    : []

  const cols: Col<PersonRow>[] = [
    {
      key: 'name', header: arSub('الموظف', 'الرقم الوظيفي'), sticky: true,
      render: (p) => (
        <div>
          <div className="font-bold text-slate-800">{p.name}</div>
        <Code className="text-slate-400">{p.jobNumber ?? '—'}</Code>
        </div>
      ),
    },
    // Every numeric cell below carries a trailing space (`suffix=" "`, or a literal
    // `{' '}` after the last figure) — DataTable puts each column in its own `<td>`, and
    // this ROW's own text is read RAW (`employeeRow(…).textContent`), so two adjacent
    // numbers with nothing between them read back as one glued run of digits: «12.01
    // عطلة» is not twelve hours and one holiday, it is an unmatchable number.
    { key: 'days', header: 'الأيام المُوظَّفة', numeric: true, render: (p) => <Num kind="int" value={p.employedDays} suffix=" " /> },
    {
      key: 'matloub', header: 'المطلوب', sub: 'PH-exclusive', numeric: true,
      render: (p) => <Num kind="hours" value={p.requiredSeconds / 3600} bold suffix=" " />,
      total: (_rs, totals) => <Num kind="hours" value={projectionTotal(totals, 'required_seconds_total') / 3600} tone="total" suffix=" " />,
    },
    {
      key: 'roster', header: 'roster_hours', sub: 'PH-inclusive', numeric: true,
      render: (p) => (p.rosterSeconds === undefined ? <span className="text-slate-300">—</span> : <Num kind="hours" value={p.rosterSeconds / 3600} suffix=" " />),
      total: (_rs, totals) => <Num kind="hours" value={projectionTotal(totals, 'roster_seconds_total') / 3600} tone="total" suffix=" " />,
    },
    {
      key: 'diff', header: arSub('الفرق', 'عطل رسمية'), numeric: true,
      render: (p) => {
        if (p.rosterSeconds === undefined) return <span className="text-slate-300">—</span>
        const phDays = p.breakdown.filter((d) => d.day_kind === 'public_holiday').length
        return (
          <span className="inline-flex items-center gap-1">
            <Num kind="hours" value={(p.rosterSeconds - p.requiredSeconds) / 3600} tone={phDays > 0 ? 'total' : 'muted'} suffix=" " />
            {phDays > 0 && <Badge tone="amber">{phDays} عطلة</Badge>}
          </span>
        )
      },
      total: (_rs, totals) => <Num kind="hours" value={(projectionTotal(totals, 'roster_seconds_total') - projectionTotal(totals, 'required_seconds_total')) / 3600} tone="total" />,
    },
  ]

  const readError = requiredQuery.error ?? rosterQuery.error

  return (
    <Page
      screen={screen}
      icon={<Sigma className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="الشهر">
            <MonthPicker data-testid={TESTIDS.r7.month} value={period} onChange={(p) => { setSelectedContractId(undefined); setPeriod(p) }} />
          </Control>
          <Control label="العميل">
            <ControlSelect
              aria-label="العميل"
              value={clientId}
              onChange={(e) => { setSelectedContractId(undefined); setClientId(e.target.value); setSiteId(''); setDepartmentId('') }}
            >
              <option value="">كل العملاء</option>
              {clients.map((c) => <option key={c.id} value={c.id}>{c.name_ar}</option>)}
            </ControlSelect>
          </Control>
          <Control label="الموقع">
            <ControlSelect
              aria-label="الموقع"
              value={siteId}
              onChange={(e) => { setSelectedContractId(undefined); setSiteId(e.target.value); setDepartmentId('') }}
            >
              <option value="">كل المواقع</option>
              {sites.map((s) => <option key={s.id} value={s.id}>{s.name_ar}</option>)}
            </ControlSelect>
          </Control>
          <Control label="القسم">
            <ControlSelect
              aria-label="القسم"
              value={departmentId}
              disabled={!siteId}
              title={siteId ? undefined : 'اختر موقعاً أولاً'}
              onChange={(e) => { setSelectedContractId(undefined); setDepartmentId(e.target.value) }}
            >
              <option value="">{siteId ? 'كل الأقسام' : 'اختر موقعاً أولاً'}</option>
              {departments.map((d) => <option key={d.id} value={d.id}>{d.name_ar}</option>)}
            </ControlSelect>
          </Control>
          <PersonPicker
            data-testid={TESTIDS.r7.person}
            value={person?.id ?? null}
            selected={personShown}
            onChange={(next) => { setSelectedContractId(undefined); setPerson(next) }}
            className="w-56"
          />
          {hasFilter && (
            <Button variant="ghost" icon={<X className="w-3.5 h-3.5" />} onClick={clearFilters}>مسح الفلاتر</Button>
          )}
          <Control label="الوجه">
            <Segmented
              value={face}
              onChange={setFace}
              options={[{ value: 'payroll', label: 'الرواتب' }, { value: 'billing', label: 'الفوترة' }]}
            />
          </Control>
          {(requiredQuery.isFetching || rosterQuery.isFetching) && (
            <span className="text-[10px] text-slate-400 mr-auto">جارٍ التحميل…</span>
          )}
        </>
      }
    >
      <Callout className="shrink-0" tone="red" title="لماذا لا يُخزَّن المطلوب أبداً" icon={<ShieldAlert className="w-4 h-4" />} right={<RefTag>FR-ROS-3b</RefTag>}>
        هذه الشاشة <b>للقراءة فقط بحكم البناء</b>: المطلوب مُشتق ديناميكياً من مقاطع الإسناد والنمط وأيام الانتقال والعطل الرسمية، ولا يوجد له عمود تخزين ولا مسار كتابة.
        إنهاء تعاقد المزوّد السابق كان سببه المباشر تخزين المطلوب كرقم ثابت — بينما نمط واحد في الفوسفات يتراوح بين{' '}
        <Num value={168} kind="int" bold /> و<Num value={204} kind="int" bold /> ساعة عبر السنة نفسها. أي قيمة مخزَّنة كانت ستُصبح كاذبة خلال أسابيع من أول قلب روستر.
      </Callout>

      {readError && (
        <Callout className="shrink-0" tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّرت قراءة المطلوب">
          {readError.messageAr || readError.messageEn}
        </Callout>
      )}

      <div className="shrink-0 grid grid-cols-2 md:grid-cols-4 gap-2">
        <KpiCard label="عدد الموظفين" value={<Num value={totalRowCount} kind="int" />} icon={<ListTree className="w-4 h-4" />} tone="purple" />
        <KpiCard label="إجمالي المطلوب" value={<Num value={totalRequired / 3600} kind="hours" />} icon={<Sigma className="w-4 h-4" />} tone="blue" context="PH-exclusive" />
        <KpiCard label="إجمالي roster_hours" value={<Num value={totalRoster / 3600} kind="hours" />} icon={<CalendarRange className="w-4 h-4" />} tone="cyan" context="PH-inclusive" />
        <KpiCard label="متأثرون بعطلة رسمية" value={<Num value={affectedByPH} kind="int" />} icon={<Info className="w-4 h-4" />} tone="amber" context={`من ${totalRowCount}`} />
      </div>

      <Card className="shrink-0"
        title={`المطلوب و roster_hours — ${MONTHS_AR[month - 1]} ${year}`}
        icon={<Sigma className="w-4 h-4" />}
        refId="PRD-INV-22"
        dense
        footer={<span className="text-[10px] text-slate-500">محسوب عن <span className="num font-bold text-slate-700">{totalRowCount}</span> موظف</span>}
      >
        <DataTable
          rowTestId={TESTIDS.r7.row}
          cols={cols}
          rows={population}
          rowKey={(p) => p.contractId}
          // Bounded so the day breakdown below stays one short scroll away, not past every row.
          className="max-h-[50vh]"
          onRowClick={(p) => setSelectedContractId(p.contractId)}
          selectedKey={selected?.contractId}
          totals={projectionTotals}
          totalRowCount={totalRowCount}
          footer
          countLabel="موظف"
          empty={requiredQuery.isPending ? 'جارٍ التحميل…' : hasFilter ? 'لا يوجد موظفون يطابقون الفلاتر لهذا الشهر' : 'لا توجد بيانات لهذا الشهر'}
        />
      </Card>

      {selected && (
        <div ref={detailRef} className="scroll-mt-3" data-testid={TESTIDS.r7.dayDetail}>
          <Card
            title={`تفصيل الأيام — ${selected.name}`}
            icon={<ListTree className="w-4 h-4" />}
            refId="§2.4"
            actions={
              <span className="inline-flex items-center gap-2">
                <span className="text-[10px] text-slate-400">اضغط صفاً آخر أعلاه للتبديل</span>
                <Segmented
                  value={dayView}
                  onChange={setDayView}
                  options={[
                    { value: 'table', label: 'جدول', icon: <Rows3 className="w-3 h-3" /> },
                    { value: 'cards', label: 'بطاقات', icon: <LayoutGrid className="w-3 h-3" /> },
                  ]}
                />
              </span>
            }
            footer={<span className="text-[10px] text-slate-500">محسوب عن <span className="num font-bold text-slate-700">{dayRows.length}</span> يوم</span>}
          >
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-3">
              <ReadOnly label="المطلوب (الشهر) — PH-exclusive" value={<WhyThisNumber value={selected.requiredSeconds / 3600} kind="hours" steps={traceSteps} align="right" />} />
              <ReadOnly
                label="roster_hours (الشهر) — PH-inclusive"
                value={selected.rosterSeconds === undefined ? <span className="text-slate-400">—</span> : <Num value={selected.rosterSeconds / 3600} kind="hours" />}
              />
              <ReadOnly
                label="الفرق — عطل رسمية"
                value={selected.rosterSeconds === undefined
                  ? <span className="text-slate-400">—</span>
                  : <Num value={(selected.rosterSeconds - selected.requiredSeconds) / 3600} kind="hours" tone={selectedPhDays > 0 ? 'total' : 'muted'} suffix={selectedPhDays > 0 ? ` (${selectedPhDays} يوم)` : ''} />}
              />
            </div>
            {selectedPhDays === 0 && selected.rosterSeconds !== undefined && (
              <Callout tone="slate" icon={<Info className="w-3.5 h-3.5" />} title="لا فرق بين الرقمين هذا الشهر — وهذا نتيجة، لا خطأ" right={<RefTag>PRD-INV-22</RefTag>} className="mb-3">
                المطلوب و roster_hours لا يفترقان إلا حين تقع عطلة رسمية على <b>يوم عمل</b> في النمط. لم تقع أي عطلة على يوم عمل لهذا الموظف هذا الشهر، فتساوى الرقمان.
              </Callout>
            )}

            {dayRows.length === 0
              ? <div className="p-4 text-center text-slate-400 text-xs">لا توجد أيام موظَّفة ضمن هذا الشهر لهذا الموظف</div>
              : dayView === 'cards'
                ? (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-7 gap-2">
                    {dayRows.map((d) => <DayCard key={d.date} day={d} />)}
                  </div>
                )
                : <DataTable cols={dayCols} rows={dayRows} rowKey={(d) => d.date} dense />}
          </Card>
        </div>
      )}
    </Page>
  )
}
