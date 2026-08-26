import { useEffect, useMemo, useState } from 'react'
import { Clock, Plus, Pencil, AlertTriangle, CheckCircle2, Wand2 } from 'lucide-react'
import { Page, Control, ControlSelect } from '../../ui/Page'
import { Card } from '../../ui/Card'
import { DataTable, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge } from '../../ui/Badge'
import { Button, IconButton } from '../../ui/Button'
import { Field, Input, Select, ReadOnly } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { SHIFT_TYPES, CYCLES, PATTERNS, type ShiftType } from '../../data/roster'
import { SITES, siteById } from '../../data/core'
import type { ScreenDef } from '../../nav/screens'

/** Arabic secondary header line. `DataTable`'s own `sub` slot is `num` + `tracking-wider`,
 *  which is Latin-only per PRD §6.0(4) — Arabic sub-labels go through this instead. */
const arSub = (main: string, sub: string) => (
  <>{main}<span className="block text-[9px] text-slate-400 font-normal">{sub}</span></>
)

/* ---------- time helpers (module-level, pure — day axis / window math) ---------- */
const toMin = (t: string) => {
  const [h, m] = t.split(':').map(Number)
  return h * 60 + m
}
const pct = (t: string) => (toMin(t) / 1440) * 100
const derivesCrossing = (start: string, end: string) => toMin(end) <= toMin(start)
const windowHours = (start: string, end: string) => {
  let mins = toMin(end) - toMin(start)
  if (mins <= 0) mins += 1440
  return mins / 60
}

/** Cycle sequences only carry generic D/N/OFF tokens — a shift type is consumed
 *  by a cycle at that site (or a site-agnostic shift) whose sequence contains its
 *  day/night slot. This is how "which patterns consume this shift" is derived,
 *  never stored, matching FR-ROS-3b's computed-not-stored principle. */
const slotOf = (s: ShiftType): 'D' | 'N' => (s.crossesMidnight ? 'N' : 'D')
const cyclesUsing = (s: ShiftType) =>
  CYCLES.filter((c) => (s.siteId === null || c.siteId === s.siteId) && c.sequence.includes(slotOf(s)))
const patternsUsing = (s: ShiftType) => {
  const codes = new Set(cyclesUsing(s).map((c) => c.code))
  return PATTERNS.filter((p) => codes.has(p.cycleCode))
}

type FormState = {
  code: string
  name: string
  start: string
  end: string
  nominalHours: string
  handover: string
  siteId: string
}

const emptyForm: FormState = { code: '', name: '', start: '07:00', end: '15:00', nominalHours: '8', handover: '07:00', siteId: '' }

function formFromShift(s: ShiftType): FormState {
  return { code: s.code, name: s.name, start: s.start, end: s.end, nominalHours: String(s.nominalHours), handover: s.handover, siteId: s.siteId ?? '' }
}

