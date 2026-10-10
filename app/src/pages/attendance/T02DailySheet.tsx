import { useEffect, useMemo, useRef, useState } from 'react'
import { TESTIDS } from '../../testids'
import {
  CalendarCheck, ChevronRight, ChevronLeft, CheckCheck, Edit3, Lock, CheckCircle2,
  AlertTriangle, FileSignature, Sliders, Wifi, MoonStar,
} from 'lucide-react'
import { Page, Control, ControlSelect, EmptyState } from '../../ui/Page'
import { Card, Callout } from '../../ui/Card'
import { Num, Code } from '../../ui/Num'
import { Badge } from '../../ui/Badge'
import { Button, IconButton } from '../../ui/Button'
import { Field, Input, Select, Stat } from '../../ui/Field'
import { AttendanceSegmentSheet } from './AttendanceSegmentSheet'
import { SegmentCell } from './SegmentCell'
import {
  draftOfSegment,
  draftOfSuggestion,
  toSegmentInputs,
  type SegmentDraft,
} from './segment-rows'
import { Modal } from '../../ui/Modal'
import { AttendanceAdjustmentDialog } from '../../ui/AttendanceAdjustmentDialog'
import type { ScreenDef } from '../../nav/screens'
import { Hours } from '@tajwal/contracts'
import type { SegmentInput, SourceFlag } from '@tajwal/contracts'
import {
  useAcceptOutOfRoster,
  useGrid,
  useManualEntry,
  usePostAdjustment,
  usePutRecordSegments,
  useSuggest,
  type GridContractRow,
  type GridPersonGroup,
  type SuggestedFillRow,
} from '../../api/attendance'
import {
  useApprovalDailySheets,
  useDailySheetApproval,
  useDailySheetReadiness,
  useRouteSignSheet,
  useApprovalAct,
  useUnsignedSheetDays,
  useAttendanceCorrectionReasons,
} from '../../api/approval-routing'
import { Link, useSearchParams } from 'react-router-dom'
import { approvalChainsLinkFor, chainLevelPhraseAr } from '../../lib/approval-chain-scope'
import { ApprovalPath } from '../../ui/ApprovalPath'
import { UnstaffedClientStationWarning } from '../../ui/UnstaffedClientStationWarning'
import { ApprovalChanges } from '../../ui/ApprovalChanges'
import { ApprovalRoutePicker, approvalRouteStatus } from '../../ui/ApprovalRoutePicker'
import type { ApiError } from '../../api/client'
import { KIND_TINT } from './cell-styles'
import { parseHoursDraft } from './hours-draft'
import { isDayChange } from './T02/logic'
// R8's two hour kinds, in the words the supervisor picks them by. The labels live in T-1's
// logic module because T-1's F2 editor is the other screen that posts this endpoint, and a
// screen must not spell its own second version of the same product word.
import { HOUR_ADJUSTMENT_KIND_AR, hourAdjustmentKinds } from './T01/logic'

/** T-6, the punch inspector — `app/src/nav/screens.ts:132`. Named here because the §20 device
 *  link is the one control that has to leave T-2, and a `#/…` hash is not a route in this app. */
const T6_ROUTE = '/attendance/punch-inspector'

/**
 * R8's two hour kinds as the picker offers them: the endpoint's own vocabulary, in the shared
 * Arabic words (`T01/logic.ts`'s `HOUR_ADJUSTMENT_KIND_AR`), so T-2 and T-1 cannot drift into
 * two spellings of «the supervisor said this was a raise».
 */
const HOUR_KIND_OPTIONS = hourAdjustmentKinds().map((value) => ({ value, label: HOUR_ADJUSTMENT_KIND_AR[value] }))
import { cn } from '../../lib/utils'
import { fmtDate, dayOfWeekAr } from '../../lib/format'
import { addDaysIso, ym, dayOfMonth } from '../../lib/iso-date'
import { useRememberedDay } from '../../lib/remembered-choice'
import { useSiteDepartmentScope } from './site-department-scope'
import { useFlash } from '../../lib/use-flash'
import { usePatternNames } from '../../api/name-resolvers'
import { manualWriteErrorMessage } from './manual-write-messages'
import { useMe } from '../../api/auth'

/**
 * T-2 — كشف الدوام اليومي للقسم (`docs/screens.md:100`): one department, one day, on a
 * tablet (DS-54 — every target ≥44px, `text-sm`, `touch` on the primitives). WIRED
 * (P3-T15 lane B).
 *
 * THE DAY IS A SLICE OF THE DEPARTMENT GRID, exactly as T-3's week is: no Zod schema
 * models a day-grain per-contract query, so this screen fetches T-1's own
 * `GET /attendance/grid` for the month the requested date falls in and reads
 * `cells[day - 1]` of each contract row (dense, index 0 = day 1 — grid.ts:118-121).
 * One row per CONTRACT (grid.ts:299). The day sign-off reads the day's `daily_sheet`
 * row from `useDailySheets({ department, date })` and signs through `useSignSheet` —
 * `GET /api/daily-sheets` and `POST …/{id}/sign` landed under P3-T27 (PD-322…PD-326).
 * A failed call renders as an `ApiError` callout with `messageAr` + trace id, never a
 * crash, and with no sheet row for the day the sign button is disabled («لا كشف لهذا
 * اليوم بعد»).
 *
 * Suggested fill is PRE-LOADED (spec.md:355, :464): an effect keyed on
 * (department, date) posts `POST /attendance/suggest` once and puts each row's
 * `suggested_hours` into the input of every contract whose cell has `record_id ===
 * null` — source label «مقترح». The prototype's «تحميل المقترح التلقائي» button is
 * deleted. Committing a pre-filled input (Enter/blur) is §2.10's acceptance:
 * `useManualEntry` with `accepted_suggestion: true` and the suggestion's own
 * `suggested_seconds` when the text is unchanged from what the server suggested
 * (PD-140 — the server re-walks the roster against what the client was SHOWN), else
 * `accepted_suggestion: false` with the typed clock PAIR (PD-673 R1 — the wire shape is
 * `segments`, never a `seconds` body). A cell WITH a record commits through the modal
 * as `usePostAdjustment` (R8 — the payable hours of a day whose times do not move, with
 * the `expected_version` the cell shipped, never defaulted, PD-288); a cell with NO
 * record opens the clock sheet instead, because a day that never had attendance has no
 * hours to restate.
 *
 * The DS-59 lock comes ONLY from the server (PD-143): the day's sheet row reporting
 * `status !== 'open'`, or a local `justSigned` flag set exclusively in the sign
 * mutation's `onSuccess` — never on the click. A 409/4xx shows `messageAr` in the
 * modal and locks nothing.
 *
 * Timing (owner's ruling, PD-291): the sign button is DISABLED until the day's sheet
 * row is known — «جارٍ تحميل كشف اليوم…» while the list is in flight, «لا كشف لهذا
 * اليوم بعد» once it settled without one. No intent is queued; the POST is only ever
 * sent with a known id, from a tap that happened after the row arrived.
 */

// ── presentation tables (the client keeps these — grid.ts:46-48) ─────────────

/** spec.md:364 — out-of-roster violet. DataTable's `rowTone` has no violet member
 *  (DataTable.tsx:54-60), so this screen renders its own <tr> and states the class. */
const OUT_OF_ROSTER_ROW = 'bg-violet-200 hover:bg-violet-300/60'

const SOURCE_TONE: Record<SourceFlag | 'مقترح' | 'غير مسجل', 'emerald' | 'blue' | 'purple' | 'slate' | 'amber'> = {
  'آلي': 'emerald',
  'يدوي': 'blue',
  'مرحّل': 'purple',
  'مصلح': 'purple',
  'مقترح': 'slate',
  'غير مسجل': 'amber',
}

