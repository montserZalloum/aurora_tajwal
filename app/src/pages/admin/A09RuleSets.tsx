import { useEffect, useMemo, useState } from 'react'
import {
  GitBranch, History, PlayCircle, CheckCircle2, AlertTriangle, ShieldCheck,
  Plus, Pencil, Minus, ChevronLeft, Users, Banknote, Clock,
} from 'lucide-react'
import { Page } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount } from '../../ui/DataTable'
import type { Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag } from '../../ui/Badge'
import type { Tone } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Modal } from '../../ui/Modal'
import { Tabs } from '../../ui/Tabs'
import { Stat } from '../../ui/Field'
import { ScopeChain, WhyThisNumber } from '../../ui/Trace'
import type { TraceStep } from '../../ui/Trace'
import type { ScreenDef } from '../../nav/screens'
import { employeesBySite, buildPayslip, SITES } from '../../data'
import { cn, seeded } from '../../lib/utils'
import { fmtDate } from '../../lib/format'

// ── module-level fake data — deterministic, no Math.random() ────────────────

type VStatus = 'مسوّدة' | 'قيد المراجعة' | 'نشط' | 'مؤرشف'

type RuleSetVersion = {
  version: number
  status: VStatus
  effectiveFrom: string
  effectiveTo: string | null
  author: string
  activatedBy: string | null
  activatedAt: string | null
  note: string
}

const STATUS_TONE: Record<VStatus, Tone> = {
  'مسوّدة': 'slate', 'قيد المراجعة': 'amber', 'نشط': 'emerald', 'مؤرشف': 'slate',
}

const VERSIONS: RuleSetVersion[] = [
  { version: 1, status: 'مؤرشف', effectiveFrom: '2025-01-01', effectiveTo: '2025-06-30', author: 'ريم الشوابكة', activatedBy: 'ريم الشوابكة', activatedAt: '2025-01-01', note: 'الإصدار التأسيسي — القوالب الافتراضية القياسية فقط، بلا تخصيص لأي موقع' },
  { version: 2, status: 'مؤرشف', effectiveFrom: '2025-07-01', effectiveTo: '2025-09-30', author: 'أحمد الرياحي', activatedBy: 'ريم الشوابكة', activatedAt: '2025-07-01', note: 'ضبط تقريب البدلات ومهلة الاعتراف بعطلة الشيدية' },
  { version: 3, status: 'مؤرشف', effectiveFrom: '2025-10-01', effectiveTo: '2025-12-31', author: 'أحمد الرياحي', activatedBy: 'ريم الشوابكة', activatedAt: '2025-10-01', note: 'انضمام العطارات — قواعد التسليم بين الشفتات وشرائح الإجازة المرضية' },
  { version: 4, status: 'مؤرشف', effectiveFrom: '2026-01-01', effectiveTo: '2026-02-28', author: 'ريم الشوابكة', activatedBy: 'ريم الشوابكة', activatedAt: '2026-01-01', note: 'وزن أيام الأسبوع المتاحة لسمنترا وتفويض الإضافي للإدارة العامة' },
  { version: 5, status: 'مؤرشف', effectiveFrom: '2026-03-01', effectiveTo: '2026-04-30', author: 'فادي النسور', activatedBy: 'ريم الشوابكة', activatedAt: '2026-03-01', note: 'رفع مضاعف العطلة الرسمية للجولدن وحذف تجاوز الرأفة القديم في AMCO' },
  { version: 6, status: 'نشط', effectiveFrom: '2026-05-01', effectiveTo: null, author: 'أحمد الرياحي', activatedBy: 'ريم الشوابكة', activatedAt: '2026-05-01', note: 'محاسبة الإضافي بوقت الخروج لـ AMCO وتوحيد سياسة تصحيح الفواتير' },
  { version: 7, status: 'قيد المراجعة', effectiveFrom: '2026-09-01', effectiveTo: null, author: 'أحمد الرياحي', activatedBy: null, activatedAt: null, note: 'تصحيح مضاعف يوم الراحة للشفتات، سعر الإضافي الثابت لليوميات، وتقريب سمنترا اليومي — بانتظار التفعيل' },
]

