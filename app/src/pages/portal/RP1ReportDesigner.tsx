import { useEffect, useMemo, useRef, useState } from 'react'
import {
  PenTool, ListTree, Filter as FilterIcon, Layers, Sigma, Plus, X, ChevronUp, ChevronDown,
  Save, Trash2, AlertTriangle, Rocket, GitFork, CheckCircle2, RotateCcw, Lock,
} from 'lucide-react'
import type { FilterTree, ReportDefinition, ReportFilterOp, ReportTemplateRow, SemanticFieldResponseRow } from '@tajwal/contracts'
import { Page, Control, ControlSelect } from '../../ui/Page'
import { Card, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Num } from '../../ui/Num'
import { Badge } from '../../ui/Badge'
import { Button, IconButton } from '../../ui/Button'
import { Field, Input, Checkbox } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { Tabs, Segmented } from '../../ui/Tabs'
import { cn } from '../../lib/utils'
import { useFlash } from '../../lib/use-flash'
import { TESTIDS } from '../../testids'
import {
  arabicEnumValue,
  reportingErrorMessage,
  useCreateReportTemplate,
  useForkReportTemplate,
  usePublishReportTemplate,
  useReportPreview,
  useSemanticFields,
  useUpdateReportTemplate,
} from '../../api/reporting'
import type { ScreenDef } from '../../nav/screens'

/**
 * RP-1 — report designer (spec §2.1–2.3, §5, gate §3.1).
 *
 * Every value on this screen comes from the server: `GET /semantic-fields` for the
 * root's fields (with the caller's effective `visibility` — W3-4), and
 * `POST /report-templates/preview` for the rows, the totals and both row counts. The
 * page never sums a column — the totals row is the server's `totals[field].value`,
 * and the amber strip compares the server's `total_row_count` against its
 * `unfiltered_row_count` (PRD-INV-9).
 *
 * R-10: hidden fields are absent from `/semantic-fields`; a masked field is present
 * but cannot be filtered, grouped, sorted or totalled — the pickers disable it and
 * the server is the backstop. A-18: a `summable = false` field (a ratio/rate) cannot
 * be ticked in totals.
 */

const ROOT_LABELS: Record<string, string> = {
  person: 'الموظف',
  employment_contract: 'العقد',
  attendance_day: 'الدوام',
  classified_day: 'التصنيف',
  payslip: 'الرواتب',
  billing_line: 'الفوترة',
  advance: 'السلف',
  exception_ledger: 'سجل الاستثناءات',
  profitability: 'الربحية',
  coverage_commitment: 'التزامات التغطية',
  roster_assignment: 'الروستر',
}

const DATA_TYPE_LABELS: Record<SemanticFieldResponseRow['data_type'], string> = {
  text: 'نص',
  enum: 'قائمة',
  bool: 'نعم/لا',
  date: 'تاريخ',
  instant: 'وقت',
  int: 'عدد',
  hours: 'ساعات',
  money: 'مبلغ',
  decimal: 'رقم',
  ratio: 'نسبة',
}

const NUMERIC_TYPES = new Set<SemanticFieldResponseRow['data_type']>(['int', 'hours', 'money', 'decimal', 'ratio'])

/** The `Num` kind a semantic type maps to; `int` counts stay integers, not money. */
function numKind(type?: SemanticFieldResponseRow['data_type']): 'int' | 'num' | 'hours' | 'money' {
  if (type === 'money') return 'money'
  if (type === 'hours') return 'hours'
  if (type === 'int') return 'int'
  return 'num'
}

type LocalCondition = { id: string; field: string; op: ReportFilterOp; value: string }
type LocalGroup = { id: string; logic: 'and' | 'or'; conditions: LocalCondition[] }
type LocalTree = { logic: 'and' | 'or'; groups: LocalGroup[] }

