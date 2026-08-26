import { useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent as RKeyboardEvent } from 'react'
import {
  Table2, ClipboardPaste, Download, BookOpenText, Lock, MoonStar, AlertTriangle,
  Users2, ChevronDown, RotateCcw, CheckCircle2, PenLine,
} from 'lucide-react'
import { Page, Control, ControlSelect } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { Segmented } from '../../ui/Tabs'
import { Badge } from '../../ui/Badge'
import { Num, Code } from '../../ui/Num'
import { Button } from '../../ui/Button'
import { Field, Input, Select, Textarea, Checkbox } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import type { ScreenDef } from '../../nav/screens'
import {
  buildGridRows, KIND_TINT, SOURCE_UNDERLINE,
  type GridRow, type DayCell, type SourceFlag,
} from '../../data/attendance'
import { SITES, siteById, REASON_CODES, ATT_TYPE_TONE, CURRENT_PERIOD, type Tone, type AttendanceType } from '../../data/core'
import { cn, seeded } from '../../lib/utils'
import { fmtHours, fmtDate, dayOfWeekAr, daysInMonth, isoDay, MONTHS_AR } from '../../lib/format'

/**
 * T-1 — شبكة الدوام الشهرية (موظف × يوم). PRD §6.4.1.
 *
 * Layout law: the day axis is LTR (day 1 leftmost) while the page/name column
 * stay RTL (DS-56, §6.0-3). We wrap only this grid's scroll region in
 * `dir="ltr"` and rely on physical DOM order — [totals][day 1..dim][name] —
 * so day 1 lands leftmost and the name column lands rightmost, sticky both.
 */

// ── layout metrics ───────────────────────────────────────────────────────
/**
 * T-1 is `device: 'dual'`. It is ONE screen with two densities, never two
 * screens: below the breakpoint the same grid re-measures itself to ≥44 px
 * touch targets and `text-sm` (DS-54); above it, ERP density (DS-10).
 * `الكثافة` in the toolbar lets a reviewer force either on a desktop browser.
 */
type Metrics = { DAY_W: number; TOTALS_COL_W: number; NAME_W: number; cellH: string; cellText: string }
const DESKTOP_METRICS: Metrics = { DAY_W: 44, TOTALS_COL_W: 52, NAME_W: 236, cellH: 'h-9', cellText: 'text-[11px]' }
const TOUCH_METRICS: Metrics = { DAY_W: 56, TOTALS_COL_W: 66, NAME_W: 210, cellH: 'h-11', cellText: 'text-sm' }
const TOUCH_BREAKPOINT = 900

const INITIAL_WINDOW = 15
const WINDOW_STEP = 15
const MONTH_OPTIONS = [6, 7, 8] as const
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

const TOTALS_COLS: { key: keyof RowTotals; header: string; title: string }[] = [
  { key: 'actual', header: 'فعلي', title: 'الساعات الفعلية' },
  { key: 'matloub', header: 'مطلوب', title: 'المطلوب — مشتق وليس مخزَّناً (FR-ROS-3b)' },
  { key: 'basic', header: 'أساسي', title: 'الساعات الأساسية' },
  { key: 'otA', header: 'إض. مفوَّض', title: 'إضافي مفوَّض (§5.3.8)' },
  { key: 'otU', header: 'إض. غ.مفوَّض', title: 'إضافي غير مفوَّض (§5.3.8)' },
  { key: 'rest', header: 'راحة', title: 'ساعات الراحة' },
  { key: 'holiday', header: 'عطلة', title: 'ساعات العطلة الرسمية' },
]

const SITE_DOT: Record<Tone, string> = {
  blue: 'bg-blue-500', emerald: 'bg-emerald-500', amber: 'bg-amber-500', purple: 'bg-purple-500',
  red: 'bg-red-500', cyan: 'bg-cyan-500', orange: 'bg-orange-500', slate: 'bg-slate-500', pink: 'bg-pink-500',
}

const EDIT_REASONS = REASON_CODES.filter((rc) => rc.applies === 'تعديل دوام')

// ── local editing model ──────────────────────────────────────────────────
type Override = { hours: number | null; source: SourceFlag; adjusted: boolean; reasonCode?: string; note?: string }
type OverrideMap = Record<string, Record<number, Override>>

/** Merge a manual override on top of the generated cell. `locked` never changes via override. */
function effectiveCell(row: GridRow, day: number, overrides: OverrideMap): DayCell {
  const base = row.days[day - 1]
  const ov = overrides[row.contractId]?.[day]
  if (!ov) return base
  return { ...base, hours: ov.hours, adjusted: ov.adjusted, source: ov.source, note: ov.note ?? base.note }
}
const isLocked = (row: GridRow, day: number) => row.days[day - 1].locked
const cellKey = (contractId: string, day: number) => `${contractId}:${day}`

type RowTotals = { actual: number; matloub: number; basic: number; otA: number; otU: number; rest: number; holiday: number }
const r1 = (n: number) => +n.toFixed(1)

/**
 * Totals are re-derived from the **effective** cells, so an F2 edit, a Ctrl+D
 * fill-down or a confirmed paste moves the contract band, the person band, the
 * day column and the KPI in the same commit. A total that ignores the edit that
 * produced it is exactly the class of failure PRD-INV-9 exists to prevent.
 * Deltas are applied over the generated baseline so untouched figures stay
 * identical to the shared data layer.
 */
