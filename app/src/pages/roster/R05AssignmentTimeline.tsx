import { useMemo, useState } from 'react'
import { GanttChartSquare, AlertTriangle, Split, Users } from 'lucide-react'
import { Page, Control, ControlSelect, EmptyState } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Field, Select, Stat } from '../../ui/Field'
import { Drawer } from '../../ui/Modal'
import type { ScreenDef } from '../../nav/screens'
import { ASSIGNMENTS, PATTERNS, CYCLES, USERS, siteById, type Assignment, type Tone } from '../../data'
import { fmtDate, daysInMonth, isoDay, MONTHS_AR } from '../../lib/format'
import { cn } from '../../lib/utils'

/** R-5 — خط زمن الإسنادات. PRD §5.2.2 (dated segments), PRD-INV-3 (no overlap per contract). */

const YEAR = 2026

// ---- module-level fake data (screen-specific, deterministic) --------------

/** One deliberately unresolved conflict, so the conflict-detection UI has something to show. */
const conflictBase = ASSIGNMENTS[0]
const conflictAltPattern =
  PATTERNS.find((p) => p.siteId === conflictBase.siteId && p.code !== conflictBase.patternCode) ??
  PATTERNS.find((p) => p.siteId === conflictBase.siteId)!

const CONFLICT_DEMO: Assignment = {
  id: 'ASG-CONFLICT-DEMO',
  jobNo: conflictBase.jobNo,
  name: conflictBase.name,
  siteId: conflictBase.siteId,
  patternCode: conflictAltPattern.code,
  from: '2026-03-01',
  to: '2026-05-15',
  reason: 'إسناد مزدوج — لم يُغلق المقطع السابق قبل فتح إسناد جديد لنفس الموظف',
}

const ALL_ASSIGNMENTS: Assignment[] = [...ASSIGNMENTS, CONFLICT_DEMO]

const TONE_CYCLE: Tone[] = ['blue', 'emerald', 'amber', 'purple', 'orange', 'cyan', 'pink', 'slate']
const PATTERN_TONE: Record<string, Tone> = {}
PATTERNS.forEach((p, i) => { PATTERN_TONE[p.code] = TONE_CYCLE[i % TONE_CYCLE.length] })

const BAR_BG: Record<Tone, string> = {
  blue: 'bg-blue-500', emerald: 'bg-emerald-500', amber: 'bg-amber-500', purple: 'bg-purple-500',
  orange: 'bg-orange-500', cyan: 'bg-cyan-500', pink: 'bg-pink-500', slate: 'bg-slate-500', red: 'bg-red-500',
}

type ConflictPair = { a: Assignment; b: Assignment }

// ---- pure helpers -----------------------------------------------------------

function dayIndexOfYear(iso: string) {
  const d = new Date(iso + 'T00:00:00')
  const start = new Date(YEAR, 0, 1)
  return Math.round((d.getTime() - start.getTime()) / 86400000) + 1
}

function addDays(iso: string, delta: number) {
  const d = new Date(iso + 'T00:00:00')
  d.setDate(d.getDate() + delta)
  return d.toISOString().slice(0, 10)
}

function segRange(seg: Assignment): [number, number] {
  return [dayIndexOfYear(seg.from), seg.to ? dayIndexOfYear(seg.to) : 365]
}

/** Inverse of `dayIndexOfYear` — used to turn a click position on the strip into a date. */
function isoFromDayIndex(dayIdx: number) {
  return new Date(Date.UTC(YEAR, 0, 1) + (dayIdx - 1) * 86400000).toISOString().slice(0, 10)
}

/** Greedy interval-lane packing — any two time-overlapping segments land in different lanes. */
function layoutLanes(segs: Assignment[]) {
  const OPEN = '9999-12-31'
  const sorted = [...segs].sort((a, b) => a.from.localeCompare(b.from))
  const laneEnd: string[] = []
  const placement: { seg: Assignment; lane: number }[] = []
  for (const seg of sorted) {
    let lane = laneEnd.findIndex((end) => seg.from > end)
    if (lane === -1) { lane = laneEnd.length; laneEnd.push(seg.to ?? OPEN) } else { laneEnd[lane] = seg.to ?? OPEN }
    placement.push({ seg, lane })
  }
  return { placement, laneCount: Math.max(1, laneEnd.length) }
}

