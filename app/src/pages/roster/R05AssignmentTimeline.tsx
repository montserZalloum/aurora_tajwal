import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { TESTIDS } from '../../testids'
import { GanttChartSquare, AlertTriangle, Split, XCircle, Users, Info, Search, Plus, CheckCircle2, X, Sigma } from 'lucide-react'
import { Page, Control, ControlSelect, EmptyState } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { RowCount } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Num, Code } from '../../ui/Num'
import { Badge, type Tone } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Field, Select, Stat } from '../../ui/Field'
import { Drawer } from '../../ui/Modal'
import { LoadingOverlay, LoadingSpinner } from '../../ui/Loading'
import { patternFitsDepartment } from '@tajwal/contracts'
import { SCREEN_BY_ID, type ScreenDef } from '../../nav/screens'
import { useAssignments, usePutAssignment, useCloseAssignment, usePatterns, type AssignmentRow } from '../../api/rostering'
import { useContracts, usePerson, type EmploymentContractRow } from '../../api/identity'
import { useMe } from '../../api/auth'
import { PersonPicker, type PersonRef } from '../../ui/PersonPicker'
import { useFlash } from '../../lib/use-flash'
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

/**
 * The patterns a segment of `contract` covering `[onDate, until)` may be filed against —
 * shared by «إسناد جديد» and the split panel. `until` is the segment's exclusive end, `null`
 * for an open one.
 *
 * `GET /patterns?period=&period_to=` lists every pattern whose range OVERLAPS those months,
 * so the window asked is the SEGMENT's: from `onDate`'s month — January would hide a slice
 * generated from 23 September — to its last day's month, or `open` (G-09: a contract from
 * 2021 must still be offered the 2026 pattern it will run on). Scoped to the contract's site (BR-14: a pattern's identity includes its site). The
 * department is NOT sent: the server matches it exactly, which would hide the site-wide
 * patterns (`scope_department_id` NULL — every cycle R-2 creates, Q-28). Eligibility is a
 * site-wide pattern or one of the contract's own department, and a personal pattern only
 * for its own person (migration 0200's guard, case B4). Empty until the contract is known.
 */
function useEligiblePatterns(
  onDate: string,
  until: string | null,
  contract: EmploymentContractRow | undefined,
  personId: string | undefined,
) {
  const period = onDate ? onDate.slice(0, 7) : ''
  const lastMonth = until ? addDays(until, -1).slice(0, 7) : 'open'
  const query = usePatterns({
    period,
    period_to: lastMonth === 'open' || lastMonth > period ? lastMonth : undefined,
    site: contract?.site_id,
    page: 1,
    limit: 500,
  })
  const rows = query.data?.rows
  const patterns = useMemo(() => !contract ? [] : (rows ?? []).filter((p) =>
    patternFitsDepartment(p, contract.department_id)
    && (p.person_id === null || p.person_id === personId)), [rows, contract, personId])
  return { patterns, truncated: (query.data?.total_row_count ?? 0) > (rows?.length ?? 0) }
}

/**
 * «إسناد جديد» — a worker's FIRST segment (Q-29). The same `PUT /assignments` the split
 * sends: with no segment covering `valid_from` the server answers `outcome: 'opened'`; with
 * one, it splits it — the server decides, never this form. The department is the contract's
 * own (migration 0200's guard compares `IS DISTINCT FROM`, empty for empty), and the
 * contract list is the one live on the start date (`GET /persons/{id}/contracts?as_of=`).
 *
 * Until the operator types a date, the start date is the START OF THE CONTRACT live today
 * (the primary one, else the first) — a first segment normally opens with the contract, and
 * today would leave the worker unrostered from his hire date to now (G-09).
 */
