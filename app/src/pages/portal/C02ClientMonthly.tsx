import { useMemo, useState } from 'react'
import {
  CalendarCheck2, ChevronRight, ChevronLeft, CheckCircle2, XCircle, RotateCcw,
  ShieldCheck, EyeOff, Users, Clock, Banknote,
} from 'lucide-react'
import { Page, Control } from '../../ui/Page'
import { Card, Callout, KpiCard } from '../../ui/Card'
import { DataTable, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag } from '../../ui/Badge'
import { Button, IconButton } from '../../ui/Button'
import { Modal } from '../../ui/Modal'
import { Field, Select, Textarea } from '../../ui/Field'
import { Segmented } from '../../ui/Tabs'
import { buildGridRows, siteById, employeeByJobNo, KIND_TINT, type GridRow } from '../../data'
import { MONTHS_AR, daysInMonth, isoDay, dayOfWeekAr } from '../../lib/format'
import { cn } from '../../lib/utils'
import type { ScreenDef } from '../../nav/screens'

/** C-2 — بوابة العميل: الكشف الشهري. FR-WFL-2, §5.6 — approval accepts a whole
 *  worker-month for billing at once. Day axis stays LTR (day 1 leftmost) inside RTL. */

const SITE_ID = 'JPMC'
const SITE = siteById(SITE_ID)
const SCOPED_DEPTS = ['التعدين — شفت A', 'التعدين — شفت B', 'الصيانة المركزية']
const OUT_OF_SCOPE_DEPTS = SITE.departments.filter((d) => !SCOPED_DEPTS.includes(d))
const CURRENT_USER = 'م. زياد حدادين'

const MONTH_OPTIONS = [
  { year: 2026, month: 5 }, { year: 2026, month: 6 }, { year: 2026, month: 7 },
  { year: 2026, month: 8 }, { year: 2026, month: 9 },
]
const DEFAULT_MONTH_INDEX = 3 // آب 2026

const REJECT_REASONS = [
  'ساعات الشهر غير مطابقة لسجلات العميل',
  'وجود عمال غير موجودين فعلياً في الموقع',
  'يحتاج تحقق إضافي في الأيام المؤشَّرة',
  'خلاف على تصنيف ساعات إضافية',
  'أخرى — أوضح أدناه',
]

type Meta = { flaggedDays: number; nominal: number; billRate: number; billable: number }
type Row = GridRow & { meta: Meta; key: string }
type RowStatus = { status: 'pending' | 'approved' | 'rejected'; reason?: string; by?: string; at?: string }

function buildMonthRows(year: number, month: number): Row[] {
  const out: Row[] = []
  for (const dept of SCOPED_DEPTS) {
    for (const r of buildGridRows(SITE_ID, dept, year, month)) {
      const nominal = r.attendanceType === 'شفتات' ? 12 : 8
      const flaggedDays = r.days.filter((d) => d.adjusted || d.kind === 'خارج الروستر' || (d.hours !== null && d.hours > nominal)).length
      const contract = employeeByJobNo(r.jobNo)?.contracts.find((c) => c.id === r.contractId)
      const billRate = contract?.billRate ?? 0
      out.push({ ...r, key: `${r.contractId}-${year}-${String(month).padStart(2, '0')}`, meta: { flaggedDays, nominal, billRate, billable: +(r.actual * billRate).toFixed(3) } })
    }
  }
  return out.sort((a, b) => a.department.localeCompare(b.department, 'ar') || a.name.localeCompare(b.name, 'ar'))
}