const OPERATORS: Record<SemanticFieldResponseRow['data_type'], { value: ReportFilterOp; label: string }[]> = {
  text: [{ value: 'eq', label: 'يساوي' }, { value: 'neq', label: 'لا يساوي' }, { value: 'contains', label: 'يحتوي' }],
  enum: [{ value: 'eq', label: 'يساوي' }, { value: 'neq', label: 'لا يساوي' }],
  bool: [{ value: 'is_true', label: 'نعم' }, { value: 'is_false', label: 'لا' }],
  date: [{ value: 'eq', label: 'يساوي' }, { value: 'gt', label: 'بعد' }, { value: 'gte', label: 'من' }, { value: 'lt', label: 'قبل' }, { value: 'lte', label: 'حتى' }],
  instant: [{ value: 'eq', label: 'يساوي' }, { value: 'gt', label: 'بعد' }, { value: 'lt', label: 'قبل' }],
  int: [{ value: 'eq', label: '=' }, { value: 'neq', label: '≠' }, { value: 'gt', label: '>' }, { value: 'gte', label: '≥' }, { value: 'lt', label: '<' }, { value: 'lte', label: '≤' }],
  hours: [{ value: 'eq', label: '=' }, { value: 'neq', label: '≠' }, { value: 'gt', label: '>' }, { value: 'gte', label: '≥' }, { value: 'lt', label: '<' }, { value: 'lte', label: '≤' }],
  money: [{ value: 'eq', label: '=' }, { value: 'neq', label: '≠' }, { value: 'gt', label: '>' }, { value: 'gte', label: '≥' }, { value: 'lt', label: '<' }, { value: 'lte', label: '≤' }],
  decimal: [{ value: 'eq', label: '=' }, { value: 'neq', label: '≠' }, { value: 'gt', label: '>' }, { value: 'gte', label: '≥' }, { value: 'lt', label: '<' }, { value: 'lte', label: '≤' }],
  ratio: [{ value: 'eq', label: '=' }, { value: 'neq', label: '≠' }, { value: 'gt', label: '>' }, { value: 'gte', label: '≥' }, { value: 'lt', label: '<' }, { value: 'lte', label: '≤' }],
}

type ReportFilterTree = NonNullable<FilterTree>

function conditionNode(condition: LocalCondition): ReportFilterTree | null {
  if (condition.op === 'is_true' || condition.op === 'is_false' || condition.op === 'is_null') {
    return { field: condition.field, op: condition.op }
  }
  const value = condition.value.trim()
  if (!value) return null
  return { field: condition.field, op: condition.op, value }
}

function buildFilters(tree: LocalTree): FilterTree | null {
  const groups: FilterTree[] = []
  for (const group of tree.groups) {
    const conditions: FilterTree[] = []
    for (const condition of group.conditions) {
      const node = conditionNode(condition)
      if (node) conditions.push(node)
    }
    if (!conditions.length) continue
    groups.push(group.logic === 'and' ? { all: conditions } : { any: conditions })
  }
  if (!groups.length) return null
  if (groups.length === 1) return groups[0]!
  return tree.logic === 'and' ? { all: groups } : { any: groups }
}

/** Deferring the definition keeps each keystroke from being its own audited preview. */
function useDebounced<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay)
    return () => clearTimeout(timer)
  }, [value, delay])
  return debounced
}

