import { useMemo, useState } from 'react'
import { Sigma, ShieldAlert, ListTree, Info, CalendarRange, AlertTriangle } from 'lucide-react'
import { Page, Control, EmptyState } from '../../ui/Page'
import { Card, Callout, KpiCard } from '../../ui/Card'
import { DataTable, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag } from '../../ui/Badge'
import { ReadOnly } from '../../ui/Field'
import { Segmented } from '../../ui/Tabs'
import { WhyThisNumber, type TraceStep } from '../../ui/Trace'
import { fmtDate, fmtHours, MONTHS_AR } from '../../lib/format'
import {
  useRequiredHours, useRosterHours, useTransitionDays,
  DAY_KIND_AR,
  type BreakdownEntry, type DayKind, type TransitionDayRow,
} from '../../api/rostering'
import { usePersons } from '../../api/identity'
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

/** The one operating year this phase's corpus and rollout both live in. A year picker is
 *  left to a later pass — no gate item asks for one, and every date this screen resolves
 *  comes back from the server regardless of which one this default reaches for. */
const YEAR = 2026
const pad2 = (n: number) => String(n).padStart(2, '0')

/** Projection totals are server-owned; the API lane supplies the concrete aliases. */
function projectionTotal(totals: Record<string, unknown> | undefined, ...keys: string[]): number {
  for (const key of keys) {
    const value = totals?.[key]
    if (typeof value === 'number') return value
  }
  return 0
}

// ── one line of the per-day breakdown, built entirely from the server's own fields ──

/** Every number here goes through a WORD (`المطلوب`, `roster_hours`, `+`, `=`, `×`), never
 *  sits beside another number with nothing between — the composed line is one text node,
 *  so no cell boundary can ever glue two figures into one unreadable run of digits. */
function dayFacts(entry: BreakdownEntry, transition: TransitionDayRow | undefined): string {
  if (entry.source === 'override') {
    if (!transition) return 'يوم انتقال — جارٍ التحميل…'
    const outgoing = transition.outgoing_seconds
    const incoming = transition.incoming_seconds
    const wholeTransfer = outgoing + incoming > 0 && (outgoing === 0 || incoming === 0)
    return [
      `${transition.outgoing_pattern_code ?? '—'} → ${transition.incoming_pattern_code}`,
      `${fmtHours(outgoing / 3600)} + ${fmtHours(incoming / 3600)} = ${fmtHours((outgoing + incoming) / 3600)}`,
      wholeTransfer ? 'تحويل كامل' : null,
    ].filter((part): part is string => part !== null).join(' · ')
  }
  return [
    entry.pattern_code,
    `المطلوب ${fmtHours(entry.required_seconds / 3600)}`,
    `roster_hours ${fmtHours(entry.roster_seconds / 3600)}`,
    entry.special_period ? `${entry.special_period.name_ar} × ${entry.special_period.adjust_value}` : null,
  ].filter((part): part is string => Boolean(part)).join(' · ')
}

function dayKindBadge(entry: BreakdownEntry) {
  if (entry.source === 'none') return <Badge tone="red">بلا إسناد</Badge>
  if (entry.source === 'override') return <Badge tone="blue">يوم انتقال</Badge>
  const kind = entry.day_kind ?? 'work'
  return <Badge tone={DAY_KIND_TONE[kind]}>{DAY_KIND_AR[kind]}</Badge>
}

type DayView = { date: string; entry: BreakdownEntry; transition: TransitionDayRow | undefined }

