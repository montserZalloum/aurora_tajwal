import { useEffect, useMemo, useRef, useState } from 'react'
import {
  CalendarCheck, ChevronRight, ChevronLeft, Sparkles, CheckCheck, Edit3, FileWarning,
  FilePlus, Lock, Unlock, CheckCircle2, AlertTriangle, UserX, Plane, Check, FileSignature, Sliders,
  Paperclip, Wifi,
} from 'lucide-react'
import { Page, Control, ControlSelect } from '../../ui/Page'
import { Card, Callout } from '../../ui/Card'
import { DataTable, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge, StatusDot } from '../../ui/Badge'
import { Button, IconButton } from '../../ui/Button'
import { Field, Input, Select, Textarea, Stat } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import type { ScreenDef } from '../../nav/screens'
import { buildGridRows, type DayKind, type SourceFlag } from '../../data/attendance'
import { SITES, REASON_CODES, USERS } from '../../data/core'
import { seeded, cn } from '../../lib/utils'
import { fmtDate } from '../../lib/format'

/* ---------------------------------------------------------------------- */
/* Module-level fake data (T-2 only) — deterministic, seeded from shared  */
/* roster generator so names/hours line up with the rest of the app.     */
/* ---------------------------------------------------------------------- */

const SITE = SITES.find((s) => s.id === 'JPMC')!
const DEPARTMENTS = SITE.departments
const NOMINAL_HOURS = 12

const SHIFT_START: Record<string, number> = {
  'التعدين — شفت A': 6,
  'التعدين — شفت B': 18,
  'الصيانة المركزية': 6,
  'السلامة العامة': 6,
  'الخدمات الفندقية': 6,
}
const SHIFT_LABEL: Record<string, string> = {
  'التعدين — شفت A': 'صباحي · 06:00–18:00 · 12 ساعة',
  'التعدين — شفت B': 'مسائي · 18:00–06:00 · 12 ساعة',
  'الصيانة المركزية': 'صباحي · 06:00–18:00 · 12 ساعة',
  'السلامة العامة': 'صباحي · 06:00–18:00 · 12 ساعة',
  'الخدمات الفندقية': 'صباحي · 06:00–18:00 · 12 ساعة',
}

const SUPERVISOR = USERS.find((u) => u.id === 'U-112')?.name ?? 'م. خلدون المجالي'
const REASON_ATT = REASON_CODES.filter((r) => r.applies === 'تعديل دوام')

/** Approval chain of the daily sheet — the sample's status bar (Station n/5). */
const APPROVAL_STATIONS = ['مشرف الموقع', 'مهندس القسم', 'ممثل العميل', 'الموارد البشرية', 'محاسب الرواتب']

function fmtClock(min: number) {
  const m = ((min % 1440) + 1440) % 1440
  const h = Math.floor(m / 60)
  const mm = m % 60
  return `${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}`
}
/** Raw device span exactly as the approved sample prints it — «12h 12m», not a decimal. */
function fmtDeviceSpan(hours: number) {
  const total = Math.round(hours * 60)
  return `${Math.floor(total / 60)}h ${String(total % 60).padStart(2, '0')}m`
}

/** Synthesises believable in/out punch times for a worked day — deterministic per contract+day. */
function synthPunch(seed: number, hours: number, startHour: number) {
  const rnd = seeded(seed)
  const inMin = startHour * 60 + Math.floor(rnd() * 16) - 8
  const orphan = rnd() < 0.16
  const outMin = inMin + Math.round(hours * 60) + Math.floor(rnd() * 10) - 5
  return {
    inTime: fmtClock(inMin),
    outTime: orphan ? null : fmtClock(outMin),
    deviceHours: orphan ? null : Math.max(0, (outMin - inMin) / 60),
    orphan,
  }
}

type Override = { hours: number; touched: boolean; reasonCode?: string; note?: string }

type SheetRow = {
  contractId: string
  jobNo: string
  name: string
  jobTitle: string
  kind: DayKind
  baseHours: number | null
  baseSource: SourceFlag
  periodLocked: boolean
  multiContract: boolean
}

type Tone = 'ok' | 'warn' | 'danger' | 'muted' | 'info' | undefined