function rowTotals(row: GridRow, overrides: OverrideMap): RowTotals {
  const t: RowTotals = {
    actual: row.actual, matloub: row.matloub, basic: row.basic,
    otA: row.otAuthorised, otU: row.otUnauthorised, rest: row.rest, holiday: row.holiday,
  }
  const ov = overrides[row.contractId]
  if (!ov) return t
  const nominal = row.attendanceType === 'شفتات' ? 12 : 8
  for (const key of Object.keys(ov)) {
    const day = Number(key)
    const base = row.days[day - 1]
    if (!base) continue
    const before = base.hours ?? 0
    const after = ov[day].hours ?? 0
    const delta = after - before
    if (delta === 0) continue
    t.actual += delta
    if (base.kind === 'عطلة رسمية') { t.holiday += delta; continue }
    if (base.kind === 'راحة' || base.kind === 'جمعة') { t.rest += delta; continue }
    t.basic += Math.min(after, nominal) - Math.min(before, nominal)
    const otDelta = Math.max(0, after - nominal) - Math.max(0, before - nominal)
    // §5.3.8 — hours a human types above the nominal are unauthorised until a تفويض covers them.
    if (otDelta >= 0) t.otU += otDelta
    else { const take = Math.min(t.otU, -otDelta); t.otU -= take; t.otA = Math.max(0, t.otA + otDelta + take) }
  }
  return { actual: r1(t.actual), matloub: r1(t.matloub), basic: r1(t.basic), otA: r1(t.otA), otU: r1(t.otU), rest: r1(t.rest), holiday: r1(t.holiday) }
}

function sumTotals(list: RowTotals[]): RowTotals {
  const a = list.reduce<RowTotals>((acc, t) => ({
    actual: acc.actual + t.actual, matloub: acc.matloub + t.matloub, basic: acc.basic + t.basic,
    otA: acc.otA + t.otA, otU: acc.otU + t.otU, rest: acc.rest + t.rest, holiday: acc.holiday + t.holiday,
  }), { actual: 0, matloub: 0, basic: 0, otA: 0, otU: 0, rest: 0, holiday: 0 })
  return { actual: r1(a.actual), matloub: r1(a.matloub), basic: r1(a.basic), otA: r1(a.otA), otU: r1(a.otU), rest: r1(a.rest), holiday: r1(a.holiday) }
}

type PersonGroup = { jobNo: string; name: string; rows: GridRow[]; alerts16: number[]; alerts24: number[]; totals: RowTotals }

type DiffStatus = 'مطابق' | 'تغيير' | 'تعارض — مقفل' | 'قيمة غير صالحة'
type DiffRow = { day: number; date: string; current: number | null; pasted: number; status: DiffStatus; note: string }
const DIFF_TONE: Record<DiffStatus, Tone> = { 'مطابق': 'slate', 'تغيير': 'blue', 'تعارض — مقفل': 'red', 'قيمة غير صالحة': 'amber' }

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

function TotalsCells({ values, bold, tone, colW }: { values: RowTotals; bold?: boolean; tone?: 'plain' | 'total'; colW: number }) {
  return (
    <>
      {TOTALS_COLS.map((c) => (
        <div key={c.key} style={{ width: colW }} className="shrink-0 flex items-center justify-center border-l border-slate-200">
          <span
            className={cn(
              'num text-[10px]', bold && 'font-bold',
              tone === 'total' && 'text-blue-700',
              c.key === 'otU' && values[c.key] > 0 && 'text-amber-700 font-bold',
            )}
          >
            {fmtHours(values[c.key])}
          </span>
        </div>
      ))}
    </>
  )
}

