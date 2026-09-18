import { useEffect, useMemo, useRef, useState } from 'react'
import type { ClipboardEvent as RClipboardEvent, KeyboardEvent as RKeyboardEvent } from 'react'
import { useVirtualizer, observeElementRect } from '@tanstack/react-virtual'
import {
  Table2, ClipboardPaste, Download, BookOpenText, Lock, MoonStar, AlertTriangle,
  Users2, CheckCircle2, PenLine,
} from 'lucide-react'
import { Page, Control, ControlSelect, EmptyState } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { Segmented } from '../../ui/Tabs'
import { Badge, type Tone } from '../../ui/Badge'
import { Num, Code } from '../../ui/Num'
import { Button } from '../../ui/Button'
import { Field, Input, Select, Textarea, Checkbox } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import type { ScreenDef } from '../../nav/screens'
import {
  ADJUSTMENT_KINDS,
  Hours,
  MANUAL_ENTRY_MAX_SECONDS,
  PASTE_ROW_STATUS_LABELS,
  classificationTraceStepSchema,
  type AttendanceDayKind,
  type AttendanceType,
  type ClassificationTraceStep,
  type PasteRowStatus,
  type SecondsObject,
  type SourceFlag,
} from '@tajwal/contracts'
import {
  useAdjust,
  useApplyPaste,
  useGrid,
  useInvalidateGrid,
  useManualEntry,
  usePasteDiff,
  useSuggest,
  type AdjustRecordInput,
  type GridCell,
  type GridContractRow,
  type GridPersonAlert,
  type GridPersonGroup,
  type GridTotals,
  type PasteDiffPreview,
  type PasteDiffRow,
  type SuggestResponse,
} from '../../api/attendance'
import { useDepartments, useSites } from '../../api/org'
import { useReasonCodes } from '../../api/identity'
import {
  useClassificationSummary,
  useDayClassification,
  type ClassificationDayResponse,
  type ClassificationSummaryRow,
} from '../../api/classification'
import { useTrace } from '../../api/rules'
import { classificationTraceToDisplaySteps } from '../../api/traces'
import { WhyThisNumber } from '../../ui/Trace'
import { ApiError } from '../../api/client'
import { CURRENT_PERIOD } from '../../data/core'
import { cn } from '../../lib/utils'
import { dayOfWeekAr, fmtDate, fmtDateTime, MONTHS_AR } from '../../lib/format'

/**
 * T-1 — شبكة الدوام الشهرية (موظف × يوم). PRD §6.4.1. WIRED (P3-T14):
 * the grid is `GET /api/attendance/grid` and every write goes through the
 * server (`useManualEntry` / `useAdjust` / `usePasteDiff` / `useApplyPaste`,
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
 * ONLY [tabindex] elements; `<Code>{employment_contract_id}</Code>` sits in
 * the row's name column (no `dir` of its own — `.closest('[dir="ltr"]')`
 * from it lands on the row).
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

/**
 * Every month of the year, not the three the mockup shipped (P4-FIX-16). The gate walks the
 * seeded May 2026 Cementra witnesses (phase-4 `gate.md` §3 items 2, 3 and 5) and the picker
 * offered June–August only — a control that hid the data the running-app check exists to
 * show. The server accepts any `YYYY-MM`; the picker now lets the reader ask for one.
 */
const MONTH_OPTIONS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const

/**
 * §2.8 / BR-16: the paste preview's own note on a discretionary row (`paste.service.ts:158`),
 * pinned here as a literal — the constant is not exported by the server and this screen must
 * not import the server's source. Used only to flag the confirm dialog's note field as
 * required when the diff needs one; the server stays the authority (P3-T22 blocker 4).
 */
const PASTE_DISCRETION_NOTE = 'يتجاوز ما سجّله الجهاز — يتطلّب تعليلًا ضمن سقف BR-16'

/** `applyPasteSchema.note` is `reasonText.nullable()` (grid.ts:575) — `reasonText =
 *  z.string().min(3).max(1000)` (common.ts:109). The textarea's ceiling mirrors the server's. */
const PASTE_NOTE_MAX_LENGTH = 1000
const DENSITY_OPTIONS = [
  { value: 'auto' as const, label: 'تلقائي' },
  { value: 'desktop' as const, label: 'سطح مكتب' },
  { value: 'touch' as const, label: 'لمس' },
]

/** Breakpoint watcher — the dual collapse. Deterministic: no media API ⇒ desktop. */
function useNarrowViewport(maxWidth: number) {
  const query = `(max-width: ${maxWidth}px)`
  const [narrow, setNarrow] = useState(
    () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches,
  )
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia(query)
    const onChange = () => setNarrow(mq.matches)
    onChange()
    mq.addEventListener?.('change', onChange)
    return () => mq.removeEventListener?.('change', onChange)
  }, [query])
  return narrow
}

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

/**
 * A contract row's classification columns come from the summary row the server
 * returned for that contract ID — never re-derived from the rendered grid rows.
 * Without a summary row the grid payload's own (nullable) values stand.
 */
function withClassification(totals: GridTotals, summaryRow: ClassificationSummaryRow | undefined): GridTotals {
  if (!summaryRow) return totals
  return {
    ...totals,
    basic: summaryRow.basic.hours,
    ot_authorised: summaryRow.overtime_authorised.hours,
    ot_unauthorised: summaryRow.overtime_unauthorised.hours,
    rest: summaryRow.rest_day.hours,
    holiday: summaryRow.holiday.hours,
  }
}

