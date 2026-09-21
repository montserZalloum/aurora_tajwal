import { useMemo, useState } from 'react'
import { GanttChartSquare, AlertTriangle, Split, XCircle, Users, Info } from 'lucide-react'
import { Page, Control, ControlSelect, EmptyState } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { RowCount } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Num, Code } from '../../ui/Num'
import { Badge, type Tone } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Field, Select, Stat } from '../../ui/Field'
import { Drawer } from '../../ui/Modal'
import type { ScreenDef } from '../../nav/screens'
import { useAssignments, usePutAssignment, useCloseAssignment, usePatterns, type AssignmentRow } from '../../api/rostering'
import { usePersons, type PersonListRow } from '../../api/identity'
import { useSites, type SiteRow } from '../../api/org'
import { useDepartmentNames, usePatternNames } from '../../api/name-resolvers'
import { fmtDate, daysInMonth, isoDay, MONTHS_AR } from '../../lib/format'
import { businessToday, shiftBusinessDate } from '../../lib/business-date'
import { messageOf } from '../../lib/api-errors'
import { cn } from '../../lib/utils'
import { usePage } from '../../api/query-plumbing'

/**
 * `SiteRow.tone` is nullable TEXT on the wire; `Badge`'s `tone` is the closed `Tone` union
 * (`app/src/ui/Badge.tsx`). NARROWED rather than cast: a cast would let an unrecognised tone
 * reach `TONES[tone]`, which returns `undefined` and renders a badge with NO colour classes at
 * all — a silently unstyled element instead of a type error. `app/src/ui/` is DO-NOT-EDIT
 * (PD-6), so the narrowing belongs here.
 */
const BADGE_TONES = new Set<Tone>([
  'slate', 'blue', 'emerald', 'red', 'amber', 'purple', 'orange', 'cyan', 'pink',
])

function badgeTone(value: string | null | undefined): Tone {
  return value !== null && value !== undefined && BADGE_TONES.has(value as Tone) ? (value as Tone) : 'slate'
}


/**
 * R-5 «خط زمن الإسنادات» — wired to `GET/PUT /api/assignments` and
 * `POST /api/assignments/{id}/close` (spec §2.2, §4, §5; gate.md §3.5).
 *
 * The screen is one idea: an employee's month is THE SUM OF HIS SEGMENTS, and a
 * segment is `[valid_from, valid_to)` — open-ended until somebody closes it.
 * `PRD-INV-3` (no two segments of one contract may cover the same day) is an
 * `EXCLUDE USING gist` in the database, translated into `409 AssignmentOverlap`
 * naming the conflicting segment — and it is NEVER pre-checked here. A drag always
 * sends the write; the server decides; the strip is redrawn only from what it read
 * back, never from a local guess.
 *
 * Overlap detection is therefore not a feature of THIS screen: there is no
 * client-side conflict table and no client-side "تعارضات مكتشفة" count, because
 * building one would mean re-implementing the `EXCLUDE` in the browser — the
 * defect this file exists to remove.
 */

const YEAR = Number(businessToday().slice(0, 4))
const yearStart = (y: number) => Date.UTC(y, 0, 1)
const YEAR_DAYS = Math.round((yearStart(YEAR + 1) - yearStart(YEAR)) / 86400000)

const OPEN_LABEL = 'مفتوح'

/** Every bar's accessible name: pattern code, `valid_from`, then `valid_to` or «مفتوح». */
function segmentLabel(seg: AssignmentRow, patternNames: Map<string, string>) {
  const patternName = seg.pattern_name_ar ?? patternNames.get(seg.roster_pattern_id) ?? '—'
  return `${patternName} · ${seg.pattern_code} — ${fmtDate(seg.valid_from)} → ${seg.valid_to ? fmtDate(seg.valid_to) : OPEN_LABEL}`
}

function dayIndexOfYear(iso: string) {
  return Math.round((Date.parse(`${iso}T00:00:00Z`) - yearStart(YEAR)) / 86400000) + 1
}

function addDays(iso: string, delta: number) {
  return shiftBusinessDate(iso, delta)
}

