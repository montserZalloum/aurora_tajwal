import { useEffect, useMemo, useState } from 'react'
import { TESTIDS } from '../../testids'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { RefreshCw, ArrowLeftRight, Wand2, Info, Plus, AlertTriangle, Trash2, Grid3x3 } from 'lucide-react'
import { boundaryDayWindow, createCycleSchema, expandCycle, generateSchema } from '@tajwal/contracts'
import type { CycleSegment, TransitionDayRule } from '@tajwal/contracts'
import { Page, Control, EmptyState } from '../../ui/Page'
import { Card, Callout } from '../../ui/Card'
import { RowCount } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag } from '../../ui/Badge'
import { Button, IconButton } from '../../ui/Button'
import { Field, Input, Select } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { SearchSelect } from '../../ui/SearchSelect'
import { HelpHint } from '../../ui/HelpHint'
import { cn } from '../../lib/utils'
import { MONTHS_AR, DAYS_AR, fmtDateTime } from '../../lib/format'
import { parseIntegerInput } from '../../lib/integer-input'
import {
  PERIOD_KINDS,
  useCreateCycle,
  useCycle,
  useCycleGeneratedPatterns,
  useCycles,
  useGenerateCycle,
  useShiftTypes,
  useUpdateCycle,
} from '../../api/rostering'
import type { CycleRow, GeneratedCyclePattern, PeriodKind } from '../../api/rostering'
import { useDepartments, useSites } from '../../api/org'
import { useDepartmentNames, usePatternNames } from '../../api/name-resolvers'
import type { ScreenDef } from '../../nav/screens'
import { businessToday, shiftBusinessDate } from '../../lib/business-date'
import { usePage } from '../../api/query-plumbing'
import { useMe } from '../../api/auth'

/**
 * R-2 «تعريفات الدورات» — wired to `app/src/api/rostering.ts` (P2-T12; phase-2 spec §4;
 * gate.md §3 check 3).
 *
 * A cycle is its `shift_sequence` and nothing else — an ordered run of `(shift, days)`
 * segments, `null` meaning rest. There is no `flipping` flag (PD-60): a flipping cycle is
 * one whose sequence names two work shifts over a doubled length. Generating (CONVENTIONS
 * §4) answers with its own preview — `GenerateSummary` — and the dialog holds that answer
 * until a human dismisses it; `unchanged: true` reads as «nothing changed», not success.
 */

const RULE_LABELS: Record<TransitionDayRule, string> = {
  double_shift: 'شفت مزدوج',
  enforced_rest: 'راحة إجبارية',
  split_at_handover: 'تقسيم عند التسليم',
}

const PERIOD_KIND_LABELS: Record<PeriodKind, string> = {
  yearly_plan: 'خطة سنوية',
  monthly_slice: 'شريحة شهرية',
  date_range: 'مدى تواريخ',
}

const atUTC = (iso: string) => Date.parse(`${iso}T00:00:00Z`)
/** `boundary_day` is an ISO weekday (1=Monday…7=Sunday, PD-59); `DAYS_AR` is indexed the
 *  way `Date#getDay()` is (0=Sunday), and `n % 7` maps one onto the other (7→0). */
const weekdayArOf = (isoWeekday: number) => DAYS_AR[isoWeekday % 7]
const todayISO = () => businessToday()

/** UI-only explanation of `anchor_date` (PD-58) — the field itself, its API name and the
 *  cycle's phase math are unchanged; this only tells a non-technical user what the date
 *  MEANS. */
const ANCHOR_DATE_HELP = (
  <>
    <p>
      هذا التاريخ هو اليوم الذي يعتبره النظام «اليوم الأول» في تسلسل الدورة، ويستخدمه
      لحساب كيف تتكرر الدورة على التواريخ القادمة.
    </p>
    <p>
      هو ليس بالضرورة تاريخ بداية عقد الموظف، ولا تاريخ تكليفه بهذه الدورة — فقط النقطة
      التي يُقاس منها تسلسل العمل والراحة.
    </p>
    <p className="font-bold">مثال:</p>
    <p>
      دورة طولها 8 أيام من قطعتين: 4 أيام شفت عمل ثم 4 أيام «راحة»، تاريخ بداية الدورة:
      2026-10-05 ← إذن 5–8 أكتوبر عمل، 9–12 أكتوبر راحة، ثم تبدأ الدورة من جديد في 13 أكتوبر.
    </p>
  </>
)

/** `key` is React's handle on a segment row, so removing a middle segment does not hand
 *  its neighbour's open picker to the row below it; it never reaches the payload. */
type SegmentDraft = { key: string; shiftId: string; days: string }
let segmentSeq = 0
const newSegment = (shiftId = '', days = ''): SegmentDraft => ({ key: `seg-${++segmentSeq}`, shiftId, days })

/** `''` in the picker is rest — `shift_type_id: null` on the wire. */
const REST_OPTION = { value: '', label: 'راحة', hint: 'بدون شفت' }

const segmentDays = (seg: SegmentDraft) => parseIntegerInput(seg.days) || 0
const toSequence = (segments: readonly SegmentDraft[]): CycleSegment[] =>
  segments.map((seg) => ({ shift_type_id: seg.shiftId || null, days: segmentDays(seg) }))

/** Arabic counted noun for days: 1 يوم · 2 يومان · 3–10 أيام · otherwise يوماً. */
const daysWord = (n: number) => (n === 1 ? 'يوم' : n === 2 ? 'يومان' : n >= 3 && n <= 10 ? 'أيام' : 'يوماً')

/**
 * Why a sequence cannot be saved yet, or null when it covers its cycle exactly — the same
 * sum `createCycleSchema` and `cycle_definition_sequence_covers_cycle` refuse, stated
 * before the round trip rather than after it.
 */
