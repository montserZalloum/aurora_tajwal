import { useState } from 'react'
import { UserCog, Users, ShieldCheck, Eye, Plus, Ban, CheckCircle2 } from 'lucide-react'
import { Page } from '../../ui/Page'
import { Card, Callout, KpiCard } from '../../ui/Card'
import { DataTable, type Col } from '../../ui/DataTable'
import { Badge, RefTag } from '../../ui/Badge'
import { Num, Code } from '../../ui/Num'
import { Button } from '../../ui/Button'
import { Field, Select, Checkbox, Stat } from '../../ui/Field'
import { Tabs, Segmented, type TabDef } from '../../ui/Tabs'
import { Modal } from '../../ui/Modal'
import { cn } from '../../lib/utils'
import { USERS, ROLES, SITES, EMPLOYEES, siteById, type User } from '../../data'
import type { ScreenDef } from '../../nav/screens'

/* ── page-local fake data & domain model — A-13 لا يلمس src/data ─────────── */

type Role = (typeof ROLES)[number]
const DEPARTMENTS = Array.from(new Set(SITES.flatMap((s) => s.departments)))

const PERMISSIONS = ['عرض', 'إنشاء', 'تعديل', 'اعتماد', 'إقفال', 'إعادة فتح', 'تصدير'] as const
type Permission = (typeof PERMISSIONS)[number]
const SENSITIVE_PERMS: Permission[] = ['اعتماد', 'إقفال', 'إعادة فتح']

const DEFAULT_MATRIX: Record<Role, Record<Permission, boolean>> = {
  'محاسب رواتب':         { 'عرض': true, 'إنشاء': true, 'تعديل': true, 'اعتماد': false, 'إقفال': false, 'إعادة فتح': false, 'تصدير': true },
  'مهندس قسم':           { 'عرض': true, 'إنشاء': true, 'تعديل': true, 'اعتماد': false, 'إقفال': false, 'إعادة فتح': false, 'تصدير': false },
  'مشرف موقع':           { 'عرض': true, 'إنشاء': true, 'تعديل': false, 'اعتماد': false, 'إقفال': false, 'إعادة فتح': false, 'تصدير': false },
  'مدير الموارد البشرية': { 'عرض': true, 'إنشاء': true, 'تعديل': true, 'اعتماد': true, 'إقفال': true, 'إعادة فتح': true, 'تصدير': true },
  'محاسب فوترة':         { 'عرض': true, 'إنشاء': true, 'تعديل': true, 'اعتماد': false, 'إقفال': false, 'إعادة فتح': false, 'تصدير': true },
  'مدقّق داخلي':         { 'عرض': true, 'إنشاء': false, 'تعديل': false, 'اعتماد': false, 'إقفال': false, 'إعادة فتح': false, 'تصدير': true },
  'مدخل بيانات':         { 'عرض': true, 'إنشاء': true, 'تعديل': true, 'اعتماد': false, 'إقفال': false, 'إعادة فتح': false, 'تصدير': false },
  'ممثل العميل':         { 'عرض': true, 'إنشاء': false, 'تعديل': false, 'اعتماد': true, 'إقفال': false, 'إعادة فتح': false, 'تصدير': false },
  'مدير النظام':         { 'عرض': true, 'إنشاء': true, 'تعديل': true, 'اعتماد': true, 'إقفال': true, 'إعادة فتح': true, 'تصدير': true },
}

const FIELDS = ['الأجر', 'الرقم الوطني', 'IBAN', 'أجر التأمين', 'رصيد السلفة'] as const
type FieldName = (typeof FIELDS)[number]