function WireValue({ value, field }: { value: unknown; field?: SemanticFieldResponseRow }) {
  if (value === null || value === undefined || value === '') return <span className="text-slate-400">—</span>
  const type = field?.data_type
  if (type === 'bool' || typeof value === 'boolean') return <Badge tone={value ? 'emerald' : 'slate'}>{value ? 'نعم' : 'لا'}</Badge>
  if (type && NUMERIC_TYPES.has(type)) {
    return typeof value === 'number'
      ? <Num value={value} kind={numKind(type)} />
      : <Num value={String(value)} kind={numKind(type)} />
  }
  if (type === 'enum') return <span>{arabicEnumValue(field?.enum_source, value)}</span>
  return <span>{String(value)}</span>
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const idSeq = useRef(0)
  const makeId = (prefix: string) => `${prefix}-${idSeq.current++}`

  const fieldsQuery = useSemanticFields()
  const fields = useMemo(() => fieldsQuery.data?.rows ?? [], [fieldsQuery.data])

  const roots = useMemo(
    () => Array.from(new Set(fields.map((field) => field.root))).filter((value) => !value.startsWith('fixed:')),
    [fields],
  )
  const [rootChoice, setRootChoice] = useState<string | null>(null)
  const root = rootChoice && roots.includes(rootChoice) ? rootChoice : roots[0] ?? null
  const rootFields = useMemo(() => fields.filter((field) => field.root === root), [fields, root])
  const rootFieldByKey = useMemo(() => new Map(rootFields.map((field) => [field.key, field])), [rootFields])
  const labelByKey = useMemo(() => new Map(rootFields.map((field) => [field.key, field.label_ar])), [rootFields])

  const [leftTab, setLeftTab] = useState<'fields' | 'filters' | 'group' | 'totals'>('fields')
  const [columns, setColumns] = useState<string[]>([])
  const [filterTree, setFilterTree] = useState<LocalTree>({ logic: 'and', groups: [] })
  const [groupBy, setGroupBy] = useState<string[]>([])
  const [totals, setTotals] = useState<string[]>([])
  const [saved, setSaved] = useState<ReportTemplateRow | null>(null)
  const [saveOpen, setSaveOpen] = useState(false)
  const [templateName, setTemplateName] = useState('')
  const { message: flash, flash: notify } = useFlash()

  const [readyRoot, setReadyRoot] = useState<string | null>(null)
  useEffect(() => {
    if (!root || !rootFields.length || readyRoot === root) return
    const summable = rootFields.filter((field) => field.measure && field.summable && field.visibility !== 'masked').map((field) => field.key)
    setColumns(summable.length ? summable : rootFields.slice(0, 5).map((field) => field.key))
    // The profitability root's totals are invalid without its required scope_kind
    // filter (definition-validation.ts:112), so none default on until the filter is set.
    setTotals(root === 'profitability' ? [] : summable)
    setGroupBy([])
    setFilterTree({ logic: 'and', groups: [] })
    setReadyRoot(root)
  }, [root, rootFields, readyRoot])

  const grouped = groupBy.length > 0
  const definition: ReportDefinition = useMemo(() => ({
    columns,
    filters: buildFilters(filterTree),
    group_by: groupBy,
    totals,
    sort: [],
    params: [],
  }), [columns, filterTree, groupBy, totals])
  const definitionSignature = JSON.stringify(definition)
  // Root and definition travel as ONE debounced payload, so a root switch can never
  // pair the new root with the previous root's columns — and the preview stays off
  // until the new root's defaults are on screen. Memoised so unrelated re-renders do
  // not keep resetting the debounce timer.
  const previewPayload = useMemo(() => ({ root, definition }), [root, definition])
  const debouncedPreview = useDebounced(previewPayload, 400)

  const preview = useReportPreview(
    debouncedPreview.root,
    debouncedPreview.definition,
    {},
    debouncedPreview.root !== null && readyRoot === debouncedPreview.root,
  )

  const createTemplate = useCreateReportTemplate()
  const updateTemplate = useUpdateReportTemplate()
  const publishTemplate = usePublishReportTemplate()
  const forkTemplate = useForkReportTemplate()

  const activeConditionCount = filterTree.groups.flatMap((group) => group.conditions).length
  const data = preview.data
  const showAmber = !!data && data.unfiltered_row_count > data.total_row_count
  const dirty = !!saved && JSON.stringify(saved.definition) !== definitionSignature
  const editableDraft = !!saved && saved.kind === 'authored' && saved.status === 'draft'
  const templateActionError = updateTemplate.error ?? publishTemplate.error ?? forkTemplate.error

  const toggleColumn = (key: string) => setColumns((previous) => (
    previous.includes(key) ? previous.filter((value) => value !== key) : [...previous, key]
  ))
  const moveColumn = (key: string, dir: -1 | 1) => setColumns((previous) => {
    const from = previous.indexOf(key); const to = from + dir
    if (from < 0 || to < 0 || to >= previous.length) return previous
    const copy = [...previous]; [copy[from], copy[to]] = [copy[to]!, copy[from]!]
    return copy
  })

  // When grouped, only group keys and totals may be selected columns — remove/add a
  // key or a total and the column set is re-pruned, so the preview never becomes a 422
  // the user has no control to fix.
  const regroupColumns = (previous: string[], groupKeys: string[], totalKeys: string[]): string[] => (
    groupKeys.length === 0
      ? previous
      : [...new Set([...groupKeys, ...previous.filter((value) => groupKeys.includes(value) || totalKeys.includes(value))])]
  )

  const addGroupField = (key: string) => {
    if (groupBy.includes(key)) return
    const next = [...groupBy, key]
    setGroupBy(next)
    setColumns((previous) => regroupColumns(previous, next, totals))
  }
  const removeGroupField = (key: string) => {
    const next = groupBy.filter((value) => value !== key)
    setGroupBy(next)
    setColumns((previous) => regroupColumns(previous, next, totals))
  }

  const toggleTotal = (key: string) => {
    const next = totals.includes(key) ? totals.filter((value) => value !== key) : [...totals, key]
    setTotals(next)
    setColumns((previous) => regroupColumns(previous, groupBy, next))
  }

  const addGroup = () => setFilterTree((tree) => ({ ...tree, groups: [...tree.groups, { id: makeId('grp'), logic: 'and', conditions: [] }] }))
  const removeGroup = (groupId: string) => setFilterTree((tree) => ({ ...tree, groups: tree.groups.filter((group) => group.id !== groupId) }))
  const setGroupLogic = (groupId: string, logic: 'and' | 'or') => setFilterTree((tree) => ({
    ...tree, groups: tree.groups.map((group) => (group.id === groupId ? { ...group, logic } : group)),
  }))
  const defaultConditionField = rootFields.find((field) => field.visibility !== 'masked') ?? rootFields[0]
  const addCondition = (groupId: string) => setFilterTree((tree) => ({
    ...tree,
    groups: tree.groups.map((group) => (group.id === groupId
      ? { ...group, conditions: [...group.conditions, { id: makeId('cnd'), field: defaultConditionField?.key ?? '', op: OPERATORS[defaultConditionField?.data_type ?? 'text'][0]!.value, value: '' }] }
      : group)),
  }))
  const removeCondition = (groupId: string, conditionId: string) => setFilterTree((tree) => ({
    ...tree, groups: tree.groups.map((group) => (group.id === groupId ? { ...group, conditions: group.conditions.filter((condition) => condition.id !== conditionId) } : group)),
  }))
  const updateCondition = (groupId: string, conditionId: string, patch: Partial<LocalCondition>) => setFilterTree((tree) => ({
    ...tree,
    groups: tree.groups.map((group) => (group.id === groupId
      ? { ...group, conditions: group.conditions.map((condition) => (condition.id === conditionId ? { ...condition, ...patch } : condition)) }
      : group)),
  }))

  const resetAll = () => {
    const summable = rootFields.filter((field) => field.measure && field.summable && field.visibility !== 'masked').map((field) => field.key)
    setColumns(summable.length ? summable : rootFields.slice(0, 5).map((field) => field.key))
    setTotals(root === 'profitability' ? [] : summable)
    setGroupBy([]); setFilterTree({ logic: 'and', groups: [] })
    notify('تمت إعادة ضبط التصميم')
  }

  const openSave = () => {
    if (editableDraft || (saved && saved.status === 'published')) return
    setTemplateName('تقرير جديد'); setSaveOpen(true)
  }

  const confirmSave = () => {
    if (!templateName.trim() || !root) return
    createTemplate.mutate(
      { name_ar: templateName.trim(), root, definition },
      { onSuccess: (template) => { setSaved(template); setSaveOpen(false); notify('تم حفظ القالب كمسوّدة') } },
    )
  }

  /** Save over the draft on screen; a POST only for the first save. */
  const saveDraft = async (): Promise<ReportTemplateRow | null> => {
    if (!saved || !editableDraft || !root) return saved
    const template = await updateTemplate.mutateAsync({
      id: saved.id, input: { name_ar: saved.name_ar, root, definition },
    })
    setSaved(template)
    notify('تم حفظ التغييرات على المسوّدة')
    return template
  }

  const publish = async () => {
    if (!saved) return
    try {
      const template = dirty ? await saveDraft() : saved
      if (!template) return
      const published = await publishTemplate.mutateAsync(template.id)
      setSaved(published)
      notify('تم نشر القالب — ظاهر الآن في مشغّل التقارير')
    } catch { /* rendered from the mutation error in the template card */ }
  }

  const fork = async () => {
    if (!saved) return
    try {
      const template = dirty ? await saveDraft() : saved
      if (!template) return
      const forked = await forkTemplate.mutateAsync({ id: template.id })
      setSaved(forked)
      notify('تم إنشاء إصدار جديد كمسوّدة')
    } catch { /* rendered from the mutation error in the template card */ }
  }

  const displayKeys = useMemo(() => {
    const keys = [...columns]
    for (const row of data?.rows ?? []) {
      for (const key of Object.keys(row)) if (!key.startsWith('_') && !keys.includes(key)) keys.push(key)
    }
    return keys
  }, [columns, data])

  const previewCols: Col<Record<string, unknown>>[] = displayKeys.map((key) => {
    const field = rootFieldByKey.get(key)
    return {
      key,
      header: field?.label_ar ?? key,
      numeric: !!field && NUMERIC_TYPES.has(field.data_type),
      render: (row) => <WireValue value={row[key]} field={field} />,
      total: totals.includes(key) && data?.totals[key]
        ? () => <Num value={data.totals[key]!.value} kind={numKind(field?.data_type)} tone="total" />
        : undefined,
    }
  })

  const measureFields = rootFields.filter((field) => field.measure)
  const groupableFields = rootFields.filter((field) => (
    field.visibility !== 'masked'
    && (field.data_type === 'enum' || field.data_type === 'bool' || field.data_type === 'text' || field.data_type === 'date')
  ))
  const previewError = preview.error ? reportingErrorMessage(preview.error, labelByKey) : null

  return (
    <Page
      screen={screen}
      icon={<PenTool className="w-4 h-4" />}
      actions={
        <>
          <Button variant="secondary" icon={<RotateCcw className="w-3.5 h-3.5" />} onClick={resetAll} data-testid={TESTIDS.rp1.reset}>إعادة ضبط</Button>
          {editableDraft
            ? <Button variant="primary" icon={<Save className="w-3.5 h-3.5" />} onClick={() => void saveDraft()} disabled={!dirty || updateTemplate.isPending} data-testid={TESTIDS.rp1.save}>حفظ</Button>
            : <Button variant="primary" icon={<Save className="w-3.5 h-3.5" />} onClick={openSave} disabled={!!saved && saved.status === 'published'} data-testid={TESTIDS.rp1.save}>حفظ كقالب</Button>}
        </>
      }
      toolbar={
        <>
          <Control label="القاعدة الدلالية">
            <ControlSelect value={root ?? ''} onChange={(event) => { setReadyRoot(null); setRootChoice(event.target.value) }} data-testid={TESTIDS.rp1.root}>
              {roots.map((value) => <option key={value} value={value}>{ROOT_LABELS[value] ?? value}</option>)}
            </ControlSelect>
          </Control>
          <Control label="عدد السجلات">
            <Num value={data?.unfiltered_row_count ?? 0} kind="int" bold />
          </Control>
          {flash && <Badge tone="emerald" className="mr-auto">{flash}</Badge>}
        </>
      }
    >
      {saved && (
        <Card
          title="القالب الحالي"
          icon={<CheckCircle2 className="w-3.5 h-3.5" />}
          bodyClass="p-0"
          actions={
            <>
              {saved.status === 'draft' && <Button variant="primary" icon={<Rocket className="w-3.5 h-3.5" />} onClick={() => void publish()} disabled={publishTemplate.isPending} data-testid={TESTIDS.rp1.publish}>نشر</Button>}
              <Button variant="secondary" icon={<GitFork className="w-3.5 h-3.5" />} onClick={() => void fork()} disabled={forkTemplate.isPending} data-testid={TESTIDS.rp1.fork}>نسخ كإصدار جديد</Button>
            </>
          }
        >
          <div className="flex items-center gap-2 px-3 py-2 text-[11px]">
            <span className="font-bold text-slate-800">{saved.name_ar}</span>
            <Badge tone={saved.status === 'published' ? 'emerald' : 'amber'} data-testid={TESTIDS.rp1.status}>{saved.status === 'published' ? 'منشور' : 'مسوّدة'}</Badge>
            <Badge tone="slate">إصدار <span className="num">{saved.version}</span></Badge>
            {dirty && <Badge tone="amber" dot>تغييرات غير محفوظة</Badge>}
            {saved.status === 'published' && <span className="text-[10px] text-slate-500 flex items-center gap-1"><Lock className="w-3 h-3" />لتعديل المنشور أنشئ إصداراً جديداً</span>}
          </div>
          {templateActionError && (
            <div className="px-3 pb-2 text-[11px] text-red-600" role="alert" data-testid={TESTIDS.rp1.actionError}>
              {reportingErrorMessage(templateActionError, labelByKey)}
            </div>
          )}
        </Card>
      )}

      <div className="flex-1 flex gap-3 min-h-0">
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
              data-testid={TESTIDS.rp1.tabs}
            />
            <div className="flex-1 min-h-0 overflow-y-auto p-2.5">
              {leftTab === 'fields' && (
                <div className="space-y-2.5">
                  <div className="text-[10px] text-slate-500 leading-relaxed">اختر الحقول التي تظهر أعمدةً في المعاينة. الحقول المخفية عنك لا تصل من الخادم أصلاً.</div>
                  {grouped && <div className="text-[10px] text-purple-700 bg-purple-50 border border-purple-200 rounded px-2 py-1">عند التجميع يظهر فقط مفاتيح التجميع والإجماليات أعمدةً.</div>}
                  {columns.length > 0 && (
                    <div className="flex flex-col gap-1 p-1.5 bg-blue-50 border border-blue-200 rounded">
                      {columns.map((key, index) => {
                        const field = rootFieldByKey.get(key)
                        return (
                          <div key={key} className="flex items-center gap-1 bg-white border border-blue-300 rounded px-1.5 py-1 text-[10px] font-semibold text-blue-700">
                            <IconButton icon={<ChevronUp className="w-3 h-3" />} onClick={() => moveColumn(key, -1)} disabled={index === 0} className="!w-5 !h-5" />
                            <IconButton icon={<ChevronDown className="w-3 h-3" />} onClick={() => moveColumn(key, 1)} disabled={index === columns.length - 1} className="!w-5 !h-5" />
                            <span className="flex-1">{field?.label_ar ?? key}</span>
                            <button onClick={() => toggleColumn(key)} aria-label="إزالة العمود" className="text-blue-300 hover:text-red-600"><X className="w-3 h-3" /></button>
                          </div>
                        )
                      })}
                    </div>
                  )}
                  <div className="space-y-0.5">
                    {rootFields.map((field) => {
                      const disabled = grouped && !groupBy.includes(field.key) && !totals.includes(field.key)
                      return (
                        <div key={field.key} className="flex items-center justify-between gap-2 px-1.5 py-1 rounded hover:bg-slate-50">
                          <Checkbox
                            checked={columns.includes(field.key)}
                            disabled={disabled}
                            onChange={() => toggleColumn(field.key)}
                            label={field.label_ar}
                            data-testid={TESTIDS.rp1.field(field.key)}
                          />
                          <span className="text-[9px] text-slate-400">
                            {DATA_TYPE_LABELS[field.data_type]}
                            {field.visibility === 'masked' ? ' · مخفي جزئياً' : ''}
                            {!field.summable && field.measure ? ' · لا يُجمع' : ''}
                          </span>
                        </div>
                      )
                    })}
                  </div>
                  {!fieldsQuery.isPending && rootFields.length === 0 && <div className="text-[11px] text-slate-400 text-center py-3">لا حقول متاحة لهذه القاعدة</div>}
                </div>
              )}

              {leftTab === 'filters' && (
                <div className="space-y-2">
                  <div className="text-[10px] text-slate-500 leading-relaxed">حقل · مؤثّر · قيمة، بمجموعات و/أو. لا يمكن التصفية على حقل مخفي جزئياً.</div>
                  {filterTree.groups.length > 1 && (
                    <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded px-2 py-1">
                      <span className="text-[10px] text-slate-500">اجمع المجموعات بـ</span>
                      <Segmented value={filterTree.logic} onChange={(value) => setFilterTree((tree) => ({ ...tree, logic: value }))} options={[{ value: 'and', label: 'و — الكل' }, { value: 'or', label: 'أو — أي' }]} />
                    </div>
                  )}
                  {filterTree.groups.map((group, groupIndex) => (
                    <div key={group.id} className="border border-slate-200 rounded p-2 space-y-1.5 bg-slate-50/60">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-bold text-slate-500">مجموعة {groupIndex + 1}</span>
                        <div className="flex items-center gap-1">
                          <Segmented value={group.logic} onChange={(value) => setGroupLogic(group.id, value)} options={[{ value: 'and', label: 'و' }, { value: 'or', label: 'أو' }]} />
                          <IconButton icon={<Trash2 className="w-3 h-3" />} onClick={() => removeGroup(group.id)} aria-label="حذف المجموعة" />
                        </div>
                      </div>
                      {group.conditions.map((condition, conditionIndex) => {
                        const field = rootFieldByKey.get(condition.field)
                        const ops = OPERATORS[field?.data_type ?? 'text']
                        return (
                          <div key={condition.id} className="flex items-center gap-1 flex-wrap bg-white border border-slate-200 rounded p-1">
                            <select
                              value={condition.field}
                              data-testid={TESTIDS.rp1.filterField(groupIndex, conditionIndex)}
                              onChange={(event) => {
                                const next = rootFieldByKey.get(event.target.value)
                                updateCondition(group.id, condition.id, { field: event.target.value, op: OPERATORS[next?.data_type ?? 'text'][0]!.value, value: '' })
                              }}
                              className="text-[10px] border-0 bg-transparent font-semibold text-slate-700 max-w-[130px]"
                            >
                              {rootFields.map((option) => (
                                <option key={option.key} value={option.key} disabled={option.visibility === 'masked'}>
                                  {option.label_ar}{option.visibility === 'masked' ? ' — مخفي جزئياً' : ''}
                                </option>
                              ))}
                            </select>
                            <select value={condition.op} data-testid={TESTIDS.rp1.filterOp(groupIndex, conditionIndex)} onChange={(event) => updateCondition(group.id, condition.id, { op: event.target.value as ReportFilterOp })} className="text-[10px] border border-slate-200 bg-slate-50 rounded px-1 py-0.5">
                              {ops.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                            </select>
                            {condition.op !== 'is_true' && condition.op !== 'is_false' && (
                              <input
                                value={condition.value}
                                data-testid={TESTIDS.rp1.filterValue(groupIndex, conditionIndex)}
                                onChange={(event) => updateCondition(group.id, condition.id, { value: event.target.value })}
                                className={cn('text-[10px] border border-slate-200 rounded px-1 py-0.5 w-24', field && NUMERIC_TYPES.has(field.data_type) && 'num')}
                                placeholder="القيمة…"
                              />
                            )}
                            <button onClick={() => removeCondition(group.id, condition.id)} aria-label="حذف الشرط" className="mr-auto text-slate-400 hover:text-red-600"><X className="w-3 h-3" /></button>
                          </div>
                        )
                      })}
                      <Button variant="ghost" className="!text-[10px] !px-2 !py-1" icon={<Plus className="w-3 h-3" />} onClick={() => addCondition(group.id)} data-testid={TESTIDS.rp1.addCondition}>إضافة شرط</Button>
                    </div>
                  ))}
                  <Button variant="secondary" className="w-full !text-[11px]" icon={<Plus className="w-3.5 h-3.5" />} onClick={addGroup} data-testid={TESTIDS.rp1.addGroup}>إضافة مجموعة شروط</Button>
                  {filterTree.groups.length === 0 && <div className="text-[11px] text-slate-400 text-center py-3">لا مرشّحات — يعرض التقرير كل الصفوف</div>}
                </div>
              )}

              {leftTab === 'group' && (
                <div className="space-y-2">
                  <div className="text-[10px] text-slate-500 leading-relaxed">التجميع يبني عنواناً فرعياً لكل تركيبة قيم، بترتيب الحقول أدناه.</div>
                  {grouped && <div className="text-[10px] text-purple-700 bg-purple-50 border border-purple-200 rounded px-2 py-1">عند التجميع يظهر فقط مفاتيح التجميع والإجماليات أعمدةً.</div>}
                  {groupBy.map((key, index) => {
                    const field = rootFieldByKey.get(key)
                    return (
                      <div key={key} className="flex items-center gap-1.5 bg-purple-50 border border-purple-200 rounded px-2 py-1">
                        <Badge tone="purple">{index + 1}</Badge>
                        <span className="text-[11px] font-semibold text-purple-800 flex-1">{field?.label_ar ?? key}</span>
                        <IconButton icon={<X className="w-3 h-3" />} onClick={() => removeGroupField(key)} aria-label="إزالة التجميع" className="!w-5 !h-5" />
                      </div>
                    )
                  })}
                  {groupableFields.some((field) => !groupBy.includes(field.key)) && (
                    <select
                      data-testid={TESTIDS.rp1.groupBySelect}
                      onChange={(event) => { if (event.target.value) { addGroupField(event.target.value); event.target.value = '' } }}
                      defaultValue=""
                      className="fld !text-[11px]"
                    >
                      <option value="" disabled>+ إضافة حقل تجميع…</option>
                      {groupableFields.filter((field) => !groupBy.includes(field.key)).map((field) => <option key={field.key} value={field.key}>{field.label_ar}</option>)}
                    </select>
                  )}
                  {groupBy.length === 0 && <div className="text-[11px] text-slate-400 text-center py-3">بلا تجميع — صف واحد لكل سجل</div>}
                </div>
              )}

              {leftTab === 'totals' && (
                <div className="space-y-2">
                  <span className="text-[10px] text-slate-500">كل إجمالي يعلن عدد الصفوف التي حُسب عليها.</span>
                  <div className="space-y-1">
                    {measureFields.map((field) => {
                      const masked = field.visibility === 'masked'
                      return (
                        <div key={field.key} className={cn('flex items-center justify-between gap-2 px-2 py-1.5 rounded border text-[11px]', totals.includes(field.key) ? 'bg-blue-50 border-blue-200' : 'bg-white border-slate-200', (!field.summable || masked) && 'opacity-60')}>
                          <Checkbox
                            checked={totals.includes(field.key)}
                            disabled={!field.summable || masked}
                            onChange={() => toggleTotal(field.key)}
                            label={field.label_ar}
                            data-testid={TESTIDS.rp1.total(field.key)}
                          />
                          {masked && <span className="text-[9px] text-slate-400">مخفي جزئياً — لا يُجمع</span>}
                          {!masked && !field.summable && <span className="text-[9px] text-slate-400">نسبة/سعر — لا يُجمع</span>}
                          {!masked && field.summable && totals.includes(field.key) && data?.totals[field.key] && <Num value={data.totals[field.key]!.value} tone="total" />}
                        </div>
                      )
                    })}
                  </div>
                  <RowCount n={data?.total_row_count ?? 0} label="صف — الأساس المشترك لكل إجمالي أعلاه" />
                </div>
              )}
            </div>
          </Card>
        </div>

        <div className="flex-1 min-w-0 flex flex-col gap-2 min-h-0">
          {showAmber && data && (
            <Callout
              tone="amber"
              icon={<AlertTriangle className="w-3.5 h-3.5" />}
              title="إجماليات على نطاق مُرشَّح"
              data-testid={TESTIDS.rp1.filteredCallout}
            >
              المعاينة والإجماليات على <b className="num">{data.total_row_count}</b> صفاً من أصل <b className="num">{data.unfiltered_row_count}</b> صفاً مطابقاً للقاعدة قبل المرشّحات. تحقّق من النطاق قبل اعتماد أي رقم.
            </Callout>
          )}
          {previewError && (
            <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّرت المعاينة" data-testid={TESTIDS.rp1.error}>
              {previewError}
            </Callout>
          )}
          <Card title="معاينة حيّة" icon={<Layers className="w-3.5 h-3.5" />} className="flex-1 min-h-0 flex flex-col" bodyClass="p-0 flex-1 min-h-0 overflow-hidden">
            <div className="h-full overflow-y-auto">
              {preview.isPending && !data && <div className="p-4 text-[11px] text-slate-400">جارٍ تحميل المعاينة…</div>}
              {!preview.isPending && !previewError && (data?.rows.length ?? 0) === 0 && (
                <div className="flex flex-col items-center justify-center h-full text-slate-400 gap-1.5 py-10">
                  <FilterIcon className="w-6 h-6" />
                  <span className="text-xs font-bold text-slate-500">لا صفوف مطابقة</span>
                  <span className="text-[11px]">راجع شروط التصفية في اللوحة اليسرى</span>
                </div>
              )}
              {!previewError && data && data.rows.length > 0 && (
                <DataTable
                  cols={previewCols}
                  rows={data.rows}
                  rowKey={(row, index) => String(row.id ?? index)}
                  footer
                  totals={data.totals}
                  totalRowCount={data.total_row_count}
                  countLabel="صف مطابق"
                  data-testid={TESTIDS.rp1.preview}
                />
              )}
            </div>
          </Card>
        </div>
      </div>

      <Modal
        open={saveOpen}
        onClose={() => setSaveOpen(false)}
        title="حفظ التقرير كقالب"
        icon={<Save className="w-4 h-4" />}
        refId="§5.9(2)"
        data-testid="dialog-save-report-template"
        footer={<><Button variant="secondary" onClick={() => setSaveOpen(false)}>إلغاء</Button><Button variant="primary" icon={<Save className="w-3.5 h-3.5" />} onClick={confirmSave} disabled={!templateName.trim() || createTemplate.isPending} data-testid={TESTIDS.rp1.confirmSave}>حفظ</Button></>}
      >
        <Field label="اسم القالب" required hint="سيظهر هذا القالب في مشغّل التقارير بعد نشره">
          <Input value={templateName} onChange={(event) => setTemplateName(event.target.value)} placeholder="مثال: ربحية العقد حسب العميل" data-testid={TESTIDS.rp1.templateName} />
        </Field>
        <div className="grid grid-cols-3 gap-2 text-[11px]">
          <div className="bg-slate-50 border border-slate-200 rounded p-2"><div className="text-[10px] text-slate-500">أعمدة</div><div className="font-bold num">{columns.length}</div></div>
          <div className="bg-slate-50 border border-slate-200 rounded p-2"><div className="text-[10px] text-slate-500">تجميع</div><div className="font-bold num">{groupBy.length}</div></div>
          <div className="bg-slate-50 border border-slate-200 rounded p-2"><div className="text-[10px] text-slate-500">إجماليات</div><div className="font-bold num">{totals.length}</div></div>
        </div>
        {createTemplate.error && <div className="text-[10px] text-red-600">{reportingErrorMessage(createTemplate.error, labelByKey)}</div>}
      </Modal>
    </Page>
  )
}
