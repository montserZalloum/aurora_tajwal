import { useMemo, useState } from 'react'
import { TESTIDS } from '../../testids'
import { Clock, Plus, Pencil, AlertTriangle, LogOut, LogIn, X } from 'lucide-react'
import { boundarySplit, createShiftTypeSchema } from '@tajwal/contracts'
import { Page, Control, ControlSelect } from '../../ui/Page'
import { Card, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Num, Code } from '../../ui/Num'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Field, Input, Select, Checkbox, ReadOnly } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { HelpHint } from '../../ui/HelpHint'
import { useCreateShiftType, useRetireShiftType, useShiftTypes, useUnretireShiftType, useUpdateShiftType } from '../../api/rostering'
import type { ShiftTypeRow } from '../../api/rostering'
import { useSites } from '../../api/org'
import type { ScreenDef } from '../../nav/screens'
import { usePage } from '../../api/query-plumbing'

/**
 * R-1 «أنواع الشفتات» — wired to `app/src/api/rostering.ts` (P2-T12; phase-2 spec §4, §5;
 * README §6; gate.md §3 check 2).
 *
 * A shift is a WINDOW and a HANDOVER MOMENT; the boundary day is a consequence of where
 * the handover falls inside the window (`boundarySplit`, `@tajwal/contracts`), never a
 * stored flag. The live split hint below is new surface — the point of this screen — and
 * PD-92 makes it asymmetric: a handover strictly inside the window splits the day between
 * the outgoing and incoming crews; on the window's own edges the whole day goes to one
 * crew or the other, and the two edges are mirror images.
 */

/* ---------- time helpers (module-level, pure — 'HH:MM' strings only) ---------- */
const toMin = (t: string) => {
  const [h, m] = t.split(':').map(Number)
  return h * 60 + m
}
const pct = (t: string) => (toMin(t) / 1440) * 100

type FormState = {
  code: string
  name: string
  start: string
  end: string
  handover: string
  siteId: string
}

// No handover by default: «no handover» is a choice (NULL), and a pre-filled time would
// record a handover nobody picked. A native time input has no clear control, hence the ×.
const emptyForm: FormState = { code: '', name: '', start: '07:00', end: '15:00', handover: '', siteId: '' }

function formFromShift(s: ShiftTypeRow): FormState {
  return {
    code: s.code,
    name: s.name_ar,
    start: s.window_start,
    end: s.window_end,
    handover: s.handover_moment ?? '',
    siteId: s.site_id ?? '',
  }
}

/** Nominal length of the window in hours — `86_400` for a window whose end equals its
 *  start, exactly as `shift_type_nominal_matches_window` (migration 0200) and
 *  `boundarySplit`'s own guard both state it. */
function nominalHoursOf(start: string, end: string): number {
  if (!start || !end) return 0
  if (end === start) return 24
  const minutes = (toMin(end) - toMin(start) + 1440) % 1440
  return minutes / 60
}

/** 24h timeline bar, 00:00 at the LEFT (PRD §6.0-3) — wraps visibly for crossing shifts. */
function TimelineBar({ start, end, handover, crosses }: { start: string; end: string; handover: string | null; crosses: boolean }) {
  return (
    <div className="w-full max-w-[240px]">
      <div dir="ltr" className="relative h-5 rounded border border-slate-300 bg-slate-50 overflow-hidden">
        {[25, 50, 75].map((x) => (
          <span key={x} className="absolute top-0 bottom-0 w-px bg-slate-200" style={{ left: `${x}%` }} />
        ))}
        {!crosses ? (
          <span className="absolute top-0 bottom-0 bg-blue-400/70" style={{ left: `${pct(start)}%`, width: `${pct(end) - pct(start)}%` }} />
        ) : (
          <>
            <span className="absolute top-0 bottom-0 bg-blue-400/70 rounded-l-sm" style={{ left: `${pct(start)}%`, width: `${100 - pct(start)}%` }} />
            <span className="absolute top-0 bottom-0 bg-blue-400/70 rounded-r-sm" style={{ left: 0, width: `${pct(end)}%` }} />
          </>
        )}
        {handover && (
          <span
            title={`لحظة التسليم — ${handover}`}
            className="absolute top-0 bottom-0 w-[2px] bg-amber-500"
            style={{ left: `${pct(handover)}%` }}
          />
        )}
      </div>
      <div dir="ltr" className="flex items-center justify-between mt-0.5 text-[8px] num text-slate-400 leading-none">
        <span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>24:00</span>
      </div>
    </div>
  )
}

