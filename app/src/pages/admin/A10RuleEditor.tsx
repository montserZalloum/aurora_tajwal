import { useMemo, useRef, useState } from 'react'
import {
  SlidersHorizontal, Plus, Trash2, ListTree, Target, ArrowUpDown, Calculator,
  FlaskConical, Users, Save, AlertTriangle,
} from 'lucide-react'
import { Page, Control } from '../../ui/Page'
import { Card, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Badge, RefTag } from '../../ui/Badge'
import { Num, Code } from '../../ui/Num'
import { Button, IconButton } from '../../ui/Button'
import { Field, Input, Select } from '../../ui/Field'
import { WhyThisNumber, ScopeChain, type TraceStep } from '../../ui/Trace'
import { cn } from '../../lib/utils'
import {
  SITES, JOB_TITLES, TAGS, CLIENTS, NATIONALITIES, GRADES, CURRENT_PERIOD,
  EMPLOYEES, siteById, clientById, employeeByJobNo, type Employee,
} from '../../data'
import type { ScreenDef } from '../../nav/screens'

/* ── page-local fake data & domain model — A-10 لا يلمس src/data ─────────── */

type FieldKey =
  | 'site' | 'department' | 'attendanceType' | 'jobTitle' | 'grade'
  | 'nationality' | 'client' | 'tag' | 'hireDate' | 'ssEnrolled'

const FIELD_DEFS: { key: FieldKey; label: string; kind: 'cat' | 'date' | 'bool' }[] = [
  { key: 'site',           label: 'الموقع',                     kind: 'cat' },
  { key: 'department',     label: 'القسم',                      kind: 'cat' },
  { key: 'attendanceType', label: 'نوع الدوام',                 kind: 'cat' },
  { key: 'jobTitle',       label: 'المسمى الوظيفي',              kind: 'cat' },
  { key: 'grade',          label: 'الدرجة',                     kind: 'cat' },
  { key: 'nationality',    label: 'الجنسية',                    kind: 'cat' },
  { key: 'client',         label: 'العميل',                     kind: 'cat' },
  { key: 'tag',            label: 'التاغ',                      kind: 'cat' },
  { key: 'hireDate',       label: 'تاريخ التعيين',               kind: 'date' },
  { key: 'ssEnrolled',     label: 'حالة الاشتراك بالضمان',        kind: 'bool' },
]

const DEPARTMENTS = Array.from(new Set(SITES.flatMap((s) => s.departments)))
const ATT_TYPES = ['شهري', 'شفتات', 'يوميات', 'مقطوع']

type Operator = 'eq' | 'in' | 'notIn' | 'before' | 'after' | 'between'

function operatorsFor(kind: 'cat' | 'date' | 'bool'): { value: Operator; label: string }[] {
  if (kind === 'date') return [{ value: 'before', label: 'قبل' }, { value: 'after', label: 'بعد' }, { value: 'between', label: 'بين' }]
  if (kind === 'bool') return [{ value: 'eq', label: 'يساوي' }]
  return [{ value: 'eq', label: 'يساوي' }, { value: 'in', label: 'ضمن قائمة' }, { value: 'notIn', label: 'ليس ضمن' }]
}

function optionsFor(field: FieldKey): { value: string; label: string }[] {
  switch (field) {
    case 'site': return SITES.map((s) => ({ value: s.id, label: s.name }))
    case 'department': return DEPARTMENTS.map((d) => ({ value: d, label: d }))
    case 'attendanceType': return ATT_TYPES.map((a) => ({ value: a, label: a }))
    case 'jobTitle': return JOB_TITLES.map((j) => ({ value: j.code, label: j.name }))
    case 'grade': return GRADES.map((g) => ({ value: g, label: g }))
    case 'nationality': return NATIONALITIES.map((n) => ({ value: n, label: n }))
    case 'client': return CLIENTS.map((c) => ({ value: c.id, label: c.name }))
    case 'tag': return TAGS.map((t) => ({ value: t.name, label: t.name }))
    default: return []
  }
}

function defaultValuesFor(kind: 'cat' | 'date' | 'bool'): string[] {
  return kind === 'bool' ? ['true'] : []
}

type Condition = { id: string; kind: 'condition'; field: FieldKey; operator: Operator; values: string[] }
type Group = { id: string; kind: 'group'; logic: 'AND' | 'OR'; children: Node[] }
type Node = Condition | Group

const initialRoot: Group = {
  id: 'root', kind: 'group', logic: 'AND',
  children: [
    { id: 'c1', kind: 'condition', field: 'site', operator: 'in', values: ['JPMC'] },
    {
      id: 'g1', kind: 'group', logic: 'OR',
      children: [
        { id: 'c2', kind: 'condition', field: 'jobTitle', operator: 'in', values: ['JT-03', 'JT-04'] },
      ],
    },
  ],
}

