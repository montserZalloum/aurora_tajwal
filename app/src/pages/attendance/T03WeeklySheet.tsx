import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { CalendarRange, ChevronRight, ChevronLeft, AlertTriangle, MoonStar, Sliders, Check, ExternalLink } from 'lucide-react'
import { Page, Control, ControlSelect, EmptyState } from '../../ui/Page'
import { Card, Callout } from '../../ui/Card'
import { DataTable, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Field, Input, Select, Textarea, Stat } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import type { ScreenDef } from '../../nav/screens'
import { Hours, type SegmentInput } from '@tajwal/contracts'
import {
  useGrid,
  useManualEntry,
  usePostAdjustment,
  usePutRecordSegments,
  type GridCell,
  type GridContractRow,
  type GridPersonGroup,
  type GridResponse,
} from '../../api/attendance'
import { ApiError } from '../../api/client'
import { useMe } from '../../api/auth'
import { KIND_TINT, SOURCE_UNDERLINE, NO_SOURCE_UNDERLINE } from './cell-styles'
import { useReasonCatalogue } from './useReasonCatalogue'
import { parseHoursDraft } from './hours-draft'
import { AttendanceSegmentSheet } from './AttendanceSegmentSheet'
import {
  ammanClockOf,
  draftOfSegment,
  emptyDraft,
  isRowEditable,
  segmentRowModel,
  segmentSummaryAr,
  SEGMENT_ORIGIN_AR,
  type SegmentDraft,
  type SegmentRowModel,
} from './segment-rows'
import { cn } from '../../lib/utils'
import { fmtDate, dayOfWeekAr } from '../../lib/format'
import { addDaysIso, ym, dayOfMonth } from '../../lib/iso-date'
import { useFlash } from '../../lib/use-flash'
import { useSiteDepartmentScope } from './site-department-scope'
import { TESTIDS } from '../../testids'
import { manualWriteErrorMessage } from './manual-write-messages'
// R8's two hour kinds, in the shared Arabic words T-1's F2 editor uses — one product vocabulary
// for one decision, so the two screens that post this endpoint cannot spell it two ways.
import { HOUR_ADJUSTMENT_KIND_AR, hourAdjustmentKinds } from './T01/logic'

/**
 * T-3 — كشف الدوام الأسبوعي للقسم (`docs/screens.md:101`: «نفس اليومي، بمدى
 * أسبوع»). WIRED (P3-T15).
 *
 * THE WEEK IS A SLICE OF THE DEPARTMENT GRID, not a payload of its own — no
 * Zod schema models a week-grain query (`gridQuerySchema`'s `period` is a
 * strict `yyyy-MM`; `listDailySheetsQuerySchema` aggregates per day, never per
 * contract). So this screen fetches T-1's own `GET /attendance/grid` for the
 * month the requested week starts in — and for the NEXT month too when the
 * seven days cross a month boundary — and slices each contract row's dense
 * `cells` to the seven dates on screen (the prototype's `gridByMonth` idea,
 * kept, over the hook instead of `buildGridRows`). On a boundary week the row
 * list is the UNION of both months (a contract that starts on the 1st exists
 * only in month B's response), and the second month has the SAME
 * pending/error surface as the first — a failed month never renders as blank
 * days, which would read as «no record» (INV-7).
 *
 * What that buys, for free, from the month payload:
 *   - ONE ROW PER CONTRACT (`grid.ts:299`) — a person holding two contracts
 *     renders as two rows; the prototype's «عقد متزامن» merge is deleted.
 *   - INV-9: the KPI strip states `GridResponse.total_person_count` and
 *     `GridResponse.totals.actual` VERBATIM, from the month response of
 *     `weekStart`'s month. «عرض الاستثناءات فقط» drives `exceptions_only` on
 *     the query — rows narrow SERVER-side; the totals never move. A per-week
 *     hours total has no server field (`GridResponse.totals` is month-scoped),
 *     so none is computed here — the figure is labelled «إجمالي الشهر
 *     (الخادم)».
 *   - INV-7: a cell's `hours === null` renders NOTHING (no «—», no digit);
 *     `"0.0"` renders as the exact string it arrived as.
 *
 * Suggested fill: the prototype's local «تحميل المقترح» invention is deleted;
 * a blank cell's `suggested_hours` shows as a muted hint in the cell's tooltip
 * only (the real suggestion flow is T-1's Ctrl+D / T-2). Sign-off is gone from
 * this screen entirely: the sheet that is signed is the DAILY sheet (T-2 /
 * T-9) — a week has no `daily_sheet` row — so the footer says so.
 *
 * PD-673 R1 (WS-E) — THE WRITE. The week cell SHOWS the day's IN–OUT, and a tap
 * CORRECTS the segments with T-2's own sheet (`AttendanceSegmentSheet`): a blank
 * editable day opens it on one empty pair, a day with typed segments opens it on
 * those segments. Saving is ONE call carrying the whole set — `segments`, never a
 * `seconds` body and never `to_seconds` (`manualEntrySchema`'s three arms are
 * mutually exclusive, `record.ts:381-402`) — and WHICH endpoint depends on the
 * SUBJECT: no record → `POST /attendance/manual`; a record →
 * `PUT /attendance/{id}/segments` with `expected_version` taken from the cell and
 * a reason ALWAYS present (`putRecordSegmentsSchema.reason_code_id` is not
 * nullable, `segment.ts:295-300`).
 *
 * The FIVE DAY STATES ARE DECIDED BY `segmentRowModel`, never by a guess here,
 * because they decide what opens: an exempt contract-day opens NOTHING (R9), a
 * device or mixed day opens a READ-ONLY note pointing at T-6 — §15 resolves a
 * half-device day there, never by typing over a punch (R7) — and only a
 * supervisor's own day reaches a typing field. The one exception is the legacy
 * `times_unknown` record (PD-126): it has REAL hours and NO clocks, so its
 * decimal box stays until the supervisor types the clocks it never had.
 *
 * Layout law unchanged: the day axis is LTR (Sunday leftmost) inside the RTL
 * page — one `dir="ltr"` wrapper, physical DOM order [total][day 1..7][name].
 */

