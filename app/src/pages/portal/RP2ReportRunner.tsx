import { useMemo, useState } from 'react'
import {
  Download, PlayCircle, CalendarClock, FileSpreadsheet, FileText, History, Bell, Plus,
  Users as UsersIcon, X, Search, AlertTriangle,
} from 'lucide-react'
import { Page } from '../../ui/Page'
import { Card, Callout, KpiCard } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Num } from '../../ui/Num'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Field, Select, Checkbox, Toggle } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { Tabs } from '../../ui/Tabs'
import {
  SITES, CLIENTS, USERS, siteById, employeeByJobNo,
  PROFITABILITY, ROSTER_VARIANCE, SPECIAL_MONTHS, SS_ASSESSMENTS, ADVANCES, SETTLEMENTS, BILLING_LINES,
} from '@tajwal/seed-data'
import { fmtDateTime, fmtDate } from '../../lib/format'
import { cn } from '../../lib/utils'
import { useFlash } from '../../lib/use-flash'
import { usePatternNames, useWorkPackageNames } from '../../api/name-resolvers'
import type { ScreenDef } from '../../nav/screens'

// ── The report catalog — fixed system reports + templates authored in RP-1 ─

type DatasetKey = 'profitability' | 'rosterVariance' | 'specialMonths' | 'ssAssessments' | 'advances' | 'settlements' | 'billing'
type NumKind = 'int' | 'num' | 'hours' | 'money'

type ReportTemplate = {
  id: string; name: string; subject: string; kind: 'ثابت' | 'مؤلَّف بالمصمّم'; dataset: DatasetKey
  owner: string; lastRun: string | null
  params: { period: boolean; site: boolean; client: boolean; department: boolean }
  description: string
}

const CATALOG: ReportTemplate[] = [
  { id: 'RPT-01', name: 'تحليل ربحية العقد/الحزمة', subject: 'الفوترة', kind: 'ثابت', dataset: 'profitability', owner: 'فادي النسور', lastRun: '2026-08-25 10:12', params: { period: true, site: false, client: true, department: false }, description: 'الإيراد والتكلفة والهامش لكل عميل/حزمة — يحل محل أسبوع من العمل اليدوي (G7)' },
  { id: 'RPT-02', name: 'فارق الروستر المعياري (BR-24)', subject: 'الروستر', kind: 'ثابت', dataset: 'rosterVariance', owner: 'ريم الشوابكة', lastRun: '2026-08-24 08:40', params: { period: false, site: true, client: false, department: true }, description: 'الرؤوس والساعات المصرَّح بها مقابل الفعلية، والفجوة المسعَّرة' },
  { id: 'RPT-03', name: 'فجوة الشهر الخاص', subject: 'الرواتب', kind: 'ثابت', dataset: 'specialMonths', owner: 'أحمد الرياحي', lastRun: '2026-08-20 14:05', params: { period: false, site: true, client: false, department: false }, description: 'الفارق بين وجه الرواتب ووجه الفوترة لأشهر رمضان والصيانة السنوية' },
  { id: 'RPT-04', name: 'تغطية الضمان الاجتماعي والاستثناءات', subject: 'الرواتب', kind: 'ثابت', dataset: 'ssAssessments', owner: 'أحمد الرياحي', lastRun: '2026-08-25 09:00', params: { period: false, site: true, client: false, department: false }, description: 'أيام التغطية عبر الكشوف والوعاء التأميني والتجاوزات (BR-9b)' },
  { id: 'RPT-05', name: 'مطابقة سجل السلف', subject: 'الرواتب', kind: 'ثابت', dataset: 'advances', owner: 'أحمد الرياحي', lastRun: '2026-08-22 11:30', params: { period: false, site: true, client: false, department: false }, description: 'المطلوب مقابل المعتمد والمحتجز والمصروف فعلياً (FR-PAY-10)' },
  { id: 'RPT-06', name: 'سجل التسويات والفروقات', subject: 'الرواتب', kind: 'ثابت', dataset: 'settlements', owner: 'أحمد الرياحي', lastRun: '2026-08-26 07:15', params: { period: true, site: true, client: false, department: false }, description: 'تسويات مسوَّدة/معتمدة/مرحَّلة بفئتها وسببها' },
  { id: 'RPT-07', name: 'ساعات الدوام حسب الموقع والقسم', subject: 'الدوام', kind: 'مؤلَّف بالمصمّم', dataset: 'billing', owner: 'ريم الشوابكة', lastRun: '2026-06-21 09:50', params: { period: false, site: true, client: false, department: true }, description: 'قالب TPL-003 من مصمّم التقارير — إجمالي الساعات والتكلفة والإيراد لكل قسم' },
  { id: 'RPT-08', name: 'تحليل ربحية العقد حسب العميل', subject: 'الفوترة', kind: 'مؤلَّف بالمصمّم', dataset: 'profitability', owner: 'فادي النسور', lastRun: '2026-07-14 16:20', params: { period: true, site: false, client: true, department: false }, description: 'قالب TPL-001 — نفس مصدر RPT-01 مجمَّعاً حسب العميل فقط' },
]

