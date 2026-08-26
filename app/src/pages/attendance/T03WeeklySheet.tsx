import { useEffect, useMemo, useState } from 'react'
import {
  CalendarRange, ChevronRight, ChevronLeft, Sparkles, CheckCheck, Unlock, CheckCircle2,
  FileWarning, Check, FileSignature, Sliders,
} from 'lucide-react'
import { Page, Control, ControlSelect } from '../../ui/Page'
import { Card, Callout } from '../../ui/Card'
import { DataTable, type Col } from '../../ui/DataTable'
import { Num } from '../../ui/Num'
import { Badge, StatusDot } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Field, Input, Select, Textarea, Stat } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import type { ScreenDef } from '../../nav/screens'
import { buildGridRows, KIND_TINT, SOURCE_UNDERLINE, type DayKind, type SourceFlag, type GridRow } from '../../data/attendance'
import { SITES, REASON_CODES, USERS } from '../../data/core'
import { cn } from '../../lib/utils'
import { fmtDate, dayOfWeekAr } from '../../lib/format'

/* ---------------------------------------------------------------------- */
/* Module-level fake data (T-3 only) — deterministic, built on the shared */
/* roster generator so it lines up with T-2's department/roster.          */
/* ---------------------------------------------------------------------- */

const SITE = SITES.find((s) => s.id === 'JPMC')!
const DEPARTMENTS = SITE.departments
const NOMINAL_HOURS = 12
const SHIFT_LABEL: Record<string, string> = {
  'التعدين — شفت A': 'صباحي · 06:00–18:00 · 12 ساعة',
  'التعدين — شفت B': 'مسائي · 18:00–06:00 · 12 ساعة',
  'الصيانة المركزية': 'صباحي · 06:00–18:00 · 12 ساعة',
  'السلامة العامة': 'صباحي · 06:00–18:00 · 12 ساعة',
  'الخدمات الفندقية': 'صباحي · 06:00–18:00 · 12 ساعة',
}
const SUPERVISOR = USERS.find((u) => u.id === 'U-112')?.name ?? 'م. خلدون المجالي'
const REASON_ATT = REASON_CODES.filter((r) => r.applies === 'تعديل دوام')

function addDaysIso(iso: string, delta: number) {
  const dt = new Date(iso + 'T00:00:00')
  dt.setDate(dt.getDate() + delta)
  return dt.toISOString().slice(0, 10)
}
function ym(iso: string) { return iso.slice(0, 7) }
function dm(iso: string) { return `${iso.slice(8, 10)}/${iso.slice(5, 7)}` }

type Override = { hours: number; touched: boolean; reasonCode?: string; note?: string }

type DayEntry = {
  iso: string
  kind: DayKind
  hours: number
  touched: boolean
  sourceLabel: SourceFlag | undefined
  needsLoad: boolean
  exception: boolean
}

type WeekRow = {
  contractId: string
  jobNo: string
  name: string
  jobTitle: string
  multiContract: boolean
  days: DayEntry[]
  weekTotal: number
}