/**
 * The shared sheet's per-row control ids, declared HERE because `testids.ts` is not
 * this lane's file (and T-2's ids belong to T-2). `AttendanceSegmentSheet` takes the
 * whole set per screen, so T-3 names its own rather than borrowing — a T-3 spec can
 * then `getByTestId(T3_SEG.in(0))` without a T-2 row ever being on screen.
 */
const T3_SEG = {
  row: 't3-seg-row',
  add: 't3-seg-add',
  remove: 't3-seg-remove',
  endsNextDay: 't3-seg-ends-next-day',
  startsNextDay: 't3-seg-starts-next-day',
  in: (index: number) => `t3-seg-in-${index}`,
  out: (index: number) => `t3-seg-out-${index}`,
} as const

/** R7: the only way out of a device or mixed day — T-6, where the punch is visible. */
const T3_DEVICE_LINK = 't3-device-link'

// ── presentation tables (the client keeps these — grid.ts:46-48) ─────────

/** The cell editor's reason-code domain (PD-286 — `api/db/seed/catalog.ts:38`). */
const ADJUST_REASON_DOMAIN = 'attendance_correction'

/**
 * INV-7's grey zero, answered by the contracts' `Hours` — never by parsing the
 * string here. A malformed `hours` string must not throw at RENDER (there is
 * no ErrorBoundary in app/src): one odd cell stays one odd, non-grey cell.
 */
function isZeroHours(hours: string): boolean {
  try {
    return Hours.fromDecimalHours(hours).isZero()
  } catch {
    return false
  }
}

function dm(iso: string) { return `${iso.slice(8, 10)}/${iso.slice(5, 7)}` }

type RowEntry = { group: GridPersonGroup; row: GridContractRow }

/** contract id → its row inside one month's response. */
function indexByContract(grid: GridResponse | null): Map<string, RowEntry> {
  const map = new Map<string, RowEntry>()
  for (const group of grid?.groups ?? []) {
    for (const row of group.rows) map.set(row.employment_contract_id, { group, row })
  }
  return map
}

/**
 * The modal's target. A LEGACY `times_unknown` row opens it to restate its HOURS (R8's separate
 * act, on a day whose times do not move); a device or mixed row opens it read-only, to say where
 * the repair happens (R7). Neither writes a `seconds` body any more, so the record id is
 * `string | null` only because the read-only device modal carries the same shape.
 */
type EditingCell = {
  date: string
  name: string
  jobTitle: string
  recordId: string | null
  /** §2.15's optimistic concurrency — sent back as `expected_version`. NEVER defaulted (PD-288). */
  version: number | null
  /** The cell's own hours string at open — the dirty check compares against it, no parsing. */
  hours: string | null
  /** PD-673 R1: what the day HOLDS. Decided by the shared row model, never guessed here. */
  model: SegmentRowModel
}

/**
 * THE CLOCK WRITE'S TARGET (PD-673 R1): the day whose segments the shared sheet is
 * correcting. A separate state from `editing` because it is a different act on a
 * different screen element — the sheet writes `segments`, the modal writes hours — and
 * a supervisor must never have two editors open for the same day.
 */
