import { useEffect, useMemo, useRef, useState } from 'react'
import { TESTIDS } from '../../testids'
import type { ClipboardEvent as RClipboardEvent, KeyboardEvent as RKeyboardEvent } from 'react'
import { useVirtualizer, observeElementRect } from '@tanstack/react-virtual'
import {
  Table2, Download, BookOpenText, Lock, MoonStar, AlertTriangle,
  Users2, CheckCircle2, PenLine,
} from 'lucide-react'
import { Page, Control, ControlSelect, EmptyState } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { Segmented } from '../../ui/Tabs'
import { Badge, type Tone } from '../../ui/Badge'
import { Num, Code } from '../../ui/Num'
import { Button } from '../../ui/Button'
import { Field, Input, Select, Textarea, Checkbox } from '../../ui/Field'
import { RowCount } from '../../ui/DataTable'
import type { ScreenDef } from '../../nav/screens'
import {
  classificationTraceStepSchema,
  type AttendanceType,
  type ClassificationTraceStep,
} from '@tajwal/contracts'
import {
  useApplyPaste,
  useGrid,
  useInvalidateGrid,
  useManualEntry,
  usePasteDiff,
  usePostAdjustment,
  usePutRecordSegments,
  useSuggest,
  PERSON_DAY_ALERT_AR,
  type GridCell,
  type GridContractRow,
  type GridPersonGroup,
  type GridTotals,
  type PasteDiffPreview,
  type PasteInput,
  type SuggestResponse,
} from '../../api/attendance'
import {
  useClassificationSummary,
  useDayClassification,
  type ClassificationDayResponse,
  type ClassificationSummaryRow,
} from '../../api/classification'
import { useTrace } from '../../api/rules'
import { usePatternNames } from '../../api/name-resolvers'
import { classificationTraceToDisplaySteps } from '../../api/traces'
import { KIND_TINT, SOURCE_UNDERLINE, NO_SOURCE_UNDERLINE, ALERT_TONE } from './cell-styles'
import { useReasonCatalogue } from './useReasonCatalogue'
import { manualWriteErrorMessage } from './manual-write-messages'
import {
  cellKey,
  cellTooltip,
  emptySegmentDraft,
  fillToast,
  HOUR_ADJUSTMENT_KIND_AR,
  hourAdjustmentKinds,
  isZeroHours,
  nextCellKey,
  parsePasteBlock,
  planSegmentWrite,
  SEGMENT_ORIGIN_AR,
  segmentDraftsFromCell,
  SUGGEST_NULL_REASON_AR,
  type SegmentDraft,
  planSuggestedFill,
  withClassification,
  type RowEntry,
} from './T01/logic'
import { PasteConfirmModal } from './T01/PasteConfirmModal'
import { WhyThisNumber } from '../../ui/Trace'
import { ApiError } from '../../api/client'
import { MonthPicker } from '../../ui/MonthPicker'
import { currentPeriod } from '../../lib/business-date'
import { cn } from '../../lib/utils'
import { dayOfWeekAr } from '../../lib/format'
import { useNarrowViewport } from '../../lib/useNarrowViewport'
import { useSiteDepartmentScope } from './site-department-scope'
import {
  ClassificationBucketCaveatBadge,
  ClassificationCoverageCallout,
} from './ClassificationCoverageCallout'

/**
 * T-1 — شبكة الدوام الشهرية (موظف × يوم). PRD §6.4.1. WIRED (P3-T14):
 * the grid is `GET /api/attendance/grid` and every write goes through the
 * server (`useManualEntry` / `usePutRecordSegments` / `usePasteDiff` / `useApplyPaste`,
 * `../../api/attendance.ts`). NOTHING on this screen is computed from the
 * rows being rendered: every total, alert, lock and count below arrives on
 * the payload (`grid.ts`'s header comment is the field-by-field list of the
 * client-side memos this payload exists to delete).
 *
 * Layout law: the day axis is LTR (day 1 leftmost) while the page/name column
 * stay RTL (DS-56, §6.0-3). We wrap only this grid's scroll region in
 * `dir="ltr"` and rely on physical DOM order — [totals][day 1..dim][name] —
 * so day 1 lands leftmost and the name column lands rightmost, sticky both.
 * One `dir="ltr"` div per contract row carries the day cells as that row's
 * ONLY [tabindex] elements; the human row summary sits in the name column
 * (no `dir` of its own — `.closest('[dir="ltr"]')` from it lands on the row).
 *
 * Siblings: the pure decision logic (editor commits, Ctrl+D fill, paste-block
 * parsing, tooltips) is `./T01/logic.ts`; the paste-confirm dialog is
 * `./T01/PasteConfirmModal.tsx`; the hours parser T-1/T-2/T-3 share is
 * `./hours-draft.ts`.
 */

// ── layout metrics ───────────────────────────────────────────────────────
/**
 * T-1 is `device: 'dual'`. It is ONE screen with two densities, never two
 * screens: below the breakpoint the same grid re-measures itself to ≥44 px
 * touch targets and `text-sm` (DS-54); above it, ERP density (DS-10).
 * `الكثافة` in the toolbar lets a reviewer force either on a desktop browser.
 *
 * ROW_H / GROUP_H are the SAME heights as cellH / the group-header row,
 * stated as numbers because the virtualizer estimates in pixels.
 */
type Metrics = {
  DAY_W: number
  TOTALS_COL_W: number
  NAME_W: number
  cellH: string
  cellText: string
  ROW_H: number
  GROUP_H: number
}
const DESKTOP_METRICS: Metrics = { DAY_W: 44, TOTALS_COL_W: 52, NAME_W: 236, cellH: 'h-9', cellText: 'text-[11px]', ROW_H: 36, GROUP_H: 32 }
const TOUCH_METRICS: Metrics = { DAY_W: 56, TOTALS_COL_W: 66, NAME_W: 210, cellH: 'h-11', cellText: 'text-sm', ROW_H: 44, GROUP_H: 40 }
const TOUCH_BREAKPOINT = 900

const DENSITY_OPTIONS = [
  { value: 'auto' as const, label: 'تلقائي' },
  { value: 'desktop' as const, label: 'سطح مكتب' },
  { value: 'touch' as const, label: 'لمس' },
]

// ── presentation tables (the client keeps these — grid.ts:46-48) ─────────

/** PRD §6.4.1's seven totals columns, in render order; values arrive as strings on `GridTotals`. */
const TOTALS_COLS: { key: keyof GridTotals; header: string; title: string }[] = [
  { key: 'actual', header: 'فعلي', title: 'الساعات الفعلية' },
  { key: 'matloub', header: 'مطلوب', title: 'المطلوب — مشتق وليس مخزَّناً (FR-ROS-3b)' },
  { key: 'basic', header: 'أساسي', title: 'الساعات الأساسية' },
  { key: 'ot_authorised', header: 'إض. مفوَّض', title: 'إضافي مفوَّض (§5.3.8)' },
  { key: 'ot_unauthorised', header: 'إض. غ.مفوَّض', title: 'إضافي غير مفوَّض (§5.3.8)' },
  { key: 'rest', header: 'راحة', title: 'ساعات الراحة' },
  { key: 'holiday', header: 'عطلة', title: 'ساعات العطلة الرسمية' },
]

/**
 * The phase-4 classification totals bar (spec §5): the same seven columns as
 * `TOTALS_COLS`, but sourced from `GET /classification/summary` rather than the
 * attendance grid. `matloub` has no classification counterpart — it is phase 2's
 * projection, and the bar renders «—» there rather than a fabricated zero. Every
 * classification cell renders «—» until the summary answers, never 0 (grid.ts:256).
 */
const CLASSIFICATION_TOTALS_COLS: {
  key: ClassificationBucketKey | null
  header: string
  title: string
}[] = [
  { key: 'actual', header: 'فعلي', title: 'الساعات الفعلية — من التصنيف' },
  { key: null, header: 'مطلوب', title: 'المطلوب — مشتق وليس مخزَّناً، وليس من التصنيف (FR-ROS-3b)' },
  { key: 'basic', header: 'أساسي', title: 'الساعات الأساسية — من التصنيف' },
  { key: 'overtime_authorised', header: 'إض. مفوَّض', title: 'إضافي مفوَّض (§5.3.8) — من التصنيف' },
  { key: 'overtime_unauthorised', header: 'إض. غ.مفوَّض', title: 'إضافي غير مفوَّض (§5.3.8) — من التصنيف' },
  { key: 'rest_day', header: 'راحة', title: 'ساعات الراحة — من التصنيف' },
  { key: 'holiday', header: 'عطلة', title: 'ساعات العطلة الرسمية — من التصنيف' },
]

/** The bucket columns the classification summary carries (`matloub` is phase 2's projection). */
type ClassificationBucketKey =
  | 'actual'
  | 'basic'
  | 'overtime_authorised'
  | 'overtime_unauthorised'
  | 'rest_day'
  | 'holiday'

const SITE_DOT: Record<Tone, string> = {
  blue: 'bg-blue-500', emerald: 'bg-emerald-500', amber: 'bg-amber-500', purple: 'bg-purple-500',
  red: 'bg-red-500', cyan: 'bg-cyan-500', orange: 'bg-orange-500', slate: 'bg-slate-500', pink: 'bg-pink-500',
}

/** DS-53 — attendance-type badge tones. */
const ATT_TYPE_TONE: Record<AttendanceType, Tone> = {
  'شهري': 'blue', 'شفتات': 'emerald', 'يوميات': 'amber', 'مقطوع': 'purple',
}