function NewAssignmentForm({ initialPerson, initialContractId, onDone }: {
  initialPerson?: PersonRef | null
  initialContractId?: string
  onDone: (outcome: 'opened' | 'split') => void
}) {
  const [person, setPerson] = useState<PersonRef | null>(initialPerson ?? null)
  const [typedFrom, setTypedFrom] = useState<string | null>(null)
  const [contractId, setContractId] = useState(initialContractId ?? '')
  const [patternId, setPatternId] = useState('')
  const putMutation = usePutAssignment()

  const today = businessToday()
  const liveTodayQuery = useContracts(person?.id, today)
  const liveToday = liveTodayQuery.data?.rows ?? []
  // A contract already chosen (E-3's per-row shortcut, or the select) anchors the start date.
  const contractStart = (liveToday.find((c) => c.id === contractId)
    ?? liveToday.find((c) => c.is_primary) ?? liveToday[0])?.effective_from
  const validFrom = typedFrom ?? contractStart ?? today

  const contractsQuery = useContracts(person?.id, validFrom)
  const contracts = useMemo(() => contractsQuery.data?.rows ?? [], [contractsQuery.data])
  const contract = contracts.find((c) => c.id === contractId)
    ?? contracts.find((c) => c.is_primary)
    ?? contracts[0]

  const { patterns, truncated: patternsTruncated } =
    useEligiblePatterns(validFrom, contract?.effective_to ?? null, contract, person?.id)
  const effectivePatternId = patterns.some((p) => p.id === patternId) ? patternId : ''

  function submit() {
    if (putMutation.isPending || !contract || !effectivePatternId || !validFrom) return
    putMutation.mutate(
      {
        employment_contract_id: contract.id,
        department_id: contract.department_id,
        roster_pattern_id: effectivePatternId,
        valid_from: validFrom,
        valid_to: null,
        reason: null,
      },
      { onSuccess: (result) => onDone(result.outcome) },
    )
  }

  return (
    <>
      <LoadingOverlay
        open={putMutation.isPending}
        label="جارٍ إنشاء الإسناد…"
        data-testid={`${TESTIDS.r5.assignmentDialog}-loading`}
      />
      <Field label="الموظف">
        <PersonPicker data-testid={TESTIDS.r5.person} inputTestId={TESTIDS.r5.personInput} optionTestId={TESTIDS.r5.personOption} value={person?.id ?? null} selected={person} onChange={(next) => { setPerson(next); setContractId(''); putMutation.reset() }} />
      </Field>
      <Field label="تاريخ البدء" refId="FR-ROS-3c" hint="يبدأ من تاريخ بدء العقد ما لم تغيّره. المقطع مفتوح النهاية؛ الإغلاق إجراء منفصل. إن كان للعقد مقطع يغطي هذا التاريخ فسيُقسَم عنده.">
        <input data-testid={TESTIDS.r5.createValidFrom} type="date" className="fld fld-num" value={validFrom} onChange={(e) => { setTypedFrom(e.target.value); setContractId('') }} />
      </Field>
      <Field label="العقد" hint={person && contractsQuery.isLoading ? 'جارٍ جلب عقود الشخص…' : 'قسم المقطع هو قسم العقد نفسه.'}>
        <Select data-testid={TESTIDS.r5.newContract} value={contract?.id ?? ''} onChange={(e) => setContractId(e.target.value)} disabled={!person}>
          {contracts.length === 0 && <option value="">{person ? '— لا عقد سارٍ في هذا التاريخ —' : '— اختر موظفاً أولاً —'}</option>}
          {contracts.map((c) => (
            <option key={c.id} value={c.id}>
              {[c.job_title_ar, c.site_name_ar, c.department_name_ar].filter(Boolean).join(' · ') || 'عقد العمل'} · {fmtDate(c.effective_from)}
            </option>
          ))}
        </Select>
        {contractsQuery.isError && <p className="text-[10px] text-red-600 mt-1">{messageOf(contractsQuery.error)}</p>}
      </Field>
      <Field label="النمط">
        <Select data-testid={TESTIDS.r5.newPattern} value={effectivePatternId} onChange={(e) => setPatternId(e.target.value)} disabled={!contract}>
          <option value="">— اختر نمطاً —</option>
          {patterns.map((p) => <option key={p.id} value={p.id}>{p.name_ar} — {p.code}</option>)}
        </Select>
        {patternsTruncated && <p className="text-[10px] text-amber-700 mt-1">القائمة مقتطعة — ضيّق البحث</p>}
      </Field>
      <Button data-testid={TESTIDS.r5.save} variant="primary" icon={putMutation.isPending ? <LoadingSpinner className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />} disabled={!contract || !effectivePatternId || !validFrom || putMutation.isPending} onClick={submit} className="w-full justify-center">
        {putMutation.isPending ? 'جارٍ إنشاء الإسناد…' : 'إنشاء الإسناد'}
      </Button>
      {putMutation.isError && (
        <div data-testid={TESTIDS.r5.error} className="text-[11px] text-red-600 bg-red-50 border border-red-200 rounded px-2 py-1.5 flex items-start gap-1.5">
          <XCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>{messageOf(putMutation.error)}</span>
        </div>
      )}
    </>
  )
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const { page, limit, setPage, resetPage } = usePage()
  const [filterPattern, setFilterPattern] = useState('all')
  // `?person=` (and a row's `&contract=`) arrive from E-3's shortcuts: the timeline opens
  // on that employee — or that one contract — and «إسناد جديد» opens with both already
  // picked. The chip clears them.
  const [searchParams, setSearchParams] = useSearchParams()
  const personFilter = searchParams.get('person') ?? undefined
  const contractFilter = searchParams.get('contract') ?? undefined
  const personFilterQuery = usePerson(personFilter)
  const heldContracts = useContracts(contractFilter ? personFilter : undefined, businessToday())
  const heldContract = heldContracts.data?.rows.find((c) => c.id === contractFilter)
  const personFilterRef = personFilterQuery.data
    ? { id: personFilterQuery.data.id, name_ar: personFilterQuery.data.name_ar, master_job_number: personFilterQuery.data.master_job_number }
    : null
  // One write, page included: `resetPage()` rewrites the URL from its own copy of the
  // params and would put `?person=` straight back.
  function clearPersonFilter() {
    const next = new URLSearchParams(searchParams)
    next.delete('person')
    next.delete('contract')
    next.delete('page')
    setSearchParams(next, { replace: true })
  }
  const [zoomMonth, setZoomMonth] = useState('all')

  // Every filter is the SERVER's (`pattern_code`, `period`, `q`), so the pager counts the
  // filtered set — a filter applied to one page only left the other pages empty. The
  // search is debounced so one word is one read, not one per keystroke.
  const [employeeSearch, setEmployeeSearch] = useState('')
  const [serverSearch, setServerSearch] = useState('')
  const committedSearch = useRef('')
  useEffect(() => {
    const next = employeeSearch.trim()
    const timer = window.setTimeout(() => {
      if (committedSearch.current === next) return
      committedSearch.current = next
      setServerSearch(next)
      resetPage()
    }, 300)
    return () => window.clearTimeout(timer)
  }, [employeeSearch, resetPage])

  const assignmentsQuery = useAssignments({
    pattern_code: filterPattern === 'all' ? undefined : filterPattern,
    period: zoomMonth === 'all' ? undefined : `${YEAR}-${String(Number(zoomMonth)).padStart(2, '0')}`,
    q: serverSearch || undefined,
    person: personFilter,
    contract: contractFilter,
    page,
    limit,
  })
  // The employee and the site come on each row (`GET /assignments` joins them); the site
  // list is read only for the badge's tone.
  const sitesQuery = useSites()

  const rows = useMemo(() => assignmentsQuery.data?.rows ?? [], [assignmentsQuery.data])
  const totalRowCount = assignmentsQuery.data?.total_row_count ?? 0
  const patternIds = useMemo(() => Array.from(new Set(rows.map((row) => row.roster_pattern_id))), [rows])
  const patternNames = usePatternNames(patternIds)
  const departmentIds = useMemo(
    () => Array.from(new Set(rows.flatMap((row) => row.department_id ? [row.department_id] : []))),
    [rows],
  )
  const departmentNames = useDepartmentNames(departmentIds)

  const siteById = useMemo(() => {
    const m = new Map<string, SiteRow>()
    for (const s of sitesQuery.data?.rows ?? []) m.set(s.id, s)
    return m
  }, [sitesQuery.data])

  // `rostering.assignment.write` is narrower than the route's `.read` (department heads, HR,
  // auditors read R-5 and cannot write) — a «إسناد جديد» that always 403s is not a button.
  // The server still enforces it; this only hides the entry point.
  const meQuery = useMe()
  const canWrite = meQuery.data?.permissions.includes('rostering.assignment.write') ?? false
  const canReadMatloub = meQuery.data?.permissions.includes(SCREEN_BY_ID['R-7']!.permission) ?? false
  const [creating, setCreating] = useState(false)
  const { message: created, flash } = useFlash()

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

  // The filter's options are every code in the set WITHOUT the pattern filter (the server's
  // `pattern_options`), so choosing one does not collapse the list to that one.
  const serverPatternOptions = assignmentsQuery.data?.totals.pattern_options
  const patternOptions = useMemo(() => {
    const codes = (serverPatternOptions ?? []).map((o) => o.code)
    return filterPattern === 'all' || codes.includes(filterPattern) ? codes : [...codes, filterPattern].sort()
  }, [serverPatternOptions, filterPattern])
  const patternNameByCode = useMemo(() => {
    const map = new Map<string, string>()
    for (const option of serverPatternOptions ?? []) if (option.name_ar) map.set(option.code, option.name_ar)
    for (const row of rows) {
      const name = row.pattern_name_ar ?? patternNames.byId.get(row.roster_pattern_id)
      if (name && !map.has(row.pattern_code)) map.set(row.pattern_code, name)
    }
    return map
  }, [serverPatternOptions, rows, patternNames.byId])
  const legendCodes = useMemo(() => Array.from(new Set(rows.map((r) => r.pattern_code))).sort(), [rows])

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
        return { dayIdx: dayIndexOfYear(isoDay(YEAR, m, 1)), num: String(m), label: MONTHS_AR[m - 1]!.slice(0, 4) }
      })
    }
    const m = Number(zoomMonth)
    const dim = daysInMonth(YEAR, m)
    const days = Array.from(new Set([1, 5, 10, 15, 20, 25, dim].filter((d) => d <= dim)))
    return days.map((d) => ({ dayIdx: dayIndexOfYear(isoDay(YEAR, m, d)), num: undefined, label: String(d) }))
  }, [zoomMonth])

  // R-7 «عرض المطلوب» for the employee, contract and month in view — the question after
  // an assignment changes is what it did to المطلوب.
  const navigate = useNavigate()
  const openMatloub = (link: { person?: string; contract?: string; period?: string }) => {
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries(link)) if (value) params.set(key, value)
    const query = params.toString()
    navigate(`${SCREEN_BY_ID['R-7']!.path}${query ? `?${query}` : ''}`)
  }
  const zoomPeriod = zoomMonth === 'all' ? undefined : `${YEAR}-${String(Number(zoomMonth)).padStart(2, '0')}`
  // A segment's month: the zoomed month when the segment runs through it, else its first month.
  const segmentPeriod = (seg: AssignmentRow) => {
    if (zoomPeriod && seg.valid_from.slice(0, 7) <= zoomPeriod && (!seg.valid_to || addDays(seg.valid_to, -1).slice(0, 7) >= zoomPeriod)) return zoomPeriod
    return seg.valid_from.slice(0, 7)
  }

  const renderedRows = useMemo(() => {
    return contracts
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
  }, [contracts, domain])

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

  // The second half opens on the split date, so that is the date its pattern must be live
  // on; until one is chosen, the standing segment's own start. The contract (for its site)
  // is the segment's own, as live on that date.
  const splitOnDate = splitDate || selectedSeg?.valid_from || ''
  const splitContractsQuery = useContracts(selectedSeg?.person_id, splitOnDate)
  const splitContract = splitContractsQuery.data?.rows.find((c) => c.id === selectedSeg?.employment_contract_id)
  // The second half runs to the segment's own end, or the contract's if that comes first.
  const splitUntil = [selectedSeg?.valid_to ?? null, splitContract?.effective_to ?? null]
    .filter((end): end is string => end !== null)
    .sort()[0] ?? null
  const { patterns: splitPatterns, truncated: splitPatternsTruncated } =
    useEligiblePatterns(splitOnDate, splitUntil, splitContract, selectedSeg?.person_id)

  // The second half of a split defaults to the segment's OWN pattern — a drag that only
  // moves the boundary, without necessarily choosing a new pattern too. A monthly slice is a
  // new row every month under the same code, so «own» is the row itself if it is live on the
  // split date, else the row carrying its code that is. The operator may still pick a
  // different one; `splitPatternId` then carries that explicit choice while it stays eligible.
  const ownPatternId = selectedSeg
    ? (splitPatterns.find((p) => p.id === selectedSeg.roster_pattern_id)
      ?? splitPatterns.find((p) => p.code === selectedSeg.pattern_code))?.id ?? ''
    : ''
  const effectiveSplitPatternId =
    (splitPatterns.some((p) => p.id === splitPatternId) ? splitPatternId : '') || ownPatternId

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

  const selectedTone = selectedSeg?.site_id ? siteById.get(selectedSeg.site_id)?.tone : undefined

  return (
    <Page
      screen={screen}
      icon={<GanttChartSquare className="w-4 h-4" />}
      actions={
        <div className="flex items-center gap-2">
          {created && (
            <span data-testid={TESTIDS.toast} className="text-emerald-600 text-xs font-semibold flex items-center gap-1">
              <CheckCircle2 className="w-4 h-4" />{created}
            </span>
          )}
          {canReadMatloub && (
            <Button icon={<Sigma className="w-3.5 h-3.5" />} onClick={() => openMatloub({ person: personFilter, contract: contractFilter, period: zoomPeriod })}>
              عرض المطلوب
            </Button>
          )}
          {canWrite && (
            <Button data-testid={TESTIDS.r5.addAssignment} variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={() => { setSelectedId(null); setCreating(true) }}>
              إسناد جديد
            </Button>
          )}
        </div>
      }
      toolbar={
        <>
          {(personFilter || contractFilter) && (
            <span className="inline-flex items-center gap-1.5 rounded border border-blue-200 bg-blue-50 px-2 py-1 text-xs font-bold text-blue-800">
              <Users className="w-3.5 h-3.5" />
              {personFilterRef?.name_ar ?? 'موظف محدد'}
              {personFilterRef?.master_job_number && <Code className="text-blue-500">{personFilterRef.master_job_number}</Code>}
              {contractFilter && (
                <span className="font-normal">
                  · {heldContract
                    ? [heldContract.job_title_ar, heldContract.site_name_ar, heldContract.department_name_ar].filter(Boolean).join(' · ') || 'عقد العمل'
                    : 'عقد محدد'}
                </span>
              )}
              <button type="button" onClick={clearPersonFilter} aria-label="عرض كل الموظفين" title="عرض كل الموظفين" className="text-blue-400 hover:text-blue-700">
                <X className="w-3.5 h-3.5" />
              </button>
            </span>
          )}
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              data-testid={TESTIDS.r5.search}
              value={employeeSearch}
              onChange={(e) => setEmployeeSearch(e.target.value)}
              placeholder="بحث بالاسم أو الرقم الوظيفي…"
              aria-label="بحث عن موظف"
              className="fld pr-7 w-56"
            />
          </div>
          <Control label="النمط">
            <ControlSelect data-testid={TESTIDS.r5.patternFilter} value={filterPattern} onChange={(e) => { resetPage(); setFilterPattern(e.target.value) }}>
              <option value="all">كل الأنماط</option>
              {patternOptions.map((code) => <option key={code} value={code}>{patternNameByCode.get(code) ?? '—'} — {code}</option>)}
            </ControlSelect>
          </Control>
          <Control label="التكبير الشهري">
            <ControlSelect data-testid={TESTIDS.r5.monthZoom} value={zoomMonth} onChange={(e) => { resetPage(); setZoomMonth(e.target.value) }}>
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
            <Pager data-testid={TESTIDS.r5.pager} page={page} limit={limit} totalRowCount={totalRowCount} onPage={setPage} />
          </div>
        )}
      >
        <div className="flex flex-wrap items-center gap-3 mb-2 text-[10px] text-slate-600">
          {legendCodes.map((code) => (
            <span key={code} className="flex items-center gap-1">
              <span className={cn('w-2.5 h-2.5 rounded-sm inline-block', barToneFor(code))} />
              {patternNameByCode.get(code) ?? '—'} <Code>{code}</Code>
            </span>
          ))}
          <span className="text-slate-400 mr-auto">محور الأيام من اليسار إلى اليمين (كانون الثاني يساراً) وعمود الأسماء يميناً — §6.0(3)</span>
        </div>

        <div className="flex items-stretch gap-2 mb-1">
          <div className="w-40 shrink-0" />
          <div className={`flex-1 relative ${zoomMonth === 'all' ? 'h-7' : 'h-4'}`} dir="ltr">
            {ticks.map((t, i) => (
              <div key={i} className="absolute top-0 text-[9px] leading-tight text-slate-900 -translate-x-1/2 whitespace-nowrap text-center" style={{ left: `${leftPctFor(t.dayIdx)}%` }}>
                {t.num && <div className="num font-bold">{t.num}</div>}
                <div className={t.num ? undefined : 'num'}>{t.label}</div>
              </div>
            ))}
          </div>
        </div>

        <div className="space-y-1 max-h-[480px] overflow-y-auto pr-1">
          {renderedRows.map((group) => {
            const first = group.segments[0]!
            const siteTone = first.site_id ? siteById.get(first.site_id)?.tone : undefined
            return (
              <div key={group.contractId} data-testid={TESTIDS.r5.row} data-row-key={group.contractId} className="flex items-stretch gap-2 border-b border-slate-100 py-1">
                <div className="w-40 shrink-0">
                  <div className="text-[11px] font-bold text-slate-800 truncate text-right">
                    {first.person_name_ar ?? '—'}
                  </div>
                  <div className="flex items-center gap-1 justify-end mt-0.5">
                    {first.site_name_ar && <Badge tone={badgeTone(siteTone)}>{first.site_name_ar}</Badge>}
                    {/* <Code className="text-[9px] text-slate-400">{first.master_job_number ?? ''}</Code> */}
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
                        data-testid={TESTIDS.r5.segment}
                        data-row-key={`${seg.employment_contract_id}:${seg.valid_from}:${seg.pattern_code}`}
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
              hint={assignmentsQuery.isPending ? undefined : serverSearch ? 'لا موظف مطابق للبحث ضمن هذا الفلتر — امسح البحث أو وسّع الفلتر.' : 'جرّب توسيع النمط أو الرجوع إلى السنة كاملة.'}
            />
          )}
        </div>
      </Card>

      <Drawer data-testid={TESTIDS.r5.detailsDialog} open={!!selectedSeg} onClose={() => setSelectedId(null)} title={selectedSeg ? `مقطع الإسناد — ${selectedSeg.person_name_ar ?? ''}` : ''} icon={<GanttChartSquare className="w-4 h-4" />}>
        {selectedSeg && (
          <>
            {/* One field per row, wrapping: `Stat` truncates, and a pattern's name
                («صباحي ثابت — الرقيم — 2026-07-1…») lost its tail at half the drawer's width. */}
            <div className="grid grid-cols-1 gap-2 [&_.truncate]:whitespace-normal [&_.truncate]:break-words">
              <Stat label="الموظف" value={<>{selectedSeg.person_name_ar ?? '—'} {selectedSeg.master_job_number && <Code className="text-slate-400">{selectedSeg.master_job_number}</Code>}</>} />
              <Stat label="الموقع" value={selectedSeg.site_name_ar ? <Badge tone={badgeTone(selectedTone)}>{selectedSeg.site_name_ar}</Badge> : '—'} />
              <Stat label="النمط" value={<span className="font-bold">{selectedSeg.pattern_name_ar ?? patternNames.byId.get(selectedSeg.roster_pattern_id) ?? '—'} <Code>{selectedSeg.pattern_code}</Code></span>} />
              <Stat label="القسم" value={selectedSeg.department_id ? departmentNames.byId.get(selectedSeg.department_id) ?? '—' : '—'} />
              <div className="grid grid-cols-2 gap-2">
                <Stat label="من" value={<Code>{fmtDate(selectedSeg.valid_from)}</Code>} />
                <Stat label="إلى" value={selectedSeg.valid_to ? <Code>{fmtDate(selectedSeg.valid_to)}</Code> : <Badge tone="emerald">مفتوح</Badge>} />
              </div>
              <Stat label="سبب الإسناد" value={selectedSeg.reason ?? '—'} />
            </div>

            {canReadMatloub && (() => {
              const period = segmentPeriod(selectedSeg)
              const [y, m] = period.split('-')
              return (
                <button
                  type="button"
                  onClick={() => openMatloub({ person: selectedSeg.person_id, contract: selectedSeg.employment_contract_id, period })}
                  className="w-full flex items-center gap-1.5 rounded border border-blue-200 bg-blue-50 px-2 py-1.5 text-xs font-bold text-blue-800 hover:bg-blue-100"
                >
                  <Sigma className="w-3.5 h-3.5" />
                  أثر هذا المقطع على المطلوب — {MONTHS_AR[Number(m) - 1]} <span className="num">{y}</span>
                  <span className="mr-auto">←</span>
                </button>
              )
            })()}

            <div className="border-t border-slate-200 pt-2 space-y-2">
              <div className="text-xs font-bold flex items-center gap-1.5"><Split className="w-3.5 h-3.5 text-blue-600" /> تقسيم المقطع</div>
              <Field label="تاريخ التقسيم" refId="FR-ROS-3c" hint="يبدأ المقطع الثاني من هذا التاريخ؛ الأول ينتهي في اليوم السابق. الضغط على الشريط عند نقطة معينة يملأ التاريخ من موضع الضغط.">
                <input
                  data-testid={TESTIDS.r5.splitDate}
                  type="date"
                  className="fld fld-num"
                  min={addDays(selectedSeg.valid_from, 1)}
                  max={selectedSeg.valid_to ?? undefined}
                  value={splitDate}
                  onChange={(e) => setSplitDate(e.target.value)}
                />
              </Field>
              <Field label="نمط المقطع الثاني">
                <Select data-testid={TESTIDS.r5.splitPattern} value={effectiveSplitPatternId} onChange={(e) => setSplitPatternId(e.target.value)}>
                  <option value="">— اختر نمطاً —</option>
                  {splitPatterns.map((p) => (
                    <option key={p.id} value={p.id}>{p.name_ar} — {p.code}</option>
                  ))}
                </Select>
                {splitPatternsTruncated && <p className="text-[10px] text-amber-700 mt-1">القائمة مقتطعة — ضيّق البحث</p>}
              </Field>
              <Button data-testid={TESTIDS.r5.split} variant="primary" icon={<Split className="w-3.5 h-3.5" />} disabled={!splitDate || !effectiveSplitPatternId || putMutation.isPending} onClick={doSplit} className="w-full justify-center">
                تقسيم المقطع
              </Button>
              {putMutation.isError && (
                <div data-testid={TESTIDS.r5.error} className="text-[11px] text-red-600 bg-red-50 border border-red-200 rounded px-2 py-1.5 flex items-start gap-1.5">
                  <XCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{messageOf(putMutation.error)}</span>
                </div>
              )}
            </div>

            <div className="border-t border-slate-200 pt-2 space-y-2">
              <div className="text-xs font-bold flex items-center gap-1.5"><XCircle className="w-3.5 h-3.5 text-red-600" /> إغلاق المقطع</div>
              <Field label="تاريخ الإغلاق" refId="INV-10" hint="حصري — آخر يوم مغطّى هو اليوم السابق لهذا التاريخ.">
                <input
                  data-testid={TESTIDS.r5.closeDate}
                  type="date"
                  className="fld fld-num"
                  min={addDays(selectedSeg.valid_from, 1)}
                  value={closeDate}
                  onChange={(e) => setCloseDate(e.target.value)}
                />
              </Field>
              <Button data-testid={TESTIDS.r5.close} variant="danger" icon={<XCircle className="w-3.5 h-3.5" />} disabled={!closeDate || closeMutation.isPending} onClick={doClose} className="w-full justify-center">
                إغلاق المقطع
              </Button>
              {closeMutation.isError && (
                <div data-testid={TESTIDS.r5.error} className="text-[11px] text-red-600 bg-red-50 border border-red-200 rounded px-2 py-1.5 flex items-start gap-1.5">
                  <XCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{messageOf(closeMutation.error)}</span>
                </div>
              )}
            </div>
          </>
        )}
      </Drawer>

      <Drawer data-testid={TESTIDS.r5.assignmentDialog} open={creating} onClose={() => setCreating(false)} title="إسناد جديد" icon={<Plus className="w-4 h-4" />}>
        <NewAssignmentForm
          initialPerson={personFilterRef}
          initialContractId={contractFilter}
          onDone={(outcome) => {
            setCreating(false)
            flash(outcome === 'split' ? 'قُسِم المقطع القائم وفُتح المقطع الجديد' : 'فُتح مقطع الإسناد')
          }}
        />
      </Drawer>
    </Page>
  )
}