function fieldValues(emp: Employee, field: FieldKey): string[] {
  switch (field) {
    case 'site': return [emp.siteId]
    case 'department': return [emp.department]
    case 'attendanceType': return [emp.attendanceType]
    case 'jobTitle': return [emp.jobCode]
    case 'grade': return [emp.grade]
    case 'nationality': return [emp.nationality]
    case 'client': return [siteById(emp.siteId).client]
    case 'tag': return emp.tags
    case 'hireDate': return [emp.hireDate]
    case 'ssEnrolled': return [String(emp.ssEnrolled)]
    default: return []
  }
}

function matchCondition(emp: Employee, c: Condition): boolean {
  const vals = fieldValues(emp, c.field)
  switch (c.operator) {
    case 'eq': return c.values[0] !== undefined && vals.includes(c.values[0])
    case 'in': return c.values.length > 0 && c.values.some((v) => vals.includes(v))
    case 'notIn': return c.values.length === 0 || !c.values.some((v) => vals.includes(v))
    case 'before': return !c.values[0] || (vals[0] ?? '') < c.values[0]
    case 'after': return !c.values[0] || (vals[0] ?? '') > c.values[0]
    case 'between': return !c.values[0] || !c.values[1] || ((vals[0] ?? '') >= c.values[0] && (vals[0] ?? '') <= c.values[1])
    default: return true
  }
}

function evalNode(emp: Employee, node: Node): boolean {
  if (node.kind === 'condition') return matchCondition(emp, node)
  if (node.children.length === 0) return true
  const results = node.children.map((c) => evalNode(emp, c))
  return node.logic === 'AND' ? results.every(Boolean) : results.some(Boolean)
}

function collectSiteIds(node: Node, acc: Set<string>) {
  if (node.kind === 'condition') {
    if (node.field === 'site') node.values.forEach((v) => acc.add(v))
    return
  }
  node.children.forEach((c) => collectSiteIds(c, acc))
}

function updateCondition(node: Node, id: string, patch: Partial<Condition>): Node {
  if (node.kind === 'condition') return node.id === id ? { ...node, ...patch } : node
  return { ...node, children: node.children.map((c) => updateCondition(c, id, patch)) }
}

function removeNode(node: Group, id: string): Group {
  return {
    ...node,
    children: node.children.filter((c) => c.id !== id).map((c) => (c.kind === 'group' ? removeNode(c, id) : c)),
  }
}

function addConditionTo(node: Group, groupId: string, cond: Condition): Group {
  if (node.id === groupId) return { ...node, children: [...node.children, cond] }
  return { ...node, children: node.children.map((c) => (c.kind === 'group' ? addConditionTo(c, groupId, cond) : c)) }
}

function setLogicOf(node: Group, id: string, logic: 'AND' | 'OR'): Group {
  if (node.id === id) return { ...node, logic }
  return { ...node, children: node.children.map((c) => (c.kind === 'group' ? setLogicOf(c, id, logic) : c)) }
}

function overlapsSites(a: string[], b: Set<string>): boolean {
  if (a.length === 0 || b.size === 0) return true
  return a.some((id) => b.has(id))
}

function yearsSince(iso: string): number {
  const y = Number(iso.slice(0, 4))
  return Math.max(0, CURRENT_PERIOD.year - y)
}

/* ── layer 2: fake sibling rules already in the draft set — for the ladder ── */

type ScopeLevel = 'نظام' | 'عميل' | 'موقع' | 'قسم' | 'شخص'
const SCOPE_LEVELS: ScopeLevel[] = ['نظام', 'عميل', 'موقع', 'قسم', 'شخص']
const SCOPE_RANK: Record<ScopeLevel, number> = { 'نظام': 0, 'عميل': 1, 'موقع': 2, 'قسم': 3, 'شخص': 4 }
const SCOPE_TONE: Record<ScopeLevel, 'slate' | 'purple' | 'blue' | 'cyan' | 'orange'> = {
  'نظام': 'slate', 'عميل': 'purple', 'موقع': 'blue', 'قسم': 'cyan', 'شخص': 'orange',
}

type OtherRule = { id: string; name: string; scope: ScopeLevel; priority: number; siteIds: string[] }

const OTHER_RULES: OtherRule[] = [
  { id: 'RUL-004', name: 'مضاعف الإضافي الافتراضي — كل المواقع', scope: 'نظام', priority: 0, siteIds: [] },
  { id: 'RUL-011', name: 'مضاعف إضافي — عقد الفوسفات (JPMC)', scope: 'عميل', priority: 10, siteIds: ['JPMC'] },
  { id: 'RUL-018', name: 'مضاعف إضافي ليلي — صيانة مركزية الفوسفات', scope: 'قسم', priority: 20, siteIds: ['JPMC'] },
  { id: 'RUL-022', name: 'استثناء مشرفي الموقع من المضاعف', scope: 'شخص', priority: 90, siteIds: ['JPMC'] },
  { id: 'RUL-030', name: 'مضاعف إضافي — موقع سمنترا', scope: 'موقع', priority: 15, siteIds: ['CEM'] },
]

