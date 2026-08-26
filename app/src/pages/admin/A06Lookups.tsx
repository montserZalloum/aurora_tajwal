import { useEffect, useState } from 'react'
import {
  List, Building2, Globe2, FileSignature, Landmark, AlertCircle, Wallet, Scale, Boxes,
  Plus, Pencil, Power, CheckCircle2, ShieldAlert,
} from 'lucide-react'
import { Page } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge, type Tone } from '../../ui/Badge'
import { Button, IconButton } from '../../ui/Button'
import { Field, Input, Textarea } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { SideTabs } from '../../ui/Tabs'
import type { ScreenDef } from '../../nav/screens'
import {
  SITES, NATIONALITIES, BANKS, REASON_CODES, ALLOWANCE_TYPES, ATT_TYPE_TONE, type AttendanceType,
} from '../../data/core'
import { EMPLOYEES, employeesByDept } from '../../data/employees'
import { SETTLEMENTS } from '../../data/payroll'
import { NON_LABOR } from '../../data/billing'

type LookupItem = {
  id: string
  code: string
  name: string
  /** ReactNode so counts inside the label still render through <Num> (DS-11). */
  meta: React.ReactNode
  amount?: number
  badges: { label: React.ReactNode; tone: Tone }[]
  usage: number
  active: boolean
}

const seedCount = (key: string, spread: number) => {
  let h = 0
  for (const c of key) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return 6 + (h % spread)
}

const CONTRACT_TYPES: { code: AttendanceType; label: string; desc: string; template: string }[] = [
  { code: 'شهري', label: 'شهري ثابت', desc: 'راتب شهري ثابت — نموذج monthly', template: 'monthly' },
  { code: 'شفتات', label: 'شفتات دوّارة', desc: 'أنماط شفت متتالية — نموذج shifts', template: 'shifts' },
  { code: 'يوميات', label: 'يوميات', desc: 'أجر باليوم/الساعة — نموذج daily_wage', template: 'daily_wage' },
  { code: 'مقطوع', label: 'مقطوع', desc: 'مبلغ مقطوع طوال الخدمة — نموذج lump_sum', template: 'lump_sum' },
]

const SETTLEMENT_CATEGORIES = ['فرق ساعات', 'فرق سعر', 'خصم إداري', 'مكافأة', 'تصحيح شهر سابق', 'نقل داخلي'] as const
const NON_LABOR_KINDS = ['سقالات', 'حراريات', 'آليات', 'عدد وأدوات', 'مواد'] as const

function buildDomains() {
  const departments: LookupItem[] = SITES.flatMap((s) =>
    s.departments.map((d, i) => ({
      id: `${s.id}-D${i + 1}`, code: `${s.id}-D${i + 1}`, name: d, meta: s.name,
      badges: [{ label: s.profile, tone: s.tone }],
      usage: employeesByDept(s.id, d).length, active: true,
    })),
  )

  const nationalities: LookupItem[] = NATIONALITIES.map((n, i) => ({
    id: `NAT-${i + 1}`, code: `NAT-${i + 1}`, name: n, meta: n === 'أردني' ? 'عمالة محلية' : 'عمالة وافدة',
    badges: n === 'أردني' ? [{ label: 'محلية', tone: 'blue' as Tone }] : [{ label: 'وافدة', tone: 'cyan' as Tone }],
    usage: EMPLOYEES.filter((e) => e.nationality === n).length, active: true,
  }))

  const contractTypes: LookupItem[] = CONTRACT_TYPES.map((t, i) => ({
    id: `CT-${i + 1}`, code: `CT-${i + 1}`, name: t.label, meta: t.desc,
    badges: [{ label: t.template, tone: ATT_TYPE_TONE[t.code] }],
    usage: EMPLOYEES.flatMap((e) => e.contracts).filter((c) => c.attendanceType === t.code).length, active: true,
  }))

  const banks: LookupItem[] = BANKS.map((b) => ({
    id: b.code, code: b.code, name: b.name, meta: b.swift,
    badges: [{ label: 'SWIFT', tone: 'slate' as Tone }],
    usage: EMPLOYEES.filter((e) => e.bank === b.name).length, active: true,
  }))

  const reasonCodes: LookupItem[] = REASON_CODES.map((r) => ({
    id: r.code, code: r.code, name: r.label, meta: r.applies,
    badges: [r.requiresDoc ? { label: 'يتطلب مستند', tone: 'amber' as Tone } : { label: 'بدون مستند', tone: 'slate' as Tone }],
    usage: seedCount(r.code, 140), active: true,
  }))

  const allowanceTypes: LookupItem[] = ALLOWANCE_TYPES.map((a) => ({
    id: a.code, code: a.code, name: a.label,
    meta: a.taxable ? 'خاضع للضريبة' : 'غير خاضع للضريبة',
    amount: a.default || undefined,
    badges: [{ label: a.kind, tone: a.kind === 'بدل' ? 'emerald' as Tone : 'red' as Tone }],
    usage: seedCount(a.code, 260), active: true,
  }))

  const settlementCategories: LookupItem[] = SETTLEMENT_CATEGORIES.map((c, i) => {
    const rows = SETTLEMENTS.filter((s) => s.category === c)
    const total = rows.reduce((s, r) => s + Math.abs(r.amount), 0)
    return {
      id: `STC-${i + 1}`, code: `STC-${i + 1}`, name: c,
      meta: c === 'خصم إداري' ? 'دائماً بإشارة سالبة' : 'حسب طبيعة الحالة',
      amount: total,
      badges: [{ label: <><Num kind="int" value={rows.length} /> تسوية</>, tone: 'purple' as Tone }],
      usage: rows.length, active: true,
    }
  })

  const nonLaborKinds: LookupItem[] = NON_LABOR_KINDS.map((k, i) => {
    const rows = NON_LABOR.filter((n) => n.kind === k)
    const avgPrice = rows.length ? rows.reduce((s, r) => s + r.contractPrice, 0) / rows.length : 0
    return {
      id: `NLK-${i + 1}`, code: `NLK-${i + 1}`, name: k,
      meta: <><Num kind="int" value={rows.length} /> بند مرتبط في دليل البنود</>,
      amount: avgPrice,
      badges: [{ label: 'غير عمالي', tone: 'orange' as Tone }],
      usage: rows.length, active: true,
    }
  })

  return {
    dept: departments, nat: nationalities, ct: contractTypes, bank: banks,
    reason: reasonCodes, allow: allowanceTypes, stl: settlementCategories, nl: nonLaborKinds,
  }
}

