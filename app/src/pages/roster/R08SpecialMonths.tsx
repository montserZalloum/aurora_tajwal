import { useEffect, useMemo, useState } from 'react'
import { CalendarClock, Plus, Pencil, AlertTriangle, CheckCircle2, Scale } from 'lucide-react'
import { Page, Control } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag } from '../../ui/Badge'
import { Button, IconButton } from '../../ui/Button'
import { Field, Input, Select, ReadOnly } from '../../ui/Field'
import { Segmented } from '../../ui/Tabs'
import { Modal } from '../../ui/Modal'
import { SPECIAL_MONTHS, PATTERNS, type SpecialMonth } from '../../data/roster'
import { SITES, siteById } from '../../data/core'
import type { ScreenDef } from '../../nav/screens'

/** Arabic secondary header line. `DataTable`'s own `sub` slot is `num` + `tracking-wider`,
 *  which is Latin-only per PRD §6.0(4) — Arabic sub-labels go through this instead. */
const arSub = (main: string, sub: string) => (
  <>{main}<span className="block text-[9px] text-slate-400 font-normal">{sub}</span></>
)

/** Representative billing-hour rate (JOD/h) — same magnitude R-10's roster
 *  variance report prices its gap at, kept consistent across the module. */
const HOUR_RATE = 3.4

const memberCount = (patternCode: string) => PATTERNS.find((p) => p.code === patternCode)?.members ?? 0
const gapHours = (r: Pick<SpecialMonth, 'payrollFace' | 'billingFace'>) => r.billingFace - r.payrollFace
const gapPriced = (r: SpecialMonth) => gapHours(r) * memberCount(r.patternCode) * HOUR_RATE
const gapPct = (r: SpecialMonth) => (r.payrollFace === 0 ? 0 : (Math.abs(gapHours(r)) / r.payrollFace) * 100)

type FormState = {
  id: string
  month: string
  siteId: string
  patternCode: string
  mode: SpecialMonth['mode']
  valueInput: string
  payrollFace: string
  billingFace: string
  note: string
}

function formFromRecord(r: SpecialMonth): FormState {
  return {
    id: r.id, month: r.month, siteId: r.siteId, patternCode: r.patternCode, mode: r.mode,
    valueInput: r.mode === 'نسبة' ? String(+(r.value * 100).toFixed(1)) : String(r.value),
    payrollFace: String(r.payrollFace), billingFace: String(r.billingFace), note: r.note,
  }
}

const nextId = (rows: SpecialMonth[]) => {
  const max = Math.max(...rows.map((s) => Number(s.id.split('-')[1]) || 0))
  return `SM-${String(max + 1).padStart(2, '0')}`
}