/**
 * The F2 editor's reason-code domain: `reason_code.domain` for «تعديل دوام»
 * (`api/db/seed/catalog.ts:38` maps the customer's Arabic domain onto this slug).
 */
const ADJUST_REASON_DOMAIN = 'attendance_correction'

// ── small presentational helpers ─────────────────────────────────────────
function LegendSwatch({ className, label }: { className: string; label: string }) {
  return (
    <div className="flex items-center gap-1.5">
      <span className={cn('w-5 h-4 rounded border border-slate-300 shrink-0', className)} />
      <span>{label}</span>
    </div>
  )
}
function CornerDemo() {
  return (
    <span className="relative w-5 h-4 rounded border border-slate-300 bg-white inline-block shrink-0">
      <span className="absolute top-0 right-0 w-0 h-0 border-t-[6px] border-l-[6px] border-t-amber-600 border-l-transparent" />
    </span>
  )
}
function UnderlineDemo({ cls }: { cls: string }) {
  return <span className={cn('w-5 h-4 inline-block shrink-0', cls)} />
}

/**
 * One totals block (contract row, person group, or — never here — department):
 * the strings render EXACTLY as they arrived (grid.ts:50-56 — a client-side
 * reformat is a chance to disagree with the footer), and a null renders «—»,
 * never 0 (grid.ts:256).
 */
function TotalsCells({ values, bold, tone, colW }: { values: GridTotals; bold?: boolean; tone?: 'plain' | 'total'; colW: number }) {
  return (
    <>
      {TOTALS_COLS.map((c) => {
        const value = values[c.key]
        return (
          <div key={c.key} style={{ width: colW }} className="shrink-0 flex items-center justify-center border-l border-slate-200">
            {value === null ? (
              <span className="text-[10px] text-slate-300">—</span>
            ) : (
              <span className={cn('num text-[10px]', bold && 'font-bold', tone === 'total' && 'text-blue-700')}>{value}</span>
            )}
          </div>
        )
      })}
    </>
  )
}

function DayCellView({
  cell, locked, focused, selected, tooltip, onFocus, onClick, onDoubleClick, onKeyDown, onPaste, setRef, m, rowKey, colKey,
}: {
  cell: GridCell
  rowKey: string
  colKey: string
  locked: boolean
  focused: boolean
  /** The cell is the one whose day detail is open (P4-FIX-08) — a second, distinct ring. */
  selected: boolean
  tooltip: string
  onFocus: () => void
  onClick: () => void
  onDoubleClick: () => void
  onKeyDown: (e: RKeyboardEvent<HTMLDivElement>) => void
  onPaste: (e: RClipboardEvent<HTMLDivElement>) => void
  setRef: (el: HTMLDivElement | null) => void
  m: Metrics
}) {
  return (
    <div
      data-testid={TESTIDS.t1.cell}
      data-row-key={rowKey}
      data-col-key={colKey}
      ref={setRef}
      tabIndex={locked ? -1 : 0}
      onFocus={onFocus}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onKeyDown={onKeyDown}
      onPaste={onPaste}
      title={tooltip}
      style={{ width: m.DAY_W }}
      className={cn(
        'relative shrink-0 flex items-center justify-center border-b border-l border-slate-100 outline-none select-none',
        m.cellH,
        KIND_TINT[cell.kind],
        cell.source === null ? NO_SOURCE_UNDERLINE : (SOURCE_UNDERLINE[cell.source] ?? 'border-b border-slate-400'),
        locked ? 'opacity-45 cursor-not-allowed bg-slate-100' : 'cursor-pointer hover:ring-1 hover:ring-inset hover:ring-blue-300',
        focused && 'ring-2 ring-inset ring-blue-600 z-10',
        selected && 'ring-2 ring-inset ring-indigo-600 z-10',
      )}
    >
      {cell.adjusted && (
        <span className="absolute top-0 right-0 w-0 h-0 border-t-[7px] border-l-[7px] border-t-amber-600 border-l-transparent" />
      )}
      {cell.has_open_evidence && (
        <span
          data-testid={TESTIDS.t1.cellSplitMarker}
          title="تعارض بين الحضور المعتمد وبصمة الجهاز"
          className="absolute top-0 left-0 w-0 h-0 border-t-[7px] border-r-[7px] border-t-amber-600 border-r-transparent"
        />
      )}
      {cell.crosses_midnight && (
        <MoonStar data-testid={TESTIDS.t1.cellCrossesMidnight} className="absolute bottom-0.5 left-0.5 w-2.5 h-2.5 text-indigo-500" />
      )}
      {/*
        AN EXEMPT DAY SAYS SO. It is not a blank day and not a zero: this contract is not
        fingerprinted on this date, there is nothing to type, and «بلا سجل» would be a claim
        about a record the system deliberately does not make. Nothing else on the cell
        renders — no hours, no segments — because there are none.
      */}
      {cell.contract_exempt ? (
        <span data-testid={TESTIDS.t1.cellExempt} className="text-[9px] font-semibold text-slate-500 leading-tight text-center px-0.5">
          معفى من البصمة
        </span>
      ) : (
        <>
          {/* PRD-INV-7 — a blank cell renders nothing at all; a recorded zero renders its own string in grey. */}
          {cell.hours !== null && (
            <span className={cn('num font-bold', m.cellText, isZeroHours(cell.hours) ? 'text-slate-400' : 'text-slate-800')}>
              {cell.hours}
            </span>
          )}
          {/*
            THE SPLIT MARKER: a day holding MORE THAN ONE segment is ordinary, not an
            exception, so it is a small count beside the hours rather than a warning — the
            hours stay the derived number and the tooltip carries the rows themselves.
          */}
          {cell.segment_count > 1 && (
            <span
              data-testid={TESTIDS.t1.cellSegments}
              data-segment-count={cell.segment_count}
              className="absolute bottom-0 right-0.5 text-[8px] font-bold text-slate-400 num"
            >
              {cell.segment_count} فترات
            </span>
          )}
        </>
      )}
    </div>
  )
}

/**
 * T-1's «لماذا هذا الرقم؟» action (P4-FIX-08, spec §4, §5). The trace is fetched ONLY
 * once the operator opens the action (`useTrace` is disabled until then), its steps are
 * read as the classification step vocabulary, mapped by the shared
 * `classificationTraceToDisplaySteps`, and drawn by the existing `<WhyThisNumber>` —
 * this never clones that component's disclosure markup.
 */
function DayDetailWhy({ traceId, value }: { traceId: string; value: number }) {
  const [open, setOpen] = useState(false)
  const trace = useTrace(open ? traceId : undefined)
  const steps = useMemo(() => {
    const raw = trace.data?.steps ?? []
    const parsed: ClassificationTraceStep[] = []
    for (const step of raw) {
      const result = classificationTraceStepSchema.safeParse(step)
      if (result.success) parsed.push(result.data)
    }
    return classificationTraceToDisplaySteps(parsed)
  }, [trace.data])

  return (
    <div className="pt-1.5 mt-1.5 border-t border-slate-200 flex items-center gap-2">
      <button
        type="button"
        data-testid={TESTIDS.t1.dayDetailWhy}
        onClick={() => setOpen(true)}
        className="text-[10px] font-bold text-blue-700 hover:underline"
      >
        لماذا هذا الرقم؟
      </button>
      {open && <WhyThisNumber value={value} kind="hours" steps={steps} placement="above" />}
    </div>
  )
}

/**
 * The operator-visible day set (spec §5): actual, basic, authorised OT, unauthorised OT,
 * rest and holiday. EVERY value comes from the `GET /classification/day` response and
 * renders through `<Num kind="hours">`; the labels are authored Arabic with no numeric
 * literal in them (DS-11/DS-51).
 */
function DayDetailBody({ data }: { data: ClassificationDayResponse }) {
  const dc = data.day_classification
  const buckets: { label: string; seconds: number }[] = [
    { label: 'فعلي', seconds: dc.actual_seconds },
    { label: 'أساسي', seconds: dc.basic_seconds },
    { label: 'إضافي مفوَّض', seconds: dc.authorised_overtime_seconds },
    { label: 'إضافي غير مفوَّض', seconds: dc.unauthorised_overtime_seconds },
    { label: 'راحة', seconds: dc.rest_day_seconds },
    { label: 'عطلة', seconds: dc.holiday_seconds },
  ]
  return (
    <div className="p-2.5">
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1">
        {buckets.map((bucket) => (
          <div key={bucket.label} className="flex items-center justify-between gap-1">
            <dt className="text-[10px] text-slate-500">{bucket.label}</dt>
            <dd>
              <Num kind="hours" value={bucket.seconds / 3600} bold />
            </dd>
          </div>
        ))}
      </dl>
      {data.trace_id !== null && (
        // A stable key on the returned trace id remounts the disclosure when the operator
        // selects a different day, so its `open` state (and any auto-fetch of the new
        // day's trace) can never survive — each day needs its own explicit why action.
        <DayDetailWhy key={data.trace_id} traceId={data.trace_id} value={dc.actual_seconds / 3600} />
      )}
    </div>
  )
}

type FlatItem = { kind: 'group'; group: GridPersonGroup } | { kind: 'row'; group: GridPersonGroup; row: GridContractRow }

/** The recorded day whose classification detail is open — record id plus its cell coordinates. */
type DaySelection = { recordId: string; contractId: string; day: number }

