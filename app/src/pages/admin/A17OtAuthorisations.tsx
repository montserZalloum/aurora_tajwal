import { useState } from 'react'
import {
  FileCheck2, Plus, Save, AlertTriangle, Paperclip, User, Users, Building2,
  PackageOpen, FileSignature, CheckCircle2, ShieldAlert,
} from 'lucide-react'
import { Page, Control, ControlSelect } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Field, Input, Select, Textarea, Checkbox } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { Segmented } from '../../ui/Tabs'
import { cn } from '../../lib/utils'
import { fmtDate } from '../../lib/format'
import {
  SITES, siteById, USERS, EMPLOYEES, WORK_PACKAGES, QUEUE_KINDS, buildQueueItems, type QueueItem,
} from '../../data'
import type { ScreenDef } from '../../nav/screens'

// ── Screen-local fake data (A-17) ────────────────────────────────────────────

type OtScope = 'شخص-يوم' | 'شخص-فترة' | 'عقد' | 'قسم' | 'حزمة عمل'
type AuthStatus = 'نشط' | 'منتهٍ' | 'ملغى'

type Authorisation = {
  id: string
  scope: OtScope
  siteId: string
  targetLabel: string
  from: string
  to: string
  ceilingHours: number
  consumedHours: number
  document: boolean
  documentName?: string
  reason: string
  authoriser: string
  status: AuthStatus
}

const SCOPE_TONE: Record<OtScope, 'blue' | 'cyan' | 'purple' | 'amber' | 'orange'> = {
  'شخص-يوم': 'blue', 'شخص-فترة': 'cyan', 'عقد': 'purple', 'قسم': 'amber', 'حزمة عمل': 'orange',
}
const SCOPE_ICON: Record<OtScope, typeof User> = {
  'شخص-يوم': User, 'شخص-فترة': Users, 'عقد': FileSignature, 'قسم': Building2, 'حزمة عمل': PackageOpen,
}

const shutdownPkg = WORK_PACKAGES.find((w) => w.title.includes('الشت داون') && w.clientId === 'CL-01')
const goldenPkg = WORK_PACKAGES.find((w) => w.clientId === 'CL-03')
const empCEM = EMPLOYEES.find((e) => e.siteId === 'CEM')!
const empJPMC = EMPLOYEES.find((e) => e.siteId === 'JPMC')!
const empGAS = EMPLOYEES.find((e) => e.siteId === 'GAS')!
const empTAD = EMPLOYEES.find((e) => e.siteId === 'TAD')!
const empATR = EMPLOYEES.find((e) => e.siteId === 'ATR')!
const empCEM2 = EMPLOYEES.find((e) => e.siteId === 'CEM' && e.jobNo !== empCEM.jobNo)!