const PENDING_VERSION = 7
const DRY_RUN_MONTH = 'تموز 2026'

type DiffEntry = {
  type: 'added' | 'changed' | 'removed'
  label: string
  scope: string[]
  before?: number | string
  after?: number | string
  unit?: string
  ruleRef: string
  note: string
}

const RULE_DIFFS: Record<number, DiffEntry[]> = {
  1: [],
  2: [
    { type: 'changed', label: 'مقام تقريب البدلات (allowance_proration)', scope: ['النظام', 'كل المواقع'], before: 0, after: 2, unit: 'خانة عشرية', ruleRef: 'BR-11', note: 'توحيد عدد الخانات العشرية المستخدمة عند توزيع البدل على أيام النمط' },
    { type: 'added', label: 'مهلة إنكار العطلة الرسمية (holiday_allowance.denial_cutoff)', scope: ['الفوسفات — الشيدية'], after: 3, unit: 'يوم', ruleRef: 'BR-22', note: 'قاعدة جديدة لمنع صرف بدل العطلة لمن لم يلتحق بالعمل قبلها بثلاثة أيام' },
  ],
  3: [
    { type: 'added', label: 'يوم انتقالي — تسليم عند نقطة التبديل (transition_day)', scope: ['كل المواقع', 'شفتات'], after: 'تسليم عند نقطة التبديل', ruleRef: 'FR-ROS-6b', note: 'اعتماد split_at_handover كقالب افتراضي لأيام تبديل الأنماط' },
    { type: 'changed', label: 'شريحة الإجازة المرضية الكاملة (leave_policy)', scope: ['النظام', 'كل الموظفين'], before: 10, after: 14, unit: 'يوم', ruleRef: 'FR-PAY-15', note: 'مطابقة السقف القانوني الكامل للإجازة المرضية بأجر تام' },
  ],
  4: [
    { type: 'changed', label: 'حد الأيام المؤهِّلة لتوزيع الراحة (rest_proration.min_qualifying_days)', scope: ['سمنترا'], before: 0, after: 3, unit: 'يوم/أسبوع', ruleRef: 'BR-6a', note: 'أسبوع بأقل من 3 أيام متاحة لا يدخل في وزن نسبة الراحة — بروفايل سمنترا الخاص' },
    { type: 'added', label: 'تفويض إضافي فوق سقف الفترة (ot_authorization.required_above_threshold)', scope: ['الإدارة العامة'], after: 40, unit: 'ساعة/فترة', ruleRef: 'FR-ATT-6', note: 'إغلاق فجوة: كانت الساعات الإضافية للإدارة العامة تُحتسب بلا تفويض مسجَّل' },
  ],
  5: [
    { type: 'changed', label: 'مضاعف العطلة الرسمية (ph_multiplier)', scope: ['المثلث الذهبي', 'يوميات'], before: 1.5, after: 1.75, unit: '×', ruleRef: 'BR-25', note: 'تعديل تعاقدي بعد مراجعة تسعير عقد الجولدن الموسمي' },
    { type: 'removed', label: 'سقف تقدير التأخير المتوارث (grace_policy.discretion_ceiling)', scope: ['AMCO — الخدمات الفندقية'], before: '2.0 ساعة', ruleRef: 'FR-ATT-14', note: 'تجاوز يدوي قديم لم يعد له مسوّغ بعد اعتماد جهاز بصمة ثانٍ في الموقع' },
  ],
  6: [
    { type: 'changed', label: 'قالب الإضافي الفوتري (billing_ot)', scope: ['AMCO — الخدمات الفندقية'], before: 'حسب التصنيف', after: 'حسب وقت الخروج', ruleRef: 'FR-BIL-6 · BR-15', note: 'عقد AMCO يفصل بين ساعة الخروج القياسية ونطاقات المساء لغرض الفوترة فقط' },
    { type: 'changed', label: 'سياسة تصحيح الفواتير الصادرة (correction_policy)', scope: ['النظام', 'كل العقود التجارية'], before: 'إشعار دائن', after: 'تسوية الفترة التالية', ruleRef: 'FR-BIL-1 · PRD-INV-19', note: 'توحيد سياسة التصحيح الافتراضية عبر كل العملاء بدل معالجتها عقداً بعقد' },
    { type: 'added', label: 'مهلة طابور الإضافي غير المفوَّض (queue_sla)', scope: ['كل المواقع'], after: 'يحجب الإقفال', ruleRef: '§5.6', note: 'أول طابور يُصنَّف حاجباً للإقفال بدل تصعيده فقط' },
  ],
  7: [
    { type: 'changed', label: 'مضاعف يوم الراحة (rest_day_multiplier)', scope: ['الفوسفات — الشيدية', 'العطارات', 'شفتات'], before: 1.25, after: 1.5, unit: '×', ruleRef: 'D5 · §9.1', note: 'القيمة الإحصائية الصحيحة لنوع الدوام «شفتات» بحسب بروفايل الموقع — 1.25 كانت قيمة مقالة بالخطأ من قالب اليوميات' },
    { type: 'changed', label: 'سعر الإضافي الثابت لليوميات (ot_rule.flat_per_hour)', scope: ['المثلث الذهبي', 'AMCO', 'يوميات'], before: 1.0, after: 1.05, unit: 'د.أ/ساعة', ruleRef: 'BR-21', note: 'تحديث تعاقدي لسعر الساعة الإضافية الثابت بعد مراجعة نصف السنة' },
    { type: 'changed', label: 'نقطة تطبيق التقريب (rounding.applied_at)', scope: ['سمنترا', 'كل الأقسام'], before: 'إجمالي الشهر', after: 'يومياً', ruleRef: 'FR-ATT-14', note: 'التقريب الشهري كان يبتعد عن مجموع الأيام حتى 3.25 ساعة على مدى 26 يوماً — القيمة الافتراضية الصحيحة يومية' },
    { type: 'added', label: 'قاعدة إضافي لليوميات (ot_rule.multiplier)', scope: ['المثلث الذهبي', 'يوميات'], after: 1.25, unit: '×', ruleRef: 'BR-21', note: 'إغلاق فجوة اكتشفها فحص الاكتمال A-12: لم توجد قاعدة إضافي لهذا المزيج فكان يسقط للافتراضي العام غير المصرَّح' },
    { type: 'removed', label: 'عتبة الضمان المتوارثة (ss_policy.day_threshold)', scope: ['AMCO — الخدمات الفندقية'], before: '16 يوماً', ruleRef: 'BR-9a', note: 'إلغاء القاعدة الانتقالية القديمة والعودة للسياسة القانونية القياسية by_employment_type' },
  ],
}

