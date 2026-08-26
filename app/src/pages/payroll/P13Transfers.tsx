import { useMemo, useState } from 'react'
import {
  ArrowRightLeft, Scale, CircleCheck, CircleX, Search, X, PlusCircle, Repeat,
  MoveRight, Ban, CalendarClock,
} from 'lucide-react'
import { Page, Control, ControlSelect } from '../../ui/Page'
import { Card, Callout } from '../../ui/Card'
import { DataTable, type Col, RowCount } from '../../ui/DataTable'
import { Badge, RefTag } from '../../ui/Badge'
import { Num, Code } from '../../ui/Num'
import { Button } from '../../ui/Button'
import { Segmented } from '../../ui/Tabs'
import { Modal, Drawer } from '../../ui/Modal'
import { Field, Select, Input, Textarea } from '../../ui/Field'
import { SITES, siteById, USERS } from '../../data/core'
import type { ScreenDef } from '../../nav/screens'

// ── Screen-specific fake data: internal_transfer (§3.2.6, IR-8, BR-18) ──
// «نقل» and «على راتبه» modelled as explicit MOVE transactions, never silent edits.

type TransferKind = 'نقل' | 'على راتبه'
type Side = { label: string; siteId: string; department: string; costCentre: string; hours?: number; amount: number }

type Transfer = {
  id: string; kind: TransferKind; jobNo: string; name: string
  source: Side; target: Side
  decidedBy: string; decidedAt: string; reason: string; period: string
  status: 'مطبّق' | 'مسوّدة' | 'ملغى'
}

const costCentre = (siteId: string, department: string) => {
  const site = siteById(siteId)
  const idx = site.departments.indexOf(department)
  return `CC-${siteId}-${String(idx >= 0 ? idx + 1 : 9).padStart(2, '0')}`
}