const PERIODS = ['حزيران 2026', 'تموز 2026', 'آب 2026']

/** `ratio` marks a column that must NEVER be summed — a percentage or an average
 *  has no meaningful total, and printing one is the same class of lie PRD-INV-9 exists for. */
type RunColumn = { key: string; label: string; numeric?: boolean; kind?: NumKind; ratio?: boolean }
type RunRow = Record<string, string | number>
type RunParams = { period: string; siteId: string; clientId: string; department: string }

function buildRun(
  t: ReportTemplate,
  p: RunParams,
  workPackageNames: ReadonlyMap<string, string>,
  patternNames: ReadonlyMap<string, string>,
): { columns: RunColumn[]; rows: RunRow[] } {
  const siteOK = (id: string) => p.siteId === 'الكل' || id === p.siteId
  const deptOK = (d: string) => p.department === 'الكل' || d === p.department
  const periodOK = (period: string) => p.period === 'الكل' || period === p.period

  if (t.dataset === 'profitability') {
    const rows = PROFITABILITY.filter((r) => (p.clientId === 'الكل' || r.clientId === p.clientId) && periodOK(r.period))
      .map((r) => ({ _id: `${r.clientId}-${r.packageId}-${r.period}`, العميل: r.clientName, الحزمة: workPackageNames.get(r.packageId) ?? 'حزمة غير معروفة', الفترة: r.period, الإيراد: r.revenue, التكلفة: r.cost, الهامش: r.margin, 'نسبة الهامش%': r.marginPct, عدد_الموظفين: r.headcount }))
    return { rows, columns: [{ key: 'العميل', label: 'العميل' }, { key: 'الحزمة', label: 'الحزمة' }, { key: 'الفترة', label: 'الفترة' }, { key: 'الإيراد', label: 'الإيراد', numeric: true, kind: 'money' }, { key: 'التكلفة', label: 'التكلفة', numeric: true, kind: 'money' }, { key: 'الهامش', label: 'الهامش', numeric: true, kind: 'money' }, { key: 'نسبة الهامش%', label: 'الهامش %', numeric: true, kind: 'num', ratio: true }, { key: 'عدد_الموظفين', label: 'عدد الموظفين', numeric: true, kind: 'int' }] }
  }
  if (t.dataset === 'rosterVariance') {
    const rows = ROSTER_VARIANCE.filter((r) => siteOK(r.siteId) && deptOK(r.department))
      .map((r) => ({ _id: `${r.siteId}-${r.department}`, الموقع: siteById(r.siteId).name, القسم: r.department, الرؤوس_المصرح: r.declaredHeads, الرؤوس_الفعلية: r.employedHeads, الساعات_المصرح: r.declaredHours, الساعات_الفعلية: r.actualHours, فجوة_الساعات: r.gapHours, الفجوة_المسعرة: r.pricedGap }))
    return { rows, columns: [{ key: 'الموقع', label: 'الموقع' }, { key: 'القسم', label: 'القسم' }, { key: 'الرؤوس_المصرح', label: 'الرؤوس المصرَّح بها', numeric: true, kind: 'int' }, { key: 'الرؤوس_الفعلية', label: 'الرؤوس الفعلية', numeric: true, kind: 'int' }, { key: 'الساعات_المصرح', label: 'الساعات المصرَّح بها', numeric: true, kind: 'hours' }, { key: 'الساعات_الفعلية', label: 'الساعات الفعلية', numeric: true, kind: 'hours' }, { key: 'فجوة_الساعات', label: 'فجوة الساعات', numeric: true, kind: 'hours' }, { key: 'الفجوة_المسعرة', label: 'الفجوة المسعَّرة', numeric: true, kind: 'money' }] }
  }
  if (t.dataset === 'specialMonths') {
    const rows = SPECIAL_MONTHS.filter((r) => siteOK(r.siteId))
      .map((r) => ({ _id: r.id, الشهر: r.month, الموقع: siteById(r.siteId).name, النمط: patternNames.get(r.patternCode) ?? 'نمط غير معروف', وجه_الرواتب: r.payrollFace, وجه_الفوترة: r.billingFace, الفارق: +(r.billingFace - r.payrollFace).toFixed(1), ملاحظة: r.note }))
    return { rows, columns: [{ key: 'الشهر', label: 'الشهر' }, { key: 'الموقع', label: 'الموقع' }, { key: 'النمط', label: 'نمط الروستر' }, { key: 'وجه_الرواتب', label: 'وجه الرواتب', numeric: true, kind: 'hours' }, { key: 'وجه_الفوترة', label: 'وجه الفوترة', numeric: true, kind: 'hours' }, { key: 'الفارق', label: 'الفارق', numeric: true, kind: 'hours' }, { key: 'ملاحظة', label: 'ملاحظة' }] }
  }
  if (t.dataset === 'ssAssessments') {
    const rows = SS_ASSESSMENTS.filter((r) => siteOK(r.siteId))
      .map((r) => ({ _id: r.jobNo, رقم_الموظف: r.jobNo, الاسم: r.name, الموقع: siteById(r.siteId).name, أيام_التغطية: r.daysAcrossStatements, عدد_الكشوف: r.statements, الوعاء: r.coverageBasis, الأجر_الفعلي: r.actualWage, حصة_العامل: r.employeeShare, حصة_الشركة: r.employerShare, تجاوز: r.overridden ? 'نعم' : 'لا' }))
    return { rows, columns: [{ key: 'رقم_الموظف', label: 'رقم الموظف' }, { key: 'الاسم', label: 'الاسم' }, { key: 'الموقع', label: 'الموقع' }, { key: 'أيام_التغطية', label: 'أيام التغطية', numeric: true, kind: 'int' }, { key: 'عدد_الكشوف', label: 'عدد الكشوف', numeric: true, kind: 'int' }, { key: 'الوعاء', label: 'الوعاء التأميني', numeric: true, kind: 'money' }, { key: 'الأجر_الفعلي', label: 'الأجر الفعلي', numeric: true, kind: 'money' }, { key: 'حصة_العامل', label: 'حصة العامل', numeric: true, kind: 'money' }, { key: 'حصة_الشركة', label: 'حصة الشركة', numeric: true, kind: 'money' }, { key: 'تجاوز', label: 'تجاوز؟' }] }
  }
  if (t.dataset === 'advances') {
    const rows = ADVANCES.filter((r) => siteOK(r.siteId))
      .map((r) => ({ _id: r.id, السلفة: `${r.name} · ${fmtDate(r.requestedAt)}`, الموظف: r.name, الموقع: siteById(r.siteId).name, المطلوب: r.requested, المعتمد: r.approved, المحتجز: r.withheld, المصروف: r.vouchered, الحالة: r.status }))
    return { rows, columns: [{ key: 'السلفة', label: 'السلفة' }, { key: 'الموظف', label: 'الموظف' }, { key: 'الموقع', label: 'الموقع' }, { key: 'المطلوب', label: 'المطلوب', numeric: true, kind: 'money' }, { key: 'المعتمد', label: 'المعتمد', numeric: true, kind: 'money' }, { key: 'المحتجز', label: 'المحتجز', numeric: true, kind: 'money' }, { key: 'المصروف', label: 'المصروف فعلياً', numeric: true, kind: 'money' }, { key: 'الحالة', label: 'الحالة' }] }
  }
  if (t.dataset === 'settlements') {
    const rows = SETTLEMENTS.filter((r) => periodOK(r.targetPeriod) && siteOK(employeeByJobNo(r.jobNo)?.siteId ?? ''))
      .map((r) => ({ _id: r.id, التسوية: `${r.name} · ${r.targetPeriod}`, الموظف: r.name, الفئة: r.category, المبلغ: r.amount, الفترة_المستهدفة: r.targetPeriod, السبب: r.reason, بواسطة: r.by, الحالة: r.status }))
    return { rows, columns: [{ key: 'التسوية', label: 'التسوية' }, { key: 'الموظف', label: 'الموظف' }, { key: 'الفئة', label: 'الفئة' }, { key: 'المبلغ', label: 'المبلغ', numeric: true, kind: 'money' }, { key: 'الفترة_المستهدفة', label: 'الفترة المستهدفة' }, { key: 'السبب', label: 'السبب' }, { key: 'بواسطة', label: 'بواسطة' }, { key: 'الحالة', label: 'الحالة' }] }
  }
  // billing — aggregated hours/cost/revenue per site+department
  const agg = new Map<string, { siteId: string; department: string; hours: number; cost: number; revenue: number }>()
  for (const b of BILLING_LINES) {
    if (!siteOK(b.siteId) || !deptOK(b.department)) continue
    const key = `${b.siteId}-${b.department}`
    const cur = agg.get(key) ?? { siteId: b.siteId, department: b.department, hours: 0, cost: 0, revenue: 0 }
    cur.hours += b.hours; cur.cost += b.cost; cur.revenue += b.revenue
    agg.set(key, cur)
  }
  const rows = Array.from(agg.values()).map((r) => ({ _id: `${r.siteId}-${r.department}`, الموقع: siteById(r.siteId).name, القسم: r.department, إجمالي_الساعات: +r.hours.toFixed(1), التكلفة: +r.cost.toFixed(3), الإيراد: +r.revenue.toFixed(3), الهامش: +(r.revenue - r.cost).toFixed(3) }))
  return { rows, columns: [{ key: 'الموقع', label: 'الموقع' }, { key: 'القسم', label: 'القسم' }, { key: 'إجمالي_الساعات', label: 'إجمالي الساعات', numeric: true, kind: 'hours' }, { key: 'التكلفة', label: 'التكلفة', numeric: true, kind: 'money' }, { key: 'الإيراد', label: 'الإيراد', numeric: true, kind: 'money' }, { key: 'الهامش', label: 'الهامش', numeric: true, kind: 'money' }] }
}