function coverageProblem(segments: readonly SegmentDraft[], length: number): string | null {
  if (!Number.isInteger(length) || length < 1) return 'أدخل طول الدورة أولاً'
  if (segments.some((seg) => segmentDays(seg) < 1)) return 'كل قطعة يجب أن تغطي يوماً واحداً على الأقل'
  const covered = segments.reduce((sum, seg) => sum + segmentDays(seg), 0)
  if (covered < length) {
    const missing = length - covered
    return `التسلسل أقصر من الدورة — ينقصه ${missing} ${daysWord(missing)}. أضف قطعة (مثلاً «راحة») أو زد عدد الأيام.`
  }
  if (covered > length) {
    const extra = covered - length
    return `التسلسل أطول من الدورة بـ ${extra} ${daysWord(extra)} — أنقص عدد الأيام أو احذف قطعة.`
  }
  return null
}

/**
 * The ordered `(shift, days)` segments of one cycle — shared by the create dialog and the
 * sequence editor, so both can build `[work 4, rest 4]` rather than a single segment.
 */
function SegmentsEditor({
  segments,
  onChange,
  length,
  shiftOptions,
}: {
  segments: SegmentDraft[]
  onChange: (segments: SegmentDraft[]) => void
  length: number
  shiftOptions: { value: string; label: string; hint?: string; keywords?: string }[]
}) {
  const covered = segments.reduce((sum, seg) => sum + segmentDays(seg), 0)
  const problem = coverageProblem(segments, length)
  const lengthKnown = Number.isInteger(length) && length >= 1
  const patch = (index: number, change: Partial<SegmentDraft>) =>
    onChange(segments.map((seg, i) => (i === index ? { ...seg, ...change } : seg)))

  return (
    <div className="space-y-1.5">
      {segments.map((seg, i) => (
        <div key={seg.key} data-testid={TESTIDS.r2.segmentRow} data-row-key={seg.key} className="grid grid-cols-[1fr_100px_auto] gap-2 items-end border border-slate-200 rounded p-1.5">
          <Field label="الشفت">
            <SearchSelect
              data-testid={TESTIDS.r2.segmentShift}
              value={seg.shiftId}
              onChange={(v) => patch(i, { shiftId: v })}
              options={shiftOptions}
              emptyLabel="راحة"
              clearable={false}
            />
          </Field>
          <Field label="عدد الأيام">
            <Input data-testid={TESTIDS.r2.segmentDays} type="number" min={1} max={366} numeric value={seg.days} onChange={(e) => patch(i, { days: e.target.value })} />
          </Field>
          <IconButton
            data-testid={TESTIDS.r2.removeSegment}
            type="button"
            aria-label={`حذف القطعة ${i + 1}`}
            title="حذف القطعة"
            icon={<Trash2 className="w-3.5 h-3.5" />}
            disabled={segments.length === 1}
            onClick={() => onChange(segments.filter((_, j) => j !== i))}
          />
        </div>
      ))}
      <div className="flex items-center justify-between gap-2">
        <Button data-testid={TESTIDS.r2.addSegment} type="button" icon={<Plus className="w-3.5 h-3.5" />} onClick={() => onChange([...segments, newSegment()])}>
          إضافة قطعة
        </Button>
        <span
          data-testid={TESTIDS.r2.sequenceCoverage}
          className={cn('text-[11px] font-semibold', problem ? 'text-amber-700' : 'text-emerald-700')}
        >
          {lengthKnown ? `تم تغطية ${covered} من ${length} ${daysWord(length)}` : `مجموع القطع ${covered} ${daysWord(covered)}`}
        </span>
      </div>
      {problem && <div data-testid={TESTIDS.r2.error} role="alert" className="text-[11px] text-red-600 font-semibold">{problem}</div>}
    </div>
  )
}
type SequenceDraft = {
  boundaryDay: string
  anchorDate: string
  transitionRule: TransitionDayRule
  segments: SegmentDraft[]
}

function draftFromCycle(c: CycleRow): SequenceDraft {
  return {
    boundaryDay: c.boundary_day === null ? '' : String(c.boundary_day),
    anchorDate: c.anchor_date,
    transitionRule: c.transition_day_rule,
    segments: c.shift_sequence.map((seg) => newSegment(seg.shift_type_id ?? '', String(seg.days))),
  }
}

/**
 * Q-28. The «النطاق» picker's value for a site-wide cycle (`scope_department_id: null`). It is
 * an option the user picks, distinct from `''` (nothing picked yet), so an untouched picker
 * can never be sent as site-wide.
 */
const SITE_WIDE = 'site-wide'
const SITE_WIDE_LABEL = 'كل أقسام الموقع'

type CreateForm = {
  code: string
  nameAr: string
  siteId: string
  /** `''` until chosen, `SITE_WIDE`, or a department id of `siteId`. */
  scope: string
  length: string
  anchorDate: string
  segments: SegmentDraft[]
}
const emptyCreateForm = (): CreateForm => ({ code: '', nameAr: '', siteId: '', scope: '', length: '', anchorDate: '', segments: [newSegment()] })

/** A schema refusal the coverage check did not already explain — in practice the
 *  boundary-weekday alignment (PD-59), which only a cycle that declares one can hit. */
function sequenceIssueMessage(paths: readonly (readonly PropertyKey[])[]): string {
  if (paths.some((path) => path[0] === 'boundary_day' || (path[0] === 'shift_sequence' && path.length > 1))) {
    return 'هذه الدورة مربوطة بيوم حد أسبوعي، لذا يجب أن يكون طولها وبداية كل قطعة فيها أسابيع كاملة (مضاعفات 7 أيام)'
  }
  return 'تعذّر التحقق من التسلسل — راجع الشفت وعدد الأيام في كل قطعة'
}

