import { useState } from 'react'
import { TESTIDS } from '../../testids'
import { Link } from 'react-router-dom'
import { LayoutDashboard, AlertTriangle, Building2, Filter, Users2, CalendarClock, ChevronLeft, ChevronRight } from 'lucide-react'
import { Page, Control, ControlSelect, EmptyState } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Num, Code } from '../../ui/Num'
import { Badge, type Tone } from '../../ui/Badge'
import { Drawer } from '../../ui/Modal'
import { IconButton } from '../../ui/Button'
import { Checkbox } from '../../ui/Field'
import { useSites, useDepartmentsOfSites } from '../../api/org'
import { usePayrollPeriods, type PayrollPeriodRow } from '../../api/payroll'
import { useApprovalStats } from '../../api/close'
import { QUEUE_KIND_AR } from '../../api/queues'
import { currentPeriod, shiftPeriod } from '../../lib/business-date'
import type { AccountingPeriodStatus, QueueKind } from '@tajwal/contracts'
import type { ScreenDef } from '../../nav/screens'
import { OPTION_PAGE, usePage } from '../../api/query-plumbing'

/**
 * P-1 «لوحة الدورة الشهرية» — WIRED (P5-T19). The matrix is `GET /payroll/periods`
 * (spec §4, §5 P-1); the department names resolve through the phase-1 catalogue
 * (`useSites` / `useDepartments`, `app/src/api/org.ts`) because a matrix row carries
 * `department_id` only.
 *
 * The prototype's `CYCLE_MATRIX` / `SITES` / `QUEUE_KINDS` / `siteById` / `EMPLOYEES`
 * and its `historyCell()` prior-month synthesis are DELETED, not commented out
 * (CONVENTIONS §6, PD-6 keeps the approved markup). Every blocking count is the
 * server's `{kind, owner_role, count}` (A-19); the count links to T-7 filtered by the
 * served `kind` (`/attendance/queues`, `screens.ts:107`) and shows the server-resolved
 * `owner_role` verbatim. The target-day alert is a Callout, never a lock (§5.5.9,
 * FR-WFL-4); a `closed` month legitimately reads «مقفل» (DS-59). Every number renders
 * through `<Num>`/`<Code>` (DS-11/DS-51); the footer declares the envelope's
 * `total_row_count`, never `rows.length` (INV-9).
 *
 * P6-T15 adds phase-6's own per-department workflow counts (spec §5 «P-1»): a SINGLE
 * unfiltered `GET /approvals/stats` read (`app/src/api/close.ts`'s re-exported
 * `useApprovalStats`, landed on `./workflow.ts` by P6-T12 — never redefined here),
 * indexed by `departments[].department_id` so every matrix row's `sla_breaches` /
 * `blocking_queue_items` cell is one lookup rather than one call per row. CONVENTIONS
 * §6: a department absent from the response, or the read failing outright, renders «—»
 * — never `0`, which would claim "no breaches" about a department that was never read.
 */

/** One `department × month` cell joined to its catalogue names for display. */
type MatrixRow = PayrollPeriodRow & {
  departmentName: string
  siteName: string
  siteTone: Tone
}

/** `SiteRow.tone` is a free string on the wire; a value outside the palette falls back. */
const TONES: readonly Tone[] = ['slate', 'blue', 'emerald', 'red', 'amber', 'purple', 'orange', 'cyan', 'pink']
function asTone(value: string | null | undefined): Tone {
  return (TONES as readonly string[]).includes(value ?? '') ? (value as Tone) : 'slate'
}

const STATE_LABEL: Record<AccountingPeriodStatus, string> = {
  open: 'مفتوح',
  proposed: 'مقترح للإقفال',
  closed: 'مقفل',
  reopened: 'معاد فتحه',
}
const STATE_TONE: Record<AccountingPeriodStatus, Tone> = {
  open: 'red',
  proposed: 'amber',
  closed: 'emerald',
  reopened: 'purple',
}
const STATE_HINT: Record<AccountingPeriodStatus, string> = {
  open: 'قيد التجميع — لم يُقترح بعد',
  proposed: 'اقتُرح — بانتظار اعتماد محطة ثانية',
  closed: 'معتمد ومجمَّد',
  reopened: 'أُعيد فتحه بسبب موثَّق',
}