// ── Run history & schedules — screen-local seed state ───────────────────────

type RunHistoryItem = { id: string; templateId: string; templateName: string; runAt: string; by: string; durationMs: number; rows: number; status: 'نجاح' | 'فشل جزئي'; trigger: 'يدوي' | 'مجدول' }

const SEED_HISTORY: RunHistoryItem[] = [
  { id: 'RUN-9001', templateId: 'RPT-01', templateName: 'تحليل ربحية العقد/الحزمة', runAt: '2026-08-25 10:12', by: 'فادي النسور', durationMs: 640, rows: 21, status: 'نجاح', trigger: 'يدوي' },
  { id: 'RUN-9002', templateId: 'RPT-06', templateName: 'سجل التسويات والفروقات', runAt: '2026-08-26 07:15', by: 'أحمد الرياحي', durationMs: 410, rows: 38, status: 'نجاح', trigger: 'يدوي' },
  { id: 'RUN-9003', templateId: 'RPT-04', templateName: 'تغطية الضمان الاجتماعي والاستثناءات', runAt: '2026-08-25 09:00', by: 'مهمة مجدولة', durationMs: 780, rows: 70, status: 'نجاح', trigger: 'مجدول' },
  { id: 'RUN-9004', templateId: 'RPT-02', templateName: 'فارق الروستر المعياري (BR-24)', runAt: '2026-08-24 08:40', by: 'ريم الشوابكة', durationMs: 520, rows: 27, status: 'نجاح', trigger: 'يدوي' },
  { id: 'RUN-9005', templateId: 'RPT-05', templateName: 'مطابقة سجل السلف', runAt: '2026-08-22 11:30', by: 'أحمد الرياحي', durationMs: 390, rows: 46, status: 'نجاح', trigger: 'يدوي' },
  { id: 'RUN-9006', templateId: 'RPT-03', templateName: 'فجوة الشهر الخاص', runAt: '2026-08-20 14:05', by: 'مهمة مجدولة', durationMs: 210, rows: 3, status: 'فشل جزئي', trigger: 'مجدول' },
  { id: 'RUN-9007', templateId: 'RPT-08', templateName: 'تحليل ربحية العقد حسب العميل', runAt: '2026-07-14 16:20', by: 'فادي النسور', durationMs: 590, rows: 21, status: 'نجاح', trigger: 'يدوي' },
  { id: 'RUN-9008', templateId: 'RPT-07', templateName: 'ساعات الدوام حسب الموقع والقسم', runAt: '2026-06-21 09:50', by: 'ريم الشوابكة', durationMs: 460, rows: 24, status: 'نجاح', trigger: 'يدوي' },
]