/** The live split hint (PD-92, gate §3.2) — the two halves stated BY CREW, never a total. */
function SplitHint({ start, end, handover }: { start: string; end: string; handover: string }) {
  if (!start || !end) return <span className="text-slate-400">—</span>
  const result = boundarySplit({ window_start: start, window_end: end, handover_moment: handover || null })
  const outgoingHours = result.outgoing_seconds / 3600
  const incomingHours = result.incoming_seconds / 3600
  return (
    <span className="flex items-center gap-1.5 flex-wrap">
      <span><Num value={outgoingHours} kind="hours" bold /> ساعات خارجة</span>
      <span className="text-slate-400">+</span>
      <span><Num value={incomingHours} kind="hours" bold /> ساعات داخلة</span>
      {!result.splits && <Badge tone="amber">تحويل كامل</Badge>}
    </span>
  )
}

const HANDOVER_HELP = (
  <>
    <p>
      «لحظة التسليم» هي اللحظة التي تُعتبر فيها المسؤولية قد انتقلت من الطاقم/الجدول
      الخارج إلى الطاقم/الجدول الداخل، وذلك في «يوم الحد» فقط — أي يوم انتقال الدورة
      من طاقم إلى آخر.
    </p>
    <p>
      هي لا تحدد دوام الطاقم الداخل في أيامه العادية، فوقت دوامه اليومي المعتاد يبقى
      كما هو محدد في نافذة الشفت.
    </p>
    <p className="font-bold">مثال:</p>
    <p>
      شفت من 07:00 صباحًا حتى 07:00 مساءً، ولحظة التسليم 07:00 مساءً ← كل الشفت في ذلك
      اليوم يُنسب للطاقم الخارج، ولا شيء يُنسب للطاقم الداخل في ذلك اليوم بالذات.
    </p>
  </>
)