const INITIAL = buildDomains()

type DomainMeta = {
  id: keyof typeof INITIAL
  label: string
  icon: React.ReactNode
  refId: string
  nameLabel: string
  metaLabel: string
  countLabel: string
  metaMono?: boolean
  showAmount?: boolean
  amountLabel?: string
  note: string
}

const DOMAINS: DomainMeta[] = [
  { id: 'dept', label: 'الأقسام', icon: <Building2 className="w-3.5 h-3.5" />, refId: 'FR-EMP-6', nameLabel: 'القسم', metaLabel: 'الموقع', countLabel: 'قسم', note: 'الأقسام مشتقة من مواقع العمل (A-2) — كيان مؤرَّخ بتواريخ فتح/إغلاق.' },
  { id: 'nat', label: 'الجنسيات', icon: <Globe2 className="w-3.5 h-3.5" />, refId: 'FR-EMP-6', nameLabel: 'الجنسية', metaLabel: 'التصنيف', countLabel: 'جنسية', note: 'قائمة مغلقة تُستخدم في نموذج تعريف الموظف (E-2) ولوحة الامتثال.' },
  { id: 'ct', label: 'أنواع العقود', icon: <FileSignature className="w-3.5 h-3.5" />, refId: 'FR-EMP-6', nameLabel: 'نوع العقد', metaLabel: 'نموذج الاحتساب', countLabel: 'نوع عقد', note: 'كل نوع يربط بقالب حساب أجر من كتالوج الطبقة 3 (§4.3) — لا يُنشأ نوع عقد بلا نموذج مرتبط.' },
  { id: 'bank', label: 'البنوك', icon: <Landmark className="w-3.5 h-3.5" />, refId: 'FR-EMP-6', nameLabel: 'البنك', metaLabel: 'رمز السويفت', countLabel: 'بنك', metaMono: true, note: 'قائمة مرجعية مغلقة — لا يُسمح بإدخال اسم بنك كنص حر عند تعريف قناة الصرف أو الآيبان.' },
  { id: 'reason', label: 'رموز الأسباب', icon: <AlertCircle className="w-3.5 h-3.5" />, refId: 'FR-ATT-14', nameLabel: 'رمز السبب', metaLabel: 'ينطبق على', countLabel: 'رمز سبب', note: 'يُلزم بها كل تعديل دوام أو استقطاع أو إعادة فتح كشف مقفل — بعضها يفرض إرفاق مستند.' },
  { id: 'allow', label: 'أنواع البدلات والاستقطاعات', icon: <Wallet className="w-3.5 h-3.5" />, refId: 'FR-PAY-11', nameLabel: 'البند', metaLabel: 'المعالجة الضريبية', countLabel: 'نوع بند', showAmount: true, amountLabel: 'القيمة الافتراضية', note: 'تُستخدم في محرك القواعد كمعاملات لقالب allowance_proration.' },
  { id: 'stl', label: 'فئات التسويات', icon: <Scale className="w-3.5 h-3.5" />, refId: '§9.2', nameLabel: 'الفئة', metaLabel: 'ملاحظة', countLabel: 'فئة تسوية', showAmount: true, amountLabel: 'إجمالي القيمة المطلقة', note: 'تصنيف حركات التسوية اليدوية (STL) — كل تسوية تحمل فئة واحدة وسبباً واعتماداً.' },
  { id: 'nl', label: 'أنواع البنود غير العمالية', icon: <Boxes className="w-3.5 h-3.5" />, refId: 'FR-BIL-9', nameLabel: 'نوع البند', metaLabel: 'الاستخدام', countLabel: 'نوع بند', showAmount: true, amountLabel: 'متوسط سعر العقد', note: 'مواد وعدد وآليات تُفوتر مستقلة عن ساعات العمل — تغذّي دليل البنود (NL) في A-3/A-4.' },
]