/** DS-57 — cell tint per day kind. The strings `packages/seed-data`'s table has always used. */
const KIND_TINT: Record<AttendanceDayKind, string> = {
  'عمل': '',
  'راحة': 'bg-slate-100',
  'جمعة': 'bg-slate-100',
  'عطلة رسمية': 'bg-amber-50',
  'غياب': 'bg-red-50',
  'إجازة معتمدة': 'bg-blue-50',
  'خارج الروستر': 'bg-violet-50',
}

/** Source flag → underline (PRD §6.4.1 precedence layer 4): solid آلي · dashed يدوي · dotted مقترح · double مرحّل. */
const SOURCE_UNDERLINE: Record<SourceFlag, string> = {
  'آلي': 'border-b border-slate-300',
  'يدوي': 'border-b border-dashed border-blue-500',
  'مقترح': 'border-b border-dotted border-slate-400',
  'مرحّل': 'border-b-[3px] border-double border-emerald-500',
}
/** `source` is null exactly when `record_id` is (INV-7) — a blank cell gets the plain row border. */
const NO_SOURCE_UNDERLINE = 'border-b border-slate-100'

const SITE_DOT: Record<Tone, string> = {
  blue: 'bg-blue-500', emerald: 'bg-emerald-500', amber: 'bg-amber-500', purple: 'bg-purple-500',
  red: 'bg-red-500', cyan: 'bg-cyan-500', orange: 'bg-orange-500', slate: 'bg-slate-500', pink: 'bg-pink-500',
}

/** DS-53 — attendance-type badge tones. */
const ATT_TYPE_TONE: Record<AttendanceType, Tone> = {
  'شهري': 'blue', 'شفتات': 'emerald', 'يوميات': 'amber', 'مقطوع': 'purple',
}

/** §2.9's person-day alert kinds → badge text/tone (`GridPersonGroup.alerts`). */
const ALERT_LABEL: Record<GridPersonAlert['kind'], string> = {
  over_16h_person_day: 'تجاوز 16س/يوم',
  over_24h_person_day: 'تجاوز 24س/يوم',
  attribution_ambiguous: 'إسناد ملتبس',
  geographic_implausibility: 'تعذّر جغرافي',
}
const ALERT_TONE: Record<GridPersonAlert['kind'], Tone> = {
  over_16h_person_day: 'amber',
  over_24h_person_day: 'red',
  attribution_ambiguous: 'purple',
  geographic_implausibility: 'purple',
}

/** Paste verdict → badge tone (the labels themselves come from `PASTE_ROW_STATUS_LABELS`, never retyped). */
const DIFF_TONE: Record<PasteRowStatus, Tone> = { same: 'slate', change: 'blue', locked_conflict: 'red', invalid: 'amber' }

/** `adjustRecordSchema.kind` excludes 'grace' (record.ts:412) — grace is what the RULE does, never a person. */
type AdjustmentWriteKind = AdjustRecordInput['kind']
const ADJUST_KIND_OPTIONS = ADJUSTMENT_KINDS.filter((k): k is AdjustmentWriteKind => k !== 'grace')
const ADJUST_KIND_LABEL: Record<AdjustmentWriteKind, string> = {
  correction: 'تصحيح',
  discretion: 'تقدير (BR-16)',
  repair: 'إصلاح',
}

/**
 * The F2 editor's reason-code domain: `reason_code.domain` for «تعديل دوام»
 * (`api/db/seed/catalog.ts:38` maps the customer's Arabic domain onto this slug).
 */
const ADJUST_REASON_DOMAIN = 'attendance_correction'

/**
 * INV-7's grey zero, answered by the contracts' `Hours` — never by parsing the string
 * here. A malformed `hours` string must not throw at RENDER and blank the whole grid
 * (there is no ErrorBoundary in app/src): one odd cell stays one odd, non-grey cell.
 */