const DEFAULT_FIELD_VIS: Record<Role, Record<FieldName, boolean>> = {
  'محاسب رواتب':         { 'الأجر': true, 'الرقم الوطني': true, 'IBAN': true, 'أجر التأمين': true, 'رصيد السلفة': true },
  'مهندس قسم':           { 'الأجر': false, 'الرقم الوطني': false, 'IBAN': false, 'أجر التأمين': false, 'رصيد السلفة': false },
  'مشرف موقع':           { 'الأجر': false, 'الرقم الوطني': false, 'IBAN': false, 'أجر التأمين': false, 'رصيد السلفة': false },
  'مدير الموارد البشرية': { 'الأجر': true, 'الرقم الوطني': true, 'IBAN': true, 'أجر التأمين': true, 'رصيد السلفة': true },
  'محاسب فوترة':         { 'الأجر': false, 'الرقم الوطني': false, 'IBAN': false, 'أجر التأمين': false, 'رصيد السلفة': false },
  'مدقّق داخلي':         { 'الأجر': true, 'الرقم الوطني': true, 'IBAN': false, 'أجر التأمين': true, 'رصيد السلفة': true },
  'مدخل بيانات':         { 'الأجر': false, 'الرقم الوطني': true, 'IBAN': true, 'أجر التأمين': false, 'رصيد السلفة': false },
  'ممثل العميل':         { 'الأجر': false, 'الرقم الوطني': false, 'IBAN': false, 'أجر التأمين': false, 'رصيد السلفة': false },
  'مدير النظام':         { 'الأجر': true, 'الرقم الوطني': true, 'IBAN': true, 'أجر التأمين': true, 'رصيد السلفة': true },
}

/** Sample employee with every sensitive field populated, for the masked preview. */
const SAMPLE_EMP = EMPLOYEES.find((e) => e.nationalId && e.advanceBalance > 0) ?? EMPLOYEES[0]

function maskMoney(v: number, visible: boolean) {
  return visible ? <Num value={v} kind="money" bold /> : <span className="num text-slate-300 tracking-wide">•••.•••</span>
}
function maskText(v: string, visible: boolean, tailChars = 3) {
  if (!v) return <span className="text-slate-300">—</span>
  if (visible) return <Code>{v}</Code>
  const tail = v.slice(-tailChars)
  return <span className="num text-slate-300 tracking-wide">{'•'.repeat(Math.max(3, v.length - tailChars))}{tail}</span>
}

const TABS: TabDef[] = [
  { id: 'users', label: 'المستخدمون', icon: <Users className="w-3.5 h-3.5" /> },
  { id: 'matrix', label: 'مصفوفة الأدوار', icon: <ShieldCheck className="w-3.5 h-3.5" /> },
  { id: 'fields', label: 'ظهور الحقول', icon: <Eye className="w-3.5 h-3.5" /> },
]