type FormState = { name: string; code: string; meta: string; amount: string }
const emptyForm = (): FormState => ({ name: '', code: '', meta: '', amount: '' })

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [active, setActive] = useState<DomainMeta['id']>('dept')
  const [domains, setDomains] = useState(INITIAL)
  const [modal, setModal] = useState<{ mode: 'add' | 'edit'; id?: string } | null>(null)
  const [form, setForm] = useState<FormState>(emptyForm())
  const [toast, setToast] = useState<string | null>(null)

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 2600)
    return () => clearTimeout(t)
  }, [toast])

  const meta = DOMAINS.find((d) => d.id === active)!
  const rows = domains[active]
  const totalActive = Object.values(domains).flat().filter((r) => r.active).length
  const totalInactive = Object.values(domains).flat().filter((r) => !r.active).length

  const openAdd = () => { setModal({ mode: 'add' }); setForm(emptyForm()) }
  const openEdit = (r: LookupItem) => {
    setModal({ mode: 'edit', id: r.id })
    setForm({ name: r.name, code: r.code, meta: typeof r.meta === 'string' ? r.meta : '', amount: r.amount != null ? String(r.amount) : '' })
  }
  const toggleActive = (r: LookupItem) => {
    setDomains((prev) => ({ ...prev, [active]: prev[active].map((x) => x.id === r.id ? { ...x, active: !x.active } : x) }))
    setToast(`${r.active ? 'تم إيقاف' : 'تم تفعيل'} «${r.name}»`)
  }
  const submit = () => {
    if (!form.name.trim()) return
    if (modal?.mode === 'edit' && modal.id) {
      setDomains((prev) => ({ ...prev, [active]: prev[active].map((x) => x.id === modal.id ? { ...x, name: form.name, code: form.code || x.code, meta: form.meta || x.meta, amount: form.amount ? +form.amount : x.amount } : x) }))
      setToast(`تم تعديل «${form.name}»`)
    } else {
      const id = `${active.toUpperCase()}-N${rows.length + 1}`
      const item: LookupItem = {
        id, code: form.code || id, name: form.name.trim(), meta: form.meta || '—',
        amount: form.amount ? +form.amount : undefined, badges: [{ label: 'جديد', tone: 'blue' }], usage: 0, active: true,
      }
      setDomains((prev) => ({ ...prev, [active]: [...prev[active], item] }))
      setToast(`تمت إضافة «${item.name}» إلى ${meta.label}`)
    }
    setModal(null)
  }

  const cols: Col<LookupItem>[] = [
    { key: 'code', header: 'الرمز', render: (r) => <Code>{r.code}</Code>, width: '90px', sticky: true },
    { key: 'name', header: meta.nameLabel, render: (r) => (
      <div className="flex items-center gap-1.5">
        <span className={r.active ? 'font-bold text-slate-800' : 'font-bold text-slate-400 line-through'}>{r.name}</span>
        {r.badges.map((b, i) => <Badge key={i} tone={b.tone}>{b.label}</Badge>)}
      </div>
    ) },
    { key: 'meta', header: meta.metaLabel, render: (r) => meta.metaMono ? <Code>{r.meta}</Code> : <span className="text-slate-600">{r.meta}</span> },
    ...(meta.showAmount ? [{ key: 'amount', header: meta.amountLabel ?? 'القيمة', numeric: true, render: (r: LookupItem) => r.amount != null ? <Num kind="money" value={r.amount} /> : <span className="text-slate-300">—</span> } as Col<LookupItem>] : []),
    { key: 'usage', header: 'عدد مرات الاستخدام', numeric: true, render: (r) => <Num kind="int" bold value={r.usage} />, total: (rs) => <Num kind="int" tone="total" value={rs.reduce((s, x) => s + x.usage, 0)} /> },
    { key: 'status', header: 'الحالة', align: 'center', render: (r) => r.active ? <Badge tone="emerald" dot>نشط</Badge> : <Badge tone="slate" dot>موقوف</Badge> },
    { key: 'actions', header: '', align: 'center', width: '80px', render: (r) => (
      <div className="flex items-center justify-center gap-1">
        <IconButton icon={<Pencil className="w-3.5 h-3.5" />} onClick={() => openEdit(r)} title="تعديل" />
        <IconButton icon={<Power className="w-3.5 h-3.5" />} onClick={() => toggleActive(r)} title={r.active ? 'إيقاف' : 'تفعيل'} className={r.active ? '' : 'text-emerald-600'} />
      </div>
    ) },
  ]

  return (
    <Page
      screen={screen}
      icon={<List className="w-4 h-4" />}
      actions={toast ? <span className="text-emerald-600 text-xs font-semibold flex items-center gap-1"><CheckCircle2 className="w-4 h-4" />{toast}</span> : undefined}
      flush
      scroll={false}
    >
      <div className="flex-1 flex min-h-0 min-w-0">
      <SideTabs
        title="مجالات القوائم المرجعية"
        tabs={DOMAINS.map((d) => ({ id: d.id, label: d.label, icon: d.icon, badge: <Badge tone="slate" mono>{domains[d.id].length}</Badge> }))}
        active={active}
        onChange={(id) => setActive(id as DomainMeta['id'])}
        footer={
          <div className="space-y-1">
            <div className="flex items-center justify-between"><span className="text-slate-400">عناصر نشطة</span><Num kind="int" value={totalActive} className="text-emerald-400" /></div>
            <div className="flex items-center justify-between"><span className="text-slate-400">عناصر موقوفة</span><Num kind="int" value={totalInactive} className="text-slate-500" /></div>
          </div>
        }
      />
      <div className="flex-1 min-w-0 min-h-0 overflow-y-auto p-3 space-y-3">
        <div className="grid grid-cols-4 gap-3">
          <KpiCard label="مجالات القوائم المرجعية" value={<Num kind="int" value={DOMAINS.length} />} icon={<List className="w-4 h-4" />} tone="slate" context="كل مجال بجدوله وضوابطه" />
          <KpiCard label={`عناصر ${meta.label}`} value={<Num kind="int" value={rows.length} />} icon={meta.icon} tone="blue" context={meta.countLabel} />
          <KpiCard label="إجمالي مرات الاستخدام" value={<Num kind="int" value={rows.reduce((s, r) => s + r.usage, 0)} />} icon={<Scale className="w-4 h-4" />} tone="purple" context="عبر العقود وكشوف الرواتب" />
          <KpiCard label="عناصر موقوفة في هذا المجال" value={<Num kind="int" value={rows.filter((r) => !r.active).length} />} icon={<Power className="w-4 h-4" />} tone="amber" context="لا تُطرح في نماذج الإدخال الجديدة" />
        </div>

        {active === 'bank' && (
          <Callout tone="amber" title="البنوك قائمة مرجعية مغلقة" icon={<ShieldAlert className="w-3.5 h-3.5" />}>
            لا يُسمح بإدخال اسم بنك كنص حر عند تعريف قناة الصرف أو الآيبان لأي موظف — يجب الاختيار من هذه القائمة فقط. إضافة بنك جديد هنا تجعله فوراً متاحاً في كل نماذج الموظفين (E-2) وملفات الصرف.
          </Callout>
        )}

        <Card
          title={meta.label}
          icon={meta.icon}
          refId={meta.refId}
          actions={<Button variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={openAdd}>إضافة عنصر</Button>}
          footer={<span className="text-[11px] text-slate-500">{meta.note}</span>}
        >
          <DataTable cols={cols} rows={rows} rowKey={(r) => r.id} rowTone={(r) => r.active ? undefined : 'muted'} footer countLabel={meta.countLabel} />
        </Card>
      </div>
      </div>

      <Modal
        open={!!modal}
        onClose={() => setModal(null)}
        title={`${modal?.mode === 'edit' ? 'تعديل عنصر في' : 'إضافة عنصر إلى'} «${meta.label}»`}
        icon={<Plus className="w-4 h-4" />}
        refId={meta.refId}
        footer={<>
          <Button variant="secondary" onClick={() => setModal(null)}>إلغاء</Button>
          <Button variant="primary" onClick={submit}>حفظ</Button>
        </>}
      >
        <div className="grid grid-cols-2 gap-3">
          <Field label="الرمز" hint="اتركه فارغاً للترقيم التلقائي">
            <Input value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} className="ltr text-left" />
          </Field>
          <Field label={meta.nameLabel} required>
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </Field>
          <Field label={meta.metaLabel} className="col-span-2">
            <Textarea value={form.meta} onChange={(e) => setForm({ ...form, meta: e.target.value })} />
          </Field>
          {meta.showAmount && (
            <Field label={meta.amountLabel ?? 'القيمة'}>
              <Input numeric value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} placeholder="0.000" />
            </Field>
          )}
        </div>
      </Modal>
    </Page>
  )
}