/** T-7's filter link for one blocking kind — the only route a blocking count opens. */
function queuesHref(kind: QueueKind): string {
  return `/attendance/queues?kind=${kind}`
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [windowTo, setWindowTo] = useState(() => currentPeriod())
  const [siteFilter, setSiteFilter] = useState('all')
  const [lateOnly, setLateOnly] = useState(false)
  const [selected, setSelected] = useState<MatrixRow | null>(null)
  const { page, limit, setPage, resetPage } = usePage()

  const sitesQuery = useSites(undefined, OPTION_PAGE)
  const sites = sitesQuery.data?.rows ?? []
  // P5-FIX-11: «all sites» needs every site's catalogue — the matrix rows span them.
  const catalogueSiteIds = siteFilter !== 'all' ? [siteFilter] : sites.map((s) => s.id)
  const departments = useDepartmentsOfSites(catalogueSiteIds)

  // R02-008: the served earliest-data month floors the window. The request keeps the
  // natural [windowTo − 2, windowTo] range (so a first paint before the floor is known
  // still shows the default three months); the DISPLAYED window, the pager and the rows
  // are clamped to the floor, so a month with no payroll data is never offered.
  const queryFrom = shiftPeriod(windowTo, -2)
  const periodsQuery = usePayrollPeriods({
    site: siteFilter !== 'all' ? siteFilter : undefined,
    from: queryFrom,
    to: windowTo,
    late: lateOnly,
    page,
    limit,
  })

  const current = currentPeriod()
  const servedFloorRaw = periodsQuery.data?.earliest_year_month ?? null
  // A floor in the future can never make a month reachable; clamp to the current month so
  // the window stays `from ≤ to`. No served floor (an older server, or an entity with no
  // data yet) means today's window: the current month and the two before it.
  const servedFloor =
    servedFloorRaw === null ? null : servedFloorRaw <= current ? servedFloorRaw : current
  const effectiveFloor = servedFloor ?? shiftPeriod(current, -2)
  const windowFrom = queryFrom < effectiveFloor ? effectiveFloor : queryFrom
  const floorWindowTo = shiftPeriod(effectiveFloor, 2)
  const minWindowTo = floorWindowTo > current ? current : floorWindowTo
  const atFloor = windowFrom <= effectiveFloor
  const atCurrent = windowTo >= current
  // Until the first answer there is no floor to step against; the control waits.
  const navReady = periodsQuery.data !== undefined

  const goPrev = () => {
    const candidate = shiftPeriod(windowTo, -3)
    setWindowTo(candidate < minWindowTo ? minWindowTo : candidate)
    resetPage()
  }
  const goNext = () => {
    const candidate = shiftPeriod(windowTo, 3)
    setWindowTo(candidate > current ? current : candidate)
    resetPage()
  }

  const departmentIndex = departments.byId
  const siteIndex = new Map(sites.map((s) => [s.id, s]))

  // P6-T15 — one unfiltered read for the whole matrix (spec §5 P-1), indexed by
  // department_id; a department absent here, or the read failing, renders «—» below.
  const statsQuery = useApprovalStats()
  const statsFailed = statsQuery.isError
  const statsByDepartment = new Map(
    (statsQuery.data?.departments ?? []).map((d) => [d.department_id, d] as const),
  )

  const cells = periodsQuery.data?.rows ?? []
  const joined: MatrixRow[] = cells.map((cell) => {
    const department = departmentIndex.get(cell.department_id)
    const site = department ? siteIndex.get(department.site_id) : undefined
    return {
      ...cell,
      departmentName: department?.name_ar ?? '—',
      siteName: site?.name_ar ?? '',
      siteTone: asTone(site?.tone),
    }
  })

  // `late` is not an accepted wire key on the strict periods schema. Keep the checkbox
  // as a local projection of the served alert field; the normal matrix remains paged.
  // R02-008: drop any month before the earliest-data floor even if a caller asked for it
  // — the server already does, and this keeps the rule visible on the client too.
  const floorCells = servedFloor ? joined.filter((row) => row.year_month >= servedFloor) : joined
  const rows = lateOnly ? floorCells.filter((row) => row.alert) : floorCells

  const totalCells = lateOnly ? rows.length : periodsQuery.data?.total_row_count ?? 0
  const closedN = periodsQuery.data?.totals?.closed_count ?? 0
  const proposedN = periodsQuery.data?.totals?.proposed_count ?? 0
  const openN = periodsQuery.data?.totals?.open_count ?? 0
  const lateN = periodsQuery.data?.totals?.late_count ?? 0

  const nameCol: Col<MatrixRow> = {
    key: 'dept',
    header: 'القسم',
    sticky: true,
    width: '220px',
    render: (r) => (
      <div className="min-w-0">
        <div className="font-bold text-slate-800 truncate">{r.departmentName}</div>
        {r.siteName && (
          <Badge tone={r.siteTone} className="mt-0.5">
            {r.siteName}
          </Badge>
        )}
      </div>
    ),
  }

  const monthCol: Col<MatrixRow> = {
    key: 'month',
    header: 'الشهر',
    align: 'center',
    width: '110px',
    render: (r) => <Code className="text-slate-600">{r.year_month}</Code>,
  }

  const statusCol: Col<MatrixRow> = {
    key: 'status',
    header: 'الحالة',
    align: 'center',
    width: '130px',
    render: (r) => <Badge tone={STATE_TONE[r.status]}>{STATE_LABEL[r.status]}</Badge>,
  }

  // P6-T15 — spec §5 P-1: "the blocking-queue counts and SLA breaches per department",
  // from `GET /approvals/stats` (phase 6's own department-level aggregate) — NEVER the
  // matrix cell's own by-KIND `blocking[]` (phase 5, joined below in `blockingCol`).
  const slaBreachesCol: Col<MatrixRow> = {
    key: 'sla_breaches',
    header: 'خروقات SLA',
    align: 'center',
    width: '100px',
    render: (r) => {
      const stat = statsByDepartment.get(r.department_id)
      if (statsFailed || !stat) return <span className="text-slate-300">—</span>
      return <Num value={stat.sla_breaches} kind="int" tone={stat.sla_breaches > 0 ? 'bad' : 'good'} />
    },
  }

  const blockingQueueItemsCol: Col<MatrixRow> = {
    key: 'blocking_queue_items',
    header: 'عناصر حاجبة (طابور)',
    align: 'center',
    width: '110px',
    render: (r) => {
      const stat = statsByDepartment.get(r.department_id)
      if (statsFailed || !stat) return <span className="text-slate-300">—</span>
      return <Num value={stat.blocking_queue_items} kind="int" tone={stat.blocking_queue_items > 0 ? 'bad' : 'good'} />
    },
  }

  const blockingCol: Col<MatrixRow> = {
    key: 'blocking',
    header: 'الحجب — بالنوع والمالك',
    render: (r) =>
      r.blocking.length === 0 ? (
        <span className="text-slate-300">—</span>
      ) : (
        <div className="flex flex-col gap-0.5">
          {r.blocking.map((b) => (
            <Link
              data-testid={TESTIDS.p1.followQueue}
              key={b.kind}
              to={queuesHref(b.kind)}
              className="inline-flex items-center gap-1.5 hover:underline"
            >
              <Badge tone="red">{QUEUE_KIND_AR[b.kind]}</Badge>
              <Num value={b.count} kind="int" bold />
              <span>{b.owner_role_name_ar ?? '—'}</span>
              <span className="text-slate-500">{b.subject ?? '—'}</span>
            </Link>
          ))}
        </div>
      ),
  }

  const alertCol: Col<MatrixRow> = {
    key: 'alert',
    header: 'التنبيه',
    align: 'center',
    width: '120px',
    render: (r) =>
      r.alert ? (
        <span className="inline-flex items-center gap-1 text-amber-700 font-bold">
          <AlertTriangle className="w-3 h-3" />
          <Num value={r.days_late} kind="int" />ي
        </span>
      ) : (
        <span className="text-slate-300">—</span>
      ),
  }

  const cols = [nameCol, monthCol, statusCol, slaBreachesCol, blockingQueueItemsCol, blockingCol, alertCol]

  return (
    <Page
      screen={screen}
      icon={<LayoutDashboard className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="نطاق الأشهر">
            <IconButton
              data-testid={TESTIDS.p1.prevMonths}
              aria-label="الأشهر السابقة"
              title="الأشهر السابقة"
              disabled={!navReady || atFloor}
              icon={<ChevronRight className="w-3.5 h-3.5" />}
              onClick={goPrev}
            />
            <span className="inline-flex items-center gap-1 px-0.5 text-xs font-bold text-slate-700">
              <Code className="text-slate-700">{windowFrom}</Code>
              <span className="text-slate-400">→</span>
              <Code className="text-slate-700">{windowTo}</Code>
            </span>
            <IconButton
              data-testid={TESTIDS.p1.nextMonths}
              aria-label="الأشهر التالية"
              title="الأشهر التالية"
              disabled={atCurrent}
              icon={<ChevronLeft className="w-3.5 h-3.5" />}
              onClick={goNext}
            />
          </Control>
          <Control label="الموقع">
            <ControlSelect data-testid={TESTIDS.p1.siteFilter} value={siteFilter} onChange={(e) => { setSiteFilter(e.target.value); resetPage() }}>
              <option value="all">كل المواقع</option>
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name_ar}
                </option>
              ))}
            </ControlSelect>
          </Control>
          <Control>
            <Checkbox
              data-testid={TESTIDS.p1.lateOnly}
              checked={lateOnly}
              onChange={(e) => { setLateOnly(e.target.checked); resetPage() }}
              label={
                <span className="flex items-center gap-1">
                  <Filter className="w-3 h-3" />
                  الأقسام المتأخرة
                </span>
              }
            />
          </Control>
          <div className="flex items-center gap-2 mr-auto flex-wrap">
            {(['open', 'proposed', 'closed', 'reopened'] as AccountingPeriodStatus[]).map((s) => (
              <span key={s} className="flex items-center gap-1 text-[10px] text-slate-500">
                <Badge tone={STATE_TONE[s]}>{STATE_LABEL[s]}</Badge>
                {STATE_HINT[s]}
              </span>
            ))}
          </div>
        </>
      }
    >
      {periodsQuery.isError && (
        <Callout tone="red" title="تعذّر تحميل مصفوفة الفترات">
          {periodsQuery.error.messageAr || periodsQuery.error.messageEn}
        </Callout>
      )}

      <div className="grid grid-cols-2 md:grid-cols-4 gap-2 shrink-0">
        <KpiCard
          label="أقسام مقفلة"
          value={<Num value={closedN} kind="int" />}
          tone="emerald"
          icon={<Building2 className="w-4 h-4" />}
          context={<RowCount n={totalCells} label="خلية فترة" />}
        />
        <KpiCard
          label="مقترحة للإقفال"
          value={<Num value={proposedN} kind="int" />}
          tone="amber"
          icon={<Building2 className="w-4 h-4" />}
          context={<RowCount n={totalCells} label="خلية فترة" />}
        />
        <KpiCard
          label="مفتوحة"
          value={<Num value={openN} kind="int" tone={openN > 0 ? 'bad' : 'plain'} />}
          tone="red"
          icon={<Building2 className="w-4 h-4" />}
          context={<RowCount n={totalCells} label="خلية فترة" />}
        />
        <KpiCard
          label="متأخرة عن اليوم المستهدف"
          value={<Num value={lateN} kind="int" tone={lateN > 0 ? 'bad' : 'plain'} />}
          tone="orange"
          icon={<CalendarClock className="w-4 h-4" />}
          context={<RowCount n={totalCells} label="خلية فترة" />}
        />
      </div>

      <div className="shrink-0 hidden md:block">
        <Card
          title="مصفوفة الأقسام × الأشهر"
          icon={<Users2 className="w-3.5 h-3.5" />}
          refId="§5.5.9 · §5.6"
          bodyClass="p-0"
          footer={(
            <div className="flex items-center justify-between gap-3">
              <RowCount n={totalCells} label="خلية فترة" />
              <Pager data-testid={TESTIDS.p1.pager} page={page} limit={limit} totalRowCount={totalCells} onPage={setPage} />
            </div>
          )}
        >
          {rows.length === 0 && !periodsQuery.isLoading ? (
            <div className="p-3">
              <EmptyState
                icon={<Building2 className="w-4 h-4" />}
                title="لا خلايا في هذا النطاق"
                hint="وسّع الموقع أو الفترة — القراءة لا تُنشئ صف فترة."
              />
            </div>
          ) : (
            <DataTable rowTestId={TESTIDS.p1.row} cols={cols} rows={rows} rowKey={(r) => `${r.department_id}::${r.year_month}`} onRowClick={(r) => setSelected(r)} selectedKey={selected ? `${selected.department_id}::${selected.year_month}` : undefined} totals={periodsQuery.data?.totals} totalRowCount={totalCells} />
          )}
        </Card>
      </div>

      {/* Dual — collapses to a touch list at the breakpoint (never a separate screen, PRD §6.0). */}
      <div className="shrink-0 md:hidden space-y-2">
        {rows.map((r) => {
          const stat = statsFailed ? undefined : statsByDepartment.get(r.department_id)
          return (
          <button
            key={`${r.department_id}::${r.year_month}`}
            data-testid={TESTIDS.p1.openPeriod}
            data-row-key={`${r.department_id}:${r.year_month}`}
            onClick={() => setSelected(r)}
            className="w-full text-right bg-white border border-slate-200 rounded p-3 min-h-[44px] shadow-sm"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="font-bold text-sm text-slate-800 truncate">{r.departmentName}</div>
                <div className="mt-1 flex items-center gap-1.5">
                  {r.siteName && <Badge tone={r.siteTone}>{r.siteName}</Badge>}
                  <Code className="text-[10px] text-slate-500">{r.year_month}</Code>
                </div>
              </div>
              <Badge tone={STATE_TONE[r.status]}>{STATE_LABEL[r.status]}</Badge>
            </div>
            <div className="flex items-center gap-3 mt-1.5 text-[10px] text-slate-500">
              <span className="flex items-center gap-1">
                خروقات SLA: {stat ? <Num value={stat.sla_breaches} kind="int" /> : <span className="text-slate-300">—</span>}
              </span>
              <span className="flex items-center gap-1">
                عناصر حاجبة: {stat ? <Num value={stat.blocking_queue_items} kind="int" /> : <span className="text-slate-300">—</span>}
              </span>
            </div>
            <div className="flex items-center justify-between mt-2 text-[11px]">
              <span className="flex flex-wrap items-center gap-1.5">
                {r.blocking.map((b) => (
                  <Link key={b.kind} data-testid={TESTIDS.p1.followQueue} to={queuesHref(b.kind)} className="inline-flex items-center gap-1">
                    <Badge tone="red">{QUEUE_KIND_AR[b.kind]}</Badge>
                    <Num value={b.count} kind="int" />
                    <span className="flex min-w-0 flex-col text-right">
                      <span className="font-semibold">{b.owner_role_name_ar ?? '—'}</span>
                      <span className="max-w-[10rem] truncate text-slate-500">{b.subject ?? '—'}</span>
                    </span>
                  </Link>
                ))}
              </span>
              {r.alert && (
                <span className="text-amber-700 font-bold flex items-center gap-0.5">
                  <AlertTriangle className="w-3 h-3" />
                  <Num value={r.days_late} kind="int" />ي
                </span>
              )}
            </div>
          </button>
          )
        })}
      </div>

      <Drawer
        data-testid={TESTIDS.p1.drawer}
        open={!!selected}
        onClose={() => setSelected(null)}
        title={selected ? `${selected.departmentName} — ${selected.year_month}` : ''}
        icon={<Building2 className="w-4 h-4" />}
      >
        {selected && (
          <>
            <div className="grid grid-cols-2 gap-2">
              <div className="border border-slate-200 rounded p-2.5">
                <div className="micro">الحالة</div>
                <div className="mt-1">
                  <Badge tone={STATE_TONE[selected.status]}>{STATE_LABEL[selected.status]}</Badge>
                </div>
              </div>
              <div className="border border-slate-200 rounded p-2.5">
                <div className="micro">اليوم المستهدف</div>
                <div className="text-lg font-bold mt-0.5">
                  {selected.target_day === null ? <span className="text-slate-300">—</span> : <Num value={selected.target_day} kind="int" />}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="border border-slate-200 rounded p-2.5">
                <div className="micro">خروقات SLA (GET /approvals/stats)</div>
                <div className="text-lg font-bold mt-0.5">
                  {statsFailed || !statsByDepartment.get(selected.department_id) ? (
                    <span className="text-slate-300 text-sm">—</span>
                  ) : (
                    <Num value={statsByDepartment.get(selected.department_id)?.sla_breaches ?? 0} kind="int" tone="bad" />
                  )}
                </div>
              </div>
              <div className="border border-slate-200 rounded p-2.5">
                <div className="micro">عناصر حاجبة (GET /approvals/stats)</div>
                <div className="text-lg font-bold mt-0.5">
                  {statsFailed || !statsByDepartment.get(selected.department_id) ? (
                    <span className="text-slate-300 text-sm">—</span>
                  ) : (
                    <Num value={statsByDepartment.get(selected.department_id)?.blocking_queue_items ?? 0} kind="int" tone="bad" />
                  )}
                </div>
              </div>
            </div>

            {selected.alert && (
              <Callout tone="amber" title="متأخر عن اليوم المستهدف" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
                متأخر <Num value={selected.days_late} kind="int" bold /> يوم عن اليوم{' '}
                <Num value={selected.target_day ?? 0} kind="int" /> من الشهر — تنبيه وليس قفلاً
                تلقائياً (§5.5.9)، والسبب الغالب طوابير حاجبة لم تُحل بعد.
              </Callout>
            )}

            <div>
              <div className="text-[11px] font-bold text-slate-700 mb-1.5">
                ما الذي يحجب الإقفال، ومن يملكه (A-19)
              </div>
              {selected.blocking.length === 0 ? (
                <EmptyState
                  icon={<Building2 className="w-4 h-4" />}
                  title="لا عناصر حاجبة"
                  hint="القسم جاهز لاقتراح الإقفال — تابع من P-11."
                />
              ) : (
                <DataTable rowTestId={TESTIDS.p1.row}
                  cols={[
                    {
                      key: 'kind',
                      header: 'نوع الطابور',
                      render: (b) => <Badge tone="red">{QUEUE_KIND_AR[b.kind]}</Badge>,
                    },
                    {
                      key: 'owner',
                      header: 'المالك',
                      render: (b) => <span>{b.owner_role_name_ar ?? '—'}</span>,
                    },
                    {
                      key: 'subject',
                      header: 'البند',
                      render: (b) => <span>{b.subject ?? '—'}</span>,
                    },
                    {
                      key: 'count',
                      header: 'العدد',
                      numeric: true,
                      render: (b) => <Num value={b.count} kind="int" bold />,
                    },
                    {
                      key: 'open',
                      header: 'متابعة',
                      render: (b) => (
                        <Link
                          data-testid={TESTIDS.p1.followQueue}
                          to={queuesHref(b.kind)}
                          className="inline-flex items-center gap-1 text-[10px] font-bold text-blue-700 hover:underline"
                        >
                          T-7 — الطوابير
                        </Link>
                      ),
                    },
                  ]}
                  rows={selected.blocking}
                  rowKey={(b) => b.kind}
                  footer
                  countLabel="نوع حاجب"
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
