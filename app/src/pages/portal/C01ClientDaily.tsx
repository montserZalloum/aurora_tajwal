import { useMemo, useState } from 'react'
import {
  Building2, ChevronRight, ChevronLeft, CheckCircle2, XCircle, RotateCcw,
  ShieldCheck, EyeOff, Lock, AlertTriangle, History as HistoryIcon,
} from 'lucide-react'
import { Page, Control, Timeline } from '../../ui/Page'
import { Card, Callout, KpiCard } from '../../ui/Card'
import { DataTable, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag, type Tone } from '../../ui/Badge'
import { Button, IconButton } from '../../ui/Button'
import { Modal } from '../../ui/Modal'
import { Field, Select, Textarea } from '../../ui/Field'
import { buildGridRows, siteById, type DayCell } from '../../data'
import { fmtDate, fmtDateTime } from '../../lib/format'
import type { ScreenDef } from '../../nav/screens'

/** C-1 — بوابة العميل: الكشف اليومي. FR-WFL-2, §5.6. Scoped external client rep. */

const SITE_ID = 'JPMC'
const SITE = siteById(SITE_ID)
const YEAR = 2026
const MONTH = 8

/** The rep's granted scope is a SUBSET of the site's departments — never the whole site. */
const SCOPED_DEPTS = ['التعدين — شفت A', 'التعدين — شفت B', 'الصيانة المركزية']
const OUT_OF_SCOPE_DEPTS = SITE.departments.filter((d) => !SCOPED_DEPTS.includes(d))

const CURRENT_USER = 'م. زياد حدادين'
const MIN_DATE = `${YEAR}-08-08`
const MAX_DATE = `${YEAR}-08-25`
const DEFAULT_DATE = `${YEAR}-08-24`

const REJECT_REASONS = [
  'ساعات غير مطابقة للحضور الفعلي',
  'العامل لم يحضر هذا اليوم',
  'خطأ في تصنيف القسم/الموقع',
  'ساعات إضافية غير مصرَّح بها من العميل',
  'أخرى — أوضح أدناه',
]

const KIND_BADGE: Record<DayCell['kind'], { label: string; tone: Tone }> = {
  'عمل': { label: 'عمل', tone: 'slate' },
  'راحة': { label: 'راحة', tone: 'slate' },
  'جمعة': { label: 'جمعة', tone: 'slate' },
  'عطلة رسمية': { label: 'عطلة رسمية', tone: 'amber' },
  'غياب': { label: 'غياب', tone: 'red' },
  'إجازة معتمدة': { label: 'إجازة معتمدة', tone: 'blue' },
  'خارج الروستر': { label: 'خارج الروستر', tone: 'purple' },
}

type RowStatus = { status: 'pending' | 'approved' | 'rejected'; reason?: string; by?: string; at?: string }

type ApprovalRow = {
  rowId: string
  contractId: string
  jobNo: string
  name: string
  jobTitle: string
  department: string
  attendanceType: string
  day: DayCell
  nominal: number
  flags: string[]
}

/** Fold the monthly grid down to one date's submitted, billable-worthy records. */
function buildDayRows(date: string): ApprovalRow[] {
  const out: ApprovalRow[] = []
  for (const dept of SCOPED_DEPTS) {
    const gridRows = buildGridRows(SITE_ID, dept, YEAR, MONTH)
    for (const r of gridRows) {
      const day = r.days.find((d) => d.date === date)
      if (!day || day.hours === null) continue
      if (!(day.hours > 0 || day.kind === 'غياب')) continue
      const nominal = r.attendanceType === 'شفتات' ? 12 : 8
      const flags: string[] = []
      if (day.adjusted) flags.push('تعديل يدوي مطبَّق على السجل')
      if (day.kind === 'خارج الروستر') flags.push('استثناء — خارج الروستر المعلن')
      if (day.hours > nominal) flags.push(`ساعات إضافية تتجاوز المطلوب اليومي (+${(day.hours - nominal).toFixed(1)}س)`)
      out.push({
        rowId: `${r.contractId}-${date}`, contractId: r.contractId, jobNo: r.jobNo, name: r.name,
        jobTitle: r.jobTitle, department: r.department, attendanceType: r.attendanceType,
        day, nominal, flags,
      })
    }
  }
  return out.sort((a, b) => a.department.localeCompare(b.department, 'ar') || a.name.localeCompare(b.name, 'ar'))
}

