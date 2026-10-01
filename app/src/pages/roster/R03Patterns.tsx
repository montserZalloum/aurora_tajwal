import { useMemo, useState } from 'react'
import { TESTIDS } from '../../testids'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Grid3x3, GitMerge, AlertTriangle, Filter, UserRound, RefreshCw, X, Plus } from 'lucide-react'
import { Page, Control, ControlSelect } from '../../ui/Page'
import { MonthPicker } from '../../ui/MonthPicker'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Num, Code } from '../../ui/Num'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Field, Textarea } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { fmtDate, fmtDateTime, DAYS_AR } from '../../lib/format'
import { cn } from '../../lib/utils'
import {
  DAY_KIND_AR,
  useCycle,
  useMarkPatternDuplicate,
  usePatternDays,
  usePatternDuplicates,
  usePatterns,
} from '../../api/rostering'
import type { DuplicateCandidate, PatternRow, StoredPeriodKind } from '../../api/rostering'
import { patternListResponseSchema, type PatternDayRow } from '@tajwal/contracts'
import { useSites } from '../../api/org'
import { useDepartmentNames, usePatternNames, usePersonNames, useShiftTypeNames } from '../../api/name-resolvers'
import { useMe } from '../../api/auth'
import type { ScreenDef } from '../../nav/screens'
import { OPTION_PAGE, usePage } from '../../api/query-plumbing'
import { PatternEditor, PatternDayEditor } from './R03/PatternEditor'

/**
 * R-3 «سجل الأنماط» — wired to `app/src/api/rostering.ts` (P2-T12; phase-2 spec §4, §5,
 * §2.7; gate.md §3 check 4; BR-14, FR-ROS-9).
 *
 * BR-14: a pattern code is not a key. Identity is `(code, site/department, period)`, so
 * «الفترة» is the first, mandatory control — a query without one is `422
 * PatternScopeRequired`, shown here rather than swallowed into an empty table. The
 * duplicates finder PROPOSES a pair whose days are cell-for-cell identical; marking one
 * sets `dedup_of_pattern_id` and moves NOTHING — no assignment, no member, no hours.
 * PD-619 adds authoring for holders of `rostering.pattern.write`; generated days stay locked.
 */

const PERIOD_KIND_LABELS: Record<StoredPeriodKind, string> = {
  yearly_plan: 'خطة سنوية',
  monthly_slice: 'شريحة شهرية',
  date_range: 'مدى تواريخ',
  cycle: 'دورة مستمرة',
}

/** `[first day of period, first day of the next month)` — `GET /patterns/{id}/days` is half-open. */
function monthBounds(period: string): { from: string; to: string } {
  const [y, m] = period.split('-').map(Number)
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
  return { from: `${period}-01`, to: `${next}-01` }
}

/** DAYS_AR is indexed like `Date#getDay()` (0 = Sunday). */
const weekdayAr = (iso: string) => DAYS_AR[new Date(`${iso}T00:00:00Z`).getUTCDay()]

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="text-[11px]">
      <div className="text-slate-400">{label}</div>
      <div className="font-bold text-slate-700">{children}</div>
    </div>
  )
}

/**
 * One pattern's origin, scope and days in the selected month. Only authored patterns expose
 * edit controls; generated days belong to their cycle (R-2).
 */
