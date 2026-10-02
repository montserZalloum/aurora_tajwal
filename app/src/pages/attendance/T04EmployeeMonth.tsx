import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { TESTIDS } from '../../testids'
import { UserCheck, CalendarDays, AlertTriangle, Search, MoonStar, Lock, Scale } from 'lucide-react'
import { Page, Control, EmptyState } from '../../ui/Page'
import { Segmented } from '../../ui/Tabs'
import { Card, Callout } from '../../ui/Card'
import { Button } from '../../ui/Button'
import { Badge, type Tone } from '../../ui/Badge'
import { Num, Code } from '../../ui/Num'
import { Field, Stat } from '../../ui/Field'
import { Drawer } from '../../ui/Modal'
import type { ScreenDef } from '../../nav/screens'
import {
  ATTENDANCE_DAY_STATUS_AR,
  Hours,
  LATENESS_NOT_ASSESSED_REASON_AR,
  QUEUE_KIND_LABEL_AR,
  type AttendanceDayFact,
  type AttendanceDayStatus,
  type AttendanceMonthSummary,
  type AttendanceSegment,
  type AttendanceType,
  type ConcurrencyCheckKind,
  type LatenessFact,
  type PersonDayTotal,
  type PersonMonthDayCell,
  type QueueKind,
  type SecondsObject,
} from '@tajwal/contracts'
import { usePersonMonth, PERSON_DAY_ALERT_AR, type PersonMonthContractStrip } from '../../api/attendance'
import { usePersonDay } from '../../api/classification'
import { useApprovalDayPath } from '../../api/approval-routing'
import { useMe } from '../../api/auth'
import { PersonPicker, type PersonRef } from '../../ui/PersonPicker'
import { ApprovalPath } from '../../ui/ApprovalPath'
import { ApprovalChanges } from '../../ui/ApprovalChanges'
import { MonthPicker } from '../../ui/MonthPicker'
import { currentPeriod, toBusinessDateTimeLocal } from '../../lib/business-date'
/**
 * PD-673 R1 — `origin` answers «who vouches for this person's time» (`segment.ts:22-25`) and it
 * is the reason a segment is shown at all. Its ONE vocabulary lives in `lib/segment-origin.ts`,
 * imported here and by T-1/T-6/T-8 and the two portals: four copies of one map are four
 * chances to disagree about the same word. The enum key, the pairing rule that produced a row
 * (`pairing_method`, the *how*) and the row's own `pair_id` are still never rendered.
 */
import { SEGMENT_ORIGIN_AR } from '../../lib/segment-origin'
import { cn } from '../../lib/utils'
import { fmtDate, dayOfWeekAr } from '../../lib/format'
import { useNarrowViewport } from '../../lib/useNarrowViewport'
import { KIND_TINT, SOURCE_UNDERLINE, NO_SOURCE_UNDERLINE, ALERT_TONE } from './cell-styles'
import {
  ClassificationBucketCaveatBadge,
  ClassificationCoverageCallout,
} from './ClassificationCoverageCallout'

/**
 * T-4 — شهر الموظف الواحد. One person, all their contracts, side by side —
 * §6.4.1's "a row is a contract" flipped around: here the person is fixed
 * and every contract gets its own calendar strip, plus a combined
 * person-level strip that surfaces §5.3.5's cross-contract facts a single
 * contract row can never show on its own (§5.4.4). WIRED (P3-T16):
 * `GET /api/attendance/person-month?person=&period=` (`record.ts:918-956`),
 * the person chosen through the shared `PersonPicker` (`GET /api/persons?q=` —
 * name, job number or national id). Read-only —
 * this screen carries no F2 handler, no paste, no keyboard-commit path.
 */

/**
 * T-4 is `device: 'dual'`. Same screen, two densities: below the breakpoint the
 * calendar strips re-measure to ≥44 px touch targets and a larger figure
 * (DS-54); above it, ERP density. `الكثافة` forces either on a desktop browser.
 */
type Metrics = { dayW: number; labelW: number; cellH: string; cellText: string }
const DESKTOP_METRICS: Metrics = { dayW: 34, labelW: 250, cellH: 'h-8', cellText: 'text-[10px]' }
const TOUCH_METRICS: Metrics = { dayW: 46, labelW: 210, cellH: 'h-11', cellText: 'text-sm' }
const TOUCH_BREAKPOINT = 900
const DENSITY_OPTIONS = [
  { value: 'auto' as const, label: 'تلقائي' },
  { value: 'desktop' as const, label: 'سطح مكتب' },
  { value: 'touch' as const, label: 'لمس' },
]

function DailySheetPathForDepartment({ departmentId, date, label }: { departmentId: string; date: string; label: string }) {
  const query = useApprovalDayPath(departmentId, date, true)
  const sheet = query.data?.sheet
  if (query.isPending) return <p className="text-sm text-slate-500">جارٍ تحميل مسار اعتماد الكشف…</p>
  if (query.isError) return <Callout tone="amber" title="تعذّر تحميل مسار الاعتماد">{query.error.messageAr || 'تعذّر الاتصال بالخادم'}</Callout>
  if (!sheet) return null
  return (
    <Card data-testid={TESTIDS.t4.approvalPath} data-row-key={departmentId} title={`مسار اعتماد الكشف · ${label}`} dense bodyClass="space-y-2">
      <ApprovalChanges events={sheet.change_events} cycle={sheet.cycle} testId={TESTIDS.t4.changes} toggleTestId={TESTIDS.t4.changesToggle} />
      <ApprovalPath path={sheet.path} stations={sheet.chain_stations} currentStationId={sheet.current_station_id} currentStationSince={sheet.current_station_since} readOnly testId={`${TESTIDS.t4.approvalPath}-timeline`} />
    </Card>
  )
}

/** DS-53 — attendance-type badge tones (T-1's own local map, `T01MonthlyGrid.tsx:160-162`). */
const ATT_TYPE_TONE: Record<AttendanceType, Tone> = {
  'شهري': 'blue', 'شفتات': 'emerald', 'يوميات': 'amber', 'مقطوع': 'purple',
}

/** `{ seconds }` → the display string, through the contracts' own decimal walk — never
 *  `seconds / 3600` float arithmetic (INV-5; `pnpm lint:money` enforces). */
function hoursDisplay(s: SecondsObject): string {
  return Hours.fromSeconds(s.seconds).toDecimalHours().toDecimalPlaces(1).toString()
}

