import { useRef, useState } from 'react'
import {
  PenTool, ListTree, Filter as FilterIcon, Layers, Sigma, Plus, X, ChevronUp, ChevronDown,
  Save, Trash2, AlertTriangle, FileStack, RotateCcw,
} from 'lucide-react'
import { Page, Control } from '../../ui/Page'
import { Card, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Num } from '../../ui/Num'
import { Badge, RefTag } from '../../ui/Badge'
import { Button, IconButton } from '../../ui/Button'
import { Field, Input, Checkbox } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { Tabs, Segmented } from '../../ui/Tabs'
import { EMPLOYEES, PAYSLIPS, BILLING_LINES, ASSIGNMENTS, PATTERNS, siteById, clientById } from '@tajwal/seed-data'
import { fmtDate } from '../../lib/format'
import { cn } from '../../lib/utils'
import { useFlash } from '../../lib/use-flash'
import type { ScreenDef } from '../../nav/screens'

// ── Semantic layer — screen-local read model over the shared fake data ─────
// PRD §5.9(1): a curated, named read model, so a report author never touches
// physical tables. One row per payslip'd employee — the join payroll+billing.

type Subject = 'الموظف' | 'العقد' | 'الدوام' | 'التصنيف' | 'الرواتب' | 'الفوترة' | 'الروستر'
const SUBJECTS: Subject[] = ['الموظف', 'العقد', 'الدوام', 'التصنيف', 'الرواتب', 'الفوترة', 'الروستر']

type ReportRow = {
  jobNo: string; name: string; nationality: string; gender: string; employeeStatus: string; tags: string; hireDate: string
  siteId: string; site: string; client: string; department: string; jobTitle: string; grade: string
  attendanceType: string; otEligible: boolean; contractRate: number; billRate: number
  basicHours: number; otHours: number; restHours: number; holidayHours: number; totalHours: number
  ssEnrolled: boolean; insuranceWage: number; billableHours: number; nonBillableHours: number
  gross: number; deductions: number; net: number; ssEmployee: number; ssEmployer: number
  payslipStatus: string; held: boolean; advanceBalance: number
  cost: number; revenue: number; margin: number
  patternCode: string; assignmentReason: string
}

function buildReportRows(): ReportRow[] {
  const rows: ReportRow[] = []
  for (const ps of PAYSLIPS) {
    const e = EMPLOYEES.find((x) => x.jobNo === ps.jobNo)
    if (!e) continue
    const c = e.contracts[0]
    const site = siteById(e.siteId)
    const client = clientById(site.client)
    const hoursOf = (code: string) => ps.lines.find((l) => l.code === code)?.hours ?? 0
    const bl = BILLING_LINES.filter((b) => b.jobNo === e.jobNo)
    const billable = bl.filter((b) => b.billable)
    const nonBillable = bl.filter((b) => !b.billable)
    const asg = ASSIGNMENTS.find((a) => a.jobNo === e.jobNo)
    const basic = hoursOf('HC-BASIC'), ot = hoursOf('HC-OT1'), rest = hoursOf('HC-REST'), hol = hoursOf('HC-PH')
    const cost = bl.reduce((a, b) => a + b.cost, 0)
    const revenue = bl.reduce((a, b) => a + b.revenue, 0)
    rows.push({
      jobNo: e.jobNo, name: e.name, nationality: e.nationality || 'غير مسجّلة', gender: e.gender,
      employeeStatus: e.status, tags: e.tags.join('، '), hireDate: e.hireDate,
      siteId: e.siteId, site: site.name, client: client.name, department: e.department,
      jobTitle: e.jobTitle, grade: e.grade, attendanceType: e.attendanceType, otEligible: c.otEligible,
      contractRate: c.rate, billRate: c.billRate,
      basicHours: basic, otHours: ot, restHours: rest, holidayHours: hol, totalHours: +(basic + ot + rest + hol).toFixed(1),
      ssEnrolled: e.ssEnrolled, insuranceWage: e.insuranceWage,
      billableHours: +billable.reduce((a, b) => a + b.hours, 0).toFixed(1),
      nonBillableHours: +nonBillable.reduce((a, b) => a + b.hours, 0).toFixed(1),
      gross: ps.gross, deductions: ps.deductions, net: ps.net, ssEmployee: ps.ssEmployee, ssEmployer: ps.ssEmployer,
      payslipStatus: ps.status, held: e.held, advanceBalance: e.advanceBalance,
      cost: +cost.toFixed(3), revenue: +revenue.toFixed(3), margin: +(revenue - cost).toFixed(3),
      patternCode: asg?.patternCode ?? '—', assignmentReason: asg?.reason ?? '—',
    })
  }
  return rows
}

const REPORT_ROWS = buildReportRows()

type FType = 'text' | 'num' | 'enum' | 'bool' | 'date'
type NumKind = 'int' | 'num' | 'hours' | 'money'
type SemanticField = { id: keyof ReportRow; label: string; subject: Subject; type: FType; measure?: boolean; numKind?: NumKind }