function isZeroHours(hours: string): boolean {
  try {
    return Hours.fromDecimalHours(hours).isZero()
  } catch {
    return false
  }
}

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
  cell, locked, focused, selected, tooltip, onFocus, onClick, onDoubleClick, onKeyDown, onPaste, setRef, m,
}: {
  cell: GridCell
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
        cell.source === null ? NO_SOURCE_UNDERLINE : SOURCE_UNDERLINE[cell.source],
        locked ? 'opacity-45 cursor-not-allowed bg-slate-100' : 'cursor-pointer hover:ring-1 hover:ring-inset hover:ring-blue-300',
        focused && 'ring-2 ring-inset ring-blue-600 z-10',
        selected && 'ring-2 ring-inset ring-indigo-600 z-10',
      )}
    >
      {cell.adjusted && (
        <span className="absolute top-0 right-0 w-0 h-0 border-t-[7px] border-l-[7px] border-t-amber-600 border-l-transparent" />
      )}
      {cell.crosses_midnight && <MoonStar className="absolute bottom-0.5 left-0.5 w-2.5 h-2.5 text-indigo-500" />}
      {/* PRD-INV-7 — a blank cell renders nothing at all; a recorded zero renders its own string in grey. */}
      {cell.hours !== null && (
        <span className={cn('num font-bold', m.cellText, isZeroHours(cell.hours) ? 'text-slate-400' : 'text-slate-800')}>
          {cell.hours}
        </span>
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
        data-testid="day-detail-why"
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

type RowEntry = { group: GridPersonGroup; row: GridContractRow }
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
  /** The previous adjustment's note, shown in the header — never prefilled into the new draft. */
  existingNote: string | null
  /** §8 totals-only sites have no clock times — the from-to mode is impossible there (PD-12). */
  timesUnknown: boolean
  top: number
  left: number
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const year = CURRENT_PERIOD.year
  const [siteId, setSiteId] = useState('')
  const [departmentId, setDepartmentId] = useState('')
  const [month, setMonth] = useState<number>(CURRENT_PERIOD.month)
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
  const [editorMode, setEditorMode] = useState<'hours' | 'fromto'>('hours')
  const [draftHours, setDraftHours] = useState('')
  const [draftIn, setDraftIn] = useState('')
  const [draftOut, setDraftOut] = useState('')
  const [draftKind, setDraftKind] = useState<AdjustmentWriteKind>('correction')
  const [draftReason, setDraftReason] = useState('')
  const [draftNote, setDraftNote] = useState('')
  const [draftError, setDraftError] = useState<string | null>(null)

  const [pastePreview, setPastePreview] = useState<PasteDiffPreview | null>(null)
  const [pasteReason, setPasteReason] = useState('')
  const [pasteError, setPasteError] = useState<string | null>(null)
  /** A 409/404 on apply means the diff is DEAD (stale or expired) — the apply button stays disabled. */
  const [pasteDead, setPasteDead] = useState(false)
  /** §2.8 / BR-16: the discretionary-change note — trimmed and sent as `null` when empty
   *  (grid.ts:575). A 422 refusal is NOT a dead diff (P3-T38): the operator types the note
   *  here and applies the same diff again. */
  const [pasteNote, setPasteNote] = useState('')

  const cellRefs = useRef(new Map<string, HTMLDivElement>())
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
  const sitesQuery = useSites()
  const sites = useMemo(() => sitesQuery.data?.rows ?? [], [sitesQuery.data])
  // Default site: the first row the server returns (R06Flip.tsx precedent).
  const effectiveSiteId = siteId || sites[0]?.id || ''
  const departmentsQuery = useDepartments(effectiveSiteId || undefined)
  const departments = useMemo(() => departmentsQuery.data?.rows ?? [], [departmentsQuery.data])
  const reasonCodesQuery = useReasonCodes(ADJUST_REASON_DOMAIN)
  const reasonRows = useMemo(() => reasonCodesQuery.data?.rows ?? [], [reasonCodesQuery.data])
  /** The reason pickers have no empty-but-happy state: a failed or empty catalogue is said out loud. */
  const catalogueError: ApiError | null = sitesQuery.error ?? departmentsQuery.error ?? null
  const reasonCodesError: string | null = reasonCodesQuery.isError
    ? `تعذّر تحميل رموز السبب — ${reasonCodesQuery.error.messageAr || reasonCodesQuery.error.messageEn || 'خطأ غير متوقع'}`
    : reasonCodesQuery.isSuccess && reasonRows.length === 0
      ? `تعذّر تحميل رموز السبب — لا رموز في النطاق ${ADJUST_REASON_DOMAIN}`
      : null

  const period = `${year}-${String(month).padStart(2, '0')}`
  // grid.ts:79-83 — ONE DEPARTMENT AT A TIME: «كل الأقسام» (departmentId '') has
  // no server behind it, and useGrid is disabled until an id is chosen.
  const gridQuery = useGrid({ department: departmentId || undefined, period, exceptionsOnly })
  const grid = gridQuery.data ?? null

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

  const manualEntry = useManualEntry()
  // Ctrl+D's fill-down writes N entries: no per-write invalidation, one at the end.
  const manualEntryBatch = useManualEntry({ invalidate: false })
  const invalidateGrid = useInvalidateGrid()
  const adjust = useAdjust()
  const suggest = useSuggest()
  const pasteDiff = usePasteDiff()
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
  const cellKey = (contractId: string, day: number) => `${contractId}:${day}`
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
        // Only a REMOUNT of the logically-focused cell (the virtualizer scrolled it out and back)
        // restores focus — never while an editor is open, whose disabled inputs blur to <body>
        // during a pending write, and never during that write.
        if (key === focusedKey && editorRef.current === null && !writePendingRef.current && document.activeElement === document.body) {
          el.focus({ preventScroll: true })
        }
      } else {
        cellRefs.current.delete(key)
      }
    }
  }

  function moveFocus(contractId: string, day: number, dir: 'down' | 'up' | 'left' | 'right') {
    const idx = flatRows.findIndex((e) => e.row.employment_contract_id === contractId)
    if (idx === -1) return
    let nextIdx = idx, nextDay = day
    if (dir === 'down') nextIdx = Math.min(idx + 1, flatRows.length - 1)
    else if (dir === 'up') nextIdx = Math.max(idx - 1, 0)
    else if (dir === 'right') nextDay = Math.min(day + 1, dim)
    else if (dir === 'left') nextDay = Math.max(day - 1, 1)
    const next = flatRows[nextIdx]
    if (!next) return
    const key = cellKey(next.row.employment_contract_id, nextDay)
    if (cellRefs.current.has(key)) { focusCell(key); return }
    // The target row is outside the rendered window — scroll it in, then focus.
    const flatIndex = flatItems.findIndex((it) => it.kind === 'row' && it.row.employment_contract_id === next.row.employment_contract_id)
    if (flatIndex >= 0) {
      // `elementScroll` optional-calls `element.scrollTo` — a no-op under jsdom, never a throw.
      rowVirtualizer.scrollToIndex(flatIndex, { align: 'auto' })
      window.setTimeout(() => focusCell(key), 0)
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
    setDraftHours(cell.hours ?? '')
    setDraftIn('')
    setDraftOut('')
    setEditorMode('hours')
    setDraftKind('correction')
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
      existingNote: cell.note,
      timesUnknown: cell.times_unknown,
      top: rect.bottom + 6,
      left: rect.left,
    })
  }

  /** The reason the commit carries: the picker's selection, pre-selected to the first row. */
  const effectiveReason = draftReason || reasonRows[0]?.id || ''
  const writePending = manualEntry.isPending || adjust.isPending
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
    // A 422 (DiscretionCeilingExceeded) or 409 keeps the editor OPEN with the server's Arabic message.
    const onError = (err: ApiError) => setDraftError(err.messageAr || err.messageEn || 'تعذّر حفظ التعديل')

    if (editorMode === 'hours') {
      const text = draftHours.trim()
      if (text === (ed.hours ?? '')) {
        // Unchanged — a string compare against the cell's own text, no parsing: no write.
        // (Subsumes INV-7's blank-on-blank no-op: blank ≠ 0, there is nothing to write.)
        finish()
        return
      }
      if (ed.recordId !== null && text === '') {
        setDraftError('سجل موجود لا يُلغى من هنا — blank ≠ صفر (PRD-INV-7)')
        return
      }
      let seconds: SecondsObject
      try {
        // The one sanctioned conversion — never Number()/parseFloat on an hours value.
        seconds = Hours.fromDecimalHours(text).toJSON()
      } catch {
        setDraftError('قيمة ساعات غير صالحة — أدخل وقتاً عشرياً مثل 8 أو 7.5')
        return
      }
      if (seconds.seconds < 0 || seconds.seconds > MANUAL_ENTRY_MAX_SECONDS) {
        setDraftError('القيمة يجب أن تكون بين 0 و 24 ساعة')
        return
      }
      if (ed.recordId !== null) {
        if (ed.version === null) { setDraftError('نسخة السجل غير معروفة — أعد تحميل الشبكة'); return }
        if (!effectiveReason) { setDraftError('اختر رمز السبب'); return }
        adjust.mutate(
          {
            id: ed.recordId,
            body: {
              kind: draftKind,
              to_seconds: seconds,
              reason_code_id: effectiveReason,
              note,
              override_id: null,
              expected_version: ed.version,
            },
          },
          { onSuccess: finish, onError },
        )
      } else {
        manualEntry.mutate(
          {
            contract_id: ed.contractId,
            entry_date: ed.date,
            seconds,
            accepted_suggestion: false,
            suggested_seconds: null,
            reason_code_id: effectiveReason || null,
            note,
          },
          { onSuccess: finish, onError },
        )
      }
      return
    }

    // from–to mode (PD-12): both clock times or neither, and never equal.
    if (!draftIn || !draftOut) { setDraftError('أدخل وقتي الدخول والخروج معاً — لا نصف قياس (PD-12)'); return }
    if (draftIn === draftOut) { setDraftError('وقت الخروج يجب أن يختلف عن وقت الدخول'); return }
    if (ed.recordId !== null) {
      if (ed.version === null) { setDraftError('نسخة السجل غير معروفة — أعد تحميل الشبكة'); return }
      if (!effectiveReason) { setDraftError('اختر رمز السبب'); return }
      adjust.mutate(
        {
          id: ed.recordId,
          body: {
            kind: draftKind,
            in_at: draftIn,
            out_at: draftOut,
            reason_code_id: effectiveReason,
            note,
            override_id: null,
            expected_version: ed.version,
          },
        },
        { onSuccess: finish, onError },
      )
    } else {
      manualEntry.mutate(
        {
          contract_id: ed.contractId,
          entry_date: ed.date,
          in_at: draftIn,
          out_at: draftOut,
          accepted_suggestion: false,
          suggested_seconds: null,
          reason_code_id: effectiveReason || null,
          note,
        },
        { onSuccess: finish, onError },
      )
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
    else if (e.key === 'Tab') { e.preventDefault(); closeEditor(true, 'right') }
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
      showToast((err instanceof ApiError && (err.messageAr || err.messageEn)) || 'تعذّر حساب القيمة المقترحة')
      return
    }
    const byContract = new Map(suggestion.rows.map((r) => [r.employment_contract_id, r]))
    const startIdx = flatRows.findIndex((e) => e.row.employment_contract_id === entry.row.employment_contract_id)
    if (startIdx === -1) return
    let filled = 0
    let skipped = 0
    let refused = 0
    let firstRefusal: string | null = null
    for (const e of flatRows.slice(startIdx)) {
      const c = e.row.cells[day - 1]
      const s = byContract.get(e.row.employment_contract_id)
      if (!c || c.record_id !== null || c.locked || lockedDaySet.has(day) || !s || s.suggested_seconds === null) {
        skipped += 1
        continue
      }
      try {
        await manualEntryBatch.mutateAsync({
          contract_id: e.row.employment_contract_id,
          entry_date: c.date,
          seconds: s.suggested_seconds,
          accepted_suggestion: true,
          suggested_seconds: s.suggested_seconds,
          reason_code_id: null,
          note: null,
        })
        filled += 1
      } catch (err) {
        refused += 1
        if (firstRefusal === null) {
          firstRefusal = err instanceof ApiError ? err.messageAr || err.messageEn : 'تعذّرت كتابة السجل'
        }
      }
    }
    if (filled > 0) invalidateGrid()
    if (refused > 0) {
      showToast(`عُبِّئت ${filled} خلية · تخطّي ${skipped} · مرفوض ${refused} — ${firstRefusal}`)
    } else if (filled > 0) {
      showToast(`عُبِّئت ${filled} خلية · تخطّي ${skipped}`)
    } else {
      showToast('لا يوجد اقتراح قابل للتعبئة في هذا العمود من الصف الحالي فما دون')
    }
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

  function cellTooltip(name: string, cell: GridCell, locked: boolean): string {
    const parts = [`${name} — يوم ${cell.day} (${dayOfWeekAr(cell.date)})`, cell.kind]
    parts.push(cell.hours === null ? 'بلا سجل (blank)' : `${cell.hours} ساعة`)
    if (cell.source !== null) parts.push(`المصدر: ${cell.source}`)
    if (cell.adjusted) parts.push('تعديل/تجاوز يدوي مطبَّق')
    if (cell.crosses_midnight) {
      // BR-5a: the split is phase 4's (`GridCell.midnight_split`) — never halved locally.
      let note = 'وردية ليلية تعبر منتصف الليل — تُحتسب مرة واحدة في يوم الدخول (BR-5)'
      note += cell.midnight_split
        ? ` — ${cell.midnight_split.holiday_hours} س عطلة + ${cell.midnight_split.basic_hours} س أساسي (BR-5a)`
        : ' — التفصيل الكامل في التتبّع (BR-5a)'
      parts.push(note)
    }
    if (cell.suggested_hours !== null) parts.push(`المقترح: ${cell.suggested_hours} ساعة`)
    if (cell.out_of_roster) parts.push(cell.out_of_roster_accepted_at === null ? 'خارج الروستر — بانتظار القبول (FR-ATT-6)' : 'خارج الروستر — مقبول')
    if (locked) parts.push('مقفل (DS-59)')
    // P4-FIX-08: the MONTHLY `ClassificationSummaryRow` values were removed from the cell
    // tooltip. The tooltip keeps the crossing and ordinary attendance facts; the day's own
    // buckets live in the day-detail panel (GET /classification/day), and the summary is
    // kept solely for the department/contract totals (INV-9).
    if (cell.note) parts.push(cell.note)
    return parts.join(' · ')
  }

  // ── paste from Excel: position-anchored, server-diffed, applied on confirm ──
  function handlePaste(e: RClipboardEvent<HTMLDivElement>, row: GridContractRow, day: number) {
    const text = e.clipboardData.getData('text/plain')
    e.preventDefault()
    if (!text || departmentId === '') return
    const lines = text.replace(/\r\n?/g, '\n').split('\n')
    // Excel copies carry a trailing newline per row — strip ALL trailing empty lines,
    // never just one, or "8\n\n" would send a phantom [""] row. Keeping the last line
    // when everything is empty leaves exactly one cell, so `block` is never empty.
    while (lines.length > 1 && lines[lines.length - 1] === '') lines.pop()
    const block = lines.map((line) => line.split('\t'))
    pasteDiff.mutate(
      {
        department: departmentId,
        period,
        anchor: { employment_contract_id: row.employment_contract_id, day },
        block,
        exceptions_only: exceptionsOnly,
      },
      {
        onSuccess: (preview) => {
          setPasteReason('')
          setPasteError(null)
          setPasteDead(false)
          setPasteNote('')
          setPastePreview(preview)
        },
        onError: (err) => showToast(err.messageAr || err.messageEn || 'تعذّرت معاينة اللصق'),
      },
    )
  }

  function closePaste() {
    setPastePreview(null)
    setPasteError(null)
    setPasteReason('')
    setPasteDead(false)
    setPasteNote('')
  }

  function confirmPaste() {
    const preview = pastePreview
    if (!preview || applyPaste.isPending || pasteDead) return
    const reasonId = pasteReason || reasonRows[0]?.id || ''
    if (!reasonId) { setPasteError('اختر رمز السبب قبل التطبيق — إلزامي (§2.8)'); return }
    const note = pasteNote.trim() === '' ? null : pasteNote.trim()
    applyPaste.mutate(
      {
        diffId: preview.diff_id,
        body: { expected_change_count: preview.totals.change, reason_code_id: reasonId, note },
      },
      {
        onSuccess: (result) => {
          setPastePreview(null)
          const skipped = result.totals.same + result.totals.locked_conflict + result.totals.invalid
          showToast(
            `تم تطبيق ${result.totals.change} خلية بعد التأكيد — تم تجاهل ${skipped} (مقفل/غير صالح/مطابق)` +
            (result.out_of_range_cell_count > 0 ? ` · تجاهل ${result.out_of_range_cell_count} خلية خارج النطاق` : ''),
          )
        },
        // 409 PreviewStale / 404: the message stays INSIDE the modal, and the dead diff
        // cannot be re-clicked — the world moved; cancel and paste again.
        onError: (err) => {
          setPasteError(err.messageAr || err.messageEn || 'تعذّر تطبيق اللصق')
          if (err.status === 409 || err.status === 404) setPasteDead(true)
        },
      },
    )
  }

  // Identity FIRST: the diff is matched by position, and the user confirms against
  // identities, not against an ordering promise (grid.ts:462-465, :478-484).
  const diffCols: Col<PasteDiffRow>[] = [
    { key: 'name', header: 'الاسم', render: (r) => <span className="font-semibold text-slate-700">{r.person_name_ar}</span> },
    { key: 'jobNo', header: 'الرقم', render: (r) => (r.job_no === null ? <span className="text-slate-300">—</span> : <Code>{r.job_no}</Code>) },
    { key: 'contract', header: 'العقد', render: (r) => <Code className="text-[10px]">{r.employment_contract_id}</Code> },
    { key: 'day', header: 'اليوم', width: '46px', align: 'center', render: (r) => <span className="num font-bold">{r.day}</span> },
    { key: 'date', header: 'التاريخ', render: (r) => <span className="num text-[10px] text-slate-500">{fmtDate(r.date)}</span> },
    {
      key: 'before', header: 'الحالي', numeric: true,
      render: (r) => (r.before === null ? <span className="text-slate-300">فارغ</span> : <span className="num font-bold">{r.before}</span>),
    },
    {
      key: 'after', header: 'الملصق', numeric: true,
      render: (r) => (r.after === null ? <span className="text-slate-300">—</span> : <span className={cn('num font-bold', r.status === 'change' && 'text-blue-700')}>{r.after}</span>),
    },
    { key: 'status', header: 'الحالة', align: 'center', render: (r) => <Badge tone={DIFF_TONE[r.status]}>{PASTE_ROW_STATUS_LABELS[r.status]}</Badge> },
    { key: 'note', header: 'ملاحظة', render: (r) => <span className="text-[10px] text-slate-500">{r.note}</span> },
  ]

  /** The diff is multi-contract — the dialog says how many, never one borrowed name. */
  const pasteContractCount = pastePreview ? new Set(pastePreview.rows.map((r) => r.employment_contract_id)).size : 0
  /** §2.8: a hint only — the server is the authority and refuses (422) with no note on a
   *  discretionary row; the button is never blocked client-side on this (P3-T38). */
  const pasteNoteRequired = pastePreview ? pastePreview.rows.some((r) => r.note === PASTE_DISCRETION_NOTE) : false

  return (
    <Page
      screen={screen}
      icon={<Table2 className="w-4 h-4" />}
      scroll={false}
      toolbar={
        <>
          <Control label="الموقع">
            <ControlSelect value={effectiveSiteId} onChange={(e) => { setSiteId(e.target.value); setDepartmentId('') }}>
              {sites.map((s) => <option key={s.id} value={s.id}>{s.name_ar}</option>)}
            </ControlSelect>
          </Control>
          <Control label="القسم">
            <ControlSelect value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
              <option value="">كل الأقسام</option>
              {departments.map((d) => <option key={d.id} value={d.id}>{d.name_ar}</option>)}
            </ControlSelect>
          </Control>
          <Control label="الشهر">
            <ControlSelect value={month} onChange={(e) => setMonth(Number(e.target.value))}>
              {MONTH_OPTIONS.map((mo) => <option key={mo} value={mo}>{MONTHS_AR[mo - 1]} {year}</option>)}
            </ControlSelect>
          </Control>
          <Checkbox
            checked={exceptionsOnly}
            onChange={(e) => setExceptionsOnly(e.target.checked)}
            label="الاستثناءات فقط"
            className={cn('bg-slate-50 border border-slate-300 rounded px-2', isTouch ? 'min-h-[44px] text-sm' : 'py-1.5')}
          />
          <Control label="الكثافة">
            <Segmented touch={isTouch} value={density} onChange={setDensity} options={DENSITY_OPTIONS} />
          </Control>
          <Button touch={isTouch} variant={showLegend ? 'secondary' : 'ghost'} icon={<BookOpenText className="w-3.5 h-3.5" />} onClick={() => setShowLegend((v) => !v)}>
            دليل الرموز
          </Button>
          <div className="flex items-center gap-2 ms-auto">
            <Button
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
            <LegendSwatch className="bg-red-50" label="غياب" />
            <LegendSwatch className="bg-blue-50" label="إجازة معتمدة" />
            <LegendSwatch className="bg-amber-50" label="عطلة رسمية" />
            <LegendSwatch className="bg-slate-100" label="راحة / جمعة" />
            <LegendSwatch className="bg-violet-50" label="خارج الروستر" />
            <div className="flex items-center gap-1.5"><CornerDemo /> تعديل يدوي / تجاوز (زاوية 4px)</div>
            <div className="flex items-center gap-1.5"><UnderlineDemo cls="border-b border-slate-300" /> آلي</div>
            <div className="flex items-center gap-1.5"><UnderlineDemo cls="border-b border-dashed border-blue-500" /> يدوي</div>
            <div className="flex items-center gap-1.5"><UnderlineDemo cls="border-b border-dotted border-slate-400" /> مقترح</div>
            <div className="flex items-center gap-1.5"><UnderlineDemo cls="border-b-[3px] border-double border-emerald-500" /> مرحّل</div>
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
                  <div key={vi.key} style={{ position: 'absolute', top: vi.start, left: 0, width: rowW, height: vi.size }}>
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
                              title={siteNameById.get(item.group.site_id) ?? item.group.site_id}
                            />
                          )}
                          <span className="text-[10px] text-slate-500 shrink-0">عقود: <span className="num font-bold text-slate-700">{item.group.contract_count}</span></span>
                          {item.group.alerts.map((a) => (
                            <span key={a.kind} title={`أيام: ${a.days.join(', ')}`}>
                              <Badge tone={ALERT_TONE[a.kind]} dot>{ALERT_LABEL[a.kind]} × {a.days.length}</Badge>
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
                                  />
                                )
                              })}
                            </div>
                            <div className="sticky right-0 z-10 bg-white border-r border-slate-200 px-2 py-1 flex flex-col justify-center gap-0.5 overflow-hidden" style={{ width: m.NAME_W }}>
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className={cn('w-1.5 h-1.5 rounded-full shrink-0', siteDotClass(row.site_id))} title={siteNameById.get(row.site_id) ?? row.site_id} />
                                <span className="text-[10px] font-bold text-slate-700 truncate">{row.job_title_ar}</span>
                                <Badge tone={ATT_TYPE_TONE[row.attendance_type]} className="shrink-0">{row.attendance_type}</Badge>
                                {row.pattern_code !== null && <Code className="text-[9px] text-slate-400 shrink-0">{row.pattern_code}</Code>}
                              </div>
                              <div className="text-[9px] text-slate-400 truncate">{row.department_name_ar} · <Code>{row.employment_contract_id}</Code></div>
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
          {/*
            Phase-4 classification totals (spec §5): a DEPARTMENT row whose every value
            arrives on `GET /classification/summary`, computed server-side over the full
            set (INV-9). It is never summed from the contract rows above, and while the
            summary is unavailable every classification cell is «—», never 0 (grid.ts:256).
          */}
          <div dir="ltr" data-testid="classification-totals" className="shrink-0 flex w-max border-t-2 border-blue-200 bg-blue-50">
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
          <div className="p-2.5 space-y-2">
            {/* The hours field stays the DEFAULT mode and the first focusable field. */}
            {editorMode === 'hours' ? (
              <Field label="الساعات المعتمدة" hint="فارغ = بلا سجل — blank ≠ صفر (PRD-INV-7)">
                <Input numeric type="number" step="0.25" min={0} max={24} autoFocus disabled={writePending} value={draftHours} onChange={(e) => setDraftHours(e.target.value)} />
              </Field>
            ) : (
              <div className="flex gap-2">
                <Field label="من" className="flex-1">
                  <Input type="time" dir="ltr" autoFocus disabled={writePending} value={draftIn} onChange={(e) => setDraftIn(e.target.value)} />
                </Field>
                <Field label="إلى" className="flex-1">
                  <Input type="time" dir="ltr" disabled={writePending} value={draftOut} onChange={(e) => setDraftOut(e.target.value)} />
                </Field>
              </div>
            )}
            {/* §8: a totals-only cell has no clock times — the from-to mode is not offered (PD-12). */}
            {!editor.timesUnknown && (
              <Segmented
                value={editorMode}
                onChange={setEditorMode}
                options={[
                  { value: 'hours' as const, label: 'ساعات' },
                  { value: 'fromto' as const, label: 'من–إلى' },
                ]}
              />
            )}
            {draftError && <p className="text-[10px] text-red-600">{draftError}</p>}
            {editor.recordId !== null && (
              <Field label="نوع التعديل" hint="«سماح» يصنعه النظام وحده — لا يُختار هنا (record.ts:412)">
                <Select disabled={writePending} value={draftKind} onChange={(e) => setDraftKind(e.target.value as AdjustmentWriteKind)}>
                  {ADJUST_KIND_OPTIONS.map((k) => <option key={k} value={k}>{ADJUST_KIND_LABEL[k]}</option>)}
                </Select>
              </Field>
            )}
            {reasonCodesError !== null ? (
              <p className="text-[10px] text-red-600">{reasonCodesError}</p>
            ) : (
              <Field label={editor.recordId === null ? 'رمز السبب (اختياري لسجل جديد)' : 'رمز السبب'}>
                <Select disabled={writePending} value={effectiveReason} onChange={(e) => setDraftReason(e.target.value)}>
                  {reasonRows.map((rc) => <option key={rc.id} value={rc.id}>{rc.code} — {rc.name_ar}</option>)}
                </Select>
              </Field>
            )}
            <Field label="ملاحظة">
              <Textarea rows={2} disabled={writePending} value={draftNote} onChange={(e) => setDraftNote(e.target.value)} placeholder="سبب التعديل بالتفصيل — BR-16" />
            </Field>
          </div>
          <div className="px-2.5 py-1.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between rounded-b">
            <span className="text-[9px] text-slate-400 num">{writePending ? 'جارٍ الحفظ…' : 'Enter↓ · Tab→ · Esc'}</span>
            <div className="flex items-center gap-1.5">
              <Button variant="ghost" disabled={writePending} onClick={() => closeEditor(false)}>إلغاء</Button>
              <Button variant="primary" disabled={writePending || (reasonCodesError !== null && editor.recordId !== null)} onClick={() => closeEditor(true, 'down')}>حفظ</Button>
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
          // The detail is addressable (`day-detail`) only once the day read has answered:
          // its body — including the «لماذا هذا الرقم؟» action — is present with it, so a
          // consumer never reads a half-rendered panel.
          data-testid={dayQuery.data ? 'day-detail' : undefined}
          dir="rtl"
          className="fixed bottom-4 right-4 z-50 w-80 bg-white border border-slate-400 rounded shadow-2xl text-xs animate-zoomIn"
        >
          <div className="bg-slate-800 text-white px-2.5 py-1.5 flex items-center justify-between rounded-t">
            <span className="font-bold">تفصيل اليوم — يوم <span className="num">{selectedDay.day}</span></span>
            <button type="button" onClick={() => setSelectedDay(null)} className="text-[10px] text-slate-300 hover:text-white">إغلاق</button>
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
        <div className="fixed bottom-4 left-4 z-50 bg-slate-800 text-white text-xs px-3 py-2 rounded shadow-2xl flex items-center gap-2 animate-fadeIn max-w-sm">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" /> <span>{toast}</span>
        </div>
      )}

      {pastePreview && (
        <Modal
          open
          onClose={closePaste}
          title="تأكيد اللصق من Excel — مطابقة بالموضع"
          icon={<ClipboardPaste className="w-4 h-4" />}
          refId="§6.4.1"
          width="max-w-3xl"
          footer={
            <>
              <Button variant="secondary" onClick={closePaste}>إلغاء</Button>
              <Button
                variant="primary" icon={<CheckCircle2 className="w-3.5 h-3.5" />}
                disabled={pastePreview.totals.change === 0 || applyPaste.isPending || pasteDead || reasonCodesError !== null}
                onClick={confirmPaste}
              >
                تطبيق {pastePreview.totals.change} خلية متغيّرة
              </Button>
            </>
          }
        >
          <Callout tone="amber" title="لا يوجد تطبيق تلقائي" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
            كل خلية من الكتلة الملصقة تُطابَق بالموضع (اليوم) مع القيمة الحالية وتُتحقق فردياً في الخادم قبل عرضها هنا؛ التأكيد يطبّق فقط صفوف «تغيير» — الخلايا المقفلة وغير الصالحة تُستبعد تلقائياً.
          </Callout>
          <div className="text-[11px] text-slate-600">
            يشمل <span className="num font-bold">{pasteContractCount}</span> عقداً — العقد المرجع: <Code>{pastePreview.anchor.employment_contract_id}</Code> · كتلة تبدأ من يوم{' '}
            <span className="num font-bold">{pastePreview.anchor.day}</span> — <span className="num">{pastePreview.total_row_count}</span> خلية
            {pastePreview.out_of_range_cell_count > 0 && <> · <span className="num">{pastePreview.out_of_range_cell_count}</span> خلية خارج النطاق</>}
            {' · '}صالح حتى <span className="num">{fmtDateTime(pastePreview.expires_at)}</span>
          </div>
          {reasonCodesError !== null ? (
            <p className="text-[10px] text-red-600">{reasonCodesError}</p>
          ) : (
            <Field label="رمز السبب — إلزامي عند التطبيق (§2.8)">
              <Select value={pasteReason || reasonRows[0]?.id || ''} onChange={(e) => setPasteReason(e.target.value)}>
                {reasonRows.map((rc) => <option key={rc.id} value={rc.id}>{rc.code} — {rc.name_ar}</option>)}
              </Select>
            </Field>
          )}
          <Field
            label="تعليل التغيير (BR-16) — إلزامي عندما تتجاوز الساعات ما سجّله الجهاز"
            required={pasteNoteRequired}
            hint={pasteNoteRequired ? 'صف واحد أو أكثر يتجاوز ما سجّله الجهاز — الخادم يرفض التطبيق بلا تعليل (§2.8)' : undefined}
          >
            <Textarea
              rows={2}
              maxLength={PASTE_NOTE_MAX_LENGTH}
              aria-label="تعليل التغيير (BR-16)"
              disabled={applyPaste.isPending || pasteDead}
              value={pasteNote}
              onChange={(e) => setPasteNote(e.target.value)}
              placeholder="تعليل يوضّح سبب تجاوز الساعات المسجَّلة على الجهاز"
            />
          </Field>
          {pasteError && <Callout tone="red">{pasteError}</Callout>}
          <DataTable<PasteDiffRow>
            cols={diffCols}
            rows={[...pastePreview.rows]}
            rowKey={(r) => `${r.employment_contract_id}:${r.day}`}
            footer
            countLabel="خلية"
            rowTone={(r) => (r.status === 'locked_conflict' || r.status === 'invalid' ? 'danger' : r.status === 'change' ? 'warn' : undefined)}
          />
        </Modal>
      )}
    </Page>
  )
}