function emptyForm(existing: SpecialMonth[]): FormState {
  const site = SITES[0]
  const pattern = PATTERNS.find((p) => p.siteId === site.id)!
  return { id: nextId(existing), month: '', siteId: site.id, patternCode: pattern.code, mode: 'قيمة', valueInput: '', payrollFace: '', billingFace: '', note: '' }
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [rows, setRows] = useState<SpecialMonth[]>(SPECIAL_MONTHS)
  const [tolerance, setTolerance] = useState('5')
  const [modal, setModal] = useState<{ open: boolean; mode: 'add' | 'edit'; form: FormState; error: string | null }>({
    open: false, mode: 'add', form: emptyForm(SPECIAL_MONTHS), error: null,
  })
  const [confirm, setConfirm] = useState<string | null>(null)

  useEffect(() => {
    if (!confirm) return
    const t = setTimeout(() => setConfirm(null), 2400)
    return () => clearTimeout(t)
  }, [confirm])

  const tol = Number(tolerance) || 0
  const flagged = useMemo(() => rows.filter((r) => gapPct(r) > tol), [rows, tol])
  const totalGapHours = rows.reduce((s, r) => s + gapHours(r), 0)
  const totalGapPriced = rows.reduce((s, r) => s + gapPriced(r), 0)

  const openAdd = () => setModal({ open: true, mode: 'add', form: emptyForm(rows), error: null })
  const openEdit = (r: SpecialMonth) => setModal({ open: true, mode: 'edit', form: formFromRecord(r), error: null })
  const closeModal = () => setModal((m) => ({ ...m, open: false }))
  const setForm = (patch: Partial<FormState>) => setModal((m) => ({ ...m, form: { ...m.form, ...patch }, error: null }))

  const patternsForSite = PATTERNS.filter((p) => p.siteId === modal.form.siteId)
  const previewPayroll = Number(modal.form.payrollFace || 0)
  const previewBilling = Number(modal.form.billingFace || 0)
  const previewGap = previewBilling - previewPayroll
  const previewMembers = memberCount(modal.form.patternCode)
  const previewPriced = previewGap * previewMembers * HOUR_RATE
  const previewPct = previewPayroll === 0 ? 0 : (Math.abs(previewGap) / previewPayroll) * 100
  const previewOverTolerance = previewPct > tol

  const save = () => {
    const f = modal.form
    if (!f.month.trim()) return setModal((m) => ({ ...m, error: 'الشهر إلزامي' }))
    if (!f.payrollFace || !f.billingFace) return setModal((m) => ({ ...m, error: 'وجها الرواتب والفوترة إلزاميان' }))
    const value = f.mode === 'نسبة' ? Number(f.valueInput) / 100 : Number(f.valueInput)
    if (!f.valueInput || Number.isNaN(value)) return setModal((m) => ({ ...m, error: 'القيمة غير صالحة' }))
    const next: SpecialMonth = {
      id: f.id, month: f.month.trim(), siteId: f.siteId, patternCode: f.patternCode, mode: f.mode,
      value, payrollFace: previewPayroll, billingFace: previewBilling, note: f.note.trim(),
    }
    setRows((prev) => (modal.mode === 'add' ? [...prev, next] : prev.map((r) => (r.id === next.id ? next : r))))
    closeModal()
    setConfirm(`تم حفظ سجل «${next.month}»`)
  }

  const cols: Col<SpecialMonth>[] = [
    { key: 'month', header: 'الشهر', width: '100px', render: (r) => <span className="font-bold text-slate-800">{r.month}</span> },
    { key: 'site', header: 'الموقع', width: '110px', render: (r) => <Badge tone={siteById(r.siteId).tone}>{siteById(r.siteId).name}</Badge> },
    {
      key: 'pattern', header: 'النمط', width: '170px',
      render: (r) => { const p = PATTERNS.find((x) => x.code === r.patternCode); return <div><div className="font-bold text-slate-700 text-[11px]">{p?.name ?? r.patternCode}</div><Code className="text-[10px] text-slate-400">{r.patternCode}</Code></div> },
    },
    { key: 'mode', header: 'الوضع', width: '70px', align: 'center', render: (r) => <Badge tone={r.mode === 'نسبة' ? 'cyan' : 'blue'}>{r.mode}</Badge> },
    {
      key: 'value', header: 'القيمة', numeric: true, width: '80px',
      render: (r) => r.mode === 'نسبة' ? <Num value={r.value * 100} kind="num" dp={1} suffix="%" bold /> : <Num value={r.value} kind="hours" bold />,
    },
    { key: 'payroll', header: arSub('وجه الرواتب', 'ساعة'), numeric: true, width: '90px', render: (r) => <Num value={r.payrollFace} kind="hours" bold tone="good" /> },
    { key: 'billing', header: arSub('وجه الفوترة', 'ساعة'), numeric: true, width: '90px', render: (r) => <Num value={r.billingFace} kind="hours" bold tone="total" /> },
    {
      key: 'gap', header: arSub('الفارق', 'ساعة'), numeric: true, width: '80px',
      render: (r) => <Num value={gapHours(r)} kind="hours" bold tone={gapHours(r) === 0 ? 'muted' : gapHours(r) < 0 ? 'bad' : 'total'} />,
      total: (rs) => <Num value={rs.reduce((s, r) => s + gapHours(r), 0)} kind="hours" tone="total" />,
    },
    {
      key: 'priced', header: arSub('الفارق مسعّراً', 'د.أ'), numeric: true, width: '100px',
      render: (r) => <Num value={gapPriced(r)} kind="money" bold tone={gapPriced(r) < 0 ? 'bad' : 'auto'} />,
      total: (rs) => <Num value={rs.reduce((s, r) => s + gapPriced(r), 0)} kind="money" tone="total" />,
    },
    {
      key: 'flag', header: 'ضمن التفاوت', width: '90px', align: 'center',
      render: (r) => gapPct(r) > tol ? <Badge tone="red" dot>تجاوز <Num value={tol} kind="int" />%</Badge> : <Badge tone="emerald">ضمن الحد</Badge>,
    },
    { key: 'act', header: '', width: '36px', align: 'center', render: (r) => <IconButton icon={<Pencil className="w-3.5 h-3.5" />} onClick={(e) => { e.stopPropagation(); openEdit(r) }} /> },
  ]

  return (
    <Page
      screen={screen}
      icon={<CalendarClock className="w-4 h-4" />}
      actions={
        <>
          {confirm && <span className="text-emerald-600 text-[11px] font-bold flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5" />{confirm}</span>}
          <Button variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={openAdd}>إضافة شهر خاص</Button>
        </>
      }
      toolbar={
        <Control label="تفاوت الإنذار">
          <input
            type="number" min={0} max={100} value={tolerance} onChange={(e) => setTolerance(e.target.value)}
            className="num text-[11px] font-bold bg-transparent border-0 focus:ring-0 focus:outline-none text-slate-800 p-0 w-10 cursor-text"
          />
          <span className="text-[10px] text-slate-400">%</span>
        </Control>
      }
    >
      <div className="grid grid-cols-4 gap-3 shrink-0">
        <KpiCard label="سجلات الأشهر الخاصة" value={<Num value={rows.length} kind="int" />} icon={<CalendarClock className="w-4 h-4" />} tone="blue" context="عبر كل المواقع" />
        <KpiCard label="صافي الفارق" value={<Num value={totalGapHours} kind="hours" tone="auto" />} icon={<Scale className="w-4 h-4" />} tone={totalGapHours < 0 ? 'red' : 'amber'} context="وجه الفوترة − وجه الرواتب" />
        <KpiCard label="الفارق مسعّراً" value={<Num value={totalGapPriced} kind="money" tone="auto" />} icon={<Scale className="w-4 h-4" />} tone={totalGapPriced < 0 ? 'red' : 'emerald'} context={<span>بمعدل <Num value={HOUR_RATE} kind="money" dp={3} /> د.أ/ساعة</span>} />
        <KpiCard label="متجاوز التفاوت" value={<Num value={flagged.length} kind="int" tone={flagged.length ? 'bad' : 'good'} />} icon={<AlertTriangle className="w-4 h-4" />} tone={flagged.length ? 'red' : 'slate'} context={<span>حد <Num value={tol} kind="int" />%</span>} />
      </div>

      <Callout className="shrink-0" tone="amber" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="لماذا الوجهان مختلفان" right={<RefTag>FR-ROS-5a · §5.2.4</RefTag>}>
        وجه الرواتب هو ما يُحتسب للموظف (الساعات المخفَّضة تُحتسب يوماً كاملاً)، ووجه الفوترة هو ما يُحاسَب عليه العميل — وقد يرفض العميل التخفيض. الفارق بين الوجهين يظهر كبند مستقل في تقرير الربحية B-4 بدل أن يبقى مطموراً.
      </Callout>

      <Card title="سجل الأشهر الخاصة" icon={<CalendarClock className="w-3.5 h-3.5" />} refId="FR-ROS-5a" dense className="flex-1 min-h-0" bodyClass="flex-1 min-h-0 overflow-auto">
        <DataTable cols={cols} rows={rows} rowKey={(r) => r.id} footer countLabel="سجل" rowTone={(r) => (gapPct(r) > tol ? 'warn' : undefined)} />
      </Card>

      <Modal
        open={modal.open}
        onClose={closeModal}
        title={modal.mode === 'add' ? 'إضافة شهر خاص' : `تحرير — ${modal.form.month}`}
        icon={<CalendarClock className="w-4 h-4" />}
        refId="FR-ROS-5a"
        footer={<><Button variant="ghost" onClick={closeModal}>إلغاء</Button><Button variant="primary" onClick={save}>حفظ</Button></>}
      >
        <div className="grid grid-cols-2 gap-3">
          <Field label="الشهر" required hint="مثال: رمضان 2026">
            <Input value={modal.form.month} onChange={(e) => setForm({ month: e.target.value })} placeholder="آذار 2026" />
          </Field>
          <Field label="الموقع" required>
            <Select value={modal.form.siteId} onChange={(e) => { const siteId = e.target.value; const p = PATTERNS.find((x) => x.siteId === siteId); setForm({ siteId, patternCode: p?.code ?? '' }) }}>
              {SITES.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
          </Field>
          <Field label="النمط" required className="col-span-2">
            <Select value={modal.form.patternCode} onChange={(e) => setForm({ patternCode: e.target.value })}>
              {patternsForSite.map((p) => <option key={p.code} value={p.code}>{p.name} ({p.code})</option>)}
            </Select>
          </Field>
          <Field label="الوضع" required>
            <Segmented
              value={modal.form.mode}
              onChange={(v) => setForm({ mode: v })}
              options={[{ value: 'قيمة', label: 'قيمة (ساعات)' }, { value: 'نسبة', label: 'نسبة (%)' }]}
            />
          </Field>
          <Field label={modal.form.mode === 'نسبة' ? 'النسبة %' : 'القيمة (ساعات)'} required hint={modal.form.mode === 'نسبة' ? 'مثال: 92 تعني 92% من المطلوب المعياري' : undefined}>
            <Input numeric value={modal.form.valueInput} onChange={(e) => setForm({ valueInput: e.target.value })} />
          </Field>
          <Field label="وجه الرواتب" required hint="الساعات المُحتسبة للموظف">
            <Input numeric value={modal.form.payrollFace} onChange={(e) => setForm({ payrollFace: e.target.value })} />
          </Field>
          <Field label="وجه الفوترة" required hint="الساعات المُحاسَب عليها العميل">
            <Input numeric value={modal.form.billingFace} onChange={(e) => setForm({ billingFace: e.target.value })} />
          </Field>
          <ReadOnly label="الفارق" value={<Num value={previewGap} kind="hours" tone="auto" bold />} />
          <ReadOnly label="الفارق مسعّراً" value={<Num value={previewPriced} kind="money" tone="auto" bold />} />
          <Field label="ملاحظة" className="col-span-2">
            <Input value={modal.form.note} onChange={(e) => setForm({ note: e.target.value })} placeholder="سبب الشهر الخاص" />
          </Field>
        </div>
        {previewOverTolerance && (
          <div className="flex items-center gap-1.5 bg-amber-50 border border-amber-300 rounded p-2 text-[11px] text-amber-900">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" /> الفارق بين الوجهين <Num value={previewPct} kind="num" dp={1} bold />% — يتجاوز حد التفاوت المُعرَّف (<Num value={tol} kind="int" />%).
          </div>
        )}
        {modal.error && <div className="text-[11px] text-red-600 font-semibold">{modal.error}</div>}
      </Modal>
    </Page>
  )
}
