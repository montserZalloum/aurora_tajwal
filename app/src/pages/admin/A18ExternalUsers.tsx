import { useMemo, useState } from 'react'
import {
  UserPlus, ShieldCheck, Clock, UserX, Ban, CheckCircle2, XCircle,
  AlertTriangle, ArrowLeftRight, CalendarRange, Building2, MailWarning, Send, Users2,
} from 'lucide-react'
import { Page, Control } from '../../ui/Page'
import { Card, Callout, KpiCard } from '../../ui/Card'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Field, Input, Select, Textarea } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { Tabs } from '../../ui/Tabs'
import { DataTable, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { CLIENTS, USERS, clientById, type Tone } from '../../data/core'
import { fmtDate } from '../../lib/format'
import type { ScreenDef } from '../../nav/screens'

// ── Fake data — module-level, deterministic (AGENTS.md) ─────────────────────

const TODAY = '2026-08-26'
const dayDiff = (iso: string) => Math.round((new Date(iso + 'T00:00:00').getTime() - new Date(TODAY + 'T00:00:00').getTime()) / 86400000)

type RepStatus = 'مدعو' | 'نشط' | 'موقوف' | 'أُنهي'

type ClientRep = {
  id: string
  name: string
  clientId: string
  status: RepStatus
  scope: string
  sponsor: string
  sponsorRole: string
  invitedAt: string
  verifiedAt: string | null
  reverifyDueAt: string
  offboardedAt?: string
  offboardedReason?: string
}

const INITIAL_REPS: ClientRep[] = [
  { id: 'ER-01', name: 'م. زياد حدادين', clientId: 'CL-02', status: 'نشط', scope: 'اعتماد كشوف الدوام — التعدين شفت A وشفت B', sponsor: 'ريم الشوابكة', sponsorRole: 'مدير الموارد البشرية', invitedAt: '2025-08-01', verifiedAt: '2026-06-02', reverifyDueAt: '2026-09-01' },
  { id: 'ER-02', name: 'دانا الخصاونة', clientId: 'CL-02', status: 'نشط', scope: 'اعتماد كشوف الدوام — الصيانة المركزية (تغطية مزدوجة)', sponsor: 'ريم الشوابكة', sponsorRole: 'مدير الموارد البشرية', invitedAt: '2026-01-15', verifiedAt: '2026-07-20', reverifyDueAt: '2026-09-30' },
  { id: 'ER-03', name: 'رنا الحوامدة', clientId: 'CL-01', status: 'نشط', scope: 'اعتماد كشوف الدوام — كل الأقسام', sponsor: 'فادي النسور', sponsorRole: 'محاسب فوترة', invitedAt: '2025-11-10', verifiedAt: '2026-05-30', reverifyDueAt: '2026-08-28' },
  { id: 'ER-04', name: 'خالد أبو غزالة', clientId: 'CL-04', status: 'موقوف', scope: 'اعتماد كشوف الدوام — التشغيل والصيانة', sponsor: 'فادي النسور', sponsorRole: 'محاسب فوترة', invitedAt: '2025-09-01', verifiedAt: '2026-04-10', reverifyDueAt: '2026-07-10' },
  { id: 'ER-05', name: 'ليلى العموش', clientId: 'CL-05', status: 'نشط', scope: 'اعتماد كشوف الدوام — خط الإنتاج 1', sponsor: 'أحمد الرياحي', sponsorRole: 'محاسب رواتب', invitedAt: '2026-02-01', verifiedAt: '2026-06-15', reverifyDueAt: '2026-09-13' },
  { id: 'ER-06', name: 'سليم بني هاني', clientId: 'CL-06', status: 'مدعو', scope: 'اعتماد كشوف الدوام — الخدمات الفندقية', sponsor: 'ريم الشوابكة', sponsorRole: 'مدير الموارد البشرية', invitedAt: '2026-08-20', verifiedAt: null, reverifyDueAt: '2026-09-20' },
  { id: 'ER-07', name: 'نور السعودي', clientId: 'CL-07', status: 'نشط', scope: 'اعتماد كشوف الدوام — التشغيل', sponsor: 'أحمد الرياحي', sponsorRole: 'محاسب رواتب', invitedAt: '2026-05-01', verifiedAt: '2026-08-01', reverifyDueAt: '2026-10-30' },
  { id: 'ER-08', name: 'محمود الزعبي', clientId: 'CL-01', status: 'أُنهي', scope: 'اعتماد كشوف الدوام — خط الإنتاج 2 (سابقاً)', sponsor: 'فادي النسور', sponsorRole: 'محاسب فوترة', invitedAt: '2025-03-01', verifiedAt: '2025-09-01', reverifyDueAt: '2025-12-01', offboardedAt: '2026-03-14', offboardedReason: 'مغادرة الموظف لشركة العميل' },
  { id: 'ER-09', name: 'عمر الطراونة', clientId: 'CL-02', status: 'موقوف', scope: 'اعتماد كشوف الدوام — السلامة العامة', sponsor: 'ريم الشوابكة', sponsorRole: 'مدير الموارد البشرية', invitedAt: '2025-12-01', verifiedAt: '2026-03-01', reverifyDueAt: '2026-06-01' },
  { id: 'ER-10', name: 'سامر النسور', clientId: 'CL-03', status: 'مدعو', scope: 'اعتماد كشوف الدوام — المستودعات (بانتظار تفعيل اعتماد العميل)', sponsor: 'هبة القضاة', sponsorRole: 'مدخلة بيانات', invitedAt: '2026-08-24', verifiedAt: null, reverifyDueAt: '2026-09-24' },
]

const REP_STATUS_TONE: Record<RepStatus, Tone> = { 'مدعو': 'blue', 'نشط': 'emerald', 'موقوف': 'red', 'أُنهي': 'slate' }
const OFFBOARD_REASONS = ['مغادرة الموظف لشركة العميل', 'انتهاء العقد التجاري', 'طلب العميل', 'قرار داخلي']

type Delegation = {
  id: string
  fromName: string
  fromRole: string
  toName: string
  toRole: string
  scope: string
  station?: string
  fromDate: string
  toDate: string
  reason: string
  createdBy: string
  createdAt: string
}

const INITIAL_DELEGATIONS: Delegation[] = [
  { id: 'DLG-401', fromName: 'أحمد الرياحي', fromRole: 'محاسب رواتب', toName: 'فادي النسور', toRole: 'محاسب فوترة', scope: 'اعتماد محطة محاسب الرواتب — كل المواقع', station: 'محاسب الرواتب', fromDate: '2026-08-20', toDate: '2026-08-30', reason: 'إجازة سنوية', createdBy: 'ريم الشوابكة', createdAt: '2026-08-15' },
  { id: 'DLG-402', fromName: 'م. خلدون المجالي', fromRole: 'مهندس قسم', toName: 'م. عاطف الدروبي', toRole: 'مهندس قسم', scope: 'اعتماد محطة مهندس القسم — التعدين شفت A', station: 'مهندس القسم', fromDate: '2026-08-10', toDate: '2026-08-24', reason: 'دورة تدريبية خارج الأردن', createdBy: 'ريم الشوابكة', createdAt: '2026-08-05' },
  { id: 'DLG-403', fromName: 'سامي العبادي', fromRole: 'مشرف موقع', toName: 'ماهر الحياري', toRole: 'مشرف موقع', scope: 'اعتماد محطة مشرف الموقع — الصيانة الميكانيكية', station: 'مشرف الموقع', fromDate: '2026-08-22', toDate: '2026-09-05', reason: 'مغادرة مؤقتة للعلاج', createdBy: 'ريم الشوابكة', createdAt: '2026-08-20' },
  { id: 'DLG-404', fromName: 'أحمد الرياحي', fromRole: 'محاسب رواتب', toName: 'عبدالله الطراونة', toRole: 'مدقّق داخلي', scope: 'اعتماد محطة محاسب الرواتب — كل المواقع', station: 'محاسب الرواتب', fromDate: '2026-08-25', toDate: '2026-09-02', reason: 'تكليف مؤقت', createdBy: 'ريم الشوابكة', createdAt: '2026-08-22' },
  { id: 'DLG-405', fromName: 'ريم الشوابكة', fromRole: 'مدير الموارد البشرية', toName: 'فادي النسور', toRole: 'محاسب فوترة', scope: 'اعتماد إداري — تفويض عام', fromDate: '2026-09-01', toDate: '2026-09-10', reason: 'انتداب طارئ', createdBy: 'ريم الشوابكة', createdAt: '2026-08-26' },
  { id: 'DLG-406', fromName: 'فادي النسور', fromRole: 'محاسب فوترة', toName: 'أحمد الرياحي', toRole: 'محاسب رواتب', scope: 'اعتماد فواتير العملاء 1–4', fromDate: '2026-07-01', toDate: '2026-07-15', reason: 'إجازة سنوية', createdBy: 'ريم الشوابكة', createdAt: '2026-06-25' },
  { id: 'DLG-407', fromName: 'م. عاطف الدروبي', fromRole: 'مهندس قسم', toName: 'م. باسل عتويل', toRole: 'مهندس قسم', scope: 'اعتماد محطة مهندس القسم — الصيانة المركزية', station: 'مهندس القسم', fromDate: '2026-06-01', toDate: '2026-06-20', reason: 'إجازة سنوية', createdBy: 'ريم الشوابكة', createdAt: '2026-05-28' },
  { id: 'DLG-408', fromName: 'سامي العبادي', fromRole: 'مشرف موقع', toName: 'رامي أبو زيد', toRole: 'مشرف موقع', scope: 'اعتماد محطة مشرف الموقع — الصيانة الميكانيكية', station: 'مشرف الموقع', fromDate: '2026-08-28', toDate: '2026-09-04', reason: 'تكليف مؤقت', createdBy: 'ريم الشوابكة', createdAt: '2026-08-24' },
  { id: 'DLG-409', fromName: 'عبدالله الطراونة', fromRole: 'مدقّق داخلي', toName: 'ريم الشوابكة', toRole: 'مدير الموارد البشرية', scope: 'صلاحية قراءة فقط — تدقيق الاستثناءات', fromDate: '2026-09-15', toDate: '2026-09-25', reason: 'دورة تدريبية خارج الأردن', createdBy: 'عبدالله الطراونة', createdAt: '2026-08-26' },
  { id: 'DLG-410', fromName: 'أحمد الرياحي', fromRole: 'محاسب رواتب', toName: 'فادي النسور', toRole: 'محاسب فوترة', scope: 'اعتماد محطة محاسب الرواتب — موقع الفوسفات فقط', station: 'محاسب الرواتب', fromDate: '2026-05-01', toDate: '2026-05-10', reason: 'إجازة سنوية', createdBy: 'ريم الشوابكة', createdAt: '2026-04-25' },
  { id: 'DLG-411', fromName: 'م. خلدون المجالي', fromRole: 'مهندس قسم', toName: 'م. عاطف الدروبي', toRole: 'مهندس قسم', scope: 'اعتماد محطة مهندس القسم — التعدين شفت B', station: 'مهندس القسم', fromDate: '2026-08-26', toDate: '2026-09-01', reason: 'انتداب طارئ', createdBy: 'ريم الشوابكة', createdAt: '2026-08-26' },
  { id: 'DLG-412', fromName: 'سامي العبادي', fromRole: 'مشرف موقع', toName: 'نضال السرحان', toRole: 'مشرف موقع', scope: 'اعتماد محطة مشرف الموقع — الخدمات المساندة', station: 'مشرف الموقع', fromDate: '2026-07-20', toDate: '2026-08-05', reason: 'دورة تدريبية خارج الأردن', createdBy: 'ريم الشوابكة', createdAt: '2026-07-15' },
]

const REASONS = ['إجازة سنوية', 'تكليف مؤقت', 'دورة تدريبية خارج الأردن', 'انتداب طارئ', 'مغادرة مؤقتة للعلاج']
const STATIONS = ['مشرف الموقع', 'مهندس القسم', 'محاسب الرواتب', 'ممثل العميل', 'المدير المالي']
const INTERNAL_USERS = USERS.filter((u) => u.role !== 'ممثل العميل' && u.status === 'نشط')

type DelStatus = 'نشطة' | 'مجدولة' | 'منتهية'
const delStatus = (d: Delegation): DelStatus => (d.fromDate > TODAY ? 'مجدولة' : d.toDate < TODAY ? 'منتهية' : 'نشطة')
const DEL_STATUS_TONE: Record<DelStatus, Tone> = { 'نشطة': 'emerald', 'مجدولة': 'blue', 'منتهية': 'slate' }

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [tab, setTab] = useState<'reps' | 'delegations'>('reps')
  const [reps, setReps] = useState(INITIAL_REPS)
  const [delegations, setDelegations] = useState(INITIAL_DELEGATIONS)
  const [flash, setFlash] = useState<string | null>(null)
  const notify = (msg: string) => { setFlash(msg); window.setTimeout(() => setFlash((cur) => (cur === msg ? null : cur)), 2800) }

  // reps tab state
  const [repStatusFilter, setRepStatusFilter] = useState<'الكل' | RepStatus>('الكل')
  const [inviteOpen, setInviteOpen] = useState(false)
  const [offboardTarget, setOffboardTarget] = useState<ClientRep | null>(null)
  const [offboardReason, setOffboardReason] = useState(OFFBOARD_REASONS[0])
  const [inviteForm, setInviteForm] = useState({ name: '', clientId: CLIENTS[0].id, scope: '', sponsorId: INTERNAL_USERS[0].id })

  // delegations tab state
  const [delFilter, setDelFilter] = useState<'الكل' | DelStatus>('الكل')
  const [delOpen, setDelOpen] = useState(false)
  const [delForm, setDelForm] = useState({ fromId: INTERNAL_USERS[0].id, toId: INTERNAL_USERS[1].id, scope: '', station: '', fromDate: '2026-09-01', toDate: '2026-09-10', reason: REASONS[0] })

  const filteredReps = reps.filter((r) => repStatusFilter === 'الكل' || r.status === repStatusFilter)
  const activeCount = reps.filter((r) => r.status === 'نشط').length
  const suspendedCount = reps.filter((r) => r.status === 'موقوف').length
  const invitedCount = reps.filter((r) => r.status === 'مدعو').length
  const dueSoonCount = reps.filter((r) => r.status === 'نشط' && dayDiff(r.reverifyDueAt) >= 0 && dayDiff(r.reverifyDueAt) <= 7).length

  const overlapMap = useMemo(() => {
    const map = new Map<string, boolean>()
    for (const a of delegations) {
      const key = `${a.fromName}::${a.station ?? a.scope}`
      const overlapping = delegations.some((b) => {
        if (b.id === a.id) return false
        if (`${b.fromName}::${b.station ?? b.scope}` !== key) return false
        return a.fromDate <= b.toDate && b.fromDate <= a.toDate
      })
      map.set(a.id, overlapping)
    }
    return map
  }, [delegations])

  const filteredDelegations = delegations.filter((d) => delFilter === 'الكل' || delStatus(d) === delFilter)
  const activeDelCount = delegations.filter((d) => delStatus(d) === 'نشطة').length
  const scheduledDelCount = delegations.filter((d) => delStatus(d) === 'مجدولة').length
  const expiredDelCount = delegations.filter((d) => delStatus(d) === 'منتهية').length
  const overlapCount = delegations.filter((d) => overlapMap.get(d.id)).length

  const submitOffboard = () => {
    if (!offboardTarget) return
    setReps((prev) => prev.map((r) => r.id === offboardTarget.id ? { ...r, status: 'أُنهي', offboardedAt: TODAY, offboardedReason: offboardReason } : r))
    notify(`تم إنهاء خدمة الممثل «${offboardTarget.name}» — ${offboardReason}`)
    setOffboardTarget(null)
  }

  const submitInvite = () => {
    if (!inviteForm.name.trim()) return
    const sponsor = USERS.find((u) => u.id === inviteForm.sponsorId)!
    const due = new Date(TODAY + 'T00:00:00'); due.setDate(due.getDate() + 90)
    const dueIso = due.toISOString().slice(0, 10)
    setReps((prev) => [{ id: `ER-${String(11 + prev.length)}`, name: inviteForm.name, clientId: inviteForm.clientId, status: 'مدعو', scope: inviteForm.scope || 'بانتظار تحديد النطاق', sponsor: sponsor.name, sponsorRole: sponsor.role, invitedAt: TODAY, verifiedAt: null, reverifyDueAt: dueIso }, ...prev])
    notify(`تم إرسال دعوة إلى «${inviteForm.name}»`)
    setInviteOpen(false)
    setInviteForm({ name: '', clientId: CLIENTS[0].id, scope: '', sponsorId: INTERNAL_USERS[0].id })
  }

  const submitDelegation = () => {
    const from = USERS.find((u) => u.id === delForm.fromId)!
    const to = USERS.find((u) => u.id === delForm.toId)!
    const rec: Delegation = {
      id: `DLG-${400 + delegations.length + 20}`, fromName: from.name, fromRole: from.role, toName: to.name, toRole: to.role,
      scope: delForm.scope || 'اعتماد عام', station: delForm.station || undefined, fromDate: delForm.fromDate, toDate: delForm.toDate,
      reason: delForm.reason, createdBy: 'ريم الشوابكة', createdAt: TODAY,
    }
    const overlaps = delegations.some((b) => `${b.fromName}::${b.station ?? b.scope}` === `${rec.fromName}::${rec.station ?? rec.scope}` && rec.fromDate <= b.toDate && b.fromDate <= rec.toDate)
    setDelegations((prev) => [rec, ...prev])
    notify(overlaps ? `تم إنشاء التفويض — تنبيه: يوجد تداخل مع تفويض آخر لنفس المفوِّض والنطاق` : `تم إنشاء تفويض من «${from.name}» إلى «${to.name}»`)
    setDelOpen(false)
  }

  const repCols: Col<ClientRep>[] = [
    {
      key: 'name', header: 'الممثل', sticky: true,
      render: (r) => (
        <div className="min-w-0">
          <div className="font-bold truncate">{r.name}</div>
          <span className="flex items-center gap-1 text-[10px] text-slate-400 mt-0.5"><Building2 className="w-2.5 h-2.5" />{clientById(r.clientId).name}</span>
        </div>
      ),
    },
    { key: 'status', header: 'الحالة', render: (r) => <Badge tone={REP_STATUS_TONE[r.status]}>{r.status}</Badge> },
    { key: 'scope', header: 'نطاق الاعتماد', render: (r) => <span className="text-slate-600">{r.scope}</span> },
    {
      key: 'sponsor', header: 'الراعي الداخلي',
      render: (r) => <div><div className="font-semibold">{r.sponsor}</div><div className="text-[10px] text-slate-400">{r.sponsorRole}</div></div>,
    },
    {
      key: 'reverify', header: 'إعادة التحقق', numeric: true,
      render: (r) => {
        if (r.status === 'أُنهي') return <span className="text-slate-400 text-[10px]">—</span>
        const d = dayDiff(r.reverifyDueAt)
        const overdue = d < 0
        const soon = d >= 0 && d <= 7
        return (
          <div className="text-left">
            <Code className={overdue ? 'text-red-500 font-bold' : soon ? 'text-amber-600 font-bold' : ''}>{fmtDate(r.reverifyDueAt)}</Code>
            {overdue && <div className="text-[9px] text-red-500">تجاوز الموعد — يلزم تعليق تلقائي</div>}
            {!overdue && soon && <div className="text-[9px] text-amber-600">خلال <Num value={d} kind="int" bold /> يوم</div>}
          </div>
        )
      },
    },
    {
      key: 'action', header: 'إجراء', align: 'center',
      render: (r) => r.status === 'أُنهي'
        ? <span className="text-[10px] text-slate-400">{r.offboardedReason}</span>
        : <Button variant="danger" icon={<UserX className="w-3 h-3" />} onClick={() => setOffboardTarget(r)}>إنهاء الخدمة</Button>,
    },
  ]

  const delCols: Col<Delegation>[] = [
    {
      key: 'from', header: 'من', sticky: true,
      render: (d) => <div><div className="font-bold">{d.fromName}</div><div className="text-[10px] text-slate-400">{d.fromRole}</div></div>,
    },
    {
      key: 'to', header: 'إلى',
      render: (d) => <div><div className="font-bold">{d.toName}</div><div className="text-[10px] text-slate-400">{d.toRole}</div></div>,
    },
    {
      key: 'scope', header: 'النطاق',
      render: (d) => (
        <div className="min-w-0">
          <div className="text-slate-600 truncate">{d.scope}</div>
          {d.station && <Badge tone="purple" className="mt-0.5">{d.station}</Badge>}
        </div>
      ),
    },
    {
      key: 'period', header: 'الفترة', numeric: true,
      render: (d) => <Code>{fmtDate(d.fromDate)} ← {fmtDate(d.toDate)}</Code>,
    },
    { key: 'status', header: 'الحالة', render: (d) => <Badge tone={DEL_STATUS_TONE[delStatus(d)]}>{delStatus(d)}</Badge> },
    {
      key: 'overlap', header: 'تداخل',
      render: (d) => overlapMap.get(d.id) ? <Badge tone="red" dot><AlertTriangle className="w-2.5 h-2.5" />تداخل مع تفويض آخر</Badge> : <span className="text-[10px] text-slate-300">—</span>,
    },
    { key: 'reason', header: 'السبب', render: (d) => <span className="text-slate-500">{d.reason}</span> },
  ]

  return (
    <Page screen={screen} icon={<UserPlus className="w-4 h-4" />}>
      {flash && <Callout tone="emerald" icon={<CheckCircle2 className="w-3.5 h-3.5" />}>{flash}</Callout>}

      <Callout className="shrink-0" tone="blue" icon={<ShieldCheck className="w-3.5 h-3.5" />} title="هوية خارجية — دورة حياة، لا تسجيل دخول عابر">
        ممثل العميل موظَّف لدى العميل نفسه، لذلك لا يُلغيه أي حدث موارد بشرية داخل Tajwal. كل حساب خارجي يحمل موعد إعادة تحقق (افتراضياً كل <span className="num">90</span> يوماً)
        ويتحوّل تلقائياً إلى «موقوف» عند عدم التجديد، وانتهاء العقد التجاري يُعلِّق حساباته تلقائياً (§3.2.9، FR-WFL-2).
      </Callout>

      <Tabs className="shrink-0"
        tabs={[
          { id: 'reps', label: 'ممثلو العميل', icon: <Users2 className="w-3.5 h-3.5" />, badge: <Badge tone="slate" mono>{reps.length}</Badge> },
          { id: 'delegations', label: 'التفويضات', icon: <ArrowLeftRight className="w-3.5 h-3.5" />, badge: <Badge tone="slate" mono>{delegations.length}</Badge> },
        ]}
        active={tab}
        onChange={(id) => setTab(id as 'reps' | 'delegations')}
      />

      {tab === 'reps' && (
        <>
          <div className="grid grid-cols-4 gap-3 shrink-0">
            <KpiCard label="ممثلون نشطون" value={<Num value={activeCount} kind="int" />} icon={<ShieldCheck className="w-4 h-4" />} tone="emerald" />
            <KpiCard label="موقوفون" value={<Num value={suspendedCount} kind="int" tone={suspendedCount ? 'bad' : 'auto'} />} icon={<Ban className="w-4 h-4" />} tone="red" context="تجاوزوا موعد إعادة التحقق" />
            <KpiCard label="بانتظار إعادة التحقق قريباً" value={<Num value={dueSoonCount} kind="int" />} icon={<Clock className="w-4 h-4" />} tone="amber" context={<span>خلال <Num value={7} kind="int" /> أيام</span>} />
            <KpiCard label="دعوات معلَّقة" value={<Num value={invitedCount} kind="int" />} icon={<MailWarning className="w-4 h-4" />} tone="blue" />
          </div>

          <Card
            title="ممثلو العميل" icon={<Users2 className="w-3.5 h-3.5" />} refId="§3.2.9 / FR-WFL-2" bodyClass="p-0" className="min-h-0 flex-1"
            actions={
              <>
                <Control label="الحالة">
                  <select value={repStatusFilter} onChange={(e) => setRepStatusFilter(e.target.value as typeof repStatusFilter)} className="text-xs font-bold bg-transparent border-0 focus:ring-0 p-0 cursor-pointer">
                    {(['الكل', 'مدعو', 'نشط', 'موقوف', 'أُنهي'] as const).map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                </Control>
                <Button variant="primary" icon={<Send className="w-3.5 h-3.5" />} onClick={() => setInviteOpen(true)}>دعوة ممثل جديد</Button>
              </>
            }
            footer={<span className="text-[10px] text-slate-500">إنهاء الخدمة متاح من Tajwal ومن مسؤول العميل المفوَّض على حدٍّ سواء — ينتهي تلقائياً عند انتهاء العقد التجاري.</span>}
          >
            <DataTable cols={repCols} rows={filteredReps} rowKey={(r) => r.id} rowTone={(r) => r.status === 'موقوف' ? 'danger' : r.status === 'أُنهي' ? 'muted' : undefined} footer countLabel="ممثل" />
          </Card>
        </>
      )}

      {tab === 'delegations' && (
        <>
          <div className="grid grid-cols-4 gap-3 shrink-0">
            <KpiCard label="تفويضات نشطة الآن" value={<Num value={activeDelCount} kind="int" />} icon={<CheckCircle2 className="w-4 h-4" />} tone="emerald" />
            <KpiCard label="مجدولة" value={<Num value={scheduledDelCount} kind="int" />} icon={<CalendarRange className="w-4 h-4" />} tone="blue" />
            <KpiCard label="منتهية" value={<Num value={expiredDelCount} kind="int" />} icon={<XCircle className="w-4 h-4" />} tone="slate" />
            <KpiCard label="فيها تداخل" value={<Num value={overlapCount} kind="int" tone={overlapCount ? 'bad' : 'auto'} />} icon={<AlertTriangle className="w-4 h-4" />} tone="red" context="نفس المفوِّض ونفس النطاق" />
          </div>

          <Card
            title="التفويضات" icon={<ArrowLeftRight className="w-3.5 h-3.5" />} refId="FR-WFL-2" bodyClass="p-0" className="min-h-0 flex-1"
            actions={
              <>
                <Control label="الحالة">
                  <select value={delFilter} onChange={(e) => setDelFilter(e.target.value as typeof delFilter)} className="text-xs font-bold bg-transparent border-0 focus:ring-0 p-0 cursor-pointer">
                    {(['الكل', 'نشطة', 'مجدولة', 'منتهية'] as const).map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                </Control>
                <Button variant="primary" icon={<UserPlus className="w-3.5 h-3.5" />} onClick={() => setDelOpen(true)}>تفويض جديد</Button>
              </>
            }
            footer={<span className="text-[10px] text-slate-500">التفويض هو غطاء المعتمدين المزدوجين والدوّارين — تاريخ مؤرَّخ ومسجَّل، وليس مشاركة كلمة مرور.</span>}
          >
            <DataTable cols={delCols} rows={filteredDelegations} rowKey={(d) => d.id} rowTone={(d) => overlapMap.get(d.id) ? 'warn' : undefined} footer countLabel="تفويض" />
          </Card>
        </>
      )}

      <Modal open={inviteOpen} onClose={() => setInviteOpen(false)} title="دعوة ممثل عميل جديد" icon={<Send className="w-4 h-4" />} refId="FR-WFL-2"
        footer={<><Button variant="secondary" onClick={() => setInviteOpen(false)}>إلغاء</Button><Button variant="primary" onClick={submitInvite}>إرسال الدعوة</Button></>}
      >
        <Field label="الاسم" required><Input value={inviteForm.name} onChange={(e) => setInviteForm((f) => ({ ...f, name: e.target.value }))} placeholder="اسم ممثل العميل" /></Field>
        <Field label="العميل" required>
          <Select value={inviteForm.clientId} onChange={(e) => setInviteForm((f) => ({ ...f, clientId: e.target.value }))}>
            {CLIENTS.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </Field>
        <Field label="نطاق الاعتماد" hint="ما الذي يحق لهذا الممثل اعتماده"><Textarea value={inviteForm.scope} onChange={(e) => setInviteForm((f) => ({ ...f, scope: e.target.value }))} placeholder="مثال: اعتماد كشوف الدوام — قسم التعدين" /></Field>
        <Field label="الراعي الداخلي" hint="الشخص الذي يضمن صحة هذا الممثل">
          <Select value={inviteForm.sponsorId} onChange={(e) => setInviteForm((f) => ({ ...f, sponsorId: e.target.value }))}>
            {INTERNAL_USERS.map((u) => <option key={u.id} value={u.id}>{u.name} — {u.role}</option>)}
          </Select>
        </Field>
      </Modal>

      <Modal open={delOpen} onClose={() => setDelOpen(false)} title="تفويض اعتماد جديد" icon={<ArrowLeftRight className="w-4 h-4" />} refId="FR-WFL-2"
        footer={<><Button variant="secondary" onClick={() => setDelOpen(false)}>إلغاء</Button><Button variant="primary" onClick={submitDelegation}>إنشاء التفويض</Button></>}
      >
        <div className="grid grid-cols-2 gap-3">
          <Field label="من (المفوِّض)" required>
            <Select value={delForm.fromId} onChange={(e) => setDelForm((f) => ({ ...f, fromId: e.target.value }))}>
              {INTERNAL_USERS.map((u) => <option key={u.id} value={u.id}>{u.name} — {u.role}</option>)}
            </Select>
          </Field>
          <Field label="إلى (المفوَّض إليه)" required>
            <Select value={delForm.toId} onChange={(e) => setDelForm((f) => ({ ...f, toId: e.target.value }))}>
              {INTERNAL_USERS.map((u) => <option key={u.id} value={u.id}>{u.name} — {u.role}</option>)}
            </Select>
          </Field>
        </div>
        <Field label="النطاق" required><Input value={delForm.scope} onChange={(e) => setDelForm((f) => ({ ...f, scope: e.target.value }))} placeholder="مثال: اعتماد محطة مشرف الموقع — الصيانة الكهربائية" /></Field>
        <Field label="المحطة (اختياري)">
          <Select value={delForm.station} onChange={(e) => setDelForm((f) => ({ ...f, station: e.target.value }))}>
            <option value="">— بلا محطة محدَّدة —</option>
            {STATIONS.map((s) => <option key={s} value={s}>{s}</option>)}
          </Select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="من تاريخ" required><Input type="date" numeric value={delForm.fromDate} onChange={(e) => setDelForm((f) => ({ ...f, fromDate: e.target.value }))} /></Field>
          <Field label="إلى تاريخ" required><Input type="date" numeric value={delForm.toDate} onChange={(e) => setDelForm((f) => ({ ...f, toDate: e.target.value }))} /></Field>
        </div>
        <Field label="السبب">
          <Select value={delForm.reason} onChange={(e) => setDelForm((f) => ({ ...f, reason: e.target.value }))}>
            {REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
          </Select>
        </Field>
      </Modal>

      <Modal open={!!offboardTarget} onClose={() => setOffboardTarget(null)} title={`إنهاء خدمة — ${offboardTarget?.name ?? ''}`} icon={<UserX className="w-4 h-4" />}
        footer={<><Button variant="secondary" onClick={() => setOffboardTarget(null)}>تراجع</Button><Button variant="danger" onClick={submitOffboard}>تأكيد إنهاء الخدمة</Button></>}
      >
        <Callout tone="amber" icon={<AlertTriangle className="w-3.5 h-3.5" />}>سيفقد هذا الممثل صلاحية اعتماد أي كشف فور التأكيد. القرار مسجَّل ومرتبط بالراعي الداخلي.</Callout>
        <Field label="سبب إنهاء الخدمة" required>
          <Select value={offboardReason} onChange={(e) => setOffboardReason(e.target.value)}>
            {OFFBOARD_REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
          </Select>
        </Field>
      </Modal>
    </Page>
  )
}
