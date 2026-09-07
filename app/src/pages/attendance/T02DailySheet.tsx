import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import {
  CalendarCheck, ChevronRight, ChevronLeft, CheckCheck, Edit3, Lock, CheckCircle2,
  AlertTriangle, Check, FileSignature, Sliders, Wifi, MoonStar,
} from 'lucide-react'
import { Page, Control, ControlSelect, EmptyState } from '../../ui/Page'
import { Card, Callout } from '../../ui/Card'
import { Num, Code } from '../../ui/Num'
import { Badge } from '../../ui/Badge'
import { Button, IconButton } from '../../ui/Button'
import { Field, Input, Select, Textarea, Stat } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import type { ScreenDef } from '../../nav/screens'
import {
  Hours,
  MANUAL_ENTRY_MAX_SECONDS,
  type AttendanceDayKind,
  type SecondsObject,
  type SourceFlag,
} from '@tajwal/contracts'
import {
  useAcceptOutOfRoster,
  useAdjust,
  useGrid,
  useManualEntry,
  useSuggest,
  type GridCell,
  type GridContractRow,
  type GridPersonGroup,
  type SuggestedFillRow,
} from '../../api/attendance'
import { useDailySheets, useSignSheet } from '../../api/sheets'
import { useDepartments, useSites } from '../../api/org'
import { useReasonCodes } from '../../api/identity'
import { ApiError } from '../../api/client'
import { cn } from '../../lib/utils'
import { fmtDate, dayOfWeekAr } from '../../lib/format'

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
 * `GET /api/daily-sheets` and `POST …/{id}/sign` are P3-T27's routes (PD-179) and the
 * real app answers 404 until then; that renders as an `ApiError` callout with
 * `messageAr` + trace id, never a crash, and with no sheet row for the day the sign
 * button is disabled («لا كشف لهذا اليوم بعد»).
 *
 * Suggested fill is PRE-LOADED (spec.md:355, :464): an effect keyed on
 * (department, date) posts `POST /attendance/suggest` once and puts each row's
 * `suggested_hours` into the input of every contract whose cell has `record_id ===
 * null` — source label «مقترح». The prototype's «تحميل المقترح التلقائي» button is
 * deleted. Committing a pre-filled input (Enter/blur) is §2.10's acceptance:
 * `useManualEntry` with `accepted_suggestion: true` and the suggestion's own
 * `suggested_seconds` when the text is unchanged from what the server suggested
 * (PD-140 — the server re-walks the roster against what the client was SHOWN), else
 * `accepted_suggestion: false` with the typed seconds (`Hours.fromDecimalHours`, never
 * `Number()`/`parseFloat()` — INV-5). A cell WITH a record commits through the modal
 * as `useAdjust` (`kind: 'correction'`, the `expected_version` the cell shipped —
 * never defaulted, PD-288).
 *
 * The DS-59 lock comes ONLY from the server (PD-143): the day's sheet row reporting
 * `status !== 'open'`, or a local `justSigned` flag set exclusively in the sign
 * mutation's `onSuccess` — never on the click. A 409/4xx shows `messageAr` in the
 * modal and locks nothing.
 *
 * Timing note (why a queued sign intent exists): the sign modal's confirm can be
 * tapped in the same instant the screen mounts, while `useDailySheets` is still in
 * flight — the sheet row is not knowable synchronously. Rather than dropping the
 * intent or firing at an unknown id, the confirm ARMS `signQueued` while the list is
 * pending and an effect fires the real `POST /daily-sheets/{id}/sign` the moment the
 * day's row arrives; a resolved-but-empty list refuses with «لا كشف لهذا اليوم بعد».
 */

// ── presentation tables (the client keeps these — grid.ts:46-48) ─────────────

/** DS-57 — day-kind tint, the same strings T-1/T-3 use. */
const KIND_TINT: Record<AttendanceDayKind, string> = {
  'عمل': '',
  'راحة': 'bg-slate-100',
  'جمعة': 'bg-slate-100',
  'عطلة رسمية': 'bg-amber-50',
  'غياب': 'bg-red-50',
  'إجازة معتمدة': 'bg-blue-50',
  'خارج الروستر': 'bg-violet-50',
}

/** spec.md:364 — out-of-roster violet. DataTable's `rowTone` has no violet member
 *  (DataTable.tsx:54-60), so this screen renders its own <tr> and states the class. */