const HIST_DRYRUN: Record<number, { month: string; changed: number; total: number }> = {
  2: { month: 'حزيران 2025', changed: 9, total: 214.5 },
  3: { month: 'أيلول 2025', changed: 14, total: -86.25 },
  4: { month: 'كانون الأول 2025', changed: 6, total: 132.75 },
  5: { month: 'شباط 2026', changed: 11, total: 305.1 },
  6: { month: 'نيسان 2026', changed: 22, total: -410.8 },
}

type DryRunRow = { jobNo: string; name: string; siteId: string; reason: string; refId: string; before: number | null; after: number; delta: number }

function siteName(id: string) { return SITES.find((s) => s.id === id)?.name ?? id }
function siteTone(id: string): Tone { return (SITES.find((s) => s.id === id)?.tone ?? 'slate') as Tone }

function buildDryRun(): DryRunRow[] {
  const rows: DryRunRow[] = []
  const active = (siteId: string) => employeesBySite(siteId).filter((e) => e.status === 'نشط')

  // 1 — rest-day multiplier corrected 1.25× → 1.5× (شفتات: JPMC + العطارات)
  ;[...active('JPMC'), ...active('ATR')].filter((e) => e.attendanceType === 'شفتات').slice(0, 5).forEach((e) => {
    const ps = buildPayslip(e.jobNo, DRY_RUN_MONTH)
    const line = ps.lines.find((l) => l.code === 'HC-REST')
    const delta = +((line?.hours ?? 0) * e.hourlyRate * 0.25).toFixed(3)
    rows.push({ jobNo: e.jobNo, name: e.name, siteId: e.siteId, reason: 'مضاعف يوم الراحة — شفتات', refId: 'D5', after: ps.net, before: +(ps.net - delta).toFixed(3), delta })
  })

  // 2 — flat OT rate 1.000 → 1.050 د.أ/ساعة (يوميات: الجولدن + AMCO)
  const rnd2 = seeded(410201)
  ;[...active('GLD'), ...active('AMCO')].filter((e) => e.attendanceType === 'يوميات').slice(0, 5).forEach((e) => {
    const ps = buildPayslip(e.jobNo, DRY_RUN_MONTH)
    const otHours = +(6 + rnd2() * 22).toFixed(1)
    const delta = +(otHours * 0.05).toFixed(3)
    rows.push({ jobNo: e.jobNo, name: e.name, siteId: e.siteId, reason: 'سعر الإضافي الثابت لليوميات', refId: 'BR-21', after: ps.net, before: +(ps.net - delta).toFixed(3), delta })
  })

  // 3 — rounding applied_at: per-month → per-day (سمنترا)
  const rnd3 = seeded(410203)
  active('CEM').slice(0, 4).forEach((e) => {
    const ps = buildPayslip(e.jobNo, DRY_RUN_MONTH)
    const delta = +(((rnd3() * 2 - 1) * 3.25) * e.hourlyRate).toFixed(3)
    rows.push({ jobNo: e.jobNo, name: e.name, siteId: e.siteId, reason: 'نقطة تطبيق تقريب الساعات', refId: 'FR-ATT-14', after: ps.net, before: +(ps.net - delta).toFixed(3), delta })
  })

  // 4 — newly-added OT rule closes a configuration gap (يوميات الجولدن)
  active('GLD').slice(5, 7).forEach((e) => {
    const ps = buildPayslip(e.jobNo, DRY_RUN_MONTH)
    rows.push({ jobNo: e.jobNo, name: e.name, siteId: e.siteId, reason: 'قاعدة إضافي جديدة — كانت فجوة إعداد', refId: 'BR-21', after: ps.net, before: null, delta: ps.net })
  })

  // 5 — legacy SS threshold removed → reverts to statutory basis (AMCO)
  const rnd5 = seeded(410205)
  active('AMCO').filter((e) => e.ssEnrolled).slice(0, 3).forEach((e) => {
    const ps = buildPayslip(e.jobNo, DRY_RUN_MONTH)
    const delta = -+(4 + rnd5() * 12).toFixed(3)
    rows.push({ jobNo: e.jobNo, name: e.name, siteId: e.siteId, reason: 'إعادة احتساب وعاء الضمان القانوني', refId: 'BR-9a', after: ps.net, before: +(ps.net - delta).toFixed(3), delta })
  })

  return rows
}