const TRANSFERS: Transfer[] = [
  {
    id: 'TRF-2026-101', kind: 'نقل', jobNo: '80115', name: 'نضال عاطف العموش',
    source: { label: 'المصدر', siteId: 'CEM', department: 'الصيانة الميكانيكية', costCentre: costCentre('CEM', 'الصيانة الميكانيكية'), hours: 24, amount: 48.744 },
    target: { label: 'الهدف', siteId: 'CEM', department: 'الإنتاج', costCentre: costCentre('CEM', 'الإنتاج'), hours: 24, amount: 48.744 },
    decidedBy: 'م. خلدون المجالي', decidedAt: '2026-08-14', period: 'آب 2026', status: 'مطبّق',
    reason: 'تصحيح تصنيف قسم — العامل عمل فعلياً في خط الإنتاج حسب سجل المشرف اليومي، لا في الصيانة كما سُجِّل بالبصمة.',
  },
  {
    id: 'TRF-2026-102', kind: 'نقل', jobNo: '80127', name: 'عمر علي الحياري',
    source: { label: 'المصدر', siteId: 'GLD', department: 'المستودعات', costCentre: costCentre('GLD', 'المستودعات'), hours: 16, amount: 30.000 },
    target: { label: 'الهدف', siteId: 'GLD', department: 'المناولة', costCentre: costCentre('GLD', 'المناولة'), hours: 16, amount: 30.000 },
    decidedBy: 'سامي العبادي', decidedAt: '2026-08-09', period: 'آب 2026', status: 'مطبّق',
    reason: 'نسيان تسجيل تحويل الموظف بين القسمين عند الجرد الشهري — ثابت بمحضر المناولة.',
  },
  {
    id: 'TRF-2026-103', kind: 'نقل', jobNo: '80105', name: 'رامي عوض أبو زيد',
    source: { label: 'المصدر', siteId: 'SHD', department: 'اللحام', costCentre: costCentre('SHD', 'اللحام'), hours: 40, amount: 50.000 },
    target: { label: 'الهدف', siteId: 'SHD', department: 'الحراريات', costCentre: costCentre('SHD', 'الحراريات'), hours: 40, amount: 50.000 },
    decidedBy: 'أحمد الرياحي', decidedAt: '2026-05-02', period: 'أيار 2026', status: 'مطبّق',
    reason: 'إعادة تصنيف حسب سجل الإشراف اليومي بالشت داون — نُقل الفريق كاملاً ليومين لدعم الحراريات.',
  },
  {
    id: 'TRF-2026-104', kind: 'نقل', jobNo: '80134', name: 'أحمد سعيد الحوامدة',
    source: { label: 'المصدر', siteId: 'GAS', department: 'الصيانة', costCentre: costCentre('GAS', 'الصيانة'), hours: 10, amount: 17.200 },
    target: { label: 'الهدف', siteId: 'GAS', department: 'التشغيل', costCentre: costCentre('GAS', 'التشغيل'), hours: 10, amount: 17.200 },
    decidedBy: 'فادي النسور', decidedAt: '2026-08-11', period: 'آب 2026', status: 'ملغى',
    reason: 'أُلغي بعد المراجعة — تبيّن أن التصنيف الأصلي (الصيانة) صحيح ولا حاجة للنقل.',
  },
  {
    id: 'TRF-2026-105', kind: 'نقل', jobNo: '80092', name: 'فادي صالح أبو غزالة',
    source: { label: 'المصدر', siteId: 'AMCO', department: 'الخدمات الفندقية', costCentre: costCentre('AMCO', 'الخدمات الفندقية'), hours: 8, amount: 9.200 },
    target: { label: 'الهدف', siteId: 'AMCO', department: 'المغاسل', costCentre: costCentre('AMCO', 'المغاسل'), hours: 8, amount: 9.200 },
    decidedBy: 'ريم الشوابكة', decidedAt: '2026-08-24', period: 'آب 2026', status: 'مسوّدة',
    reason: 'طلب مبدئي من مشرف المغاسل — بانتظار تأكيد ساعات اليوم من سجل الحضور.',
  },
  {
    id: 'TRF-2026-201', kind: 'على راتبه', jobNo: '80088', name: 'زياد كامل الرياحي',
    source: { label: 'مصدر الساعات — دورة الشت داون', siteId: 'SHD', department: 'دورة حرة — حشد موسمي', costCentre: costCentre('SHD', 'اللحام'), amount: 55.440 },
    target: { label: 'راتبه الشهري', siteId: 'TAD', department: 'الجودة', costCentre: costCentre('TAD', 'الجودة'), amount: 55.440 },
    decidedBy: 'ريم الشوابكة', decidedAt: '2026-08-05', period: 'آب 2026', status: 'مطبّق',
    reason: '«على راتبه» — بقرار الموارد البشرية: ساعات دعم استثنائية بالشت داون تُدمج ضمن راتبه الشهري الثابت بدل صرفها كدفعة منفصلة.',
  },
  {
    id: 'TRF-2026-202', kind: 'على راتبه', jobNo: '80122', name: 'فادي ناصر النسور',
    source: { label: 'مصدر الساعات — دورة الغاز', siteId: 'GAS', department: 'دورة حرة — مشروع الغاز', costCentre: costCentre('GAS', 'التشغيل'), amount: 88.500 },
    target: { label: 'راتبه الشهري', siteId: 'JPMC', department: 'الخدمات الفندقية', costCentre: costCentre('JPMC', 'الخدمات الفندقية'), amount: 88.500 },
    decidedBy: 'أحمد الرياحي', decidedAt: '2026-07-28', period: 'تموز 2026', status: 'مطبّق',
    reason: '«على راتبه» — إعارة مؤقتة لدورة الغاز الحرة؛ الاتفاق التعاقدي يوجب دمج المستحق براتبه الأساسي لا صرفه من دورة الغاز.',
  },
  {
    id: 'TRF-2026-203', kind: 'على راتبه', jobNo: '80099', name: 'ماهر مروان الدروبي',
    source: { label: 'مصدر الساعات — دورة حرة', siteId: 'ATR', department: 'دورة حرة — دعم مؤقت', costCentre: costCentre('ATR', 'التشغيل'), amount: 42.000 },
    target: { label: 'راتبه الشهري', siteId: 'ATR', department: 'التشغيل', costCentre: costCentre('ATR', 'التشغيل'), amount: 42.000 },
    decidedBy: 'فادي النسور', decidedAt: '2026-08-22', period: 'آب 2026', status: 'مسوّدة',
    reason: 'مقترح — بانتظار موافقة مهندس القسم على الدمج بالراتب بدل الصرف المنفصل.',
  },
]