const LEGEND: { kind: keyof typeof KIND_TINT; label: string }[] = [
  { kind: 'عمل', label: 'عمل' }, { kind: 'راحة', label: 'راحة/جمعة' }, { kind: 'عطلة رسمية', label: 'عطلة رسمية' },
  { kind: 'غياب', label: 'غياب' }, { kind: 'إجازة معتمدة', label: 'إجازة معتمدة' }, { kind: 'خارج الروستر', label: 'خارج الروستر' },
]

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [monthIdx, setMonthIdx] = useState(DEFAULT_MONTH_INDEX)
  const [dept, setDept] = useState('الكل')
  const [statuses, setStatuses] = useState<Record<string, RowStatus>>({})
  const [rejectTarget, setRejectTarget] = useState<Row | null>(null)
  const [reason, setReason] = useState('')
  const [note, setNote] = useState('')

  const { year, month } = MONTH_OPTIONS[monthIdx]
  const dim = daysInMonth(year, month)
  const dayNumbers = useMemo(() => Array.from({ length: dim }, (_, i) => dim - i), [dim]) // descending → day 1 ends up leftmost in RTL DOM order

  const allRows = useMemo(() => buildMonthRows(year, month), [year, month])
  const rows = useMemo(() => (dept === 'الكل' ? allRows : allRows.filter((r) => r.department === dept)), [allRows, dept])

  const statusOf = (r: Row): RowStatus => statuses[r.key] ?? { status: 'pending' }
  const isFlagged = (r: Row) => r.meta.flaggedDays > 0

  const pending = rows.filter((r) => statusOf(r).status === 'pending')
  const approvable = pending.filter((r) => !isFlagged(r))
  const flaggedPending = pending.filter(isFlagged)
  const approvedCount = rows.filter((r) => statusOf(r).status === 'approved').length
  const rejectedCount = rows.filter((r) => statusOf(r).status === 'rejected').length

  const acceptHours = approvable.reduce((a, r) => a + r.actual, 0)
  const acceptBillable = approvable.reduce((a, r) => a + r.meta.billable, 0)

  function setRow(key: string, s: RowStatus) { setStatuses((prev) => ({ ...prev, [key]: s })) }
  function approveRow(r: Row) { setRow(r.key, { status: 'approved', by: CURRENT_USER, at: 'الآن' }) }
  function undoRow(r: Row) { setStatuses((prev) => { const next = { ...prev }; delete next[r.key]; return next }) }
  function bulkApprove() {
    setStatuses((prev) => {
      const next = { ...prev }
      for (const r of approvable) next[r.key] = { status: 'approved', by: CURRENT_USER, at: 'الآن' }
      return next
    })
  }
  function submitReject() {
    if (!rejectTarget || !reason) return
    const finalReason = reason === 'أخرى — أوضح أدناه' ? note.trim() : reason
    if (!finalReason) return
    setRow(rejectTarget.key, { status: 'rejected', reason: finalReason, by: CURRENT_USER, at: 'الآن' })
    setRejectTarget(null); setReason(''); setNote('')
  }

  const dayCols: Col<Row>[] = dayNumbers.map((d) => ({
    key: `d${d}`, header: <span className="num">{d}</span>, sub: dayOfWeekAr(isoDay(year, month, d)).slice(0, 2), align: 'center', width: '32px',
    render: (r) => {
      const day = r.days[d - 1]
      const flagged = day.adjusted || day.kind === 'خارج الروستر' || (day.hours !== null && day.hours > r.meta.nominal)
      return (
        <div className={cn('rounded py-0.5 text-center', KIND_TINT[day.kind])}>
          {day.hours === null
            ? <span className="text-slate-300">·</span>
            : <Num value={day.hours} kind="hours" dp={0} className={cn('text-[10px]', flagged ? 'text-amber-700 font-bold' : day.hours === 0 ? 'text-slate-300' : 'text-slate-700')} />}
        </div>
      )
    },
  }))

  const cols: Col<Row>[] = [
    {
      key: 'name', header: 'العامل', sticky: true, width: '190px',
      render: (r) => (
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <Code className="text-blue-700 font-bold">{r.jobNo}</Code>
            <span className="font-bold text-slate-800 truncate">{r.name}</span>
          </div>
          <div className="text-[10px] text-slate-500 truncate">{r.jobTitle} · {r.department}</div>
        </div>
      ),
    },
    {
      key: 'status', header: 'الحالة والإجراء', align: 'center', width: '150px',
      render: (r) => {
        const s = statusOf(r)
        if (s.status === 'approved') return (
          <div className="flex flex-col items-center gap-1">
            <Badge tone="emerald">معتمد — {s.by}</Badge>
            <IconButton touch icon={<RotateCcw className="w-3.5 h-3.5" />} title="تراجع" onClick={() => undoRow(r)} />
          </div>
        )
        if (s.status === 'rejected') return (
          <div className="flex flex-col items-center gap-1">
            <Badge tone="red">مرفوض</Badge>
            <IconButton touch icon={<RotateCcw className="w-3.5 h-3.5" />} title="تراجع" onClick={() => undoRow(r)} />
          </div>
        )
        return (
          <div className="flex items-center justify-center gap-1.5">
            <IconButton touch icon={<CheckCircle2 className="w-4 h-4 text-emerald-600" />} title="اعتماد شهر هذا العامل" onClick={() => approveRow(r)} />
            <IconButton touch icon={<XCircle className="w-4 h-4 text-red-600" />} title="رفض — يتطلب سبباً" onClick={() => setRejectTarget(r)} />
          </div>
        )
      },
    },
    {
      key: 'month', header: 'إجمالي الشهر', sub: 'ساعة', numeric: true, width: '110px',
      render: (r) => (
        <div className="flex flex-col items-end gap-0.5">
          <Num value={r.actual} kind="hours" bold />
          {r.meta.flaggedDays > 0 && <Badge tone="amber">{r.meta.flaggedDays} يوم مؤشَّر</Badge>}
        </div>
      ),
      total: (rs) => <Num value={rs.reduce((a, x) => a + x.actual, 0)} kind="hours" tone="total" />,
    },
    ...dayCols,
  ]

  return (
    <Page
      screen={screen}
      icon={<CalendarCheck2 className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="الشهر">
            <div className="flex items-center gap-1">
              <IconButton touch icon={<ChevronRight className="w-4 h-4" />} disabled={monthIdx <= 0} onClick={() => setMonthIdx((i) => i - 1)} title="الشهر السابق" />
              <span className="text-sm font-bold text-slate-800 px-1 whitespace-nowrap">{MONTHS_AR[month - 1]} <span className="num">{year}</span></span>
              <IconButton touch icon={<ChevronLeft className="w-4 h-4" />} disabled={monthIdx >= MONTH_OPTIONS.length - 1} onClick={() => setMonthIdx((i) => i + 1)} title="الشهر التالي" />
            </div>
          </Control>
          <Control label="القسم">
            <Segmented
              touch
              value={dept}
              onChange={setDept}
              options={[{ value: 'الكل', label: 'الكل' }, ...SCOPED_DEPTS.map((d) => ({ value: d, label: d.replace('التعدين — ', '') }))]}
            />
          </Control>
        </>
      }
    >
      <Callout className="shrink-0" tone="blue" icon={<ShieldCheck className="w-4 h-4" />} title={`نطاقك في بوابة ${SITE.name}`} right={<RefTag>FR-WFL-2</RefTag>}>
        <div className="flex flex-wrap items-center gap-1.5 mb-1">
          <span className="font-semibold">ضمن نطاقك:</span>
          {SCOPED_DEPTS.map((d) => <Badge key={d} tone="blue">{d}</Badge>)}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-semibold inline-flex items-center gap-1"><EyeOff className="w-3 h-3" /> خارج نطاقك:</span>
          {OUT_OF_SCOPE_DEPTS.map((d) => <Badge key={d} tone="slate">{d}</Badge>)}
        </div>
      </Callout>

      <div className="shrink-0 grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        <KpiCard label="عمال الشهر" value={<Num value={rows.length} kind="int" />} tone="blue" />
        <KpiCard label="معتمد" value={<Num value={approvedCount} kind="int" tone="good" />} tone="emerald" />
        <KpiCard label="مرفوض" value={<Num value={rejectedCount} kind="int" tone="bad" />} tone="red" />
        <KpiCard label="مؤشَّر — يستثنى من الاعتماد الجماعي" value={<Num value={flaggedPending.length} kind="int" />} tone="amber" />
      </div>

      <Card className="shrink-0"
        title="ملخص ما سيُعتمد للفوترة" icon={<Banknote className="w-3.5 h-3.5" />} refId="§5.6 · §5.7.1"
        footer={
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] text-slate-500">اعتماد الشهر يعني قبول ساعاته كاملة كأساس للفاتورة (§5.7.1) — الأيام المؤشَّرة تبقى بانتظار مراجعتك الفردية.</span>
            <Button
              variant="primary" touch icon={<CheckCircle2 className="w-4 h-4" />}
              disabled={approvable.length === 0}
              onClick={bulkApprove}
            >
              اعتماد {approvable.length} عاملاً{flaggedPending.length > 0 && ` (استثناء ${flaggedPending.length} مؤشَّرين)`}
            </Button>
          </div>
        }
      >
        <div className="grid grid-cols-3 gap-3">
          <div className="flex items-center gap-2">
            <span className="w-8 h-8 rounded bg-blue-50 border border-blue-200 text-blue-600 flex items-center justify-center shrink-0"><Users className="w-4 h-4" /></span>
            <div><div className="micro">عدد العمال المقبولين</div><div className="text-lg font-bold"><Num value={approvable.length} kind="int" /></div></div>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-8 h-8 rounded bg-slate-100 border border-slate-200 text-slate-600 flex items-center justify-center shrink-0"><Clock className="w-4 h-4" /></span>
            <div><div className="micro">إجمالي الساعات</div><div className="text-lg font-bold"><Num value={acceptHours} kind="hours" /></div></div>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-8 h-8 rounded bg-emerald-50 border border-emerald-200 text-emerald-600 flex items-center justify-center shrink-0"><Banknote className="w-4 h-4" /></span>
            <div><div className="micro">القيمة الفوترية التقديرية</div><div className="text-lg font-bold text-emerald-700"><Num value={acceptBillable} kind="money" suffix=" د.أ" /></div></div>
          </div>
        </div>
      </Card>

      <Card
        title="شبكة الشهر — عامل × يوم" refId="PRD §6.0(3)" className="flex-1 min-h-0" bodyClass="p-0 min-h-0" dense
        footer={
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[10px] text-slate-500 font-semibold">دليل الألوان:</span>
            {LEGEND.map((l) => (
              <span key={l.kind} className="flex items-center gap-1 text-[10px] text-slate-600">
                <span className={cn('w-2.5 h-2.5 rounded-sm border border-slate-300', KIND_TINT[l.kind] || 'bg-white')} /> {l.label}
              </span>
            ))}
          </div>
        }
      >
        <DataTable
          cols={cols}
          rows={rows}
          rowKey={(r) => r.key}
          rowTone={(r) => {
            const s = statusOf(r)
            if (s.status === 'approved') return 'ok'
            if (s.status === 'rejected') return 'danger'
            if (isFlagged(r)) return 'warn'
            return undefined
          }}
          footer
          countLabel="عامل"
          touch
        />
      </Card>

      <Modal
        open={!!rejectTarget}
        onClose={() => { setRejectTarget(null); setReason(''); setNote('') }}
        title={rejectTarget ? `رفض شهر — ${rejectTarget.name}` : 'رفض'}
        icon={<XCircle className="w-4 h-4" />}
        refId="FR-WFL-3"
        width="max-w-md"
        footer={
          <>
            <Button variant="ghost" onClick={() => { setRejectTarget(null); setReason(''); setNote('') }}>إلغاء</Button>
            <Button variant="danger" onClick={submitReject} disabled={!reason || (reason === 'أخرى — أوضح أدناه' && !note.trim())}>
              تأكيد الرفض
            </Button>
          </>
        }
      >
        {rejectTarget && (
          <div className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded p-2">
            شهر <span className="font-bold">{MONTHS_AR[month - 1]} <span className="num">{year}</span></span> · إجمالي الساعات{' '}
            <Num value={rejectTarget.actual} kind="hours" bold />
          </div>
        )}
        <Field label="سبب الرفض" required>
          <Select value={reason} onChange={(e) => setReason(e.target.value)}>
            <option value="">اختر السبب…</option>
            {REJECT_REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
          </Select>
        </Field>
        <Field label="تفصيل إضافي" required={reason === 'أخرى — أوضح أدناه'} hint="يعاد الشهر محطة واحدة للخلف مع هذا التوضيح في سجل التدقيق (§5.6).">
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="اكتب توضيحاً…" rows={3} />
        </Field>
      </Modal>
    </Page>
  )
}