const DRY_RUN_ROWS = buildDryRun()
const DRY_RUN_TOTAL = +DRY_RUN_ROWS.reduce((a, r) => a + r.delta, 0).toFixed(3)
const DRY_RUN_HEADCOUNT = 650

const TOTAL_TRACE: TraceStep[] = (() => {
  const byReason = new Map<string, number>()
  DRY_RUN_ROWS.forEach((r) => byReason.set(r.reason, +(((byReason.get(r.reason) ?? 0) + r.delta)).toFixed(3)))
  const steps: TraceStep[] = Array.from(byReason.entries()).map(([label, value]) => ({ layer: 'قالب', label, value, ruleRef: DRY_RUN_ROWS.find((r) => r.reason === label)?.refId }))
  steps.push({ layer: 'ناتج', label: `صافي التغيير على الموظفين المتأثرين`, detail: `عدد الموظفين: ${DRY_RUN_ROWS.length}`, value: DRY_RUN_TOTAL })
  return steps
})()

function DiffValue({ v, unit }: { v?: number | string; unit?: string }) {
  if (v === undefined) return <span className="text-slate-300 text-[11px]">—</span>
  if (typeof v === 'number') return <Num value={v} kind="num" dp={Number.isInteger(v) ? 0 : 2} suffix={unit} bold />
  return <Badge tone="slate">{v}</Badge>
}