function isoFromDayIndex(dayIdx: number) {
  return shiftBusinessDate(`${YEAR}-01-01`, dayIdx - 1)
}

/** An open segment is clipped at the year's own end for LAYOUT ONLY — never for its name. */
function segRange(seg: AssignmentRow): [number, number] {
  return [dayIndexOfYear(seg.valid_from), seg.valid_to ? dayIndexOfYear(seg.valid_to) : YEAR_DAYS]
}

type ContractGroup = { contractId: string; personId: string; departmentId: string | null; segments: AssignmentRow[] }

/** Greedy interval-lane packing — any two time-overlapping segments land in different lanes. */
function layoutLanes(segs: AssignmentRow[]) {
  const OPEN = '9999-12-31'
  const sorted = [...segs].sort((a, b) => a.valid_from.localeCompare(b.valid_from))
  const laneEnd: string[] = []
  const placement: { seg: AssignmentRow; lane: number }[] = []
  for (const seg of sorted) {
    let lane = laneEnd.findIndex((end) => seg.valid_from > end)
    if (lane === -1) { lane = laneEnd.length; laneEnd.push(seg.valid_to ?? OPEN) } else { laneEnd[lane] = seg.valid_to ?? OPEN }
    placement.push({ seg, lane })
  }
  return { placement, laneCount: Math.max(1, laneEnd.length) }
}