const FIELDS: SemanticField[] = [
  { id: 'jobNo', label: 'رقم الموظف', subject: 'الموظف', type: 'text' },
  { id: 'name', label: 'الاسم', subject: 'الموظف', type: 'text' },
  { id: 'nationality', label: 'الجنسية', subject: 'الموظف', type: 'enum' },
  { id: 'gender', label: 'الجنس', subject: 'الموظف', type: 'enum' },
  { id: 'employeeStatus', label: 'حالة الموظف', subject: 'الموظف', type: 'enum' },
  { id: 'tags', label: 'الوسوم', subject: 'الموظف', type: 'text' },
  { id: 'hireDate', label: 'تاريخ التعيين', subject: 'الموظف', type: 'date' },
  { id: 'site', label: 'الموقع', subject: 'العقد', type: 'enum' },
  { id: 'client', label: 'العميل', subject: 'العقد', type: 'enum' },
  { id: 'department', label: 'القسم', subject: 'العقد', type: 'enum' },
  { id: 'jobTitle', label: 'المسمى الوظيفي', subject: 'العقد', type: 'enum' },
  { id: 'grade', label: 'الدرجة', subject: 'العقد', type: 'enum' },
  { id: 'attendanceType', label: 'نوع الدوام', subject: 'العقد', type: 'enum' },
  { id: 'otEligible', label: 'مؤهل للإضافي', subject: 'العقد', type: 'bool' },
  { id: 'contractRate', label: 'سعر العقد', subject: 'العقد', type: 'num', measure: true, numKind: 'money' },
  { id: 'billRate', label: 'سعر الفوترة', subject: 'العقد', type: 'num', measure: true, numKind: 'money' },
  { id: 'basicHours', label: 'ساعات أساسية', subject: 'الدوام', type: 'num', measure: true, numKind: 'hours' },
  { id: 'otHours', label: 'ساعات إضافية', subject: 'الدوام', type: 'num', measure: true, numKind: 'hours' },
  { id: 'restHours', label: 'ساعات راحة', subject: 'الدوام', type: 'num', measure: true, numKind: 'hours' },
  { id: 'holidayHours', label: 'ساعات عطلة رسمية', subject: 'الدوام', type: 'num', measure: true, numKind: 'hours' },
  { id: 'totalHours', label: 'إجمالي الساعات', subject: 'الدوام', type: 'num', measure: true, numKind: 'hours' },
  { id: 'ssEnrolled', label: 'مشترك ضمان اجتماعي', subject: 'التصنيف', type: 'bool' },
  { id: 'insuranceWage', label: 'الوعاء التأميني', subject: 'التصنيف', type: 'num', measure: true, numKind: 'money' },
  { id: 'billableHours', label: 'ساعات قابلة للفوترة', subject: 'التصنيف', type: 'num', measure: true, numKind: 'hours' },
  { id: 'nonBillableHours', label: 'ساعات غير قابلة للفوترة', subject: 'التصنيف', type: 'num', measure: true, numKind: 'hours' },
  { id: 'gross', label: 'الإجمالي قبل الاستقطاع', subject: 'الرواتب', type: 'num', measure: true, numKind: 'money' },
  { id: 'deductions', label: 'الاستقطاعات', subject: 'الرواتب', type: 'num', measure: true, numKind: 'money' },
  { id: 'net', label: 'الصافي', subject: 'الرواتب', type: 'num', measure: true, numKind: 'money' },
  { id: 'ssEmployee', label: 'ضمان — حصة العامل', subject: 'الرواتب', type: 'num', measure: true, numKind: 'money' },
  { id: 'ssEmployer', label: 'ضمان — حصة الشركة', subject: 'الرواتب', type: 'num', measure: true, numKind: 'money' },
  { id: 'payslipStatus', label: 'حالة القسيمة', subject: 'الرواتب', type: 'enum' },
  { id: 'held', label: 'موقوف للصرف', subject: 'الرواتب', type: 'bool' },
  { id: 'advanceBalance', label: 'رصيد السلفة', subject: 'الرواتب', type: 'num', measure: true, numKind: 'money' },
  { id: 'cost', label: 'التكلفة', subject: 'الفوترة', type: 'num', measure: true, numKind: 'money' },
  { id: 'revenue', label: 'الإيراد', subject: 'الفوترة', type: 'num', measure: true, numKind: 'money' },
  { id: 'margin', label: 'الهامش', subject: 'الفوترة', type: 'num', measure: true, numKind: 'money' },
  { id: 'patternCode', label: 'نمط الروستر', subject: 'الروستر', type: 'enum' },
  { id: 'assignmentReason', label: 'سبب الإسناد للنمط', subject: 'الروستر', type: 'text' },
]

const fieldById = (id: string): SemanticField => FIELDS.find((f) => f.id === id) ?? FIELDS[0]

type FieldFormatter = {
  labels: Readonly<Record<string, string>>
  format: (value: unknown) => string
}

function labelsFromRows(id: keyof ReportRow): Record<string, string> {
  return Object.fromEntries(Array.from(new Set(REPORT_ROWS.map((row) => String(row[id])))).map((value) => [value, value]))
}

function formatterFromLabels(labels: Readonly<Record<string, string>>): FieldFormatter {
  return { labels, format: (value) => labels[String(value)] ?? 'غير معروف' }
}