/* ── layer 3: parameterised computation templates ─────────────────────────── */

type TemplateId = 'hourly_multiplier' | 'fixed_monthly' | 'progressive_tier' | 'pct_basic' | 'per_work_day' | 'capped_ceiling'

const TEMPLATES: { id: TemplateId; label: string; hint: string }[] = [
  { id: 'hourly_multiplier', label: 'أجر الساعة × مضاعف', hint: 'يُحتسب من أجر الساعة الشخصي مضروباً بمعامل ثابت وعدد الساعات — القالب المعتاد لمضاعفات الإضافي.' },
  { id: 'fixed_monthly', label: 'قيمة ثابتة شهرية', hint: 'مبلغ مقطوع يُضاف كل شهر لكل موظف مستهدف، بصرف النظر عن أيام العمل.' },
  { id: 'progressive_tier', label: 'شريحة تصاعدية', hint: 'جدول شرائح مرتب — قيمة الشريحة تتحدد حسب مكان الموظف على المدى (هنا: سنوات الخدمة).' },
  { id: 'pct_basic', label: 'نسبة من الأساسي', hint: 'نسبة مئوية من الأجر الأساسي الشهري للعقد، مع سقف اختياري.' },
  { id: 'per_work_day', label: 'قيمة لكل يوم عمل', hint: 'مبلغ يُضرب في عدد أيام العمل الفعلية بالفترة.' },
  { id: 'capped_ceiling', label: 'سقف بحد أقصى', hint: 'يُحتسب مبلغ أساسي ثم يُقصّ عند سقف معلن — يُستخدم لتحديد الإضافي المدفوع.' },
]

type Tier = { id: string; from: number; to: number | null; value: number }
type Params = {
  multiplier: number
  fixedAmount: number
  tiers: Tier[]
  pct: number
  pctCap: number
  perDay: number
  ceiling: number
  ceilingScope: 'شهري' | 'يومي'
}

const DEFAULT_PARAMS: Params = {
  multiplier: 1.25,
  fixedAmount: 35.000,
  tiers: [
    { id: 't1', from: 0, to: 2, value: 10.000 },
    { id: 't2', from: 3, to: 5, value: 20.000 },
    { id: 't3', from: 6, to: null, value: 35.000 },
  ],
  pct: 10,
  pctCap: 0,
  perDay: 2.500,
  ceiling: 60.000,
  ceilingScope: 'شهري',
}

const SAMPLE_OT_HOURS = 14
const SAMPLE_WORK_DAYS = 24

/* ── recursive condition-group editor ─────────────────────────────────────── */