const STATUS_TONE: Record<Transfer['status'], 'emerald' | 'slate' | 'red'> = { 'مطبّق': 'emerald', 'مسوّدة': 'slate', 'ملغى': 'red' }
const KIND_TONE: Record<TransferKind, 'purple' | 'cyan'> = { 'نقل': 'purple', 'على راتبه': 'cyan' }

function SideBlock({ side, sign }: { side: Side; sign: '−' | '+' }) {
  return (
    <div className={`rounded border p-2.5 ${sign === '−' ? 'bg-red-50/60 border-red-200' : 'bg-emerald-50/60 border-emerald-200'}`}>
      <div className="text-[10px] font-bold text-slate-500 mb-1">{side.label}</div>
      <div className="text-xs font-semibold text-slate-700">{siteById(side.siteId).name} — {side.department}</div>
      <Code className="text-[9px] text-slate-400 block mt-0.5">{side.costCentre}</Code>
      <div className="flex items-center justify-between mt-2">
        {side.hours !== undefined && <span className="text-[11px] text-slate-500">ساعات: <Num value={side.hours} kind="hours" bold /></span>}
        <Num value={sign === '−' ? -side.amount : side.amount} kind="money" tone={sign === '−' ? 'bad' : 'good'} bold className="mr-auto" />
      </div>
    </div>
  )
}