function DayCellView({
  cell, locked, focused, tooltip, onFocus, onDoubleClick, onKeyDown, setRef, m,
}: {
  cell: DayCell
  locked: boolean
  focused: boolean
  tooltip: string
  onFocus: () => void
  onDoubleClick: () => void
  onKeyDown: (e: RKeyboardEvent<HTMLDivElement>) => void
  setRef: (el: HTMLDivElement | null) => void
  m: Metrics
}) {
  return (
    <div
      ref={setRef}
      tabIndex={locked ? -1 : 0}
      onFocus={onFocus}
      onDoubleClick={onDoubleClick}
      onKeyDown={onKeyDown}
      title={tooltip}
      style={{ width: m.DAY_W }}
      className={cn(
        'relative shrink-0 flex items-center justify-center border-b border-l border-slate-100 outline-none select-none',
        m.cellH,
        KIND_TINT[cell.kind],
        SOURCE_UNDERLINE[cell.source],
        locked ? 'opacity-45 cursor-not-allowed bg-slate-100' : 'cursor-pointer hover:ring-1 hover:ring-inset hover:ring-blue-300',
        focused && 'ring-2 ring-inset ring-blue-600 z-10',
      )}
    >
      {cell.adjusted && (
        <span className="absolute top-0 right-0 w-0 h-0 border-t-[7px] border-l-[7px] border-t-amber-600 border-l-transparent" />
      )}
      {cell.crossesMidnight && <MoonStar className="absolute bottom-0.5 left-0.5 w-2.5 h-2.5 text-indigo-500" />}
      {/* PRD-INV-7 — a blank cell renders nothing at all; a recorded zero renders «0.0». */}
      {cell.hours !== null && (
        <span className={cn('num font-bold', m.cellText, cell.hours === 0 ? 'text-slate-400' : 'text-slate-800')}>
          {fmtHours(cell.hours)}
        </span>
      )}
    </div>
  )
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const year = CURRENT_PERIOD.year
  /**
   * Default scope is the rotating-shift site: it is the only one whose generated
   * month actually exercises every layer this screen has to prove — night shifts
   * that cross midnight (BR-5), >16 h and >24 h person-days (§5.3.5), rest days,
   * blanks next to recorded zeros (PRD-INV-7) and a locked first third of the
   * month (DS-59). «الشت داون» is one pick away in the site selector.
   */
  const [siteId, setSiteId] = useState('JPMC')
  const [department, setDepartment] = useState<string | null>(null)
  const [month, setMonth] = useState<number>(CURRENT_PERIOD.month)
  const [exceptionsOnly, setExceptionsOnly] = useState(false)
  const [showLegend, setShowLegend] = useState(true)
  const [density, setDensity] = useState<'auto' | 'desktop' | 'touch'>('auto')
  const [windowSize, setWindowSize] = useState(INITIAL_WINDOW)
  const [overrides, setOverrides] = useState<OverrideMap>({})
  const [focusedKey, setFocusedKey] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)

  const [editor, setEditor] = useState<{ contractId: string; day: number; name: string; top: number; left: number } | null>(null)
  const [draftHours, setDraftHours] = useState('')
  const [draftReason, setDraftReason] = useState(EDIT_REASONS[0]?.code ?? '')
  const [draftNote, setDraftNote] = useState('')
  const [draftError, setDraftError] = useState<string | null>(null)

  const [pasteOpen, setPasteOpen] = useState(false)
  const [pasteDiff, setPasteDiff] = useState<DiffRow[]>([])
  const [pasteTarget, setPasteTarget] = useState<GridRow | null>(null)

  const cellRefs = useRef(new Map<string, HTMLDivElement>())
  const popoverRef = useRef<HTMLDivElement | null>(null)
  const toastTimer = useRef<number | null>(null)

  const narrow = useNarrowViewport(TOUCH_BREAKPOINT)
  const isTouch = density === 'auto' ? narrow : density === 'touch'
  const m = isTouch ? TOUCH_METRICS : DESKTOP_METRICS
  const totalsW = TOTALS_COLS.length * m.TOTALS_COL_W

  const site = siteById(siteId)
  const dim = useMemo(() => daysInMonth(year, month), [year, month])
  const daysArr = useMemo(() => Array.from({ length: dim }, (_, i) => i + 1), [dim])
  const columnLocked = (day: number) => day <= 10 && month === 8

  const allRows = useMemo(() => buildGridRows(siteId, department, year, month), [siteId, department, year, month])

  const groups = useMemo<PersonGroup[]>(() => {
    const byJob = new Map<string, GridRow[]>()
    for (const r of allRows) {
      const arr = byJob.get(r.jobNo)
      if (arr) arr.push(r); else byJob.set(r.jobNo, [r])
    }
    const out: PersonGroup[] = []
    for (const [jobNo, rows] of byJob) {
      const alerts16: number[] = []
      const alerts24: number[] = []
      for (let d = 1; d <= dim; d++) {
        let sum = 0
        for (const r of rows) sum += effectiveCell(r, d, overrides).hours ?? 0
        if (sum > 24) alerts24.push(d)
        else if (sum > 16) alerts16.push(d)
      }
      const totals = sumTotals(rows.map((r) => rowTotals(r, overrides)))
      out.push({ jobNo, name: rows[0].name, rows, alerts16, alerts24, totals })
    }
    return out
  }, [allRows, overrides, dim])

  const filteredGroups = useMemo(() => {
    if (!exceptionsOnly) return groups
    return groups.filter((g) =>
      g.alerts16.length > 0 || g.alerts24.length > 0 ||
      g.rows.some((r) => r.alerts.length > 0 || r.otUnauthorised > 0 ||
        r.days.some((d) => d.kind === 'غياب' || d.kind === 'خارج الروستر' || d.adjusted)),
    )
  }, [groups, exceptionsOnly])

  const visibleGroups = useMemo(() => filteredGroups.slice(0, windowSize), [filteredGroups, windowSize])
  const flatVisibleRows = useMemo(() => visibleGroups.flatMap((g) => g.rows), [visibleGroups])
  const allFilteredRows = useMemo(() => filteredGroups.flatMap((g) => g.rows), [filteredGroups])

  const dayTotals = useMemo(() => {
    const out: Record<number, { hours: number; headcount: number }> = {}
    for (let d = 1; d <= dim; d++) {
      let hours = 0, headcount = 0
      for (const r of allFilteredRows) {
        const c = effectiveCell(r, d, overrides)
        if (c.hours === null) continue          // blank ≠ 0 — PRD-INV-7
        hours += c.hours
        if (c.hours > 0) headcount++            // a recorded zero is an absence, not a head
      }
      out[d] = { hours: +hours.toFixed(1), headcount }
    }
    return out
  }, [allFilteredRows, overrides, dim])

  const totalActualAll = useMemo(
    () => r1(allFilteredRows.reduce((s, r) => s + rowTotals(r, overrides).actual, 0)),
    [allFilteredRows, overrides],
  )
  const groupsWithAlerts = filteredGroups.filter((g) => g.alerts16.length > 0 || g.alerts24.length > 0).length

  // ── focus / keyboard editing ───────────────────────────────────────────
  function focusCell(key: string) { cellRefs.current.get(key)?.focus() }

  function moveFocus(contractId: string, day: number, dir: 'down' | 'up' | 'left' | 'right') {
    const idx = flatVisibleRows.findIndex((r) => r.contractId === contractId)
    if (idx === -1) return
    let nextIdx = idx, nextDay = day
    if (dir === 'down') nextIdx = Math.min(idx + 1, flatVisibleRows.length - 1)
    else if (dir === 'up') nextIdx = Math.max(idx - 1, 0)
    else if (dir === 'right') nextDay = Math.min(day + 1, dim)
    else if (dir === 'left') nextDay = Math.max(day - 1, 1)
    const nextRow = flatVisibleRows[nextIdx]
    if (!nextRow) return
    focusCell(cellKey(nextRow.contractId, nextDay))
  }

  function showToast(msg: string) {
    setToast(msg)
    if (toastTimer.current) window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(null), 3200)
  }
  useEffect(() => () => { if (toastTimer.current) window.clearTimeout(toastTimer.current) }, [])

  function openEditor(row: GridRow, day: number, el: HTMLElement) {
    if (isLocked(row, day)) return
    const rect = el.getBoundingClientRect()
    const cell = effectiveCell(row, day, overrides)
    setDraftHours(cell.hours === null ? '' : String(cell.hours))
    setDraftReason(EDIT_REASONS[0]?.code ?? '')
    setDraftNote(cell.note ?? '')
    setDraftError(null)
    setEditor({ contractId: row.contractId, day, name: row.name, top: rect.bottom + 6, left: rect.left })
  }

  function commitEditor(): boolean {
    if (!editor) return false
    const trimmed = draftHours.trim()
    if (trimmed !== '') {
      const n = Number(trimmed)
      if (Number.isNaN(n) || n < 0 || n > 24) { setDraftError('القيمة يجب أن تكون بين 0 و 24 ساعة'); return false }
    }
    const hoursVal = trimmed === '' ? null : Number(trimmed)
    const contractId = editor.contractId, day = editor.day
    setOverrides((prev) => {
      const rowMap = { ...(prev[contractId] ?? {}) }
      rowMap[day] = { hours: hoursVal, source: 'يدوي', adjusted: true, reasonCode: draftReason, note: draftNote.trim() || undefined }
      return { ...prev, [contractId]: rowMap }
    })
    return true
  }

  function closeEditor(commit: boolean, moveDir?: 'down' | 'right') {
    if (commit) { const ok = commitEditor(); if (!ok) return }
    const prev = editor
    setEditor(null)
    if (!prev) return
    if (moveDir) moveFocus(prev.contractId, prev.day, moveDir)
    else focusCell(cellKey(prev.contractId, prev.day))
  }

  function onEditorKeyDown(e: RKeyboardEvent<HTMLDivElement>) {
    if (e.key === 'Enter') { e.preventDefault(); closeEditor(true, 'down') }
    else if (e.key === 'Tab') { e.preventDefault(); closeEditor(true, 'right') }
    else if (e.key === 'Escape') { e.preventDefault(); closeEditor(false) }
  }

  useEffect(() => {
    if (!editor) return
    function onDown(e: MouseEvent) {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) closeEditor(false)
    }
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor])

  /** Ctrl+D — §6.4.1 "fills down the suggested value": the focused cell and every
   *  editable cell below it in the same day column, skipping locked and non-work days. */
  function applySuggested(row: GridRow, day: number) {
    const startIdx = flatVisibleRows.findIndex((r) => r.contractId === row.contractId)
    if (startIdx === -1) return
    const targets = flatVisibleRows.slice(startIdx).filter((r) => {
      const base = r.days[day - 1]
      return !!base && !base.locked && (base.kind === 'عمل' || base.kind === 'خارج الروستر')
    })
    if (targets.length === 0) { showToast('لا يوجد اقتراح قابل للتعبئة في هذا العمود من الصف الحالي فما دون'); return }
    setOverrides((prev) => {
      const next = { ...prev }
      for (const r of targets) {
        const nominal = r.attendanceType === 'شفتات' ? 12 : 8
        next[r.contractId] = {
          ...(next[r.contractId] ?? {}),
          [day]: { hours: nominal, source: 'مقترح', adjusted: false, note: 'مُعبَّأ عبر Ctrl+D — تعبئة لأسفل بالقيمة المقترحة' },
        }
      }
      return next
    })
    showToast(`Ctrl+D — عُبِّئت القيمة المقترحة في ${targets.length} خلية من الصف الحالي فما دون (يوم ${day})`)
  }

  function handleCellKeyDown(e: RKeyboardEvent<HTMLDivElement>, row: GridRow, day: number) {
    if (isLocked(row, day)) { if (e.key === 'F2') e.preventDefault(); return }
    if (e.key === 'F2') { e.preventDefault(); openEditor(row, day, e.currentTarget) }
    else if (e.key === 'Enter') { e.preventDefault(); moveFocus(row.contractId, day, 'down') }
    // Tab walks the day axis (§6.4.1) — inside the LTR grid region «right» is the next day.
    else if (e.key === 'Tab') { e.preventDefault(); moveFocus(row.contractId, day, e.shiftKey ? 'left' : 'right') }
    else if (e.key === 'ArrowDown') { e.preventDefault(); moveFocus(row.contractId, day, 'down') }
    else if (e.key === 'ArrowUp') { e.preventDefault(); moveFocus(row.contractId, day, 'up') }
    else if (e.key === 'ArrowRight') { e.preventDefault(); moveFocus(row.contractId, day, 'right') }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); moveFocus(row.contractId, day, 'left') }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') { e.preventDefault(); applySuggested(row, day) }
  }

  function cellTooltip(row: GridRow, day: number, cell: DayCell, locked: boolean): string {
    const date = isoDay(year, month, day)
    const parts = [`${row.name} — يوم ${day} (${dayOfWeekAr(date)})`, cell.kind]
    parts.push(cell.hours === null ? 'بلا سجل (blank)' : `${fmtHours(cell.hours)} ساعة`)
    parts.push(`المصدر: ${cell.source}`)
    if (cell.adjusted) parts.push('تعديل/تجاوز يدوي مطبَّق')
    if (cell.crossesMidnight) {
      let note = 'وردية ليلية تعبر منتصف الليل — تُحتسب مرة واحدة في يوم الدخول (BR-5)'
      const next = row.days[day]
      if (next && next.kind === 'عطلة رسمية') {
        const half = fmtHours((cell.hours ?? 0) / 2)
        note += ` — تقاطع مع حد العطلة الرسمية: ${half} س عطلة + ${half} س أساسي (BR-5a — التفصيل الكامل في التتبّع)`
      }
      parts.push(note)
    }
    if (locked) parts.push('اليوم ضمن نطاق شهر مقفل (DS-59)')
    return parts.join(' · ')
  }

  // ── paste-from-Excel confirm-diff ──────────────────────────────────────
  function openPasteSim() {
    const focusedRow = focusedKey ? flatVisibleRows.find((r) => focusedKey.startsWith(r.contractId + ':')) : undefined
    const target = focusedRow ?? flatVisibleRows[0]
    if (!target) { showToast('لا توجد صفوف معروضة للصق — عدّل الفلاتر أولاً'); return }
    const rnd = seeded(Number(target.contractId.replace(/\D/g, '')) + month * 131 + 7)
    // Anchor the pasted block one day BEFORE the first open day, so the sample always
    // carries both faces: a locked-day conflict and rows that can actually be applied.
    // (Anchoring at day 1 in a closed month made every row a conflict and left the
    // confirm button permanently disabled — the paste path could never be demonstrated.)
    const firstOpen = daysArr.find((d) => !isLocked(target, d)) ?? 1
    const start = Math.max(1, Math.min(firstOpen - 1, Math.max(1, dim - 9)))
    const n = Math.min(10, dim - start + 1)
    const rows: DiffRow[] = []
    for (let i = 0; i < n; i++) {
      const d = start + i
      const cell = effectiveCell(target, d, overrides)
      const current = cell.hours
      const r = rnd()
      let pasted = current ?? (target.attendanceType === 'شفتات' ? 12 : 8)
      let status: DiffStatus = 'مطابق'
      let note = 'مطابقة — لا تغيير عند التطبيق'
      if (r < 0.4) {
        pasted = Math.max(0, +(pasted + (r < 0.2 ? -1 : 1) * (1 + Math.round(r * 6))).toFixed(1))
        status = 'تغيير'
        note = 'قيمة مختلفة عن السجل الحالي في النظام'
      }
      if (isLocked(target, d)) { status = 'تعارض — مقفل'; note = 'اليوم ضمن نطاق شهر مقفل — يتطلب إعادة فتح قبل التطبيق' }
      else if (pasted > 24) { status = 'قيمة غير صالحة'; note = 'تتجاوز 24 ساعة/يوم — الصف مرفوض' }
      rows.push({ day: d, date: isoDay(year, month, d), current, pasted, status, note })
    }
    // Guarantee the confirm path is live: if the sampled block happened to match
    // everywhere, nudge the first applicable row so the diff has something to confirm.
    if (!rows.some((x) => x.status === 'تغيير')) {
      const first = rows.find((x) => x.status === 'مطابق')
      if (first) {
        first.pasted = Math.min(24, +((first.pasted || 0) + 2).toFixed(1))
        first.status = 'تغيير'
        first.note = 'قيمة مختلفة عن السجل الحالي في النظام'
      }
    }
    setPasteDiff(rows)
    setPasteTarget(target)
    setPasteOpen(true)
  }

  function confirmPaste() {
    if (!pasteTarget) return
    const changed = pasteDiff.filter((d) => d.status === 'تغيير')
    const contractId = pasteTarget.contractId
    setOverrides((prev) => {
      const rowMap = { ...(prev[contractId] ?? {}) }
      for (const d of changed) {
        rowMap[d.day] = { hours: d.pasted, source: 'يدوي', adjusted: true, reasonCode: 'RC-05', note: 'مطبَّق عبر تأكيد لصق من Excel — مطابقة بالموضع (§6.4.1)' }
      }
      return { ...prev, [contractId]: rowMap }
    })
    setPasteOpen(false)
    showToast(`تم تطبيق ${changed.length} خلية بعد التأكيد — تم تجاهل ${pasteDiff.length - changed.length} (مقفل/غير صالح/مطابق)`)
  }

  const diffCols: Col<DiffRow>[] = [
    { key: 'day', header: 'اليوم', width: '46px', align: 'center', render: (r) => <span className="num font-bold">{r.day}</span> },
    { key: 'date', header: 'التاريخ', render: (r) => <span className="num text-[10px] text-slate-500">{fmtDate(r.date)}</span> },
    { key: 'current', header: 'الحالي', numeric: true, render: (r) => (r.current === null ? <span className="text-slate-300">فارغ</span> : <Num kind="hours" value={r.current} />) },
    { key: 'pasted', header: 'الملصق', numeric: true, render: (r) => <Num kind="hours" value={r.pasted} tone={r.status === 'تغيير' ? 'total' : 'auto'} /> },
    { key: 'status', header: 'الحالة', align: 'center', render: (r) => <Badge tone={DIFF_TONE[r.status]}>{r.status}</Badge> },
    { key: 'note', header: 'ملاحظة', render: (r) => <span className="text-[10px] text-slate-500">{r.note}</span> },
  ]

  return (
    <Page
      screen={screen}
      icon={<Table2 className="w-4 h-4" />}
      scroll={false}
      toolbar={
        <>
          <Control label="الموقع">
            <ControlSelect value={siteId} onChange={(e) => { setSiteId(e.target.value); setDepartment(null); setWindowSize(INITIAL_WINDOW) }}>
              {SITES.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </ControlSelect>
          </Control>
          <Control label="القسم">
            <ControlSelect value={department ?? ''} onChange={(e) => { setDepartment(e.target.value || null); setWindowSize(INITIAL_WINDOW) }}>
              <option value="">كل الأقسام</option>
              {site.departments.map((d) => <option key={d} value={d}>{d}</option>)}
            </ControlSelect>
          </Control>
          <Control label="الشهر">
            <ControlSelect value={month} onChange={(e) => { setMonth(Number(e.target.value)); setWindowSize(INITIAL_WINDOW) }}>
              {MONTH_OPTIONS.map((m) => <option key={m} value={m}>{MONTHS_AR[m - 1]} {year}</option>)}
            </ControlSelect>
          </Control>
          <Checkbox
            checked={exceptionsOnly}
            onChange={(e) => { setExceptionsOnly(e.target.checked); setWindowSize(INITIAL_WINDOW) }}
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
            <Button touch={isTouch} variant="secondary" icon={<ClipboardPaste className="w-3.5 h-3.5" />} onClick={openPasteSim}>محاكاة لصق من Excel</Button>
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
          label="عقود معروضة الآن" icon={<Table2 className="w-4 h-4" />} tone="blue"
          value={<span className="num">{flatVisibleRows.length}<span className="text-sm text-slate-400 font-normal"> / {allFilteredRows.length}</span></span>}
          context="نافذة عرض توضيحية — انظر أسفل الشبكة"
        />
        <KpiCard
          label="أشخاص" icon={<Users2 className="w-4 h-4" />} tone="slate"
          value={<span className="num">{filteredGroups.length}</span>}
          context={`${site.name} · ${department ?? 'كل الأقسام'}`}
        />
        <KpiCard
          label="إجمالي الساعات الفعلية" icon={<Table2 className="w-4 h-4" />} tone="emerald"
          value={<Num kind="hours" value={totalActualAll} tone="total" />}
          context="عبر كل الصفوف المطابقة للفلترة — لا المعروضة فقط (PRD-INV-9)"
        />
        <KpiCard
          label="تنبيهات تجاوز الساعات" icon={<AlertTriangle className="w-4 h-4" />} tone="red"
          value={<span className="num text-red-600">{groupsWithAlerts}</span>}
          context=">16س أو >24س بيوم واحد لنفس الشخص عبر عقوده (§5.3.5)"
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

      <Card
        title="شبكة الدوام — موظف × يوم"
        icon={<Table2 className="w-3.5 h-3.5" />}
        refId="§6.4.1 · PRD-INV-7 · PRD-INV-9 · BR-5"
        dense
        className="flex-1 min-h-0 flex flex-col"
        bodyClass="flex-1 min-h-0 flex flex-col"
        footer={
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <span className="text-[10px] text-slate-500">
              نافذة عرض (windowing توضيحي — بلا TanStack Virtualizer فعلي في هذا النموذج):{' '}
              <span className="num font-bold text-slate-700">{flatVisibleRows.length}</span> من{' '}
              <span className="num font-bold text-slate-700">{allFilteredRows.length}</span> عقد مطابق ·{' '}
              المقياس المرجعي الكامل: <span className="num">456×31 = 14,136</span> خلية (§6.4.1)
            </span>
            <div className="flex items-center gap-2">
              {windowSize < filteredGroups.length && (
                <Button
                  touch={isTouch} variant="secondary" icon={<ChevronDown className="w-3.5 h-3.5" />}
                  onClick={() => setWindowSize((w) => Math.min(w + WINDOW_STEP, filteredGroups.length))}
                >
                  تحميل {Math.min(WINDOW_STEP, filteredGroups.length - windowSize)} أشخاص إضافيين
                </Button>
              )}
              {windowSize > INITIAL_WINDOW && (
                <Button touch={isTouch} variant="ghost" icon={<RotateCcw className="w-3.5 h-3.5" />} onClick={() => setWindowSize(INITIAL_WINDOW)}>
                  إعادة للنافذة الافتراضية
                </Button>
              )}
            </div>
          </div>
        }
      >
        <div dir="ltr" className="flex-1 min-h-0 overflow-auto relative">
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
              {daysArr.map((day) => {
                const date = isoDay(year, month, day)
                const locked = columnLocked(day)
                return (
                  <div
                    key={day} style={{ width: m.DAY_W }}
                    className={cn('shrink-0 flex flex-col items-center justify-center py-1 border-l border-slate-200', locked && 'bg-slate-200/60')}
                  >
                    <span className={cn('num font-bold text-slate-700', isTouch ? 'text-sm' : 'text-[11px]')}>{day}</span>
                    <span className={cn('text-slate-400', isTouch ? 'text-[10px]' : 'text-[8px]')}>{dayOfWeekAr(date)}</span>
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

          {/* body */}
          {visibleGroups.map((g, gi) => (
            <div key={g.jobNo} className={cn(gi % 2 === 1 && 'bg-slate-50/40')}>
              <div dir="ltr" className="flex w-max border-y border-slate-300 bg-slate-100">
                <div className="sticky left-0 z-20 bg-slate-100 flex" style={{ width: totalsW }}>
                  <TotalsCells values={g.totals} bold tone="total" colW={m.TOTALS_COL_W} />
                </div>
                <div className="flex items-center gap-2 px-2 overflow-hidden" style={{ width: dim * m.DAY_W }}>
                  <span className={cn('w-2.5 h-2.5 rounded-full shrink-0 ring-2 ring-white', SITE_DOT[siteById(g.rows[0].siteId).tone])} title={siteById(g.rows[0].siteId).name} />
                  <span className="text-[10px] text-slate-500 shrink-0">عقود: <span className="num font-bold text-slate-700">{g.rows.length}</span></span>
                  {g.alerts24.length > 0 && (
                    <span title={`أيام: ${g.alerts24.join(', ')}`}><Badge tone="red" dot>تجاوز 24س/يوم × {g.alerts24.length}</Badge></span>
                  )}
                  {g.alerts16.length > 0 && (
                    <span title={`أيام: ${g.alerts16.join(', ')}`}><Badge tone="amber" dot>تجاوز 16س/يوم × {g.alerts16.length}</Badge></span>
                  )}
                  {g.rows.some((r) => r.alerts.length > 0) && <Badge tone="purple">عقود متزامنة</Badge>}
                </div>
                <div className="sticky right-0 z-20 bg-slate-100 border-r border-slate-300 px-2 flex items-center gap-1.5 overflow-hidden" style={{ width: m.NAME_W }}>
                  <span className="text-xs font-bold text-slate-800 truncate">{g.name}</span>
                  <Code className="text-[10px] text-slate-400">#{g.jobNo}</Code>
                </div>
              </div>

              {g.rows.map((row) => {
                const rowSite = siteById(row.siteId)
                return (
                  <div key={row.contractId} dir="ltr" className="flex w-max border-b border-slate-100 bg-white">
                    <div className="sticky left-0 z-10 bg-white flex" style={{ width: totalsW }}>
                      <TotalsCells values={rowTotals(row, overrides)} colW={m.TOTALS_COL_W} />
                    </div>
                    <div className="flex" style={{ width: dim * m.DAY_W }}>
                      {daysArr.map((day) => {
                        const cell = effectiveCell(row, day, overrides)
                        const locked = cell.locked
                        const key = cellKey(row.contractId, day)
                        return (
                          <DayCellView
                            key={day}
                            m={m}
                            cell={cell}
                            locked={locked}
                            focused={focusedKey === key}
                            tooltip={cellTooltip(row, day, cell, locked)}
                            onFocus={() => setFocusedKey(key)}
                            onDoubleClick={() => { if (!locked) { const el = cellRefs.current.get(key); if (el) openEditor(row, day, el) } }}
                            onKeyDown={(e) => handleCellKeyDown(e, row, day)}
                            setRef={(el) => { if (el) cellRefs.current.set(key, el); else cellRefs.current.delete(key) }}
                          />
                        )
                      })}
                    </div>
                    <div className="sticky right-0 z-10 bg-white border-r border-slate-200 px-2 py-1 flex flex-col justify-center gap-0.5 overflow-hidden" style={{ width: m.NAME_W }}>
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className={cn('w-1.5 h-1.5 rounded-full shrink-0', SITE_DOT[rowSite.tone])} />
                        <span className="text-[10px] font-bold text-slate-700 truncate">{row.jobTitle}</span>
                        <Badge tone={ATT_TYPE_TONE[row.attendanceType as AttendanceType]} className="shrink-0">{row.attendanceType}</Badge>
                      </div>
                      <div className="text-[9px] text-slate-400 truncate">{row.department} · <Code>{row.contractId}</Code></div>
                    </div>
                  </div>
                )
              })}
            </div>
          ))}

          {visibleGroups.length === 0 && (
            <div className="flex items-center justify-center py-16 text-xs text-slate-400">لا توجد صفوف مطابقة للفلاتر الحالية</div>
          )}

          {/* footer — day totals + headcount, PRD-INV-9 */}
          {visibleGroups.length > 0 && (
            <div dir="ltr" className="flex w-max sticky bottom-0 z-30 bg-slate-100 border-t-2 border-slate-300">
              <div className="sticky left-0 z-40 bg-slate-100 flex items-center px-2 border-l border-slate-200" style={{ width: totalsW }}>
                <RowCount n={allFilteredRows.length} label="عقد" />
              </div>
              <div className="flex" style={{ width: dim * m.DAY_W }}>
                {daysArr.map((day) => {
                  const stats = dayTotals[day]
                  return (
                    <div key={day} style={{ width: m.DAY_W }} className="shrink-0 flex flex-col items-center justify-center border-l border-slate-200 py-0.5">
                      <span className={cn('num font-bold text-blue-700', isTouch ? 'text-xs' : 'text-[10px]')}>{fmtHours(stats.hours)}</span>
                      <span className={cn('num text-slate-500', isTouch ? 'text-[10px]' : 'text-[8px]')} title="عدد الحاضرين هذا اليوم — الساعات المسجَّلة صفراً غياب بسجل، لا حضور">ح {stats.headcount}</span>
                    </div>
                  )
                })}
              </div>
              <div className="sticky right-0 z-40 bg-slate-100 border-r border-slate-300 px-2 flex items-center overflow-hidden" style={{ width: m.NAME_W }}>
                <span className="text-[9px] text-slate-500 leading-tight">إجمالي/حضور القسم — عبر كامل المجموعة المطابقة، محسوب مركزياً (PRD-INV-9)</span>
              </div>
            </div>
          )}
        </div>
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
          <div className="p-2.5 space-y-2">
            <Field label="الساعات المعتمدة" hint="فارغ = بلا سجل — blank ≠ صفر (PRD-INV-7)">
              <Input numeric type="number" step="0.25" min={0} max={24} autoFocus value={draftHours} onChange={(e) => setDraftHours(e.target.value)} />
            </Field>
            {draftError && <p className="text-[10px] text-red-600">{draftError}</p>}
            <Field label="رمز السبب (عند التعديل)">
              <Select value={draftReason} onChange={(e) => setDraftReason(e.target.value)}>
                {EDIT_REASONS.map((rc) => <option key={rc.code} value={rc.code}>{rc.code} — {rc.label}</option>)}
              </Select>
            </Field>
            <Field label="ملاحظة">
              <Textarea rows={2} value={draftNote} onChange={(e) => setDraftNote(e.target.value)} placeholder="سبب التعديل بالتفصيل — BR-16" />
            </Field>
          </div>
          <div className="px-2.5 py-1.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between rounded-b">
            <span className="text-[9px] text-slate-400 num">Enter↓ · Tab→ · Esc</span>
            <div className="flex items-center gap-1.5">
              <Button variant="ghost" onClick={() => closeEditor(false)}>إلغاء</Button>
              <Button variant="primary" onClick={() => closeEditor(true, 'down')}>حفظ</Button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className="fixed bottom-4 left-4 z-50 bg-slate-800 text-white text-xs px-3 py-2 rounded shadow-2xl flex items-center gap-2 animate-fadeIn max-w-sm">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" /> <span>{toast}</span>
        </div>
      )}

      <Modal
        open={pasteOpen}
        onClose={() => setPasteOpen(false)}
        title="تأكيد اللصق من Excel — مطابقة بالموضع"
        icon={<ClipboardPaste className="w-4 h-4" />}
        refId="§6.4.1"
        width="max-w-3xl"
        footer={
          <>
            <Button variant="secondary" onClick={() => setPasteOpen(false)}>إلغاء</Button>
            <Button
              variant="primary" icon={<CheckCircle2 className="w-3.5 h-3.5" />}
              disabled={!pasteDiff.some((d) => d.status === 'تغيير')}
              onClick={confirmPaste}
            >
              تطبيق {pasteDiff.filter((d) => d.status === 'تغيير').length} خلية متغيّرة
            </Button>
          </>
        }
      >
        <Callout tone="amber" title="لا يوجد تطبيق تلقائي" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
          كل خلية من الكتلة الملصقة تُطابَق بالموضع (اليوم) مع القيمة الحالية وتُتحقق فردياً قبل عرضها هنا؛ التأكيد يطبّق فقط صفوف «تغيير» — الخلايا المقفلة وغير الصالحة تُستبعد تلقائياً.
        </Callout>
        <div className="text-[11px] text-slate-600">
          الهدف: <strong className="text-slate-800">{pasteTarget?.name}</strong> — <Code>{pasteTarget?.contractId}</Code> · كتلة بعرض{' '}
          <span className="num font-bold">{pasteDiff.length}</span> يوماً من {MONTHS_AR[month - 1]}
          {pasteDiff.length > 0 && <> (الأيام <span className="num">{pasteDiff[0].day}</span>–<span className="num">{pasteDiff[pasteDiff.length - 1].day}</span>)</>} — مطابقة بالموضع
        </div>
        <DataTable<DiffRow> cols={diffCols} rows={pasteDiff} rowKey={(r) => r.day} footer countLabel="خلية" rowTone={(r) => (r.status === 'تعارض — مقفل' || r.status === 'قيمة غير صالحة' ? 'danger' : r.status === 'تغيير' ? 'warn' : undefined)} />
      </Modal>
    </Page>
  )
}