const fieldFormatters: Partial<Record<keyof ReportRow, FieldFormatter>> = {
  nationality: formatterFromLabels(labelsFromRows('nationality')),
  gender: formatterFromLabels({ ذكر: 'ذكر', أنثى: 'أنثى' }),
  employeeStatus: formatterFromLabels({ نشط: 'نشط', 'تحت التجربة': 'تحت التجربة', موقوف: 'موقوف', مؤرشف: 'مؤرشف' }),
  site: formatterFromLabels(labelsFromRows('site')),
  client: formatterFromLabels(labelsFromRows('client')),
  department: formatterFromLabels(labelsFromRows('department')),
  jobTitle: formatterFromLabels(labelsFromRows('jobTitle')),
  grade: formatterFromLabels(labelsFromRows('grade')),
  attendanceType: formatterFromLabels(labelsFromRows('attendanceType')),
  payslipStatus: formatterFromLabels({ مسوّدة: 'مسوّدة', محتسَبة: 'محتسَبة', معتمدة: 'معتمدة', مصروفة: 'مصروفة', محجوبة: 'محجوبة' }),
  patternCode: formatterFromLabels({
    ...Object.fromEntries(PATTERNS.map((pattern) => [pattern.code, pattern.name])),
    '—': '—',
  }),
}

const enumOptions = (id: string) => Object.keys(fieldFormatters[id as keyof ReportRow]?.labels ?? {}).sort()

// ── Layer-1 filter idiom — field · operator · value, AND/OR groups (§4.1) ──

type Operator = 'eq' | 'neq' | 'contains' | 'gt' | 'gte' | 'lt' | 'lte' | 'true' | 'false'
type Condition = { id: string; fieldId: string; op: Operator; value: string }
type Group = { id: string; logic: 'AND' | 'OR'; conditions: Condition[] }
type FilterTree = { rootLogic: 'AND' | 'OR'; groups: Group[] }

const OPERATORS: Record<FType, { value: Operator; label: string }[]> = {
  text: [{ value: 'eq', label: 'يساوي' }, { value: 'neq', label: 'لا يساوي' }, { value: 'contains', label: 'يحتوي' }],
  enum: [{ value: 'eq', label: 'يساوي' }, { value: 'neq', label: 'لا يساوي' }],
  num: [{ value: 'eq', label: '=' }, { value: 'neq', label: '≠' }, { value: 'gt', label: '>' }, { value: 'gte', label: '≥' }, { value: 'lt', label: '<' }, { value: 'lte', label: '≤' }],
  bool: [{ value: 'true', label: 'نعم' }, { value: 'false', label: 'لا' }],
  date: [{ value: 'eq', label: 'يساوي' }, { value: 'gt', label: 'بعد' }, { value: 'lt', label: 'قبل' }],
}

function matchCondition(row: ReportRow, c: Condition): boolean {
  const f = fieldById(c.fieldId)
  const raw = row[f.id]
  if (f.type === 'bool') {
    const b = Boolean(raw)
    if (c.op === 'true') return b
    if (c.op === 'false') return !b
    return true
  }
  if (f.type === 'num') {
    const n = Number(raw); const v = Number(c.value)
    if (c.value === '' || Number.isNaN(v)) return true
    if (c.op === 'eq') return n === v
    if (c.op === 'neq') return n !== v
    if (c.op === 'gt') return n > v
    if (c.op === 'gte') return n >= v
    if (c.op === 'lt') return n < v
    if (c.op === 'lte') return n <= v
    return true
  }
  if (f.type === 'date') {
    const d = String(raw)
    if (!c.value) return true
    if (c.op === 'eq') return d === c.value
    if (c.op === 'gt') return d > c.value
    if (c.op === 'lt') return d < c.value
    return true
  }
  const s = String(raw)
  if (!c.value) return true
  if (c.op === 'eq') return s === c.value
  if (c.op === 'neq') return s !== c.value
  if (c.op === 'contains') return s.includes(c.value)
  return true
}

const matchGroup = (row: ReportRow, g: Group): boolean =>
  !g.conditions.length ? true : g.logic === 'AND' ? g.conditions.every((c) => matchCondition(row, c)) : g.conditions.some((c) => matchCondition(row, c))

const matchTree = (row: ReportRow, t: FilterTree): boolean =>
  !t.groups.length ? true : t.rootLogic === 'AND' ? t.groups.every((g) => matchGroup(row, g)) : t.groups.some((g) => matchGroup(row, g))

// ── Saved templates (screen-local demo state) ───────────────────────────────

type SavedTemplate = { id: string; name: string; subject: string; owner: string; savedAt: string; columns: string[]; groupBy: string[]; totals: string[]; filterSummary: string }