type SegmentCellEntry = {
  contractId: string
  date: string
  name: string
  /** No record → `POST /attendance/manual`; a record → `PUT /attendance/{id}/segments`. */
  recordId: string | null
  /** §2.15 — the record's own version, sent back as `expected_version`, never defaulted. */
  version: number | null
  /** The cell's own segments as drafts: the sheet opens on exactly what the day holds. */
  drafts: SegmentDraft[]
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [siteId, setSiteId] = useState('')
  const [departmentId, setDepartmentId] = useState('')
  const [weekStart, setWeekStart] = useState('2026-08-16') // Sunday
  const [exceptionsOnly, setExceptionsOnly] = useState(false)
  const { message: toast, flash } = useFlash()

  const [editing, setEditing] = useState<EditingCell | null>(null)
  const [segmentCell, setSegmentCell] = useState<SegmentCellEntry | null>(null)
  const [editHours, setEditHours] = useState('')
  const [editReason, setEditReason] = useState('')
  /**
   * R8: WHICH KIND OF HOURS ACT — a raise or a cut, and the SERVER decides which one the numbers
   * allow (`postAdjustmentSchema`, record.ts:614-622). Asked, never derived: inferring «discretion»
   * from a number that went up would put the product decision in the screen.
   */
  const [editKind, setEditKind] = useState<'discretion' | 'approved_reduction'>('discretion')
  const [editNote, setEditNote] = useState('')
  const [editError, setEditError] = useState<string | null>(null)

  // ── the wired toolbar catalogues (PD-286): first site / first department ──
  const {
    sites,
    departments,
    effectiveSiteId,
    effectiveDepartmentId,
    deferredDepartmentId,
    catalogueError,
  } = useSiteDepartmentScope({ siteId, departmentId })
  const { rows: reasonRows, error: reasonCodesError } = useReasonCatalogue(ADJUST_REASON_DOMAIN)

  /**
   * WHO MAY BE SENT TO T-6 (PD-673 R7, §20). «راجع البصمة» is a door to T-6, and T-6 is
   * `attendance.punch.manage` (`nav/screens.ts:132`) — the one code that guards all three
   * punch routes (`punches.controller.ts:29,41,62`). A caller without it would be refused at
   * the route, so the control is HIDDEN rather than shown and then refused: the same way
   * T-2 and T-10 leave `deviceHref` unset. A visible control that can only fail is worse
   * than an absent one, and the day itself stays readable — R7's evidence is the
   * supervisor's to read whoever they are.
   *
   * `GET /auth/me` carries no permission code of its own (`api/auth.ts`'s header), so this
   * read asks for nothing the caller may not ask; no punch query is fired from here.
   */
  const canOpenPunchInspector = useMe().data?.permissions.includes('attendance.punch.manage') === true

  // ── the week and its month(s) ────────────────────────────────────────────
  const weekDates = useMemo(() => Array.from({ length: 7 }, (_, i) => addDaysIso(weekStart, i)), [weekStart])
  const monthA = ym(weekDates[0]) // weekStart's own month — identity and totals come from it
  const monthB = ym(weekDates[6])
  const crossesBoundary = monthB !== monthA

  // grid.ts:79-83 — ONE DEPARTMENT AT A TIME: useGrid stays disabled until an id is chosen.
  const gridQueryA = useGrid({ department: deferredDepartmentId || undefined, period: monthA, exceptionsOnly })
  const gridQueryB = useGrid({
    department: crossesBoundary ? deferredDepartmentId || undefined : undefined,
    period: monthB,
    exceptionsOnly,
  })

  /**
   * INV-9's strip must not blink to «—» while a re-parameterised query
   * (exceptions toggled, same department+month) is in flight: keep the last
   * answer for THIS department and month and show it until the server answers.
   * A week navigation to another month does NOT fall back — the totals belong
   * to the month on screen, so the skeleton shows instead.
   */
  const [lastGrid, setLastGrid] = useState<GridResponse | null>(null)
  useEffect(() => {
    if (gridQueryA.data) setLastGrid(gridQueryA.data)
  }, [gridQueryA.data])
  const grid =
    gridQueryA.data ??
    (lastGrid && lastGrid.department_id === deferredDepartmentId && lastGrid.period === monthA ? lastGrid : null)
  const gridB = crossesBoundary ? gridQueryB.data ?? null : null

  const byContractA = useMemo(() => indexByContract(grid), [grid])
  const byContractB = useMemo(() => indexByContract(gridB), [gridB])
  /** DS-59's TWO locks per month: the column lock is `locked_days`; the cell lock is `GridCell.locked`. */
  const lockedDaysA = useMemo(() => new Set(grid?.locked_days ?? []), [grid])
  const lockedDaysB = useMemo(() => new Set(gridB?.locked_days ?? []), [gridB])

  /**
   * Contract rows, in render order — one row per CONTRACT (grid.ts:299). On a
   * boundary week the UNION of both months' responses: A first, then month B's
   * extras (a contract that starts on the 1st exists only in B), each appended
   * under its own person group. `cellFor` still reads each day's cell from
   * whichever month's payload actually holds the contract.
   */
  const flatRows = useMemo<RowEntry[]>(() => {
    const out: RowEntry[] = []
    const seen = new Set<string>()
    for (const source of [grid, gridB]) {
      for (const group of source?.groups ?? []) {
        for (const row of group.rows) {
          if (seen.has(row.employment_contract_id)) continue
          seen.add(row.employment_contract_id)
          out.push({ group, row })
        }
      }
    }
    return out
  }, [grid, gridB])

  /** The seven-day slice: each date's cell comes from the response of ITS OWN month. */
  function cellFor(contractId: string, iso: string): GridCell | null {
    const map = ym(iso) === monthA ? byContractA : byContractB
    return map.get(contractId)?.row.cells[dayOfMonth(iso) - 1] ?? null
  }
  function isLocked(contractId: string, iso: string): boolean {
    const cell = cellFor(contractId, iso)
    if (!cell || cell.locked) return true
    return (ym(iso) === monthA ? lockedDaysA : lockedDaysB).has(dayOfMonth(iso))
  }

  const manualEntry = useManualEntry()
  // PD-673 R8: the HOURS endpoint. The retired `PUT /attendance/{id}` (with
  // `to_seconds` + `kind: 'correction'`) is gone from this screen and from the client API
  // altogether — it restated a whole day in decimal hours, which is the shape R1/R3 retired.
  const postAdjustment = usePostAdjustment()
  // PD-673 R1: the write a day that ALREADY has a record uses when its SEGMENTS change.
  const putSegments = usePutRecordSegments()
  const writePending = manualEntry.isPending || postAdjustment.isPending || putSegments.isPending

  function changeWeek(delta: number) { setWeekStart((w) => addDaysIso(w, delta * 7)) }

  // ── the per-cell editor (minimal; the write invalidates and refetches) ────
  /**
   * WHAT A TAP OPENS, decided by the day's own state (`segmentRowModel`) and by
   * nothing else. The five states answer different questions and a screen that guessed
   * between them would ask a supervisor to type over a device's punch (R7) or to fill a
   * box for a contract that is exempt from fingerprints (R9):
   *
   *   exempt          → nothing at all; the cell already says «معفى»
   *   device, mixed   → a READ-ONLY note and a way to T-6 (§15 resolves it there)
   *   legacy          → R8's HOURS act, on a day whose TIMES do not move (PD-126: real hours, no
   *                     clocks — yet). Restating those hours is an adjustment with a reason and a
   *                     note, NOT a correction of what happened: `PUT /attendance/{id}`'s
   *                     `to_seconds` arm is gone, and `POST /{id}/adjustments` is its successor.
   *   blank, accepted → the shared CLOCK sheet, seeded from the day itself
   */
  function openEditor(entry: RowEntry, iso: string) {
    if (writePending) return
    const contractId = entry.row.employment_contract_id
    const cell = cellFor(contractId, iso)
    if (!cell || isLocked(contractId, iso)) return

    const model = segmentRowModel({
      contractExempt: cell.contract_exempt,
      segments: cell.segments,
      // §20's suggestion prefill has NO source on T-3: the grid cell carries
      // `suggested_hours` and nothing else (`grid.ts:232`), the week runs no suggest
      // query, and this screen's «المقترح هنا للعلم» position is stated in the header
      // above and in the operations guide. So a blank cell seeds ONE EMPTY PAIR, which
      // is what `draftOfSuggestion` would produce for a proposal of nothing.
      suggestion: [],
      hasRecord: cell.record_id !== null,
      timesUnknown: cell.times_unknown,
    })

    // R9: an exempt contract-day has no clocks to correct and no editor to open.
    if (model.state === 'exempt') return

    // The clocks, for the day whose own segments (or absence of them) a supervisor types.
    if (isRowEditable(model) && model.state !== 'legacy') {
      const fromCell = cell.segments.map(draftOfSegment)
      setSegmentCell({
        contractId,
        date: cell.date,
        name: entry.group.name_ar,
        recordId: cell.record_id,
        version: cell.version,
        drafts: fromCell.length > 0 ? fromCell : [emptyDraft()],
      })
      setEditReason('')
      // A NEW correction must not inherit the previous day's justification (PD-288).
      setEditNote('')
      setEditError(null)
      return
    }

    setEditing({
      date: cell.date,
      name: entry.group.name_ar,
      jobTitle: entry.row.job_title_ar,
      recordId: cell.record_id,
      version: cell.version,
      hours: cell.hours,
      model,
    })
    // Only a legacy `times_unknown` record ever SEES the decimal box now (PD-126): it has real
    // hours and no clocks, and the box is the only thing that can speak for it until someone
    // types the clocks it never had.
    setEditHours(model.state === 'legacy' ? (cell.hours ?? '') : '')
    setEditReason('')
    setEditKind('discretion')
    // A NEW adjustment must not inherit the previous one's justification (PD-288).
    setEditNote('')
    setEditError(null)
  }

  /**
   * THE CLOCK WRITE — one call carrying the WHOLE segment set (PD-673 R1).
   *
   * `segments` REPLACES rather than appends (`putRecordSegmentsSchema`), so a split day
   * is one call with both halves, never two calls and never the first pair alone. There
   * is no `seconds` arm anywhere on this path: `manualEntrySchema` refuses a body that
   * states one day twice (`record.ts:381-402`), and hours come from the server.
   */
  function saveSegments(segments: SegmentInput[]) {
    const target = segmentCell
    if (!target || writePending) return
    const reason = editReason
    const note = editNote.trim() === '' ? null : editNote.trim()
    // A typed create is a manual assertion, and a record's segment set is superseded
    // only BY CHECK (`putRecordSegmentsSchema.reason_code_id` is not nullable).
    if (!reason) { flash('اختر سبب إدخال الأوقات'); return }
    if (reasonRows.find((row) => row.id === reason)?.requires_note && !note) {
      flash('أضف ملاحظة لهذا السبب قبل الحفظ')
      return
    }
    const onSuccess = () => { setSegmentCell(null); flash('تم تثبيت أوقات الدوام.') }
    const onError = (err: ApiError) => flash(manualWriteErrorMessage(err, 'تعذّر حفظ الأوقات'))

    if (target.recordId !== null) {
      // PD-288: `expected_version` is never defaulted — a null version refuses the commit.
      if (target.version === null) { flash('نسخة السجل غير معروفة — أعد تحميل الشبكة'); return }
      putSegments.mutate(
        {
          id: target.recordId,
          body: { segments, reason_code_id: reason, note, expected_version: target.version },
        },
        { onSuccess, onError },
      )
      return
    }

    manualEntry.mutate(
      {
        contract_id: target.contractId,
        entry_date: target.date,
        segments,
        // T-3 offers no roster proposal to accept (see `openEditor`), so nothing here is
        // an acceptance — claiming one would put a supervisor's hand on a record that
        // says the roster proposed it (D2).
        accepted_suggestion: false,
        suggested_seconds: null,
        reason_code_id: reason,
        note,
      },
      { onSuccess, onError },
    )
  }

  /**
   * R8's HOURS ACT, and the ONLY hours write on this screen: `POST /attendance/{id}/adjustments`
   * on a LEGACY `times_unknown` record — the payable target in the package's `{ seconds }` shape,
   * with the supervisor's kind of act (a raise / a cut) that the server CHECKS against the figures
   * (record.ts:614-622).
   *
   * TWO ARMS ARE GONE, both of which stated a whole day in decimal hours and neither of which the
   * contracts accept any more: the `to_seconds` `PUT /attendance/{id}` correction, and the
   * `POST /attendance/manual { seconds }` create. The create arm was ALSO unreachable — `legacy`
   * requires a record (`segmentRowModel`), so `recordId` is never null on this path, and a day with
   * no record takes `saveSegments` (a `segments` body) instead.
   */
  function saveEditor() {
    const ed = editing
    if (!ed || writePending) return
    // PD-673 R1: the decimal box belongs to a LEGACY `times_unknown` record and to
    // nothing else. A device or mixed day is evidence (R7) — an hours write here would
    // silently re-state a day the supervisor never typed.
    if (ed.model.state !== 'legacy') return
    if (ed.recordId === null) { setEditError('سجل اليوم غير موجود على الشبكة — أعد التحميل'); return }
    const text = editHours.trim()
    // Unchanged — a string compare against the cell's own text, no parsing: no write
    // (PD-288; subsumes INV-7's blank-on-blank no-op).
    if (text === (ed.hours ?? '')) { setEditing(null); return }
    if (text === '') {
      setEditError('سجل موجود لا يُلغى من هنا — blank ≠ صفر (PRD-INV-7)')
      return
    }
    const parsed = parseHoursDraft(text)
    if (!parsed.ok) { setEditError(parsed.error); return }
    const reason = editReason
    const note = editNote.trim() === '' ? null : editNote.trim()
    const onError = (err: ApiError) => setEditError(manualWriteErrorMessage(err, 'تعذّر حفظ التعديل'))
    const onSuccess = () => {
      setEditing(null)
      flash('تم تثبيت التعديل وربطه بسجل التدقيق (BR-16).')
    }
    if (!reason) { setEditError('اختر سبب إدخال الدوام'); return }
    if (reasonRows.find((row) => row.id === reason)?.requires_note && !note) {
      setEditError('أضف ملاحظة لهذا السبب قبل الحفظ')
      return
    }
    // BR-16, and `postAdjustmentSchema`'s own superRefine (record.ts:651-659): a raise carries
    // the sentence somebody has to defend, so it is refused here rather than at the server.
    if (editKind === 'discretion' && !note) {
      setEditError('الإضافة تحتاج ملاحظة توضّح سببها قبل الحفظ')
      return
    }
    // PD-288: `expected_version` is never defaulted — a null version refuses the commit.
    if (ed.version === null) { setEditError('نسخة السجل غير معروفة — أعد تحميل الشبكة'); return }
    postAdjustment.mutate(
      {
        id: ed.recordId,
        body: {
          kind: editKind,
          to_seconds: parsed.seconds,
          reason_code_id: reason,
          note,
          override_id: null,
          expected_version: ed.version,
        },
      },
      { onSuccess, onError },
    )
  }

  function cellTooltip(name: string, cell: GridCell, locked: boolean): string {
    const parts = [`${name} — ${dayOfWeekAr(cell.date)} ${dm(cell.date)}`, cell.kind]
    // R9: an exempt contract-day says so FIRST, because a supervisor reading «بلا سجل» on an
    // exempt row would conclude somebody forgot the day rather than that the contract has no
    // attendance to record.
    if (cell.contract_exempt) parts.push('معفى من البصمة')
    parts.push(cell.hours === null ? 'بلا سجل (blank)' : `${cell.hours} ساعة`)
    // §20: WHO vouches for each period, per segment — a split day is not one origin, and a
    // tooltip that named only the day-level `source` would hide the half a supervisor must
    // question. Chosen by the enum value, never the raw key.
    for (const segment of cell.segments) {
      parts.push(`${ammanClockOf(segment.in_at)}–${ammanClockOf(segment.out_at)} · ${SEGMENT_ORIGIN_AR[segment.origin]}`)
    }
    if (cell.has_open_evidence) parts.push('تعارض بين الحضور المعتمد وبصمة الجهاز')
    if (cell.source !== null) parts.push(`المصدر: ${cell.source}`)
    if (cell.adjusted) parts.push('تعديل يدوي مطبَّق')
    if (cell.crosses_midnight) parts.push('وردية ليلية تعبر منتصف الليل — تُحتسب مرة واحدة في يوم الدخول (BR-5)')
    // The deleted «تحميل المقترح» button's only honest survivor: a muted hint on a
    // BLANK cell's tooltip, never a rendered digit (INV-7) and never a local fill.
    if (cell.hours === null && cell.suggested_hours !== null) parts.push(`المقترح: ${cell.suggested_hours} ساعة`)
    if (cell.out_of_roster) parts.push(cell.out_of_roster_accepted_at === null ? 'خارج الروستر — بانتظار القبول (FR-ATT-6)' : 'خارج الروستر — مقبول')
    if (locked) parts.push('مقفل (DS-59)')
    if (cell.note) parts.push(cell.note)
    return parts.join(' · ')
  }

  // ── columns: [total][day 1..7][name], physical order inside dir="ltr" ─────
  const totalCol: Col<RowEntry> = {
    key: 'total', header: 'إجمالي الشهر', align: 'center', width: '96px',
    className: 'bg-blue-50/30', headClass: 'bg-blue-50/60 text-blue-900',
    // The contract's own MONTH total, the server's string verbatim — a per-week
    // row total has no server field and is never summed here.
    render: ({ row }) => <span className="num font-bold text-blue-700">{row.totals.actual}</span>,
  }

  const dayCols: Col<RowEntry>[] = weekDates.map((iso) => ({
    key: `day-${iso}`,
    header: (
      <div className="text-center leading-tight">
        <div className="text-slate-600 font-semibold">{dayOfWeekAr(iso)}</div>
        <div className="num text-[9px] text-slate-400">{dm(iso)}</div>
      </div>
    ),
    align: 'center',
    width: '92px',
    render: (entry) => {
      const cell = cellFor(entry.row.employment_contract_id, iso)
      if (!cell) {
        // The other month's response has not landed (or has no such contract) — a
        // blank day on screen, never a fabricated one.
        return <div className="min-h-[44px]" />
      }
      const locked = isLocked(entry.row.employment_contract_id, iso)
      // R9: an exempt cell opens NOTHING, so it must not look tappable — the cursor and
      // the hover ring would otherwise promise an editor that does not exist. It stays a
      // focusable button so the tooltip («معفى من البصمة») is still reachable.
      const inert = locked || cell.contract_exempt
      return (
        <button
          type="button"
          data-testid={TESTIDS.t3.cell}
          data-row-key={entry.row.employment_contract_id}
          data-col-key={iso}
          data-person-key={entry.group.job_no ?? entry.group.name_ar}
          data-record-id={cell.record_id ?? ''}
          disabled={locked}
          onClick={() => openEditor(entry, iso)}
          title={cellTooltip(entry.group.name_ar, cell, locked)}
          className={cn(
            'relative w-full min-h-[44px] rounded flex items-center justify-center transition',
            KIND_TINT[cell.kind],
            cell.source === null ? NO_SOURCE_UNDERLINE : (SOURCE_UNDERLINE[cell.source] ?? 'border-b border-slate-400'),
            locked ? 'opacity-60 cursor-not-allowed' : cell.contract_exempt ? 'opacity-60 cursor-default' : 'hover:ring-1 hover:ring-inset hover:ring-blue-300 cursor-pointer',
            inert && 'hover:ring-0',
          )}
        >
          {cell.adjusted && (
            <span className="absolute top-0 right-0 w-0 h-0 border-t-[7px] border-l-[7px] border-t-amber-600 border-l-transparent" />
          )}
          {cell.crosses_midnight && <MoonStar className="absolute bottom-0.5 left-0.5 w-2.5 h-2.5 text-indigo-500" />}
          {/* PD-673 R1, §20: the week cell answers «WHEN was he here?», not «how many hours?».
              T-3 is the screen a supervisor reads across a whole week, so a cell that shows only
              a decimal cannot be compared with the day they just approved on T-2 — the same day
              in the same week must read the same way on both. The IN–OUT pair is that reading;
              the hours string stays underneath it, the server's own, never recomputed. */}
          {cell.contract_exempt ? (
            // R9: a fixed-pay exempt day has no clocks to show and no hours to claim.
            <span data-testid={TESTIDS.t3.exemptCell} className="text-[10px] text-slate-500">
              معفى
            </span>
          ) : cell.segments.length > 0 ? (
            <span className="flex flex-col items-center leading-tight">
              <span data-testid={TESTIDS.t3.segmentCell} className="num text-[11px] font-bold text-slate-800">
                {ammanClockOf(cell.segments[0]!.in_at)}–{ammanClockOf(cell.segments[0]!.out_at)}
              </span>
              {cell.segments.length > 1 && (
                <span className="text-[9px] text-slate-500">{cell.segments.length} فترات</span>
              )}
              {cell.hours !== null && (
                <span className={cn('num text-[9px]', isZeroHours(cell.hours) ? 'text-slate-400' : 'text-slate-500')}>
                  {cell.hours}
                </span>
              )}
            </span>
          ) : (
            /* PRD-INV-7 — a blank cell renders nothing at all; a recorded zero renders its own
               string in grey. A totals-only day keeps the hours and gains NO clocks, because it
               has none. */
            cell.hours !== null && (
              <span className={cn('num font-bold text-[12px]', isZeroHours(cell.hours) ? 'text-slate-400' : 'text-slate-800')}>
                {cell.hours}
              </span>
            )
          )}
        </button>
      )
    },
  }))

  const nameCol: Col<RowEntry> = {
    key: 'name', header: 'اسم الموظف والمسمى الوظيفي', width: '180px', sticky: true,
    render: ({ group, row }) => (
      <div>
        <div className="font-bold text-slate-800 flex items-center gap-1.5">
          <span>{group.name_ar}</span>
          {group.job_no !== null && <Code className="text-[10px] text-slate-400 font-normal">{group.job_no}</Code>}
        </div>
        <div className="text-[10px] text-slate-500 flex items-center gap-1.5">
          <span>{row.job_title_ar}</span>
          {group.contract_count > 1 && <Badge tone="purple">{group.contract_count} عقود</Badge>}
        </div>
      </div>
    ),
  }

  const cols: Col<RowEntry>[] = [totalCol, ...dayCols, nameCol]
  const departmentName =
    departments.find((d) => d.id === effectiveDepartmentId)?.name_ar ?? grid?.department_name_ar ?? ''

  // The second month is treated exactly like the first: while it is pending the
  // whole table is a skeleton, and its failure is the same `ApiError` callout —
  // never five blank days that read as «no record» (INV-7).
  const gridPending =
    !effectiveDepartmentId ||
    (gridQueryA.isPending && !grid) ||
    (crossesBoundary && gridQueryB.isPending && !gridB)
  const gridError =
    (gridQueryA.isError && !grid ? gridQueryA.error : null) ??
    (crossesBoundary && gridQueryB.isError && !gridB ? gridQueryB.error : null)

  return (
    <Page
      screen={screen}
      icon={<CalendarRange className="w-4 h-4" />}
      toolbar={(
        <>
          <div className="flex items-center bg-slate-50 border border-slate-300 rounded overflow-hidden">
            <button data-testid={TESTIDS.t3.weekPrevious} onClick={() => changeWeek(-1)} title="الأسبوع السابق" className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-600 hover:bg-slate-200">
              <ChevronRight className="w-4 h-4" />
            </button>
            <span data-testid={TESTIDS.t3.weekRange} data-week-start={weekDates[0]} data-week-end={weekDates[6]} className="num text-sm font-bold text-slate-800 px-2">{fmtDate(weekDates[0])} – {fmtDate(weekDates[6])}</span>
            <button data-testid={TESTIDS.t3.weekNext} onClick={() => changeWeek(1)} title="الأسبوع التالي" className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-600 hover:bg-slate-200">
              <ChevronLeft className="w-4 h-4" />
            </button>
          </div>

          <Control label="الموقع">
            <ControlSelect data-testid={TESTIDS.t3.site} value={effectiveSiteId} onChange={(e) => { setSiteId(e.target.value); setDepartmentId('') }}>
              {sites.map((s) => <option key={s.id} value={s.id}>{s.name_ar}</option>)}
            </ControlSelect>
          </Control>

          <Control label="القسم">
            <ControlSelect data-testid={TESTIDS.t3.department} value={effectiveDepartmentId} onChange={(e) => setDepartmentId(e.target.value)}>
              {departments.map((d) => <option key={d.id} value={d.id}>{d.name_ar}</option>)}
            </ControlSelect>
          </Control>

          <label className="flex items-center gap-1.5 cursor-pointer bg-slate-50 hover:bg-slate-100 border border-slate-300 rounded px-3 min-h-[44px] text-sm">
            <input type="checkbox" checked={exceptionsOnly} onChange={(e) => setExceptionsOnly(e.target.checked)} className="w-4 h-4 rounded text-blue-600" />
            <span className="font-semibold text-slate-700">عرض الاستثناءات فقط</span>
          </label>
        </>
      )}
    >
      <Card className="shrink-0" bodyClass="p-2.5">
        <div className="flex flex-wrap items-center gap-4">
          {/* INV-9 — both figures are the payload's own, VERBATIM, from weekStart's
              month response; they never move when «عرض الاستثناءات فقط» narrows the rows. */}
          <Stat label="عدد العاملين (الخادم)" value={grid ? <Num kind="int" value={grid.total_person_count} /> : <span className="text-slate-300">—</span>} />
          <div className="h-6 w-px bg-slate-200" />
          <Stat
            label="إجمالي الشهر (الخادم)"
            value={grid ? <span className="num">{grid.totals.actual}</span> : <span className="text-slate-300">—</span>}
          />
          <div className="h-6 w-px bg-slate-200" />
          <Stat label="الأسبوع المعروض" value={<span className="num">{fmtDate(weekDates[0])} – {fmtDate(weekDates[6])}</span>} />
        </div>
      </Card>

      {/* A failed catalogue read is a visible error, not an empty picker (PD-288 item 9's pattern, as T-1). */}
      {catalogueError && (
        <Callout tone="red" title="تعذّر تحميل دليل المواقع/الأقسام" icon={<AlertTriangle className="w-3.5 h-3.5" />} className="shrink-0">
          {catalogueError.messageAr || catalogueError.messageEn || 'تعذّر الاتصال بالخادم'}
          {catalogueError.traceId && (
            <span className="block num text-[10px] mt-1 opacity-70">trace: {catalogueError.traceId}</span>
          )}
        </Callout>
      )}
      {reasonCodesError && (
        <Callout tone="amber" title="دليل رموز السبب" icon={<AlertTriangle className="w-3.5 h-3.5" />} className="shrink-0">
          {reasonCodesError}
        </Callout>
      )}

      <Card
        title={`كشف الأسبوع — ${departmentName}`}
        icon={<CalendarRange className="w-3.5 h-3.5" />}
        refId="FR-ATT-11"
        bodyClass="p-0"
        className="flex-1 min-h-0"
        footer={(
          <span className="text-slate-500">
            التوقيع يتم على الكشف اليومي (T-2) — الأسبوع عرضٌ للقراءة والتعديل، لا مستند اعتماد.
          </span>
        )}
      >
        {gridPending ? (
          <div className="flex-1 min-h-0 p-2 space-y-1.5 animate-pulse">
            {Array.from({ length: 8 }).map((_, i) => <div key={i} className="h-11 bg-slate-100 rounded" />)}
          </div>
        ) : gridError ? (
          <Callout tone="red" title="تعذّر تحميل شبكة الدوام" icon={<AlertTriangle className="w-3.5 h-3.5" />} className="m-3">
            {gridError.messageAr || gridError.messageEn || 'تعذّر الاتصال بالخادم'}
            {gridError.traceId && <span className="block num text-[10px] mt-1 opacity-70">trace: {gridError.traceId}</span>}
          </Callout>
        ) : grid && flatRows.length === 0 ? (
          <EmptyState title="لا توجد صفوف" hint="لا عقود مطابقة في هذا القسم لهذا الشهر — ولا حتى مع إيقاف «عرض الاستثناءات فقط» بالضرورة." />
        ) : grid ? (
          <div dir="ltr" className="flex-1 min-h-0 flex flex-col">
            <DataTable
              touch
              cols={cols}
              rows={flatRows}
              rowKey={({ row }) => row.employment_contract_id}
              empty="لا توجد صفوف"
            />
          </div>
        ) : null}
      </Card>

      <Modal
        open={!!editing}
        onClose={() => { if (!writePending) setEditing(null) }}
        icon={<Sliders className="w-4 h-4 text-blue-400" />}
        title={editing?.model.state === 'legacy' ? 'توثيق وتعديل دوام يوم واحد' : 'أوقات هذا اليوم'}
        refId="BR-16"
        width="max-w-lg"
        footer={(
          <>
            <Button variant="secondary" touch onClick={() => setEditing(null)} disabled={writePending}>إلغاء</Button>
            {/* No save on a read-only day (R7): the modal's only job there is to say where
                the repair happens. */}
            {editing?.model.state === 'legacy' && (
              <Button variant="primary" touch icon={<Check className="w-4 h-4" />} onClick={saveEditor} disabled={writePending}>
                {writePending ? 'جارٍ الحفظ…' : 'تثبيت التعديل'}
              </Button>
            )}
          </>
        )}
      >
        {editing && (
          <>
            <div className="p-2 bg-blue-50 border border-blue-200 rounded flex items-center justify-between">
              <div>
                <div className="font-bold text-blue-950">{editing.name}</div>
                <div className="text-[10px] text-blue-700">{editing.jobTitle}</div>
              </div>
              <Badge tone="blue" mono>{dayOfWeekAr(editing.date)} {dm(editing.date)}</Badge>
            </div>
            {editing.model.state === 'legacy' ? (
              <>
                {/* PD-126: a legacy `times_unknown` record has REAL hours and NO clocks, so the
                    decimal box is the only thing that can speak for it — and it is the ONLY day that
                    still sees one (PD-673 R1). What it now WRITES is R8's adjustment, not a
                    correction: the kind below is the supervisor's statement of a raise or a cut, and
                    the server checks it against the day's numbers (record.ts:614-622). */}
                <div className="grid grid-cols-2 gap-3">
                  <Field label="الساعات المعتمدة الجديدة" required hint="لا يغيّر أوقات الدخول والخروج">
                    <Input numeric type="number" step="0.25" value={editHours} onChange={(e) => setEditHours(e.target.value)} className="text-center" />
                  </Field>
                  <Field label="رمز السبب" required>
                    <Select data-testid={TESTIDS.t3.reason} value={editReason} onChange={(e) => setEditReason(e.target.value)}>
                      <option value="">اختر السبب</option>
                      {reasonRows.map((r) => <option key={r.id} value={r.id}>{r.name_ar}</option>)}
                    </Select>
                  </Field>
                </div>
                <Field label="نوع التعديل" hint="يتحقق الخادم أن الرقم إضافة أم خصم" required>
                  <Select data-testid={TESTIDS.t3.kind} value={editKind} onChange={(e) => setEditKind(e.target.value as 'discretion' | 'approved_reduction')}>
                    {hourAdjustmentKinds().map((kind) => <option key={kind} value={kind}>{HOUR_ADJUSTMENT_KIND_AR[kind]}</option>)}
                  </Select>
                </Field>
                <Field label="ملاحظة المشرف التفصيلية (سجل التدقيق)" hint={reasonRows.find((row) => row.id === editReason)?.requires_note ? 'مطلوبة لهذا السبب' : undefined}>
                  <Textarea data-testid={TESTIDS.t3.note} rows={2} value={editNote} onChange={(e) => setEditNote(e.target.value)} placeholder="اكتب سبب التعديل بالتفصيل..." />
                </Field>
              </>
            ) : (
              /* R7 / §20: a device or mixed day is EVIDENCE. Its clocks are shown, never
                 typed over, and the repair — pairing, completion, the conflict decision —
                 happens on T-6 where the punch itself is visible. */
              <Callout tone="amber" title="أوقات البصمة — لا تُكتب من هنا" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
                <p className="text-[11px]">{segmentSummaryAr(editing.model)}</p>
                <ul className="num mt-1.5 space-y-0.5 text-[11px]">
                  {editing.model.segments.map((segment) => (
                    <li key={segment.pair_id}>
                      {ammanClockOf(segment.in_at)}–{ammanClockOf(segment.out_at)} · {SEGMENT_ORIGIN_AR[segment.origin]}
                    </li>
                  ))}
                </ul>
                {/* R7 / §20: the door to T-6 exists only for a caller who may open it —
                    `canOpenPunchInspector`, the same permission T-6 itself is gated on. Without
                    it the note still reads (the clocks are evidence), and the repair simply is
                    not offered here. */}
                {canOpenPunchInspector && (
                  <Link
                    data-testid={T3_DEVICE_LINK}
                    to="/attendance/punch-inspector"
                    className="mt-2 inline-flex min-h-[44px] items-center gap-1 text-[11px] font-bold text-blue-700 underline"
                  >
                    <ExternalLink className="w-3 h-3" />
                    راجع البصمة
                  </Link>
                )}
              </Callout>
            )}
            {editError && (
              <Callout data-testid={TESTIDS.t3.error} tone="red" title="تعذّر الحفظ" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
                {editError}
              </Callout>
            )}
          </>
        )}
      </Modal>

      {/* PD-673 R1: THE SAME CLOCK EDITOR T-2 USES, on the day's own segments. The reason
          and the note ride INSIDE it (`reasonAndNote`) because a segments change is a
          change of a standing record: it needs its own justification exactly as the hours
          modal does, and one shared justification field is the whole of that discipline. */}
      <AttendanceSegmentSheet
        open={segmentCell !== null}
        onClose={() => { if (!writePending) setSegmentCell(null) }}
        onSave={saveSegments}
        pending={writePending}
        drafts={segmentCell?.drafts ?? []}
        title={segmentCell ? `أوقات دوام ${segmentCell.name}` : 'أوقات الدوام'}
        testIds={{
          sheet: TESTIDS.t3.segmentSheet,
          row: T3_SEG.row,
          add: T3_SEG.add,
          remove: T3_SEG.remove,
          endsNextDay: T3_SEG.endsNextDay,
          startsNextDay: T3_SEG.startsNextDay,
          in: T3_SEG.in,
          out: T3_SEG.out,
        }}
        reasonAndNote={(
          <div className="space-y-2 border-t border-slate-200 pt-2">
            <Field label="رمز السبب" required>
              <Select data-testid={TESTIDS.t3.reason} value={editReason} onChange={(e) => setEditReason(e.target.value)}>
                <option value="">اختر السبب</option>
                {reasonRows.map((r) => <option key={r.id} value={r.id}>{r.name_ar}</option>)}
              </Select>
            </Field>
            <Field label="ملاحظة المشرف التفصيلية (سجل التدقيق)" hint={reasonRows.find((row) => row.id === editReason)?.requires_note ? 'مطلوبة لهذا السبب' : undefined}>
              <Textarea data-testid={TESTIDS.t3.note} rows={2} value={editNote} onChange={(e) => setEditNote(e.target.value)} placeholder="اكتب سبب التعديل بالتفصيل..." />
            </Field>
          </div>
        )}
      />

      {toast && (
        <div className="fixed bottom-4 inset-x-0 flex justify-center z-50 pointer-events-none">
          <div className="bg-slate-900 text-white text-xs px-3 py-2 rounded shadow-lg">{toast}</div>
        </div>
      )}
    </Page>
  )
}