function NewTransferModal({ open, onClose, onCreate, nextSeq }: { open: boolean; onClose: () => void; onCreate: (t: Transfer) => void; nextSeq: number }) {
  const [kind, setKind] = useState<TransferKind>('نقل')
  const [jobNo, setJobNo] = useState('')
  const [name, setName] = useState('')
  const [srcSite, setSrcSite] = useState(SITES[0].id)
  const [srcDept, setSrcDept] = useState(SITES[0].departments[0])
  const [tgtSite, setTgtSite] = useState(SITES[0].id)
  const [tgtDept, setTgtDept] = useState(SITES[0].departments[1] ?? SITES[0].departments[0])
  const [hours, setHours] = useState('8')
  const [rate, setRate] = useState('2.000')
  const [decidedBy, setDecidedBy] = useState(USERS[0].name)
  const [reason, setReason] = useState('')
  const [date, setDate] = useState('2026-08-26')

  const amount = +((Number(hours) || 0) * (Number(rate) || 0)).toFixed(3)

  function submit() {
    if (!jobNo || !name || !reason) return
    onCreate({
      id: `TRF-2026-${300 + nextSeq}`,
      kind, jobNo, name,
      source: { label: kind === 'نقل' ? 'المصدر' : 'مصدر الساعات', siteId: srcSite, department: srcDept, costCentre: costCentre(srcSite, srcDept), hours: kind === 'نقل' ? Number(hours) : undefined, amount },
      target: { label: kind === 'نقل' ? 'الهدف' : 'راتبه الشهري', siteId: tgtSite, department: tgtDept, costCentre: costCentre(tgtSite, tgtDept), hours: kind === 'نقل' ? Number(hours) : undefined, amount },
      decidedBy, decidedAt: date, reason, period: 'آب 2026', status: 'مسوّدة',
    })
    onClose()
    setJobNo(''); setName(''); setReason('')
  }

  return (
    <Modal open={open} onClose={onClose} title="تحويل داخلي جديد" icon={<ArrowRightLeft className="w-4 h-4" />} refId="IR-8 · BR-18" width="max-w-2xl"
      footer={<><Button variant="secondary" onClick={onClose}>إلغاء</Button><Button variant="primary" icon={<PlusCircle className="w-3.5 h-3.5" />} onClick={submit}>إنشاء الحركة</Button></>}>
      <Field label="نوع الحركة" required>
        <Segmented value={kind} onChange={setKind} options={[{ value: 'نقل', label: 'نقل — ساعات بين أقسام' }, { value: 'على راتبه', label: 'على راتبه — دورة إلى الراتب الشهري' }]} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="الرقم الوظيفي" required><Input numeric value={jobNo} onChange={(e) => setJobNo(e.target.value)} placeholder="80017" /></Field>
        <Field label="اسم الموظف" required><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="اسم الموظف" /></Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label={kind === 'نقل' ? 'موقع المصدر' : 'موقع الدورة المصدر'}>
          <Select value={srcSite} onChange={(e) => { setSrcSite(e.target.value); setSrcDept(SITES.find((s) => s.id === e.target.value)!.departments[0]) }}>
            {SITES.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
        </Field>
        <Field label="قسم المصدر">
          <Select value={srcDept} onChange={(e) => setSrcDept(e.target.value)}>
            {SITES.find((s) => s.id === srcSite)!.departments.map((d) => <option key={d} value={d}>{d}</option>)}
          </Select>
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label={kind === 'نقل' ? 'موقع الهدف' : 'موقع الراتب الشهري'}>
          <Select value={tgtSite} onChange={(e) => { setTgtSite(e.target.value); setTgtDept(SITES.find((s) => s.id === e.target.value)!.departments[0]) }}>
            {SITES.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
        </Field>
        <Field label="قسم الهدف">
          <Select value={tgtDept} onChange={(e) => setTgtDept(e.target.value)}>
            {SITES.find((s) => s.id === tgtSite)!.departments.map((d) => <option key={d} value={d}>{d}</option>)}
          </Select>
        </Field>
      </div>
      <div className="grid grid-cols-3 gap-3">
        <Field label="عدد الساعات" hint="أو اترك 0 واستخدم مبلغاً مباشراً"><Input numeric value={hours} onChange={(e) => setHours(e.target.value)} /></Field>
        <Field label="سعر الساعة"><Input numeric value={rate} onChange={(e) => setRate(e.target.value)} /></Field>
        <Field label="المبلغ الناتج (محسوب)"><Input numeric readOnly value={amount.toFixed(3)} className="bg-slate-100 text-slate-500" /></Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="من قرّر" required>
          <Select value={decidedBy} onChange={(e) => setDecidedBy(e.target.value)}>
            {USERS.map((u) => <option key={u.id} value={u.name}>{u.name} — {u.role}</option>)}
          </Select>
        </Field>
        <Field label="تاريخ القرار" required><Input type="date" numeric value={date} onChange={(e) => setDate(e.target.value)} /></Field>
      </div>
      <Field label="السبب" required hint="حركة صريحة، لا مسح رقم — تُسجَّل بسبب موثَّق دائماً">
        <Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="سبب الحركة…" />
      </Field>
      <div className="rounded border border-blue-200 bg-blue-50 p-2 flex items-center justify-between text-[11px] text-blue-800">
        <span className="flex items-center gap-1"><Scale className="w-3.5 h-3.5" /> فحص الاتزان</span>
        <span className="font-bold">مصدر <Num value={-amount} kind="money" tone="bad" className="mx-1" /> = هدف <Num value={amount} kind="money" tone="good" className="mx-1" /></span>
      </div>
    </Modal>
  )
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [items, setItems] = useState<Transfer[]>(TRANSFERS)
  const [kindFilter, setKindFilter] = useState<'all' | TransferKind>('all')
  const [periodFilter, setPeriodFilter] = useState('all')
  const [search, setSearch] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [newOpen, setNewOpen] = useState(false)
  const [flash, setFlash] = useState(false)

  const periods = useMemo(() => Array.from(new Set(items.map((t) => t.period))), [items])

  const filtered = items.filter((t) => {
    if (kindFilter !== 'all' && t.kind !== kindFilter) return false
    if (periodFilter !== 'all' && t.period !== periodFilter) return false
    if (search.trim() && !t.name.includes(search) && !t.jobNo.includes(search)) return false
    return true
  })

  // PRD-INV-9 — the KPI band totals the filtered set the table shows, and declares
  // the row count under it; a total that ignores the active filter hides rows.
  const kpi = useMemo(() => ({
    total: filtered.length,
    naql: filtered.filter((t) => t.kind === 'نقل').length,
    raatbah: filtered.filter((t) => t.kind === 'على راتبه').length,
    counted: filtered.filter((t) => t.status !== 'ملغى').length,
    amount: +filtered.filter((t) => t.status !== 'ملغى').reduce((s, t) => s + t.source.amount, 0).toFixed(3),
    balanced: filtered.every((t) => t.source.amount === t.target.amount),
  }), [filtered])

  const selected = items.find((t) => t.id === selectedId) ?? null

  function createTransfer(t: Transfer) {
    setItems((arr) => [t, ...arr])
    setFlash(true)
    setTimeout(() => setFlash(false), 2000)
  }

  const cols: Col<Transfer>[] = [
    { key: 'kind', header: 'النوع', render: (t) => <Badge tone={KIND_TONE[t.kind]}>{t.kind === 'نقل' ? <Repeat className="w-3 h-3" /> : <MoveRight className="w-3 h-3" />}{t.kind}</Badge> },
    {
      key: 'name', header: 'الشخص', sticky: true, render: (t) => (
        <button onClick={() => setSelectedId(t.id)} className="text-right hover:text-blue-700">
          <div className="font-bold text-slate-800">{t.name}</div>
          <Code className="text-[10px] text-slate-400">{t.jobNo} · {t.id}</Code>
        </button>
      ),
    },
    { key: 'source', header: 'المصدر', render: (t) => <><div className="text-slate-700">{siteById(t.source.siteId).name} — {t.source.department}</div><Code className="text-[9px] text-slate-400">{t.source.costCentre}</Code></> },
    { key: 'target', header: 'الهدف', render: (t) => <><div className="text-slate-700">{siteById(t.target.siteId).name} — {t.target.department}</div><Code className="text-[9px] text-slate-400">{t.target.costCentre}</Code></> },
    { key: 'debit', header: 'مدين (المصدر)', numeric: true, total: (rs) => <Num value={-rs.reduce((s, t) => s + t.source.amount, 0)} kind="money" tone="total" />, render: (t) => <Num value={-t.source.amount} kind="money" tone="bad" /> },
    { key: 'credit', header: 'دائن (الهدف)', numeric: true, total: (rs) => <Num value={rs.reduce((s, t) => s + t.target.amount, 0)} kind="money" tone="total" />, render: (t) => <Num value={t.target.amount} kind="money" tone="good" /> },
    { key: 'balance', header: 'الاتزان', align: 'center', render: (t) => t.source.amount === t.target.amount ? <CircleCheck className="w-4 h-4 text-emerald-600 mx-auto" /> : <CircleX className="w-4 h-4 text-red-600 mx-auto" /> },
    { key: 'by', header: 'من قرّر', render: (t) => <span className="text-[11px]">{t.decidedBy}</span> },
    { key: 'reason', header: 'السبب', width: '220px', render: (t) => <span className="text-[10px] text-slate-500 leading-snug">{t.reason}</span> },
    { key: 'date', header: 'التاريخ', render: (t) => <Code className="text-[10px]">{t.decidedAt}</Code> },
    { key: 'status', header: 'الحالة', render: (t) => <Badge tone={STATUS_TONE[t.status]}>{t.status}</Badge> },
  ]

  return (
    <Page
      screen={screen}
      icon={<ArrowRightLeft className="w-4 h-4" />}
      toolbar={
        <>
          <Control label={<Search className="w-3 h-3" />}>
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="بحث بالاسم أو الرقم الوظيفي"
              className="text-xs bg-transparent border-0 focus:ring-0 focus:outline-none text-slate-800 w-40" />
            {search && <button onClick={() => setSearch('')}><X className="w-3 h-3 text-slate-400" /></button>}
          </Control>
          <Segmented value={kindFilter} onChange={setKindFilter} options={[{ value: 'all', label: 'الكل' }, { value: 'نقل', label: 'نقل' }, { value: 'على راتبه', label: 'على راتبه' }]} />
          <Control label={<CalendarClock className="w-3 h-3" />}>
            <ControlSelect value={periodFilter} onChange={(e) => setPeriodFilter(e.target.value)}>
              <option value="all">كل الفترات</option>
              {periods.map((p) => <option key={p} value={p}>{p}</option>)}
            </ControlSelect>
          </Control>
        </>
      }
      actions={<>
        {flash && <span className="text-emerald-600 text-[11px] font-semibold flex items-center gap-1"><CircleCheck className="w-3.5 h-3.5" /> تم إنشاء الحركة</span>}
        <Button variant="primary" icon={<PlusCircle className="w-3.5 h-3.5" />} onClick={() => setNewOpen(true)}>تحويل جديد</Button>
      </>}
    >
      <Callout className="shrink-0" tone="amber" icon={<Ban className="w-4 h-4" />} title="لم تكن هذه حركات — كانت مسحاً" right={<RefTag>IR-8 · BR-18</RefTag>}>
        سابقاً، «نقل» و«على راتبه» كانا يُنفَّذان بمسح السعر اليومي يدوياً داخل نفس الصف — فيختفي الأثر ويصبح الرقم النهائي إجمالاً واحداً بلا مصدر.
        هنا كل حركة <b>حركة نقل صريحة</b>: المصدر يبقى ظاهراً بمقابل صفري (transferred)، والهدف يستقبل بنداً مصنَّفاً، والاثنان مرتبطان — فلا يمكن لكاشف الازدواج (PRD-INV-4) أن يخلط حركة مشروعة بدفعة مزدوجة، ولا العكس.
      </Callout>

      <div className="shrink-0 grid grid-cols-2 md:grid-cols-5 gap-3">
        <div className="card p-2.5"><div className="micro">إجمالي الحركات</div><Num value={kpi.total} kind="int" className="block text-2xl font-bold mt-0.5" /><RowCount n={items.length} label="حركة بالسجل" className="block mt-0.5" /></div>
        <div className="card p-2.5"><div className="micro">نقل (بين أقسام)</div><Num value={kpi.naql} kind="int" className="block text-2xl font-bold mt-0.5 text-purple-600" /></div>
        <div className="card p-2.5"><div className="micro">على راتبه (دورة ← شهري)</div><Num value={kpi.raatbah} kind="int" className="block text-2xl font-bold mt-0.5 text-cyan-600" /></div>
        <div className="card p-2.5"><div className="micro">إجمالي المبلغ المنقول</div><Num value={kpi.amount} kind="money" className="block text-2xl font-bold mt-0.5" /><RowCount n={kpi.counted} label="حركة غير ملغاة" className="block mt-0.5" /></div>
        <div className="card p-2.5 flex items-center justify-between">
          <div>
            <div className="micro">فحص الاتزان</div>
            <span className={`block text-sm font-bold mt-0.5 ${kpi.balanced ? 'text-emerald-600' : 'text-red-600'}`}>
              {kpi.balanced ? <><Num value={100} kind="int" suffix="٪" bold /> متزنة</> : 'يوجد اختلال'}
            </span>
            <RowCount n={kpi.total} label="حركة مفحوصة" className="block mt-0.5" />
          </div>
          {kpi.balanced ? <CircleCheck className="w-6 h-6 text-emerald-500" /> : <CircleX className="w-6 h-6 text-red-500" />}
        </div>
      </div>

      <Card title="سجل التحويلات الداخلية" icon={<ArrowRightLeft className="w-3.5 h-3.5" />} refId="§3.2.6" dense bodyClass="p-0" className="flex-1 min-h-0"
        footer={<RowCount n={filtered.length} label="حركة" />}>
        <DataTable
          cols={cols}
          rows={filtered}
          rowKey={(t) => t.id}
          selectedKey={selectedId ?? undefined}
          onRowClick={(t) => setSelectedId(t.id)}
          rowTone={(t) => t.status === 'ملغى' ? 'muted' : t.status === 'مسوّدة' ? 'warn' : undefined}
          footer
          countLabel="حركة"
        />
      </Card>

      <NewTransferModal open={newOpen} onClose={() => setNewOpen(false)} onCreate={createTransfer} nextSeq={items.length + 1} />

      <Drawer open={!!selected} onClose={() => setSelectedId(null)} title={selected ? `${selected.name} — ${selected.id}` : ''} icon={<ArrowRightLeft className="w-4 h-4" />}>
        {selected && (
          <>
            <div className="flex items-center gap-2">
              <Badge tone={KIND_TONE[selected.kind]}>{selected.kind}</Badge>
              <Badge tone={STATUS_TONE[selected.status]}>{selected.status}</Badge>
              <span className="text-[11px] text-slate-500">{selected.period}</span>
            </div>
            <Card title="أثر الحركة على الطرفين" dense bodyClass="p-2.5">
              <div className="grid grid-cols-2 gap-2 items-center">
                <SideBlock side={selected.source} sign="−" />
                <SideBlock side={selected.target} sign="+" />
              </div>
              <div className="flex items-center justify-center mt-2">
                <MoveRight className="w-5 h-5 text-slate-300" />
              </div>
            </Card>
            <Card title="فحص الاتزان" icon={<Scale className="w-3.5 h-3.5" />} dense bodyClass="p-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-500">مدين المصدر + دائن الهدف</span>
                <span className="flex items-center gap-1 font-bold">
                  <Num value={-selected.source.amount} kind="money" tone="bad" />
                  <span className="text-slate-400">+</span>
                  <Num value={selected.target.amount} kind="money" tone="good" />
                  <span className="text-slate-400">=</span>
                  <Num value={selected.target.amount - selected.source.amount} kind="money" tone={selected.target.amount === selected.source.amount ? 'total' : 'bad'} />
                </span>
              </div>
              <p className="text-[10px] text-slate-500 mt-1.5">{selected.target.amount === selected.source.amount ? 'متزنة — المبلغ المسحوب من المصدر يساوي تماماً المبلغ الذي استقبله الهدف. لا فرق، لا صرف مزدوج.' : 'اختلال — يتطلب مراجعة قبل الاعتماد.'}</p>
            </Card>
            <Card title="القرار والسبب" dense bodyClass="p-2.5 space-y-1.5 text-xs">
              <div className="flex justify-between"><span className="text-slate-500">من قرّر</span><span className="font-semibold">{selected.decidedBy}</span></div>
              <div className="flex justify-between"><span className="text-slate-500">التاريخ</span><Code>{selected.decidedAt}</Code></div>
              <p className="text-[11px] text-slate-600 pt-1 border-t border-slate-100">{selected.reason}</p>
            </Card>
          </>
        )}
      </Drawer>
    </Page>
  )
}