function hashStr(s: string) {
  let h = 0
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0
  return h
}

/** Deterministic "who assigned it" — not modelled on Assignment, so derived per screen. */
function assignedByFor(id: string) {
  return USERS[hashStr(id) % USERS.length]
}

function patternFor(code: string) {
  return PATTERNS.find((p) => p.code === code)
}
function cycleFor(code: string) {
  const p = patternFor(code)
  return p ? CYCLES.find((c) => c.code === p.cycleCode) : undefined
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [assignments, setAssignments] = useState<Assignment[]>(ALL_ASSIGNMENTS)
  const [filterSite, setFilterSite] = useState('all')
  const [filterPattern, setFilterPattern] = useState('all')
  const [zoomMonth, setZoomMonth] = useState('all')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [splitDate, setSplitDate] = useState('')
  const [splitPattern, setSplitPattern] = useState('')
  const [justSplit, setJustSplit] = useState(false)

  const selectedSeg = assignments.find((a) => a.id === selectedId) ?? null

  function openSegment(seg: Assignment, prefillSplit = '') {
    setSelectedId(seg.id)
    setSplitDate(prefillSplit)
    setSplitPattern(seg.patternCode)
  }

  const conflicts = useMemo<ConflictPair[]>(() => {
    const byJob = new Map<string, Assignment[]>()
    for (const a of assignments) {
      const arr = byJob.get(a.jobNo)
      if (arr) arr.push(a); else byJob.set(a.jobNo, [a])
    }
    const out: ConflictPair[] = []
    for (const segs of byJob.values()) {
      const sorted = [...segs].sort((x, y) => x.from.localeCompare(y.from))
      for (let i = 0; i < sorted.length; i++) {
        for (let j = i + 1; j < sorted.length; j++) {
          const A = sorted[i], B = sorted[j]
          const aEnd = A.to ?? '9999-12-31'
          if (B.from <= aEnd) out.push({ a: A, b: B })
        }
      }
    }
    return out
  }, [assignments])
  const conflictIds = useMemo(() => new Set(conflicts.flatMap((c) => [c.a.id, c.b.id])), [conflicts])

  const conflictForSelected = selectedSeg ? conflicts.find((c) => c.a.id === selectedSeg.id || c.b.id === selectedSeg.id) : undefined
  const otherOfConflict =
    conflictForSelected && selectedSeg ? (conflictForSelected.a.id === selectedSeg.id ? conflictForSelected.b : conflictForSelected.a) : undefined
  const overlapFrom = conflictForSelected ? (conflictForSelected.b.from > conflictForSelected.a.from ? conflictForSelected.b.from : conflictForSelected.a.from) : undefined
  const overlapTo = conflictForSelected
    ? (conflictForSelected.a.to && (!conflictForSelected.b.to || conflictForSelected.a.to < conflictForSelected.b.to) ? conflictForSelected.a.to : conflictForSelected.b.to)
    : undefined

  const siteOptions = useMemo(() => Array.from(new Set(assignments.map((a) => a.siteId))).map((id) => siteById(id)), [assignments])
  const patternOptions = useMemo(() => {
    const codes = new Set(assignments.filter((a) => filterSite === 'all' || a.siteId === filterSite).map((a) => a.patternCode))
    return PATTERNS.filter((p) => codes.has(p.code))
  }, [assignments, filterSite])

  const domain = useMemo(() => {
    if (zoomMonth === 'all') return { start: 1, end: 365 }
    const m = Number(zoomMonth)
    return { start: dayIndexOfYear(isoDay(YEAR, m, 1)), end: dayIndexOfYear(isoDay(YEAR, m, daysInMonth(YEAR, m))) }
  }, [zoomMonth])
  const leftPctFor = (dayIdx: number) => ((dayIdx - domain.start) / (domain.end - domain.start + 1)) * 100

  const ticks = useMemo(() => {
    if (zoomMonth === 'all') {
      return Array.from({ length: 12 }, (_, i) => {
        const m = i + 1
        return { dayIdx: dayIndexOfYear(isoDay(YEAR, m, 1)), label: MONTHS_AR[m - 1].slice(0, 4) }
      })
    }
    const m = Number(zoomMonth)
    const dim = daysInMonth(YEAR, m)
    const days = Array.from(new Set([1, 5, 10, 15, 20, 25, dim].filter((d) => d <= dim)))
    return days.map((d) => ({ dayIdx: dayIndexOfYear(isoDay(YEAR, m, d)), label: String(d) }))
  }, [zoomMonth])

  const rows = useMemo(() => {
    const byJob = new Map<string, { jobNo: string; name: string; siteId: string; segments: Assignment[] }>()
    for (const a of assignments) {
      let g = byJob.get(a.jobNo)
      if (!g) { g = { jobNo: a.jobNo, name: a.name, siteId: a.siteId, segments: [] }; byJob.set(a.jobNo, g) }
      g.segments.push(a)
    }
    let list = Array.from(byJob.values())
    if (filterSite !== 'all') list = list.filter((r) => r.siteId === filterSite)
    if (filterPattern !== 'all') list = list.filter((r) => r.segments.some((s) => s.patternCode === filterPattern))
    list.sort((a, b) => a.jobNo.localeCompare(b.jobNo))
    return list
  }, [assignments, filterSite, filterPattern])

  const renderedRows = useMemo(() => {
    return rows
      .map((r) => {
        const { placement, laneCount } = layoutLanes(r.segments)
        const visible = placement
          .map((p) => {
            const [segFrom, segTo] = segRange(p.seg)
            const clippedFrom = Math.max(segFrom, domain.start)
            const clippedTo = Math.min(segTo, domain.end)
            if (clippedTo < clippedFrom) return null
            return { ...p, clippedFrom, clippedTo }
          })
          .filter((x): x is NonNullable<typeof x> => x !== null)
        return { ...r, laneCount, visible }
      })
      .filter((r) => r.visible.length > 0)
  }, [rows, domain])

  const legendPatterns = useMemo(() => {
    const present = new Set(assignments.map((a) => a.patternCode))
    return PATTERNS.filter((p) => present.has(p.code) && (filterSite === 'all' || p.siteId === filterSite))
  }, [assignments, filterSite])

  /** Click position on the strip → the date under the pointer, the stand-in for drag-to-split. */
  function splitDateAtPointer(ev: React.MouseEvent<HTMLButtonElement>, seg: Assignment) {
    const host = ev.currentTarget.parentElement
    if (!host) return ''
    const rect = host.getBoundingClientRect()
    if (!rect.width) return ''
    const ratio = (ev.clientX - rect.left) / rect.width
    const span = domain.end - domain.start + 1
    const dayIdx = Math.min(365, Math.max(1, Math.round(domain.start + ratio * span)))
    const iso = isoFromDayIndex(dayIdx)
    return iso > seg.from && (!seg.to || iso <= seg.to) ? iso : ''
  }

  const canSplit = !!selectedSeg && !!splitDate && splitDate > selectedSeg.from && (!selectedSeg.to || splitDate <= selectedSeg.to)

  function doSplit() {
    if (!selectedSeg || !canSplit) return
    const dayBefore = addDays(splitDate, -1)
    const newId = `${selectedSeg.id}-SPLIT-${splitDate}`
    setAssignments((prev) => {
      const idx = prev.findIndex((a) => a.id === selectedSeg.id)
      if (idx < 0) return prev
      const original = prev[idx]
      const firstHalf: Assignment = { ...original, to: dayBefore }
      const secondHalf: Assignment = { ...original, id: newId, from: splitDate, patternCode: splitPattern, reason: `تقسيم مقطع — بتاريخ ${fmtDate(splitDate)}` }
      const next = [...prev]
      next.splice(idx, 1, firstHalf, secondHalf)
      return next
    })
    setSelectedId(newId)
    setSplitDate('')
    setJustSplit(true)
    setTimeout(() => setJustSplit(false), 1500)
  }

  const conflictCols: Col<ConflictPair>[] = [
    { key: 'emp', header: 'الموظف', render: (c) => (<span className="flex items-center gap-1">{c.a.name} <Code className="text-slate-400">{c.a.jobNo}</Code></span>) },
    { key: 'segA', header: 'المقطع الأول', render: (c) => (<span>{patternFor(c.a.patternCode)?.name} <span className="text-slate-400 text-[9px] num">({fmtDate(c.a.from)}–{c.a.to ? fmtDate(c.a.to) : 'مفتوح'})</span></span>) },
    { key: 'segB', header: 'المقطع الثاني', render: (c) => (<span>{patternFor(c.b.patternCode)?.name} <span className="text-slate-400 text-[9px] num">({fmtDate(c.b.from)}–{c.b.to ? fmtDate(c.b.to) : 'مفتوح'})</span></span>) },
    {
      key: 'overlap', header: 'الفترة المتداخلة',
      render: (c) => {
        const from = c.b.from > c.a.from ? c.b.from : c.a.from
        const to = c.a.to && (!c.b.to || c.a.to < c.b.to) ? c.a.to : c.b.to
        return <Badge tone="red" dot>{fmtDate(from)}–{to ? fmtDate(to) : 'مفتوح'}</Badge>
      },
    },
    { key: 'action', header: '', width: '70px', render: (c) => <Button variant="secondary" onClick={(e) => { e.stopPropagation(); openSegment(c.a) }}>فتح</Button> },
  ]

  return (
    <Page
      screen={screen}
      icon={<GanttChartSquare className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="الموقع">
            <ControlSelect value={filterSite} onChange={(e) => { setFilterSite(e.target.value); setFilterPattern('all') }}>
              <option value="all">كل المواقع</option>
              {siteOptions.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </ControlSelect>
          </Control>
          <Control label="النمط">
            <ControlSelect value={filterPattern} onChange={(e) => setFilterPattern(e.target.value)}>
              <option value="all">كل الأنماط</option>
              {patternOptions.map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}
            </ControlSelect>
          </Control>
          <Control label="التكبير الشهري">
            <ControlSelect value={zoomMonth} onChange={(e) => setZoomMonth(e.target.value)}>
              <option value="all">السنة كاملة</option>
              {MONTHS_AR.map((m, i) => <option key={i} value={String(i + 1)}>{m}</option>)}
            </ControlSelect>
          </Control>
        </>
      }
    >
      <div className="shrink-0 grid grid-cols-2 md:grid-cols-4 gap-3">
        <KpiCard label="موظفون معروضون" value={<Num kind="int" value={renderedRows.length} />} tone="blue" icon={<Users className="w-4 h-4" />} context={<span>من أصل <Num kind="int" value={rows.length} /> مطابقين للفلتر</span>} />
        <KpiCard label="مقاطع الإسناد" value={<Num kind="int" value={assignments.length} />} tone="slate" context="عبر كل الموظفين المسندين" />
        <KpiCard label="تعارضات مكتشفة" value={<Num kind="int" value={conflicts.length} tone={conflicts.length ? 'bad' : 'good'} />} tone={conflicts.length ? 'red' : 'emerald'} context="مقاطع متداخلة زمنياً لنفس الموظف" />
        <KpiCard label="المدى الزمني المعروض" value={<span className="text-base">{zoomMonth === 'all' ? <>سنة <span className="num">{YEAR}</span></> : MONTHS_AR[Number(zoomMonth) - 1]}</span>} tone="purple" context={<Code>{YEAR}</Code>} />
      </div>

      {conflicts.length > 0 ? (
        <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title={<span><Num kind="int" value={conflicts.length} bold /> تعارض إسناد مكتشف — يمنع الاعتماد</span>}>
          مقطعان لنفس الموظف يغطيان تاريخاً واحداً في آنٍ معاً — ما لا يجوز حسب <b>PRD-INV-3</b> (المقاطع غير متداخلة لكل عقد).
          افتح المقطع من الجدول أسفل الصفحة أو من الشريط الزمني (لون أحمر) واستخدم «تقسيم المقطع» لتصحيح أحد الطرفين.
        </Callout>
      ) : (
        <Callout tone="emerald" title="لا تعارضات إسناد حالياً">كل مقاطع الإسناد المعروضة أعلاه غير متداخلة زمنياً لكل موظف.</Callout>
      )}

      <Card className="shrink-0" title="خط الزمن — مقاطع الإسناد" icon={<GanttChartSquare className="w-3.5 h-3.5" />} refId="FR-ROS-3c">
        <div className="flex flex-wrap items-center gap-3 mb-2 text-[10px] text-slate-600">
          {legendPatterns.map((p) => (
            <span key={p.code} className="flex items-center gap-1">
              <span className={cn('w-2.5 h-2.5 rounded-sm inline-block', BAR_BG[PATTERN_TONE[p.code]])} />
              {p.name}
            </span>
          ))}
          <span className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-sm inline-block bg-red-500" /> تعارض إسنادات
          </span>
          <span className="text-slate-400 mr-auto">محور الأيام من اليسار إلى اليمين (كانون الثاني يساراً) وعمود الأسماء يميناً — §6.0(3)</span>
        </div>

        <div className="flex items-stretch gap-2 mb-1">
          <div className="w-40 shrink-0" />
          <div className="flex-1 relative h-4" dir="ltr">
            {ticks.map((t, i) => (
              <div key={i} className="absolute top-0 text-[9px] text-slate-400 num -translate-x-1/2 whitespace-nowrap" style={{ left: `${leftPctFor(t.dayIdx)}%` }}>{t.label}</div>
            ))}
          </div>
        </div>

        <div className="space-y-1 max-h-[480px] overflow-y-auto pr-1">
          {renderedRows.map((row) => (
            <div key={row.jobNo} className="flex items-stretch gap-2 border-b border-slate-100 py-1">
              <div className="w-40 shrink-0">
                <div className="text-[11px] font-bold text-slate-800 truncate flex items-center gap-1 justify-end">
                  {row.laneCount > 1 && <AlertTriangle className="w-3 h-3 text-red-500 shrink-0" />}
                  <span className="truncate">{row.name}</span>
                </div>
                <div className="flex items-center gap-1 justify-end mt-0.5">
                  <Badge tone={siteById(row.siteId).tone}>{siteById(row.siteId).name}</Badge>
                  <Code className="text-[9px] text-slate-400">{row.jobNo}</Code>
                </div>
              </div>
              <div className="flex-1 relative" style={{ height: `${row.laneCount * 22 + 4}px` }} dir="ltr">
                <div className="absolute inset-0 bg-slate-50 rounded border border-slate-100" />
                {row.visible.map(({ seg, lane, clippedFrom, clippedTo }) => {
                  const leftPct = leftPctFor(clippedFrom)
                  const widthPct = ((clippedTo - clippedFrom + 1) / (domain.end - domain.start + 1)) * 100
                  const isConflict = conflictIds.has(seg.id)
                  return (
                    <button
                      key={seg.id}
                      title={`${patternFor(seg.patternCode)?.name ?? seg.patternCode} — ${fmtDate(seg.from)} → ${seg.to ? fmtDate(seg.to) : 'مفتوح'}${isConflict ? ' — تعارض' : ''} — اضغط عند نقطة القص لفتح لوحة التقسيم عندها`}
                      onClick={(ev) => openSegment(seg, splitDateAtPointer(ev, seg))}
                      className={cn(
                        'absolute rounded flex items-center justify-center gap-0.5 text-[9px] font-bold text-white px-1 overflow-hidden transition',
                        isConflict ? 'bg-red-500 ring-2 ring-red-600' : BAR_BG[PATTERN_TONE[seg.patternCode] ?? 'slate'],
                        selectedId === seg.id && 'ring-2 ring-offset-1 ring-blue-700',
                      )}
                      style={{ left: `${leftPct}%`, width: `${widthPct}%`, top: `${lane * 22 + 2}px`, height: '18px' }}
                    >
                      <span className="truncate num">{seg.patternCode.replace('PT-', '')}</span>
                      {isConflict && <AlertTriangle className="w-3 h-3 shrink-0" />}
                    </button>
                  )
                })}
              </div>
            </div>
          ))}
          {renderedRows.length === 0 && (
            <EmptyState icon={<GanttChartSquare className="w-5 h-5" />} title="لا إسنادات ضمن هذا الفلتر/التكبير" hint="جرّب توسيع الموقع أو النمط أو الرجوع إلى السنة كاملة." />
          )}
        </div>
        <div className="mt-2 pt-2 border-t border-slate-100">
          <RowCount n={renderedRows.length} label="موظف معروض" />
        </div>
      </Card>

      <Card className="shrink-0" title="جدول التعارضات" icon={<AlertTriangle className="w-3.5 h-3.5" />} refId="PRD-INV-3">
        {conflicts.length === 0 ? (
          <EmptyState icon={<AlertTriangle className="w-5 h-5" />} title="لا تعارضات مكتشفة" hint="كل مقاطع الإسناد الحالية غير متداخلة زمنياً لكل موظف." />
        ) : (
          <DataTable cols={conflictCols} rows={conflicts} rowKey={(c, i) => `${c.a.id}-${c.b.id}-${i}`} onRowClick={(c) => openSegment(c.a)} footer countLabel="تعارض" />
        )}
      </Card>

      <Drawer open={!!selectedSeg} onClose={() => setSelectedId(null)} title={selectedSeg ? `مقطع الإسناد — ${selectedSeg.name}` : ''} icon={<GanttChartSquare className="w-4 h-4" />}>
        {selectedSeg && (
          <>
            <div className="grid grid-cols-2 gap-2">
              <Stat label="الموظف" value={<>{selectedSeg.name} <Code className="text-slate-400">{selectedSeg.jobNo}</Code></>} />
              <Stat label="الموقع" value={<Badge tone={siteById(selectedSeg.siteId).tone}>{siteById(selectedSeg.siteId).name}</Badge>} />
              <Stat label="النمط" value={patternFor(selectedSeg.patternCode)?.name ?? selectedSeg.patternCode} />
              <Stat label="الدورة" value={<Code>{cycleFor(selectedSeg.patternCode)?.code ?? '—'}</Code>} />
              <Stat label="من" value={<Code>{fmtDate(selectedSeg.from)}</Code>} />
              <Stat label="إلى" value={selectedSeg.to ? <Code>{fmtDate(selectedSeg.to)}</Code> : <Badge tone="emerald">مفتوح</Badge>} />
              <Stat className="col-span-2" label="سبب الإسناد" value={selectedSeg.reason} />
              <Stat label="أسنده" value={assignedByFor(selectedSeg.id).name} />
              <Stat label="دوره" value={assignedByFor(selectedSeg.id).role} />
            </div>

            {conflictForSelected && otherOfConflict && (
              <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعارض إسناد مكتشف">
                يتداخل هذا المقطع مع نمط <b>{patternFor(otherOfConflict.patternCode)?.name}</b> ضمن الفترة{' '}
                <span className="font-bold"><span className="num">{overlapFrom ? fmtDate(overlapFrom) : ''}</span>–{overlapTo ? <span className="num">{fmtDate(overlapTo)}</span> : 'مفتوح'}</span>.
                استخدم «تقسيم المقطع» أدناه لقصّ أحد الطرفين عند حدّ التاريخ الصحيح.
              </Callout>
            )}

            <div className="border-t border-slate-200 pt-2 space-y-2">
              <div className="text-xs font-bold flex items-center gap-1.5"><Split className="w-3.5 h-3.5 text-blue-600" /> تقسيم المقطع</div>
              <Field label="تاريخ التقسيم" refId="FR-ROS-3c" hint="يبدأ المقطع الثاني من هذا التاريخ؛ الأول ينتهي في اليوم السابق. الضغط على الشريط عند نقطة معينة يملأ التاريخ من موضع الضغط.">
                <input
                  type="date"
                  className="fld fld-num"
                  min={addDays(selectedSeg.from, 1)}
                  max={selectedSeg.to ?? undefined}
                  value={splitDate}
                  onChange={(e) => setSplitDate(e.target.value)}
                />
              </Field>
              <Field label="نمط المقطع الثاني">
                <Select value={splitPattern} onChange={(e) => setSplitPattern(e.target.value)}>
                  {PATTERNS.filter((p) => p.siteId === selectedSeg.siteId).map((p) => (
                    <option key={p.code} value={p.code}>{p.name}</option>
                  ))}
                </Select>
              </Field>
              <Button variant="primary" icon={<Split className="w-3.5 h-3.5" />} disabled={!canSplit} onClick={doSplit} className="w-full justify-center">
                {justSplit ? 'تمّ التقسيم ✓' : 'تقسيم المقطع'}
              </Button>
            </div>
          </>
        )}
      </Drawer>
    </Page>
  )
}