function ConditionRow({ cond, onUpdate, onRemove }: {
  cond: Condition
  onUpdate: (id: string, patch: Partial<Condition>) => void
  onRemove: (id: string) => void
}) {
  const fieldDef = FIELD_DEFS.find((f) => f.key === cond.field) ?? FIELD_DEFS[0]
  const ops = operatorsFor(fieldDef.kind)
  const opts = optionsFor(cond.field)
  return (
    <div className="flex items-center gap-1.5 flex-wrap bg-white border border-slate-200 rounded px-2 py-1.5">
      <Select
        className="w-36"
        value={cond.field}
        onChange={(e) => {
          const nf = e.target.value as FieldKey
          const nd = FIELD_DEFS.find((f) => f.key === nf) ?? FIELD_DEFS[0]
          onUpdate(cond.id, { field: nf, operator: operatorsFor(nd.kind)[0].value, values: defaultValuesFor(nd.kind) })
        }}
      >
        {FIELD_DEFS.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
      </Select>
      <Select className="w-28" value={cond.operator} onChange={(e) => onUpdate(cond.id, { operator: e.target.value as Operator })}>
        {ops.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </Select>

      {fieldDef.kind === 'date' ? (
        cond.operator === 'between' ? (
          <span className="flex items-center gap-1.5">
            <Input type="date" numeric value={cond.values[0] ?? ''} onChange={(e) => onUpdate(cond.id, { values: [e.target.value, cond.values[1] ?? ''] })} />
            <span className="text-[10px] text-slate-400">إلى</span>
            <Input type="date" numeric value={cond.values[1] ?? ''} onChange={(e) => onUpdate(cond.id, { values: [cond.values[0] ?? '', e.target.value] })} />
          </span>
        ) : (
          <Input type="date" numeric value={cond.values[0] ?? ''} onChange={(e) => onUpdate(cond.id, { values: [e.target.value] })} />
        )
      ) : fieldDef.kind === 'bool' ? (
        <Select value={cond.values[0] ?? 'true'} onChange={(e) => onUpdate(cond.id, { values: [e.target.value] })}>
          <option value="true">مشترك</option>
          <option value="false">غير مشترك</option>
        </Select>
      ) : cond.operator === 'eq' ? (
        <Select className="w-44" value={cond.values[0] ?? ''} onChange={(e) => onUpdate(cond.id, { values: [e.target.value] })}>
          <option value="">— اختر —</option>
          {opts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </Select>
      ) : (
        <div className="flex flex-wrap gap-1 max-w-md">
          {opts.map((o) => {
            const checked = cond.values.includes(o.value)
            return (
              <button
                key={o.value}
                type="button"
                onClick={() => onUpdate(cond.id, { values: checked ? cond.values.filter((v) => v !== o.value) : [...cond.values, o.value] })}
                className={cn(
                  'text-[10px] rounded-full px-2 py-0.5 border transition',
                  checked ? 'bg-blue-600 text-white border-blue-600 font-bold' : 'bg-slate-50 text-slate-500 border-slate-300 hover:bg-slate-100',
                )}
              >
                {o.label}
              </button>
            )
          })}
        </div>
      )}
      <IconButton icon={<Trash2 className="w-3 h-3" />} onClick={() => onRemove(cond.id)} className="mr-auto" />
    </div>
  )
}

function GroupBox({ group, depth, onSetLogic, onAddCondition, onAddSubgroup, onRemove, onUpdateCondition }: {
  group: Group
  depth: number
  onSetLogic: (id: string, logic: 'AND' | 'OR') => void
  onAddCondition: (groupId: string) => void
  onAddSubgroup: () => void
  onRemove: (id: string) => void
  onUpdateCondition: (id: string, patch: Partial<Condition>) => void
}) {
  return (
    <div className={cn('border rounded p-2 space-y-1.5', depth === 0 ? 'border-blue-200 bg-blue-50/30' : 'border-slate-300 bg-slate-50')}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          {(['AND', 'OR'] as const).map((l) => (
            <button
              key={l}
              type="button"
              onClick={() => onSetLogic(group.id, l)}
              className={cn(
                'text-[10px] font-bold rounded px-2 py-1 border transition',
                group.logic === l ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-500 border-slate-300 hover:bg-slate-100',
              )}
            >
              {l === 'AND' ? 'و — AND' : 'أو — OR'}
            </button>
          ))}
          <span className="text-[10px] text-slate-400">تجمع الشروط أدناه</span>
        </div>
        {depth > 0 && <IconButton icon={<Trash2 className="w-3 h-3" />} onClick={() => onRemove(group.id)} />}
      </div>

      <div className="space-y-1.5 pr-3 border-r-2 border-slate-200">
        {group.children.length === 0 && <div className="text-[10px] text-slate-400 py-1">لا توجد شروط — أضف شرطاً</div>}
        {group.children.map((child) => (
          child.kind === 'condition'
            ? <ConditionRow key={child.id} cond={child} onUpdate={onUpdateCondition} onRemove={onRemove} />
            : (
              <GroupBox
                key={child.id} group={child} depth={depth + 1}
                onSetLogic={onSetLogic} onAddCondition={onAddCondition} onAddSubgroup={onAddSubgroup}
                onRemove={onRemove} onUpdateCondition={onUpdateCondition}
              />
            )
        ))}
      </div>

      <div className="flex items-center gap-2">
        <Button variant="ghost" icon={<Plus className="w-3 h-3" />} onClick={() => onAddCondition(group.id)}>إضافة شرط</Button>
        {depth === 0 && <Button variant="ghost" icon={<ListTree className="w-3 h-3" />} onClick={onAddSubgroup}>إضافة مجموعة فرعية (مستوى واحد)</Button>}
      </div>
    </div>
  )
}

/* ── screen ─────────────────────────────────────────────────────────────── */

export default function Screen({ screen }: { screen: ScreenDef }) {
  const idCounter = useRef(100)
  const nextId = (prefix: string) => `${prefix}-${idCounter.current++}`

  const [ruleName, setRuleName] = useState('مضاعف الإضافي الليلي — فنيو الصيانة (الفوسفات)')
  const [root, setRoot] = useState<Group>(initialRoot)
  const [priority, setPriority] = useState(20)
  const [scopeLevel, setScopeLevel] = useState<ScopeLevel>('قسم')
  const [template, setTemplate] = useState<TemplateId>('hourly_multiplier')
  const [params, setParams] = useState<Params>(DEFAULT_PARAMS)
  const [testJobNo, setTestJobNo] = useState(EMPLOYEES[0].jobNo)
  const [flash, setFlash] = useState<string | null>(null)

  function showFlash(msg: string) {
    setFlash(msg)
    window.setTimeout(() => setFlash(null), 2800)
  }

  /* layer 1 — targeting tree ops */
  function handleAddCondition(groupId: string) {
    setRoot((r) => addConditionTo(r, groupId, { id: nextId('c'), kind: 'condition', field: 'site', operator: 'in', values: [] }))
  }
  function handleAddSubgroup() {
    setRoot((r) => ({ ...r, children: [...r.children, { id: nextId('g'), kind: 'group', logic: 'AND', children: [] }] }))
  }
  function handleRemove(id: string) {
    setRoot((r) => removeNode(r, id))
  }
  function handleUpdateCondition(id: string, patch: Partial<Condition>) {
    setRoot((r) => updateCondition(r, id, patch) as Group)
  }
  function handleSetLogic(id: string, logic: 'AND' | 'OR') {
    setRoot((r) => setLogicOf(r, id, logic))
  }

  const matched = useMemo(() => EMPLOYEES.filter((e) => evalNode(e, root)), [root])
  const targetedSiteIds = useMemo(() => {
    const acc = new Set<string>()
    collectSiteIds(root, acc)
    return acc
  }, [root])

  /* layer 2 — priority ladder + conflict */
  const conflict = OTHER_RULES.some((r) => r.priority === priority && r.scope === scopeLevel && overlapsSites(r.siteIds, targetedSiteIds))
  const ladder = [
    ...OTHER_RULES.map((r) => ({ ...r, isCurrent: false, isTie: r.priority === priority && r.scope === scopeLevel && overlapsSites(r.siteIds, targetedSiteIds) })),
    { id: 'current', name: ruleName || 'القاعدة الحالية', scope: scopeLevel, priority, siteIds: [...targetedSiteIds], isCurrent: true, isTie: false },
  ].sort((a, b) => SCOPE_RANK[b.scope] - SCOPE_RANK[a.scope] || b.priority - a.priority)

  /* layer 3 — tier editor ops */
  function updateTier(id: string, patch: Partial<Tier>) {
    setParams((p) => ({ ...p, tiers: p.tiers.map((t) => (t.id === id ? { ...t, ...patch } : t)) }))
  }
  function addTier() {
    setParams((p) => ({ ...p, tiers: [...p.tiers, { id: nextId('t'), from: 0, to: null, value: 0 }] }))
  }
  function removeTier(id: string) {
    setParams((p) => ({ ...p, tiers: p.tiers.filter((t) => t.id !== id) }))
  }

  function computeForEmployee(emp: Employee): { amount: number; steps: TraceStep[] } {
    const steps: TraceStep[] = [
      { layer: 'استهداف', label: ruleName, detail: 'الموظف ضمن نطاق شروط الطبقة 1 لهذه القاعدة', ruleRef: '§4.1' },
      { layer: 'أولوية', label: `فازت بالأولوية ${priority} — نطاق ${scopeLevel}`, detail: conflict ? 'يوجد تعارض غير محلول على هذه الأولوية' : 'لا يوجد تعارض حالياً', ruleRef: '§4.2' },
    ]
    let amount = 0
    if (template === 'hourly_multiplier') {
      amount = +(emp.hourlyRate * params.multiplier * SAMPLE_OT_HOURS).toFixed(3)
      steps.push({ layer: 'مدخل', label: 'أجر الساعة الشخصي', value: emp.hourlyRate, unit: 'د/س', detail: `من عقد ${emp.jobNo}` })
      steps.push({ layer: 'قالب', label: 'المضاعف', value: params.multiplier, ruleRef: '§4.3 · hourly_multiplier' })
      steps.push({ layer: 'مدخل', label: 'ساعات العينة هذه الفترة', value: SAMPLE_OT_HOURS, unit: 'ساعة' })
    } else if (template === 'fixed_monthly') {
      amount = params.fixedAmount
      steps.push({ layer: 'قالب', label: 'قيمة ثابتة شهرية', value: params.fixedAmount, unit: 'د.أ', ruleRef: '§4.3 · fixed_monthly' })
    } else if (template === 'progressive_tier') {
      const years = yearsSince(emp.hireDate)
      const tier = params.tiers.find((t) => years >= t.from && (t.to === null || years <= t.to)) ?? params.tiers[params.tiers.length - 1]
      amount = tier ? tier.value : 0
      steps.push({ layer: 'مدخل', label: 'سنوات الخدمة', value: years, unit: 'سنة', detail: `منذ ${emp.hireDate}` })
      steps.push({ layer: 'قالب', label: `الشريحة المطابقة (${tier?.from ?? 0}–${tier?.to ?? '∞'})`, value: tier ? tier.value : 0, ruleRef: '§4.3 · progressive_tier' })
    } else if (template === 'pct_basic') {
      const base = +(emp.monthlyWage * (params.pct / 100)).toFixed(3)
      amount = params.pctCap > 0 ? Math.min(base, params.pctCap) : base
      steps.push({ layer: 'مدخل', label: 'الأجر الأساسي الشهري', value: emp.monthlyWage, unit: 'د.أ' })
      steps.push({ layer: 'قالب', label: `نسبة ${params.pct}%`, value: base, unit: 'د.أ', ruleRef: '§4.3 · pct_of_basic' })
      if (params.pctCap > 0) steps.push({ layer: 'تجاوز', label: 'سقف النسبة', value: params.pctCap, unit: 'د.أ' })
    } else if (template === 'per_work_day') {
      amount = +(params.perDay * SAMPLE_WORK_DAYS).toFixed(3)
      steps.push({ layer: 'مدخل', label: 'أيام العمل الفعلية (عينة)', value: SAMPLE_WORK_DAYS, unit: 'يوم' })
      steps.push({ layer: 'قالب', label: 'القيمة لكل يوم', value: params.perDay, unit: 'د.أ', ruleRef: '§4.3 · per_work_day' })
    } else {
      const base = +(emp.hourlyRate * 1.25 * SAMPLE_OT_HOURS).toFixed(3)
      amount = Math.min(base, params.ceiling)
      steps.push({ layer: 'مدخل', label: 'القيمة قبل السقف', value: base, unit: 'د.أ', detail: 'أجر الساعة × 1.25 × ساعات العينة' })
      steps.push({ layer: 'تجاوز', label: `السقف (${params.ceilingScope})`, value: params.ceiling, unit: 'د.أ', ruleRef: '§4.3 · capped_ceiling' })
    }
    steps.push({ layer: 'ناتج', label: 'الناتج النهائي بعد القالب', value: amount, unit: 'د.أ' })
    return { amount, steps }
  }

  function handleSave() {
    if (conflict) return
    showFlash(`تم حفظ «${ruleName}» ضمن نسخة مسودة جديدة من مجموعة القواعد — راجعها واعتمدها من A-9 قبل التفعيل`)
  }

  const previewEmployees = matched.slice(0, 3)
  const previewCols: Col<Employee>[] = [
    {
      key: 'name', header: 'الموظف',
      render: (e) => (
        <div className="min-w-0">
          <div className="font-bold text-slate-800 truncate">{e.name}</div>
          <div className="text-[10px] text-slate-400 num truncate">{e.jobNo}</div>
        </div>
      ),
    },
    { key: 'site', header: 'الموقع', render: (e) => siteById(e.siteId).name },
    { key: 'job', header: 'المسمى الوظيفي', render: (e) => e.jobTitle },
    {
      key: 'amount', header: 'القيمة المحتسبة', numeric: true,
      render: (e) => { const r = computeForEmployee(e); return <WhyThisNumber value={r.amount} kind="money" steps={r.steps} /> },
    },
  ]

  const testEmp = employeeByJobNo(testJobNo) ?? EMPLOYEES[0]
  const testMatched = evalNode(testEmp, root)
  const testResult = computeForEmployee(testEmp)
  const testSite = siteById(testEmp.siteId)
  const testClient = clientById(testSite.client)

  return (
    <Page
      screen={screen}
      icon={<SlidersHorizontal className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="اسم القاعدة">
            <input
              value={ruleName} onChange={(e) => setRuleName(e.target.value)}
              className="text-xs font-bold bg-transparent border-0 focus:ring-0 focus:outline-none w-72"
            />
          </Control>
          <span className="text-[10px] text-slate-400 flex items-center gap-1"><Code>RUL-041</Code> · مسودة جديدة</span>
          <span className="text-[10px] text-slate-400 mr-auto">
            مجموعة القواعد: <span className="font-bold text-slate-600">Draft #8</span> — النسخة النشطة حالياً: <span className="num">7</span>
          </span>
          {flash && <Callout tone="emerald" className="py-1 px-2"><span className="text-[11px] font-semibold">{flash}</span></Callout>}
        </>
      }
    >
      <div className="flex gap-3 flex-1 min-h-0 items-start">
        {/* main column */}
        <div className="flex-1 min-w-0 space-y-3">
          <Card title="الطبقة 1 — بنّاء الاستهداف" icon={<Target className="w-3.5 h-3.5" />} refId="§4.1">
            <Callout tone="blue" className="mb-2">
              يستهدف حالياً <Num value={matched.length} kind="int" bold className="mx-1" /> موظفاً من أصل <Num value={EMPLOYEES.length} kind="int" className="mx-1" />
            </Callout>
            <GroupBox
              group={root} depth={0}
              onSetLogic={handleSetLogic} onAddCondition={handleAddCondition}
              onAddSubgroup={handleAddSubgroup} onRemove={handleRemove} onUpdateCondition={handleUpdateCondition}
            />
          </Card>

          <Card title="الطبقة 3 — القالب والمعاملات" icon={<Calculator className="w-3.5 h-3.5" />} refId="§4.3">
            <Field label="قالب الاحتساب" className="max-w-sm mb-1">
              <Select value={template} onChange={(e) => setTemplate(e.target.value as TemplateId)}>
                {TEMPLATES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
              </Select>
            </Field>
            <p className="text-[11px] text-slate-500 mb-3">{TEMPLATES.find((t) => t.id === template)?.hint}</p>

            {template === 'hourly_multiplier' && (
              <Field label="المضاعف" hint="يُضرب في أجر الساعة الشخصي وعدد ساعات الفترة" className="max-w-xs">
                <Input type="number" step="0.01" numeric value={params.multiplier} onChange={(e) => setParams((p) => ({ ...p, multiplier: Number(e.target.value) }))} />
              </Field>
            )}
            {template === 'fixed_monthly' && (
              <Field label="القيمة الثابتة (شهرياً، د.أ)" className="max-w-xs">
                <Input type="number" step="0.001" numeric value={params.fixedAmount} onChange={(e) => setParams((p) => ({ ...p, fixedAmount: Number(e.target.value) }))} />
              </Field>
            )}
            {template === 'progressive_tier' && (
              <div className="space-y-1.5">
                <div className="lbl">جدول الشرائح — سنوات الخدمة ← القيمة (د.أ)</div>
                {params.tiers.map((t) => (
                  <div key={t.id} className="flex items-center gap-1.5">
                    <Input type="number" numeric className="w-16" value={t.from} onChange={(e) => updateTier(t.id, { from: Number(e.target.value) })} />
                    <span className="text-[10px] text-slate-400">إلى</span>
                    <Input type="number" numeric className="w-16" placeholder="∞" value={t.to ?? ''} onChange={(e) => updateTier(t.id, { to: e.target.value === '' ? null : Number(e.target.value) })} />
                    <span className="text-[10px] text-slate-400">القيمة</span>
                    <Input type="number" step="0.001" numeric className="w-24" value={t.value} onChange={(e) => updateTier(t.id, { value: Number(e.target.value) })} />
                    <IconButton icon={<Trash2 className="w-3 h-3" />} onClick={() => removeTier(t.id)} className="mr-auto" />
                  </div>
                ))}
                <Button variant="ghost" icon={<Plus className="w-3 h-3" />} onClick={addTier}>إضافة شريحة</Button>
              </div>
            )}
            {template === 'pct_basic' && (
              <div className="grid grid-cols-2 gap-3 max-w-md">
                <Field label="النسبة %"><Input type="number" numeric value={params.pct} onChange={(e) => setParams((p) => ({ ...p, pct: Number(e.target.value) }))} /></Field>
                <Field label="سقف اختياري (د.أ — صفر = بلا سقف)"><Input type="number" step="0.001" numeric value={params.pctCap} onChange={(e) => setParams((p) => ({ ...p, pctCap: Number(e.target.value) }))} /></Field>
              </div>
            )}
            {template === 'per_work_day' && (
              <Field label="القيمة لكل يوم عمل (د.أ)" className="max-w-xs">
                <Input type="number" step="0.001" numeric value={params.perDay} onChange={(e) => setParams((p) => ({ ...p, perDay: Number(e.target.value) }))} />
              </Field>
            )}
            {template === 'capped_ceiling' && (
              <div className="grid grid-cols-2 gap-3 max-w-md">
                <Field label="السقف الأقصى (د.أ)"><Input type="number" step="0.001" numeric value={params.ceiling} onChange={(e) => setParams((p) => ({ ...p, ceiling: Number(e.target.value) }))} /></Field>
                <Field label="دورية السقف">
                  <Select value={params.ceilingScope} onChange={(e) => setParams((p) => ({ ...p, ceilingScope: e.target.value as Params['ceilingScope'] }))}>
                    <option value="شهري">شهري</option>
                    <option value="يومي">يومي</option>
                  </Select>
                </Field>
              </div>
            )}
          </Card>

          <Card
            title="معاينة حية على عيّنة موظفين" icon={<FlaskConical className="w-3.5 h-3.5" />} refId="§4.5 · G1" bodyClass="p-0"
            footer={<RowCount n={matched.length} label={`موظف مستهدف فعلياً — المعروض عيّنة من ${previewEmployees.length}`} />}
          >
            <DataTable
              cols={previewCols}
              rows={previewEmployees}
              rowKey={(e) => e.jobNo}
              empty="لا يستهدف هذا التركيب أي موظف — وسّع الشروط أو غيّر رابط المجموعة"
            />
          </Card>
        </div>

        {/* side column */}
        <div className="w-[380px] shrink-0 space-y-3">
          <Card title="الطبقة 2 — الأولوية" icon={<ArrowUpDown className="w-3.5 h-3.5" />} refId="§4.2">
            <div className="grid grid-cols-2 gap-2 mb-2">
              <Field label="الأولوية">
                <Input type="number" numeric value={priority} onChange={(e) => setPriority(Number(e.target.value) || 0)} />
              </Field>
              <Field label="مستوى النطاق">
                <Select value={scopeLevel} onChange={(e) => setScopeLevel(e.target.value as ScopeLevel)}>
                  {SCOPE_LEVELS.map((s) => <option key={s} value={s}>{s}</option>)}
                </Select>
              </Field>
            </div>

            {conflict && (
              <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعارض في الأولوية" className="mb-2">
                قاعدة أخرى تتشارك نفس مستوى النطاق («{scopeLevel}») ونفس الأولوية («{priority}») وتستهدف موقعاً متداخلاً. المحلل سيوقف التشغيل (AmbiguousRuleResolution) بدل الترجيح العشوائي — عدّل الأولوية أو النطاق لحل التعارض.
              </Callout>
            )}

            <div className="text-[10px] text-slate-400 mb-1">السلّم — يفوز الأعلى نطاقاً ثم الأعلى أولوية داخل نفس النطاق (§4.2)</div>
            <div className="space-y-1">
              {ladder.map((r, i) => (
                <div
                  key={r.id}
                  className={cn(
                    'flex items-center gap-2 rounded border px-2 py-1.5',
                    r.isCurrent ? 'bg-blue-50 border-blue-300 ring-1 ring-blue-300' : r.isTie ? 'bg-red-50 border-red-300' : 'bg-white border-slate-200',
                  )}
                >
                  <span className="num text-[10px] text-slate-400 w-4 text-center shrink-0">{i + 1}</span>
                  <Badge tone={SCOPE_TONE[r.scope]}>{r.scope}</Badge>
                  <span className="num text-xs font-bold text-slate-700 w-6 shrink-0">{r.priority}</span>
                  <span className="text-[11px] font-semibold text-slate-700 truncate flex-1">{r.name}</span>
                  {r.isCurrent && <Badge tone="blue">الحالية</Badge>}
                  {r.isTie && <Badge tone="red" dot>تعارض</Badge>}
                </div>
              ))}
            </div>
          </Card>

          <Card title="اختبار على موظف" icon={<Users className="w-3.5 h-3.5" />}>
            <Select className="mb-2" value={testJobNo} onChange={(e) => setTestJobNo(e.target.value)}>
              {EMPLOYEES.slice(0, 80).map((e) => <option key={e.jobNo} value={e.jobNo}>{e.name} — {e.jobNo}</option>)}
            </Select>
            <div className="flex items-center gap-2 mb-2 flex-wrap">
              <Badge tone={testMatched ? 'emerald' : 'slate'} dot>{testMatched ? 'ضمن الاستهداف' : 'خارج الاستهداف'}</Badge>
              <ScopeChain chain={['النظام', testClient.name, testSite.name, testEmp.department]} />
            </div>
            {testMatched ? (
              <div className="flex items-center justify-between bg-slate-50 border border-slate-200 rounded px-2 py-1.5">
                <span className="text-[11px] text-slate-500">القيمة المحتسبة</span>
                <WhyThisNumber value={testResult.amount} kind="money" steps={testResult.steps} />
              </div>
            ) : (
              <p className="text-[11px] text-slate-500">شروط الطبقة 1 لا تنطبق على هذا الموظف — لن تُطبَّق عليه هذه القاعدة عند التحليل.</p>
            )}
          </Card>

          <Card title="الحفظ" icon={<Save className="w-3.5 h-3.5" />}>
            <Callout tone="amber" className="mb-2">
              سيُحفظ هذا التعديل ضمن نسخة <b>مسودة (Draft)</b> جديدة من مجموعة القواعد — لن تُطبَّق على أي كشف حتى تُعتمد وتُفعَّل من A-9، بعد اجتياز فحص الاكتمال (A-12) وتشغيل تجريبي (Dry Run) يوضح الفرق المالي لكل موظف.
              <RefTag className="mt-1 inline-block">PRD-INV-15 · §4.4 (2, 3)</RefTag>
            </Callout>
            <Button variant="primary" icon={<Save className="w-3.5 h-3.5" />} className="w-full justify-center" disabled={conflict} onClick={handleSave}>
              حفظ في نسخة مسودة
            </Button>
            {conflict && <p className="text-[10px] text-red-600 mt-1">لا يمكن الحفظ قبل حل تعارض الأولوية أعلاه.</p>}
          </Card>
        </div>
      </div>
    </Page>
  )
}
