import { useEffect, useMemo, useState } from 'react'
import { RefreshCw, ArrowLeftRight, Wand2, Info, Plus, AlertTriangle } from 'lucide-react'
import { createCycleSchema } from '@tajwal/contracts'
import type { CycleSegment, TransitionDayRule } from '@tajwal/contracts'
import { Page, Control, EmptyState } from '../../ui/Page'
import { Card, Callout } from '../../ui/Card'
import { RowCount } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Field, Input, Select } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { cn } from '../../lib/utils'
import { MONTHS_AR, DAYS_AR } from '../../lib/format'
import {
  PERIOD_KINDS,
  useCreateCycle,
  useCycles,
  useGenerateCycle,
  useShiftTypes,
  useUpdateCycle,
} from '../../api/rostering'
import type { CycleRow, PeriodKind } from '../../api/rostering'
import { useSites } from '../../api/org'
import { usePatternNames } from '../../api/name-resolvers'
import type { ScreenDef } from '../../nav/screens'
import { businessToday, shiftBusinessDate } from '../../lib/business-date'
import { usePage } from '../../api/query-plumbing'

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

const DAY_MS = 86_400_000
const atUTC = (iso: string) => Date.parse(`${iso}T00:00:00Z`)
/** Whole days from `anchor` to `date` — UTC so a DST change cannot shift the phase. */
const daysSince = (anchorISO: string, dateISO: string) => Math.round((atUTC(dateISO) - atUTC(anchorISO)) / DAY_MS)
const mod = (n: number, m: number) => ((n % m) + m) % m
/** `boundary_day` is an ISO weekday (1=Monday…7=Sunday, PD-59); `DAYS_AR` is indexed the
 *  way `Date#getDay()` is (0=Sunday), and `n % 7` maps one onto the other (7→0). */
const weekdayArOf = (isoWeekday: number) => DAYS_AR[isoWeekday % 7]
const todayISO = () => businessToday()

type SegmentDraft = { shiftId: string; days: string }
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
    segments: c.shift_sequence.map((seg) => ({ shiftId: seg.shift_type_id ?? '', days: String(seg.days) })),
  }
}

type CreateForm = {
  code: string
  nameAr: string
  siteId: string
  length: string
  anchorDate: string
  shiftId: string
  days: string
}
const emptyCreateForm: CreateForm = { code: '', nameAr: '', siteId: '', length: '', anchorDate: '', shiftId: '', days: '' }