/** 24h timeline bar, 00:00 at the LEFT (PRD §6.0-3) — wraps visibly for crossing shifts. */
function TimelineBar({ s }: { s: ShiftType }) {
  const crosses = s.crossesMidnight
  return (
    <div className="w-full max-w-[240px]">
      <div dir="ltr" className="relative h-5 rounded border border-slate-300 bg-slate-50 overflow-hidden">
        {[25, 50, 75].map((x) => (
          <span key={x} className="absolute top-0 bottom-0 w-px bg-slate-200" style={{ left: `${x}%` }} />
        ))}
        {!crosses ? (
          <span className="absolute top-0 bottom-0 bg-blue-400/70" style={{ left: `${pct(s.start)}%`, width: `${pct(s.end) - pct(s.start)}%` }} />
        ) : (
          <>
            <span className="absolute top-0 bottom-0 bg-blue-400/70 rounded-l-sm" style={{ left: `${pct(s.start)}%`, width: `${100 - pct(s.start)}%` }} />
            <span className="absolute top-0 bottom-0 bg-blue-400/70 rounded-r-sm" style={{ left: 0, width: `${pct(s.end)}%` }} />
          </>
        )}
        <span
          title={`لحظة التسليم — ${s.handover}`}
          className="absolute top-0 bottom-0 w-[2px] bg-amber-500"
          style={{ left: `${pct(s.handover)}%` }}
        />
      </div>
      <div dir="ltr" className="flex items-center justify-between mt-0.5 text-[8px] num text-slate-400 leading-none">
        <span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>24:00</span>
      </div>
    </div>
  )
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [shifts, setShifts] = useState<ShiftType[]>(SHIFT_TYPES)
  const [selectedCode, setSelectedCode] = useState<string>(SHIFT_TYPES[0].code)
  const [siteFilter, setSiteFilter] = useState<string>('ALL')
  const [modal, setModal] = useState<{ open: boolean; mode: 'add' | 'edit'; form: FormState; error: string | null }>({
    open: false, mode: 'add', form: emptyForm, error: null,
  })
  const [confirm, setConfirm] = useState<string | null>(null)

  useEffect(() => {
    if (!confirm) return
    const t = setTimeout(() => setConfirm(null), 2400)
    return () => clearTimeout(t)
  }, [confirm])

  const filtered = useMemo(
    () => (siteFilter === 'ALL' ? shifts : shifts.filter((s) => s.siteId === siteFilter || s.siteId === null)),
    [shifts, siteFilter],
  )
  const selected = shifts.find((s) => s.code === selectedCode) ?? shifts[0]

  const openAdd = () => setModal({ open: true, mode: 'add', form: emptyForm, error: null })
  const openEdit = (s: ShiftType) => setModal({ open: true, mode: 'edit', form: formFromShift(s), error: null })
  const closeModal = () => setModal((m) => ({ ...m, open: false }))

  const setForm = (patch: Partial<FormState>) => setModal((m) => ({ ...m, form: { ...m.form, ...patch }, error: null }))

  const computedHours = modal.form.start && modal.form.end ? windowHours(modal.form.start, modal.form.end) : 0
  const enteredHours = Number(modal.form.nominalHours || 0)
  const hoursMismatch = Math.abs(computedHours - enteredHours) > 0.01
  const crossesPreview = modal.form.start && modal.form.end ? derivesCrossing(modal.form.start, modal.form.end) : false

  const save = () => {
    const f = modal.form
    if (!f.code.trim() || !f.name.trim()) return setModal((m) => ({ ...m, error: 'الكود والاسم إلزاميان' }))
    if (modal.mode === 'add' && shifts.some((s) => s.code === f.code.trim()))
      return setModal((m) => ({ ...m, error: 'هذا الكود مستخدم لنوع شفت آخر' }))
    if (hoursMismatch) return setModal((m) => ({ ...m, error: `الساعات الاسمية لا تطابق النافذة — المحسوب ${computedHours.toFixed(1)} ساعة` }))
    const next: ShiftType = {
      code: f.code.trim(), name: f.name.trim(), start: f.start, end: f.end,
      crossesMidnight: crossesPreview, nominalHours: enteredHours, handover: f.handover,
      siteId: f.siteId || null,
    }
    setShifts((prev) => (modal.mode === 'add' ? [...prev, next] : prev.map((s) => (s.code === next.code ? next : s))))
    setSelectedCode(next.code)
    closeModal()
    setConfirm(`تم حفظ «${next.name}»`)
  }

  const cols: Col<ShiftType>[] = [
    {
      key: 'code', header: 'الكود', width: '90px',
      render: (s) => <Code className="font-bold text-blue-700">{s.code}</Code>,
    },
    {
      key: 'name', header: 'الاسم', width: '160px',
      render: (s) => (
        <div>
          <div className="font-bold text-slate-800">{s.name}</div>
          <div className="text-[10px] text-slate-400">{s.siteId ? siteById(s.siteId).name : 'كل المواقع'}</div>
        </div>
      ),
    },
    {
      key: 'window', header: 'النافذة الزمنية', sub: '00:00 → 24:00', width: '250px',
      render: (s) => <TimelineBar s={s} />,
    },
    {
      key: 'crosses', header: 'يعبر منتصف الليل', width: '110px', align: 'center',
      render: (s) => s.crossesMidnight ? <Badge tone="purple" dot>نعم — BR-5</Badge> : <Badge tone="slate">لا</Badge>,
    },
    {
      key: 'hours', header: arSub('الساعات الاسمية', 'ساعة'), numeric: true, width: '90px',
      render: (s) => <Num value={s.nominalHours} kind="hours" bold />,
    },
    {
      key: 'handover', header: 'لحظة التسليم', sub: 'HH:MM', width: '90px',
      render: (s) => <Code className="text-amber-600 font-bold">{s.handover}</Code>,
    },
    {
      key: 'consumers', header: 'الأنماط المستهلِكة', width: '90px', align: 'center',
      render: (s) => <Badge tone="cyan"><Num value={patternsUsing(s).length} kind="int" /> نمط</Badge>,
    },
    {
      key: 'act', header: '', width: '40px', align: 'center',
      render: (s) => <IconButton icon={<Pencil className="w-3.5 h-3.5" />} onClick={(e) => { e.stopPropagation(); openEdit(s) }} />,
    },
  ]

  return (
    <Page
      screen={screen}
      icon={<Clock className="w-4 h-4" />}
      actions={
        <>
          {confirm && <span className="text-emerald-600 text-[11px] font-bold flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5" />{confirm}</span>}
          <Button variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={openAdd}>إضافة نوع شفت</Button>
        </>
      }
      toolbar={
        <Control label="الموقع">
          <ControlSelect value={siteFilter} onChange={(e) => setSiteFilter(e.target.value)}>
            <option value="ALL">كل المواقع</option>
            {SITES.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </ControlSelect>
        </Control>
      }
    >
      <div className="grid grid-cols-1 xl:grid-cols-[1fr_320px] gap-3 flex-1 min-h-0">
        <Card title="أنواع الشفتات" icon={<Clock className="w-3.5 h-3.5" />} refId="FR-ROS-3a" dense className="min-h-0" bodyClass="flex-1 min-h-0 overflow-auto" footer={
          <span className="text-[10px] text-slate-500">محسوب عن <span className="num font-bold text-slate-700">{filtered.length}</span> نوع شفت</span>
        }>
          <DataTable
            cols={cols}
            rows={filtered}
            rowKey={(s) => s.code}
            selectedKey={selectedCode}
            onRowClick={(s) => setSelectedCode(s.code)}
            countLabel="نوع شفت"
          />
        </Card>

        <div className="flex flex-col gap-3 min-h-0">
          <Card title={`تفاصيل — ${selected.name}`} icon={<AlertTriangle className="w-3.5 h-3.5" />} refId="BR-5" className="shrink-0">
            <div className="space-y-2">
              <TimelineBar s={selected} />
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div><span className="text-slate-400">النافذة: </span><Code className="font-bold">{selected.start}–{selected.end}</Code></div>
                <div><span className="text-slate-400">الساعات الاسمية: </span><Num value={selected.nominalHours} kind="hours" bold /></div>
                <div><span className="text-slate-400">لحظة التسليم: </span><Code className="font-bold text-amber-600">{selected.handover}</Code></div>
                <div><span className="text-slate-400">النطاق: </span><span className="font-bold text-slate-700">{selected.siteId ? siteById(selected.siteId).name : 'كل المواقع'}</span></div>
              </div>
              <p className="text-[10px] text-slate-500 leading-relaxed">
                لحظة التسليم تقرر أي يوم يملك الشفت العابر لمنتصف الليل (BR-5). إذا وقعت اللحظة داخل نافذة الشفت التالي يُقسَّم اليوم تناسبياً؛ إن وقعت على حافة النافذة يُنقل الشفت كاملاً — §5.2.1.
              </p>
            </div>
          </Card>

          <Card title="يُستهلك بواسطة" icon={<Wand2 className="w-3.5 h-3.5" />} className="flex-1 min-h-0" bodyClass="flex-1 min-h-0 overflow-auto space-y-2">
            {cyclesUsing(selected).length === 0 && <p className="text-[11px] text-slate-400">لا توجد دورات تستهلك هذا النوع حالياً.</p>}
            {cyclesUsing(selected).map((c) => (
              <div key={c.code} className="border border-slate-200 rounded p-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-slate-700">{c.name}</span>
                  <Code className="text-[10px] text-slate-400">{c.code}</Code>
                </div>
                <div className="flex flex-wrap gap-1 mt-1.5">
                  {PATTERNS.filter((p) => p.cycleCode === c.code).map((p) => (
                    <Badge key={p.code} tone={p.origin === 'مولَّد' ? 'blue' : 'purple'}>{p.name} · <Num value={p.members} kind="int" /></Badge>
                  ))}
                </div>
              </div>
            ))}
          </Card>
        </div>
      </div>

      <Modal
        open={modal.open}
        onClose={closeModal}
        title={modal.mode === 'add' ? 'إضافة نوع شفت' : `تحرير — ${modal.form.name}`}
        icon={<Clock className="w-4 h-4" />}
        refId="FR-ROS-3a"
        footer={
          <>
            <Button variant="ghost" onClick={closeModal}>إلغاء</Button>
            <Button variant="primary" onClick={save} disabled={hoursMismatch}>حفظ</Button>
          </>
        }
      >
        <div className="grid grid-cols-2 gap-3">
          <Field label="الكود" required>
            <Input value={modal.form.code} disabled={modal.mode === 'edit'} onChange={(e) => setForm({ code: e.target.value.toUpperCase() })} placeholder="SH-XX" numeric />
          </Field>
          <Field label="الاسم" required>
            <Input value={modal.form.name} onChange={(e) => setForm({ name: e.target.value })} placeholder="مثال: نهاري 8 ساعات" />
          </Field>
          <Field label="بداية النافذة" required>
            <Input type="time" value={modal.form.start} onChange={(e) => setForm({ start: e.target.value })} numeric />
          </Field>
          <Field label="نهاية النافذة" required>
            <Input type="time" value={modal.form.end} onChange={(e) => setForm({ end: e.target.value })} numeric />
          </Field>
          <Field label="لحظة التسليم" hint="تقرر أي يوم يملك الشفت العابر (BR-5)">
            <Input type="time" value={modal.form.handover} onChange={(e) => setForm({ handover: e.target.value })} numeric />
          </Field>
          <Field label="نطاق الموقع">
            <Select value={modal.form.siteId} onChange={(e) => setForm({ siteId: e.target.value })}>
              <option value="">كل المواقع</option>
              {SITES.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
          </Field>
          <Field label="الساعات الاسمية" required error={hoursMismatch ? `لا تطابق النافذة — المحسوب ${computedHours.toFixed(1)} ساعة` : undefined}>
            <Input numeric value={modal.form.nominalHours} onChange={(e) => setForm({ nominalHours: e.target.value })} />
          </Field>
          <ReadOnly label="يعبر منتصف الليل (محسوب من النافذة)" value={crossesPreview ? <Badge tone="purple">نعم</Badge> : <Badge tone="slate">لا</Badge>} />
        </div>
        {hoursMismatch && (
          <div className="flex items-center justify-between bg-amber-50 border border-amber-300 rounded p-2 text-[11px] text-amber-900">
            <span className="flex items-center gap-1.5"><AlertTriangle className="w-3.5 h-3.5" /> الساعات الاسمية المُدخلة لا تطابق النافذة الزمنية.</span>
            <button className="font-bold underline" onClick={() => setForm({ nominalHours: computedHours.toFixed(1) })}>تصحيح تلقائي إلى {computedHours.toFixed(1)}</button>
          </div>
        )}
        {modal.error && <div className="text-[11px] text-red-600 font-semibold">{modal.error}</div>}
      </Modal>
    </Page>
  )
}