const AUTH_SEED: Authorisation[] = [
  { id: 'OTA-2601', scope: 'قسم', siteId: 'CEM', targetLabel: 'الصيانة الميكانيكية — سمنترا', from: '2026-08-01', to: '2026-08-31', ceilingHours: 400, consumedHours: 362, document: true, documentName: 'خطاب مدير العمليات #114', reason: 'ذروة صيانة دورية قبل موسم الشت داون', authoriser: 'ريم الشوابكة', status: 'نشط' },
  { id: 'OTA-2602', scope: 'حزمة عمل', siteId: 'SHD', targetLabel: shutdownPkg ? `${shutdownPkg.id} — ${shutdownPkg.title}` : 'حزمة الشت داون السنوي', from: shutdownPkg?.from ?? '2026-07-01', to: shutdownPkg?.to ?? '2026-09-30', ceilingHours: 1200, consumedHours: 1180, document: true, documentName: 'أمر تشغيل SHD-OT-08', reason: 'العمل على مدار الساعة خلال نافذة الإيقاف الاضطراري', authoriser: 'أحمد الرياحي', status: 'نشط' },
  { id: 'OTA-2603', scope: 'شخص-فترة', siteId: 'JPMC', targetLabel: `${empJPMC.jobNo} — ${empJPMC.name}`, from: '2026-08-01', to: '2026-08-15', ceilingHours: 60, consumedHours: 71, document: true, documentName: 'موافقة مهندس القسم', reason: 'تغطية نقص كادر شفت B', authoriser: 'م. خلدون المجالي', status: 'منتهٍ' },
  { id: 'OTA-2604', scope: 'شخص-يوم', siteId: 'GAS', targetLabel: `${empGAS.jobNo} — ${empGAS.name}`, from: '2026-08-20', to: '2026-08-20', ceilingHours: 4, consumedHours: 4, document: true, documentName: 'إفادة مشرف الموقع', reason: 'إصلاح عطل طارئ بمولد الطاقة', authoriser: 'سامي العبادي', status: 'نشط' },
  { id: 'OTA-2605', scope: 'عقد', siteId: 'TAD', targetLabel: `${empTAD.contracts[0].id} — خط الإنتاج 2`, from: empTAD.contracts[0].from, to: '2026-12-31', ceilingHours: 150, consumedHours: 64, document: true, documentName: 'ملحق عقد OT-التضامن-03', reason: 'إضافي تعاقدي دائم لخط الإنتاج 2', authoriser: 'فادي النسور', status: 'نشط' },
  { id: 'OTA-2606', scope: 'قسم', siteId: 'AMCO', targetLabel: 'الخدمات الفندقية — AMCO', from: '2026-08-01', to: '2026-08-31', ceilingHours: 250, consumedHours: 198, document: true, documentName: 'خطاب عميل AMCO', reason: 'موسم إشغال الفنادق الصيفي', authoriser: 'ريم الشوابكة', status: 'نشط' },
  { id: 'OTA-2607', scope: 'شخص-فترة', siteId: 'ATR', targetLabel: `${empATR.jobNo} — ${empATR.name}`, from: '2026-07-15', to: '2026-07-31', ceilingHours: 40, consumedHours: 40, document: false, reason: 'تغطية غياب مفاجئ لأحد الفنيين', authoriser: '—', status: 'ملغى' },
  { id: 'OTA-2608', scope: 'حزمة عمل', siteId: 'GLD', targetLabel: goldenPkg ? `${goldenPkg.id} — ${goldenPkg.title}` : 'حزمة المثلث الذهبي', from: goldenPkg?.from ?? '2026-04-01', to: goldenPkg?.to ?? '2026-06-30', ceilingHours: 300, consumedHours: 340, document: true, documentName: 'أمر شراء PO-2026-1214', reason: 'ذروة مناولة قبل نهاية الربع', authoriser: 'هبة القضاة', status: 'نشط' },
  { id: 'OTA-2609', scope: 'شخص-يوم', siteId: 'CEM', targetLabel: `${empCEM2.jobNo} — ${empCEM2.name}`, from: '2026-08-25', to: '2026-08-25', ceilingHours: 6, consumedHours: 2, document: true, documentName: 'طلب استثنائي موقّع', reason: 'دعم فريق الصيانة الكهربائية بعد عطل مفاجئ', authoriser: 'سامي العبادي', status: 'نشط' },
]

const DEPT_OPTIONS = SITES.flatMap((s) => s.departments.map((d) => ({ site: s.id, dept: d, label: `${d} — ${s.name}` })))
const CONTRACT_OPTIONS = EMPLOYEES.flatMap((e) => e.contracts.map((c) => ({ id: c.id, site: c.siteId, label: `${c.id} — ${e.name} — ${e.jobTitle}` }))).slice(0, 80)

const Q_OTAUTH = QUEUE_KINDS.find((k) => k.code === 'Q-OTAUTH')!
const OUTSTANDING = buildQueueItems('Q-OTAUTH')

function unauthorisedHours(item: QueueItem, i: number): number {
  return +(2 + ((Number(item.jobNo) + i * 11) % 9) * 0.75).toFixed(1)
}

function ConsumedBar({ consumed, ceiling }: { consumed: number; ceiling: number }) {
  const pct = Math.min(100, Math.round((consumed / ceiling) * 100))
  const over = consumed > ceiling
  return (
    <div className="w-28">
      <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
        <div className={cn('h-full rounded-full', over ? 'bg-red-500' : pct > 80 ? 'bg-amber-500' : 'bg-blue-500')} style={{ width: `${pct}%` }} />
      </div>
      <div className="text-[9px] text-slate-500 mt-0.5">
        <span className="num font-semibold">{consumed}/{ceiling}</span> ساعة {over && <span className="text-red-600 font-bold">· تجاوز</span>}
      </div>
    </div>
  )
}