type GenerateForm = { from: string; to: string; periodKind: PeriodKind; code: string }
const emptyGenerateForm: GenerateForm = { from: '', to: '', periodKind: 'monthly_slice', code: '' }

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [selectedId, setSelectedId] = useState<string>()
  const { page, limit, setPage } = usePage()

  const cyclesQuery = useCycles({ page, limit })
  const cycles = cyclesQuery.data?.rows ?? []
  const selected = cycles.find((c) => c.id === selectedId) ?? cycles[0]

  const sitesQuery = useSites()
  const sites = sitesQuery.data?.rows ?? []
  const siteNameOf = (id: string) => sites.find((s) => s.id === id)?.name_ar ?? '—'

  // The sequence editor is a bounded option source, not the paged cycle list.
  const shiftTypesQuery = useShiftTypes({ page: 1, limit: 500 })
  const shiftTypes = shiftTypesQuery.data?.rows ?? []
  const shiftTypesTruncated = (shiftTypesQuery.data?.total_row_count ?? 0) > shiftTypes.length
  const shiftById = useMemo(() => new Map(shiftTypes.map((s) => [s.id, s])), [shiftTypes])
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

  function setSegment(index: number, patch: Partial<SegmentDraft>) {
    setDraft((d) => (d ? { ...d, segments: d.segments.map((seg, i) => (i === index ? { ...seg, ...patch } : seg)) } : d))
    setSequenceError(null)
  }

  function saveSequence() {
    if (!selected || !draft) return
    const payload = {
      scope_site_id: selected.scope_site_id,
      scope_department_id: selected.scope_department_id,
      code: selected.code,
      name_ar: selected.name_ar,
      cycle_length_days: selected.cycle_length_days,
      boundary_day: draft.boundaryDay === '' ? null : Number.parseInt(draft.boundaryDay, 10),
      anchor_date: draft.anchorDate,
      shift_sequence: draft.segments.map(
        (seg): CycleSegment => ({ shift_type_id: seg.shiftId || null, days: Number.parseInt(seg.days, 10) || 0 }),
      ),
      transition_day_rule: draft.transitionRule,
    }
    const parsed = createCycleSchema.safeParse(payload)
    if (!parsed.success) {
      setSequenceError('التسلسل لا يغطي طول الدورة بالكامل — راجع عدد أيام كل قطعة')
      return
    }
    setSequenceError(null)
    updateCycle.mutate({ id: selected.id, body: parsed.data })
  }

  // ── the 28-day projection — computed from the SEQUENCE and the ANCHOR, never typed in ──
  const [projectFrom, setProjectFrom] = useState(todayISO())
  const projection = useMemo(() => {
    if (!selected) return []
    const total = selected.shift_sequence.reduce((s, seg) => s + seg.days, 0) || selected.cycle_length_days
    return Array.from({ length: 28 }, (_, i) => {
      const iso = shiftBusinessDate(projectFrom, i)
      const position = mod(daysSince(selected.anchor_date, iso), total)
      let cursor = 0
      let segment: CycleSegment | undefined = selected.shift_sequence[0]
      for (const seg of selected.shift_sequence) {
        if (position < cursor + seg.days) { segment = seg; break }
        cursor += seg.days
      }
      const shift = segment?.shift_type_id ? shiftById.get(segment.shift_type_id) : undefined
      const hours = shift ? shift.nominal_seconds / 3600 : 0
      return { i, iso, name: shift?.name_ar ?? null, code: shift?.code ?? null, hours, rest: !segment?.shift_type_id }
    })
  }, [selected, projectFrom, shiftById])

  // ── create cycle ─────────────────────────────────────────────────────────
  const [createOpen, setCreateOpen] = useState(false)
  const [createForm, setCreateForm] = useState<CreateForm>(emptyCreateForm)
  const [createError, setCreateError] = useState<string | null>(null)

  function openCreate() {
    createCycle.reset()
    setCreateForm(emptyCreateForm)
    setCreateError(null)
    setCreateOpen(true)
  }

  function submitCreate() {
    const payload = {
      scope_site_id: createForm.siteId,
      code: createForm.code.trim(),
      name_ar: createForm.nameAr.trim(),
      cycle_length_days: Number.parseInt(createForm.length, 10),
      anchor_date: createForm.anchorDate,
      shift_sequence: [{ shift_type_id: createForm.shiftId || null, days: Number.parseInt(createForm.days, 10) }],
    }
    const parsed = createCycleSchema.safeParse(payload)
    if (!parsed.success) { setCreateError('راجع الحقول — الرمز والاسم والموقع وطول الدورة وتاريخ المرساة إلزامية'); return }
    setCreateError(null)
    createCycle.mutate(parsed.data, { onSuccess: (row) => { setSelectedId(row.id); setCreateOpen(false) } })
  }

  // ── generate — the response IS the preview (CONVENTIONS §4) ────────────
  const [generateOpen, setGenerateOpen] = useState(false)
  const [generateForm, setGenerateForm] = useState<GenerateForm>(emptyGenerateForm)

  function openGenerate() {
    if (!selected) return
    generateCycle.reset()
    setGenerateForm(emptyGenerateForm)
    setGenerateOpen(true)
  }

  function submitGenerate() {
    if (!selected) return
    generateCycle.mutate({
      id: selected.id,
      body: {
        from: generateForm.from,
        to: generateForm.to,
        period_kind: generateForm.periodKind,
        // `.default([0])` in `generateSchema` — sent explicitly rather than left off, so
        // the body matches the type `generateSchema` infers without re-validating a form
        // whose fields are all otherwise free text the server itself is the judge of.
        crew_offsets: [0],
        pattern_codes: [generateForm.code.trim()],
      },
    })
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
        <Button variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={openCreate}>دورة جديدة</Button>
      }
    >
      <div className="grid grid-cols-1 xl:grid-cols-[380px_1fr] gap-3 flex-1 min-h-0">
        <Card
          title="تعريفات الدورات" icon={<RefreshCw className="w-3.5 h-3.5" />} refId="FR-ROS-3a" dense className="min-h-0"
          bodyClass="flex-1 min-h-0 overflow-auto"
          footer={cyclesQuery.data && (
            <div className="flex items-center justify-between gap-3">
              <RowCount n={cyclesQuery.data.total_row_count} label="دورة" />
              <Pager page={page} limit={limit} totalRowCount={cyclesQuery.data.total_row_count} onPage={setPage} />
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
                <li key={c.id}>
                  <button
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
                      <span className="text-slate-500">الطول <Num value={c.cycle_length_days} kind="int" bold className="mx-0.5" /> يوم</span>
                      {flippingOf(c) ? <Badge tone="amber" dot>متبادلة</Badge> : <Badge tone="slate">ثابتة</Badge>}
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
                <Button variant="primary" onClick={saveSequence} disabled={updateCycle.isPending}>حفظ</Button>
              }
            >
              <div className="space-y-2">
                {updateCycle.isError && (
                  <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر حفظ الدورة">
                    {updateCycle.error.messageAr || updateCycle.error.messageEn}
                  </Callout>
                )}
                <div className="grid grid-cols-3 gap-2 text-[11px]">
                  <div><span className="text-slate-400">المرساة: </span><Code className="font-bold">{draft.anchorDate}</Code></div>
                  <div>
                    <span className="text-slate-400">يوم الحد: </span>
                    <span className="font-bold text-slate-700">{draft.boundaryDay === '' ? 'لا يوجد' : weekdayArOf(Number(draft.boundaryDay))}</span>
                  </div>
                  <Field label="قاعدة يوم الانتقال" className="col-span-1">
                    <Select value={draft.transitionRule} onChange={(e) => setDraft((d) => (d ? { ...d, transitionRule: e.target.value as TransitionDayRule } : d))}>
                      {(['double_shift', 'enforced_rest', 'split_at_handover'] as const).map((r) => (
                        <option key={r} value={r}>{RULE_LABELS[r]}</option>
                      ))}
                    </Select>
                  </Field>
                </div>
                <div className="space-y-1.5">
                {draft.segments.map((seg, i) => (
                    <div key={i} className="grid grid-cols-[1fr_100px] gap-2 items-end border border-slate-200 rounded p-1.5">
                      <Field label="الشفت">
                        <Select value={seg.shiftId} onChange={(e) => setSegment(i, { shiftId: e.target.value })}>
                          <option value="">راحة</option>
                          {shiftTypes.map((s) => <option key={s.id} value={s.id}>{s.name_ar}</option>)}
                        </Select>
                      </Field>
                      <Field label="عدد الأيام">
                        <Input numeric value={seg.days} onChange={(e) => setSegment(i, { days: e.target.value })} />
                      </Field>
                    </div>
                  ))}
                </div>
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
              actions={<Button variant="primary" onClick={openGenerate}>توليد</Button>}
            >
              <p className="text-[11px] text-slate-500">يولّد نمط روستر واحداً أو أكثر من هذه الدورة عبر مدى تواريخ محدَّد، ويعرض المطلوب وساعات الروستر لكل شهر قبل أي التزام (CONVENTIONS §4).</p>
            </Card>

            <Card
              title="إسقاط 28 يوماً"
              icon={<RefreshCw className="w-3.5 h-3.5" />}
              actions={
                <Control label="من تاريخ">
                  <input
                    type="date"
                    value={projectFrom}
                    onChange={(e) => setProjectFrom(e.target.value)}
                    className="num text-[11px] bg-transparent border-0 focus:ring-0 focus:outline-none text-slate-800 p-0 cursor-pointer"
                  />
                </Control>
              }
              className="flex-1 min-h-0"
              bodyClass="flex-1 min-h-0 overflow-auto"
            >
              <div dir="ltr" className="grid grid-cols-7 gap-1.5">
                {projection.map((d) => (
                  <div key={d.i} className={cn('rounded border p-1.5 text-center', d.rest ? 'bg-slate-100 text-slate-500 border-slate-300' : 'bg-blue-50 text-blue-800 border-blue-200')}>
                    <div className="num text-[8px] opacity-60">{d.iso.slice(8, 10)}/{d.iso.slice(5, 7)}</div>
                    <div className="text-[10px] font-bold">
                      {d.rest
                        ? '·'
                        : d.name
                          ? <>{d.name}{d.code && <Code className="mr-1 text-[8px]">{d.code}</Code>}</>
                          : '—'}
                    </div>
                    <div className="num text-[8px] font-semibold">{d.rest ? '—' : <Num value={d.hours} kind="hours" dp={0} />}</div>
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
        open={createOpen} onClose={() => setCreateOpen(false)}
        title="دورة جديدة" icon={<Plus className="w-4 h-4" />} refId="FR-ROS-3a"
        footer={<><Button variant="ghost" onClick={() => setCreateOpen(false)}>إلغاء</Button><Button variant="primary" onClick={submitCreate} disabled={createCycle.isPending}>حفظ</Button></>}
      >
        {createCycle.isError && (
          <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر إنشاء الدورة">
            {createCycle.error.messageAr || createCycle.error.messageEn}
          </Callout>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label="الرمز" required>
            <Input value={createForm.code} onChange={(e) => setCreateForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))} numeric />
          </Field>
          <Field label="الاسم بالعربية" required>
            <Input value={createForm.nameAr} onChange={(e) => setCreateForm((f) => ({ ...f, nameAr: e.target.value }))} />
          </Field>
          <Field label="الموقع" required>
            <Select value={createForm.siteId} onChange={(e) => setCreateForm((f) => ({ ...f, siteId: e.target.value }))}>
              <option value="">— اختر —</option>
              {sites.map((s) => <option key={s.id} value={s.id}>{s.name_ar}</option>)}
            </Select>
          </Field>
          <Field label="طول الدورة" required hint="بالأيام">
            <Input numeric value={createForm.length} onChange={(e) => setCreateForm((f) => ({ ...f, length: e.target.value }))} />
          </Field>
          <Field label="تاريخ المرجع (المرساة)" required hint="PD-58 — الطور الذي تُقاس منه الدورة">
            <Input type="date" numeric value={createForm.anchorDate} onChange={(e) => setCreateForm((f) => ({ ...f, anchorDate: e.target.value }))} />
          </Field>
          <div />
          <Field label="الشفت" hint="القطعة الأولى من التسلسل — راحة إن تُركت فارغة">
            <Select value={createForm.shiftId} onChange={(e) => setCreateForm((f) => ({ ...f, shiftId: e.target.value }))}>
              <option value="">راحة</option>
              {shiftTypes.map((s) => <option key={s.id} value={s.id}>{s.name_ar}</option>)}
            </Select>
          </Field>
          <Field label="عدد الأيام" required>
            <Input numeric value={createForm.days} onChange={(e) => setCreateForm((f) => ({ ...f, days: e.target.value }))} />
          </Field>
        </div>
        {createError && <div className="text-[11px] text-red-600 font-semibold">{createError}</div>}
      </Modal>

      {/* ── generate: the response IS the preview ───────────────────────── */}
      <Modal
        open={generateOpen} onClose={() => setGenerateOpen(false)}
        title={`توليد من ${selected?.name_ar ?? ''}`} icon={<Wand2 className="w-4 h-4" />} refId="FR-ROS-3c" width="max-w-3xl"
        footer={
          generateDone ? (
            <Button variant="primary" onClick={() => setGenerateOpen(false)}>إغلاق</Button>
          ) : (
            <>
              <Button variant="ghost" onClick={() => setGenerateOpen(false)}>إلغاء</Button>
              <Button variant="primary" onClick={submitGenerate} disabled={generateCycle.isPending}>توليد</Button>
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
                  <span className="text-[12px] font-bold text-slate-800">
                    {patternNames.byId.get(pattern.roster_pattern_id) ?? 'نمط مولّد'} <Code>{pattern.code}</Code>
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
            {generateCycle.isError && (
              <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر التوليد">
                {generateCycle.error.messageAr || generateCycle.error.messageEn}
              </Callout>
            )}
            <div className="grid grid-cols-2 gap-3">
              <Field label="من تاريخ" required>
                <Input type="date" numeric value={generateForm.from} onChange={(e) => setGenerateForm((f) => ({ ...f, from: e.target.value }))} />
              </Field>
              <Field label="إلى تاريخ" required>
                <Input type="date" numeric value={generateForm.to} onChange={(e) => setGenerateForm((f) => ({ ...f, to: e.target.value }))} />
              </Field>
              <Field label="نوع الفترة" required>
                <Select value={generateForm.periodKind} onChange={(e) => setGenerateForm((f) => ({ ...f, periodKind: e.target.value as PeriodKind }))}>
                  {PERIOD_KINDS.map((k) => <option key={k} value={k}>{PERIOD_KIND_LABELS[k]}</option>)}
                </Select>
              </Field>
              <Field label="رمز النمط" required>
                <Input value={generateForm.code} onChange={(e) => setGenerateForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))} numeric />
              </Field>
            </div>
          </>
        )}
      </Modal>
    </Page>
  )
}
