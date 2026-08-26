import { useCallback, useEffect, useState } from 'react'
import {
  UserSquare2, FileText, ShieldCheck, CreditCard, Fingerprint, Paperclip,
  Save, CheckCircle2, AlertTriangle, Trash2, UserCheck, Building2, Tag, Upload, Plus,
} from 'lucide-react'
import { Page } from '../../ui/Page'
import { Card, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Field, Input, Select, Textarea, Checkbox } from '../../ui/Field'
import { Badge, RefTag, type Tone } from '../../ui/Badge'
import { Button, IconButton } from '../../ui/Button'
import { SideTabs, type TabDef } from '../../ui/Tabs'
import { Num, Code } from '../../ui/Num'
import {
  FEATURED, SITES, siteById, JOB_TITLES, GRADES, NATIONALITIES, BANKS,
  DISBURSEMENT_CHANNELS, EXCHANGE_HOUSES, TAGS, SS_EMPLOYEE_RATE, SS_EMPLOYER_RATE,
  type AttendanceType,
} from '../../data'
import type { ScreenDef } from '../../nav/screens'

const CHANNEL_OPTIONS = DISBURSEMENT_CHANNELS.filter((c) => c !== 'موقف — أمانات')
const CANDIDATE_TAGS = [
  ...TAGS.filter((t) => t.appliesTo === 'موظف').map((t) => t.name),
  'إشراف موقع', 'فني سقايل', 'سكن مؤمن', 'بدل تنقل',
]

type IdentifierKind = 'biotime' | 'badge' | 'serial'
type IdentifierRow = { id: number; kind: IdentifierKind; value: string; scope: string; from: string }

type DocRow = { id: number; name: string; kind: string; uploadedAt: string; status: 'قيد المراجعة' | 'مقبولة' | 'مرفوضة' }

const INITIAL_DOCS: DocRow[] = [
  { id: 1, name: 'صورة الرقم الوطني', kind: 'هوية', uploadedAt: '2026-08-18', status: 'مقبولة' },
  { id: 2, name: 'نسخة العقد الموقّع', kind: 'عقد', uploadedAt: '2026-08-18', status: 'مقبولة' },
  { id: 3, name: 'صورة شخصية حديثة', kind: 'أخرى', uploadedAt: '2026-08-19', status: 'قيد المراجعة' },
]

type EmpForm = {
  masterId: string; nameAr: string; nameEn: string; natId: string; passport: string; nationality: string
  birthDate: string; hireDate: string; gender: 'ذكر' | 'أنثى'; siteId: string; department: string
  attType: AttendanceType; jobCode: string; grade: string; baseRate: string
  ssEnrolled: boolean; ssNumber: string; insuranceWage: string
  fpExempt: boolean
  channel: string; bank: string; iban: string; walletProvider: string; walletPhone: string; chequeNo: string
  exchangeHouse: string; exchangeBranch: string; exchangeDocId: string
  paymentStatus: 'normal' | 'موقف' | 'موقف_للمخالصة'
  empStatus: 'نشط' | 'تحت التجربة' | 'موقوف' | 'مؤرشف'
}

function makeInitialForm(): EmpForm {
  return {
    masterId: FEATURED.jobNo, nameAr: FEATURED.name, nameEn: FEATURED.nameEn, natId: FEATURED.nationalId,
    passport: '', nationality: FEATURED.nationality, birthDate: FEATURED.birthDate, hireDate: FEATURED.hireDate,
    gender: FEATURED.gender, siteId: FEATURED.siteId, department: FEATURED.department, attType: FEATURED.attendanceType,
    jobCode: FEATURED.jobCode, grade: FEATURED.grade, baseRate: FEATURED.monthlyWage.toFixed(3),
    ssEnrolled: FEATURED.ssEnrolled, ssNumber: `SS-${FEATURED.jobNo}`, insuranceWage: (FEATURED.insuranceWage || FEATURED.monthlyWage).toFixed(3),
    fpExempt: FEATURED.fingerprintExempt,
    channel: (CHANNEL_OPTIONS as readonly string[]).includes(FEATURED.channel) ? FEATURED.channel : CHANNEL_OPTIONS[0],
    bank: FEATURED.bank, iban: FEATURED.iban, walletProvider: 'زين كاش', walletPhone: FEATURED.phone, chequeNo: '',
    exchangeHouse: EXCHANGE_HOUSES[0], exchangeBranch: '', exchangeDocId: FEATURED.nationalId,
    paymentStatus: FEATURED.held ? 'موقف' : 'normal',
    empStatus: FEATURED.status,
  }
}

