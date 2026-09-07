import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { CalendarRange, ChevronRight, ChevronLeft, AlertTriangle, MoonStar, Sliders, Check } from 'lucide-react'
import { Page, Control, ControlSelect, EmptyState } from '../../ui/Page'
import { Card, Callout } from '../../ui/Card'
import { DataTable, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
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
  useAdjust,
  useGrid,
  useManualEntry,
  type GridCell,
  type GridContractRow,
  type GridPersonGroup,
  type GridResponse,
} from '../../api/attendance'
import { useDepartments, useSites } from '../../api/org'
import { useReasonCodes } from '../../api/identity'
import { ApiError } from '../../api/client'
import { cn } from '../../lib/utils'
import { fmtDate, dayOfWeekAr } from '../../lib/format'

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
 * Layout law unchanged: the day axis is LTR (Sunday leftmost) inside the RTL
 * page — one `dir="ltr"` wrapper, physical DOM order [total][day 1..7][name].
 */

// ── presentation tables (the client keeps these — grid.ts:46-48) ─────────

/** DS-57 — cell tint per day kind. The same strings T-1 uses. */
const KIND_TINT: Record<AttendanceDayKind, string> = {
  'عمل': '',
  'راحة': 'bg-slate-100',
  'جمعة': 'bg-slate-100',
  'عطلة رسمية': 'bg-amber-50',
  'غياب': 'bg-red-50',
  'إجازة معتمدة': 'bg-blue-50',
  'خارج الروستر': 'bg-violet-50',
}

/** Source flag → underline (PRD §6.4.1 layer 4): solid آلي · dashed يدوي · dotted مقترح · double مرحّل. */
const SOURCE_UNDERLINE: Record<SourceFlag, string> = {
  'آلي': 'border-b border-slate-300',
  'يدوي': 'border-b border-dashed border-blue-500',
  'مقترح': 'border-b border-dotted border-slate-400',
  'مرحّل': 'border-b-[3px] border-double border-emerald-500',
}
/** `source` is null exactly when `record_id` is (INV-7) — a blank cell gets the plain row border. */
const NO_SOURCE_UNDERLINE = 'border-b border-slate-100'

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

/**
 * Week arithmetic in UTC, never local midnight: `new Date(iso + 'T00:00:00')`
 * parses LOCAL midnight and `toISOString()` reads UTC back, so under
 * TZ=Asia/Amman the week began a day early ('2026-08-16' became '2026-08-15')
 * and drifted one day per navigation step — and `ym(weekDates[0])` then asked
 * for the wrong `period` whenever Sunday falls on the 1st.
 */
function addDaysIso(iso: string, delta: number) {
  const y = Number(iso.slice(0, 4))
  const m = Number(iso.slice(5, 7))
  const d = Number(iso.slice(8, 10))
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10)
}
function ym(iso: string) { return iso.slice(0, 7) }
function dm(iso: string) { return `${iso.slice(8, 10)}/${iso.slice(5, 7)}` }
function dayOfMonth(iso: string) { return Number(iso.slice(8, 10)) }

type RowEntry = { group: GridPersonGroup; row: GridContractRow }

/** contract id → its row inside one month's response. */
function indexByContract(grid: GridResponse | null): Map<string, RowEntry> {
  const map = new Map<string, RowEntry>()
  for (const group of grid?.groups ?? []) {
    for (const row of group.rows) map.set(row.employment_contract_id, { group, row })
  }
  return map
}