type Draft = {
  scope: OtScope
  siteId: string
  targetJobNo: string
  targetDept: string
  targetContract: string
  targetPkg: string
  from: string
  to: string
  ceilingHours: number
  reason: string
  authoriser: string
  document: boolean
  documentName: string
}
const EMPTY_DRAFT: Draft = {
  scope: 'شخص-يوم', siteId: SITES[0].id, targetJobNo: EMPLOYEES[0].jobNo, targetDept: DEPT_OPTIONS[0].label,
  targetContract: CONTRACT_OPTIONS[0]?.id ?? '', targetPkg: WORK_PACKAGES[0]?.id ?? '',
  from: '2026-08-26', to: '2026-08-26', ceilingHours: 8, reason: '', authoriser: USERS[0].name,
  document: false, documentName: '',
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [auths, setAuths] = useState<Authorisation[]>(AUTH_SEED)
  const [siteFilter, setSiteFilter] = useState('الكل')
  const [scopeFilter, setScopeFilter] = useState('الكل')
  const [statusFilter, setStatusFilter] = useState('الكل')
  const [modalOpen, setModalOpen] = useState(false)
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT)
  const [toast, setToast] = useState<string | null>(null)

  const flash = (msg: string) => { setToast(msg); window.setTimeout(() => setToast(null), 2600) }

  const filtered = auths.filter((a) =>
    (siteFilter === 'الكل' || a.siteId === siteFilter)
    && (scopeFilter === 'الكل' || a.scope === scopeFilter)
    && (statusFilter === 'الكل' || a.status === statusFilter),
  )

  function targetLabelFor(d: Draft): string {
    if (d.scope === 'شخص-يوم' || d.scope === 'شخص-فترة') {
      const e = EMPLOYEES.find((x) => x.jobNo === d.targetJobNo)
      return e ? `${e.jobNo} — ${e.name}` : d.targetJobNo
    }
    if (d.scope === 'عقد') {
      const c = CONTRACT_OPTIONS.find((x) => x.id === d.targetContract)
      return c ? c.label : d.targetContract
    }
    if (d.scope === 'قسم') return d.targetDept
    const p = WORK_PACKAGES.find((x) => x.id === d.targetPkg)
    return p ? `${p.id} — ${p.title}` : d.targetPkg
  }

  function submit() {
    if (!draft.document || !draft.reason.trim() || draft.ceilingHours <= 0) return
    const id = `OTA-${2610 + auths.length}`
    const row: Authorisation = {
      id, scope: draft.scope, siteId: draft.siteId, targetLabel: targetLabelFor(draft),
      from: draft.from, to: draft.scope === 'شخص-يوم' ? draft.from : draft.to,
      ceilingHours: draft.ceilingHours, consumedHours: 0, document: true, documentName: draft.documentName || 'مستند مرفق',
      reason: draft.reason.trim(), authoriser: draft.authoriser, status: 'نشط',
    }
    setAuths((prev) => [row, ...prev])
    setModalOpen(false)
    setDraft(EMPTY_DRAFT)
    flash('تم حفظ التفويض')
  }

  const authCols: Col<Authorisation>[] = [
    { key: 'id', header: 'المرجع', width: '90px', render: (a) => <Code>{a.id}</Code> },
    {
      key: 'scope', header: 'النطاق', render: (a) => {
        const Icon = SCOPE_ICON[a.scope]
        return <Badge tone={SCOPE_TONE[a.scope]}><Icon className="w-2.5 h-2.5" />{a.scope}</Badge>
      },
    },
    {
      key: 'target', header: 'الهدف', render: (a) => (
        <div>
          <div className="font-bold text-slate-800 truncate max-w-[220px]">{a.targetLabel}</div>
          <div className="text-[10px] text-slate-400">{siteById(a.siteId).name}</div>
        </div>
      ),
    },
    { key: 'period', header: 'الفترة', render: (a) => <span className="num text-[10px] text-slate-600">{fmtDate(a.from)}{a.from !== a.to && <> – {fmtDate(a.to)}</>}</span> },
    { key: 'consumed', header: 'المستهلك / السقف', render: (a) => <ConsumedBar consumed={a.consumedHours} ceiling={a.ceilingHours} /> },
    {
      key: 'doc', header: 'المستند المساند', render: (a) => a.document
        ? <Badge tone="emerald" dot><Paperclip className="w-2.5 h-2.5" />{a.documentName ?? 'مرفق'}</Badge>
        : <Badge tone="red" dot>غير مرفق</Badge>,
    },
    { key: 'reason', header: 'السبب', render: (a) => <span className="text-[11px] text-slate-600 truncate block max-w-[160px]">{a.reason}</span> },
    { key: 'authoriser', header: 'المفوِّض', render: (a) => a.authoriser },
    {
      key: 'status', header: 'الحالة', render: (a) => (
        <Badge tone={a.status === 'نشط' ? 'emerald' : a.status === 'منتهٍ' ? 'slate' : 'red'}>{a.status}</Badge>
      ),
    },
  ]

  const outCols: Col<QueueItem>[] = [
    { key: 'jobNo', header: 'الرقم الوظيفي', width: '80px', render: (r) => <Code>{r.jobNo}</Code> },
    { key: 'name', header: 'الموظف', render: (r) => r.name },
    { key: 'site', header: 'الموقع', render: (r) => siteById(r.siteId).name },
    { key: 'dept', header: 'القسم', render: (r) => <span className="text-[11px]">{r.department}</span> },
    { key: 'date', header: 'التاريخ', render: (r) => <span className="num text-[10px]">{fmtDate(r.date)}</span> },
    { key: 'detail', header: 'التفصيل', render: (r) => <span className="text-[11px] text-slate-500 truncate block max-w-[220px]">{r.detail}</span> },
    {
      key: 'hours', header: 'ساعات غير مفوَّضة', numeric: true,
      render: (r, i) => <Num value={unauthorisedHours(r, i)} kind="hours" tone="bad" bold />,
      total: (rows) => <Num value={rows.reduce((s, r, i) => s + unauthorisedHours(r, i), 0)} kind="hours" tone="total" />,
    },
    { key: 'age', header: 'العمر', numeric: true, render: (r) => <Num value={r.ageHours} kind="int" suffix=" س" /> },
    { key: 'overdue', header: 'الحالة', render: (r) => (r.overdue ? <Badge tone="red">متأخر</Badge> : <Badge tone="amber">ضمن المهلة</Badge>) },
    { key: 'assignee', header: 'المسؤول', render: (r) => r.assignee },
  ]

  const overdueCount = OUTSTANDING.filter((o) => o.overdue).length
  const totalUnauth = OUTSTANDING.reduce((s, r, i) => s + unauthorisedHours(r, i), 0)

  return (
    <Page
      screen={screen}
      icon={<FileCheck2 className="w-4 h-4" />}
      actions={
        <>
          {toast && <span className="text-emerald-600 text-xs font-bold flex items-center gap-1"><CheckCircle2 className="w-4 h-4" />{toast}</span>}
          <Button variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={() => setModalOpen(true)}>تفويض جديد</Button>
        </>
      }
      toolbar={
        <>
          <Control label="الموقع">
            <ControlSelect value={siteFilter} onChange={(e) => setSiteFilter(e.target.value)}>
              <option value="الكل">الكل</option>
              {SITES.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </ControlSelect>
          </Control>
          <Control label="النطاق">
            <ControlSelect value={scopeFilter} onChange={(e) => setScopeFilter(e.target.value)}>
              <option value="الكل">الكل</option>
              {(['شخص-يوم', 'شخص-فترة', 'عقد', 'قسم', 'حزمة عمل'] as OtScope[]).map((s) => <option key={s} value={s}>{s}</option>)}
            </ControlSelect>
          </Control>
          <Control label="الحالة">
            <ControlSelect value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="الكل">الكل</option>
              <option value="نشط">نشط</option>
              <option value="منتهٍ">منتهٍ</option>
              <option value="ملغى">ملغى</option>
            </ControlSelect>
          </Control>
        </>
      }
    >
      <Callout className="shrink-0" tone="blue" icon={<ShieldAlert className="w-3.5 h-3.5" />} title="لا سعر مضاعف بلا تفويض، ولا تفويض بلا مستند" right={<RefTag>FR-ATT-6 · PRD-INV-21 · §5.3.8</RefTag>}>
        الساعات الإضافية لا تُختفي أبدًا — تُصنَّف دائمًا مفوَّضة/غير مفوَّضة وتبقى ظاهرة للفوترة وتقارير الامتثال. ما يتحكم به التفويض هو
        <b> علاوة السعر فقط</b>، لا وجود الساعة نفسها. حقل المستند المساند (<span className="num">document_key</span>) قيد إلزامي على مستوى قاعدة البيانات —
        تفويض بلا مستند لا يمكن حفظه (سطر OTA-2607 أدناه أُلغي لهذا السبب بالضبط). والإضافي غير المفوَّض <b>يمنع إقفال الشهر افتراضيًا</b>
        (سقف <Num value={Q_OTAUTH.dueAfterHours} kind="int" suffix=" ساعة" bold className="text-blue-900" /> قبل التصعيد إلى {Q_OTAUTH.escalatesTo}).
      </Callout>

      <Card className="shrink-0" title="سجل التفويضات" refId="FR-ATT-6" dense footer={<RowCount n={filtered.length} label="تفويض" />}>
        <DataTable cols={authCols} rows={filtered} rowKey={(a) => a.id} footer countLabel="تفويض" />
      </Card>

      <div className="shrink-0 grid grid-cols-4 gap-3">
        <KpiCard label="سجلات غير مفوَّضة" value={<Num value={OUTSTANDING.length} kind="int" />} icon={<AlertTriangle className="w-4 h-4" />} tone="amber" context="من طابور Q-OTAUTH" />
        <KpiCard label="متأخرة عن المهلة" value={<Num value={overdueCount} kind="int" tone="bad" />} icon={<AlertTriangle className="w-4 h-4" />} tone="red" context={<span>{'> '}<Num value={Q_OTAUTH.dueAfterHours} kind="int" /> ساعة</span>} />
        <KpiCard label="إجمالي الساعات غير المفوَّضة" value={<Num value={totalUnauth} kind="hours" />} icon={<FileCheck2 className="w-4 h-4" />} tone="orange" context="بلا علاوة سعر إلى حين التغطية" />
        <KpiCard label="يمنع إقفال الشهر" value={Q_OTAUTH.blocksClose ? 'نعم' : 'لا'} icon={<ShieldAlert className="w-4 h-4" />} tone="blue" context={`تصعيد إلى ${Q_OTAUTH.escalatesTo}`} />
      </div>

      <Card className="shrink-0" title="قائمة الإضافي غير المفوَّض — بانتظار تغطية" refId="§5.3.8" dense footer={<RowCount n={OUTSTANDING.length} label="سجل" />}>
        <DataTable cols={outCols} rows={OUTSTANDING} rowKey={(r) => r.id} rowTone={(r) => (r.overdue ? 'danger' : 'warn')} footer countLabel="سجل" />
      </Card>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="تفويض عمل إضافي جديد"
        icon={<Plus className="w-4 h-4" />}
        refId="FR-ATT-6"
        width="max-w-3xl"
        footer={
          <>
            <Button variant="secondary" onClick={() => setModalOpen(false)}>إلغاء</Button>
            <Button variant="primary" icon={<Save className="w-3.5 h-3.5" />} disabled={!draft.document || !draft.reason.trim() || draft.ceilingHours <= 0} onClick={submit}>حفظ التفويض</Button>
          </>
        }
      >
        <Field label="النطاق" required>
          <Segmented
            options={(['شخص-يوم', 'شخص-فترة', 'عقد', 'قسم', 'حزمة عمل'] as OtScope[]).map((s) => ({ value: s, label: s }))}
            value={draft.scope}
            onChange={(scope) => setDraft((d) => ({ ...d, scope }))}
          />
        </Field>

        <div className="grid grid-cols-2 gap-3">
          <Field label="الموقع" required>
            <Select value={draft.siteId} onChange={(e) => setDraft((d) => ({ ...d, siteId: e.target.value }))}>
              {SITES.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
          </Field>

          {(draft.scope === 'شخص-يوم' || draft.scope === 'شخص-فترة') && (
            <Field label="الموظف" required>
              <Select value={draft.targetJobNo} onChange={(e) => setDraft((d) => ({ ...d, targetJobNo: e.target.value }))}>
                {EMPLOYEES.filter((e) => e.siteId === draft.siteId).map((e) => <option key={e.jobNo} value={e.jobNo}>{e.jobNo} — {e.name}</option>)}
              </Select>
            </Field>
          )}
          {draft.scope === 'عقد' && (
            <Field label="العقد" required>
              <Select value={draft.targetContract} onChange={(e) => setDraft((d) => ({ ...d, targetContract: e.target.value }))}>
                {CONTRACT_OPTIONS.filter((c) => c.site === draft.siteId).map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
              </Select>
            </Field>
          )}
          {draft.scope === 'قسم' && (
            <Field label="القسم" required>
              <Select value={draft.targetDept} onChange={(e) => setDraft((d) => ({ ...d, targetDept: e.target.value }))}>
                {DEPT_OPTIONS.filter((o) => o.site === draft.siteId).map((o) => <option key={o.label} value={o.label}>{o.label}</option>)}
              </Select>
            </Field>
          )}
          {draft.scope === 'حزمة عمل' && (
            <Field label="حزمة العمل" required>
              <Select value={draft.targetPkg} onChange={(e) => setDraft((d) => ({ ...d, targetPkg: e.target.value }))}>
                {WORK_PACKAGES.map((p) => <option key={p.id} value={p.id}>{p.id} — {p.title}</option>)}
              </Select>
            </Field>
          )}

          <Field label={draft.scope === 'شخص-يوم' ? 'التاريخ' : 'من تاريخ'} required>
            <Input type="date" numeric value={draft.from} onChange={(e) => setDraft((d) => ({ ...d, from: e.target.value }))} />
          </Field>
          {draft.scope !== 'شخص-يوم' && (
            <Field label="إلى تاريخ" required>
              <Input type="date" numeric value={draft.to} onChange={(e) => setDraft((d) => ({ ...d, to: e.target.value }))} />
            </Field>
          )}
          <Field label="سقف الساعات" required>
            <Input type="number" numeric value={draft.ceilingHours} onChange={(e) => setDraft((d) => ({ ...d, ceilingHours: +e.target.value }))} />
          </Field>
          <Field label="المفوِّض" required>
            <Select value={draft.authoriser} onChange={(e) => setDraft((d) => ({ ...d, authoriser: e.target.value }))}>
              {USERS.map((u) => <option key={u.id} value={u.name}>{u.name} — {u.role}</option>)}
            </Select>
          </Field>
        </div>

        <Field label="السبب" required>
          <Textarea value={draft.reason} onChange={(e) => setDraft((d) => ({ ...d, reason: e.target.value }))} placeholder="سبب الحاجة للعمل الإضافي…" />
        </Field>

        <div className="border border-dashed border-slate-300 rounded p-2.5 bg-slate-50">
          <Checkbox
            label="تم إرفاق المستند المساند (إلزامي — لا يُحفظ التفويض بدونه، PRD-INV-21)"
            checked={draft.document}
            onChange={(e) => setDraft((d) => ({ ...d, document: e.target.checked }))}
          />
          {draft.document && (
            <Input
              className="mt-2"
              value={draft.documentName}
              onChange={(e) => setDraft((d) => ({ ...d, documentName: e.target.value }))}
              placeholder="اسم الملف المرفق — مثال: خطاب مدير العمليات #114"
            />
          )}
          {!draft.document && (
            <div className="text-[10px] text-red-600 mt-1.5 flex items-center gap-1"><AlertTriangle className="w-3 h-3" />لا يمكن حفظ التفويض قبل إرفاق مستند مساند.</div>
          )}
        </div>
      </Modal>
    </Page>
  )
}