const dayCols: Col<DayView>[] = [
  { key: 'date', header: 'التاريخ', render: (d) => <Code>{fmtDate(d.date)}</Code> },
  { key: 'kind', header: 'اليوم', render: (d) => dayKindBadge(d.entry) },
  { key: 'facts', header: 'التفصيل', render: (d) => <span className="num">{dayFacts(d.entry, d.transition)}</span> },
]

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

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [month, setMonth] = useState<number | ''>('')
  const [face, setFace] = useState<'payroll' | 'billing'>('payroll')
  const [selectedContractId, setSelectedContractId] = useState<string>()

  const period = month === '' ? '' : `${YEAR}-${pad2(month)}`

  const requiredQuery = useRequiredHours({ period, face })
  const rosterQuery = useRosterHours({ period })
  // One month's transition-day trace is bounded (≤31 days); it stays unpaged while the
  // projection totals above remain server-owned.
  const transitionQuery = useTransitionDays(period ? { period, page: 1, limit: 500 } : undefined)
  const personsQuery = usePersons({})

  const nameById = useMemo(() => {
    const map = new Map<string, { name: string; jobNumber: string | undefined }>()
    for (const p of personsQuery.data?.rows ?? []) map.set(p.id, { name: p.name_ar, jobNumber: p.master_job_number ?? undefined })
    return map
  }, [personsQuery.data])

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
      const person = nameById.get(row.person_id)
      return {
        contractId: row.employment_contract_id,
        personId: row.person_id,
        name: person?.name ?? row.person_id,
        jobNumber: person?.jobNumber,
        requiredSeconds: row.required.seconds,
        rosterSeconds: rosterByContract.get(row.employment_contract_id),
        employedDays: row.employed_days,
        breakdown: row.breakdown,
      }
    }),
    [requiredQuery.data, rosterByContract, nameById],
  )

  const selected = population.find((p) => p.contractId === selectedContractId) ?? population[0]
  const selectedPhDays = selected ? selected.breakdown.filter((d) => d.day_kind === 'public_holiday').length : 0

  const totalRowCount = requiredQuery.data?.total_row_count ?? 0
  const totalRequired = projectionTotal(requiredQuery.data?.totals, 'required_seconds_total', 'required_seconds', 'total_required_seconds')
  const totalRoster = projectionTotal(rosterQuery.data?.totals, 'roster_seconds_total', 'roster_seconds', 'total_roster_seconds')
  const affectedByPH = projectionTotal(requiredQuery.data?.totals, 'public_holiday_affected_count', 'affected_by_public_holiday', 'public_holiday_count')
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
          <Code className="text-slate-400">{p.jobNumber ?? p.personId}</Code>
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
      total: (_rs, totals) => <Num kind="hours" value={projectionTotal(totals, 'required_seconds_total', 'required_seconds', 'total_required_seconds') / 3600} tone="total" suffix=" " />,
    },
    {
      key: 'roster', header: 'roster_hours', sub: 'PH-inclusive', numeric: true,
      render: (p) => (p.rosterSeconds === undefined ? <span className="text-slate-300">—</span> : <Num kind="hours" value={p.rosterSeconds / 3600} suffix=" " />),
      total: (_rs, totals) => <Num kind="hours" value={projectionTotal(totals, 'roster_seconds_total', 'roster_seconds', 'total_roster_seconds') / 3600} tone="total" suffix=" " />,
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
      total: (_rs, totals) => <Num kind="hours" value={(projectionTotal(totals, 'roster_seconds_total', 'roster_seconds', 'total_roster_seconds') - projectionTotal(totals, 'required_seconds_total', 'required_seconds', 'total_required_seconds')) / 3600} tone="total" />,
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
            <select
              className="text-xs font-bold bg-transparent border-0 focus:ring-0 focus:outline-none text-slate-800 p-0 cursor-pointer"
              value={month}
              onChange={(e) => setMonth(e.target.value === '' ? '' : Number(e.target.value))}
            >
              <option value="">اختر شهراً…</option>
              {MONTHS_AR.map((m, i) => <option key={m} value={i + 1}>{m} {YEAR}</option>)}
            </select>
          </Control>
          <Control label="الوجه">
            <Segmented
              value={face}
              onChange={setFace}
              options={[{ value: 'payroll', label: 'الرواتب' }, { value: 'billing', label: 'الفوترة' }]}
            />
          </Control>
          <Badge tone="purple" dot>مشتق — غير مخزَّن</Badge>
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
        title={`المطلوب و roster_hours — ${month === '' ? '—' : `${MONTHS_AR[month - 1]} ${YEAR}`}`}
        icon={<Sigma className="w-4 h-4" />}
        refId="PRD-INV-22"
        dense
        footer={<span className="text-[10px] text-slate-500">محسوب عن <span className="num font-bold text-slate-700">{totalRowCount}</span> موظف</span>}
      >
        {month === '' ? (
          <EmptyState title="اختر شهراً" hint="يعرض هذا الجدول المطلوب و roster_hours للفترة المختارة، محسوبَين من الخادم." />
        ) : (
          <DataTable
            cols={cols}
            rows={population}
            rowKey={(p) => p.contractId}
            onRowClick={(p) => setSelectedContractId(p.contractId)}
            selectedKey={selected?.contractId}
            totals={projectionTotals}
            totalRowCount={totalRowCount}
            footer
            countLabel="موظف"
            empty={requiredQuery.isPending ? 'جارٍ التحميل…' : 'لا توجد بيانات'}
          />
        )}
      </Card>

      {selected && (
        <Card
          title={`تفصيل الأيام — ${selected.name}`}
          icon={<ListTree className="w-4 h-4" />}
          refId="§2.4"
          actions={<span className="text-[10px] text-slate-400">اضغط صفاً آخر أعلاه للتبديل</span>}
          footer={<span className="text-[10px] text-slate-500">محسوب عن <span className="num font-bold text-slate-700">{dayRows.length}</span> يوم</span>}
        >
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-3">
            <ReadOnly label="المطلوب (الشهر) — PH-exclusive" value={<WhyThisNumber value={selected.requiredSeconds / 3600} kind="hours" steps={traceSteps} />} />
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
            : <DataTable cols={dayCols} rows={dayRows} rowKey={(d) => d.date} dense />}
        </Card>
      )}
    </Page>
  )
}