type GenerateForm = { from: string; to: string; periodKind: PeriodKind; code: string }
const emptyGenerateForm: GenerateForm = { from: '', to: '', periodKind: 'monthly_slice', code: '' }

export default function Screen({ screen }: { screen: ScreenDef }) {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  // `?cycle=` — R-3's pattern details link back here with the cycle a pattern came from.
  const linkedCycleId = searchParams.get('cycle') ?? undefined
  const [selectedId, setSelectedId] = useState<string | undefined>(linkedCycleId)
  const { page, limit, setPage } = usePage()

  const cyclesQuery = useCycles({ page, limit })
  const cycles = cyclesQuery.data?.rows ?? []
  // The linked cycle may sit on another page of the list — read it by id rather than
  // silently falling back to the first cycle on this page.
  const linkedCycleQuery = useCycle(selectedId === linkedCycleId ? linkedCycleId : undefined)
  const selected = cycles.find((c) => c.id === selectedId)
    ?? (selectedId === linkedCycleId ? linkedCycleQuery.data : undefined)
    ?? cycles[0]

  // Fail open while `/auth/me` is unknown, as ScreenGate does; hide once it says no R-3.
  const me = useMe()
  const canOpenPatterns = me.data === undefined || me.data.permissions.includes('rostering.pattern.read')

  /** R-3 filtered to this cycle's site, the month shown and the patterns generated from it. */
  function openPatterns(cycle: CycleRow, period: string) {
    navigate(`/roster/patterns?${new URLSearchParams({ site: cycle.scope_site_id, period, cycle: cycle.id }).toString()}`)
  }

  const sitesQuery = useSites()
  const sites = sitesQuery.data?.rows ?? []
  const siteNameOf = (id: string) => sites.find((s) => s.id === id)?.name_ar ?? '—'

  // Q-28: every cycle states its scope — one department, or the whole site on purpose.
  const scopedDepartmentIds = useMemo(
    () => Array.from(new Set(cycles.flatMap((c) => (c.scope_department_id ? [c.scope_department_id] : [])))),
    [cycles],
  )
  const departmentNames = useDepartmentNames(scopedDepartmentIds)
  const scopeLabelOf = (c: CycleRow) =>
    c.scope_department_id === null ? SITE_WIDE_LABEL : departmentNames.byId.get(c.scope_department_id) ?? '—'

  // The sequence editor is a bounded option source, not the paged cycle list.
  const shiftTypesQuery = useShiftTypes({ page: 1, limit: 500 })
  const shiftTypes = shiftTypesQuery.data?.rows ?? []
  const shiftTypesTruncated = (shiftTypesQuery.data?.total_row_count ?? 0) > shiftTypes.length
  const shiftById = useMemo(() => new Map(shiftTypes.map((s) => [s.id, s])), [shiftTypes])
  const shiftOptions = useMemo(
    () => [REST_OPTION, ...shiftTypes.map((s) => ({ value: s.id, label: s.name_ar, hint: `${s.window_start.slice(0, 5)}–${s.window_end.slice(0, 5)}`, keywords: `${s.name_ar} ${s.name_en ?? ''}` }))],
    [shiftTypes],
  )
  const shiftLabel = (id: string | null) => (id ? shiftById.get(id)?.name_ar ?? '—' : 'راحة')
  const flippingOf = (c: CycleRow) =>
    new Set(c.shift_sequence.filter((seg) => seg.shift_type_id !== null).map((seg) => seg.shift_type_id)).size > 1

  const createCycle = useCreateCycle()
  const updateCycle = useUpdateCycle()
  const generateCycle = useGenerateCycle()

  // ── the sequence editor's local draft, reset whenever the SELECTED cycle changes ──
  const [draft, setDraft] = useState<SequenceDraft | null>(null)
  const [sequenceError, setSequenceError] = useState<string | null>(null)
  useEffect(() => {
    if (selected) { setDraft(draftFromCycle(selected)); setSequenceError(null) }
  }, [selected?.id])

  function setSegments(segments: SegmentDraft[]) {
    setDraft((d) => (d ? { ...d, segments } : d))
    setSequenceError(null)
  }

  const draftCoverageProblem = selected && draft ? coverageProblem(draft.segments, selected.cycle_length_days) : null

  function saveSequence() {
    if (!selected || !draft || draftCoverageProblem) return
    const payload = {
      scope_site_id: selected.scope_site_id,
      scope_department_id: selected.scope_department_id,
      code: selected.code,
      name_ar: selected.name_ar,
      cycle_length_days: selected.cycle_length_days,
      boundary_day: draft.boundaryDay === '' ? null : parseIntegerInput(draft.boundaryDay),
      anchor_date: draft.anchorDate,
      shift_sequence: toSequence(draft.segments),
      transition_day_rule: draft.transitionRule,
    }
    const parsed = createCycleSchema.safeParse(payload)
    if (!parsed.success) {
      setSequenceError(sequenceIssueMessage(parsed.error.issues.map((issue) => issue.path)))
      return
    }
    setSequenceError(null)
    updateCycle.mutate({ id: selected.id, body: parsed.data })
  }

  // ── the 28-day projection — `expandCycle`, the SAME function the server generator runs ──
  // (`@tajwal/contracts` `cycle-expansion.ts`), so an entry Sunday shows its 6 h and an exit
  // Sunday its 6 h exactly as the generated roster will. Only the presentation is local.
  const [projectFrom, setProjectFrom] = useState(todayISO())
  const projection = useMemo(() => {
    if (!selected) return []
    const total = selected.shift_sequence.reduce((s, seg) => s + seg.days, 0) || selected.cycle_length_days
    const to = shiftBusinessDate(projectFrom, 27)
    let days
    try {
      days = expandCycle({
        anchorDate: selected.anchor_date,
        cycleLengthDays: total,
        sequence: selected.shift_sequence,
        crewOffset: 0,
        shifts: shiftById,
        from: projectFrom,
        to,
      })
    } catch {
      // A shift the sequence names is not in the loaded list (retired, or the list is truncated).
      return []
    }
    return days.map((day, i) => {
      const shift = day.shift_type_id ? shiftById.get(day.shift_type_id) : undefined
      const role = day.boundary_role
      const window = shift
        ? role
          ? boundaryDayWindow(shift, role)
          : { start: shift.window_start, end: shift.window_end }
        : null
      return {
        i,
        iso: day.date,
        weekday: DAYS_AR[new Date(atUTC(day.date)).getUTCDay()],
        name: shift?.name_ar ?? null,
        hours: day.seconds / 3600,
        rest: day.day_kind === 'rest',
        role,
        window: window ? `${window.start.slice(0, 5)}–${window.end.slice(0, 5)}` : null,
      }
    })
  }, [selected, projectFrom, shiftById])

  // ── create cycle ─────────────────────────────────────────────────────────
  const [createOpen, setCreateOpen] = useState(false)
  const [createForm, setCreateForm] = useState<CreateForm>(emptyCreateForm)
  const [createError, setCreateError] = useState<string | null>(null)
  const createLength = parseIntegerInput(createForm.length)
  const createCoverageProblem = coverageProblem(createForm.segments, createLength)
  const createDepartmentsQuery = useDepartments(createForm.siteId || undefined)
  const createDepartments = createForm.siteId ? createDepartmentsQuery.data?.rows ?? [] : []

  function openCreate() {
    createCycle.reset()
    setCreateForm(emptyCreateForm())
    setCreateError(null)
    setCreateOpen(true)
  }

  function submitCreate() {
    if (createCoverageProblem) return
    if (createForm.siteId && !createForm.scope) {
      setCreateError(`اختر النطاق — قسماً محدداً أو «${SITE_WIDE_LABEL}»`)
      return
    }
    const payload = {
      scope_site_id: createForm.siteId,
      scope_department_id: createForm.scope === SITE_WIDE ? null : createForm.scope,
      code: createForm.code.trim(),
      name_ar: createForm.nameAr.trim(),
      cycle_length_days: createLength,
      anchor_date: createForm.anchorDate,
      shift_sequence: toSequence(createForm.segments),
    }
    const parsed = createCycleSchema.safeParse(payload)
    if (!parsed.success) { setCreateError('راجع الحقول — الرمز والاسم والموقع والنطاق وطول الدورة وتاريخ بداية الدورة إلزامية'); return }
    setCreateError(null)
    createCycle.mutate(parsed.data, { onSuccess: (row) => { setSelectedId(row.id); setCreateOpen(false) } })
  }

  // ── generate — the response IS the preview (CONVENTIONS §4) ────────────
  const [generateOpen, setGenerateOpen] = useState(false)
  const [generateForm, setGenerateForm] = useState<GenerateForm>(emptyGenerateForm)

  // PD-628: what this cycle already generated — R-2's «generated» state, and the identity
  // (code + period type + start date) a regeneration must repeat to update a snapshot in place.
  const generatedQuery = useCycleGeneratedPatterns(selected?.id)
  const generatedPatterns = generatedQuery.data ?? []

  function openGenerate(from?: GeneratedCyclePattern) {
    if (!selected) return
    generateCycle.reset()
    setGenerateError(null)
    setGenerateForm(
      from
        ? { from: from.period_start, to: from.period_end, periodKind: from.period_kind, code: from.code }
        : emptyGenerateForm,
    )
    setGenerateOpen(true)
  }

  // The same code under another type or start date is a SECOND snapshot, not an update.
  const typedCode = generateForm.code.trim()
  const sameCode = typedCode === '' ? [] : generatedPatterns.filter((p) => p.code === typedCode)
  const updatesExisting = sameCode.find(
    (p) => p.period_kind === generateForm.periodKind && p.period_start === generateForm.from,
  )
  const duplicateOf = updatesExisting ? undefined : sameCode[0]

  const [generateError, setGenerateError] = useState<string | null>(null)

  function submitGenerate() {
    if (!selected) return
    // Checked here first, as `submitCreate` does: an empty «إلى تاريخ» used to reach the
    // server as `to: ""` and come back as a bare 422.
    const parsed = generateSchema.safeParse({
      from: generateForm.from,
      to: generateForm.to,
      period_kind: generateForm.periodKind,
      crew_offsets: [0],
      pattern_codes: [generateForm.code.trim()],
    })
    if (!parsed.success) {
      const path = parsed.error.issues[0]?.path[0]
      setGenerateError(
        path === 'to' && generateForm.to !== ''
          ? '«إلى تاريخ» يجب ألا يسبق «من تاريخ»'
          : 'راجع الحقول — من تاريخ وإلى تاريخ ورمز النمط إلزامية، والتاريخ يجب أن يكون يوماً موجوداً (مثلاً 30 أيلول لا 31)',
      )
      return
    }
    setGenerateError(null)
    generateCycle.mutate({ id: selected.id, body: parsed.data })
  }

  const summary = generateCycle.data
  const generateDone = generateCycle.isSuccess
  const generatedPatternIds = useMemo(
    () => (summary?.patterns ?? []).map((pattern) => pattern.roster_pattern_id),
    [summary],
  )
  const patternNames = usePatternNames(generatedPatternIds)

  return (
    <Page
      screen={screen}
      icon={<RefreshCw className="w-4 h-4" />}
      actions={
        <Button data-testid={TESTIDS.r2.addCycle} variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={openCreate}>دورة جديدة</Button>
      }
    >
      <div className="grid grid-cols-1 xl:grid-cols-[380px_1fr] gap-3 flex-1 min-h-0">
        <Card
          title="تعريفات الدورات" icon={<RefreshCw className="w-3.5 h-3.5" />} refId="FR-ROS-3a" dense className="min-h-0"
          bodyClass="flex-1 min-h-0 overflow-auto"
          footer={cyclesQuery.data && (
            <div className="flex items-center justify-between gap-3">
              <RowCount n={cyclesQuery.data.total_row_count} label="دورة" />
              <Pager data-testid={TESTIDS.r2.pager} page={page} limit={limit} totalRowCount={cyclesQuery.data.total_row_count} onPage={setPage} />
            </div>
          )}
        >
          {cyclesQuery.isError ? (
            <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر تحميل الدورات" className="m-3">
              {cyclesQuery.error.messageAr || cyclesQuery.error.messageEn}
            </Callout>
          ) : cycles.length === 0 ? (
            <EmptyState title="لا توجد دورات" hint={cyclesQuery.isPending ? 'جارٍ التحميل…' : 'لم تُعرَّف أي دورة لهذا الكيان القانوني بعد.'} />
          ) : (
            <ul className="divide-y divide-slate-100">
              {cycles.map((c) => (
                <li key={c.id} data-testid={TESTIDS.r2.row} data-row-key={c.code}>
                  <button
                    data-testid={TESTIDS.r2.edit}
                    onClick={() => setSelectedId(c.id)}
                    className={cn(
                      'w-full text-right p-2.5 flex flex-col gap-1.5 transition',
                      c.id === selected?.id ? 'bg-blue-50/70 ring-1 ring-inset ring-blue-300' : 'hover:bg-slate-50',
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-slate-800">{c.name_ar}</span>
                      <Code className="text-[10px] text-slate-400">{c.code}</Code>
                    </div>
                    <div className="flex items-center gap-2 flex-wrap text-[10px]">
                      <Badge tone="blue">{siteNameOf(c.scope_site_id)}</Badge>
                      <Badge tone={c.scope_department_id === null ? 'amber' : 'slate'}>{scopeLabelOf(c)}</Badge>
                      <span className="text-slate-500">الطول <Num value={c.cycle_length_days} kind="int" bold className="mx-0.5" /> يوم</span>
                      {flippingOf(c) ? <Badge tone="amber" dot>متبادلة</Badge> : <Badge tone="slate">ثابتة</Badge>}
                      <span data-testid={TESTIDS.r2.generatedState} data-generated={c.generated_pattern_count > 0 ? 'yes' : 'no'}>
                        {c.generated_pattern_count > 0
                          ? <Badge tone="emerald" dot>مولَّدة · <Num value={c.generated_pattern_count} kind="int" /></Badge>
                          : <Badge tone="slate">غير مولَّدة</Badge>}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {c.shift_sequence.map((seg, i) => (
                        <span key={i} className="text-[9px] border border-slate-200 rounded px-1 py-0.5 text-slate-600">
                          {seg.shift_type_id ? shiftLabel(seg.shift_type_id) : 'راحة'} × <Num value={seg.days} kind="int" />
                        </span>
                      ))}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>

        {!selected || !draft ? (
          <Card className="flex-1 flex items-center justify-center text-[11px] text-slate-400">اختر دورة من القائمة</Card>
        ) : (
          <div className="flex flex-col gap-3 min-h-0 overflow-y-auto">
            <Card
              title={`محرر التسلسل — ${selected.name_ar}`}
              icon={<ArrowLeftRight className="w-3.5 h-3.5" />}
              refId="FR-ROS-3a"
              actions={
                <>
                  {canOpenPatterns && (
                    <Button data-testid={TESTIDS.r2.openPatterns} icon={<Grid3x3 className="w-3.5 h-3.5" />} onClick={() => openPatterns(selected, projectFrom.slice(0, 7))}>
                      أنماط هذه الدورة
                    </Button>
                  )}
                  <Button data-testid={TESTIDS.r2.save} variant="primary" onClick={saveSequence} disabled={updateCycle.isPending || draftCoverageProblem !== null}>حفظ</Button>
                </>
              }
            >
              <div className="space-y-2">
                {updateCycle.isError && (
                  <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر حفظ الدورة">
                    {updateCycle.error.messageAr || updateCycle.error.messageEn}
                  </Callout>
                )}
                <div data-testid={TESTIDS.r2.cycleScope} className="text-[11px]">
                  <span className="text-slate-400">النطاق: </span>
                  <span className="font-bold text-slate-700">{siteNameOf(selected.scope_site_id)} — {scopeLabelOf(selected)}</span>
                  <span className="text-slate-400 mr-1">
                    {selected.scope_department_id === null
                      ? '(تظهر أنماطها لكل أقسام الموقع)'
                      : '(تظهر أنماطها لهذا القسم فقط)'}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2 text-[11px]">
                  <div><span className="text-slate-400">المرساة: </span><Code className="font-bold">{draft.anchorDate}</Code></div>
                  <div>
                    <span className="text-slate-400">يوم الحد: </span>
                    <span className="font-bold text-slate-700">{draft.boundaryDay === '' ? 'لا يوجد' : weekdayArOf(Number(draft.boundaryDay))}</span>
                  </div>
                  <Field label="قاعدة يوم الانتقال" className="col-span-1">
                    <Select data-testid={TESTIDS.r2.transitionRule} value={draft.transitionRule} onChange={(e) => setDraft((d) => (d ? { ...d, transitionRule: e.target.value as TransitionDayRule } : d))}>
                      {(['double_shift', 'enforced_rest', 'split_at_handover'] as const).map((r) => (
                        <option key={r} value={r}>{RULE_LABELS[r]}</option>
                      ))}
                    </Select>
                  </Field>
                </div>
                <SegmentsEditor
                  segments={draft.segments}
                  onChange={setSegments}
                  length={selected.cycle_length_days}
                  shiftOptions={shiftOptions}
                />
                {shiftTypesTruncated && <div className="text-[10px] text-amber-700">القائمة مقتطعة — ضيّق البحث</div>}
                {sequenceError && <div className="text-[11px] text-red-600 font-semibold">{sequenceError}</div>}
              </div>
            </Card>

            <Callout tone="amber" icon={<Info className="w-3.5 h-3.5" />} title="قاعدة يوم الانتقال" right={<RefTag>§5.2.1</RefTag>}>
              «{RULE_LABELS[draft.transitionRule]}» — ما يحصل في اليوم الذي تنقلب فيه الدورة من طاقم لآخر. «تقسيم عند التسليم» يقسّم يوم الحد تناسبياً حسب لحظة تسليم الشفت (R-1)؛ «راحة إجبارية» يجعله يوم راحة كامل؛ «شفت مزدوج» يشغّله الطاقمان معاً.
            </Callout>

            <Card
              title="توليد الأنماط من هذه الدورة"
              icon={<Wand2 className="w-3.5 h-3.5" />}
              refId="FR-ROS-3c"
              className="shrink-0"
              actions={<Button data-testid={TESTIDS.r2.generate} variant="primary" onClick={() => openGenerate()}>توليد</Button>}
            >
              <p className="text-[11px] text-slate-500">يولّد نمط روستر من هذه الدورة عبر مدى تواريخ محدَّد، ويعرض المطلوب وساعات الروستر لكل شهر قبل أي التزام. لا يمكن إسناد الدورة لموظف في «الإسناد» قبل توليد نمط منها مرة واحدة على الأقل.</p>
              <div data-testid={TESTIDS.r2.generatedPatterns} className="mt-2">
                {generatedQuery.isError ? (
                  <div className="text-[11px] text-red-600">تعذّر تحميل الأنماط المولَّدة</div>
                ) : generatedQuery.isPending ? null : generatedPatterns.length === 0 ? (
                  <Callout tone="amber" icon={<Info className="w-3.5 h-3.5" />} title="لم تُولَّد أنماط من هذه الدورة بعد">
                    اضغط «توليد» لإنشاء أول نمط حتى تظهر الدورة في شاشة الأنماط ويمكن إسنادها للموظفين.
                  </Callout>
                ) : (
                  <div className="space-y-1.5">
                    <div className="text-[11px] text-slate-600">
                      الأنماط المولَّدة من هذه الدورة — تتحدّث تلقائياً عند حفظ أي تعديل على الدورة، ومعها روستر الموظفين، ما عدا أيام الأشهر المقفلة أو المقترح إقفالها.
                    </div>
                    <table className="w-full text-[11px]">
                      <thead>
                        <tr className="text-slate-400 text-right">
                          <th className="font-normal py-1">الرمز</th>
                          <th className="font-normal">نوع الفترة</th>
                          <th className="font-normal">المدى</th>
                          <th className="font-normal">آخر توليد</th>
                          <th />
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {generatedPatterns.map((p) => (
                          <tr key={p.roster_pattern_id} data-testid={TESTIDS.r2.generatedRow} data-row-key={p.code}>
                            <td className="py-1"><Code className="font-bold">{p.code}</Code></td>
                            <td>{PERIOD_KIND_LABELS[p.period_kind]}</td>
                            <td><Code>{p.period_start}</Code> ← <Code>{p.period_end}</Code></td>
                            <td className="num">{p.last_generated_at ? fmtDateTime(p.last_generated_at) : '—'}</td>
                            <td className="text-left">
                              <Button data-testid={TESTIDS.r2.regenerate} onClick={() => openGenerate(p)}>إعادة التوليد</Button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </Card>

            <Card
              title="معاينة الدورة على التقويم — 28 يوماً"
              icon={<RefreshCw className="w-3.5 h-3.5" />}
              actions={
                <Control label="من تاريخ">
                  <input
                    data-testid={TESTIDS.r2.projectFrom}
                    type="date"
                    value={projectFrom}
                    onChange={(e) => setProjectFrom(e.target.value)}
                    className="num text-[11px] bg-transparent border-0 focus:ring-0 focus:outline-none text-slate-800 p-0 cursor-pointer"
                  />
                </Control>
              }
              className="shrink-0"
            >
              <p className="text-[11px] text-slate-500 mb-2">ما سيعمله الطاقم في كل يوم من الأيام الـ28 التالية لـ«من تاريخ»، حسب تسلسل الدورة وتاريخ بدايتها — بما فيه نصفا يوم التسليم (دخول/خروج) كما يولّدهما المولّد.</p>
              <div dir="ltr" className="grid grid-cols-7 gap-2">
                {projection.map((d) => (
                  <div key={d.i} data-testid={TESTIDS.r2.projectionDay} data-boundary-role={d.role ?? undefined} className={cn('rounded border px-1.5 py-2.5 text-center space-y-1', d.rest ? 'bg-slate-100 text-slate-500 border-slate-300' : 'bg-blue-50 text-blue-800 border-blue-200')}>
                    <div className="text-[10px] opacity-70">
                      <span className="font-semibold">{d.weekday}</span>
                      <span className="num mr-1">{d.iso.slice(8, 10)}/{d.iso.slice(5, 7)}</span>
                    </div>
                    <div className="text-[11px] font-bold">
                      {d.rest
                        ? '·'
                        : d.name
                          ? <>{d.name}{d.window && <>{' '}<Code className="mr-1 text-[8px]">{d.window}</Code>{' '}</>}</>
                          : '—'}
                    </div>
                    <div className="num text-[10px] font-semibold">{d.rest ? '—' : <Num value={d.hours} kind="hours" dp={0} />}</div>
                    {d.role && d.role !== 'both' && (
                      <div className="text-[9px] opacity-80">
                        <span className="font-semibold">{d.role === 'incoming' ? 'دخول' : 'خروج'}</span>
                      </div>
                    )}
                  </div>
                ))}
              </div>
              {cyclesQuery.isSuccess && <div className="text-[10px] text-slate-400 mt-1.5">محسوب من التسلسل والمرساة — لا يستدعي الخادم.</div>}
            </Card>
          </div>
        )}
      </div>

      {/* ── create cycle ─────────────────────────────────────────────────── */}
      <Modal
        data-testid={TESTIDS.r2.createDialog}
        open={createOpen} onClose={() => setCreateOpen(false)}
        title="دورة جديدة" icon={<Plus className="w-4 h-4" />} refId="FR-ROS-3a"
        footer={<><Button data-testid={TESTIDS.dialog.cancel} variant="ghost" onClick={() => setCreateOpen(false)}>إلغاء</Button><Button data-testid={TESTIDS.r2.save} variant="primary" onClick={submitCreate} disabled={createCycle.isPending || createCoverageProblem !== null}>حفظ</Button></>}
      >
        {createCycle.isError && (
          <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر إنشاء الدورة">
            {createCycle.error.messageAr || createCycle.error.messageEn}
          </Callout>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label="الرمز" required>
            <Input data-testid={TESTIDS.r2.createCode} value={createForm.code} onChange={(e) => setCreateForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))} numeric />
          </Field>
          <Field label="الاسم بالعربية" required>
            <Input data-testid={TESTIDS.r2.name} value={createForm.nameAr} onChange={(e) => setCreateForm((f) => ({ ...f, nameAr: e.target.value }))} />
          </Field>
          <Field label="الموقع" required>
            <Select data-testid={TESTIDS.r2.createSite} value={createForm.siteId} onChange={(e) => { setCreateError(null); setCreateForm((f) => ({ ...f, siteId: e.target.value, scope: '' })) }}>
              <option value="">— اختر —</option>
              {sites.map((s) => <option key={s.id} value={s.id}>{s.name_ar}</option>)}
            </Select>
          </Field>
          <Field label="النطاق" required hint="قسم محدد، أو كل الأقسام">
            <Select
              data-testid={TESTIDS.r2.createScope}
              value={createForm.scope}
              disabled={!createForm.siteId}
              onChange={(e) => { setCreateError(null); setCreateForm((f) => ({ ...f, scope: e.target.value })) }}
            >
              <option value="">— اختر —</option>
              <option value={SITE_WIDE}>{SITE_WIDE_LABEL}</option>
              {createDepartments.map((d) => <option key={d.id} value={d.id}>{d.name_ar}</option>)}
            </Select>
          </Field>
          <Field label="طول الدورة" required hint="بالأيام">
            <Input data-testid={TESTIDS.r2.createLength} type="number" min={1} max={366} numeric value={createForm.length} onChange={(e) => setCreateForm((f) => ({ ...f, length: e.target.value }))} />
          </Field>
          <Field
            label={<span className="inline-flex items-center gap-1">تاريخ بداية الدورة<HelpHint label="شرح تاريخ بداية الدورة" title="تاريخ بداية الدورة">{ANCHOR_DATE_HELP}</HelpHint></span>}
            required
            hint="PD-58 — الطور الذي تُقاس منه الدورة"
          >
            <Input data-testid={TESTIDS.r2.anchorDate} type="date" numeric value={createForm.anchorDate} onChange={(e) => setCreateForm((f) => ({ ...f, anchorDate: e.target.value }))} />
          </Field>
        </div>
        <div className="mt-3 space-y-1.5">
          <div className="lbl">تسلسل الدورة <span className="text-red-500">*</span></div>
          <p className="text-[10px] text-slate-500">
            قطع متتالية تُقرأ بالترتيب، لكل قطعة شفت (أو «راحة») وعدد أيام متتالية. يجب أن يساوي مجموع الأيام طول
            الدورة — مثلاً دورة 8 أيام: 4 أيام شفت عمل + 4 أيام راحة.
          </p>
          <SegmentsEditor
            segments={createForm.segments}
            onChange={(segments) => setCreateForm((f) => ({ ...f, segments }))}
            length={createLength}
            shiftOptions={shiftOptions}
          />
        </div>
        {createError && <div className="text-[11px] text-red-600 font-semibold">{createError}</div>}
      </Modal>

      {/* ── generate: the response IS the preview ───────────────────────── */}
      <Modal
        data-testid={TESTIDS.r2.generateDialog}
        open={generateOpen} onClose={() => setGenerateOpen(false)}
        title={`توليد من ${selected?.name_ar ?? ''}`} icon={<Wand2 className="w-4 h-4" />} refId="FR-ROS-3c" width="max-w-3xl"
        footer={
          generateDone ? (
            <>
              {canOpenPatterns && selected && summary && summary.patterns.length > 0 && (
                <Button data-testid={TESTIDS.r2.openPatterns} icon={<Grid3x3 className="w-3.5 h-3.5" />} onClick={() => openPatterns(selected, generateForm.from.slice(0, 7))}>
                  عرض الأنماط المولَّدة
                </Button>
              )}
              <Button data-testid={TESTIDS.r2.closeGenerate} variant="primary" onClick={() => setGenerateOpen(false)}>إغلاق</Button>
            </>
          ) : (
            <>
              <Button data-testid={TESTIDS.dialog.cancel} variant="ghost" onClick={() => setGenerateOpen(false)}>إلغاء</Button>
              <Button data-testid={TESTIDS.r2.generate} variant="primary" onClick={submitGenerate} disabled={generateCycle.isPending}>توليد</Button>
            </>
          )
        }
      >
        {generateDone && summary ? (
          <div className="space-y-3">
            <div className={cn('flex items-center gap-2 rounded p-2 text-[12px] font-bold', summary.unchanged ? 'bg-slate-100 text-slate-600' : 'bg-emerald-50 text-emerald-700')}>
              {summary.unchanged ? 'لم يتغيّر شيء — الخطة موجودة مسبقاً بهذه المعطيات' : 'تم التوليد'}
            </div>
            {summary.patterns.map((pattern) => (
              <div key={pattern.roster_pattern_id + pattern.code} className="border border-slate-200 rounded p-2 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[12px] font-bold text-slate-800 inline-flex items-center gap-2">
                    {patternNames.byId.get(pattern.roster_pattern_id) ?? 'نمط مولّد'}
                    <span data-testid={TESTIDS.r2.generateMode} data-mode={pattern.mode}>
                      {pattern.mode === 'create' ? <Badge tone="emerald">نمط جديد</Badge> : <Badge tone="blue">تحديث نمط موجود</Badge>}
                    </span>
                  </span>
                  <span className="text-[10px] text-slate-500">
                    أيام العمل <Num value={pattern.work_days} kind="int" bold /> · أيام الراحة <Num value={pattern.rest_days} kind="int" bold /> · أيام الحد المقسومة <Num value={pattern.boundary_split_days} kind="int" bold />
                  </span>
                </div>
                <div className="space-y-1">
                  {pattern.months.map((month) => {
                    const [y, m] = month.period.split('-')
                    const label = `${MONTHS_AR[Number(m) - 1]} ${y}`
                    return (
                      <div key={month.period} className="grid grid-cols-3 gap-2 text-[11px] bg-slate-50 rounded p-1.5">
                        <span className="font-bold text-slate-700">{label}</span>
                        <span>المطلوب: <Num value={month.required_seconds / 3600} kind="hours" bold /></span>
                        <span>ساعات الروستر: <Num value={month.roster_seconds / 3600} kind="hours" bold /></span>
                      </div>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <>
            {generateError && <div data-testid={TESTIDS.r2.generateError} className="text-[11px] text-red-600 font-semibold">{generateError}</div>}
            {generateCycle.isError && (
              <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر التوليد">
                {generateCycle.error.messageAr || generateCycle.error.messageEn}
              </Callout>
            )}
            <Callout data-testid={TESTIDS.r2.generateRangeNote} tone="blue" title="ماذا يعني هذا المدى؟">
              <ul className="list-disc ps-4 space-y-1">
                <li>يحدّد الأيام التي تُحفظ وتظهر في النمط المولَّد فقط.</li>
                <li>لا يغيّر بداية الدورة: موضع كل يوم يُحسب من «تاريخ بداية الدورة»، قبله وبعده.</li>
                <li>لا يحدّ روستر الموظفين: مَن يُسنَد إلى هذا النمط يتبع الدورة طوال مدة إسناده، حتى خارج هذا المدى — فلا حاجة لتوليد نمط جديد كل شهر.</li>
              </ul>
            </Callout>
            <div className="grid grid-cols-2 gap-3">
              <Field label="من تاريخ" required>
                <Input data-testid={TESTIDS.r2.generateFrom} type="date" numeric value={generateForm.from} onChange={(e) => setGenerateForm((f) => ({ ...f, from: e.target.value }))} />
              </Field>
              <Field label="إلى تاريخ" required>
                <Input data-testid={TESTIDS.r2.generateTo} type="date" numeric value={generateForm.to} onChange={(e) => setGenerateForm((f) => ({ ...f, to: e.target.value }))} />
              </Field>
              <Field label="نوع الفترة" required hint="تصنيف يظهر في شاشة الأنماط فقط — لا يغيّر الأيام ولا روستر الموظفين">
                <Select data-testid={TESTIDS.r2.periodKind} value={generateForm.periodKind} onChange={(e) => setGenerateForm((f) => ({ ...f, periodKind: e.target.value as PeriodKind }))}>
                  {PERIOD_KINDS.map((k) => <option key={k} value={k}>{PERIOD_KIND_LABELS[k]}</option>)}
                </Select>
              </Field>
              <Field label="رمز النمط" required hint="رمز النمط الجديد الذي سيُنشأ من هذه الدورة — إدخال رمز موجود بنفس النوع وتاريخ البداية يحدّث ذلك النمط بدل إنشاء نسخة">
                <Input data-testid={TESTIDS.r2.patternCode} value={generateForm.code} onChange={(e) => setGenerateForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))} numeric />
              </Field>
            </div>
            {updatesExisting && (
              <div data-testid={TESTIDS.r2.duplicateWarning} data-kind="update">
                <Callout tone="blue" title="سيُحدَّث نمط موجود">
                  النمط «{updatesExisting.code}» بنفس النوع وتاريخ البداية موجود — التوليد يحدّث أيامه بدل إنشاء نسخة، ولا يغيّر أيام الأشهر المقفلة.
                </Callout>
              </div>
            )}
            {duplicateOf && (
              <div data-testid={TESTIDS.r2.duplicateWarning} data-kind="duplicate">
                <Callout tone="amber" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="سيُنشأ نمط ثانٍ بنفس الرمز">
                  <div className="space-y-1.5">
                    <div>
                      يوجد نمط «{duplicateOf.code}» من هذه الدورة بنوع «{PERIOD_KIND_LABELS[duplicateOf.period_kind]}» يبدأ في <Code>{duplicateOf.period_start}</Code>.
                      اختلاف النوع أو تاريخ البداية يُنشئ نمطاً آخر بنفس الرمز. لتحديث الموجود استخدم نوعه وتاريخ بدايته.
                    </div>
                    <Button
                      data-testid={TESTIDS.r2.useExisting}
                      onClick={() => setGenerateForm((f) => ({ ...f, periodKind: duplicateOf.period_kind, from: duplicateOf.period_start }))}
                    >
                      استخدم نوع النمط الموجود وتاريخ بدايته
                    </Button>
                  </div>
                </Callout>
              </div>
            )}
          </>
        )}
      </Modal>
    </Page>
  )
}