/** Duration wording in the overlap warning is clock time, unlike payroll hour quantities. */
function overlapTimeDisplay(seconds: number): string {
  const safeSeconds = Math.max(0, Math.trunc(seconds))
  const hours = Math.floor(safeSeconds / 3600)
  const minutes = Math.floor((safeSeconds % 3600) / 60)
  const remainder = safeSeconds % 60
  return remainder > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`
    : `${hours}:${String(minutes).padStart(2, '0')}`
}

/**
 * §5.4.5 — the person-day concurrency check is a STORED FACT, not prose: on a
 * totals-only site the check degrades to the day sum and the UI must say which one
 * ran. The label map is the screen's only vocabulary for it.
 */
// It names the METHOD, never a finding: `time_overlap` only says the punch times were
// compared, so «تداخل» here would read as a detected overlap. A real one is a T-7
// `attribution_ambiguous` item, not this field.
const CONCURRENCY_CHECK_LABEL: Record<ConcurrencyCheckKind, string> = {
  time_overlap: 'بالنطاق الزمني',
  day_sum_only: 'بمجموع اليوم فقط — لا أوقات بصمة في هذا الموقع',
}
function secondsCell(s: SecondsObject | null) {
  return s === null
    ? <span className="text-slate-300">—</span>
    : <span className="num font-bold">{hoursDisplay(s)}</span>
}

/**
 * G-21 — lateness and absence are the SERVER'S day facts (`attendance/facts/day-facts.ts`),
 * judged by the resolved `grace_policy`, `lateness_policy` and `absence_policy`. This screen
 * only formats them: it knows no grace value, no counting model and no absence definition.
 */
function minutesDisplay(seconds: number): string {
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes} د`
  const rest = minutes % 60
  return rest === 0 ? `${(minutes - rest) / 60} س` : `${(minutes - rest) / 60} س ${rest} د`
}

const ATTENDANCE_STATUS_TONE: Record<AttendanceDayStatus, Tone> = {
  present: 'emerald',
  absent: 'red',
  pending: 'amber',
  rest: 'slate',
  public_holiday: 'amber',
  leave: 'blue',
  exempt: 'slate',
  not_rostered: 'slate',
  not_employed: 'slate',
  upcoming: 'slate',
  not_assessed: 'slate',
}

/** An arrival instant as the Asia/Amman wall clock `HH:MM` — never the browser's zone. */
function fmtClock(iso: string): string {
  return toBusinessDateTimeLocal(new Date(iso)).slice(11)
}

/** `crosses_midnight` in words, for the same reason the origin is in words: a crescent
 *  alone leaves a supervisor guessing, and it is the flag that separates an overnight
 *  shift from a 24 h one — whose clocks are EQUAL (`segment.ts:27-32`), so a range
 *  rendered without this mark reads as an empty shift. */
const CROSSES_MIDNIGHT_AR = 'تعبر منتصف الليل'

/**
 * One segment: its two Amman clocks through `fmtClock` — the same formatter the lateness
 * line above uses, so the two never disagree about which zone a punch fell in — and its
 * origin in words. `pair_id` rides a `data-row-key` (this file's convention for an opaque
 * test handle) and is never rendered text.
 */
function DaySegment({ segment, className }: { segment: AttendanceSegment; className?: string }) {
  return (
    <div
      data-testid={TESTIDS.t4.daySegment}
      data-row-key={segment.pair_id}
      className={cn('flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px]', className)}
    >
      <span className="num font-bold text-slate-700">
        {fmtClock(segment.in_at)}<span className="px-0.5 text-slate-400">–</span>{fmtClock(segment.out_at)}
      </span>
      {segment.crosses_midnight && (
        <span className="inline-flex items-center gap-1 text-indigo-700">
          <MoonStar className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
          {CROSSES_MIDNIGHT_AR}
        </span>
      )}
      <span data-testid={TESTIDS.t4.daySegmentOrigin} className="text-slate-500">{SEGMENT_ORIGIN_AR[segment.origin]}</span>
    </div>
  )
}

/**
 * PD-673 R2 — the day's EFFECTIVE segments, each with its origin. `[]` on a blank or
 * legacy totals-only day (there are no clocks to show), so the block is not rendered at
 * all there rather than as an empty list the reader has to interpret.
 */
function DaySegments({ cell }: { cell: PersonMonthDayCell }) {
  if (cell.segments.length === 0) return null
  return (
    <div data-testid={TESTIDS.t4.daySegments} className="space-y-0.5">
      <div className="micro text-slate-500">فترات الحضور المعتمدة</div>
      {cell.segments.map((segment) => <DaySegment key={segment.pair_id} segment={segment} />)}
    </div>
  )
}

/**
 * The SUPERSEDED evidence, asked for on demand and shown in its OWN list beside the
 * effective one — never merged into it. R2 makes it permanent evidence, and the point of
 * showing it is precisely that a supervisor can see the machine's first (wrong) pairing
 * NEXT TO the pairing that stands; a single chronological list would hide which one won.
 */
function SupersededSegments({ cell }: { cell: PersonMonthDayCell }) {
  if (cell.superseded_segments.length === 0) return null
  return (
    <div data-testid={TESTIDS.t4.supersededSegments} className="space-y-0.5 border-t border-dashed border-slate-300 pt-1">
      <div className="micro text-slate-500">دليل مستبدَل — محفوظ كدليل، لا يدخل في الاحتساب</div>
      {cell.superseded_segments.map((segment) => <DaySegment key={segment.pair_id} segment={segment} className="text-slate-400" />)}
    </div>
  )
}

/** The one queue kind that is a CONFLICT rather than a missing half: PD-673 R7's
 *  approved-vs-device disagreement, the only kind the drawer states on its own. */
const CONFLICT_KIND: QueueKind = 'segment_conflict'

/**
 * The open-evidence sentence, T-1's OWN sentence for the SAME predicate, copied word for
 * word from `T01/logic.ts:512` («تعارض بين الحضور المعتمد وبصمة الجهاز — غير محسوم بعد») — one
 * condition, one sentence, two screens, so a supervisor reading one of them cannot be told
 * two different things about the same day. It is T-1's tooltip text, not `QUEUE_KIND_LABEL_AR`:
 * `has_open_evidence` is not a queue kind, it is the PERSON-DAY rollup of two of them
 * (an open `unpaired_punch` or `orphan_out`, `record.ts`'s own comment), so there is no enum
 * key here to print — R7 would render one.
 */
const OPEN_EVIDENCE_AR = 'تعارض بين الحضور المعتمد وبصمة الجهاز — غير محسوم بعد'

/**
 * THE DAY'S STATE, in plain Arabic, as one of THREE MUTUALLY EXCLUSIVE statements, in this
 * order of precedence: PD-673 R9 `exempt` («معفى من البصمة»), then R7's approved-vs-device
 * conflict, then R6's incomplete-evidence reason. They are not degrees of the same thing: a
 * conflict says a LATER device punch disagrees with what was approved, while an incomplete
 * reason says a punch is missing its other side. The conflict therefore leaves the
 * incomplete list rather than joining it — one merged «بانتظار المراجعة» line is how a
 * supervisor ends up resolving the wrong problem.
 *
 * BESIDE those three sits a FOURTH line, and it is deliberately not one of them: PD-673 R6's
 * `has_open_evidence`, the person-day flag the server now carries on this cell. It is not the
 * conflict (`segment_conflict` leaves the approved segments and the payable hours unchanged —
 * the drawer states that one from `pending_reasons` above) and it is not a queue reason, so it
 * is its own statement rather than an entry in either list. An exempt day says only what it
 * is: R9's «معفى من البصمة» with nothing else, because there is nothing else about it.
 */