const OUT_OF_ROSTER_ROW = 'bg-violet-50 hover:bg-violet-100/60'

const SOURCE_TONE: Record<SourceFlag | 'مقترح' | 'غير مسجل', 'emerald' | 'blue' | 'purple' | 'slate' | 'amber'> = {
  'آلي': 'emerald',
  'يدوي': 'blue',
  'مرحّل': 'purple',
  'مقترح': 'slate',
  'غير مسجل': 'amber',
}

/** The cell editor's reason-code domain (PD-286 — `api/db/seed/catalog.ts:38`). */
const ADJUST_REASON_DOMAIN = 'attendance_correction'

/** Day arithmetic in UTC — parsing `${iso}T00:00:00` is LOCAL midnight and
 *  `toISOString()` reads UTC back, so under TZ=Asia/Amman the day drifted one day per
 *  navigation step (same defect T-3's `addDaysIso` documents). */
function addDaysIso(iso: string, delta: number) {
  const y = Number(iso.slice(0, 4))
  const m = Number(iso.slice(5, 7))
  const d = Number(iso.slice(8, 10))
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10)
}
function ym(iso: string) { return iso.slice(0, 7) }
function dayOfMonth(iso: string) { return Number(iso.slice(8, 10)) }

type RowEntry = { group: GridPersonGroup; row: GridContractRow }