/** The cell editor's reason-code domain (PD-286 — `api/db/seed/catalog.ts:38`). */

type RowEntry = { group: GridPersonGroup; row: GridContractRow }

/**
 * The row's HOURS editor — R8's separate act, and only ever on a day that HAS a record
 * (`POST /attendance/{id}/adjustments` is by id; a blank day has none, and reaches the clock
 * sheet instead — see `openEditor`).
 */
type EditingCell = {
  name: string
  jobTitle: string
  /** The record the hours act is posted against, and the day it belongs to. */
  recordId: string
  date: string
  /** §2.15's optimistic concurrency — sent back as `expected_version`. NEVER defaulted (PD-288). */
  version: number | null
  /** The cell's own hours string at open — the dirty check compares against it, no parsing. */
  hours: string | null
}

function unsignedDaysText(count: number): string {
  const number = new Intl.NumberFormat('ar-JO').format(count)
  if (count === 0) return 'لا توجد أيام بلا كشف موقَّع'
  if (count === 1) return 'يوم واحد بلا كشف موقَّع'
  if (count === 2) return 'يومان بلا كشف موقَّع'
  if (count <= 10) return `${number} أيام بلا كشف موقَّع`
  return `${number} يوماً بلا كشف موقَّع`
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const me = useMe()
  const canReadApprovalChains = me.data?.permissions.includes('workflow.approval_chain.read') === true
  const [searchParams] = useSearchParams()
  const [siteId, setSiteId] = useState(() => searchParams.get('site') ?? '')
  const [departmentId, setDepartmentId] = useState(() => searchParams.get('department') ?? '')
  const [date, setDate] = useRememberedDay('tajwal.t2.date') // G-12: last day chosen, else today
  const { message: toast, flash } = useFlash()

  useEffect(() => {
    const linkedSite = searchParams.get('site')
    const linkedDepartment = searchParams.get('department')
    const linkedDate = searchParams.get('date')
    if (linkedSite) setSiteId(linkedSite)
    if (linkedDepartment) setDepartmentId(linkedDepartment)
    if (linkedDate && /^\d{4}-\d{2}-\d{2}$/.test(linkedDate)) setDate(linkedDate)
  }, [searchParams, setDate])

  const [manualReason, setManualReason] = useState('')
  const [manualNote, setManualNote] = useState('')
  const inputRefs = useRef(new Map<string, HTMLInputElement>())

  const [editing, setEditing] = useState<EditingCell | null>(null)
  /** PD-673 §20: which row the multi-segment editor is open on, and the pairs it opened with. */
  const [segmentEntry, setSegmentEntry] = useState<{ entry: RowEntry; drafts: SegmentDraft[] } | null>(null)
  const [editHours, setEditHours] = useState('')
  const [editReason, setEditReason] = useState('')
  /**
   * R8: WHAT KIND OF HOURS ACT THIS IS — a raise or a cut, and the SERVER decides which one the
   * numbers allow (`postAdjustmentSchema`, record.ts:614-622). The client does not derive it from
   * the two figures: choosing «discretion» because the number went up would put a product
   * decision in a screen, and a mismatch must be refused in Arabic rather than quietly folded.
   */
  const [editKind, setEditKind] = useState<'discretion' | 'approved_reduction'>('discretion')
  const [editNote, setEditNote] = useState('')
  const [editError, setEditError] = useState<string | null>(null)

  const [signOffOpen, setSignOffOpen] = useState(false)
  /** DS-59 — set ONLY in the sign mutation's onSuccess, never on the click. */
  const [justSigned, setJustSigned] = useState(false)
  const [signError, setSignError] = useState<string | null>(null)
  const [missingChainError, setMissingChainError] = useState(false)
  const [signRoute, setSignRoute] = useState<string[]>([])
  /** Confirm tapped while the sheet list was still landing — see the header note. */

  // ── the wired toolbar catalogues (PD-286): first site / first department ──
  const {
    sites,
    departments,
    effectiveSiteId,
    effectiveDepartmentId,
    deferredDepartmentId,
    catalogueError,
  } = useSiteDepartmentScope({ siteId, departmentId })
  const correctionReasonsQuery = useAttendanceCorrectionReasons(Boolean(deferredDepartmentId))
  const reasonRows = correctionReasonsQuery.data?.rows ?? []
  const reasonCodesError = correctionReasonsQuery.isError
    ? `تعذّر تحميل رموز السبب — ${correctionReasonsQuery.error.messageAr || 'خطأ غير متوقع'}`
    : correctionReasonsQuery.isSuccess && reasonRows.length === 0
      ? 'تعذّر تحميل رموز السبب — لا توجد أسباب للتعديل'
      : null

  const period = ym(date)
  const day = dayOfMonth(date)

  // grid.ts:79-83 — ONE DEPARTMENT AT A TIME: useGrid stays disabled until an id is chosen.
  const gridQuery = useGrid({ department: deferredDepartmentId || undefined, period, exceptionsOnly: false })
  const grid = gridQuery.data ?? null

  /** The day's own `daily_sheet` row (sync.ts:772): `status` drives the DS-59 lock. */
  // ONE DEPARTMENT'S sheet, never «every department's for the day»: the list is not asked
  // until the department id is known (a foreign department's signed sheet would otherwise
  // lock this screen, and be the id a sign would post to).
  const sheetsQuery = useApprovalDailySheets(deferredDepartmentId || undefined, effectiveSiteId || undefined, date)
  const sheet = sheetsQuery.data?.rows[0] ?? null
  const readinessQuery = useDailySheetReadiness(deferredDepartmentId || undefined, date, !!deferredDepartmentId)
  const readiness = readinessQuery.data ?? null
  const approvalQuery = useDailySheetApproval(sheet?.id, !!deferredDepartmentId)
  const approval = approvalQuery.data ?? null
  const signStartStationId = approval?.action_station_id ?? approval?.chain_stations.find((station) => station.station_kind === 'preparer')?.station_id ?? null
  const signRouteStatus = approvalRouteStatus(approval?.chain_stations ?? [], approval?.route_options ?? [], signStartStationId, signRoute)
  const returnedToPreparer = approval?.state === 'returned' && approval.action_station_id !== null &&
    approval.chain_stations.find((station) => station.station_id === approval.action_station_id)?.station_kind === 'preparer' &&
    approval.can_edit_returned
  const sheetLocked = justSigned || (sheet !== null && sheet.status !== 'open' && !returnedToPreparer)
  const unsignedDaysQuery = useUnsignedSheetDays(deferredDepartmentId || undefined, date, !!deferredDepartmentId)

  const flatRows = useMemo<RowEntry[]>(() => {
    const out: RowEntry[] = []
    for (const group of grid?.groups ?? []) {
      for (const row of group.rows) out.push({ group, row })
    }
    return out
  }, [grid])
  const patternCodes = useMemo(
    () => [...new Set(flatRows.flatMap(({ row }) => row.pattern_code && !row.pattern_name_ar ? [row.pattern_code] : []))],
    [flatRows],
  )
  const patternNames = usePatternNames(patternCodes)

  // ── the writes ──────────────────────────────────────────────────────────────
  const manualEntry = useManualEntry()
  // PD-673 R8: the hours endpoint. The retired `PUT /attendance/{id}` (`to_seconds` arm) is
  // gone from this screen — an hours act is R8's SEPARATE endpoint, and a `correction` that
  // restated a whole day in decimal hours is exactly what R1/R3 retired.
  const postAdjustment = usePostAdjustment()
  const acceptOutOfRoster = useAcceptOutOfRoster()
  // PD-673 R1: the write a day that ALREADY has a record uses when its segments change.
  const putSegments = usePutRecordSegments()
  const suggest = useSuggest()
  const signSheet = useRouteSignSheet()
  const approvalAct = useApprovalAct()
  const signPending = signSheet.isPending || approvalAct.isPending
  const writePending = manualEntry.isPending || postAdjustment.isPending || acceptOutOfRoster.isPending || putSegments.isPending
  const readinessWritePending = useRef(false)
  useEffect(() => {
    if (readinessWritePending.current && !writePending) void readinessQuery.refetch()
    readinessWritePending.current = writePending
  }, [writePending, readinessQuery.refetch])

  // A new (department, day) discards every day-scoped local fact: the suggestion
  // prefill, the edits, and the just-signed flag all belong to the day they name.
  // The FIRST department arriving (the catalogue landing after mount, '' → id) is not a
  // change of day: a sign confirmed while the catalogue was still loading stays queued.
  const dayKeyRef = useRef<string | null>(null)
  useEffect(() => {
    const prev = dayKeyRef.current
    const next = `${deferredDepartmentId}|${date}`
    dayKeyRef.current = next
    if (!isDayChange(prev, next)) return
    setJustSigned(false)
    setSignError(null)
    setMissingChainError(false)
    setSignRoute([])
    setEditing(null)
  }, [deferredDepartmentId, date])

  /**
   * §2.10's pre-load (spec.md:355, :464): one POST per (department, date). It WRITES
   * NOTHING — accepting a suggestion is the manual entry below. `suggest` is a
   * mutation rather than a query because the route is a POST; keying the effect on
   * the two query params is what keeps it to one call per pair.
   */
  useEffect(() => {
    if (!deferredDepartmentId) return
    suggest.mutate({ department: deferredDepartmentId, date })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deferredDepartmentId, date])

  const suggestions = useMemo(() => {
    const map = new Map<string, SuggestedFillRow>()
    // A stale answer (the previous day's) never fills the day on screen.
    if (suggest.data && suggest.data.date === date) {
      for (const row of suggest.data.rows) map.set(row.employment_contract_id, row)
    }
    return map
  }, [suggest.data, date])

  // NO PREFILL EFFECT ANY MORE (PD-673 R1). §2.10's prefill existed to drop a NUMBER into a
  // numeric box; the row now renders the proposal's own two clocks straight from
  // `suggestions`, so there is no draft to land and nothing to clear on a successful write.

  function changeDay(delta: number) { setDate((d) => addDaysIso(d, delta)) }

  // ── the segment row's two acts (PD-673 R1, study §20) ─────────────────────

  /**
   * ENTER OR TAP ON THE PREFILLED PAIR — «حفظ والتالي» without a button.
   *
   * A day with no record is `POST /attendance/manual` carrying `segments` (the NEW shape —
   * never a `seconds` body), and a day that already has one is `PUT /attendance/{id}/segments`,
   * which is the endpoint that exists for exactly this: a record that gains or corrects
   * segments without becoming a second record.
   *
   * `accepted_suggestion` is TRUE only when the pair is untouched from the roster's own
   * proposal. It is the flag D2 hangs the origin on: an accepted suggestion becomes
   * attendance whose origin is «مقترح من الروستر — اعتمده المشرف», and a supervisor's own
   * clock is «يدوي». Claiming acceptance for a retyped pair would put a supervisor's hand on a
   * record that says the roster proposed it.
   */
  function acceptSegments(entry: RowEntry, draft: SegmentDraft) {
    if (writePending || sheetLocked) return
    const cell = entry.row.cells[day - 1]
    if (!cell || cell.locked || cell.contract_exempt) return
    const contractId = entry.row.employment_contract_id
    const segments = toSegmentInputs([draft])
    const proposal = suggestions.get(contractId)?.segments ?? []
    const untouched = proposal.some(
      (s) => draft.in_at === draftOfSuggestion(s).in_at && draft.out_at === draftOfSuggestion(s).out_at,
    )

    if (cell.record_id !== null && cell.version !== null) {
      // A day that ALREADY has a record always carries a reason, even when the pair is the
      // untouched proposal: `putRecordSegmentsSchema.reason_code_id` is NOT nullable, so the
      // server asks who superseded the standing record's own segments. This is the same CHECK
      // an adjustment carries, and it is why the «untouched» shortcut exists only on the
      // blank-day path below.
      const reason = manualReason
      const note = manualNote.trim() || null
      if (!reason) { flash('اختر سبب تعديل الأوقات'); return }
      if (reasonRows.find((row) => row.id === reason)?.requires_note && !note) {
        flash('أضف ملاحظة لهذا السبب قبل الحفظ')
        return
      }
      putSegments.mutate(
        { id: cell.record_id, body: { segments, reason_code_id: reason, note, expected_version: cell.version } },
        {
          onSuccess: () => flash('تم تعديل أوقات الدوام.'),
          onError: (err) => flash(manualWriteErrorMessage(err, 'تعذّر تعديل الأوقات')),
        },
      )
      return
    }

    const segments2 = segments
    manualEntry.mutate(
      {
        contract_id: contractId,
        entry_date: cell.date,
        segments: segments2,
        accepted_suggestion: untouched,
        suggested_seconds: null,
        reason_code_id: untouched ? null : manualReason,
        note: untouched ? null : (manualNote.trim() || null),
      },
      {
        onSuccess: () => flash(untouched ? 'تم قبول المقترح وتثبيت السجل.' : 'تم تثبيت الأوقات وربطها بسجل التدقيق.'),
        onError: (err) => flash(manualWriteErrorMessage(err, 'تعذّرت كتابة السجل')),
      },
    )
  }

  /** Open the multi-segment editor on the cell's own segments, or on the roster's proposal. */
  function openSegmentSheet(entry: RowEntry) {
    if (writePending || sheetLocked) return
    const cell = entry.row.cells[day - 1]
    if (!cell || cell.locked || cell.contract_exempt) return
    const fromCell = cell.segments.map(draftOfSegment)
    const fromSuggestion = (suggestions.get(entry.row.employment_contract_id)?.segments ?? []).map(draftOfSuggestion)
    setSegmentEntry({
      entry,
      drafts: fromCell.length > 0 ? fromCell : fromSuggestion.length > 0 ? fromSuggestion : [{ in_at: '', out_at: '', ends_next_day: false, starts_next_day: false }],
    })
  }

  /**
   * The sheet's save: ONE write, carrying the WHOLE segment set.
   *
   * `segments` REPLACES rather than appends (`putRecordSegmentsSchema`), so a split day is a
   * single call with both halves — never two calls, and never the first pair alone. The
   * one-segment case takes the same path, because «the sheet saved one pair» and «Enter
   * accepted the prefilled pair» are the same act and must produce the same request.
   */
  function saveSegmentSheet(segments: SegmentInput[]) {
    if (!segmentEntry) return
    const entry = segmentEntry.entry
    const cell = entry.row.cells[day - 1]
    if (!cell) { setSegmentEntry(null); return }
    const reason = manualReason
    const note = manualNote.trim() || null
    if (!reason) { flash('اختر سبب إدخال الأوقات'); return }
    if (reasonRows.find((row) => row.id === reason)?.requires_note && !note) {
      flash('أضف ملاحظة لهذا السبب قبل الحفظ')
      return
    }
    if (cell.record_id !== null && cell.version !== null) {
      putSegments.mutate(
        { id: cell.record_id, body: { segments, reason_code_id: reason, note, expected_version: cell.version } },
        {
          onSuccess: () => { setSegmentEntry(null); flash('تم تعديل أوقات الدوام.') },
          onError: (err) => flash(manualWriteErrorMessage(err, 'تعذّر تعديل الأوقات')),
        },
      )
      return
    }
    manualEntry.mutate(
      {
        contract_id: entry.row.employment_contract_id,
        entry_date: cell.date,
        segments,
        accepted_suggestion: false,
        suggested_seconds: null,
        reason_code_id: reason,
        note,
      },
      {
        onSuccess: () => { setSegmentEntry(null); flash('تم تثبيت الأوقات وربطها بسجل التدقيق.') },
        onError: (err) => flash(manualWriteErrorMessage(err, 'تعذّرت كتابة السجل')),
      },
    )
  }

  // ── the per-row editor (a record's hours adjustment — the modal supplies reason + note) ──
  /**
   * THE ROW'S ONE EDIT ACT, and WHICH editor it opens is the cell's own state (PD-673 R1/R8).
   *
   *   no record yet → the CLOCK SHEET, the one editor a day with no attendance has. A blank day
   *     has no times to correct and no hours to restate, so the hours box that used to sit here
   *     could only ever file `POST /attendance/manual { seconds }` — a day stated as a duration
   *     with nothing that says WHEN (R1), a body `manualEntrySchema` no longer accepts.
   *   has a record  → the HOURS box, which is R8's SEPARATE act: the payable hours of a day
   *     whose times do not move, posted to `POST /attendance/{id}/adjustments`. The TIMES of a
   *     day that has them are edited from the segment cell beside it (`openSegmentSheet`).
   */
  function openEditor(entry: RowEntry) {
    if (writePending || sheetLocked) return
    const cell = entry.row.cells[day - 1]
    if (!cell || cell.locked) return
    if (cell.record_id === null) { openSegmentSheet(entry); return }
    setEditing({
      name: entry.group.name_ar,
      jobTitle: entry.row.job_title_ar,
      date: cell.date,
      recordId: cell.record_id,
      version: cell.version,
      hours: cell.hours,
    })
    setEditHours(cell.hours ?? '')
    setEditReason('')
    setEditKind('discretion')
    // A NEW adjustment must not inherit the previous one's justification (PD-288).
    setEditNote('')
    setEditError(null)
  }

  /**
   * `POST /attendance/{id}/adjustments` (PD-673 R8, §14) — THE ONLY HOURS WRITE ON THIS SCREEN.
   *
   * `to_seconds` here is the PAYABLE TARGET in the package's `{ seconds }` shape, and `kind` is
   * the supervisor's statement of intent that the server CHECKS against the numbers
   * (record.ts:614-622). There is no `seconds` body and no `to_seconds kind: 'correction'` left:
   * both stated a whole day in decimal hours, which R1/R3 retired.
   */
  function saveEditor() {
    const ed = editing
    if (!ed || writePending) return
    const text = editHours.trim()
    if (text === (ed.hours ?? '')) { setEditing(null); return } // unchanged — no request
    if (text === '') {
      setEditError('لا يمكن حذف سجل موجود من هذا الحقل؛ اترك الساعات كما هي أو أدخل صفراً.')
      return
    }
    const parsed = parseHoursDraft(text)
    if (!parsed.ok) { setEditError(parsed.error); return }
    const reason = editReason
    const note = editNote.trim() === '' ? null : editNote.trim()
    const onError = (err: ApiError) => setEditError(manualWriteErrorMessage(err, 'تعذّر حفظ التعديل'))
    const onSuccess = () => {
      setEditing(null)
      flash('تم تثبيت التعديل وربطه بسجل التدقيق.')
    }
    // §5.8's reason discipline binds the ADJUSTMENT: no reason, no write.
    if (!reason) { setEditError('اختر رمز السبب'); return }
    if (reasonRows.find((row) => row.id === reason)?.requires_note && !note) {
      setEditError('أضف ملاحظة لهذا السبب قبل الحفظ')
      return
    }
    // BR-16, and `postAdjustmentSchema`'s own superRefine (record.ts:651-659): a raise is only
    // defensible with the sentence somebody has to stand behind, so the client refuses it before
    // the server does rather than after.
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

  // ── §5.3.8(1) — the out-of-roster acceptance is a POSITIVE act (FR-ATT-6) ─────
  function acceptRow(entry: RowEntry) {
    const cell = entry.row.cells[day - 1]
    if (!cell || cell.record_id === null || acceptOutOfRoster.isPending) return
    acceptOutOfRoster.mutate(
      { id: cell.record_id, body: { reason_code_id: null, note: null } },
      {
        onSuccess: () => flash('تم قبول دوام خارج الروستر — أصبح قابلاً للاحتساب.'),
        onError: (err) => flash(manualWriteErrorMessage(err, 'تعذّر قبول الاستثناء')),
      },
    )
  }

  // ── the sign-off (DS-59 — the lock comes from the server, never from the click) ──
  function confirmSignOff() {
    if (signPending) return
    setSignError(null)
    setMissingChainError(false)
    if (!readinessQuery.isSuccess || !readinessQuery.data.ready) {
      setSignError('لا يمكن الإرسال قبل اكتمال التحقق من جاهزية الحضور.')
      void readinessQuery.refetch()
      return
    }
    if (sheet) {
      const onSuccess = () => {
        setJustSigned(true)
        setSignOffOpen(false)
        flash(returnedToPreparer ? 'تمت إعادة إرسال الكشف إلى محطته التالية.' : 'تم إرسال الكشف إلى محطة الاعتماد.')
      }
      const onError = (err: ApiError) => {
        setSignError(err.messageAr || 'تعذّر إرسال الكشف')
        setMissingChainError(err.code === 'ApprovalChainMissing')
        if (err.code === 'DailySheetNotReady') void readinessQuery.refetch()
      }
      if (returnedToPreparer && approval?.action_station_id) {
        approvalAct.mutate({
          stationId: approval.action_station_id,
          body: { subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve', route: signRoute, note: null },
        }, { onSuccess, onError })
      } else {
        signSheet.mutate({ id: sheet.id, body: { signed_by: null, note: null, route: signRoute } }, { onSuccess, onError })
      }
    } else {
      // Unreachable from the UI (the buttons are disabled until `sheet` is known) — kept as
      // the belt-and-braces refusal so a stale closure can never post to an unknown id.
      setSignError('لا كشف لهذا اليوم بعد')
    }
  }
  /** PD-291: the sign action is offered only once the day's sheet row is known. */
  const sheetReady = sheet !== null && readinessQuery.isSuccess && readiness?.ready === true
  const sheetHint = sheetsQuery.isError
    ? (sheetsQuery.error.messageAr || 'تعذّر تحميل كشف اليوم')
    : !deferredDepartmentId || sheetsQuery.isPending
      ? 'جارٍ تحميل كشف اليوم…'
      : !sheet
        ? 'لا كشف لهذا اليوم بعد'
        : readinessQuery.isPending
          ? 'جارٍ التحقق من جاهزية الحضور…'
          : readinessQuery.isError
            ? (readinessQuery.error.messageAr || 'تعذّر التحقق من جاهزية الحضور')
            : readiness && !readiness.ready
              ? `التوقيع متوقف: ${new Intl.NumberFormat('ar-JO').format(readiness.blockers.length)} قرارات حضور معلّقة`
              : null

  /** DS-55 — F2 edits the focused (or first editable) row, Enter walks to the next. */
  const [focusContract, setFocusContract] = useState<string | null>(null)
  function focusRowInput(contractId: string) {
    const el = inputRefs.current.get(contractId)
    if (el) { el.focus(); el.select() }
  }
  function stepRow(contractId: string, delta: number) {
    const i = flatRows.findIndex((e) => e.row.employment_contract_id === contractId)
    const next = flatRows[Math.min(Math.max(i + delta, 0), flatRows.length - 1)]
    if (next) focusRowInput(next.row.employment_contract_id)
  }
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== 'F2' || editing || signOffOpen || sheetLocked) return
      e.preventDefault()
      const target =
        flatRows.find((e2) => e2.row.employment_contract_id === focusContract) ??
        flatRows.find((e2) => {
          const cell = e2.row.cells[day - 1]
          return cell && !cell.locked
        })
      if (target) openEditor(target)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const departmentName =
    departments.find((d) => d.id === effectiveDepartmentId)?.name_ar ?? grid?.department_name_ar ?? ''

  const gridPending = !effectiveDepartmentId || (gridQuery.isPending && !grid)
  const gridError = gridQuery.isError && !grid ? gridQuery.error : null

  return (
    <Page
      screen={screen}
      icon={<CalendarCheck className="w-4 h-4" />}
      actions={sheetLocked ? (
        <Badge tone="slate" dot><Lock className="w-3 h-3" />مقفل</Badge>
      ) : (
        <span className="flex items-center gap-2">
        <Button
          data-testid={TESTIDS.t2.signOff}
          variant="primary" touch icon={<CheckCheck className="w-4 h-4" />}
            onClick={() => { setSignError(null); setMissingChainError(false); setSignRoute([]); setSignOffOpen(true) }}
            disabled={!sheetReady || signPending}
            title={sheetHint ?? undefined}
          >
            {returnedToPreparer ? 'إعادة الإرسال' : 'إرسال الكشف إلى الاعتماد'}
          </Button>
          {sheetHint && (
            <span className="text-[11px] text-slate-500 font-semibold">{sheetHint}</span>
          )}
        </span>
      )}
      toolbar={(
        <>
          <div className="flex items-center bg-slate-50 border border-slate-300 rounded overflow-hidden">
            <button data-testid={TESTIDS.t2.previousDay} onClick={() => changeDay(-1)} title="اليوم السابق" className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-600 hover:bg-slate-200">
              <ChevronRight className="w-4 h-4" />
            </button>
            <input
              data-testid={TESTIDS.t2.date}
              type="date" value={date} onChange={(e) => { if (e.target.value) setDate(e.target.value) }}
              className="num text-sm font-bold bg-transparent border-0 focus:ring-0 focus:outline-none text-slate-800 px-1 cursor-pointer text-center"
            />
            <button data-testid={TESTIDS.t2.nextDay} onClick={() => changeDay(1)} title="اليوم التالي" className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-600 hover:bg-slate-200">
              <ChevronLeft className="w-4 h-4" />
            </button>
          </div>

          <Control label="الموقع">
            <ControlSelect data-testid={TESTIDS.t2.site} value={effectiveSiteId} onChange={(e) => { setSiteId(e.target.value); setDepartmentId('') }}>
              {sites.map((s) => <option key={s.id} value={s.id}>{s.name_ar}</option>)}
            </ControlSelect>
          </Control>

          <Control label="القسم">
            <ControlSelect data-testid={TESTIDS.t2.department} value={effectiveDepartmentId} onChange={(e) => setDepartmentId(e.target.value)}>
              {departments.map((d) => <option key={d.id} value={d.id}>{d.name_ar}</option>)}
            </ControlSelect>
          </Control>

          <div className="flex items-center gap-2 ms-auto">
            <span className="flex items-center gap-1 text-[11px] text-slate-500">
              <Code className="bg-slate-100 border border-slate-300 rounded px-1.5 py-0.5 text-slate-700 font-bold">F2</Code> تعديل اليوم
            </span>
            <span className="flex items-center gap-1 text-[11px] text-slate-500">
              <Code className="bg-slate-100 border border-slate-300 rounded px-1.5 py-0.5 text-slate-700 font-bold">Enter</Code> حفظ والتالي
            </span>
            <Badge tone="emerald" dot><Wifi className="w-3 h-3" />جاهز للعمل الميداني — مزامنة متصلة</Badge>
          </div>
        </>
      )}
    >
      <Card className="shrink-0" bodyClass="p-2.5">
        <div className="flex flex-wrap items-center gap-4">
          {/* INV-9 — both figures are the payload's own, VERBATIM and month-scoped;
              a per-day department total has no server field and is never summed here. */}
          <Stat label="عدد العاملين (الخادم)" value={grid ? <Num kind="int" value={grid.total_person_count} /> : <span className="text-slate-300">—</span>} />
          <div className="h-6 w-px bg-slate-200" />
          <Stat label="إجمالي الشهر (الخادم)" value={grid ? <span className="num">{grid.totals.actual}</span> : <span className="text-slate-300">—</span>} />
          <div className="h-6 w-px bg-slate-200" />
          <Stat label="اليوم المعروض" value={<span className="num">{dayOfWeekAr(date)} {fmtDate(date)}</span>} />
          <div className="h-6 w-px bg-slate-200" />
          <Stat
            label="حالة كشف اليوم"
            value={sheet ? <Badge data-testid={TESTIDS.t2.status} tone={sheet.status === 'open' ? 'blue' : 'slate'} dot={sheetLocked}>{sheetLocked ? 'مقفل' : 'مفتوح'}</Badge> : <span className="text-slate-400 text-[11px]">لا كشف بعد</span>}
          />
        </div>
      </Card>

      {/* A failed catalogue read is a visible error, not an empty picker (as T-1/T-3). */}
      {catalogueError && (
        <Callout tone="red" title="تعذّر تحميل دليل المواقع/الأقسام" icon={<AlertTriangle className="w-3.5 h-3.5" />} className="shrink-0">
          {catalogueError.messageAr || 'تعذّر الاتصال بالخادم'}
        </Callout>
      )}
      {reasonCodesError && (
        <Callout tone="amber" title="دليل رموز السبب" icon={<AlertTriangle className="w-3.5 h-3.5" />} className="shrink-0">
          {reasonCodesError}
        </Callout>
      )}
      {!reasonCodesError && (
        <div className="shrink-0 flex flex-wrap items-end gap-3 rounded border border-slate-200 bg-white p-2.5">
          <Field label="سبب الإدخالات اليدوية" required>
            <Select data-testid={TESTIDS.t2.manualReason} value={manualReason} onChange={(e) => setManualReason(e.target.value)}>
              <option value="">اختر السبب</option>
              {reasonRows.map((row) => <option key={row.id} value={row.id}>{row.name_ar}</option>)}
            </Select>
          </Field>
          {reasonRows.find((row) => row.id === manualReason)?.requires_note && (
            <Field label="ملاحظة مطلوبة لهذا السبب" required>
              <Input data-testid={TESTIDS.t2.manualNote} value={manualNote} onChange={(e) => setManualNote(e.target.value)} />
            </Field>
          )}
        </div>
      )}
      {/* The daily-sheet routes landed under P3-T27 (PD-322…PD-326). A failed call is
          a callout here, never a crash. */}
      {sheetsQuery.isError && (
        <Callout tone="amber" title="تعذّر تحميل كشف اليوم" icon={<AlertTriangle className="w-3.5 h-3.5" />} className="shrink-0">
          {sheetsQuery.error.messageAr || 'تعذّر الاتصال بالخادم'}
        </Callout>
      )}
      {approvalQuery.isError && (
        <Callout tone="amber" title="تعذّر تحميل مسار الاعتماد" icon={<AlertTriangle className="w-3.5 h-3.5" />} className="shrink-0">
          {approvalQuery.error.messageAr || 'تعذّر الاتصال بالخادم'}
        </Callout>
      )}
      {suggest.isError && (
        <Callout tone="amber" title="تعذّر حساب المقترح التلقائي" icon={<AlertTriangle className="w-3.5 h-3.5" />} className="shrink-0">
          {suggest.error.messageAr || 'تعذّر الاتصال بالخادم'}
        </Callout>
      )}
      {deferredDepartmentId && (
        <Callout
          tone={readinessQuery.isError || (readiness && !readiness.ready) ? 'red' : 'emerald'}
          title={readinessQuery.isPending
            ? 'جارٍ التحقق من جاهزية كشف الدوام'
            : readinessQuery.isError
              ? 'تعذّر التحقق من جاهزية الحضور'
              : readiness?.ready
                ? 'كشف الدوام جاهز للإرسال'
                : 'كشف الدوام غير جاهز للإرسال'}
          className="shrink-0"
          data-testid={TESTIDS.t2.readinessPanel}
        >
          {readinessQuery.isPending && <p>انتظر نتيجة التحقق قبل إرسال الكشف.</p>}
          {readinessQuery.isError && (
            <p data-testid={TESTIDS.t2.readinessReason}>
              {readinessQuery.error.messageAr || 'لا يمكن الإرسال حتى ينجح التحقق من الجاهزية.'}
            </p>
          )}
          {readiness?.ready && <p>لا توجد قرارات حضور معلّقة لهذا القسم في هذا اليوم.</p>}
          {readiness && !readiness.ready && (
            <>
              <p data-testid={TESTIDS.t2.readinessReason}>
                التوقيع متوقف حتى تُحسم القرارات التالية ({new Intl.NumberFormat('ar-JO').format(readiness.blockers.length)}):
              </p>
              {/* Capped so a long blocker list cannot squeeze the grid below to 0 px (oc S2, 1440×900). */}
              <ul className="mt-2 space-y-2 max-h-48 overflow-y-auto">
                {readiness.blockers.map((blocker, index) => (
                  <li
                    key={blocker.review_queue_item_id ?? `${blocker.kind}:${blocker.employee.id}:${blocker.day}:${index}`}
                    data-testid={TESTIDS.t2.readinessBlocker}
                    className="rounded border border-red-200 bg-white/70 p-2"
                  >
                    <div className="font-bold">
                      {blocker.employee.display_name}
                      {blocker.employee.employee_number && <span className="ms-2 font-normal">رقم العامل {blocker.employee.employee_number}</span>}
                      <span className="ms-2 font-normal">{fmtDate(blocker.day)}</span>
                    </div>
                    <p className="mt-1">{blocker.description}</p>
                    {blocker.resolution && (
                      <Link
                        data-testid={TESTIDS.t2.readinessLink}
                        className="mt-1 inline-flex min-h-[36px] items-center font-semibold underline"
                        to={blocker.resolution.href}
                      >
                        {blocker.resolution.label}
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
        </Callout>
      )}
      {returnedToPreparer && approval?.latest_rejection && (
        <Callout tone="amber" title="أُعيد الكشف إليك للتعديل" icon={<AlertTriangle className="w-3.5 h-3.5" />} className="shrink-0">
          <strong>{approval.latest_rejection.reason_ar}</strong>
          {approval.latest_rejection.note && <p className="mt-1">{approval.latest_rejection.note}</p>}
          <p className="mt-2">يمكن للمُعِدّ إجراء التصحيح المسموح به ما دام الكشف مُعاداً داخلياً. بعد اعتماد العميل النهائي يصبح الحضور نهائياً ولا يمكن تعديله.</p>
        </Callout>
      )}
      {approval?.chain_status === 'missing' && (
        <Callout tone="amber" title="لا توجد سلسلة اعتماد سارية لهذا القسم" className="shrink-0" data-testid={TESTIDS.t2.chainMissing}>
          أعدّ مسؤول السلاسل المسار قبل إرسال الكشف.
          {canReadApprovalChains && <Link className="mt-2 inline-flex min-h-[44px] items-center font-semibold underline" to={approvalChainsLinkFor({ clientId: approval.client_id, departmentId: approval.department_id })}>إعداد سلسلة الاعتماد</Link>}
        </Callout>
      )}
      {approval?.chain_status === 'invalid' && (
        <Callout tone="red" title="سلسلة الاعتماد المطبّقة على هذا القسم غير صالحة" className="shrink-0" data-testid={TESTIDS.t2.chainInvalid}>
          لا يُحال الكشف إلى سلسلة أخرى؛ يُصحّح مسؤول السلاسل السلسلة المطبّقة قبل إرسال الكشف.
          {canReadApprovalChains && <Link className="mt-2 inline-flex min-h-[44px] items-center font-semibold underline" to={approvalChainsLinkFor({ clientId: approval.client_id, departmentId: approval.department_id })}>فتح السلسلة</Link>}
        </Callout>
      )}
      {approval && approval.state !== 'completed' && (
        <UnstaffedClientStationWarning
          stations={approval.chain_stations}
          unstaffedStationIds={approval.unstaffed_client_station_ids}
          testId={TESTIDS.t2.unstaffedClientStationWarning}
        />
      )}
      {sheetLocked && !returnedToPreparer && approval?.state === 'completed' && (
        <Callout tone="emerald" title="اكتمل اعتماد الكشف" className="shrink-0" data-testid={TESTIDS.t2.completedApproval}>
          اعتمد العميل كشف الدوام نهائياً. بيانات الحضور نهائية وغير قابلة للتعديل.
        </Callout>
      )}
      {sheetLocked && !returnedToPreparer && approval?.state === 'at_station' && (
        <Callout tone="slate" title="الكشف في مسار الاعتماد" icon={<Lock className="w-3.5 h-3.5" />} className="shrink-0">
          أُرسل الكشف إلى محطة الاعتماد؛ يمكن متابعة حالته من مساره أدناه.
        </Callout>
      )}
      {sheetLocked && !returnedToPreparer && approval?.state === 'returned' && (
        <Callout tone="amber" title="أُعيد الكشف إلى محطة سابقة" icon={<AlertTriangle className="w-3.5 h-3.5" />} className="shrink-0">
          أعادته محطة اعتماد إلى محطة سابقة لاستكمال المراجعة. يمكن متابعة موقعه الحالي من المسار أدناه.
        </Callout>
      )}
      {sheetLocked && !returnedToPreparer && approval?.state === 'no_chain' && approval.chain_status !== 'missing' && (
        <Callout tone="slate" title="لا يوجد مسار اعتماد نشط لهذا الكشف" className="shrink-0">
          لا يوجد طلب اعتماد جارٍ لهذا الكشف. تظهر تفاصيل التغيير في سجل التغييرات أدناه.
        </Callout>
      )}
      {sheetLocked && !returnedToPreparer && (!approval || approval.state === 'unsigned') && (
        <Callout tone="slate" title="الكشف مقفل" icon={<Lock className="w-3.5 h-3.5" />} className="shrink-0">
          لا يمكن تعديل الكشف من هذه الشاشة.
        </Callout>
      )}
      {approval?.chain_status === 'available' && approval.chain_name_ar && approval.chain_scope_kind && (
        <p data-testid={TESTIDS.t2.chainLine} className="shrink-0 text-xs text-slate-500">
          سلسلة الاعتماد: {approval.chain_name_ar} — {chainLevelPhraseAr(approval.chain_scope_kind)}
        </p>
      )}
      {approval && approval.chain_stations.length > 0 && (
        <ApprovalPath
          path={approval.path}
          stations={approval.chain_stations}
          currentStationId={approval.current_station_id}
          currentStationSince={approval.current_station_since}
          completed={approval.state === 'completed'}
          readOnly
          testId={TESTIDS.t2.approvalPath}
        />
      )}
      {approval && approval.change_events.length > 0 && (
        <ApprovalChanges events={approval.change_events} cycle={approval.cycle} testId={TESTIDS.t2.changes} toggleTestId={TESTIDS.t2.changesToggle} />
      )}
      {unsignedDaysQuery.data && (
        <Callout tone={unsignedDaysQuery.data.count > 0 ? 'amber' : 'emerald'} title="أيام بلا كشف موقَّع" className="shrink-0" data-testid={TESTIDS.t2.unsignedDays}>
          آخر ٧ أيام: {unsignedDaysText(unsignedDaysQuery.data.count)}.
        </Callout>
      )}

      <Card
        title={<span className="flex items-center gap-2">{`جدول الحضور — ${departmentName} — `}<span className="num">{fmtDate(date)}</span>{sheetLocked && <Badge tone="slate">مقفل</Badge>}</span>}
        icon={<CalendarCheck className="w-3.5 h-3.5" />}
        bodyClass="p-0"
        className="flex-1 min-h-[360px]"
        footer={(
          <span className="text-slate-500">
            الساعات المعروضة هي صافي المدفوع كما احتسبه الخادم — الخلية الفارغة تعني عدم وجود سجل.
          </span>
        )}
      >
        {gridPending ? (
          <div className="flex-1 min-h-0 p-2 space-y-1.5 animate-pulse">
            {Array.from({ length: 8 }).map((_, i) => <div key={i} className="h-11 bg-slate-100 rounded" />)}
          </div>
        ) : gridError ? (
          <Callout tone="red" title="تعذّر تحميل شبكة الدوام" icon={<AlertTriangle className="w-3.5 h-3.5" />} className="m-3">
            {gridError.messageAr || 'تعذّر الاتصال بالخادم'}
          </Callout>
        ) : grid && flatRows.length === 0 ? (
          <EmptyState title="لا توجد صفوف" hint="لا عقود مطابقة في هذا القسم لهذا الشهر." />
        ) : grid ? (
          // DataTable's `rowTone` has no violet (DataTable.tsx:54-60) and spec.md:364
          // demands one for خارج الروستر — this table renders its own rows.
          <div className="flex-1 min-h-0 overflow-auto">
            <table className="w-full border-collapse text-sm">
              <thead className="sticky top-0 z-20">
                <tr className="bg-slate-50 border-b border-slate-200">
                  <th className="bg-slate-50 font-semibold text-slate-600 text-[10px] border-b border-slate-200 px-3 py-3 text-center w-[32px]">#</th>
                  <th className="bg-slate-50 font-semibold text-slate-600 text-[10px] border-b border-slate-200 px-3 py-3 text-right w-[88px]">الرقم الموحد</th>
                  <th className="bg-slate-50 font-semibold text-slate-600 text-[10px] border-b border-slate-200 px-3 py-3 text-right">اسم الموظف والمسمى التعاقدي</th>
                  <th className="bg-slate-50 font-semibold text-slate-600 text-[10px] border-b border-slate-200 px-3 py-3 text-center w-[110px]">النمط</th>
                  <th className="bg-slate-50 font-semibold text-slate-600 text-[10px] border-b border-slate-200 px-3 py-3 text-center w-[96px]">حالة اليوم</th>
                  <th className="bg-blue-50/60 text-blue-900 font-semibold text-[10px] border-b border-slate-200 px-3 py-3 text-center w-[120px]">الساعات المعتمدة</th>
                  <th className="bg-slate-50 font-semibold text-slate-600 text-[10px] border-b border-slate-200 px-3 py-3 text-center w-[88px]">المصدر</th>
                  <th className="bg-slate-50 font-semibold text-slate-600 text-[10px] border-b border-slate-200 px-3 py-3 text-center w-[200px]">إجراء</th>
                </tr>
              </thead>
              <tbody>
                {flatRows.map((entry, i) => {
                  const { group, row } = entry
                  const contractId = row.employment_contract_id
                  const cell = row.cells[day - 1]
                  if (!cell) return null
                  const outOfRoster = cell.out_of_roster || cell.kind === 'خارج الروستر'
                  const cellLocked = sheetLocked || cell.locked
                  const suggestionSegments = suggestions.get(contractId)?.segments ?? null
                  const fromSuggestion =
                    cell.record_id === null && suggestionSegments !== null && suggestionSegments.length > 0
                  const sourceLabel: SourceFlag | 'مقترح' | 'غير مسجل' =
                    cell.source ?? (fromSuggestion ? 'مقترح' : 'غير مسجل')
                  return (
                    <tr
                      key={contractId}
                      data-testid={TESTIDS.t2.row}
                      data-person-id={group.person_id}
                      data-row-key={`${group.job_no ?? group.person_id}:${contractId}`}
                      className={cn(
                        'border-b border-slate-100 transition',
                        outOfRoster ? OUT_OF_ROSTER_ROW : KIND_TINT[cell.kind],
                        !outOfRoster && 'hover:bg-slate-50',
                        cellLocked && 'opacity-70',
                      )}
                    >
                      <td className="px-3 py-3 align-middle text-center text-slate-400">{i + 1}</td>
                      <td className="px-3 py-3 align-middle">
                        {group.job_no !== null && <Code className="text-blue-700 font-bold">{group.job_no}</Code>}
                      </td>
                      <td className="px-3 py-3 align-middle">
                        <div className="font-bold text-slate-800 flex items-center gap-1.5">
                          <span>{group.name_ar}</span>
                          {group.contract_count > 1 && <Badge tone="purple">{group.contract_count} عقود</Badge>}
                          {cell.crosses_midnight && <MoonStar className="w-3.5 h-3.5 text-indigo-500" />}
                        </div>
                        <div className="text-[10px] text-slate-500 flex items-center gap-1.5">
                          <span>{row.job_title_ar}</span>
                          {cell.adjusted && <Badge tone="amber">معدَّل</Badge>}
                        </div>
                      </td>
                      <td className="px-3 py-3 align-middle text-center">
                        {row.pattern_code !== null
                          ? <span className="flex items-center justify-center gap-1.5">
                            <Badge tone="blue">{row.pattern_name_ar ?? patternNames.byId.get(row.pattern_code) ?? '—'}</Badge>
                            <Code className="bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded font-bold">{row.pattern_code}</Code>
                          </span>
                          : <span className="text-slate-300">—</span>}
                      </td>
                      <td className={cn('px-3 py-3 align-middle text-center')}>
                        <Badge tone={outOfRoster ? 'purple' : cell.kind === 'عمل' ? 'emerald' : cell.kind === 'غياب' ? 'red' : cell.kind === 'إجازة معتمدة' ? 'blue' : 'slate'}>
                          {cell.kind}
                        </Badge>
                      </td>
                      <td className="px-3 py-3 align-middle bg-blue-50/30">
                        <SegmentCell
                          segments={cell.segments}
                          suggestion={cell.record_id === null ? (suggestions.get(contractId)?.segments ?? []) : []}
                          contractExempt={cell.contract_exempt}
                          hasRecord={cell.record_id !== null}
                          hours={cell.hours}
                          locked={cellLocked}
                          pending={writePending}
                          rowKey={`${group.job_no ?? group.person_id}:${contractId}`}
                          testIds={{
                            in: TESTIDS.t2.segmentIn,
                            out: TESTIDS.t2.segmentOut,
                            display: TESTIDS.t2.segmentDisplay,
                            edit: TESTIDS.t2.segmentEdit,
                            exempt: TESTIDS.t2.exemptRow,
                            deviceLink: TESTIDS.t2.deviceLink,
                            splitOpen: TESTIDS.t2.segmentSplitOpen,
                          }}
                          onAccept={(draft) => {
                            acceptSegments(entry, draft)
                            // «حفظ والتالي»: accepting a row walks to the next one, so a
                            // supervisor clearing 60 prefilled proposals never leaves the cell.
                            stepRow(contractId, 1)
                          }}
                          onEdit={() => openSegmentSheet(entry)}
                          inputRef={(el) => {
                            if (el) inputRefs.current.set(contractId, el)
                            else inputRefs.current.delete(contractId)
                          }}
                          onFocus={() => setFocusContract(contractId)}
                          deviceHref={cell.has_open_evidence ? T6_ROUTE : undefined}
                        />
                      </td>
                      <td className="px-3 py-3 align-middle text-center">
                        <Badge tone={SOURCE_TONE[sourceLabel]}>{sourceLabel}</Badge>
                      </td>
                      <td className="px-3 py-3 align-middle">
                        <div className="flex items-center justify-center gap-1.5">
                          {outOfRoster && (
                            cell.out_of_roster_accepted_at !== null ? (
                              <Badge tone="emerald" dot>مقبول</Badge>
                            ) : (
                              <Button
                                data-testid={TESTIDS.t2.acceptOutOfRoster}
                                variant="secondary" touch className="!px-2.5 text-[11px]"
                                disabled={cellLocked || cell.record_id === null || acceptOutOfRoster.isPending}
                                title={cell.record_id === null ? 'لا سجل بعد' : 'قبول دوام خارج الجدول'}
                                onClick={() => acceptRow(entry)}
                              >
                                قبول خارج الروستر
                              </Button>
                            )
                          )}
                          {cellLocked ? (
                            <IconButton data-testid={TESTIDS.t2.edit} icon={<Lock className="w-3.5 h-3.5" />} disabled touch title="مغلق عن التعديل المباشر" />
                          ) : (
                            <IconButton data-testid={TESTIDS.t2.edit} icon={<Edit3 className="w-3.5 h-3.5" />} onClick={() => openEditor(entry)} touch title={cell.record_id === null ? 'إدخال أوقات الدوام' : 'تعديل ساعات الدوام المعتمدة'} />
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        ) : null}
      </Card>

      <AttendanceSegmentSheet
        open={segmentEntry !== null}
        onClose={() => setSegmentEntry(null)}
        onSave={saveSegmentSheet}
        pending={putSegments.isPending || writePending}
        drafts={segmentEntry?.drafts ?? []}
        title={segmentEntry ? `أوقات دوام ${segmentEntry.entry.group.name_ar}` : 'أوقات الدوام'}
        testIds={{
          sheet: TESTIDS.t2.segmentSheet,
          row: TESTIDS.t2.segmentRow,
          add: TESTIDS.t2.segmentAdd,
          remove: TESTIDS.t2.segmentRemove,
          endsNextDay: TESTIDS.t2.segmentEndsNextDay,
          startsNextDay: TESTIDS.t2.segmentStartsNextDay,
          in: () => TESTIDS.t2.segmentIn,
          out: () => TESTIDS.t2.segmentOut,
        }}
      />

      {/* R8: the hours act, on a day that has a record. The kind picker travels with it — a
          raise and a cut are different statements about the same number, and the server checks
          which one the figures allow (`postAdjustmentSchema`, record.ts:614-622). */}
      <AttendanceAdjustmentDialog
        testId={TESTIDS.t2.editDialog}
        open={!!editing}
        onClose={() => setEditing(null)}
        pending={writePending}
        title="توثيق وتعديل دوام الموظف"
        icon={<Sliders className="w-4 h-4 text-blue-400" />}
        personName={editing?.name ?? ''}
        subtitle={editing?.jobTitle}
        date={editing?.date}
        hours={editHours}
        onHoursChange={setEditHours}
        hoursTestId={TESTIDS.t2.editHours}
        kindId={editKind}
        onKindChange={setEditKind}
        kindTestId={TESTIDS.t2.editKind}
        kinds={HOUR_KIND_OPTIONS}
        reasonId={editReason}
        onReasonChange={setEditReason}
        reasons={reasonRows}
        reasonTestId={TESTIDS.t2.editReason}
        note={editNote}
        onNoteChange={setEditNote}
        noteTestId={TESTIDS.t2.editNote}
        error={editError}
        onSave={saveEditor}
        saveTestId={TESTIDS.t2.save}
        saveLabel="تثبيت التعديل"
        touch
      />

      <Modal
        data-testid={TESTIDS.t2.signOffDialog}
        open={signOffOpen}
        onClose={() => { if (!signPending) setSignOffOpen(false) }}
        icon={<FileSignature className="w-4 h-4 text-emerald-400" />}
        title={returnedToPreparer ? 'إعادة إرسال كشف الدوام' : 'إرسال الكشف إلى الاعتماد'}
        width="max-w-xl"
        footer={(
          <>
            <Button data-testid={TESTIDS.dialog.cancel} variant="secondary" touch onClick={() => setSignOffOpen(false)} disabled={signPending}>تراجع</Button>
            <Button data-testid={TESTIDS.t2.confirmSignOff} variant="success" touch icon={<CheckCircle2 className="w-4 h-4" />} onClick={confirmSignOff} disabled={signPending || !sheetReady || approvalQuery.isPending || !approval || (!signRouteStatus.complete && approval.chain_status !== 'missing')}>
              {signPending ? 'جارٍ الإرسال…' : returnedToPreparer ? 'إعادة الإرسال' : 'إرسال الكشف'}
            </Button>
          </>
        )}
      >
        <p className="mb-3 text-sm text-slate-600">
          لا يُرسل الكشف حتى تكتمل جاهزية الحضور. بعد اعتماد العميل النهائي تصبح بيانات الحضور نهائية وغير قابلة للتعديل.
        </p>
        {approval && (
          <UnstaffedClientStationWarning
            stations={approval.chain_stations}
            unstaffedStationIds={approval.unstaffed_client_station_ids}
            testId={TESTIDS.t2.signUnstaffedClientStationWarning}
          />
        )}
        <Callout tone="emerald" title="ملخص الكشف الجاهز للاعتماد">
          <div className="grid grid-cols-2 gap-1 num text-[11px] pt-1">
            <span>القسم: <strong>{departmentName}</strong></span>
            <span>اليوم: <strong>{fmtDate(date)}</strong></span>
            <span>عدد العاملين: <strong>{approval ? new Intl.NumberFormat('ar-JO').format(approval.worker_count) : '—'}</strong></span>
            {/* `payable_seconds` is a raw integer with NO hours twin on the approval row
                (`workflow/action.ts:216`), so this is the ONE place on T-2 that must render
                hours from seconds. It goes through the house `Hours` domain object, NOT a
                float division: `seconds / 3600` is a binary float, and 1/3 of an hour
                compounds into a total that disagrees with the grid's own 1-dp strings. */}
            <span>إجمالي ساعات الكشف: <strong>{approval ? <Num value={Hours.fromSeconds(approval.payable_seconds).toDecimalHours().toDecimalPlaces(1).toFixed(1)} kind="num" /> : '—'}</strong></span>
          </div>
        </Callout>
        {approval && (
          <ApprovalRoutePicker
            stations={approval.chain_stations}
            routeOptions={approval.route_options}
            startStationId={signStartStationId}
            value={signRoute}
            onChange={setSignRoute}
            testId={TESTIDS.t2.route}
            touch
          />
        )}
        {signError && (
          <Callout tone="red" title="تعذّر التوقيع" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
            {signError}
              {missingChainError && canReadApprovalChains && approval && <Link className="mt-2 inline-flex min-h-[44px] items-center font-semibold underline" to={approvalChainsLinkFor({ clientId: approval.client_id, departmentId: approval.department_id })}>إعداد سلسلة الاعتماد</Link>}
          </Callout>
        )}
      </Modal>

      {toast && (
        <div className="fixed bottom-4 inset-x-0 flex justify-center z-50 pointer-events-none">
          <div data-testid={TESTIDS.toast} className="bg-slate-900 text-white text-xs px-3 py-2 rounded shadow-lg">{toast}</div>
        </div>
      )}
    </Page>
  )
}