const SEED_TEMPLATES: SavedTemplate[] = [
  { id: 'TPL-001', name: 'تحليل ربحية العقد', subject: 'الفوترة', owner: 'فادي النسور', savedAt: '2026-07-14', columns: ['site', 'client', 'revenue', 'cost', 'margin'], groupBy: ['client'], totals: ['revenue', 'cost', 'margin'], filterSummary: 'بلا مرشّحات' },
  { id: 'TPL-002', name: 'استقطاعات الضمان الاجتماعي', subject: 'الرواتب', owner: 'أحمد الرياحي', savedAt: '2026-07-02', columns: ['jobNo', 'name', 'site', 'insuranceWage', 'ssEmployee', 'ssEmployer'], groupBy: ['site'], totals: ['ssEmployee', 'ssEmployer'], filterSummary: 'مشترك ضمان اجتماعي = نعم' },
  { id: 'TPL-003', name: 'ساعات الدوام حسب الموقع', subject: 'الدوام', owner: 'ريم الشوابكة', savedAt: '2026-06-20', columns: ['site', 'department', 'basicHours', 'otHours', 'restHours'], groupBy: ['site', 'department'], totals: ['basicHours', 'otHours'], filterSummary: 'بلا مرشّحات' },
  { id: 'TPL-004', name: 'الموظفون الموقوفون للصرف', subject: 'الرواتب', owner: 'أحمد الرياحي', savedAt: '2026-08-05', columns: ['jobNo', 'name', 'site', 'net', 'advanceBalance'], groupBy: [], totals: ['net'], filterSummary: 'موقوف للصرف = نعم' },
]

const DEFAULT_COLUMNS = ['jobNo', 'name', 'site', 'department', 'net']

/** Field-specific formatters keep report enum options and rendered cells on the same labels. */
function renderCell(row: ReportRow, f: SemanticField) {
  const raw = row[f.id]
  if (f.type === 'num') return <Num value={Number(raw)} kind={f.numKind ?? 'num'} />
  if (f.type === 'bool') return <Badge tone={raw ? 'emerald' : 'slate'}>{raw ? 'نعم' : 'لا'}</Badge>
  if (f.type === 'date') return fmtDate(String(raw))
  if (f.type === 'enum') return fieldFormatters[f.id]?.format(raw) ?? 'غير معروف'
  return String(raw)
}

function renderValueInput(f: SemanticField, value: string, onChange: (v: string) => void) {
  if (f.type === 'bool') return null
  if (f.type === 'enum') {
    const formatter = fieldFormatters[f.id]
    return (
      <select value={value} onChange={(e) => onChange(e.target.value)} className="text-[10px] bg-slate-50 border border-slate-200 rounded px-1 py-0.5 min-w-[90px]">
        <option value="">اختر…</option>
        {enumOptions(f.id).map((o) => <option key={o} value={o}>{formatter?.labels[o] ?? 'غير معروف'}</option>)}
      </select>
    )
  }
  if (f.type === 'num') return <Input numeric value={value} onChange={(e) => onChange(e.target.value)} className="!p-1 text-[10px] w-20" />
  if (f.type === 'date') return <input type="date" value={value} onChange={(e) => onChange(e.target.value)} className="text-[10px] border border-slate-200 rounded px-1 py-0.5" />
  return <Input value={value} onChange={(e) => onChange(e.target.value)} className="!p-1 text-[10px] w-28" placeholder="القيمة…" />
}

// ── Component ────────────────────────────────────────────────────────────