type DisplayRow = SheetRow & {
  hours: number
  touched: boolean
  sourceLabel: SourceFlag | 'غير مسجل'
  inTime: string | null
  outTime: string | null
  deviceHours: number | null
  orphan: boolean
  tone: Tone
  statusText: string
  statusIcon: React.ReactNode
  locked: boolean
  needsLoad: boolean
}

function buildDisplayRow(
  r: SheetRow, day: number, month: number, dept: string,
  override: Override | undefined, suggestedLoaded: boolean, signed: boolean,
): DisplayRow {
  const needsLoad = r.baseHours === null && !override
  const hours = override?.hours ?? (r.baseHours ?? (suggestedLoaded && r.kind === 'عمل' ? NOMINAL_HOURS : 0))
  const touched = override?.touched ?? false
  const sourceLabel: SourceFlag | 'غير مسجل' =
    touched ? 'يدوي' : needsLoad ? 'غير مسجل' : r.baseHours === null ? 'مقترح' : r.baseSource

  const startHour = SHIFT_START[dept] ?? 6
  const seed = Number(r.jobNo) * 131 + day + month * 10007
  const showPunch = r.kind === 'عمل' && hours > 0 && !needsLoad
  const punch = showPunch ? synthPunch(seed, hours, startHour) : null

  let tone: Tone
  let statusText = ''
  let statusIcon: React.ReactNode = null

  if (r.kind === 'غياب') {
    tone = 'danger'; statusText = 'غياب بدون إذن مسبق (لم تُسجَّل بصمة)'; statusIcon = <UserX className="w-3.5 h-3.5" />
  } else if (r.kind === 'إجازة معتمدة') {
    tone = 'info'; statusText = 'إجازة سنوية معتمدة مسبقاً'; statusIcon = <Plane className="w-3.5 h-3.5" />
  } else if (r.kind === 'راحة' || r.kind === 'جمعة') {
    tone = 'muted'
    statusText = r.kind === 'جمعة' ? 'يوم جمعة ضمن الروستر' : 'يوم راحة مجدول ضمن دورة الشفت'
    statusIcon = <Check className="w-3.5 h-3.5" />
  } else if (r.kind === 'خارج الروستر') {
    tone = 'warn'; statusText = 'دوام خارج الروستر المعتمد — يتطلب تفسير'; statusIcon = <AlertTriangle className="w-3.5 h-3.5" />
  } else if (needsLoad) {
    tone = 'warn'; statusText = 'لم تُحمَّل بصمة — بانتظار المقترح التلقائي أو الإدخال اليدوي'; statusIcon = <AlertTriangle className="w-3.5 h-3.5" />
  } else if (punch?.orphan) {
    tone = 'warn'; statusText = 'بصمة دخول يتيمة — معتمدة من المشرف'; statusIcon = <AlertTriangle className="w-3.5 h-3.5" />
  } else if (hours > NOMINAL_HOURS) {
    tone = 'warn'
    statusText = `عمل إضافي (+${(hours - NOMINAL_HOURS).toFixed(1)}س) — مطلوب مستند مساند`
    statusIcon = <FileWarning className="w-3.5 h-3.5" />
  } else if (sourceLabel === 'مقترح') {
    tone = undefined; statusText = 'مقترح — ضمن فترة السماح 15 دقيقة'; statusIcon = <Check className="w-3.5 h-3.5" />
  } else {
    tone = 'ok'; statusText = 'دوام مكتمل مطابق للنمط'; statusIcon = <CheckCircle2 className="w-3.5 h-3.5" />
  }

  return {
    ...r, hours, touched, sourceLabel,
    inTime: punch?.inTime ?? null, outTime: punch?.outTime ?? null, deviceHours: punch?.deviceHours ?? null,
    orphan: punch?.orphan ?? false, tone, statusText, statusIcon,
    locked: signed || r.periodLocked, needsLoad,
  }
}