const BOUNDARY_RESULT_HELP = (
  <>
    <p><span className="font-bold">الساعات الخارجية:</span> عدد الساعات من بداية الشفت حتى لحظة التسليم، وتُنسب للطاقم الذي كان يعمل قبل التسليم.</p>
    <p><span className="font-bold">الساعات الداخلية:</span> عدد الساعات من لحظة التسليم حتى نهاية الشفت، وتُنسب للطاقم الذي يبدأ العمل بعد التسليم.</p>
    <p>هذا الحساب يهم فقط في «يوم الحد» — يوم انتقال الدورة بين طاقمين. في باقي أيام الدورة العادية يأخذ الطاقم كامل ساعات الشفت دون تقسيم.</p>
    <p><span className="font-bold">تحويل كامل:</span> تظهر عندما تقع لحظة التسليم عند بداية الشفت أو نهايته تمامًا، فتذهب كل الساعات لطرف واحد بدل أن تُقسَّم بين الطرفين.</p>
    <p className="font-bold">مثال:</p>
    <p>شفت 07:00 – 19:00، لحظة التسليم 19:00 ← 12 ساعة خارجية + 0 ساعة داخلية (تحويل كامل).</p>
    <p>شفت 07:00 – 19:00، لحظة التسليم 13:00 ← 6 ساعات خارجية + 6 ساعات داخلية.</p>
  </>
)

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [selectedId, setSelectedId] = useState<string>()
  const [siteFilter, setSiteFilter] = useState<string>('')
  const [includeRetired, setIncludeRetired] = useState(false)
  const { page, limit, setPage, resetPage } = usePage()

  const shiftTypesQuery = useShiftTypes({ site: siteFilter || undefined, includeRetired, page, limit })
  const shifts = shiftTypesQuery.data?.rows ?? []
  const selected = shifts.find((s) => s.id === selectedId) ?? shifts[0]

  const sitesQuery = useSites()
  const sites = sitesQuery.data?.rows ?? []
  const siteNameOf = (id: string | null) => (id ? sites.find((s) => s.id === id)?.name_ar ?? '—' : 'كل المواقع')

  const createShiftType = useCreateShiftType()
  const updateShiftType = useUpdateShiftType()
  const retireShiftType = useRetireShiftType()
  const unretireShiftType = useUnretireShiftType()
  const [reinstateTarget, setReinstateTarget] = useState<ShiftTypeRow | null>(null)

  const [modal, setModal] = useState<{ open: boolean; mode: 'add' | 'edit'; id: string | null; form: FormState; error: string | null; fieldError: string | null }>({
    open: false, mode: 'add', id: null, form: emptyForm, error: null, fieldError: null,
  })

  const openAdd = () => setModal({ open: true, mode: 'add', id: null, form: emptyForm, error: null, fieldError: null })
  const openEdit = (s: ShiftTypeRow) => setModal({ open: true, mode: 'edit', id: s.id, form: formFromShift(s), error: null, fieldError: null })
  const closeModal = () => setModal((m) => ({ ...m, open: false }))
  const setForm = (patch: Partial<FormState>) => setModal((m) => ({ ...m, form: { ...m.form, ...patch }, error: null, fieldError: null }))

  const nominalHours = useMemo(() => nominalHoursOf(modal.form.start, modal.form.end), [modal.form.start, modal.form.end])

  function save() {
    const f = modal.form
    const payload = {
      site_id: f.siteId || null,
      code: f.code.trim(),
      name_ar: f.name.trim(),
      window_start: f.start,
      window_end: f.end,
      handover_moment: f.handover || null,
    }
    const parsed = createShiftTypeSchema.safeParse(payload)
    if (!parsed.success) {
      const handoverIssue = parsed.error.issues.find((issue) => issue.path.includes('handover_moment'))
      setModal((m) => ({
        ...m,
        error: handoverIssue ? null : 'راجع الحقول — الكود والاسم والنافذة الزمنية إلزامية',
        fieldError: handoverIssue ? 'لحظة التسليم تقع خارج النافذة الزمنية — قيمة غير صالحة' : null,
      }))
      return
    }
    if (modal.mode === 'add') {
      createShiftType.mutate(parsed.data, { onSuccess: () => closeModal() })
    } else if (modal.id) {
      updateShiftType.mutate({ id: modal.id, body: parsed.data }, { onSuccess: () => closeModal() })
    }
  }

  const writeError = modal.mode === 'add' ? createShiftType.error : updateShiftType.error
  const writePending = modal.mode === 'add' ? createShiftType.isPending : updateShiftType.isPending

  const cols: Col<ShiftTypeRow>[] = [
    { key: 'code', header: 'الكود', width: '90px', render: (s) => <Code className="font-bold text-blue-700">{s.code}</Code> },
    {
      key: 'name', header: 'الاسم', width: '160px',
      render: (s) => (
        <div>
          <div className="font-bold text-slate-800">{s.name_ar}</div>
          <div className="text-[10px] text-slate-400">{siteNameOf(s.site_id)}</div>
        </div>
      ),
    },
    {
      key: 'window', header: 'النافذة الزمنية', sub: '00:00 → 24:00', width: '250px',
      render: (s) => <TimelineBar start={s.window_start} end={s.window_end} handover={s.handover_moment} crosses={s.crosses_midnight} />,
    },
    {
      key: 'crosses', header: 'يعبر منتصف الليل', width: '110px', align: 'center',
      render: (s) => s.crosses_midnight ? <Badge tone="purple" dot>نعم — BR-5</Badge> : <Badge tone="slate">لا</Badge>,
    },
    {
      key: 'hours', header: 'الساعات الاسمية', sub: 'ساعة', numeric: true, width: '90px',
      // A leading space: adjacent `<td>`s concatenate with no gap in `.textContent`, and
      // the previous cell's badge can end in a digit ("BR-5") — without this a reader
      // (and a digit-boundary check) sees "BR-524.0", one glued number.
      render: (s) => <>{' '}<Num value={s.nominal_seconds / 3600} kind="hours" bold /></>,
    },
    {
      key: 'handover', header: 'لحظة التسليم', sub: 'HH:MM', width: '90px',
      render: (s) => s.handover_moment ? <>{' '}<Code className="text-amber-600 font-bold">{s.handover_moment}</Code></> : <span className="text-slate-300">—</span>,
    },
    {
      key: 'usage', header: 'الأنماط المستهلِكة', width: '90px', align: 'center',
      render: (s) => <Badge tone="cyan">{' '}<Num value={s.usage_count} kind="int" /> نمط</Badge>,
    },
    {
      key: 'status', header: 'الحالة', width: '90px', align: 'center',
      render: (s) => s.retired_at ? <Badge tone="slate">مسحوب</Badge> : <span className="text-slate-300">—</span>,
    },
    {
      key: 'act', header: '', width: '150px', align: 'center',
      render: (s) => (
        <div className="flex items-center justify-center gap-1.5" onClick={(e) => e.stopPropagation()}>
          <Button data-testid={TESTIDS.r1.edit} variant="secondary" icon={<Pencil className="w-3 h-3" />} onClick={() => openEdit(s)}>تعديل نوع الشفت</Button>
          {!s.retired_at && (
            <Button data-testid={TESTIDS.r1.retire} variant="ghost" icon={<LogOut className="w-3 h-3" />} onClick={() => retireShiftType.mutate(s.id)}>سحب من الخدمة</Button>
          )}
          {s.retired_at && (
            <Button data-testid={TESTIDS.r1.reinstate} variant="ghost" icon={<LogIn className="w-3 h-3" />} onClick={() => setReinstateTarget(s)}>إعادة للخدمة</Button>
          )}
        </div>
      ),
    },
  ]

  return (
    <Page
      screen={screen}
      icon={<Clock className="w-4 h-4" />}
      actions={
        <Button data-testid={TESTIDS.r1.addShiftType} variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={openAdd}>إضافة نوع شفت</Button>
      }
      toolbar={
        <>
          <Control label="الموقع">
            <ControlSelect data-testid={TESTIDS.r1.siteFilter} value={siteFilter} onChange={(e) => { resetPage(); setSiteFilter(e.target.value) }}>
              <option value="">كل المواقع</option>
              {sites.map((s) => <option key={s.id} value={s.id}>{s.name_ar}</option>)}
            </ControlSelect>
          </Control>
          <Control>
            <Checkbox data-testid={TESTIDS.r1.includeRetired} checked={includeRetired} onChange={(e) => { resetPage(); setIncludeRetired(e.target.checked) }} label="إظهار المسحوبة" />
          </Control>
          {shiftTypesQuery.isFetching && <span className="text-[10px] text-slate-400">جارٍ التحميل…</span>}
        </>
      }
    >
      <div className="grid grid-cols-1 xl:grid-cols-[1fr_320px] gap-3 flex-1 min-h-0">
        <Card
          title="أنواع الشفتات" icon={<Clock className="w-3.5 h-3.5" />} refId="FR-ROS-3a" dense className="min-h-0"
          bodyClass="flex-1 min-h-0 overflow-auto"
          footer={shiftTypesQuery.data && (
            <div className="flex items-center justify-between gap-3">
              <RowCount n={shiftTypesQuery.data.total_row_count} label="نوع شفت" />
              <Pager data-testid={TESTIDS.r1.pager} page={page} limit={limit} totalRowCount={shiftTypesQuery.data.total_row_count} onPage={setPage} />
            </div>
          )}
        >
          {retireShiftType.isError && (
            <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر سحب نوع الشفت من الخدمة" className="m-3">
              {retireShiftType.error.messageAr || retireShiftType.error.messageEn}
            </Callout>
          )}
          {unretireShiftType.isError && (
            <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّرت إعادة نوع الشفت للخدمة" className="m-3">
              {unretireShiftType.error.messageAr || unretireShiftType.error.messageEn}
            </Callout>
          )}
          {shiftTypesQuery.isError ? (
            <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر تحميل أنواع الشفتات" className="m-3">
              {shiftTypesQuery.error.messageAr || shiftTypesQuery.error.messageEn}
            </Callout>
          ) : (
            <DataTable rowTestId={TESTIDS.r1.row}
              cols={cols}
              rows={shifts}
              rowKey={(s) => s.id}
              selectedKey={selected?.id}
              onRowClick={(s) => setSelectedId(s.id)}
              totals={shiftTypesQuery.data?.totals}
              totalRowCount={shiftTypesQuery.data?.total_row_count}
              footer
              countLabel="نوع شفت"
            />
          )}
        </Card>

        <div className="flex flex-col gap-3 min-h-0">
          {selected ? (
            <Card title={`تفاصيل — ${selected.name_ar}`} icon={<AlertTriangle className="w-3.5 h-3.5" />} refId="BR-5" className="shrink-0">
              <div className="space-y-2">
                <TimelineBar start={selected.window_start} end={selected.window_end} handover={selected.handover_moment} crosses={selected.crosses_midnight} />
                <div className="grid grid-cols-2 gap-2 text-[11px]">
                  <div><span className="text-slate-400">النافذة: </span><Code className="font-bold">{selected.window_start}–{selected.window_end}</Code></div>
                  <div><span className="text-slate-400">الساعات الاسمية: </span><Num value={selected.nominal_seconds / 3600} kind="hours" bold /></div>
                  <div><span className="text-slate-400">لحظة التسليم: </span>{selected.handover_moment ? <Code className="font-bold text-amber-600">{selected.handover_moment}</Code> : <span className="text-slate-400">— لا يوجد</span>}</div>
                  <div><span className="text-slate-400">النطاق: </span><span className="font-bold text-slate-700">{siteNameOf(selected.site_id)}</span></div>
                </div>
                <p className="text-[10px] text-slate-500 leading-relaxed">
                  لحظة التسليم تقرر أي طاقم يملك يوم الحد العابر لمنتصف الليل (BR-5). إذا وقعت اللحظة داخل نافذة الشفت يُقسَّم اليوم تناسبياً بين الطاقمين؛ إن وقعت على حافة النافذة يُنقل اليوم كاملاً — §5.2.1.
                </p>
                <div className="pt-1 border-t border-slate-100">
                  <div className="text-[10px] text-slate-400 mb-1">عدد الأنماط المستهلِكة (من الخادم)</div>
                  <Num value={selected.usage_count} kind="int" bold className="text-base" />
                </div>
              </div>
            </Card>
          ) : (
            <Card className="flex-1 flex items-center justify-center text-[11px] text-slate-400">
              لا يوجد نوع شفت محدد
            </Card>
          )}
        </div>
      </div>

      <Modal
        data-testid={modal.mode === 'add' ? TESTIDS.r1.addDialog : TESTIDS.r1.editDialog}
        open={modal.open}
        onClose={closeModal}
        title={modal.mode === 'add' ? 'إضافة نوع شفت' : `تحرير — ${modal.form.name}`}
        icon={<Clock className="w-4 h-4" />}
        refId="FR-ROS-3a"
        footer={
          <>
            <Button data-testid={TESTIDS.dialog.cancel} variant="ghost" onClick={closeModal}>إلغاء</Button>
            <Button data-testid={TESTIDS.r1.save} variant="primary" onClick={save} disabled={writePending}>حفظ</Button>
          </>
        }
      >
        {writeError && (
          <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر حفظ نوع الشفت">
            {writeError.messageAr || writeError.messageEn}
          </Callout>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label="الكود" required>
            <Input data-testid={TESTIDS.r1.code} value={modal.form.code} disabled={modal.mode === 'edit'} onChange={(e) => setForm({ code: e.target.value.toUpperCase() })} placeholder="SH-XX" numeric />
          </Field>
          <Field label="الاسم" required>
            <Input data-testid={TESTIDS.r1.name} value={modal.form.name} onChange={(e) => setForm({ name: e.target.value })} placeholder="مثال: نهاري 8 ساعات" />
          </Field>
          <Field label="بداية النافذة" required>
            <Input data-testid={TESTIDS.r1.start} type="time" value={modal.form.start} onChange={(e) => setForm({ start: e.target.value })} numeric />
          </Field>
          <Field label="نهاية النافذة" required>
            <Input data-testid={TESTIDS.r1.end} type="time" value={modal.form.end} onChange={(e) => setForm({ end: e.target.value })} numeric />
          </Field>
          <Field
            label={<span className="inline-flex items-center gap-1">لحظة التسليم<HelpHint label="شرح لحظة التسليم" title="لحظة التسليم">{HANDOVER_HELP}</HelpHint></span>}
            hint="تقرر أي طاقم يملك اليوم العابر (BR-5) — اتركها فارغة لشفت لا يُسلَّم أبداً"
            error={modal.fieldError ?? undefined}
          >
            <div className="flex items-center gap-1">
              <Input data-testid={TESTIDS.r1.handover} type="time" value={modal.form.handover} onChange={(e) => setForm({ handover: e.target.value })} numeric />
              {modal.form.handover && (
                <button
                  data-testid={TESTIDS.r1.handoverClear}
                  type="button"
                  aria-label="مسح لحظة التسليم"
                  title="مسح — بلا لحظة تسليم"
                  onClick={() => setForm({ handover: '' })}
                  className="shrink-0 text-slate-400 hover:text-red-600"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </Field>
          <Field label="نطاق الموقع">
            <Select data-testid={TESTIDS.r1.scopeSite} value={modal.form.siteId} onChange={(e) => setForm({ siteId: e.target.value })}>
              <option value="">كل المواقع</option>
              {sites.map((s) => <option key={s.id} value={s.id}>{s.name_ar}</option>)}
            </Select>
          </Field>
          <ReadOnly label="الساعات الاسمية (من النافذة)" value={<Num value={nominalHours} kind="hours" bold />} />
          <ReadOnly
            label={<span className="inline-flex items-center gap-1">ناتج يوم الحد<HelpHint label="شرح ناتج يوم الحد" title="ناتج يوم الحد">{BOUNDARY_RESULT_HELP}</HelpHint></span>}
            value={<SplitHint start={modal.form.start} end={modal.form.end} handover={modal.form.handover} />}
          />
        </div>
        {modal.error && <div className="text-[11px] text-red-600 font-semibold">{modal.error}</div>}
      </Modal>

      <Modal
        data-testid={TESTIDS.r1.reinstateDialog}
        open={reinstateTarget !== null}
        onClose={() => setReinstateTarget(null)}
        title="تأكيد إعادة نوع الشفت للخدمة"
        icon={<LogIn className="w-4 h-4" />}
        width="max-w-md"
        footer={
          <>
            <Button data-testid={TESTIDS.dialog.cancel} variant="ghost" onClick={() => setReinstateTarget(null)}>إلغاء</Button>
            <Button
              data-testid={TESTIDS.dialog.confirm}
              variant="primary"
              disabled={unretireShiftType.isPending}
              onClick={() => {
                if (!reinstateTarget) return
                unretireShiftType.mutate(reinstateTarget.id, { onSuccess: () => setReinstateTarget(null) })
              }}
            >
              تأكيد الإعادة للخدمة
            </Button>
          </>
        }
      >
        {reinstateTarget && (
          <p className="text-[11px] text-slate-600 leading-relaxed">
            سيعود نوع الشفت <span className="font-bold text-slate-800">«{reinstateTarget.name_ar}» ({reinstateTarget.code})</span> إلى
            الخدمة ويصبح متاحاً من جديد لأنماط جديدة. لا يتغير أي شيء في الأنماط أو الإسنادات التاريخية
            المرتبطة به.
          </p>
        )}
      </Modal>
    </Page>
  )
}