type EditingCell = {
  contractId: string
  name: string
  jobTitle: string
  /** `GridCell.date` — the manual entry's `entry_date`, taken from the cell, never re-derived. */
  date: string
  /** Which write the commit makes (grid.ts:198-205): no record → POST /manual; a record → PUT /{id}. */
  recordId: string | null
  /** §2.15's optimistic concurrency — sent back as `expected_version`. NEVER defaulted (PD-288). */
  version: number | null
  /** The cell's own hours string at open — the dirty check compares against it, no parsing. */
  hours: string | null
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [siteId, setSiteId] = useState('')
  const [departmentId, setDepartmentId] = useState('')
  const [date, setDate] = useState('2026-08-18') // inside the seeded CURRENT_PERIOD (آب 2026, PD-125), as T-3
  const [toast, setToast] = useState('')
  const toastTimer = useRef<number | null>(null)

  /** Per-contract input text: the suggest prefill lands here, and so do edits. A
   *  successful write clears the entry — the refetched cell's own `hours` takes over. */
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  /** The current focus visit — `touched` flips on the first onChange, and is what
   *  lets a blur tell "tapped in and out" apart from "edited" (see `commitCell`). */
  const focusVisit = useRef<{ contractId: string; touched: boolean } | null>(null)
  const inputRefs = useRef(new Map<string, HTMLInputElement>())

  const [editing, setEditing] = useState<EditingCell | null>(null)
  const [editHours, setEditHours] = useState('')
  const [editReason, setEditReason] = useState('')
  const [editNote, setEditNote] = useState('')
  const [editError, setEditError] = useState<string | null>(null)

  const [signOffOpen, setSignOffOpen] = useState(false)
  /** DS-59 — set ONLY in the sign mutation's onSuccess, never on the click. */
  const [justSigned, setJustSigned] = useState(false)
  const [signError, setSignError] = useState<string | null>(null)
  /** Confirm tapped while the sheet list was still landing — see the header note. */
  const [signQueued, setSignQueued] = useState(false)

  // ── the wired toolbar catalogues (PD-286): first site / first department ──
  const sitesQuery = useSites()
  const sites = useMemo(() => sitesQuery.data?.rows ?? [], [sitesQuery.data])
  const effectiveSiteId = siteId || sites[0]?.id || ''
  const departmentsQuery = useDepartments(effectiveSiteId || undefined)
  const departments = useMemo(() => departmentsQuery.data?.rows ?? [], [departmentsQuery.data])
  const effectiveDepartmentId = departmentId || departments[0]?.id || ''
  const reasonCodesQuery = useReasonCodes(ADJUST_REASON_DOMAIN)
  const reasonRows = useMemo(() => reasonCodesQuery.data?.rows ?? [], [reasonCodesQuery.data])
  const catalogueError: ApiError | null = sitesQuery.error ?? departmentsQuery.error ?? null
  const reasonCodesError: string | null = reasonCodesQuery.isError
    ? `تعذّر تحميل رموز السبب — ${reasonCodesQuery.error.messageAr || reasonCodesQuery.error.messageEn || 'خطأ غير متوقع'}`
    : reasonCodesQuery.isSuccess && reasonRows.length === 0
      ? `تعذّر تحميل رموز السبب — لا رموز في النطاق ${ADJUST_REASON_DOMAIN}`
      : null

  /** Deferred, exactly as T-3: the grid request must not leave inside the same commit
   *  that paints the department option (T03WeeklySheet.tsx's deferred-department note). */
  const deferredDepartmentId = useDeferredValue(effectiveDepartmentId)

  const period = ym(date)
  const day = dayOfMonth(date)

  // grid.ts:79-83 — ONE DEPARTMENT AT A TIME: useGrid stays disabled until an id is chosen.
  const gridQuery = useGrid({ department: deferredDepartmentId || undefined, period, exceptionsOnly: false })
  const grid = gridQuery.data ?? null

  /** The day's own `daily_sheet` row (sync.ts:772): `status` drives the DS-59 lock. */
  // ONE DEPARTMENT'S sheet, never «every department's for the day»: the list is not asked
  // until the department id is known (a foreign department's signed sheet would otherwise
  // lock this screen, and be the id a sign would post to).
  const sheetsQuery = useDailySheets({ department: deferredDepartmentId || undefined, date: deferredDepartmentId ? date : undefined })
  const sheet = sheetsQuery.data?.rows[0] ?? null
  const sheetLocked = justSigned || (sheet !== null && sheet.status !== 'open')

  const flatRows = useMemo<RowEntry[]>(() => {
    const out: RowEntry[] = []
    for (const group of grid?.groups ?? []) {
      for (const row of group.rows) out.push({ group, row })
    }
    return out
  }, [grid])
  const byContract = useMemo(() => {
    const map = new Map<string, RowEntry>()
    for (const entry of flatRows) map.set(entry.row.employment_contract_id, entry)
    return map
  }, [flatRows])
  function cellOf(contractId: string): GridCell | null {
    return byContract.get(contractId)?.row.cells[day - 1] ?? null
  }

  // ── the writes ──────────────────────────────────────────────────────────────
  const manualEntry = useManualEntry()
  const adjust = useAdjust()
  const acceptOutOfRoster = useAcceptOutOfRoster()
  const suggest = useSuggest()
  const signSheet = useSignSheet()
  const writePending = manualEntry.isPending || adjust.isPending || acceptOutOfRoster.isPending

  function flash(msg: string) {
    setToast(msg)
    if (toastTimer.current) window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(''), 2600)
  }
  useEffect(() => () => { if (toastTimer.current) window.clearTimeout(toastTimer.current) }, [])

  // A new (department, day) discards every day-scoped local fact: the suggestion
  // prefill, the edits, and the just-signed flag all belong to the day they name.
  // The FIRST department arriving (the catalogue landing after mount, '' → id) is not a
  // change of day: a sign confirmed while the catalogue was still loading stays queued.
  const dayKeyRef = useRef<string | null>(null)
  useEffect(() => {
    const prev = dayKeyRef.current
    dayKeyRef.current = `${deferredDepartmentId}|${date}`
    if (prev === null) return // mount — everything is already at its initial value
    const [prevDept, prevDate] = prev.split('|')
    if (prevDept === '' && prevDate === date) return // '' → id on the same day
    setDrafts({})
    setJustSigned(false)
    setSignError(null)
    setSignQueued(false)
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

  // The prefill itself: blank cells only (INV-7 — a cell with a record shows the
  // record), a null suggestion IS an answer and fills nothing (grid.ts:633-635).
  useEffect(() => {
    if (suggestions.size === 0) return
    setDrafts((prev) => {
      const next = { ...prev }
      for (const [contractId, s] of suggestions) {
        if (contractId in next) continue // a supervisor's edit outranks a re-fill
        const cell = cellOf(contractId)
        if (!cell || cell.record_id !== null || cell.locked || s.suggested_hours === null) continue
        next[contractId] = s.suggested_hours
      }
      return next
    })
    // `byContract` is a dependency on purpose: the suggest answer can land BEFORE the grid,
    // and the effect is idempotent (a contract already drafted is skipped).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suggestions, byContract])

  /** The text an input shows: an edit/prefill in flight, else the record's own string, else blank. */
  function inputText(contractId: string): string {
    const draft = drafts[contractId]
    if (draft !== undefined) return draft
    return cellOf(contractId)?.hours ?? ''
  }

  function changeDay(delta: number) { setDate((d) => addDaysIso(d, delta)) }

  /**
   * The inline commit. Enter is the tablet's deliberate «حفظ والتالي» and ALWAYS
   * commits (a bare Enter on a pre-filled input IS §2.10's acceptance); a blur
   * commits only when the visit actually edited the text, so tapping into a field
   * and away writes nothing. The two write paths are grid.ts:198-205's: no record →
   * `POST /attendance/manual` — the suggestion acceptance included — directly from
   * the row; a record → the modal, because an adjustment carries a reason by CHECK
   * (record.ts:409-412).
   */
  function commitCell(entry: RowEntry, rawText: string, viaEnter: boolean) {
    if (writePending || sheetLocked) return
    const cell = entry.row.cells[day - 1]
    if (!cell || cell.locked) return
    const text = rawText.trim()
    const visit = focusVisit.current
    focusVisit.current = null
    // A blur on an untouched field — no request (PD-288's dirty check, no parsing).
    if (!viaEnter && !(visit?.contractId === entry.row.employment_contract_id && visit.touched)) return
    if (cell.record_id !== null) {
      if (text === (cell.hours ?? '')) return // unchanged from the cell's own text: nothing to write
      if (text === '') { flash('سجل موجود لا يُلغى من هنا — blank ≠ صفر (PRD-INV-7)'); return }
      openEditor(entry, text)
      return
    }
    if (text === '') return // blank on blank — INV-7's no-op
    const s = suggestions.get(entry.row.employment_contract_id)
    const accepted = !!s && s.suggested_hours !== null && s.suggested_hours === text
    let seconds: SecondsObject
    if (accepted && s.suggested_seconds) {
      seconds = s.suggested_seconds
    } else {
      try {
        // The one sanctioned conversion — never Number()/parseFloat on an hours value.
        seconds = Hours.fromDecimalHours(text).toJSON()
      } catch {
        flash('قيمة ساعات غير صالحة — أدخل وقتاً عشرياً مثل 8 أو 7.5')
        return
      }
    }
    if (seconds.seconds < 0 || seconds.seconds > MANUAL_ENTRY_MAX_SECONDS) {
      flash('القيمة يجب أن تكون بين 0 و 24 ساعة')
      return
    }
    manualEntry.mutate(
      {
        contract_id: entry.row.employment_contract_id,
        entry_date: cell.date,
        seconds,
        accepted_suggestion: accepted,
        suggested_seconds: s?.suggested_seconds ?? null,
        reason_code_id: null,
        note: null,
      },
      {
        onSuccess: () => {
          setDrafts((prev) => {
            const next = { ...prev }
            delete next[entry.row.employment_contract_id]
            return next
          })
          flash(accepted ? 'تم قبول المقترح وتثبيت السجل.' : 'تم تثبيت الإدخال اليدوي وربطه بسجل التدقيق (BR-16).')
        },
        onError: (err) => flash(err.messageAr || err.messageEn || 'تعذّرت كتابة السجل'),
      },
    )
  }

  // ── the per-row editor (a record's adjustment — the modal supplies reason + note) ──
  function openEditor(entry: RowEntry, hoursText?: string) {
    if (writePending || sheetLocked) return
    const cell = entry.row.cells[day - 1]
    if (!cell || cell.locked) return
    setEditing({
      contractId: entry.row.employment_contract_id,
      name: entry.group.name_ar,
      jobTitle: entry.row.job_title_ar,
      date: cell.date,
      recordId: cell.record_id,
      version: cell.version,
      hours: cell.hours,
    })
    setEditHours(hoursText ?? cell.hours ?? '')
    setEditReason('')
    // A NEW adjustment must not inherit the previous one's justification (PD-288).
    setEditNote('')
    setEditError(null)
  }

  function saveEditor() {
    const ed = editing
    if (!ed || writePending) return
    const text = editHours.trim()
    if (text === (ed.hours ?? '')) { setEditing(null); return } // unchanged — no request
    if (ed.recordId !== null && text === '') {
      setEditError('سجل موجود لا يُلغى من هنا — blank ≠ صفر (PRD-INV-7)')
      return
    }
    let seconds: SecondsObject
    try {
      seconds = Hours.fromDecimalHours(text).toJSON()
    } catch {
      setEditError('قيمة ساعات غير صالحة — أدخل وقتاً عشرياً مثل 8 أو 7.5')
      return
    }
    if (seconds.seconds < 0 || seconds.seconds > MANUAL_ENTRY_MAX_SECONDS) {
      setEditError('القيمة يجب أن تكون بين 0 و 24 ساعة')
      return
    }
    const reason = editReason || reasonRows[0]?.id || ''
    const note = editNote.trim() === '' ? null : editNote.trim()
    const onError = (err: ApiError) => setEditError(err.messageAr || err.messageEn || 'تعذّر حفظ التعديل')
    const onSuccess = () => {
      setEditing(null)
      setDrafts((prev) => {
        const next = { ...prev }
        delete next[ed.contractId]
        return next
      })
      flash('تم تثبيت التعديل وربطه بسجل التدقيق (BR-16).')
    }
    if (ed.recordId !== null) {
      // PD-288: `expected_version` is never defaulted — a null version refuses the commit.
      if (ed.version === null) { setEditError('نسخة السجل غير معروفة — أعد تحميل الشبكة'); return }
      // §5.8's reason discipline binds the ADJUSTMENT: no reason, no write.
      if (!reason) { setEditError('اختر رمز السبب'); return }
      adjust.mutate(
        {
          id: ed.recordId,
          body: {
            kind: 'correction',
            to_seconds: seconds,
            reason_code_id: reason,
            note,
            override_id: null,
            expected_version: ed.version,
          },
        },
        { onSuccess, onError },
      )
    } else {
      const s = suggestions.get(ed.contractId)
      manualEntry.mutate(
        {
          contract_id: ed.contractId,
          entry_date: ed.date,
          seconds,
          accepted_suggestion: false,
          suggested_seconds: s?.suggested_seconds ?? null,
          reason_code_id: reason || null,
          note,
        },
        { onSuccess, onError },
      )
    }
  }

  // ── §5.3.8(1) — the out-of-roster acceptance is a POSITIVE act (FR-ATT-6) ─────
  function acceptRow(entry: RowEntry) {
    const cell = entry.row.cells[day - 1]
    if (!cell || cell.record_id === null || acceptOutOfRoster.isPending) return
    acceptOutOfRoster.mutate(
      { id: cell.record_id, body: { reason_code_id: null, note: null } },
      {
        onSuccess: () => flash('تم قبول دوام خارج الروستر — أصبح قابلاً للاحتساب.'),
        onError: (err) => flash(err.messageAr || err.messageEn || 'تعذّر قبول الاستثناء'),
      },
    )
  }

  // ── the sign-off (DS-59 — the lock comes from the server, never from the click) ──
  function confirmSignOff() {
    if (signSheet.isPending) return
    setSignError(null)
    if (sheet) {
      signSheet.mutate(
        { id: sheet.id, body: { signed_by: null, note: null } },
        {
          onSuccess: () => {
            setJustSigned(true) // the ONLY place this flag moves — the server answered
            setSignOffOpen(false)
            flash('تم اعتماد الكشف وتوقيعه — أُقفل عن التعديل المباشر (DS-59).')
          },
          onError: (err) => setSignError(err.messageAr || err.messageEn || 'تعذّر توقيع الكشف'),
        },
      )
    } else if (sheetsQuery.isPending) {
      setSignQueued(true) // the list is still landing — the effect below fires it
    } else {
      setSignError('لا كشف لهذا اليوم بعد')
    }
  }
  useEffect(() => {
    if (!signQueued) return
    if (!sheet) {
      // The list settled with no row (a 404 until P3-T27 lands, or an empty day): the armed
      // intent must not hang on «جارٍ الإرسال…» — release it with the same message the
      // already-settled path gives.
      if (!sheetsQuery.isPending) {
        setSignQueued(false)
        setSignError(sheetsQuery.isError ? (sheetsQuery.error.messageAr || sheetsQuery.error.messageEn || 'تعذّر تحميل كشف اليوم') : 'لا كشف لهذا اليوم بعد')
      }
      return
    }
    setSignQueued(false)
    signSheet.mutate(
      { id: sheet.id, body: { signed_by: null, note: null } },
      {
        onSuccess: () => {
          setJustSigned(true)
          setSignOffOpen(false)
          flash('تم اعتماد الكشف وتوقيعه — أُقفل عن التعديل المباشر (DS-59).')
        },
        onError: (err) => setSignError(err.messageAr || err.messageEn || 'تعذّر توقيع الكشف'),
      },
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signQueued, sheet, sheetsQuery.isPending, sheetsQuery.isError])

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
            variant="primary" touch icon={<CheckCheck className="w-4 h-4" />}
            onClick={() => { setSignError(null); setSignOffOpen(true) }}
            disabled={(sheetsQuery.isSuccess && !sheet) || signSheet.isPending}
            title={sheetsQuery.isSuccess && !sheet ? 'لا كشف لهذا اليوم بعد' : undefined}
          >
            اعتماد وتوقيع الكشف اليومي
          </Button>
          {sheetsQuery.isSuccess && !sheet && (
            <span className="text-[11px] text-slate-500 font-semibold">لا كشف لهذا اليوم بعد</span>
          )}
        </span>
      )}
      toolbar={(
        <>
          <div className="flex items-center bg-slate-50 border border-slate-300 rounded overflow-hidden">
            <button onClick={() => changeDay(-1)} title="اليوم السابق" className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-600 hover:bg-slate-200">
              <ChevronRight className="w-4 h-4" />
            </button>
            <input
              type="date" value={date} onChange={(e) => { if (e.target.value) setDate(e.target.value) }}
              className="num text-sm font-bold bg-transparent border-0 focus:ring-0 focus:outline-none text-slate-800 px-1 cursor-pointer text-center"
            />
            <button onClick={() => changeDay(1)} title="اليوم التالي" className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-600 hover:bg-slate-200">
              <ChevronLeft className="w-4 h-4" />
            </button>
          </div>

          <Control label="الموقع">
            <ControlSelect value={effectiveSiteId} onChange={(e) => { setSiteId(e.target.value); setDepartmentId('') }}>
              {sites.map((s) => <option key={s.id} value={s.id}>{s.name_ar}</option>)}
            </ControlSelect>
          </Control>

          <Control label="القسم">
            <ControlSelect value={effectiveDepartmentId} onChange={(e) => setDepartmentId(e.target.value)}>
              {departments.map((d) => <option key={d.id} value={d.id}>{d.name_ar}</option>)}
            </ControlSelect>
          </Control>

          <div className="flex items-center gap-2 ms-auto">
            <span className="flex items-center gap-1 text-[11px] text-slate-500">
              <Code className="bg-slate-100 border border-slate-300 rounded px-1.5 py-0.5 text-slate-700 font-bold">F2</Code> تعديل الساعات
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
            value={sheet ? <Badge tone={sheet.status === 'open' ? 'blue' : 'slate'} dot={sheetLocked}>{sheetLocked ? 'مقفل' : 'مفتوح'}</Badge> : <span className="text-slate-400 text-[11px]">لا كشف بعد</span>}
          />
        </div>
      </Card>

      {/* A failed catalogue read is a visible error, not an empty picker (as T-1/T-3). */}
      {catalogueError && (
        <Callout tone="red" title="تعذّر تحميل دليل المواقع/الأقسام" icon={<AlertTriangle className="w-3.5 h-3.5" />} className="shrink-0">
          {catalogueError.messageAr || catalogueError.messageEn || 'تعذّر الاتصال بالخادم'}
          {catalogueError.traceId && <span className="block num text-[10px] mt-1 opacity-70">trace: {catalogueError.traceId}</span>}
        </Callout>
      )}
      {reasonCodesError && (
        <Callout tone="amber" title="دليل رموز السبب" icon={<AlertTriangle className="w-3.5 h-3.5" />} className="shrink-0">
          {reasonCodesError}
        </Callout>
      )}
      {/* The daily-sheet routes are P3-T27's (PD-179): until they land the real app
          answers 404, and that answer is a callout here, never a crash. */}
      {sheetsQuery.isError && (
        <Callout tone="amber" title="تعذّر تحميل كشف اليوم" icon={<AlertTriangle className="w-3.5 h-3.5" />} className="shrink-0">
          {sheetsQuery.error.messageAr || sheetsQuery.error.messageEn || 'تعذّر الاتصال بالخادم'}
          {sheetsQuery.error.traceId && <span className="block num text-[10px] mt-1 opacity-70">trace: {sheetsQuery.error.traceId}</span>}
        </Callout>
      )}
      {suggest.isError && (
        <Callout tone="amber" title="تعذّر حساب المقترح التلقائي" icon={<AlertTriangle className="w-3.5 h-3.5" />} className="shrink-0">
          {suggest.error.messageAr || suggest.error.messageEn || 'تعذّر الاتصال بالخادم'}
        </Callout>
      )}
      {sheetLocked && (
        <Callout tone="slate" title="الكشف موقَّع" icon={<Lock className="w-3.5 h-3.5" />} className="shrink-0">
          هذا اليوم اعتُمد وخُتم — التعديل المباشر يتم عبر طلب استرجاع رسمي، وكل تغيير لاحق هو تعديل موثَّق (BR-16).
        </Callout>
      )}

      <Card
        title={<span className="flex items-center gap-2">{`جدول الحضور — ${departmentName} — `}<span className="num">{fmtDate(date)}</span>{sheetLocked && <Badge tone="slate">مقفل</Badge>}</span>}
        icon={<CalendarCheck className="w-3.5 h-3.5" />}
        refId="FR-ATT-11"
        bodyClass="p-0"
        className="flex-1 min-h-0"
        footer={(
          <span className="text-slate-500">
            الساعات المعروضة هي صافي المدفوع كما احتسبه الخادم — خلية فارغة تعني «لا سجل»، لا صفراً (PRD-INV-7).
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
                  const suggestionText = suggestions.get(contractId)?.suggested_hours ?? null
                  const fromSuggestion = cell.record_id === null && drafts[contractId] !== undefined && drafts[contractId] === suggestionText
                  const sourceLabel: SourceFlag | 'مقترح' | 'غير مسجل' =
                    cell.source ?? (fromSuggestion ? 'مقترح' : 'غير مسجل')
                  return (
                    <tr
                      key={contractId}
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
                          ? <Code className="bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded font-bold">{row.pattern_code}</Code>
                          : <span className="text-slate-300">—</span>}
                      </td>
                      <td className={cn('px-3 py-3 align-middle text-center')}>
                        <Badge tone={outOfRoster ? 'purple' : cell.kind === 'عمل' ? 'emerald' : cell.kind === 'غياب' ? 'red' : cell.kind === 'إجازة معتمدة' ? 'blue' : 'slate'}>
                          {cell.kind}
                        </Badge>
                      </td>
                      <td className="px-3 py-3 align-middle text-center bg-blue-50/30">
                        <input
                          type="number" step="0.25" min={0}
                          ref={(el) => { if (el) inputRefs.current.set(contractId, el); else inputRefs.current.delete(contractId) }}
                          value={inputText(contractId)}
                          disabled={cellLocked || writePending}
                          onFocus={() => { setFocusContract(contractId); focusVisit.current = { contractId, touched: false } }}
                          onChange={(e) => {
                            if (focusVisit.current?.contractId === contractId) focusVisit.current.touched = true
                            setDrafts((prev) => ({ ...prev, [contractId]: e.target.value }))
                          }}
                          onBlur={(e) => commitCell(entry, e.target.value, false)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') { e.preventDefault(); commitCell(entry, e.currentTarget.value, true); stepRow(contractId, 1) }
                            else if (e.key === 'ArrowDown') { e.preventDefault(); stepRow(contractId, 1) }
                            else if (e.key === 'ArrowUp') { e.preventDefault(); stepRow(contractId, -1) }
                          }}
                          className={cn(
                            // DS-54 — this is the primary touch target on the screen.
                            'w-20 min-h-[44px] text-center num font-bold text-sm px-1.5 border rounded bg-white disabled:bg-slate-100 disabled:text-slate-400',
                            focusContract === contractId && 'ring-2 ring-blue-500',
                            outOfRoster ? 'border-violet-400' : fromSuggestion ? 'border-dashed border-slate-400' : cell.kind === 'غياب' ? 'border-red-300' : 'border-slate-300',
                          )}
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
                                variant="secondary" touch className="!px-2.5 text-[11px]"
                                disabled={cellLocked || cell.record_id === null || acceptOutOfRoster.isPending}
                                title={cell.record_id === null ? 'لا سجل بعد' : 'قبول دوام خارج الروستر — قرار إيجابي (FR-ATT-6)'}
                                onClick={() => acceptRow(entry)}
                              >
                                قبول خارج الروستر
                              </Button>
                            )
                          )}
                          {cellLocked ? (
                            <IconButton icon={<Lock className="w-3.5 h-3.5" />} disabled touch title="مغلق عن التعديل المباشر" />
                          ) : (
                            <IconButton icon={<Edit3 className="w-3.5 h-3.5" />} onClick={() => openEditor(entry)} touch title="تعديل / إضافة ملاحظة" />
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

      <Modal
        open={!!editing}
        onClose={() => { if (!writePending) setEditing(null) }}
        icon={<Sliders className="w-4 h-4 text-blue-400" />}
        title="توثيق وتعديل دوام الموظف"
        refId="BR-16"
        width="max-w-lg"
        footer={(
          <>
            <Button variant="secondary" touch onClick={() => setEditing(null)} disabled={writePending}>إلغاء</Button>
            <Button variant="primary" touch icon={<Check className="w-4 h-4" />} onClick={saveEditor} disabled={writePending}>
              {writePending ? 'جارٍ الحفظ…' : 'تثبيت التعديل'}
            </Button>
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
              <Badge tone="blue" mono>{dayOfWeekAr(editing.date)} {fmtDate(editing.date)}</Badge>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="الساعات المعتمدة الجديدة" required>
                <Input numeric type="number" step="0.25" value={editHours} onChange={(e) => setEditHours(e.target.value)} className="text-center" />
              </Field>
              <Field label="رمز سبب التعديل" required>
                <Select value={editReason || reasonRows[0]?.id || ''} onChange={(e) => setEditReason(e.target.value)}>
                  {reasonRows.map((r) => <option key={r.id} value={r.id}>{r.name_ar}</option>)}
                </Select>
              </Field>
            </div>
            <Field label="ملاحظة المشرف التفصيلية (سجل التدقيق)">
              <Textarea rows={2} value={editNote} onChange={(e) => setEditNote(e.target.value)} placeholder="اكتب سبب التعديل بالتفصيل..." />
            </Field>
            {editError && (
              <Callout tone="red" title="تعذّر الحفظ" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
                {editError}
              </Callout>
            )}
          </>
        )}
      </Modal>

      <Modal
        open={signOffOpen}
        onClose={() => { if (!signSheet.isPending) setSignOffOpen(false) }}
        icon={<FileSignature className="w-4 h-4 text-emerald-400" />}
        title="اعتماد وتوقيع كشف الدوام اليومي"
        refId="FR-ATT-7"
        width="max-w-md"
        footer={(
          <>
            <Button variant="secondary" touch onClick={() => setSignOffOpen(false)} disabled={signSheet.isPending}>تراجع</Button>
            <Button variant="success" touch icon={<CheckCircle2 className="w-4 h-4" />} onClick={confirmSignOff} disabled={signSheet.isPending}>
              {signSheet.isPending || signQueued ? 'جارٍ الإرسال…' : 'تأكيد وتوقيع الكشف'}
            </Button>
          </>
        )}
      >
        <Callout tone="emerald" title="ملخص الكشف الجاهز للاعتماد">
          <div className="grid grid-cols-2 gap-1 num text-[11px] pt-1">
            <span>القسم: <strong>{departmentName}</strong></span>
            <span>اليوم: <strong>{fmtDate(date)}</strong></span>
            <span>عدد العاملين: <strong>{grid ? grid.total_person_count : '—'}</strong></span>
            <span>إجمالي الشهر: <strong>{grid ? grid.totals.actual : '—'}</strong></span>
          </div>
        </Callout>
        <p className="text-[11px] text-slate-600 leading-relaxed">
          بالضغط على «تأكيد وتوقيع»، يُرسَل التوقيع إلى الخادم ويُقفل الكشف عن التعديل المباشر فور تأكيده (DS-59) — إلا بطلب استرجاع رسمي.
        </p>
        {signQueued && (
          <Callout tone="blue" title="بانتظار كشف اليوم">
            طلب التوقيع مسجَّل وسيُرسَل فور وصول صف الكشف من الخادم.
          </Callout>
        )}
        {signError && (
          <Callout tone="red" title="تعذّر التوقيع" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
            {signError}
          </Callout>
        )}
      </Modal>

      {toast && (
        <div className="fixed bottom-4 inset-x-0 flex justify-center z-50 pointer-events-none">
          <div className="bg-slate-900 text-white text-xs px-3 py-2 rounded shadow-lg">{toast}</div>
        </div>
      )}
    </Page>
  )
}