const SOURCE_TONE: Record<SourceFlag | 'غير مسجل', 'emerald' | 'blue' | 'purple' | 'slate' | 'amber'> = {
  'آلي': 'emerald', 'يدوي': 'blue', 'مرحّل': 'purple', 'مقترح': 'slate', 'غير مسجل': 'amber',
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [dept, setDept] = useState(DEPARTMENTS[0])
  const [date, setDate] = useState('2026-08-18')
  const [exceptionsOnly, setExceptionsOnly] = useState(false)
  const [overrides, setOverrides] = useState<Record<string, Override>>({})
  const [suggestedLoaded, setSuggestedLoaded] = useState(false)
  const [signed, setSigned] = useState(false)
  const [signedBy, setSignedBy] = useState('')
  const [signOffOpen, setSignOffOpen] = useState(false)
  const [supName, setSupName] = useState(SUPERVISOR)
  const [supPin, setSupPin] = useState('1234')
  const [modalRow, setModalRow] = useState<DisplayRow | null>(null)
  const [modalHours, setModalHours] = useState('0')
  const [modalReason, setModalReason] = useState(REASON_ATT[0].code)
  const [modalNote, setModalNote] = useState('')
  const [modalDoc, setModalDoc] = useState<string | null>(null)
  const [toast, setToast] = useState('')
  /** DS-55 — the row the keyboard is on; F2 edits it, Enter walks to the next. */
  const [focusContract, setFocusContract] = useState<string | null>(null)
  const inputRefs = useRef(new Map<string, HTMLInputElement>())
  const toastTimer = useRef<number | null>(null)

  const year = Number(date.slice(0, 4))
  const month = Number(date.slice(5, 7))
  const day = Number(date.slice(8, 10))

  const base = useMemo<SheetRow[]>(() => {
    const gridRows = buildGridRows('JPMC', dept, year, month)
    return gridRows.map((r) => {
      const cell = r.days[day - 1]
      return {
        contractId: r.contractId, jobNo: r.jobNo, name: r.name, jobTitle: r.jobTitle,
        kind: cell.kind, baseHours: cell.hours, baseSource: cell.source, periodLocked: cell.locked,
        multiContract: r.alerts.some((a) => a.includes('عقود')),
      }
    })
  }, [dept, year, month, day])

  useEffect(() => {
    setOverrides({})
    setSuggestedLoaded(false)
    setSigned(false)
    setSignedBy('')
  }, [dept, date])

  const displayRows = useMemo(
    () => base.map((r) => buildDisplayRow(r, day, month, dept, overrides[r.contractId], suggestedLoaded, signed)),
    [base, day, month, dept, overrides, suggestedLoaded, signed],
  )
  const visibleRows = exceptionsOnly ? displayRows.filter((r) => r.tone === 'warn' || r.tone === 'danger') : displayRows

  const presentCount = displayRows.filter((r) => r.kind === 'عمل' && r.hours > 0).length
  const absentCount = displayRows.filter((r) => r.kind === 'غياب').length
  const leaveCount = displayRows.filter((r) => r.kind === 'إجازة معتمدة').length
  const exceptionCount = displayRows.filter((r) => r.tone === 'warn').length
  const totalHours = displayRows.reduce((s, r) => s + r.hours, 0)

  function flash(msg: string) {
    setToast(msg)
    if (toastTimer.current) window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(''), 2600)
  }
  useEffect(() => () => { if (toastTimer.current) window.clearTimeout(toastTimer.current) }, [])

  function changeDay(delta: number) {
    const d = new Date(date + 'T00:00:00')
    d.setDate(d.getDate() + delta)
    setDate(d.toISOString().slice(0, 10))
  }

  function applySuggestedFill() {
    setSuggestedLoaded(true)
    flash('تم تحميل ساعات الشفت المقترحة لكافة الموظفين غير المسجَّلين.')
  }

  function openModal(r: DisplayRow) {
    if (r.locked) return
    setModalRow(r)
    setModalHours(r.hours.toFixed(2))
    setModalReason(overrides[r.contractId]?.reasonCode ?? REASON_ATT[0].code)
    setModalNote(overrides[r.contractId]?.note ?? '')
    setModalDoc(null)
  }
  function saveModal() {
    if (!modalRow) return
    const h = parseFloat(modalHours) || 0
    setOverrides((prev) => ({ ...prev, [modalRow.contractId]: { hours: h, touched: true, reasonCode: modalReason, note: modalNote } }))
    flash('تم توثيق التعديل وربطه بسجل التدقيق باسم المشرف (BR-16).')
    setModalRow(null)
  }

  /** DS-55 / the sample's «F2 تعديل الساعات · Enter التالي» chips, actually wired. */
  function focusRowInput(contractId: string) {
    const el = inputRefs.current.get(contractId)
    if (el) { el.focus(); el.select() }
  }
  function editFocusedRow() {
    const target = visibleRows.find((r) => r.contractId === focusContract) ?? visibleRows.find((r) => !r.locked)
    if (target) openModal(target)
  }
  function stepRow(contractId: string, delta: number) {
    const i = visibleRows.findIndex((r) => r.contractId === contractId)
    const next = visibleRows[Math.min(Math.max(i + delta, 0), visibleRows.length - 1)]
    if (next) focusRowInput(next.contractId)
  }
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== 'F2' || modalRow || signOffOpen || signed) return
      e.preventDefault()
      editFocusedRow()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  function confirmSignOff() {
    setSigned(true)
    setSignedBy(supName)
    setSignOffOpen(false)
    flash('تم اعتماد الكشف وترحيله لمحطة اعتماد ممثل العميل.')
  }

  const cols: Col<DisplayRow>[] = [
    { key: 'idx', header: '#', align: 'center', width: '32px', render: (_r, i) => <span className="text-slate-400">{i + 1}</span> },
    { key: 'jobNo', header: 'الرقم الموحد', width: '80px', render: (r) => <Code className="text-blue-700 font-bold">{r.jobNo}</Code> },
    {
      key: 'name', header: 'اسم الموظف والمسمى التعاقدي', render: (r) => (
        <div>
          <div className="font-bold text-slate-800 flex items-center gap-1.5">
            <span>{r.name}</span>
            {r.multiContract && <Badge tone="purple">عقد متزامن</Badge>}
          </div>
          <div className="text-[10px] text-slate-500">{r.jobTitle}</div>
        </div>
      ),
    },
    {
      key: 'pattern', header: 'النمط والمطلوب', align: 'center', width: '92px',
      render: () => <span className="num bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded font-bold">{NOMINAL_HOURS}.0h</span>,
    },
    {
      key: 'in', header: 'وقت الدخول', align: 'center', width: '76px',
      render: (r) => r.inTime ? <span className="num text-slate-700">{r.inTime}</span> : <span className="num text-slate-400">--:--</span>,
    },
    {
      key: 'out', header: 'وقت الخروج', align: 'center', width: '76px',
      render: (r) => r.outTime
        ? <span className="num text-slate-700">{r.outTime}</span>
        : <span className={cn('num', r.orphan ? 'text-red-600 font-bold' : 'text-slate-400')}>--:--</span>,
    },
    {
      key: 'device', header: 'ساعات الجهاز', align: 'center', width: '84px',
      render: (r) => r.deviceHours != null
        ? <Code className="text-slate-500">{fmtDeviceSpan(r.deviceHours)}</Code>
        : <span className="num text-slate-400">--</span>,
    },
    {
      key: 'approved', header: 'الساعات المعتمدة', sub: 'F2', align: 'center', width: '112px',
      className: 'bg-blue-50/30', headClass: 'bg-blue-50/60 text-blue-900',
      total: (rows) => <Num kind="hours" tone="total" value={rows.reduce((s, r) => s + r.hours, 0)} suffix=" h" />,
      render: (r) => (
        <input
          type="number" step="0.25" min={0}
          ref={(el) => { if (el) inputRefs.current.set(r.contractId, el); else inputRefs.current.delete(r.contractId) }}
          value={r.hours}
          disabled={r.locked}
          onFocus={() => setFocusContract(r.contractId)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); stepRow(r.contractId, 1) }
            else if (e.key === 'ArrowDown') { e.preventDefault(); stepRow(r.contractId, 1) }
            else if (e.key === 'ArrowUp') { e.preventDefault(); stepRow(r.contractId, -1) }
          }}
          onChange={(e) => {
            const h = parseFloat(e.target.value) || 0
            setOverrides((prev) => ({ ...prev, [r.contractId]: { hours: h, touched: true, reasonCode: prev[r.contractId]?.reasonCode, note: prev[r.contractId]?.note } }))
          }}
          className={cn(
            // DS-54 — this is the primary touch target on the screen.
            'w-20 min-h-[44px] text-center num font-bold text-sm px-1.5 border rounded bg-white disabled:bg-slate-100 disabled:text-slate-400',
            focusContract === r.contractId && 'ring-2 ring-blue-500',
            r.tone === 'warn' ? 'border-amber-400' : r.tone === 'danger' ? 'border-red-300' : 'border-slate-300',
          )}
        />
      ),
    },
    {
      key: 'source', header: 'المصدر', align: 'center', width: '80px',
      render: (r) => <Badge tone={SOURCE_TONE[r.sourceLabel]}>{r.sourceLabel}</Badge>,
    },
    {
      key: 'class', header: 'تصنيف الساعات', sub: 'BR-1', align: 'center', width: '100px',
      render: (r) => {
        // Same three faces as the approved sample: LEAVE · 0.0h · basic / +OT.
        if (r.kind === 'إجازة معتمدة') return <Code className="text-blue-800 font-bold">{r.hours.toFixed(1)} LEAVE</Code>
        if (r.kind === 'غياب') return <Code className="text-red-700 font-bold">0.0h</Code>
        const basic = Math.min(r.hours, NOMINAL_HOURS)
        const ot = Math.max(r.hours - NOMINAL_HOURS, 0)
        return (
          <span className="num text-[11px]">
            <span className="font-semibold text-slate-800">{basic.toFixed(1)}</span>
            {' / '}
            <span className={ot > 0 ? 'text-amber-700 font-bold' : 'text-slate-400'}>{ot > 0 ? `+${ot.toFixed(1)} OT` : '0.0'}</span>
          </span>
        )
      },
    },
    {
      key: 'status', header: 'حالة اليوم والاستثناءات', render: (r) => (
        <span className={cn(
          'text-[11px] font-semibold flex items-center gap-1',
          r.tone === 'danger' ? 'text-red-700' : r.tone === 'warn' ? 'text-amber-800' : r.tone === 'info' ? 'text-blue-800' : r.tone === 'muted' ? 'text-slate-500' : 'text-emerald-700',
        )}>
          {r.statusIcon}{r.statusText}
        </span>
      ),
    },
    {
      key: 'action', header: 'إجراء', align: 'center', width: '52px',
      render: (r) => (r.locked || r.kind === 'إجازة معتمدة') ? (
        <IconButton icon={<Lock className="w-3.5 h-3.5" />} disabled touch title={r.periodLocked ? 'فترة مقفلة من كشف سابق' : 'مقفل بعد التوقيع'} />
      ) : (
        <IconButton
          icon={r.orphan ? <FileWarning className="w-3.5 h-3.5 text-amber-600" /> : r.hours > NOMINAL_HOURS ? <FilePlus className="w-3.5 h-3.5 text-amber-700" /> : <Edit3 className="w-3.5 h-3.5" />}
          onClick={() => openModal(r)}
          touch
          title="تعديل / إضافة ملاحظة"
        />
      ),
    },
  ]

  const modalReasonMeta = REASON_ATT.find((r) => r.code === modalReason)

  return (
    <Page
      screen={screen}
      icon={<CalendarCheck className="w-4 h-4" />}
      actions={signed ? (
        <div className="flex items-center gap-2">
          <Badge tone="emerald" dot>موقَّع — {signedBy}</Badge>
          <Button variant="ghost" touch icon={<Unlock className="w-4 h-4" />} onClick={() => setSigned(false)}>إعادة فتح</Button>
        </div>
      ) : (
        <Button variant="primary" touch icon={<CheckCheck className="w-4 h-4" />} onClick={() => setSignOffOpen(true)}>
          اعتماد وتوقيع الكشف اليومي
        </Button>
      )}
      toolbar={(
        <>
          <div className="flex items-center bg-slate-50 border border-slate-300 rounded overflow-hidden">
            <button onClick={() => changeDay(-1)} title="اليوم السابق" className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-600 hover:bg-slate-200">
              <ChevronRight className="w-4 h-4" />
            </button>
            <input
              type="date" value={date} onChange={(e) => setDate(e.target.value)}
              className="num text-sm font-bold bg-transparent border-0 focus:ring-0 focus:outline-none text-slate-800 px-1 cursor-pointer text-center"
            />
            <button onClick={() => changeDay(1)} title="اليوم التالي" className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-600 hover:bg-slate-200">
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

          {/* DS-55 — the sample's keyboard-hint chips, and they do what they say. */}
          <div className="flex items-center gap-2 ms-auto">
            <span className="flex items-center gap-1 text-[11px] text-slate-500">
              <Code className="bg-slate-100 border border-slate-300 rounded px-1.5 py-0.5 text-slate-700 font-bold">F2</Code> تعديل الساعات
            </span>
            <span className="flex items-center gap-1 text-[11px] text-slate-500">
              <Code className="bg-slate-100 border border-slate-300 rounded px-1.5 py-0.5 text-slate-700 font-bold">Enter</Code> التالي
            </span>
            <Badge tone="emerald" dot><Wifi className="w-3 h-3" />جاهز للعمل الميداني — مزامنة متصلة</Badge>
          </div>
        </>
      )}
    >
      <Card className="shrink-0" bodyClass="p-2.5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-4">
            <Stat label="إجمالي كشف القسم" value={<Num kind="int" value={displayRows.length} bold />} />
            <div className="h-6 w-px bg-slate-200" />
            <div className="flex items-center gap-1.5"><StatusDot tone="emerald" /><span className="text-[10px] text-slate-500 font-semibold">حضور مكتمل</span><Num kind="int" value={presentCount} tone="good" bold /></div>
            <div className="flex items-center gap-1.5"><StatusDot tone="red" /><span className="text-[10px] text-slate-500 font-semibold">غياب</span><Num kind="int" value={absentCount} tone="bad" bold /></div>
            <div className="flex items-center gap-1.5"><StatusDot tone="blue" /><span className="text-[10px] text-slate-500 font-semibold">إجازات رسمية</span><Num kind="int" value={leaveCount} tone="plain" bold /></div>
            <div className="flex items-center gap-1.5"><StatusDot tone="amber" /><span className="text-[10px] text-slate-500 font-semibold">استثناءات / إضافي</span><Num kind="int" value={exceptionCount} className="text-amber-700" bold /></div>
          </div>
          <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 px-2.5 py-1 rounded">
            <span className="text-[10px] font-semibold text-slate-500">مجموع الساعات المعتمدة</span>
            <Num kind="hours" tone="total" value={totalHours} suffix=" h" className="text-sm" />
          </div>
        </div>
      </Card>

      {signed && (
        <Callout tone="slate" title="الكشف مقفل بعد التوقيع" icon={<Lock className="w-3.5 h-3.5" />} right={<Badge tone="slate">مقفل</Badge>}>
          تم ترحيل الكشف إلى محطة اعتماد ممثل العميل / الموارد البشرية. التعديل المباشر متاح فقط بعد إعادة فتح الكشف (RC-09).
        </Callout>
      )}

      <Card
        title={<span className="flex items-center gap-2">{`جدول الحضور — ${dept} — `}<span className="num">{fmtDate(date)}</span>{signed && <Badge tone="slate">مقفل</Badge>}</span>}
        icon={<CalendarCheck className="w-3.5 h-3.5" />}
        refId="FR-ATT-11"
        bodyClass="p-0"
        className="flex-1 min-h-0"
        footer={
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
              <span className="font-semibold">الكشف:</span>
              {signed ? 'موقَّع ومقفل عن التعديل المباشر' : 'قيد المراجعة اليومية (مفتوح للتعديل)'}
              <span className="text-slate-300">•</span>
              <span className="font-semibold">محطة الاعتماد:</span>
              {APPROVAL_STATIONS[signed ? 1 : 0]}
              <Code className="text-slate-500">
                {(signed ? 2 : 1)}/{APPROVAL_STATIONS.length}
              </Code>
            </span>
            <span className="text-[11px] text-slate-400">توقيت عمّان — <Code>Asia/Amman</Code></span>
          </div>
        }
      >
        <DataTable
          touch
          cols={cols}
          rows={visibleRows}
          rowKey={(r) => r.contractId}
          rowTone={(r) => r.tone}
          footer
          countLabel="عامل"
          empty="لا يوجد عمال ضمن هذا القسم لهذا اليوم"
        />
      </Card>

      <Modal
        open={!!modalRow}
        onClose={() => setModalRow(null)}
        icon={<Sliders className="w-4 h-4 text-blue-400" />}
        title="توثيق وتعديل دوام الموظف"
        refId="BR-16"
        width="max-w-lg"
        footer={(
          <>
            <span className="text-[10px] text-slate-400 me-auto">BR-16 — كل تعديل يدوي يُسجَّل باسم المشرف</span>
            <Button variant="secondary" touch onClick={() => setModalRow(null)}>إلغاء</Button>
            <Button
              variant="primary" touch icon={<Check className="w-4 h-4" />} onClick={saveModal}
              disabled={!!modalReasonMeta?.requiresDoc && !modalDoc}
            >
              تثبيت التعديل
            </Button>
          </>
        )}
      >
        {modalRow && (
          <>
            <div className="p-2 bg-blue-50 border border-blue-200 rounded flex items-center justify-between">
              <div>
                <div className="font-bold text-blue-950">{modalRow.name}</div>
                <div className="text-[10px] text-blue-700 num">الرقم الموحد: {modalRow.jobNo}</div>
              </div>
              <Badge tone="blue" mono>{NOMINAL_HOURS}.0h نمط</Badge>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="الساعات المعتمدة الجديدة" required>
                <Input numeric type="number" step="0.25" value={modalHours} onChange={(e) => setModalHours(e.target.value)} className="text-center" />
              </Field>
              <Field label="رمز سبب التعديل" required>
                <Select value={modalReason} onChange={(e) => setModalReason(e.target.value)}>
                  {REASON_ATT.map((r) => <option key={r.code} value={r.code}>{r.label}</option>)}
                </Select>
              </Field>
            </div>
            {modalReasonMeta?.requiresDoc && (
              <Callout
                tone="amber" title="المستند المساند مطلوب" icon={<FileWarning className="w-3.5 h-3.5" />}
                right={<Code className="text-amber-800">document_key NOT NULL</Code>}
              >
                لا يُعتمد هذا التعديل بدون إرفاق صورة المستند المعتمد (FR-ATT-6).
                <div className="flex items-center gap-2 mt-2">
                  <Button
                    variant="secondary" touch icon={<Paperclip className="w-4 h-4" />}
                    onClick={() => setModalDoc((d) => (d ? null : `مرفق-${modalRow.jobNo}-${date}.pdf`))}
                  >
                    {modalDoc ? 'إزالة المرفق' : 'إرفاق صورة المستند'}
                  </Button>
                  {modalDoc && <Badge tone="emerald" dot><Code>{modalDoc}</Code></Badge>}
                </div>
              </Callout>
            )}
            <Field label="ملاحظة المشرف التفصيلية (سجل التدقيق)">
              <Textarea rows={2} value={modalNote} onChange={(e) => setModalNote(e.target.value)} placeholder="اكتب سبب التعديل بالتفصيل..." />
            </Field>
          </>
        )}
      </Modal>

      <Modal
        open={signOffOpen}
        onClose={() => setSignOffOpen(false)}
        icon={<FileSignature className="w-4 h-4 text-emerald-400" />}
        title="اعتماد وتوقيع كشف الدوام اليومي"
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
            <span>عدد العمال الحاضرين: <strong>{presentCount}</strong></span>
            <span>إجمالي الساعات: <strong>{totalHours.toFixed(1)} h</strong></span>
            <span>حالات الغياب: <strong>{absentCount}</strong></span>
            <span>الاستثناءات الموثقة: <strong>{exceptionCount}</strong></span>
          </div>
        </Callout>
        <p className="text-[11px] text-slate-600 leading-relaxed">
          بالضغط على «تأكيد وتوقيع»، يُرحَّل الكشف إلى محطة اعتماد ممثل العميل / الموارد البشرية، ويُقفل عن التعديل المباشر إلا بطلب استرجاع رسمي (RC-09).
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