function buildWeekRows(
  identity: GridRow[], weekDates: string[], gridByMonth: Map<string, GridRow[]>,
  overrides: Record<string, Override>, weekSuggestedLoaded: boolean,
): WeekRow[] {
  return identity.map((idRow) => {
    const days: DayEntry[] = weekDates.map((iso) => {
      const monthRows = gridByMonth.get(ym(iso)) ?? []
      const mrow = monthRows.find((m) => m.contractId === idRow.contractId)
      const dayNum = Number(iso.slice(8, 10))
      const cell = mrow?.days[dayNum - 1]
      const kind: DayKind = cell?.kind ?? 'عمل'
      const baseHours = cell?.hours ?? null
      const baseSource: SourceFlag = cell?.source ?? 'آلي'
      const key = `${idRow.contractId}:${iso}`
      const ov = overrides[key]
      const needsLoad = baseHours === null && !ov
      const hours = ov?.hours ?? (baseHours ?? (weekSuggestedLoaded && kind === 'عمل' ? NOMINAL_HOURS : 0))
      const touched = ov?.touched ?? false
      const sourceLabel: SourceFlag | undefined = touched ? 'يدوي' : needsLoad ? undefined : baseHours === null ? 'مقترح' : baseSource
      const exception = kind === 'غياب' || kind === 'خارج الروستر' || needsLoad || (kind === 'عمل' && hours > NOMINAL_HOURS)
      return { iso, kind, hours, touched, sourceLabel, needsLoad, exception }
    })
    return {
      contractId: idRow.contractId, jobNo: idRow.jobNo, name: idRow.name, jobTitle: idRow.jobTitle,
      multiContract: idRow.alerts.some((a) => a.includes('عقود')),
      days, weekTotal: +days.reduce((s, d) => s + d.hours, 0).toFixed(2),
    }
  })
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [dept, setDept] = useState(DEPARTMENTS[0])
  const [weekStart, setWeekStart] = useState('2026-08-16') // Sunday
  const [exceptionsOnly, setExceptionsOnly] = useState(false)
  const [overrides, setOverrides] = useState<Record<string, Override>>({})
  const [weekSuggestedLoaded, setWeekSuggestedLoaded] = useState(false)
  const [signed, setSigned] = useState(false)
  const [signedBy, setSignedBy] = useState('')
  const [signOffOpen, setSignOffOpen] = useState(false)
  const [supName, setSupName] = useState(SUPERVISOR)
  const [supPin, setSupPin] = useState('1234')
  const [editing, setEditing] = useState<{ contractId: string; iso: string; name: string; jobTitle: string } | null>(null)
  const [editHours, setEditHours] = useState('0')
  const [editReason, setEditReason] = useState(REASON_ATT[0].code)
  const [editNote, setEditNote] = useState('')
  const [toast, setToast] = useState('')

  const weekDates = useMemo(() => Array.from({ length: 7 }, (_, i) => addDaysIso(weekStart, i)), [weekStart])
  const monthsNeeded = useMemo(() => Array.from(new Set(weekDates.map(ym))), [weekDates])

  const gridByMonth = useMemo(() => {
    const map = new Map<string, GridRow[]>()
    for (const key of monthsNeeded) {
      const [y, m] = key.split('-').map(Number)
      map.set(key, buildGridRows('JPMC', dept, y, m))
    }
    return map
  }, [dept, monthsNeeded])

  const identity = gridByMonth.get(ym(weekDates[0])) ?? []

  useEffect(() => {
    setOverrides({})
    setWeekSuggestedLoaded(false)
    setSigned(false)
    setSignedBy('')
  }, [dept, weekStart])

  const weekRows = useMemo(
    () => buildWeekRows(identity, weekDates, gridByMonth, overrides, weekSuggestedLoaded),
    [identity, weekDates, gridByMonth, overrides, weekSuggestedLoaded],
  )
  const visibleRows = exceptionsOnly ? weekRows.filter((r) => r.days.some((d) => d.exception)) : weekRows

  const absentDays = weekRows.reduce((s, r) => s + r.days.filter((d) => d.kind === 'غياب').length, 0)
  const leaveDays = weekRows.reduce((s, r) => s + r.days.filter((d) => d.kind === 'إجازة معتمدة').length, 0)
  const exceptionCells = weekRows.reduce((s, r) => s + r.days.filter((d) => d.exception).length, 0)
  const weekHours = weekRows.reduce((s, r) => s + r.weekTotal, 0)

  function flash(msg: string) {
    setToast(msg)
    window.setTimeout(() => setToast(''), 2600)
  }
  function changeWeek(delta: number) { setWeekStart((w) => addDaysIso(w, delta * 7)) }
  function applySuggestedFill() {
    setWeekSuggestedLoaded(true)
    flash('تم تحميل ساعات الشفت المقترحة لكافة الأيام غير المسجَّلة هذا الأسبوع.')
  }

  function openEditor(contractId: string, iso: string, row: WeekRow) {
    if (signed) return
    const d = row.days.find((x) => x.iso === iso)
    if (!d || d.kind === 'إجازة معتمدة') return
    setEditing({ contractId, iso, name: row.name, jobTitle: row.jobTitle })
    setEditHours(d.hours.toFixed(2))
    const key = `${contractId}:${iso}`
    setEditReason(overrides[key]?.reasonCode ?? REASON_ATT[0].code)
    setEditNote(overrides[key]?.note ?? '')
  }
  function saveEditor() {
    if (!editing) return
    const h = parseFloat(editHours) || 0
    const key = `${editing.contractId}:${editing.iso}`
    setOverrides((prev) => ({ ...prev, [key]: { hours: h, touched: true, reasonCode: editReason, note: editNote } }))
    flash('تم تثبيت التعديل وربطه بسجل التدقيق (BR-16).')
    setEditing(null)
  }
  function confirmSignOff() {
    setSigned(true)
    setSignedBy(supName)
    setSignOffOpen(false)
    flash('تم اعتماد الكشف الأسبوعي وترحيله لمحطة اعتماد ممثل العميل.')
  }

  const totalCol: Col<WeekRow> = {
    key: 'total', header: 'إجمالي الأسبوع', align: 'center', width: '112px',
    className: 'bg-blue-50/30', headClass: 'bg-blue-50/60 text-blue-900',
    total: (rows) => (
      <span className="flex flex-col items-center leading-tight">
        <Num kind="hours" tone="total" value={rows.reduce((s, r) => s + r.weekTotal, 0)} suffix=" h" />
        <span className="text-[9px] text-slate-500 font-normal">عن <span className="num">{rows.length}</span> عامل</span>
      </span>
    ),
    render: (r) => <Num kind="hours" tone="total" value={r.weekTotal} bold />,
  }

  const dayCols: Col<WeekRow>[] = weekDates.map((iso, idx) => ({
    key: `day-${idx}`,
    header: (
      <div className="text-center leading-tight">
        <div className="text-slate-600 font-semibold">{dayOfWeekAr(iso)}</div>
        <div className="num text-[9px] text-slate-400">{dm(iso)}</div>
      </div>
    ),
    align: 'center',
    width: '92px',
    total: (rows) => <Num kind="hours" tone="total" value={rows.reduce((s, r) => s + r.days[idx].hours, 0)} />,
    render: (r) => {
      const d = r.days[idx]
      const cellLocked = signed || d.kind === 'إجازة معتمدة'
      return (
        <button
          type="button"
          disabled={cellLocked}
          onClick={() => openEditor(r.contractId, d.iso, r)}
          title={d.kind === 'إجازة معتمدة' ? 'إجازة معتمدة — مقفل' : signed ? 'الكشف موقَّع' : 'اضغط للتعديل'}
          className={cn(
            'relative w-full min-h-[44px] rounded flex items-center justify-center transition',
            KIND_TINT[d.kind] || '',
            d.sourceLabel ? SOURCE_UNDERLINE[d.sourceLabel] : 'border-b border-dotted border-slate-300',
            cellLocked ? 'opacity-60 cursor-not-allowed' : 'hover:ring-1 hover:ring-inset hover:ring-blue-300 cursor-pointer',
          )}
        >
          {d.touched && (
            <span className="absolute top-0 right-0 w-0 h-0 border-t-[7px] border-l-[7px] border-t-amber-600 border-l-transparent" />
          )}
          {d.needsLoad ? (
            <span className="num text-[11px] text-slate-300">—</span>
          ) : (
            <Num kind="hours" value={d.hours} tone={d.kind === 'غياب' ? 'bad' : d.hours === 0 ? 'muted' : 'plain'} className="text-[12px]" />
          )}
        </button>
      )
    },
  }))

  const nameCol: Col<WeekRow> = {
    key: 'name', header: 'اسم الموظف والمسمى الوظيفي', width: '180px', sticky: true,
    render: (r) => (
      <div>
        <div className="font-bold text-slate-800 flex items-center gap-1.5">
          <span>{r.name}</span>
          {r.multiContract && <Badge tone="purple">عقد متزامن</Badge>}
        </div>
        <div className="text-[10px] text-slate-500">{r.jobTitle}</div>
      </div>
    ),
  }

  const cols: Col<WeekRow>[] = [totalCol, ...dayCols, nameCol]
  const editingReasonMeta = REASON_ATT.find((r) => r.code === editReason)

  return (
    <Page
      screen={screen}
      icon={<CalendarRange className="w-4 h-4" />}
      actions={signed ? (
        <div className="flex items-center gap-2">
          <Badge tone="emerald" dot>موقَّع — {signedBy}</Badge>
          <Button variant="ghost" touch icon={<Unlock className="w-4 h-4" />} onClick={() => setSigned(false)}>إعادة فتح</Button>
        </div>
      ) : (
        <Button variant="primary" touch icon={<CheckCheck className="w-4 h-4" />} onClick={() => setSignOffOpen(true)}>
          اعتماد وتوقيع الكشف الأسبوعي
        </Button>
      )}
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

          <Control label="القسم">
            <ControlSelect value={dept} onChange={(e) => setDept(e.target.value)}>
              {DEPARTMENTS.map((d) => <option key={d} value={d}>{d}</option>)}
            </ControlSelect>
          </Control>

          <Control label="الشفت المعتمد"><span className="num font-bold text-blue-800">{SHIFT_LABEL[dept]}</span></Control>
          <Control label="الموقع"><span className="font-bold text-slate-800">{SITE.name}</span></Control>
          <Control label="المشرف المسؤول"><span className="font-bold text-amber-700">{signed ? signedBy : SUPERVISOR}</span></Control>

          <label className="flex items-center gap-1.5 cursor-pointer bg-slate-50 hover:bg-slate-100 border border-slate-300 rounded px-3 min-h-[44px] text-sm">
            <input type="checkbox" checked={exceptionsOnly} onChange={(e) => setExceptionsOnly(e.target.checked)} className="w-4 h-4 rounded text-blue-600" />
            <span className="font-semibold text-slate-700">عرض الاستثناءات فقط</span>
          </label>

          <Button variant="secondary" touch icon={<Sparkles className="w-4 h-4 text-amber-600" />} onClick={applySuggestedFill} disabled={signed}>
            تحميل المقترح التلقائي
          </Button>
        </>
      )}
    >
      <Card className="shrink-0" bodyClass="p-2.5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-4">
            <Stat label="عدد العاملين" value={<Num kind="int" value={weekRows.length} bold />} />
            <div className="h-6 w-px bg-slate-200" />
            <div className="flex items-center gap-1.5"><StatusDot tone="red" /><span className="text-[10px] text-slate-500 font-semibold">أيام غياب</span><Num kind="int" value={absentDays} tone="bad" bold /></div>
            <div className="flex items-center gap-1.5"><StatusDot tone="blue" /><span className="text-[10px] text-slate-500 font-semibold">أيام إجازة رسمية</span><Num kind="int" value={leaveDays} tone="plain" bold /></div>
            <div className="flex items-center gap-1.5"><StatusDot tone="amber" /><span className="text-[10px] text-slate-500 font-semibold">استثناءات</span><Num kind="int" value={exceptionCells} className="text-amber-700" bold /></div>
          </div>
          <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 px-2.5 py-1 rounded">
            <span className="text-[10px] font-semibold text-slate-500">مجموع ساعات الأسبوع</span>
            <Num kind="hours" tone="total" value={weekHours} suffix=" h" className="text-sm" />
          </div>
        </div>
      </Card>

      {signed && (
        <Callout tone="slate" title="الكشف مقفل بعد التوقيع" right={<Badge tone="slate">مقفل</Badge>}>
          تم ترحيل الكشف الأسبوعي إلى محطة اعتماد ممثل العميل / الموارد البشرية. التعديل المباشر متاح فقط بعد إعادة فتح الكشف (RC-09).
        </Callout>
      )}

      <Card
        title={<span className="flex items-center gap-2">{`كشف الأسبوع — ${dept}`}{signed && <Badge tone="slate">مقفل</Badge>}</span>}
        icon={<CalendarRange className="w-3.5 h-3.5" />}
        refId="FR-ATT-11"
        bodyClass="p-0"
        className="flex-1 min-h-0"
      >
        <div dir="ltr" className="flex-1 min-h-0 flex flex-col">
          <DataTable
            touch
            cols={cols}
            rows={visibleRows}
            rowKey={(r) => r.contractId}
            footer
            countLabel="عامل"
            empty="لا يوجد عمال ضمن هذا القسم لهذا الأسبوع"
          />
        </div>
      </Card>

      <Modal
        open={!!editing}
        onClose={() => setEditing(null)}
        icon={<Sliders className="w-4 h-4 text-blue-400" />}
        title="توثيق وتعديل دوام يوم واحد"
        refId="BR-16"
        width="max-w-lg"
        footer={(
          <>
            <Button variant="secondary" touch onClick={() => setEditing(null)}>إلغاء</Button>
            <Button variant="primary" touch icon={<Check className="w-4 h-4" />} onClick={saveEditor}>تثبيت التعديل</Button>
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
              <Badge tone="blue" mono>{dayOfWeekAr(editing.iso)} {dm(editing.iso)}</Badge>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="الساعات المعتمدة الجديدة" required>
                <Input numeric type="number" step="0.25" value={editHours} onChange={(e) => setEditHours(e.target.value)} className="text-center" />
              </Field>
              <Field label="رمز سبب التعديل" required>
                <Select value={editReason} onChange={(e) => setEditReason(e.target.value)}>
                  {REASON_ATT.map((r) => <option key={r.code} value={r.code}>{r.label}</option>)}
                </Select>
              </Field>
            </div>
            {editingReasonMeta?.requiresDoc && (
              <Callout tone="amber" title="المستند المساند مطلوب" icon={<FileWarning className="w-3.5 h-3.5" />}>
                لا يُعتمد هذا التعديل بدون إرفاق صورة المستند المعتمد — `document_key` إلزامي (FR-ATT-6).
              </Callout>
            )}
            <Field label="ملاحظة المشرف التفصيلية (سجل التدقيق)">
              <Textarea rows={2} value={editNote} onChange={(e) => setEditNote(e.target.value)} placeholder="اكتب سبب التعديل بالتفصيل..." />
            </Field>
          </>
        )}
      </Modal>

      <Modal
        open={signOffOpen}
        onClose={() => setSignOffOpen(false)}
        icon={<FileSignature className="w-4 h-4 text-emerald-400" />}
        title="اعتماد وتوقيع كشف الدوام الأسبوعي"
        refId="FR-ATT-7"
        width="max-w-md"
        footer={(
          <>
            <Button variant="secondary" touch onClick={() => setSignOffOpen(false)}>تراجع</Button>
            <Button variant="success" touch icon={<CheckCircle2 className="w-4 h-4" />} onClick={confirmSignOff}>تأكيد وتوقيع الكشف</Button>
          </>
        )}
      >
        <Callout tone="emerald" title="ملخص الكشف الجاهز للاعتماد">
          <div className="grid grid-cols-2 gap-1 num text-[11px] pt-1">
            <span>عدد العاملين: <strong>{weekRows.length}</strong></span>
            <span>إجمالي الساعات: <strong>{weekHours.toFixed(1)} h</strong></span>
            <span>أيام الغياب: <strong>{absentDays}</strong></span>
            <span>الاستثناءات الموثقة: <strong>{exceptionCells}</strong></span>
          </div>
        </Callout>
        <p className="text-[11px] text-slate-600 leading-relaxed">
          بالضغط على «تأكيد وتوقيع»، يُرحَّل الكشف الأسبوعي إلى محطة اعتماد ممثل العميل / الموارد البشرية، ويُقفل عن التعديل المباشر إلا بطلب استرجاع رسمي (RC-09).
        </p>
        <Field label="اسم المشرف الموقِّع" required>
          <Input value={supName} onChange={(e) => setSupName(e.target.value)} />
        </Field>
        <Field label="الرقم السري / تأكيد الهوية" required>
          <Input numeric type="password" value={supPin} onChange={(e) => setSupPin(e.target.value)} className="text-center tracking-widest" />
        </Field>
      </Modal>

      {toast && (
        <div className="fixed bottom-4 inset-x-0 flex justify-center z-50 pointer-events-none">
          <div className="bg-slate-900 text-white text-xs px-3 py-2 rounded shadow-lg">{toast}</div>
        </div>
      )}
    </Page>
  )
}