function makeInitialIdentifiers(): IdentifierRow[] {
  return FEATURED.badges.map((b, i) => ({ id: i + 1, kind: i === 0 ? 'biotime' : 'badge', value: b.badge, scope: `${b.device}`, from: b.from }))
}

const RATE_LABEL: Record<AttendanceType, string> = {
  'شهري': 'الراتب الأساسي الشهري (JOD)',
  'يوميات': 'اليومية التعاقدية (JOD/يوم)',
  'شفتات': 'أجر الساعة التعاقدي (JOD/ساعة)',
  'مقطوع': 'القيمة المقطوعة الشهرية (JOD)',
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [form, setForm] = useState<EmpForm>(makeInitialForm)
  const [identifiers, setIdentifiers] = useState<IdentifierRow[]>(makeInitialIdentifiers)
  const [tags, setTags] = useState<string[]>(FEATURED.tags)
  const [docs, setDocs] = useState<DocRow[]>(INITIAL_DOCS)
  const [notes, setNotes] = useState('')
  const [activeTab, setActiveTab] = useState('basic')
  const [saved, setSaved] = useState(false)
  const [saveError, setSaveError] = useState(false)

  const set = <K extends keyof EmpForm>(k: K, v: EmpForm[K]) => setForm((f) => ({ ...f, [k]: v }))

  const site = siteById(form.siteId)
  const held = form.paymentStatus !== 'normal'

  const handleSave = useCallback(() => {
    if (!form.nameAr.trim() || !form.masterId.trim()) {
      setSaveError(true)
      setActiveTab('basic')
      return
    }
    setSaveError(false)
    setSaved(true)
    window.setTimeout(() => setSaved(false), 2600)
  }, [form.nameAr, form.masterId])

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        handleSave()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [handleSave])

  function resetAll() {
    setForm(makeInitialForm())
    setIdentifiers(makeInitialIdentifiers())
    setTags(FEATURED.tags)
    setDocs(INITIAL_DOCS)
    setNotes('')
    setSaveError(false)
  }

  function addIdentifier() {
    setIdentifiers((rows) => [...rows, { id: (rows.at(-1)?.id ?? 0) + 1, kind: 'biotime', value: '', scope: '', from: '2026-08-26' }])
  }
  function removeIdentifier(id: number) {
    setIdentifiers((rows) => rows.filter((r) => r.id !== id))
  }
  function updateIdentifier<K extends keyof IdentifierRow>(id: number, key: K, value: IdentifierRow[K]) {
    setIdentifiers((rows) => rows.map((r) => (r.id === id ? { ...r, [key]: value } : r)))
  }

  function addTag(name: string) {
    setTags((t) => (t.includes(name) ? t : [...t, name]))
  }
  function removeTag(name: string) {
    setTags((t) => t.filter((x) => x !== name))
  }

  function addDoc() {
    setDocs((d) => [...d, { id: (d.at(-1)?.id ?? 0) + 1, name: 'وثيقة جديدة', kind: 'أخرى', uploadedAt: '2026-08-26', status: 'قيد المراجعة' }])
  }

  const identCols: Col<IdentifierRow>[] = [
    {
      key: 'kind', header: 'نوع المعرّف (Kind)', width: '30%', render: (row) => (
        <Select value={row.kind} onChange={(e) => updateIdentifier(row.id, 'kind', e.target.value as IdentifierKind)}>
          <option value="biotime">BioTime Device ID (ساعة البصمة)</option>
          <option value="badge">كود كرت العميل (Client Badge)</option>
          <option value="serial">مسلسل كشف خارجي</option>
        </Select>
      ),
    },
    { key: 'value', header: 'القيمة / رقم البصمة أو الكرت', render: (row) => <Input numeric value={row.value} onChange={(e) => updateIdentifier(row.id, 'value', e.target.value)} placeholder="كود الجهاز / الكرت" /> },
    { key: 'scope', header: 'نطاق الموقع المربوط به', render: (row) => <Input value={row.scope} onChange={(e) => updateIdentifier(row.id, 'scope', e.target.value)} placeholder="اسم الموقع" /> },
    { key: 'from', header: 'ساري من تاريخ', render: (row) => <Input type="date" numeric value={row.from} onChange={(e) => updateIdentifier(row.id, 'from', e.target.value)} /> },
    { key: 'del', header: 'حذف', align: 'center', width: '48px', render: (row) => <IconButton icon={<Trash2 className="w-3.5 h-3.5" />} title="حذف المعرّف" onClick={() => removeIdentifier(row.id)} /> },
  ]

  const docStatusTone: Record<DocRow['status'], Tone> = { 'قيد المراجعة': 'amber', 'مقبولة': 'emerald', 'مرفوضة': 'red' }
  const docCols: Col<DocRow>[] = [
    { key: 'name', header: 'اسم الوثيقة', render: (d) => <span className="font-semibold text-slate-700">{d.name}</span> },
    { key: 'kind', header: 'النوع', render: (d) => d.kind },
    { key: 'at', header: 'تاريخ الرفع', render: (d) => <Code>{d.uploadedAt}</Code> },
    { key: 'status', header: 'الحالة', render: (d) => <Badge tone={docStatusTone[d.status]}>{d.status}</Badge> },
  ]

  const tabs: TabDef[] = [
    { id: 'basic', label: 'البيانات الأساسية', icon: <FileText className="w-3.5 h-3.5" /> },
    { id: 'compliance', label: 'الضمان والامتثال', icon: <ShieldCheck className="w-3.5 h-3.5" />, badge: <RefTag className="bg-slate-800 text-slate-400 border-slate-700">BR-9</RefTag> },
    { id: 'disbursement', label: 'قنوات الصرف والمالية', icon: <CreditCard className="w-3.5 h-3.5" />, badge: held ? <span className="w-2 h-2 rounded-full bg-red-500" /> : undefined },
    { id: 'identifiers', label: 'معرّفات الأجهزة والبصمة', icon: <Fingerprint className="w-3.5 h-3.5" />, badge: <RefTag className="bg-slate-800 text-slate-400 border-slate-700">{identifiers.length}</RefTag> },
    { id: 'documents', label: 'الوثائق والتاغات', icon: <Paperclip className="w-3.5 h-3.5" />, badge: <RefTag className="bg-slate-800 text-slate-400 border-slate-700">{tags.length}</RefTag> },
  ]

  const titleNode = (
    <span className="flex items-center gap-2 flex-wrap">
      <span>{screen.titleAr}</span>
      <Badge tone="blue" mono>Master ID: {form.masterId || 'NEW'}</Badge>
      {held && (
        <Badge tone="red">
          <AlertTriangle className="w-3 h-3" /> حساب موقف للصرف
        </Badge>
      )}
    </span>
  )

  const actionsNode = (
    <>
      {saved && <span className="text-emerald-600 text-xs font-semibold flex items-center gap-1"><CheckCircle2 className="w-4 h-4" /> تم الحفظ بنجاح</span>}
      {saveError && <span className="text-red-600 text-[11px] font-semibold">أكمل الحقول الإلزامية أولاً</span>}
      <Button variant="secondary" onClick={resetAll}>إلغاء</Button>
      <Button variant="primary" icon={<Save className="w-3.5 h-3.5" />} shortcut="Ctrl+S" onClick={handleSave}>حفظ الموظف</Button>
    </>
  )

  return (
    <Page
      screen={screen}
      icon={<UserSquare2 className="w-4 h-4" />}
      title={titleNode}
      subtitle="إدخال البيانات الأساسية، الامتثال والضمان، قنوات الصرف المعتمدة، ومعرّفات الأجهزة"
      actions={actionsNode}
      flush
    >
      <div className="flex-1 min-h-0 flex overflow-hidden">
        <SideTabs
          tabs={tabs}
          active={activeTab}
          onChange={setActiveTab}
          title="سجل الموظفين والربط"
          footer={<div><div className="font-bold text-white truncate">أحمد الرياحي</div><div className="text-slate-400 text-[10px]">محاسب رواتب — الإدارة المركزية</div></div>}
        />

        <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
          {/* Quick context summary card */}
          <div className="card p-2.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded bg-slate-100 border border-slate-300 flex items-center justify-center text-slate-600 font-bold text-sm">
                {form.nameAr ? form.nameAr.charAt(0) : '؟'}
              </div>
              <div>
                <div className="font-bold text-slate-800 text-sm">{form.nameAr || 'اسم الموظف الجديد'}</div>
                <div className="text-[11px] text-slate-500 flex items-center gap-2">
                  <Code>ID: {form.masterId || 'NEW'}</Code>
                  <span>•</span>
                  <span>{form.natId ? <Code>{form.natId}</Code> : 'بدون رقم وطني'}</span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[10px] font-semibold text-slate-500">حالة الحساب:</span>
              <Select value={form.empStatus} onChange={(e) => set('empStatus', e.target.value as EmpForm['empStatus'])} className="w-auto">
                <option value="نشط">نشط (Active)</option>
                <option value="تحت التجربة">تحت التجربة</option>
                <option value="موقوف">موقوف مؤقتاً</option>
                <option value="مؤرشف">مؤرشف / منتهي</option>
              </Select>

              <div className="h-4 w-px bg-slate-200 mx-1" />

              <div className="flex items-center gap-1 flex-wrap">
                {tags.map((t) => (
                  <Badge key={t} tone="slate">
                    {t}
                    <button onClick={() => removeTag(t)} className="text-slate-400 hover:text-red-600">×</button>
                  </Badge>
                ))}
              </div>
            </div>
          </div>

          {activeTab === 'basic' && (
            <>
              <Card title="البيانات الشخصية والرقم الموحد" icon={<UserCheck className="w-3.5 h-3.5" />} refId="FR-EMP-1 / FR-EMP-13">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <Field label="الرقم الوظيفي الموحد (Master ID)" required>
                    <Input numeric value={form.masterId} onChange={(e) => set('masterId', e.target.value)} placeholder="e.g. 82309" />
                  </Field>
                  <Field label="الاسم الكامل (بالعربية)" required>
                    <Input value={form.nameAr} onChange={(e) => set('nameAr', e.target.value)} placeholder="الاسم الرباعي حسب الوثيقة الرسمية" />
                  </Field>
                  <Field label="الاسم الكامل (بالإنجليزية)">
                    <Input value={form.nameEn} onChange={(e) => set('nameEn', e.target.value)} dir="ltr" className="text-left" placeholder="Full Name as in Passport" />
                  </Field>
                  <Field label="الرقم الوطني (للأردنيين)">
                    <Input numeric maxLength={10} value={form.natId} onChange={(e) => set('natId', e.target.value)} placeholder="10 أرقام وطنية" />
                  </Field>
                  <Field label="رقم الجواز / الإقامة (لغير الأردنيين)">
                    <Input value={form.passport} onChange={(e) => set('passport', e.target.value)} dir="ltr" className="text-left" placeholder="Passport / Residence No." />
                  </Field>
                  <Field label="الجنسية">
                    <Select value={form.nationality} onChange={(e) => set('nationality', e.target.value)}>
                      {NATIONALITIES.map((n) => <option key={n} value={n}>{n}</option>)}
                    </Select>
                  </Field>
                  <Field label="تاريخ الميلاد">
                    <Input type="date" numeric value={form.birthDate} onChange={(e) => set('birthDate', e.target.value)} />
                  </Field>

                  <div className="bg-amber-50/70 p-1.5 rounded border border-amber-200">
                    <label className="block text-[10px] font-bold text-amber-900 mb-1 flex items-center justify-between">
                      <span>تاريخ التعيين (Hire Date) <span className="text-red-500">*</span></span>
                      <span className="num text-[9px] text-amber-700 font-bold">FR-MIG-2 NOT NULL</span>
                    </label>
                    <Input type="date" numeric value={form.hireDate} onChange={(e) => set('hireDate', e.target.value)} className="bg-white border-amber-300" />
                    <span className="text-[9px] text-amber-700 block mt-0.5">إلزامي لاحتساب مكافأة نهاية الخدمة والاستحقاقات</span>
                  </div>

                  <Field label="الجنس">
                    <Select value={form.gender} onChange={(e) => set('gender', e.target.value as EmpForm['gender'])}>
                      <option value="ذكر">ذكر</option>
                      <option value="أنثى">أنثى</option>
                    </Select>
                  </Field>
                </div>
              </Card>

              <Card title="بيانات العقد الأساسي وموقع العمل الأولي" icon={<Building2 className="w-3.5 h-3.5" />} refId="FR-EMP-2">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <Field label="الموقع الرئيسي (Site)">
                    <Select
                      value={form.siteId}
                      onChange={(e) => { const ns = siteById(e.target.value); setForm((f) => ({ ...f, siteId: e.target.value, department: ns.departments[0] })) }}
                    >
                      {SITES.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.nameEn})</option>)}
                    </Select>
                  </Field>
                  <Field label="القسم الداخلي">
                    <Select value={form.department} onChange={(e) => set('department', e.target.value)}>
                      {site.departments.map((d) => <option key={d} value={d}>{d}</option>)}
                    </Select>
                  </Field>
                  <Field label="نوع الدوام التعاقدي (Attendance Type)">
                    <Select value={form.attType} onChange={(e) => set('attType', e.target.value as AttendanceType)} className="font-bold text-blue-700">
                      <option value="شهري">شهري (Monthly Salaried)</option>
                      <option value="شفتات">شفتات (Shift Roster)</option>
                      <option value="يوميات">يوميات (Daily Wage)</option>
                      <option value="مقطوع">مقطوع (Lump Sum)</option>
                    </Select>
                  </Field>
                  <Field label="المسمى الوظيفي الداخلي">
                    <Select
                      value={form.jobCode}
                      onChange={(e) => { const jt = JOB_TITLES.find((j) => j.code === e.target.value); setForm((f) => ({ ...f, jobCode: e.target.value, grade: jt ? jt.grade : f.grade })) }}
                    >
                      {JOB_TITLES.map((j) => <option key={j.code} value={j.code}>{j.name}</option>)}
                    </Select>
                  </Field>
                  <Field label="الدرجة المهنية (Grade)">
                    <Select value={form.grade} onChange={(e) => set('grade', e.target.value)}>
                      {GRADES.map((g) => <option key={g} value={g}>{g}</option>)}
                    </Select>
                  </Field>
                  <Field label={RATE_LABEL[form.attType]}>
                    <Input numeric value={form.baseRate} onChange={(e) => set('baseRate', e.target.value)} placeholder="0.000" />
                  </Field>
                </div>
              </Card>
            </>
          )}

          {activeTab === 'compliance' && (
            <>
              <Card
                title="بيانات الضمان الاجتماعي (Social Security — BR-9)"
                icon={<ShieldCheck className="w-3.5 h-3.5" />}
                refId="BR-9"
                actions={<span className="text-[10px] text-slate-400">سقف <Code>2026</Code>: <Num kind="money" value={3733} dp={0} bold /> د.أ</span>}
              >
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="flex items-center gap-2 p-2 bg-slate-50 border border-slate-200 rounded">
                    <Checkbox
                      checked={form.ssEnrolled}
                      onChange={(e) => set('ssEnrolled', e.target.checked)}
                      label={<span className="text-xs font-bold text-slate-700">خاضع للضمان الاجتماعي</span>}
                    />
                  </div>
                  <Field label="رقم الضمان الاجتماعي">
                    <Input value={form.ssNumber} onChange={(e) => set('ssNumber', e.target.value)} disabled={!form.ssEnrolled} dir="ltr" className="text-left" placeholder="رقم التأمين" />
                  </Field>
                  {form.ssEnrolled && (
                    <Field
                      label="راتب الاشتراك المعتمد (JOD)"
                      hint={<>يُقتطع <Num value={SS_EMPLOYEE_RATE * 100} kind="num" dp={2} suffix="%" bold /> موظف و<Num value={SS_EMPLOYER_RATE * 100} kind="num" dp={2} suffix="%" bold /> شركة</>}
                    >
                      <Input numeric value={form.insuranceWage} onChange={(e) => set('insuranceWage', e.target.value)} placeholder="600.000" />
                    </Field>
                  )}
                </div>
              </Card>

              <Card title="فئة الإعفاء من البصمة (Fingerprint-Exempt Policy — FR-EMP-11)" icon={<Fingerprint className="w-3.5 h-3.5 text-purple-600" />} refId="FR-EMP-11">
                <div className="p-2.5 bg-purple-50/60 border border-purple-200 rounded space-y-2">
                  <Checkbox
                    checked={form.fpExempt}
                    onChange={(e) => set('fpExempt', e.target.checked)}
                    label={<span className="font-bold text-purple-900">اعتماد هذا الموظف ضمن فئة «معفى من البصمة»</span>}
                  />
                  <Callout tone="purple" title="الآثار المالية والتشغيلية المعتمدة (PRD v1.1)" className="border-0 bg-transparent shadow-none p-0">
                    راتب شهري ثابت، <strong>بدون احتساب عمل إضافي</strong>، <strong>بدون استحقاق بدل راحة أسبوعية</strong>، وتُعتبر أي ساعات مقترحة للتوثيق والفوترة فقط.
                  </Callout>
                </div>
              </Card>
            </>
          )}

          {activeTab === 'disbursement' && (
            <Card title="قناة الصرف وحالة الدفع (FR-PAY-17)" icon={<CreditCard className="w-3.5 h-3.5" />} refId="FR-PAY-17">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <Field label="قناة الصرف المعتمدة (Disbursement Channel)" required>
                  <Select value={form.channel} onChange={(e) => set('channel', e.target.value)} className="font-bold">
                    {CHANNEL_OPTIONS.map((c) => <option key={c} value={c}>{c}</option>)}
                  </Select>
                </Field>
                <Field label="حالة الصرف والجاهزية (Payment Status)">
                  <Select value={form.paymentStatus} onChange={(e) => set('paymentStatus', e.target.value as EmpForm['paymentStatus'])} className="font-bold">
                    <option value="normal">عادي — صرف تلقائي (Disburse Normally)</option>
                    <option value="موقف">موقف مؤقتاً (Payment Hold — تعليق)</option>
                    <option value="موقف_للمخالصة">موقف لغايات المخالصة والإنهاء</option>
                  </Select>
                </Field>
              </div>

              {held && (
                <Callout tone="red" title="تنبيه قاعدة البيانات (PRD-INV-13)" icon={<AlertTriangle className="w-4 h-4" />} right={<RefTag>PRD-INV-13</RefTag>}>
                  سيتم احتساب مستحقات الموظف بالكامل ولكن يُستثنى اسمه آلياً من ملف البنك/الصرف ويُرحَّل المبلغ إلى حساب معلّق (Suspense Balance)
                  ولا يُصرف إلا بإجراء فك حجز منفصل. الرصيد المعلَّق الحالي: <Num kind="money" value={FEATURED.suspenseBalance || 214.5} tone="bad" bold /> د.أ.
                </Callout>
              )}

              <div className="pt-2 border-t border-slate-100">
                {form.channel === 'حوالة بنكية' && (
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3 p-2.5 bg-slate-50 border border-slate-200 rounded">
                    <Field label="اسم البنك المعتمد">
                      <Select value={form.bank} onChange={(e) => set('bank', e.target.value)}>
                        {BANKS.map((b) => <option key={b.code} value={b.name}>{b.name}</option>)}
                      </Select>
                    </Field>
                    <Field label="رقم الآيبان (IBAN)" className="md:col-span-2">
                      <Input numeric value={form.iban} onChange={(e) => set('iban', e.target.value)} placeholder="JO00 XXXX 0000 0000 0000 0000 0000" />
                    </Field>
                  </div>
                )}
                {form.channel === 'شركة صرافة' && (
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3 p-2.5 bg-blue-50/50 border border-blue-200 rounded">
                    <Field label="شركة الصرافة">
                      <Select value={form.exchangeHouse} onChange={(e) => set('exchangeHouse', e.target.value)}>
                        {EXCHANGE_HOUSES.map((h) => <option key={h} value={h}>{h}</option>)}
                      </Select>
                    </Field>
                    <Field label="فرع الاستلام" required hint="بدون فرع محدَّد تصبح الحوالة غير قابلة للصرف">
                      <Input value={form.exchangeBranch} onChange={(e) => set('exchangeBranch', e.target.value)} placeholder="مثال: فرع معان" />
                    </Field>
                    <Field label="وثيقة المستفيد" required refId="§3.5" hint="يجب أن تطابق الاسم على الوثيقة عند الشباك">
                      <Input numeric value={form.exchangeDocId} onChange={(e) => set('exchangeDocId', e.target.value)} placeholder="الرقم الوطني أو الجواز" />
                    </Field>
                  </div>
                )}
                {form.channel === 'محفظة إلكترونية' && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 p-2.5 bg-blue-50/50 border border-blue-200 rounded">
                    <Field label="مزود المحفظة الإلكترونية">
                      <Select value={form.walletProvider} onChange={(e) => set('walletProvider', e.target.value)}>
                        <option value="أورنج موني">أورنج موني (Orange Money)</option>
                        <option value="زين كاش">زين كاش (Zain Cash)</option>
                        <option value="يو واليت">يو واليت (Uwallet)</option>
                      </Select>
                    </Field>
                    <Field label="رقم هاتف المحفظة">
                      <Input numeric value={form.walletPhone} onChange={(e) => set('walletPhone', e.target.value)} placeholder="07XXXXXXXX" />
                    </Field>
                  </div>
                )}
                {form.channel === 'نقداً — أمين الصندوق' && (
                  <div className="p-2.5 bg-slate-50 border border-slate-200 rounded text-slate-600">
                    يتم الصرف عبر سند صرف نقدي داخلي معتمد بتوقيع واستلام يدوي من موقع العمل.
                  </div>
                )}
                {form.channel === 'شيك' && (
                  <div className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                    <Field label="رقم الشيك المرجعي">
                      <Input numeric value={form.chequeNo} onChange={(e) => set('chequeNo', e.target.value)} placeholder="CHQ-000000" />
                    </Field>
                  </div>
                )}
              </div>
            </Card>
          )}

          {activeTab === 'identifiers' && (
            <Card
              title="سلاسل الربط ومعرّفات الأجهزة (Hardware & Client IDs — FR-EMP-1)"
              icon={<Fingerprint className="w-3.5 h-3.5" />}
              refId="FR-EMP-1"
              actions={<Button variant="secondary" icon={<Plus className="w-3 h-3" />} onClick={addIdentifier}>إضافة معرّف جديد</Button>}
              bodyClass="p-0"
              footer={<RowCount n={identifiers.length} label="معرّف" />}
            >
              <DataTable cols={identCols} rows={identifiers} rowKey={(r) => r.id} />
            </Card>
          )}

          {activeTab === 'documents' && (
            <>
              <Card title="التاغات الموجهة لقواعد الرواتب (Targeting Tags — §4.1)" icon={<Tag className="w-3.5 h-3.5" />} refId="§4.1">
                <div className="flex flex-wrap items-center gap-1.5">
                  {CANDIDATE_TAGS.filter((t) => !tags.includes(t)).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => addTag(t)}
                      className="text-[11px] px-2 py-0.5 rounded border border-slate-300 bg-slate-50 hover:bg-blue-50 hover:text-blue-700 transition"
                    >
                      + {t}
                    </button>
                  ))}
                  {CANDIDATE_TAGS.every((t) => tags.includes(t)) && <span className="text-[11px] text-slate-400">جميع التاغات المقترحة مضافة أعلاه</span>}
                </div>
                <div className="pt-2">
                  <Field label="ملاحظات إدارية وتاريخية">
                    <Textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="أي ملاحظات استثنائية حول الموظف أو شروط تعيينه…" />
                  </Field>
                </div>
              </Card>

              <Card
                title="الوثائق المرفقة"
                icon={<Paperclip className="w-3.5 h-3.5" />}
                refId="FR-EMP-8"
                actions={<Button variant="secondary" icon={<Upload className="w-3 h-3" />} onClick={addDoc}>رفع وثيقة</Button>}
                bodyClass="p-0"
                footer={<RowCount n={docs.length} label="وثيقة" />}
              >
                <DataTable cols={docCols} rows={docs} rowKey={(d) => d.id} />
              </Card>
            </>
          )}
        </div>
      </div>
    </Page>
  )
}