type EditorState = {
  contractId: string
  day: number
  /** `GridCell.date` — the manual entry's `entry_date`, taken from the cell, never re-derived. */
  date: string
  name: string
  /** Which write the commit makes (grid.ts:198-205): no record → POST /manual; a record → PUT /{id}. */
  recordId: string | null
  /** §2.15's optimistic concurrency — sent back as `expected_version`. NEVER defaulted: a null here refuses the commit. */
  version: number | null
  /** The cell's own hours string at open — the dirty check compares against it, no parsing. */
  hours: string | null
  source: string | null
  corrected: boolean
  /** The previous adjustment's note, shown in the header — never prefilled into the new draft. */
  existingNote: string | null
  /** §8 totals-only sites have no clock times — the from-to mode is impossible there (PD-12). */
  timesUnknown: boolean
  /**
   * THE DAY'S SEGMENTS CAME FROM THE DEVICE, so this editor cannot edit them. R7
   * (amending PD-256/618/619) makes superseding device evidence a T-6 act ONLY: a typed
   * morning beside a device afternoon is legal, but REPLACING the device segment itself
   * from the grid would let a supervisor rewrite what the machine recorded.
   */
  segmentsReadOnly: boolean
  /** PD-673 §14: this contract-day is exempt from fingerprinting — nothing to fill. */
  contractExempt: boolean
  /**
   * WHO vouches for each of the day's segments, in the user's own words. Shown in the
   * editor header because «من الجهاز» is the answer to «did he type this or did the
   * machine?» — and because a row the supervisor is about to edit needs to say whose it is
   * before it is edited, not after.
   */
  segmentOrigins: readonly string[]
  /** The day's evidence is held by an open conflict — the write is refused with a 409. */
  hasOpenEvidence: boolean
  top: number
  left: number
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [siteId, setSiteId] = useState('')
  const [departmentId, setDepartmentId] = useState('')
  // Opens on the business clock's month (Asia/Amman); the picker reaches any year from there.
  const [period, setPeriod] = useState(currentPeriod)
  const [exceptionsOnly, setExceptionsOnly] = useState(false)
  const [showLegend, setShowLegend] = useState(true)
  const [density, setDensity] = useState<'auto' | 'desktop' | 'touch'>('auto')
  const [focusedKey, setFocusedKey] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  /**
   * The day cell whose classification detail is open (P4-FIX-08). ONLY the selected
   * record is read — the screen never prefetches every visible cell — and a blank cell
   * (no `record_id`) clears it rather than opening a stale panel (INV-7).
   */
  const [selectedDay, setSelectedDay] = useState<DaySelection | null>(null)

  const [editor, setEditor] = useState<EditorState | null>(null)
  /**
   * THE F2 EDITOR IS A SEGMENT EDITOR (PD-673 §14): 1..n IN/OUT rows, not a number with a
   * mode switch. There is deliberately no `editorMode` state left — the hours MODE and its
   * default are gone with it, because a bare hours field cannot say when the man arrived.
   */
  const [segmentDrafts, setSegmentDrafts] = useState<SegmentDraft[]>([])
  /** The prefill the editor opened with — the «nothing changed» comparison, no parsing. */
  const [originalDrafts, setOriginalDrafts] = useState<SegmentDraft[]>([])
  /**
   * R8's SEPARATE ACT: changing the payable HOURS of a day without changing its TIMES. It
   * is one field, always visible on a day that has a record, and it posts to
   * `POST /attendance/{id}/adjustments` — never `PUT /attendance/{id}`'s deprecated
   * `to_seconds` arm.
   */
  const [hourOverride, setHourOverride] = useState('')
  const [draftKind, setDraftKind] = useState<'discretion' | 'approved_reduction'>('discretion')
  const [draftReason, setDraftReason] = useState('')
  const [draftNote, setDraftNote] = useState('')
  const [draftError, setDraftError] = useState<string | null>(null)

  const [pastePreview, setPastePreview] = useState<PasteDiffPreview | null>(null)
  const [pasteInput, setPasteInput] = useState<PasteInput | null>(null)

  const cellRefs = useRef(new Map<string, HTMLDivElement>())
  /**
   * Every cell node the ref factory has already seen. `setCellRef(key)` is a fresh
   * callback each render, so React re-attaches it to the SAME node on every render; only
   * a node not in this set is a genuine (virtualizer) remount whose focus may be restored.
   */
  const seenCellNodes = useRef(new WeakSet<HTMLDivElement>())
  const popoverRef = useRef<HTMLDivElement | null>(null)
  /** Mirrors `editor` for the ref callbacks below: a cell must never take focus from an open editor. */
  const editorRef = useRef<EditorState | null>(null)
  const toastTimer = useRef<number | null>(null)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  /** The outside-mousedown listener reads this — a pending write must not be closable. */
  const writePendingRef = useRef(false)

  const narrow = useNarrowViewport(TOUCH_BREAKPOINT)
  const isTouch = density === 'auto' ? narrow : density === 'touch'
  const m = isTouch ? TOUCH_METRICS : DESKTOP_METRICS
  const totalsW = TOTALS_COLS.length * m.TOTALS_COL_W

  // ── the wired data ─────────────────────────────────────────────────────
  const { sites, departments, effectiveSiteId, catalogueError } = useSiteDepartmentScope({ siteId, departmentId })
  const { rows: reasonRows, error: reasonCodesError } = useReasonCatalogue(ADJUST_REASON_DOMAIN)
  /** The reason pickers have no empty-but-happy state: a failed or empty catalogue is said out loud. */

  // grid.ts:79-83 — ONE DEPARTMENT AT A TIME: «كل الأقسام» (departmentId '') has
  // no server behind it, and useGrid is disabled until an id is chosen.
  const gridQuery = useGrid({ department: departmentId || undefined, period, exceptionsOnly })
  const grid = gridQuery.data ?? null
  const classificationTargets = useMemo(
    () => departmentId ? [{ scope: 'department' as const, ref: departmentId }] : [],
    [departmentId],
  )

  /**
   * Phase 4's classification totals are computed SERVER-SIDE over the full set (spec §4,
   * INV-9). The department scope is exact (`useClassificationSummary` is disabled while
   * no department is chosen, exactly like `useGrid`), and both the department totals row
   * and each contract row's classification columns read it — the grid rows are never
   * summed on the client.
   */
  const classificationQuery = useClassificationSummary({
    department: departmentId || undefined,
    period,
  })
  const classification = classificationQuery.data ?? null
  const classificationByContract = useMemo(() => {
    const map = new Map<string, ClassificationSummaryRow>()
    for (const summaryRow of classification?.rows ?? []) {
      map.set(summaryRow.employment_contract_id, summaryRow)
    }
    return map
  }, [classification])

  /**
   * P4-FIX-08 — the SELECTED recorded day's classification, read through the published
   * `useDayClassification` hook. `null` disables the query: no selection, no request.
   */
  const dayQuery = useDayClassification(selectedDay?.recordId ?? null)

  // A department or period change is a different world: the open detail would name a
  // record no longer on screen, so any selected day is cleared.
  useEffect(() => {
    setSelectedDay(null)
  }, [departmentId, period])

  // The day detail is a light popover: Escape or a press anywhere outside it closes it.
  // A press on another day cell closes it too, and that cell's click re-selects.
  const dayDetailRef = useRef<HTMLDivElement>(null)
  const dayDetailOpen = selectedDay !== null
  useEffect(() => {
    if (!dayDetailOpen) return
    function onPointerDown(e: PointerEvent) {
      if (dayDetailRef.current && !dayDetailRef.current.contains(e.target as Node)) setSelectedDay(null)
    }
    function onKeyDown(e: KeyboardEvent) {
      // An open cell editor owns Escape (it cancels the edit).
      if (e.key === 'Escape' && editorRef.current === null) setSelectedDay(null)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [dayDetailOpen])

  const manualEntry = useManualEntry()
  // Ctrl+D's fill-down writes N entries: no per-write invalidation, one at the end.
  const manualEntryBatch = useManualEntry({ invalidate: false })
  const invalidateGrid = useInvalidateGrid()
  /**
   * THE THREE WRITES F2 CAN MAKE, and no fourth. `manualEntry` is a day with no record;
   * `putSegments` is a TIME change on a day that has one (R1); `postAdjustment` is an HOUR
   * change that is not a time change (R8). The retired `PUT /attendance/{id}` with its
   * `to_seconds` arm has no hook left in this module at all: T-1 is the surface that would
   * have sent it, PD-673 R8 retires it, and the WS-F cut-over removed the client half.
   */
  const putSegments = usePutRecordSegments()
  const postAdjustment = usePostAdjustment()
  const suggest = useSuggest()
  const pasteDiff = usePasteDiff()
  // Page-owned, passed to the dialog as a prop: TanStack Query drops mutate-level
  // callbacks once the observer has no listeners, so an apply that lands AFTER the
  // operator cancelled the dialog still toasts only if the mutation outlives it.
  const applyPaste = useApplyPaste()

  /** DS-59's TWO locks: the column lock is `locked_days`; the cell lock is `GridCell.locked` (PD-143/PD-244). */
  const lockedDaySet = useMemo(() => new Set(grid?.locked_days ?? []), [grid])
  const dim = grid?.days_in_month ?? 0
  const rowW = totalsW + dim * m.DAY_W + m.NAME_W

  const groups = useMemo(() => grid?.groups ?? [], [grid])
  const flatItems = useMemo<FlatItem[]>(() => {
    const out: FlatItem[] = []
    for (const group of groups) {
      out.push({ kind: 'group', group })
      for (const row of group.rows) out.push({ kind: 'row', group, row })
    }
    return out
  }, [groups])
  /** Contract rows only, in render order — the axis Enter/Ctrl+D walk. */
  const flatRows = useMemo<RowEntry[]>(
    () => flatItems.flatMap((item) => (item.kind === 'row' ? [{ group: item.group, row: item.row }] : [])),
    [flatItems],
  )
  const patternCodes = useMemo(
    () => [...new Set(flatRows.flatMap(({ row }) => row.pattern_code && !row.pattern_name_ar ? [row.pattern_code] : []))],
    [flatRows],
  )
  const patternNames = usePatternNames(patternCodes)

  const siteNameById = useMemo(() => new Map(sites.map((s) => [s.id, s.name_ar])), [sites])
  const siteToneById = useMemo(() => new Map(sites.map((s) => [s.id, s.tone])), [sites])
  function siteDotClass(id: string): string {
    const tone = siteToneById.get(id)
    return (tone && tone in SITE_DOT ? SITE_DOT[tone as Tone] : undefined) ?? 'bg-slate-400'
  }
  const siteName = siteNameById.get(effectiveSiteId) ?? ''
  const departmentName = departments.find((d) => d.id === departmentId)?.name_ar ?? grid?.department_name_ar ?? 'كل الأقسام'

  // ── virtualization over the flat [group header | contract row …] list ──
  /**
   * jsdom (the screen specs) has no ResizeObserver and the scroll element measures
   * 0×0 — and virtual-core's `calculateRange` returns null for a zero outerSize, so
   * nothing would render at all. The library is kept, with the rect observer falling
   * back to a desktop-sized rect in exactly that case (a real browser never measures
   * this flex region at 0×0); `initialRect` covers only the first render.
   */
  const rowVirtualizer = useVirtualizer({
    count: flatItems.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) => (flatItems[index]?.kind === 'group' ? m.GROUP_H : m.ROW_H),
    overscan: 10,
    initialRect: { width: 1600, height: 720 },
    observeElementRect: (instance, cb) =>
      observeElementRect(instance, (rect) => cb(rect.width === 0 && rect.height === 0 ? { width: 1600, height: 720 } : rect)),
  })

  // A density switch swaps the metrics object — and with it the row heights. The
  // virtualizer's measurement memo has no `estimateSize` dependency, so re-measure
  // explicitly or the window keeps the old heights.
  useEffect(() => { rowVirtualizer.measure() }, [m, rowVirtualizer])

  // ── focus / keyboard editing ───────────────────────────────────────────
  function focusCell(key: string) { cellRefs.current.get(key)?.focus() }

  /**
   * Ref factory for the day cells. A cell the virtualizer unmounts on scroll loses its
   * DOM node (and any focus on it falls back to <body>); when the SAME key remounts and
   * nothing else has taken focus since, the logical focus is restored to the new node.
   */
  function setCellRef(key: string) {
    return (el: HTMLDivElement | null) => {
      if (el) {
        cellRefs.current.set(key, el)
        const remount = !seenCellNodes.current.has(el)
        seenCellNodes.current.add(el)
        // Only a REMOUNT of the logically-focused cell (the virtualizer scrolled it out and back)
        // restores focus — never while an editor is open, whose disabled inputs blur to <body>
        // during a pending write, and never during that write.
        if (remount && key === focusedKey && editorRef.current === null && !writePendingRef.current && document.activeElement === document.body) {
          el.focus({ preventScroll: true })
        }
      } else {
        cellRefs.current.delete(key)
      }
    }
  }

  function moveFocus(contractId: string, day: number, dir: 'down' | 'up' | 'left' | 'right') {
    // The clamping arithmetic is pure (`nextCellKey` in ./T01/logic.ts); only the
    // focus/scroll side effects live here.
    const next = nextCellKey(flatRows, dim, contractId, day, dir)
    if (!next) return
    if (cellRefs.current.has(next.key)) { focusCell(next.key); return }
    // The target row is outside the rendered window — scroll it in, then focus.
    const flatIndex = flatItems.findIndex((it) => it.kind === 'row' && it.row.employment_contract_id === next.contractId)
    if (flatIndex >= 0) {
      // `elementScroll` optional-calls `element.scrollTo` — a no-op under jsdom, never a throw.
      rowVirtualizer.scrollToIndex(flatIndex, { align: 'auto' })
      window.setTimeout(() => focusCell(next.key), 0)
    }
  }

  function showToast(msg: string) {
    setToast(msg)
    if (toastTimer.current) window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(null), 3200)
  }
  useEffect(() => () => { if (toastTimer.current) window.clearTimeout(toastTimer.current) }, [])

  // ── the F2 editor ──────────────────────────────────────────────────────
  function openEditor(entry: RowEntry, day: number, el: HTMLElement) {
    const cell = entry.row.cells[day - 1]
    if (!cell || cell.locked || lockedDaySet.has(day)) return
    // A pending write owns the editor: F2/double-click on another cell must not replace it
    // (its onError would land in the new editor, its finish() would close it).
    if (writePending) return
    const rect = el.getBoundingClientRect()
    // PREFILL: the cell's effective typed/accepted segments. A day with none opens ONE
    // blank row rather than an empty list, because an editor with no row in it cannot be
    // filled in — the user has nothing to type into.
    const prefilled = segmentDraftsFromCell(cell)
    const drafts = prefilled.length > 0 ? prefilled : [emptySegmentDraft('s0')]
    setSegmentDrafts(drafts)
    setOriginalDrafts(prefilled)
    setHourOverride('')
    setDraftReason('')
    // A NEW adjustment must not inherit the previous one's justification — the draft
    // starts blank; the existing note is shown on the editor header instead.
    setDraftNote('')
    setDraftError(null)
    setEditor({
      contractId: entry.row.employment_contract_id,
      day,
      date: cell.date,
      name: entry.group.name_ar,
      recordId: cell.record_id,
      version: cell.version,
      hours: cell.hours,
      source: cell.source,
      corrected: cell.corrected,
      existingNote: cell.note,
      timesUnknown: cell.times_unknown,
      // R7: a DEVICE segment is T-6's to correct. A typed or accepted one is the
      // supervisor's own, and editing it is exactly what this editor is for.
      segmentsReadOnly: cell.segments.some((segment) => segment.origin === 'device'),
      contractExempt: cell.contract_exempt,
      hasOpenEvidence: cell.has_open_evidence,
      segmentOrigins: cell.segments.map((segment) => SEGMENT_ORIGIN_AR[segment.origin]),
      top: rect.bottom + 6,
      left: rect.left,
    })
  }

  /** ONE row changed. The row's `key` is preserved so React does not remount its inputs. */
  function updateSegmentDraft(index: number, patch: Partial<SegmentDraft>) {
    setSegmentDrafts((current) => current.map((draft, i) => (i === index ? { ...draft, ...patch } : draft)))
  }

  /**
   * ADD a period. The new row starts BLANK rather than copying the last one: a second row
   * pre-filled with the previous period's clocks is a row the user has to read twice before
   * they can tell it apart from the one above, and «+» means «a period I have not entered».
   */
  function addSegmentDraft() {
    setSegmentDrafts((current) => [...current, emptySegmentDraft(`new-${current.length}-${Date.now()}`)])
  }

  /**
   * REMOVE a period. The LAST row is not removable: an editor with no row in it has nothing
   * to fill in, and «remove the only period» is not an answerable request — a day with no
   * periods is expressed by the server refusing, not by an empty list the user cannot fill.
   */
  function removeSegmentDraft(index: number) {
    setSegmentDrafts((current) => (current.length <= 1 ? current : current.filter((_, i) => i !== index)))
  }

  /** The reason the commit carries: the picker's selection, pre-selected to the first row. */
  const effectiveReason = draftReason
  const writePending = manualEntry.isPending || putSegments.isPending || postAdjustment.isPending
  useEffect(() => { writePendingRef.current = writePending }, [writePending])
  useEffect(() => { editorRef.current = editor }, [editor])

  function commitEditor(moveDir?: 'down' | 'right') {
    const ed = editor
    if (!ed || writePending) return
    const note = draftNote.trim() === '' ? null : draftNote.trim()
    const finish = () => {
      setEditor(null)
      if (moveDir) moveFocus(ed.contractId, ed.day, moveDir)
      else focusCell(cellKey(ed.contractId, ed.day))
    }
    // A 422 (DiscretionCeilingExceeded), a 409 (DeviceSegmentExists / SegmentConflictOpen) or
    // a client refusal keeps the editor OPEN with the server's Arabic message.
    const onError = (err: ApiError) => setDraftError(manualWriteErrorMessage(err, 'تعذّر حفظ الفترات'))

    // The whole write decision — validation order, refusals, payload shape — is pure
    // (`planSegmentWrite` in ./T01/logic.ts); this switch only executes it.
    const plan = planSegmentWrite({
      editor: {
        recordId: ed.recordId,
        version: ed.version,
        hours: ed.hours,
        contractId: ed.contractId,
        date: ed.date,
      },
      drafts: segmentDrafts,
      original: originalDrafts,
      hourOverride,
      adjustmentKind: draftKind,
      reasonCodeId: effectiveReason,
      note,
    })
    switch (plan.kind) {
      case 'noop':
        finish()
        return
      case 'error':
        setDraftError(plan.message)
        return
      case 'hours':
        if (reasonRows.find((row) => row.id === effectiveReason)?.requires_note && !note) {
          setDraftError('أضف ملاحظة لهذا السبب قبل الحفظ')
          return
        }
        postAdjustment.mutate({ id: plan.id, body: plan.body }, { onSuccess: finish, onError })
        return
      case 'replace':
        if (reasonRows.find((row) => row.id === effectiveReason)?.requires_note && !note) {
          setDraftError('أضف ملاحظة لهذا السبب قبل الحفظ')
          return
        }
        putSegments.mutate({ id: plan.id, body: plan.body }, { onSuccess: finish, onError })
        return
      case 'create':
        manualEntry.mutate(plan.body, { onSuccess: finish, onError })
        return
    }
  }

  function closeEditor(commit: boolean, moveDir?: 'down' | 'right') {
    if (!editor) return
    if (commit) { commitEditor(moveDir); return }
    const prev = editor
    setEditor(null)
    focusCell(cellKey(prev.contractId, prev.day))
  }

  function onEditorKeyDown(e: RKeyboardEvent<HTMLDivElement>) {
    if (e.key === 'Enter') { e.preventDefault(); closeEditor(true, 'down') }
    // Tab belongs to the browser's focus order inside the editor. The grid's
    // day-axis Tab shortcut applies only while a grid cell itself has focus.
    // A pending write is not closable — Escape is ignored until the server answers.
    else if (e.key === 'Escape') { e.preventDefault(); if (!writePending) closeEditor(false) }
  }

  useEffect(() => {
    if (!editor) return
    function onDown(e: MouseEvent) {
      if (writePendingRef.current) return
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) closeEditor(false)
    }
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor])

  /**
   * Ctrl+D — §6.4.1 "fills down the suggested value": ask the SERVER for the
   * day (§2.10's roster walk), then every contract row from the focused row
   * downward whose cell has no record, is not locked, and got a non-null
   * suggestion becomes a manual entry CARRYING WHAT THE CLIENT WAS SHOWN
   * (PD-140). Sequentially, with NO per-write invalidation — the grid is
   * invalidated ONCE after the loop (grid.ts:26-31).
   *
   * The toast's «تخطّي M» counts, over the rows actually walked, every row the
   * loop did not write: the grid cell already holds a record or is locked (cell
   * or column), the server omitted the contract, or it answered
   * `suggested_seconds === null` (a rest day IS an answer). A REFUSED write is
   * none of those — it is counted («مرفوض R») with the first refusal's
   * `messageAr`, and is never reported as «لا يوجد اقتراح».
   */
  async function applySuggested(entry: RowEntry, day: number) {
    const cell = entry.row.cells[day - 1]
    if (!cell || departmentId === '') return
    let suggestion: SuggestResponse
    try {
      suggestion = await suggest.mutateAsync({ department: departmentId, date: cell.date })
    } catch (err) {
      showToast(err instanceof ApiError ? manualWriteErrorMessage(err, 'تعذّر حساب القيمة المقترحة') : 'تعذّر حساب القيمة المقترحة')
      return
    }
    const byContract = new Map(suggestion.rows.map((r) => [r.employment_contract_id, r]))
    const startIdx = flatRows.findIndex((e) => e.row.employment_contract_id === entry.row.employment_contract_id)
    if (startIdx === -1) return
    // Which rows to write and which to skip is pure (`planSuggestedFill` in
    // ./T01/logic.ts); only the sequential writes and the counting happen here.
    const { fills, skipped } = planSuggestedFill(flatRows, startIdx, day, byContract, lockedDaySet)
    let filled = 0
    let refused = 0
    let firstRefusal: string | null = null
    for (const fill of fills) {
      try {
        await manualEntryBatch.mutateAsync({
          contract_id: fill.contractId,
          entry_date: fill.date,
          segments: fill.segments,
          accepted_suggestion: true,
          suggested_seconds: null,
          reason_code_id: null,
          note: null,
        })
        filled += 1
      } catch (err) {
        refused += 1
        if (firstRefusal === null) {
          firstRefusal = err instanceof ApiError ? manualWriteErrorMessage(err, 'تعذّرت كتابة السجل') : 'تعذّرت كتابة السجل'
        }
      }
    }
    if (filled > 0) invalidateGrid()
    // «لا يوجد اقتراح» alone does not answer «why»: a rest day, a public holiday, a day no
    // assignment covered and a work day the roster cannot name two clocks for are four
    // different facts, so the first one encountered is named in the user's own words.
    const firstNoSuggestion = byContract.get(entry.row.employment_contract_id)
    const noSuggestionReason =
      fills.length === 0 && firstNoSuggestion?.segments === null && firstNoSuggestion.reason
        ? SUGGEST_NULL_REASON_AR[firstNoSuggestion.reason]
        : null
    showToast(fillToast(filled, skipped, refused, firstRefusal, noSuggestionReason))
  }

  function handleCellKeyDown(e: RKeyboardEvent<HTMLDivElement>, entry: RowEntry, day: number) {
    const cell = entry.row.cells[day - 1]
    const locked = !!cell && (cell.locked || lockedDaySet.has(day))
    if (locked) { if (e.key === 'F2') e.preventDefault(); return }
    if (e.key === 'F2') { e.preventDefault(); openEditor(entry, day, e.currentTarget) }
    else if (e.key === 'Enter') { e.preventDefault(); moveFocus(entry.row.employment_contract_id, day, 'down') }
    // Tab walks the day axis (§6.4.1) — inside the LTR grid region «right» is the next day.
    else if (e.key === 'Tab') { e.preventDefault(); moveFocus(entry.row.employment_contract_id, day, e.shiftKey ? 'left' : 'right') }
    else if (e.key === 'ArrowDown') { e.preventDefault(); moveFocus(entry.row.employment_contract_id, day, 'down') }
    else if (e.key === 'ArrowUp') { e.preventDefault(); moveFocus(entry.row.employment_contract_id, day, 'up') }
    else if (e.key === 'ArrowRight') { e.preventDefault(); moveFocus(entry.row.employment_contract_id, day, 'right') }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); moveFocus(entry.row.employment_contract_id, day, 'left') }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') { e.preventDefault(); void applySuggested(entry, day) }
  }

  /**
   * A single CLICK or FOCUS on a recorded day cell opens the day detail for EXACTLY that
   * record (P4-FIX-08); focusing via keyboard (Tab/arrows) therefore also selects, but
   * only ever the focused cell — never every visible record. A blank cell
   * (`record_id === null`, INV-7) clears any open detail: no request leaves, and no stale
   * record stays on screen.
   */
  function selectDay(entry: RowEntry, day: number) {
    const cell = entry.row.cells[day - 1]
    if (!cell || cell.record_id === null) {
      setSelectedDay(null)
      return
    }
    setSelectedDay({ recordId: cell.record_id, contractId: entry.row.employment_contract_id, day })
  }

  // ── paste from Excel: position-anchored, server-diffed, applied on confirm ──
  function handlePaste(e: RClipboardEvent<HTMLDivElement>, row: GridContractRow, day: number) {
    const text = e.clipboardData.getData('text/plain')
    e.preventDefault()
    if (!text || departmentId === '') return
    const block = parsePasteBlock(text)
    const request: PasteInput = {
        department: departmentId,
        period,
        anchor: { employment_contract_id: row.employment_contract_id, day },
        block,
        exceptions_only: exceptionsOnly,
        reason_code_id: null,
        note: null,
      }
    setPasteInput(request)
    pasteDiff.mutate(
      request,
      {
        onSuccess: (preview) => setPastePreview(preview),
        onError: (err) => showToast(manualWriteErrorMessage(err, 'تعذّرت معاينة اللصق')),
      },
    )
  }

  return (
    <Page
      screen={screen}
      icon={<Table2 className="w-4 h-4" />}
      scroll={false}
      toolbar={
        <>
          <Control label="الموقع">
            <ControlSelect data-testid={TESTIDS.t1.site} value={effectiveSiteId} onChange={(e) => { setSiteId(e.target.value); setDepartmentId('') }}>
              {sites.map((s) => <option key={s.id} value={s.id}>{s.name_ar}</option>)}
            </ControlSelect>
          </Control>
          <Control label="القسم">
            <ControlSelect data-testid={TESTIDS.t1.department} value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
              <option value="">كل الأقسام</option>
              {departments.map((d) => <option key={d.id} value={d.id}>{d.name_ar}</option>)}
            </ControlSelect>
          </Control>
          <Control label="الشهر">
            <MonthPicker data-testid={TESTIDS.t1.period} value={period} onChange={setPeriod} />
          </Control>
          <Checkbox
            data-testid={TESTIDS.t1.exceptionsOnly}
            checked={exceptionsOnly}
            onChange={(e) => setExceptionsOnly(e.target.checked)}
            label="الاستثناءات فقط"
            className={cn('bg-slate-50 border border-slate-300 rounded px-2', isTouch ? 'min-h-[44px] text-sm' : 'py-1.5')}
          />
          <Control label="الكثافة">
            <Segmented data-testid={TESTIDS.t1.density} touch={isTouch} value={density} onChange={setDensity} options={DENSITY_OPTIONS} />
          </Control>
          <Button data-testid={TESTIDS.t1.legend} touch={isTouch} variant={showLegend ? 'secondary' : 'ghost'} icon={<BookOpenText className="w-3.5 h-3.5" />} onClick={() => setShowLegend((v) => !v)}>
            دليل الرموز
          </Button>
          <div className="flex items-center gap-2 ms-auto">
            <Button
              data-testid={TESTIDS.t1.export}
              touch={isTouch} variant="secondary" icon={<Download className="w-3.5 h-3.5" />}
              onClick={() => showToast('تم إعداد ملف التصدير (ExcelJS، bidi-safe) — التنزيل الفعلي يتطلب الاتصال بالخادم')}
            >
              تصدير
            </Button>
          </div>
        </>
      }
    >
      <div className="flex flex-wrap gap-3 shrink-0">
        <KpiCard
          label="عقود" icon={<Table2 className="w-4 h-4" />} tone="blue"
          value={grid ? <Num kind="int" value={grid.total_row_count} /> : <span className="text-slate-300">—</span>}
          context={`${siteName} · ${departmentName}`}
        />
        <KpiCard
          label="أشخاص" icon={<Users2 className="w-4 h-4" />} tone="slate"
          value={grid ? <Num kind="int" value={grid.total_person_count} /> : <span className="text-slate-300">—</span>}
          context="عبر كامل المجموعة المطابقة للفلترة (PRD-INV-9)"
        />
        <KpiCard
          label="إجمالي الساعات الفعلية" icon={<Table2 className="w-4 h-4" />} tone="emerald"
          value={grid ? <span className="num text-blue-600">{grid.totals.actual}</span> : <span className="text-slate-300">—</span>}
          context="عبر كل الصفوف المطابقة للفلترة — لا المعروضة فقط (PRD-INV-9)"
        />
        <KpiCard
          label="تنبيهات تجاوز الساعات" icon={<AlertTriangle className="w-4 h-4" />} tone="red"
          value={grid ? <span className="num text-red-600">{grid.groups_with_alerts}</span> : <span className="text-slate-300">—</span>}
          context=">16س أو >24س بيوم واحد لنفس الشخص عبر عقوده (§2.9)"
        />
      </div>

      {showLegend && (
        <Card title="دليل الرموز — أربع طبقات بكل خلية" icon={<BookOpenText className="w-3.5 h-3.5" />} refId="DS-57 · DS-59" className="shrink-0">
          <div className="flex flex-wrap gap-x-5 gap-y-2 text-[10px] text-slate-600">
            <LegendSwatch className={KIND_TINT['غياب']} label="غياب" />
            <LegendSwatch className={KIND_TINT['إجازة معتمدة']} label="إجازة معتمدة" />
            <LegendSwatch className={KIND_TINT['عطلة رسمية']} label="عطلة رسمية" />
            <LegendSwatch className={KIND_TINT['راحة']} label="راحة / جمعة" />
            <LegendSwatch className={KIND_TINT['خارج الروستر']} label="خارج الروستر" />
            <div className="flex items-center gap-1.5"><CornerDemo /> تعديل يدوي / تجاوز (زاوية 4px)</div>
            <div className="flex items-center gap-1.5"><UnderlineDemo cls="border-b border-slate-300" /> آلي</div>
            <div className="flex items-center gap-1.5"><UnderlineDemo cls="border-b border-dashed border-blue-500" /> يدوي</div>
            <div className="flex items-center gap-1.5"><UnderlineDemo cls="border-b border-dotted border-slate-400" /> مقترح</div>
            <div className="flex items-center gap-1.5"><UnderlineDemo cls="border-b-[3px] border-double border-emerald-500" /> مرحّل</div>
            <div className="flex items-center gap-1.5">مُعدَّل — سُجّل تصحيح بعد إدخال الدوام</div>
            <div className="flex items-center gap-1.5"><Lock className="w-3 h-3 text-slate-400" /> عمود مقفل — «مقفل» على الرأس (DS-59)</div>
            <div className="flex items-center gap-1.5"><MoonStar className="w-3 h-3 text-indigo-500" /> وردية ليلية تعبر منتصف الليل — مرة واحدة على يوم الدخول (BR-5)</div>
          </div>
        </Card>
      )}

      {/* A failed catalogue read is a visible error, not an empty picker (item: the
          toolbar reads its options from the server now). */}
      {catalogueError && (
        <Callout tone="red" title="تعذّر تحميل دليل المواقع/الأقسام" icon={<AlertTriangle className="w-3.5 h-3.5" />} className="shrink-0">
          {catalogueError?.messageAr || catalogueError?.messageEn || 'تعذّر الاتصال بالخادم'}
          {catalogueError?.traceId && (
            <span className="block num text-[10px] mt-1 opacity-70">trace: {catalogueError.traceId}</span>
          )}
        </Callout>
      )}

      {/* E2E-015: a closed month locks every column (`locked_days`, from the server). */}
      {grid && grid.locked_days.length > 0 && grid.locked_days.length === grid.days_in_month && (
        <Callout tone="slate" title="الشهر مقفل" icon={<Lock className="w-3.5 h-3.5" />} className="shrink-0">
          رواتب هذا الشهر مقفلة لهذا القسم؛ الدوام للعرض فقط، وأي تصحيح يتم عبر الفروقات في فترة لاحقة.
        </Callout>
      )}

      <Card
        title="شبكة الدوام — موظف × يوم"
        icon={<Table2 className="w-3.5 h-3.5" />}
        refId="§6.4.1 · PRD-INV-7 · PRD-INV-9 · BR-5"
        dense
        className="flex-1 min-h-0 flex flex-col"
        bodyClass="flex-1 min-h-0 flex flex-col"
      >
        {departmentId === '' ? (
          <EmptyState
            icon={<Table2 className="w-4 h-4" />}
            title="اختر قسماً"
            hint="الشبكة تعرض قسماً واحداً في كل مرة — «كل الأقسام» لا خادم لها (grid.ts:79-83)، ولن يُرسَل أي طلب قبل الاختيار."
          />
        ) : gridQuery.isPending ? (
          <div className="flex-1 min-h-0 p-2 space-y-1.5 animate-pulse">
            {Array.from({ length: 8 }).map((_, i) => <div key={i} className="h-9 bg-slate-100 rounded" />)}
          </div>
        ) : gridQuery.isError ? (
          <Callout tone="red" title="تعذّر تحميل شبكة الدوام" icon={<AlertTriangle className="w-3.5 h-3.5" />} className="m-3">
            {gridQuery.error.messageAr || gridQuery.error.messageEn || 'تعذّر الاتصال بالخادم'}
            {gridQuery.error.traceId && <span className="block num text-[10px] mt-1 opacity-70">trace: {gridQuery.error.traceId}</span>}
          </Callout>
        ) : grid && flatItems.length === 0 ? (
          <EmptyState title="لا توجد صفوف" hint="لا عقود مطابقة في هذا القسم لهذا الشهر — ولا حتى مع إيقاف «الاستثناءات فقط» بالضرورة." />
        ) : grid ? (
          <>
          <div dir="ltr" ref={scrollRef} className="flex-1 min-h-0 overflow-auto relative">
            {/* header */}
            <div dir="ltr" className="flex w-max sticky top-0 z-30 bg-slate-50 border-b border-slate-200">
              <div className="sticky left-0 z-40 bg-slate-50 flex border-l border-slate-200" style={{ width: totalsW }}>
                {TOTALS_COLS.map((c) => (
                  <div key={c.key} title={c.title} style={{ width: m.TOTALS_COL_W }} className="shrink-0 flex items-center justify-center py-2 text-center">
                    <span className="text-[9px] font-bold text-slate-600 leading-tight">{c.header}</span>
                  </div>
                ))}
              </div>
              <div className="flex" style={{ width: dim * m.DAY_W }}>
                {grid.column_totals.map((ct) => {
                  const locked = lockedDaySet.has(ct.day)
                  return (
                    <div
                      key={ct.day} style={{ width: m.DAY_W }}
                      className={cn('shrink-0 flex flex-col items-center justify-center py-1 border-l border-slate-200', locked && 'bg-slate-200/60')}
                    >
                      <span className={cn('num font-bold text-slate-700', isTouch ? 'text-sm' : 'text-[11px]')}>{ct.day}</span>
                      <span className={cn('text-slate-400', isTouch ? 'text-[10px]' : 'text-[8px]')}>{dayOfWeekAr(ct.date)}</span>
                      {locked && (
                        <span className="flex items-center gap-0.5 text-[7px] font-bold text-slate-500">
                          <Lock className="w-2 h-2" />مقفل
                        </span>
                      )}
                    </div>
                  )
                })}
              </div>
              <div className="sticky right-0 z-40 bg-slate-50 border-r border-slate-200 flex items-center px-2" style={{ width: m.NAME_W }}>
                <span className="text-[10px] font-bold text-slate-600">الاسم / العقد <span className="text-slate-400 font-normal">— مجمَّع بالشخص</span></span>
              </div>
            </div>

            {/* virtualized body — [group header | contract row …] */}
            <div style={{ height: rowVirtualizer.getTotalSize(), width: rowW, position: 'relative' }}>
              {rowVirtualizer.getVirtualItems().map((vi) => {
                const item = flatItems[vi.index]
                if (!item) return null
                return (
                  <div
                    key={vi.key}
                    data-testid={item.kind === 'group' ? undefined : TESTIDS.t1.row}
                    data-row-key={item.kind === 'group' ? undefined : item.row.employment_contract_id}
                    style={{ position: 'absolute', top: vi.start, left: 0, width: rowW, height: vi.size }}
                  >
                    {item.kind === 'group' ? (
                      <div dir="ltr" className="flex w-max border-y border-slate-300 bg-slate-100" style={{ height: m.GROUP_H }}>
                        <div className="sticky left-0 z-20 bg-slate-100 flex" style={{ width: totalsW }}>
                          <TotalsCells values={item.group.totals} bold tone="total" colW={m.TOTALS_COL_W} />
                        </div>
                        <div className="flex items-center gap-2 px-2 overflow-hidden" style={{ width: dim * m.DAY_W }}>
                          {/* PD-247 — contracts at DIFFERENT sites: no dot, never a silently-picked first. */}
                          {item.group.site_id !== null && (
                            <span
                              className={cn('w-2.5 h-2.5 rounded-full shrink-0 ring-2 ring-white', siteDotClass(item.group.site_id))}
                              title={siteNameById.get(item.group.site_id) ?? '—'}
                            />
                          )}
                          <span className="text-[10px] text-slate-500 shrink-0">عقود: <span className="num font-bold text-slate-700">{item.group.contract_count}</span></span>
                          {item.group.alerts.map((a) => (
                            <span key={a.kind} title={`أيام: ${a.days.join(', ')}`}>
                              <Badge tone={ALERT_TONE[a.kind]} dot>{PERSON_DAY_ALERT_AR[a.kind]} × {a.days.length}</Badge>
                            </span>
                          ))}
                        </div>
                        <div className="sticky right-0 z-20 bg-slate-100 border-r border-slate-300 px-2 flex items-center gap-1.5 overflow-hidden" style={{ width: m.NAME_W }}>
                          <span className="text-xs font-bold text-slate-800 truncate">{item.group.name_ar}</span>
                          {item.group.job_no === null
                            ? <span className="text-[10px] text-slate-400">—</span>
                            : <Code className="text-[10px] text-slate-400">#{item.group.job_no}</Code>}
                        </div>
                      </div>
                    ) : (
                      (() => {
                        const entry: RowEntry = { group: item.group, row: item.row }
                        const { row } = item
                        return (
                          <div dir="ltr" className="flex w-max border-b border-slate-100 bg-white" style={{ height: m.ROW_H }}>
                            <div className="sticky left-0 z-10 bg-white flex" style={{ width: totalsW }}>
                              <TotalsCells values={withClassification(row.totals, classificationByContract.get(row.employment_contract_id))} colW={m.TOTALS_COL_W} />
                            </div>
                            <div className="flex" style={{ width: dim * m.DAY_W }}>
                              {row.cells.map((cell) => {
                                const day = cell.day
                                const locked = cell.locked || lockedDaySet.has(day)
                                const key = cellKey(row.employment_contract_id, day)
                                return (
                                  <DayCellView
                                    key={day}
                                    m={m}
                                    cell={cell}
                                    locked={locked}
                                    focused={focusedKey === key}
                                    selected={selectedDay?.contractId === row.employment_contract_id && selectedDay.day === day}
                                    tooltip={cellTooltip(item.group.name_ar, cell, locked)}
                                    onFocus={() => { setFocusedKey(key); selectDay(entry, day) }}
                                    onClick={() => selectDay(entry, day)}
                                    onDoubleClick={() => { const el = cellRefs.current.get(key); if (el) openEditor(entry, day, el) }}
                                    onKeyDown={(e) => handleCellKeyDown(e, entry, day)}
                                    onPaste={(e) => handlePaste(e, row, day)}
                                    setRef={setCellRef(key)}
                                    rowKey={row.employment_contract_id}
                                    colKey={`${period}-${String(day).padStart(2, '0')}`}
                                  />
                                )
                              })}
                            </div>
                            <div className="sticky right-0 z-10 bg-white border-r border-slate-200 px-2 py-1 flex flex-col justify-center gap-0.5 overflow-hidden" style={{ width: m.NAME_W }}>
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className={cn('w-1.5 h-1.5 rounded-full shrink-0', siteDotClass(row.site_id))} title={siteNameById.get(row.site_id) ?? '—'} />
                                {row.pattern_code !== null && (
                                  <span className="text-[10px] font-bold text-slate-700 truncate">
                                    {row.pattern_name_ar ?? patternNames.byId.get(row.pattern_code) ?? '—'}
                                  </span>
                                )}
                                <Badge tone={ATT_TYPE_TONE[row.attendance_type]} className="shrink-0">{row.attendance_type}</Badge>
                                {row.pattern_code !== null && <Code className="text-[9px] text-slate-400 shrink-0">{row.pattern_code}</Code>}
                              </div>
                              <div className="text-[9px] text-slate-400 truncate">{row.job_title_ar} · {siteNameById.get(row.site_id) ?? '—'}</div>
                            </div>
                          </div>
                        )
                      })()
                    )}
                  </div>
                )
              })}
            </div>

            {/* footer — the department's day totals + headcount, from the payload (PRD-INV-9) */}
            <div dir="ltr" className="flex w-max sticky bottom-0 z-30 bg-slate-100 border-t-2 border-slate-300">
              <div className="sticky left-0 z-40 bg-slate-100 flex items-center px-2 border-l border-slate-200" style={{ width: totalsW }}>
                <RowCount n={grid.total_row_count} label="عقد" />
              </div>
              <div className="flex" style={{ width: dim * m.DAY_W }}>
                {grid.column_totals.map((ct) => (
                  <div key={ct.day} style={{ width: m.DAY_W }} className={cn('shrink-0 flex flex-col items-center justify-center border-l border-slate-200 py-0.5', ct.locked && 'bg-slate-200/60')}>
                    <span className={cn('num font-bold text-blue-700', isTouch ? 'text-xs' : 'text-[10px]')}>{ct.hours}</span>
                    <span className={cn('num text-slate-500', isTouch ? 'text-[10px]' : 'text-[8px]')} title="عدد الحاضرين هذا اليوم — الساعات المسجَّلة صفراً غياب بسجل، لا حضور">ح {ct.headcount}</span>
                  </div>
                ))}
              </div>
              <div className="sticky right-0 z-40 bg-slate-100 border-r border-slate-300 px-2 flex items-center overflow-hidden" style={{ width: m.NAME_W }}>
                <span className="text-[9px] text-slate-500 leading-tight">إجمالي/حضور القسم — عبر كامل المجموعة المطابقة، محسوب مركزياً (PRD-INV-9)</span>
              </div>
            </div>
          </div>
          <ClassificationCoverageCallout
            testIds={{ rerun: TESTIDS.t1.classificationRerun, coverage: TESTIDS.t1.classificationCoverage, action: TESTIDS.t1.classificationAction }}
            coverage={grid.classification_coverage}
            period={grid.period}
            targets={classificationTargets}
            forbidden={classificationQuery.error?.status === 403 || dayQuery.error?.status === 403}
            onRefresh={gridQuery.refetch}
          />
          {/*
            Phase-4 classification totals (spec §5): a DEPARTMENT row whose every value
            arrives on `GET /classification/summary`, computed server-side over the full
            set (INV-9). It is never summed from the contract rows above, and while the
            summary is unavailable every classification cell is «—», never 0 (grid.ts:256).
          */}
          <div dir="ltr" data-testid={TESTIDS.t1.classificationTotals} className="shrink-0 flex w-max border-t-2 border-blue-200 bg-blue-50">
            <div className="sticky left-0 z-20 bg-blue-50 flex" style={{ width: totalsW }}>
              {CLASSIFICATION_TOTALS_COLS.map((c) => {
                const amount = classification && c.key !== null ? classification.totals[c.key] : null
                return (
                  <div key={c.header} title={c.title} style={{ width: m.TOTALS_COL_W }} className="shrink-0 flex items-center justify-center border-l border-blue-100">
                    {amount === null ? (
                      <span className="text-[10px] text-slate-300">—</span>
                    ) : (
                      <span className="num text-[10px] font-bold text-blue-700">{amount.hours}</span>
                    )}
                  </div>
                )
              })}
            </div>
            <div className="flex items-center gap-2 px-2 overflow-hidden" style={{ width: dim * m.DAY_W }}>
              <span className="text-[9px] font-bold text-blue-800">إجماليات التصنيف — محسوبة مركزياً (PRD-INV-9)</span>
              <ClassificationBucketCaveatBadge coverage={grid.classification_coverage} />
              {classification ? (
                <span className="text-[9px] text-slate-500">أيام مؤهلة: <span className="num font-bold">{classification.totals.qualifying_days}</span></span>
              ) : (
                <span className="text-[9px] text-slate-400">{classificationQuery.isError ? 'تعذّر تحميل إجماليات التصنيف — تبقى «—»' : 'جارٍ التحميل…'}</span>
              )}
            </div>
            <div className="sticky right-0 z-20 bg-blue-50 border-r border-blue-200 px-2 flex items-center" style={{ width: m.NAME_W }}>
              {/*
                The classification footer's count is `classification.total_row_count` — the
                number of underlying `day_classification` rows — and it is UNAVAILABLE until
                the summary answers. It must never fall back to `grid.total_row_count`: that
                is a CONTRACT-row count (PRD §6.4.1) and cannot stand in for classified days.
              */}
              {classification ? (
                <RowCount n={classification.total_row_count} label="يوم مصنّف" />
              ) : (
                <span className="text-[10px] text-slate-400">غير متاح</span>
              )}
            </div>
          </div>
          </>
        ) : null}
      </Card>

      {/* in-place cell editor (F2) */}
      {editor && (
        <div
          data-testid={TESTIDS.t1.editPopover}
          ref={popoverRef}
          onKeyDown={onEditorKeyDown}
          style={{ top: Math.min(editor.top, window.innerHeight - 260), left: Math.min(Math.max(editor.left, 8), window.innerWidth - 300) }}
          className="fixed z-50 w-72 bg-white border border-slate-400 rounded shadow-2xl text-xs animate-zoomIn"
        >
          <div className="bg-slate-800 text-white px-2.5 py-1.5 flex items-center justify-between rounded-t">
            <span className="font-bold flex items-center gap-1.5 truncate"><PenLine className="w-3.5 h-3.5 shrink-0" /> يوم {editor.day} — {editor.name}</span>
            <span className="text-[9px] text-slate-300 num shrink-0">F2</span>
          </div>
          {/* The previous adjustment's note is SHOWN here — a new draft never inherits it. */}
          {editor.existingNote && (
            <div className="px-2.5 py-1 border-b border-slate-200 bg-slate-50 text-[10px] text-slate-500 truncate" title={editor.existingNote}>
              الملاحظة السابقة: {editor.existingNote}
            </div>
          )}
          <div className="px-2.5 py-1 border-b border-slate-200 bg-slate-50 text-[10px] text-slate-600">
            <span className="font-semibold">المصدر:</span>{' '}
            <span data-testid={TESTIDS.t1.editSource}>{editor.source ?? '—'}{editor.corrected ? ' · مُعدَّل' : ''}</span>
            {editor.segmentOrigins.length > 0 && (
              <>
                {' · '}
                <span className="font-semibold">من وثّق الفترات:</span>{' '}
                <span data-testid={TESTIDS.t1.segmentOrigin}>{editor.segmentOrigins.join('، ')}</span>
              </>
            )}
          </div>
          <div className="p-2.5 space-y-2">
            {/*
              R7: a DEVICE segment is corrected on T-6, never from the grid. The rows are
              shown — the supervisor must SEE what the machine said — and every control that
              would rewrite them is gone rather than disabled-and-hope.
            */}
            {editor.segmentsReadOnly ? (
              <div data-testid={TESTIDS.t1.segmentReadOnly} className="text-[10px] text-amber-700 space-y-1">
                <div>فترات اليوم سجّلها جهاز البصمة — تعديلها يتم في شاشة البصمات (T-6).</div>
                <a href="#/t6" className="underline font-semibold">افتح شاشة البصمات لهذا اليوم</a>
              </div>
            ) : (
              <div data-testid={TESTIDS.t1.segmentList} className="space-y-1.5">
                {segmentDrafts.map((draft, index) => (
                  <div
                    key={draft.key}
                    data-testid={TESTIDS.t1.segmentRow}
                    data-row-key={draft.key}
                    className="flex items-end gap-1.5 border border-slate-200 rounded p-1.5"
                  >
                    <Field label={segmentDrafts.length > 1 ? `فترة ${index + 1}` : 'الفترة'} className="flex-1">
                      <Input
                        data-testid={TESTIDS.t1.segmentIn}
                        type="time"
                        dir="ltr"
                        autoFocus={index === 0}
                        disabled={writePending}
                        value={draft.in_at}
                        onChange={(e) => updateSegmentDraft(index, { in_at: e.target.value })}
                      />
                    </Field>
                    <Field label="إلى" className="flex-1">
                      <Input
                        data-testid={TESTIDS.t1.segmentOut}
                        type="time"
                        dir="ltr"
                        disabled={writePending}
                        value={draft.out_at}
                        onChange={(e) => updateSegmentDraft(index, { out_at: e.target.value })}
                      />
                    </Field>
                    <label className="flex items-center gap-1 text-[10px] whitespace-nowrap pb-1.5">
                      <input
                        data-testid={TESTIDS.t1.segmentNextDay}
                        type="checkbox"
                        disabled={writePending}
                        checked={draft.ends_next_day}
                        onChange={(e) => updateSegmentDraft(index, { ends_next_day: e.target.checked })}
                      />
                      ينتهي في اليوم التالي
                    </label>
                    {segmentDrafts.length > 1 && (
                      <Button
                        data-testid={TESTIDS.t1.segmentRemove}
                        variant="ghost"
                        disabled={writePending}
                        onClick={() => removeSegmentDraft(index)}
                      >
                        إزالة
                      </Button>
                    )}
                  </div>
                ))}
                <Button data-testid={TESTIDS.t1.segmentAdd} variant="ghost" disabled={writePending} onClick={addSegmentDraft}>
                  + أضف فترة (وردية مقسّمة)
                </Button>
              </div>
            )}

            {/*
              R8's SEPARATE ACT: the payable hours of a day WITHOUT changing its times. It is
              only offered where an adjustment can exist at all — a day with no record has no
              id to post to — and it posts to `POST /attendance/{id}/adjustments`.
            */}
            {editor.recordId !== null && !editor.segmentsReadOnly && (
              <Field label="تعديل الساعات فقط" hint="لا يغيّر أوقات الدخول والخروج — يعدّل الساعات المعتمدة لهذا اليوم">
                <Input
                  data-testid={TESTIDS.t1.editHours}
                  numeric
                  type="number"
                  step="0.25"
                  min={0}
                  max={24}
                  disabled={writePending}
                  value={hourOverride}
                  onChange={(e) => setHourOverride(e.target.value)}
                  placeholder={editor.hours ?? 'بلا تعديل'}
                />
              </Field>
            )}
            {editor.recordId !== null && hourOverride.trim() !== '' && hourOverride.trim() !== (editor.hours ?? '') && (
              <Field label="نوع التعديل" hint="«سماح» يصنعه النظام وحده — لا يُختار هنا (record.ts:412)">
                <Select
                  data-testid={TESTIDS.t1.editKind}
                  disabled={writePending}
                  value={draftKind}
                  onChange={(e) => setDraftKind(e.target.value as 'discretion' | 'approved_reduction')}
                >
                  {hourAdjustmentKinds().map((k) => <option key={k} value={k}>{HOUR_ADJUSTMENT_KIND_AR[k]}</option>)}
                </Select>
              </Field>
            )}
            {draftError && <p data-testid={TESTIDS.t1.editError} className="text-[10px] text-red-600">{draftError}</p>}
            {reasonCodesError !== null ? (
              <p className="text-[10px] text-red-600">{reasonCodesError}</p>
            ) : (
              <Field label="رمز السبب" required>
                <Select data-testid={TESTIDS.t1.editReason} disabled={writePending} value={effectiveReason} onChange={(e) => setDraftReason(e.target.value)}>
                  <option value="">اختر السبب</option>
                  {reasonRows.map((rc) => <option key={rc.id} value={rc.id}>{rc.name_ar} — {rc.code}</option>)}
                </Select>
              </Field>
            )}
            <Field label="ملاحظة" hint={reasonRows.find((row) => row.id === effectiveReason)?.requires_note ? 'مطلوبة لهذا السبب' : undefined}>
              <Textarea data-testid={TESTIDS.t1.editNote} rows={2} disabled={writePending} value={draftNote} onChange={(e) => setDraftNote(e.target.value)} placeholder="سبب التعديل بالتفصيل — BR-16" />
            </Field>
          </div>
          <div className="px-2.5 py-1.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between rounded-b">
            <span className="text-[9px] text-slate-400">{writePending ? 'جارٍ الحفظ…' : 'Enter↓ · Tab بين الحقول · Esc'}</span>
            <div className="flex items-center gap-1.5">
              <Button data-testid={TESTIDS.t1.cancelEdit} variant="ghost" disabled={writePending} onClick={() => closeEditor(false)}>إلغاء</Button>
              <Button data-testid={TESTIDS.t1.saveEdit} variant="primary" disabled={writePending || (reasonCodesError !== null && editor.recordId !== null)} onClick={() => closeEditor(true, 'down')}>حفظ</Button>
            </div>
          </div>
        </div>
      )}

      {/*
        P4-FIX-08 — the selected day's classification detail. Fixed-positioned so the
        virtualized grid never reflows; its values come ONLY from GET /classification/day
        (never the monthly summary) and its «لماذا هذا الرقم؟» action lazily fetches the
        record's trace.
      */}
      {selectedDay && (
        <div
          ref={dayDetailRef}
          // The detail is addressable (`day-detail`) only once the day read has answered:
          // its body — including the «لماذا هذا الرقم؟» action — is present with it, so a
          // consumer never reads a half-rendered panel.
          data-testid={dayQuery.data ? TESTIDS.t1.dayDetail : undefined}
          dir="rtl"
          className="fixed bottom-4 right-4 z-50 w-80 bg-white border border-slate-400 rounded shadow-2xl text-xs animate-zoomIn"
        >
          <div className="bg-slate-800 text-white px-2.5 py-1.5 flex items-center justify-between rounded-t">
            <span className="font-bold">تفصيل اليوم — يوم <span className="num">{selectedDay.day}</span></span>
            <button data-testid={TESTIDS.t1.closeDayDetail} type="button" onClick={() => setSelectedDay(null)} className="text-[10px] text-slate-300 hover:text-white">إغلاق</button>
          </div>
          {dayQuery.isPending ? (
            <div className="p-2.5 text-[10px] text-slate-400">جارٍ تحميل تفصيل اليوم…</div>
          ) : dayQuery.isError ? (
            <div className="p-2.5 text-[10px] text-red-600">
              {dayQuery.error.messageAr || dayQuery.error.messageEn || 'تعذّر تحميل تفصيل اليوم'}
            </div>
          ) : dayQuery.data ? (
            <DayDetailBody data={dayQuery.data} />
          ) : null}
        </div>
      )}

      {toast && (
        <div data-testid={TESTIDS.toast} className="fixed bottom-4 left-4 z-50 bg-slate-800 text-white text-xs px-3 py-2 rounded shadow-2xl flex items-center gap-2 animate-fadeIn max-w-sm">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" /> <span>{toast}</span>
        </div>
      )}

      {pastePreview && (
        // The dialog stays mounted while a reason-specific preview replaces the initial diff,
        // keeping the operator's selected reason and note in place.
        // The apply mutation itself stays page-owned (above), so an apply that lands
        // after a cancel still toasts.
        <PasteConfirmModal
          preview={pastePreview}
          pasteInput={pasteInput}
          previewPaste={pasteDiff}
          reasonRows={reasonRows}
          reasonCodesError={reasonCodesError}
          applyPaste={applyPaste}
          onPreviewUpdated={(preview, input) => { setPastePreview(preview); setPasteInput(input) }}
          onApplied={(msg) => { setPastePreview(null); showToast(msg) }}
          onClose={() => setPastePreview(null)}
        />
      )}
    </Page>
  )
}