export default function Screen({ screen }: { screen: ScreenDef }) {
  const idSeq = useRef(0)
  const makeId = (p: string) => `${p}-${idSeq.current++}`

  const [leftTab, setLeftTab] = useState<'fields' | 'filters' | 'group' | 'totals'>('fields')
  const [columns, setColumns] = useState<string[]>(DEFAULT_COLUMNS)
  const [filterTree, setFilterTree] = useState<FilterTree>({ rootLogic: 'AND', groups: [] })
  const [groupBy, setGroupBy] = useState<string[]>([])
  const [totals, setTotals] = useState<string[]>(['net'])
  const [templates, setTemplates] = useState<SavedTemplate[]>(SEED_TEMPLATES)
  const [saveOpen, setSaveOpen] = useState(false)
  const [templateName, setTemplateName] = useState('')
  const { message: flash, flash: notify } = useFlash()

  const matched = REPORT_ROWS.filter((r) => matchTree(r, filterTree))
  const activeConditionCount = filterTree.groups.reduce((a, g) => a + g.conditions.length, 0)

  const toggleColumn = (id: string) => setColumns((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  const moveColumn = (id: string, dir: -1 | 1) => setColumns((prev) => {
    const i = prev.indexOf(id); const j = i + dir
    if (j < 0 || j >= prev.length) return prev
    const copy = [...prev];[copy[i], copy[j]] = [copy[j], copy[i]]
    return copy
  })

  const addGroup = () => setFilterTree((t) => ({ ...t, groups: [...t.groups, { id: makeId('grp'), logic: 'AND', conditions: [] }] }))
  const removeGroup = (gid: string) => setFilterTree((t) => ({ ...t, groups: t.groups.filter((g) => g.id !== gid) }))
  const setGroupLogic = (gid: string, logic: 'AND' | 'OR') => setFilterTree((t) => ({ ...t, groups: t.groups.map((g) => (g.id === gid ? { ...g, logic } : g)) }))
  const addCondition = (gid: string) => setFilterTree((t) => ({
    ...t, groups: t.groups.map((g) => g.id === gid ? { ...g, conditions: [...g.conditions, { id: makeId('cnd'), fieldId: 'site', op: 'eq' as Operator, value: '' }] } : g),
  }))
  const removeCondition = (gid: string, cid: string) => setFilterTree((t) => ({ ...t, groups: t.groups.map((g) => g.id === gid ? { ...g, conditions: g.conditions.filter((c) => c.id !== cid) } : g) }))
  const updateCondition = (gid: string, cid: string, patch: Partial<Condition>) => setFilterTree((t) => ({
    ...t, groups: t.groups.map((g) => g.id === gid ? { ...g, conditions: g.conditions.map((c) => (c.id === cid ? { ...c, ...patch } : c)) } : g),
  }))

  const moveGroupField = (id: string, dir: -1 | 1) => setGroupBy((prev) => {
    const i = prev.indexOf(id); const j = i + dir
    if (j < 0 || j >= prev.length) return prev
    const copy = [...prev];[copy[i], copy[j]] = [copy[j], copy[i]]
    return copy
  })

  const toggleTotal = (id: string) => setTotals((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))

  const resetAll = () => {
    setColumns(DEFAULT_COLUMNS); setFilterTree({ rootLogic: 'AND', groups: [] }); setGroupBy([]); setTotals(['net'])
    notify('تمت إعادة ضبط التصميم')
  }

  const saveTemplate = () => {
    if (!templateName.trim()) return
    const subjects = Array.from(new Set(columns.map((id) => fieldById(id).subject)))
    const t: SavedTemplate = {
      id: `TPL-${String(100 + templates.length)}`, name: templateName.trim(), subject: subjects[0] ?? 'عام',
      owner: 'أحمد الرياحي (أنت)', savedAt: '2026-08-26', columns: [...columns], groupBy: [...groupBy], totals: [...totals],
      filterSummary: activeConditionCount ? `${activeConditionCount} شرط عبر ${filterTree.groups.length} مجموعة` : 'بلا مرشّحات',
    }
    setTemplates((prev) => [t, ...prev])
    setSaveOpen(false); setTemplateName('')
    notify(`تم حفظ القالب «${t.name}» — متاح الآن في مشغّل التقارير (RP-2)`)
  }

  const loadTemplate = (t: SavedTemplate) => {
    setColumns(t.columns); setGroupBy(t.groupBy); setTotals(t.totals); setFilterTree({ rootLogic: 'AND', groups: [] })
    notify(`تم تحميل القالب «${t.name}» — أعد ضبط المرشّحات إن لزم`)
  }

  const previewCols: Col<ReportRow>[] = columns.map((id) => {
    const f = fieldById(id)
    return {
      key: id, header: f.label, numeric: f.type === 'num', align: f.type === 'bool' ? 'center' : undefined,
      render: (row) => (f.type === 'date' ? fmtDate(row[f.id] as string) : renderCell(row, f)),
      total: totals.includes(id) ? (rows: ReportRow[]) => <Num value={rows.reduce((a, r) => a + Number(r[f.id]), 0)} kind={f.numKind ?? 'num'} tone="total" /> : undefined,
    }
  })

  const groupedPreview = (() => {
    if (!groupBy.length) return null
    const map = new Map<string, ReportRow[]>()
    for (const r of matched) {
      const key = groupBy.map((id) => String(r[id as keyof ReportRow])).join('  ⟩  ')
      if (!map.has(key)) map.set(key, [])
      map.get(key)!.push(r)
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]))
  })()

  const measures = FIELDS.filter((f) => f.measure)
  const groupable = FIELDS.filter((f) => f.type === 'enum' || f.type === 'bool')
  const availableGroupFields = groupable.filter((f) => !groupBy.includes(f.id))

  return (
    <Page
      screen={screen}
      icon={<PenTool className="w-4 h-4" />}
      actions={
        <>
          <Button variant="secondary" icon={<RotateCcw className="w-3.5 h-3.5" />} onClick={resetAll}>إعادة ضبط</Button>
          <Button variant="primary" icon={<Save className="w-3.5 h-3.5" />} onClick={() => setSaveOpen(true)}>حفظ كقالب</Button>
        </>
      }
      toolbar={
        <>
          <Control label="القاعدة الدلالية"><span className="text-xs font-bold text-slate-700">قسائم آب 2026 المدمجة مع بنود الفوترة</span></Control>
          <Control label="عدد السجلات"><Num value={REPORT_ROWS.length} kind="int" bold /></Control>
          {flash && <Badge tone="emerald" className="mr-auto">{flash}</Badge>}
        </>
      }
    >
      <div className="flex-1 flex gap-3 min-h-0">
        {/* Left: the four panes */}
        <div className="w-[380px] shrink-0 flex flex-col gap-3 min-h-0">
          <Card title="بناء التقرير" icon={<Layers className="w-3.5 h-3.5" />} refId="§5.9 · FR-BIL-7" bodyClass="p-0 flex-1 min-h-0 flex flex-col" className="min-h-0 flex-1 flex flex-col">
            <Tabs
              tabs={[
                { id: 'fields', label: 'الحقول الدلالية', icon: <ListTree className="w-3.5 h-3.5" /> },
                { id: 'filters', label: 'المرشّحات', icon: <FilterIcon className="w-3.5 h-3.5" />, badge: activeConditionCount > 0 ? <Badge tone="blue">{activeConditionCount}</Badge> : undefined },
                { id: 'group', label: 'التجميع', icon: <Layers className="w-3.5 h-3.5" /> },
                { id: 'totals', label: 'الإجماليات', icon: <Sigma className="w-3.5 h-3.5" /> },
              ]}
              active={leftTab}
              onChange={(id) => setLeftTab(id as typeof leftTab)}
            />
            <div className="flex-1 min-h-0 overflow-y-auto p-2.5">

              {leftTab === 'fields' && (
                <div className="space-y-2.5">
                  <div className="text-[10px] text-slate-500 leading-relaxed">اضغط حقلاً لإضافته عموداً في المعاينة. رتّب الأعمدة المختارة بالأسهم.</div>
                  {columns.length > 0 && (
                    <div className="flex flex-col gap-1 p-1.5 bg-blue-50 border border-blue-200 rounded">
                      {columns.map((id, i) => {
                        const f = fieldById(id)
                        return (
                          <div key={id} className="flex items-center gap-1 bg-white border border-blue-300 rounded px-1.5 py-1 text-[10px] font-semibold text-blue-700">
                            <IconButton icon={<ChevronUp className="w-3 h-3" />} onClick={() => moveColumn(id, -1)} disabled={i === 0} className="!w-5 !h-5" />
                            <IconButton icon={<ChevronDown className="w-3 h-3" />} onClick={() => moveColumn(id, 1)} disabled={i === columns.length - 1} className="!w-5 !h-5" />
                            <span className="flex-1">{f.label}</span>
                            {f.measure && <span className="text-[8px] text-blue-400">قياس</span>}
                            <button onClick={() => toggleColumn(id)} className="text-blue-300 hover:text-red-600"><X className="w-3 h-3" /></button>
                          </div>
                        )
                      })}
                    </div>
                  )}
                  {SUBJECTS.map((subject) => (
                    <div key={subject}>
                      <div className="text-[10px] font-bold text-slate-500 px-1.5 py-1 bg-slate-50 rounded flex items-center gap-1"><ListTree className="w-3 h-3" />{subject}</div>
                      <div className="grid grid-cols-1 gap-0.5 mt-1">
                        {FIELDS.filter((f) => f.subject === subject).map((f) => {
                          const active = columns.includes(f.id)
                          return (
                            <button
                              key={f.id} onClick={() => toggleColumn(f.id)}
                              className={cn('text-right text-[11px] px-2 py-1 rounded border flex items-center justify-between transition',
                                active ? 'bg-blue-600 text-white border-blue-600 font-bold' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50')}
                            >
                              <span>{f.label}</span>
                              {f.measure && <span className={cn('text-[8px]', active ? 'text-blue-100' : 'text-slate-400')}>قياس</span>}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {leftTab === 'filters' && (
                <div className="space-y-2">
                  <div className="text-[10px] text-slate-500 leading-relaxed">حقل · مؤثّر · قيمة، بمجموعات و/أو — نفس لغة بنّاء الاستهداف في محرّر القواعد (§4.1).</div>
                  {filterTree.groups.length > 1 && (
                    <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded px-2 py-1">
                      <span className="text-[10px] text-slate-500">اجمع المجموعات بـ</span>
                      <Segmented value={filterTree.rootLogic} onChange={(v) => setFilterTree((t) => ({ ...t, rootLogic: v }))} options={[{ value: 'AND', label: 'و — الكل' }, { value: 'OR', label: 'أو — أي' }]} />
                    </div>
                  )}
                  {filterTree.groups.map((g, gi) => (
                    <div key={g.id} className="border border-slate-200 rounded p-2 space-y-1.5 bg-slate-50/60">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-bold text-slate-500">مجموعة {gi + 1}</span>
                        <div className="flex items-center gap-1">
                          <Segmented value={g.logic} onChange={(v) => setGroupLogic(g.id, v)} options={[{ value: 'AND', label: 'و' }, { value: 'OR', label: 'أو' }]} />
                          <IconButton icon={<Trash2 className="w-3 h-3" />} onClick={() => removeGroup(g.id)} />
                        </div>
                      </div>
                      {g.conditions.map((c) => {
                        const f = fieldById(c.fieldId)
                        return (
                          <div key={c.id} className="flex items-center gap-1 flex-wrap bg-white border border-slate-200 rounded p-1">
                            <select
                              value={c.fieldId}
                              onChange={(e) => { const nf = fieldById(e.target.value); updateCondition(g.id, c.id, { fieldId: e.target.value, op: OPERATORS[nf.type][0].value, value: '' }) }}
                              className="text-[10px] border-0 bg-transparent font-semibold text-slate-700 max-w-[110px]"
                            >
                              {SUBJECTS.map((s) => (
                                <optgroup key={s} label={s}>
                                  {FIELDS.filter((ff) => ff.subject === s).map((ff) => <option key={ff.id} value={ff.id}>{ff.label}</option>)}
                                </optgroup>
                              ))}
                            </select>
                            <select value={c.op} onChange={(e) => updateCondition(g.id, c.id, { op: e.target.value as Operator })} className="text-[10px] border border-slate-200 bg-slate-50 rounded px-1 py-0.5">
                              {OPERATORS[f.type].map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                            </select>
                            {renderValueInput(f, c.value, (v) => updateCondition(g.id, c.id, { value: v }))}
                            <button onClick={() => removeCondition(g.id, c.id)} className="mr-auto text-slate-400 hover:text-red-600"><X className="w-3 h-3" /></button>
                          </div>
                        )
                      })}
                      <Button variant="ghost" className="!text-[10px] !px-2 !py-1" icon={<Plus className="w-3 h-3" />} onClick={() => addCondition(g.id)}>إضافة شرط</Button>
                    </div>
                  ))}
                  <Button variant="secondary" className="w-full !text-[11px]" icon={<Plus className="w-3.5 h-3.5" />} onClick={addGroup}>إضافة مجموعة شروط</Button>
                  {filterTree.groups.length === 0 && <div className="text-[11px] text-slate-400 text-center py-3">لا مرشّحات — يعرض التقرير كل الصفوف</div>}
                </div>
              )}

              {leftTab === 'group' && (
                <div className="space-y-2">
                  <div className="text-[10px] text-slate-500 leading-relaxed">التجميع يبني عنواناً فرعياً لكل تركيبة قيم، بترتيب الحقول أدناه، مع إجمالي فرعي لكل مجموعة.</div>
                  {groupBy.map((id, i) => {
                    const f = fieldById(id)
                    return (
                      <div key={id} className="flex items-center gap-1.5 bg-purple-50 border border-purple-200 rounded px-2 py-1">
                        <Badge tone="purple">{i + 1}</Badge>
                        <span className="text-[11px] font-semibold text-purple-800 flex-1">{f.label}</span>
                        <IconButton icon={<ChevronUp className="w-3 h-3" />} onClick={() => moveGroupField(id, -1)} disabled={i === 0} className="!w-5 !h-5" />
                        <IconButton icon={<ChevronDown className="w-3 h-3" />} onClick={() => moveGroupField(id, 1)} disabled={i === groupBy.length - 1} className="!w-5 !h-5" />
                        <IconButton icon={<X className="w-3 h-3" />} onClick={() => setGroupBy((prev) => prev.filter((x) => x !== id))} className="!w-5 !h-5" />
                      </div>
                    )
                  })}
                  {availableGroupFields.length > 0 && (
                    <select onChange={(e) => { if (e.target.value) { setGroupBy((prev) => [...prev, e.target.value]); e.target.value = '' } }} defaultValue="" className="fld !text-[11px]">
                      <option value="" disabled>+ إضافة حقل تجميع…</option>
                      {availableGroupFields.map((f) => <option key={f.id} value={f.id}>{f.label} — {f.subject}</option>)}
                    </select>
                  )}
                  {groupBy.length === 0 && <div className="text-[11px] text-slate-400 text-center py-3">بلا تجميع — صف واحد لكل سجل</div>}
                </div>
              )}

              {leftTab === 'totals' && (
                <div className="space-y-2">
                  <div className="flex items-center gap-1.5">
                    <RefTag>PRD-INV-9</RefTag>
                    <span className="text-[10px] text-slate-500">كل إجمالي يعلن عدد الصفوف التي حُسب عليها</span>
                  </div>
                  {activeConditionCount > 0 && (
                    <Callout tone="amber" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تنبيه — إجمالي على نطاق مُرشَّح">
                      يوجد <b className="num">{activeConditionCount}</b> شرط فعّال — الإجماليات أدناه على <b className="num">{matched.length}</b> من أصل <b className="num">{REPORT_ROWS.length}</b> صفاً فقط. تحقّق من العدد قبل اعتماد أي رقم — هذا الخطأ بعينه أخفى <b className="num">42,368</b> د.أ في ملف واحد (§7-6).
                    </Callout>
                  )}
                  <div className="space-y-1">
                    {measures.map((f) => {
                      const checked = totals.includes(f.id)
                      const sum = matched.reduce((a, r) => a + Number(r[f.id]), 0)
                      return (
                        <label key={f.id} className={cn('flex items-center justify-between gap-2 px-2 py-1.5 rounded border text-[11px] cursor-pointer', checked ? 'bg-blue-50 border-blue-200' : 'bg-white border-slate-200')}>
                          <Checkbox checked={checked} onChange={() => toggleTotal(f.id)} label={f.label} />
                          {checked && <Num value={sum} kind={f.numKind ?? 'num'} tone="total" bold />}
                        </label>
                      )
                    })}
                  </div>
                  <RowCount n={matched.length} label="صف — الأساس المشترك لكل إجمالي أعلاه" />
                </div>
              )}
            </div>
          </Card>

          <Card title="القوالب المحفوظة" icon={<FileStack className="w-3.5 h-3.5" />} bodyClass="p-0" footer={<RowCount n={templates.length} label="قالب" />}>
            <div className="max-h-44 overflow-y-auto divide-y divide-slate-100">
              {templates.map((t) => (
                <div key={t.id} className="flex items-center justify-between gap-2 px-2.5 py-1.5 hover:bg-slate-50">
                  <div className="min-w-0">
                    <div className="text-[11px] font-bold text-slate-700 truncate">{t.name}</div>
                    <div className="text-[10px] text-slate-400 truncate">{t.subject} · {t.owner} · {fmtDate(t.savedAt)}</div>
                  </div>
                  <Button variant="ghost" className="!text-[10px] shrink-0" onClick={() => loadTemplate(t)}>تحميل</Button>
                </div>
              ))}
            </div>
          </Card>
        </div>

        {/* Right: live preview */}
        <div className="flex-1 min-w-0 flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2 shrink-0">
            <span className="text-[11px] font-bold text-slate-600 flex items-center gap-1.5">
              <FilterIcon className="w-3.5 h-3.5 text-blue-600" />
              يطابق <Num value={matched.length} kind="int" bold className="text-blue-700 !text-sm" /> صفاً من أصل <Num value={REPORT_ROWS.length} kind="int" />
            </span>
            <div className="flex items-center gap-1.5">
              {/* PRD-INV-9 — the warning belongs where the totals are actually read,
                  not only on the «الإجماليات» tab the author may never revisit. */}
              {activeConditionCount > 0 && totals.length > 0 && (
                <Badge tone="amber" dot>
                  <AlertTriangle className="w-3 h-3" />
                  إجماليات على نطاق مُرشَّح — <span className="num">{matched.length}</span>/<span className="num">{REPORT_ROWS.length}</span> صف
                </Badge>
              )}
              {groupBy.length > 0 && <Badge tone="purple">مجمّع حسب <span className="num">{groupBy.length}</span> حقل</Badge>}
              {totals.length > 0 && <Badge tone="blue"><span className="num">{totals.length}</span> إجمالي مفعّل</Badge>}
            </div>
          </div>

          <Card title="معاينة حيّة" icon={<Layers className="w-3.5 h-3.5" />} className="flex-1 min-h-0 flex flex-col" bodyClass="p-0 flex-1 min-h-0 overflow-hidden">
            <div className="h-full overflow-y-auto">
              {matched.length === 0 && (
                <div className="flex flex-col items-center justify-center h-full text-slate-400 gap-1.5 py-10">
                  <FilterIcon className="w-6 h-6" />
                  <span className="text-xs font-bold text-slate-500">لا صفوف مطابقة</span>
                  <span className="text-[11px]">راجع شروط التصفية في اللوحة اليسرى</span>
                </div>
              )}
              {matched.length > 0 && !groupBy.length && (
                <DataTable cols={previewCols} rows={matched} rowKey={(r) => r.jobNo} footer countLabel="صف مطابق" />
              )}
              {matched.length > 0 && groupBy.length > 0 && groupedPreview && (
                <>
                  {groupedPreview.map(([key, rows]) => (
                    <div key={key} className="border-b border-slate-200">
                      <div className="bg-slate-100 px-2.5 py-1.5 text-[10px] font-bold text-slate-600 flex items-center justify-between sticky top-0 z-10 border-y border-slate-200">
                        <span>{key}</span>
                        <RowCount n={rows.length} label="صف" />
                      </div>
                      <DataTable cols={previewCols} rows={rows} rowKey={(r) => r.jobNo} footer countLabel="صف" stickyHead={false} />
                    </div>
                  ))}
                  <div className="bg-blue-50 border-t-2 border-blue-300 px-2.5 py-2 flex items-center justify-between text-[11px] font-bold text-blue-800">
                    <span>الإجمالي الكلي — <span className="num">{groupedPreview.length}</span> مجموعة</span>
                    <RowCount n={matched.length} label="صف عبر كل المجموعات" />
                  </div>
                </>
              )}
            </div>
          </Card>
        </div>
      </div>

      <Modal
        open={saveOpen} onClose={() => setSaveOpen(false)} title="حفظ التقرير كقالب" icon={<Save className="w-4 h-4" />} refId="§5.9(2)"
        footer={<><Button variant="secondary" onClick={() => setSaveOpen(false)}>إلغاء</Button><Button variant="primary" icon={<Save className="w-3.5 h-3.5" />} onClick={saveTemplate} disabled={!templateName.trim()}>حفظ</Button></>}
      >
        <Field label="اسم القالب" required hint="سيظهر هذا القالب في كتالوج مشغّل التقارير (RP-2) بمجرد الحفظ">
          <Input value={templateName} onChange={(e) => setTemplateName(e.target.value)} placeholder="مثال: ربحية العقد حسب العميل" />
        </Field>
        <div className="grid grid-cols-3 gap-2 text-[11px]">
          <div className="bg-slate-50 border border-slate-200 rounded p-2"><div className="text-[10px] text-slate-500">أعمدة</div><div className="font-bold num">{columns.length}</div></div>
          <div className="bg-slate-50 border border-slate-200 rounded p-2"><div className="text-[10px] text-slate-500">تجميع</div><div className="font-bold num">{groupBy.length}</div></div>
          <div className="bg-slate-50 border border-slate-200 rounded p-2"><div className="text-[10px] text-slate-500">إجماليات</div><div className="font-bold num">{totals.length}</div></div>
        </div>
        <div className="text-[10px] text-slate-500">
          المرشّح: {activeConditionCount ? <>عبر <span className="num">{filterTree.groups.length}</span> مجموعة (<span className="num">{activeConditionCount}</span> شرط)</> : 'بلا مرشّحات'} — يطابق <span className="num">{matched.length}</span> صفاً حالياً
        </div>
      </Modal>
    </Page>
  )
}