type ScopeMode = 'all' | 'sites' | 'depts'

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [tab, setTab] = useState<'users' | 'matrix' | 'fields'>('users')
  const [users, setUsers] = useState<User[]>(USERS)
  const [matrix, setMatrix] = useState(DEFAULT_MATRIX)
  const [fieldVis, setFieldVis] = useState(DEFAULT_FIELD_VIS)
  const [previewRole, setPreviewRole] = useState<Role>('مشرف موقع')
  const [flash, setFlash] = useState<string | null>(null)

  const [modalOpen, setModalOpen] = useState(false)
  const [nName, setNName] = useState('')
  const [nRole, setNRole] = useState<Role>(ROLES[0])
  const [nSite, setNSite] = useState(SITES[0].id)
  const [nScopeMode, setNScopeMode] = useState<ScopeMode>('all')
  const [nSelSites, setNSelSites] = useState<string[]>([])
  const [nSelDepts, setNSelDepts] = useState<string[]>([])

  function showFlash(msg: string) {
    setFlash(msg)
    window.setTimeout(() => setFlash(null), 2800)
  }

  function toggleStatus(id: string) {
    const u = users.find((x) => x.id === id)
    setUsers((prev) => prev.map((x) => (x.id === id ? { ...x, status: x.status === 'نشط' ? 'موقوف' : 'نشط' } : x)))
    if (u) showFlash(`تم ${u.status === 'نشط' ? 'تعطيل' : 'تفعيل'} حساب «${u.name}»`)
  }

  function toggleMatrix(role: Role, perm: Permission) {
    setMatrix((prev) => ({ ...prev, [role]: { ...prev[role], [perm]: !prev[role][perm] } }))
  }
  function toggleFieldVis(role: Role, field: FieldName) {
    setFieldVis((prev) => ({ ...prev, [role]: { ...prev[role], [field]: !prev[role][field] } }))
  }

  function openInvite() {
    setNName(''); setNRole(ROLES[0]); setNSite(SITES[0].id)
    setNScopeMode('all'); setNSelSites([]); setNSelDepts([])
    setModalOpen(true)
  }
  function submitInvite() {
    if (!nName.trim()) return
    const scopeLabel =
      nScopeMode === 'all' ? 'كل المواقع'
      : nScopeMode === 'sites' ? (nSelSites.length ? nSelSites.map((id) => siteById(id).name).join('، ') : 'لم تُحدَّد مواقع بعد')
      : (nSelDepts.length ? nSelDepts.join('، ') : 'لم تُحدَّد أقسام بعد')
    const id = `U-${180 + users.length}`
    setUsers((prev) => [...prev, {
      id, name: nName.trim(), role: nRole, site: siteById(nSite).name, scope: scopeLabel, status: 'نشط', lastSeen: '—',
    }])
    setModalOpen(false)
    showFlash(`تمت دعوة «${nName.trim()}» بدور «${nRole}» — بانتظار أول تسجيل دخول`)
  }

  const userCols: Col<User>[] = [
    {
      key: 'name', header: 'المستخدم', sticky: true,
      render: (u) => (
        <div className="min-w-0">
          <div className="font-bold text-slate-800 truncate">{u.name}</div>
          <div className="text-[10px] text-slate-400 num truncate">{u.id}</div>
        </div>
      ),
    },
    { key: 'role', header: 'الدور', render: (u) => <Badge tone="blue">{u.role}</Badge> },
    { key: 'site', header: 'الموقع', render: (u) => u.site },
    { key: 'scope', header: 'نطاق البيانات', render: (u) => <span className="text-[11px] text-slate-600">{u.scope}</span> },
    { key: 'status', header: 'الحالة', align: 'center', render: (u) => <Badge tone={u.status === 'نشط' ? 'emerald' : 'red'} dot>{u.status}</Badge> },
    { key: 'lastSeen', header: 'آخر ظهور', numeric: true, render: (u) => <Code className="text-[10px]">{u.lastSeen}</Code> },
    {
      key: 'action', header: 'إجراء', align: 'center',
      render: (u) => (
        <Button
          variant={u.status === 'نشط' ? 'danger' : 'success'}
          className="text-[10px] px-2 py-1"
          icon={u.status === 'نشط' ? <Ban className="w-3 h-3" /> : <CheckCircle2 className="w-3 h-3" />}
          onClick={() => toggleStatus(u.id)}
        >
          {u.status === 'نشط' ? 'تعطيل' : 'تفعيل'}
        </Button>
      ),
    },
  ]

  const matrixCols: Col<Role>[] = [
    { key: 'role', header: 'الدور', sticky: true, render: (r) => <span className="font-bold text-slate-800">{r}</span> },
    ...PERMISSIONS.map((p): Col<Role> => ({
      key: p, header: p, align: 'center',
      headClass: SENSITIVE_PERMS.includes(p) ? 'bg-amber-50 text-amber-700' : undefined,
      render: (r) => (
        <div className="flex justify-center">
          <Checkbox checked={matrix[r][p]} onChange={() => toggleMatrix(r, p)} />
        </div>
      ),
    })),
  ]

  const fieldCols: Col<Role>[] = [
    { key: 'role', header: 'الدور', sticky: true, render: (r) => <span className="font-bold text-slate-800">{r}</span> },
    ...FIELDS.map((f): Col<Role> => ({
      key: f, header: f, align: 'center',
      render: (r) => (
        <div className="flex justify-center">
          <Checkbox checked={fieldVis[r][f]} onChange={() => toggleFieldVis(r, f)} />
        </div>
      ),
    })),
  ]

  const activeCount = users.filter((u) => u.status === 'نشط').length
  const suspendedCount = users.filter((u) => u.status === 'موقوف').length
  const externalCount = users.filter((u) => u.role === 'ممثل العميل').length

  return (
    <Page
      screen={screen}
      icon={<UserCog className="w-4 h-4" />}
      actions={tab === 'users' ? <Button variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={openInvite}>دعوة مستخدم</Button> : undefined}
    >
      {flash && <Callout tone="emerald" className="py-1.5 px-2.5"><span className="text-[11px] font-semibold">{flash}</span></Callout>}

      <div className="grid grid-cols-4 gap-3 shrink-0">
        <KpiCard label="إجمالي المستخدمين" value={<Num value={users.length} kind="int" />} icon={<Users className="w-4 h-4" />} tone="blue" />
        <KpiCard label="حسابات نشطة" value={<Num value={activeCount} kind="int" />} icon={<CheckCircle2 className="w-4 h-4" />} tone="emerald" />
        <KpiCard label="حسابات موقوفة" value={<Num value={suspendedCount} kind="int" />} icon={<Ban className="w-4 h-4" />} tone="red" />
        <KpiCard
          label="هويات خارجية (عميل)" value={<Num value={externalCount} kind="int" />} icon={<ShieldCheck className="w-4 h-4" />} tone="purple"
          context="دورة حياة لا تسجيل — §5.8"
        />
      </div>

      <Card bodyClass="p-0" className="shrink-0">
        <Tabs tabs={TABS} active={tab} onChange={(id) => setTab(id as typeof tab)} />
      </Card>

      <div className="flex-1 min-h-0 space-y-3">
        {tab === 'users' && (
          <Card title="المستخدمون" icon={<Users className="w-3.5 h-3.5" />} refId="USERS · SITES" bodyClass="p-0">
            <DataTable cols={userCols} rows={users} rowKey={(u) => u.id} footer countLabel="مستخدم" />
          </Card>
        )}

        {tab === 'matrix' && (
          <>
            <Callout tone="amber" title="عمليات حسّاسة تتطلب صلاحية عليا مع تدقيق كامل" right={<RefTag>§4.9 · BR-16</RefTag>}>
              إعادة فتح شهر مقفل، الدمج، تعديل الروستر، تجاوز الإقفال، تفعيل القواعد، فك التجميد — الأعمدة المظلَّلة (اعتماد / إقفال / إعادة فتح) مسجَّلة بالكامل: من، متى، ولماذا.
            </Callout>
            <Card title="مصفوفة الأدوار والصلاحيات" icon={<ShieldCheck className="w-3.5 h-3.5" />} refId="§4.9" bodyClass="p-0"
              footer={<span className="text-[10px] text-slate-500">محسوب عن <Num value={ROLES.length} kind="int" bold /> دوراً — انقر مربعاً للتبديل</span>}
            >
              <DataTable cols={matrixCols} rows={[...ROLES]} rowKey={(r) => r} />
            </Card>
          </>
        )}

        {tab === 'fields' && (
          <>
            <Card title="ظهور الحقول الحسّاسة حسب الدور" icon={<Eye className="w-3.5 h-3.5" />} refId="§4.9" bodyClass="p-0"
              footer={<span className="text-[10px] text-slate-500">محسوب عن <Num value={ROLES.length} kind="int" bold /> دوراً × <Num value={FIELDS.length} kind="int" bold /> حقول حسّاسة — الإنفاذ الفعلي على مستوى الخادم (تصفية الاستعلام)، وهذه الشاشة تعكسه فقط</span>}
            >
              <DataTable cols={fieldCols} rows={[...ROLES]} rowKey={(r) => r} />
            </Card>

            <Card title="معاينة مقنّعة — ما يراه الدور فعلياً" icon={<Eye className="w-3.5 h-3.5" />} refId="§4.9">
              <div className="flex items-center gap-2 mb-3 flex-wrap">
                <span className="lbl">عرض كدور</span>
                <Select className="w-56" value={previewRole} onChange={(e) => setPreviewRole(e.target.value as Role)}>
                  {ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
                </Select>
                <span className="text-[10px] text-slate-400">
                  موظف العيّنة: <span className="font-semibold text-slate-600">{SAMPLE_EMP.name}</span> <Code className="text-[10px]">{SAMPLE_EMP.jobNo}</Code> — {siteById(SAMPLE_EMP.siteId).name}
                </span>
              </div>
              <div className="grid grid-cols-5 gap-3">
                <Stat label="الأجر الشهري" value={maskMoney(SAMPLE_EMP.monthlyWage, fieldVis[previewRole]['الأجر'])} />
                <Stat label="الرقم الوطني" value={maskText(SAMPLE_EMP.nationalId, fieldVis[previewRole]['الرقم الوطني'])} />
                <Stat label="IBAN" value={maskText(SAMPLE_EMP.iban, fieldVis[previewRole]['IBAN'], 4)} />
                <Stat label="أجر التأمين" value={maskMoney(SAMPLE_EMP.insuranceWage, fieldVis[previewRole]['أجر التأمين'])} />
                <Stat label="رصيد السلفة" value={maskMoney(SAMPLE_EMP.advanceBalance, fieldVis[previewRole]['رصيد السلفة'])} />
              </div>
            </Card>
          </>
        )}
      </div>

      <Modal
        open={modalOpen} onClose={() => setModalOpen(false)}
        title="دعوة مستخدم جديد" icon={<Plus className="w-4 h-4" />} width="max-w-lg"
        footer={
          <>
            <Button variant="ghost" onClick={() => setModalOpen(false)}>إلغاء</Button>
            <Button variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={submitInvite} disabled={!nName.trim()}>إرسال الدعوة</Button>
          </>
        }
      >
        <Field label="الاسم" required>
          <input
            value={nName} onChange={(e) => setNName(e.target.value)} placeholder="اسم المستخدم الكامل"
            className="fld"
          />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="الدور">
            <Select value={nRole} onChange={(e) => setNRole(e.target.value as Role)}>
              {ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
            </Select>
          </Field>
          <Field label="الموقع الأساسي">
            <Select value={nSite} onChange={(e) => setNSite(e.target.value)}>
              {SITES.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
          </Field>
        </div>
        <Field label="نطاق البيانات" refId="§4.9">
          <Segmented
            value={nScopeMode} onChange={(v) => setNScopeMode(v)}
            options={[
              { value: 'all', label: 'كل المواقع' },
              { value: 'sites', label: 'مواقع محددة' },
              { value: 'depts', label: 'أقسام محددة' },
            ]}
          />
        </Field>
        {nScopeMode === 'sites' && (
          <div className="flex flex-wrap gap-1">
            {SITES.map((s) => {
              const checked = nSelSites.includes(s.id)
              return (
                <button
                  key={s.id} type="button"
                  onClick={() => setNSelSites((prev) => (checked ? prev.filter((x) => x !== s.id) : [...prev, s.id]))}
                  className={cn('text-[10px] rounded-full px-2 py-0.5 border transition', checked ? 'bg-blue-600 text-white border-blue-600 font-bold' : 'bg-slate-50 text-slate-500 border-slate-300 hover:bg-slate-100')}
                >
                  {s.name}
                </button>
              )
            })}
          </div>
        )}
        {nScopeMode === 'depts' && (
          <div className="flex flex-wrap gap-1 max-h-28 overflow-y-auto">
            {DEPARTMENTS.map((d) => {
              const checked = nSelDepts.includes(d)
              return (
                <button
                  key={d} type="button"
                  onClick={() => setNSelDepts((prev) => (checked ? prev.filter((x) => x !== d) : [...prev, d]))}
                  className={cn('text-[10px] rounded-full px-2 py-0.5 border transition', checked ? 'bg-blue-600 text-white border-blue-600 font-bold' : 'bg-slate-50 text-slate-500 border-slate-300 hover:bg-slate-100')}
                >
                  {d}
                </button>
              )
            })}
          </div>
        )}
        <p className="text-[10px] text-slate-400">
          <RefTag>§5.8</RefTag> الهوية الخارجية (ممثل العميل) تُمنح عبر دعوة من المالك التجاري ولا تُلغى إلا بانتهاء العقد أو إعادة التحقق الدورية — وليست حساباً موظفياً مستنسخاً.
        </p>
      </Modal>
    </Page>
  )
}