function DayState({ cell }: { cell: PersonMonthDayCell }) {
  // R9 first: an exempt day is not a day with no reason, it is a day that never needed a punch.
  if (cell.contract_exempt) {
    return (
      <div data-testid={TESTIDS.t4.dayExempt} className="text-[10px] font-semibold text-slate-500">
        معفى من البصمة
      </div>
    )
  }
  const { pending_reasons } = cell.attendance
  const conflict = pending_reasons.includes(CONFLICT_KIND)
  // The conflict leaves the incomplete list rather than joining it; the filter keeps the two
  // lists independent by construction rather than by the order of two branches.
  const incomplete = pending_reasons.filter((kind) => kind !== CONFLICT_KIND)
  return (
    <>
      {conflict ? (
        <div data-testid={TESTIDS.t4.dayConflict} className="text-[10px] font-semibold text-red-700">
          {QUEUE_KIND_LABEL_AR[CONFLICT_KIND]}
        </div>
      ) : incomplete.length > 0 ? (
        <div data-testid={TESTIDS.t4.dayState} className="text-[10px] text-amber-700">
          بانتظار المراجعة: {incomplete.map((kind) => QUEUE_KIND_LABEL_AR[kind]).join('، ')}
        </div>
      ) : null}
      {cell.has_open_evidence && (
        <div data-testid={TESTIDS.t4.dayOpenEvidence} className="text-[10px] text-amber-700">
          {OPEN_EVIDENCE_AR}
        </div>
      )}
    </>
  )
}

/** The resolved counting model, in words — read off the fact, never assumed. */
function latenessRuleText(lateness: LatenessFact): string {
  const grace = lateness.grace_minutes === 0 ? 'بلا سماحية' : `سماحية ${lateness.grace_minutes} د`
  return lateness.count_mode === 'beyond_grace'
    ? `${grace} — يُحتسب ما بعد السماحية فقط`
    : `${grace} — يُحتسب من بداية الوردية بعد تجاوز السماحية`
}

/** The strip marker: absent red, held amber, late orange — only what the fact says. */
function attendanceMarker(fact: AttendanceDayFact): { className: string; title: string } | null {
  if (fact.status === 'absent') return { className: 'bg-red-600', title: 'غائب' }
  if (fact.status === 'pending') return { className: 'bg-amber-500', title: 'معلّق بانتظار المراجعة' }
  if (fact.lateness && fact.lateness.counted_seconds > 0) {
    return { className: 'bg-orange-500', title: `تأخير ${minutesDisplay(fact.lateness.counted_seconds)}` }
  }
  return null
}

function AttendanceSummaryRow({ summary }: { summary: AttendanceMonthSummary }) {
  return (
    <div data-testid={TESTIDS.t4.attendanceTotals} className="mt-2 space-y-1.5">
      <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
        <div className="border border-slate-200 rounded p-2 bg-slate-50"><div className="micro">أيام حضور</div><Num kind="int" value={summary.present_days} bold className="text-base" /></div>
        <div className="border border-red-200 rounded p-2 bg-red-50"><div className="micro">أيام غياب</div><Num kind="int" value={summary.absent_days} bold className="text-base" tone={summary.absent_days ? 'bad' : 'good'} /></div>
        <div className="border border-amber-200 rounded p-2 bg-amber-50"><div className="micro">أيام معلّقة</div><Num kind="int" value={summary.pending_days} bold className="text-base" /></div>
        <div className="border border-orange-200 rounded p-2 bg-orange-50"><div className="micro">أيام تأخير</div><Num kind="int" value={summary.late_days} bold className="text-base" /></div>
        <div className="border border-orange-200 rounded p-2 bg-orange-50"><div className="micro">مدة التأخير</div><span className="num font-bold text-base text-slate-800">{minutesDisplay(summary.late_seconds)}</span></div>
      </div>
      {summary.absent_dates.length > 0 && (
        <div className="text-[10px] text-slate-600">
          أيام الغياب: {summary.absent_dates.map((date) => <span key={date} className="num ms-1">{fmtDate(date)}</span>)}
        </div>
      )}
      {summary.pending_dates.length > 0 && (
        <div className="text-[10px] text-slate-600">
          أيام معلّقة بانتظار المراجعة: {summary.pending_dates.map((date) => <span key={date} className="num ms-1">{fmtDate(date)}</span>)}
        </div>
      )}
      {summary.not_assessed_days > 0 && (
        <div className="text-[10px] text-slate-500">
          <span className="num">{summary.not_assessed_days}</span> يوم عمل بلا حضور لم يُحكم عليه: لا توجد سياسة غياب سارية في تاريخه.
        </div>
      )}
      {summary.lateness_not_assessed_days > 0 && (
        <div className="text-[10px] text-slate-500">
          <span className="num">{summary.lateness_not_assessed_days}</span> يوم حضور لم يُقَس تأخيره — افتح اليوم لمعرفة السبب.
        </div>
      )}
    </div>
  )
}

/** A malformed `hours` string must not throw at RENDER and blank the whole strip
 *  (T-1's `isZeroHours`, same rule, same reason — there is no ErrorBoundary in app/src). */
function LegendSwatch({ className, label }: { className: string; label: string }) {
  return (
    <div className="flex items-center gap-1.5">
      <span className={cn('w-5 h-4 rounded border border-slate-300 shrink-0', className)} />
      <span>{label}</span>
    </div>
  )
}
function LegendUnderline({ cls, label }: { cls: string; label: string }) {
  return (
    <div className="flex items-center gap-1.5">
      <span className={cn('w-5 h-4 shrink-0', cls)} />
      <span>{label}</span>
    </div>
  )
}
function LegendDot({ className, label }: { className: string; label: string }) {
  return (
    <div className="flex items-center gap-1.5">
      <span className={cn('w-1.5 h-1.5 rounded-full shrink-0', className)} />
      <span>{label}</span>
    </div>
  )
}

function isZeroHours(hours: string): boolean {
  try {
    return Hours.fromDecimalHours(hours).isZero()
  } catch {
    return false
  }
}

/** `?period=` is honoured only in the `YYYY-MM` shape the month read expects. */
const PERIOD_PARAM = /^\d{4}-(0[1-9]|1[0-2])$/