type Schedule = { id: string; templateId: string; cadence: 'يومي' | 'أسبوعي' | 'شهري'; anchor: string; recipients: string[]; nextRun: string; lastOutcome: 'نجاح' | 'فشل' | '—'; lastRunAt: string | null; active: boolean }

const SEED_SCHEDULES: Schedule[] = [
  { id: 'SCH-01', templateId: 'RPT-04', cadence: 'يومي', anchor: '06:30', recipients: ['أحمد الرياحي', 'ريم الشوابكة'], nextRun: '2026-08-27 06:30', lastOutcome: 'نجاح', lastRunAt: '2026-08-25 09:00', active: true },
  { id: 'SCH-02', templateId: 'RPT-03', cadence: 'شهري', anchor: 'يوم 20', recipients: ['أحمد الرياحي'], nextRun: '2026-09-20 07:00', lastOutcome: 'فشل', lastRunAt: '2026-08-20 14:05', active: true },
  { id: 'SCH-03', templateId: 'RPT-01', cadence: 'أسبوعي', anchor: 'الاثنين', recipients: ['فادي النسور', 'عبدالله الطراونة'], nextRun: '2026-08-31 08:00', lastOutcome: 'نجاح', lastRunAt: '2026-08-25 10:12', active: true },
  { id: 'SCH-04', templateId: 'RPT-06', cadence: 'يومي', anchor: '07:00', recipients: ['أحمد الرياحي'], nextRun: '2026-08-27 07:00', lastOutcome: 'نجاح', lastRunAt: '2026-08-26 07:15', active: false },
]