function PatternDetailsModal({
  pattern, period, siteName, canWrite, onEdit, onEditDays, onClose,
}: {
  pattern: PatternRow | null
  period: string
  siteName: (id: string) => string
  canWrite: boolean
  onEdit: () => void
  onEditDays: (days: PatternDayRow[]) => void
  onClose: () => void
}) {
  const navigate = useNavigate()
  const me = useMe()
  const canOpenCycles = me.data === undefined || me.data.permissions.includes('rostering.cycle.read')

  const cycleQuery = useCycle(pattern?.generated_from_cycle_id ?? undefined)
  const departmentNames = useDepartmentNames(pattern?.scope_department_id ? [pattern.scope_department_id] : [])
  const personNames = usePersonNames(pattern?.person_id ? [pattern.person_id] : [])
  const relatedPatternIds = pattern
    ? [pattern.sliced_from_pattern_id, pattern.dedup_of_pattern_id].filter((id): id is string => !!id)
    : []
  const patternNames = usePatternNames(relatedPatternIds)

  const bounds = period ? monthBounds(period) : undefined
  const daysQuery = usePatternDays(pattern?.id, bounds ?? {})
  const days = daysQuery.data?.rows ?? []
  const shiftIds = useMemo(
    () => Array.from(new Set((daysQuery.data?.rows ?? []).flatMap((d) => (d.shift_type_id ? [d.shift_type_id] : [])))),
    [daysQuery.data?.rows],
  )
  const shiftNames = useShiftTypeNames(shiftIds)

  return (
    <Modal
      data-testid={TESTIDS.r3.detailsDialog}
      open={!!pattern}
      onClose={onClose}
      title={pattern ? `${pattern.name_ar} — ${pattern.code}` : ''}
      icon={<Grid3x3 className="w-4 h-4" />}
      refId="BR-14"
      width="max-w-3xl"
      footer={<>
        {canWrite && pattern?.authored && <>
          <Button data-testid={TESTIDS.r3.edit} variant="secondary" onClick={onEdit}>تعديل البيانات</Button>
          <Button data-testid={TESTIDS.r3.editDays} variant="secondary" onClick={() => onEditDays(days)}>تحرير الأيام</Button>
        </>}
        <Button data-testid={TESTIDS.dialog.confirm} variant="primary" onClick={onClose}>إغلاق</Button>
      </>}
    >
      {pattern && (
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-3">
            <Detail label="الموقع">{siteName(pattern.scope_site_id)}</Detail>
            <Detail label="النطاق">
              {pattern.scope_department_id === null
                ? 'كل أقسام الموقع'
                : departmentNames.byId.get(pattern.scope_department_id) ?? '—'}
            </Detail>
            <Detail label="نوع الفترة">{PERIOD_KIND_LABELS[pattern.period_kind]}</Detail>
            <Detail label="الفترة الفعّالة"><Code>{fmtDate(pattern.period_start)}</Code> – <Code>{fmtDate(pattern.period_end)}</Code></Detail>
            <Detail label="المنشأ">
              {pattern.authored ? (
                'مؤلَّف يدوياً'
              ) : (
                <span className="inline-flex items-center gap-1.5 flex-wrap">
                  مولَّد من دورة «{cycleQuery.data?.name_ar ?? '…'}»
                  {cycleQuery.data?.code && <Code>{cycleQuery.data.code}</Code>}
                  {canOpenCycles && pattern.generated_from_cycle_id && (
                    <button
                      data-testid={TESTIDS.r3.openCycle}
                      type="button"
                      className="text-[10px] text-blue-700 hover:underline font-bold"
                      onClick={() => navigate(`/roster/cycles?cycle=${encodeURIComponent(pattern.generated_from_cycle_id!)}`)}
                    >
                      فتح الدورة
                    </button>
                  )}
                </span>
              )}
            </Detail>
            {pattern.crew_offset !== null && <Detail label="إزاحة الطاقم">{pattern.crew_offset} يوم</Detail>}
            {pattern.sliced_from_pattern_id && (
              <Detail label="مقتطع من">{patternNames.byId.get(pattern.sliced_from_pattern_id) ?? '—'}</Detail>
            )}
            {pattern.person_id && (
              <Detail label="نمط شخصي لـ">{personNames.byId.get(pattern.person_id) ?? '—'}</Detail>
            )}
            <Detail label="الحالة">
              {pattern.retired_at
                ? <Badge tone="slate">متقاعد منذ {fmtDate(pattern.retired_at)}</Badge>
                : pattern.dedup_of_pattern_id
                  ? <Badge tone="amber" dot>تكرار — {patternNames.byId.get(pattern.dedup_of_pattern_id) ?? '—'}</Badge>
                  : <Badge tone="emerald">أصلي</Badge>}
            </Detail>
            <Detail label="أُنشئ في">{fmtDateTime(pattern.created_at)}</Detail>
          </div>

          <div className="grid grid-cols-4 gap-2">
            <KpiCard label="ساعات الفترة" value={<Num value={pattern.period_seconds / 3600} kind="hours" />} tone="cyan" />
            <KpiCard label="أيام العمل" value={<Num value={pattern.work_days} kind="int" />} tone="blue" />
            <KpiCard label="أيام الراحة" value={<Num value={pattern.rest_days} kind="int" />} tone="slate" />
            <KpiCard label="أيام حد مقسومة" value={<Num value={pattern.boundary_split_days} kind="int" />} tone="amber" />
          </div>

          <div>
            <div className="lbl mb-1.5">أيام النمط في الشهر المختار</div>
            {daysQuery.isError ? (
              <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر تحميل أيام النمط">
                {daysQuery.error.messageAr || daysQuery.error.messageEn}
              </Callout>
            ) : days.length === 0 ? (
              <p className="text-[11px] text-slate-400">{daysQuery.isPending ? 'جارٍ التحميل…' : 'لا أيام لهذا النمط في الشهر المختار.'}</p>
            ) : (
              <div dir="ltr" className="grid grid-cols-7 gap-1.5">
                {days.map((d) => (
                  <div
                    key={d.date}
                    title={d.boundary_split ? 'يوم حد مقسوم بين طاقمين' : undefined}
                    className={cn(
                      'rounded border px-1 py-1.5 text-center space-y-0.5',
                      d.day_kind === 'rest' ? 'bg-slate-100 text-slate-500 border-slate-300'
                        : d.day_kind === 'public_holiday' ? 'bg-purple-50 text-purple-800 border-purple-200'
                        : 'bg-blue-50 text-blue-800 border-blue-200',
                      d.boundary_split && 'border-dashed border-amber-400',
                    )}
                  >
                    <div className="text-[9px] opacity-70">
                      <span className="font-semibold">{weekdayAr(d.date)}</span>
                      <span className="num mr-1">{d.date.slice(8, 10)}/{d.date.slice(5, 7)}</span>
                    </div>
                    <div className="text-[10px] font-bold truncate">
                      {d.day_kind === 'work' && d.shift_type_id
                        ? shiftNames.byId.get(d.shift_type_id) ?? '—'
                        : DAY_KIND_AR[d.day_kind]}
                    </div>
                    <div className="num text-[10px] font-semibold">{d.seconds > 0 ? <Num value={d.seconds / 3600} kind="hours" dp={0} /> : '—'}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </Modal>
  )
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  // `?site=&period=&cycle=` — R-2's «أنماط هذه الدورة» lands here already filtered.
  const [searchParams] = useSearchParams()
  const [period, setPeriod] = useState(() => searchParams.get('period') ?? '')
  const [siteFilter, setSiteFilter] = useState(() => searchParams.get('site') ?? '')
  const [cycleFilter, setCycleFilter] = useState(() => searchParams.get('cycle') ?? '')
  const { page, limit, setPage, resetPage } = usePage()
  const cycleQuery = useCycle(cycleFilter || undefined)
  const [detailsId, setDetailsId] = useState<string | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const [daysOpen, setDaysOpen] = useState(false)
  const [editingDays, setEditingDays] = useState<PatternDayRow[]>([])
  const me = useMe()
  const canWrite = me.data?.permissions.includes('rostering.pattern.write') ?? false

  const sitesQuery = useSites()
  const sites = sitesQuery.data?.rows ?? []
  const siteNameOf = (id: string) => sites.find((s) => s.id === id)?.name_ar ?? '—'

  // The cycle filter is applied to `rows` after the fetch (`usePatterns`), so it must see
  // every pattern of the period — a filter over one page would hide the rest.
  const patternsQuery = usePatterns(cycleFilter
    ? { period, site: siteFilter || undefined, cycle: cycleFilter, ...OPTION_PAGE }
    : { period, site: siteFilter || undefined, page, limit })
  const parsedPatterns = patternsQuery.data ? patternListResponseSchema.safeParse(patternsQuery.data) : null
  const patternData = parsedPatterns?.success ? parsedPatterns.data : undefined
  const patterns = patternData?.rows ?? []
  const detailsOf = patterns.find((p) => p.id === detailsId) ?? null
  const patternOf = (id: string) => patterns.find((p) => p.id === id)

  const duplicatesQuery = usePatternDuplicates({ period, site: siteFilter || undefined })
  const duplicates = duplicatesQuery.data?.rows ?? []

  const markDuplicate = useMarkPatternDuplicate()
  const patternNameOf = (id: string, projected?: string | null) =>
    projected ?? patternOf(id)?.name_ar ?? '—'

  const generatedCount = patternData?.totals.generated_count ?? 0
  const personalCount = patternData?.totals.personal_count ?? 0
  const totalHours = (patternData?.totals.period_seconds_total ?? 0) / 3600
  const duplicateCount = duplicatesQuery.data?.total_row_count ?? 0

  // ── mark a duplicate — a note a human leaves, nothing is merged (FR-ROS-9) ──
  const [markTarget, setMarkTarget] = useState<DuplicateCandidate | null>(null)
  const [markReason, setMarkReason] = useState('')

  function openMark(candidate: DuplicateCandidate) {
    markDuplicate.reset()
    setMarkReason('')
    setMarkTarget(candidate)
  }

  function confirmMark() {
    if (!markTarget) return
    markDuplicate.mutate(
      { id: markTarget.roster_pattern_id, otherId: markTarget.duplicate_of_pattern_id, reason: markReason.trim() || null },
      { onSuccess: () => setMarkTarget(null) },
    )
  }

  const cols: Col<PatternRow>[] = [
    { key: 'code', header: 'الكود', width: '90px', render: (p) => <Code className="font-bold text-blue-700">{p.code}</Code> },
    {
      key: 'name', header: 'الاسم', width: '220px',
      render: (p) => (
        <div className="flex items-center gap-1.5">
          <span className="font-bold text-slate-800">{p.name_ar}</span>
          {p.person_id && <Badge tone="purple">شخصي</Badge>}
        </div>
      ),
    },
    { key: 'site', header: 'الموقع', width: '130px', render: (p) => <Badge tone="blue">{siteNameOf(p.scope_site_id)}</Badge> },
    {
      key: 'period', header: 'الفترة الفعّالة', width: '150px',
      render: (p) => <span className="text-[11px]"><Code>{fmtDate(p.period_start)}</Code> – <Code>{fmtDate(p.period_end)}</Code></span>,
    },
    {
      key: 'origin', header: 'المنشأ', width: '80px', align: 'center',
      render: (p) => <Badge tone={p.authored ? 'purple' : 'blue'}>{p.authored ? 'مؤلَّف' : 'مولَّد'}</Badge>,
    },
    {
      key: 'hours', header: 'ساعات الفترة', sub: 'ساعة', numeric: true, width: '90px',
      render: (p) => <Num value={p.period_seconds / 3600} kind="hours" bold />,
    },
    {
      key: 'workdays', header: 'أيام العمل', numeric: true, width: '80px',
      // A leading space: `.textContent` concatenates cells with no gap, and the previous
      // ("ساعات الفترة") cell ends in a digit too — without this "200.0" + "25" reads as
      // one glued number, "200.025", to any digit-boundary check.
      render: (p) => <>{' '}<Num value={p.work_days} kind="int" bold /></>,
    },
    {
      key: 'status', header: 'الحالة', width: '150px',
      render: (p) => p.dedup_of_pattern_id
        ? (() => {
          const duplicate = patternOf(p.dedup_of_pattern_id)
          return <Badge tone="amber" dot>تكرار — {patternNameOf(p.dedup_of_pattern_id, duplicate?.name_ar)}{duplicate?.code && <Code className="mr-1">{duplicate.code}</Code>}</Badge>
        })()
        : <Badge tone="emerald">أصلي</Badge>,
    },
  ]

  return (
    <Page
      screen={screen}
      icon={<Grid3x3 className="w-4 h-4" />}
      actions={canWrite && <Button data-testid={TESTIDS.r3.addPattern} variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={() => setCreateOpen(true)}>نمط مؤلَّف جديد</Button>}
      toolbar={
        <>
          <Control label="الفترة">
            <MonthPicker data-testid={TESTIDS.r3.period} value={period} emptyLabel="اختر شهراً…" onChange={(p) => { resetPage(); setPeriod(p) }} />
          </Control>
          <Control label="الموقع">
            <ControlSelect data-testid={TESTIDS.r3.siteFilter} value={siteFilter} onChange={(e) => { resetPage(); setSiteFilter(e.target.value) }}>
              <option value="">كل المواقع</option>
              {sites.map((s) => <option key={s.id} value={s.id}>{s.name_ar}</option>)}
            </ControlSelect>
          </Control>
          {cycleFilter && (
            <Control label="الدورة">
              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-800">
                <RefreshCw className="w-3 h-3 text-blue-600" />
                {cycleQuery.data?.name_ar ?? '…'}
                <button
                  data-testid={TESTIDS.r3.clearCycle}
                  type="button"
                  aria-label="إزالة فلتر الدورة"
                  title="إزالة فلتر الدورة"
                  className="text-slate-400 hover:text-red-600"
                  onClick={() => { resetPage(); setCycleFilter('') }}
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            </Control>
          )}
          <span className="text-[10px] text-slate-400 flex items-center gap-1 mr-auto"><Filter className="w-3 h-3" />BR-14 — الفترة إلزامية لتحديد هوية النمط</span>
        </>
      }
    >
      <div className="grid grid-cols-4 gap-3 shrink-0">
        <KpiCard label="عدد الأنماط" value={<Num value={patternData?.total_row_count ?? 0} kind="int" />} icon={<Grid3x3 className="w-4 h-4" />} tone="blue" context={<span><Num value={generatedCount} kind="int" /> مولَّد · <Num value={personalCount} kind="int" /> شخصي</span>} />
        <KpiCard label="إجمالي ساعات الفترة" value={<Num value={totalHours} kind="hours" />} icon={<Grid3x3 className="w-4 h-4" />} tone="cyan" context="على كامل الفترة" />
        <KpiCard label="أزواج تكرار مكتشفة" value={<Num value={duplicateCount} kind="int" tone={duplicateCount ? 'bad' : 'good'} />} icon={<GitMerge className="w-4 h-4" />} tone={duplicateCount ? 'amber' : 'slate'} context="FR-ROS-9" />
        <KpiCard label="أنماط شخصية" value={<Num value={personalCount} kind="int" />} icon={<UserRound className="w-4 h-4" />} tone="purple" context="مُسنَدة لشخص واحد (B4)" />
      </div>

      <Card
        title="سجل الأنماط" icon={<Grid3x3 className="w-3.5 h-3.5" />} refId="BR-14" dense bodyClass="flex-1 min-h-0 overflow-auto"
        className="min-h-[280px] flex-1"
        footer={patternData && (
          <div className="flex items-center justify-between gap-3">
            <RowCount n={patternData.total_row_count} label="نمط" />
            {!cycleFilter && <Pager data-testid={TESTIDS.r3.pager} page={page} limit={limit} totalRowCount={patternData.total_row_count} onPage={setPage} />}
          </div>
        )}
      >
        {patternsQuery.isError || parsedPatterns?.success === false ? (
          <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر تحميل الأنماط" className="m-3">
            {patternsQuery.error?.messageAr || 'تعذّر التحقق من بيانات الأنماط' }
          </Callout>
        ) : (
          <DataTable rowTestId={TESTIDS.r3.row}
            cols={cols}
            rows={patterns}
            rowKey={(p) => p.id}
            onRowClick={(p) => setDetailsId(p.id)}
            totals={patternData?.totals}
            totalRowCount={patternData?.total_row_count}
            footer
            countLabel="نمط"
            empty={period ? (cycleFilter ? 'لا توجد أنماط مولَّدة من هذه الدورة في هذه الفترة' : 'لا توجد أنماط لهذه الفترة') : 'اختر الفترة لعرض الأنماط (BR-14)'}
          />
        )}
      </Card>

      <Card
        title="كاشف التكرار — أنماط تتحلّل إلى نفس تسلسل الأيام"
        icon={<GitMerge className="w-3.5 h-3.5" />}
        refId="FR-ROS-9"
        className="shrink-0"
        footer={<RowCount n={duplicatesQuery.data?.total_row_count ?? 0} label="زوج تكرار" />}
      >
        {duplicatesQuery.isError ? (
          <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر تحميل مكتشِف التكرار">
            {duplicatesQuery.error.messageAr || duplicatesQuery.error.messageEn}
          </Callout>
        ) : duplicates.length === 0 ? (
          <p className="text-[11px] text-slate-400">لا توجد أنماط متكررة ضمن هذه الفترة.</p>
        ) : (
          <div className="space-y-2">
            {duplicates.map((d) => {
              const patternName = patternNameOf(d.roster_pattern_id, d.pattern_name_ar)
              const duplicateName = patternNameOf(d.duplicate_of_pattern_id, d.duplicate_of_pattern_name_ar)
              return (
              <div key={d.roster_pattern_id} data-testid={TESTIDS.r3.duplicateRow} data-row-key={d.code} className="border border-amber-200 bg-amber-50/40 rounded p-2.5 flex items-center justify-between gap-3 flex-wrap">
                <div className="text-[11px] text-slate-700">
                  {/* A leading space: this block's own `.textContent` otherwise runs
                      straight into whatever precedes it with no gap — the card's own
                      "FR-ROS-9" refId badge for the first pair, the previous pair's
                      "تعليم كتكرار — A3" button for every pair after it — gluing a code
                      onto a digit or onto the code before it. */}
                  {' '}<span className="font-bold text-slate-800">{patternName}</span> <Code className="text-blue-700">{d.code}</Code>
                  <span className="text-slate-500 mx-1">يطابق خلية بخلية</span>
                  <span className="font-bold text-slate-800">{duplicateName}</span> <Code className="text-blue-700">{d.duplicate_of_code}</Code>
                  <span className="text-slate-400 mx-1">— يمسّ <Num value={d.assignment_count} kind="int" bold className="mx-0.5" /> إسناداً لو أُدمِج أحد النمطين يوماً</span>
                </div>
                <Button data-testid={TESTIDS.r3.markDuplicate} variant="secondary" icon={<GitMerge className="w-3.5 h-3.5" />} onClick={() => openMark(d)}>
                  تعليم كتكرار — {patternName} <Code>{d.code}</Code>
                </Button>
              </div>
              )
            })}
          </div>
        )}
      </Card>

      <PatternDetailsModal pattern={detailsOf} period={period} siteName={siteNameOf} canWrite={canWrite}
        onEdit={() => setEditOpen(true)} onEditDays={(days) => { setEditingDays(days); setDaysOpen(true) }}
        onClose={() => setDetailsId(null)} />
      {createOpen && <PatternEditor open pattern={null} period={period} site={siteFilter} sites={sites} onClose={() => setCreateOpen(false)} />}
      {editOpen && <PatternEditor open pattern={detailsOf} period={period} site={siteFilter} sites={sites} onClose={() => setEditOpen(false)} />}
      {daysOpen && <PatternDayEditor open pattern={detailsOf} period={period} days={editingDays} onClose={() => setDaysOpen(false)} />}

      <Modal
        data-testid={TESTIDS.r3.markDialog}
        open={!!markTarget}
        onClose={() => setMarkTarget(null)}
        title="تعليم نمط كتكرار"
        icon={<GitMerge className="w-4 h-4" />}
        refId="FR-ROS-9"
        footer={
          <>
            <Button data-testid={TESTIDS.dialog.cancel} variant="ghost" onClick={() => setMarkTarget(null)}>إلغاء</Button>
            <Button data-testid={TESTIDS.r3.confirmMark} variant="primary" onClick={confirmMark} disabled={markDuplicate.isPending}>تعليم</Button>
          </>
        }
      >
        {markDuplicate.isError && (
          <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر تعليم التكرار">
            {markDuplicate.error.messageAr || markDuplicate.error.messageEn}
          </Callout>
        )}
        <p className="text-[11px] text-slate-600 leading-relaxed">
          سيُعلَّم {patternNameOf(markTarget?.roster_pattern_id ?? '', markTarget?.pattern_name_ar)} <Code>{markTarget?.code}</Code> كتكرار من {patternNameOf(markTarget?.duplicate_of_pattern_id ?? '', markTarget?.duplicate_of_pattern_name_ar)} <Code>{markTarget?.duplicate_of_code}</Code> — هذا سجل `dedup_of_pattern_id` وحده،
          لا يُنقل أي إسناد ولا يُدمَج نمط في آخر. الدمج قرار عن من يعمل ماذا؛ التكرار ملاحظة يتركها إنسان للإنسان التالي (FR-ROS-9).
        </p>
        <Field label="سبب (اختياري)" hint="يُحفظ مع الملاحظة إن أُدخل">
          <Textarea data-testid={TESTIDS.r3.markReason} value={markReason} onChange={(e) => setMarkReason(e.target.value)} placeholder="مثال: تأكدنا من تطابق التسلسل خلية بخلية بعد مراجعة السجلات" />
        </Field>
      </Modal>
    </Page>
  )
}