export default function Screen({ screen }: { screen: ScreenDef }) {
  const me = useMe()
  const canReadApproval = me.data?.permissions.includes('workflow.approval.read') === true
  // PD-673 R2's superseded evidence rides the SAME person-month read (`include_superseded`,
  // `personMonthQuerySchema.include_superseded`, record.ts:1189-1192) and therefore the same
  // permission the controller requires — `attendance.attendance_record.read`
  // (`grid.controller.ts:73`), the code T-4's own nav entry is registered under
  // (`nav/screens.ts:129`). Gating the toggle on it keeps the drawer from offering a control
  // whose only action is a request that would answer 403.
  const canReadAttendance = me.data?.permissions.includes('attendance.attendance_record.read') === true
  // A deep link (`?person=<id>&period=YYYY-MM`, e.g. from T-6) opens on that person and
  // month. The link carries only the id; the chip's name comes from the month read below.
  const [searchParams] = useSearchParams()
  const [selectedPerson, setSelectedPerson] = useState<PersonRef | null>(() => {
    const id = searchParams.get('person')
    return id ? { id, name_ar: '', master_job_number: null } : null
  })
  // Opens on the linked month, else the business clock's month (Asia/Amman).
  const [period, setPeriod] = useState(() => {
    const linked = searchParams.get('period')
    return linked && PERIOD_PARAM.test(linked) ? linked : currentPeriod()
  })
  const [drawerDay, setDrawerDay] = useState<number | null>(null)
  // PD-673 R2: the superseded evidence is OFF until a supervisor asks for it, because on an
  // ordinary month it is empty for all 31 × N cells and asking for it always would triple the
  // payload to carry nothing (`PersonMonthDayCell.superseded_segments`' own comment). It is a
  // parameter of the month read and lives in its query key, so asking refetches instead of
  // showing a month's worth of `[]` as «nothing was ever replaced».
  const [includeSuperseded, setIncludeSuperseded] = useState(false)
  const [density, setDensity] = useState<'auto' | 'desktop' | 'touch'>('auto')

  const narrow = useNarrowViewport(TOUCH_BREAKPOINT)
  const isTouch = density === 'auto' ? narrow : density === 'touch'
  const m = isTouch ? TOUCH_METRICS : DESKTOP_METRICS

  // ── identity: chosen in the PersonPicker (name, job number or national id) ──
  const personId = selectedPerson?.id

  // ── the month, once the person is known ──────────────────────────────────
  const monthQuery = usePersonMonth(personId, period, { includeSuperseded })
  /**
   * The month is whichever month the hook last answered — no local copy of it.
   *
   * This screen USED to hold the last ANSWERED month in its own state, because a new query
   * key (a new period, or `include_superseded` flipped) starts PENDING and
   * `monthQuery.data` was `undefined` for the round-trip, which emptied the whole month and,
   * with it, the drawer and the very control that had just been pressed. That was this
   * file's workaround for something the read owns: `usePersonMonth` now carries
   * `placeholderData: keepPreviousData` (`api/attendance.ts`, the same line
   * `api/advances.ts:138` uses), so the previous month IS `monthQuery.data` while the next one
   * loads. Keeping both would be worse than either — two caches of the same month that can
   * disagree — and the render-phase `setState` the old copy needed is gone with it.
   */
  const monthData = monthQuery.data
  const classificationTargets = useMemo(
    () => (monthData?.rows ?? []).map((row) => ({
      scope: row.department_id === null ? 'contract' as const : 'department' as const,
      ref: row.department_id ?? row.employment_contract_id,
    })),
    [monthData],
  )

  /**
   * Phase 4's person-day layer (spec §4, §5): the statutory basic/overtime split and
   * the concurrency check actually run. It is the authoritative compliance view
   * (FR-EMP-16), read from `GET /classification/person-day` and rendered verbatim —
   * nothing here re-splits the month's hours or assumes which check ran.
   */
  const personDayQuery = usePersonDay(personId ?? null, period)
  const personDayRows = personDayQuery.data?.rows ?? []
  const personDayCheckKinds = Array.from(new Set(personDayRows.map((row) => row.concurrency_check_kind)))
  const mixedCheckKinds = personDayCheckKinds.length > 1
  // The legal daily limit the rows were measured against, named only when every row agrees.
  const statutoryDaySeconds = Array.from(new Set(personDayRows.map((row) => row.statutory_day_seconds)))
  const legalDayLimit = statutoryDaySeconds.length === 1 ? hoursDisplay({ seconds: statutoryDaySeconds[0] }) : null

  // A month already on screen is never a loading screen — including while the superseded
  // read is in flight, which is a refetch of a month we are already showing.
  const loading = !!personId && monthQuery.isPending && monthData === null
  const monthError = personId && monthQuery.isError ? monthQuery.error : null

  // A linked person arrives as a bare id: name the chip from the server's month once it answers.
  const pickerSelected: PersonRef | null =
    selectedPerson && selectedPerson.name_ar === ''
      ? (monthData ? { id: selectedPerson.id, name_ar: monthData.person_name_ar, master_job_number: monthData.job_no } : null)
      : selectedPerson

  const daysArr = useMemo(
    () => Array.from({ length: monthData?.days_in_month ?? 0 }, (_, i) => i + 1),
    [monthData],
  )

  function dateOf(day: number): string {
    return `${period}-${String(day).padStart(2, '0')}`
  }

  return (
    <Page
      screen={screen}
      icon={<UserCheck className="w-4 h-4" />}
      scroll
      toolbar={
        <>
          <Control label="الموظف">
            <PersonPicker
              data-testid={TESTIDS.t4.personSearch}
              inputTestId={TESTIDS.t4.personSearchInput}
              optionTestId={TESTIDS.t4.personSearchOption}
              value={selectedPerson?.id ?? null}
              selected={pickerSelected}
              onChange={(next) => {
                setSelectedPerson(next)
                setDrawerDay(null)
              }}
              className="w-56"
            />
          </Control>
          <Control label="الشهر">
            <MonthPicker data-testid={TESTIDS.t4.period} value={period} onChange={setPeriod} />
          </Control>
          <Control label="الكثافة">
            <Segmented data-testid={TESTIDS.t4.density} touch={isTouch} value={density} onChange={setDensity} options={DENSITY_OPTIONS} />
          </Control>
        </>
      }
    >
      {!personId ? (
        <EmptyState
          icon={<Search className="w-5 h-5" />}
          title="اختر موظفاً"
          hint="ابحث في «الموظف» أعلاه بالاسم أو الرقم الوظيفي أو الرقم الوطني"
        />
      ) : loading ? (
        <div className="p-2 space-y-1.5 animate-pulse">
          {Array.from({ length: 4 }).map((_, i) => <div key={i} className="h-8 bg-slate-100 rounded" />)}
        </div>
      ) : monthError ? (
        <Callout data-testid={TESTIDS.t4.error} tone="red" title="تعذّر تحميل شهر الموظف" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
          {monthError.messageAr || monthError.messageEn || 'تعذّر الاتصال بالخادم'}
          {monthError.traceId && <span className="block num text-[10px] mt-1 opacity-70">trace: {monthError.traceId}</span>}
        </Callout>
      ) : monthData ? (
        <>
          <Card title="بيانات الموظف" icon={<UserCheck className="w-3.5 h-3.5" />} refId="§5.4.4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-700 font-bold text-sm shrink-0">
                  {monthData.person_name_ar.slice(0, 1)}
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-bold text-slate-800">{monthData.person_name_ar}</span>
                    {monthData.job_no !== null && <Code className="text-[11px] text-slate-400">#{monthData.job_no}</Code>}
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap gap-4">
                <Stat label="عدد العقود هذا الشهر" value={<span className="num">{monthData.total_row_count}</span>} />
              </div>
            </div>
          </Card>

          {/* E2E-015: a closed month locks every column (`locked_days`, from the server). */}
          {monthData.locked_days.length > 0 && monthData.locked_days.length === monthData.days_in_month && (
            <Callout tone="slate" title="الشهر مقفل" icon={<Lock className="w-3.5 h-3.5" />}>
              رواتب هذا الشهر مقفلة؛ الدوام للعرض فقط، وأي تصحيح يتم عبر الفروقات في فترة لاحقة.
            </Callout>
          )}

          {monthData.alerts.length > 0 && (
            <Callout tone={monthData.alerts.some((a) => a.kind === 'over_24h_person_day') ? 'red' : 'amber'} title="تنبيهات اليوم الشخصي" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
              {monthData.alerts.map((a) => (
                <div key={`${a.entry_date}-${a.kind}`} className="flex items-center gap-2">
                  <Badge tone={ALERT_TONE[a.kind]}>{PERSON_DAY_ALERT_AR[a.kind]}</Badge>
                  <span className="num text-[10px]">{fmtDate(a.entry_date)}</span>
                </div>
              ))}
            </Callout>
          )}

          <Card
            title="الشرائط الشهرية — عقد بعقد + الإجمالي الشخصي"
            icon={<CalendarDays className="w-3.5 h-3.5" />}
            refId="§6.4.1 (T-4) · §5.4.4"
            dense
            className="flex-1 flex flex-col"
            bodyClass="flex-1 flex flex-col"
          >
            <div data-testid={TESTIDS.t4.legend} className="flex flex-wrap gap-x-5 gap-y-2 px-2.5 py-2 border-b border-slate-200 text-[10px] text-slate-600">
              <LegendSwatch className={KIND_TINT['غياب']} label="غياب" />
              <LegendSwatch className={KIND_TINT['إجازة معتمدة']} label="إجازة معتمدة" />
              <LegendSwatch className={KIND_TINT['عطلة رسمية']} label="عطلة رسمية" />
              <LegendSwatch className={KIND_TINT['راحة']} label="راحة / جمعة" />
              <LegendSwatch className={KIND_TINT['خارج الروستر']} label="خارج الروستر" />
              <LegendUnderline cls="border-b border-slate-300" label="آلي" />
              <LegendUnderline cls="border-b border-dashed border-blue-500" label="يدوي" />
              <LegendUnderline cls="border-b border-dotted border-slate-400" label="مقترح" />
              <LegendUnderline cls="border-b-[3px] border-double border-emerald-500" label="مرحّل" />
              <LegendUnderline cls="border-b border-dashed border-violet-600" label="مصلح" />
              <div className="flex items-center gap-1.5"><span className="w-0 h-0 border-t-[6px] border-l-[6px] border-t-amber-600 border-l-transparent" /> مُعدَّل — سُجّل تصحيح بعد إدخال الدوام</div>
              <div className="flex items-center gap-1.5"><Lock className="w-3 h-3 text-slate-400" /> يوم مقفل</div>
              <div className="flex items-center gap-1.5"><MoonStar className="w-3 h-3 text-indigo-500" /> وردية تعبر منتصف الليل</div>
              <LegendDot className="bg-red-600" label="نقطة: غائب" />
              <LegendDot className="bg-amber-500" label="نقطة: معلّق بانتظار المراجعة" />
              <LegendDot className="bg-orange-500" label="نقطة: تأخير" />
              <LegendSwatch className="bg-amber-100" label="الإجمالي الشخصي: أكثر من 16س" />
              <LegendSwatch className="bg-red-100" label="الإجمالي الشخصي: أكثر من 24س" />
              <LegendSwatch className="bg-blue-100" label="الإجمالي الشخصي: أكثر من عقد له سجل" />
            </div>
            <div dir="ltr" className="flex-1 overflow-auto">
              {/* day header */}
              <div dir="ltr" className="flex w-full min-w-max sticky top-0 z-20 bg-slate-50 border-b border-slate-200">
                <div className="flex flex-1 min-w-0">
                  {daysArr.map((day) => {
                    const date = dateOf(day)
                    return (
                      <div key={day} style={{ flex: `1 0 ${m.dayW}px` }} className="shrink-0 flex flex-col items-center justify-center py-1 border-l border-slate-200">
                        <span className={cn('num font-bold text-slate-700', isTouch ? 'text-xs' : 'text-[10px]')}>{day}</span>
                        <span className={cn('text-slate-400', isTouch ? 'text-[9px]' : 'text-[7px]')}>{dayOfWeekAr(date)}</span>
                      </div>
                    )
                  })}
                </div>
                <div className="sticky right-0 z-30 shrink-0 bg-slate-50 border-r border-slate-200 flex items-center px-2" style={{ width: m.labelW }}>
                  <span className="text-[10px] font-bold text-slate-600">العقد / الإجمالي</span>
                </div>
              </div>

              {/* per-contract strips */}
              {monthData.rows.map((row: PersonMonthContractStrip) => (
                <div key={row.employment_contract_id} data-testid={TESTIDS.t4.row} data-row-key={row.employment_contract_id} dir="ltr" className="flex w-full min-w-max border-b border-slate-100">
                  <div className="flex flex-1 min-w-0">
                    {daysArr.map((day) => {
                      const cell = row.cells[day - 1]
                      if (!cell) return <div key={day} style={{ flex: `1 0 ${m.dayW}px` }} />
                      return (
                        <button
                          data-testid={TESTIDS.t4.cell}
                          data-row-key={row.employment_contract_id}
                          data-col-key={dateOf(day)}
                          key={day}
                          type="button"
                          onClick={() => setDrawerDay(day)}
                          title={`${row.job_title_ar} — يوم ${day}: ${cell.day_kind}${cell.hours === null ? ' (بلا سجل)' : ` — ${cell.hours}س`} — ${ATTENDANCE_DAY_STATUS_AR[cell.attendance.status]}`}
                          style={{ flex: `1 0 ${m.dayW}px` }}
                          className={cn(
                            'relative shrink-0 flex items-center justify-center border-b border-l border-slate-100 outline-none cursor-pointer',
                            m.cellH, 'hover:ring-1 hover:ring-inset hover:ring-blue-300',
                            KIND_TINT[cell.day_kind],
            cell.source === null ? NO_SOURCE_UNDERLINE : (SOURCE_UNDERLINE[cell.source] ?? 'border-b border-slate-400'),
                            cell.locked && 'opacity-60 bg-slate-100',
                          )}
                        >
                          {cell.adjusted && (
                            <span className="absolute top-0 right-0 w-0 h-0 border-t-[6px] border-l-[6px] border-t-amber-600 border-l-transparent" />
                          )}
                          {cell.crosses_midnight && <MoonStar className="absolute bottom-0.5 left-0.5 w-2.5 h-2.5 text-indigo-500" />}
                          {cell.locked && <Lock className="absolute top-0.5 left-0.5 w-2 h-2 text-slate-400" />}
                          {(() => {
                            const marker = attendanceMarker(cell.attendance)
                            return marker ? (
                              <span className={cn('absolute bottom-0.5 left-0.5 w-1.5 h-1.5 rounded-full', marker.className)} title={marker.title} />
                            ) : null
                          })()}
                          {cell.hours !== null && (
                            <span className={cn('num font-bold', m.cellText, isZeroHours(cell.hours) ? 'text-slate-400' : 'text-slate-800')}>{cell.hours}</span>
                          )}
                        </button>
                      )
                    })}
                  </div>
                  <div className="sticky right-0 z-10 shrink-0 bg-white border-r border-slate-200 px-2 py-1.5 flex flex-col justify-center gap-1 overflow-hidden" style={{ width: m.labelW }}>
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-[11px] font-bold text-slate-700 truncate">{row.job_title_ar}</span>
                      <Badge tone={ATT_TYPE_TONE[row.attendance_type]} className="shrink-0">{row.attendance_type}</Badge>
                    </div>
                    <div className="text-[9px] text-slate-400 truncate">{row.job_title_ar} · {row.site_name_ar}</div>
                    <div className="flex flex-wrap gap-x-2 gap-y-0.5 text-[9px] text-slate-500">
                      <span title="مدة الحضور من البصمات بعد التقريب — ليست بالضرورة ساعات مدفوعة">حضور <span className="num font-bold text-slate-700">{hoursDisplay(row.totals.payable)}</span></span>
                      <span title="مجموع أزواج البصمات قبل التقريب">جهاز <span className="num font-bold text-slate-700">{hoursDisplay(row.totals.device)}</span></span>
                    </div>
                    <div data-testid={TESTIDS.t4.stripAttendance} className="flex flex-wrap gap-x-2 gap-y-0.5 text-[9px] text-slate-500">
                      <span>غياب <span className="num font-bold text-slate-700">{row.attendance.absent_days}</span></span>
                      <span>تأخير <span className="num font-bold text-slate-700">{minutesDisplay(row.attendance.late_seconds)}</span></span>
                    </div>
                    {/*
                      Phase 4's five per-contract buckets, server-side in the person-month
                      response (PD-352; spec §5's T-4 bullet; gate.md §3 item 5). `null` renders
                      «—», never a fabricated 0.0 — «not computed yet» is a different statement
                      from «zero» (INV-7/INV-9). DS-11: every figure carries `.num`, and the
                      Arabic label stays outside it.
                    */}
                    <div data-testid={TESTIDS.t4.stripBuckets} className="flex flex-wrap gap-x-2 gap-y-0.5 text-[9px] text-slate-500">
                      <ClassificationBucketCaveatBadge coverage={row.classification_coverage} />
                      <span title="الحضور حتى حد الروستر — هي التي يُحتسب عليها الراتب">أساسي مستحق {secondsCell(row.totals.basic)}</span>
                      <span title="ساعات زائدة عن الروستر فُوِّضت — تُدفع كإضافي">إض. مفوَّض {secondsCell(row.totals.ot_authorised)}</span>
                      <span title="حضور زائد عن الروستر مسجَّل فقط — لا يُدفع إلا بعد تفويضه">إض. غ.مفوَّض {secondsCell(row.totals.ot_unauthorised)}</span>
                      <span>راحة {secondsCell(row.totals.rest)}</span>
                      <span>عطلة {secondsCell(row.totals.holiday)}</span>
                    </div>
                  </div>
                </div>
              ))}

              {/* combined person-level strip */}
              <div data-testid={TESTIDS.t4.row} data-row-key={personId} dir="ltr" className="flex w-full min-w-max border-y-2 border-slate-300 bg-slate-50">
                <div className="flex flex-1 min-w-0">
                  {daysArr.map((day) => {
                    const entry: PersonDayTotal | undefined = monthData.person_days[day - 1]
                    if (!entry) return <div key={day} style={{ flex: `1 0 ${m.dayW}px` }} />
                    const critical = entry.alert === 'over_24h_person_day'
                    const warn = !critical && entry.alert === 'over_16h_person_day'
                    const conflict = entry.claimant_contract_count > 1
                    // The trap PD-153 exists to forbid: gating on `claimant_contract_count`
                    // (or hours-magnitude) would render a recorded zero identically to a total
                    // absence. `hours !== null` (equivalently `record_count > 0`) is a real row.
                    const hasRecord = entry.hours !== null
                    return (
                      <button
                        data-testid={TESTIDS.t4.cell}
                        data-row-key={personId}
                        data-col-key={dateOf(day)}
                        key={day}
                        type="button"
                        onClick={() => setDrawerDay(day)}
                        title={`الإجمالي الشخصي — يوم ${day}: ${hasRecord ? `${entry.hours}س` : 'بلا سجل'}${conflict ? ' — أكثر من عقد له سجل هذا اليوم' : ''}`}
                        style={{ flex: `1 0 ${m.dayW}px` }}
                        className={cn(
                          'relative shrink-0 flex items-center justify-center border-b border-l border-slate-200 outline-none cursor-pointer hover:ring-1 hover:ring-inset hover:ring-blue-400',
                          isTouch ? 'h-12' : 'h-9',
                          critical ? 'bg-red-100' : warn ? 'bg-amber-100' : conflict ? 'bg-blue-100' : 'bg-slate-100',
                        )}
                      >
                        {conflict && <span className="absolute top-0.5 right-0.5 w-1.5 h-1.5 rounded-full bg-purple-600" title="أكثر من عقد له سجل هذا اليوم" />}
                        {entry.alert && (
                          <span className={cn('absolute bottom-0.5 right-0.5 w-1.5 h-1.5 rounded-full', critical ? 'bg-red-600' : 'bg-amber-600')} title={PERSON_DAY_ALERT_AR[entry.alert]} />
                        )}
                        {hasRecord && (
                          <span className={cn('num font-bold', m.cellText, critical ? 'text-red-700' : warn ? 'text-amber-700' : 'text-slate-700')}>
                            {entry.hours}
                          </span>
                        )}
                      </button>
                    )
                  })}
                </div>
                <div className="sticky right-0 z-10 shrink-0 bg-slate-50 border-r border-slate-300 px-2 py-1.5 flex flex-col justify-center gap-1 overflow-hidden" style={{ width: m.labelW }}>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] font-bold text-slate-800">الإجمالي الشخصي</span>
                  </div>
                  <div className="text-[9px] text-slate-400">كل العقود ({monthData.total_row_count}) — §5.3.5</div>
                  <div className="flex flex-wrap gap-x-2 gap-y-0.5 text-[9px] text-slate-500">
                    <span>فعلي <span className="num font-bold text-slate-700">{hoursDisplay(monthData.totals.payable)}</span></span>
                  </div>
                </div>
              </div>
            </div>
          </Card>

          <ClassificationCoverageCallout
            testIds={{ rerun: TESTIDS.t4.classificationRerun, coverage: TESTIDS.t4.classificationCoverage, action: TESTIDS.t4.classificationAction }}
            coverage={monthData.classification_coverage}
            period={monthData.period}
            targets={classificationTargets}
            forbidden={personDayQuery.error?.status === 403}
            onRefresh={monthQuery.refetch}
          />

          <Card title="إجماليات الشهر" icon={<CalendarDays className="w-3.5 h-3.5" />} refId="§2.12" dense bodyClass="p-2.5">
            <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
              <div className="border border-slate-200 rounded p-2 bg-slate-50"><div className="micro">أيام مسجَّلة</div><Num kind="int" value={monthData.totals.recorded_days} bold className="text-base" /></div>
              <div className="border border-slate-200 rounded p-2 bg-slate-50"><div className="micro">أيام صفرية</div><Num kind="int" value={monthData.totals.zero_days} bold className="text-base" /></div>
              <div className="border border-violet-200 rounded p-2 bg-violet-50"><div className="micro">خارج الروستر</div><Num kind="int" value={monthData.totals.out_of_roster_days} bold className="text-base" /></div>
              <div className="border border-amber-200 rounded p-2 bg-amber-50"><div className="micro">بانتظار قبول خارج الروستر</div><Num kind="int" value={monthData.totals.unaccepted_out_of_roster_days} bold className="text-base" tone={monthData.totals.unaccepted_out_of_roster_days ? 'bad' : 'good'} /></div>
              <div className="border border-slate-200 rounded p-2 bg-slate-50"><div className="micro">أيام مُعدَّلة</div><Num kind="int" value={monthData.totals.adjusted_days} bold className="text-base" /></div>
            </div>
            <div data-testid={TESTIDS.t4.monthTotals} className="grid grid-cols-3 sm:grid-cols-8 gap-2 mt-2">
              <Field label="البصمات (قبل التقريب)" hint="مجموع أزواج البصمات كما سُجّلت">{secondsCell(monthData.totals.device)}</Field>
              <Field data-testid={TESTIDS.t4.totalActual} label="الحضور حسب البصمات" hint="بعد التقريب — ليس بالضرورة مدفوعاً">{secondsCell(monthData.totals.payable)}</Field>
              <Field label="المطلوب حسب الروستر" hint="ساعات الورديات المسنَدة">{secondsCell(monthData.totals.required)}</Field>
              <Field label={<span className="inline-flex items-center gap-1">الساعات الأساسية المستحقة <ClassificationBucketCaveatBadge coverage={monthData.classification_coverage} /></span>}>{secondsCell(monthData.totals.basic)}</Field>
              <Field label={<span className="inline-flex items-center gap-1">إضافي مفوَّض <ClassificationBucketCaveatBadge coverage={monthData.classification_coverage} /></span>} hint="يُدفع كإضافي">{secondsCell(monthData.totals.ot_authorised)}</Field>
              <Field label={<span className="inline-flex items-center gap-1">إضافي غير مفوَّض <ClassificationBucketCaveatBadge coverage={monthData.classification_coverage} /></span>} hint="حضور زائد مسجَّل — لا يُدفع إلا بعد تفويضه">{secondsCell(monthData.totals.ot_unauthorised)}</Field>
              <Field label={<span className="inline-flex items-center gap-1">راحة <ClassificationBucketCaveatBadge coverage={monthData.classification_coverage} /></span>}>{secondsCell(monthData.totals.rest)}</Field>
              <Field label={<span className="inline-flex items-center gap-1">عطلة <ClassificationBucketCaveatBadge coverage={monthData.classification_coverage} /></span>}>{secondsCell(monthData.totals.holiday)}</Field>
            </div>
            <AttendanceSummaryRow summary={monthData.attendance} />
          </Card>

          {/*
            Phase 4's person-day layer (spec §5, FR-EMP-16): the statutory split and the
            concurrency check actually run. Rendered only when the server supplied rows —
            an unavailable or empty answer is never turned into a client-computed zero.
            It is a compliance view, not pay: a fully rostered 12 h day reads 8 + 4 here and
            12 basic / 0 overtime in «إجماليات الشهر». Kept visually apart (grey dashed
            section, neutral numbers) and never worded as «إضافي», which names paid overtime only.
          */}
          {(personDayRows.length > 0 || personDayQuery.error?.status === 403) && (
            <Card
              title="الامتثال لساعات العمل القانونية"
              icon={<Scale className="w-3.5 h-3.5" />}
              refId="§5.4.4 · FR-EMP-16 · §5.4.5"
              dense
              className="bg-slate-50 border-dashed border-slate-300 shadow-none"
              bodyClass="p-2.5 space-y-2"
            >
              {personDayQuery.error?.status === 403 ? (
                <Callout tone="slate" title="تفاصيل التصنيف">
                  لا تملك صلاحية عرض تفاصيل التصنيف.
                </Callout>
              ) : (
              <div data-testid={TESTIDS.t4.personDayClassification} className="space-y-2">
                <div className="rounded border border-slate-200 bg-white px-2 py-1.5 text-[11px] text-slate-600 space-y-0.5">
                  <p className="font-bold text-slate-700">لأغراض الامتثال فقط — لا يغيّر الأجر مباشرة.</p>
                  <p>
                    تُجمع ساعات الموظف في اليوم من كل عقوده وتُقارَن بالحد اليومي القانوني
                    {legalDayLimit !== null && <> (<span className="num">{legalDayLimit}</span> ساعات)</>}.
                    الساعات فوق هذا الحد ليست ساعات إضافية مدفوعة؛ الأساسي والإضافي المستحق في «إجماليات الشهر» أعلاه.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[10px] text-slate-500">طريقة الفحص:</span>
                  {personDayCheckKinds.map((kind) => (
                    <Badge key={kind} tone={kind === 'day_sum_only' ? 'amber' : 'blue'}>
                      {CONCURRENCY_CHECK_LABEL[kind]}
                    </Badge>
                  ))}
                  <span className="text-[10px] text-slate-400">
                    عدد الأيام: <span className="num">{personDayQuery.data?.total_row_count ?? personDayRows.length}</span>
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-2">
                  {personDayRows.map((row) => (
                    <div key={row.entry_date} data-testid={TESTIDS.t4.row} data-row-key={row.entry_date} className="border border-slate-200 rounded p-1.5 bg-white">
                      <div className="flex items-center justify-between gap-1">
                        <span className="num text-[10px] text-slate-500">{fmtDate(row.entry_date)}</span>
                        {/* The method is stated once above; a day repeats it only as the exception. */}
                        {mixedCheckKinds && row.concurrency_check_kind === 'day_sum_only' && (
                          <Badge tone="amber">مجموع اليوم</Badge>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-x-2 gap-y-0.5 mt-1 text-[10px] text-slate-600">
                        <span>ضمن الحد اليومي القانوني <span className="num font-bold text-slate-700">{hoursDisplay({ seconds: row.statutory_basic_seconds })}</span></span>
                        <span>فوق الحد اليومي القانوني <span className={cn('num font-bold', row.statutory_overtime_seconds > 0 ? 'text-slate-700' : 'text-slate-400')}>{hoursDisplay({ seconds: row.statutory_overtime_seconds })}</span></span>
                      </div>
                      {row.cross_contract_overlap_open && (
                        <div data-testid={TESTIDS.t4.overlapFlag} className="mt-1">
                          <Badge tone="red">تداخل يحتاج تصحيحاً</Badge>
                          <p data-testid={TESTIDS.t4.overlapDetails} className="mt-1 text-[10px] text-red-800">
                            {(row.cross_date_overlap_seconds > 0 || (row.overlap_seconds ?? 0) > 0)
                              ? <>
                                  ساعات متداخلة بين العقود
                                  {row.overlap_seconds !== null && row.overlap_seconds > 0 && <>
                                    {' '}داخل هذا التاريخ: <span data-testid={TESTIDS.t4.sameDateOverlapSeconds} className="num font-semibold">{overlapTimeDisplay(row.overlap_seconds)}</span>؛
                                  </>}
                                  {row.cross_date_overlap_seconds > 0 && <>
                                    {' '}ومع التاريخ <span data-testid={TESTIDS.t4.overlapDates}>{row.cross_date_overlap_dates.map(fmtDate).join('، ')}</span>: <span data-testid={TESTIDS.t4.crossDateOverlapSeconds} className="num font-semibold">{overlapTimeDisplay(row.cross_date_overlap_seconds)}</span>؛
                                  </>}
                                  {row.overlap_seconds !== null && <>
                                    {' '}الإجمالي: <span data-testid={TESTIDS.t4.overlapSeconds} className="num font-semibold">{overlapTimeDisplay(row.overlap_seconds + row.cross_date_overlap_seconds)}</span>؛
                                  </>}
                                  {' — '}الساعات الفعلية <span data-testid={TESTIDS.t4.overlapActual} className="num font-semibold">{overlapTimeDisplay(row.total_actual_seconds)}</span>
                                  {' من أصل '}<span data-testid={TESTIDS.t4.summedSeconds} className="num">{overlapTimeDisplay(row.summed_contract_seconds)}</span> مسجلة.
                                </>
                              : 'توجد فترات متداخلة بين العقود؛ يلزم تصحيح أوقات الحضور.'}
                          </p>
                          <p data-testid={TESTIDS.t4.moneyBlocked} className="mt-1 text-[10px] font-semibold text-red-700">
                            الرواتب والفوترة وإقفال الشهر متوقفة حتى إصلاح الفترات وإعادة التصنيف.
                          </p>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
              )}
            </Card>
          )}
        </>
      ) : null}

        <Drawer
        data-testid={TESTIDS.t4.dayDetail}
        open={drawerDay !== null}
        onClose={() => setDrawerDay(null)}
        title={drawerDay !== null ? `تفاصيل اليوم — ${fmtDate(dateOf(drawerDay))} (${dayOfWeekAr(dateOf(drawerDay))})` : ''}
        icon={<CalendarDays className="w-4 h-4" />}
      >
        {drawerDay !== null && monthData && (
          <>
          {canReadAttendance && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                data-testid={TESTIDS.t4.supersededToggle}
                variant="secondary"
                onClick={() => setIncludeSuperseded((value) => !value)}
              >
                {includeSuperseded ? 'إخفاء الدليل المستبدَل' : 'إظهار الدليل المستبدَل'}
              </Button>
              <span className="text-[10px] text-slate-500">
                البصمة الأولى التي استُبدلت لا تُحذف؛ إن وُجد ما استُبدل يظهر في قائمة منفصلة تحت الفترات المعتمدة.
              </span>
            </div>
          )}
          <Card title="التصنيف والتعديل لكل عقد" dense bodyClass="p-2.5 space-y-2">
            {monthData.locked_days.includes(drawerDay) && (
              <Callout tone="slate" title="عمود مقفل" icon={<Lock className="w-3.5 h-3.5" />}>
                هذا اليوم داخل فترة راتب مقفلة.
              </Callout>
            )}
            {monthData.rows.map((row) => {
              const cell = row.cells[drawerDay - 1]
              if (!cell) return null
              return (
                <div key={row.employment_contract_id} data-testid={TESTIDS.t4.row} data-row-key={row.employment_contract_id} className="border border-slate-200 rounded p-2 space-y-1.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-[11px] font-bold text-slate-800">{row.job_title_ar} · {row.site_name_ar}</span>
                    <Badge tone={ATT_TYPE_TONE[row.attendance_type]}>{row.attendance_type}</Badge>
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1">
                    <Field label="التصنيف"><span className={cn('inline-block px-1.5 py-0.5 rounded text-[10px] font-bold', KIND_TINT[cell.day_kind] || 'bg-slate-100')}>{cell.day_kind}</span></Field>
                    <Field label="الحضور حسب البصمات">{cell.hours === null ? <span className="text-[10px] text-slate-400">بلا سجل (blank)</span> : <Num kind="num" value={cell.hours} bold />}</Field>
                    <Field label="المصدر">
                      <span className="inline-flex items-center gap-1">
                        {cell.source === null ? <span className="text-slate-300">—</span> : <span className={cn('text-[10px] font-semibold text-slate-700 px-1', SOURCE_UNDERLINE[cell.source] ?? 'border-b border-slate-400')}>{cell.source}</span>}
                        {cell.corrected && <Badge data-testid={TESTIDS.t4.correctedBadge} tone="amber">مُعدَّل</Badge>}
                      </span>
                    </Field>
                    {cell.locked && <Field label="الحالة"><Badge tone="slate">مقفل</Badge></Field>}
                    <Field label="الحضور"><Badge tone={ATTENDANCE_STATUS_TONE[cell.attendance.status]}>{ATTENDANCE_DAY_STATUS_AR[cell.attendance.status]}</Badge></Field>
                  </div>
                  {/*
                    PD-673 R1/R2: the day's evidence before its state. The effective
                    segments carry their origin, and the superseded ones sit in their own
                    list underneath — the machine's first pairing readable BESIDE the one
                    that stands, never folded into the same list.
                  */}
                  <DaySegments cell={cell} />
                  {includeSuperseded && <SupersededSegments cell={cell} />}
                  <DayState cell={cell} />
                  {cell.attendance.lateness && (
                    <div data-testid={TESTIDS.t4.dayLateness} className="text-[10px] text-slate-700 space-y-0.5">
                      <div>
                        التأخير المحتسب: <span className="num font-bold">{minutesDisplay(cell.attendance.lateness.counted_seconds)}</span>
                        {' '}— بداية الوردية <span className="num">{cell.attendance.lateness.expected_start}</span>
                        {' '}· أول دخول <span className="num">{fmtClock(cell.attendance.lateness.first_in_at)}</span>
                        {cell.attendance.lateness.within_grace && <Badge tone="slate" className="ms-1">ضمن السماحية</Badge>}
                      </div>
                      <div className="text-slate-500">{latenessRuleText(cell.attendance.lateness)}</div>
                    </div>
                  )}
                  {cell.attendance.lateness_not_assessed && (
                    <div className="text-[10px] text-slate-500">التأخير غير مقاس: {LATENESS_NOT_ASSESSED_REASON_AR[cell.attendance.lateness_not_assessed]}</div>
                  )}
                  {cell.adjusted && (
                    <Callout tone="amber" title="تعديل يدوي مطبَّق">تعديل مطبَّق على سجل هذا اليوم.</Callout>
                  )}
                  {cell.out_of_roster && (
                    <div className="text-[10px] text-violet-700">
                      خارج الروستر — {cell.out_of_roster_accepted ? 'مقبول' : 'بانتظار القبول (FR-ATT-6)'}
                    </div>
                  )}
                  {cell.crosses_midnight && (
                    <div className="text-[10px] text-indigo-700 flex items-center gap-1">وردية ليلية تعبر منتصف الليل — تُحتسب مرة واحدة على يوم الدخول (BR-5)</div>
                  )}
                </div>
              )
            })}
          </Card>
          {canReadApproval && [...new Map(monthData.rows.flatMap((row) => row.department_id ? [[row.department_id, row] as const] : [])).values()].map((row) => (
            <DailySheetPathForDepartment
              key={`${row.department_id}-${drawerDay}`}
              departmentId={row.department_id!}
              date={dateOf(drawerDay)}
              label={row.department_name_ar ?? row.job_title_ar}
            />
          ))}
          </>
        )}
      </Drawer>
    </Page>
  )
}