const templateById = (id: string) => CATALOG.find((t) => t.id === id) ?? CATALOG[0]

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [mainTab, setMainTab] = useState<'run' | 'schedules'>('run')
  const [search, setSearch] = useState('')
  const [selectedId, setSelectedId] = useState(CATALOG[0].id)
  const [params, setParams] = useState<RunParams>({ period: 'آب 2026', siteId: 'الكل', clientId: 'الكل', department: 'الكل' })
  const [result, setResult] = useState<{ columns: RunColumn[]; rows: RunRow[]; templateId: string; params: RunParams } | null>(null)
  const [history, setHistory] = useState<RunHistoryItem[]>(SEED_HISTORY)
  const [schedules, setSchedules] = useState<Schedule[]>(SEED_SCHEDULES)
  const [newSchedOpen, setNewSchedOpen] = useState(false)
  const { message: flash, flash: notify } = useFlash()

  const selected = templateById(selectedId)
  const filteredCatalog = CATALOG.filter((t) => !search.trim() || t.name.includes(search.trim()) || t.subject.includes(search.trim()))
  const departments = params.siteId === 'الكل' ? [] : siteById(params.siteId).departments
  const packageIds = useMemo(() => Array.from(new Set(PROFITABILITY.map((row) => row.packageId))), [])
  const patternCodes = useMemo(() => Array.from(new Set(SPECIAL_MONTHS.map((row) => row.patternCode))), [])
  const workPackageNames = useWorkPackageNames(packageIds)
  const patternNames = usePatternNames(patternCodes)

  /** A result belongs to the parameters it was run with. If those move, the totals
   *  and the row count on screen stop describing what the toolbar says (PRD-INV-9). */
  const stale = !!result && result.templateId === selected.id && JSON.stringify(result.params) !== JSON.stringify(params)

  const runNow = () => {
    const r = buildRun(selected, params, workPackageNames.byId, patternNames.byId)
    setResult({ ...r, templateId: selected.id, params: { ...params } })
    const duration = 260 + r.rows.length * 9
    setHistory((prev) => [{ id: `RUN-${9000 + prev.length + 1}`, templateId: selected.id, templateName: selected.name, runAt: '2026-08-26 ' + `${9 + (prev.length % 8)}`.padStart(2, '0') + ':' + `${(prev.length * 7) % 60}`.padStart(2, '0'), by: 'أحمد الرياحي (أنت)', durationMs: duration, rows: r.rows.length, status: 'نجاح', trigger: 'يدوي' }, ...prev])
    notify(`اكتمل التشغيل — ${r.rows.length} صفاً خلال ${duration} ملّي ثانية`)
  }

  const exportAs = (kind: 'Excel' | 'PDF') => {
    if (!result) return
    notify(`تم تصدير ${result.rows.length} صفاً إلى ${kind} — ${selected.name}.${kind === 'Excel' ? 'xlsx' : 'pdf'}`)
  }

  const resultCols: Col<RunRow>[] | null = result ? result.columns.map((c) => ({
    key: c.key, header: c.label, numeric: !!c.numeric,
    render: (row) => (c.numeric ? <Num value={Number(row[c.key])} kind={c.kind ?? 'num'} /> : String(row[c.key])),
    total: c.numeric && !c.ratio ? (rows: RunRow[]) => <Num value={rows.reduce((a, r) => a + Number(r[c.key]), 0)} kind={c.kind ?? 'num'} tone="total" /> : undefined,
  })) : null

  const toggleSchedule = (id: string) => setSchedules((prev) => prev.map((s) => (s.id === id ? { ...s, active: !s.active } : s)))

  return (
    <Page
      screen={screen}
      icon={<Download className="w-4 h-4" />}
      actions={mainTab === 'schedules' ? <Button variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={() => setNewSchedOpen(true)}>جدولة جديدة</Button> : undefined}
      toolbar={<>{flash && <Badge tone="emerald">{flash}</Badge>}</>}
    >
      <Tabs
        tabs={[
          { id: 'run', label: 'التشغيل والتصدير', icon: <PlayCircle className="w-3.5 h-3.5" /> },
          { id: 'schedules', label: 'الجدولة', icon: <CalendarClock className="w-3.5 h-3.5" />, badge: <Badge tone="blue">{schedules.filter((s) => s.active).length}</Badge> },
        ]}
        active={mainTab}
        onChange={(id) => setMainTab(id as typeof mainTab)}
        className="shrink-0 -mx-3 px-3"
      />

      {mainTab === 'run' && (
        <>
          <div className="flex-1 flex gap-3 min-h-0">
            <div className="w-[300px] shrink-0 flex flex-col gap-2 min-h-0">
              <div className="flex items-center gap-1.5 bg-white border border-slate-300 rounded px-2 py-1.5 shrink-0">
                <Search className="w-3.5 h-3.5 text-slate-400" />
                <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="بحث في الكتالوج…" className="text-xs flex-1 outline-none" />
              </div>
              <Card title="كتالوج القوالب" bodyClass="p-0 flex-1 min-h-0" className="flex-1 min-h-0 flex flex-col" footer={<RowCount n={filteredCatalog.length} label="قالب" />}>
                <div className="overflow-y-auto h-full divide-y divide-slate-100">
                  {filteredCatalog.map((t) => (
                    <button key={t.id} onClick={() => { setSelectedId(t.id); setResult(null) }} className={cn('w-full text-right px-2.5 py-2 hover:bg-slate-50 transition', selectedId === t.id && 'bg-blue-50')}>
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="text-[11px] font-bold text-slate-800 truncate">{t.name}</span>
                        <Badge tone={t.kind === 'ثابت' ? 'slate' : 'purple'} className="shrink-0">{t.kind}</Badge>
                      </div>
                      <div className="text-[10px] text-slate-400 mt-0.5">{t.subject} · {t.owner}</div>
                      <div className="text-[10px] text-slate-400">آخر تشغيل: {t.lastRun ? fmtDateTime(t.lastRun) : 'لم يُشغَّل بعد'}</div>
                    </button>
                  ))}
                </div>
              </Card>
            </div>

            <div className="flex-1 min-w-0 flex flex-col gap-2 min-h-0">
              <Card title={selected.name} refId="§5.9(2) · FR-BIL-7" icon={<PlayCircle className="w-3.5 h-3.5" />} className="shrink-0">
                <p className="text-[11px] text-slate-500 mb-2">{selected.description}</p>
                <div className="flex items-end flex-wrap gap-2">
                  {selected.params.period && (
                    <Field label="الفترة" className="w-36"><Select value={params.period} onChange={(e) => setParams((p) => ({ ...p, period: e.target.value }))}>{PERIODS.map((m) => <option key={m}>{m}</option>)}</Select></Field>
                  )}
                  {selected.params.client && (
                    <Field label="العميل" className="w-44"><Select value={params.clientId} onChange={(e) => setParams((p) => ({ ...p, clientId: e.target.value }))}><option value="الكل">كل العملاء</option>{CLIENTS.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
                  )}
                  {selected.params.site && (
                    <Field label="الموقع" className="w-40"><Select value={params.siteId} onChange={(e) => setParams((p) => ({ ...p, siteId: e.target.value, department: 'الكل' }))}><option value="الكل">كل المواقع</option>{SITES.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
                  )}
                  {selected.params.department && (
                    <Field label="القسم" className="w-44"><Select value={params.department} onChange={(e) => setParams((p) => ({ ...p, department: e.target.value }))} disabled={!departments.length}><option value="الكل">كل الأقسام</option>{departments.map((d) => <option key={d}>{d}</option>)}</Select></Field>
                  )}
                  <Button variant="primary" icon={<PlayCircle className="w-3.5 h-3.5" />} onClick={runNow} shortcut="Ctrl+Enter">تشغيل</Button>
                  {result && result.templateId === selected.id && (
                    <>
                      <Button variant="secondary" icon={<FileSpreadsheet className="w-3.5 h-3.5" />} onClick={() => exportAs('Excel')}>تصدير Excel</Button>
                      <Button variant="secondary" icon={<FileText className="w-3.5 h-3.5" />} onClick={() => exportAs('PDF')}>تصدير PDF</Button>
                    </>
                  )}
                </div>
                {stale && (
                  <div className="mt-2 flex items-center gap-1.5 text-[11px] font-bold text-amber-800 bg-amber-50 border border-amber-300 rounded px-2 py-1">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                    تغيّرت المعاملات بعد آخر تشغيل — الجدول أدناه وإجمالياته ما زالت محسوبة على المعاملات السابقة. أعد التشغيل قبل اعتماد أي رقم.
                  </div>
                )}
              </Card>

              <Card title="نتائج التشغيل" icon={<Download className="w-3.5 h-3.5" />} refId="§5.9(3)" className="flex-1 min-h-[120px] flex flex-col" bodyClass="p-0 flex-1 min-h-0 overflow-hidden">
                {!result || result.templateId !== selected.id ? (
                  <div className="flex flex-col items-center justify-center h-full text-slate-400 gap-1.5 py-10">
                    <PlayCircle className="w-6 h-6" />
                    <span className="text-xs font-bold text-slate-500">لم يُشغَّل هذا القالب بعد في هذه الجلسة</span>
                    <span className="text-[11px]">اضبط المعاملات أعلاه واضغط «تشغيل»</span>
                  </div>
                ) : resultCols && (
                  <div className="h-full overflow-y-auto">
                    <DataTable cols={resultCols} rows={result.rows} rowKey={(r) => String(r._id)} footer countLabel="صف" />
                  </div>
                )}
              </Card>
            </div>
          </div>

          <Card title="سجل التشغيلات" icon={<History className="w-3.5 h-3.5" />} bodyClass="p-0" footer={<RowCount n={history.length} label="تشغيل" />} className="shrink-0">
            <div className="max-h-52 overflow-y-auto">
              <DataTable
                stickyHead
                cols={[
                  { key: 'template', header: 'القالب', render: (r) => r.templateName },
                  { key: 'runAt', header: 'وقت التشغيل', numeric: true, render: (r) => fmtDateTime(r.runAt) },
                  { key: 'by', header: 'بواسطة', render: (r) => r.by },
                  { key: 'trigger', header: 'الطريقة', align: 'center', render: (r) => <Badge tone={r.trigger === 'مجدول' ? 'cyan' : 'slate'}>{r.trigger}</Badge> },
                  { key: 'duration', header: 'المدة', numeric: true, render: (r) => <Num value={r.durationMs} kind="int" suffix=" مل" /> },
                  { key: 'rows', header: 'عدد الصفوف', numeric: true, render: (r) => <Num value={r.rows} kind="int" /> },
                  { key: 'status', header: 'الحالة', align: 'center', render: (r) => <Badge tone={r.status === 'نجاح' ? 'emerald' : 'amber'}>{r.status}</Badge> },
                ] as Col<RunHistoryItem>[]}
                rows={history}
                rowKey={(r) => r.id}
              />
            </div>
          </Card>
        </>
      )}

      {mainTab === 'schedules' && (
        <>
          <Callout tone="blue" icon={<Bell className="w-3.5 h-3.5" />} title="لا اعتماد على البريد الإلكتروني (§4.11)">
            التشغيلات المجدولة تصل المستلمين عبر إشعار داخل النظام فقط (شاشة N-1) — لا يوجد مسار بريد إلكتروني في هذا الإصدار.
          </Callout>
          <div className="grid grid-cols-4 gap-2 shrink-0">
            <KpiCard label="جدولات فعّالة" value={<Num value={schedules.filter((s) => s.active).length} kind="int" />} icon={<CalendarClock className="w-4 h-4" />} tone="blue" context={`من أصل ${schedules.length}`} />
            <KpiCard label="التشغيل القادم" value={<span className="num">{fmtDate(schedules.filter((s) => s.active).sort((a, b) => a.nextRun.localeCompare(b.nextRun))[0]?.nextRun ?? '2026-08-27')}</span>} icon={<CalendarClock className="w-4 h-4" />} tone="slate" />
            <KpiCard label="آخر تشغيل فاشل" value={<Num value={schedules.filter((s) => s.lastOutcome === 'فشل').length} kind="int" tone={schedules.some((s) => s.lastOutcome === 'فشل') ? 'bad' : 'auto'} />} icon={<History className="w-4 h-4" />} tone="red" />
            <KpiCard label="إجمالي المستلمين الفريدين" value={<Num value={new Set(schedules.flatMap((s) => s.recipients)).size} kind="int" />} icon={<UsersIcon className="w-4 h-4" />} tone="purple" />
          </div>
          <Card title="الجدولات المتكررة" icon={<CalendarClock className="w-3.5 h-3.5" />} refId="§4.11" bodyClass="p-0" className="flex-1 min-h-0 flex flex-col" footer={<RowCount n={schedules.length} label="جدولة" />}>
            <div className="overflow-y-auto flex-1">
              <DataTable
                stickyHead
                cols={[
                  { key: 'template', header: 'القالب', render: (s) => templateById(s.templateId).name },
                  { key: 'cadence', header: 'التكرار', render: (s) => <span>{s.cadence} — <span className="num">{s.anchor}</span></span> },
                  { key: 'recipients', header: 'المستلمون', render: (s) => <div className="flex flex-wrap gap-0.5">{s.recipients.map((r) => <Badge key={r} tone="slate">{r}</Badge>)}</div> },
                  { key: 'next', header: 'التشغيل القادم', numeric: true, render: (s) => fmtDateTime(s.nextRun) },
                  { key: 'last', header: 'آخر نتيجة', align: 'center', render: (s) => <Badge tone={s.lastOutcome === 'نجاح' ? 'emerald' : s.lastOutcome === 'فشل' ? 'red' : 'slate'}>{s.lastOutcome}</Badge> },
                  { key: 'lastAt', header: 'آخر تشغيل', numeric: true, render: (s) => (s.lastRunAt ? fmtDateTime(s.lastRunAt) : '—') },
                  { key: 'active', header: 'مفعَّلة', align: 'center', render: (s) => <Toggle checked={s.active} onChange={() => toggleSchedule(s.id)} /> },
                ] as Col<Schedule>[]}
                rows={schedules}
                rowKey={(s) => s.id}
              />
            </div>
          </Card>
        </>
      )}

      <NewScheduleModal
        open={newSchedOpen} onClose={() => setNewSchedOpen(false)}
        onCreate={(draft) => {
          setSchedules((prev) => {
            // Ids must stay unique even when the same template is scheduled twice —
            // a repeated id would collide as a React key on the table below.
            let n = prev.length + 1
            while (prev.some((s) => s.id === `SCH-${String(n).padStart(2, '0')}`)) n++
            return [{ ...draft, id: `SCH-${String(n).padStart(2, '0')}` }, ...prev]
          })
          notify(`تمت جدولة «${templateById(draft.templateId).name}»`)
        }}
      />
    </Page>
  )
}

function NewScheduleModal({ open, onClose, onCreate }: { open: boolean; onClose: () => void; onCreate: (s: Omit<Schedule, 'id'>) => void }) {
  const [templateId, setTemplateId] = useState(CATALOG[0].id)
  const [cadence, setCadence] = useState<Schedule['cadence']>('يومي')
  const [anchor, setAnchor] = useState('07:00')
  const [recipients, setRecipients] = useState<string[]>([])

  const toggleRecipient = (name: string) => setRecipients((prev) => (prev.includes(name) ? prev.filter((x) => x !== name) : [...prev, name]))

  const create = () => {
    if (!recipients.length) return
    onCreate({ templateId, cadence, anchor, recipients, nextRun: '2026-08-27 ' + (anchor.includes(':') ? anchor : '07:00'), lastOutcome: '—', lastRunAt: null, active: true })
    onClose(); setRecipients([])
  }

  return (
    <Modal open={open} onClose={onClose} title="جدولة تشغيل متكرر" icon={<CalendarClock className="w-4 h-4" />} footer={<><Button variant="secondary" onClick={onClose}>إلغاء</Button><Button variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={create} disabled={!recipients.length}>إنشاء الجدولة</Button></>}>
      <Field label="القالب" required><Select value={templateId} onChange={(e) => setTemplateId(e.target.value)}>{CATALOG.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select></Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label="التكرار" required><Select value={cadence} onChange={(e) => setCadence(e.target.value as Schedule['cadence'])}><option value="يومي">يومي</option><option value="أسبوعي">أسبوعي</option><option value="شهري">شهري</option></Select></Field>
        <Field label="التوقيت / اليوم" hint="مثال: 07:00 أو الاثنين أو يوم 20"><input value={anchor} onChange={(e) => setAnchor(e.target.value)} className="fld" /></Field>
      </div>
      <Field label="المستلمون (إشعار داخل النظام)" required>
        <div className="grid grid-cols-2 gap-1 max-h-40 overflow-y-auto border border-slate-200 rounded p-2">
          {USERS.map((u) => <Checkbox key={u.id} checked={recipients.includes(u.name)} onChange={() => toggleRecipient(u.name)} label={<span className="text-[11px]">{u.name} <span className="text-slate-400">— {u.role}</span></span>} />)}
        </div>
      </Field>
      {!recipients.length && <div className="text-[10px] text-red-500 flex items-center gap-1"><X className="w-3 h-3" />اختر مستلماً واحداً على الأقل</div>}
    </Modal>
  )
}