function DiffTypeIcon({ type }: { type: DiffEntry['type'] }) {
  const cls = type === 'added' ? 'bg-emerald-50 text-emerald-600 border-emerald-200'
    : type === 'removed' ? 'bg-red-50 text-red-600 border-red-200'
    : 'bg-blue-50 text-blue-600 border-blue-200'
  return (
    <span className={cn('shrink-0 w-6 h-6 rounded flex items-center justify-center border', cls)}>
      {type === 'added' ? <Plus className="w-3.5 h-3.5" /> : type === 'removed' ? <Minus className="w-3.5 h-3.5" /> : <Pencil className="w-3.5 h-3.5" />}
    </span>
  )
}

// ── screen ────────────────────────────────────────────────────────────────

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [selected, setSelected] = useState(PENDING_VERSION)
  const [tab, setTab] = useState<'diff' | 'dryrun'>('diff')
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [activated, setActivated] = useState(false)
  const [justActivated, setJustActivated] = useState(false)

  useEffect(() => {
    if (!justActivated) return
    const t = window.setTimeout(() => setJustActivated(false), 5000)
    return () => window.clearTimeout(t)
  }, [justActivated])

  const versions = useMemo<RuleSetVersion[]>(() => VERSIONS.map((v) => {
    if (!activated) return v
    if (v.version === 7) return { ...v, status: 'نشط', activatedBy: 'أحمد الرياحي', activatedAt: '2026-08-26' }
    if (v.version === 6) return { ...v, status: 'مؤرشف', effectiveTo: '2026-08-31' }
    return v
  }), [activated])

  const current = versions.find((v) => v.version === selected) ?? versions[versions.length - 1]
  const activeVersionNo = versions.find((v) => v.status === 'نشط')?.version ?? 6
  const pendingVersion = versions.find((v) => v.status === 'قيد المراجعة')
  const diff = RULE_DIFFS[current.version] ?? []
  const hist = HIST_DRYRUN[current.version]

  function handleActivate() {
    setConfirmOpen(false)
    setActivated(true)
    setJustActivated(true)
  }

  const versionCols: Col<RuleSetVersion>[] = [
    { key: 'version', header: 'الإصدار', width: '64px', render: (v) => <Code className="font-bold">v{v.version}</Code> },
    { key: 'status', header: 'الحالة', render: (v) => <Badge tone={STATUS_TONE[v.status]} dot={v.status === 'نشط'}>{v.status}</Badge> },
    {
      key: 'range', header: 'مدى السريان', render: (v) => (
        <span className="flex items-center gap-1 text-[10px]">
          <Code>{fmtDate(v.effectiveFrom)}</Code>
          <ChevronLeft className="w-3 h-3 text-slate-300" />
          {v.effectiveTo ? <Code>{fmtDate(v.effectiveTo)}</Code> : <span className="text-emerald-600 font-semibold">مستمر</span>}
        </span>
      ),
    },
    { key: 'author', header: 'المؤلف', render: (v) => <span className="font-semibold">{v.author}</span> },
    { key: 'activatedBy', header: 'فعّله', render: (v) => v.activatedBy ? <span className="text-slate-600">{v.activatedBy}</span> : <span className="text-slate-300">—</span> },
    { key: 'note', header: 'ملخّص التغيير', render: (v) => <span className="text-[10px] text-slate-500 leading-snug">{v.note}</span>, width: '260px' },
  ]

  const dryRunCols: Col<DryRunRow>[] = [
    { key: 'jobNo', header: 'الرقم الوظيفي', sticky: true, render: (r) => <Code className="font-bold">{r.jobNo}</Code> },
    { key: 'name', header: 'الاسم', render: (r) => <span className="font-semibold">{r.name}</span> },
    { key: 'site', header: 'الموقع', render: (r) => <Badge tone={siteTone(r.siteId)}>{siteName(r.siteId)}</Badge> },
    { key: 'reason', header: 'القاعدة المتغيّرة', render: (r) => <span className="flex items-center gap-1.5 text-[10px]"><RefTag>{r.refId}</RefTag>{r.reason}</span>, width: '230px' },
    {
      key: 'before', header: 'قبل (v' + activeVersionNo + ')', numeric: true,
      render: (r) => r.before === null ? <span className="text-[10px] text-amber-600 font-semibold">فجوة إعداد</span> : <Num value={r.before} kind="money" />,
      total: (rows) => <Num value={+rows.reduce((a, r) => a + (r.before ?? 0), 0).toFixed(3)} kind="money" tone="total" />,
    },
    {
      key: 'after', header: 'بعد (v' + PENDING_VERSION + ')', numeric: true, render: (r) => <Num value={r.after} kind="money" bold />,
      total: (rows) => <Num value={+rows.reduce((a, r) => a + r.after, 0).toFixed(3)} kind="money" tone="total" />,
    },
    {
      key: 'delta', header: 'الفرق', numeric: true, render: (r) => <Num value={r.delta} kind="money" tone="auto" bold />,
      total: (rows) => <Num value={+rows.reduce((a, r) => a + r.delta, 0).toFixed(3)} kind="money" tone="total" />,
    },
  ]

  return (
    <Page screen={screen} icon={<GitBranch className="w-4 h-4" />}>
      {justActivated && (
        <Callout tone="emerald" icon={<CheckCircle2 className="w-4 h-4" />} title={<span>تم تفعيل الإصدار <Code>v{PENDING_VERSION}</Code> بنجاح</span>}>
          أُرشف الإصدار <Code>v{activeVersionNo === 7 ? 6 : activeVersionNo}</Code> تلقائياً. القواعد الجديدة سارية اعتباراً من <Code>{fmtDate('2026-09-01')}</Code>.
        </Callout>
      )}

      <div className="shrink-0 grid grid-cols-2 md:grid-cols-4 gap-3">
        <KpiCard label="الإصدار النشط" value={<Code className="text-2xl">v{activeVersionNo}</Code>} icon={<CheckCircle2 className="w-5 h-5" />} tone="emerald" context={`ساري من ${fmtDate(versions.find((v) => v.version === activeVersionNo)?.effectiveFrom ?? '')}`} />
        <KpiCard label="مسوّدة بانتظار المراجعة" value={pendingVersion ? <Code className="text-2xl">v{pendingVersion.version}</Code> : '—'} icon={<Pencil className="w-5 h-5" />} tone="amber" context={pendingVersion ? 'يتطلب تشغيل جاف قبل التفعيل' : 'لا توجد مسوّدة معلّقة'} />
        <KpiCard label="صافي التغيير المرتقب" value={<Num value={DRY_RUN_TOTAL} kind="money" dp={3} tone="auto" bold />} icon={<Banknote className="w-5 h-5" />} tone="blue" context={<span>على <Num value={DRY_RUN_ROWS.length} kind="int" /> موظفاً من أصل <Num value={DRY_RUN_HEADCOUNT} kind="int" /></span>} />
        <KpiCard label="الشهر المرجعي للتشغيل الجاف" value={DRY_RUN_MONTH} icon={<Clock className="w-5 h-5" />} tone="slate" context="آخر شهر مقفل قبل آب 2026" />
      </div>

      <Callout className="shrink-0" tone="blue" icon={<ShieldCheck className="w-4 h-4" />} title="الضمانتان 2 و3 — نسخ لا يُحرَّر، وتشغيل جاف قبل أي تفعيل" right={<RefTag>§4.4 G2–G3</RefTag>}>
        كل تعديل على القواعد يُفرّع مسوّدة جديدة عن الإصدار النشط (PRD-INV-15) — لا تحرير في مكانه أبداً. ولا يمكن تفعيل مسوّدة قبل إرفاق تقرير تشغيل جاف يبيّن فرق المبلغ لكل موظف على آخر شهر مقفل — هذا ما يمنع تعديل قاعدة من أن يعيد تسعير كشف رواتب بصمت.
      </Callout>

      <Card className="shrink-0" title={<span className="flex items-center gap-1.5"><History className="w-3.5 h-3.5" />قائمة الإصدارات</span>} actions={<Badge tone="slate" mono>{versions.length}</Badge>} dense>
        <DataTable
          cols={versionCols}
          rows={versions}
          rowKey={(v) => v.version}
          selectedKey={selected}
          onRowClick={(v) => setSelected(v.version)}
          rowTone={(v) => v.status === 'نشط' ? 'ok' : v.status === 'قيد المراجعة' ? 'warn' : undefined}
          footer
          countLabel="إصدار"
        />
      </Card>

      <Card className="shrink-0"
        title={<span className="flex items-center gap-1.5"><GitBranch className="w-3.5 h-3.5" />الإصدار <Code>v{current.version}</Code> — {current.status}</span>}
        refId="§4.4 G2–G3"
        actions={
          current.version === PENDING_VERSION && current.status === 'قيد المراجعة'
            ? <Button variant="primary" icon={<PlayCircle className="w-3.5 h-3.5" />} onClick={() => setConfirmOpen(true)}>تفعيل</Button>
            : current.status === 'نشط' ? <Badge tone="emerald" dot>نشط الآن</Badge> : <Badge tone="slate">مؤرشف — للاطلاع فقط</Badge>
        }
      >
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-3 pb-3 border-b border-slate-100">
          <Stat label="ساري من" value={<Code>{fmtDate(current.effectiveFrom)}</Code>} />
          <Stat label="حتى" value={current.effectiveTo ? <Code>{fmtDate(current.effectiveTo)}</Code> : <span className="text-emerald-600">مستمر</span>} />
          <Stat label="المؤلف" value={current.author} />
          <Stat label="فعّله" value={current.activatedBy ?? '— لم يُفعَّل بعد'} />
        </div>

        <Tabs
          tabs={[
            { id: 'diff', label: <span>الفرق عن السابق (<span className="num">{diff.length}</span>)</span> },
            { id: 'dryrun', label: 'تقرير التشغيل الجاف' },
          ]}
          active={tab}
          onChange={(id) => setTab(id as 'diff' | 'dryrun')}
          className="mb-3 -mx-3 px-3"
        />

        {tab === 'diff' && (
          diff.length === 0 ? (
            <Callout tone="slate" title="لا يوجد إصدار سابق للمقارنة">هذا هو الإصدار التأسيسي لمجموعة القواعد.</Callout>
          ) : (
            <div className="space-y-2">
              {diff.map((d, i) => (
                <div key={i} className="flex items-start gap-2 p-2 border border-slate-200 rounded">
                  <DiffTypeIcon type={d.type} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="text-xs font-bold text-slate-800">{d.label}</span>
                      <RefTag>{d.ruleRef}</RefTag>
                    </div>
                    <div className="mt-1"><ScopeChain chain={d.scope} /></div>
                    <p className="text-[11px] text-slate-500 mt-1 leading-relaxed">{d.note}</p>
                    {(d.before !== undefined || d.after !== undefined) && (
                      <div className="flex items-center gap-2 mt-1.5 text-[11px] bg-slate-50 border border-slate-200 rounded px-2 py-1 w-fit">
                        <span className="text-[10px] text-slate-400 font-semibold">قبل</span>
                        <DiffValue v={d.before} unit={d.unit} />
                        <ChevronLeft className="w-3 h-3 text-slate-300" />
                        <span className="text-[10px] text-slate-400 font-semibold">بعد</span>
                        <DiffValue v={d.after} unit={d.unit} />
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )
        )}

        {tab === 'dryrun' && (
          current.version === PENDING_VERSION ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div className="flex items-center gap-3 text-[11px] text-slate-500">
                  <span className="flex items-center gap-1"><Users className="w-3.5 h-3.5" />أُعيد احتساب <Num value={DRY_RUN_HEADCOUNT} kind="int" bold /> موظفاً على {DRY_RUN_MONTH}</span>
                </div>
                <WhyThisNumber value={DRY_RUN_TOTAL} kind="money" steps={TOTAL_TRACE} title="لماذا هذا الإجمالي؟" />
              </div>
              <DataTable
                cols={dryRunCols}
                rows={DRY_RUN_ROWS}
                rowKey={(r) => r.jobNo + r.reason}
                rowTone={(r) => r.before === null ? 'warn' : r.delta < 0 ? 'danger' : 'ok'}
                footer
                countLabel="موظف متأثر"
              />
            </div>
          ) : hist ? (
            <Callout tone="slate" title={`تقرير تاريخي — تشغيل جاف على ${hist.month}`} right={<Badge tone={hist.total >= 0 ? 'emerald' : 'red'}>{hist.total >= 0 ? '+' : ''}<Num value={hist.total} kind="money" /> د.أ</Badge>}>
              تغيّر صافي راتب <Num value={hist.changed} kind="int" bold /> موظفاً قبل اعتماد هذا الإصدار. أُرشف التقرير التفصيلي مع محضر التفعيل.
            </Callout>
          ) : (
            <Callout tone="slate" title="لا يوجد تقرير">إصدار تأسيسي — لا سابقة له لتشغيله عليها.</Callout>
          )
        )}
      </Card>

      <Modal
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title={<span>تأكيد تفعيل الإصدار <Code>v{PENDING_VERSION}</Code></span>}
        icon={<ShieldCheck className="w-4 h-4" />}
        refId="§4.4 G3"
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmOpen(false)}>تراجع</Button>
            <Button variant="primary" icon={<CheckCircle2 className="w-3.5 h-3.5" />} onClick={handleActivate}>تأكيد التفعيل</Button>
          </>
        }
      >
        <Callout tone="amber" icon={<AlertTriangle className="w-4 h-4" />} title="هذا القرار يعيد تسعير كشف رواتب فعلي">
          سيستبدل الإصدار <Code>v{PENDING_VERSION}</Code> الإصدارَ <Code>v{activeVersionNo}</Code> النشط اعتباراً من <Code>{fmtDate('2026-09-01')}</Code>. لا يمكن التراجع إلا بتفعيل مسوّدة جديدة لاحقاً.
        </Callout>
        <div className="grid grid-cols-2 gap-3">
          <Stat label="عدد الموظفين الذين يتغيّر صافيهم" value={<Num value={DRY_RUN_ROWS.length} kind="int" bold />} />
          <Stat label="صافي التغيير الإجمالي" value={<Num value={DRY_RUN_TOTAL} kind="money" tone="auto" bold />} />
        </div>
        <p className="text-[11px] text-slate-500">استناداً إلى تقرير التشغيل الجاف على {DRY_RUN_MONTH} — آخر شهر مقفل، مرفق ومؤرَّخ. <RowCount n={DRY_RUN_ROWS.length} label="موظف متأثر" /></p>
      </Modal>
    </Page>
  )
}