const BAR_TONES = ['bg-blue-500', 'bg-emerald-500', 'bg-amber-500', 'bg-purple-500', 'bg-orange-500', 'bg-cyan-500', 'bg-pink-500', 'bg-slate-500']
function barToneFor(code: string) {
  let h = 0
  for (let i = 0; i < code.length; i++) h = (h * 31 + code.charCodeAt(i)) >>> 0
  return BAR_TONES[h % BAR_TONES.length]
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const { page, limit, setPage, resetPage } = usePage()
  const [filterPattern, setFilterPattern] = useState('all')
  const [zoomMonth, setZoomMonth] = useState('all')
  const assignmentsQuery = useAssignments({
    pattern: filterPattern === 'all' ? undefined : filterPattern,
    period: zoomMonth === 'all' ? undefined : `${YEAR}-${String(Number(zoomMonth)).padStart(2, '0')}`,
    page,
    limit,
  })
  const personsQuery = usePersons()
  const sitesQuery = useSites()

  const serverRows = assignmentsQuery.data?.rows ?? []
  const rows = useMemo(
    () => filterPattern === 'all' ? serverRows : serverRows.filter((row) => row.pattern_code === filterPattern),
    [filterPattern, serverRows],
  )
  const totalRowCount = filterPattern === 'all' ? assignmentsQuery.data?.total_row_count ?? 0 : rows.length
  const patternIds = useMemo(() => Array.from(new Set(rows.map((row) => row.roster_pattern_id))), [rows])
  const patternNames = usePatternNames(patternIds)
  const departmentIds = useMemo(
    () => Array.from(new Set(rows.flatMap((row) => row.department_id ? [row.department_id] : []))),
    [rows],
  )
  const departmentNames = useDepartmentNames(departmentIds)

  const personById = useMemo(() => {
    const m = new Map<string, PersonListRow>()
    for (const p of personsQuery.data?.rows ?? []) m.set(p.id, p)
    return m
  }, [personsQuery.data])

  const siteById = useMemo(() => {
    const m = new Map<string, SiteRow>()
    for (const s of sitesQuery.data?.rows ?? []) m.set(s.id, s)
    return m
  }, [sitesQuery.data])

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [splitDate, setSplitDate] = useState('')
  const [splitPatternId, setSplitPatternId] = useState('')
  const [closeDate, setCloseDate] = useState('')

  const putMutation = usePutAssignment()
  const closeMutation = useCloseAssignment()

  const contracts = useMemo<ContractGroup[]>(() => {
    const byContract = new Map<string, ContractGroup>()
    for (const row of rows) {
      let g = byContract.get(row.employment_contract_id)
      if (!g) {
        g = { contractId: row.employment_contract_id, personId: row.person_id, departmentId: row.department_id, segments: [] }
        byContract.set(row.employment_contract_id, g)
      }
      g.segments.push(row)
    }
    // Keep the server's assignment order; grouping is display-only and must not
    // invent a different set/order from the paged response.
    return Array.from(byContract.values())
  }, [rows])

  const distinctPersonCount = assignmentsQuery.data?.totals.distinct_person_count ?? 0

  const patternOptions = useMemo(() => Array.from(new Set(rows.map((r) => r.pattern_code))).sort(), [rows])
  const patternNameByCode = useMemo(() => {
    const map = new Map<string, string>()
    for (const row of rows) {
      const name = row.pattern_name_ar ?? patternNames.byId.get(row.roster_pattern_id)
      if (name) map.set(row.pattern_code, name)
    }
    return map
  }, [rows, patternNames.byId])

  const filteredContracts = contracts

  const domain = useMemo(() => {
    if (zoomMonth === 'all') return { start: 1, end: YEAR_DAYS }
    const m = Number(zoomMonth)
    return { start: dayIndexOfYear(isoDay(YEAR, m, 1)), end: dayIndexOfYear(isoDay(YEAR, m, daysInMonth(YEAR, m))) }
  }, [zoomMonth])
  const leftPctFor = (dayIdx: number) => ((dayIdx - domain.start) / (domain.end - domain.start + 1)) * 100

  const ticks = useMemo(() => {
    if (zoomMonth === 'all') {
      return Array.from({ length: 12 }, (_, i) => {
        const m = i + 1
        return { dayIdx: dayIndexOfYear(isoDay(YEAR, m, 1)), label: MONTHS_AR[m - 1]!.slice(0, 4) }
      })
    }
    const m = Number(zoomMonth)
    const dim = daysInMonth(YEAR, m)
    const days = Array.from(new Set([1, 5, 10, 15, 20, 25, dim].filter((d) => d <= dim)))
    return days.map((d) => ({ dayIdx: dayIndexOfYear(isoDay(YEAR, m, d)), label: String(d) }))
  }, [zoomMonth])

  const renderedRows = useMemo(() => {
    return filteredContracts
      .map((group) => {
        const { placement, laneCount } = layoutLanes(group.segments)
        const visible = placement
          .map((p) => {
            const [segFrom, segTo] = segRange(p.seg)
            const clippedFrom = Math.max(segFrom, domain.start)
            const clippedTo = Math.min(segTo, domain.end)
            if (clippedTo < clippedFrom) return null
            return { ...p, clippedFrom, clippedTo }
          })
          .filter((x): x is NonNullable<typeof x> => x !== null)
        return { ...group, laneCount, visible }
      })
      .filter((r) => r.visible.length > 0)
  }, [filteredContracts, domain])

  const selectedSeg = selectedId ? rows.find((a) => a.id === selectedId) ?? null : null

  function openSegment(seg: AssignmentRow) {
    setSelectedId(seg.id)
    setSplitDate('')
    setSplitPatternId('')
    setCloseDate('')
    putMutation.reset()
    closeMutation.reset()
  }

  /** Click position on the strip → the date under the pointer. jsdom has no layout, so this
   *  degrades to an empty pre-fill there — the real drag belongs to the manual walk. */
  function splitDateAtPointer(ev: React.MouseEvent<HTMLButtonElement>): string {
    const host = ev.currentTarget.parentElement
    if (!host) return ''
    const rect = host.getBoundingClientRect()
    if (!rect.width) return ''
    const ratio = (ev.clientX - rect.left) / rect.width
    const span = domain.end - domain.start + 1
    const dayIdx = Math.min(YEAR_DAYS, Math.max(1, Math.round(domain.start + ratio * span)))
    return isoFromDayIndex(dayIdx)
  }

  // `period` for the split panel's pattern picker: `GET /patterns` filters exactly on
  // `rp.period_start`, so the yearly plan this contract sits on is only reachable through
  // January of the standing segment's own year — there is no "patterns live on date X" shape
  // to ask for instead.
  const splitPeriod = selectedSeg ? `${selectedSeg.valid_from.slice(0, 4)}-01` : ''
  const splitPatternsQuery = usePatterns({
    period: splitPeriod,
    department: selectedSeg?.department_id ?? undefined,
    page: 1,
    limit: 500,
  })
  const splitPatternsTruncated = (splitPatternsQuery.data?.total_row_count ?? 0) > (splitPatternsQuery.data?.rows.length ?? 0)

  // The second half of a split defaults to the segment's OWN pattern — a drag that only
  // moves the boundary, without necessarily choosing a new pattern too. The operator may
  // still pick a different one; `splitPatternId` then carries that explicit choice.
  const ownPatternId = selectedSeg
    ? splitPatternsQuery.data?.rows.find((p) => p.code === selectedSeg.pattern_code)?.id ?? ''
    : ''
  const effectiveSplitPatternId = splitPatternId || ownPatternId

  function doSplit() {
    if (!selectedSeg || !splitDate || !effectiveSplitPatternId) return
    putMutation.mutate({
      employment_contract_id: selectedSeg.employment_contract_id,
      department_id: selectedSeg.department_id,
      roster_pattern_id: effectiveSplitPatternId,
      valid_from: splitDate,
      valid_to: null,
      reason: null,
    })
  }

  function doClose() {
    if (!selectedSeg || !closeDate) return
    closeMutation.mutate({ id: selectedSeg.id, body: { valid_to: closeDate, reason: null } })
  }

  const selectedPerson = selectedSeg ? personById.get(selectedSeg.person_id) : undefined
  const selectedSite = selectedPerson?.sites[0] ? siteById.get(selectedPerson.sites[0]) : undefined

  return (
    <Page
      screen={screen}
      icon={<GanttChartSquare className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="النمط">
            <ControlSelect value={filterPattern} onChange={(e) => { resetPage(); setFilterPattern(e.target.value) }}>
              <option value="all">كل الأنماط</option>
              {patternOptions.map((code) => <option key={code} value={code}>{patternNameByCode.get(code) ?? '—'} — {code}</option>)}
            </ControlSelect>
          </Control>
          <Control label="التكبير الشهري">
            <ControlSelect value={zoomMonth} onChange={(e) => { resetPage(); setZoomMonth(e.target.value) }}>
              <option value="all">السنة كاملة</option>
              {MONTHS_AR.map((m, i) => <option key={i} value={String(i + 1)}>{m}</option>)}
            </ControlSelect>
          </Control>
        </>
      }
    >
      {assignmentsQuery.isError && (
        <Callout className="shrink-0" tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="تعذّر تحميل خط الزمن — لا تُعرض أي بيانات بديلة">
          {messageOf(assignmentsQuery.error)}
        </Callout>
      )}

      <div className="shrink-0 grid grid-cols-2 md:grid-cols-4 gap-3">
        <KpiCard label="مقاطع الإسناد" value={<Num kind="int" value={totalRowCount} />} tone="slate" context="عدَّه الخادم على كامل المجموعة — INV-9" />
        <KpiCard label="موظفون معروضون" value={<Num kind="int" value={distinctPersonCount} />} tone="blue" icon={<Users className="w-4 h-4" />} context="عدد الموظفين الذين لهم مقطع إسناد" />
        <KpiCard label="المدى الزمني المعروض" value={<span className="text-base">{zoomMonth === 'all' ? <>سنة <span className="num">{YEAR}</span></> : MONTHS_AR[Number(zoomMonth) - 1]}</span>} tone="amber" />
      </div>

      <Callout className="shrink-0" tone="slate" icon={<Info className="w-3.5 h-3.5" />} title="التعارض يُحسم عند الخادم فقط">
        عدم تداخل مقطعين لنفس العقد (<b>PRD-INV-3</b>) مضمون بقيد <Code>EXCLUDE</Code> في قاعدة البيانات؛ لا تُفحص هذه الشاشة أي تعارض محلياً. كل سحب يُرسَل كطلب حقيقي، ورفض الخادم (٤٠٩) يُعرض هنا كما وصل، دون أي حركة في الشريط.
      </Callout>

      <Card
        className="shrink-0" title="خط الزمن — مقاطع الإسناد" icon={<GanttChartSquare className="w-3.5 h-3.5" />} refId="FR-ROS-3c"
        footer={assignmentsQuery.data && (
          <div className="flex items-center justify-between gap-3">
            <RowCount n={totalRowCount} label="مقطع" />
            <Pager page={page} limit={limit} totalRowCount={totalRowCount} onPage={setPage} />
          </div>
        )}
      >
        <div className="flex flex-wrap items-center gap-3 mb-2 text-[10px] text-slate-600">
          {patternOptions.map((code) => (
            <span key={code} className="flex items-center gap-1">
              <span className={cn('w-2.5 h-2.5 rounded-sm inline-block', barToneFor(code))} />
              {patternNameByCode.get(code) ?? '—'} <Code>{code}</Code>
            </span>
          ))}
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
          {renderedRows.map((group) => {
            const person = personById.get(group.personId)
            const site = person?.sites[0] ? siteById.get(person.sites[0]) : undefined
            return (
              <div key={group.contractId} className="flex items-stretch gap-2 border-b border-slate-100 py-1">
                <div className="w-40 shrink-0">
                  <div className="text-[11px] font-bold text-slate-800 truncate text-right">
                    {person?.name_ar ?? '—'}
                  </div>
                  <div className="flex items-center gap-1 justify-end mt-0.5">
                    {site && <Badge tone={badgeTone(site.tone)}>{site.name_ar}</Badge>}
                    <Code className="text-[9px] text-slate-400">{person?.master_job_number ?? ''}</Code>
                  </div>
                </div>
                <div className="flex-1 relative" style={{ height: `${group.laneCount * 22 + 4}px` }} dir="ltr">
                  <div className="absolute inset-0 bg-slate-50 rounded border border-slate-100" />
                  {group.visible.map(({ seg, lane, clippedFrom, clippedTo }) => {
                    const leftPct = leftPctFor(clippedFrom)
                    const widthPct = ((clippedTo - clippedFrom + 1) / (domain.end - domain.start + 1)) * 100
                    const label = segmentLabel(seg, patternNames.byId)
                    return (
                      <button
                        key={seg.id}
                        type="button"
                        aria-label={label}
                        title={label}
                        onClick={(ev) => {
                          openSegment(seg)
                          const pointed = splitDateAtPointer(ev)
                          if (pointed) setSplitDate(pointed)
                        }}
                        className={cn(
                          'absolute rounded flex items-center justify-center text-[9px] font-bold text-white px-1 overflow-hidden transition',
                          barToneFor(seg.pattern_code),
                          selectedId === seg.id && 'ring-2 ring-offset-1 ring-blue-700',
                        )}
                        style={{ left: `${leftPct}%`, width: `${widthPct}%`, top: `${lane * 22 + 2}px`, height: '18px' }}
                      >
                        <span className="truncate">{seg.pattern_name_ar ?? patternNames.byId.get(seg.roster_pattern_id) ?? '—'} <Code>{seg.pattern_code}</Code></span>
                      </button>
                    )
                  })}
                </div>
              </div>
            )
          })}
          {renderedRows.length === 0 && !assignmentsQuery.isError && (
            <EmptyState
              icon={<GanttChartSquare className="w-5 h-5" />}
              title={assignmentsQuery.isPending ? 'جارٍ التحميل…' : 'لا إسنادات ضمن هذا الفلتر/التكبير'}
              hint={assignmentsQuery.isPending ? undefined : 'جرّب توسيع النمط أو الرجوع إلى السنة كاملة.'}
            />
          )}
        </div>
      </Card>

      <Drawer open={!!selectedSeg} onClose={() => setSelectedId(null)} title={selectedSeg ? `مقطع الإسناد — ${selectedPerson?.name_ar ?? ''}` : ''} icon={<GanttChartSquare className="w-4 h-4" />}>
        {selectedSeg && (
          <>
            <div className="grid grid-cols-2 gap-2">
              <Stat label="الموظف" value={<>{selectedPerson?.name_ar ?? '—'} {selectedPerson?.master_job_number && <Code className="text-slate-400">{selectedPerson.master_job_number}</Code>}</>} />
              <Stat label="الموقع" value={selectedSite ? <Badge tone={badgeTone(selectedSite.tone)}>{selectedSite.name_ar}</Badge> : '—'} />
              <Stat label="النمط" value={<span className="font-bold">{selectedSeg.pattern_name_ar ?? patternNames.byId.get(selectedSeg.roster_pattern_id) ?? '—'} <Code>{selectedSeg.pattern_code}</Code></span>} />
              <Stat label="القسم" value={selectedSeg.department_id ? departmentNames.byId.get(selectedSeg.department_id) ?? '—' : '—'} />
              <Stat label="من" value={<Code>{fmtDate(selectedSeg.valid_from)}</Code>} />
              <Stat label="إلى" value={selectedSeg.valid_to ? <Code>{fmtDate(selectedSeg.valid_to)}</Code> : <Badge tone="emerald">مفتوح</Badge>} />
              <Stat className="col-span-2" label="سبب الإسناد" value={selectedSeg.reason ?? '—'} />
            </div>

            <div className="border-t border-slate-200 pt-2 space-y-2">
              <div className="text-xs font-bold flex items-center gap-1.5"><Split className="w-3.5 h-3.5 text-blue-600" /> تقسيم المقطع</div>
              <Field label="تاريخ التقسيم" refId="FR-ROS-3c" hint="يبدأ المقطع الثاني من هذا التاريخ؛ الأول ينتهي في اليوم السابق. الضغط على الشريط عند نقطة معينة يملأ التاريخ من موضع الضغط.">
                <input
                  type="date"
                  className="fld fld-num"
                  min={addDays(selectedSeg.valid_from, 1)}
                  max={selectedSeg.valid_to ?? undefined}
                  value={splitDate}
                  onChange={(e) => setSplitDate(e.target.value)}
                />
              </Field>
              <Field label="نمط المقطع الثاني">
                <Select value={effectiveSplitPatternId} onChange={(e) => setSplitPatternId(e.target.value)}>
                  <option value="">— اختر نمطاً —</option>
                  {(splitPatternsQuery.data?.rows ?? []).map((p) => (
                    <option key={p.id} value={p.id}>{p.name_ar} — {p.code}</option>
                  ))}
                </Select>
                {splitPatternsTruncated && <p className="text-[10px] text-amber-700 mt-1">القائمة مقتطعة — ضيّق البحث</p>}
              </Field>
              <Button variant="primary" icon={<Split className="w-3.5 h-3.5" />} disabled={!splitDate || !effectiveSplitPatternId || putMutation.isPending} onClick={doSplit} className="w-full justify-center">
                تقسيم المقطع
              </Button>
              {putMutation.isError && (
                <div className="text-[11px] text-red-600 bg-red-50 border border-red-200 rounded px-2 py-1.5 flex items-start gap-1.5">
                  <XCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{messageOf(putMutation.error)}</span>
                </div>
              )}
            </div>

            <div className="border-t border-slate-200 pt-2 space-y-2">
              <div className="text-xs font-bold flex items-center gap-1.5"><XCircle className="w-3.5 h-3.5 text-red-600" /> إغلاق المقطع</div>
              <Field label="تاريخ الإغلاق" refId="INV-10" hint="حصري — آخر يوم مغطّى هو اليوم السابق لهذا التاريخ.">
                <input
                  type="date"
                  className="fld fld-num"
                  min={addDays(selectedSeg.valid_from, 1)}
                  value={closeDate}
                  onChange={(e) => setCloseDate(e.target.value)}
                />
              </Field>
              <Button variant="danger" icon={<XCircle className="w-3.5 h-3.5" />} disabled={!closeDate || closeMutation.isPending} onClick={doClose} className="w-full justify-center">
                إغلاق المقطع
              </Button>
              {closeMutation.isError && (
                <div className="text-[11px] text-red-600 bg-red-50 border border-red-200 rounded px-2 py-1.5 flex items-start gap-1.5">
                  <XCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{messageOf(closeMutation.error)}</span>
                </div>
              )}
            </div>
          </>
        )}
      </Drawer>
    </Page>
  )
}