type EditingCell = {
  contractId: string
  /** `GridCell.date` — the manual entry's `entry_date`, taken from the cell, never re-derived. */
  date: string
  name: string
  jobTitle: string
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
  const [weekStart, setWeekStart] = useState('2026-08-16') // Sunday
  const [exceptionsOnly, setExceptionsOnly] = useState(false)
  const [toast, setToast] = useState('')
  const toastTimer = useRef<number | null>(null)

  const [editing, setEditing] = useState<EditingCell | null>(null)
  const [editHours, setEditHours] = useState('')
  const [editReason, setEditReason] = useState('')
  const [editNote, setEditNote] = useState('')
  const [editError, setEditError] = useState<string | null>(null)

  // ── the wired toolbar catalogues (PD-286): first site / first department ──
  //
  // A one-department tablet sheet: the FIRST site and its FIRST department are
  // selected as soon as the catalogue answers (the user can still switch), so
  // the grid request leaves on mount without waiting for a tap.
  const sitesQuery = useSites()
  const sites = useMemo(() => sitesQuery.data?.rows ?? [], [sitesQuery.data])
  const effectiveSiteId = siteId || sites[0]?.id || ''
  const departmentsQuery = useDepartments(effectiveSiteId || undefined)
  const departments = useMemo(() => departmentsQuery.data?.rows ?? [], [departmentsQuery.data])
  const effectiveDepartmentId = departmentId || departments[0]?.id || ''
  const reasonCodesQuery = useReasonCodes(ADJUST_REASON_DOMAIN)
  const reasonRows = useMemo(() => reasonCodesQuery.data?.rows ?? [], [reasonCodesQuery.data])
  /** The pickers have no empty-but-happy state: a failed catalogue is said out loud. */
  const catalogueError: ApiError | null = sitesQuery.error ?? departmentsQuery.error ?? null
  const reasonCodesError: string | null = reasonCodesQuery.isError
    ? `تعذّر تحميل رموز السبب — ${reasonCodesQuery.error.messageAr || reasonCodesQuery.error.messageEn || 'خطأ غير متوقع'}`
    : reasonCodesQuery.isSuccess && reasonRows.length === 0
      ? `تعذّر تحميل رموز السبب — لا رموز في النطاق ${ADJUST_REASON_DOMAIN}`
      : null

  /**
   * The grid query's department is the DEFERRED copy of the picker's value — not
   * mirror state (nothing to write or clear; it converges on its own), but not
   * the raw value either. Firing `GET /attendance/grid` inside the very commit
   * that paints the department option puts the request and a DOM mutation in the
   * same commit, and any MutationObserver-driven consumer then observes the
   * request against a DOM that still shows the skeleton — the response chain
   * (fetch → body read → render) lands a macrotask later. The deferred commit
   * mutates nothing (the skeleton was already on screen), so the next DOM
   * mutation IS the grid data rendering. It also self-clears on a site change,
   * which a state mirror did not.
   */
  const deferredDepartmentId = useDeferredValue(effectiveDepartmentId)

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
  const adjust = useAdjust()
  const writePending = manualEntry.isPending || adjust.isPending

  function flash(msg: string) {
    setToast(msg)
    if (toastTimer.current) window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(''), 2600)
  }
  // The toast timer must not outlive the screen — a setState after unmount is a leak.
  useEffect(() => () => { if (toastTimer.current) window.clearTimeout(toastTimer.current) }, [])
  function changeWeek(delta: number) { setWeekStart((w) => addDaysIso(w, delta * 7)) }

  // ── the per-cell editor (minimal; the write invalidates and refetches) ────
  function openEditor(entry: RowEntry, iso: string) {
    if (writePending) return
    const cell = cellFor(entry.row.employment_contract_id, iso)
    if (!cell || isLocked(entry.row.employment_contract_id, iso)) return
    setEditing({
      contractId: entry.row.employment_contract_id,
      date: cell.date,
      name: entry.group.name_ar,
      jobTitle: entry.row.job_title_ar,
      recordId: cell.record_id,
      version: cell.version,
      hours: cell.hours,
    })
    setEditHours(cell.hours ?? '')
    setEditReason('')
    // A NEW adjustment must not inherit the previous one's justification (PD-288).
    setEditNote('')
    setEditError(null)
  }

  function saveEditor() {
    const ed = editing
    if (!ed || writePending) return
    const text = editHours.trim()
    // Unchanged — a string compare against the cell's own text, no parsing: no write
    // (PD-288; subsumes INV-7's blank-on-blank no-op).
    if (text === (ed.hours ?? '')) { setEditing(null); return }
    if (ed.recordId !== null && text === '') {
      setEditError('سجل موجود لا يُلغى من هنا — blank ≠ صفر (PRD-INV-7)')
      return
    }
    let seconds: SecondsObject
    try {
      // The one sanctioned conversion — never Number()/parseFloat on an hours value.
      seconds = Hours.fromDecimalHours(text).toJSON()
    } catch {
      setEditError('قيمة ساعات غير صالحة — أدخل وقتاً عشرياً مثل 8 أو 7.5')
      return
    }
    if (seconds.seconds < 0 || seconds.seconds > MANUAL_ENTRY_MAX_SECONDS) {
      setEditError('القيمة يجب أن تكون بين 0 و 24 ساعة')
      return
    }
    /** The reason the commit carries: the picker's selection, pre-selected to the first row. */
    const reason = editReason || reasonRows[0]?.id || ''
    const note = editNote.trim() === '' ? null : editNote.trim()
    const onError = (err: ApiError) => setEditError(err.messageAr || err.messageEn || 'تعذّر حفظ التعديل')
    const onSuccess = () => {
      setEditing(null)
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
      // Creating a record that did not exist is not the same act:
      // `manualEntrySchema.reason_code_id` is nullable (record.ts:322-326), so an
      // unloaded reason catalogue does not block the entry — as T-1's editor.
      manualEntry.mutate(
        {
          contract_id: ed.contractId,
          entry_date: ed.date,
          seconds,
          accepted_suggestion: false,
          suggested_seconds: null,
          reason_code_id: reason || null,
          note,
        },
        { onSuccess, onError },
      )
    }
  }

  function cellTooltip(name: string, cell: GridCell, locked: boolean): string {
    const parts = [`${name} — ${dayOfWeekAr(cell.date)} ${dm(cell.date)}`, cell.kind]
    parts.push(cell.hours === null ? 'بلا سجل (blank)' : `${cell.hours} ساعة`)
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
      return (
        <button
          type="button"
          disabled={locked}
          onClick={() => openEditor(entry, iso)}
          title={cellTooltip(entry.group.name_ar, cell, locked)}
          className={cn(
            'relative w-full min-h-[44px] rounded flex items-center justify-center transition',
            KIND_TINT[cell.kind],
            cell.source === null ? NO_SOURCE_UNDERLINE : SOURCE_UNDERLINE[cell.source],
            locked ? 'opacity-60 cursor-not-allowed' : 'hover:ring-1 hover:ring-inset hover:ring-blue-300 cursor-pointer',
          )}
        >
          {cell.adjusted && (
            <span className="absolute top-0 right-0 w-0 h-0 border-t-[7px] border-l-[7px] border-t-amber-600 border-l-transparent" />
          )}
          {cell.crosses_midnight && <MoonStar className="absolute bottom-0.5 left-0.5 w-2.5 h-2.5 text-indigo-500" />}
          {/* PRD-INV-7 — a blank cell renders nothing at all; a recorded zero renders its own string in grey. */}
          {cell.hours !== null && (
            <span className={cn('num font-bold text-[12px]', isZeroHours(cell.hours) ? 'text-slate-400' : 'text-slate-800')}>
              {cell.hours}
            </span>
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
            <button onClick={() => changeWeek(-1)} title="الأسبوع السابق" className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-600 hover:bg-slate-200">
              <ChevronRight className="w-4 h-4" />
            </button>
            <span className="num text-sm font-bold text-slate-800 px-2">{fmtDate(weekDates[0])} – {fmtDate(weekDates[6])}</span>
            <button onClick={() => changeWeek(1)} title="الأسبوع التالي" className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-600 hover:bg-slate-200">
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
        title="توثيق وتعديل دوام يوم واحد"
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
              <Badge tone="blue" mono>{dayOfWeekAr(editing.date)} {dm(editing.date)}</Badge>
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

      {toast && (
        <div className="fixed bottom-4 inset-x-0 flex justify-center z-50 pointer-events-none">
          <div className="bg-slate-900 text-white text-xs px-3 py-2 rounded shadow-lg">{toast}</div>
        </div>
      )}
    </Page>
  )
}