const HISTORY = [
  { date: '2026-08-23', at: '2026-08-23 14:20', by: CURRENT_USER, approved: 41, rejected: 2, flagged: 3 },
  { date: '2026-08-22', at: '2026-08-22 15:05', by: CURRENT_USER, approved: 37, rejected: 0, flagged: 5 },
  { date: '2026-08-21', at: '2026-08-21 16:40', by: 'ريم الشوابكة (نيابة — تفويض مؤرَّخ)', approved: 44, rejected: 1, flagged: 2 },
  { date: '2026-08-20', at: '2026-08-20 13:55', by: CURRENT_USER, approved: 39, rejected: 3, flagged: 4 },
]

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [date, setDate] = useState(DEFAULT_DATE)
  const [dept, setDept] = useState<string>('الكل')
  const [statuses, setStatuses] = useState<Record<string, RowStatus>>({})
  const [rejectTarget, setRejectTarget] = useState<ApprovalRow | null>(null)
  const [reason, setReason] = useState('')
  const [note, setNote] = useState('')

  const allRows = useMemo(() => buildDayRows(date), [date])
  const rows = useMemo(() => (dept === 'الكل' ? allRows : allRows.filter((r) => r.department === dept)), [allRows, dept])

  const isFlagged = (r: ApprovalRow) => r.flags.length > 0
  const statusOf = (r: ApprovalRow): RowStatus => statuses[r.rowId] ?? { status: 'pending' }

  const pending = rows.filter((r) => statusOf(r).status === 'pending' && !r.day.locked)
  const flaggedPending = pending.filter(isFlagged)
  const approvablePending = pending.filter((r) => !isFlagged(r))
  const approvedCount = rows.filter((r) => statusOf(r).status === 'approved').length
  const rejectedCount = rows.filter((r) => statusOf(r).status === 'rejected').length
  const totalHours = rows.reduce((a, r) => a + (r.day.hours ?? 0), 0)

  function setRow(rowId: string, s: RowStatus) {
    setStatuses((prev) => ({ ...prev, [rowId]: s }))
  }

  function approveRow(r: ApprovalRow) {
    setRow(r.rowId, { status: 'approved', by: CURRENT_USER, at: 'الآن' })
  }
  function undoRow(r: ApprovalRow) {
    setStatuses((prev) => { const next = { ...prev }; delete next[r.rowId]; return next })
  }
  function bulkApprove() {
    setStatuses((prev) => {
      const next = { ...prev }
      for (const r of approvablePending) next[r.rowId] = { status: 'approved', by: CURRENT_USER, at: 'الآن' }
      return next
    })
  }
  function submitReject() {
    if (!rejectTarget || !reason) return
    const finalReason = reason === 'أخرى — أوضح أدناه' ? note.trim() : reason
    if (!finalReason) return
    setRow(rejectTarget.rowId, { status: 'rejected', reason: finalReason, by: CURRENT_USER, at: 'الآن' })
    setRejectTarget(null); setReason(''); setNote('')
  }

  const cols: Col<ApprovalRow>[] = [
    {
      key: 'name', header: 'العامل', sticky: true, width: '210px',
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
      key: 'kind', header: 'نوع اليوم', align: 'center', width: '110px',
      render: (r) => <Badge tone={KIND_BADGE[r.day.kind].tone}>{KIND_BADGE[r.day.kind].label}</Badge>,
    },
    {
      key: 'hours', header: 'الساعات', sub: 'كما قدّمها تجوال', numeric: true, width: '90px',
      render: (r) => <Num value={r.day.hours ?? 0} kind="hours" bold tone={r.day.hours! > r.nominal ? 'bad' : 'auto'} />,
      total: (rs) => <Num value={rs.reduce((a, x) => a + (x.day.hours ?? 0), 0)} kind="hours" tone="total" />,
    },
    {
      key: 'flag', header: 'الاستثناء', width: '230px',
      render: (r) => r.day.locked ? (
        <span className="inline-flex items-center gap-1 text-[10px] font-bold text-slate-500"><Lock className="w-3 h-3" /> مقفل — خارج نطاق الاعتماد</span>
      ) : r.flags.length ? (
        <div className="space-y-0.5">
          {r.flags.map((f, i) => (
            <span key={i} className="flex items-center gap-1 text-[10px] font-bold text-amber-800">
              <AlertTriangle className="w-3 h-3 shrink-0 text-amber-600" /> {f}
            </span>
          ))}
        </div>
      ) : <span className="text-[10px] text-emerald-700 font-semibold">مطابق — لا استثناء</span>,
    },
    {
      key: 'status', header: 'حالة الاعتماد', width: '160px',
      render: (r) => {
        const s = statusOf(r)
        if (s.status === 'approved') return <Badge tone="emerald">معتمد — {s.by}</Badge>
        if (s.status === 'rejected') return <Badge tone="red">مرفوض — {s.reason}</Badge>
        return <Badge tone="slate">بانتظار الاعتماد</Badge>
      },
    },
    {
      key: 'action', header: 'إجراء', align: 'center', width: '120px',
      render: (r) => {
        const s = statusOf(r)
        if (r.day.locked) return null
        if (s.status === 'pending') return (
          <div className="flex items-center justify-center gap-1.5">
            <IconButton touch icon={<CheckCircle2 className="w-4 h-4 text-emerald-600" />} title="اعتماد الصف" onClick={() => approveRow(r)} />
            <IconButton touch icon={<XCircle className="w-4 h-4 text-red-600" />} title="رفض — يتطلب سبباً" onClick={() => setRejectTarget(r)} />
          </div>
        )
        return (
          <div className="flex items-center justify-center">
            <IconButton touch icon={<RotateCcw className="w-4 h-4" />} title="تراجع عن القرار" onClick={() => undoRow(r)} />
          </div>
        )
      },
    },
  ]

  return (
    <Page
      screen={screen}
      icon={<Building2 className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="اليوم">
            <div className="flex items-center gap-1">
              <IconButton touch icon={<ChevronRight className="w-4 h-4" />} disabled={date <= MIN_DATE} onClick={() => setDate((d) => addDay(d, -1))} title="اليوم السابق" />
              <span className="num text-sm font-bold text-slate-800 px-1">{fmtDate(date)}</span>
              <IconButton touch icon={<ChevronLeft className="w-4 h-4" />} disabled={date >= MAX_DATE} onClick={() => setDate((d) => addDay(d, 1))} title="اليوم التالي" />
            </div>
          </Control>
          <Control label="القسم">
            <Select value={dept} onChange={(e) => setDept(e.target.value)} className="min-h-[44px] text-sm">
              <option value="الكل">كل أقسامي ({SCOPED_DEPTS.length})</option>
              {SCOPED_DEPTS.map((d) => <option key={d} value={d}>{d}</option>)}
            </Select>
          </Control>
        </>
      }
      actions={
        <Button
          variant="primary" touch icon={<CheckCircle2 className="w-4 h-4" />}
          disabled={approvablePending.length === 0}
          onClick={bulkApprove}
        >
          اعتماد {approvablePending.length} صفاً{flaggedPending.length > 0 && ` (استثناء ${flaggedPending.length} مؤشَّرة)`}
        </Button>
      }
    >
      <Callout className="shrink-0" tone="blue" icon={<ShieldCheck className="w-4 h-4" />} title={`نطاقك في بوابة ${SITE.name}`} right={<RefTag>FR-WFL-2</RefTag>}>
        <div className="flex flex-wrap items-center gap-1.5 mb-1">
          <span className="font-semibold">ضمن نطاقك:</span>
          {SCOPED_DEPTS.map((d) => <Badge key={d} tone="blue">{d}</Badge>)}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-semibold inline-flex items-center gap-1"><EyeOff className="w-3 h-3" /> خارج نطاقك — لا تظهر لك:</span>
          {OUT_OF_SCOPE_DEPTS.map((d) => <Badge key={d} tone="slate">{d}</Badge>)}
          <Badge tone="slate">وكل المواقع الأخرى غير {SITE.name}</Badge>
        </div>
      </Callout>

      <div className="shrink-0 grid grid-cols-2 lg:grid-cols-5 gap-2.5">
        <KpiCard label="صفوف اليوم" value={<Num value={rows.length} kind="int" />} tone="blue" />
        <KpiCard label="ساعات مقدَّمة" value={<Num value={totalHours} kind="hours" />} tone="slate" />
        <KpiCard label="معتمد" value={<Num value={approvedCount} kind="int" tone="good" />} tone="emerald" />
        <KpiCard label="مرفوض" value={<Num value={rejectedCount} kind="int" tone="bad" />} tone="red" />
        <KpiCard label="مؤشَّر — يستثنى من الاعتماد الجماعي" value={<Num value={rows.filter(isFlagged).length} kind="int" />} tone="amber" />
      </div>

      <Card title="الكشف اليومي المقدَّم من تجوال" refId="§5.6 · FR-WFL-3" className="flex-1 min-h-[300px]" bodyClass="p-0 min-h-0" dense>
        <DataTable
          cols={cols}
          rows={rows}
          rowKey={(r) => r.rowId}
          rowTone={(r) => {
            const s = statusOf(r)
            if (r.day.locked) return 'muted'
            if (s.status === 'approved') return 'ok'
            if (s.status === 'rejected') return 'danger'
            if (isFlagged(r)) return 'warn'
            return undefined
          }}
          footer
          countLabel="صف"
          touch
        />
      </Card>

      <Card className="shrink-0" title="سجل الاعتماد — الأيام السابقة" icon={<HistoryIcon className="w-3.5 h-3.5" />} refId="§5.6">
        <Timeline
          items={HISTORY.map((h) => ({
            time: fmtDateTime(h.at),
            title: `اعتماد كشف ${fmtDate(h.date)}`,
            actor: h.by,
            tone: h.rejected > 0 ? 'amber' : 'emerald',
            body: `اعتماد ${h.approved} صفاً · رفض ${h.rejected} صفاً · ${h.flagged} مؤشَّرة استثنيت من الدفعة`,
          }))}
        />
      </Card>

      <Modal
        open={!!rejectTarget}
        onClose={() => { setRejectTarget(null); setReason(''); setNote('') }}
        title={rejectTarget ? `رفض صف — ${rejectTarget.name}` : 'رفض'}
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
            اليوم <span className="num font-bold">{fmtDate(rejectTarget.day.date)}</span> · الساعات المقدَّمة{' '}
            <Num value={rejectTarget.day.hours ?? 0} kind="hours" bold />
          </div>
        )}
        <Field label="سبب الرفض" required>
          <Select value={reason} onChange={(e) => setReason(e.target.value)}>
            <option value="">اختر السبب…</option>
            {REJECT_REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
          </Select>
        </Field>
        <Field label="تفصيل إضافي" required={reason === 'أخرى — أوضح أدناه'} hint="يظهر هذا التوضيح في سجل التدقيق ويعود الصف محطة واحدة للخلف (§5.6).">
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="اكتب توضيحاً…" rows={3} />
        </Field>
      </Modal>
    </Page>
  )
}

/** Local-calendar day arithmetic. `toISOString()` would shift the date in any
 *  UTC+ timezone (Asia/Amman included) and freeze the day navigation. */
function addDay(iso: string, delta: number): string {
  const d = new Date(iso + 'T00:00:00')
  d.setDate(d.getDate() + delta)
  const p = (v: number) => String(v).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}
